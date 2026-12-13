/**
 * 原点 · 五子棋联机房间
 *
 * 和穿格/步步为营共用同一个 Worker，但走 /g/ 前缀、独立的 Durable Object。
 *
 * 服务端 authoritative 判定：客户端只发 {t:'act', action:{r,c}}，
 * 服务端用 src/games/gomoku/logic.js 的 applyChecked 校验再落盘。
 * 棋盘是完全信息，不需要藏种子或答案。
 */

import { createBoard, applyChecked, findWinner, isFull, BLACK, WHITE } from '../../src/games/gomoku/logic.js';

const CORS_MAX_AGE = '86400';

function corsHeaders(origin, env) {
  const allow = (env.ALLOWED_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const ok = allow.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : allow[0] || '*',
    'Access-Control-Allow-Methods': 'GET,OPTIONS',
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

const cleanToken = (raw) =>
  String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 48);

export class GomokuRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  /* ------------------------------ HTTP ------------------------------ */

  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    const headers = corsHeaders(origin, this.env);
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      const st = await this.load();
      return json(this.snapshot(st, false), 200, headers);
    }

    const code = url.pathname.split('/').pop().toUpperCase();
    const token = cleanToken(url.searchParams.get('t'));
    const st = await this.load(code);

    const seat = this.seatFor(st, token);
    if (!seat) {
      return json({ ok: false, error: '房间已满，换个房间码' }, 409, headers);
    }
    if (!st.seats[seat]) st.seats[seat] = { token, name: `玩家 ${seat}` };

    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ seat, token });

    st.updatedAt = Date.now();
    await this.save(st);

    this.send(server, { t: 'welcome', you: { seat, token }, code: st.code });
    await this.maybeStart(st);
    await this.broadcast(st);

    return new Response(null, { status: 101, webSocket: client });
  }

  /** 找这个 token 的座位；没有就分一个空座位；都满了返回 0 */
  seatFor(st, token) {
    if (token) {
      for (const s of [1, 2]) {
        if (st.seats[s] && st.seats[s].token === token) return s;
      }
    }
    for (const s of [1, 2]) if (!st.seats[s]) return s;
    return 0;
  }

  connectedSeats() {
    const set = new Set();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment ? ws.deserializeAttachment() : {};
      if (att && att.seat) set.add(att.seat);
    }
    return set;
  }

  /* --------------------------- WS 生命周期 --------------------------- */

  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return this.send(ws, { t: 'error', error: '消息不是合法 JSON' });
    }

    const att = ws.deserializeAttachment ? ws.deserializeAttachment() : {};
    const st = await this.load();
    if (!att || !att.seat || !st.seats[att.seat]) {
      return this.send(ws, { t: 'error', error: '连接已失效，刷新重进' });
    }
    const me = att.seat;

    switch (msg.t) {
      case 'ping':
        return this.send(ws, { t: 'pong', now: Date.now() });

      case 'name': {
        st.seats[me].name =
          String(msg.name || '')
            .trim()
            .slice(0, 16) || `玩家 ${me}`;
        st.updatedAt = Date.now();
        await this.save(st);
        return this.broadcast(st);
      }

      case 'act':
        return this.onAct(st, me, ws, msg);

      case 'next':
        return this.onNext(st, me);

      case 'rematch':
        return this.onRematch(st, me);

      default:
        return this.send(ws, { t: 'error', error: '未知的消息类型' });
    }
  }

  async webSocketClose() {
    const st = await this.load();
    if (st.status === 'playing' && !st.game?.winner) st.paused = true;
    st.updatedAt = Date.now();
    await this.save(st);
    await this.broadcast(st);
  }

  async webSocketError(ws) {
    return this.webSocketClose(ws);
  }

  /* ------------------------------ 游戏 ------------------------------ */

  async onAct(st, seat, ws, msg) {
    if (st.status !== 'playing' || !st.game) {
      return this.send(ws, { t: 'error', error: '现在还没开局' });
    }
    if (st.paused) {
      return this.send(ws, { t: 'error', error: '对手掉线了，等他回来' });
    }
    if (st.game.winner !== null) {
      return this.send(ws, { t: 'error', error: '本局已结束，点下一局' });
    }

    const me = seat - 1; // 座位序号 0/1
    if (st.game.turn !== me) {
      return this.send(ws, { t: 'error', error: '还没轮到你' });
    }

    // logic.js 的棋子用 BLACK=1 / WHITE=2，座位序号要换算过去
    const player = me === 0 ? BLACK : WHITE;
    const next = applyChecked(st.game.board, player, msg.action);
    if (!next) {
      return this.send(ws, { t: 'error', error: '这一步不合法' });
    }

    const result = findWinner(next);
    const game = {
      board: next,
      turn: result ? st.game.turn : st.game.turn === 0 ? 1 : 0,
      winner: result ? result.player : isFull(next) ? -1 : null,
      last: msg.action,
      winLine: result ? result.cells : null,
      moves: (st.game.moves || 0) + 1,
    };
    st.game = game;
    st.updatedAt = Date.now();

    if (game.winner !== null && game.winner !== -1) {
      // winner 是棋子值 BLACK=1 / WHITE=2，正好对应座位 1 / 2
      const winnerSeat = game.winner;
      st.wins[winnerSeat] = (st.wins[winnerSeat] || 0) + 1;
      st.ready = {};
      if (st.wins[winnerSeat] >= Number(st.targetWins || 2)) {
        st.status = 'over';
        st.matchWinner = winnerSeat;
      }
    }

    await this.save(st);
    await this.broadcast(st);
  }

  async onNext(st, seat) {
    if (st.status !== 'playing' || !st.game || st.game.winner === null) return;
    const conn = this.connectedSeats();
    if (conn.size < 2) return;

    st.ready = st.ready || {};
    st.ready[seat] = true;
    if (Object.keys(st.ready).length >= 2) {
      st.game = freshGame();
      st.ready = {};
      st.updatedAt = Date.now();
      await this.save(st);
      await this.broadcast(st);
    }
  }

  async onRematch(st, seat) {
    if (st.status !== 'over') return;
    const conn = this.connectedSeats();
    if (conn.size < 2) return;

    st.rematch = st.rematch || {};
    st.rematch[seat] = true;
    if (Object.keys(st.rematch).length >= 2) {
      st.status = 'playing';
      st.matchWinner = null;
      st.wins = { 1: 0, 2: 0 };
      st.ready = {};
      st.rematch = {};
      st.game = freshGame();
      st.updatedAt = Date.now();
      await this.save(st);
      await this.broadcast(st);
    }
  }

  async maybeStart(st) {
    const conn = this.connectedSeats();
    if (st.status === 'waiting' && st.seats[1] && st.seats[2] && conn.size >= 2) {
      st.status = 'playing';
      st.game = freshGame();
      st.wins = { 1: 0, 2: 0 };
      st.matchWinner = null;
      st.ready = {};
      st.rematch = {};
      st.paused = false;
      st.updatedAt = Date.now();
      await this.save(st);
    }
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
        seats: { 1: null, 2: null },
        wins: { 1: 0, 2: 0 },
        targetWins: 2,
        matchWinner: null,
        game: null,
        paused: false,
        ready: {},
        rematch: {},
      };
      await this.ctx.storage.put('room', st);
    }
    return st;
  }

  async save(st) {
    await this.ctx.storage.put('room', st);
  }

  /* ------------------------------ 广播 ------------------------------ */

  snapshot(st, full = true) {
    const conn = this.connectedSeats();
    return {
      t: 'state',
      code: st.code,
      status: st.status,
      seats: [
        st.seats[1]
          ? { seat: 1, name: st.seats[1].name || '玩家 1', connected: conn.has(1) }
          : null,
        st.seats[2]
          ? { seat: 2, name: st.seats[2].name || '玩家 2', connected: conn.has(2) }
          : null,
      ],
      wins: st.wins,
      targetWins: st.targetWins,
      matchWinner: st.matchWinner,
      game: st.game,
      paused: !!st.paused,
      ready: Object.keys(st.ready || {}).length,
      rematch: Object.keys(st.rematch || {}).length,
      need: st.seats[1] && st.seats[2] ? 2 : 1,
      updatedAt: st.updatedAt,
      full,
    };
  }

  async broadcast(st) {
    const msg = this.snapshot(st);
    for (const ws of this.ctx.getWebSockets()) this.send(ws, msg);
  }

  send(ws, obj) {
    try {
      ws.send(JSON.stringify(obj));
    } catch {}
  }
}

function freshGame() {
  return {
    board: createBoard(),
    turn: 0, // 黑先，座位 1
    winner: null,
    last: null,
    winLine: null,
    moves: 0,
  };
}
