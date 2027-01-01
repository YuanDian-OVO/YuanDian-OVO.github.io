/**
 * 中国象棋 · 规则引擎
 *
 * 纯函数模块，不碰 DOM，浏览器、AI Worker、Cloudflare 房间共用同一份规则。
 * 坐标：index = y * 9 + x。y=0 是黑方底线，y=9 是红方底线。
 * 棋子编码：红方 1..7，黑方 8|type（9..15）；0 是空位。
 *
 * 判定：将帅照面、马腿象眼、炮架、过河兵、九宫、将死、困毙、60 回合无吃子、
 * 三次重复局面。重复局面里单方连续将军判负（长将），连续捉无根子判负（长捉）；
 * 长捉是启发式判断（被移动的棋子攻击到对方无保护的非将棋子），规则页有说明。
 */

export const RED = 0;
export const BLACK = 1;

export const K = 1; // 帅 / 将
export const A = 2; // 仕 / 士
export const B = 3; // 相 / 象
export const N = 4; // 马
export const R = 5; // 车
export const C = 6; // 炮
export const P = 7; // 兵 / 卒

export const BOARD_SIZE = 90;
export const FULLMOVE_DRAW_PLIES = 120; // 60 回合无吃子

const RED_NAMES = { [K]: '帅', [A]: '仕', [B]: '相', [N]: '马', [R]: '车', [C]: '炮', [P]: '兵' };
const BLACK_NAMES = { [K]: '将', [A]: '士', [B]: '象', [N]: '马', [R]: '车', [C]: '炮', [P]: '卒' };
const RED_DIGITS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const BLACK_DIGITS = ['', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

const LETTER_TO_TYPE = { k: K, a: A, b: B, n: N, r: R, c: C, p: P };
const TYPE_TO_LETTER = { [K]: 'k', [A]: 'a', [B]: 'b', [N]: 'n', [R]: 'r', [C]: 'c', [P]: 'p' };

const INIT_ROWS = [
  'rnbakabnr',
  '.........',
  '.c.....c.',
  'p.p.p.p.p',
  '.........',
  '.........',
  'P.P.P.P.P',
  '.C.....C.',
  '.........',
  'RNBAKABNR',
];

const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const HORSE = [[2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]];
const DIAG1 = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const DIAG2 = [[2, 2], [2, -2], [-2, 2], [-2, -2]];

export const sideOf = (p) => (p >= 8 ? BLACK : RED);
export const typeOf = (p) => p & 7;
export const makePiece = (side, type) => (side === RED ? type : 8 | type);
export const onBoard = (x, y) => x >= 0 && x < 9 && y >= 0 && y < 10;

export function initialBoard() {
  const board = new Array(90).fill(0);
  for (let y = 0; y < 10; y++) {
    for (let x = 0; x < 9; x++) {
      const ch = INIT_ROWS[y][x];
      if (ch === '.') continue;
      const type = LETTER_TO_TYPE[ch.toLowerCase()];
      board[y * 9 + x] = makePiece(ch === ch.toLowerCase() ? BLACK : RED, type);
    }
  }
  return board;
}

/* ------------------------------ FEN ------------------------------ */

export function parseFen(fen) {
  const parts = String(fen || '').trim().split(/\s+/);
  const rows = parts[0].split('/');
  if (rows.length !== 10) throw new Error('FEN 需要有 10 行');
  const board = new Array(90).fill(0);
  for (let y = 0; y < 10; y++) {
    let x = 0;
    for (const ch of rows[y]) {
      if (ch >= '1' && ch <= '9') {
        x += Number(ch);
      } else {
        const lower = ch.toLowerCase();
        if (!(lower in LETTER_TO_TYPE) || x > 8) throw new Error('FEN 棋子无法识别：' + ch);
        board[y * 9 + x] = makePiece(ch === lower ? BLACK : RED, LETTER_TO_TYPE[lower]);
        x++;
      }
    }
    if (x !== 9) throw new Error(`FEN 第 ${y + 1} 行不是 9 格`);
  }
  const turn = parts[1] === 'b' ? BLACK : RED;
  return { board, turn };
}

export function toFen(board, turn = RED) {
  const rows = [];
  for (let y = 0; y < 10; y++) {
    let row = '';
    let empty = 0;
    for (let x = 0; x < 9; x++) {
      const p = board[y * 9 + x];
      if (!p) {
        empty++;
        continue;
      }
      if (empty) {
        row += empty;
        empty = 0;
      }
      const letter = TYPE_TO_LETTER[typeOf(p)];
      row += sideOf(p) === RED ? letter.toUpperCase() : letter;
    }
    if (empty) row += empty;
    rows.push(row);
  }
  return rows.join('/') + (turn === BLACK ? ' b' : ' w');
}

/* --------------------------- 攻击与将军 --------------------------- */

/**
 * sq 是否被 bySide 的任意棋子攻击。
 * 将帅照面也算攻击，所以放在将/帅上的将军检测能同时覆盖对脸。
 */
export function isSquareAttacked(board, sq, bySide) {
  const x = sq % 9;
  const y = (sq / 9) | 0;
  const rook = makePiece(bySide, R);
  const cannon = makePiece(bySide, C);
  const king = makePiece(bySide, K);
  const horse = makePiece(bySide, N);
  const pawn = makePiece(bySide, P);
  const elephant = makePiece(bySide, B);
  const advisor = makePiece(bySide, A);

  // 直线：第一个子是车或相邻的将，或同列的将（照面）；第二个子是炮。
  for (const [dx, dy] of ORTHO) {
    let screens = 0;
    for (let i = 1; i < 10; i++) {
      const nx = x + dx * i;
      const ny = y + dy * i;
      if (!onBoard(nx, ny)) break;
      const p = board[ny * 9 + nx];
      if (!p) continue;
      if (sideOf(p) === bySide) {
        const t = typeOf(p);
        if (screens === 0) {
          if (t === R) return true;
          if (p === king && (i === 1 || dx === 0)) return true;
        } else if (screens === 1 && t === C) {
          return true;
        }
      }
      screens++;
      if (screens >= 2) break;
    }
  }

  // 马：从目标格反查八个马位，马腿按攻击者到目标的走向算。
  for (const [dx, dy] of HORSE) {
    const ax = x + dx;
    const ay = y + dy;
    if (!onBoard(ax, ay)) continue;
    if (board[ay * 9 + ax] !== horse) continue;
    const legX = Math.abs(dx) === 2 ? ax - dx / 2 : ax;
    const legY = Math.abs(dy) === 2 ? ay - dy / 2 : ay;
    if (board[legY * 9 + legX] === 0) return true;
  }

  // 兵/卒：正前方一格，或过河后左右一格。
  const fromY = y + (bySide === RED ? 1 : -1);
  if (fromY >= 0 && fromY < 10 && board[fromY * 9 + x] === pawn) return true;
  const crossed = bySide === RED ? y <= 4 : y >= 5;
  if (crossed) {
    if (x > 0 && board[y * 9 + x - 1] === pawn) return true;
    if (x < 8 && board[y * 9 + x + 1] === pawn) return true;
  }

  // 象/相：田字，象眼不能堵；士/仕：九宫内斜一格。
  for (const [dx, dy] of DIAG2) {
    const ax = x + dx;
    const ay = y + dy;
    if (!onBoard(ax, ay) || board[ay * 9 + ax] !== elephant) continue;
    if (board[(ay - dy / 2) * 9 + ax - dx / 2] === 0) return true;
  }
  for (const [dx, dy] of DIAG1) {
    const ax = x + dx;
    const ay = y + dy;
    if (onBoard(ax, ay) && board[ay * 9 + ax] === advisor) return true;
  }

  return false;
}

/** 找到某一方的帅/将；找不到返回 -1 */
export function findKing(board, side) {
  const k = makePiece(side, K);
  for (let i = 0; i < 90; i++) if (board[i] === k) return i;
  return -1;
}

export function isInCheck(board, side) {
  const sq = findKing(board, side);
  if (sq < 0) return true;
  return isSquareAttacked(board, sq, 1 - side);
}

/* ------------------------------ 走法 ------------------------------ */

/** 不考虑自家是否被将军的走法（王会被对方将帅照面吃掉的伪走法也会生成，后面再筛） */
export function generatePseudoMoves(board, from) {
  const p = board[from];
  if (!p) return [];
  const side = sideOf(p);
  const type = typeOf(p);
  const x = from % 9;
  const y = (from / 9) | 0;
  const out = [];

  const push = (nx, ny) => {
    if (!onBoard(nx, ny)) return false;
    const to = ny * 9 + nx;
    const q = board[to];
    if (q && sideOf(q) === side) return false;
    out.push({ from, to });
    return !q;
  };

  if (type === K) {
    for (const [dx, dy] of ORTHO) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 3 && nx <= 5 && (side === RED ? ny >= 7 && ny <= 9 : ny >= 0 && ny <= 2)) push(nx, ny);
    }
    return out;
  }
  if (type === A) {
    for (const [dx, dy] of DIAG1) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 3 && nx <= 5 && (side === RED ? ny >= 7 && ny <= 9 : ny >= 0 && ny <= 2)) push(nx, ny);
    }
    return out;
  }
  if (type === B) {
    for (const [dx, dy] of DIAG2) {
      const nx = x + dx;
      const ny = y + dy;
      if (!onBoard(nx, ny)) continue;
      if (side === RED ? ny < 5 : ny > 4) continue;
      if (board[(y + dy / 2) * 9 + x + dx / 2] !== 0) continue;
      push(nx, ny);
    }
    return out;
  }
  if (type === N) {
    for (const [dx, dy] of HORSE) {
      const nx = x + dx;
      const ny = y + dy;
      if (!onBoard(nx, ny)) continue;
      const legX = Math.abs(dx) === 2 ? x + dx / 2 : x;
      const legY = Math.abs(dy) === 2 ? y + dy / 2 : y;
      if (board[legY * 9 + legX] !== 0) continue;
      push(nx, ny);
    }
    return out;
  }
  if (type === R) {
    for (const [dx, dy] of ORTHO) {
      for (let step = 1; step < 10; step++) {
        const nx = x + dx * step;
        const ny = y + dy * step;
        if (!onBoard(nx, ny)) break;
        if (!push(nx, ny)) break;
      }
    }
    return out;
  }
  if (type === C) {
    for (const [dx, dy] of ORTHO) {
      let screened = false;
      for (let step = 1; step < 10; step++) {
        const nx = x + dx * step;
        const ny = y + dy * step;
        if (!onBoard(nx, ny)) break;
        const to = ny * 9 + nx;
        const q = board[to];
        if (!screened) {
          if (!q) out.push({ from, to });
          else screened = true;
        } else if (q) {
          if (sideOf(q) !== side) out.push({ from, to });
          break;
        }
      }
    }
    return out;
  }
  if (type === P) {
    const ny = y + (side === RED ? -1 : 1);
    push(x, ny);
    const crossed = side === RED ? y <= 4 : y >= 5;
    if (crossed) {
      push(x - 1, y);
      push(x + 1, y);
    }
    return out;
  }
  return out;
}

