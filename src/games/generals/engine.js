/**
 * 将军棋 · 房主端权威规则
 *
 * 这是一个纯 ES 模块，浏览器和 Node 测试共用。它不管网络、不管 DOM：
 * 只有 Host 持有完整 state；发给每个人的 `view(pid)` 已经按迷雾裁过。
 *
 * 规则对齐原版 generals_server.py 的核心：
 *   每 0.2 秒一拍 · 城市/主城每 3 拍 +1 · 普通领地每 38 拍 +1
 *   只能从相邻格出兵 · 源头至少留 1 · 每拍执行队列里的一步
 *   攻下主城即出局，继承全部领地，各格兵力向上取半（不是只拿一半格子）
 *
 * 经典自定义房间包含 16 玩家 + 16 观战席、经典参数设置、投降和房主结束。
 * 不混入：特殊城、强化药水、组队、AI、回放、自定义地图编辑器。
 */

export const TICK_INTERVAL = 200;
export const CITY_GROWTH_INTERVAL = 3;
export const PLAIN_GROWTH_INTERVAL = 38;
export const MAX_MOVE_QUEUE = 60;
export const MARK_DURATION_MS = 10000;
export const START_ARMY_GENERAL = 10;
export const CITY_MIN_ARMY = 20;
export const CITY_MAX_ARMY = 40;
export const MAX_PLAYERS = 16;
export const MAX_SPECTATORS = 16;
export const MOUNTAIN_RATIO = 0.2;
export const CITY_RATIO = 0.1;

// 原版 SETTINGS_SPEC 的经典房间选项，不混入特殊城、组队或 AI。
export const ROOM_SETTINGS = [
  { key: 'map_scale', label: '地图大小', default: 'default', options: [
    { value: 'default', label: '默认' }, { value: 'small', label: '小（0.75×）' },
    { value: 'large', label: '大（1.25×）' }, { value: 'huge', label: '巨大（1.6×）' },
  ] },
  { key: 'city_ratio', label: '无主城数量', default: 'default', options: [
    { value: 'default', label: '默认（10%）' }, { value: 'few', label: '少（5%）' },
    { value: 'many', label: '多（16%）' }, { value: 'lots', label: '很多（24%）' },
  ] },
  { key: 'mountain_ratio', label: '山地数量', default: 'default', options: [
    { value: 'default', label: '默认（20%）' }, { value: 'few', label: '少（8%）' },
    { value: 'many', label: '多（32%）' },
  ] },
  { key: 'city_vision', label: '城的视野', default: 'default', options: [
    { value: 'default', label: '默认（周围 1 格）' }, { value: 'large', label: '大（曼哈顿 ≤2）' },
  ] },
];
const SETTING_VALUES = {
  map_scale: { default: 1, small: 0.75, large: 1.25, huge: 1.6 },
  city_ratio: { default: CITY_RATIO, few: 0.05, many: 0.16, lots: 0.24 },
  mountain_ratio: { default: MOUNTAIN_RATIO, few: 0.08, many: 0.32 },
  city_vision: { default: 1, large: 2 },
};

// Python round 的 .5 向偶数取整，用于原版缩放地图尺寸。
function pythonRound(value) {
  const lower = Math.floor(value);
  return value - lower === 0.5 ? lower + (lower % 2) : Math.round(value);
}

