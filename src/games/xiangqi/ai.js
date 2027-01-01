/**
 * 中国象棋 · AI
 *
 * 负极大值 + alpha-beta 剪枝 + 迭代加深 + 吃子延伸（静态搜索）+ 历史/杀手启发。
 * 纯计算，不碰 DOM；浏览器里放在 Worker 跑，避免卡住棋盘动画。
 * 棋力来自搜索深度和评估函数，不靠开局库，所以每盘的开局都可能不一样。
 */

import {
  RED, BLACK, K, A, B, N, R, C, P,
  sideOf, typeOf, isInCheck, generatePseudoMoves,
} from './engine.js';

export const AI_LEVELS = {
  easy: { key: 'easy', label: '入门', maxDepth: 2, timeMs: 220, wideRoot: true, slack: 90 },
  medium: { key: 'medium', label: '进阶', maxDepth: 4, timeMs: 850, wideRoot: false, slack: 0 },
  hard: { key: 'hard', label: '大师', maxDepth: 7, timeMs: 2100, wideRoot: false, slack: 0 },
};

const MATE = 100000;
const INF = 1 << 30;
const MAX_PLY = 64;

const VALUE = { [K]: 0, [A]: 200, [B]: 200, [N]: 400, [R]: 900, [C]: 450, [P]: 100 };

// 相对本方的纵坐标：9 是本方底线，0 是对方底线。红黑镜像共用。
const PAWN_ADVANCE = [70, 92, 72, 48, 26, 8, 0, 0, 0, 0];

/**
 * 从红方视角评估局面（正数对红方有利）。
 * 子力价值 + 少量位置分：鼓励兵过河、马炮占中、车深入。
 */
export function evaluate(board, side) {
  let score = 0;
  for (let i = 0; i < 90; i++) {
    const p = board[i];
    if (!p) continue;
    const s = sideOf(p);
    const t = typeOf(p);
    const x = i % 9;
    const y = (i / 9) | 0;
    const relY = s === RED ? y : 9 - y;
    const center = 4 - Math.abs(x - 4); // 0..4，越靠中越大
    let v = VALUE[t];
    if (t === P) {
      v += PAWN_ADVANCE[relY] + (x >= 3 && x <= 5 ? 8 : 0);
    } else if (t === N) {
      v += center * 6 + (9 - relY) * 6;
    } else if (t === C) {
      v += center * 4 + (relY <= 5 ? 8 : 0);
    } else if (t === R) {
      v += center * 4 + (relY <= 5 ? 10 : 0);
    } else if (t === A || t === B) {
      v += relY >= 7 ? 6 : 0; // 守家的士象更稳
    }
    score += s === RED ? v : -v;
  }
  return side === RED ? score : -score;
}

/* ------------------------------ 搜索上下文 ------------------------------ */

let nodes = 0;
let deadline = 0;
let aborted = false;
let hist = null;
let killers = null;
let startedAt = 0;
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function timeUp() {
  if (aborted) return true;
  if ((nodes & 255) === 0 && now() > deadline) {
    aborted = true;
    return true;
  }
  return false;
}

/** 生成合法走法，语义与 engine.generateLegalMoves 一致，但省一层数组包装。 */
function legalMoves(board, side) {
  const out = [];
  for (let from = 0; from < 90; from++) {
    const p = board[from];
    if (!p || sideOf(p) !== side) continue;
    const pseudo = generatePseudoMoves(board, from);
    for (let i = 0; i < pseudo.length; i++) {
      const m = pseudo[i];
      const cap = board[m.to];
      board[m.to] = p;
      board[from] = 0;
      const ok = !isInCheck(board, side);
      board[from] = p;
      board[m.to] = cap;
      if (ok) out.push(m);
    }
  }
  return out;
}

function orderMoves(board, moves, ply) {
  const k = killers[ply];
  for (const m of moves) {
    const cap = board[m.to];
    let s = 0;
    if (cap) {
      s = 1000000 + VALUE[typeOf(cap)] * 16 - VALUE[typeOf(board[m.from])];
    } else {
      const code = m.from * 100 + m.to;
      if (k && k[0] === code) s = 60000;
      else if (k && k[1] === code) s = 55000;
      else s = hist[m.from * 90 + m.to] || 0;
    }
    m.order = s;
  }
  moves.sort((a, b) => b.order - a.order);
}