/** 全部合法走法（走完自家帅/将不在被将状态）。会临时改动 board，但一定恢复。 */
export function generateLegalMoves(board, side) {
  const out = [];
  for (let from = 0; from < 90; from++) {
    const p = board[from];
    if (!p || sideOf(p) !== side) continue;
    const pseudo = generatePseudoMoves(board, from);
    for (const m of pseudo) {
      const captured = board[m.to];
      board[m.to] = p;
      board[from] = 0;
      const ok = !isInCheck(board, side);
      board[from] = p;
      board[m.to] = captured;
      if (ok) out.push(m);
    }
  }
  return out;
}

/** 返回新棋盘，不改入参 */
export function makeMove(board, move) {
  const next = board.slice();
  next[move.to] = next[move.from];
  next[move.from] = 0;
  return next;
}

/* ------------------------------ 记谱 ------------------------------ */

export function pieceName(piece) {
  return (sideOf(piece) === RED ? RED_NAMES : BLACK_NAMES)[typeOf(piece)];
}

export function pieceChar(piece) {
  if (!piece) return '';
  const letter = TYPE_TO_LETTER[typeOf(piece)];
  return sideOf(piece) === RED ? letter.toUpperCase() : letter;
}

/**
 * 中文纵线记谱：炮二平五、马8进7、前车进一。
 * 红方用汉字数字、从右往左数；黑方用阿拉伯数字、也从各自右边数。
 */
