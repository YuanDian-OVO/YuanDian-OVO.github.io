/**
 * 步步为营（Quoridor）· 纯棋盘逻辑
 *
 * 9×9 棋盘，两人各一枚棋子、各 10 面墙。
 * 轮到一手：走一步（可跳子）或放一面墙。先到对面底线者胜。
 *
 * 这个文件不碰 DOM，浏览器和 Cloudflare Worker 共用同一份规则，
 * 所以联机时服务端判定和本地看到的规则不会跑偏。
 *
 * 坐标：row 0 在上，col 0 在左。P1 从下往上（起点 8,4，目标行 0），
 * P2 从上往下（起点 0,4，目标行 8）。
 *
 * 墙的表示：{ r, c, o }，r/c 都是 0..7 的交叉口编号。
 *   o='h'：横墙，挡住 (r,c)↔(r+1,c) 与 (r,c+1)↔(r+1,c+1) 两条竖边；
 *   o='v'：竖墙，挡住 (r,c)↔(r,c+1) 与 (r+1,c)↔(r+1,c+1) 两条横边。
 */

export const N = 9;
export const WALL_GRID = 8;
export const WALLS_PER_PLAYER = 10;
export const GOAL_ROW = [0, 8];

const DIRS = [
  [-1, 0],
  [0, 1],
  [1, 0],
  [0, -1],
];

export function createState() {
  return {
    players: [
      { r: 8, c: 4, walls: WALLS_PER_PLAYER },
      { r: 0, c: 4, walls: WALLS_PER_PLAYER },
    ],
    walls: [],
    turn: 0,
    winner: null,
    mode: 'ai',
    level: 'normal',
  };
}

export function cloneState(s) {
  return {
    players: s.players.map((p) => ({ ...p })),
    walls: s.walls.map((w) => ({ ...w })),
    turn: s.turn,
    winner: s.winner,
    mode: s.mode,
    level: s.level,
  };
}

export function inBounds(r, c) {
  return r >= 0 && r < N && c >= 0 && c < N;
}

/** 边 (r,c) ↔ (nr,nc) 是否被墙挡住 */
export function edgeBlocked(walls, r, c, nr, nc) {
  if (nr === r - 1 && nc === c) return hasH(walls, r - 1, c);
  if (nr === r + 1 && nc === c) return hasH(walls, r, c);
  if (nr === r && nc === c + 1) return hasV(walls, r, c);
  if (nr === r && nc === c - 1) return hasV(walls, r, c - 1);
  return true;
}

function hasH(walls, r, c) {
  for (const w of walls) {
    if (w.o === 'h' && w.r === r && (w.c === c || w.c === c - 1)) return true;
  }
  return false;
}

function hasV(walls, r, c) {
  for (const w of walls) {
    if (w.o === 'v' && w.c === c && (w.r === r || w.r === r - 1)) return true;
  }
  return false;
}

/**
 * 两面墙是否冲突：同向重叠，或十字交叉。
 *
 * 用「角点坐标」推导。墙占两格，所以：
 *   横墙 (r,c) 固定角点行 r+1，跨角点列 [c, c+2]；
 *   竖墙 (r,c) 固定角点列 c+1，跨角点行 [r, r+2]。
 * 两墙交叉 ⇔ 各自的固定线落在对方的跨度里，化简后两个方向都是
 *   |w.r - r| <= 1 && |w.c - c| <= 1（与横竖次序无关）。
 */
export function wallConflicts(walls, r, c, o) {
  for (const w of walls) {
    if (w.o === o) {
      if (o === 'h' && w.r === r && Math.abs(w.c - c) <= 1) return true;
      if (o === 'v' && w.c === c && Math.abs(w.r - r) <= 1) return true;
    } else if (Math.abs(w.r - r) <= 1 && Math.abs(w.c - c) <= 1) {
      return true;
    }
  }
  return false;
}

