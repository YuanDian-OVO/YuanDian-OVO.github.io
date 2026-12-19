import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GeneralsEngine,
  TILE,
  PLAYER_COLORS,
  CITY_MIN_ARMY,
  CITY_MAX_ARMY,
  START_ARMY_GENERAL,
  mapSizeFor,
  cleanName,
} from './engine.js';

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeGame(n = 2, seed = 7) {
  const e = new GeneralsEngine({ rng: seeded(seed) });
  e.createHost('host', '房主');
  for (let i = 1; i < n; i++) e.addPlayer(`g${i}`, `队友${i}`);
  const r = e.startRound();
  assert.equal(r.ok, true, r.error);
  return e;
}

/** 一个 5×5 的无山平地沙盘，便于精确断言战斗。 */
function sandbox(n = 2) {
  const e = makeGame(n, 3);
  e.w = 5;
  e.h = 5;
  e.grid = Array.from({ length: 25 }, () => ({
    owner: null,
    army: 0,
    city: false,
    general: false,
    mountain: false,
  }));
  for (const p of e.players.values()) {
    p.alive = !p.spectator;
    p.moveQueue = [];
    p.kills = 0;
  }
  const host = e.players.get('host');
  host.alive = true;
  Object.assign(e.grid[0], { owner: 'host', army: START_ARMY_GENERAL, general: true });
  e.order.forEach((pid, i) => {
    const p = e.players.get(pid);
    p.alive = true;
    p.spectator = false;
    if (i > 0) Object.assign(e.grid[24 - i * 2], { owner: pid, army: START_ARMY_GENERAL, general: true });
  });
  e.updateStats();
  return e;
}

test('mapSizeFor follows the original tiers', () => {
  assert.deepEqual(mapSizeFor(2), { w: 30, h: 16 });
  assert.deepEqual(mapSizeFor(4), { w: 36, h: 19 });
  assert.deepEqual(mapSizeFor(6), { w: 42, h: 22 });
  assert.deepEqual(mapSizeFor(8), { w: 48, h: 25 });
});

test('maps for 2–8 players are fair, connected, and city-rich enough', () => {
  for (let n = 2; n <= 8; n++) {
    for (let seed = 1; seed <= 10; seed++) {
      const e = makeGame(n, seed * 101 + n);
      assert.equal(e.phase, 'playing');
      const { w, h } = mapSizeFor(n);
      assert.equal(e.grid.length, w * h);
      assert.equal(e.w, w);
      assert.equal(e.h, h);

      const positions = new Map();
      for (let i = 0; i < e.grid.length; i++) {
        const c = e.grid[i];
        assert.equal(Number.isInteger(c.army), true);
        if (c.general) {
          assert.equal(c.owner != null, true);
          assert.equal(c.city, false);
          assert.equal(c.mountain, false);
          assert.equal(positions.has(c.owner), false);
          assert.equal(c.army, START_ARMY_GENERAL);
          positions.set(c.owner, i);
        }
        if (c.city && !c.general) {
          assert.ok(c.army >= CITY_MIN_ARMY && c.army <= CITY_MAX_ARMY);
          assert.ok(c.owner == null || e.players.has(c.owner));
        }
        if (c.mountain) assert.equal(c.owner, null);
      }
      assert.equal(positions.size, n);
      assert.equal(e.order.length, n);

      // 每一座主城都在同一片可通行区域里。
      const spawn = positions.get(e.order[0]);
      const reached = new Uint8Array(e.grid.length);
      reached[spawn] = 1;
      const queue = [spawn];
      for (let head = 0; head < queue.length; head++) {
        const idx = queue[head];
        const x = idx % w;
        const y = Math.floor(idx / w);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const ni = ny * w + nx;
          if (!reached[ni] && !e.grid[ni].mountain) {
            reached[ni] = 1;
            queue.push(ni);
          }
        }
      }
      for (const idx of positions.values()) assert.equal(reached[idx], 1, `spawn ${idx} unreachable`);
      // 原版修复也会打通可通行孤岛，而不仅仅是主城彼此。
      for (let i = 0; i < e.grid.length; i++) {
        if (!e.grid[i].mountain) assert.equal(reached[i], 1, `passable tile ${i} unreachable`);
      }

      // 城市数量：不会挤进出生点周围 2 格。
      const cities = e.grid.filter((c) => c.city && !c.general).length;
      assert.equal(cities, Math.floor(w * h * 0.1));
      for (const idx of positions.values()) {
        const sx = idx % w;
        const sy = Math.floor(idx / w);
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const nx = sx + dx;
            const ny = sy + dy;
            if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
            const c = e.grid[ny * w + nx];
            assert.equal(c.city && !c.general, false, 'city spawned too close');
          }
        }
      }
      const host = e.players.get('host');
      assert.equal(host.land, 1);
      assert.equal(host.army, START_ARMY_GENERAL);
      assert.equal(host.color, PLAYER_COLORS[0]);
      assert.equal(e.players.get('g1').color, PLAYER_COLORS[1]);
    }
  }
});

