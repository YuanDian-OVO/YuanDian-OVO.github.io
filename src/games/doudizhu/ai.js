/**
 * 斗地主 AI · 三档（easy / medium / hard）
 *
 * 纯函数模块，浏览器（单机模式）和 Cloudflare Worker（联机补位）共用。
 * 不偷看别人的牌：只接受 viewFor() 给出的视角。
 */
import { legalMoves, rankOf, sortCards } from './engine.js';

export const AI_LEVELS = ['easy', 'medium', 'hard'];
export const AI_LEVEL_LABEL = { easy: '简单', medium: '普通', hard: '困难' };

const POINTS = [0, 0, 0, 0.4, 0.4, 0.5, 0.5, 0.6, 0.7, 0.8, 0.9, 1.2, 1.5, 1.8, 2.2, 3, 4, 6];

/** 手牌强度（用于叫地主、抢地主、加倍）。 */
export function handStrength(hand) {
  const cnt = new Array(18).fill(0);
  let s = 0;
  for (const c of hand) {
    const r = rankOf(c);
    cnt[r]++;
    s += POINTS[r];
  }
  for (let r = 3; r <= 15; r++) if (cnt[r] === 4) s += 5;
  if (cnt[16] && cnt[17]) s += 5;
  return s;
}

/**
 * 估算一手牌还要几手才能走完（忽略对手，只看牌型结构）。
 * 越小越好；只用于 AI 的相对比较，不追求最优解。
 */
export function estimateTurns(hand) {
  const cnt = new Array(18).fill(0);
  for (const c of hand) cnt[rankOf(c)]++;
  let turns = 0;
  // 三张可以带出去的“翅膀”数量：连续三张算一次出牌，同时留出等量的带牌位
  let wingCapacity = 0;

  if (cnt[16] && cnt[17]) {
    turns++;
    cnt[16]--;
    cnt[17]--;
  }
  for (let r = 3; r <= 15; r++) {
    if (cnt[r] === 4) {
      turns++;
      cnt[r] = 0;
    }
  }
  // 连续三张（纯飞机）
  for (let r = 3; r <= 13; ) {
    if (cnt[r] >= 3) {
      let e = r;
      while (e <= 14 && cnt[e] >= 3) e++;
      if (e - r >= 2) {
        turns++;
        wingCapacity += e - r;
        for (let i = r; i < e; i++) cnt[i] -= 3;
        r = e;
        continue;
      }
    }
    r++;
  }
  // 顺子：从长往短找
  for (let len = 12; len >= 5; len--) {
    for (let s = 3; s + len - 1 <= 14; s++) {
      let ok = true;
      for (let i = s; i < s + len; i++) if (cnt[i] < 1) { ok = false; break; }
      if (!ok) continue;
      turns++;
      for (let i = s; i < s + len; i++) cnt[i]--;
      s += len - 1;
    }
  }
  // 连对
  for (let r = 3; r <= 12; ) {
    if (cnt[r] >= 2) {
      let e = r;
      while (e <= 14 && cnt[e] >= 2) e++;
      if (e - r >= 3) {
        turns++;
        for (let i = r; i < e; i++) cnt[i] -= 2;
        r = e;
        continue;
      }
    }
    r++;
  }

  let pairs = 0;
  let singles = 0;
  for (let r = 3; r <= 17; r++) {
    if (cnt[r] >= 3) {
      turns++;
      wingCapacity++;
      cnt[r] -= 3;
    }
  }
  for (let r = 3; r <= 17; r++) {
    if (cnt[r] === 2) pairs++;
    else if (cnt[r] === 1) singles++;
  }
  const absorbSingles = Math.min(wingCapacity, singles);
  singles -= absorbSingles;
  wingCapacity -= absorbSingles;
  const absorbPairs = Math.min(wingCapacity, pairs);
  pairs -= absorbPairs;
  turns += singles + pairs;
  return turns;
}

function removeCards(hand, cards) {
  const set = new Set(cards);
  return hand.filter((c) => !set.has(c));
}

function teammateOf(view, seat) {
  if (view.landlord === null || view.landlord === undefined) return -1;
  if (seat === view.landlord) return -1;
  for (let s = 0; s < 3; s++) if (s !== seat && s !== view.landlord) return s;
  return -1;
}

/** 对手（不含队友）中最少的剩牌数。 */
function minOppCount(view, seat) {
  const mate = teammateOf(view, seat);
  let min = 99;
  for (let s = 0; s < 3; s++) {
    if (s === seat || s === mate) continue;
    min = Math.min(min, view.counts[s]);
  }
  return min;
}

