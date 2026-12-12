/**
 * 房间服务的端到端测试
 *
 * 用两个 WebSocket 客户端模拟两个人，把一整局打完：
 *   建房 → 两人进房 → 房间自动开局 → A 乱答（应该失败）
 *   → A 答对 → 服务端判定通关 → 等 B → 两边都点下一局
 *
 * 用法：node test/client.mjs [http://127.0.0.1:8788]
 */

const BASE = process.argv[2] || 'http://127.0.0.1:8788';
const WS_BASE = BASE.replace(/^http/, 'ws');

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 一个极简的客户端：连上之后把收到的消息都塞进 inbox */
async function connect(code) {
  const ws = new WebSocket(`${WS_BASE}/room/${code}`);
  const inbox = [];
  const waiters = [];

  ws.addEventListener('message', (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    inbox.push(msg);
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i].pred(msg)) {
        waiters[i].resolve(msg);
        waiters.splice(i, 1);
      }
    }
  });

  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
    setTimeout(() => reject(new Error('连不上 ' + BASE)), 5000);
  });

  return {
    ws,
    inbox,
    send(obj) {
      ws.send(JSON.stringify(obj));
    },
    /** 等下一条满足条件的消息（也看已经收到的） */
    wait(pred, ms = 4000) {
      const hit = inbox.find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('等消息超时')), ms);
        waiters.push({
          pred,
          resolve: (m) => {
            clearTimeout(t);
            resolve(m);
          },
        });
      });
    },
    /** 等下一条 state 快照 */
    nextState(ms = 4000) {
      const before = inbox.filter((m) => m.t === 'state').length;
      const cur = inbox.filter((m) => m.t === 'state');
      if (cur.length > before) return Promise.resolve(cur[cur.length - 1]);
      return this.wait((m) => m.t === 'state', ms);
    },
    close() {
      try {
        ws.close();
      } catch {}
    },
  };
}

/** 从 state 快照里的 target 列表反推一个能通关的表达式？不行，只能真解。
 *  这里换个思路：让服务端把正确答案以外的东西都判错，
 *  然后我们从关卡种子本地重算一张同样的棋盘，用本地引擎解出来。
 *  这样测试是真的走了一遍判定逻辑，不是硬编码答案。 */
async function solveLocally(level, seed) {
  // 动态 import 站点自己的引擎，保证和服务端判定用的是同一套代码
  const { randomSpec, makeLevel } = await import(
    '../../src/games/chuange/levels.js'
  );
  const { judge } = await import('../../src/games/chuange/judge.js');
  const { parse } = await import('../../src/games/chuange/expr.js');

  const lv = makeLevel(randomSpec(seed), -1, seed);
  const answer = parse(lv.expr); // randomSpec 生成的 spec.expr 就是这局的唯一解
  const r = judge(lv, answer);
  return { expr: lv.expr, ok: r.ok };
}