test('players need between 2 and 8; host is always first', () => {
  const e = new GeneralsEngine({ rng: seeded(4) });
  e.createHost('host', '房主');
  assert.equal(e.startRound().ok, false);
  const second = e.addPlayer('g1', '第二位');
  assert.equal(second.number, 2);
  assert.equal(e.startRound().ok, true);
  assert.deepEqual(e.order, ['host', 'g1']);
  assert.equal(e.startRound().ok, false);

  const bigger = new GeneralsEngine({ rng: seeded(5) });
  bigger.createHost('host', '房主');
  for (let i = 1; i <= 8; i++) bigger.addPlayer(`p${i}`, `玩家${i}`);
  assert.equal(bigger.connectedPlayers().length, 9);
  assert.equal(bigger.startRound().ok, false);
});

test('city and general grow every 3 ticks, not every tick', () => {
  const e = makeGame(2, 10);
  const host = e.players.get('host');
  assert.equal(host.army, 10);
  e.tickOnce();
  e.tickOnce();
  assert.equal(host.army, 10);
  e.tickOnce();
  assert.equal(host.army, 11);
  e.tickOnce();
  assert.equal(host.army, 11);
  e.tickOnce();
  e.tickOnce();
  assert.equal(host.army, 12);
});

test('own → own moves leave one behind and reinforce', () => {
  const e = sandbox();
  Object.assign(e.grid[0], { owner: 'host', army: 6 });
  Object.assign(e.grid[1], { owner: 'host', army: 3 });
  assert.equal(e.executeMove('host', 0, 1).ok, true);
  assert.equal(e.grid[0].army, 1);
  assert.equal(e.grid[1].army, 8);
});

test('neutral cities and enemy plains are captured only with strict superiority', () => {
  const e = sandbox();
  Object.assign(e.grid[0], { owner: 'host', army: 5 });
  Object.assign(e.grid[1], { owner: null, army: 3, city: true });
  assert.equal(e.executeMove('host', 0, 1).ok, true);
  assert.equal(e.grid[0].army, 1);
  assert.equal(e.grid[1].owner, 'host');
  assert.equal(e.grid[1].city, true);
  assert.equal(e.grid[1].army, 1);

  Object.assign(e.grid[6], { owner: 'host', army: 4 });
  Object.assign(e.grid[7], { owner: null, army: 3 });
  assert.equal(e.executeMove('host', 6, 7).ok, true);
  assert.equal(e.grid[6].army, 1);
  assert.equal(e.grid[7].owner, null);
  assert.equal(e.grid[7].army, 0);

  Object.assign(e.grid[12], { owner: 'host', army: 6 });
  Object.assign(e.grid[13], { owner: 'g1', army: 2 });
  assert.equal(e.executeMove('host', 12, 13).ok, true);
  assert.equal(e.grid[13].owner, 'host');
  assert.equal(e.grid[13].army, 3);

  Object.assign(e.grid[18], { owner: 'host', army: 4 });
  Object.assign(e.grid[19], { owner: 'g1', army: 5 });
  assert.equal(e.executeMove('host', 18, 19).ok, true);
  assert.equal(e.grid[18].army, 1);
  assert.equal(e.grid[19].owner, 'g1');
  assert.equal(e.grid[19].army, 2);
});