function leadMove(view, seat, level, rng) {
  const hand = view.hand;
  const moves = legalMoves(view, seat);
  if (!moves.length) return { t: 'pass' };
  const win = moves.find((m) => m.cards.length === hand.length);
  if (win) return { t: 'play', cards: win.cards };

  const danger = minOppCount(view, seat);
  const before = estimateTurns(hand);
  let best = null;
  let bestScore = -Infinity;
  for (const m of moves) {
    const after = removeCards(hand, m.cards);
    const turns = estimateTurns(after);
    let score = -turns * 12 + (before - turns) * 2 + m.cards.length * 0.3 - m.combo.rank * 0.28;
    if (m.combo.type === 'bomb' || m.combo.type === 'rocket') score -= 18;
    if (danger <= 2) {
      // 对手快走完了：别送单张
      if (m.combo.type === 'single') score -= 30;
      if (m.combo.len >= 2 && m.combo.rank >= 15) score -= 3;
    }
    if (level === 'easy') score += rng() * 16;
    else if (level === 'medium') score += rng() * 2.2;
    else score += rng() * 0.3;
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return { t: 'play', cards: best.cards };
}

function followMove(view, seat, level, rng) {
  const hand = view.hand;
  const last = view.lastPlay;
  const moves = legalMoves(view, seat);
  if (!moves.length) return { t: 'pass' };

  const win = moves.find((m) => m.cards.length === hand.length);
  if (win) return { t: 'play', cards: win.cards };

  const teammate = teammateOf(view, seat);
  if (teammate === last.seat) {
    // 队友的牌一般不压；简单 AI 偶尔会犯错
    if (level === 'easy' && rng() < 0.18) {
      const simple = moves.filter((m) => m.combo.type !== 'bomb' && m.combo.type !== 'rocket');
      if (simple.length) {
        simple.sort((a, b) => a.combo.rank - b.combo.rank || a.cards.length - b.cards.length);
        return { t: 'play', cards: simple[0].cards };
      }
    }
    return { t: 'pass' };
  }

  const danger = minOppCount(view, seat);
  const urgent = danger <= 2;
  const before = estimateTurns(hand);
  let best = null;
  let bestScore = -Infinity;
  for (const m of moves) {
    const after = removeCards(hand, m.cards);
    const turns = estimateTurns(after);
    let score = (before - turns) * 10 - m.combo.rank * 0.35 - m.cards.length * 0.05;
    if (m.combo.type === 'bomb' || m.combo.type === 'rocket') score -= urgent ? 8 : 40;
    if (level === 'easy') score += rng() * 10;
    else if (level === 'medium') score += rng() * 1.5;
    else score += rng() * 0.3;
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  if (!best) return { t: 'pass' };
  const isBomb = best.combo.type === 'bomb' || best.combo.type === 'rocket';

  if (level === 'easy') {
    if (isBomb && !urgent) return { t: 'pass' };
    return { t: 'play', cards: best.cards };
  }

  if (isBomb && !urgent) return { t: 'pass' };
  if (urgent) return { t: 'play', cards: best.cards };

  // 困难：别用王去压小牌，留着控场
  if (level === 'hard' && last.combo.type === 'single' && best.combo.type === 'single') {
    if (best.combo.rank >= 16 && last.combo.rank <= 12) return { t: 'pass' };
  }

  const afterTurns = estimateTurns(removeCards(hand, best.cards));
  if (afterTurns <= before) return { t: 'play', cards: best.cards };
  return { t: 'pass' };
}

/**
 * 由 AI 做出一个动作。
 * view = viewFor(state, seat)；level = 'easy' | 'medium' | 'hard'。
 */
export function aiDecide(view, seat, level = 'medium', rng = Math.random) {
  const lv = level === 'easy' || level === 'hard' ? level : 'medium';
  if (view.phase === 'bid') {
    const s = handStrength(view.hand);
    if (view.bidStage === 'call') {
      const thr = lv === 'easy' ? 25 : lv === 'hard' ? 23.2 : 24.2;
      const adj = view.bidPasses >= 2 ? -1.2 : 0;
      return s + adj >= thr ? { t: 'call' } : { t: 'no-call' };
    }
    const thr = lv === 'easy' ? 29 : lv === 'hard' ? 25.5 : 27;
    return s >= thr ? { t: 'rob' } : { t: 'no-rob' };
  }
  if (view.phase === 'double') {
    const s = handStrength(view.hand);
    const thr = lv === 'easy' ? 32 : lv === 'hard' ? 27 : 29;
    return { t: 'double', yes: s >= thr };
  }
  if (view.phase === 'play') {
    return view.lastPlay ? followMove(view, seat, lv, rng) : leadMove(view, seat, lv, rng);
  }
  return { t: 'pass' };
}