const main = async () => {
  console.log('\n== 房间服务自检 ==\n');

  // 0. 健康检查
  const h = await fetch(`${BASE}/health`).then((r) => r.json());
  check('健康检查返回 ok', h.ok === true, JSON.stringify(h));
  check('协议版本是 1', h.protocol === 1);

  // 1. 建房
  const created = await fetch(`${BASE}/new`, { method: 'POST' }).then((r) => r.json());
  check('建房返回 4 位房间码', /^[0-9A-Z]{4}$/.test(created.code || ''), created.code);
  const CODE = created.code;

  // 2. 第一个人进房
  const A = await connect(CODE);
  const wA = await A.wait((m) => m.t === 'welcome');
  check('A 收到 welcome', !!wA.you && wA.you.seat === 1, JSON.stringify(wA.you));
  const s1 = await A.wait((m) => m.t === 'state');
  check('单人时状态是 waiting', s1.status === 'waiting', s1.status);

  // 3. 第二个人进房 → 应该自动开局
  const B = await connect(CODE);
  const wB = await B.wait((m) => m.t === 'welcome');
  check('B 拿到另一个座位', wB.you.seat === 2, String(wB.you.seat));

  const started = await A.wait((m) => m.t === 'state' && m.status === 'playing');
  check('两人到齐自动开局', started.status === 'playing');
  check('开局有棋盘', !!started.level && started.level.targets.length > 0);
  check(
    '棋盘快照里不含标准答案',
    !!started.level && !('expr' in started.level),
    JSON.stringify(Object.keys(started.level || {}))
  );
  check(
    '棋盘快照里不含种子',
    !!started.level && !('seed' in started.level),
    JSON.stringify(Object.keys(started.level || {}))
  );
  check('两边看到同一张棋盘', JSON.stringify(started.level.targets) === JSON.stringify((await B.wait((m) => m.t === 'state' && m.status === 'playing')).level.targets));

  // 4. A 先乱答一个，应该被判错
  //    盘外那段现在不判了，所以「判错」得靠没穿到目标格（miss）。
  A.send({ t: 'submit', expr: 'x+99' });
  const bad = await A.wait((m) => m.t === 'verdict');
  check('乱答被判错', bad.ok === false, bad.reason);
  check('判错原因是没穿到目标格', bad.reason === 'miss', bad.reason);

  // 5. 语法错误应该被抓到
  A.send({ t: 'submit', expr: 'sin(' });
  const syntax = await A.wait((m) => m.t === 'verdict' && m.reason === 'syntax');
  check('语法错误被识别', syntax.ok === false && syntax.reason === 'syntax');

  // 6. 拿到本局种子（开发钩子），本地算出正确表达式，提交 → 应该通关
  //    注意：种子不在 state 快照里（那是故意剥掉的），只能走后门读。
  const seedRes = await fetch(`${BASE}/room/${CODE}`, {
    headers: { 'x-test-secret': process.env.TEST_SECRET || 'arena-dev-only' },
  }).then((r) => r.json());
  const seed = seedRes.seed;
  check('开发钩子能读到本局种子', typeof seed === 'number', String(seed));

  const sol = await solveLocally(started.level, seed);
  check('本地能解出这一局', sol.ok === true, sol.expr);

  A.send({ t: 'submit', expr: sol.expr });
  const good = await A.wait((m) => m.t === 'verdict' && m.ok === true);
  check('正确答案通关', good.ok === true);
  check('判定带回命中数', good.hitCount === good.targetCount, `${good.hitCount}/${good.targetCount}`);
  check('判定带回用时', typeof good.ms === 'number' && good.ms >= 0, String(good.ms));

  // 7. 双方都收到「A 赢了这一局」
  const afterA = await B.wait((m) => m.t === 'state' && m.roundWinner === 1);
  check('B 看到 A 赢了这一局', afterA.roundWinner === 1);
  check('胜场记为 1:0', afterA.wins[1] === 1 && afterA.wins[2] === 0, JSON.stringify(afterA.wins));

  // 8. 同一个人再提交应该被挡
  A.send({ t: 'submit', expr: sol.expr });
  const dup = await A.wait((m) => m.t === 'error');
  check('已经解出的人不能再提交', typeof dup.error === 'string', dup.error);

  // 9. 双方都点「下一局」，应该开第二轮
  A.send({ t: 'next' });
  B.send({ t: 'next' });
  const round2 = await A.wait((m) => m.t === 'state' && m.round === 2, 6000);
  check('两边都点下一局才开新局', round2.round === 2, String(round2.round));
  check('第二局有新棋盘', round2.level && JSON.stringify(round2.level.targets) !== JSON.stringify(started.level.targets));

  // 10. A 再赢一局 → 达到 2 胜，比赛结束
  const seed2 = (
    await fetch(`${BASE}/room/${CODE}`, {
      headers: { 'x-test-secret': process.env.TEST_SECRET || 'arena-dev-only' },
    }).then((r) => r.json())
  ).seed;
  const sol2 = await solveLocally(round2.level, seed2);
  A.send({ t: 'submit', expr: sol2.expr });
  const overState = await A.wait((m) => m.t === 'state' && m.status === 'over', 6000);
  check('两胜后比赛结束', overState.status === 'over');
  check('比赛赢家是 1 号位', overState.matchWinner === 1, String(overState.matchWinner));

  // 11. B 掉线后房间应该回到等人状态（这里 A 还在，所以剩 1 人）
  B.close();
  await sleep(600);
  const solo = await A.wait((m) => m.t === 'state' && m.players.length === 1, 4000);
  check('一人掉线后房间剩一人', solo.players.length === 1);
  check('掉线后状态回到 waiting', solo.status === 'waiting', solo.status);

  // 12. 第三个人还能进来（房间没满）
  const C = await connect(CODE);
  const wC = await C.wait((m) => m.t === 'welcome');
  check('有人离开后新玩家能进', !!wC.you);
  check('新玩家拿到空出来的 2 号位', wC.you.seat === 2, String(wC.you.seat));

  A.close();
  C.close();

  // 13. 断掉所有连接后，房间应该被清空
  await sleep(800);
  const after = await fetch(`${BASE}/room/${CODE}`).then((r) => r.json());
  check('人都走光后房间被清空', after.players === 0, JSON.stringify(after));

  console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
  process.exit(fail ? 1 : 0);
};

main().catch((e) => {
  console.error('\n测试崩了：', e.message);
  console.error(e.stack);
  process.exit(1);
});
