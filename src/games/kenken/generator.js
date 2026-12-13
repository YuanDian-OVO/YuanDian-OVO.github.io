/**
 * KenKen 出题器
 *
 * 思路：
 *   1. 先随机生成一个合法的拉丁方（每行每列 1..n 各一次）——这就是答案。
 *   2. 把格子切成若干「笼」：从随机格子出发，向上下左右随机生长到 1~4 格。
 *   3. 按答案算出每个笼的目标数和运算符（−÷ 只给两格笼，且要求整除/不相等）。
 *   4. 用回溯求解器数解，只保留唯一解的题面；数解带节点上限，避免卡住主线程。
 *
 * 所有随机都走传入的 rng()，方便自检时复现。
 */

const OPS = ['+', '-', '×', '÷'];

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 用「行置换 × 列置换 × 数字置换」打乱一个基础拉丁方 */
export function makeLatinSquare(n, rng) {
  const base = Array.from({ length: n }, (_, r) =>
    Array.from({ length: n }, (_, c) => (r + c) % n + 1)
  );
  const rows = shuffle(Array.from({ length: n }, (_, i) => i), rng);
  const cols = shuffle(Array.from({ length: n }, (_, i) => i), rng);
  const syms = shuffle(Array.from({ length: n }, (_, i) => i + 1), rng);
  return rows.map((r) => cols.map((c) => syms[base[r][c] - 1]));
}

function neighbors(i, n) {
  const r = Math.floor(i / n), c = i % n, out = [];
  if (r > 0) out.push(i - n);
  if (r < n - 1) out.push(i + n);
  if (c > 0) out.push(i - 1);
  if (c < n - 1) out.push(i + 1);
  return out;
}

/** 把 n*n 个格子切成笼；返回 [{cells:[idx...]}] */
function buildCages(solution, n, rng, maxSize) {
  const owner = Array(n * n).fill(-1);
  const cages = [];
  const order = shuffle(Array.from({ length: n * n }, (_, i) => i), rng);

  for (const start of order) {
    if (owner[start] !== -1) continue;
    const id = cages.length;
    const targetSize = 1 + Math.floor(rng() * maxSize); // 1..maxSize
    const cells = [start];
    owner[start] = id;
    while (cells.length < targetSize) {
      const frontier = [];
      for (const cell of cells) {
        for (const nb of neighbors(cell, n)) {
          if (owner[nb] === -1) frontier.push(nb);
        }
      }
      if (!frontier.length) break;
      const pick = frontier[Math.floor(rng() * frontier.length)];
      owner[pick] = id;
      cells.push(pick);
    }
    cages.push({ cells });
  }
  return cages;
}

/** 用一个笼的答案算出所有可行的 (op, target) */
function candidatesFor(values) {
  const out = [];
  const sum = values.reduce((a, b) => a + b, 0);
  const product = values.reduce((a, b) => a * b, 1);
  out.push({ op: '+', target: sum });
  out.push({ op: '×', target: product });
  if (values.length === 2) {
    const [a, b] = values;
    if (a !== b) out.push({ op: '-', target: Math.abs(a - b) });
    const hi = Math.max(a, b), lo = Math.min(a, b);
    if (hi % lo === 0 && hi !== lo) out.push({ op: '÷', target: hi / lo });
  }
  return out;
}

/** 避免整盘都是 ×6 这种大数、或者全是 +2 这种一眼题 */
function pickCandidate(cands, rng) {
  if (cands.length === 1 && cands[0].op === '=') return cands[0];
  const weighted = [];
  for (const c of cands) {
    let w = 1;
    if (c.op === '×') w = c.target > 24 ? 1 : 3;
    if (c.op === '+') w = 3;
    if (c.op === '-' || c.op === '÷') w = 2;
    for (let i = 0; i < w; i++) weighted.push(c);
  }
  return weighted[Math.floor(rng() * weighted.length)];
}

