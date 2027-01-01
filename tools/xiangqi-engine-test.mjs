// 中国象棋规则引擎测试：node tools/xiangqi-engine-test.mjs
import assert from 'node:assert/strict';
import {
  RED, BLACK, K, A, B, N, R, C, P,
  initialBoard, parseFen, toFen, generateLegalMoves, generatePseudoMoves,
  isInCheck, applyMove, createGame, makePiece, toChineseNotation,
  describeResult, REASON_LABELS, positionKey,
} from '../src/games/xiangqi/engine.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
  } catch (err) {
    console.error('FAILED: ' + name);
    throw err;
  }
}

function perft(board, side, depth) {
  const moves = generateLegalMoves(board, side);
  if (depth === 1) return moves.length;
  let total = 0;
  for (const m of moves) {
    const next = board.slice();
    next[m.to] = next[m.from];
    next[m.from] = 0;
    total += perft(next, 1 - side, depth - 1);
  }
  return total;
}

const INIT_FEN = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w';

test('initial board 32 pieces, FEN round trip', () => {
  const board = initialBoard();
  assert.equal(board.filter(Boolean).length, 32);
  assert.equal(toFen(board), INIT_FEN);
  assert.equal(parseFen(toFen(board)).board.join(','), board.join(','));
});

test('initial position has 44 legal moves, board restored after generation', () => {
  const board = initialBoard();
  assert.equal(generateLegalMoves(board, RED).length, 44);
  assert.equal(generateLegalMoves(board, BLACK).length, 44);
  assert.equal(perft(board, RED, 2), 1920);
  assert.equal(toFen(board), INIT_FEN);
});

test('perft 3 = 79666 (known xiangqi perft baseline)', () => {
  assert.equal(perft(initialBoard(), RED, 3), 79666);
});

test('horse leg blocked, elephant eye blocked, pawn never moves backwards', () => {
  const board = initialBoard();
  // Red horse b9: (2,9) elephant blocks the horse leg for the right-side jumps.
  const horseMoves = generatePseudoMoves(board, 9 * 9 + 1).map((m) => m.to).sort((a, b) => a - b);
  assert.deepEqual(horseMoves, [7 * 9 + 0, 7 * 9 + 2]);
  // Red elephant c9 -> a7 and e7 only.
  const elephant = generatePseudoMoves(board, 9 * 9 + 2).map((m) => m.to).sort((a, b) => a - b);
  assert.deepEqual(elephant, [7 * 9 + 0, 7 * 9 + 4]);
  const p = board.slice();
  p[5 * 9 + 4] = makePiece(BLACK, P);
  p[6 * 9 + 4] = 0;
  const pawnMoves = generatePseudoMoves(p, 5 * 9 + 4).map((m) => m.to);
  assert.ok(pawnMoves.includes(6 * 9 + 4));
  assert.ok(!pawnMoves.includes(4 * 9 + 4));
});

test('cannon captures only over exactly one screen', () => {
  const board = new Array(90).fill(0);
  board[9 * 9 + 4] = makePiece(RED, K);
  board[0 * 9 + 4] = makePiece(BLACK, K);
  board[5 * 9 + 7] = makePiece(RED, C);
  board[5 * 9 + 2] = makePiece(BLACK, P); // target
  board[5 * 9 + 5] = makePiece(BLACK, P); // screen
  const moves = generatePseudoMoves(board, 5 * 9 + 7).map((m) => m.to);
  assert.ok(moves.includes(5 * 9 + 2));
  assert.ok(!moves.includes(5 * 9 + 3));
  assert.ok(!moves.includes(5 * 9 + 5));
});

test('facing kings count as check in both directions; a blocker resolves it', () => {
  const board = new Array(90).fill(0);
  board[9 * 9 + 4] = makePiece(RED, K);
  board[0 * 9 + 4] = makePiece(BLACK, K);
  assert.equal(isInCheck(board, RED), true);
  assert.equal(isInCheck(board, BLACK), true);
  board[5 * 9 + 4] = makePiece(RED, P);
  assert.equal(isInCheck(board, RED), false);
  assert.equal(isInCheck(board, BLACK), false);
});

test('checkmate: R3k4/4R4/9/9/9/9/9/9/9/4K4 b has black in check with no moves', () => {
  const { board, turn } = parseFen('R3k4/4R4/9/9/9/9/9/9/9/4K4 b');
  assert.equal(turn, BLACK);
  assert.equal(isInCheck(board, BLACK), true);
  assert.equal(generateLegalMoves(board, BLACK).length, 0);
});

test('stalemate (no legal move, not in check): 4k4/3R5/5R3/9/9/9/9/9/9/3K5 b', () => {
  const { board } = parseFen('4k4/3R5/5R3/9/9/9/9/9/9/3K5 b');
  assert.equal(isInCheck(board, BLACK), false);
  assert.equal(generateLegalMoves(board, BLACK).length, 0);
});

