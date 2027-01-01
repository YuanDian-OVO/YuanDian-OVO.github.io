/**
 * 原点 · 中国象棋联机房间
 *
 * 和五子棋共用同一个 Worker，走 /x/ 前缀、独立的 Durable Object 命名空间。
 * 一个房间码对应一个 DO 实例，天然串行：两个人的走子、认输、求和、悔棋不会打架。
 *
 * 服务端权威：合法性、将死/困毙/和棋、超时都由这里判定；前端只负责收发和展示。
 * 每方 10 分钟包干，每走一步加 5 秒；轮到谁，谁的钟走。超时判负由 alarm() 负责。
 * 断开不断座：凭本地 token 回来还能坐回原来的位置；对手离线时他的钟照样走。
 */

import {
  RED, BLACK, createGame, applyMove, rebuildState, publicGame,
} from '../../src/games/xiangqi/engine.js';

const INITIAL_MS = 10 * 60 * 1000;
const INCREMENT_MS = 5 * 1000;
const MAX_MS = 60 * 60 * 1000;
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

const cleanToken = (raw) =>
  String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 48);

const seatKey = (seat) => (seat === RED ? 'red' : 'black');

function freshClock() {
  return { red: INITIAL_MS, black: INITIAL_MS, increment: INCREMENT_MS, runningSince: null };
}

function newRoom(code) {
  return {
    code,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    gameNo: 1,
    game: createGame(),
    clock: freshClock(),
    tokens: { red: null, black: null },
    pending: null,
    rematch: { red: false, black: false },
  };
}