export function toChineseNotation(board, move, side = null) {
  const { from, to } = move;
  const piece = board[from];
  if (!piece) return '';
  const s = side ?? sideOf(piece);
  const type = typeOf(piece);
  const fx = from % 9;
  const fy = (from / 9) | 0;
  const tx = to % 9;
  const ty = (to / 9) | 0;
  const num = s === RED ? RED_DIGITS : BLACK_DIGITS;
  const names = s === RED ? RED_NAMES : BLACK_NAMES;
  const fileOf = (x) => (s === RED ? 9 - x : x + 1);

  // 同一条纵线上有同种棋子：前/后（或中）区分，否则写出发纵线。
  const origins = [];
  for (let y = 0; y < 10; y++) if (board[y * 9 + fx] === piece) origins.push(y * 9 + fx);
  let prefix;
  if (origins.length > 1) {
    // 红方向前是 y 减小，黑方向前是 y 增大；排在前面的在前。
    origins.sort((a, b) => (s === RED ? a - b : b - a));
    const k = origins.indexOf(from);
    const n = origins.length;
    if (k === 0) prefix = '前';
    else if (k === n - 1) prefix = '后';
    else prefix = n === 3 ? '中' : num[k + 1];
  } else {
    prefix = '';
  }
  // 没有同线同子时：棋子名 + 出发纵线；有同线同子时：前/后 + 棋子名。
  const head = prefix ? prefix + names[type] : names[type] + num[fileOf(fx)];

  const dy = ty - fy;
  if (dy === 0) {
    return head + '平' + num[fileOf(tx)];
  }
  const forward = s === RED ? dy < 0 : dy > 0;
  const action = forward ? '进' : '退';
  const target = type === N || type === B || type === A ? num[fileOf(tx)] : num[Math.abs(dy)];
  return head + action + target;
}

