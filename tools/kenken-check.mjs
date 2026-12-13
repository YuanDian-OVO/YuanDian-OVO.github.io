// KenKen 出题器自检：唯一解率、答案合法、笼判定、性能
import { makePuzzle, countSolutions, checkCage, makeLatinSquare } from '../src/games/kenken/generator.js';

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ok  ' + msg); }
  else { fail++; console.log('FAIL  ' + msg); }
}
function mulberry(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

console.log('拉丁方');
for (const n of [4, 5, 6]) {
  const sq = makeLatinSquare(n, mulberry(n));
  let good = true;
  for (let r = 0; r < n; r++) {
    const seen = new Set(sq[r]);
    if (seen.size !== n || [...seen].some((v) => v < 1 || v > n)) good = false;
  }
  for (let c = 0; c < n; c++) {
    const seen = new Set(sq.map((row) => row[c]));
    if (seen.size !== n) good = false;
  }
  ok(good, `${n}×${n} 每行每列都是 1..${n}`);
}

console.log('笼判定');
ok(checkCage([2, 3], '+', 5), '+ 笼判定');
ok(checkCage([2, 3], '×', 6), '× 笼判定');
ok(checkCage([5, 2], '-', 3), '- 笼顺序无关');
ok(checkCage([2, 6], '÷', 3), '÷ 笼顺序无关');
ok(checkCage([3, 3], '-', 0), '-0  cage 判定本身正确（但出题器不会生成它）');
ok(!checkCage([2, 5], '÷', 2.5), '÷ 必须整除');
ok(checkCage([4], '=', 4), '单格笼');

console.log('出题：唯一解率与耗时');
for (const n of [4, 5, 6]) {
  let uniq = 0;
  const T0 = Date.now();
  const N = 12;
  for (let i = 0; i < N; i++) {
    const p = makePuzzle(n, mulberry(n * 1000 + i), 24);
    // 答案本身必须满足所有笼
    let sat = true;
    for (const cage of p.cages) {
      const vals = cage.cells.map((idx) => p.solution[idx]);
      if (!checkCage(vals, cage.op, cage.target)) sat = false;
    }
    ok(sat, `${n}×${n} #${i} 给定答案满足所有笼`);
    const sols = countSolutions(p, 2);
    if (sols === 1) uniq++;
  }
  const ms = Date.now() - T0;
  console.log(`  ${n}×${n} 唯一解 ${uniq}/${N}，总耗时 ${ms}ms（均 ${(ms / N).toFixed(1)}ms）`);
  ok(uniq >= N * 0.6, `${n}×${n} 唯一解率 ≥60%`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
