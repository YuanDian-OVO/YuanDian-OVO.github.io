/**
 * 原点 · 穿格对战房间
 *
 * 一个 Cloudflare Worker，路由层很薄，真正的房间逻辑在 Durable Object 里。
 * 一个房间码对应一个 DO 实例，天然串行——不用自己写房间锁，
 * 两个人同时提交也不会出现竞态。
 *
 * 关键点：判定在服务端跑。
 * 前端那份 judge.js 只用来做「实时预览」的自我判断，
 * 真正的输赢由这里的 judge() 决定，改控制台也没用。
 */

import { makeLevel, randomSpec } from '../../src/games/chuange/levels.js';
import { judge } from '../../src/games/chuange/judge.js';
import { parse } from '../../src/games/chuange/expr.js';
export { TradeRoom } from './trade-room.js';
import { QuoridorRoom } from './quoridor-room.js';
import { GomokuRoom } from './gomoku-room.js';
export { GomokuRoom };
export { PeerSignalRoom } from './peer-room.js';
import { XiangqiRoom } from './xiangqi-room.js';
export { XiangqiRoom };
import { DoudizhuRoom } from './doudizhu-room.js';
export { DoudizhuRoom };
import peerLabHtml from './peer-lab.html';
import generalsLabHtml from './generals-lab.html';

const CORS_MAX_AGE = '86400';

function corsHeaders(origin, env) {
  const allow = (env.ALLOWED_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const ok = allow.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : allow[0] || '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Max-Age': CORS_MAX_AGE,
    Vary: 'Origin',
  };
}

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra },
  });

