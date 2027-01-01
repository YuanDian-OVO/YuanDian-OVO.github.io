// 象棋联机房间端到端协议测试：直接打本地 wrangler dev（默认 http://127.0.0.1:8788）。
// 覆盖：开房 / 入座 / 执子 / 走钟 / 走子 / 悔棋 / 求和 / 再来一局换边 / 认输 / 断线重连 / 满房拒绝。
// 跑法：node realtime/test/xiangqi-e2e.mjs   （或 XQ_ARENA=http://127.0.0.1:8788 node ...）
import net from 'node:net';
import tls from 'node:tls';
import process from 'node:process';

const BASE = (process.argv[2] || process.env.XQ_ARENA || 'http://127.0.0.1:8788').replace(/\/+$/, '');
const WS = BASE.replace(/^http/i, 'ws');
const RUN = Math.random().toString(36).slice(2, 8);

let passed = 0;
let failed = 0;
function ok(cond, msg, extra) {
  if (cond) {
    passed++;
    console.log('  ✓ ' + msg);
  } else {
    failed++;
    console.log('  ✗ ' + msg + (extra !== undefined ? ' → ' + JSON.stringify(extra) : ''));
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitUntil(fn, label, timeout = 7000, interval = 60) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeout) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (err) {
      last = err;
    }
    await sleep(interval);
  }
  throw new Error('等待超时：' + label + (last ? ' / ' + last.message : ''));
}

async function api(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, data };
}

class Player {
  constructor(name, token) {
    this.name = name;
    this.token = token;
    this.states = [];
    this.errors = [];
    this.pongs = 0;
    this.raw = [];
    this.closeInfo = null;
    this.wsError = null;
    this.ws = null;
  }
  connect(code) {
    this.closeInfo = null;
    this.wsError = null;
    this.ws = new WebSocket(`${WS}/x/room/${code}?t=${encodeURIComponent(this.token)}`);
    this.ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      this.raw.push(msg);
      if (msg.t === 'state') this.states.push(msg);
      else if (msg.t === 'error') this.errors.push(msg.message);
      else if (msg.t === 'pong') this.pongs++;
    });
    this.ws.addEventListener('close', (ev) => {
      this.closeInfo = { code: ev.code, reason: String(ev.reason || '') };
    });
    this.ws.addEventListener('error', (ev) => {
      this.wsError = String(ev?.message || ev?.error?.message || 'ws-error');
    });
    return waitUntil(() => this.latest(), this.name + ' 首次 state').then(() => this);
  }
  latest() {
    return this.states[this.states.length - 1] || null;
  }
  send(obj) {
    this.ws.send(JSON.stringify(obj));
  }
  waitLatest(pred, label, timeout) {
    return waitUntil(() => {
      const s = this.latest();
      return s && pred(s) ? s : null;
    }, this.name + ' ' + label, timeout);
  }
  waitError(text, label) {
    return waitUntil(() => this.errors.includes(text), this.name + ' 错误「' + (label || text) + '」', 5000).then(() => true);
  }
  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

function rawUpgradeStatus(code, token) {
  return new Promise((resolve) => {
    const u = new URL(BASE);
    const secure = u.protocol === 'https:';
    const port = Number(u.port || (secure ? 443 : 80));
    // 线上是 HTTPS，裸 HTTP 升级请求得走 TLS；本地 wrangler dev 是明文。
    const sock = secure ? tls.connect({ port, host: u.hostname, servername: u.hostname }) : net.connect(port, u.hostname);
    sock.on(secure ? 'secureConnect' : 'connect', () => {
      const q = token === undefined ? '' : `?t=${encodeURIComponent(token)}`;
      sock.write(
        `GET /x/room/${code}${q} HTTP/1.1\r\n` +
          `Host: ${u.host}\r\n` +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
          'Sec-WebSocket-Version: 13\r\n\r\n'
      );
    });
    let buf = '';
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      try {
        sock.destroy();
      } catch {}
      resolve(v);
    };
    sock.setTimeout(5000, () => finish('timeout'));
    sock.on('data', (d) => {
      buf += d.toString();
      const m = buf.match(/^HTTP\/1\.1 (\d+)/);
      if (m) finish(Number(m[1]));
    });
    sock.on('error', () => finish('socket-error'));
    sock.on('close', () => finish('closed'));
  });
}

