/**
 * 进位页面 UI 回归：用 Edge headless + CDP 起一个本地静态服务，检查
 * 1) 每日补给领取后按钮立刻变「已领取」并禁用，刷新后仍保持；
 * 2) 挑战 / 自动化 / 飞升分栏，只显示当前一栏。
 * 用法：node tests/test-carry-ui.mjs [--port=5191]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT_ARG = process.argv.find((a) => a.startsWith('--port='));
const PORT = PORT_ARG ? PORT_ARG.split('=')[1] : '5191';
const BASE = `http://127.0.0.1:${PORT}`;
const PROFILE = path.join(__dirname, '.edge-profile-carry-ui');
const DEBUG_PORT = 9417;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, { timeout = 20000, interval = 200, label = 'condition' } = {}) {
  const t0 = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch {}
    if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${label}`);
    await sleep(interval);
  }
}

// 极简静态文件服务（只服务 dist，够测试用）
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
const server = (await import('node:http')).createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(dist, p);
  if (!file.startsWith(dist) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(Number(PORT), '127.0.0.1', r));

fs.rmSync(PROFILE, { recursive: true, force: true });
const edge = (await import('node:child_process')).spawn(
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--remote-debugging-port=9412`, `--user-data-dir=${PROFILE}`, '--window-size=1440,1000', 'about:blank'],
  { stdio: 'ignore' }
);
const cleanup = () => { try { edge.kill(); } catch {} try { server.close(); } catch {} setTimeout(() => { try { process.kill(edge.pid, 'SIGKILL'); } catch {} try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch {} }, 500); };
process.on('exit', cleanup);

const targets = await waitFor(async () => {
  const r = await fetch('http://127.0.0.1:9412/json/list');
  const list = await r.json();
  return list.find((t) => t.type === 'page');
}, { label: 'edge devtools' });

const ws = new WebSocket(targets.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const pending = new Map();
const consoleErrors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m.result); pending.delete(m.id);
  } else if (m.method === 'Runtime.exceptionThrown') {
    consoleErrors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  }
};
function send(method, params = {}) {
  const id = ++seq;
  return new Promise((r) => { pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
}
async function evalJs(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url: `${BASE}/games/carry/` });
await waitFor(async () => (await evalJs('document.readyState')) === 'complete', { label: 'carry page load' });
await new Promise((r) => setTimeout(r, 400));

// 1) 元进度分栏
const tabs = await evalJs(`(() => {
  const tabs = [...document.querySelectorAll('#metaTabs [data-tab]')].map(b => b.dataset.tab);
  const panels = [...document.querySelectorAll('[data-panel]')].map(p => ({ name: p.dataset.panel, hidden: p.hidden }));
  return { tabs, panels };
})()`);
check('元进度有三个分栏', tabs.tabs.join(',') === 'challenge,automation,ascension', JSON.stringify(tabs.tabs));
check('默认只显示挑战栏', tabs.panels.filter(p => !p.hidden).map(p => p.name).join(',') === 'challenge', JSON.stringify(tabs.panels));

const switchResult = await evalJs(`(() => {
  document.querySelector('[data-tab="ascension"]').click();
  const shown = [...document.querySelectorAll('[data-panel]')].filter(p => !p.hidden).map(p => p.dataset.panel);
  const active = [...document.querySelectorAll('#metaTabs [data-tab]')].filter(b => b.classList.contains('is-active')).map(b => b.dataset.tab);
  return { shown, active };
})()`);
check('点击可切换飞升栏', switchResult.shown.join(',') === 'ascension' && switchResult.active.join(',') === 'ascension', JSON.stringify(switchResult));

// 2) 每日补给领取后应立刻禁用
await evalJs(`localStorage.clear(); location.reload();`);
await waitFor(async () => (await evalJs('document.readyState')) === 'complete', { label: 'carry reload' });
await new Promise((r) => setTimeout(r, 400));

const before = await evalJs(`(() => { const b = document.querySelector('#dailyBtn'); return { disabled: b.disabled, text: b.textContent }; })()`);
check('新档每日补给可领', before.disabled === false && before.text === '领取', JSON.stringify(before));

await evalJs(`document.querySelector('#dailyBtn').click()`);
await new Promise((r) => setTimeout(r, 250));
const after = await evalJs(`(() => { const b = document.querySelector('#dailyBtn'); return { disabled: b.disabled, text: b.textContent, chips: window.__carry?.state?.chips, note: document.querySelector('#dailyNote').textContent }; })()`);
check('领取后按钮变为已领取', after.disabled === true && after.text === '已领取', JSON.stringify(after));
check('领取后晶片 +1', after.chips === 1, JSON.stringify(after));
check('领取后显示今日已领', after.note.includes('今日已领'), JSON.stringify(after));

await evalJs(`location.reload()`);
await waitFor(async () => (await evalJs('document.readyState')) === 'complete', { label: 'carry reload 2' });
await new Promise((r) => setTimeout(r, 400));
const reloaded = await evalJs(`(() => { const b = document.querySelector('#dailyBtn'); return { disabled: b.disabled, text: b.textContent }; })()`);
check('刷新后仍为已领取', reloaded.disabled === true && reloaded.text === '已领取', JSON.stringify(reloaded));
check('无控制台报错', consoleErrors.length === 0, consoleErrors.join(' | '));

function check(name, ok, detail) {
  if (ok) console.log('  ✓ ' + name);
  else { console.error('  ✗ ' + name + ' — ' + detail); process.exitCode = 1; }
}
console.log('\n=== 进位 UI 自检结束 ===');
ws.close();
cleanup();
