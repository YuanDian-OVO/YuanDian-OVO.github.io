/**
 * 五子棋 · AI
 *
 * 三档难度靠「算几层 + 失误率 + 是否主动堵」区分：
 *   easy   只做一层贪心，25% 概率随便下，会漏你的活四
 *   normal 两层（我下完看你有没有反杀），能堵活三活四
 *   hard   四层 alpha-beta + 精确五连检查，会做双活三、会防双三
 *
 * 候选点裁剪到已有棋子附近，所以即使 hard 也只跑几百到几千个节点，
 * 有 600ms 硬时间上限，慢机器不卡死。
 */
import {
  N,
  BLACK,
  WHITE,
  EMPTY,
  idx,
  place,
  inside,
  lineAt,
  candidates,
  pointValue,
  isFull,
} from './logic.js';

const WIN = 10000000;
export const DIFFICULTY = {
  easy: { label: '简单', depth: 1, timeMs: 80, random: 0.25, block: false },
  normal: { label: '普通', depth: 2, timeMs: 250, random: 0.05, block: true },
  hard: { label: '困难', depth: 4, timeMs: 600, random: 0, block: true },
};

let deadline = 0;
let aborted = false;
const timeUp = () => performance.now() > deadline;

/** 取前 k 个最高价值的点（ Candidates 已裁剪过） */
function topMoves(board, me, k) {
  const opp = me === BLACK ? WHITE : BLACK;
  const list = candidates(board).map(([r, c]) => {
    const v = pointValue(board, r, c, me);
    return { r, c, score: v.attack + v.block * 0.9, attack: v.attack, block: v.block };
  });
  list.sort((a, b) => b.score - a.score);
  return list.slice(0, k);
}

/** 落在 (r,c) 后是否立刻五连 */
function wins(board, r, c, me) {
  const b = place(board, r, c, me);
  return !!b && !!lineAt(b, r, c, me);
}

/** 对手下一步有没有必杀点 */
function findThreat(board, opp) {
  for (const [r, c] of candidates(board)) {
    if (wins(board, r, c, opp)) return [r, c];
  }
  return null;
}

/**
 * 极小化极大（带 alpha-beta）。depth 是「还剩几层我方落子」。
 * 用 pointValue 做叶子评估，五连用 lineAt 精确判定。
 */
function search(board, depth, alpha, beta, me, turn) {
  if (aborted || timeUp()) {
    aborted = true;
    return 0;
  }
  if (depth <= 0) {
    // 叶子：用当前盘面上双方最高单点价值差作评估
    let mine = 0;
    let theirs = 0;
    for (const [r, c] of candidates(board)) {
      const v = pointValue(board, r, c, me);
      if (v.attack > mine) mine = v.attack;
      if (v.block > theirs) theirs = v.block;
    }
    return mine - theirs * 0.9;
  }

  const moves = topMoves(board, turn, depth >= 3 ? 8 : 12);
  if (!moves.length) return 0;
  const maximizing = turn === me;
  let best = maximizing ? -Infinity : Infinity;

  for (const m of moves) {
    const b = place(board, m.r, m.c, turn);
    if (!b) continue;
    let s;
    if (lineAt(b, m.r, m.c, turn)) {
      s = maximizing ? WIN - (10 - depth) : -(WIN - (10 - depth));
    } else {
      s = search(b, depth - 1, alpha, beta, me, turn === BLACK ? WHITE : BLACK);
    }
    if (maximizing) {
      if (s > best) best = s;
      if (best > alpha) alpha = best;
    } else {
      if (s < best) best = s;
      if (best < beta) beta = best;
    }
    if (alpha >= beta || aborted) break;
  }
  return best;
}

/**
 * 选一步。返回 { r, c, score, depth, reason }；没地方下返回 null。
 * level: 'easy' | 'normal' | 'hard'
 */
export function chooseMove(board, me, level = 'normal') {
  const cfg = DIFFICULTY[level] || DIFFICULTY.normal;
  const opp = me === BLACK ? WHITE : BLACK;
  const moves = topMoves(board, me, cfg.depth >= 4 ? 10 : 14);
  if (!moves.length) return null;

  // 1. 能赢就赢
  for (const m of moves) {
    if (wins(board, m.r, m.c, me)) {
      return { r: m.r, c: m.c, score: WIN, depth: 1, reason: 'win' };
    }
  }

  // 2. 对手要赢就堵（低难度故意漏）
  if (cfg.block) {
    const threat = findThreat(board, opp);
    if (threat) {
      return { r: threat[0], c: threat[1], score: WIN - 1, depth: 1, reason: 'block' };
    }
  }

  // 3. 低难度故意下偏
  if (cfg.random && Math.random() < cfg.random) {
    const m = moves[Math.floor(Math.random() * Math.min(moves.length, 6))];
    return { r: m.r, c: m.c, score: 0, depth: 1, reason: 'random' };
  }

  // 4. 搜索
  deadline = performance.now() + cfg.timeMs;
  aborted = false;
  let best = moves[0];
  let bestScore = -Infinity;
  let reached = 0;

  for (let depth = 1; depth <= cfg.depth; depth++) {
    let localBest = null;
    let localScore = -Infinity;
    const tryList = depth === 1 ? moves.slice(0, 12) : [best, ...moves.filter((m) => m !== best)].slice(0, depth >= 3 ? 9 : 12);
    for (const m of tryList) {
      const b = place(board, m.r, m.c, me);
      if (!b) continue;
      let s;
      if (lineAt(b, m.r, m.c, me)) {
        s = WIN - depth;
      } else {
        s = search(b, depth - 1, -Infinity, Infinity, me, opp);
      }
      if (s > localScore) {
        localScore = s;
        localBest = m;
      }
      if (aborted) break;
    }
    if (localBest) {
      best = localBest;
      bestScore = localScore;
      reached = depth;
    }
    if (aborted || bestScore >= WIN / 2) break;
  }

  return { r: best.r, c: best.c, score: bestScore, depth: reached, reason: 'search' };
}
