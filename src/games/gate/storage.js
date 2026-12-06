/**
 * 门牌工坊 · 存档
 *
 * 只存「每个槽位放了什么门、怎么接的」和主线进度，不存任何坐标或尺寸——
 * 手机横屏、手机竖屏、桌面共用同一份进度。
 */
const STORE_KEY = 'yd-gate-workshop';
const FILE_FORMAT = 'yuandian.gate-workshop.progress';
const FILE_VERSION = 1;
export const MAX_FILE_BYTES = 64 * 1024;

const GATE_KEYS = ['and', 'or', 'not', 'xor'];

export function freshState() {
  return { unlocked: 1, completed: {}, best: {} };
}

function clampInt(n, lo, hi, fallback) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return fallback;
  return Math.min(hi, Math.max(lo, v));
}

function cleanCircuit(raw, cols, rows) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, s] of Object.entries(raw)) {
    if (!/^\d+-\d+$/.test(id)) continue;
    const [c, r] = id.split('-').map(Number);
    if (c < 1 || c > cols || r < 1 || r > rows) continue;
    if (!s || typeof s !== 'object') continue;
    if (!GATE_KEYS.includes(s.gate)) continue;
    const inputs = {};
    if (s.inputs && typeof s.inputs === 'object') {
      for (const [k, v] of Object.entries(s.inputs)) {
        if (!/^\d+$/.test(k)) continue;
        if (typeof v !== 'string' || v.length > 40) continue;
        inputs[k] = v;
      }
    }
    out[id] = { gate: s.gate, inputs };
  }
  return out;
}

export function normalizeState(raw, levels) {
  const s = freshState();
  if (!raw || typeof raw !== 'object') return s;
  s.unlocked = clampInt(raw.unlocked, 1, levels.length, 1);
  if (raw.completed && typeof raw.completed === 'object') {
    for (const [k, v] of Object.entries(raw.completed)) {
      const i = Number(k);
      if (Number.isInteger(i) && i >= 0 && i < levels.length && v) s.completed[i] = true;
    }
  }
  if (raw.best && typeof raw.best === 'object') {
    for (const [k, v] of Object.entries(raw.best)) {
      const i = Number(k);
      if (Number.isInteger(i) && i >= 0 && i < levels.length) {
        const n = clampInt(v, 1, 999, 0);
        if (n) s.best[i] = n;
      }
    }
  }
  // 已通关的关卡默认解锁后面两关，跟函数棋一个节奏
  let frontier = s.unlocked;
  for (let i = 0; i < levels.length; i++) if (s.completed[i]) frontier = Math.max(frontier, Math.min(levels.length, i + 2));
  s.unlocked = Math.max(s.unlocked, frontier);
  return s;
}

export function loadState(levels) {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return freshState();
    return normalizeState(JSON.parse(raw), levels);
  } catch {
    return freshState();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/** 电路草稿另存一份，切关卡、刷新都不丢 */
const DRAFT_KEY = 'yd-gate-workshop-draft';

export function loadDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return {};
    const d = JSON.parse(raw);
    if (!d || typeof d !== 'object') return {};
    const out = {};
    for (const [k, v] of Object.entries(d)) {
      if (!/^\d+$/.test(k) || !v || typeof v !== 'object') continue;
      if (!v.slots || typeof v.slots !== 'object') continue;
      out[k] = { slots: v.slots, lamp: typeof v.lamp === 'string' ? v.lamp : '' };
    }
    return out;
  } catch {
    return {};
  }
}

export function saveDraft(draft) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function toPortable(state, now = new Date()) {
  return {
    format: FILE_FORMAT,
    version: FILE_VERSION,
    exportedAt: now.toISOString(),
    player: {
      unlocked: state.unlocked,
      completed: state.completed,
      best: state.best,
    },
  };
}

export function fileNameFor(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `gate-workshop-${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}.json`;
}

export function parsePortable(text, levels) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: '文件是空的。' };
  if (text.length > MAX_FILE_BYTES) return { ok: false, error: '文件太大了，应该不是本游戏的存档。' };
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: '不是合法的 JSON。' };
  }
  if (!data || typeof data !== 'object') return { ok: false, error: '存档结构不对。' };
  if (data.format !== FILE_FORMAT) return { ok: false, error: '这不是门路工坊的存档。' };
  if (data.version !== FILE_VERSION) return { ok: false, error: `存档版本是 ${data.version}，这个页面只认 ${FILE_VERSION}。` };
  const state = normalizeState(data.player, levels);
  const done = Object.keys(state.completed).length;
  return {
    ok: true,
    state,
    summary: {
      exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : '',
      done,
      unlocked: state.unlocked,
    },
  };
}

/** 把电路里的无效连线清掉（换关卡、导存档后收敛用） */
export function cleanDraftFor(slots, lamp, level) {
  const out = {};
  for (const [id, s] of Object.entries(slots || {})) {
    if (!s || !s.gate) continue;
    out[id] = { gate: s.gate, inputs: { ...(s.inputs || {}) } };
  }
  return { slots: out, lamp: typeof lamp === 'string' ? lamp : '' };
}
