/**
 * 进位 CARRY · 存档
 *
 * 只存数字：各层几台、散热器几台、制程几级、攒了多少钱、上次是什么时候。
 * 不存任何跟设备有关的东西（屏幕尺寸、缩放、主题都不进存档），
 * 所以手机玩到一半换电脑打开能接着玩。
 */
import { TIERS, TIER_COUNT, processGain } from './economy.js';
import { challengeById } from './challenges.js';
import { relicById, EQUIP_SLOTS } from './ascension.js';

const STORE_KEY = 'yd-carry';
const FILE_FORMAT = 'yuandian.carry.progress';
const FILE_VERSION = 4;
export const MAX_FILE_BYTES = 64 * 1024;

/** 数值上限：超过这个就当存档坏了，避免 Infinity 把整个经济算崩 */
const MAX_NUM = 1e18;
const MAX_COOLERS = 500;
const MAX_PROCESS = 60;

export function freshState() {
  const owned = {};
  for (const tier of TIERS) owned[tier.id] = 0;
  owned[1] = 1; // 开局送一只继电器，不然没启动资金
  return {
    owned,
    coolers: 0,
    process: 0,
    money: 0,
    earned: 0,      // 本轮累计产出，重置门槛看它
    lifetime: 0,    // 全局累计，纯统计
    best: 0,        // 历史最高速率
    savings: 0,     // 上次存盘时的读数，算离线收益用
    savedAt: 0,
    // 一期内容：合约 / 成就 / 每日补给。晶片和成就跨轮保留，其余每轮清零。
    chips: 0,
    lifetimeChips: 0,
    achievements: [],
    quests: [],
    daily: { day: '', claimed: false },
    stats: freshStats(),
    // 二期内容：挑战是跨轮永久奖励，自动化是用晶片买来的永久开关。
    completedChallenges: [],
    activeChallenge: null,
    automation: { thermal: false, manager: false },
    // 三期内容：飞升把制程归零换永久纪元；遗物跨轮保留，最多装备 3 件。
    ascensions: 0,
    relics: [],
    equipped: [],
  };
}

/** 一轮内的成就统计，重置时清零。 */
export function freshStats() {
  return {
    holdSeconds: 0,
    edgeStops: 0,
    shutdowns: 0,
    questsDone: 0,
  };
}

function num(n, fallback = 0, max = MAX_NUM) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return fallback;
  return Math.min(v, max);
}

function int(n, lo, hi, fallback) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return fallback;
  return Math.min(hi, Math.max(lo, v));
}

/**
 * 把任何来源的对象收成一个合法状态。
 * 存档可能是旧版本、可能被人手改过、可能是半截写入——一律不信任。
 */
export function normalizeState(raw) {
  const s = freshState();
  if (!raw || typeof raw !== 'object') return s;

  const owned = raw.owned && typeof raw.owned === 'object' ? raw.owned : {};
  for (const tier of TIERS) {
    s.owned[tier.id] = int(owned[tier.id], 0, 1e6, 0);
  }
  // 至少留一只继电器，否则玩家会卡在没有产出的死局里
  if (Object.values(s.owned).every((n) => n === 0)) s.owned[1] = 1;

  s.coolers = int(raw.coolers, 0, MAX_COOLERS, 0);
  s.process = int(raw.process, 0, MAX_PROCESS, 0);
  s.money = num(raw.money, 0);
  s.earned = num(raw.earned, 0);
  s.lifetime = Math.max(num(raw.lifetime, 0), num(raw.earned, 0));
  s.best = num(raw.best, 0);
  s.savings = num(raw.savings, 0);
  s.savedAt = num(raw.savedAt, 0, 1e15);

  // 一期新增字段。老存档（version 1）没有这些键，直接给默认值即可。
  s.chips = int(raw.chips, 0, 1e6, 0);
  s.lifetimeChips = Math.max(int(raw.lifetimeChips, 0, 1e6, 0), s.chips);
  s.achievements = Array.isArray(raw.achievements)
    ? [...new Set(raw.achievements.filter((id) => typeof id === 'string').slice(0, 100))]
    : [];
  s.quests = Array.isArray(raw.quests) ? raw.quests.filter((q) => q && typeof q === 'object').slice(0, 3) : [];
  const daily = raw.daily && typeof raw.daily === 'object' ? raw.daily : {};
  s.daily = { day: typeof daily.day === 'string' ? daily.day.slice(0, 16) : '', claimed: daily.claimed === true };
  const stats = raw.stats && typeof raw.stats === 'object' ? raw.stats : {};
  s.stats = {
    holdSeconds: num(stats.holdSeconds, 0, 1e9),
    edgeStops: int(stats.edgeStops, 0, 1e9, 0),
    shutdowns: int(stats.shutdowns, 0, 1e9, 0),
    questsDone: int(stats.questsDone, 0, 1e9, 0),
  };

  // 二期新增字段。v2 存档没有这些键，给默认值；未知挑战 id 一律丢弃。
  const done = Array.isArray(raw.completedChallenges)
    ? raw.completedChallenges.filter((id) => typeof id === 'string' && !!challengeById(id))
    : [];
  s.completedChallenges = [...new Set(done)].slice(0, 10);
  s.activeChallenge = typeof raw.activeChallenge === 'string' && !!challengeById(raw.activeChallenge)
    ? raw.activeChallenge
    : null;
  const auto = raw.automation && typeof raw.automation === 'object' ? raw.automation : {};
  s.automation = { thermal: auto.thermal === true, manager: auto.manager === true };

  // 三期新增字段。v3 存档没有这些键，给默认值；未知遗物 id 一律丢弃。
  s.ascensions = int(raw.ascensions, 0, 12, 0);
  const relics = Array.isArray(raw.relics)
    ? raw.relics.filter((id) => typeof id === 'string' && !!relicById(id))
    : [];
  s.relics = [...new Set(relics)].slice(0, 10);
  const equipped = Array.isArray(raw.equipped)
    ? raw.equipped.filter((id) => typeof id === 'string' && s.relics.includes(id))
    : [];
  s.equipped = [...new Set(equipped)].slice(0, EQUIP_SLOTS);
  return s;
}

