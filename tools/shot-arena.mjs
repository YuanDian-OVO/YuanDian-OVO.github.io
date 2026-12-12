/**
 * 单独截几张对战页的图，用于视觉复核。
 * 用法：node tools/shot-arena.mjs --port=5180 --server=http://127.0.0.1:8788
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
const SHOTS = path.resolve(import.meta.dirname, '..', 'shots');
const TMP = path.resolve(import.meta.dirname, '..', '.edge-shot');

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
  async shot(name, w, h) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: w,
      height: h,
      deviceScaleFactor: 1,
      mobile: w < 600,
    });
    await sleep(400);
    await this.eval('window.scrollTo(0,0)');
    await sleep(250);
    const r = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    await fs.mkdir(SHOTS, { recursive: true });
    await fs.writeFile(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64'));
    console.log('  → shots/' + name + '.png');
  }
}

async function browser(name, theme) {
  const profile = path.join(TMP, name);
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
  await fs.mkdir(profile, { recursive: true });
  const port = 9900 + Math.floor(Math.random() * 90);
  const proc = spawn(
    EDGE,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      'about:blank',
    ],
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
  // 先把主题定死，别等页面自己判断
  await page.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: theme || 'light' }],
  });
  return { proc, page };
}

const main = async () => {
  const A = await browser('sa', 'light');
  const B = await browser('sb', 'light');
  try {
    await A.page.send('Page.navigate', { url: `${BASE}/games/function-chess/arena/` });
    await sleep(1200);
    await A.page.eval(`localStorage.setItem('yd-theme','light')`);
    await A.page.eval(`document.documentElement.dataset.theme='light'`);
    await A.page.shot('ar-join-1440', 1440, 950);

    // 开房
    await A.page.eval(`document.querySelector('#serverUrl').value = ${JSON.stringify(SERVER)}`);
    await A.page.eval(`document.querySelector('#createBtn').click()`);
    await sleep(2600);
    const code = await A.page.eval(`document.querySelector('#joinCode').value`);
    console.log('  房间码', code);
    await A.page.shot('ar-room-waiting-1440', 1440, 1150);

    // 第二个人进来
    await B.page.send('Page.navigate', { url: `${BASE}/games/function-chess/arena/` });
    await sleep(1200);
    await B.page.eval(`localStorage.setItem('yd-theme','light')`);
    await B.page.eval(`document.documentElement.dataset.theme='light'`);
    await B.page.eval(`document.querySelector('#serverUrl').value = ${JSON.stringify(SERVER)}`);
    await B.page.eval(`document.querySelector('#joinCode').value = ${JSON.stringify(code)}`);
    await B.page.eval(`document.querySelector('#joinBtn').click()`);
    await sleep(2800);

    // 让 A 输入一个曲线，展示实时预览与对手曲线
    await A.page.eval(`(() => { const i=document.querySelector('#arenaExpr'); i.value='1.2sin(x/1.5)'; i.dispatchEvent(new Event('input')); })()`);
    await sleep(500);
    await A.page.shot('ar-playing-1440', 1440, 1150);

    // B 也输入一条
    await B.page.eval(`(() => { const i=document.querySelector('#arenaExpr'); i.value='0.3x'; i.dispatchEvent(new Event('input')); })()`);
    await sleep(500);

    // 移动端
    await A.page.shot('ar-390', 390, 900);
    // 深色
    await A.page.eval(`document.documentElement.dataset.theme='dark'`);
    await sleep(400);
    await A.page.shot('ar-dark-1440', 1440, 1150);
  } finally {
    A.proc.kill();
    B.proc.kill();
    await sleep(500);
    await fs.rm(TMP, { recursive: true, force: true }).catch(() => {});
  }
};

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
