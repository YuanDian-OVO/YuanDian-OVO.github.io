/**
 * 斗地主 · 规则引擎
 *
 * 纯函数式牌局状态（一个普通对象，可直接 JSON 序列化）。
 * 规则：54 张牌，三人各 17 张 + 3 张底牌；叫地主 → 抢地主 → 加倍 → 出牌。
 * 三家都不叫则重新发牌。没有癞子，没有四带二以外的杂牌型。
 *
 * 牌 id：0..51 = (点数 - 3) * 4 + 花色，花色 0♠ 1♥ 2♣ 3♦；52 = 小王，53 = 大王。
 * 点数：3..10 = 3..10，J=11 Q=12 K=13 A=14 2=15 小王=16 大王=17。
 */

export const SEAT_COUNT = 3;
export const RANK_LABEL = ['', '', '', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2', '小王', '大王'];
export const SUIT_LABEL = ['♠', '♥', '♣', '♦'];
export const COMBO_LABEL = {
  single: '单张',
  pair: '对子',
  triple: '三张',
  triple_single: '三带一',
  triple_pair: '三带二',
  straight: '顺子',
  pair_straight: '连对',
  plane: '飞机',
  plane_single: '飞机带单',
  plane_pair: '飞机带对',
  four_two_single: '四带二',
  four_two_pair: '四带两对',
  bomb: '炸弹',
  rocket: '王炸',
};

export const DECK = Object.freeze(Array.from({ length: 54 }, (_, i) => i));

/** 牌的点数：3..15 为 3..2，16 小王，17 大王。 */
export function rankOf(card) {
  return card >= 52 ? 16 + (card - 52) : 3 + Math.floor(card / 4);
}

/** 花色下标 0..3；大小王返回 -1。 */
export function suitOf(card) {
  return card >= 52 ? -1 : card % 4;
}

export function isRedCard(card) {
  if (card === 53) return true;
  if (card >= 52) return false;
  const s = card % 4;
  return s === 1 || s === 3;
}

/** 给 UI / 日志用的牌名，例如「♠A」「小王」。 */
export function cardLabel(card) {
  if (card === 52) return '小王';
  if (card === 53) return '大王';
  return SUIT_LABEL[suitOf(card)] + RANK_LABEL[rankOf(card)];
}

/** 手牌排序：点数从大到小，同点数按 id 稳定排列。不修改入参。 */
export function sortCards(cards) {
  return cards.slice().sort((a, b) => rankOf(b) - rankOf(a) || a - b);
}

export function nextSeat(seat) {
  return (seat + 1) % 3;
}

function fail(error) {
  return { ok: false, error };
}

/** 一局里一个牌型的名字。 */
export function comboLabel(combo) {
  if (!combo) return '';
  return COMBO_LABEL[combo.type] || '牌型';
}

/**
 * 识别一组牌的牌型。
 * 返回 { type, len, rank }（rank 是参与比较的主体最大点数），不成牌型返回 null。
 */
export function identify(cards) {
  if (!Array.isArray(cards) || cards.length === 0) return null;
  const seen = new Set();
  for (const c of cards) {
    if (!Number.isInteger(c) || c < 0 || c > 53 || seen.has(c)) return null;
    seen.add(c);
  }
  const n = cards.length;
  const cnt = new Array(18).fill(0);
  for (const c of cards) cnt[rankOf(c)]++;
  const ranks = [];
  for (let r = 3; r <= 17; r++) if (cnt[r]) ranks.push(r);
  const low = ranks[0];
  const top = ranks[ranks.length - 1];
  const consecutive = ranks.length > 1 ? top - low === ranks.length - 1 : true;

  if (n === 2 && cnt[16] === 1 && cnt[17] === 1) return { type: 'rocket', len: 2, rank: 17 };
  if (n === 4 && ranks.length === 1) return { type: 'bomb', len: 4, rank: low };
  if (n === 1) return { type: 'single', len: 1, rank: low };
  if (n === 2 && ranks.length === 1) return { type: 'pair', len: 2, rank: low };
  if (n === 3 && ranks.length === 1) return { type: 'triple', len: 3, rank: low };

  if (n === 4 && ranks.length === 2) {
    if (cnt[low] === 3) return { type: 'triple_single', len: 4, rank: low };
    if (cnt[top] === 3) return { type: 'triple_single', len: 4, rank: top };
  }
  if (n === 5 && ranks.length === 2) {
    if (cnt[low] === 3 && cnt[top] === 2) return { type: 'triple_pair', len: 5, rank: low };
    if (cnt[top] === 3 && cnt[low] === 2) return { type: 'triple_pair', len: 5, rank: top };
  }

  if (n >= 5 && ranks.length === n && top <= 14 && consecutive) {
    return { type: 'straight', len: n, rank: top };
  }
  if (n >= 6 && n % 2 === 0 && ranks.length === n / 2 && top <= 14 && consecutive && ranks.every((r) => cnt[r] === 2)) {
    return { type: 'pair_straight', len: n, rank: top };
  }
  if (n >= 6 && n % 3 === 0 && ranks.length === n / 3 && top <= 14 && consecutive && ranks.every((r) => cnt[r] === 3)) {
    return { type: 'plane', len: n, rank: top };
  }

  // 飞机带单：k 组连续三张 + k 张单牌。带牌里不能有炸弹/王炸。
  if (n >= 8 && n % 4 === 0) {
    const k = n / 4;
    for (let end = Math.min(top, 14); end >= 3 + k - 1; end--) {
      const start = end - k + 1;
      let ok = true;
      for (let r = start; r <= end; r++) if (cnt[r] < 3) { ok = false; break; }
      if (!ok) continue;
      const left = cnt.slice();
      for (let r = start; r <= end; r++) left[r] -= 3;
      let bad = false;
      for (let r = 3; r <= 17; r++) if (left[r] >= 4) { bad = true; break; }
      if (bad) continue;
      if (left[16] && left[17]) continue;
      return { type: 'plane_single', len: n, rank: end };
    }
  }

  // 飞机带对：k 组连续三张 + k 个对子（对子点数互不相同）。
  if (n >= 10 && n % 5 === 0) {
    const k = n / 5;
    for (let end = Math.min(top, 14); end >= 3 + k - 1; end--) {
      const start = end - k + 1;
      let ok = true;
      for (let r = start; r <= end; r++) if (cnt[r] < 3) { ok = false; break; }
      if (!ok) continue;
      const left = cnt.slice();
      for (let r = start; r <= end; r++) left[r] -= 3;
      let pairs = 0;
      let bad = false;
      for (let r = 3; r <= 17; r++) {
        if (left[r] === 0) continue;
        if (left[r] === 2) pairs++;
        else { bad = true; break; }
      }
      if (!bad && pairs === k) return { type: 'plane_pair', len: n, rank: end };
    }
  }

  // 四带二 / 四带两对
  if (n === 6 || n === 8) {
    for (let q = 3; q <= 17; q++) {
      if (cnt[q] !== 4) continue;
      const rest = ranks.filter((r) => r !== q);
      if (n === 6) {
        if (rest.includes(16) && rest.includes(17)) continue;
        return { type: 'four_two_single', len: 6, rank: q };
      }
      if (rest.length === 2 && rest.every((r) => cnt[r] === 2)) {
        return { type: 'four_two_pair', len: 8, rank: q };
      }
    }
  }

  return null;
}

/** a 能否压过 b（b 为 null 表示自由出牌）。 */
export function beats(a, b) {
  if (!a) return false;
  if (!b) return true;
  if (a.type === 'rocket') return b.type !== 'rocket';
  if (b.type === 'rocket') return false;
  if (a.type === 'bomb' && b.type === 'bomb') return a.rank > b.rank;
  if (a.type === 'bomb') return true;
  if (b.type === 'bomb') return false;
  if (a.type !== b.type) return false;
  if (a.len !== b.len) return false;
  return a.rank > b.rank;
}

function combinations(arr, k, visit) {
  const picked = [];
  function rec(start, depth) {
    if (depth === k) {
      visit(picked.slice());
      return;
    }
    for (let i = start; i <= arr.length - (k - depth); i++) {
      picked.push(arr[i]);
      rec(i + 1, depth + 1);
      picked.pop();
    }
  }
  rec(0, 0);
}

/**
 * 列出一手牌能组成的所有合法牌型（不比较上家）。
 * 返回 [{ cards, combo }]。已按出牌 id 集合去重。
 */
export function enumeratePlays(hand) {
  const g = Array.from({ length: 18 }, () => []);
  for (const c of sortCards(hand)) g[rankOf(c)].push(c);
  const cnt = g.map((a) => a.length);
  const map = new Map();
  const add = (cards) => {
    const key = cards.slice().sort((a, b) => a - b).join(',');
    if (map.has(key)) return;
    const combo = identify(cards);
    if (combo) map.set(key, { cards: sortCards(cards), combo });
  };

  for (let r = 3; r <= 17; r++) {
    if (cnt[r] >= 1) add([g[r][0]]);
    if (cnt[r] >= 2) add(g[r].slice(0, 2));
    if (cnt[r] >= 3) add(g[r].slice(0, 3));
    if (cnt[r] === 4) add(g[r].slice(0, 4));
  }
  if (cnt[16] && cnt[17]) add([g[16][0], g[17][0]]);

  for (let t = 3; t <= 17; t++) {
    if (cnt[t] < 3) continue;
    for (let s = 3; s <= 17; s++) {
      if (s === t) continue;
      if (cnt[s] >= 1) add(g[t].slice(0, 3).concat(g[s][0]));
      if (cnt[s] >= 2) add(g[t].slice(0, 3).concat(g[s].slice(0, 2)));
    }
  }

  for (let len = 5; len <= 12; len++) {
    for (let start = 3; start + len - 1 <= 14; start++) {
      let ok = true;
      for (let r = start; r < start + len; r++) if (cnt[r] < 1) { ok = false; break; }
      if (!ok) continue;
      const cards = [];
      for (let r = start; r < start + len; r++) cards.push(g[r][0]);
      add(cards);
    }
  }

  for (let k = 3; k <= 10; k++) {
    for (let start = 3; start + k - 1 <= 14; start++) {
      let ok = true;
      for (let r = start; r < start + k; r++) if (cnt[r] < 2) { ok = false; break; }
      if (!ok) continue;
      const cards = [];
      for (let r = start; r < start + k; r++) cards.push(...g[r].slice(0, 2));
      add(cards);
    }
  }

  for (let k = 2; k <= 6; k++) {
    for (let start = 3; start + k - 1 <= 14; start++) {
      let ok = true;
      for (let r = start; r < start + k; r++) if (cnt[r] < 3) { ok = false; break; }
      if (!ok) continue;
      const cards = [];
      for (let r = start; r < start + k; r++) cards.push(...g[r].slice(0, 3));
      add(cards);
    }
  }

  // 飞机带单
  for (let k = 2; k <= 5; k++) {
    if (k * 4 > hand.length) continue;
    for (let start = 3; start + k - 1 <= 14; start++) {
      let ok = true;
      for (let r = start; r < start + k; r++) if (cnt[r] < 3) { ok = false; break; }
      if (!ok) continue;
      const base = [];
      const rest = [];
      for (let r = 3; r <= 17; r++) {
        const take = r >= start && r < start + k ? 3 : 0;
        base.push(...g[r].slice(0, take));
        rest.push(...g[r].slice(take));
      }
      if (rest.length < k) continue;
      combinations(rest, k, (wing) => add(base.concat(wing)));
    }
  }

  // 飞机带对
  for (let k = 2; k <= 4; k++) {
    if (k * 5 > hand.length) continue;
    for (let start = 3; start + k - 1 <= 14; start++) {
      let ok = true;
      for (let r = start; r < start + k; r++) if (cnt[r] < 3) { ok = false; break; }
      if (!ok) continue;
      const base = [];
      const restCount = new Array(18).fill(0);
      for (let r = 3; r <= 17; r++) {
        const take = r >= start && r < start + k ? 3 : 0;
        base.push(...g[r].slice(0, take));
        restCount[r] = cnt[r] - take;
      }
      const pairRanks = [];
      for (let r = 3; r <= 17; r++) if (restCount[r] >= 2) pairRanks.push(r);
      if (pairRanks.length < k) continue;
      combinations(pairRanks, k, (wingRanks) => {
        const cards = base.slice();
        for (const r of wingRanks) cards.push(g[r][0], g[r][1]);
        add(cards);
      });
    }
  }

  // 四带二（两张单牌）
  for (let q = 3; q <= 17; q++) {
    if (cnt[q] !== 4) continue;
    const rest = [];
    for (let r = 3; r <= 17; r++) if (r !== q) rest.push(...g[r]);
    combinations(rest, 2, (wing) => add(g[q].slice(0, 4).concat(wing)));
  }

  // 四带两对
  for (let q = 3; q <= 17; q++) {
    if (cnt[q] !== 4) continue;
    const pairRanks = [];
    for (let r = 3; r <= 17; r++) if (r !== q && cnt[r] >= 2) pairRanks.push(r);
    if (pairRanks.length < 2) continue;
    combinations(pairRanks, 2, (wingRanks) => {
      const cards = g[q].slice(0, 4);
      for (const r of wingRanks) cards.push(g[r][0], g[r][1]);
      add(cards);
    });
  }

  return Array.from(map.values());
}

/** 某个座位在当前局面可出的牌（含 pass 之外的合法出牌）。 */
export function legalMoves(view, seat) {
  if (!view || view.phase !== 'play' || view.turn !== seat) return [];
  const hand = view.hand || (view.hands && view.hands[seat]) || [];
  const all = enumeratePlays(hand);
  if (!view.lastPlay) return all;
  return all.filter((m) => beats(m.combo, view.lastPlay.combo));
}

function shuffle(cards, rng) {
  const a = cards.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rng() * (i + 1)));
    const t = a[i];
    a[i] = a[j];
    a[j] = t;
  }
  return a;
}

