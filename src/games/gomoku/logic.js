/**
 * 五子棋 · 棋盘与判定
 *
 * 15×15。board[r * 15 + c]，0 = 空，1 = 黑，2 = 白。
 * 黑先。任意方向连成五子（或更多）即胜。
 *
 * 只做纯数据、不碰 DOM，规则页、AI 与联机服务端都直接引用。
 */

export const N = 15;
export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;

/** 四个方向：横、竖、右下斜、左下斜 */
export const DIRS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

export function idx(r, c) {
  return r * N + c;
}

export function inside(r, c) {
  return r >= 0 && r < N && c >= 0 && c < N;
}

export function createBoard() {
  return new Array(N * N).fill(EMPTY);
}

export function cloneBoard(board) {
  return board.slice();
}

/**
 * 落子。返回新棋盘；越界或该点已有子返回 null。
 * 不改动传入棋盘。
 */
export function place(board, r, c, player) {
  if (!inside(r, c) || board[idx(r, c)] !== EMPTY) return null;
  const next = board.slice();
  next[idx(r, c)] = player;
  return next;
}

export function isFull(board) {
  return board.every((v) => v !== EMPTY);
}

/** 从 (r,c) 出发，玩家 player 是否连成五子。返回连成的格子数组或 null。 */
export function lineAt(board, r, c, player = board[idx(r, c)]) {
  if (!player) return null;
  for (const [dr, dc] of DIRS) {
    let br = r;
    let bc = c;
    while (
      inside(br - dr, bc - dc) &&
      board[idx(br - dr, bc - dc)] === player
    ) {
      br -= dr;
      bc -= dc;
    }
    const cells = [];
    let rr = br;
    let cc = bc;
    while (inside(rr, cc) && board[idx(rr, cc)] === player) {
      cells.push([rr, cc]);
      rr += dr;
      cc += dc;
    }
    if (cells.length >= 5) return cells;
  }
  return null;
}

/** 全盘扫一遍，返回 { player, cells } 或 null（读档、调试用） */
export function findWinner(board) {
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const p = board[idx(r, c)];
      if (!p) continue;
      const cells = lineAt(board, r, c, p);
      if (cells) return { player: p, cells };
    }
  }
  return null;
}

/**
 * 合法候选点：空、且周围两格内有子。开局返回天元附近。
 * 只算这些点，比全场 225 点快很多，也符合直觉（没必要下在荒郊野外）。
 */
export function candidates(board) {
  const out = [];
  let hasStone = false;
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (board[idx(r, c)] !== EMPTY) {
        hasStone = true;
        break;
      }
    }
    if (hasStone) break;
  }
  if (!hasStone) return [[7, 7]];

  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (board[idx(r, c)] !== EMPTY) continue;
      let near = false;
      for (let dr = -2; dr <= 2 && !near; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const rr = r + dr;
          const cc = c + dc;
          if (
            inside(rr, cc) &&
            (dr || dc) &&
            board[idx(rr, cc)] !== EMPTY
          ) {
            near = true;
            break;
          }
        }
      }
      if (near) out.push([r, c]);
    }
  }
  return out;
}

/**
 * 单点价值：衡量在 (r,c) 落子对 player 的价值。
 *
 * 做法：对每个方向，取所有「包含该点、长度 5」的窗口，
 * 统计窗口里 player 的子数 a、对手子数 b：
 *   - 有对手的子（b>0） → 这个窗口废了，不计分
 *   - 否则按 a 计分：5→100000，4→1000，3→100，2→10，1→1
 * 活三、活四因为能进的窗口更多，自然比眠三、眠四分高，不用单独写死模式。
 *
 * 返回 { attack, block, total }：attack 是自己下的价值，block 是堵对手的价值。
 */
export function pointValue(board, r, c, player) {
  const opp = player === BLACK ? WHITE : BLACK;
  const center = idx(r, c);

  function windowScore(who) {
    let sum = 0;
    for (const [dr, dc] of DIRS) {
      // 窗口起点相对中心的偏移：-4 .. 0（保证窗口覆盖中心）
      for (let off = -4; off <= 0; off++) {
        let a = 0;
        let b = 0;
        let valid = true;
        for (let k = 0; k < 5; k++) {
          const rr = r + dr * (off + k);
          const cc = c + dc * (off + k);
          if (!inside(rr, cc)) {
            valid = false;
            break;
          }
          const p = rr === r && cc === c ? who : board[idx(rr, cc)];
          if (p === who) a++;
          else if (p !== EMPTY) b++;
        }
        if (!valid || b > 0 || a === 0) continue;
        sum += [0, 1, 10, 100, 1000, 100000][a];
      }
    }
    return sum;
  }

  const attack = windowScore(player);
  const block = windowScore(opp);
  return { attack, block, total: attack + block * 0.9, center };
}

/** 整盘评估，从 player 视角，给调试/自检用 */
export function evaluate(board, player) {
  const opp = player === BLACK ? WHITE : BLACK;
  let mine = 0;
  let theirs = 0;
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const p = board[idx(r, c)];
      if (p === player) {
        const v = pointValue(board, r, c, player).attack;
        if (v > mine) mine = v;
      } else if (p === opp) {
        const v = pointValue(board, r, c, opp).attack;
        if (v > theirs) theirs = v;
      }
    }
  }
  return mine - theirs;
}

/** 给联机服务端校验用：action = { r, c }，返回新棋盘或 null */
export function applyChecked(board, player, action) {
  if (!action) return null;
  const r = Number(action.r);
  const c = Number(action.c);
  if (!Number.isInteger(r) || !Number.isInteger(c)) return null;
  return place(board, r, c, player);
}