test('invalid moves are rejected without changing any army', () => {
  const e = sandbox();
  Object.assign(e.grid[0], { owner: 'host', army: 8 });
  Object.assign(e.grid[1], { owner: 'host', army: 4, mountain: true });
  Object.assign(e.grid[2], { owner: 'g1', army: 5 });
  Object.assign(e.grid[5], { owner: 'host', army: 1 });
  const before = JSON.stringify(e.grid);
  for (const [from, to] of [[0, 2], [0, 6], [-1, 0], [0, 25], [0, 0], [5, 10], [2, 7], [0, 1]]) {
    const r = e.executeMove('host', from, to);
    assert.equal(r.ok, false, `${from}→${to}`);
    assert.equal(JSON.stringify(e.grid), before);
  }
  assert.equal(e.executeMove('nobody', 0, 1).ok, false);
  assert.equal(e.executeMove('g1', 2, 3).ok, true); // 对手自己的合法出兵
});

test('queued paths are accepted before resolution and run one step per tick', () => {
  const e = sandbox();
  Object.assign(e.grid[0], { owner: 'host', army: 10 });
  Object.assign(e.grid[1], { owner: 'host', army: 5 });
  Object.assign(e.grid[2], { owner: 'host', army: 1 });
  // 与原版一致：入队不预判相邻/归属/兵力，留到结算时裁决。
  assert.equal(e.enqueue('host', 0, 1).ok, true);
  assert.equal(e.enqueue('host', 1, 2).ok, true);
  assert.equal(e.enqueue('host', 2, 12).ok, true);
  assert.equal(e.enqueue('host', 12, 13).ok, true);
  assert.equal(e.enqueue('host', 0, 2).ok, true);
  assert.equal(e.players.get('host').moveQueue.length, 5);
  e.cancelQueue('host', true);
  assert.equal(e.enqueue('host', 0, 1).ok, true);
  assert.equal(e.enqueue('host', 1, 2).ok, true);
  assert.equal(e.enqueue('host', 2, 12).ok, true);
  e.tickOnce();
  assert.equal(e.grid[0].army, 1);
  assert.equal(e.grid[1].army, 14);
  assert.equal(e.grid[2].army, 1);
  assert.equal(e.players.get('host').moveQueue.length, 2);
  e.tickOnce();
  assert.equal(e.grid[1].army, 1);
  assert.equal(e.grid[2].army, 14);
  assert.equal(e.players.get('host').moveQueue.length, 1);
  e.tickOnce();
  assert.equal(e.players.get('host').moveQueue.length, 0);
  assert.match(e.players.get('host').lastError, /队列中断：只能走相邻的一格/);
});

test('an invalid queued move fails at resolution and clears the queue', () => {
  const e = sandbox();
  Object.assign(e.grid[0], { owner: 'host', army: 1 });
  Object.assign(e.grid[1], { owner: 'g1', army: 4 });
  const before = JSON.stringify(e.grid);
  assert.equal(e.enqueue('host', 0, 1).ok, true); // 1 兵先入队，结算时才失败
  e.tickOnce();
  assert.equal(JSON.stringify(e.grid), before);
  assert.equal(e.players.get('host').moveQueue.length, 0);
  assert.match(e.players.get('host').lastError, /队列中断：至少要有 2 兵/);
});

test('a failed queued move clears the remaining queue and reports to its owner', () => {
  const e = sandbox();
  Object.assign(e.grid[0], { owner: 'host', army: 10 });
  Object.assign(e.grid[1], { owner: 'host', army: 5 });
  Object.assign(e.grid[2], { owner: 'host', army: 1 });
  e.enqueue('host', 0, 1);
  e.enqueue('host', 1, 2);
  assert.equal(e.players.get('host').moveQueue.length, 2);
  e.tickOnce(); // 第一步成功，1 号现在 14 兵
  e.grid[1].owner = 'g1'; // 模拟下一拍前对手把 1 号夺走
  e.grid[1].army = 3;
  e.tickOnce();
  const p = e.players.get('host');
  assert.equal(p.moveQueue.length, 0);
  assert.match(p.lastError, /队列中断/);
  assert.equal(e.view('host').me.lastError, p.lastError);
});

