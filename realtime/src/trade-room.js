import {
  ROOM_CODE, ROOM_TTL_MS, TradeError, createRoom, joinRoom, applyAction,
  expireTurns, isExpired, snapshot,
} from '../../src/games/dark-market/logic.js';

const JOIN_MS = 10_000;
const MAX_MESSAGE = 16 * 1024;
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});

/**
 * Root router creates a durable room via internal POST /trade/room/CODE/create.
 * Only route public WS GET /trade/room/CODE to this object (never public create).
 * env.ALLOWED_ORIGIN is mandatory comma-separated exact origins.
 * Storage contains secrets; responses always use the engine's explicit snapshot.
 */
export class TradeRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.queue = Promise.resolve();
    this.pending = new Map();
    this.socketRates = new WeakMap();
    this.record = null;
    this.ready = ctx.blockConcurrencyWhile(async () => {
      this.record = (await ctx.storage.get('room')) ?? null;
      // Pending unauthenticated sockets are not resumable across hibernation.
      // The persisted alarm will promptly close them; attachments hold only IDs.
      for (const ws of ctx.getWebSockets()) {
        if (!this.attachment(ws).playerId) this.pending.set(ws, Date.now());
      }
    });
  }

  serialize(work) {
    const task = this.queue.then(() => this.ready).then(work);
    this.queue = task.catch(() => {});
    return task;
  }
  attachment(ws) {
    try { return ws.deserializeAttachment() || {}; } catch { return {}; }
  }
  sockets() { return this.ctx.getWebSockets().filter((ws) => ws.readyState === 1); }
  onlineIds() {
    const players = new Set(this.record?.game.players.map((p) => p.id) || []);
    return [...new Set(this.sockets().map((ws) => this.attachment(ws).playerId).filter((id) => players.has(id)))];
  }
  send(ws, message) {
    try { ws.send(JSON.stringify(message)); return true; } catch { return false; }
  }
  close(ws, code, reason) {
    this.pending.delete(ws);
    // Detach before close so snapshots immediately reflect the disconnection.
    try { ws.serializeAttachment({ playerId: null }); } catch {}
    try { ws.close(code, reason); } catch {}
  }
  error(ws, code) { this.send(ws, { t: 'error', error: code }); }
  allowed(request) {
    const origin = request.headers.get('Origin');
    return !!origin && (this.env.ALLOWED_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean).includes(origin);
  }
  async persist() {
    if (!this.record) return;
    await this.ctx.storage.put('room', this.record);
    await this.schedule();
  }
  async schedule() {
    if (!this.record) return;
    const deadlines = [this.record.game.expiresAt, ...this.pending.values()];
    if (this.record.game.phase === 'playing') deadlines.push(this.record.game.deadline);
    await this.ctx.storage.setAlarm(Math.min(...deadlines));
  }
  broadcast() {
    if (!this.record) return;
    const ids = this.onlineIds();
    for (const ws of this.sockets()) {
      const id = this.attachment(ws).playerId;
      if (!this.record.game.players.some((p) => p.id === id)) continue;
      this.send(ws, { t: 'state', ...snapshot(this.record.game, id, ids) });
    }
  }
  async destroy() {
    for (const ws of this.sockets()) this.close(ws, 4004, 'room_expired');
    this.pending.clear();
    this.record = null;
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.deleteAlarm();
  }
  async catchUp(now) {
    if (!this.record) return false;
    if (isExpired(this.record.game, now)) { await this.destroy(); return false; }
    if (expireTurns(this.record.game, now)) { await this.persist(); this.broadcast(); }
    return true;
  }
  // Persisted per-seat limits survive restart. Pending sockets also have a local
  // limit, plus an aggregate room join limit, preventing reconnect rate bypass.
  takeLimit(key, now, limit, windowMs) {
    const rates = this.record.rates;
    const entry = rates[key];
    if (!entry || now >= entry.until) rates[key] = { until: now + windowMs, count: 1 };
    else if (entry.count >= limit) return false;
    else entry.count++;
    for (const [id, value] of Object.entries(rates)) if (now >= value.until) delete rates[id];
    return true;
  }

  fetch(request) { return this.serialize(() => this.onFetch(request)); }
  async onFetch(request) {
    if (!this.allowed(request)) return json({ ok: false, error: 'origin_forbidden' }, 403);
    const url = new URL(request.url);
    const create = url.pathname.match(/^\/trade\/room\/([^/]+)\/create$/);
    const match = url.pathname.match(/^\/trade\/room\/([^/]+)$/);
    const code = (create || match)?.[1];
    if (!code || !ROOM_CODE.test(code)) return json({ ok: false, error: 'invalid_room' }, 404);
    const now = Date.now();
    if (this.record && isExpired(this.record.game, now)) await this.destroy();
    if (create && request.method === 'POST') {
      if (this.record) return json({ ok: false, error: 'room_exists' }, 409);
      this.record = { game: createRoom(code, now), rates: {} };
      await this.persist();
      return json({ ok: true, code }, 201);
    }
    if (!match || request.method !== 'GET') return json({ ok: false, error: 'not_found' }, 404);
    if (!this.record || this.record.game.code !== code) return json({ ok: false, error: 'room_not_found' }, 404);
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ ok: false, error: 'websocket_required' }, 426);
    await this.catchUp(now);
    if (this.sockets().length >= 12) return json({ ok: false, error: 'too_many_connections' }, 429);
    if (!this.takeLimit('connect', now, 30, 10_000)) return json({ ok: false, error: 'rate_limited' }, 429);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ playerId: null });
    this.pending.set(server, now + JOIN_MS);
    await this.persist();
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, raw) { return this.serialize(() => this.onMessage(ws, raw)); }
  async onMessage(ws, raw) {
    const now = Date.now();
    if (!(await this.catchUp(now))) { this.close(ws, 4004, 'room_not_found'); return; }
    if (ws.readyState !== 1) return;
    const pendingDeadline = this.pending.get(ws);
    if (pendingDeadline !== undefined && now >= pendingDeadline) { this.close(ws, 4003, 'join_timeout'); await this.schedule(); return; }
    const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw).byteLength : raw?.byteLength;
    if (!Number.isFinite(bytes) || bytes > MAX_MESSAGE) { this.error(ws, 'message_too_large'); this.close(ws, 1009, 'message_too_large'); this.broadcast(); return; }
    let msg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder('utf-8', { fatal: true }).decode(raw));
      if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string') throw new Error();
    } catch { this.error(ws, 'invalid_message'); return; }
    let playerId = this.attachment(ws).playerId;
    // Bound parseable and malformed action spam on each active socket.
    const bucket = this.socketRates.get(ws);
    if (!bucket || now >= bucket.until) this.socketRates.set(ws, { until: now + 10_000, count: 1 });
    else if (++bucket.count > 40) { this.error(ws, 'rate_limited'); this.close(ws, 4008, 'rate_limited'); this.broadcast(); return; }
    try {
      if (msg.t === 'join') {
        if (playerId) throw new TradeError('already_joined');
        if (!this.takeLimit('join', now, 20, 10_000)) throw new TradeError('rate_limited');
        const player = joinRoom(this.record.game, msg, { now });
        playerId = player.id;
        // Only the authenticated token holder may replace this seat's socket.
        for (const old of this.sockets()) if (old !== ws && this.attachment(old).playerId === playerId) this.close(old, 4001, 'connection_replaced');
        ws.serializeAttachment({ playerId });
        this.pending.delete(ws);
        await this.persist();
        this.send(ws, { t: 'welcome', you: { id: player.id, token: player.token }, code: this.record.game.code });
        this.broadcast();
        return;
      }
      if (!playerId || !this.record.game.players.some((p) => p.id === playerId)) throw new TradeError('not_joined');
      if (!this.takeLimit(`action:${playerId}`, now, 30, 10_000)) throw new TradeError('rate_limited');
      if (msg.t === 'ping') {
        await this.persist();
        this.send(ws, { t: 'pong' });
        return;
      }
      if (msg.t === 'chat' && !this.takeLimit(`chat:${playerId}`, now, 8, 10_000)) throw new TradeError('rate_limited');
      const result = applyAction(this.record.game, playerId, msg, { now, onlineIds: this.onlineIds() });
      if (result.removedId) {
        for (const target of this.sockets()) if (this.attachment(target).playerId === result.removedId) this.close(target, 4003, 'seat_removed');
      }
      await this.persist();
      this.broadcast();
    } catch (err) {
      await this.persist();
      this.error(ws, err instanceof TradeError ? err.code : 'server_error');
      if (msg.t === 'join') this.close(ws, 4003, 'join_rejected');
    }
  }

  webSocketClose(ws) { return this.serialize(() => this.onClose(ws)); }
  webSocketError(ws) { return this.serialize(() => this.onClose(ws)); }
  async onClose(ws) {
    this.close(ws, 1000, 'disconnected');
    if (!this.record) return;
    await this.catchUp(Date.now());
    if (!this.record) return;
    await this.schedule();
    this.broadcast();
  }
  alarm() { return this.serialize(() => this.onAlarm()); }
  async onAlarm() {
    const now = Date.now();
    if (!(await this.catchUp(now))) return;
    for (const [ws, deadline] of this.pending) if (now >= deadline) this.close(ws, 4003, 'join_timeout');
    await this.schedule();
    this.broadcast();
  }
}

export { ROOM_TTL_MS };
