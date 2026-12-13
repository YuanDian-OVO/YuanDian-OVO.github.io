/**
 * 进位「一期 + 二期」纯逻辑测试：node tests/test-carry-meta.mjs
 * 一期：合约推进/完成/过期、每日补给、晶片倍率、成就解锁与加成、存档迁移。
 * 二期：挑战解锁/目标/约束/奖励/进度、自动化购买与决策、v2→v3 迁移。
 */
import assert from 'node:assert/strict';
import {
  generateQuest, refillQuests, updateQuests, questDone, dayKey,
  claimDaily, dailyMultiplier, chipRateMultiplier,
  QUEST_DURATION_MS, QUEST_SLOTS, DAILY_RATE_BONUS,
} from '../src/games/carry/quests.js';
import {
  ACHIEVEMENTS, newlyUnlocked, achievementBonuses,
} from '../src/games/carry/achievements.js';
import {
  CHALLENGES, CHALLENGE_UNLOCK_PROCESS, challengesUnlocked, challengeGoal,
  challengeProgress, canBuyTier, coolersAllowed, heatFactor, challengeBonuses,
} from '../src/games/carry/challenges.js';
import {
  AUTOMATIONS, automationById, automationUnlocked, buyAutomation,
  autoThermalDecision, autoBuyPick,
} from '../src/games/carry/automation.js';
import { resetThreshold } from '../src/games/carry/economy.js';
import { freshState, normalizeState } from '../src/games/carry/storage.js';

const now = Date.UTC(2026, 11, 13, 5, 30, 0); // 北京时间 13:30
const seq = () => 0.1; // 固定随机源（落在 earn 分支）

// --- 合约 ---
const state = freshState();
state.owned[1] = 5;
const earn = {
  id: 'q1', kind: 'earn', title: '算力订单', desc: '', target: 10,
  progress: 0, expiresAt: now + QUEST_DURATION_MS, reward: {}, seen: [],
};
const r1 = updateQuests([earn], { earned: 4, holdMs: 0, bought: [] }, now);
assert.equal(r1.quests.length, 1);
assert.equal(r1.completed.length, 0);
assert.equal(r1.quests[0].progress, 4);
const r2 = updateQuests(r1.quests, { earned: 6, questCash: 2, holdMs: 0, bought: [] }, now);
assert.equal(r2.completed.length, 1);
assert.equal(questDone(r2.completed[0]), true);
assert.equal(earn.progress, 0); // 不改动原对象

const buyKinds = {
  id: 'q2', kind: 'buyKinds', target: 2, progress: 0, seen: [1],
  expiresAt: now + QUEST_DURATION_MS,
};
const r3 = updateQuests([buyKinds], { bought: [2, 2, 3] }, now);
assert.equal(r3.completed.length, 1);
assert.equal(r3.completed[0].seen.length, 3);

const hold = {
  id: 'q3', kind: 'hold', target: 5, progress: 4.4,
  expiresAt: now + QUEST_DURATION_MS,
};
const r4 = updateQuests([hold], { holdMs: 700 }, now);
assert.equal(r4.completed.length, 1);

const expired = { ...earn, expiresAt: now };
const r5 = updateQuests([expired], { earned: 999 }, now);
assert.equal(r5.expired.length, 1);
assert.equal(r5.quests.length, 0);

const quests = refillQuests([], state, 100, now, seq);
assert.equal(quests.length, QUEST_SLOTS);
assert.ok(quests.every((q) => q.expiresAt === now + QUEST_DURATION_MS));
assert.equal(generateQuest(state, 100, now, seq).kind, 'earn');

// --- 每日补给 ---
const today = dayKey(now);
assert.equal(today, '2026-12-13');
const claim = claimDaily({ day: '', claimed: false }, now);
assert.equal(claim.ok, true);
const claimed = { day: claim.day, claimed: true };
assert.equal(claimDaily(claimed, now).ok, false);
assert.equal(claimDaily(claimed, now + 86400_000).ok, true);
assert.equal(dailyMultiplier(claimed, now), 1 + DAILY_RATE_BONUS);
assert.equal(dailyMultiplier(claimed, now + 86400_000), 1);

// --- 晶片 ---
assert.equal(chipRateMultiplier(0), 1);
assert.equal(chipRateMultiplier(10), 1.2);
assert.equal(chipRateMultiplier(999), 1.5); // 封顶 25 枚

// --- 成就 ---
const stats = {
  owned: { 1: 12, 2: 1, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 },
  coolers: 1, process: 0, earned: 0, lifetimeChips: 0,
  holdSeconds: 0, edgeStops: 0, shutdowns: 0, questsDone: 0,
};
const got = newlyUnlocked([], stats);
assert.ok(got.includes('relay-10'));
assert.ok(!got.includes('tier-8'));
assert.ok(newlyUnlocked(got, stats).length === 0);
const bonus = achievementBonuses(got);
assert.ok(bonus.rate > 0);
assert.ok(bonus.cap >= 0 && bonus.clock >= 0);
assert.equal(achievementBonuses(['x']).rate, 0); // 未知 id 忽略
assert.equal(ACHIEVEMENTS.length >= 20, true);

