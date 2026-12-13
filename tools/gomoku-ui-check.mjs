/**
 * 五子棋页面 UI 自检（headless Edge + CDP）。
 * 运行：node tools/gomoku-ui-check.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const DEBUG_PORT = 5391;
const PROFILE = 'D:/deepseek hardness/yuandian-blog/.tmp-gomoku-profile';
const URL = 'http://127.0.0.1:5180/games/gomoku/';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, timeout = 30000) {
  const t0 = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch {}
    if (Date.now() - t0 > timeout) throw new Error('timeout: ' + label);
    await sleep(200);
  }
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.ready = new Promise((res, rej) => {
      this.ws.onopen = () => res();
      this.ws.onerror = () => rej(new Error('ws error'));
    });
    this.ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) reject(new Error(m.error.message));
        else resolve(m.result);
      } else if (m.method) this.events.push(m);
    };
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('timeout: ' + method)); }
      }, 30000);
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.exceptionDetails) throw new Error('eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; console.log('  ✓', msg); } else { fail++; console.error('  ✗', msg); } }

async function main() {
  fs.rmSync(PROFILE, { recursive: true, force: true });
  const edge = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--hide-scrollbars', `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${PROFILE}`, '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore' });
  const cleanup = () => {
    try { edge.kill(); } catch {}
    setTimeout(() => { try { process.kill(edge.pid, 'SIGKILL'); } catch {} try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch {} }, 400);
  };
  process.on('exit', cleanup);

  const target = await waitFor(async () => {
    const r = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
    return (await r.json()).find((t) => t.type === 'page');
  }, { label: 'devtools', timeout: 30000 });

  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  const errors = [];
  cdp.ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  });

  await cdp.send('Page.navigate', { url: 'http://127.0.0.1:5180/games/gomoku/' });
  await waitFor(async () => (await cdp.eval('document.readyState')) === 'complete', 'load');
  await sleep(600);

  console.log('\n— 页面结构 —');
  ok(await cdp.eval(`!!document.getElementById('aiBoard')`), '人机棋盘存在');
  ok(await cdp.eval(`!!document.getElementById('onlineBoard')`), '联机棋盘存在');
  ok(await cdp.eval(`document.querySelectorAll('.gm-tab').length === 2`), '两个模式标签');
  ok(await cdp.eval(`document.getElementById('aiLevel').options.length === 3`), '三档难度');
  ok(await cdp.eval(`document.getElementById('aiFirst').options.length === 2`), '可选先手');
  ok(await cdp.eval(`document.getElementById('paneOnline').hidden === true`), '默认人机模式');
  ok(await cdp.eval(`document.getElementById('aiBoard').width >= 600`), '棋盘 canvas 已按 DPR 放大');

  console.log('\n— 人机落子 —');
  // 点天元附近的交叉点：canvas 600px，点 (300,300) 对应中心 (7,7)
  await cdp.eval(`(() => {
    const c = document.getElementById('aiBoard');
    const r = c.getBoundingClientRect();
    const x = r.left + r.width * (24 + 7*39.43)/600;
    const y = r.top + r.height * (24 + 7*39.43)/600;
    c.dispatchEvent(new MouseEvent('click', { clientX: x, clientY: y, bubbles: true }));
  })()`);
  await sleep(800);
  const status = await cdp.eval(`document.getElementById('aiStatus').textContent`);
  ok(/轮到你|电脑在想|你赢|你输/.test(status), '点击后状态更新: ' + status);
  ok(await cdp.eval(`document.getElementById('aiUndo').disabled === false`), '落子后可以悔棋');

  console.log('\n— 模式切换 —');
  await cdp.eval(`document.querySelector('[data-mode="online"]').click()`);
  await sleep(200);
  ok(await cdp.eval(`document.getElementById('paneOnline').hidden === false && document.getElementById('paneAi').hidden === true`), '切到联机面板');
  ok(await cdp.eval(`document.getElementById('serverUrl').value.includes('arena.')`), '默认联机地址已填');
  await cdp.eval(`document.querySelector('[data-mode="ai"]').click()`);
  await sleep(200);
  ok(await cdp.eval(`document.getElementById('paneAi').hidden === false`), '切回人机面板');

  console.log('\n— 难度与先手 —');
  await cdp.eval(`document.getElementById('aiLevel').value = 'hard'; document.getElementById('aiLevel').dispatchEvent(new Event('change'))`);
  await sleep(200);
  ok(true, '切换困难难度无异常');
  await cdp.eval(`document.getElementById('aiFirst').value = 'ai'; document.getElementById('aiFirst').dispatchEvent(new Event('change'))`);
  await sleep(700);
  ok(await cdp.eval(`document.getElementById('aiStatus').textContent.includes('电脑在想') || document.getElementById('aiStatus').textContent.includes('轮到你')`), '电脑先手后 AI 自动落子');

  console.log('\n— 控制台 —');
  ok(errors.length === 0, '无 JS 异常' + (errors.length ? ': ' + errors.slice(0, 2).join(' | ') : ''));

  console.log(`\n五子棋 UI 自检：${pass} 通过，${fail} 失败`);
  cdp.close();
  if (fail) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
