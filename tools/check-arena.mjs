/**
 * 对战页的浏览器端到端测试
 *
 * 开两个 headless Edge（各自独立 profile），模拟两个人进同一个房间：
 *   A 开房 → B 用码进房 → 自动开局 → B 乱答被判错 → A 解出 → B 看到 A 赢 → 双方下一局。
 *
 * 解法从哪来：服务端在开发模式开了 TEST_SECRET 钩子，
 * 用钥匙读一次 /room/CODE 拿到本局种子，再用站点自己的引擎重算这张棋盘求解。
 * 生产环境不配 TEST_SECRET，这个口子就是不存在的。
 *
 * 用法：
 *   node tools/check-arena.mjs --port=5180 --server=http://127.0.0.1:8788 --shots
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (n, d) => {
  const hit = args.find((a) => a.startsWith('--' + n + '='));
  if (hit) return hit.split('=').slice(1).join('=');
  return args.includes('--' + n) ? true : d;
};

const PORT = Number(arg('port', 5180));
const SERVER = String(arg('server', 'http://127.0.0.1:8788'));
const SECRET = String(arg('secret', 'arena-dev-only'));
const WANT_SHOTS = args.includes('--shots');
const BASE = `http://127.0.0.1:${PORT}`;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const SHOTS = path.resolve(import.meta.dirname, '..', 'shots');
const TMPROOT = path.resolve(import.meta.dirname, '..', '.edge-arena');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
function check(name, cond, detail = '') {
  if (cond) {
    pass++;
    console.log(`  \u2713 ${name}`);
  } else {
    fail++;
    console.log(`  \u2717 ${name}${detail ? ' — ' + detail : ''}`);
  }
}

/* ------------------------- 极简 CDP 客户端 ------------------------- */

class Page {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.logs = [];
    this.errors = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.consoleAPICalled') {
        this.logs.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        this.errors.push((d.exception?.description || d.text || '').slice(0, 160));
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('CDP 超时: ' + method));
        }
      }, 20000);
    });
  }

  async eval(expr) {
    const r = await this.send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
    return r.result.value;
  }

  async goto(url) {
    await this.send('Page.navigate', { url });
    await sleep(800);
  }

  async shot(name, { width = 1440, height = 1100 } = {}) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(350);
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
    await fs.mkdir(SHOTS, { recursive: true });
    await fs.writeFile(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64'));
    console.log(`    \u2192 shots/${name}.png`);
  }
}

async function launch(name) {
  const profile = path.join(TMPROOT, name);
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
  await fs.mkdir(profile, { recursive: true });

  const port = 9500 + Math.floor(Math.random() * 400);
  const proc = spawn(
    EDGE,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-gpu',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  let target = null;
  for (let i = 0; i < 70; i++) {
    await sleep(300);
    try {
      const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
      target = list.find((t) => t.type === 'page');
      if (target) break;
    } catch {}
  }
  if (!target) throw new Error('Edge 起不来（' + name + '）');

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
    setTimeout(() => rej(new Error('CDP 连不上')), 10000);
  });

  const page = new Page(ws);
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  return {
    proc,
    page,
    close: () => {
      try {
        proc.kill();
      } catch {}
    },
  };
}