test('right-click marks stay personal, refresh the same cell, and expire after 10s', () => {
  const e = sandbox();
  let clock = 50000;
  e.now = () => clock;
  const host = e.players.get('host');
  assert.equal(e.mark('host', 3).ok, true);
  assert.equal(e.mark('host', 4).ok, true);
  assert.equal(e.mark('host', 3).ok, true);
  const hv = e.view('host');
  assert.equal(hv.marks.length, 2);
  assert.deepEqual(hv.marks.map((m) => m.cell).sort(), [3, 4]);
  assert.ok(hv.marks.every((m) => m.color === host.color.hex));
  assert.deepEqual(e.view('g1').marks, []);
  clock += 6000;
  assert.deepEqual(e.view('host').marks.map((m) => m.cell).sort(), [3, 4]);
  clock += 4500;
  assert.deepEqual(e.view('host').marks, []);
});

test('capturing a general inherits half the victim land and ends a duel', () => {
  const e = sandbox();
  Object.assign(e.grid[0], { owner: 'host', army: 10, general: true });
  Object.assign(e.grid[1], { owner: 'g1', army: 2, general: true });
  Object.assign(e.grid[2], { owner: 'g1', army: 5, city: true });
  Object.assign(e.grid[6], { owner: 'g1', army: 4 });
  e.updateStats();
  const r = e.executeMove('host', 0, 1);
  assert.equal(r.ok, true);
  assert.equal(e.grid[0].army, 1);
  assert.equal(e.grid[1].owner, 'host');
  assert.equal(e.grid[1].general, false);
  assert.equal(e.grid[1].city, true);
  assert.equal(e.grid[1].army, 4); // ceil((9 - 2) / 2)
  assert.equal(e.grid[2].owner, 'host');
  assert.equal(e.grid[2].army, 3); // ceil(5 / 2)
  assert.equal(e.grid[6].owner, 'host');
  assert.equal(e.grid[6].army, 2);
  assert.equal(e.players.get('g1').alive, false);
  assert.equal(e.players.get('host').kills, 1);
  e.checkWinner();
  assert.equal(e.phase, 'ended');
  assert.deepEqual(e.winner, { id: 'host', name: '房主', number: 1 });
  assert.equal(e.enqueue('host', 0, 1).ok, false);
  assert.equal(e.view('host').winner.id, 'host');
  assert.match(e.log.at(-1).text, /胜者/);
});

test('attacking a general without enough troops does not capture it', () => {
  const e = sandbox();
  Object.assign(e.grid[0], { owner: 'host', army: 5 });
  Object.assign(e.grid[1], { owner: 'g1', army: 5, general: true });
  assert.equal(e.executeMove('host', 0, 1).ok, true);
  assert.equal(e.grid[1].owner, 'g1');
  assert.equal(e.grid[1].army, 1);
  assert.equal(e.players.get('g1').alive, true);
  assert.equal(e.phase, 'playing');
});

test('fog views never contain hidden owner or army; eliminated players see all', () => {
  const e = makeGame(2, 42);
  const host = e.players.get('host');
  const guest = e.players.get('g1');
  const hostIdx = e.grid.findIndex((c) => c.owner === 'host');
  const guestIdx = e.grid.findIndex((c) => c.owner === 'g1');
  const hv = e.view('host');
  assert.equal(hv.me.canAct, true);
  assert.deepEqual(hv.players.map((p) => p.number), [1, 2]);
  assert.equal(hv.players[0].id, 'host');
  assert.equal(hv.grid[hostIdx][0], TILE.GENERAL);
  assert.equal(hv.grid[hostIdx][2], 0);
  assert.equal(typeof hv.grid[guestIdx], 'number');
  assert.ok([TILE.FOG, TILE.SILHOUETTE].includes(hv.grid[guestIdx]));
  const vis = e.visibleSet('host');
  for (let i = 0; i < e.grid.length; i++) {
    const entry = hv.grid[i];
    if (!vis[i]) {
      assert.equal(typeof entry, 'number');
      assert.ok(entry === TILE.FOG || entry === TILE.SILHOUETTE);
      assert.ok(!JSON.stringify(entry).includes('g1'));
    } else if (e.grid[i].mountain) {
      assert.equal(entry, TILE.MOUNTAIN);
    } else {
      assert.equal(Array.isArray(entry), true);
      if (e.grid[i].owner === 'g1') assert.equal(entry[2], 1);
      if (e.grid[i].owner === null) assert.equal(entry[2], -1);
    }
  }
  // 对手一般就在地图另一边，不能在观战前白拿情报。
  assert.equal(e.grid[guestIdx].owner, 'g1');
  assert.equal(typeof hv.grid[guestIdx], 'number');
  assert.equal(JSON.stringify(hv).includes('g1'), true); // 名单公开，但位置没有随行

  e.addPlayer('spec', '旁观');
  const sv = e.view('spec');
  assert.equal(sv.me.spectator, true);
  assert.equal(sv.me.canAct, false);
  assert.equal(e.enqueue('spec', hostIdx, hostIdx + 1).ok, false);
  assert.equal(sv.grid[guestIdx][2], 1);
  assert.equal(e.view('host').players.length, 3);

  // 对手视角同样有迷雾，而且别人拿不到 host 私有队列。
  const gv = e.view('g1');
  assert.equal(typeof gv.grid[hostIdx], 'number');
  assert.equal(gv.me.queue.length, 0);
  assert.equal(hv.players[1].queue, undefined);

  // 被击杀/出局后仍能看完整棋盘。
  const ended = sandbox();
  Object.assign(ended.grid[0], { owner: 'host', army: 10, general: true });
  Object.assign(ended.grid[1], { owner: 'g1', army: 2, general: true });
  ended.executeMove('host', 0, 1);
  ended.checkWinner();
  assert.equal(ended.phase, 'ended');
  assert.equal(ended.players.get('g1').alive, false);
  const endedGuestView = ended.view('g1');
  assert.equal(Array.isArray(endedGuestView.grid[24]), true);
  assert.equal(endedGuestView.grid[1][2], 0);
  const endedHostView = ended.view('host');
  assert.equal(Array.isArray(endedHostView.grid[24]), true);
});

