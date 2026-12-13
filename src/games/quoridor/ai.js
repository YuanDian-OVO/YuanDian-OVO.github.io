/**
 * 步步为营 · AI
 *
 * 局面评估用「我到终点的距离 − 对手到终点的距离」，再叠一点墙数优势。
 * 走子/放墙的搜索是 alpha-beta + 迭代加深，时间到了就用当前最好着法。
 *
 * 难点是分支：开局每方约 30 个合法动作（3 走子 + 27 放墙），
 * 深度 4 已经接近 30^4 = 81 万，所以必须靠排序、剪枝和时间上限。
 */
import { legalMoves, apply, distFor } from './logic.js';

const WIN = 1_000_000;

export const DIFFICULTY = {
  easy: { label: '简单', maxDepth: 1, timeMs: 60, random: 0.35 },
  normal: { label: '普通', maxDepth: 3, timeMs: 320, random: 0.05 },
  hard: { label: '困难', maxDepth: 5, timeMs: 900, random: 0 },
};

const N = 9;

/**
 * 从 me 的视角打分，正数对我有利。
 * 墙差和距离都是整数；终局给一个绝杀分。
 */
function evaluate(state, me) {
  if (state.winner === me) return WIN;
  if (state.winner !== null) return -WIN;

  const myDist = distFor(state, me);
  const oppDist = distFor(state, 1 - me);
  if (!Number.isFinite(myDist)) return -WIN;
  if (!Number.isFinite(oppDist)) return WIN;

  let score = (oppDist - myDist) * 100;
  score += (state.players[me].walls - state.players[1 - me].walls) * 6;

  // 靠边稍微减分：中路更灵活
  for (let i = 0; i < 2; i++) {
    const edge = Math.min(state.players[i].c, N - 1 - state.players[i].c);
    score += (i === me ? 1 : -1) * (2 - edge) * 3;
  }
  return score;
}

/** 先走子、再放墙；同类里中路优先 */
function orderMoves(moves, state, me, preferred) {
  const scored = moves.map((m) => {
    let s = 0;
    if (m.t === 'm') s += 1000;
    const centerBias = 4 - Math.abs(m.c - 4) + 4 - Math.abs(m.r - 4);
    s += centerBias;
    if (m.t === 'w') {
      // 靠对手前方的墙更有价值
      const opp = state.players[1 - me];
      const towardOpp = 8 - Math.abs(m.r - opp.r);
      s += towardOpp;
    }
    if (preferred && m.t === preferred.t && m.r === preferred.r && m.c === preferred.c && m.o === preferred.o) s += 10000;
    return { m, s };
  });
  scored.sort((a, b) => b.s - a.s);
  return scored.map((x) => x.m);
}

let deadline = 0;
let aborted = false;

function timeUp() {
  return performance.now() > deadline;
}

function negamax(state, depth, alpha, beta, me) {
  if (state.winner !== null || depth <= 0) return evaluate(state, me);
  if (timeUp()) {
    aborted = true;
    return evaluate(state, me);
  }

  const moves = legalMoves(state, me);
  if (!moves.length) return evaluate(state, me);
  let best = -Infinity;

  for (const m of orderMoves(moves, state, me)) {
    const next = apply(state, me, m);
    const s = -negamax(next, depth - 1, -beta, -alpha, 1 - me);
    if (s > best) best = s;
    if (s > alpha) alpha = s;
    if (alpha >= beta) break;
    if (aborted) break;
  }
  return best;
}

/**
 * 选一步。返回 action 或 null。
 */
export function chooseMove(state, me, level = 'normal') {
  const cfg = DIFFICULTY[level] || DIFFICULTY.normal;
  const moves = legalMoves(state, me);
  if (!moves.length) return null;

  // 能直接赢就赢
  for (const m of moves) {
    if (m.t === 'm') {
      const n = apply(state, me, m);
      if (n.winner === me) return { ...m, reason: 'win' };
    }
  }

  if (cfg.random && Math.random() < cfg.random) {
    const pick = moves[Math.floor(Math.random() * moves.length)];
    return { ...pick, reason: 'random' };
  }

  deadline = performance.now() + cfg.timeMs;
  aborted = false;

  let best = orderMoves(moves, state, me)[0];
  let bestScore = -Infinity;

  for (let depth = 1; depth <= cfg.maxDepth; depth++) {
    let alpha = -Infinity;
    let localBest = null;
    let localScore = -Infinity;

    for (const m of orderMoves(moves, state, me, best)) {
      const next = apply(state, me, m);
      const s = -negamax(next, depth - 1, -Infinity, -alpha, 1 - me);
      if (s > localScore) {
        localScore = s;
        localBest = m;
      }
      if (s > alpha) alpha = s;
      if (aborted) break;
    }

    if (!aborted && localBest) {
      best = localBest;
      bestScore = localScore;
    }
    if (aborted || bestScore >= WIN / 2) break;
  }

  return { ...best, score: bestScore, reason: 'search' };
}