export class XiangqiRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.room = undefined; // undefined = 还没从 storage 读；null = 房间不存在
  }

  async load() {
    if (this.room !== undefined) return this.room;
    this.room = (await this.ctx.storage.get('room')) || null;
    return this.room;
  }

  async save() {
    if (this.room) await this.ctx.storage.put('room', this.room);
  }

  /* ------------------------------ 座位与连接 ------------------------------ */

  seatForToken(room, token) {
    if (!token) return null;
    if (room.tokens.red === token) return RED;
    if (room.tokens.black === token) return BLACK;
    return null;
  }

  connectedSeats(room) {
    const out = { red: false, black: false };
    for (const ws of this.ctx.getWebSockets()) {
      // 已经开始关闭握手的连接不算在线（getWebSockets() 可能还会短暂列着它）。
      if (typeof ws.readyState === 'number' && ws.readyState >= 2) continue;
      const att = safeAttachment(ws);
      const seat = this.seatForToken(room, att && att.token);
      if (seat !== null) out[seatKey(seat)] = true;
    }
    return out;
  }

  snapshot(room) {
    return {
      t: 'state',
      code: room.code,
      gameNo: room.gameNo || 1,
      game: publicGame(room.game),
      clock: { ...room.clock },
      occupied: { red: !!room.tokens.red, black: !!room.tokens.black },
      online: this.connectedSeats(room),
      pending: room.pending ? { ...room.pending } : null,
      rematch: { ...room.rematch },
      serverNow: Date.now(),
    };
  }

  send(ws, obj) {
    try {
      ws.send(JSON.stringify(obj));
    } catch {}
  }

  broadcast() {
    const room = this.room;
    if (!room) return;
    const base = this.snapshot(room);
    for (const ws of this.ctx.getWebSockets()) {
      const att = safeAttachment(ws);
      const seat = this.seatForToken(room, att && att.token);
      this.send(ws, { ...base, you: seat });
    }
  }

  /** 存盘 → 排下一次超时闹钟 → 广播。所有改状态的动作最后都走这里。 */
  async commit() {
    await this.save();
    await this.scheduleAlarm();
    this.broadcast();
  }

  async scheduleAlarm() {
    const room = this.room;
    if (!room || room.game.result || room.clock.runningSince == null) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const remain = Math.max(0, room.clock[seatKey(room.game.turn)]);
    await this.ctx.storage.setAlarm(room.clock.runningSince + remain);
  }

  /* ------------------------------ 计时 ------------------------------ */

  /** 把 runningSince 到 now 的时间记到当前走子的一方头上，并把起点挪到 now。 */
  settleClock(room, now) {
    const c = room.clock;
    if (c.runningSince == null || room.game.result) return;
    const k = seatKey(room.game.turn);
    c[k] = Math.max(0, c[k] - Math.max(0, now - c.runningSince));
    c.runningSince = now;
  }

  /** 结算到 now 并停表（认输、和棋、超时之后）。 */
  freezeClock(room, now) {
    if (room.clock.runningSince == null) return;
    this.settleClock(room, now);
    room.clock.runningSince = null;
  }

  /* ------------------------------ HTTP ------------------------------ */

  async fetch(request) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const headers = corsHeaders(origin, this.env);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });

    // Worker 的 /x/new 走这里建一个空房间；房间不存在时不再偷偷新建。
    if (request.method === 'POST' && url.searchParams.get('init') === '1') {
      await this.load();
      if (this.room) return json({ ok: false, error: '房间码撞了，重试' }, 409, headers);
      const code = String(url.searchParams.get('code') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
      this.room = newRoom(code || 'ROOM');
      await this.save();
      return json({ ok: true, code: this.room.code }, 200, headers);
    }

    const room = await this.load();
    if (!room) return json({ ok: false, error: '房间不存在，可能已过期' }, 404, headers);

    if (request.headers.get('Upgrade') !== 'websocket') {
      const token = cleanToken(url.searchParams.get('t'));
      const seat = this.seatForToken(room, token);
      const canEnter = seat !== null || !room.tokens.red || !room.tokens.black;
      return json({ ok: true, canEnter, ...this.snapshot(room) }, 200, headers);
    }

    const token = cleanToken(url.searchParams.get('t'));
    if (!token) return json({ ok: false, error: '缺少座位凭证' }, 400, headers);

    let seat = this.seatForToken(room, token);
    if (seat === null) {
      if (!room.tokens.red) seat = RED;
      else if (!room.tokens.black) seat = BLACK;
      else return json({ ok: false, error: '房间已满（每间两人）' }, 409, headers);
      room.tokens[seatKey(seat)] = token;
    }

    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ token, seat });

    const now = Date.now();
    room.updatedAt = now;
    // 两人第一次到齐：开始走钟。
    if (room.tokens.red && room.tokens.black && !room.game.result && room.clock.runningSince == null) {
      room.clock.runningSince = now;
    }
    await this.commit();
    return new Response(null, { status: 101, webSocket: client });
  }

  /* --------------------------- WebSocket 生命周期 --------------------------- */

  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return this.send(ws, { t: 'error', message: '消息格式不对' });
    }
    if (!msg || typeof msg.t !== 'string') return;

    const room = await this.load();
    if (!room) return;
    if (msg.t === 'ping') return this.send(ws, { t: 'pong' });

    const att = safeAttachment(ws);
    const seat = this.seatForToken(room, att && att.token);
    if (seat === null) return this.send(ws, { t: 'error', message: '这场对局里已经没有你的位置了，刷新重进' });

    try {
      switch (msg.t) {
        case 'move':
          await this.handleMove(room, seat, msg, ws);
          break;
        case 'resign':
          await this.handleResign(room, seat, ws);
          break;
        case 'draw-offer':
          await this.handleOffer(room, seat, 'draw', ws);
          break;
        case 'draw-accept':
          await this.handleAcceptDraw(room, seat, ws);
          break;
        case 'draw-decline':
          await this.handleDecline(room, seat, 'draw', ws);
          break;
        case 'undo-offer':
          await this.handleOffer(room, seat, 'undo', ws);
          break;
        case 'undo-accept':
          await this.handleAcceptUndo(room, seat, ws);
          break;
        case 'undo-decline':
          await this.handleDecline(room, seat, 'undo', ws);
          break;
        case 'rematch':
          await this.handleRematch(room, seat, ws);
          break;
        default:
          break;
      }
    } catch (err) {
      this.send(ws, { t: 'error', message: '服务端处理失败，请重试' });
    }
  }

  async webSocketClose(ws, code, reason) {
    // 回一个 close 帧，完成关闭握手。不回的话客户端会一直停在 CLOSING，
    // 本地 workerd 也不会把这条连接从 getWebSockets() 里摘掉，online 永远不灭。
    try {
      ws.close(code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000, typeof reason === 'string' && reason ? reason.slice(0, 64) : 'bye');
    } catch {}
    const room = await this.load();
    if (room) this.broadcast(); // 只更新在线标记，座位和钟都不动
  }

  async webSocketError(ws) {
    try {
      ws.close(1011, 'error');
    } catch {}
    const room = await this.load();
    if (room) this.broadcast();
  }

  async alarm() {
    const room = await this.load();
    if (!room) return;
    const now = Date.now();
    if (room.game.result || room.clock.runningSince == null) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    this.settleClock(room, now);
    const k = seatKey(room.game.turn);
    if (room.clock[k] <= 0) {
      room.clock[k] = 0;
      room.clock.runningSince = null;
      room.game.result = { winner: 1 - room.game.turn, reason: 'timeout' };
      room.pending = null;
      room.updatedAt = now;
      await this.commit();
    } else {
      // 闹钟早醒了（少见）：按剩余时间再排一次。
      await this.save();
      await this.scheduleAlarm();
    }
  }

  /* ------------------------------ 动作 ------------------------------ */

  async handleMove(room, seat, msg, ws) {
    const now = Date.now();
    if (room.game.result) return this.send(ws, { t: 'error', message: '这局已经结束了' });
    if (seat !== room.game.turn) return this.send(ws, { t: 'error', message: '还没轮到你走' });
    if (!room.tokens.red || !room.tokens.black || room.clock.runningSince == null) {
      return this.send(ws, { t: 'error', message: '等对手加入后再走' });
    }
    this.settleClock(room, now);
    const k = seatKey(seat);
    if (room.clock[k] <= 0) {
      // 棋钟已经走完，这时才到的着法不算数。
      room.clock[k] = 0;
      room.clock.runningSince = null;
      room.game.result = { winner: 1 - seat, reason: 'timeout' };
      room.pending = null;
      room.updatedAt = now;
      await this.commit();
      return;
    }
    const res = applyMove(room.game, { from: msg.from, to: msg.to });
    if (!res.ok) return this.send(ws, { t: 'error', message: res.error || '这步不合法' });
    room.clock[k] = Math.min(MAX_MS, room.clock[k] + room.clock.increment);
    room.game = res.state;
    room.pending = null; // 走棋视为拒绝对方还没回应的请求
    room.updatedAt = now;
    if (room.game.result) this.freezeClock(room, now);
    else room.clock.runningSince = now;
    await this.commit();
  }

  async handleResign(room, seat, ws) {
    if (room.game.result) return this.send(ws, { t: 'error', message: '这局已经结束了' });
    const now = Date.now();
    this.freezeClock(room, now);
    room.game.result = { winner: 1 - seat, reason: 'resign' };
    room.pending = null;
    room.updatedAt = now;
    await this.commit();
  }

  async handleOffer(room, seat, kind, ws) {
    if (room.game.result) return this.send(ws, { t: 'error', message: '这局已经结束了' });
    if (room.pending) {
      return this.send(ws, { t: 'error', message: room.pending.from === seat ? '等对方回应上一个请求' : '对方发来的请求还没处理' });
    }
    if (kind === 'undo' && room.game.moves.length === 0) {
      return this.send(ws, { t: 'error', message: '还没走过棋，不用悔棋' });
    }
    room.pending = { kind, from: seat };
    room.updatedAt = Date.now();
    await this.commit();
  }

  async handleAcceptDraw(room, seat, ws) {
    if (!room.pending || room.pending.kind !== 'draw') return;
    if (room.pending.from === seat) return this.send(ws, { t: 'error', message: '等对方回应' });
    const now = Date.now();
    this.freezeClock(room, now);
    room.game.result = { winner: 'draw', reason: 'draw-agreed' };
    room.pending = null;
    room.updatedAt = now;
    await this.commit();
  }

  async handleDecline(room, seat, kind, ws) {
    if (!room.pending || room.pending.kind !== kind) return;
    if (room.pending.from === seat) return this.send(ws, { t: 'error', message: '这是你自己发出的请求' });
    room.pending = null;
    room.updatedAt = Date.now();
    await this.commit();
  }

  async handleAcceptUndo(room, seat, ws) {
    if (!room.pending || room.pending.kind !== 'undo') return;
    if (room.pending.from === seat) return this.send(ws, { t: 'error', message: '等对方回应' });
    if (room.game.result) return;
    const now = Date.now();
    this.settleClock(room, now);
    const cur = room.game.turn;
    // 现在轮到应允方：悔 1 手（对方刚走的那步）；轮到请求方：悔 2 手（对方的应手 + 请求方自己刚走的一步）。
    const plies = Math.min(room.game.moves.length, cur === seat ? 1 : 2);
    const kept = room.game.moves.slice(0, room.game.moves.length - plies).map((m) => ({ from: m.from, to: m.to }));
    try {
      room.game = rebuildState(kept);
    } catch {
      return this.send(ws, { t: 'error', message: '悔棋失败，请重试' });
    }
    room.pending = null;
    room.rematch = { red: false, black: false };
    room.clock.runningSince = now;
    const k = seatKey(room.game.turn);
    if (room.clock[k] <= 0) {
      room.clock[k] = 0;
      room.clock.runningSince = null;
      room.game.result = { winner: 1 - room.game.turn, reason: 'timeout' };
    }
    room.updatedAt = now;
    await this.commit();
  }

  async handleRematch(room, seat, ws) {
    if (!room.game.result) return this.send(ws, { t: 'error', message: '这局还没结束' });
    if (!room.tokens.red || !room.tokens.black) return this.send(ws, { t: 'error', message: '对手还没来过，没法开局' });
    const k = seatKey(seat);
    if (room.rematch[k]) return;
    room.rematch[k] = true;
    if (room.rematch.red && room.rematch.black) {
      const now = Date.now();
      // 交换执子，换先：上局执红的人这局执黑。
      const oldRed = room.tokens.red;
      room.tokens.red = room.tokens.black;
      room.tokens.black = oldRed;
      room.game = createGame();
      room.clock = freshClock();
      room.clock.runningSince = now;
      room.pending = null;
      room.rematch = { red: false, black: false };
      room.gameNo = (room.gameNo || 1) + 1;
      room.updatedAt = now;
      // 每个连接的位置也跟着换边。
      for (const w of this.ctx.getWebSockets()) {
        const att = safeAttachment(w);
        const nextSeat = this.seatForToken(room, att && att.token);
        if (nextSeat !== null) {
          try {
            w.serializeAttachment({ ...(att || {}), seat: nextSeat });
          } catch {}
        }
      }
    }
    await this.commit();
  }
}

function safeAttachment(ws) {
  try {
    return ws.deserializeAttachment ? ws.deserializeAttachment() : null;
  } catch {
    return null;
  }
}
