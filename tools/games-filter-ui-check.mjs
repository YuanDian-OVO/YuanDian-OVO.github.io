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

const chipCount = await evalJs(`document.querySelectorAll('#game-chips .pv-chip').length`);
ok(chipCount > 1, '标签筛选按钮有多个（含「全部」+标签）', 'count=' + chipCount);
const allCount = await evalJs(`document.querySelector('#game-count').textContent`);
const total = await evalJs(`document.querySelectorAll('#game-list .pv-game[data-game]').length`);
ok(total > 0 && allCount.trim() === `${total} 款小游戏`, `初始显示 ${total} 款游戏`, allCount);

// 「更多」收拢：单款标签默认收起，点开可筛，筛完位置不把下面的列表推走
const moreInit = await evalJs(`(() => {
  const more = document.querySelector('#game-more');
  const panel = document.querySelector('#game-more-panel');
  if (!more || !panel) return null;
  return {
    open: more.open,
    rare: [...panel.querySelectorAll('button.pv-chip[data-tag]')].length,
    rareVisible: [...panel.querySelectorAll('button.pv-chip[data-tag]')].filter(b => b.checkVisibility()).length,
    rareRects: [...panel.querySelectorAll('button.pv-chip[data-tag]')].filter(b => b.getClientRects().length).length,
    commonOk: [...document.querySelectorAll('#game-chips > button.pv-chip[data-tag]')]
      .filter(b => b.dataset.tag !== 'all')
      .every(b => Number(b.querySelector('.pv-chip-count').textContent) > 1),
  };
})()`);
ok(Boolean(moreInit), '有「更多」收拢入口');
ok(moreInit && moreInit.open === false, '「更多」默认收起');
ok(moreInit && moreInit.rare > 0 && moreInit.rareVisible === 0, `单款标签 ${moreInit?.rare} 个都收在「更多」里`, JSON.stringify(moreInit));
ok(moreInit && moreInit.commonOk, '主行只留 ≥2 款的常用标签');

const headBefore = await evalJs(`Math.round(document.querySelector('#game-list').getBoundingClientRect().top)`);
await evalJs(`document.querySelector('#game-more-btn').click()`);
await sleep(120);
ok(await evalJs(`document.querySelector('#game-more').open === true`), '点「更多」展开面板');
ok((await evalJs(`[...document.querySelectorAll('#game-more-panel button.pv-chip[data-tag]')].filter(b => b.getClientRects().length).length`)) === moreInit?.rare, '展开后能看到全部单款标签');
ok((await evalJs(`Math.round(document.querySelector('#game-list').getBoundingClientRect().top)`)) === headBefore, '展开面板不把下面的游戏列表推走');

// 用键盘 Esc 收起
await evalJs(`document.querySelector('#game-more-btn').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
await sleep(100);
ok(await evalJs(`document.querySelector('#game-more').open === false`), 'Esc 收起「更多」');
ok((await evalJs(`document.activeElement && document.activeElement.id`)) === 'game-more-btn', 'Esc 收起后焦点回到「更多」');

// 展开 → 选「速算」：只剩一款，面板收起，入口显示当前筛选
await evalJs(`document.querySelector('#game-more-btn').click()`);
await sleep(80);
await evalJs(`document.querySelector('#game-more-panel button[data-tag="速算"]').click()`);
await sleep(120);
const rarePick = await evalJs(`(() => {
  const visible = [...document.querySelectorAll('#game-list .pv-game[data-game]')].filter(c => !c.hidden);
  const more = document.querySelector('#game-more');
  return {
    open: more.open,
    shown: visible.length,
    hasTag: visible.length === 1 && (visible[0].dataset.tags || '').split(' ').includes('速算'),
    label: document.querySelector('#game-more-label').textContent.trim(),
    pressed: document.querySelector('#game-more-panel button[data-tag="速算"]').getAttribute('aria-pressed'),
    active: more.classList.contains('is-active'),
    count: document.querySelector('#game-count').textContent.trim(),
    focus: document.activeElement && document.activeElement.id,
    aria: document.querySelector('#game-more-btn').getAttribute('aria-label'),
  };
})()`);
ok(rarePick.open === false, '选单款标签后面板自动收起');
ok(rarePick.shown === 1 && rarePick.hasTag, '「速算」只筛出对应的一款');
ok(rarePick.pressed === 'true', '单款标签 aria-pressed 更新');
ok(rarePick.label === '速算' && rarePick.active, '收起后入口显示当前选中的「速算」');
ok(rarePick.aria && rarePick.aria.includes('速算'), '入口无障碍名称包含当前筛选');
ok(rarePick.count === '找到 1 款游戏', '计数文案同步单款筛选');
ok(rarePick.focus === 'game-more-btn', '选后面板关闭时焦点回到入口');

// 点外面也收起
await evalJs(`document.querySelector('#game-more-btn').click()`);
await sleep(80);
await evalJs(`document.querySelector('.pv-head h1').click()`);
await sleep(100);
ok(await evalJs(`document.querySelector('#game-more').open === false`), '点面板外面收起');

// 「全部」把入口复位
await evalJs(`document.querySelector('#game-chips button[data-tag="all"]').click()`);
await sleep(100);
const moreReset = await evalJs(`(() => ({
  label: document.querySelector('#game-more-label').textContent.trim(),
  count: document.querySelector('#game-more-count').textContent.trim(),
  active: document.querySelector('#game-more').classList.contains('is-active'),
  shown: [...document.querySelectorAll('#game-list .pv-game[data-game]')].filter(c => !c.hidden).length,
}))()`);
ok(moreReset.label === '更多' && moreReset.count === String(moreInit?.rare) && !moreReset.active, '「全部」恢复入口为「更多 + 标签数」');
ok(moreReset.shown === total, '「全部」恢复所有游戏');

// 点「数学」标签
await evalJs(`[...document.querySelectorAll('#game-chips .pv-chip')].find(b=>b.dataset.tag==='数学').click()`);
await sleep(120);
const mathCount = await evalJs(`[...document.querySelectorAll('#game-list .pv-game[data-game]')].filter(c=>!c.hidden).length`);
ok(mathCount >= 2 && mathCount < total, `点「数学」后只显示部分游戏 (${mathCount}/${total})`);
ok((await evalJs(`document.querySelector('#game-count').textContent`)).includes(`${mathCount}`), '计数文案同步');
ok((await evalJs(`document.querySelector('[data-tag="数学"]').getAttribute('aria-pressed')`)) === 'true', '按钮 aria-pressed 更新');

// 再点「全部」恢复
await evalJs(`document.querySelector('[data-tag="all"]').click()`);
await sleep(80);
ok((await evalJs(`[...document.querySelectorAll('#game-list .pv-game[data-game]')].filter(c=>!c.hidden).length`)) === total, '「全部」恢复所有游戏');

// 搜索
await evalJs(`(() => { const i = document.querySelector('#game-search'); i.value = '磁带'; i.dispatchEvent(new Event('input',{bubbles:true})); })()`);
await sleep(250);
const searchShown = await evalJs(`[...document.querySelectorAll('#game-list .pv-game[data-game]')].filter(c=>!c.hidden).length`);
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
