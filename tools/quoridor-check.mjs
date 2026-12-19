/**
 * 步步为营逻辑自检：纯 Node 跑，不开浏览器。
 * 用法：node tools/quoridor-check.mjs
 */
import {
  N,
  createState,
  legalMoves,
  apply,
  applyChecked,
  sameAction,
  pathDistance,
  wallConflicts,
  distFor,
} from '../src/games/quoridor/logic.js';
import { chooseMove, DIFFICULTY } from '../src/games/quoridor/ai.js';

let pass = 0;
let fail = 0;
function check(name, cond, extra = '') {
  if (cond) {
    pass++;
    console.log(`  ok  ${name}`);
  } else {
    fail++;
    console.log(`FAIL  ${name} ${extra}`);
  }
}

console.log('开局');
const s0 = createState();
check('开局轮到玩家 0', s0.turn === 0);
check('开局每人 10 面墙', s0.players.every((p) => p.walls === 10));
check('开局 P1 在 8,4', s0.players[0].r === 8 && s0.players[0].c === 4);
check('开局 P2 在 0,4', s0.players[1].r === 0 && s0.players[1].c === 4);
check('开局 P1 只有 3 个走法（上/左/右，没有下）', legalMoves(s0, 0).filter((m) => m.t === 'm').length === 3, JSON.stringify(legalMoves(s0, 0).filter((m) => m.t === 'm')));
check('开局有墙可放', legalMoves(s0, 0).some((m) => m.t === 'w'));
check('开局 P1 到顶要 8 步', distFor(s0, 0) === 8, String(distFor(s0, 0)));
check('开局 P2 到底要 8 步', distFor(s0, 1) === 8, String(distFor(s0, 1)));

console.log('走子与跳子');
const m1 = applyChecked(s0, 0, { t: 'm', r: 7, c: 4 });
check('合法走子被接受', !!m1 && m1.players[0].r === 7 && m1.turn === 1);
check('非法走子被拒（跨两格）', applyChecked(s0, 0, { t: 'm', r: 6, c: 4 }) === null);
check('不是自己的回合被拒', applyChecked(s0, 1, { t: 'm', r: 1, c: 4 }) === null);

let s = createState();
s.players[0] = { r: 5, c: 4, walls: 10 };
s.players[1] = { r: 4, c: 4, walls: 10 };
s.turn = 0;
check('对面有子可以跳过去', legalMoves(s, 0).some((m) => m.t === 'm' && m.r === 3 && m.c === 4));

s.walls.push({ r: 3, c: 4, o: 'h' });
check('跳子后方有墙则不能直跳', !legalMoves(s, 0).some((m) => m.t === 'm' && m.r === 3 && m.c === 4));
check('跳子后方有墙可斜跳', legalMoves(s, 0).some((m) => m.t === 'm' && m.r === 4 && (m.c === 3 || m.c === 5)));

console.log('墙的几何');
check('同向重叠冲突', wallConflicts([{ r: 4, c: 3, o: 'h' }], 4, 4, 'h'));
check('同向相邻不冲突', !wallConflicts([{ r: 4, c: 3, o: 'h' }], 4, 5, 'h'));
check('十字交叉冲突（横后竖）', wallConflicts([{ r: 4, c: 3, o: 'h' }], 4, 3, 'v'));
check('十字交叉冲突（竖后横）', wallConflicts([{ r: 4, c: 3, o: 'v' }], 4, 3, 'h'));
check('不相交的横竖墙不冲突', !wallConflicts([{ r: 4, c: 3, o: 'h' }], 6, 3, 'v'));
check('横竖墙端点对角相接不冲突（右下）', !wallConflicts([{ r: 4, c: 3, o: 'h' }], 3, 4, 'v'));
check('横竖墙端点对角相接不冲突（左上）', !wallConflicts([{ r: 4, c: 3, o: 'v' }], 5, 2, 'h'));
check('横竖墙端点相接成 T 形不冲突（竖墙贴上侧）', !wallConflicts([{ r: 4, c: 3, o: 'h' }], 3, 3, 'v'));
check('横竖墙端点相接成 T 形不冲突（竖墙贴下侧）', !wallConflicts([{ r: 4, c: 3, o: 'h' }], 5, 3, 'v'));
check('横竖墙端点相接成 T 形不冲突（横墙贴左端）', !wallConflicts([{ r: 4, c: 3, o: 'v' }], 4, 2, 'h'));
check('横竖墙端点相接成 T 形不冲突（横墙贴右端）', !wallConflicts([{ r: 4, c: 3, o: 'v' }], 4, 4, 'h'));

