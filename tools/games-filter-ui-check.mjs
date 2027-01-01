// 游戏厅标签筛选 + 磁带选关面板 · 浏览器交互自检
// 跑法：node tools/games-filter-ui-check.mjs --port=5180
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:\\\\\\\\Program Files (x86)\\\\\\\\Microsoft\\\\\\\\Edge\\\\\\\\Application\\\\\\\\msedge.exe';
const PORT = process.argv.find((a) => a.startsWith('--port='))?.split('=')[1] || '5180';
const BASE = `http://127.0.0.1:${PORT}`;
const PROFILE = path.join(__dirname, '.edge-games-filter-profile');
const DEBUG_PORT = 9433;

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
  await sleep(80);
}

await send('Page.enable');
await send('Runtime.enable');

// ========== 游戏厅标签筛选 ==========
await goto(`${BASE}/games/`);

const chipCount = await evalJs(`document.querySelectorAll('#game-chips .chip').length`);
ok(chipCount > 1, '标签筛选按钮有多个（含「全部」+标签）', 'count=' + chipCount);
const allCount = await evalJs(`document.querySelector('#game-count').textContent`);
const total = await evalJs(`document.querySelectorAll('#hall .hall-card:not([data-soon])').length`);
ok(total > 0 && allCount.trim() === `${total} 款小游戏`, `初始显示 ${total} 款游戏`, allCount);

// 点「数学」标签
await evalJs(`[...document.querySelectorAll('#game-chips .chip')].find(b=>b.dataset.tag==='数学').click()`);
await sleep(120);
const mathCount = await evalJs(`[...document.querySelectorAll('#hall .hall-card:not([data-soon])')].filter(c=>!c.hidden).length`);
ok(mathCount >= 2 && mathCount < total, `点「数学」后只显示部分游戏 (${mathCount}/${total})`);
ok((await evalJs(`document.querySelector('#game-count').textContent`)).includes(`${mathCount}`), '计数文案同步');
ok((await evalJs(`document.querySelector('[data-tag="数学"]').getAttribute('aria-pressed')`)) === 'true', '按钮 aria-pressed 更新');

// 再点「全部」恢复
await evalJs(`document.querySelector('[data-tag="all"]').click()`);
await sleep(80);
ok((await evalJs(`[...document.querySelectorAll('#hall .hall-card:not([data-soon])')].filter(c=>!c.hidden).length`)) === total, '「全部」恢复所有游戏');

// 搜索
await evalJs(`(() => { const i = document.querySelector('#game-search'); i.value = '磁带'; i.dispatchEvent(new Event('input',{bubbles:true})); })()`);
await sleep(250);
const searchShown = await evalJs(`[...document.querySelectorAll('#hall .hall-card:not([data-soon])')].filter(c=>!c.hidden).length`);
ok(searchShown === 1, `搜索「磁带」只匹配 1 款 (${searchShown})`);
await evalJs(`document.querySelector('#game-search').value=''`);
await evalJs(`document.querySelector('#game-search').dispatchEvent(new Event('input',{bubbles:true}))`);
await sleep(250);

// ============ 磁带选关面板 ============
await goto(`${BASE}/games/tape/`);
await evalJs(`localStorage.setItem('yd-tape', JSON.stringify({unlocked:3, completed:{0:true,1:true}, current:2}))`);
await goto(`${BASE}/games/tape/`);
await sleep(300);

// 选关按钮存在
ok((await evalJs(`!!document.querySelector('#levelBtn')`)), '顶部有选关按钮');
ok((await evalJs(`document.querySelector('#levels').hidden`)), '选关面板默认隐藏');
await evalJs(`document.querySelector('#levelBtn').click()`);
await sleep(80);
ok((await evalJs(`!document.querySelector('#levels').hidden`)), '点按钮展开选关面板');

const gridInfo = await evalJs(`(() => {
  const bs = [...document.querySelectorAll('#levelGrid .tp-level-btn')];
  return {
    n: bs.length,
    disabled: bs.map((b,i)=> b.disabled ? i : -1).filter(i=>i>=0),
    done: bs.map((b,i)=> b.classList.contains('is-done') ? i : -1).filter(i=>i>=0),
    current: bs.findIndex(b=>b.classList.contains('is-current')),
  };
})()`);
ok(gridInfo.n === 10, `选关面板列出 10 关 (${gridInfo.n})`);
ok(gridInfo.disabled.length === 7, `未解锁的 7 关禁用 (${JSON.stringify(gridInfo.disabled)})`);
ok(gridInfo.done.length === 2, `已通关 2 关打勾 (${JSON.stringify(gridInfo.done)})`);
ok(gridInfo.current === 2, `当前第 3 关高亮 (${gridInfo.current})`);

// 点已通关的第 1 关重玩
await evalJs(`document.querySelectorAll('#levelGrid .tp-level-btn')[0].click()`);
await sleep(200);
ok((await evalJs(`document.querySelector('#badge').textContent`)) === '01', '点已通关关卡跳到第 1 关（重玩）');
ok((await evalJs(`document.querySelector('#levels').hidden`)), '选关后自动收起面板');
ok((await evalJs(`document.querySelector('#levelName').textContent`)) === '空位', '关卡名正确');

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
cleanup();
process.exit(fail > 0 ? 1 : 0);
