/**
 * 进位 CARRY · 飞升系统（三期）
 *
 * 制程重置之上再叠一层「飞升」：把制程归零，换来永久的「纪元」。
 * 每个纪元附带一条长线加成（产量 / 离线 / 散热 / 超频），
 * 解锁的遗物可以花晶片装备，三条装备位让不同玩法自由组合。
 *
 * 这个文件只管数字，不碰 DOM、不碰存档、不读 localStorage。
 */

/** 第一次飞升需要的制程等级；之后每级飞升门槛翻倍。 */
export const FIRST_ASCEND_PROCESS = 3;
export const ASCEND_PROCESS_STEP = 2;

/** 每个纪元的 permanent 加成，按纪元等级线性叠加（有上限）。 */
export const ASCEND_RATE_BONUS = 0.25;   // 每纪元 +25% 产量
export const ASCEND_OFFLINE_BONUS = 0.1; // 每纪元 +10% 离线效率
export const ASCEND_CAP_BONUS = 12;      // 每纪元 +12 温度上限
export const ASCEND_CLOCK_BONUS = 0.05;  // 每纪元 +5% 超频倍率
export const MAX_ASCENSIONS = 12;

/** 纪元的中文名字，纯文案。 */
export const EPOCH_NAMES = ['微米', '纳米', '埃', '皮米', '飞米', '阿米', '仄米', '幺米'];

export function epochName(level) {
  return EPOCH_NAMES[Math.min(level, EPOCH_NAMES.length - 1)];
}

/** 从当前制程升到下一次飞升还差几级。 */
export function ascendRequirement(ascensions) {
  return FIRST_ASCEND_PROCESS + ASCEND_PROCESS_STEP * ascensions;
}

/** 当前制程够不够飞升。 */
export function canAscend(process, ascensions) {
  return Number(process) >= ascendRequirement(ascensions);
}

/** 一次飞升能涨几级纪元——一次攒够多级制程可以连升。 */
export function ascensionGain(process, ascensions) {
  let n = 0;
  while (n < MAX_ASCENSIONS - ascensions && Number(process) >= ascendRequirement(ascensions + n)) n += 1;
  return n;
}

/** 飞升后制程归零，但纪元永久 +gain。 */
export function ascendState(process, ascensions) {
  const gain = ascensionGain(process, ascensions);
  return { gain, process: gain > 0 ? 0 : Number(process), ascensions: ascensions + gain };
}

/* ---------- 飞升加成 ---------- */

export function ascensionBonuses(ascensions) {
  const n = Math.max(0, Number(ascensions) || 0);
  return {
    rate: Math.min(3, ASCEND_RATE_BONUS * n),
    offline: Math.min(0.5, ASCEND_OFFLINE_BONUS * n),
    cap: Math.min(150, ASCEND_CAP_BONUS * n),
    clock: Math.min(0.6, ASCEND_CLOCK_BONUS * n),
  };
}

/* ---------- 遗物 ---------- */

/**
 * 遗物在飞升到指定纪元时自动获得，之后永久持有。
 * 装备不消耗遗物本尊，只占一个装备位；换装备免费。
 */
export const RELICS = [
  {
    id: 'seed', name: '初始种子', epoch: 1,
    desc: '每一轮开局多送 3 台继电器。',
    effect: { startRelays: 3 },
  },
  {
    id: 'mirror', name: '折光镜', epoch: 2,
    desc: '离线效率额外 +15%。',
    effect: { offline: 0.15 },
  },
  {
    id: 'fan', name: '永动风扇', epoch: 3,
    desc: '温度上限 +40，散热速度 +5/秒。',
    effect: { cap: 40, cool: 5 },
  },
  {
    id: 'hourglass', name: '沙漏', epoch: 4,
    desc: '超频倍率 +0.5。',
    effect: { clock: 0.5 },
  },
  {
    id: 'loom', name: '编织机', epoch: 5,
    desc: '晶片获取 +50%。',
    effect: { chipGain: 0.5 },
  },
  {
    id: 'crown', name: '断层王冠', epoch: 6,
    desc: '产量 +40%。',
    effect: { rate: 0.4 },
  },
];

export const EQUIP_SLOTS = 3;

export function relicById(id) {
  return RELICS.find((r) => r.id === id) || null;
}

/** 某个纪元之前（含）能拿到的全部遗物 id。 */
export function relicsForAscensions(ascensions) {
  const n = Number(ascensions) || 0;
  return RELICS.filter((r) => r.epoch <= n).map((r) => r.id);
}

/** 飞升后新拿到哪些遗物。 */
export function newlyUnlockedRelics(ownedIds, ascensions) {
  const set = ownedIds instanceof Set ? ownedIds : new Set(ownedIds || []);
  return relicsForAscensions(ascensions).filter((id) => !set.has(id));
}

/** 装备/卸下某个遗物；不改变原数组。 */
export function toggleEquip(equipped, id) {
  const list = Array.isArray(equipped) ? equipped.slice(0, EQUIP_SLOTS) : [];
  if (!relicById(id)) return { ok: false, equipped: list, error: '没有这件遗物。' };
  if (list.includes(id)) {
    return { ok: true, equipped: list.filter((x) => x !== id), action: 'unequip' };
  }
  if (list.length >= EQUIP_SLOTS) {
    return { ok: false, equipped: list, error: `只能同时装备 ${EQUIP_SLOTS} 件遗物。` };
  }
  return { ok: true, equipped: [...list, id], action: 'equip' };
}

/** 已装备遗物的效果汇总。 */
export function equippedEffects(equipped) {
  const ids = Array.isArray(equipped) ? equipped : [];
  const sum = { rate: 0, offline: 0, cap: 0, cool: 0, clock: 0, chipGain: 0, startRelays: 0 };
  for (const id of ids) {
    const relic = relicById(id);
    if (!relic) continue;
    for (const key of Object.keys(sum)) {
      if (typeof relic.effect[key] === 'number') sum[key] += relic.effect[key];
    }
  }
  return sum;
}

/** 装备时是否真的持有该遗物。 */
export function canEquip(ownedIds, equipped, id) {
  const set = ownedIds instanceof Set ? ownedIds : new Set(ownedIds || []);
  if (!set.has(id)) return false;
  if ((equipped || []).includes(id)) return true;
  return (equipped || []).length < EQUIP_SLOTS;
}
