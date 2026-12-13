/**
 * Authoritative, transport-independent Dark Market engine (protocol 1).
 * All state is JSON-serializable. Only snapshot() may cross the public boundary.
 * createRoom(code, now), joinRoom(state, {name, token?}, options),
 * applyAction(state, playerId, message, options), expireTurns(state, now),
 * snapshot(state, playerId, onlineIds), isExpired(state, now).
 * Commands mutate state synchronously; errors throw TradeError with a safe code.
 * options = {now, onlineIds, id(kind), random()}; entropy injection is for tests.
 * Call expireTurns BEFORE commands. Persist each successful mutation atomically.
 */
export const TYPES = Object.freeze(['gem', 'clock', 'art']);
export const TURN_MS = 90_000;
export const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_LOG = 60;
export const ROOM_CODE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;
export class TradeError extends Error {
  constructor(code) { super(code); this.name = 'TradeError'; this.code = code; }
}
const fail = (code) => { throw new TradeError(code); };
const check = (ok, code) => { if (!ok) fail(code); };
const fresh = (kind) => `${kind}_${crypto.randomUUID()}`;
const random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 0x100000000;
const settings = (options = {}) => ({ now: Date.now(), id: fresh, random, onlineIds: [], ...options });
const text = (value, max, empty = true) => {
  check(typeof value === 'string' && value.length <= max && (empty || value.trim().length > 0), 'invalid_text');
  check(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value), 'invalid_text');
  return value.trim();
};
const owner = (state, id) => state.players.find((p) => p.id === id);
const online = (ids) => new Set(ids);
const log = (state, message, now, kind = 'system', playerId) => {
  state.log.push({ id: `log_${++state.logSerial}`, text: message, at: now, kind, ...(playerId ? { playerId } : {}) });
  state.log = state.log.slice(-MAX_LOG);
};
const goalBonus = (good, goal) => good.type === goal ? (good.genuine ? 5 : 2) : 0;

export function createRoom(code, now = Date.now()) {
  check(ROOM_CODE.test(code), 'invalid_room');
  return { protocol: 1, code, phase: 'lobby', hostId: null, players: [], cycle: 1, turn: 0,
    totalTurns: 0, sellerId: null, deadline: null, listing: null, bids: [], log: [], logSerial: 0,
    createdAt: now, updatedAt: now, expiresAt: now + ROOM_TTL_MS };
}
export const isExpired = (state, now = Date.now()) => now >= state.expiresAt;

export function joinRoom(state, message, options) {
  const opts = settings(options);
  check(!isExpired(state, opts.now), 'room_expired');
  if (message.token !== undefined) {
    check(typeof message.token === 'string' && message.token.length <= 200, 'invalid_token');
    const player = state.players.find((p) => p.token === message.token);
    check(player, 'invalid_token');
    return player;
  }
  check(state.phase === 'lobby', 'game_started');
  check(state.players.length < 4, 'room_full');
  const name = text(message.name, 16, false);
  const seat = [0, 1, 2, 3].find((n) => !state.players.some((p) => p.seat === n));
  const player = { id: opts.id('p'), token: opts.id('secret') + opts.id('secret'), name, seat, coins: 12, goal: null, goods: [] };
  state.players.push(player);
  state.players.sort((a, b) => a.seat - b.seat);
  state.hostId ||= player.id;
  state.updatedAt = opts.now;
  log(state, `${name} 加入房间`, opts.now);
  return player;
}