/* ---------- localStorage ---------- */

export function loadState() {
  try {
    const text = localStorage.getItem(STORE_KEY);
    if (!text) return freshState();
    const data = JSON.parse(text);
    if (!data || data.format !== FILE_FORMAT) return freshState();
    return normalizeState(data.state);
  } catch {
    return freshState();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, state }));
    return true;
  } catch {
    return false;
  }
}

export function clearState() {
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    // 隐私模式下删不掉，忽略
  }
}

/* ---------- 导入导出 ---------- */

export function toPortable(state, now = new Date()) {
  return {
    format: FILE_FORMAT,
    version: FILE_VERSION,
    exportedAt: now.toISOString(),
    summary: {
      money: Math.round(state.money),
      earned: Math.round(state.earned),
      lifetime: Math.round(state.lifetime),
      process: state.process,
      coolers: state.coolers,
      relay: state.owned[1] || 0,
      total: Object.values(state.owned).reduce((a, b) => a + b, 0),
      chips: state.chips || 0,
      achievements: (state.achievements || []).length,
      activeChallenge: state.activeChallenge || null,
      ascensions: state.ascensions || 0,
      relics: (state.relics || []).length,
    },
    state: {
      owned: state.owned,
      coolers: state.coolers,
      process: state.process,
      money: state.money,
      earned: state.earned,
      lifetime: state.lifetime,
      best: state.best,
      chips: state.chips || 0,
      lifetimeChips: state.lifetimeChips || 0,
      achievements: state.achievements || [],
      daily: state.daily || { day: '', claimed: false },
      stats: state.stats || {},
      completedChallenges: state.completedChallenges || [],
      activeChallenge: state.activeChallenge || null,
      automation: state.automation || { thermal: false, manager: false },
      ascensions: state.ascensions || 0,
      relics: state.relics || [],
      equipped: state.equipped || [],
    },
  };
}

export function fileNameFor(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
  return `carry-${stamp}.json`;
}

/**
 * @returns {{ok: true, state: object, summary: object} | {ok: false, error: string}}
 */
export function parsePortable(text) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: '文件是空的。' };
  if (text.length > MAX_FILE_BYTES) return { ok: false, error: '文件太大了，不像是这个游戏的存档。' };

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: '不是合法的 JSON。' };
  }
  if (!data || typeof data !== 'object') return { ok: false, error: '文件结构不对。' };
  if (data.format !== FILE_FORMAT) return { ok: false, error: '这不是「进位」的存档文件。' };
  if (Number(data.version) > FILE_VERSION) return { ok: false, error: '存档来自更新的版本，这里读不了。' };

  // 导出文件里 state 是扁平的，这里补回 normalizeState 需要的形状
  const src = data.state && typeof data.state === 'object' ? data.state : data;
  const state = normalizeState(src);
  const total = Object.values(state.owned).reduce((a, b) => a + b, 0);
  return {
    ok: true,
    state,
    summary: {
      money: state.money,
      lifetime: state.lifetime,
      process: state.process,
      total,
      tiers: TIER_COUNT,
      chips: state.chips,
      achievements: (state.achievements || []).length,
    },
  };
}

/** 重置能升几级制程——页面用它决定按钮上写不写「可升 N 级」 */
export function pendingProcessGain(state) {
  return processGain(state.earned, state.process);
}