/** 笼判定：−÷ 只看两格、顺序无关；不完整时返回 null（还没分出对错） */
export function cageState(values, op, target) {
  if (values.length === 0 || values.every((v) => !v)) return null;
  const full = values.every((v) => v > 0);
  if (op === '=') return full ? values.length === 1 && values[0] === target : null;
  if (op === '+') {
    const sum = values.reduce((a, b) => a + (b || 0), 0);
    if (full) return sum === target;
    const left = values.filter((v) => !v).length;
    return sum <= target && sum + left <= target && sum + left * target >= target ? null : false;
  }
  if (op === '×') {
    const prod = values.reduce((a, b) => a * (b || 1), 1);
    if (full) return prod === target;
    return target % prod === 0 ? null : false;
  }
  if (op === '-') {
    if (values.length !== 2) return false;
    if (!full) return null;
    return Math.abs(values[0] - values[1]) === target;
  }
  if (op === '÷') {
    if (values.length !== 2) return false;
    if (!full) return null;
    const hi = Math.max(values[0], values[1]), lo = Math.min(values[0], values[1]);
    return lo !== 0 && hi % lo === 0 && hi / lo === target;
  }
  return false;
}

/** 完整判定（给 UI 用） */
export function checkCage(values, op, target) {
  return cageState(values, op, target) === true;
}

/**
 * 数解：返回找到的解的个数（最多 cap 个）。
 * MRV（候选最少的格子优先）+ 行/列/笼剪枝，节点上限防止卡死。
 */
export function countSolutions(puzzle, cap = 2, budget = 400000) {
  const { n, cages } = puzzle;
  const size = n * n;
  const cellCage = Array(size).fill(-1);
  cages.forEach((cage, id) => cage.cells.forEach((i) => { cellCage[i] = id; }));

  const values = Array(size).fill(0);
  const rowUsed = Array(n).fill(0);
  const colUsed = Array(n).fill(0);
  let found = 0, nodes = 0, aborted = false;

  function candidates(i) {
    const r = Math.floor(i / n), c = i % n, cage = cages[cellCage[i]];
    const out = [];
    for (let v = 1; v <= n; v++) {
      const bit = 1 << v;
      if (rowUsed[r] & bit || colUsed[c] & bit) continue;
      const partial = cage.cells.map((j) => (j === i ? v : values[j]));
      if (cageState(partial, cage.op, cage.target) === false) continue;
      out.push(v);
    }
    return out;
  }

  function solve() {
    if (found >= cap || aborted) return;
    if (++nodes > budget) { aborted = true; return; }
    let best = -1, bestCands = null;
    for (let i = 0; i < size; i++) {
      if (values[i]) continue;
      const cands = candidates(i);
      if (!cands.length) return;
      if (!bestCands || cands.length < bestCands.length) {
        best = i; bestCands = cands;
        if (cands.length === 1) break;
      }
    }
    if (best === -1) { found++; return; }
    const r = Math.floor(best / n), c = best % n;
    for (const v of bestCands) {
      const bit = 1 << v;
      values[best] = v;
      rowUsed[r] |= bit; colUsed[c] |= bit;
      solve();
      rowUsed[r] &= ~bit; colUsed[c] &= ~bit;
      values[best] = 0;
      if (found >= cap || aborted) return;
    }
  }

  solve();
  return found;
}

function makePuzzleOnce(n, rng) {
  const solution = makeLatinSquare(n, rng);
  const maxSize = n <= 4 ? 3 : 4;
  const rawCages = buildCages(solution, n, rng, maxSize);
  const cages = rawCages.map(({ cells }) => {
    const vals = cells.map((i) => solution[Math.floor(i / n)][i % n]);
    const chosen = vals.length === 1
      ? { op: '=', target: vals[0] }
      : pickCandidate(candidatesFor(vals), rng);
    return { cells, op: chosen.op, target: chosen.target };
  });
  return { n, cages, solution: solution.flat() };
}

/**
 * 生成一道唯一解的题。size: 4|5|6
 * 最多尝试 attempts 次；若始终不唯一，退回最后一次（仍可玩，只是可能多解）。
 */
export function makePuzzle(size, rng = Math.random, attempts = 24) {
  let last;
  for (let i = 0; i < attempts; i++) {
    const p = makePuzzleOnce(size, rng);
    last = p;
    if (countSolutions(p, 2) === 1) return p;
  }
  return last;
}

export const DIFFICULTIES = [
  { key: 'easy', size: 4, name: '轻松', note: '4×4 · 笼子较小' },
  { key: 'normal', size: 5, name: '进阶', note: '5×5 · 笼子更大' },
  { key: 'hard', size: 6, name: '挑战', note: '6×6 · 真正的推理' },
];
