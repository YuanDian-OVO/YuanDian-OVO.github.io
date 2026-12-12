/**
 * 进位 CARRY · 存档
 *
 * 只存数字：各层几台、散热器几台、制程几级、攒了多少钱、上次是什么时候。
 * 不存任何跟设备有关的东西（屏幕尺寸、缩放、主题都不进存档），
 * 所以手机玩到一半换电脑打开能接着玩。
 */
import { TIERS, TIER_COUNT, processGain } from './economy.js';

const STORE_KEY = 'yd-carry';
const FILE_FORMAT = 'yuandian.carry.progress';
const FILE_VERSION = 1;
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
    },
    state: {
      owned: state.owned,
      coolers: state.coolers,
      process: state.process,
      money: state.money,
      earned: state.earned,
      lifetime: state.lifetime,
      best: state.best,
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
    },
  };
}

/** 重置能升几级制程——页面用它决定按钮上写不写「可升 N 级」 */
export function pendingProcessGain(state) {
  return processGain(state.earned, state.process);
}