function quiesce(board, side, alpha, beta, ply) {
  nodes++;
  if (timeUp()) return 0;
  if (ply >= MAX_PLY) return evaluate(board, side);
  const inCheck = isInCheck(board, side);
  const all = legalMoves(board, side);
  if (all.length === 0) return -(MATE - ply); // 将死、困毙都算轮到走的人输

  let best;
  let stand;
  let moves;
  if (inCheck) {
    // 被将军时不能「停着」，所有应将都要看。
    best = -INF;
    moves = all;
  } else {
    stand = evaluate(board, side);
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    best = stand;
    // 只看吃子；没吃的就不动了（静态局面分已经代表这一分支）。
    moves = all.filter((m) => board[m.to] !== 0);
    // 简单的 delta 剪枝：吃个小子也追不上当前 alpha 的，直接跳过。
    const standForPrune = stand;
    moves = moves.filter((m) => {
      const gain = VALUE[typeOf(board[m.to])];
      return standForPrune + gain + 380 >= alpha;
    });
  }
  if (moves.length === 0) return best;
  orderMoves(board, moves, ply);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const moved = board[m.from];
    const cap = board[m.to];
    board[m.to] = moved;
    board[m.from] = 0;
    const score = -quiesce(board, 1 - side, -beta, -alpha, ply + 1);
    board[m.from] = moved;
    board[m.to] = cap;
    if (aborted) return best;
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

function negamax(board, side, depth, alpha, beta, ply) {
  nodes++;
  if (timeUp()) return 0;
  if (ply >= MAX_PLY) return evaluate(board, side);

  const inCheck = isInCheck(board, side);
  if (depth <= 0) return quiesce(board, side, alpha, beta, ply);

  const moves = legalMoves(board, side);
  if (moves.length === 0) return -(MATE - ply); // 将死或困毙，轮到走的一方输

  orderMoves(board, moves, ply);
  let best = -INF;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const moved = board[m.from];
    const cap = board[m.to];
    board[m.to] = moved;
    board[m.from] = 0;
    // 将军延伸：被将军的分支多看一层，避免算到一半就停下漏掉杀棋。
    let score;
    if (inCheck && depth === 1) {
      score = -negamax(board, 1 - side, 1, -beta, -alpha, ply + 1);
    } else {
      score = -negamax(board, 1 - side, depth - 1, -beta, -alpha, ply + 1);
    }
    board[m.from] = moved;
    board[m.to] = cap;
    if (aborted) return best === -INF ? 0 : best;
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) {
      if (!cap) {
        const code = m.from * 100 + m.to;
        const k = killers[ply];
        if (k[0] !== code) {
          k[1] = k[0];
          k[0] = code;
        }
        hist[m.from * 90 + m.to] = (hist[m.from * 90 + m.to] || 0) + depth * depth;
        if (hist[m.from * 90 + m.to] > 100000) {
          for (let j = 0; j < hist.length; j++) hist[j] >>= 1;
        }
      }
      break;
    }
  }
  return best;
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * 为 side 选一步棋。
 * 返回 { move: {from,to} | null, score, depth, nodes, ms }。
 * 入门档在「离最佳不超过 slack 分」的走法里随机挑一个，所以同一局面可能走不同的棋，
 * 也不会故意送死（送子会立刻掉 200 分以上，落不进候选）。
 */
export function chooseMove(board, side, levelKey = 'medium') {
  const level = AI_LEVELS[levelKey] || AI_LEVELS.medium;
  hist = new Int32Array(90 * 90);
  killers = [];
  for (let i = 0; i < MAX_PLY + 2; i++) killers.push([-1, -1]);
  nodes = 0;
  aborted = false;
  startedAt = now();
  deadline = startedAt + level.timeMs;

  let rootMoves = legalMoves(board, side);
  if (rootMoves.length === 0) {
    return { move: null, score: -(MATE - 1), depth: 0, nodes, ms: now() - startedAt };
  }
  if (rootMoves.length === 1) {
    const only = rootMoves[0];
    return { move: { from: only.from, to: only.to }, score: 0, depth: 1, nodes, ms: now() - startedAt };
  }
  // 入门档先打乱一下，避免每次都走同一路。
  if (level.wideRoot) shuffle(rootMoves);
  orderMoves(board, rootMoves, 0);

  let bestMove = rootMoves[0];
  let bestScore = -INF;
  let completedDepth = 0;
  let lastScores = [{ move: rootMoves[0], score: 0 }];
  let lastCompletedMove = bestMove;

  for (let depth = 1; depth <= level.maxDepth; depth++) {
    let alpha = -INF;
    let iterBest = null;
    let iterBestScore = -INF;
    const iterScores = [];
    let iterAborted = false;
    for (const m of rootMoves) {
      const moved = board[m.from];
      const cap = board[m.to];
      board[m.to] = moved;
      board[m.from] = 0;
      // 非入门档在根节点也用 alpha 收窗；入门档要每个走法的准确分，用全窗口。
      const a = level.wideRoot ? -INF : alpha;
      const s = -negamax(board, 1 - side, depth - 1, -INF, -a, 1);
      board[m.from] = moved;
      board[m.to] = cap;
      if (aborted) {
        iterAborted = true;
        break;
      }
      iterScores.push({ move: m, score: s });
      if (s > iterBestScore) {
        iterBestScore = s;
        iterBest = m;
      }
      if (s > alpha) alpha = s;
    }
    if (iterAborted) {
      if (completedDepth === 0 && iterBest) {
        // 第 1 层都没跑完：用已经算完的走法里最好的。
        bestMove = iterBest;
        bestScore = iterBestScore;
        completedDepth = 1;
      }
      break;
    }
    bestMove = iterBest;
    bestScore = iterBestScore;
    completedDepth = depth;
    lastCompletedMove = iterBest;
    lastScores = iterScores;
    // 下一轮先看上一轮分数高的走法。
    if (!level.wideRoot) {
      const rank = new Map(iterScores.map((x) => [x.move, x.score]));
      rootMoves.sort((a, b) => (rank.get(b) ?? -INF) - (rank.get(a) ?? -INF));
    }
    if (Math.abs(bestScore) >= MATE - MAX_PLY - 10) break; // 已找到杀棋/被杀，不再加深
    if (now() + 20 > deadline) break;
  }

  let chosen = { from: bestMove.from, to: bestMove.to };
  if (level.wideRoot && lastScores.length > 1) {
    const top = Math.max(...lastScores.map((x) => x.score));
    if (top < MATE - MAX_PLY - 10) {
      const pool = lastScores.filter((x) => x.score >= top - level.slack);
      if (pool.length > 1 && Math.random() < 0.55) {
        const pick = pool[Math.floor(Math.random() * pool.length)];
        chosen = { from: pick.move.from, to: pick.move.to };
      }
    } else {
      // 有杀棋就走杀棋，不随机。
      if (lastCompletedMove) chosen = { from: lastCompletedMove.from, to: lastCompletedMove.to };
    }
  }

  return {
    move: chosen,
    score: bestScore,
    depth: completedDepth,
    nodes,
    ms: Math.round(now() - startedAt),
  };
}