test('mate in one is detected after the move', () => {
  // Red rook a1 -> e1 is mate: pawn e2 defends the rook; rooks on d2/f2 cover d0/f0.
  const start = parseFen('4k4/R8/3RPR3/9/9/9/9/9/9/4K4 w');
  const s = { board: start.board, turn: RED, moves: [], halfmove: 0, keys: ['a'], result: null };
  const r = applyMove(s, { from: 1 * 9 + 0, to: 1 * 9 + 4 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.state.result, { winner: RED, reason: 'checkmate' });
  assert.equal(r.state.moves[0].notation, '车九平五');
  assert.equal(describeResult(r.state.result), '红方胜 · 将死');
  assert.equal(applyMove(r.state, { from: 1 * 9 + 4, to: 0 * 9 + 4 }).ok, false);
});

test('pinned piece may not expose own king (facing generals)', () => {
  const { board } = parseFen('4k4/4r4/9/9/9/4R4/9/9/9/4K4 w');
  const legal = generateLegalMoves(board, RED).filter((m) => m.from === 5 * 9 + 4);
  assert.ok(legal.length > 0);
  assert.ok(legal.every((m) => m.to % 9 === 4));
  assert.equal(isInCheck(board, RED), false);
});

test('Chinese notation examples', () => {
  const board = initialBoard();
  assert.equal(toChineseNotation(board, { from: 7 * 9 + 7, to: 7 * 9 + 4 }, RED), '炮二平五');
  assert.equal(toChineseNotation(board, { from: 9 * 9 + 7, to: 7 * 9 + 6 }, RED), '马二进三');
  assert.equal(toChineseNotation(board, { from: 0 * 9 + 7, to: 2 * 9 + 6 }, BLACK), '马8进7');
  assert.equal(toChineseNotation(board, { from: 3 * 9 + 6, to: 4 * 9 + 6 }, BLACK), '卒7进1');
  const b2 = new Array(90).fill(0);
  b2[9 * 9 + 4] = makePiece(RED, K);
  b2[0 * 9 + 5] = makePiece(BLACK, K);
  b2[8 * 9 + 2] = makePiece(RED, R);
  b2[3 * 9 + 2] = makePiece(RED, R);
  assert.equal(toChineseNotation(b2, { from: 3 * 9 + 2, to: 3 * 9 + 3 }, RED), '前车平六');
  assert.equal(toChineseNotation(b2, { from: 8 * 9 + 2, to: 8 * 9 + 3 }, RED), '后车平六');
});

test('opening moves advance state; illegal moves rejected with reason', () => {
  let r = applyMove(createGame(), { from: 7 * 9 + 7, to: 7 * 9 + 4 });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.state.moves[0].notation, '炮二平五');
  assert.equal(r.state.turn, BLACK);
  r = applyMove(r.state, { from: 0 * 9 + 7, to: 2 * 9 + 6 });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.state.moves[1].notation, '马8进7');
  assert.equal(applyMove(r.state, { from: 0 * 9 + 0, to: 1 * 9 + 0 }).ok, false);
  assert.equal(applyMove(r.state, { from: 9 * 9 + 7, to: 8 * 9 + 9 }).ok, false);
  assert.equal(applyMove(r.state, { from: 0, to: 0 }).ok, false);
});

test('sixty-move draw after 120 halfmoves without capture', () => {
  const setup = new Array(90).fill(0);
  setup[9 * 9 + 4] = makePiece(RED, K);
  setup[0 * 9 + 4] = makePiece(BLACK, K);
  setup[7 * 9 + 0] = makePiece(RED, R);
  setup[2 * 9 + 8] = makePiece(BLACK, R);
  setup[4 * 9 + 4] = makePiece(RED, P);
  let s = { board: setup, turn: RED, moves: [], halfmove: 117, keys: ['start'], result: null };
  const r1 = applyMove(s, { from: 7 * 9 + 0, to: 7 * 9 + 1 });
  assert.equal(r1.ok, true, r1.error);
  assert.equal(r1.state.result, null);
  const r2 = applyMove(r1.state, { from: 2 * 9 + 8, to: 2 * 9 + 7 });
  assert.equal(r2.ok, true, r2.error);
  assert.equal(r2.state.halfmove, 119);
  const r3 = applyMove(r2.state, { from: 7 * 9 + 1, to: 7 * 9 + 0 });
  assert.equal(r3.ok, true, r3.error);
  assert.deepEqual(r3.state.result, { winner: 'draw', reason: 'sixty-move' });
});

test('threefold repetition of idle moves is a draw', () => {
  // Red rook a7 <-> a8, black rook i3 <-> i2, red pawn e5 blocks the kings' file.
  const setup = new Array(90).fill(0);
  setup[9 * 9 + 4] = makePiece(RED, K);
  setup[0 * 9 + 4] = makePiece(BLACK, K);
  setup[7 * 9 + 0] = makePiece(RED, R);
  setup[2 * 9 + 8] = makePiece(BLACK, R);
  setup[4 * 9 + 4] = makePiece(RED, P);
  // The starting position counts as the first occurrence, so it must carry a real key.
  let s = { board: setup, turn: RED, moves: [], halfmove: 0, keys: [positionKey(setup, RED)], result: null };
  const waltz = [
    [7 * 9 + 0, 6 * 9 + 0], [2 * 9 + 8, 3 * 9 + 8],
    [6 * 9 + 0, 7 * 9 + 0], [3 * 9 + 8, 2 * 9 + 8],
  ];
  // Two full cycles: the starting position appears three times after the 8th ply.
  for (let round = 0; round < 2; round++) {
    for (const [from, to] of waltz) {
      const r = applyMove(s, { from, to });
      assert.equal(r.ok, true, r.error);
      s = r.state;
      if (round === 0) assert.equal(s.result, null);
    }
  }
  assert.deepEqual(s.result, { winner: 'draw', reason: 'repetition' });
  assert.equal(REASON_LABELS.repetition, '重复局面');
});

console.log(`OK: ${passed} rule tests passed`);
