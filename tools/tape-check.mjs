/**
 * 磁带 TAPE · 关卡可解性验证（循环磁带版）
 *
 * 跑法：node tools/tape-check.mjs
 *
 * 每关做三件事：
 *   1. 无磁带能不能过（必须过不去，否则关卡有漏洞）
 *   2. 时间 BFS 搜一套「哪几盘磁带 + 最后一盘怎么走」的解
 *      —— 关键：每盘磁带都必须是活人真实录得出来的（门/激光按真实规则拦人），
 *         不能像旧版那样直接穿门生成幽灵轨迹
 *   3. 用 sim.js 实跑确认状态是 win，两套代码互相对照
 */
import {
  buildLevel, simulate, settle, loopCellAt, DIR, key,
} from '../src/games/tape/sim.js';
import { LEVELS } from '../src/games/tape/levels.js';

const ghostsAt = (t, ghosts) => ghosts.map((cells) => {
  const c = loopCellAt(cells, t);
  return { x: c[0], y: c[1], alive: true };
});

/** 这串格子能不能由活人真实录出来（每一拍实际落点 == 记录的格子） */
function recordable(level, ghosts, cells) {
  const r = simulate(level, ghosts, cells);
  if (r.status !== 'running') return false;
  for (let t = 0; t < cells.length; t++) {
    const b = r.frames[t].bodies.find((x) => !x.ghost);
    if (!b || b.x !== cells[t][0] || b.y !== cells[t][1]) return false;
  }
  return true;
}

/** 磁带同一格最多连录 2 拍（最多等 1 拍）；第 3 次起拒绝，堵死站桩压板 */
const MAX_RUN = 2;

function runLength(cells) {
  let run = 1;
  for (let i = 1; i < cells.length; i++) {
    if (cells[i][0] === cells[i - 1][0] && cells[i][1] === cells[i - 1][1]) run++;
    else run = 1;
  }
  return run;
}

/** 活人在 ghosts 存在时走到 target 的格子路径（门/激光按真实规则，等待受上限约束） */
function bfsTo(level, ghosts, target, maxBeats = 120) {
  const start = [level.spawn.x, level.spawn.y];
  const q = [{ x: start[0], y: start[1], t: 0, run: 1, path: [start] }];
  const seen = new Set([key(...start) + '@0@1']);
  while (q.length) {
    const cur = q.shift();
    if (cur.x === target[0] && cur.y === target[1]) return cur.path;
    if (cur.t >= maxBeats) continue;
    const st = settle(level, [...ghostsAt(cur.t, ghosts), { x: cur.x, y: cur.y, alive: true }]);
    for (const ch of ['U', 'D', 'L', 'R', '.']) {
      const [dx, dy] = DIR[ch];
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      const k = key(nx, ny);
      if (level.wallSet.has(k)) continue;
      const door = level.doorAt.get(k);
      if (door && !st.openDoors.has(door.id)) continue;
      const st2 = settle(level, [...ghostsAt(cur.t + 1, ghosts), { x: nx, y: ny, alive: true }]);
      const beam = level.beamAt.get(k);
      if (beam && st2.activeBeams.has(beam.id)) continue;
      const run = k === key(cur.x, cur.y) ? cur.run + 1 : 1;
      if (run > MAX_RUN) continue;
      const nt = cur.t + 1;
      const sk = k + '@' + nt + '@' + run;
      if (seen.has(sk)) continue;
      seen.add(sk);
      q.push({ x: nx, y: ny, t: nt, run, path: [...cur.path, [nx, ny]] });
    }
  }
  return null;
}

function solve(level, maxSealed) {
  const plates = level.plates || [];
  function dfs(ghosts, depth) {
    if (ghosts.length <= maxSealed) {
      const live = bfsTo(level, ghosts, [level.exit.x, level.exit.y]);
      if (live) {
        const r = simulate(level, ghosts, live);
        if (r.status === 'win') return { ghosts, live };
      }
    }
    if (depth >= maxSealed) return null;
    for (const p of plates) {
      const path = bfsTo(level, ghosts, [p.x, p.y]);
      if (!path) continue;
      for (let w = 0; w <= 1; w++) {
        const cells = [...path, ...Array(w).fill([p.x, p.y])];
        if (cells.length < 2 || runLength(cells) > MAX_RUN) continue;
        if (!recordable(level, ghosts, cells)) continue;
        const r = dfs([...ghosts, cells], depth + 1);
        if (r) return r;
      }
    }
    return null;
  }
  return dfs([], 0);
}

let bad = 0;
for (const def of LEVELS) {
  const level = buildLevel(def);
  const maxSealed = (def.maxTapes || 5) - 1;

  // 断言 1：无磁带不能过
  const noTape = bfsTo(level, [], [level.exit.x, level.exit.y]);
  if (noTape && simulate(level, [], noTape).status === 'win') {
    console.log(`✗ ${def.id} ${def.name}：无磁带就能通关，关卡有漏洞`);
    bad++;
    continue;
  }

  const res = solve(level, maxSealed);
  if (!res) {
    console.log(`✗ ${def.id} ${def.name}：按真实录制规则无解（上限 ${maxSealed} 盘）`);
    bad++;
    continue;
  }

  // 断言 2：解里每盘磁带都能真实录出来，最后一盘真能赢
  let ok = true;
  for (const cells of res.ghosts) {
    if (!recordable(level, res.ghosts.slice(0, res.ghosts.indexOf(cells)), cells)) ok = false;
  }
  if (!ok || simulate(level, res.ghosts, res.live).status !== 'win') {
    console.log(`✗ ${def.id} ${def.name}：找到的解无法真实复现`);
    bad++;
    continue;
  }

  const periods = res.ghosts.map((g) => (g.length - 1) * 2);
  console.log(
    `✓ ${def.id} ${def.name}：${res.ghosts.length} 盘（周期 ${periods.join('/')} 拍），` +
    `最后一盘 ${res.live.length - 1} 步 → WIN`
  );
}
if (bad) {
  console.log(`\n${bad} 关失败`);
  process.exit(1);
}
console.log('\n十关全部：无磁带不可过 + 每盘可真实录制 + 有解 + 实跑 WIN');
