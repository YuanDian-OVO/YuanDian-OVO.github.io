/**
 * 进位 CARRY · 合约与每日补给
 *
 * 合约（quests）是「重置之间那几分钟」的短期目标：常驻三张，90 秒一轮，
 * 做完或超时立刻换新的。纯逻辑，不碰 DOM、不碰 localStorage。
 *
 * 每日补给是一个留存钩子：每天第一次打开给一点晶片和当日 +10% 产量。
 */

import { TIERS } from './economy.js';

export const QUEST_DURATION_MS = 90 * 1000;
export const QUEST_SLOTS = 3;

export const DAILY_CHIPS = 1;
export const DAILY_RATE_BONUS = 0.1;
/** 晶片商店：每枚晶片 +2% 产量，最多计入 25 枚。 */
export const CHIP_RATE_BONUS = 0.02;
export const CHIP_BONUS_CAP = 25;

const pick = (list, rng) => list[Math.min(list.length - 1, Math.floor(rng() * list.length))];

/** 新合约长什么样。rate 用来把「产出」目标缩放到当前量级。 */
export function generateQuest(state, rate, now = Date.now(), rng = Math.random) {
  const kind = pick(['earn', 'own', 'hold', 'buyKinds'], rng);
  const cash = Math.max(10, Math.round(rate * 8));
  const base = {
    id: `q-${now}-${Math.floor(rng() * 1e9)}`,
    kind,
    progress: 0,
    seen: [],
    expiresAt: now + QUEST_DURATION_MS,
    reward: { chips: 1, cash },
  };

  if (kind === 'earn') {
    const target = Math.max(20, Math.round(rate * (QUEST_DURATION_MS / 1000) * 0.55));
    return { ...base, title: '算力订单', desc: `90 秒内累计产出 ${target.toLocaleString('en-US')} 算力`, target };
  }
  if (kind === 'own') {
    const candidates = TIERS.filter((t) => (state.owned?.[t.id] || 0) < 20);
    const tier = pick(candidates.length ? candidates : TIERS, rng);
    const target = Math.min(20, (state.owned?.[tier.id] || 0) + 3);
    return { ...base, title: `扩容 · ${tier.name}`, desc: `拥有 ${target} 台${tier.name}`, target, tier: tier.id };
  }
  if (kind === 'hold') {
    const target = 6 + Math.floor(rng() * 7);
    return { ...base, title: '持续超频', desc: `累计按住超频 ${target} 秒`, target };
  }
  const target = 2 + (rng() < 0.35 ? 1 : 0);
  return { ...base, title: '采购清单', desc: `买下 ${target} 种不同世代`, target };
}

/** 补齐到三张。done/expired 的由调用方先剔除。 */
export function refillQuests(active, state, rate, now = Date.now(), rng = Math.random) {
  const quests = (active || []).filter((q) => q && q.expiresAt > now).slice(0, QUEST_SLOTS);
  while (quests.length < QUEST_SLOTS) quests.push(generateQuest(state, rate, now, rng));
  return quests;
}

export function questDone(q) {
  if (!q) return false;
  if (q.kind === 'buyKinds') return (q.seen || []).length >= q.target;
  return (q.progress || 0) >= q.target;
}

/**
 * 推进一帧。ctx 里的 earned/holdMs 是这一帧的增量，bought 是这一帧买的世代 id。
 * 返回新数组，不改动传入的合约。
 */
export function updateQuests(active, ctx, now = Date.now()) {
  const quests = [];
  const completed = [];
  const expired = [];
  for (const q of active || []) {
    if (!q) continue;
    if (q.expiresAt <= now) {
      expired.push(q);
      continue;
    }
    let next = q;
    if (q.kind === 'earn') {
      // 奖励的现金也算进「累计产出」，否则完成订单后进度会自己倒退。
      next = { ...q, progress: (q.progress || 0) + (ctx.earned || 0) + (ctx.questCash || 0) };
    } else if (q.kind === 'own') {
      const count = Math.max(ctx.owned?.[q.tier] || 0, q.progress || 0);
      next = { ...q, progress: count };
    } else if (q.kind === 'hold') {
      next = { ...q, progress: (q.progress || 0) + (ctx.holdMs || 0) / 1000 };
    } else if (q.kind === 'buyKinds' && (ctx.bought || []).length) {
      next = { ...q, seen: [...new Set([...(q.seen || []), ...ctx.bought])] };
    }
    if (questDone(next)) completed.push(next);
    else quests.push(next);
  }
  return { quests, completed, expired };
}

/** 本地日期键，跨时区、跨夏令时都按玩家自己的「今天」算。 */
export function dayKey(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 纯函数：告诉调用方能不能领；发奖由调用方做。 */
export function claimDaily(daily, now = new Date()) {
  const day = dayKey(now);
  if (daily?.day === day && daily?.claimed) return { ok: false, day };
  return { ok: true, day, chips: DAILY_CHIPS, rateBonus: DAILY_RATE_BONUS };
}

/** 当日有效的小加成；没领或不是今天都是 1。 */
export function dailyMultiplier(daily, now = new Date()) {
  const day = dayKey(now);
  return daily?.claimed && daily.day === day ? 1 + DAILY_RATE_BONUS : 1;
}

/** 晶片是跨轮保留的货币，存着就有加成，不设消耗入口。 */
export function chipRateMultiplier(chips = 0) {
  const count = Math.min(CHIP_BONUS_CAP, Math.max(0, Number(chips) || 0));
  return 1 + CHIP_RATE_BONUS * count;
}

/** 合约完成给多少现金：按当前速率缩放，后期也不至于毛毛雨。 */
export function questCashReward(rate) {
  return Math.max(10, Math.round(Math.max(1, Number(rate) || 0) * 8));
}
