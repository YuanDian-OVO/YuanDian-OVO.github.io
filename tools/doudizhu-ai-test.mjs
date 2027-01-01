// 斗地主 AI 单测：node tools/doudizhu-ai-test.mjs
import { createGame, applyAction, viewFor } from '../src/games/doudizhu/engine.js';
import { aiDecide, handStrength, estimateTurns, AI_LEVELS } from '../src/games/doudizhu/ai.js';

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) pass++;
  else {
    fail++;
    console.error('✗ ' + msg);
  }
}
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function ids(rank, n = 1) {
  if (rank === 16) return [52];
  if (rank === 17) return [53];
  const start = (rank - 3) * 4;
  return Array.from({ length: n }, (_, i) => start + i);
}

// ---------- estimateTurns ----------
{
  ok(estimateTurns([]) === 0, '空手牌 0 手');
  ok(estimateTurns([0]) === 1, '单张 1 手');
  ok(estimateTurns(ids(3, 2)) === 1, '对子 1 手');
  ok(estimateTurns(ids(3, 3).concat(ids(4, 1))) === 1, '三带一 1 手');
  ok(estimateTurns(ids(3, 3).concat(ids(4, 2))) === 1, '三带二 1 手');
  ok(estimateTurns([0, 4, 8, 12, 16]) === 1, '顺子 1 手');
  ok(estimateTurns([0, 1, 4, 5, 8, 9]) === 1, '连对 1 手');
  ok(estimateTurns(ids(3, 4)) === 1, '炸弹 1 手');
  ok(estimateTurns([52, 53]) === 1, '王炸 1 手');
  ok(estimateTurns(ids(3, 3).concat(ids(4, 3))) === 1, '飞机 1 手');
  ok(estimateTurns(ids(3, 3).concat(ids(4, 3), ids(5, 1), ids(6, 1))) === 1, '飞机带单 1 手');
  ok(estimateTurns([0, 49, 52]) === 3, '三张互不搭的单牌 3 手');
  ok(estimateTurns(ids(3, 4).concat(ids(4, 1))) === 2, '炸弹加一张单牌算 2 手');
}

// ---------- handStrength ----------
{
  const strong = [...ids(3, 4), ...ids(15, 4), ...ids(14, 4), 52, 53, ...ids(4, 3)];
  const weak = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 5, 9, 13, 17, 21];
  ok(handStrength(strong) > handStrength(weak) + 10, '强牌的手牌强度明显高于弱牌');
  ok(handStrength([52, 53]) > handStrength([0, 1]) + 5, '王炸加成');
  ok(handStrength(ids(3, 4)) > handStrength(ids(3, 3)), '炸弹有加成');
}

// ---------- 叫地主 / 加倍 ----------
{
  const strongHand = [...ids(15, 4), ...ids(14, 4), ...ids(13, 4), 52, 53, ...ids(12, 4)];
  const weakHand = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 5, 9, 13, 17, 21];
  for (const level of AI_LEVELS) {
    ok(aiDecide({ phase: 'bid', bidStage: 'call', bidPasses: 0, hand: strongHand }, 1, level).t === 'call', `强牌叫地主（${level}）`);
    ok(aiDecide({ phase: 'bid', bidStage: 'call', bidPasses: 0, hand: weakHand }, 1, level).t === 'no-call', `弱牌不叫（${level}）`);
    ok(aiDecide({ phase: 'bid', bidStage: 'rob', bidPasses: 0, hand: strongHand }, 1, level).t === 'rob', `强牌抢地主（${level}）`);
    ok(aiDecide({ phase: 'bid', bidStage: 'rob', bidPasses: 0, hand: weakHand }, 1, level).t === 'no-rob', `弱牌不抢（${level}）`);
    const d = aiDecide({ phase: 'double', hand: strongHand }, 1, level);
    ok(d.t === 'double' && typeof d.yes === 'boolean', `加倍动作格式正确（${level}）`);
    ok(d.yes === true, `强牌加倍（${level}）`);
    const d2 = aiDecide({ phase: 'double', hand: weakHand }, 1, level);
    ok(d2.yes === false, `弱牌不加倍（${level}）`);
  }
}