function beginDeal(state, rng) {
  const deck = shuffle(DECK, rng);
  state.hands = [
    sortCards(deck.slice(0, 17)),
    sortCards(deck.slice(17, 34)),
    sortCards(deck.slice(34, 51)),
  ];
  state.bottom = sortCards(deck.slice(51));
  state.phase = 'bid';
  state.bidStage = 'call';
  state.calledBy = null;
  state.bidPasses = 0;
  state.robActions = 0;
  state.robCount = 0;
  state.landlord = null;
  state.doubles = [null, null, null];
  state.multiplier = 1;
  state.bombs = 0;
  state.rocket = 0;
  state.plays = [0, 0, 0];
  state.lastPlay = null;
  state.passes = 0;
  state.history = [];
  state.result = null;
  state.first = Math.min(2, Math.max(0, Math.floor(rng() * 3)));
  state.turn = state.first;
}

/** 开一局新牌（发牌、决定第一个叫牌的座位）。 */
export function createGame(rng = Math.random) {
  const state = {
    phase: 'bid',
    turn: 0,
    first: 0,
    hands: [[], [], []],
    bottom: [],
    landlord: null,
    bidStage: 'call',
    calledBy: null,
    bidPasses: 0,
    robActions: 0,
    robCount: 0,
    doubles: [null, null, null],
    multiplier: 1,
    base: 1,
    bombs: 0,
    rocket: 0,
    plays: [0, 0, 0],
    lastPlay: null,
    passes: 0,
    history: [],
    result: null,
    redeals: 0,
  };
  beginDeal(state, rng);
  return state;
}