/** 把着法列表排成棋谱文本（每行一个回合）。 */
export function formatMoveLines(moves) {
  const lines = [];
  for (let i = 0; i < moves.length; i += 2) {
    lines.push(`${i / 2 + 1}. ${moves[i].notation}${moves[i + 1] ? '  ' + moves[i + 1].notation : ''}`);
  }
  return lines.join('\n');
}

/* ------------------------------ 结果 ------------------------------ */

export const REASON_LABELS = {
  checkmate: '将死',
  stalemate: '困毙',
  resign: '认输',
  timeout: '超时',
  'draw-agreed': '协议和棋',
  'sixty-move': '60 回合无吃子',
  repetition: '重复局面',
  'perpetual-check': '长将判负',
  'perpetual-chase': '长捉判负',
};

export function describeResult(result) {
  if (!result) return '';
  const why = REASON_LABELS[result.reason] || result.reason || '';
  if (result.winner === 'draw') return `和棋 · ${why}`;
  if (result.winner === RED || result.winner === BLACK) {
    return `${result.winner === RED ? '红方' : '黑方'}胜 · ${why}`;
  }
  return why;
}

export function positionKey(board, turn) {
  let s = String.fromCharCode(turn + 48);
  for (let i = 0; i < 90; i++) s += String.fromCharCode(board[i] + 65);
  return s;
}

export function createGame() {
  const board = initialBoard();
  return {
    board,
    turn: RED,
    moves: [],
    halfmove: 0,
    keys: [positionKey(board, RED)],
    result: null,
  };
}

/**
 * 重复局面裁决。
 * keys[i] 是第 i 手之后的局面；三现后取最近一个循环里双方各自的着法：
 *   全是将军 → 长将；全是将军或捉无根子 → 长捉（优先判长将）。
 *   只有一方这样 → 该方判负；双方都这样 → 和棋；都不是 → 和棋。
 */
