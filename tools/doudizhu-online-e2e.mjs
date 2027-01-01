/**
 * 斗地主 · 三人联机真实浏览器端到端自检（三个 headless Edge + CDP）。
 *
 * 前置：
 *   1) 静态站：node tools/serve.js 5180（dist 已构建）
 *   2) 房间服务：在 realtime/ 下 wrangler dev --port 8788（带 DoudizhuRoom 绑定）
 *
 * 运行：node tools/doudizhu-online-e2e.mjs
 * 可用环境变量：DDZ_ONLINE_PORT_A / _B / _C、DDZ_ARENA、DDZ_STATIC_BASE
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.DDZ_STATIC_BASE || 'http://127.0.0.1:5180';
const ARENA = process.env.DDZ_ARENA || 'http://127.0.0.1:8788';
const PAGE = `${BASE}/games/doudizhu/`;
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
    this.profile = path.join(ROOT, `.tmp-doudizhu-online-${name.toLowerCase()}-${stamp}`);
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
    await this.goto(PAGE);
  }

  async goto(url) {
    await this.cdp.send('Page.navigate', { url });
    await this.waitUntil(async () => (await this.eval('document.readyState')) === 'complete', '页面加载');
    await sleep(500);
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

  async click(sel) {
    const done = await this.eval(`(() => { const n = document.querySelector(${JSON.stringify(sel)}); if (!n) return false; n.click(); return true; })()`);
    if (!done) throw new Error(`${this.name}: 找不到 ${sel}`);
    await sleep(70);
  }

  async visibleButtons() {
    return this.eval(`[...document.querySelectorAll('#actionBar .tt-btn')].filter((b) => !b.hidden).map((b) => b.id)`);
  }

  async roomSeatStates() {
    return this.eval(`[...document.querySelectorAll('#roomSeats .ddz-roomseat-state')].map((e) => e.textContent.trim())`);
  }

  async setArena() {
    await this.eval(`(() => { const el = document.getElementById('arenaUrl'); el.value = ${JSON.stringify(ARENA)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return el.value; })()`);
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

const resultOpen = (p) => p.eval(`!!document.getElementById('resultDialog')?.open`);
const handN = (p) => p.eval(`document.querySelectorAll('#hand .ddz-hand-card').length`);
const online = (p) => p.eval(`document.getElementById('onlineRoom').hidden === false && document.getElementById('netBadge').textContent.trim() === '已连接'`);

/** 当前轮到谁：返回有可用操作按钮的那一位；没人的时候 null。 */
async function whoseTurn(players) {
  for (const p of players) {
    const buttons = await p.visibleButtons();
    if (buttons.length) return { p, buttons };
  }
  return null;
}