function settleLandlord(state) {
  const seat = state.calledBy;
  state.landlord = seat;
  state.hands[seat] = sortCards(state.hands[seat].concat(state.bottom));
  state.phase = 'double';
  state.bidStage = null;
  state.doubles = [null, null, null];
  state.turn = seat;
  state.history.push({ t: 'landlord', seat });
}

function bidAction(state, seat, action, rng) {
  const t = action.t;
  if (state.bidStage === 'call') {
    if (t === 'call') {
      state.calledBy = seat;
      state.bidStage = 'rob';
      state.bidPasses = 0;
      state.robActions = 0;
      state.history.push({ t: 'call', seat });
      state.turn = nextSeat(seat);
      return { ok: true };
    }
    if (t === 'no-call') {
      state.bidPasses++;
      state.history.push({ t: 'no-call', seat });
      if (state.bidPasses >= 3) {
        state.redeals++;
        beginDeal(state, rng);
        state.history.push({ t: 'redeal' });
        return { ok: true, redealt: true };
      }
      state.turn = nextSeat(seat);
      return { ok: true };
    }
    return fail('现在要叫地主或者不叫');
  }
  if (state.bidStage === 'rob') {
    if (t === 'rob') {
      state.calledBy = seat;
      state.robCount++;
      state.bidPasses = 0;
      state.multiplier *= 2;
      state.robActions++;
      state.history.push({ t: 'rob', seat });
      // 叫地主之后每家还有一次表态机会（共三次），最后一抢者当地主
      if (state.robActions >= 3) settleLandlord(state);
      else state.turn = nextSeat(seat);
      return { ok: true };
    }
    if (t === 'no-rob') {
      state.bidPasses++;
      state.robActions++;
      state.history.push({ t: 'no-rob', seat });
      if (state.bidPasses >= 2 || state.robActions >= 3) settleLandlord(state);
      else state.turn = nextSeat(seat);
      return { ok: true };
    }
    return fail('现在是抢地主阶段，请选择抢或者不抢');
  }
  return fail('现在还不能操作');
}