function begin(state, opts) {
  const connected = online(opts.onlineIds);
  check(state.players.length >= 2 && state.players.length <= 4, 'need_players');
  check(state.players.every((p) => connected.has(p.id)), 'players_offline');
  for (const player of state.players) {
    player.coins = 12;
    player.goal = TYPES[Math.floor(opts.random() * TYPES.length)];
    player.goods = Array.from({ length: 4 }, () => ({ id: opts.id('good'),
      type: TYPES[Math.floor(opts.random() * TYPES.length)], genuine: opts.random() < 0.5 }));
  }
  state.phase = 'playing'; state.cycle = 1; state.turn = 1;
  state.totalTurns = state.players.length * 3;
  state.sellerId = state.players[0].id;
  state.deadline = opts.now + TURN_MS;
  state.listing = null; state.bids = []; state.log = [];
  log(state, '交易开始：共三轮，每人每轮出售一次', opts.now);
}
function advance(state, now, nextDeadline = now + TURN_MS) {
  state.listing = null; state.bids = [];
  if (state.turn >= state.totalTurns) {
    state.phase = 'finished'; state.sellerId = null; state.deadline = null;
    log(state, '交易结束，所有藏品与收藏目标已揭晓', now);
    return;
  }
  state.turn++;
  state.cycle = Math.floor((state.turn - 1) / state.players.length) + 1;
  state.sellerId = state.players[(state.turn - 1) % state.players.length].id;
  state.deadline = nextDeadline;
}
/** Catch up from a suspended object without giving absent sellers extra time. */
export function expireTurns(state, now = Date.now()) {
  let changed = false;
  while (state.phase === 'playing' && now >= state.deadline) {
    const deadline = state.deadline;
    log(state, `${owner(state, state.sellerId).name} 超时，本回合跳过`, deadline);
    advance(state, deadline, deadline + TURN_MS);
    changed = true;
  }
  if (changed) state.updatedAt = now;
  return changed;
}

export function applyAction(state, playerId, message, options) {
  const opts = settings(options);
  check(!isExpired(state, opts.now), 'room_expired');
  check(message && typeof message === 'object' && !Array.isArray(message), 'invalid_message');
  const me = owner(state, playerId);
  check(me, 'not_joined');
  if (state.phase === 'playing') check(opts.now < state.deadline, 'turn_expired');
  const seller = () => { check(state.phase === 'playing', 'not_playing'); check(state.sellerId === me.id, 'not_seller'); };
  const listing = () => { check(state.phase === 'playing', 'not_playing'); check(state.listing && message.listingId === state.listing.id, 'stale_listing'); return state.listing; };
  let removedId = null;
  switch (message.t) {
    case 'start':
      check(state.phase === 'lobby', 'not_lobby');
      check(state.hostId === me.id, 'host_only');
      begin(state, opts); break;
    case 'rematch':
      check(state.phase === 'finished', 'not_finished');
      check(state.hostId === me.id, 'host_only');
      begin(state, opts); break;
    case 'list': {
      seller();
      check(me.goods.some((g) => g.id === message.goodId), 'not_owned');
      const claim = text(message.claim ?? '', 100);
      const asking = message.asking ?? null;
      check(asking === null || (Number.isInteger(asking) && asking >= 0 && asking <= 30), 'invalid_asking');
      state.listing = { id: opts.id('listing'), sellerId: me.id, goodId: message.goodId, claim, asking };
      state.bids = [];
      log(state, `${me.name} 发布藏品，声称“${claim}”`, opts.now); break;
    }
    case 'bid': {
      const offer = listing();
      check(me.id !== offer.sellerId, 'seller_cannot_bid');
      const coins = message.coins;
      const goodId = message.goodId ?? null;
      check(Number.isInteger(coins) && coins >= 0 && coins <= 99, 'invalid_coins');
      check(coins <= me.coins, 'insufficient_coins');
      check(goodId === null || (typeof goodId === 'string' && me.goods.some((g) => g.id === goodId)), 'not_owned');
      check(coins > 0 || goodId !== null, 'empty_bid');
      const claim = text(message.claim ?? '', 100);
      const bid = { id: opts.id('bid'), playerId: me.id, coins, goodId, claim };
      state.bids = state.bids.filter((b) => b.playerId !== me.id);
      state.bids.push(bid); break;
    }
    case 'withdraw':
      listing();
      check(state.bids.some((b) => b.playerId === me.id), 'no_bid');
      state.bids = state.bids.filter((b) => b.playerId !== me.id); break;
    case 'accept': {
      seller();
      const offer = listing();
      const bid = state.bids.find((b) => b.id === message.bidId);
      check(bid, 'stale_bid');
      const buyer = owner(state, bid.playerId);
      const sold = me.goods.find((g) => g.id === offer.goodId);
      const barter = bid.goodId === null ? null : buyer?.goods.find((g) => g.id === bid.goodId);
      check(buyer && buyer.id !== me.id && sold && (bid.goodId === null || barter), 'not_owned');
      check(buyer.coins >= bid.coins, 'insufficient_coins');
      // Validate everything above before changing either inventory or balance.
      me.goods = me.goods.filter((g) => g.id !== sold.id);
      buyer.goods = buyer.goods.filter((g) => g.id !== barter?.id);
      buyer.goods.push(sold);
      if (barter) me.goods.push(barter);
      buyer.coins -= bid.coins; me.coins += bid.coins;
      log(state, `${me.name} 与 ${buyer.name} 成交：卖方声称“${offer.claim}”，买方声称“${bid.claim}”，${bid.coins} 金币${barter ? '及一件密封藏品' : ''}`, opts.now);
      advance(state, opts.now); break;
    }
    case 'pass':
      seller(); log(state, `${me.name} 结束出售回合`, opts.now); advance(state, opts.now); break;
    case 'chat': {
      const content = text(message.text, 200, false);
      log(state, content, opts.now, 'chat', me.id); break;
    }
    case 'kick':
      check(state.phase === 'lobby', 'not_lobby');
      check(me.id === state.hostId, 'host_only');
      check(message.playerId !== me.id && owner(state, message.playerId), 'invalid_player');
      removedId = message.playerId;
      state.players = state.players.filter((p) => p.id !== removedId);
      log(state, '房主移除了一个席位', opts.now); break;
    case 'leave':
      check(state.phase === 'lobby', 'not_lobby');
      removedId = me.id;
      state.players = state.players.filter((p) => p.id !== me.id);
      if (state.hostId === me.id) state.hostId = state.players[0]?.id ?? null;
      log(state, `${me.name} 离开房间`, opts.now); break;
    default: fail('unknown_action');
  }
  state.updatedAt = opts.now;
  return { removedId };
}