test('a spectator joins the next round and everyone can rematch', () => {
  const e = makeGame(2, 8);
  e.addPlayer('spec', '下一局带我一个');
  assert.equal(e.view('spec').me.spectator, true);
  // 结算状态（单独的主城攻占测试已覆盖真实结束路径）。
  e.phase = 'ended';
  e.winner = { id: 'host', name: '房主', number: 1 };
  const r = e.startRound();
  assert.equal(r.ok, true);
  assert.equal(e.round, 2);
  assert.deepEqual(e.order, ['host', 'g1', 'spec']);
  assert.equal(e.view('spec').me.spectator, false);
  assert.equal(e.view('spec').me.canAct, true);
  assert.equal(e.players.get('spec').alive, true);
  assert.equal(e.winner, null);
  assert.equal(e.tick, 0);
  assert.equal(e.grid.filter((c) => c.general).length, 3);
});

test('leaving mid-game neutralizes land; the last survivor wins', () => {
  const e = sandbox(3);
  Object.assign(e.grid[1], { owner: 'g1', army: 8 });
  Object.assign(e.grid[2], { owner: 'g2', army: 5, city: true });
  Object.assign(e.grid[3], { owner: 'g2', army: 7 });
  e.updateStats();
  assert.equal(e.removePlayer('g1', '掉线'), true);
  assert.equal(e.phase, 'playing');
  assert.equal(e.grid[1].owner, null);
  assert.equal(e.grid[1].army, 4);
  assert.equal(e.view('host').players.some((p) => p.id === 'g1'), false);
  assert.equal(e.removePlayer('g2', '离开房间'), true);
  assert.equal(e.phase, 'ended');
  assert.equal(e.winner.id, 'host');
  assert.equal(e.grid[2].owner, null);
  assert.equal(e.grid[2].general, false);
  assert.equal(e.grid[2].city, true);
  assert.equal(e.grid[3].army, 3);
  assert.equal(e.removePlayer('nobody'), false);
});

test('names are trimmed and cut safely', () => {
  assert.equal(cleanName('  阿 晴  '), '阿 晴');
  assert.equal(cleanName(''), '无名指挥官');
  assert.equal(cleanName('一二三四五六七八九十十一十二十三'), '一二三四五六七八九十十一');
  assert.equal(cleanName('a\u0000b\u202ec'), 'abc');
  const e = makeGame(2, 1);
  e.setPlayerName('host', ' <script>alert(1)</script> ');
  assert.equal(e.players.get('host').name.includes('<script>'), true); // 存储原样文本，界面必须 textContent
  assert.equal(e.view('host').players[0].name, e.players.get('host').name);
});