function doubleAction(state, seat, action) {
  if (action.t !== 'double' || typeof action.yes !== 'boolean') return fail('请选择加倍或者不加倍');
  if (state.doubles[seat] !== null) return fail('你已经选过了');
  state.doubles[seat] = action.yes;
  if (action.yes) state.multiplier *= 2;
  state.history.push({ t: 'double', seat, yes: action.yes });
  const pending = [0, 1, 2].filter((s) => state.doubles[s] === null);
  if (pending.length === 0) {
    state.phase = 'play';
    state.turn = state.landlord;
    state.lastPlay = null;
    state.passes = 0;
  } else {
    let t = nextSeat(seat);
    while (state.doubles[t] !== null) t = nextSeat(t);
    state.turn = t;
  }
  return { ok: true };
}

function finishGame(state, winner) {
  const landlord = state.landlord;
  const landlordWin = winner === landlord;
  const farmers = [0, 1, 2].filter((s) => s !== landlord);
  const spring = landlordWin && farmers.every((s) => state.plays[s] === 0);
  const antiSpring = !landlordWin && state.plays[landlord] === 1;
  if (spring || antiSpring) state.multiplier *= 2;
  const unit = state.base * state.multiplier;
  const scores = [0, 0, 0];
  if (landlordWin) {
    scores[landlord] = unit * 2;
    for (const s of farmers) scores[s] = -unit;
  } else {
    scores[landlord] = -unit * 2;
    for (const s of farmers) scores[s] = unit;
  }
  state.phase = 'over';
  state.turn = winner;
  state.result = {
    winner,
    landlord,
    landlordWin,
    spring,
    antiSpring,
    multiplier: state.multiplier,
    unit,
    scores,
    bombs: state.bombs,
    rocket: state.rocket,
  };
  state.history.push({
    t: 'over',
    seat: winner,
    landlordWin,
    spring,
    antiSpring,
    multiplier: state.multiplier,
  });
}

