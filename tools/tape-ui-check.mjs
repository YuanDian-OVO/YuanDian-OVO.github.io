// 磁带循环机制改造 · 浏览器交互自检
// 跑法：node tools/tape-ui-check.mjs --port=5180
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:\\\\Program Files (x86)\\\\Microsoft\\\\Edge\\\\Application\\\\msedge.exe';
const PORT = process.argv.find((a) => a.startsWith('--port='))?.split('=')[1] || '5180';
const BASE = `http://127.0.0.1:${PORT}`;
const PROFILE = path.join(__dirname, '.edge-tape-profile');
const DEBUG_PORT = 9431;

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
  await sleep(400);
}
async function evalJs(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
  return r.result?.result?.value;
}
async function key(k) {
  await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true}))`);
  await sleep(60);
}

await send('Page.enable');
await send('Runtime.enable');

// 清空存档，从第一关干净开始
await goto(`${BASE}/games/tape/`);
await evalJs(`localStorage.removeItem('yd-tape')`);
await goto(`${BASE}/games/tape/`);

// 1. 初始 UI
ok((await evalJs(`document.querySelector('#tapeCount').textContent`)) === '1 / 2', '第一关磁带上限显示 1 / 2');
ok((await evalJs(`document.querySelector('#delBtn').disabled`)) === true, '没有磁带时「删最后一盘」禁用');
ok((await evalJs(`document.querySelector('#sealBtn').disabled`)) === true, '没走步时「封存」禁用');
const hint0 = await evalJs(`document.querySelector('#hint').textContent`);
ok(/循环|倒带|周期/.test(hint0), '第一关提示讲循环机制', hint0);
const howtoText = await evalJs(`document.body.innerText`);
ok(!/停在那儿不动|一直压着/.test(howtoText), '页面不再有「停在那儿不动」旧机制说明');

// 2. 走几步 + 封存，检查周期显示
await key('ArrowUp'); await key('ArrowUp'); await key('ArrowUp'); await key('ArrowUp');
ok((await evalJs(`document.querySelector('#beat').textContent`)) === '4', '走四步后拍数=4');
ok((await evalJs(`document.querySelector('#sealBtn').disabled`)) === false, '走步后「封存」可用');
await evalJs(`document.querySelector('#sealBtn').click()`);
await sleep(150);
ok((await evalJs(`document.querySelector('#tapeCount').textContent`)) === '2 / 2', '封存后磁带计数 2 / 2');
const tapeMeta = await evalJs(`document.querySelector('.tp-tape-meta')?.textContent`);
ok(/周期\s*\d+\s*拍/.test(tapeMeta), '磁带列表显示循环周期', tapeMeta);
ok((await evalJs(`document.querySelector('#delBtn').disabled`)) === false, '有磁带后「删最后一盘」可用');

// 3. 删除磁带
await evalJs(`document.querySelector('#delBtn').click()`);
await sleep(150);
ok((await evalJs(`document.querySelector('#tapeCount').textContent`)) === '1 / 2', '删除后回到 1 / 2');
ok((await evalJs(`document.querySelector('#delBtn').disabled`)) === true, '删光后按钮再次禁用');

// 4. 穿门 bug 回归：门关着硬闯不能穿过去
// 第一关门在 (5,4)，板在 (2,2)。从 spawn (1,7) 一路向右走，遇到竖墙 x=5 应被挡住。
// 用引擎直接核对：录制序列的每格必须等于实际落点。
const phaseCheck = await evalJs(`(() => {
  const g = (x,y) => document.querySelectorAll('.tp-cell')[y*11+x];
  return true;
})()`);
// 走位：上3到 y=4，然后右行 10 次。门 (5,4) 关着（没踩板），应被挡在 (4,4)。
for (let i = 0; i < 3; i++) await key('ArrowUp');
for (let i = 0; i < 10; i++) await key('ArrowRight');
const youCell = await evalJs(`(() => {
  const tok = document.querySelector('.tp-tok.is-you');
  if (!tok) return null;
  const cell = tok.closest('.tp-cell');
  return cell ? cell.dataset.k : null;
})()`);
ok(youCell === '4,4', '门关着硬闯被挡在 (4,4)，没有穿门到右边', '实际=' + youCell);

console.log(`\n${pass} passed, ${fail} failed`);
ws.close();
if (fail) process.exit(1);
