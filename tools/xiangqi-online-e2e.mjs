/**
 * 中国象棋 · 联机对战真实浏览器端到端自检（两个 headless Edge + CDP）。
 *
 * 前置：
 *   1) 静态站：node tools/serve.js 5180（或 dist 已构建）
 *   2) 房间服务：在 realtime/ 下 wrangler dev --port 8788
 *
 * 运行：node tools/xiangqi-online-e2e.mjs
 * 可用环境变量：XQ_ONLINE_A_PORT / XQ_ONLINE_B_PORT / XQ_ARENA / XQ_STATIC_BASE
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.XQ_STATIC_BASE || 'http://127.0.0.1:5180';
const ARENA = process.env.XQ_ARENA || 'http://127.0.0.1:8788';
const PAGE = `${BASE}/games/xiangqi/`;
const SHOTS = path.join(ROOT, 'tools', 'shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = Date.now();

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) {
    pass++;
    console.log('  ✓', msg);
  } else {
    fail++;
    console.error('  ✗', msg);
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
        if (m.error) reject(new Error(m.error.message));
        else resolve(m.result);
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
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.exceptionDetails) throw new Error('eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

class Player {
  constructor(name, port) {
    this.name = name;
    this.port = port;
    this.profile = path.join(ROOT, `.tmp-xiangqi-online-${name.toLowerCase()}-${stamp}`);
    this.edge = null;
    this.cdp = null;
    this.errors = [];
    this.logs = [];
  }

  async launch() {
    this.edge = spawn(
      EDGE,
      [
        '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
        '--hide-scrollbars', `--remote-debugging-port=${this.port}`,
        `--user-data-dir=${this.profile}`, '--window-size=1440,1000', 'about:blank',
      ],
      { stdio: 'ignore' },
    );
    const t0 = Date.now();
    onTarget: for (;;) {
      try {
        const r = await fetch(`http://127.0.0.1:${this.port}/json/list`);
        const list = await r.json();
        const target = list.find((t) => t.type === 'page');
        if (target) {
          this.cdp = new CDP(target.webSocketDebuggerUrl);
          break onTarget;
        }
      } catch {}
      if (Date.now() - t0 > 30000) throw new Error(`${this.name}: 等不到 Edge 调试端口 ${this.port}`);
      await sleep(200);
    }
    await this.cdp.ready;
    await this.cdp.send('Page.enable');
    await this.cdp.send('Runtime.enable');
    await this.cdp.send('Log.enable');
    this.cdp.ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') this.errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') this.logs.push(m.params.args.map((a) => a.value || a.description || '').join(' '));
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') this.logs.push(m.params.entry.text + ' ' + (m.params.entry.url || ''));
    });
    await this.cdp.send('Page.navigate', { url: PAGE });
    await this.waitUntil(async () => (await this.eval('document.readyState')) === 'complete', '页面加载');
    await sleep(800);
  }

  eval(expr) {
    return this.cdp.eval(expr);
  }

  async waitUntil(fn, label, timeout = 20000) {
    const t0 = Date.now();
    for (;;) {
      try {
        const v = await fn();
        if (v) return v;
      } catch {}
      if (Date.now() - t0 > timeout) throw new Error(`${this.name} 超时：${label}`);
      await sleep(120);
    }
  }

  txt(id) {
    return this.eval(`(document.getElementById(${JSON.stringify(id)})?.textContent || '').trim()`);
  }

  async waitText(id, pred, label, timeout) {
    return this.waitUntil(async () => pred(await this.txt(id)), label || `${this.name} #${id}`, timeout);
  }

  async clickSq(x, y) {
    await this.eval(`document.querySelector('.xq-sq[data-x="${x}"][data-y="${y}"]').click()`);
    await sleep(110);
  }

  async click(sel) {
    const done = await this.eval(`(() => { const n = document.querySelector(${JSON.stringify(sel)}); if (!n) return false; n.click(); return true; })()`);
    if (!done) throw new Error(`${this.name}: 找不到 ${sel}`);
    await sleep(110);
  }

  async shot(name) {
    const res = await this.cdp.send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(SHOTS, name);
    fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
    console.log('  📸', path.relative(ROOT, file));
  }

  async dispose() {
    try { this.cdp?.close(); } catch {}
    if (this.edge && this.edge.exitCode === null) {
      try { this.edge.kill(); } catch {}
      await Promise.race([new Promise((r) => this.edge.once('exit', r)), sleep(1500)]);
      try { this.edge.kill('SIGKILL'); } catch {}
    }
    for (let i = 0; i < 6; i++) {
      try {
        fs.rmSync(this.profile, { recursive: true, force: true });
        break;
      } catch {
        await sleep(250);
      }
    }
  }
}

const moveCount = (p) => p.eval(`document.querySelectorAll('.xq-move-btn').length`);
const moveText = (p, ply) => p.eval(`(document.querySelector('.xq-move-btn[data-ply="${ply}"]')?.textContent || '').trim()`);
const alertText = (p) => p.eval(`(() => { const a = document.getElementById('onlineAlert'); return a && !a.hidden ? a.textContent.replace(/\\s+/g, ' ').trim() : ''; })()`);
const resultOpen = (p) => p.eval(`!!document.getElementById('resultDialog')?.open`);

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const a = new Player('A', Number(process.env.XQ_ONLINE_A_PORT || 5394));
  const b = new Player('B', Number(process.env.XQ_ONLINE_B_PORT || 5395));
  try {
    console.log(`\n中国象棋联机浏览器 E2E · ${PAGE} → ${ARENA}\n`);
    await Promise.all([a.launch(), b.launch()]);

    console.log('— 开房与进房 —');
    for (const p of [a, b]) {
      await p.click('.xq-tab[data-mode="online"]');
      await p.waitUntil(async () => await p.eval(`!document.getElementById('onlineJoin').hidden`), '打开联机面板');
      await p.eval(`(() => { const el = document.getElementById('arenaUrl'); el.value = ${JSON.stringify(ARENA)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return el.value; })()`);
    }
    ok(true, '两个浏览器各自点开「联机对战」，房间服务地址均已填写');

    await a.click('#createRoomBtn');
    const code = await a.waitUntil(async () => {
      const c = await a.txt('roomCode');
      const badge = await a.txt('netBadge');
      return /^[A-Z0-9]{6}$/.test(c) && badge === '已连接' ? c : null;
    }, 'A 开房并连上');
    ok(true, `A 开房成功：房间码 ${code}，状态「已连接」`);
    ok((await a.eval(`location.search`)) === `?room=${code}`, '地址栏带上 ?room= 房间码，可复制邀请链接');
    ok((await a.txt('turnLine')) === '等对手进房', '只有一个人时显示「等对手进房」');
    ok((await a.eval(`document.getElementById('onlineMsg').textContent`)).includes('等对手进房'), '提示把房间码或邀请链接发给朋友');

    await b.eval(`(() => { const i = document.getElementById('joinCodeInput'); i.value = ${JSON.stringify(code)}; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await b.click('#joinRoomBtn');
    await b.waitUntil(async () => (await b.txt('netBadge')) === '已连接' && !(await b.eval(`document.getElementById('onlineRoom').hidden`)), 'B 用房间码进房');
    ok((await b.eval(`location.search`)) === `?room=${code}`, 'B 输入房间码后进入同一间房');

    await a.waitText('turnLine', (t) => t.includes('轮到你了'), 'A 等到对手');
    await b.waitText('turnLine', (t) => t.includes('等对方走棋'), 'B 等红方');
    ok((await a.txt('turnLine')) === '红方先走，轮到你了', 'A（先入座）执红先走');
    ok((await b.txt('turnLine')) === '等对方走棋', 'B（后入座）执黑，等对方走棋');
    ok((await a.txt('roleRed')) === '你' && (await a.txt('roleBlack')) === '对手', 'A 的棋钟标注：红=你 / 黑=对手');
    ok((await b.txt('roleRed')) === '对手' && (await b.txt('roleBlack')) === '你', 'B 的棋钟标注：红=对手 / 黑=你');
    ok((await a.eval(`document.querySelector('.xq-sq[data-x="0"][data-y="9"]').style.gridRow`)) === '10', 'A 执红时棋盘不翻转（红方底线在下方）');
    ok((await b.eval(`document.querySelector('.xq-sq[data-x="0"][data-y="9"]').style.gridRow`)) === '1', 'B 执黑时棋盘翻转（黑方底线在上方）');
    await a.shot('xiangqi-online-room.png');

    console.log('— 联机走子 —');
    await a.clickSq(7, 7);
    await a.clickSq(4, 7);
    await a.waitUntil(async () => (await moveCount(a)) === 1 && (await moveCount(b)) === 1, '双方看到第 1 手');
    ok((await moveText(a, 1)) === '炮二平五', 'A 走 炮二平五，A 侧棋谱显示中文记谱');
    ok((await moveText(b, 1)) === '炮二平五', 'B 侧同步看到 炮二平五');
    await b.waitText('turnLine', (t) => t.includes('轮到你了'), 'B 轮到走');
    ok((await a.txt('turnLine')).includes('等对方走棋'), 'A 走完显示「等对方走棋」');

    await b.clickSq(1, 0);
    await b.clickSq(2, 2);
    await a.waitUntil(async () => (await moveCount(a)) === 2 && (await moveCount(b)) === 2, '双方看到第 2 手');
    await a.waitText('turnLine', (t) => t.includes('轮到你了'), 'A 又轮到走');
    ok((await moveCount(a)) === 2 && (await moveCount(b)) === 2, 'B 走 马2进3，双方棋谱都到 2 手');

    console.log('— 悔棋请求 —');
    await a.click('#netUndoBtn');
    await b.waitUntil(async () => (await alertText(b)).includes('悔棋'), 'B 收到悔棋提示');
    ok((await alertText(b)).includes('对方想悔棋'), 'B 看到「对方想悔棋」及同意/不同意按钮');
    ok((await a.txt('onlineMsg')).includes('已向对方提出悔棋'), 'A 看到「已向对方提出悔棋，等对方回应」');
    ok(await b.eval(`!!document.querySelector('#onlineAlert [data-alert="accept"]') && !!document.querySelector('#onlineAlert [data-alert="decline"]')`), 'B 的提示条上有「同意」「不同意」两个按钮');
    await b.click('#onlineAlert [data-alert="accept"]');
    await b.waitUntil(async () => (await moveCount(b)) === 0 && (await moveCount(a)) === 0, '悔棋生效、两步回退');
    ok((await alertText(b)) === '', '同意后悔棋提示条收起');
    await a.waitText('turnLine', (t) => t === '红方先走，轮到你了', 'A 回到红先');
    ok((await b.txt('turnLine')).includes('等对方走棋'), '悔棋后 B 等红方走');

    console.log('— 求和 → 拒绝 → 再求和 → 同意 —');
    await a.click('#netDrawBtn');
    await b.waitUntil(async () => (await alertText(b)).includes('和棋'), 'B 收到求和提示');
    ok((await alertText(b)).includes('对方想和棋'), 'B 看到「对方想和棋」');
    await b.click('#onlineAlert [data-alert="decline"]');
    await b.waitUntil(async () => (await alertText(b)) === '', 'B 的求和提示消失');
    await a.waitText('onlineMsg', (t) => !t.includes('已向对方提出和棋'), 'A 的求和待决状态消失');
    ok((await a.txt('turnLine')).includes('轮到你了'), '拒绝求和后对局继续，仍轮到 A');
    await a.click('#netDrawBtn');
    await b.waitUntil(async () => (await alertText(b)).includes('和棋'), 'B 再次收到求和提示');
    await b.click('#onlineAlert [data-alert="accept"]');
    await Promise.all([
      a.waitUntil(() => resultOpen(a), 'A 结果弹窗'),
      b.waitUntil(() => resultOpen(b), 'B 结果弹窗'),
    ]);
    ok((await a.txt('resultTitle')) === '和棋' && (await b.txt('resultTitle')) === '和棋', '双方同意和棋：结果弹窗都显示「和棋」');
    ok((await a.txt('resultAgainBtn')) === '再来一局' && (await b.txt('resultAgainBtn')) === '再来一局', '结果弹窗有「再来一局」');
    ok((await a.txt('turnLine')) === '和棋' && (await b.txt('turnLine')) === '和棋', '结果也写进状态行');
    await a.shot('xiangqi-online-result.png');

    console.log('— 再来一局：双方同意后换边 —');
    await a.click('#resultAgainBtn');
    await b.waitUntil(async () => (await b.txt('resultAgainBtn')) === '同意再来一局', 'B 的按钮变成同意再来一局');
    ok(!(await resultOpen(a)) && (await resultOpen(b)), 'A 点完按钮本地弹窗关闭；B 的弹窗还在等同意');
    ok((await alertText(b)).includes('对方想再来一局'), 'B 的提示条也提示「对方想再来一局」');
    await b.click('#resultAgainBtn');
    // 线上往返比本机慢：只看「弹窗关了、棋谱空了」会在新一局 state 到达前就通过，
    // 要等到换边后的身份落到页面上再断言。
    await a.waitUntil(async () => !(await resultOpen(a)) && (await moveCount(a)) === 0 && (await a.txt('roleBlack')) === '你', 'A 进入第 2 局');
    await b.waitUntil(async () => !(await resultOpen(b)) && (await moveCount(b)) === 0 && (await b.txt('roleRed')) === '你', 'B 进入第 2 局');
    ok((await a.txt('roleBlack')) === '你' && (await a.txt('roleRed')) === '对手', '换边后 A 执黑');
    ok((await b.txt('roleRed')) === '你' && (await b.txt('roleBlack')) === '对手', '换边后 B 执红');
    ok((await a.eval(`document.querySelector('.xq-sq[data-x="0"][data-y="9"]').style.gridRow`)) === '1', 'A 执黑后棋盘翻转为黑方视角');
    ok((await b.eval(`document.querySelector('.xq-sq[data-x="0"][data-y="9"]').style.gridRow`)) === '10', 'B 执红后棋盘不翻转');
    await a.waitText('turnLine', (t) => t.includes('等对方走棋'), 'A（黑）等待红方');
    ok((await b.txt('turnLine')).includes('轮到你了'), '第 2 局由换边后的红方 B 先走');

    await b.clickSq(7, 7);
    await b.clickSq(4, 7);
    await a.waitUntil(async () => (await moveCount(a)) === 1, 'A 看到第 2 局第 1 手');
    ok((await moveText(a, 1)) === '炮二平五', '第 2 局 B 走 炮二平五，棋谱从零记起');
    await a.waitText('turnLine', (t) => t.includes('轮到你了'), 'A（黑）轮到走');
    ok((await a.txt('turnLine')) === '轮到你了', 'A 收到换边后的第一手，轮到走');

    console.log('— 认输 —');
    await a.click('#netResignBtn');
    await a.waitUntil(async () => await a.eval(`document.getElementById('confirmDialog').open`), '认输确认框');
    ok((await a.txt('confirmTitle')).includes('认输'), '认输前弹出确认框');
    await a.click('#confirmOkBtn');
    await Promise.all([
      a.waitUntil(() => resultOpen(a), 'A 认输结果弹窗'),
      b.waitUntil(() => resultOpen(b), 'B 获胜结果弹窗'),
    ]);
    ok((await a.txt('resultTitle')) === '你输了' && (await b.txt('resultTitle')) === '你赢了', 'A 认输后：A 看到「你输了」，B 看到「你赢了」');
    ok((await a.txt('resultText')).includes('认输') && (await b.txt('resultText')).includes('认输'), '结果说明写明对方认输');

    console.log('— 控制台 —');
    for (const p of [a, b]) {
      const errs = [...new Set(p.errors)];
      const logs = [...new Set(p.logs)].filter((l) => !/favicon/i.test(l));
      ok(errs.length === 0, `${p.name} 没有未捕获的页面异常${errs.length ? '：' + errs.join(' | ') : ''}`);
      ok(logs.length === 0, `${p.name} 没有 console.error / 网络错误${logs.length ? '：' + logs.join(' | ') : ''}`);
    }
  } finally {
    await Promise.allSettled([a.dispose(), b.dispose()]);
  }
}

main()
  .then(
    () => {
      console.log(`\n——————————————\n中国象棋联机浏览器 E2E：通过 ${pass}，失败 ${fail}\n——————————————`);
      process.exit(fail ? 1 : 0);
    },
    (e) => {
      console.error('\nE2E 中断：' + (e?.stack || e));
      console.error(`已通过 ${pass}，失败 ${fail}`);
      process.exit(1);
    },
  );