/** 只看墙、不看棋子，从 (sr,sc) 到目标行的最短步数；封死返回 Infinity */
export function pathDistance(walls, sr, sc, goalRow) {
  if (sr === goalRow) return 0;
  const seen = new Uint8Array(N * N);
  let frontier = [sr * N + sc];
  seen[sr * N + sc] = 1;
  let dist = 0;

  while (frontier.length) {
    dist++;
    const next = [];
    for (const cur of frontier) {
      const r = (cur / N) | 0;
      const c = cur % N;
      for (const [dr, dc] of DIRS) {
        const nr = r + dr;
        const nc = c + dc;
        if (!inBounds(nr, nc) || edgeBlocked(walls, r, c, nr, nc)) continue;
        const id = nr * N + nc;
        if (seen[id]) continue;
        if (nr === goalRow) return dist;
        seen[id] = 1;
        next.push(id);
      }
    }
    frontier = next;
  }
  return Infinity;
}

/** 放墙后双方是否仍各有路可走 */
function wallsKeepPaths(walls, players) {
  for (let i = 0; i < 2; i++) {
    const p = players[i];
    if (!Number.isFinite(pathDistance(walls, p.r, p.c, GOAL_ROW[i]))) return false;
  }
  return true;
}

/** 一个玩家当前所有合法动作 */
export function legalMoves(state, me) {
  if (state.winner !== null || state.turn !== me) return [];
  const me0 = state.players[me];
  const opp = state.players[1 - me];
  const out = [];

  for (let d = 0; d < 4; d++) {
    const [dr, dc] = DIRS[d];
    const nr = me0.r + dr;
    const nc = me0.c + dc;
    if (!inBounds(nr, nc) || edgeBlocked(state.walls, me0.r, me0.c, nr, nc)) continue;

    if (nr !== opp.r || nc !== opp.c) {
      out.push({ t: 'm', r: nr, c: nc });
      continue;
    }

    // 跳过对手，落到它后面
    const br = nr + dr;
    const bc = nc + dc;
    const blockedBehind =
      !inBounds(br, bc) || edgeBlocked(state.walls, nr, nc, br, bc);
    if (
      !blockedBehind &&
      !(br === me0.r && bc === me0.c)
    ) {
      out.push({ t: 'm', r: br, c: bc });
    } else if (blockedBehind) {
      // 后面被墙挡住，允许斜跳到对手左右
      const perps = d % 2 === 0 ? [1, 3] : [0, 2];
      for (const pd of perps) {
        const pr = nr + DIRS[pd][0];
        const pc = nc + DIRS[pd][1];
        if (!inBounds(pr, pc)) continue;
        if (edgeBlocked(state.walls, nr, nc, pr, pc)) continue;
        if (pr === me0.r && pc === me0.c) continue;
        out.push({ t: 'm', r: pr, c: pc });
      }
    }
  }

  if (me0.walls > 0) {
    for (let r = 0; r < WALL_GRID; r++) {
      for (let c = 0; c < WALL_GRID; c++) {
        for (const o of ['h', 'v']) {
          if (wallConflicts(state.walls, r, c, o)) continue;
          const test = [...state.walls, { r, c, o }];
          if (!wallsKeepPaths(test, state.players)) continue;
          out.push({ t: 'w', r, c, o });
        }
      }
    }
  }

  return out;
}

/** 不经校验地执行一步（AI 搜索用，调用方保证合法） */
export function apply(state, me, action) {
  const next = cloneState(state);
  const p = next.players[me];

  if (action.t === 'm') {
    p.r = action.r;
    p.c = action.c;
    if (p.r === GOAL_ROW[me]) next.winner = me;
  } else if (action.t === 'w') {
    p.walls--;
    next.walls.push({ r: action.r, c: action.c, o: action.o });
  } else {
    return null;
  }

  next.turn = 1 - me;
  return next;
}

export function sameAction(a, b) {
  if (!a || !b || a.t !== b.t) return false;
  if (a.t === 'm') return a.r === b.r && a.c === b.c;
  return a.r === b.r && a.c === b.c && a.o === b.o;
}

/** 带校验地执行一步；联机服务端用这个，防止客户端伪造落子 */
export function applyChecked(state, me, action) {
  if (!action || state.turn !== me || state.winner !== null) return null;
  if (!legalMoves(state, me).some((m) => sameAction(m, action))) return null;
  return apply(state, me, action);
}

export function distFor(state, me) {
  return pathDistance(state.walls, state.players[me].r, state.players[me].c, GOAL_ROW[me]);
}