let corner = createState();
corner.walls.push({ r: 4, c: 3, o: 'h' });
corner.turn = 0;
const cornerMoves = legalMoves(corner, 0);
check('对角贴墙的竖墙是合法着法', cornerMoves.some((m) => m.t === 'w' && m.o === 'v' && m.r === 3 && m.c === 4));
const afterCorner = applyChecked(corner, 0, { t: 'w', r: 3, c: 4, o: 'v' });
check('对角贴墙的竖墙可实际落子', !!afterCorner && afterCorner.walls.length === 2);

console.log('墙挡路');
let w = createState();
w.walls.push({ r: 7, c: 4, o: 'h' });
check('横墙挡住 (8,4)→(7,4)', pathDistance(w.walls, 8, 4, 0) > 8, String(pathDistance(w.walls, 8, 4, 0)));
check('横墙让 P1 多绕一步', pathDistance(w.walls, 8, 4, 0) === 9, String(pathDistance(w.walls, 8, 4, 0)));

console.log('封路保护');
let sealed = createState();
sealed.players[0] = { r: 0, c: 0, walls: 10 };
sealed.players[1] = { r: 8, c: 8, walls: 10 };
sealed.turn = 0;
// 把 P2 围死：左边框 + 三面墙
sealed.walls.push(
  { r: 7, c: 7, o: 'h' },
  { r: 7, c: 6, o: 'h' },
  { r: 7, c: 7, o: 'v' }
);
check('完全封死对手的墙不被允许', !legalMoves(sealed, 0).some((mm) => mm.t === 'w' && mm.r === 7 && mm.c === 7 && mm.o === 'h'), JSON.stringify(legalMoves(sealed, 0).filter((mm) => mm.t === 'w')));

console.log('胜负');
let win = createState();
win.players[0] = { r: 1, c: 4, walls: 10 };
win.turn = 0;
const winNext = apply(win, 0, { t: 'm', r: 0, c: 4 });
check('到达对方底线即获胜', winNext.winner === 0, JSON.stringify(winNext.winner));
check('胜局没有后续合法动作', legalMoves(winNext, 0).length === 0);

console.log('AI');
for (const level of Object.keys(DIFFICULTY)) {
  const st = createState();
  st.turn = 1;
  const t0 = Date.now();
  const mv = chooseMove(st, 1, level);
  const dt = Date.now() - t0;
  const ok = mv && legalMoves(st, 1).some((m) => sameAction(m, mv));
  check(`AI ${level} 选出合法着法（${dt}ms）`, ok, JSON.stringify(mv));
  check(`AI ${level} 在时限内返回`, dt <= DIFFICULTY[level].timeMs + 400, `${dt}ms`);
}
// AI 必须会赢：P1 走到 1,4，轮到 P1，应直接冲到 0,4
let aiWin = createState();
aiWin.players[0] = { r: 1, c: 4, walls: 10 };
aiWin.turn = 0;
const aiWinMove = chooseMove(aiWin, 0, 'normal');
// P2 占着 0,4，所以 AI 赢在斜跳到 0,3/0,5；只要到得了第 0 行就算识别成功
check('AI 能识别直接获胜', aiWinMove && aiWinMove.t === 'm' && aiWinMove.r === 0, JSON.stringify(aiWinMove));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
