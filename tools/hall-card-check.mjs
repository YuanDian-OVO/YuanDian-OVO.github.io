// 游戏厅卡片式布局自检：列数、卡片结构、响应式、截图
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = process.argv.find((a) => a.startsWith('--port='))?.split('=')[1] || '5180';
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = process.argv.includes('--shots');
const PROFILE = path.join(__dirname, '.edge-hall-profile');
const DEBUG_PORT = 9430;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function ok(cond, msg, extra = '') {
  if (cond) { pass++; console.log('  ok  ' + msg); }
  else { fail++; console.log('FAIL  ' + msg + (extra ? ' :: ' + extra : '')); }
}
async function waitFor(fn, timeout = 30000, label = 'condition') {
  const t0 = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch {}
    if (Date.now() - t0 > timeout) throw new Error('timeout waiting for ' + label);
    await sleep(200);
  }
}

fs.rmSync(PROFILE, { recursive: true, force: true });
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--hide-scrollbars', `--remote-debugging-port=${DEBUG_PORT}`,
  `--user-data-dir=${PROFILE}`, '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });
const cleanup = () => {
  try { edge.kill(); } catch {}
  setTimeout(() => {
    try { process.kill(edge.pid, 'SIGKILL'); } catch {}
    try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch {}
  }, 500);
};
process.on('exit', cleanup);

const target = await waitFor(async () => {
  const r = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
  const list = await r.json();
  return list.find((t) => t.type === 'page');
}, 30000, 'edge devtools');

// 极简 CDP WebSocket 客户端（Node 24 全局 WebSocket）
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
function send(method, params = {}) {
  return new Promise((resolve) => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
}
async function goto(url) {
  await send('Page.navigate', { url });
  await waitFor(async () => {
    const r = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
    return r.result?.result?.value === 'complete';
  }, 20000, 'load ' + url);
  await sleep(300);
}
async function evalJs(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
  return r.result?.result?.value;
}
async function setViewport(w, h) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const f = path.join(__dirname, 'shots', name + '.png');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, Buffer.from(r.result.data, 'base64'));
  console.log('  shot  ' + name + '.png');
}

await send('Page.enable');
await send('Runtime.enable');

console.log('== 1440 三列 ==');
await setViewport(1440, 1000);
await goto(BASE + '/games/');
const desk = await evalJs(`(() => {
  const hall = document.querySelector('.hall');
  const cs = getComputedStyle(hall);
  const cards = [...document.querySelectorAll('.hall-card')];
  const art = document.querySelector('.hall-art');
  const first = cards[0].getBoundingClientRect();
  const second = cards[1]?.getBoundingClientRect();
  return {
    cols: cs.gridTemplateColumns.split(' ').length,
    cardCount: cards.length,
    artHeight: Math.round(art.getBoundingClientRect().height),
    firstWidth: Math.round(first.width),
    sideBySide: second ? Math.abs(second.top - first.top) < 5 && second.left > first.left : false,
    titleSize: getComputedStyle(document.querySelector('.hall-title')).fontSize,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 2,
  };
})()`);
console.log('  ', JSON.stringify(desk));
ok(desk.cols === 3, '1440 三列网格', String(desk.cols));
ok(desk.cardCount >= 8, '卡片数 ≥ 8', String(desk.cardCount));
ok(desk.sideBySide, '卡片横向并排（卡片式而非列表式）');
ok(desk.artHeight >= 100 && desk.artHeight <= 200, '封面图在上、高度合理', String(desk.artHeight));
ok(desk.titleSize === '22px', '标题字号 22px', desk.titleSize);
ok(!desk.overflow, '无横向溢出');
if (SHOTS) await shot('hall-card-1440');

console.log('== 800 两列 ==');
await setViewport(800, 1000);
await goto(BASE + '/games/');
const tab = await evalJs(`(() => {
  const cs = getComputedStyle(document.querySelector('.hall'));
  return { cols: cs.gridTemplateColumns.split(' ').length,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 2 };
})()`);
console.log('  ', JSON.stringify(tab));
ok(tab.cols === 2, '800 两列', String(tab.cols));
ok(!tab.overflow, '800 无横向溢出');
if (SHOTS) await shot('hall-card-800');

console.log('== 390 单列 ==');
await setViewport(390, 900);
await goto(BASE + '/games/');
const mob = await evalJs(`(() => {
  const cs = getComputedStyle(document.querySelector('.hall'));
  return { cols: cs.gridTemplateColumns.split(' ').length,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 2 };
})()`);
console.log('  ', JSON.stringify(mob));
ok(mob.cols === 1, '390 单列', String(mob.cols));
ok(!mob.overflow, '390 无横向溢出');
if (SHOTS) await shot('hall-card-390');

console.log(`\n== 结果：${pass} passed, ${fail} failed ==`);
ws.close();
process.exit(fail ? 1 : 0);
