/** 截「玩法出处」相关的几处：游戏页脚 / 规则页首节 / 游戏厅页脚 / 关于页 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9342;
const BASE = process.env.BASE || 'http://127.0.0.1:5180';
const OUT = 'D:/deepseek hardness/yuandian-blog/shots';
const TMP = 'D:/deepseek hardness/.tooling/gametest/tmp';
fs.mkdirSync(OUT, { recursive: true });

const proc = spawn(
  EDGE,
  ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${TMP}/shot-credit`, '--no-first-run', '--disable-gpu', 'about:blank'],
  { stdio: 'ignore' }
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
let id = 0;
const pending = new Map();
const send = (method, params = {}) => {
  const i = ++id;
  ws.send(JSON.stringify({ id: i, method, params }));
  return new Promise((res, rej) => pending.set(i, { res, rej }));
};

try {
  for (let i = 0; i < 50; i++) {
    try {
      await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
      break;
    } catch {
      await sleep(250);
    }
  }
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id).res(m);
      pending.delete(m.id);
    }
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });

  async function view(w, h) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  }
  async function go(url) {
    await send('Page.navigate', { url });
    await sleep(1200);
    await send('Runtime.evaluate', { expression: "localStorage.clear(); document.documentElement.dataset.theme='light'; 1" });
    await sleep(300);
    // 触发 reveal
    await send('Runtime.evaluate', { expression: 'window.scrollTo(0, document.body.scrollHeight); 1' });
    await sleep(700);
    await send('Runtime.evaluate', { expression: 'window.scrollTo(0, 0); 1' });
    await sleep(500);
  }
  async function cap(name, opts = {}) {
    const params = { format: 'png' };
    if (opts.clip) params.clip = { ...opts.clip, scale: 1 };
    else params.captureBeyondViewport = true;
    const r = await send('Page.captureScreenshot', params);
    fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.result.data, 'base64'));
    console.log('  →', name + '.png');
  }
  async function clipOf(sel) {
    const r = await send('Runtime.evaluate', {
      expression: `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.left + scrollX) - 40, y: Math.round(b.top + scrollY) - 40, width: Math.min(Math.round(b.width) + 80, 1440), height: Math.round(b.height) + 80 }; })()`,
      returnByValue: true,
    });
    return r.result.result.value;
  }

  await view(1440, 900);

  // 1. 游戏厅页脚出处
  await go(`${BASE}/games/`);
  const hallClip = await clipOf('.hall-credit');
  if (hallClip) await cap('credit-hall', { clip: hallClip });

  // 2. 游戏页页脚出处
  await go(`${BASE}/games/chuange/`);
  const gameClip = await clipOf('.credit');
  if (gameClip) await cap('credit-game', { clip: gameClip });
  await cap('chuange-full-1440');

  // 3. 规则页首节
  await go(`${BASE}/games/chuange/rules/`);
  const secClip = await clipOf('#origin');
  if (secClip) {
    secClip.height = Math.min(secClip.height, 1500);
    await cap('credit-rules', { clip: secClip });
  }

  // 4. 关于页新增小节
  await go(`${BASE}/about/`);
  const aboutClip = await clipOf('h2');
  await send('Runtime.evaluate', {
    expression: `(() => { const hs=[...document.querySelectorAll('h2')]; const t=hs.find(h=>h.textContent.includes('游戏的来路')); if(t){const b=t.getBoundingClientRect(); window.scrollTo(0, scrollY + b.top - 80);} return 1; })()`,
  });
  await sleep(600);
  const st = await send('Runtime.evaluate', {
    expression: `(() => { const hs=[...document.querySelectorAll('h2')]; const t=hs.find(h=>h.textContent.includes('游戏的来路')); if(!t) return null; const n=t.nextElementSibling; const b=t.getBoundingClientRect(); return { x: 60, y: Math.round(b.top) - 20, width: 900, height: 300 }; })()`,
    returnByValue: true,
  });
  if (st.result.result.value) await cap('credit-about', { clip: st.result.result.value });

  // 5. 深色下的游戏页页脚
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await go(`${BASE}/games/chuange/`);
  await send('Runtime.evaluate', { expression: `document.documentElement.dataset.theme='dark'; 1` });
  await sleep(400);
  const darkClip = await clipOf('.credit');
  if (darkClip) await cap('credit-game-dark', { clip: darkClip });
  await cap('chuange-dark-1440');
} catch (e) {
  console.log('ERR', e.message);
} finally {
  try {
    ws?.close();
  } catch {}
  proc.kill();
  setTimeout(() => process.exit(0), 400);
}