// ---------- 出牌行为 ----------
{
  const playView = (over) => ({
    phase: 'play', turn: 1, landlord: 0, hand: [44], counts: [5, 1, 7],
    lastPlay: { seat: 0, cards: [31], combo: { type: 'single', len: 1, rank: 10 } },
    ...over,
  });
  const v = playView({});
  for (const level of AI_LEVELS) {
    const a = aiDecide(v, 1, level, mulberry32(1));
    ok(a.t === 'play' && a.cards.length === 1 && a.cards[0] === 44, `AI 会出最后一张能赢的牌（${level}）`);
  }
  // 不能乱压队友
  const teammateView = {
    phase: 'play', turn: 1, landlord: 0, counts: [9, 4, 2],
    hand: [24, 25, 40, 41],
    lastPlay: { seat: 2, cards: [0], combo: { type: 'single', len: 1, rank: 3 } },
  };
  for (const level of ['medium', 'hard']) {
    const a = aiDecide(teammateView, 1, level, () => 0.99);
    ok(a.t === 'pass', `不压队友（${level}）`);
  }
  const easyMistake = aiDecide(teammateView, 1, 'easy', () => 0.01);
  ok(easyMistake.t === 'play', '简单 AI 偶尔会误压队友（可控随机）');
  const easySafe = aiDecide(teammateView, 1, 'easy', () => 0.99);
  ok(easySafe.t === 'pass', '简单 AI 大多时候也不压队友');

  // 地主该压就压
  const landlordView = {
    phase: 'play', turn: 0, landlord: 0, counts: [2, 7, 7],
    hand: [24, 25],
    lastPlay: { seat: 1, cards: [4], combo: { type: 'single', len: 1, rank: 4 } },
  };
  for (const level of ['medium', 'hard']) {
    const a = aiDecide(landlordView, 0, level, mulberry32(2));
    ok(a.t === 'play' && a.cards.length === 1, `对手出小单张会跟（${level}）`);
  }

  // 不轻易炸：不是紧急情况，炸弹留着
  const bombViewNotUrgent = {
    phase: 'play', turn: 0, landlord: 0, counts: [7, 8, 8],
    hand: [...ids(3, 4), 4],
    lastPlay: { seat: 1, cards: [44], combo: { type: 'single', len: 1, rank: 14 } },
  };
  for (const level of ['medium', 'hard']) {
    const a = aiDecide(bombViewNotUrgent, 0, level, () => 0.5);
    ok(a.t === 'pass', `不紧急时不交炸弹（${level}）`);
  }
  const bombViewUrgent = { ...bombViewNotUrgent, counts: [0, 1, 8] };
  const urgent = aiDecide(bombViewUrgent, 0, 'hard', () => 0.5);
  ok(urgent.t === 'play' && urgent.cards.length === 4, '对手只剩一张时用炸弹拦');

  // 领出：有大牌时不出乱牌；最简单的检查——返回的牌确实在手里且合法
  const leadView = {
    phase: 'play', turn: 0, landlord: 0, counts: [17, 17, 17],
    hand: [...ids(3, 2), ...ids(4, 2), ...ids(5, 2), ...ids(6, 2), ...ids(7, 2), ...ids(8, 2), ...ids(9, 2), 52, 53, 48, 49],
  };
  for (const level of AI_LEVELS) {
    const a = aiDecide(leadView, 0, level, mulberry32(5));
    ok(a.t === 'play' && a.cards.length > 0 && a.cards.every((c) => leadView.hand.includes(c)), `领出合法（${level}）`);
  }
  // 只剩一手牌时必须领出能赢的
  const v2 = { phase: 'play', turn: 2, landlord: 0, counts: [4, 2, 5], hand: ids(9, 2), lastPlay: null };
  const a2 = aiDecide(v2, 2, 'hard', () => 0.5);
  ok(a2.t === 'play' && a2.cards.length === 2, '领出会直接走完');
}

// ---------- 三档 AI 自对弈：能正常打完、无非法动作 ----------
const started = Date.now();
for (const level of AI_LEVELS) {
  let done = 0;
  let steps = 0;
  let redeals = 0;
  let landlordWins = 0;
  let maxMult = 1;
  let maxTurns = 0;
  for (let seed = 1; seed <= 120; seed++) {
    const rng = mulberry32(seed * 104729 + level.length);
    const state = createGame(rng);
    const t0 = Date.now();
    let n = 0;
    try {
      while (state.phase !== 'over' && n < 5000) {
        const seat = state.turn;
        const view = viewFor(state, seat);
        const action = aiDecide(view, seat, level, rng);
        if (!action || typeof action.t !== 'string') throw new Error('AI 没有返回动作');
        const r = applyAction(state, seat, action, rng);
        if (!r.ok) throw new Error(`seed ${seed} seat ${seat} ${JSON.stringify(action).slice(0, 80)} → ${r.error}`);
        n++;
      }
      if (state.phase !== 'over') throw new Error('5000 步内没打完：' + JSON.stringify(state).slice(0, 200));
      done++;
      steps += n;
      redeals += state.redeals;
      landlordWins += state.result.landlordWin ? 1 : 0;
      maxMult = Math.max(maxMult, state.multiplier);
      maxTurns = Math.max(maxTurns, Date.now() - t0);
    } catch (e) {
      fail++;
      console.error('✗ ' + e.message);
    }
  }
  ok(done === 120, `${level} AI 自对弈 120 局全部完成（完成 ${done}）`);
  console.log(`  [${level}] 120 局完成，平均 ${(steps / 120).toFixed(1)} 步/局，重新发牌 ${redeals} 次，地主胜率 ${((landlordWins / 120) * 100).toFixed(1)}%，最大倍数 ${maxMult}，最慢一局 ${maxTurns}ms`);
}

// 确定性：同 seed 同样动作
{
  const rngA = mulberry32(777);
  const rngB = mulberry32(777);
  const s = createGame(rngA);
  const v = viewFor(s, s.turn);
  const a = JSON.stringify(aiDecide(v, s.turn, 'hard', rngA));
  const b = JSON.stringify(aiDecide(v, s.turn, 'hard', rngB));
  ok(a === b, '同随机种子同动作（确定性）');
}

console.log(`\n斗地主 AI 单测：${pass} 通过，${fail} 失败（耗时 ${((Date.now() - started) / 1000).toFixed(1)}s）`);
process.exit(fail ? 1 : 0);
