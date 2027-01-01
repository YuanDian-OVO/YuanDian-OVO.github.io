/**
 * 原点 · 斗地主联机房间
 *
 * 和象棋、五子棋共用同一个 Worker，走 /d/ 前缀、独立的 Durable Object 命名空间。
 * 一个房间码对应一个 DO 实例，三个人轮流叫地主、抢地主、加倍、出牌都在一串消息里排队，
 * 不会出现两个人同时出牌把局面写乱的情况。
 *
 * 服务端权威：牌型、能不能压、谁该出牌、倍数和得分都由这里算；前端只负责收发与展示。
 *
 * 座位：先来的 token 依次占 0、1、2 号位；空位由电脑补上（叫「补位」）。
 * 断线但没退出：座位和手牌都还在，回来用同一个 token 接着打；
 * 轮到离线玩家时，alarm 会在 15 秒后让电脑替他走一手。
 * 「离开房间」会把座位交回给电脑，这一局不再等他。
 */

import { createGame, applyAction, viewFor, sortCards } from '../../src/games/doudizhu/engine.js';
import { aiDecide, AI_LEVELS } from '../../src/games/doudizhu/ai.js';

const CORS_MAX_AGE = '86400';
const OFFLINE_GRACE_MS = 15000;
const SEAT_COUNT = 3;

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

const isActive = (room) => !!room.game && room.game.phase !== 'over';

function newRoom(code) {
  return {
    code,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    gameNo: 0,
    game: null,
    tokens: [null, null, null],
    botLevel: 'medium',
    totals: [0, 0, 0],
    settled: true,
  };
}

/**
 * 电脑或「离线托管」保底动作：不管 AI 怎么想，这里总能给出一个合法的动作。
 * 只有 AI 真的返回了非法动作时才会用到。
 */
function fallbackAction(view) {
  if (view.phase === 'bid') return { t: view.bidStage === 'call' ? 'no-call' : 'no-rob' };
  if (view.phase === 'double') return { t: 'double', yes: false };
  if (view.phase === 'play') {
    if (view.lastPlay) return { t: 'pass' };
    const sorted = sortCards(view.hand);
    if (sorted.length) return { t: 'play', cards: [sorted[sorted.length - 1]] };
  }
  return { t: 'pass' };
}

export class DoudizhuRoom {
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

  /** 返回 0/1/2；找不到返回 -1。 */
  seatForToken(room, token) {
    if (!token) return -1;
    return room.tokens.indexOf(token);
  }

  onlineBits(room) {
    const out = [false, false, false];
    for (const ws of this.ctx.getWebSockets()) {
      if (typeof ws.readyState === 'number' && ws.readyState >= 2) continue;
      const att = safeAttachment(ws);
      const seat = this.seatForToken(room, att && att.token);
      if (seat >= 0) out[seat] = true;
    }
    return out;
  }

  snapshotFor(room, seat) {
    const online = this.onlineBits(room);
    return {
      t: 'state',
      code: room.code,
      gameNo: room.gameNo || 0,
      serverNow: Date.now(),
      you: seat,
      seats: room.tokens.map((tok, i) => ({ occupied: !!tok, online: !!tok && online[i], bot: !tok })),
      online,
      botLevel: room.botLevel,
      totals: room.totals.slice(),
      active: isActive(room),
      game: room.game ? viewFor(room.game, seat) : null,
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
    for (const ws of this.ctx.getWebSockets()) {
      if (typeof ws.readyState === 'number' && ws.readyState >= 2) continue;
      const att = safeAttachment(ws);
      const seat = this.seatForToken(room, att && att.token);
      if (seat < 0) continue;
      this.send(ws, this.snapshotFor(room, seat));
    }
  }

  /** 存盘 → 排离线托管闹钟 → 广播。所有改状态的动作最后都走这里。 */
  async commit() {
    await this.save();
    await this.syncAlarm();
    this.broadcast();
  }

  /**
   * 轮到「有 token 但不在线」的玩家时才需要闹钟。轮到电脑的时刻 advance 已经走完了。
   */
  async syncAlarm() {
    const room = this.room;
    if (!room || !room.game || room.game.phase === 'over') {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const seat = room.game.turn;
    if (this.seatForToken(room, room.tokens[seat]) < 0) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    if (this.onlineBits(room)[seat]) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    await this.ctx.storage.setAlarm(Date.now() + OFFLINE_GRACE_MS);
  }

  /* ------------------------------ 对局推进 ------------------------------ */

  /** 电脑补位 / 离线托管：从当前轮到的座位开始，把属于「没有 token」的座位一直走到人类为止。 */
  advance(room) {
    let guard = 0;
    while (room.game && room.game.phase !== 'over' && guard++ < 300) {
      const seat = room.game.turn;
      if (room.tokens[seat]) break;
      const view = viewFor(room.game, seat);
      let res = applyAction(room.game, seat, aiDecide(view, seat, room.botLevel, Math.random));
      if (!res.ok) res = applyAction(room.game, seat, fallbackAction(view));
      if (!res.ok) break; // 防御：AI 连保底动作都走不了时不要死循环
    }
    this.settleIfOver(room);
  }

  settleIfOver(room) {
    if (!room.game || room.game.phase !== 'over' || room.settled) return;
    room.settled = true;
    const scores = room.game.result.scores;
    room.totals = room.totals.map((v, i) => v + (scores[i] || 0));
  }

  async handleStart(room, ws) {
    if (isActive(room)) {
      this.send(ws, { t: 'error', message: '这一局还没打完，等它结束再开新一局' });
      return;
    }
    room.gameNo = (room.gameNo || 0) + 1;
    room.game = createGame();
    room.settled = false;
    this.advance(room);
    room.updatedAt = Date.now();
    await this.commit();
  }

  async handleAct(room, seat, msg, ws) {
    const game = room.game;
    if (!game) {
      this.send(ws, { t: 'error', message: '还没开局，等有人点「开始发牌」' });
      return;
    }
    if (game.phase === 'over') {
      this.send(ws, { t: 'error', message: '这一局已经结束了，点「再来一局」继续' });
      return;
    }
    const action = msg.action;
    if (!action || typeof action !== 'object' || typeof action.t !== 'string') {
      this.send(ws, { t: 'error', message: '动作格式不对' });
      return;
    }
    const res = applyAction(game, seat, action);
    if (!res.ok) {
      this.send(ws, { t: 'error', message: res.error || '这一步走不了' });
      return;
    }
    this.advance(room);
    room.updatedAt = Date.now();
    await this.commit();
  }

  async handleBotLevel(room, msg, ws) {
    if (!AI_LEVELS.includes(msg.level)) {
      this.send(ws, { t: 'error', message: '难度只有 easy / medium / hard 三档' });
      return;
    }
    room.botLevel = msg.level;
    await this.commit();
  }

  async handleLeave(room, seat, ws) {
    room.tokens[seat] = null; // 空位立刻交给电脑
    if (isActive(room) && room.game.turn === seat) {
      this.advance(room); // 现在这个座位是电脑了，轮到他时会立刻走
    }
    room.updatedAt = Date.now();
    await this.commit();
    try {
      ws.close(1000, 'left');
    } catch {}
  }

  /* ------------------------------ HTTP ------------------------------ */

  async fetch(request) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const headers = corsHeaders(origin, this.env);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });

    // Worker 的 /d/new 走这里建一个空房间；房间不存在时不再偷偷新建。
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
      const active = isActive(room);
      const canEnter = seat >= 0 || (!active && room.tokens.includes(null));
      return json(
        {
          ok: true,
          canEnter,
          active,
          gameNo: room.gameNo || 0,
          seats: room.tokens.map((tok, i) => ({ occupied: !!tok, online: !!tok && this.onlineBits(room)[i] })),
          online: this.onlineBits(room),
        },
        200,
        headers,
      );
    }

    const token = cleanToken(url.searchParams.get('t'));
    if (!token) return json({ ok: false, error: '缺少座位凭证' }, 400, headers);

    let seat = this.seatForToken(room, token);
    if (seat < 0) {
      if (isActive(room)) return json({ ok: false, error: '牌局进行中，等这一局打完再来' }, 409, headers);
      seat = room.tokens.indexOf(null);
      if (seat < 0) return json({ ok: false, error: '房间已满（每桌三人）' }, 409, headers);
      room.tokens[seat] = token;
    }

    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ token });

    room.updatedAt = Date.now();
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
    if (seat < 0) return this.send(ws, { t: 'error', message: '这个房间已经没有你的座位了，重新进一次' });

    try {
      switch (msg.t) {
        case 'start':
          await this.handleStart(room, ws);
          break;
        case 'act':
          await this.handleAct(room, seat, msg, ws);
          break;
        case 'botLevel':
          await this.handleBotLevel(room, msg, ws);
          break;
        case 'leave':
          await this.handleLeave(room, seat, ws);
          break;
        default:
          break;
      }
    } catch (err) {
      this.send(ws, { t: 'error', message: '服务端处理失败，请重试' });
    }
  }

  async webSocketClose(ws, code, reason) {
    // 回一个 close 帧完成握手；不回的话客户端会停在 CLOSING，在线状态也摘不掉。
    try {
      ws.close(code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000, typeof reason === 'string' && reason ? reason.slice(0, 64) : 'bye');
    } catch {}
    const room = await this.load();
    if (room) {
      await this.save();
      await this.syncAlarm(); // 刚断的人可能是轮到走的一方：排 15 秒后的托管
      this.broadcast();
    }
  }

  async webSocketError(ws) {
    try {
      ws.close(1011, 'error');
    } catch {}
    const room = await this.load();
    if (room) {
      await this.save();
      await this.syncAlarm();
      this.broadcast();
    }
  }

  async alarm() {
    const room = await this.load();
    if (!room) return;
    if (!room.game || room.game.phase === 'over') {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const seat = room.game.turn;
    if (!room.tokens[seat]) {
      // 已经轮到电脑了，只是之前没收尾：再推一次。
      this.advance(room);
      room.updatedAt = Date.now();
      await this.commit();
      return;
    }
    if (this.onlineBits(room)[seat]) {
      await this.ctx.storage.deleteAlarm(); // 人回来了，不用托管
      return;
    }
    const view = viewFor(room.game, seat);
    let res = applyAction(room.game, seat, aiDecide(view, seat, room.botLevel, Math.random));
    if (!res.ok) res = applyAction(room.game, seat, fallbackAction(view));
    if (res.ok) this.advance(room);
    room.updatedAt = Date.now();
    await this.commit();
  }
}

function safeAttachment(ws) {
  try {
    return ws.deserializeAttachment() || null;
  } catch {
    return null;
  }
}
