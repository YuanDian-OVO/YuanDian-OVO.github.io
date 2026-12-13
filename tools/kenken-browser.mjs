// 算式数独专项浏览器自检（不依赖共享 verify.js，避免并发写入干扰）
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
const PROFILE = path.join(__dirname, '.edge-kenken-profile');
const DEBUG_PORT = 9422;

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

let id = 0;
const pending = new Map();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
  }
};
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params }));
    setTimeout(() => {
      if (pending.has(n)) { pending.delete(n); reject(new Error('timeout ' + method)); }
    }, 30000);
  });
}
async function evaluate(expr) {
  const r = await send('Runtime.evaluate', {
    expression: expr, returnByValue: true, awaitPromise: true, userGesture: true,
  });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function goto(url) {
  await send('Page.navigate', { url });
  await waitFor(async () => (await evaluate('document.readyState')) === 'complete', 15000, 'page load');
  await sleep(200);
}
await send('Page.enable');
await send('Runtime.enable');

const errors = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.exceptionThrown') {
    errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  }
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
    errors.push(m.params.entry.text + ' @ ' + (m.params.entry.url || ''));
  }
});

try {
  await goto(BASE + '/games/kenken/');
  const info = await evaluate(`(() => ({
    title: document.title,
    h1: document.querySelector('h1')?.textContent.trim(),
    modes: [...document.querySelectorAll('.kk-mode')].map(b => b.dataset.start),
    menuShown: !document.getElementById('kkMenu').hidden,
  }))()`);
  ok(info.title.startsWith('算式数独'), '标题正确', info.title);
  ok(info.modes.join('/') === 'easy/normal/hard', '三档难度', info.modes.join('/'));
  ok(info.menuShown, '初始显示难度菜单');

  await evaluate(`document.querySelector('.kk-mode[data-start="easy"]').click()`);
  await sleep(300);
  const board = await evaluate(`(() => ({
    cells: document.querySelectorAll('.kk-cell').length,
    nums: document.querySelectorAll('.kk-num').length,
    given: document.querySelectorAll('.kk-cell.is-given').length,
    labels: document.querySelectorAll('.kk-cage-label').length,
    playShown: !document.getElementById('kkPlay').hidden,
    boxShadow: getComputedStyle(document.querySelector('.kk-cell')).boxShadow,
  }))()`);
  ok(board.cells === 16, '4×4 共 16 格', JSON.stringify(board));
  ok(board.nums === 4, '数字键 1..4', String(board.nums));
  ok(board.given >= 1, '单格笼已预填', String(board.given));
  ok(board.labels >= 4, '每笼一个标签', String(board.labels));
  ok(board.playShown, '切到对局界面');
  ok(board.boxShadow.includes('inset'), '笼边界已绘制', board.boxShadow);

  // 填数：点第一个非给定格 -> 按键盘 2
  await evaluate(`(() => {
    const free = [...document.querySelectorAll('.kk-cell')].find(c => !c.classList.contains('is-given'));
    free.click();
  })()`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: '2', code: 'Digit2', text: '2' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: '2', code: 'Digit2' });
  await sleep(150);
  const filled = await evaluate(`document.querySelector('.kk-cell.is-selected .kk-val').textContent`);
  ok(filled === '2', '键盘填数生效', String(filled));

  // 清除
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace' });
  await sleep(100);
  const cleared = await evaluate(`document.querySelector('.kk-cell.is-selected .kk-val').textContent`);
  ok(cleared === '', '退格清除生效', String(cleared));

  // 候选模式
  await evaluate(`document.getElementById('kkNote').click()`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: '3', code: 'Digit3', text: '3' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: '3', code: 'Digit3' });
  await sleep(100);
  const note = await evaluate(`document.querySelector('.kk-cell.is-selected .kk-notes').textContent`);
  ok(note === '3', '候选数记录生效', String(note));

  // 提示会填一格
  const beforeHint = await evaluate(`[...document.querySelectorAll('.kk-cell .kk-val')].filter(e => e.textContent).length`);
  await evaluate(`document.getElementById('kkHint').click()`);
  await sleep(100);
  const afterHint = await evaluate(`[...document.querySelectorAll('.kk-cell .kk-val')].filter(e => e.textContent).length`);
  ok(afterHint === beforeHint + 1, '提示填一格', `${beforeHint} -> ${afterHint}`);

  // 换一题：重开后计时归零、盘面重来
  await evaluate(`document.getElementById('kkNew').click()`);
  await sleep(200);
  const afterNew = await evaluate(`(() => ({
    time: document.getElementById('kkTime').textContent,
    given: document.querySelectorAll('.kk-cell.is-given').length,
  }))()`);
  ok(afterNew.time === '00:00', '换一题计时归零', afterNew.time);

  // 返回菜单
  await evaluate(`document.getElementById('kkBack').click()`);
  await sleep(100);
  ok(await evaluate(`!document.getElementById('kkMenu').hidden`), '返回难度菜单');

  // 规则页
  await goto(BASE + '/games/kenken/rules/');
  const rules = await evaluate(`(() => ({
    title: document.title,
    sections: document.querySelectorAll('.rule-sec').length,
  }))()`);
  ok(rules.title.startsWith('算式数独'), '规则页标题', rules.title);

  if (SHOTS) {
    await goto(BASE + '/games/kenken/');
    await evaluate(`document.querySelector('.kk-mode[data-start="easy"]').click()`);
    await sleep(300);
    await send('Page.captureScreenshot', { format: 'png' }).then((r) => {
      fs.writeFileSync(path.join(__dirname, 'shots', 'game-kenken-1440.png'), Buffer.from(r.data, 'base64'));
      console.log('  shot  game-kenken-1440.png');
    });
  }

  ok(errors.length === 0, '无浏览器控制台错误', errors.join(' | '));
} catch (e) {
  fail++;
  console.log('FAIL  异常: ' + e.message);
}

console.log(`\n${pass} passed, ${fail} failed`);
ws.close();
process.exit(fail ? 1 : 0);
