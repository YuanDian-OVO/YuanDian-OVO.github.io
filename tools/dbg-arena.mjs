/**
 * 定位对战页深色模式下棋盘面板底部那条浅色横条。
 * 用法：node tools/dbg-arena.mjs --port=5180 --server=http://127.0.0.1:8788
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (n, d) => {
  const hit = args.find((a) => a.startsWith('--' + n + '='));
  return hit ? hit.split('=').slice(1).join('=') : d;
};
const PORT = Number(arg('port', 5180));
const SERVER = String(arg('server', 'http://127.0.0.1:8788'));
const BASE = `http://127.0.0.1:${PORT}`;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const TMP = path.resolve(import.meta.dirname, '..', '.edge-dbg');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Page {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? reject(new Error(m.error.message)) : resolve(m.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('超时 ' + method));
        }
      }, 20000);
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  }
}

const main = async () => {
  const profile = path.join(TMP, 'p');
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
  await fs.mkdir(profile, { recursive: true });
  const port = 9600 + Math.floor(Math.random() * 90);
  const proc = spawn(
    EDGE,
    ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
      '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'],
    { stdio: 'ignore' }
  );
  let target;
  for (let i = 0; i < 70; i++) {
    await sleep(300);
    try {
      const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
      target = list.find((t) => t.type === 'page');
      if (target) break;
    } catch {}
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  const page = new Page(ws);
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await page.send('Page.navigate', { url: `${BASE}/games/function-chess/arena/` });
  await sleep(1500);

  await page.eval(`localStorage.setItem('yd-theme','dark')`);
  await page.eval(`document.documentElement.dataset.theme='dark'`);

  // 开个房，让对局区出来
  await page.eval(`document.querySelector('#serverUrl').value=${JSON.stringify(SERVER)}`);
  await page.eval(`document.querySelector('#createBtn').click()`);
  await sleep(2400);

  const info = await page.eval(`(() => {
    const panel = document.querySelector('.ar-board-panel');
    const r = panel.getBoundingClientRect();
    const out = { panel: { top: Math.round(r.top), h: Math.round(r.height), bg: getComputedStyle(panel).backgroundColor } };
    // 从 panel 顶部往下每 8px 取一次那个点的元素与背景色
    const probes = [];
    for (let y = r.top + 8; y < r.bottom; y += 8) {
      const el = document.elementFromPoint(r.left + r.width / 2, y);
      if (!el) continue;
      const cs = getComputedStyle(el);
      probes.push({ y: Math.round(y), tag: el.tagName, cls: el.className.toString().slice(0, 40), bg: cs.backgroundColor });
    }
    // 只保留背景不透明的段
    out.opaque = probes.filter(p => p.bg && p.bg !== 'rgba(0, 0, 0, 0)' );
    // canvas 的实际尺寸
    const c = document.querySelector('#arenaBoard');
    const cr = c.getBoundingClientRect();
    out.canvas = { w: Math.round(cr.width), h: Math.round(cr.height), attrW: c.width, attrH: c.height,
      bg: getComputedStyle(c).backgroundColor, top: Math.round(cr.top), bottom: Math.round(cr.bottom) };
    return out;
  })()`);
  console.log(JSON.stringify(info, null, 2));

  proc.kill();
  await sleep(400);
  await fs.rm(TMP, { recursive: true, force: true }).catch(() => {});
};

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