/** 房间码：去掉容易看错的 0/O/1/I/L */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function newCode(len = 4) {
  const b = new Uint8Array(len);
  crypto.getRandomValues(b);
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHABET[b[i] % ALPHABET.length];
  return s;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin, env) });
    }

    if (url.pathname === '/health') {
      return json(
        { ok: true, service: 'yuandian-arena', protocol: 1, games: ['chuange', 'quoridor', 'gomoku', 'xiangqi', 'doudizhu'] },
        200,
        corsHeaders(origin, env)
      );
    }

    /*
     * 将军棋 · 房主直连试验场
     * Worker 保管房间码 / 房主密钥，转发SDP、ICE；直连失败时也转发游戏数据帧。
     * 规则仍由房主浏览器裁决，Worker不保存房间状态。
     * 房间命名空间与上面的棋类独立，避免任何协议互相影响。
     */
    if ((url.pathname === '/peer/lab' || url.pathname === '/peer/lab/') && request.method === 'GET') {
      return new Response(peerLabHtml, {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
          'Referrer-Policy': 'no-referrer',
        },
      });
    }
    /*
     * 将军棋（房主直连版）
     * 页面、规则实现、棋盘全部打包进这一份 HTML；信令复用上面的 /peer/*。
     * 给入口一个干净的短地址；同时也是邀请链接的落点。
     */
    if ((url.pathname === '/generals' || url.pathname === '/generals/' || url.pathname === '/generals/lab') && request.method === 'GET') {
      return new Response(generalsLabHtml, {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
          'Referrer-Policy': 'no-referrer',
        },
      });
    }
    if (url.pathname === '/peer/health' && request.method === 'GET') {
      return json({ ok: true, service: 'yuandian-peer', protocol: 1 }, 200, corsHeaders(origin, env));
    }
    if (url.pathname === '/peer/new' && request.method === 'POST') {
      const allowed = (env.ALLOWED_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
      const headers = { ...corsHeaders(origin, env), 'Cache-Control': 'no-store' };
      if (!allowed.includes(origin) && origin !== url.origin) return json({ ok: false, error: '来源不受允许' }, 403, headers);
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = newCode(6);
        const stub = env.PEER_ROOMS.get(env.PEER_ROOMS.idFromName(code));
        const created = await stub.fetch(new Request('https://peer.internal/init', { method: 'POST' }));
        if (created.status === 409) continue;
        const body = await created.json();
        return json({ ok: true, code, hostKey: body.hostKey, ttlHours: 3 }, 200, headers);
      }
      return json({ ok: false, error: '暂时无法创建房间，请重试' }, 503, headers);
    }
    const peerRoom = url.pathname.match(/^\/peer\/room\/([2-9A-HJ-NP-Z]{6})\/ws$/i);
    if (peerRoom) {
      const allowed = (env.ALLOWED_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
      if (!allowed.includes(origin) && origin !== url.origin) return new Response('来源不受允许', { status: 403 });
      const code = peerRoom[1].toUpperCase();
      if (request.headers.get('Upgrade') !== 'websocket') return json({ ok: false, error: '需要 WebSocket' }, 426);
      const stub = env.PEER_ROOMS.get(env.PEER_ROOMS.idFromName(code));
      const target = new URL(request.url);
      target.pathname = '/ws';
      return stub.fetch(new Request(target, request));
    }

    /* ----- 步步为营：同一个 Worker 下的独立房间空间 ----- */
    if (url.pathname === '/q/new' && request.method === 'POST') {
      return json({ ok: true, code: newCode() }, 200, corsHeaders(origin, env));
    }
    const qm = url.pathname.match(/^\/q\/room\/([A-Z0-9]{2,12})$/i);
    if (qm) {
      const code = qm[1].toUpperCase();
      const stub = env.QROOMS.get(env.QROOMS.idFromName(`q:${code}`));
      return stub.fetch(request);
    }

    /* ----- 五子棋：同一个 Worker 下的独立房间空间 ----- */
    if (url.pathname === '/g/new' && request.method === 'POST') {
      return json({ ok: true, code: newCode() }, 200, corsHeaders(origin, env));
    }
    const gm = url.pathname.match(/^\/g\/room\/([A-Z0-9]{2,12})$/i);
    if (gm) {
      const code = gm[1].toUpperCase();
      const stub = env.GROOMS.get(env.GROOMS.idFromName(`g:${code}`));
      return stub.fetch(request);
    }

    /* ----- 中国象棋：六位房间码，独立房间空间，规则与棋钟都在 DO 里 ----- */
    if (url.pathname === '/x/new' && request.method === 'POST') {
      for (let attempt = 0; attempt < 4; attempt++) {
        const code = newCode(6);
        const stub = env.XROOMS.get(env.XROOMS.idFromName(`x:${code}`));
        const initUrl = `https://xiangqi.internal/init?init=1&code=${code}`;
        const created = await stub.fetch(new Request(initUrl, { method: 'POST' }));
        if (created.ok) return json({ ok: true, code }, 200, corsHeaders(origin, env));
      }
      return json({ ok: false, error: '房间号码暂时不够用，请重试' }, 503, corsHeaders(origin, env));
    }
    const xm = url.pathname.match(/^\/x\/room\/([A-Z0-9]{4,12})$/i);
    if (xm) {
      const code = xm[1].toUpperCase();
      const stub = env.XROOMS.get(env.XROOMS.idFromName(`x:${code}`));
      return stub.fetch(request);
    }

    /* ----- 斗地主：六位房间码，三人一桌，空位由电脑补上 ----- */
    if (url.pathname === '/d/new' && request.method === 'POST') {
      for (let attempt = 0; attempt < 4; attempt++) {
        const code = newCode(6);
        const stub = env.DDZROOMS.get(env.DDZROOMS.idFromName(`d:${code}`));
        const initUrl = `https://doudizhu.internal/init?init=1&code=${code}`;
        const created = await stub.fetch(new Request(initUrl, { method: 'POST' }));
        if (created.ok) return json({ ok: true, code }, 200, corsHeaders(origin, env));
      }
      return json({ ok: false, error: '房间号码暂时不够用，请重试' }, 503, corsHeaders(origin, env));
    }
    const dm = url.pathname.match(/^\/d\/room\/([A-Z0-9]{4,12})$/i);
    if (dm) {
      const code = dm[1].toUpperCase();
      const stub = env.DDZROOMS.get(env.DDZROOMS.idFromName(`d:${code}`));
      return stub.fetch(request);
    }

    // 暗箱交易使用独立房间表与协议，不影响原穿格房间。
    if (url.pathname.startsWith('/trade/')) {
      const allowed = (env.ALLOWED_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
      const tradeHeaders = { ...corsHeaders(origin, env), 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Cache-Control': 'no-store' };
      if (url.pathname === '/trade/health' && request.method === 'GET') {
        return json({ ok: true, service: 'yuandian-trade', protocol: 1 }, 200, tradeHeaders);
      }
      if (!allowed.includes(origin)) return json({ ok: false, error: '来源不受允许' }, 403, tradeHeaders);
      if (url.pathname === '/trade/new' && request.method === 'POST') {
        for (let attempt = 0; attempt < 5; attempt++) {
          const code = newCode(6);
          const stub = env.TRADE_ROOMS.get(env.TRADE_ROOMS.idFromName(code));
          const created = await stub.fetch(new Request(`https://trade.internal/trade/room/${code}/create`, { method: 'POST', headers: { Origin: origin } }));
          if (created.status !== 409) return new Response(created.body, { status: created.status, headers: { ...tradeHeaders, 'Content-Type': 'application/json; charset=utf-8' } });
        }
        return json({ ok: false, error: '暂时无法创建房间，请重试' }, 503, tradeHeaders);
      }
      const tradeRoom = url.pathname.match(/^\/trade\/room\/([23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6})$/i);
      if (tradeRoom && request.method === 'GET') {
        const stub = env.TRADE_ROOMS.get(env.TRADE_ROOMS.idFromName(tradeRoom[1].toUpperCase()));
        return stub.fetch(request);
      }
      return json({ ok: false, error: 'not found' }, 404, tradeHeaders);
    }

    // 新建房间：返回一个码，房间实例在第一次有人连进去时才创建
    if (url.pathname === '/new' && request.method === 'POST') {
      return json({ ok: true, code: newCode() }, 200, corsHeaders(origin, env));
    }

    const m = url.pathname.match(/^\/room\/([A-Z0-9]{2,12})$/i);
    if (m) {
      const code = m[1].toUpperCase();
      const id = env.ROOMS.idFromName(code);
      const stub = env.ROOMS.get(id);
      return stub.fetch(request);
    }

    return json({ ok: false, error: 'not found' }, 404, corsHeaders(origin, env));
  },
};

/* ------------------------------------------------------------------ */

const MAX_EXPR = 120;

export { QuoridorRoom };

export class Room {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  /* ------------------------------ HTTP ------------------------------ */

  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    const headers = corsHeaders(origin, this.env);

    if (request.headers.get('Upgrade') !== 'websocket') {
      const st = await this.load();
      const payload = {
        ok: true,
        code: st.code,
        status: st.status,
        players: Object.keys(st.players).length,
        round: st.round,
        roundWinner: st.roundWinner,
      };
      // 测试钩子：只有服务端配了 TEST_SECRET 且请求带对钥匙，才把种子放出来。
      // 生产环境不配这个变量，这个分支就永远不会成立。
      const secret = this.env.TEST_SECRET;
      if (secret && request.headers.get('x-test-secret') === secret) {
        payload.seed = st.roundSeed;
      }
      return json(payload, 200, headers);
    }

    const code = new URL(request.url).pathname.split('/').pop().toUpperCase();
    const st = await this.load(code);
    const max = Number(this.env.MAX_PLAYERS || 2);

    if (Object.keys(st.players).length >= max && st.status !== 'over') {
      return new Response('房间已满', { status: 409, headers });
    }

    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);

    const player = {
      id: 'p_' + crypto.randomUUID().slice(0, 8),
      name: '',
      seat: this.nextSeat(st),
      joinedAt: Date.now(),
      solvedAt: null,
      expr: '',
    };
    server.serializeAttachment({ playerId: player.id });

    st.players[player.id] = player;
    st.updatedAt = Date.now();
    await this.save(st);

    // 先把「你是谁」单独发出去，再广播房间状态
    this.send(server, { t: 'welcome', you: { id: player.id, seat: player.seat }, code: st.code });
    await this.maybeStart(st);
    await this.broadcast(st);

    return new Response(null, { status: 101, webSocket: client });
  }

  /* --------------------------- WS 生命周期 --------------------------- */

  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return this.send(ws, { t: 'error', error: '消息不是合法 JSON' });
    }

    const att = ws.deserializeAttachment() || {};
    const st = await this.load();
    const me = st.players[att.playerId];
    if (!me) {
      this.send(ws, { t: 'error', error: '这个连接已经不在房间里了，刷新重进' });
      return;
    }

    switch (msg.t) {
      case 'ping':
        return this.send(ws, { t: 'pong', now: Date.now() });

      case 'name': {
        me.name = String(msg.name || '').slice(0, 16) || me.name;
        st.updatedAt = Date.now();
        await this.save(st);
        return this.broadcast(st);
      }

      case 'submit':
        return this.onSubmit(st, me, ws, msg);

      case 'next':
        return this.onNext(st, me);

      case 'rematch':
        return this.onRematch(st, me);

      default:
        return this.send(ws, { t: 'error', error: '未知的消息类型' });
    }
  }

  async webSocketClose(ws) {
    const att = ws.deserializeAttachment() || {};
    const st = await this.load();
    if (st.players[att.playerId]) {
      delete st.players[att.playerId];
      st.updatedAt = Date.now();
      // 人走光了就清房间，别让空屋子一直占着 storage
      if (Object.keys(st.players).length === 0) {
        await this.ctx.storage.deleteAll();
        return;
      }
      // 少了一个人：这局作废，回到等人状态
      if (st.status === 'playing') {
        st.status = 'waiting';
        st.roundStartedAt = null;
        for (const p of Object.values(st.players)) {
          p.solvedAt = null;
          p.expr = '';
        }
      }
      await this.save(st);
      await this.broadcast(st);
    }
    try {
      ws.close();
    } catch {}
  }

  async webSocketError(ws) {
    return this.webSocketClose(ws);
  }

  /* ------------------------------ 游戏逻辑 ------------------------------ */

  async onSubmit(st, me, ws, msg) {
    if (st.status !== 'playing') {
      return this.send(ws, { t: 'error', error: '现在还没开始对局' });
    }
    if (st.roundWinner) {
      return this.send(ws, { t: 'error', error: '这一局已经结束了' });
    }
    if (me.solvedAt) {
      return this.send(ws, { t: 'error', error: '你已经解出来了，等对手' });
    }

    const expr = String(msg.expr || '').trim();
    if (!expr) return this.send(ws, { t: 'error', error: '空的表达式' });
    if (expr.length > MAX_EXPR) return this.send(ws, { t: 'error', error: '表达式太长' });

    const level = this.buildLevel(st);
    let fn;
    try {
      fn = parse(expr);
    } catch (e) {
      return this.send(ws, { t: 'verdict', ok: false, reason: 'syntax', error: e.message });
    }

    const r = judge(level, fn);
    me.expr = expr;
    me.solvedAt = r.ok ? Date.now() : null;

    if (r.ok && !st.roundWinner) {
      st.roundWinner = me.seat;
      st.roundEndedAt = Date.now();
      st.wins[me.seat] = (st.wins[me.seat] || 0) + 1;
      if (st.wins[me.seat] >= Number(st.targetWins || 2)) {
        st.status = 'over';
        st.matchWinner = me.seat;
      }
    }

    st.updatedAt = Date.now();
    await this.save(st);

    this.send(ws, {
      t: 'verdict',
      ok: r.ok,
      reason: r.reason,
      hitCount: r.hitCount,
      targetCount: r.targetCount,
      firstRed: r.firstRed,
      undefinedCount: r.undefinedCount,
      outsideCount: r.outsideCount,
      ms: r.ok ? me.solvedAt - st.roundStartedAt : null,
    });
    await this.broadcast(st);
  }

  async onNext(st, me) {
    if (st.status !== 'playing' && st.status !== 'over') return;
    if (st.status === 'over') return;

    // 两个人都点「下一局」才开新局，避免一个人抢跑
    st.ready = st.ready || {};
    st.ready[me.seat] = true;
    const need = Object.keys(st.players).length;
    if (Object.keys(st.ready).length >= need) {
      await this.startRound(st);
    } else {
      st.updatedAt = Date.now();
      await this.save(st);
      await this.broadcast(st);
    }
  }

  async onRematch(st, me) {
    if (st.status !== 'over') return;
    st.rematch = st.rematch || {};
    st.rematch[me.seat] = true;
    const need = Object.keys(st.players).length;
    if (Object.keys(st.rematch).length >= need) {
      st.status = 'playing';
      st.wins = { 1: 0, 2: 0 };
      st.matchWinner = null;
      st.rematch = {};
      await this.startRound(st);
    } else {
      st.updatedAt = Date.now();
      await this.save(st);
      await this.broadcast(st);
    }
  }

  /** 人齐了就开局 */
  async maybeStart(st) {
    const max = Number(this.env.MAX_PLAYERS || 2);
    if (st.status === 'waiting' && Object.keys(st.players).length >= max) {
      st.status = 'playing';
      st.wins = { 1: 0, 2: 0 };
      await this.startRound(st);
    } else {
      await this.save(st);
    }
  }

  async startRound(st) {
    st.round = (st.round || 0) + 1;
    st.roundSeed = (Math.random() * 0xffffffff) >>> 0;
    st.roundStartedAt = Date.now();
    st.roundWinner = null;
    st.roundEndedAt = null;
    st.ready = {};
    for (const p of Object.values(st.players)) {
      p.solvedAt = null;
      p.expr = '';
    }
    st.status = st.matchWinner ? 'over' : 'playing';
    st.updatedAt = Date.now();
    await this.save(st);
    await this.broadcast(st);
  }

  buildLevel(st) {
    return makeLevel(randomSpec(st.roundSeed), -1, st.roundSeed);
  }

  /* ------------------------------ 存储 ------------------------------ */

  async load(code) {
    let st = await this.ctx.storage.get('room');
    if (!st) {
      st = {
        code: code || '????',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        status: 'waiting',
        round: 0,
        roundSeed: 0,
        wins: { 1: 0, 2: 0 },
        targetWins: 2,
        roundWinner: null,
        matchWinner: null,
        players: {},
      };
      await this.ctx.storage.put('room', st);
    }
    return st;
  }

  async save(st) {
    await this.ctx.storage.put('room', st);
  }

  nextSeat(st) {
    const taken = new Set(Object.values(st.players).map((p) => p.seat));
    return taken.has(1) ? 2 : 1;
  }

  /* ------------------------------ 广播 ------------------------------ */

  /** 发给客户端的房间快照：**必须剥掉 level.expr 与 seed**
   *  —— expr 是标准答案，seed 能让客户端用 randomSpec(seed) 反推出答案，
   *  两个都不能出这个进程。棋盘只发格子坐标，够画就行。 */
  snapshot(st) {
    let level = null;
    if (st.status === 'playing' || st.status === 'over') {
      if (st.roundSeed) {
        const lv = this.buildLevel(st);
        level = {
          name: lv.name,
          diff: lv.diff,
          targets: [...lv.targets],
          reds: [...lv.reds],
        };
      }
    }
    return {
      t: 'state',
      status: st.status,
      code: st.code,
      round: st.round,
      wins: st.wins,
      targetWins: st.targetWins,
      roundWinner: st.roundWinner,
      matchWinner: st.matchWinner,
      level,
      players: Object.values(st.players).map((p) => ({
        seat: p.seat,
        name: p.name || `玩家 ${p.seat}`,
        solved: !!p.solvedAt,
        expr: p.expr || '',
        solvedMs: p.solvedAt && st.roundStartedAt ? p.solvedAt - st.roundStartedAt : null,
      })),
      ready: Object.keys(st.ready || {}).length,
      need: Object.keys(st.players).length,
    };
  }

  async broadcast(st) {
    const msg = this.snapshot(st);
    for (const ws of this.ctx.getWebSockets()) {
      this.send(ws, msg);
    }
  }

  send(ws, obj) {
    try {
      ws.send(JSON.stringify(obj));
    } catch {}
  }
}