function playAction(state, seat, action) {
  if (action.t === 'pass') {
    if (!state.lastPlay) return fail('该你出牌了，不能不要');
    state.history.push({ t: 'pass', seat });
    state.passes++;
    if (state.passes >= 2) {
      state.turn = state.lastPlay.seat;
      state.lastPlay = null;
      state.passes = 0;
    } else {
      state.turn = nextSeat(seat);
    }
    return { ok: true };
  }
  if (action.t !== 'play') return fail('只能出牌或者不要');
  const cards = action.cards;
  if (!Array.isArray(cards) || cards.length === 0) return fail('先选要出的牌');
  if (new Set(cards).size !== cards.length) return fail('不能重复出同一张牌');
  const hand = state.hands[seat];
  const handSet = new Set(hand);
  for (const c of cards) if (!handSet.has(c)) return fail('你没有这张牌');
  const combo = identify(cards);
  if (!combo) return fail('这手牌不成牌型');
  if (state.lastPlay && !beats(combo, state.lastPlay.combo)) return fail('压不过上家');

  const out = new Set(cards);
  state.hands[seat] = hand.filter((c) => !out.has(c));
  const sorted = sortCards(cards);
  state.lastPlay = { seat, cards: sorted, combo };
  state.passes = 0;
  state.plays[seat]++;
  state.history.push({ t: 'play', seat, cards: sorted, combo });
  if (combo.type === 'bomb') {
    state.bombs++;
    state.multiplier *= 2;
  } else if (combo.type === 'rocket') {
    state.rocket++;
    state.multiplier *= 2;
  }
  if (state.hands[seat].length === 0) finishGame(state, seat);
  else state.turn = nextSeat(seat);
  return { ok: true };
}

