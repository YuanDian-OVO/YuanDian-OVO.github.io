/**
 * 磁带 TAPE · 规则引擎
 *
 * 纯函数，不碰 DOM，node 里直接跑（tools/tape-check.mjs 用它逐关验证可解）。
 *
 * 一句话：你录一段自己的走位，它就成了另一个你。录完之后它开始重放，
 * 重放的那个你替你踩着压力板、替你开着门。你要一盘一盘往外叠，
 * 让最后一盘走到出口。
 *
 * 五条硬规则：
 *   1. 时间是共用的。走一拍，所有时间线一起往前走一拍。
 *   2. 磁带存的是走过的格子，不是按键。走完最后一格就停在那儿不动，
 *      所以它会一直压着脚下那块板。
 *   3. 录像不是实体。它穿门而过，也不怕激光——门和激光只拦正在录的你。
 *      这条定死了，好处是每一盘的轨迹只由它自己的录音决定。
 *   4. 门关着就过不去，激光亮着就站不住。你的每一拍都得按这两条走。
 *   5. 压力板只要有人站着就算压住。两个人踩同一块也只算一块。
 */

export const DIR = {
  U: [0, -1],
  D: [0, 1],
  L: [-1, 0],
  R: [1, 0],
  '.': [0, 0],
};

export const key = (x, y) => x + ',' + y;

/** 把关卡定义摊平成查表结构；四边边界墙自动补齐，不用手写 */
export function buildLevel(def) {
  const { w, h } = def;
  const wallSet = new Set();
  for (let x = 0; x < w; x++) {
    wallSet.add(key(x, 0));
    wallSet.add(key(x, h - 1));
  }
  for (let y = 0; y < h; y++) {
    wallSet.add(key(0, y));
    wallSet.add(key(w - 1, y));
  }
  for (const [x, y] of def.walls || []) wallSet.add(key(x, y));

  const plateAt = new Map();
  for (const p of def.plates || []) plateAt.set(key(p.x, p.y), p.id);

  const doors = (def.doors || []).map((d, i) => ({
    id: 'd' + i,
    need: d.need.slice(),
    cells: d.cells.map(([x, y]) => key(x, y)),
  }));
  const doorAt = new Map();
  for (const d of doors) for (const c of d.cells) doorAt.set(c, d);

  const beams = (def.beams || []).map((b, i) => ({
    id: 'b' + i,
    need: b.need.slice(),
    cells: b.cells.map(([x, y]) => key(x, y)),
  }));
  const beamAt = new Map();
  for (const b of beams) for (const c of b.cells) beamAt.set(c, b);

  return {
    ...def,
    spawn: { x: def.spawn[0], y: def.spawn[1] },
    exit: { x: def.exit[0], y: def.exit[1] },
    wallSet,
    plateAt,
    doors,
    doorAt,
    beams,
    beamAt,
  };
}

/** 某一批实体站在哪，门和激光就成什么样 */
export function settle(level, bodies) {
  const pressed = new Set();
  for (const b of bodies) {
    if (!b.alive) continue;
    const id = level.plateAt.get(key(b.x, b.y));
    if (id) pressed.add(id);
  }
  const openDoors = new Set();
  for (const d of level.doors) {
    if (d.need.length && d.need.every((n) => pressed.has(n))) openDoors.add(d.id);
  }
  const activeBeams = new Set();
  for (const b of level.beams) {
    if (!b.need.every((n) => pressed.has(n))) activeBeams.add(b.id);
  }
  return { pressed, openDoors, activeBeams };
}

/** 磁带在第 t 拍站在哪：走完自己的格子就停在最后一格 */
export function cellAt(cells, t) {
  if (!cells || !cells.length) return null;
  return cells[Math.min(t, cells.length - 1)];
}

/**
 * 跑一整局。
 *
 * tapes     已录好的磁带，每条是格子序列 [[x,y], ...]，第一个必须是出生点
 * liveCells 正在录的这盘，同样是格子序列（已经走过的那段）
 *
 * 返回 { frames, status }：
 *  - frames[t] 是第 t 拍结束时的画面，frames[0] 是什么都还没动的时候
 *  - status ∈ 'running' | 'win' | 'dead'
 */