async function main() {
  console.log('\n中国象棋联机 E2E · ' + BASE + '\n');

  /* ---------- 1. 健康检查 / 开房 ---------- */
  const health = await api('GET', '/health');
  ok(health.status === 200 && health.data && health.data.ok === true, '健康检查 200');
  ok(Array.isArray(health.data?.games) && health.data.games.includes('xiangqi'), '/health games 含 xiangqi', health.data?.games);

  const created = await api('POST', '/x/new', {});
  ok(created.status === 200 && created.data?.ok === true, 'POST /x/new 开房成功', created);
  const code = String(created.data?.code || '');
  ok(/^[A-Z0-9]{6}$/.test(code), '房间码为 6 位大写字母数字：' + code);
  const created2 = await api('POST', '/x/new', {});
  ok(created2.data?.ok === true && created2.data.code !== code, '第二次开房拿到不同房间码：' + created2.data?.code);

  const missing = await api('GET', '/x/room/000000?t=someone-' + RUN);
  ok(missing.status === 404 && missing.data?.ok === false, '不存在的房间返回 404', missing);
  ok(String(missing.data?.error || '').includes('房间不存在'), '404 带中文原因', missing.data?.error);

  /* ---------- 2. 入座 ---------- */
  const tokenRed = `red-${RUN}-Aa1`;
  const tokenBlack = `black-${RUN}-Bb2`;
  const tokenThird = `third-${RUN}-Cc3`;

  const before = await api('GET', `/x/room/${code}?t=${tokenRed}`);
  ok(before.status === 200 && before.data.ok === true, '入座前 HTTP 快照 200');
  ok(before.data.canEnter === true, '空房 canEnter=true');
  ok(before.data.occupied?.red === false && before.data.occupied?.black === false, '空房 occupied 全 false', before.data.occupied);
  ok(before.data.game?.board?.length === 90 && before.data.game.turn === 0 && before.data.game.moves.length === 0, '初始局面：90 格、红先、零步');
  ok(typeof before.data.serverNow === 'number' && before.data.clock?.runningSince === null, '快照含 serverNow，未开局 clock.runningSince=null');

  const red = new Player('红方', tokenRed);
  await red.connect(code);
  let s = red.latest();
  ok(s.you === 0, '第一个入座者 you=0（执红）', s.you);
  ok(s.occupied.red === true && s.occupied.black === false, '红已占座、黑空缺', s.occupied);
  ok(s.online.red === true && s.online.black === false, 'online 红 true 黑 false', s.online);
  ok(s.clock?.runningSince === null, '只坐一人时不开钟');
  ok(s.pending === null && s.rematch?.red === false && s.rematch?.black === false, 'pending=null，rematch 全 false');

  // 只来红方时抢走黑座之前，另一个新 token 的 canEnter 仍应为 true
  const mid = await api('GET', `/x/room/${code}?t=${tokenThird}`);
  ok(mid.data.canEnter === true, '黑座空着时新 token canEnter=true');

  // 先测试「抢座」：third 连进来会占黑座；这里改用 tokenBlack 先到。
  const black = new Player('黑方', tokenBlack);
  await black.connect(code);
  s = black.latest();
  ok(s.you === 1, '第二个入座者 you=1（执黑）', s.you);
  ok(s.occupied.red === true && s.occupied.black === true, 'occupied 双 true（黑方视角）', s.occupied);
  ok(s.online.red === true && s.online.black === true, 'online 双 true（黑方视角）', s.online);
  ok(typeof s.clock?.runningSince === 'number', '双方到齐后开钟 runningSince 为数字', s.clock);
  const atJoin = Math.abs(s.serverNow - Date.now());
  ok(atJoin < 15000, 'serverNow 与本地时钟大致一致（偏差 <15s）：' + atJoin + 'ms');

  await red.waitLatest((x) => x.online.black === true && x.occupied.black === true && x.clock.runningSince != null, '看到黑方入座');
  const occupancy = await waitUntil(async () => {
    const a = await api('GET', `/x/room/${code}?t=${tokenRed}`);
    const b = await api('GET', `/x/room/${code}?t=${tokenThird}`);
    return a.data.canEnter === true && b.data.canEnter === false ? { a, b } : null;
  }, '老 token canEnter=true 且新 token canEnter=false');
  ok(occupancy.b.data.occupied.black === true, '满房 HTTP 快照新 token canEnter=false、occupied 双 true');
  const fullStatus = await rawUpgradeStatus(code, tokenThird);
  ok(fullStatus === 409, '满房第三人 WebSocket 升级被 409 拒绝（实际 ' + fullStatus + '）');
  const noTokenStatus = await rawUpgradeStatus(code);
  ok(noTokenStatus === 400, '无凭证 WebSocket 升级被 400 拒绝（实际 ' + noTokenStatus + '）');

  /* ---------- 3. 走子 ---------- */
  black.send({ t: 'move', from: 70, to: 43 });
  await black.waitError('还没轮到你走');
  ok(true, '黑方抢在红方之前走子 → 还没轮到你走');

  red.send({ t: 'move', from: 1, to: 20 });
  await red.waitError('现在轮到红方');
  ok(true, '红方去动黑方的马 → 现在轮到红方（引擎拒绝）');

  // 线上往返有延迟，开钟到落子之间可能已经过了好几秒。
  // 所以不去死卡「剩余 ≈ 600000」，而是用开钟时刻和落子前后的 serverNow 估算应剩多少。
  const preRed = red.latest();
  const moveSentAt = Date.now();
  red.send({ t: 'move', from: 70, to: 67 }); // 炮二平五
  let rs = await red.waitLatest((x) => x.game.moves.length === 1, '红走完 1 步');
  let bs = await black.waitLatest((x) => x.game.moves.length === 1, '黑也收到第 1 步');
  ok(rs.game.turn === 1 && bs.game.turn === 1, '红走一步后 turn=1（轮到黑）', [rs.game.turn, bs.game.turn]);
  ok(rs.game.moves[0].from === 70 && rs.game.moves[0].to === 67, '走法记录 from=70 to=67');
  ok(rs.game.moves[0].notation === '炮二平五', '中文记谱：' + rs.game.moves[0].notation);
  ok(rs.game.board[67] === 6 && rs.game.board[70] === 0, '棋盘已更新：67 是红炮、70 清空');
  ok(rs.game.halfmove === 1, 'halfmove=1');
  ok(JSON.stringify(rs.game) === JSON.stringify(bs.game), '红黑双方收到的 game 完全一致');
  const expectedRed = 605000 - ((moveSentAt + rs.serverNow) / 2 - preRed.clock.runningSince);
  ok(Math.abs(rs.clock.red - expectedRed) < 3000 && rs.clock.red <= 605000, '红方走子后剩余时间加 5 秒（Fischer 加秒）：' + rs.clock.red + '（期望 ≈ ' + Math.round(expectedRed) + '）');
  ok(rs.clock.black === 600000, '红走子时黑方时钟不动（600000）', rs.clock.black);

  red.send({ t: 'move', from: 0, to: 1 });
  await red.waitError('还没轮到你走');
  ok(true, '红连走两步 → 还没轮到你走');

  black.send({ t: 'move', from: 0, to: 45 });
  await black.waitError('这步不合法');
  ok(true, '黑车被兵挡住硬走 → 这步不合法');

  black.send({ t: 'move', from: 1, to: 20 }); // 马2进3
  rs = await red.waitLatest((x) => x.game.moves.length === 2, '红收到第 2 步');
  bs = await black.waitLatest((x) => x.game.moves.length === 2, '黑走完第 2 步');
  ok(rs.game.turn === 0 && bs.game.turn === 0, '黑走一步后 turn=0（轮到红）');
  ok(rs.game.moves[1].from === 1 && rs.game.moves[1].to === 20, '黑马 from=1 to=20');
  ok(rs.game.board[20] === 12 && rs.game.board[1] === 0, '黑马落到 20（12 = 8|4）');

  red.send({ t: 'ping' });
  await waitUntil(() => red.pongs === 1, '红方收到 pong');
  ok(true, 'ping → pong 心跳正常');

  /* ---------- 4. 悔棋 ---------- */
  red.send({ t: 'undo-offer' });
  await red.waitLatest((x) => x.pending && x.pending.kind === 'undo' && x.pending.from === 0, '悔棋请求广播');
  await black.waitLatest((x) => x.pending && x.pending.kind === 'undo' && x.pending.from === 0, '黑收到悔棋请求');
  ok(true, '红提悔棋 → pending={kind:undo,from:0} 双方可见');

  red.send({ t: 'undo-accept' });
  await red.waitError('等对方回应');
  ok(true, '提议方不能自己同意 → 等对方回应');

  black.send({ t: 'undo-accept' });
  rs = await red.waitLatest((x) => x.game.moves.length === 0 && x.pending === null, '红看到悔棋生效');
  bs = await black.waitLatest((x) => x.game.moves.length === 0 && x.pending === null, '黑看到悔棋生效');
  ok(rs.game.turn === 0 && bs.game.turn === 0, '悔两步后回到红先');
  ok(rs.game.board[70] === 6 && rs.game.board[1] === 12 && rs.game.board[20] === 0, '悔棋后棋盘复原');
  ok(rs.clock.runningSince != null, '悔棋后棋钟继续走');
  await black.waitLatest((x) => x.pending === null && x.game.moves.length === 0, '黑 pending 清空');

  /* ---------- 5. 求和 ---------- */
  red.send({ t: 'draw-offer' });
  await black.waitLatest((x) => x.pending && x.pending.kind === 'draw' && x.pending.from === 0, '黑收到求和');
  black.send({ t: 'draw-decline' });
  await red.waitLatest((x) => x.pending === null, '红看到求和被拒');
  ok(red.latest().game.result === null, '求和被拒后对局继续（result=null）');
  ok(true, '求和 → 拒绝 → 继续下棋');

  // 再走一步，免得求和永远停留在无子可悔的状态
  red.send({ t: 'move', from: 70, to: 67 });
  await black.waitLatest((x) => x.game.moves.length === 1, '求和被拒后红方仍能走子');
  ok(true, '求和被拒后仍可正常走子');

  red.send({ t: 'draw-offer' });
  await black.waitLatest((x) => x.pending && x.pending.kind === 'draw', '黑收到第二次求和');
  black.send({ t: 'draw-accept' });
  rs = await red.waitLatest((x) => x.game.result, '红看到和棋结果');
  bs = await black.waitLatest((x) => x.game.result, '黑看到和棋结果');
  ok(rs.game.result.winner === 'draw' && rs.game.result.reason === 'draw-agreed', '双方同意 → result={winner:draw,reason:draw-agreed}', rs.game.result);
  ok(rs.clock.runningSince === null && bs.clock.runningSince === null, '和棋后棋盘冻结（runningSince=null）');
  ok(rs.pending === null, '和棋后 pending 清空');

  red.send({ t: 'move', from: 0, to: 1 });
  await red.waitError('这局已经结束了');
  ok(true, '终局后禁止走子 → 这局已经结束了');

  /* ---------- 6. 再来一局：换边换先 ---------- */
  red.send({ t: 'rematch' });
  await red.waitLatest((x) => x.rematch.red === true && x.rematch.black === false, '红方请求再来一局');
  await black.waitLatest((x) => x.rematch.red === true && x.rematch.black === false, '黑看到对方请求再来一局');
  ok(black.latest().rematch.red === true && black.latest().rematch.black === false, '黑方看到红方已请求再来一局（rematch.red=true）');

  black.send({ t: 'rematch' });
  rs = await red.waitLatest((x) => x.gameNo === 2, '红进入第 2 局');
  bs = await black.waitLatest((x) => x.gameNo === 2, '黑进入第 2 局');
  ok(rs.you === 1 && bs.you === 0, '再来一局后双方换边：原红 you=1、原黑 you=0', [rs.you, bs.you]);
  ok(rs.game.moves.length === 0 && rs.game.turn === 0 && !rs.game.result, '新局清空：0 步、红先、无结果');
  ok(rs.game.board[70] === 6 && rs.game.board[1] === 12, '新局棋盘为初始摆法');
  ok(rs.clock.runningSince != null && rs.clock.red === 600000 && rs.clock.black === 600000, '新局棋钟重置为 10 分钟且开走');
  ok(rs.rematch.red === false && rs.rematch.black === false && rs.pending === null, '新局 rematch/pending 清空');

  // 换边后由「原黑方」执红先行
  black.send({ t: 'move', from: 70, to: 67 });
  rs = await red.waitLatest((x) => x.game.moves.length === 1, '原红方收到新局第 1 步');
  bs = await black.waitLatest((x) => x.game.moves.length === 1, '原黑方（新红）走出第 1 步');
  ok(bs.game.turn === 1 && bs.game.moves[0].notation === '炮二平五', '换边后新红方可以走子');

  /* ---------- 7. 认输 ---------- */
  black.send({ t: 'resign' }); // 新红方（原黑）认输 → 黑胜（seat 1 = 原红）
  rs = await red.waitLatest((x) => x.game.result && x.game.result.reason === 'resign', '红看到认输结果');
  bs = await black.waitLatest((x) => x.game.result && x.game.result.reason === 'resign', '黑看到认输结果');
  ok(rs.game.result.winner === 1 && bs.game.result.winner === 1, '红方认输 → winner=1（黑胜）', rs.game.result);
  ok(rs.clock.runningSince === null, '认输后停钟');
  ok(rs.gameNo === 2 && rs.game.moves.length === 1, '认输只结束当前这局，历史步数保留');

  /* ---------- 8. 断线重连 ---------- */
  red.close();
  await black.waitLatest((x) => x.online.black === false, '红下线后黑看到 online.black=false');
  bs = black.latest();
  ok(bs.occupied.red === true && bs.occupied.black === true, '断线后座位仍保留（occupied 双 true）');
  ok(bs.game.result?.reason === 'resign' && bs.game.moves.length === 1, '断线不清空对局');

  await red.connect(code);
  rs = red.latest();
  ok(rs.you === 1, '同一 token 断线重连回到原座位 you=1');
  ok(rs.gameNo === 2 && rs.game.result?.reason === 'resign' && rs.game.moves.length === 1, '重连后对局状态仍在（第 2 局、认输、1 步）');
  ok(rs.online.red === true && rs.online.black === true, '重连后双方 online 都 true');
  await black.waitLatest((x) => x.online.black === true, '黑看到红方重连上线');
  ok(true, '断线重连恢复在线标记');

  /* ---------- 9. 收尾 ---------- */
  red.send({ t: 'rematch' });
  await red.waitLatest((x) => x.rematch[rs.you === 1 ? 'black' : 'red'] === true || x.rematch.red === true || x.rematch.black === true, '可再次请求 rematch');
  ok(true, '终局后仍可发起下一局');

  red.close();
  black.close();
  await sleep(300);
}

main()
  .catch((err) => {
    failed++;
    console.error('\n测试中断：' + (err && err.stack ? err.stack : err));
  })
  .finally(() => {
    console.log('\n——————————————');
    console.log(`中国象棋联机 E2E：通过 ${passed}，失败 ${failed}`);
    console.log('——————————————\n');
    process.exit(failed ? 1 : 0);
  });