/**
 * 对牌局执行一个动作。会原地修改 state。
 * action：{t:'call'|'no-call'|'rob'|'no-rob'} | {t:'double', yes} | {t:'play', cards} | {t:'pass'}
 */
export function applyAction(state, seat, action, rng = Math.random) {
  if (!state) return fail('没有牌局');
  if (state.phase === 'over') return fail('这局已经结束了');
  if (!Number.isInteger(seat) || seat < 0 || seat > 2) return fail('座位不对');
  if (!action || typeof action !== 'object') return fail('动作不对');
  if (state.turn !== seat) {
    if (state.phase === 'bid') return fail('还没轮到你叫牌');
    if (state.phase === 'double') return fail('还没轮到你加倍');
    return fail('还没轮到你出牌');
  }
  if (state.phase === 'bid') return bidAction(state, seat, action, rng);
  if (state.phase === 'double') return doubleAction(state, seat, action);
  if (state.phase === 'play') return playAction(state, seat, action);
  return fail('现在还不能操作');
}

/**
 * 发给某个座位的局面（不含其他玩家的手牌）。
 * seat 传 null 可得到观战视图（没有 hand）。
 */
export function viewFor(state, seat) {
  const hasSeat = Number.isInteger(seat) && seat >= 0 && seat <= 2;
  const shown = state.landlord !== null;
  return {
    phase: state.phase,
    turn: state.turn,
    first: state.first,
    hand: hasSeat ? state.hands[seat].slice() : [],
    counts: state.hands.map((h) => h.length),
    bottom: shown ? state.bottom.slice() : null,
    bottomCount: state.bottom.length,
    landlord: state.landlord,
    bidStage: state.bidStage,
    calledBy: state.calledBy,
    bidPasses: state.bidPasses,
    robActions: state.robActions,
    robCount: state.robCount,
    doubles: state.doubles.slice(),
    multiplier: state.multiplier,
    base: state.base,
    bombs: state.bombs,
    rocket: state.rocket,
    plays: state.plays.slice(),
    passes: state.passes,
    lastPlay: state.lastPlay
      ? { seat: state.lastPlay.seat, cards: state.lastPlay.cards.slice(), combo: { ...state.lastPlay.combo } }
      : null,
    history: state.history.map((h) => (h.cards ? { ...h, cards: h.cards.slice(), combo: { ...h.combo } } : { ...h })),
    result: state.result ? { ...state.result, scores: state.result.scores.slice() } : null,
    redeals: state.redeals,
  };
}
