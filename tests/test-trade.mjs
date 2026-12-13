import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import {
  TYPES, TURN_MS, ROOM_TTL_MS, MAX_LOG, TradeError, createRoom, joinRoom,
  applyAction, expireTurns, isExpired, snapshot,
} from '../src/games/dark-market/logic.js';
import { TradeRoom } from '../realtime/src/trade-room.js';

globalThis.crypto ||= webcrypto;
const BASE = 1_800_000_000_000;
function setup(count = 2) {
  let serial = 0;
  let entropy = 0;
  const state = createRoom('ABC234', BASE);
  const opts = { now: BASE, id: (kind) => `${kind}_${++serial}`, random: () => ((entropy++ * 37) % 100) / 100 };
  const players = Array.from({ length: count }, (_, n) => joinRoom(state, { name: `Trader${n + 1}` }, opts));
  opts.onlineIds = players.map((p) => p.id);
  const act = (id, msg, extra = {}) => applyAction(state, id, msg, { ...opts, ...extra });
  const start = () => act(players[0].id, { t: 'start' });
  return { state, opts, players, act, start };
}
const rejects = (fn, code) => assert.throws(fn, (err) => err instanceof TradeError && err.code === code);
const totalCoins = (state) => state.players.reduce((sum, p) => sum + p.coins, 0);
const allGoods = (state) => state.players.flatMap((p) => p.goods.map((g) => g.id)).sort();

for (const count of [2, 3, 4]) test(`${count} humans get exactly three complete cycles and a scored reveal`, () => {
  const { state, players, act, start } = setup(count);
  start();
  assert.equal(state.totalTurns, count * 3);
  assert.equal(totalCoins(state), count * 12);
  assert.equal(allGoods(state).length, count * 4);
  const seen = new Map();
  while (state.phase === 'playing') {
    assert.equal(state.cycle, Math.floor((state.turn - 1) / count) + 1);
    seen.set(state.sellerId, (seen.get(state.sellerId) || 0) + 1);
    act(state.sellerId, { t: 'pass' });
  }
  assert.equal(state.turn, count * 3);
  assert.equal(state.deadline, null);
  for (const player of players) assert.equal(seen.get(player.id), 3);
  const view = snapshot(state, players[0].id, players.map((p) => p.id));
  for (const result of view.results) {
    assert.equal(result.baseScore, result.goods.reduce((sum, g) => sum + (g.genuine ? 6 : 1), 0));
    assert.equal(result.bonus, result.goods.reduce((sum, g) => sum + (g.type === result.goal ? (g.genuine ? 5 : 2) : 0), 0));
    assert.equal(result.score, result.coins + result.baseScore + result.bonus);
  }
  assert.deepEqual(view.winners, view.results.filter((p) => p.score === Math.max(...view.results.map((r) => r.score))).map((p) => p.id));
});

test('sealed snapshots contain only own truth and no credentials or engine internals', () => {
  const { state, players, act, start } = setup(3);
  start();
  act(players[0].id, { t: 'list', goodId: players[0].goods[0].id, claim: '<genuine gem>', asking: 30 });
  act(players[1].id, { t: 'bid', listingId: state.listing.id, coins: 2, goodId: players[1].goods[0].id, claim: 'a rare clock' });
  for (const player of players) {
    const view = snapshot(state, player.id, [players[0].id]);
    assert.deepEqual(view.self.goods, player.goods);
    assert.equal(view.self.goal, player.goal);
    assert.equal(view.players[0].online, true);
    assert.equal(view.players[1].online, false);
    assert.equal('results' in view, false);
    assert.equal('winners' in view, false);
    assert.equal('rates' in view, false);
    assert.equal('createdAt' in view, false);
    const encoded = JSON.stringify(view);
    for (const other of players) assert.equal(encoded.includes(other.token), false);
    for (const other of players.filter((p) => p.id !== player.id)) {
      for (const good of other.goods.slice(1)) assert.equal(encoded.includes(good.id), false);
    }
    assert.equal((encoded.match(/"genuine"/g) || []).length, 4);
    assert.equal((encoded.match(/"goal"/g) || []).length, 1);
  }
});