/** Explicit field projection: never serialize engine state directly. */
export function snapshot(state, playerId, onlineIds = []) {
  const connected = online(onlineIds);
  const me = owner(state, playerId);
  check(me, 'not_joined');
  const view = { code: state.code, phase: state.phase, hostId: state.hostId, youId: me.id,
    players: state.players.map((p) => ({ id: p.id, name: p.name, online: connected.has(p.id), coins: p.coins,
      goodsCount: p.goods.length, seat: p.seat })),
    cycle: state.cycle, turn: state.turn, totalTurns: state.totalTurns, sellerId: state.sellerId,
    deadline: state.deadline, listing: state.listing ? { ...state.listing } : null,
    bids: state.bids.map((b) => ({ ...b })),
    self: { goal: me.goal, goods: me.goods.map((g) => ({ ...g })) }, log: state.log.map((entry) => ({ ...entry })) };
  if (state.phase === 'finished') {
    view.results = state.players.map((p) => {
      const baseScore = p.goods.reduce((sum, g) => sum + (g.genuine ? 6 : 1), 0);
      const bonus = p.goods.reduce((sum, g) => sum + goalBonus(g, p.goal), 0);
      return { id: p.id, name: p.name, coins: p.coins, goods: p.goods.map((g) => ({ ...g })), goal: p.goal,
        baseScore, bonus, score: p.coins + baseScore + bonus };
    });
    const best = Math.max(...view.results.map((p) => p.score));
    view.winners = view.results.filter((p) => p.score === best).map((p) => p.id);
  }
  return view;
}
