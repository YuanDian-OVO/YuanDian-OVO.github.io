/**
 * 重力四子棋 · 棋盘与判定
 *
 * 7 列 × 6 行。board[row * COLS + col]，row 0 在最下面。
 * 0 = 空，1 = 红（人/先手），2 = 黄（电脑/后手）。
 *
 * 只做纯数据，不碰 DOM，方便规则页和 verify 直接调用。
 */

export const COLS = 7;
export const ROWS = 6;
export const EMPTY = 0;
export const P1 = 1;
export const P2 = 2;

export function idx(row, col) {
  return row * COLS + col;
}

export function createBoard() {
  return new Array(COLS * ROWS).fill(EMPTY);
}

export function cloneBoard(board) {
  return board.slice();
}

/** 这一列还能落子的最低行；满了返回 -1 */
export function dropRow(board, col) {
  if (col < 0 || col >= COLS) return -1;
  for (let row = 0; row < ROWS; row++) {
    if (board[idx(row, col)] === EMPTY) return row;
  }
  return -1;
}

export function canDrop(board, col) {
  return dropRow(board, col) !== -1;
}

export function validMoves(board) {
  const out = [];
  for (let c = 0; c < COLS; c++) if (dropRow(board, c) !== -1) out.push(c);
  return out;
}

/**
 * 落子。返回 { board, row, col }；这一列满了返回 null。
 * 不改动传入的棋盘。
 */
export function drop(board, col, player) {
  const row = dropRow(board, col);
  if (row === -1) return null;
  const next = board.slice();
  next[idx(row, col)] = player;
  return { board: next, row, col };
}

/** 四个方向：横、竖、右上斜、右下斜 */
const DIRS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

/**
 * 从 (row, col) 出发找四连。返回连成的 4 个 [row, col]，没有返回 null。
 * 只检查经过这一格的线，所以每落一子调一次就够。
 */
export function lineAt(board, row, col) {
  const player = board[idx(row, col)];
  if (!player) return null;

  for (const [dr, dc] of DIRS) {
    // 先沿反方向走到线的起点
    let r = row;
    let c = col;
    while (
      r - dr >= 0 &&
      r - dr < ROWS &&
      c - dc >= 0 &&
      c - dc < COLS &&
      board[idx(r - dr, c - dc)] === player
    ) {
      r -= dr;
      c -= dc;
    }

    // 再从起点正向收集这一条连续的线
    const cells = [];
    while (
      r >= 0 &&
      r < ROWS &&
      c >= 0 &&
      c < COLS &&
      board[idx(r, c)] === player
    ) {
      cells.push([r, c]);
      r += dr;
      c += dc;
    }

    if (cells.length >= 4) {
      const i = cells.findIndex(([rr, cc]) => rr === row && cc === col);
      const start = Math.max(0, Math.min(cells.length - 4, i - 1));
      return cells.slice(start, start + 4);
    }
  }

  return null;
}

/** 全盘扫一遍，返回 { player, cells } 或 null（读档、调试用） */
export function findWinner(board) {
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (!board[idx(r, c)]) continue;
      const cells = lineAt(board, r, c);
      if (cells) return { player: board[idx(r, c)], cells };
    }
  }
  return null;
}

export function isFull(board) {
  return board.every((v) => v !== EMPTY);
}

/** 所有长度为 4 的窗口，给评估函数用；模块加载时算一次 */
export const WINDOWS = (() => {
  const out = [];

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c + 3 < COLS; c++) {
      out.push([idx(r, c), idx(r, c + 1), idx(r, c + 2), idx(r, c + 3)]);
    }
  }
  for (let r = 0; r + 3 < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      out.push([idx(r, c), idx(r + 1, c), idx(r + 2, c), idx(r + 3, c)]);
    }
  }
  for (let r = 0; r + 3 < ROWS; r++) {
    for (let c = 0; c + 3 < COLS; c++) {
      out.push([
        idx(r, c),
        idx(r + 1, c + 1),
        idx(r + 2, c + 2),
        idx(r + 3, c + 3),
      ]);
    }
  }
  for (let r = 3; r < ROWS; r++) {
    for (let c = 0; c + 3 < COLS; c++) {
      out.push([
        idx(r, c),
        idx(r - 1, c + 1),
        idx(r - 2, c + 2),
        idx(r - 3, c + 3),
      ]);
    }
  }

  return out;
})();

/**
 * 局面评估，从 `me` 的视角。正数对我有利。
 * 只看 4 格窗口：三连很值钱，两连次之，中心列额外加分。
 */
export function evaluate(board, me) {
  const opp = me === P1 ? P2 : P1;
  let score = 0;

  for (let r = 0; r < ROWS; r++) {
    const v = board[idx(r, 3)];
    if (v === me) score += 6;
    else if (v === opp) score -= 6;
  }

  for (const win of WINDOWS) {
    let a = 0;
    let b = 0;
    for (const p of win) {
      const v = board[p];
      if (v === me) a++;
      else if (v === opp) b++;
    }
    if (a && b) continue;
    if (a === 3) score += 50;
    else if (a === 2) score += 10;
    else if (a === 1) score += 1;

    if (b === 3) score -= 50;
    else if (b === 2) score -= 10;
    else if (b === 1) score -= 1;
  }

  return score;
}