export function simulate(level, tapes, liveCells) {
  const ghostTapes = (tapes || []).map((cells) => cells || []);
  const live = liveCells && liveCells.length ? liveCells : [[level.spawn.x, level.spawn.y]];

  const start = (cells) => cellAt(cells, 0) || [level.spawn.x, level.spawn.y];
  const bodies = ghostTapes.map((cells, i) => {
    const c = start(cells);
    return { i, ghost: true, cells, x: c[0], y: c[1], alive: true };
  });
  const sc = start(live);
  const liveBody = { i: ghostTapes.length, ghost: false, cells: live, x: sc[0], y: sc[1], alive: true };
  bodies.push(liveBody);

  const frames = [];
  let status = 'running';

  const snap = (st) =>
    frames.push({
      bodies: bodies.map((b) => ({ i: b.i, x: b.x, y: b.y, alive: b.alive, ghost: b.ghost })),
      pressed: [...st.pressed],
      openDoors: [...st.openDoors],
      activeBeams: [...st.activeBeams],
    });

  let state = settle(level, bodies);
  snap(state);

  const ghostBeats = ghostTapes.reduce((m, c) => Math.max(m, c.length - 1), 0);
  const beats = Math.max(ghostBeats, live.length - 1);

  for (let t = 0; t < beats; t++) {
    // 1. 幽灵按自己的录像挪一格
    for (const b of bodies) {
      if (!b.ghost) continue;
      const next = cellAt(b.cells, t + 1);
      if (!next) continue;
      b.x = next[0];
      b.y = next[1];
    }

    // 2. 活人挪一格：门关着就原地罚站（那一拍他还在原地，板还压着）
    if (liveBody.alive) {
      const next = cellAt(liveBody.cells, t + 1);
      if (next && (next[0] !== liveBody.x || next[1] !== liveBody.y)) {
        const k = key(next[0], next[1]);
        const door = level.doorAt.get(k);
        if (!level.wallSet.has(k) && !(door && !state.openDoors.has(door.id))) {
          liveBody.x = next[0];
          liveBody.y = next[1];
        }
      }
    }

    // 3. 结算。激光只烧正在录的你，录像当它不存在
    state = settle(level, bodies);
    if (liveBody.alive) {
      const beam = level.beamAt.get(key(liveBody.x, liveBody.y));
      if (beam && state.activeBeams.has(beam.id)) {
        liveBody.alive = false;
        status = 'dead';
      }
    }
    state = settle(level, bodies);

    snap(state);
    if (status === 'dead') break;
    if (liveBody.x === level.exit.x && liveBody.y === level.exit.y) {
      status = 'win';
      break;
    }
  }

  return { frames, status, last: frames[frames.length - 1] };
}

/** 按键串 → 格子序列（撞墙/撞门就原地留一格，保证每拍一格）
 *  openDoors 可选：(t, x, y) => Set，用来判断这一拍门开没开 */
export function keysToCells(level, keys, openDoors = null) {
  const cells = [[level.spawn.x, level.spawn.y]];
  let x = level.spawn.x;
  let y = level.spawn.y;
  let t = 0;
  for (const ch of keys) {
    const [dx, dy] = DIR[ch] || [0, 0];
    const nx = x + dx;
    const ny = y + dy;
    const k = key(nx, ny);
    const door = level.doorAt.get(k);
    const shut = door && !(openDoors && openDoors(t, x, y).has(door.id));
    if (!level.wallSet.has(k) && !shut) {
      x = nx;
      y = ny;
    }
    cells.push([x, y]);
    t++;
  }
  return cells;
}

/** 只带墙时的最短步数（给「这关至少几步」用） */
export function walkDistance(level, from, to) {
  const start = key(from[0], from[1]);
  const goal = key(to[0], to[1]);
  if (start === goal) return 0;
  const seen = new Set([start]);
  let frontier = [from];
  let d = 0;
  while (frontier.length) {
    const next = [];
    d++;
    for (const [x, y] of frontier) {
      for (const ch of Object.keys(DIR)) {
        const [dx, dy] = DIR[ch];
        const nx = x + dx;
        const ny = y + dy;
        const k = key(nx, ny);
        if (level.wallSet.has(k) || seen.has(k)) continue;
        if (k === goal) return d;
        seen.add(k);
        next.push([nx, ny]);
      }
    }
    frontier = next;
  }
  return Infinity;
}
