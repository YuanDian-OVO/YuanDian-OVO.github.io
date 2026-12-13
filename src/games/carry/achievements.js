/**
 * 进位 CARRY · 成就系统
 *
 * 成就是把「本来就会做的事」和「偶尔失手的事」都记成进度，解锁后给永久小加成。
 * 纯逻辑：只根据一份统计快照判断哪些成就新解锁，不碰状态、不碰 DOM。
 */

import { TIERS } from './economy.js';

/**
 * check(stats) 返回 true 即解锁。
 * bonus 是永久加成，字段和 economy.js 的倍率对齐。
 */
export const ACHIEVEMENTS = [
  { id: 'first-buy', name: '第一笔', desc: '买下第 2 台继电器', check: (s) => (s.owned[1] || 0) >= 2, bonus: { rate: 0.01 } },
  { id: 'relay-10', name: '十全', desc: '拥有 10 台继电器', check: (s) => (s.owned[1] || 0) >= 10, bonus: { rate: 0.01 } },
  { id: 'relay-100', name: '继电器海洋', desc: '拥有 100 台继电器', check: (s) => (s.owned[1] || 0) >= 100, bonus: { rate: 0.02 } },
  { id: 'tier-2', name: '点亮灯丝', desc: '买下第一台真空管', check: (s) => (s.owned[2] || 0) >= 1, bonus: { rate: 0.01 } },
  { id: 'tier-4', name: '光刻开始', desc: '买下第一块集成电路', check: (s) => (s.owned[4] || 0) >= 1, bonus: { rate: 0.02 } },
  { id: 'tier-6', name: '流水线', desc: '买下第一个核心', check: (s) => (s.owned[6] || 0) >= 1, bonus: { rate: 0.03 } },
  { id: 'tier-8', name: '灯排到底', desc: '买下第一个数据中心', check: (s) => (s.owned[8] || 0) >= 1, bonus: { rate: 0.05 } },
  { id: 'all-tiers', name: '全线通电', desc: '八层世代各拥有至少一台', check: (s) => TIERS.every((t) => (s.owned[t.id] || 0) >= 1), bonus: { rate: 0.05 } },
  { id: 'cooler-5', name: '风冷静', desc: '拥有 5 台散热器', check: (s) => (s.coolers || 0) >= 5, bonus: { cap: 5 } },
  { id: 'cooler-20', name: '恒温机房', desc: '拥有 20 台散热器', check: (s) => (s.coolers || 0) >= 20, bonus: { cap: 10 } },
  { id: 'hold-10', name: '十秒真男人', desc: '单轮累计超频 10 秒', check: (s) => (s.holdSeconds || 0) >= 10, bonus: { clock: 0.02 } },
  { id: 'hold-60', name: '掌心熔炉', desc: '单轮累计超频 60 秒', check: (s) => (s.holdSeconds || 0) >= 60, bonus: { clock: 0.05 } },
  { id: 'hold-600', name: '不烫手', desc: '单轮累计超频 600 秒', check: (s) => (s.holdSeconds || 0) >= 600, bonus: { clock: 0.1 } },
  { id: 'edge-10', name: '贴着红线', desc: '在 90% 以上温度收手 10 次', check: (s) => (s.edgeStops || 0) >= 10, bonus: { cap: 5 } },
  { id: 'edge-50', name: '刀尖上跳舞', desc: '在 90% 以上温度收手 50 次', check: (s) => (s.edgeStops || 0) >= 50, bonus: { clock: 0.1 } },
  { id: 'shutdown-1', name: '冒烟了', desc: '第一次过热宕机', check: (s) => (s.shutdowns || 0) >= 1, bonus: { cap: 5 } },
  { id: 'shutdown-10', name: '烧习惯', desc: '累计宕机 10 次', check: (s) => (s.shutdowns || 0) >= 10, bonus: { cap: 10 } },
  { id: 'quest-1', name: '接单', desc: '完成第一张合约', check: (s) => (s.questsDone || 0) >= 1, bonus: { rate: 0.01 } },
  { id: 'quest-25', name: '老主顾', desc: '完成 25 张合约', check: (s) => (s.questsDone || 0) >= 25, bonus: { rate: 0.03 } },
  { id: 'quest-100', name: '包场', desc: '完成 100 张合约', check: (s) => (s.questsDone || 0) >= 100, bonus: { rate: 0.05 } },
  { id: 'chips-10', name: '第一把晶片', desc: '累计获得 10 枚晶片', check: (s) => (s.lifetimeChips || 0) >= 10, bonus: { clock: 0.02 } },
  { id: 'chips-100', name: '晶片富矿', desc: '累计获得 100 枚晶片', check: (s) => (s.lifetimeChips || 0) >= 100, bonus: { clock: 0.05 } },
  { id: 'quests-10', name: '合约熟手', desc: '完成 10 张合约', check: (s) => (s.questsDone || 0) >= 10, bonus: { rate: 0.02 } },
  { id: 'process-1', name: '微米时代', desc: '第一次制程重置', check: (s) => (s.process || 0) >= 1, bonus: { rate: 0.02 } },
  { id: 'process-3', name: '埃时代', desc: '制程达到 3 级', check: (s) => (s.process || 0) >= 3, bonus: { rate: 0.05 } },
  { id: 'earn-1e6', name: '百万算力', desc: '单轮累计产出 100 万', check: (s) => (s.earned || 0) >= 1e6, bonus: { rate: 0.02 } },
  { id: 'earn-1e9', name: '十亿算力', desc: '单轮累计产出 10 亿', check: (s) => (s.earned || 0) >= 1e9, bonus: { rate: 0.03 } },
  { id: 'challenge-1', name: '换个活法', desc: '完成第一个挑战', check: (s) => (s.completedChallenges || []).length >= 1, bonus: { rate: 0.02 } },
  { id: 'challenge-3', name: '三条路都走过', desc: '完成全部三个挑战', check: (s) => (s.completedChallenges || []).length >= 3, bonus: { rate: 0.05 } },
  { id: 'automation-2', name: '无人值守', desc: '解锁自动温控和采购经理', check: (s) => !!(s.automation?.thermal && s.automation?.manager), bonus: { clock: 0.05 } },
];

/** 新解锁的 id 数组；传入的是已经解锁过的 id 集合。 */
export function newlyUnlocked(ownedIds, stats) {
  const set = ownedIds instanceof Set ? ownedIds : new Set(ownedIds || []);
  return ACHIEVEMENTS.filter((a) => !set.has(a.id) && a.check(stats || {})).map((a) => a.id);
}

/** 把解锁集合折算成实际加成，上限避免叠到失控。 */
export function achievementBonuses(ownedIds) {
  const set = ownedIds instanceof Set ? ownedIds : new Set(ownedIds || []);
  const sum = { rate: 0, cap: 0, clock: 0 };
  for (const a of ACHIEVEMENTS) {
    if (!set.has(a.id)) continue;
    for (const key of Object.keys(sum)) {
      if (typeof a.bonus[key] === 'number') sum[key] += a.bonus[key];
    }
  }
  return { rate: Math.min(1, sum.rate), cap: Math.min(100, sum.cap), clock: Math.min(0.5, sum.clock) };
}

export function achievementById(id) {
  return ACHIEVEMENTS.find((a) => a.id === id) || null;
}