function hslToHex(hue, saturation, lightness) {
  const h = hue % 360;
  const c = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = lightness - c / 2;
  let channels;
  if (h < 60) channels = [c, x, 0];
  else if (h < 120) channels = [x, c, 0];
  else if (h < 180) channels = [0, c, x];
  else if (h < 240) channels = [0, x, c];
  else if (h < 300) channels = [x, 0, c];
  else channels = [c, 0, x];
  return `#${channels.map((value) => pythonRound((value + m) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** 原版 distinct_player_colors(n)：按本局参战人数均分色相。 */
export function distinctPlayerColors(n) {
  if (n <= 0) return [];
  if (n === 1) return [{ name: '指挥色 1', hex: '#e74c3c', bright: '#f3a69e' }];
  const saturation = n <= 8 ? 0.72 : 0.68;
  const lightness = n <= 8 ? 0.50 : 0.52;
  return Array.from({ length: n }, (_, i) => {
    const hue = i * 360 / n + 12;
    return {
      name: `指挥色 ${i + 1}`,
      hex: hslToHex(hue, saturation, lightness),
      bright: hslToHex(hue, saturation, 0.75),
    };
  });
}

export const PLAYER_COLORS = [
  { name: '钴蓝', hex: '#6f96ff', bright: '#a9c0ff' },
  { name: '珊瑚', hex: '#ff7d7d', bright: '#ffb1aa' },
  { name: '薄荷', hex: '#45d9a0', bright: '#97f1cd' },
  { name: '琥珀', hex: '#ffc65c', bright: '#ffe0a0' },
  { name: '鸢尾', hex: '#b69aff', bright: '#d9c6ff' },
  { name: '青岚', hex: '#45d6e6', bright: '#a0eef5' },
  { name: '绯樱', hex: '#ff8fc7', bright: '#ffc3e1' },
  { name: '青柠', hex: '#b4df5a', bright: '#d8f397' },
  { name: '玫红', hex: '#e74c9c', bright: '#ffadda' },
  { name: '靛青', hex: '#7058ce', bright: '#bcadff' },
  { name: '橘红', hex: '#e66a32', bright: '#ffbb99' },
  { name: '松绿', hex: '#209b70', bright: '#7de3ba' },
  { name: '金黄', hex: '#c3a520', bright: '#f8e477' },
  { name: '湖蓝', hex: '#219fc6', bright: '#90e5ff' },
  { name: '赤红', hex: '#b43b55', bright: '#ff9bb2' },
  { name: '紫藤', hex: '#9a50be', bright: '#dfa1ff' },
];

export const TILE = {
  PLAIN: 0,
  CITY: 1,
  MOUNTAIN: 2,
  GENERAL: 3,
  FOG: 4,
  SILHOUETTE: 5,
};

/** 原版按人数选地图尺寸。 */
export function mapSizeFor(playerCount) {
  if (playerCount <= 2) return { w: 30, h: 16 };
  if (playerCount <= 4) return { w: 36, h: 19 };
  if (playerCount <= 6) return { w: 42, h: 22 };
  if (playerCount <= 8) return { w: 48, h: 25 };
  if (playerCount <= 10) return { w: 52, h: 27 };
  if (playerCount <= 12) return { w: 56, h: 30 };
  if (playerCount <= 14) return { w: 60, h: 32 };
  return { w: 62, h: 33 };
}

/** 只留安全可打印字符；名字最终还由界面用 textContent 渲染。 */
export function cleanName(raw, fallback = '无名指挥官') {
  const value = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const clipped = Array.from(value).slice(0, 20).join('');
  return clipped || fallback;
}

function isIndex(value) {
  return Number.isInteger(value) && value >= 0;
}

export class GeneralsEngine {
  /**
   * @param {{rng?: () => number}} options rng 仅供确定性测试，返回 [0,1)
   */
  constructor({ rng = Math.random, now = Date.now } = {}) {
    this.rng = rng;
    this.now = typeof now === 'function' ? now : Date.now;
    this.phase = 'waiting';
    this.players = new Map();
    this.order = [];
    this.w = 0;
    this.h = 0;
    this.grid = [];
    this.tick = 0;
    this.round = 0;
    this.winner = null;
    this.log = [];
    this.marks = [];
    this._logSeq = 0;
    this._nextNumber = 1;
    this.settings = Object.fromEntries(ROOM_SETTINGS.map((spec) => [spec.key, spec.default]));
  }

  random() {
    return Math.max(0, Math.min(0.999999999, Number(this.rng()) || 0));
  }

  randomInt(min, max) {
    return min + Math.floor(this.random() * (max - min + 1));
  }

  shuffle(values) {
    for (let i = values.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [values[i], values[j]] = [values[j], values[i]];
    }
    return values;
  }

  /** 房主创建房间时调用。 */
  createHost(id, name = '房主') {
    return this.addPlayer(id, name);
  }

  addPlayer(id, rawName) {
    if (this.players.has(id)) return this.players.get(id);
    if (this.players.size >= MAX_PLAYERS + MAX_SPECTATORS) throw new RangeError('房间和观战区已满');
    if (this.phase === 'playing' && [...this.players.values()].filter((p) => p.spectator).length >= MAX_SPECTATORS) {
      throw new RangeError('观战区已满');
    }
    let number = this._nextNumber;
    while ([...this.players.values()].some((p) => p.number === number)) number++;
    this._nextNumber = number + 1;
    const p = {
      id,
      name: cleanName(rawName, `指挥官 ${number}`),
      number,
      color: PLAYER_COLORS[(number - 1) % PLAYER_COLORS.length],
      connected: true,
      alive: false,
      spectator: false,
      land: 0,
      army: 0,
      kills: 0,
      moveQueue: [],
      lastError: '',
    };
    // 对局中/局后加入的人先观战，下一局和所有在线的人一起入场。
    if (this.phase !== 'waiting') {
      if (this.phase === 'playing') p.spectator = true;
      else p.alive = true;
    }
    if ([...this.players.values()].filter((player) => !player.spectator).length >= MAX_PLAYERS) {
      p.spectator = true;
      p.alive = false;
    }
    this.players.set(id, p);
    return p;
  }

  setPlayerName(pid, rawName) {
    const p = this.players.get(pid);
    if (!p) return false;
    p.name = cleanName(rawName, `指挥官 ${p.number}`);
    return true;
  }

  /**
   * 离房。等待中直接移除；对局中把领地变无主，再检查胜负。
   * @returns {boolean} 是否找到了玩家
   */
  removePlayer(pid, reason = '离开房间') {
    const p = this.players.get(pid);
    if (!p) return false;
    const wasAlive = this.phase === 'playing' && p.alive && !p.spectator;
    const oldName = p.name;
    if (wasAlive) {
      for (const c of this.grid) {
        if (c.owner === pid) {
          c.owner = null;
          c.army = Math.max(1, Math.floor(c.army / 2));
          if (c.general) {
            c.general = false;
            c.city = false;
          }
        }
      }
      this._log(`${oldName} ${reason}，领地和主城变为无主`, 'warn');
    } else if (this.phase === 'waiting') {
      this._log(`${oldName} 离开了候场`, 'muted');
    }
    this.players.delete(pid);
    this.order = this.order.filter((x) => x !== pid);
    this.marks = this.marks.filter((m) => m.pid !== pid);
    if (this.phase === 'playing') {
      this.updateStats();
      this.checkWinner();
    }
    return true;
  }

  /** 房间中所有在线的人；对局中掉线者已由 removePlayer 移走。 */
  connectedPlayers() {
    return [...this.players.values()].filter((p) => p.connected).sort((a, b) => a.number - b.number);
  }

  /** 开始第一局，或在结束后带着所有在线的人重开一局。 */
  startRound() {
    if (this.phase === 'playing') return { ok: false, error: '对局已经在进行中' };
    // 观战者不挤占玩家席；空席按入房顺序补入。
    const connected = this.connectedPlayers();
    const seated = connected.filter((p) => !p.spectator).slice(0, MAX_PLAYERS);
    const participants = [...seated, ...connected.filter((p) => p.spectator)]
      .slice(0, MAX_PLAYERS).sort((a, b) => a.number - b.number);
    if (participants.length < 2) return { ok: false, error: '至少需要 2 位在线玩家' };

    this.round += 1;
    this.phase = 'playing';
    this.tick = 0;
    this.winner = null;
    this.log = [];
    this.order = participants.map((p) => p.id);
    const colors = distinctPlayerColors(participants.length);
    participants.forEach((p, i) => { p.color = colors[i]; });
    for (const p of this.players.values()) {
      p.moveQueue = [];
      p.lastError = '';
      p.kills = 0;
      p.land = 0;
      p.army = 0;
      p.spectator = !this.order.includes(p.id);
      p.alive = !p.spectator;
    }
    this.marks = [];
    const { w, h } = this.mapSize(participants.length);
    this.generateMap(w, h);
    this.updateStats();
    const cities = this.grid.filter((c) => c.city).length;
    this._log(`第 ${this.round} 局开始 · ${participants.length} 位指挥官 · ${cities} 座城市`, 'match');
    this.checkWinner();
    return { ok: true };
  }

  settingValue(key) {
    return SETTING_VALUES[key]?.[this.settings[key]] ?? SETTING_VALUES[key]?.default;
  }

  mapSize(n) {
    const base = mapSizeFor(n);
    const scale = this.settingValue('map_scale');
    return { w: Math.max(10, pythonRound(base.w * scale)), h: Math.max(8, pythonRound(base.h * scale)) };
  }

  setSetting(key, value) {
    if (this.phase === 'playing') return { ok: false, error: '游戏已开始，无法修改设置' };
    const spec = ROOM_SETTINGS.find((entry) => entry.key === key);
    if (!spec || !spec.options.some((option) => option.value === value)) return { ok: false, error: '无效的设置选项' };
    this.settings[key] = value;
    return { ok: true };
  }

  resetSettings() {
    if (this.phase === 'playing') return { ok: false, error: '游戏已开始，无法修改设置' };
    this.settings = Object.fromEntries(ROOM_SETTINGS.map((spec) => [spec.key, spec.default]));
    return { ok: true };
  }

  surrender(pid) {
    const p = this.players.get(pid);
    if (this.phase !== 'playing' || !p || !p.alive || p.spectator) return { ok: false, error: '当前无法投降' };
    // 原版 _execute_surrender：向下取半至少 1；将军不变城市。
    for (const c of this.grid) {
      if (c.owner !== pid) continue;
      c.owner = null;
      c.general = false;
      c.army = Math.max(1, Math.floor(c.army / 2));
    }
    p.alive = false;
    p.moveQueue = [];
    this.marks = this.marks.filter((m) => m.pid !== pid);
    this._log(`${p.name} 投降了`, 'warn');
    this.updateStats();
    this.checkWinner();
    return { ok: true };
  }

  stopRound() {
    if (this.phase === 'waiting') return { ok: false, error: '游戏尚未开始' };
    this.phase = 'waiting';
    this.grid = [];
    this.w = 0;
    this.h = 0;
    this.tick = 0;
    this.winner = null;
    this.log = [];
    this.marks = [];
    const connected = this.connectedPlayers();
    const seated = connected.filter((p) => !p.spectator);
    const seats = new Set([...seated, ...connected.filter((p) => p.spectator)].slice(0, MAX_PLAYERS).map((p) => p.id));
    this.order = [];
    for (const p of this.players.values()) {
      p.alive = seats.has(p.id);
      p.spectator = !seats.has(p.id);
      p.land = 0;
      p.army = 0;
      p.kills = 0;
      p.moveQueue = [];
      p.lastError = '';
    }
    this._log('房主结束了本局', 'muted');
    return { ok: true };
  }

  /**
   * 可复现的随机地图：分区出生、20% 随机山、BFS 连通性修复、10% 城市。
   */
  generateMap(w, h) {
    this.w = w;
    this.h = h;
    const total = w * h;
    const ids = [...this.order];
    const n = ids.length;

    // 找出最接近方形、且扇区宽高最接近的 cols × rows。
    let best = { cols: 1, rows: n, score: Infinity };
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const cw = w / cols;
      const ch = h / rows;
      const score = Math.abs(cw - ch) + Math.abs(cols - rows) * 0.01;
      if (score < best.score) best = { cols, rows, score };
    }
    const sectorCells = [];
    for (let r = 0; r < best.rows; r++) {
      for (let c = 0; c < best.cols; c++) {
        sectorCells.push({
          x0: Math.floor((c * w) / best.cols),
          x1: Math.floor(((c + 1) * w) / best.cols) - 1,
          y0: Math.floor((r * h) / best.rows),
          y1: Math.floor(((r + 1) * h) / best.rows) - 1,
        });
      }
    }
    this.shuffle(sectorCells);
    const used = new Set();
    const positions = new Map();
    for (let i = 0; i < n; i++) {
      const sector = sectorCells[i % sectorCells.length];
      const x1 = Math.max(sector.x0, sector.x1);
      const y1 = Math.max(sector.y0, sector.y1);
      const cx = Math.floor((sector.x0 + x1) / 2);
      const cy = Math.floor((sector.y0 + y1) / 2);
      const rx = Math.max(0, Math.floor((x1 - sector.x0) / 3));
      const ry = Math.max(0, Math.floor((y1 - sector.y0) / 3));
      let base = null;
      for (let attempt = 0; attempt < 400; attempt++) {
        const x = rx ? cx + this.randomInt(-rx, rx) : cx;
        const y = ry ? cy + this.randomInt(-ry, ry) : cy;
        const px = Math.max(0, Math.min(w - 1, x));
        const py = Math.max(0, Math.min(h - 1, y));
        if (!used.has(py * w + px)) {
          base = [px, py];
          break;
        }
      }
      if (!base) {
        for (let attempt = 0; attempt < 400 && !base; attempt++) {
          const x = this.randomInt(sector.x0, x1);
          const y = this.randomInt(sector.y0, y1);
          if (!used.has(y * w + x)) base = [x, y];
        }
      }
      if (!base) base = [cx, cy];
      if (used.has(base[1] * w + base[0])) {
        // 极小地图的极端情况：找任意一块空位，仍保证不重叠。
        outer: for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            if (!used.has(y * w + x)) {
              base = [x, y];
              break outer;
            }
          }
        }
      }
      used.add(base[1] * w + base[0]);
      positions.set(ids[i], base);
    }

    // 山：出生点本身不盖山，其余位置一视同仁。
    const passable = new Uint8Array(total);
    passable.fill(1);
    const spawnIdx = new Set([...positions.values()].map(([x, y]) => y * w + x));
    const mountainCandidates = [];
    for (let i = 0; i < total; i++) if (!spawnIdx.has(i)) mountainCandidates.push(i);
    this.shuffle(mountainCandidates);
    const mountainTarget = Math.floor(total * this.settingValue('mountain_ratio'));
    for (const idx of mountainCandidates.slice(0, mountainTarget)) passable[idx] = 0;
    this._repairConnections(passable, spawnIdx, w, h);

    this.grid = Array.from({ length: total }, (_, i) => ({
      owner: null,
      army: 0,
      city: false,
      general: false,
      mountain: passable[i] === 0,
    }));

    const forbidden = new Set();
    for (const [sx, sy] of positions.values()) {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = sx + dx;
          const ny = sy + dy;
          if (nx >= 0 && nx < w && ny >= 0 && ny < h) forbidden.add(ny * w + nx);
        }
      }
    }
    const cityCandidates = [];
    for (let i = 0; i < total; i++) {
      if (passable[i] && !forbidden.has(i)) cityCandidates.push(i);
    }
    this.shuffle(cityCandidates);
    const cityTarget = Math.min(cityCandidates.length, Math.floor(total * this.settingValue('city_ratio')));
    for (const idx of cityCandidates.slice(0, cityTarget)) {
      this.grid[idx].city = true;
      this.grid[idx].army = this.randomInt(CITY_MIN_ARMY, CITY_MAX_ARMY);
    }
    for (const [pid, [sx, sy]] of positions) {
      const c = this.grid[sy * w + sx];
      c.owner = pid;
      c.army = START_ARMY_GENERAL;
      c.general = true;
      c.city = false;
      c.mountain = false;
    }
  }

  /** 原版思路：把不连通的 passable 区用最短路打通到主区域。 */
  _repairConnections(passable, spawnIdx, w, h) {
    const total = w * h;
    if (!spawnIdx.size) return;
    const start = spawnIdx.values().next().value;
    passable[start] = 1;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let repair = 0; repair < 600; repair++) {
      const reached = new Uint8Array(total);
      reached[start] = 1;
      const queue = [start];
      for (let head = 0; head < queue.length; head++) {
        const idx = queue[head];
        const x = idx % w;
        const y = Math.floor(idx / w);
        for (const [dx, dy] of dirs) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const ni = ny * w + nx;
          if (!reached[ni] && passable[ni]) {
            reached[ni] = 1;
            queue.push(ni);
          }
        }
      }
      let unreached = -1;
      for (let i = 0; i < total; i++) {
        if (passable[i] && !reached[i]) {
          unreached = i;
          break;
        }
      }
      if (unreached < 0) break;
      const parent = new Map([[unreached, -1]]);
      const q2 = [unreached];
      let found = -1;
      for (let head = 0; head < q2.length; head++) {
        const idx = q2[head];
        if (reached[idx]) {
          found = idx;
          break;
        }
        const x = idx % w;
        const y = Math.floor(idx / w);
        for (const [dx, dy] of dirs) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const ni = ny * w + nx;
          if (!parent.has(ni)) {
            parent.set(ni, idx);
            q2.push(ni);
          }
        }
      }
      if (found < 0) break;
      let cur = found;
      while (cur !== -1) {
        passable[cur] = 1;
        cur = parent.get(cur);
      }
    }
  }

  /** 每拍开始前重算所有人的公开统计。 */
  updateStats() {
    for (const p of this.players.values()) {
      p.land = 0;
      p.army = 0;
    }
    for (const c of this.grid) {
      const p = c.owner == null ? null : this.players.get(c.owner);
      if (!p) continue;
      p.land += 1;
      p.army += c.army;
    }
  }

  _log(text, tone = 'info') {
    this.log.push({ id: ++this._logSeq, text, tone });
    if (this.log.length > 60) this.log.splice(0, this.log.length - 60);
  }

  /**
   * 推进一拍。
   * @returns {boolean} 是否真的推进了（只有 playing 才推进）
   */
  tickOnce() {
    if (this.phase !== 'playing') return false;
    this.tick += 1;
    const growCity = this.tick % CITY_GROWTH_INTERVAL === 0;
    const growPlain = this.tick % PLAIN_GROWTH_INTERVAL === 0;
    if (growCity || growPlain) {
      for (const c of this.grid) {
        if (!c.owner) continue;
        if (c.city || c.general) {
          if (growCity) c.army += 1;
        } else if (growPlain) {
          c.army += 1;
        }
      }
    }
    for (const pid of this.order) {
      const p = this.players.get(pid);
      if (!p) continue;
      if (!p.alive || p.spectator) {
        p.moveQueue = [];
        continue;
      }
      if (!p.moveQueue.length) continue;
      const op = p.moveQueue.shift();
      const result = this.executeMove(pid, op.from, op.to);
      if (!result.ok) {
        p.moveQueue = [];
        p.lastError = `队列中断：${result.error}`;
      } else {
        p.lastError = '';
      }
    }
    this.updateStats();
    this.checkWinner();
    return true;
  }

  /**
   * 实际结算一步。tickOnce 执行队列和测试都会走这里。
   * @returns {{ok:boolean,error?:string}}
   */
  executeMove(pid, from, to) {
    const p = this.players.get(pid);
    if (this.phase !== 'playing') return { ok: false, error: '对局不在进行中' };
    if (!p || !p.alive || p.spectator) return { ok: false, error: '你已出局或正在观战' };
    const total = this.grid.length;
    if (!isIndex(from) || !isIndex(to) || from >= total || to >= total) return { ok: false, error: '位置无效' };
    const fx = from % this.w;
    const fy = Math.floor(from / this.w);
    const tx = to % this.w;
    const ty = Math.floor(to / this.w);
    if (Math.abs(fx - tx) + Math.abs(fy - ty) !== 1) return { ok: false, error: '只能走相邻的一格' };
    const src = this.grid[from];
    const dst = this.grid[to];
    if (src.mountain || dst.mountain) return { ok: false, error: '山不可通行' };
    if (src.owner !== pid) return { ok: false, error: '只能从自己的领地出兵' };
    if (src.army < 2) return { ok: false, error: '至少要有 2 兵才能出兵' };
    const troops = src.army - 1;
    src.army = 1;
    const dstOwner = dst.owner;
    const attackerNumber = `[${p.number}]`;
    if (dstOwner === pid) {
      dst.army += troops;
      return { ok: true };
    }
    if (troops > dst.army) {
      const remaining = troops - dst.army;
      const oldArmy = dst.army;
      if (dst.general && dstOwner) {
        const victim = this.players.get(dstOwner);
        p.kills += 1;
        if (victim) victim.alive = false;
        let inherited = 0;
        for (let i = 0; i < this.grid.length; i++) {
          if (i === to) continue;
          const c = this.grid[i];
          if (c.owner !== dstOwner) continue;
          c.owner = pid;
          c.army = Math.ceil(c.army / 2);
          c.general = false;
          inherited += 1;
        }
        // 原版：主城被占后变成城，守下来的剩余兵力减半（向上取整）。
        dst.owner = pid;
        dst.general = false;
        dst.city = true;
        dst.army = Math.ceil(remaining / 2);
        this._log(`${attackerNumber} ${p.name} 攻占了 ${victim ? victim.name : '对手'} 的主城，接管 ${inherited} 块领地`, 'danger');
      } else {
        dst.owner = pid;
        dst.army = remaining;
        if (dst.city) this._log(`${p.name} 拿下${dstOwner ? '敌方' : '中立'}城市（守军 ${oldArmy}）`, 'capture');
      }
    } else {
      dst.army -= troops;
      if (dst.general && dstOwner) {
        this._log(`${p.name} 对 ${this.players.get(dstOwner)?.name || '对手'} 的主城发起进攻，未能攻下`, 'warn');
      }
    }
    return { ok: true };
  }

  checkWinner() {
    if (this.phase !== 'playing') return false;
    const alive = this.order
      .map((id) => this.players.get(id))
      .filter((p) => p && p.alive && !p.spectator && p.connected);
    if (alive.length > 1) return false;
    this.phase = 'ended';
    this.winner = alive.length === 1 ? { id: alive[0].id, name: alive[0].name, number: alive[0].number } : null;
    for (const p of this.players.values()) p.moveQueue = [];
    this.marks = [];
    if (this.winner) {
      this._log(`${this.winner.name} 拿下最后一局，成为胜者`, 'win');
    } else {
      this._log('无人生还，本局平局', 'warn');
    }
    // 房主 UI 要立刻看到结束原因；补一次统计，确保被移除玩家的最后数据一致。
    this.updateStats();
    // 原版 swap_spectators_after_game：末位（击杀、兵力、领地）与最早观战者轮换。
    // 不沿用随后无上限提升全部观众的缺陷，始终保留 16 席上限。
    const spectators = this.connectedPlayers().filter((p) => p.spectator);
    const dead = this.order.map((id) => this.players.get(id)).filter((p) => p && !p.alive && !p.spectator)
      .sort((a, b) => a.kills - b.kills || a.army - b.army || a.land - b.land || a.number - b.number);
    for (let i = 0; i < Math.min(spectators.length, dead.length); i++) {
      dead[i].spectator = true;
      spectators[i].spectator = false;
    }
    return true;
  }

  /**
   * 入队。与原版相同，这里只检查玩家状态、位置类型和队列上限；领地归属、
   * 兵力和相邻关系要等每拍真正结算 executeMove 时才裁决。这样才允许
   * 「A → B → C」这种连续路径排队：前一步刚把兵推进到 B，后一步就能从 B 继续出发。
   * @returns {{ok:boolean,error?:string}}
   */
  enqueue(pid, from, to) {
    const p = this.players.get(pid);
    if (!p) return { ok: false, error: '玩家不存在' };
    if (this.phase === 'waiting') return { ok: false, error: '对局还没开始' };
    if (this.phase === 'ended') return { ok: false, error: '对局已结束' };
    if (p.spectator) return { ok: false, error: '观战者不能行动，下一局再入场' };
    if (!p.alive) return { ok: false, error: '你已出局，正在观战' };
    if (!Number.isInteger(from) || !Number.isInteger(to)) return { ok: false, error: '位置无效' };
    if (p.moveQueue.length >= MAX_MOVE_QUEUE) return { ok: false, error: `队列已满（最多 ${MAX_MOVE_QUEUE} 步）` };
    p.moveQueue.push({ from, to });
    p.lastError = '';
    return { ok: true };
  }

  /** 原版右键标记：只保留标记者自己的、同格旧标记会被刷新，10 秒后过期。 */
  mark(pid, cell) {
    const p = this.players.get(pid);
    if (!p || !p.alive || p.spectator) return { ok: false, error: '无法标记' };
    if (this.phase !== 'playing') return { ok: false, error: '游戏未进行' };
    if (!Number.isInteger(cell) || cell < 0 || cell >= this.grid.length) {
      return { ok: false, error: '位置无效' };
    }
    this.marks = this.marks.filter((m) => !(m.pid === pid && m.cell === cell));
    this.marks.push({ pid, cell, color: p.color.hex, time: this.now() });
    if (this.marks.length > 200) this.marks = this.marks.slice(-200);
    return { ok: true };
  }

  /** 取消自己队尾的一步，或清空整个队列。 */
  cancelQueue(pid, all = false) {
    const p = this.players.get(pid);
    if (!p || this.phase !== 'playing') return false;
    if (all) p.moveQueue = [];
    else p.moveQueue.pop();
    p.lastError = '';
    return true;
  }

  /** 某人生效中的领地圈。仅对仍存活的参战者计算；没兵也能看一圈。 */
  visibleSet(pid) {
    const vis = new Uint8Array(this.w * this.h);
    const p = this.players.get(pid);
    if (!p) return vis;
    for (let i = 0; i < this.grid.length; i++) {
      const c = this.grid[i];
      if (c.owner !== pid) continue;
      const x = i % this.w;
      const y = Math.floor(i / this.w);
      // 城市/主城在原版设大视野时是曼哈顿≤2；默认房主设置是 1（3×3）。
      const bigCity = this.settingValue('city_vision') >= 2 && (c.city || c.general);
      const radius = bigCity ? 2 : 1;
      for (let ny = Math.max(0, y - radius); ny <= Math.min(this.h - 1, y + radius); ny++) {
        for (let nx = Math.max(0, x - radius); nx <= Math.min(this.w - 1, x + radius); nx++) {
          if (bigCity && Math.abs(nx - x) + Math.abs(ny - y) > radius) continue;
          vis[ny * this.w + nx] = 1;
        }
      }
    }
    return vis;
  }

  /**
   * 生成发给 pid 的完整快照。隐藏格只有整数 4（纯雾）或 5（城/山的轮廓），
   * 绝不携带 owner / army。可见格为 [type, army, ownerIndex]，ownerIndex=-1 表示中立。
   */
  view(pid) {
    const me = this.players.get(pid);
    if (!me) return null;
    const markNow = this.now();
    if (this.marks.length) this.marks = this.marks.filter((m) => markNow - m.time < MARK_DURATION_MS);
    const players = this.connectedPlayers().map((p) => ({
      id: p.id,
      name: p.name,
      number: p.number,
      color: p.color,
      alive: p.alive,
      spectator: p.spectator,
      land: p.land,
      army: p.army,
      kills: p.kills,
      queue: p.id === pid ? p.moveQueue.length : undefined,
    }));
    const idxOf = new Map(this.connectedPlayers().map((p, i) => [p.id, i]));
    const revealAll = this.phase !== 'playing' || !me.alive || me.spectator;
    let grid;
    if (revealAll) {
      grid = this.grid.map((c) => {
        if (c.mountain) return TILE.MOUNTAIN;
        const type = c.general ? TILE.GENERAL : c.city ? TILE.CITY : TILE.PLAIN;
        return [type, c.army, c.owner == null ? -1 : (idxOf.get(c.owner) ?? -1)];
      });
    } else {
      const vis = this.visibleSet(pid);
      grid = new Array(this.grid.length);
      for (let i = 0; i < this.grid.length; i++) {
        const c = this.grid[i];
        if (!vis[i]) {
          grid[i] = c.mountain || (c.city && !c.general) ? TILE.SILHOUETTE : TILE.FOG;
          continue;
        }
        if (c.mountain) {
          grid[i] = TILE.MOUNTAIN;
          continue;
        }
        const type = c.general ? TILE.GENERAL : c.city ? TILE.CITY : TILE.PLAIN;
        grid[i] = [type, c.army, c.owner == null ? -1 : (idxOf.get(c.owner) ?? -1)];
      }
    }
    return {
      phase: this.phase,
      tick: this.tick,
      round: this.round,
      w: this.w,
      h: this.h,
      grid,
      players,
      winner: this.winner,
      log: this.log.slice(-40),
      me: {
        id: me.id,
        number: me.number,
        alive: me.alive,
        spectator: me.spectator,
        color: me.color,
        queue: me.moveQueue.map((op) => ({ ...op })),
        lastError: me.lastError,
        canAct: this.phase === 'playing' && me.alive && !me.spectator,
      },
      marks: this.marks
        .filter((m) => m.pid === pid && this.phase === 'playing' && me.alive && !me.spectator)
        .map((m) => ({ cell: m.cell, color: m.color })),
      tickInterval: TICK_INTERVAL,
      cityGrowthInterval: CITY_GROWTH_INTERVAL,
      plainGrowthInterval: PLAIN_GROWTH_INTERVAL,
      settings: { ...this.settings },
      settingsSpec: ROOM_SETTINGS,
      maxPlayers: MAX_PLAYERS,
      maxSpectators: MAX_SPECTATORS,
      preview: (() => {
        // 进行中预告的是本局，旁观者加入或玩家离开都不改变已生成的地图。
        // 候场/结束时与 startRound 的空席自动补入策略保持一致。
        const count = Math.min(MAX_PLAYERS, this.connectedPlayers().length);
        const { w, h } = this.phase === 'playing' ? { w: this.w, h: this.h } : this.mapSize(count);
        return { w, h, cities: Math.floor(w * h * this.settingValue('city_ratio')), mountains: Math.floor(w * h * this.settingValue('mountain_ratio')) };
      })(),
    };
  }
}
