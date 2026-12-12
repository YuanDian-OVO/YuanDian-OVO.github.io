/**
 * 磁带 TAPE · 关卡可解性验证
 *
 * 跑法：node tools/tape-check.mjs
 *
 * 每关写死「先录哪几盘磁带」（按键串），再用 BFS 搜最后一盘怎么走。
 * 搜完用 sim.js 实跑一遍确认状态是 win，两套代码互相对照。
 * 关卡数据一改，答案自动重算。
 */
import {
  buildLevel,
  simulate,
  keysToCells,
  cellAt,
  settle,
  key,
  DIR,
} from '../src/games/tape/sim.js';
import { LEVELS } from '../src/games/tape/levels.js';

/**
 * 给定幽灵磁带，BFS 搜活人的最短按键串。
 * 规则与 sim.js 一致：幽灵穿门、幽灵不怕激光，活人两样都怕。
 */
function solveLive(level, ghostKeyList, maxBeats = 30) {
  const ghosts = ghostKeyList.map((keys) => keysToCells(level, keys));

  const ghostsAt = (t) => {
    const out = [];
    for (const cells of ghosts) {
      const c = cellAt(cells, t);
      if (c) out.push(c);
    }
    return out;
  };

  const stateAt = (t, pos) => {
    const bodies = ghostsAt(t).map(([x, y]) => ({ x, y, alive: true }));
    bodies.push({ x: pos[0], y: pos[1], alive: true });
    return settle(level, bodies);
  };

  const start = [level.spawn.x, level.spawn.y];
  const seen = new Set([key(start[0], start[1]) + '@0']);
  const q = [{ x: start[0], y: start[1], t: 0, path: '' }];

  while (q.length) {
    const cur = q.shift();
    if (cur.x === level.exit.x && cur.y === level.exit.y) return cur.path;
    if (cur.t >= maxBeats) continue;

    const st = stateAt(cur.t, [cur.x, cur.y]);

    for (const ch of ['U', 'D', 'L', 'R', '.']) {
      const [dx, dy] = DIR[ch];
      const tx = cur.x + dx;
      const ty = cur.y + dy;
      const k = key(tx, ty);
      if (level.wallSet.has(k)) continue;
      const door = level.doorAt.get(k);
      if (door && !st.openDoors.has(door.id)) continue;
      const beam = level.beamAt.get(k);
      if (beam && st.activeBeams.has(beam.id)) continue;

      const nt = cur.t + 1;
      const s = key(tx, ty) + '@' + nt;
      if (seen.has(s)) continue;
      seen.add(s);
      const path = cur.path + ch;
      if (tx === level.exit.x && ty === level.exit.y) return path;
      q.push({ x: tx, y: ty, t: nt, path });
    }
  }
  return null;
}

/** 每一关前面那几盘磁带（按键串），最后一盘交给 solver */
const PLANS = {
  slot: ['UU'],
  beam: ['UU'],
  pair: ['UUR', 'UUU'],
  window: ['UURRU'],
  triple: ['UU', 'DD'],
  detour: ['UUUURUU'],
  twowindow: ['UUR', 'DDR'],
  cross: ['UR', 'DR'],
  four: ['UURR', 'UURRRR', 'DDD'],
  final: ['UURR', 'UURRRR'],
};

let bad = 0;
for (const def of LEVELS) {
  const level = buildLevel(def);
  const plan = PLANS[def.id];
  if (!plan) {
    console.log(`?  ${def.id}  ${def.name}：没有方案`);
    bad++;
    continue;
  }
  const keys = solveLive(level, plan);
  if (!keys) {
    console.log(`✗  ${def.id}  ${def.name}：搜不到解法`);
    bad++;
    continue;
  }
  const ghosts = plan.map((k) => keysToCells(level, k));
  const live = keysToCells(level, keys, (t, x, y) => {
    const bodies = ghosts.map((cells) => {
      const c = cellAt(cells, t);
      return { x: c[0], y: c[1], alive: true };
    });
    return settle(level, bodies).openDoors;
  });
  const r = simulate(level, ghosts, live);
  const ok = r.status === 'win';
  if (!ok) bad++;
  console.log(
    `${ok ? '✓' : '✗'}  ${def.id}  ${def.name}：${plan.length + 1} 盘，` +
      `最后一盘 ${keys.length} 步 ${JSON.stringify(keys)} → ${r.status}`
  );
}

console.log(bad ? `\n${bad} 关有问题` : '\n十关全部有解');
process.exit(bad ? 1 : 0);
