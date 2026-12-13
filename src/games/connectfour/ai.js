/**
 * 重力四子棋 · AI
 *
 * 7×6 的分支很小，alpha-beta 就够用。三档难度靠「搜索深度 + 时间预算 + 随机率」区分：
 *   easy   深度 1，下得随意，会漏三连
 *   normal 深度 4，会堵三、会抢中心
 *   hard   深度 8（迭代加深，900ms 封顶），能算到几步之后的双三
 *
 * 搜索在主线程跑，但有硬时间上限，慢机器上也不会卡死。
 */
import {
  COLS,
  ROWS,
  P1,
  P2,
  drop,
  lineAt,
  isFull,
  validMoves,
  evaluate,
} from './logic.js';

const WIN = 1_000_000;

export const DIFFICULTY = {
  easy: { label: '简单', maxDepth: 1, timeMs: 60, random: 0.35 },
  normal: { label: '普通', maxDepth: 4, timeMs: 320, random: 0.06 },
  hard: { label: '困难', maxDepth: 8, timeMs: 900, random: 0 },
};

// 中心列优先，越靠边越晚试
const COL_ORDER = [3, 2, 4, 1, 5, 0, 6];

let deadline = 0;
let aborted = false;

function timeUp() {
  return performance.now() > deadline;
}

function orderMoves(moves, preferred = null) {
  const sorted = moves
    .slice()
    .sort((a, b) => COL_ORDER.indexOf(a) - COL_ORDER.indexOf(b));
  if (preferred != null && sorted.includes(preferred)) {
    return [preferred, ...sorted.filter((c) => c !== preferred)];
  }
  return sorted;
}

function negamax(board, depth, alpha, beta, player) {
  if (isFull(board)) return 0;
  if (depth <= 0) return evaluate(board, player);
  if (timeUp()) {
    aborted = true;
    return evaluate(board, player);
  }

  const opp = player === P1 ? P2 : P1;
  const moves = orderMoves(validMoves(board));
  let best = -Infinity;

  for (const c of moves) {
    const res = drop(board, c, player);
    let s;
    if (lineAt(res.board, res.row, c)) {
      // 越早赢分越高，避免 AI 磨蹭
      s = WIN - (12 - depth);
    } else {
      s = -negamax(res.board, depth - 1, -beta, -alpha, opp);
    }

    if (s > best) best = s;
    if (s > alpha) alpha = s;
    if (alpha >= beta) break;
    if (aborted) break;
  }

  return best;
}

/**
 * 选一步。返回 { col, score, depth, reason }，没有可下返回 null。
 * level: 'easy' | 'normal' | 'hard'
 */
export function chooseMove(board, me, level = 'normal') {
  const cfg = DIFFICULTY[level] || DIFFICULTY.normal;
  const opp = me === P1 ? P2 : P1;
  const moves = validMoves(board);
  if (!moves.length) return null;

  // 能直接赢就赢
  for (const c of moves) {
    const res = drop(board, c, me);
    if (lineAt(res.board, res.row, c)) {
      return { col: c, score: WIN, depth: 1, reason: 'win' };
    }
  }

  // 对手下一步能赢，先堵
  for (const c of moves) {
    const res = drop(board, c, opp);
    if (lineAt(res.board, res.row, c)) {
      return { col: c, score: 0, depth: 1, reason: 'block' };
    }
  }

  // 低难度故意下错
  if (cfg.random && Math.random() < cfg.random) {
    return {
      col: moves[Math.floor(Math.random() * moves.length)],
      score: 0,
      depth: 1,
      reason: 'random',
    };
  }

  deadline = performance.now() + cfg.timeMs;
  aborted = false;

  let bestCol = orderMoves(moves)[0];
  let bestScore = -Infinity;
  let reached = 0;

  for (let depth = 1; depth <= cfg.maxDepth; depth++) {
    let alpha = -Infinity;
    const beta = Infinity;
    let localBest = null;
    let localScore = -Infinity;

    for (const c of orderMoves(moves, bestCol)) {
      const res = drop(board, c, me);
      let s;
      if (lineAt(res.board, res.row, c)) {
        s = WIN - depth;
      } else {
        s = -negamax(res.board, depth - 1, -beta, -alpha, opp);
      }

      if (s > localScore) {
        localScore = s;
        localBest = c;
      }
      if (s > alpha) alpha = s;
      if (aborted) break;
    }

    if (localBest != null) {
      bestCol = localBest;
      bestScore = localScore;
      reached = depth;
    }
    if (aborted) break;
    if (bestScore >= WIN / 2) break;
  }

  return { col: bestCol, score: bestScore, depth: reached, reason: 'search' };
}
