/**
 * 按指定主题批量截图，用于复核浅色/深色两套配色。
 * 用法：node tools/shot-theme.mjs --port=5180 --theme=light --routes=/tools/,/games/
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = path.join(__dirname, 'shots');
const PROFILE = path.join(__dirname, '.edge-profile-theme');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const args = process.argv.slice(2);
const arg = (n, d) => {
  const hit = args.find((a) => a.startsWith('--' + n + '='));
  return hit ? hit.split('=').slice(1).join('=') : d;
};
const PORT = Number(arg('port', 5180));
const THEME = String(arg('theme', 'light'));
const W = Number(arg('w', 1440));
const H = Number(arg('h', 1150));
const ROUTES = String(
  arg('routes', '/tools/,/games/,/games/function-chess/,/games/gate-workshop/'),
).split(',');
// 可选：进页面后先点一下某个元素（比如移动端菜单按钮），再截图
const CLICK = arg('click', '');
const BASE = `http://127.0.0.1:${PORT}`;
const DEBUG_PORT = 9412;

fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, { timeout = 25000, interval = 200, label = 'x' } = {}) {
  const t0 = Date.now();
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${label}`);
    await sleep(interval);
  }
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.onopen = () => res();
      this.ws.onerror = () => rej(new Error('ws error'));
    });
    this.ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? reject(new Error(m.error.message)) : resolve(m.result);
      }
    };
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('timeout: ' + method));
        }
      }, 30000);
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', {
      expression: expr,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  }
  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

const child = spawn(
  EDGE,
  [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    `--user-data-dir=${PROFILE}`,
    `--remote-debugging-port=${DEBUG_PORT}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

function cleanup() {
  try {
    child.kill();
  } catch {}
  setTimeout(() => {
    try {
      process.kill(child.pid, 'SIGKILL');
    } catch {}
  }, 300);
}

try {
  const target = await waitFor(
    async () => {
      const res = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
      const list = await res.json();
      return list.find((t) => t.type === 'page');
    },
    { label: 'edge devtools' },
  );

  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  async function goto(url) {
    await cdp.send('Page.navigate', { url });
    await waitFor(async () => (await cdp.eval('document.readyState')) === 'complete', {
      label: 'load ' + url,
    });
    await sleep(400);
  }

  // 先把主题写进 localStorage，再按同一 origin 打开目标页
  await goto(BASE + '/');
  await cdp.eval(`localStorage.setItem('yd-theme', ${JSON.stringify(THEME)})`);

  for (const route of ROUTES) {
    await goto(BASE + route);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: W,
      height: H,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(300);
    // 触发全部入场动画，避免截到半透明状态
    await cdp.eval(`(async () => {
      [...document.querySelectorAll('.reveal')].forEach((el) => {
        el.style.transitionDelay = '0ms';
        el.classList.add('in');
      });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      await new Promise((r) => setTimeout(r, 700));
      return true;
    })()`);
    const theme = await cdp.eval('document.documentElement.dataset.theme');
    if (CLICK) {
      await cdp.eval(`document.querySelector(${JSON.stringify(CLICK)})?.click()`);
      await sleep(500);
    }
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const name = route.replace(/^\/|\/$/g, '').replace(/\//g, '-') || 'home';
    const file = path.join(SHOTS, `${name}-${theme}-${W}.png`);
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    console.log(`${route} theme=${theme} -> ${path.relative(process.cwd(), file)}`);
  }

  cdp.close();
} finally {
  cleanup();
}