// --- 存档迁移（version 1 → 2） ---
const oldState = { owned: { 1: 3 }, coolers: 1, process: 0, money: 5, earned: 0, lifetime: 0, best: 0 };
const migrated = normalizeState(oldState);
assert.equal(migrated.chips, 0);
assert.deepEqual(migrated.achievements, []);
assert.deepEqual(migrated.quests, []);
assert.equal(migrated.stats.shutdowns, 0);
assert.equal(migrated.daily.claimed, false);

// --- 二期：挑战 ---
assert.equal(CHALLENGES.length, 3);
assert.equal(challengesUnlocked(CHALLENGE_UNLOCK_PROCESS), true);
assert.equal(challengesUnlocked(0), false);
assert.equal(challengeGoal('no-coolers', 1), Math.ceil(resetThreshold(1)));
assert.equal(challengeGoal('odd-tiers', 1), Math.ceil(resetThreshold(1) * 1.5));
assert.equal(challengeGoal('hot-runs', 2), Math.ceil(resetThreshold(2) * 2));
assert.equal(canBuyTier('odd-tiers', 1), true);
assert.equal(canBuyTier('odd-tiers', 2), false);
assert.equal(coolersAllowed('no-coolers'), false);
assert.equal(coolersAllowed('odd-tiers'), true);
assert.equal(heatFactor('hot-runs'), 2);
assert.equal(heatFactor(null), 1);
const challengeState = { process: 1, earned: challengeGoal('no-coolers', 1) };
const prog = challengeProgress('no-coolers', challengeState);
assert.equal(prog.done, true);
assert.equal(prog.pct, 100);
assert.equal(challengeProgress('no-coolers', { process: 1, earned: 0 }).done, false);
assert.equal(challengeProgress(null, challengeState), null);
const allRewards = challengeBonuses(CHALLENGES.map((c) => c.id));
assert.equal(allRewards.rate, 0.05); // no-coolers
assert.equal(allRewards.cap, 5);    // odd-tiers
assert.equal(allRewards.clock, 0.05); // hot-runs
assert.deepEqual(challengeBonuses(['nope']), { rate: 0, cap: 0, clock: 0 });

// --- 二期：自动化 ---
assert.equal(AUTOMATIONS.length, 2);
assert.equal(automationById('thermal').cost, 5);
assert.equal(automationUnlocked('thermal', 1), false);
assert.equal(automationUnlocked('thermal', 2), true);
const buy = buyAutomation('thermal', 10, 2, {});
assert.equal(buy.ok, true);
assert.equal(buy.chips, 5);
assert.equal(buyAutomation('thermal', 10, 2, { thermal: true }).ok, false);
assert.equal(buyAutomation('thermal', 10, 1, {}).ok, false);
assert.equal(buyAutomation('thermal', 3, 2, {}).ok, false);
assert.equal(buyAutomation('nope', 10, 2, {}).ok, false);
const cap = 100;
assert.equal(autoThermalDecision(20, cap, false, true), true);
assert.equal(autoThermalDecision(90, cap, false, true), false);
assert.equal(autoThermalDecision(50, cap, false, true), null);
assert.equal(autoThermalDecision(20, cap, true, true), false);
// 已有 5 台继电器时，15→~31 的增量性价比已低于散热器，经理会先补散热器。
const buyState = { money: 1e6, owned: { 1: 5, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 }, coolers: 0 };
const pick = autoBuyPick(buyState, { now: 10000, lastAt: 8000 });
assert.equal(pick.kind, 'cooler'); // 前两台散热器优先
const pickCoolersOff = autoBuyPick(buyState, { allowCoolers: false, now: 10000, lastAt: 8000 });
assert.equal(pickCoolersOff.kind, 'tier');
assert.equal(autoBuyPick(buyState, { now: 9000, lastAt: 8000 }), null); // 冷却中

// --- 存档迁移（v2 → v3，一期字段保留） ---
const v2 = {
  owned: { 1: 3 }, coolers: 1, process: 0, money: 5, earned: 0, lifetime: 0, best: 0,
  chips: 7, lifetimeChips: 7, achievements: ['relay-10'], daily: { day: '2026-12-13', claimed: true },
};
const v3 = normalizeState(v2);
assert.deepEqual(v3.completedChallenges, []);
assert.equal(v3.activeChallenge, null);
assert.deepEqual(v3.automation, { thermal: false, manager: false });
assert.equal(v3.chips, 7); // v2 字段没丢
assert.ok(v3.achievements.includes('relay-10'));
const v3Full = normalizeState({
  ...v2, completedChallenges: ['no-coolers', 'no-coolers', 'bogus'],
  activeChallenge: 'hot-runs', automation: { thermal: true, manager: 'yes' },
});
assert.deepEqual(v3Full.completedChallenges, ['no-coolers']); // 去重 + 未知丢弃
assert.equal(v3Full.activeChallenge, 'hot-runs');
assert.deepEqual(v3Full.automation, { thermal: true, manager: false });

console.log('carry meta tests: ALL PASS');