test('cash and inventory conserved atomically; only recipients gain each good truth', () => {
  const { state, players, act, start } = setup(3);
  start();
  const [seller, buyer, observer] = players;
  const sold = { ...seller.goods[0] }, barter = { ...buyer.goods[0] };
  const beforeGoods = allGoods(state);
  act(seller.id, { t: 'list', goodId: sold.id, claim: 'precious gem', asking: 0 });
  const listingId = state.listing.id;
  act(buyer.id, { t: 'bid', listingId, coins: 7, goodId: barter.id, claim: 'another gem' });
  const bidId = state.bids[0].id;
  rejects(() => act(buyer.id, { t: 'accept', listingId, bidId }), 'not_seller');
  act(seller.id, { t: 'accept', listingId, bidId });
  assert.equal(seller.coins, 19); assert.equal(buyer.coins, 5);
  assert.equal(totalCoins(state), 36);
  assert.deepEqual(allGoods(state), beforeGoods);
  assert.deepEqual(snapshot(state, buyer.id).self.goods.find((g) => g.id === sold.id), sold);
  assert.deepEqual(snapshot(state, seller.id).self.goods.find((g) => g.id === barter.id), barter);
  assert.equal(snapshot(state, observer.id).self.goods.some((g) => g.id === sold.id || g.id === barter.id), false);
  assert.equal(state.turn, 2); assert.equal(state.listing, null);
  assert.match(state.log.at(-1).text, /precious gem/);
  assert.match(state.log.at(-1).text, /another gem/);
  assert.equal(state.log.at(-1).text.includes('genuine'), false);
  const stable = JSON.stringify(state);
  rejects(() => act(seller.id, { t: 'accept', listingId, bidId }), 'not_seller');
  assert.equal(JSON.stringify(state), stable);
});

test('listing revision, bid replacement and withdrawal invalidate replayed IDs', () => {
  const { state, players, act, start } = setup(); start();
  const [seller, buyer] = players;
  act(seller.id, { t: 'list', goodId: seller.goods[0].id, claim: 'first' });
  const oldListing = state.listing.id;
  act(buyer.id, { t: 'bid', listingId: oldListing, coins: 1 });
  const oldBid = state.bids[0].id;
  act(buyer.id, { t: 'bid', listingId: oldListing, coins: 2 });
  rejects(() => act(seller.id, { t: 'accept', listingId: oldListing, bidId: oldBid }), 'stale_bid');
  act(buyer.id, { t: 'withdraw', listingId: oldListing });
  assert.equal(state.bids.length, 0);
  rejects(() => act(seller.id, { t: 'accept', listingId: oldListing, bidId: oldBid }), 'stale_bid');
  act(buyer.id, { t: 'bid', listingId: oldListing, coins: 3 });
  act(seller.id, { t: 'list', goodId: seller.goods[0].id, claim: 'revised' });
  assert.notEqual(state.listing.id, oldListing); assert.equal(state.bids.length, 0);
  rejects(() => act(buyer.id, { t: 'bid', listingId: oldListing, coins: 1 }), 'stale_listing');
  rejects(() => act(buyer.id, { t: 'withdraw', listingId: oldListing }), 'stale_listing');
});

test('invalid economy and ownership commands leave balances and goods unchanged', () => {
  const { state, players, act, start } = setup(); start();
  const [seller, buyer] = players;
  rejects(() => act(seller.id, { t: 'list', goodId: buyer.goods[0].id, claim: '' }), 'not_owned');
  for (const asking of [-1, 31, 0.5, '5']) rejects(() => act(seller.id, { t: 'list', goodId: seller.goods[0].id, asking }), 'invalid_asking');
  act(seller.id, { t: 'list', goodId: seller.goods[0].id });
  const listingId = state.listing.id;
  for (const coins of [-1, 100, 1.5, '2', null, NaN]) rejects(() => act(buyer.id, { t: 'bid', listingId, coins }), 'invalid_coins');
  rejects(() => act(buyer.id, { t: 'bid', listingId, coins: 13 }), 'insufficient_coins');
  rejects(() => act(buyer.id, { t: 'bid', listingId, coins: 0 }), 'empty_bid');
  rejects(() => act(buyer.id, { t: 'bid', listingId, coins: 1, goodId: seller.goods[0].id }), 'not_owned');
  rejects(() => act(seller.id, { t: 'bid', listingId, coins: 1 }), 'seller_cannot_bid');
  act(buyer.id, { t: 'bid', listingId, coins: 1 });
  buyer.coins = 0; // Simulate inconsistent stale offer: accept must recheck before mutation.
  const before = JSON.stringify(state);
  rejects(() => act(seller.id, { t: 'accept', listingId, bidId: state.bids[0].id }), 'insufficient_coins');
  assert.equal(JSON.stringify(state), before);
});