/** 拿到本局种子（开发和测试专用钩子） */
async function fetchSeed(code) {
  const res = await fetch(`${SERVER}/room/${code}`, {
    headers: { 'x-test-secret': SECRET },
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const d = await res.json();
  return d.seed;
}

/** 用站点自己的引擎，按种子重算棋盘并求解 */
async function solveBySeed(seed) {
  const { randomSpec, makeLevel } = await import(
    '../src/games/function-chess/levels.js'
  );
  const { judge } = await import('../src/games/function-chess/judge.js');
  const { parse } = await import('../src/games/function-chess/expr.js');
  const lv = makeLevel(randomSpec(seed), -1, seed);
  const r = judge(lv, parse(lv.expr));
  return { expr: lv.expr, ok: r.ok };
}

/* ------------------------------ 测试 ------------------------------ */

const main = async () => {
  console.log('\n== 对战页端到端 ==\n');

  const A = await launch('A');
  const B = await launch('B');

  try {
    // ---------- 1. 首屏 ----------
    await A.page.goto(`${BASE}/games/function-chess/arena/`);
    const boot = await A.page.eval(`(() => ({
      title: document.title,
      server: !!document.querySelector('#serverUrl'),
      create: !!document.querySelector('#createBtn'),
      join: !!document.querySelector('#joinBtn'),
      roomHidden: document.querySelector('#roomPanel').hidden,
      keys: document.querySelectorAll('#arenaPad .ar-key').length,
      canvas: !!document.querySelector('#arenaBoard'),
    }))()`);
    check('对战页标题正确', /对战|函数棋/.test(boot.title || ''), boot.title);
    check('有服务地址输入框', boot.server === true);
    check('有开房 / 进房两个按钮', boot.create === true && boot.join === true);
    check('对局区默认隐藏', boot.roomHidden === true);
    check('键盘 32 个键', boot.keys === 32, String(boot.keys));
    check('画布元素存在', boot.canvas === true);

    // ---------- 2. A 开房 ----------
    await A.page.eval(`document.querySelector('#serverUrl').value = ${JSON.stringify(SERVER)}`);
    await A.page.eval(`document.querySelector('#createBtn').click()`);
    await sleep(2600);

    const code = await A.page.eval(`document.querySelector('#joinCode').value`);
    check('拿到 4 位房间码', /^[0-9A-Z]{4}$/.test(code || ''), code);

    const aRoom = await A.page.eval(`(() => ({
      roomShown: !document.querySelector('#roomPanel').hidden,
      joinHidden: document.querySelector('#joinPanel').hidden,
      badge: document.querySelector('#serverBadge').textContent,
      msg: document.querySelector('#arenaMsg').textContent,
      code: document.querySelector('#roomCode').textContent,
      side2: document.querySelector('#name2').textContent,
      conn: document.querySelector('#connState').textContent,
    }))()`);
    check('进到对局区', aRoom.roomShown === true && aRoom.joinHidden === true);
    check('连接状态显示已连接', /已连接/.test(aRoom.conn || ''), aRoom.conn);
    check('等人时提示发房间码', /等一个人|发给他/.test(aRoom.msg), aRoom.msg);
    check('计分板显示房间码', aRoom.code === code, aRoom.code);
    check('2 号位空着', /等一个人/.test(aRoom.side2), aRoom.side2);

    // ---------- 3. B 用码进房 ----------
    await B.page.goto(`${BASE}/games/function-chess/arena/`);
    await B.page.eval(`document.querySelector('#serverUrl').value = ${JSON.stringify(SERVER)}`);
    await B.page.eval(`document.querySelector('#joinCode').value = ${JSON.stringify(code)}`);
    await B.page.eval(`document.querySelector('#joinBtn').click()`);
    await sleep(2800);

    const bRoom = await B.page.eval(`(() => ({
      roomShown: !document.querySelector('#roomPanel').hidden,
      badge: document.querySelector('#roundBadge').textContent,
      levelName: document.querySelector('#levelName').textContent,
      submitDisabled: document.querySelector('#arenaSubmit').disabled,
      exprDisabled: document.querySelector('#arenaExpr').disabled,
      mine: document.querySelector('#tag2').textContent,
      side1: document.querySelector('#name1').textContent,
      rivals: document.querySelectorAll('.ar-side.me').length,
    }))()`);
    check('B 进到对局区', bRoom.roomShown === true);
    check('两人到齐自动开局', /^R\d+$/.test(bRoom.badge || ''), bRoom.badge);
    check('棋盘名已就位', !!bRoom.levelName && bRoom.levelName !== '等待开局', bRoom.levelName);
    check('B 的提交按钮可用', bRoom.submitDisabled === false);
    check('B 的输入框可用', bRoom.exprDisabled === false);
    check('B 自己那侧标了「你」', bRoom.mine === '你', bRoom.mine);
    check('B 看到 1 号位的名字', /玩家/.test(bRoom.side1 || ''), bRoom.side1);

    // ---------- 4. 棋盘真的画出来了 ----------
    const painted = await A.page.eval(`(() => {
      const c = document.querySelector('#arenaBoard');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
      return { w: c.width, h: c.height, n };
    })()`);
    check('棋盘画布尺寸正常', painted.w > 300 && painted.h > 250, JSON.stringify(painted));
    check('棋盘像素画得足', painted.n > 50000, String(painted.n));

    // ---------- 5. B 乱答，应该当场被判错 ----------
    await B.page.eval(`(() => {
      const i = document.querySelector('#arenaExpr');
      i.value = 'x+99';
      i.dispatchEvent(new Event('input'));
      document.querySelector('#arenaSubmit').click();
    })()`);
    await sleep(1400);
    const bBad = await B.page.eval(`(() => ({
      text: document.querySelector('#arenaFeedbackText').textContent,
      cls: document.querySelector('#arenaFeedback').className,
    }))()`);
    check('乱答被判错', /禁区|越出|没|差/.test(bBad.text), bBad.text);
    check('反馈条变成错误态', /bad|warn/.test(bBad.cls), bBad.cls);

    // ---------- 6. 语法错也要拦住 ----------
    await B.page.eval(`(() => {
      const i = document.querySelector('#arenaExpr');
      i.value = 'sin(';
      i.dispatchEvent(new Event('input'));
      document.querySelector('#arenaSubmit').click();
    })()`);
    await sleep(1200);
    const bSyntax = await B.page.eval(`document.querySelector('#arenaFeedbackText').textContent`);
    check('语法错误有中文说明', /括号|需要|表达式/.test(bSyntax), bSyntax);

    // ---------- 7. A 用种子解题并提交 ----------
    const seed = await fetchSeed(code);
    check('开发钩子能拿到种子', typeof seed === 'number' && seed >= 0, String(seed));

    const sol = await solveBySeed(seed);
    check('本地引擎能解出这一局', sol.ok === true, sol.expr);

    await A.page.eval(`(() => {
      const i = document.querySelector('#arenaExpr');
      i.value = ${JSON.stringify(sol.expr)};
      i.dispatchEvent(new Event('input'));
      document.querySelector('#arenaSubmit').click();
    })()`);
    await sleep(1500);

    const aWin = await A.page.eval(`(() => ({
      fb: document.querySelector('#arenaFeedbackText').textContent,
      msg: document.querySelector('#arenaMsg').textContent,
      wins1: document.querySelector('#wins1').textContent,
      tag1: document.querySelector('#tag1').textContent,
      next: !document.querySelector('#nextRoundBtn').hidden,
    }))()`);
    check('A 解出后反馈是成功态', /解出来了|秒/.test(aWin.fb), aWin.fb);
    check('A 看到自己赢了这局', /赢/.test(aWin.msg), aWin.msg);
    check('胜场记为 1', aWin.wins1 === '1', aWin.wins1);
    check('出现「下一局」按钮', aWin.next === true);

    const bSees = await B.page.eval(`(() => ({
      msg: document.querySelector('#arenaMsg').textContent,
      tag1: document.querySelector('#tag1').textContent,
      next: !document.querySelector('#nextRoundBtn').hidden,
      submitDisabled: document.querySelector('#arenaSubmit').disabled,
    }))()`);
    check('B 也看到 A 赢了', /对手|赢/.test(bSees.msg), bSees.msg);
    check('B 的 1 号位标了已解出', /已解出/.test(bSees.tag1), bSees.tag1);
    check('B 也能点下一局', bSees.next === true);
    check('B 这时提交按钮被禁', bSees.submitDisabled === true);

    if (WANT_SHOTS) {
      await A.page.shot('arena-a-1440');
      await B.page.shot('arena-b-1440');
      await A.page.shot('arena-a-dark', { width: 1440, height: 1100 });
    }

    // ---------- 8. 两边都点下一局 ----------
    await A.page.eval(`document.querySelector('#nextRoundBtn').click()`);
    await sleep(500);
    const half = await A.page.eval(`document.querySelector('#roundWait').textContent`);
    check('只有一个人点时不开新局', /1\s*\/\s*2|已有 1/.test(half) || half === '', half);

    await B.page.eval(`document.querySelector('#nextRoundBtn').click()`);
    await sleep(1800);
    const round2 = await A.page.eval(`(() => ({
      badge: document.querySelector('#roundBadge').textContent,
      wins: document.querySelector('#wins1').textContent,
      expr: document.querySelector('#arenaExpr').value,
    }))()`);
    check('两人都点了才开第二局', round2.badge === 'R2', round2.badge);
    check('胜场带到第二局', round2.wins === '1', round2.wins);
    check('新一局输入框被清空', round2.expr === '', JSON.stringify(round2.expr));

    // ---------- 9. 移动端 ----------
    // 先切到 390 宽再看有没有溢出，否则量到的还是桌面宽度。
    await A.page.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await A.page.goto(`${BASE}/games/function-chess/arena/`);
    await sleep(600);
    const m = await A.page.eval(`(() => ({
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth,
    }))()`);
    check('移动端无横向溢出', m.sw <= m.iw, `${m.sw}/${m.iw}`);
    if (WANT_SHOTS) await A.page.shot('arena-390', { width: 390, height: 844 });

    // ---------- 10. 控制台干净 ----------
    check('A 没有未捕获异常', A.page.errors.length === 0, A.page.errors.slice(0, 2).join(' | '));
    check('B 没有未捕获异常', B.page.errors.length === 0, B.page.errors.slice(0, 2).join(' | '));
  } finally {
    A.close();
    B.close();
    await sleep(600);
    await fs.rm(TMPROOT, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
  process.exit(fail ? 1 : 0);
};

main().catch((e) => {
  console.error('\n测试崩了：', e.message);
  console.error(e.stack);
  process.exit(1);
});
