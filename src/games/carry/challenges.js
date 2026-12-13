/**
 * 进位 CARRY · 挑战模式（二期）
 *
 * 挑战是一次「带限制的重开」：本轮建筑清零、制程不变，玩家在约束下重新攒算力。
 * 达成目标就永久解锁一份专属加成；随时可以退出，不会卡住进度。
 * 纯逻辑：只判断规则、目标和奖励，不碰 DOM、不碰存档。
 */

import { resetThreshold } from './economy.js';

/** 制程 1 之后开放挑战——前期先让玩家学会按住/松手再说 */
export const CHALLENGE_UNLOCK_PROCESS = 1;

/**
 * goal 是相对制程门槛的倍数：
 * 裸机 ×1（和普通重置同长度），奇数世代 ×1.5，烫手山芋 ×2。
 * reward 与成就共用同一套加成字段（rate / cap / clock）。
 */
export const CHALLENGES = [
  {
    id: 'no-coolers',
    name: '裸机',
    desc: '不许买散热器，全靠手感贴着红线收手。',
    rule: '禁用散热器',
    goal: 1,
    reward: { rate: 0.05 },
    rewardText: '永久产量 +5%',
    coolersAllowed: false,
    heatFactor: 1,
    tierFilter: null,
  },
  {
    id: 'odd-tiers',
    name: '奇数纪元',
    desc: '只能买奇数世代：继电器、晶体管、核心、集群。',
    rule: '禁用偶数世代',
    goal: 1.5,
    reward: { cap: 5 },
    rewardText: '永久温度上限 +5',
    coolersAllowed: true,
    heatFactor: 1,
    tierFilter: 'odd',
  },
  {
    id: 'hot-runs',
    name: '烫手山芋',
    desc: '超频升温翻倍，宕机来得更勤。',
    rule: '升温速度 ×2',
    goal: 2,
    reward: { clock: 0.05 },
    rewardText: '永久超频倍率 +5%',
    coolersAllowed: true,
    heatFactor: 2,
    tierFilter: null,
  },
];

export function challengeById(id) {
  return CHALLENGES.find((c) => c.id === id) || null;
}

export function challengesUnlocked(process) {
  return (Number(process) || 0) >= CHALLENGE_UNLOCK_PROCESS;
}

/** 目标算力：随制程水涨船高，挑战永远不会因为进度推进而变得没意义 */
export function challengeGoal(id, process) {
  const ch = challengeById(id);
  if (!ch) return Infinity;
  return Math.ceil(resetThreshold(Math.max(0, Number(process) || 0)) * ch.goal);
}

/** 当前挑战的进度快照；没有活跃挑战时返回 null */
export function challengeProgress(id, state) {
  const ch = challengeById(id);
  if (!ch || !state) return null;
  const goal = challengeGoal(id, state.process);
  const earned = Number(state.earned) || 0;
  return {
    challenge: ch,
    goal,
    earned,
    pct: Math.min(100, (earned / goal) * 100),
    done: earned >= goal,
  };
}

/** 约束：某个世代能不能买 */
export function canBuyTier(id, tierId) {
  const ch = challengeById(id);
  if (!ch) return true;
  if (ch.tierFilter === 'odd') return Number(tierId) % 2 === 1;
  return true;
}

/** 约束：散热器能不能买 */
export function coolersAllowed(id) {
  const ch = challengeById(id);
  return !ch || ch.coolersAllowed !== false;
}

/** 约束：升温倍率 */
export function heatFactor(id) {
  const ch = challengeById(id);
  return ch ? ch.heatFactor || 1 : 1;
}

/** 已完成挑战折算成永久加成，和成就走同一套字段 */
export function challengeBonuses(doneIds) {
  const set = doneIds instanceof Set ? doneIds : new Set(doneIds || []);
  const sum = { rate: 0, cap: 0, clock: 0 };
  for (const ch of CHALLENGES) {
    if (!set.has(ch.id)) continue;
    for (const key of Object.keys(sum)) {
      if (typeof ch.reward[key] === 'number') sum[key] += ch.reward[key];
    }
  }
  return { rate: Math.min(0.5, sum.rate), cap: Math.min(20, sum.cap), clock: Math.min(0.25, sum.clock) };
}