test('90 second deadlines invalidate offers and catch up all missed turns', () => {
  const { state, players, act, start } = setup(4); start();
  act(players[0].id, { t: 'list', goodId: players[0].goods[0].id });
  act(players[1].id, { t: 'bid', listingId: state.listing.id, coins: 1 });
  rejects(() => act(players[0].id, { t: 'pass' }, { now: BASE + TURN_MS }), 'turn_expired');
  assert.equal(expireTurns(state, BASE + TURN_MS - 1), false);
  assert.equal(expireTurns(state, BASE + TURN_MS), true);
  assert.equal(state.turn, 2); assert.equal(state.deadline, BASE + 2 * TURN_MS);
  assert.equal(state.listing, null); assert.equal(state.bids.length, 0);
  expireTurns(state, BASE + 3 * TURN_MS + 1);
  assert.equal(state.turn, 4); assert.equal(state.sellerId, players[3].id);
  expireTurns(state, BASE + 12 * TURN_MS);
  assert.equal(state.phase, 'finished'); assert.equal(totalCoins(state), 48);
  assert.equal(isExpired(state, BASE + ROOM_TTL_MS - 1), false);
  assert.equal(isExpired(state, BASE + ROOM_TTL_MS), true);
  rejects(() => act(players[0].id, { t: 'rematch' }, { now: BASE + ROOM_TTL_MS }), 'room_expired');
});

test('host control, maximum seats, invalid resume and direct all-online rematch', () => {
  const { state, players, opts, act, start } = setup(4);
  rejects(() => joinRoom(state, { name: 'Intruder', token: 'invalid' }, opts), 'invalid_token');
  assert.equal(state.players.length, 4);
  rejects(() => joinRoom(state, { name: 'Extra' }, opts), 'room_full');
  assert.equal(joinRoom(state, { token: players[1].token }, opts).id, players[1].id);
  rejects(() => act(players[1].id, { t: 'start' }), 'host_only');
  rejects(() => act(players[0].id, { t: 'start' }, { onlineIds: [players[0].id] }), 'players_offline');
  start();
  rejects(() => joinRoom(state, { name: 'Extra' }, opts), 'game_started');
  rejects(() => act(players[0].id, { t: 'kick', playerId: players[1].id }), 'not_lobby');
  const tokens = players.map((p) => p.token), oldGoods = allGoods(state);
  expireTurns(state, BASE + 12 * TURN_MS);
  rejects(() => act(players[1].id, { t: 'rematch' }), 'host_only');
  rejects(() => act(players[0].id, { t: 'rematch' }, { onlineIds: [] }), 'players_offline');
  act(players[0].id, { t: 'rematch' });
  assert.equal(state.phase, 'playing'); assert.equal(state.turn, 1);
  assert.deepEqual(players.map((p) => p.token), tokens);
  assert.equal(allGoods(state).some((id) => oldGoods.includes(id)), false);
  assert.equal(totalCoins(state), 48); assert.equal('results' in snapshot(state, players[0].id), false);
});

test('lobby kick, host migration, bounded untrusted text, chat and history', () => {
  const { state, players, opts, act } = setup(3);
  rejects(() => joinRoom(state, { name: '' }, opts), 'invalid_text');
  rejects(() => joinRoom(state, { name: 'x'.repeat(17) }, opts), 'invalid_text');
  rejects(() => act(players[1].id, { t: 'kick', playerId: players[2].id }), 'host_only');
  assert.equal(act(players[0].id, { t: 'kick', playerId: players[2].id }).removedId, players[2].id);
  rejects(() => joinRoom(state, { token: players[2].token }, opts), 'invalid_token');
  rejects(() => act(players[0].id, { t: 'chat', text: 'x'.repeat(201) }), 'invalid_text');
  rejects(() => act(players[0].id, { t: 'chat', text: '\u0000' }), 'invalid_text');
  rejects(() => act(players[0].id, { t: 'chat', text: '   ' }), 'invalid_text');
  act(players[0].id, { t: 'chat', text: '<img src=x onerror=alert(1)>' });
  assert.equal(state.log.at(-1).text, '<img src=x onerror=alert(1)>');
  for (let i = 0; i < 100; i++) act(players[0].id, { t: 'chat', text: `message${i}` });
  assert.equal(state.log.length, MAX_LOG);
  act(players[0].id, { t: 'leave' });
  assert.equal(state.hostId, players[1].id);
});

