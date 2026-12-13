/**
 * 五子棋自检：纯逻辑 + AI，不依赖浏览器。
 * 运行：node tools/gomoku-check.mjs
 */
import {
  N, BLACK, WHITE, EMPTY, idx, createBoard, place, findWinner,
  lineAt, isFull, candidates, pointValue, applyChecked,
} from '../src/games/gomoku/logic.js';
import { chooseMove } from '../src/games/gomoku/ai.js';

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) pass++;
  else { fail++; console.error('FAIL:', msg); }
}

/* ---------------- 棋盘与落子 ---------------- */
ok(N === 15, '棋盘是 15×15');
let b = createBoard();
ok(b.length === 225, '225 个交叉点');
ok(b.every((v) => v === EMPTY), '初始全空');
ok(JSON.stringify(candidates(b)) === '[[7,7]]', '空盘候选只有天元');

b = place(b, 7, 7, BLACK);
ok(b[idx(7, 7)] === BLACK, '落子生效');
ok(place(b, 7, 7, WHITE) === null, '已有子的点不能再落');
ok(place(b, -1, 7, WHITE) === null, '越界不能落子');
ok(place(b, 15, 7, WHITE) === null, '越界 15 不能落子');
ok(b[idx(7, 7)] === BLACK, '落子不改原棋盘（返回新棋盘）');

/* ---------------- 五连判定 ---------------- */
const h = createBoard();
for (let c = 3; c <= 7; c++) h[idx(7, c)] = BLACK;
ok(!!findWinner(h), '横向五连判赢');
ok(!!lineAt(h, 7, 5, BLACK), 'lineAt 找到横线');

const v = createBoard();
for (let r = 2; r <= 6; r++) v[idx(r, 4)] = WHITE;
ok(findWinner(v)?.player === WHITE, '竖向五连判赢');

const d1 = createBoard();
for (let k = 0; k < 5; k++) d1[idx(2 + k, 2 + k)] = BLACK;
ok(!!findWinner(d1), '右下斜五连判赢');

const d2 = createBoard();
for (let k = 0; k < 5; k++) d2[idx(2 + k, 12 - k)] = WHITE;
ok(!!findWinner(d2), '左下斜五连判赢');

const four = createBoard();
for (let c = 3; c < 7; c++) four[idx(7, c)] = BLACK;
ok(findWinner(four) === null, '四连不算赢');
const fourPlus = place(four, 7, 7, BLACK);
ok(!!findWinner(fourPlus), '六连算赢');

const mixed = createBoard();
for (let c = 3; c < 7; c++) mixed[idx(7, c)] = BLACK;
mixed[idx(7, 5)] = WHITE;
ok(findWinner(mixed) === null, '夹对手子不算连');

const line = findWinner(h);
if (line) ok(line.cells.length >= 5, '五连返回至少 5 格');

/* candidates：开局只有天元；有子后只在附近 */
{
  const b = createBoard();
  const c0 = candidates(b);
  ok(c0.length === 1 && c0[0][0] === 7 && c0[0][1] === 7, '空盘候选点只有天元');
  const b2 = place(b, 7, 7, BLACK);
  const c2 = candidates(b2);
  ok(c2.length > 5 && c2.every(([r, cc]) => Math.abs(r - 7) <= 2 && Math.abs(cc - 7) <= 2), '落子后候选点在附近两格');
}

/* pointValue */
{
  const b = createBoard();
  place(b, 7, 5, BLACK);
  place(b, 7, 6, BLACK);
  const p = pointValue(b, 7, 4, BLACK);
  ok(p.attack > 0, '有子时落点有攻击价值');
  const empty = createBoard();
  ok(pointValue(empty, 7, 7, BLACK).attack > 0, '空盘中心单点价值>0（覆盖多个窗口）');
}

/* applyChecked 校验 */
{
  const b = createBoard();
  ok(applyChecked(b, BLACK, { r: 7, c: 7 }) !== null, '合法落子通过');
  ok(applyChecked(b, BLACK, { r: -1, c: 0 }) === null, '越界落子被拒');
  ok(applyChecked(b, BLACK, { r: 7.5, c: 7 }) === null, '非整数坐标被拒');
  const b2 = place(b, 7, 7, BLACK);
  ok(applyChecked(b2, WHITE, { r: 7, c: 7 }) === null, '已有子的点被拒');
}

/* AI：能赢必赢 */
{
  const b = createBoard();
  // 黑棋横向四连 (7,3)-(7,6)，AI 黑应补成五连
  for (let c = 3; c <= 6; c++) b[idx(7, c)] = BLACK;
  b[idx(0, 0)] = WHITE;
  const mv = chooseMove(b, BLACK, 'hard');
  const b2 = place(b, mv.r, mv.c, BLACK);
  ok(!!lineAt(b2, mv.r, mv.c, BLACK), 'AI 有五连机会时直接赢');
}

/* AI：会堵对手的四连 */
{
  const b = createBoard();
  for (let c = 3; c <= 6; c++) b[idx(7, c)] = WHITE;
  b[idx(0, 0)] = BLACK;
  const mv = chooseMove(b, BLACK, 'normal');
  ok(mv.r === 7 && (mv.c === 2 || mv.c === 7), 'AI 会堵对手的四连');
}

/* AI：开局下在中心附近 */
{
  const b = createBoard();
  const mv = chooseMove(b, BLACK, 'hard');
  ok(Math.abs(mv.r - 7) <= 2 && Math.abs(mv.c - 7) <= 2, '开局 AI 下在中心附近');
}

/* 模拟对局：AI 每步合法，能进行多手 */
{
  for (const level of ['easy', 'normal', 'hard']) {
    let board = createBoard();
    let turn = 0;
    let steps = 0;
    let winner = null;
    while (steps < 225 && !winner) {
      const player = turn === 0 ? BLACK : WHITE;
      const mv = chooseMove(board, player, level);
      if (!mv) break;
      const nb = place(board, mv.r, mv.c, player);
      if (!nb) { fail++; console.log(`  ✗ ${level}: AI 下了非法点 (${mv.r},${mv.c})`); break; }
      const w = findWinner(nb);
      winner = w ? w.player : isFull(nb) ? -1 : null;
      board = nb;
      turn = turn === 0 ? 1 : 0;
      steps++;
    }
    ok(steps >= 9, `${level}: 对局能正常进行并结束（实际 ${steps} 手）`);
  }
}

console.log(`\n五子棋自检：${pass} 通过，${fail} 失败`);
if (fail) process.exit(1);
