/**
 * 磁带 TAPE · 关卡可解性验证（循环磁带版）
 *
 * 跑法：node tools/tape-check.mjs
 *
 * 每关做三件事：
 *   1. 无磁带能不能过（必须过不去，否则关卡有漏洞）
 *   2. 时间 BFS 搜一套「哪几盘磁带 + 最后一盘怎么走」的解
 *   3. 用 sim.js 实跑确认状态是 win，两套代码互相对照
 */
import {
  buildLevel, simulate, settle, loopCellAt, DIR, key,
} from '../src/games/tape/sim.js';
import { LEVELS } from '../src/games/tape/levels.js';

function bfsPath(level, from, to) {
  const q = [[[from[0], from[1]], []]];
  const seen = new Set([key(...from)]);
  while (q.length) {
    const [[x, y], path] = q.shift();
    if (x === to[0] && y === to[1]) return path;
    for (const [dx, dy] of Object.values(DIR)) {
      const nx = x + dx, ny = y + dy, k = key(nx, ny);
      if (level.wallSet.has(k) || seen.has(k)) continue;
      seen.add(k);
      q.push([[nx, ny], [...path, [nx, ny]]]);
    }
  }
  return null;
}

/** 候选磁带：到各板的最短路 + 末尾等待 0..3 拍（形成不同周期的循环信号） */
function ghostCandidates(level) {
  const out = [];
  for (const p of level.plates || []) {
    const path = bfsPath(level, [level.spawn.x, level.spawn.y], [p.x, p.y]);
    if (!path) continue;
    for (let w = 0; w <= 3; w++) {
      const cells = [[level.spawn.x, level.spawn.y], ...path];
      for (let i = 0; i < w; i++) cells.push([p.x, p.y]);
      out.push(cells);
    }
  }
  return out;
}

/** 时间 BFS：幽灵按 loopCellAt 循环，找活人到出口的格子路径 */
function solveLive(level, ghosts, maxBeats = 90) {
  const start = [level.spawn.x, level.spawn.y];
  const seen = new Set([key(...start) + '@0']);
  const q = [{ x: start[0], y: start[1], t: 0, path: [start] }];
  const ghostsAt = (t) => ghosts.map((cells) => {
    const c = loopCellAt(cells, t);
    return { x: c[0], y: c[1], alive: true };
  });
  while (q.length) {
    const cur = q.shift();
    if (cur.x === level.exit.x && cur.y === level.exit.y) return cur.path;
    if (cur.t >= maxBeats) continue;
    const st = settle(level, [...ghostsAt(cur.t), { x: cur.x, y: cur.y, alive: true }]);
    for (const ch of ['U', 'D', 'L', 'R', '.']) {
      const [dx, dy] = DIR[ch];
      const tx = cur.x + dx, ty = cur.y + dy, k = key(tx, ty);
      if (level.wallSet.has(k)) continue;
      const door = level.doorAt.get(k);
      if (door && !st.openDoors.has(door.id)) continue;
      const st2 = settle(level, [...ghostsAt(cur.t + 1), { x: tx, y: ty, alive: true }]);
      const beam = level.beamAt.get(k);
      if (beam && st2.activeBeams.has(beam.id)) continue;
      const nt = cur.t + 1;
      const s = key(tx, ty) + '@' + nt;
      if (seen.has(s)) continue;
      seen.add(s);
      q.push({ x: tx, y: ty, t: nt, path: [...cur.path, [tx, ty]] });
    }
  }
  return null;
}

function subsets(arr, maxN) {
  const out = [];
  for (let n = 1; n <= maxN; n++) {
    const rec = (start, cur) => {
      if (cur.length === n) { out.push(cur.slice()); return; }
      for (let i = start; i < arr.length; i++) { cur.push(arr[i]); rec(i + 1, cur); cur.pop(); }
    };
    rec(0, []);
  }
  return out;
}

let bad = 0;
for (const def of LEVELS) {
  const level = buildLevel(def);
  // 断言 1：无磁带不能过
  if (solveLive(level, [])) {
    console.log(`✗ ${def.id} ${def.name}：无磁带就能通关，关卡有漏洞`);
    bad++;
    continue;
  }
  // 搜方案
  const cands = ghostCandidates(level);
  const combos = subsets(cands, Math.min(def.maxTapes || 3, 3));
  let found = null;
  for (const ghosts of combos) {
    const live = solveLive(level, ghosts);
    if (!live) continue;
    const r = simulate(level, ghosts, live);
    if (r.status === 'win') { found = { ghosts, live }; break; }
  }
  if (!found) {
    console.log(`✗ ${def.id} ${def.name}：搜不到解（候选 ${cands.length} 种）`);
    bad++;
    continue;
  }
  const periods = found.ghosts.map((g) => (g.length - 1) * 2);
  console.log(
    `✓ ${def.id} ${def.name}：${found.ghosts.length} 盘（周期 ${periods.join('/')} 拍），` +
    `最后一盘 ${found.live.length - 1} 步 → WIN`
  );
}
if (bad) { console.log(`\n${bad} 关失败`); process.exit(1); }
console.log('\n十关全部：无磁带不可过 + 有解 + 实跑 WIN');