class MockSocket {
  constructor() { this.readyState = 1; this.messages = []; this.attachment = null; this.closeCode = null; }
  serializeAttachment(value) { this.attachment = structuredClone(value); }
  deserializeAttachment() { return structuredClone(this.attachment); }
  send(value) { if (this.readyState !== 1) throw new Error('closed'); this.messages.push(JSON.parse(value)); }
  close(code) { this.closeCode = code; this.readyState = 3; }
  last(t) { return this.messages.filter((m) => m.t === t).at(-1); }
}
function makeContext(delay = false) {
  const data = new Map();
  const ctx = {
    websockets: [], nextAlarm: null,
    storage: {
      async get(key) { return structuredClone(data.get(key)); },
      async put(key, value) { if (delay) await new Promise((r) => setImmediate(r)); data.set(key, structuredClone(value)); },
      async deleteAll() { data.clear(); },
      async setAlarm(at) { ctx.nextAlarm = at; },
      async deleteAlarm() { ctx.nextAlarm = null; },
    },
    blockConcurrencyWhile(fn) { return fn(); },
    getWebSockets() { return ctx.websockets.filter((ws) => ws.readyState === 1); },
    acceptWebSocket(ws) { ctx.websockets.push(ws); },
  };
  return ctx;
}
async function mockRuntime(fn) {
  const NativeResponse = globalThis.Response;
  const NativePair = globalThis.WebSocketPair;
  const nativeNow = Date.now;
  let now = BASE;
  Date.now = () => now;
  globalThis.Response = class extends NativeResponse {
    constructor(body, init) { if (init?.status === 101) { super(null); this.clientSocket = init.webSocket; this.upgraded = true; } else super(body, init); }
  };
  globalThis.WebSocketPair = class { constructor() { this[0] = new MockSocket(); this[1] = new MockSocket(); } };
  try { await fn({ setNow: (n) => { now = n; } }); }
  finally { globalThis.Response = NativeResponse; globalThis.WebSocketPair = NativePair; Date.now = nativeNow; }
}
const ORIGIN = 'http://localhost:5180';
const req = (path = '', init = {}) => new Request(`https://trade.internal/trade/room/ABC234${path}`, {
  ...init, headers: { Origin: ORIGIN, ...init.headers },
});
async function open(room, ctx) {
  const response = await room.fetch(req('', { headers: { Upgrade: 'websocket' } }));
  assert.equal(response.upgraded, true);
  return ctx.websockets.at(-1);
}
const message = (room, ws, msg) => room.webSocketMessage(ws, JSON.stringify(msg));

test('DO requires persisted creation, origin and explicit authenticated join; restart online projection', async () => mockRuntime(async () => {
  const ctx = makeContext(true), env = { ALLOWED_ORIGIN: ORIGIN };
  let room = new TradeRoom(ctx, env);
  assert.equal((await room.fetch(req('', { headers: { Upgrade: 'websocket' } }))).status, 404);
  assert.equal((await room.fetch(req('/create', { method: 'POST', headers: { Origin: 'https://evil.invalid' } }))).status, 403);
  assert.equal((await room.fetch(req('/create', { method: 'POST' }))).status, 201);
  assert.equal((await room.fetch(req('/create', { method: 'POST' }))).status, 409);
  const first = await open(room, ctx);
  assert.equal(room.record.game.players.length, 0);
  assert.deepEqual(first.deserializeAttachment(), { playerId: null });
  await message(room, first, { t: 'start' });
  assert.equal(first.last('error').error, 'not_joined');
  await message(room, first, { t: 'join', name: 'Alice' });
  assert.deepEqual(first.messages.slice(-2).map((m) => m.t), ['welcome', 'state']);
  const credential = first.last('welcome').you;
  assert.ok(credential.token.length >= 70);
  assert.deepEqual(first.deserializeAttachment(), { playerId: credential.id });
  const bad = await open(room, ctx);
  await message(room, bad, { t: 'join', name: 'Intruder', token: 'bad' });
  assert.equal(bad.last('error').error, 'invalid_token'); assert.equal(bad.closeCode, 4003);
  assert.equal(room.record.game.players.length, 1);
  const second = await open(room, ctx);
  await message(room, second, { t: 'join', name: 'Bob' });
  room = new TradeRoom(ctx, env); // Durable Object re-instantiation with live sockets.
  const resumed = await open(room, ctx);
  await message(room, resumed, { t: 'join', token: credential.token });
  assert.equal(first.closeCode, 4001);
  assert.equal(resumed.last('welcome').you.id, credential.id);
  assert.equal(resumed.last('state').players.length, 2);
  assert.equal(resumed.last('state').players.every((p) => p.online), true);
  assert.equal(JSON.stringify(resumed.last('state')).includes(credential.token), false);
  await room.webSocketClose(first); // Stale close must not mark resumed seat offline.
  assert.equal(second.last('state').players.find((p) => p.id === credential.id).online, true);
  await room.webSocketClose(second);
  assert.equal(resumed.last('state').players.find((p) => p.name === 'Bob').online, false);
  assert.equal((await ctx.storage.get('room')).game.players.length, 2);
}));

