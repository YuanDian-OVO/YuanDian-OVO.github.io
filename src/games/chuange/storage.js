/**
 * 穿格 · 存档层
 *
 * 浏览器里存在 localStorage；同时能把进度导出成一个 JSON 文件，
 * 拿到另一台机器上导入，不用登录、不用云同步。
 *
 * 导出文件长这样（format 与 version 是给未来的自己留的退路）：
 * {
 *   "format": "yuandian.chuange.progress",
 *   "version": 1,
 *   "exportedAt": "2026-12-06T12:00:00.000Z",
 *   "player": { "score": 620, "record": 620, "streak": 2, "unlocked": 5, "current": 4 },
 *   "completed": [0, 1, 2, 3]
 * }
 */

import { specs, clamp } from './levels.js';

export const STORE_KEY = 'yd-chuange';
// 老版本的键名是 yd-func-chess，改名后老玩家进度会「消失」。
// 读的时候顺手看一眼老键，有就迁过来，迁完把老键删掉。
const LEGACY_KEY = 'yd-func-chess';
export const FILE_FORMAT = 'yuandian.chuange.progress';
export const FILE_VERSION = 1;
export const LEVEL_COUNT = specs.length;

const MAX_FILE_BYTES = 64 * 1024;

/** 一份全新存档 */
export function freshState() {
  return { score: 0, record: 0, streak: 0, unlocked: 1, completed: {}, current: 0 };
}

/** 把任意来源的进度值收敛到合法范围 */
export function normalizeState(raw) {
  const s = freshState();
  if (!raw || typeof raw !== 'object') return s;

  const num = (v) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  s.score = num(raw.score);
  s.record = Math.max(num(raw.record), s.score);
  s.streak = num(raw.streak);
  s.unlocked = clamp(num(raw.unlocked) || 1, 1, LEVEL_COUNT);

  if (raw.completed && typeof raw.completed === 'object' && !Array.isArray(raw.completed)) {
    for (const k of Object.keys(raw.completed)) {
      const i = Number(k);
      if (Number.isInteger(i) && i >= 0 && i < LEVEL_COUNT && raw.completed[k]) s.completed[i] = true;
    }
  }

  const c = Number.isInteger(raw.current) ? raw.current : 0;
  s.current = clamp(c, 0, s.unlocked - 1);
  // 停在「该打的那一关」：一直往后挪到第一个没通关的关卡为止。
  // 只挪一步是不行的——导入一份通关 1–6 的存档时，每次刷新都会再往前走一关。
  while (s.current < LEVEL_COUNT - 1 && s.completed[s.current]) s.current++;
  return s;
}

/** 从 localStorage 读，读不到或坏了都给一份新的 */
export function loadState() {
  try {
    const mine = localStorage.getItem(STORE_KEY);
    const raw = JSON.parse(mine || localStorage.getItem(LEGACY_KEY) || 'null');
    const state = normalizeState(raw);
    // 从老键迁移过来的，立刻写进新键并清掉老键，只迁这一次
    if (!mine && localStorage.getItem(LEGACY_KEY)) {
      saveState(state);
      try {
        localStorage.removeItem(LEGACY_KEY);
      } catch (e) {
        /* 忽略 */
      }
    }
    return state;
  } catch (e) {
    return freshState();
  }
}

/** 写回 localStorage。返回是否写成功（隐私模式下可能失败） */
export function saveState(state) {
  try {
    localStorage.setItem(
      STORE_KEY,
      JSON.stringify({
        score: state.score,
        record: state.record,
        streak: state.streak,
        unlocked: state.unlocked,
        completed: state.completed,
        current: state.current,
      })
    );
    return true;
  } catch (e) {
    return false;
  }
}

/** 打包成可导出的对象 */
export function toPortable(state, now = new Date()) {
  const completed = Object.keys(state.completed)
    .filter((k) => state.completed[k])
    .map(Number)
    .sort((a, b) => a - b);
  return {
    format: FILE_FORMAT,
    version: FILE_VERSION,
    exportedAt: now.toISOString(),
    player: {
      score: state.score,
      record: state.record,
      streak: state.streak,
      unlocked: state.unlocked,
      current: state.current,
    },
    completed,
  };
}

/** 导出文件名：带日期，方便在下载目录里分辨 */
export function fileNameFor(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `chuange-${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}.json`;
}

/**
 * 校验并读入一个存档文件的内容。
 * 不抛异常，返回 { ok, state?, error?, summary? }
 */
export function parsePortable(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return { ok: false, error: '文件是空的。' };
  }
  if (text.length > MAX_FILE_BYTES) {
    return { ok: false, error: '文件太大，不像是一份穿格存档。' };
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: '这不是一个合法的 JSON 文件。' };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: '文件内容不是一个对象。' };
  }
  if (data.format !== FILE_FORMAT) {
    return { ok: false, error: 'format 对不上，这不是穿格的存档文件。' };
  }
  if (!Number.isInteger(data.version) || data.version < 1) {
    return { ok: false, error: 'version 字段缺失或不是正整数。' };
  }
  if (data.version > FILE_VERSION) {
    return { ok: false, error: `这份存档来自更新的版本（v${data.version}），这个页面读不了。` };
  }
  if (!data.player || typeof data.player !== 'object') {
    return { ok: false, error: '缺少 player 字段。' };
  }
  if (!Array.isArray(data.completed)) {
    return { ok: false, error: 'completed 必须是数组。' };
  }
  for (const v of data.completed) {
    if (!Number.isInteger(v) || v < 0 || v >= LEVEL_COUNT) {
      return { ok: false, error: `completed 里有越界的关卡编号：${JSON.stringify(v)}。` };
    }
  }

  const completed = {};
  for (const v of data.completed) completed[v] = true;
  const state = normalizeState({ ...data.player, completed });

  return {
    ok: true,
    state,
    summary: {
      score: state.score,
      done: Object.keys(state.completed).length,
      unlocked: state.unlocked,
      exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : '',
    },
  };
}