function adjudicateRepetition(finalBoard, moves, keys) {
  const key = keys[keys.length - 1];
  const occurrences = [];
  for (let i = 0; i < keys.length; i++) if (keys[i] === key) occurrences.push(i);
  if (occurrences.length < 3) return null;

  const prev = occurrences[occurrences.length - 2];
  const cur = occurrences[occurrences.length - 1];
  const n = moves.length;
  const start = Math.max(0, cur - (cur - prev));
  const end = cur; // moves[start..end-1] 是这个循环

  // 还原循环里每一手之后的棋盘（只需循环内的）。
  const afterBoards = new Array(n + 1);
  const board = finalBoard.slice();
  afterBoards[n] = board.slice();
  for (let i = n - 1; i >= start; i--) {
    const m = moves[i];
    board[m.from] = m.piece;
    board[m.to] = m.captured;
    afterBoards[i] = board.slice();
  }

  const flags = { [RED]: { checks: 0, chases: 0, moves: 0 }, [BLACK]: { checks: 0, chases: 0, moves: 0 } };
  for (let i = start; i < end; i++) {
    const m = moves[i];
    const mover = sideOf(m.piece);
    const f = flags[mover];
    f.moves++;
    if (m.check) {
      f.checks++;
      continue;
    }
    const after = afterBoards[i];
    const movedType = typeOf(m.piece);
    let chased = false;
    for (const threat of generatePseudoMoves(after, m.to)) {
      const target = after[threat.to];
      if (!target) continue;
      const ts = sideOf(target);
      if (ts === mover) continue; // 自己人，不可能
      if (typeOf(target) === K) continue; // 将军已经单独判了
      // 只统计被移动的这枚棋子对无根子的威胁。
      if (!isSquareAttacked(after, threat.to, ts)) {
        chased = true;
        break;
      }
    }
    if (chased) f.chases++;
    // 如果这步既不是将也不是捉，就只是闲着。
    if (!chased) f.moves += 1000; // 标记：这一步不是将也不是捉
  }

  const checking = {};
  const chasing = {};
  for (const s of [RED, BLACK]) {
    const f = flags[s];
    checking[s] = f.checks === f.moves && f.moves > 0;
    chasing[s] = !checking[s] && f.checks + f.chases === f.moves && f.chases > 0;
  }
  if (checking[RED] || checking[BLACK]) {
    if (checking[RED] && checking[BLACK]) return { winner: 'draw', reason: 'repetition' };
    const loser = checking[RED] ? RED : BLACK;
    return { winner: 1 - loser, reason: 'perpetual-check' };
  }
  if (chasing[RED] || chasing[BLACK]) {
    if (chasing[RED] && chasing[BLACK]) return { winner: 'draw', reason: 'repetition' };
    const loser = chasing[RED] ? RED : BLACK;
    return { winner: 1 - loser, reason: 'perpetual-chase' };
  }
  return { winner: 'draw', reason: 'repetition' };
}

/**
 * 走一步。返回 { ok: true, state } 或 { ok: false, error }。
 * state 不可变：返回的是新对象。
 */
export function applyMove(state, move) {
  if (state.result) return { ok: false, error: '这局已经结束了' };
  const from = Number(move?.from);
  const to = Number(move?.to);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from > 89 || to < 0 || to > 89 || from === to) {
    return { ok: false, error: '走法格式不对' };
  }
  const piece = state.board[from];
  if (!piece) return { ok: false, error: '起点没有棋子' };
  if (sideOf(piece) !== state.turn) return { ok:false, error: state.turn === RED ? '现在轮到红方' : '现在轮到黑方' };

  const legal = generateLegalMoves(state.board, state.turn);
  if (!legal.some((m) => m.from === from && m.to === to)) return { ok: false, error: '这步不合法' };

  const notation = toChineseNotation(state.board, { from, to }, state.turn);
  const captured = state.board[to];
  const board = makeMove(state.board, { from, to });
  const turn = 1 - state.turn;
  const check = isInCheck(board, turn);
  const entry = { from, to, piece, captured, check, notation };
  const moves = [...state.moves, entry];
  const halfmove = captured ? 0 : state.halfmove + 1;
  const keys = [...state.keys, positionKey(board, turn)];
  let result = null;

  if (generateLegalMoves(board, turn).length === 0) {
    result = { winner: state.turn, reason: check ? 'checkmate' : 'stalemate' };
  } else if (halfmove >= FULLMOVE_DRAW_PLIES) {
    result = { winner: 'draw', reason: 'sixty-move' };
  } else {
    result = adjudicateRepetition(board, moves, keys);
  }

  return {
    ok: true,
    state: { board, turn, moves, halfmove, keys, result },
  };
}

/**
 * 从着法列表重放到第 entries.length 手之后的局面。
 * 悔棋用：从初始局面重新应用保留下来的着法，结果、半回合计数、重复局面键都一致。
 */
export function rebuildState(entries) {
  let state = createGame();
  for (const e of entries || []) {
    const r = applyMove(state, { from: e.from, to: e.to });
    if (!r.ok) throw new Error(r.error);
    state = r.state;
  }
  return state;
}

/** 去掉内部用的重复局面键，给联机广播/落盘用（客户端不需要 keys）。 */
export function publicGame(state) {
  if (!state) return null;
  return {
    board: state.board,
    turn: state.turn,
    moves: state.moves,
    halfmove: state.halfmove,
    result: state.result || null,
  };
}