test('DO async queue serializes simultaneous bids and accept; alarm skips and TTL destroys', async () => mockRuntime(async ({ setNow }) => {
  const ctx = makeContext(true), room = new TradeRoom(ctx, { ALLOWED_ORIGIN: ORIGIN });
  await room.fetch(req('/create', { method: 'POST' }));
  const sockets = [];
  for (const name of ['Alice', 'Bob', 'Carol']) {
    const ws = await open(room, ctx); sockets.push(ws);
    await message(room, ws, { t: 'join', name });
  }
  const [seller, buyer, other] = sockets;
  await message(room, seller, { t: 'start' });
  await message(room, seller, { t: 'list', goodId: seller.last('state').self.goods[0].id, claim: 'gem' });
  const listingId = seller.last('state').listing.id;
  await Promise.all([
    message(room, buyer, { t: 'bid', listingId, coins: 5 }),
    message(room, other, { t: 'bid', listingId, coins: 7 }),
  ]);
  assert.equal(seller.last('state').bids.length, 2);
  const bidId = seller.last('state').bids[0].id;
  await Promise.all([
    message(room, seller, { t: 'accept', listingId, bidId }),
    message(room, seller, { t: 'accept', listingId, bidId }),
  ]);
  assert.equal(room.record.game.turn, 2);
  assert.equal(totalCoins(room.record.game), 36);
  assert.equal(seller.last('error').error, 'not_seller');
  assert.equal(ctx.nextAlarm, BASE + TURN_MS);
  setNow(BASE + TURN_MS);
  await room.alarm();
  assert.equal(room.record.game.turn, 3);
  assert.equal(ctx.nextAlarm, BASE + 2 * TURN_MS);
  setNow(BASE + 9 * TURN_MS);
  await room.alarm();
  assert.equal(room.record.game.phase, 'finished');
  assert.equal(ctx.nextAlarm, BASE + ROOM_TTL_MS);
  setNow(BASE + ROOM_TTL_MS);
  await room.alarm();
  assert.equal(room.record, null);
  assert.equal(await ctx.storage.get('room'), undefined);
  assert.equal(ctx.nextAlarm, null);
  assert.equal(seller.closeCode, 4004);
}));

test('DO pending joins, 16KiB bound, persisted chat limits, and lobby kick are enforced', async () => mockRuntime(async ({ setNow }) => {
  const ctx = makeContext(), env = { ALLOWED_ORIGIN: ORIGIN };
  let room = new TradeRoom(ctx, env);
  await room.fetch(req('/create', { method: 'POST' }));
  const pending = await open(room, ctx);
  setNow(BASE + 10_000); await room.alarm();
  assert.equal(pending.closeCode, 4003); assert.equal(room.record.game.players.length, 0);
  const host = await open(room, ctx), target = await open(room, ctx);
  await message(room, host, { t: 'join', name: 'Host' });
  await message(room, target, { t: 'join', name: 'Target' });
  const targetToken = target.last('welcome').you.token;
  for (let i = 0; i < 8; i++) await message(room, host, { t: 'chat', text: `hello${i}` });
  room = new TradeRoom(ctx, env);
  await message(room, host, { t: 'chat', text: 'flood' });
  assert.equal(host.last('error').error, 'rate_limited');
  assert.equal(room.record.game.log.filter((l) => l.kind === 'chat').length, 8);
  await message(room, host, { t: 'kick', playerId: target.last('welcome').you.id });
  assert.equal(target.closeCode, 4003);
  const badResume = await open(room, ctx);
  await message(room, badResume, { t: 'join', token: targetToken });
  assert.equal(badResume.last('error').error, 'invalid_token');
  const oversized = await open(room, ctx);
  await room.webSocketMessage(oversized, 'x'.repeat(16 * 1024 + 1));
  assert.equal(oversized.closeCode, 1009);
  assert.equal(oversized.last('error').error, 'message_too_large');
}));