/** 做一步（叫/抢/加倍/提示后出牌或不出），等状态推进。 */
async function step(p, buttons) {
  const before = await p.txt('historyCount');
  let what = '';
  if (buttons.includes('callBtn')) {
    what = 'call';
    await p.click('#callBtn');
  } else if (buttons.includes('robBtn')) {
    what = 'rob';
    await p.click('#robBtn');
  } else if (buttons.includes('doubleBtn')) {
    what = 'double';
    await p.click('#doubleBtn');
  } else if (buttons.includes('hintBtn')) {
    await p.click('#hintBtn');
    await sleep(40);
    const n = await p.eval(`document.querySelectorAll('.ddz-hand-card.is-picked').length`);
    if (n > 0) {
      what = 'play';
      await p.click('#playBtn');
    } else {
      what = 'pass';
      await p.click('#passBtn');
    }
  } else {
    return null;
  }
  await p.waitUntil(async () => (await resultOpen(p)) || (await p.txt('historyCount')) !== before, `等 ${what} 的结果`, 10000);
  return what;
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const players = [
    new Player('A', Number(process.env.DDZ_ONLINE_PORT_A || 5397)),
    new Player('B', Number(process.env.DDZ_ONLINE_PORT_B || 5398)),
    new Player('C', Number(process.env.DDZ_ONLINE_PORT_C || 5399)),
  ];
  const [a, b, c] = players;
  try {
    console.log(`\n斗地主联机浏览器 E2E · ${PAGE} → ${ARENA}\n`);
    await Promise.all(players.map((p) => p.launch()));

    console.log('— 开房与进房 —');
    for (const p of players) {
      await p.click('#tabOnline');
      await p.waitUntil(async () => await p.eval(`!document.getElementById('onlineJoin').hidden`), '打开联机面板');
      await p.setArena();
    }
    ok(true, '三个浏览器都点开「联机三人」，房间服务地址均已填写');

    // C 先把服务地址记到本地（顺便测邀请链接直接进来）
    await c.eval(`localStorage.setItem('yd-doudizhu-arena', ${JSON.stringify(ARENA)}); true`);

    await a.click('#createRoomBtn');
    const code = await a.waitUntil(async () => {
      const cd = await a.txt('roomCode');
      const badge = await a.txt('netBadge');
      return /^[A-Z0-9]{6}$/.test(cd) && badge === '已连接' ? cd : null;
    }, 'A 开房并连上');
    ok(true, `A 开房成功：房间码 ${code}，状态「已连接」`);
    ok((await a.eval(`location.search`)) === `?room=${code}`, '地址栏带上 ?room= 房间码，可复制邀请链接');
    ok((await a.txt('onlineMsg')).includes('已入座：1号位'), 'A 看到「已入座：1号位」');
    ok((await a.roomSeatStates()).join('|') === '你|电脑 · 进阶|电脑 · 进阶', '只有 A 时另外两座由电脑补上: ' + (await a.roomSeatStates()).join('|'));
    ok((await a.eval(`document.getElementById('startBtn').textContent.trim()`)) === '开始发牌', '没人开局时按钮是「开始发牌」');

    await b.eval(`(() => { const i = document.getElementById('joinCodeInput'); i.value = ${JSON.stringify(code)}; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await b.click('#joinRoomBtn');
    await b.waitUntil(async () => (await b.txt('netBadge')) === '已连接' && (await b.eval(`!document.getElementById('onlineRoom').hidden`)), 'B 用房间码进房');
    ok((await b.eval(`location.search`)) === `?room=${code}`, 'B 输入房间码后进入同一间房');
    ok((await b.txt('onlineMsg')).includes('已入座：2号位'), 'B 坐到 2 号位');

    // C 直接用邀请链接进房
    await c.goto(`${PAGE}?room=${code}`);
    await c.waitUntil(async () => (await online(c)) && (await c.txt('onlineMsg')).includes('已入座：3号位'), 'C 用邀请链接进房');
    ok((await c.eval(`location.search`)) === `?room=${code}`, 'C 用 ?room=邀请链接直接进房');
    // 线上有真实网络延迟：等三边都收到「三号位入座」的广播再核对房间列表。
    for (const [p, want] of [[a, '你|已入座|已入座'], [b, '已入座|你|已入座'], [c, '已入座|已入座|你']]) {
      await p.waitUntil(async () => (await p.roomSeatStates()).join('|') === want, `${p.name} 的房间列表同步到三家入座`, 8000);
    }
    ok((await a.roomSeatStates()).join('|') === '你|已入座|已入座', 'A 看到三位真人入座: ' + (await a.roomSeatStates()).join('|'));
    ok((await b.roomSeatStates()).join('|') === '已入座|你|已入座', 'B 的房间列表把自己标成「你」: ' + (await b.roomSeatStates()).join('|'));
    ok((await c.roomSeatStates()).join('|') === '已入座|已入座|你', 'C 的房间列表把自己标成「你」: ' + (await c.roomSeatStates()).join('|'));
    ok((await a.txt('roomCode')) === code && (await b.txt('roomCode')) === code && (await c.txt('roomCode')) === code, '三边房间码一致');
    ok((await a.eval(`document.getElementById('onlineMsg').textContent`)).includes('总积分'), '房间面板显示总积分');
    await a.eval(`document.getElementById('ddz').scrollIntoView({ block: 'start' })`);
    await sleep(200);
    await a.shot('doudizhu-online-room.png');

    console.log('— 开一局 —');
    await a.click('#startBtn');
    for (const p of players) {
      await p.waitUntil(async () => (await handN(p)) >= 17 && (await p.txt('gameLine')) === '第 1 局', `${p.name} 等到发好的牌`, 12000);
    }
    ok(true, '三个浏览器都收到第 1 局的手牌（17 张或地主 20 张）');
    ok((await a.eval(`document.getElementById('startBtn').disabled`)) === true, '开局后「开始发牌 / 再来一局」都禁用');
    ok((await a.eval(`document.getElementById('startBtn').textContent.trim()`)) === '牌局进行中', '对局进行中按钮显示「牌局进行中」');
    ok((await a.eval(`document.getElementById('kitchenCards').classList.contains('is-open')`)) === false, '叫牌阶段底牌仍然盖着');
    const counts0 = await Promise.all(players.map(handN));
    ok(counts0.every((n) => n === 17), '还没定地主时三家都是 17 张: ' + counts0.join('/'));
    ok((await a.txt('onlineMsg')).includes('第 1 局进行中'), 'onlineMsg 提示第 1 局进行中: ' + (await a.txt('onlineMsg')));

    console.log('— 只有轮到自己才显示操作按钮；非当前玩家发动作会被服务端拒绝 —');
    const firstTurn = await whoseTurn(players);
    ok(!!firstTurn, '开局后必有一家轮到自己');
    const others = players.filter((p) => p !== firstTurn.p);
    {
      const p = others[0];
      const before = await p.txt('historyCount');
      const btn = await p.visibleButtons();
      ok(btn.length === 0, `${p.name} 没轮到，操作条不显示任何按钮`);
      // 强行点一个隐藏的行动按钮：前端只发意图，服务端应拒绝且牌局不动
      const isBid = (await p.txt('turnLine')).includes('叫地主') || (await p.txt('turnLine')).includes('抢地主');
      await p.eval(`document.getElementById('noCallBtn').click(); true`);
      if (isBid) await sleep(400);
      await p.waitUntil(async () => {
        const t = await p.txt('ddzToast');
        return t && !t.includes('电脑难度') && !t.includes('重新发牌');
      }, '非当前玩家收到服务端拒绝提示', 4000);
      ok((await p.txt('historyCount')) === before, '被服务端拒绝后牌局历史没有变化');
      ok(true, `${p.name} 收到可读的拒绝提示：${await p.txt('ddzToast')}`);
    }

    console.log('— 叫地主 / 抢地主 / 加倍 —');
    {
      const seen = new Set();
      let sawLandlord = false;
      for (let i = 0; i < 50; i++) {
        const t = await whoseTurn(players);
        if (!t) {
          await sleep(200);
          continue;
        }
        const w = await step(t.p, t.buttons);
        if (!w) break;
        seen.add(w);
        if (!sawLandlord) {
          const counts = await Promise.all(players.map(handN));
          if (counts.includes(20)) {
            sawLandlord = true;
            const landlordP = players[counts.indexOf(20)];
            // 定地主的结果也是广播到三边的。线上延迟下，先等每一边都刷新身份和底牌再核对，
            // 否则会把「刚收到 20 张牌、身份还没刷新」的旧 DOM 当成失败。
            for (const p of players) {
              await p.waitUntil(async () => {
                const role = await p.txt('meRole');
                return p === landlordP ? role === '地主' : role === '农民';
              }, `${p.name} 收到${p === landlordP ? '地主' : '农民'}身份`, 8000);
            }
            await a.waitUntil(async () => await a.eval(`document.getElementById('kitchenCards').classList.contains('is-open')`), '定了地主后底牌翻开', 8000);
            const countsAfter = await Promise.all(players.map(handN));
            ok((await landlordP.txt('meRole')) === '地主', '拿到 20 张牌的人就是地主');
            const farmerRole = await Promise.all(players.filter((p) => p !== landlordP).map((p) => p.txt('meRole')));
            ok(farmerRole.every((r) => r === '农民'), '另外两家显示「农民」: ' + farmerRole.join('/'));
            ok(countsAfter.filter((n) => n === 20).length === 1 && countsAfter.filter((n) => n === 17).length === 2, '地主 20 张、两位农民各 17 张: ' + countsAfter.join('/'));
            ok((await a.eval(`document.getElementById('kitchenCards').classList.contains('is-open')`)) === true, '定了地主后底牌翻开');
            ok((await a.eval(`document.querySelectorAll('#kitchenCards .ddz-card:not(.ddz-card-back)').length`)) === 3, '翻开的三张底牌都有牌面');
            ok(seen.has('call') && seen.has('rob'), '经历了叫地主和抢地主');
          }
        }
        if (seen.has('double') && sawLandlord) break;
      }
      ok(sawLandlord, '这一局定出了地主并翻开了底牌');
      ok(seen.has('double'), '走完了加倍阶段');
    }

    console.log('— 联机出牌到终局 —');
    {
      let plays = 0;
      let passes = 0;
      let steps = 0;
      let sawAllSync = false;
      let allDone = false;
      for (let i = 0; i < 900; i++) {
        if ((await Promise.all(players.map(resultOpen))).every(Boolean)) {
          allDone = true;
          break;
        }
        const t = await whoseTurn(players);
        if (!t) {
          await sleep(150);
          continue;
        }
        const beforeCounts = await Promise.all(players.map(handN));
        const beforeHist = await t.p.txt('historyCount');
        const w = await step(t.p, t.buttons);
        if (!w) break;
        steps++;
        if (w === 'play') plays++;
        if (w === 'pass') passes++;
        if (!sawAllSync && plays >= 1) {
          const hists = await Promise.all(players.map((p) => p.txt('historyCount')));
          if (hists.every((h) => h === hists[0]) && hists[0] !== beforeHist) {
            sawAllSync = true;
            const afterCounts = await Promise.all(players.map(handN));
            const selfPlay = players.find((_, j) => beforeCounts[j] > afterCounts[j]);
            if (selfPlay) ok(true, `${selfPlay.name} 出牌后自己的手牌从 ${beforeCounts[players.indexOf(selfPlay)]} 张变为 ${afterCounts[players.indexOf(selfPlay)]} 张`);
            const playWho = await Promise.all(players.map((p) => p.txt('playWho')));
            ok(playWho.some((w2) => w2 === '你 出了'), '出牌人自己看到「你 出了」: ' + playWho.join(' | '));
            ok(playWho.filter((w2) => w2 !== '你 出了').length === 2, '另外两家看到别人出的牌: ' + playWho.join(' | '));
            ok((await a.eval(`document.querySelectorAll('#playCards .ddz-card').length`)) > 0, '桌面上显示刚出的牌');
            ok((await a.eval(`document.getElementById('playCombo').textContent`)).length > 0, '桌面显示牌型: ' + (await a.eval(`document.getElementById('playCombo').textContent`)));
          }
        }
      }
      ok(allDone, '三个人都看到结果弹窗');
      ok(plays > 0 && passes >= 0, `联机出牌跑通：出牌 ${plays} 次、不出 ${passes} 次、合计 ${steps} 步`);
      ok(sawAllSync, '三边出牌记录同步');

      if (allDone) {
        const titles = await Promise.all(players.map((p) => p.txt('resultTitle')));
        ok(titles.every((t) => t === '你赢了' || t === '你输了'), '三方结果弹窗标题正常: ' + titles.join(' / '));
        const texts = await Promise.all(players.map((p) => p.txt('resultText')));
        const scores = texts.map((t) => {
          const mm = /→ 你 ([+-]?\d+) 分/.exec(t);
          return mm ? Number(mm[1]) : NaN;
        });
        ok(scores.every((n) => Number.isFinite(n)), '三方结果都能读到自己的得分: ' + scores.join(' / '));
        ok(scores.reduce((x, y) => x + y, 0) === 0, '三方得分加起来为 0（零和）');
        ok(titles.filter((t) => t === '你赢了').length === scores.filter((n) => n > 0).length, '赢家数量与得分为正的人数一致');
        ok(texts.every((t) => /地主获胜|农民获胜/.test(t)), '结果说明写明哪一方获胜: ' + texts.map((t) => (t.match(/[地农][主民]获胜/) || [''])[0]).join(' / '));
        ok(texts.every((t) => t.includes('地主：') && t.includes('底分') && t.includes('倍数')), '三边结果都带底分、倍数和地主座位');
        const totals = await Promise.all(players.map((p) => p.txt('onlineMsg')));
        ok(totals.every((t) => /总积分 [+-]?\d+/.test(t.replace(/−/g, '-'))), '三方 onlineMsg 都带总积分: ' + totals.map((t) => (t.match(/总积分[^·]*/) || [''])[0].trim()).join(' / '));
        const shown = totals.map((t) => {
          const mm = /总积分\s*([+-]?\d+)/.exec(t);
          return mm ? Number(mm[1]) : NaN;
        });
        ok(JSON.stringify(shown) === JSON.stringify(scores), '总积分与这局得分对得上: ' + shown.join(' / '));
        await a.eval(`document.getElementById('ddz').scrollIntoView({ block: 'start' })`);
        await sleep(200);
        await a.shot('doudizhu-online-result.png');
      }
    }

    console.log('— 再来一局 —');
    if (await resultOpen(a)) {
      const before = await a.txt('gameLine');
      await a.click('#resultAgainBtn');
      for (const p of players) {
        await p.waitUntil(async () => !(await resultOpen(p)), '结果弹窗关闭');
      }
      await Promise.all(players.map((p) => p.waitText('gameLine', (t) => t === '第 2 局', `${p.name} 看到第 2 局`, 12000)));
      ok((await a.txt('gameLine')) === '第 2 局', 'A 点「再来一局」后三边进入第 2 局');
      const cts = await Promise.all(players.map(handN));
      ok(cts.reduce((x, y) => x + y, 0) === 51, '第 2 局手牌重新发好了（合计 51 张）: ' + cts.join('/'));
      ok((await a.eval(`document.querySelectorAll('#logList .ddz-logitem').length`)) === 0, '第 2 局的出牌记录清空');
    } else {
      ok(false, '没有结果弹窗，无法测「再来一局」');
    }

    console.log('— 房间难度同步 / 离开后电脑补位 —');
    await a.click('#botLevelSeg button[data-level="hard"]');
    for (const p of players) {
      await p.waitUntil(async () => (await p.eval(`document.querySelector('#botLevelSeg button[aria-pressed="true"]')?.dataset.level`)) === 'hard', `${p.name} 看到难度大师`, 5000);
    }
    ok(true, 'A 把电脑难度调成「大师」，三边同步');
    await c.click('#leaveRoomBtn');
    await c.waitUntil(async () => await c.eval(`document.getElementById('confirmDialog').open`), 'C 的离开确认框');
    ok((await c.txt('confirmTitle')).includes('离开'), '离开房间前有确认框: ' + (await c.txt('confirmTitle')));
    await c.click('#confirmOkBtn');
    await c.waitUntil(async () => await c.eval(`document.getElementById('onlineJoin').hidden === false`), 'C 回到进房面板');
    ok((await c.txt('ddzToast')).includes('已离开房间'), 'C 离开有提示: ' + (await c.txt('ddzToast')));
    ok((await c.eval(`location.search`)) === '', 'C 离开后地址栏的 ?room= 清掉');
    for (const p of [a, b]) {
      await p.waitUntil(async () => (await p.roomSeatStates())[2] === '电脑 · 大师', `${p.name} 看到 3 号位变成电脑 · 大师`, 6000);
      ok(true, `${p.name} 看到 3 号位变成「电脑 · 大师」`);
    }

    console.log('— 控制台 —');
    for (const p of players) {
      const errs = [...new Set(p.errors)];
      const logs = [...new Set(p.logs)].filter((l) => !/favicon/i.test(l));
      ok(errs.length === 0, `${p.name} 没有未捕获的页面异常${errs.length ? '：' + errs.join(' | ') : ''}`);
      ok(logs.length === 0, `${p.name} 没有 console.error / 网络错误${logs.length ? '：' + logs.join(' | ') : ''}`);
    }
  } finally {
    await Promise.allSettled(players.map((p) => p.dispose()));
  }
}

main()
  .then(
    () => {
      console.log(`\n——————————————\n斗地主联机浏览器 E2E：通过 ${pass}，失败 ${fail}\n——————————————`);
      process.exit(fail ? 1 : 0);
    },
    (e) => {
      console.error('\nE2E 中断：' + (e?.stack || e));
      console.error(`已通过 ${pass}，失败 ${fail}`);
      process.exit(1);
    },
  );
