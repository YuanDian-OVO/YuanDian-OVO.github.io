// 斗地主引擎单测：node tools/doudizhu-engine-test.mjs
import {
  DECK, createGame, applyAction, viewFor, identify, beats, enumeratePlays, legalMoves,
  rankOf, suitOf, sortCards, nextSeat, comboLabel,
} from '../src/games/doudizhu/engine.js';

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) pass++;
  else {
    fail++;
    console.error('✗ ' + msg);
  }
}
function eq(actual, expected, msg) {
  ok(JSON.stringify(actual) === JSON.stringify(expected), `${msg} → 实际 ${JSON.stringify(actual)}，期望 ${JSON.stringify(expected)}`);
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
// 某个点数拿 n 张（取前 n 个 id）
function ids(rank, n = 1) {
  if (rank === 16) return [52];
  if (rank === 17) return [53];
  const start = (rank - 3) * 4;
  return Array.from({ length: n }, (_, i) => start + i);
}
function flat(list) {
  return list.flat();
}

// ---------- 牌与点数 ----------
{
  ok(rankOf(0) === 3 && rankOf(51) === 15, 'rankOf 3..2');
  ok(rankOf(52) === 16 && rankOf(53) === 17, 'rankOf 大小王');
  ok(suitOf(0) === 0 && suitOf(51) === 3 && suitOf(52) === -1, 'suitOf');
  eq(sortCards([3, 0, 51, 52, 53, 7]), [53, 52, 51, 7, 0, 3], '手牌从大到小排序');
  ok(nextSeat(2) === 0 && nextSeat(0) === 1, 'nextSeat 循环');
}

// ---------- identify 牌型 ----------
{
  eq(identify([0]), { type: 'single', len: 1, rank: 3 }, '单张');
  eq(identify(ids(3, 2)), { type: 'pair', len: 2, rank: 3 }, '对子');
  eq(identify(ids(3, 3)), { type: 'triple', len: 3, rank: 3 }, '三张');
  eq(identify(ids(3, 4)), { type: 'bomb', len: 4, rank: 3 }, '炸弹');
  eq(identify([52, 53]), { type: 'rocket', len: 2, rank: 17 }, '王炸');
  eq(identify(ids(3, 3).concat(ids(4, 1))), { type: 'triple_single', len: 4, rank: 3 }, '三带一');
  eq(identify(ids(5, 1).concat(ids(3, 3))), { type: 'triple_single', len: 4, rank: 3 }, '三带一（顺序无关）');
  eq(identify(ids(3, 3).concat(ids(4, 2))), { type: 'triple_pair', len: 5, rank: 3 }, '三带二');
  eq(identify(ids(9, 3).concat(ids(4, 2))), { type: 'triple_pair', len: 5, rank: 9 }, '三带二（主体取三张）');
  ok(identify([0, 1, 4, 5]) === null, '两对不成牌型');
  ok(identify([0, 1, 4]) === null, '对子+单张不成牌型');
  ok(identify([0, 1, 2, 3, 4]) === null, '四张+一张不成牌型');
  ok(identify([0, 0]) === null, '重复牌无效');
  ok(identify([]) === null, '空牌无效');
}

{
  const straight5 = flat([3, 4, 5, 6, 7].map((r) => ids(r, 1))); // 3-7
  eq(identify(straight5), { type: 'straight', len: 5, rank: 7 }, '顺子 3-7');
  const straight12 = flat([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map((r) => ids(r, 1)));
  eq(identify(straight12)?.type, 'straight', '顺子 3-A 十二张');
  ok(identify(flat([10, 11, 12, 13, 14, 15].map((r) => ids(r, 1)))) === null, '顺子不能带 2');
  ok(identify(flat([11, 12, 13, 14, 15].map((r) => ids(r, 1)))) === null, '顺子不能带 2（J-2）');
  ok(identify([0, 4, 8, 12]) === null, '四张顺子不成立');
  ok(identify([0, 4, 8, 12, 20]) === null, '不连续的五张不成立');
  ok(identify([0, 4, 8, 16, 20]) === null, '顺子缺一张不成立');

  const pairs = flat([3, 4, 5].map((r) => ids(r, 2)));
  eq(identify(pairs), { type: 'pair_straight', len: 6, rank: 5 }, '连对 334455');
  ok(identify(flat([3, 4].map((r) => ids(r, 2)))) === null, '两连对不成立');
  ok(identify(flat([13, 14, 15].map((r) => ids(r, 2)))) === null, '连对不能带 2');
  ok(identify(flat([3, 4, 5].map((r) => ids(r, 2))).concat([0])) === null, '连对多一张不成立');
}

{
  const plane = flat([3, 4].map((r) => ids(r, 3)));
  eq(identify(plane), { type: 'plane', len: 6, rank: 4 }, '飞机 333444');
  eq(identify(flat([3, 4, 5].map((r) => ids(r, 3)))), { type: 'plane', len: 9, rank: 5 }, '三连飞机 333444555');
  ok(identify(flat([3, 4].map((r) => ids(r, 3))).concat(ids(9, 3))) === null, '333444999 不连续，不是飞机');
  ok(identify(flat([3, 5].map((r) => ids(r, 3))).concat([])) === null, '不连续的三张不成立');

  const ps = flat([3, 4].map((r) => ids(r, 3))).concat([ids(9, 1)[0], ids(13, 1)[0]]);
  eq(identify(ps), { type: 'plane_single', len: 8, rank: 4 }, '飞机带单 333444 + 9 + K');
  const psPair = flat([3, 4].map((r) => ids(r, 3))).concat(ids(9, 2));
  eq(identify(psPair)?.type, 'plane_single', '飞机带两张同点单牌（对子当两张单牌）');
  const psHell = flat([3, 4].map((r) => ids(r, 3))).concat(ids(9, 3));
  ok(identify(psHell) === null, '飞机带单不能是九张（长度不匹配）');
  const psBomb = flat([3, 4].map((r) => ids(r, 3))).concat(ids(9, 4));
  ok(identify(psBomb) === null, '飞机带单的带牌不能含炸弹');
  const psJokers = flat([3, 4].map((r) => ids(r, 3))).concat([52, 53]);
  ok(identify(psJokers) === null, '飞机带单的带牌不能是双王');
  const pp = flat([3, 4].map((r) => ids(r, 3))).concat(ids(9, 2), ids(13, 2));
  eq(identify(pp), { type: 'plane_pair', len: 10, rank: 4 }, '飞机带对 333444 + 99 + KK');
  ok(identify(flat([3, 4].map((r) => ids(r, 3))).concat(ids(9, 3), ids(13, 1))) === null, '飞机带对不能拆成单张');
}

{
  const quad = ids(5, 4);
  eq(identify(quad.concat(ids(3, 1), ids(12, 1))), { type: 'four_two_single', len: 6, rank: 5 }, '四带二（两张单牌）');
  eq(identify(quad.concat(ids(3, 2))), { type: 'four_two_single', len: 6, rank: 5 }, '四带二（一对当两张单牌）');
  ok(identify(quad.concat([52, 53])) === null, '四带二不能带双王');
  ok(identify(quad.concat(ids(3, 4))) === null, '四带二不能带另一个炸弹');
  eq(identify(quad.concat(ids(3, 2), ids(8, 2))), { type: 'four_two_pair', len: 8, rank: 5 }, '四带两对');
  ok(identify(quad.concat(ids(3, 2), ids(14, 1), ids(12, 1))) === null, '四带两对不能带两个单张');
  ok(identify(quad.concat(ids(3, 4))) === null, '四带两对不能带炸弹');
  ok(identify(ids(3, 4).concat(ids(4, 4))) !== null, '两个炸弹的组合按飞机带单解析也没问题');
}

// ---------- beats ----------
{
  const single = (r) => identify([ids(r, 1)[0]]);
  const pair = (r) => identify(ids(r, 2));
  const bomb = (r) => identify(ids(r, 4));
  const straight = (...rs) => identify(flat(rs.map((r) => ids(r, 1))));
  ok(beats(single(4), single(3)), '大单张压小单张');
  ok(!beats(single(3), single(4)), '小单张压不过大单张');
  ok(!beats(pair(14), single(3)), '对子不能压单张');
  ok(!beats(single(17), bomb(3)), '大王单张压不过炸弹');
  ok(beats(bomb(3), pair(15)), '炸弹压对子 2');
  ok(beats(bomb(4), bomb(3)) && !beats(bomb(3), bomb(4)), '大炸弹压小炸弹');
  ok(beats(identify([52, 53]), bomb(15)), '王炸压 2 的炸弹');
  ok(!beats(bomb(4), identify([52, 53])), '炸弹压不过王炸');
  ok(!beats(identify([52, 53]), identify([52, 53])), '王炸压不过王炸');
  const st57 = straight(3, 4, 5, 6, 7);
  const st68 = straight(4, 5, 6, 7, 8);
  ok(beats(st68, st57), '同长顺子比最大牌');
  ok(!beats(straight(3, 4, 5, 6, 7, 8), st57), '不同长度顺子不能互压');
  ok(!beats(st57, pair(3)), '顺子不能压对子');
  ok(beats(single(15), single(14)) && !beats(single(14), single(15)), '2 大于 A');
  ok(beats(single(16), single(15)) && beats(single(17), single(16)), '大小王顺序');
  ok(beats(identify(ids(4, 3).concat(ids(3, 1))), identify(ids(3, 3).concat(ids(4, 1)))), '三带一比主体点数');
  ok(beats(identify(flat([5, 6].map((r) => ids(r, 3))).concat(ids(9, 2), ids(10, 2))), identify(flat([4, 5].map((r) => ids(r, 3))).concat(ids(3, 2), ids(8, 2)))), '飞机带对比主体最大');
}

// ---------- 发牌 ----------
{
  for (const seed of [1, 2, 3, 99, 12345]) {
    const s = createGame(mulberry32(seed));
    eq(s.hands.map((h) => h.length), [17, 17, 17], `发牌 17×3（seed ${seed}）`);
    ok(s.bottom.length === 3, '底牌三张');
    const all = s.hands.flat().concat(s.bottom).sort((a, b) => a - b);
    eq(all.join(','), DECK.join(','), '一副牌 54 张不重不漏');
    ok(s.phase === 'bid' && s.bidStage === 'call' && s.landlord === null, '开局进入叫地主');
    ok(s.turn === s.first && s.first >= 0 && s.first <= 2, '第一个叫牌座位合法');
    eq(s.multiplier, 1, '初始倍数 1');
  }
}

// ---------- 流程：全不叫 → 重新发牌 ----------
{
  const s = createGame(mulberry32(7));
  for (let i = 0; i < 3; i++) {
    const r = applyAction(s, s.turn, { t: 'no-call' }, mulberry32(100 + i));
    ok(r.ok, '不叫动作成功');
    if (i < 2) ok(s.history.length === i + 1 && s.bidPasses === i + 1, '不叫计数');
  }
  eq(s.redeals, 1, '三家都不叫：重新发牌');
  eq(s.phase, 'bid', '重新发牌后回到叫地主');
  eq(s.history[s.history.length - 1].t, 'redeal', '历史记录 redeal');
  eq(s.hands.map((h) => h.length), [17, 17, 17], '重发后各家 17 张');
  ok(s.history.length === 1, '重发后历史清了只留 redeal');
}

// ---------- 叫地主 → 不抢 ----------
{
  const s = createGame(mulberry32(11));
  const first = s.turn;
  const second = nextSeat(first);
  const third = nextSeat(second);
  ok(applyAction(s, first, { t: 'call' }).ok, '叫地主');
  ok(s.bidStage === 'rob' && s.calledBy === first && s.turn === second, '叫地主后进入抢地主');
  ok(applyAction(s, s.turn, { t: 'no-rob' }).ok && s.turn === third, '下家不抢，轮到再下家');
  ok(applyAction(s, s.turn, { t: 'no-rob' }).ok, '再下家也不抢');
  ok(s.landlord === first, '叫地主者成为地主');
  ok(s.phase === 'double' && s.turn === first, '进入加倍阶段，地主先选');
  eq(s.hands[first].length, 20, '地主拿到底牌 20 张');
  for (const c of s.bottom) ok(s.hands[first].includes(c), '底牌已经在地主手里');
  eq(s.multiplier, 1, '无人抢地主，倍数还是 1');
  eq(s.doubles, [null, null, null], '加倍状态清零');
}

// ---------- 有人抢地主 ----------
{
  const s = createGame(mulberry32(12));
  const a = s.turn;
  const b = nextSeat(a);
  const c = nextSeat(b);
  applyAction(s, a, { t: 'call' });
  applyAction(s, b, { t: 'rob' });
  ok(s.calledBy === b && s.multiplier === 2, '抢地主：叫牌者变更，倍数 ×2');
  applyAction(s, c, { t: 'no-rob' });
  ok(s.turn === a && s.bidStage === 'rob', '轮回到原叫牌者继续表态');
  applyAction(s, a, { t: 'no-rob' });
  ok(s.phase === 'double' && s.landlord === b, '两家不抢后，抢地主者当地主');
  eq(s.multiplier, 2, '抢地主的倍数保留');
  eq(s.hands[b].length, 20, '新地主的 20 张');
  eq(s.hands[a].length, 17, '原叫牌者还回 17 张（没拿底牌）');
}

// ---------- 抢地主有上限：三家各表态一次就结束 ----------
{
  const s = createGame(mulberry32(12));
  const a = s.turn;
  applyAction(s, a, { t: 'call' });
  ok(applyAction(s, nextSeat(a), { t: 'rob' }).ok, '下家抢地主');
  ok(applyAction(s, nextSeat(nextSeat(a)), { t: 'rob' }).ok, '再下家也抢地主');
  ok(s.bidStage === 'rob' && s.turn === a, '轮到原叫牌者最后一次表态');
  ok(applyAction(s, a, { t: 'rob' }).ok, '原叫牌者抢回');
  ok(s.phase === 'double' && s.landlord === a && s.bidStage === null, '三次表态后结束，最后抢的人当地主');
  eq(s.multiplier, 8, '三抢 ×8');
  eq(s.hands[a].length, 20, '最后抢的人拿底牌');
  ok(applyAction(s, a, { t: 'rob' }).ok === false, '抢地主阶段已经结束');
}

// ---------- 加倍 → 出牌 ----------
{
  const s = createGame(mulberry32(13));
  const a = s.turn;
  applyAction(s, a, { t: 'call' });
  applyAction(s, s.turn, { t: 'no-rob' });
  applyAction(s, s.turn, { t: 'no-rob' });
  ok(s.phase === 'double' && s.turn === a, '加倍阶段从地主开始');
  ok(applyAction(s, a, { t: 'double', yes: true }).ok, '地主加倍');
  ok(s.multiplier === 2 && s.doubles[a] === true, '加倍 ×2');
  const b = nextSeat(a);
  ok(s.turn === b, '下家选加倍');
  ok(applyAction(s, b, { t: 'double', yes: false }).ok && s.doubles[b] === false, '下家不加倍');
  ok(s.turn === nextSeat(b), '再下家选加倍');
  ok(applyAction(s, nextSeat(b), { t: 'double', yes: true }).ok, '再下家加倍');
  ok(s.phase === 'play' && s.turn === a, '全部选完进入出牌，地主先出');
  ok(s.lastPlay === null && s.passes === 0, '出牌阶段干净');
  eq(s.multiplier, 4, '两次加倍 ×4');
  ok(applyAction(s, s.turn, { t: 'double', yes: true }).ok === false || s.phase === 'over', '不能重复加倍');
}

// ---------- 跟牌、过牌、新一轮、春天/反春计分 ----------
function rig(hands, opts = {}) {
  const s = createGame(mulberry32(500));
  s.phase = 'play';
  s.bidStage = null;
  s.landlord = opts.landlord ?? 0;
  s.turn = opts.turn ?? s.landlord;
  s.hands = hands.map((h) => sortCards(h));
  s.doubles = [false, false, false];
  s.multiplier = 1;
  s.plays = [0, 0, 0];
  s.history = [];
  s.lastPlay = null;
  s.passes = 0;
  s.result = null;
  s.bombs = 0;
  s.rocket = 0;
  return s;
}

{
  const s = rig([[0, 4], [8, 12], [16, 20]]);
  ok(!applyAction(s, 1, { t: 'play', cards: [8] }).ok, '不是你的轮次不能出');
  ok(!applyAction(s, 0, { t: 'pass' }).ok, '新一轮不能过牌');
  ok(!applyAction(s, 0, { t: 'play', cards: [8] }).ok, '不能出别人手里的牌');
  ok(applyAction(s, 0, { t: 'play', cards: [0] }).ok, '地主出单张 3');
  eq(s.history.at(-1).combo.type, 'single', '历史记录牌型');
  ok(!applyAction(s, 1, { t: 'play', cards: [8, 12] }).ok && s.history.length === 1, '牌型不同压不过上家且不改状态');
  ok(applyAction(s, 1, { t: 'play', cards: [8] }).ok, '下家出 5 压 3');
  ok(applyAction(s, 2, { t: 'play', cards: [16] }).ok, '再下家用 7 压 5');
  ok(!applyAction(s, 0, { t: 'play', cards: [4] }).ok, '地主 4 压不过 7');
  ok(applyAction(s, 0, { t: 'pass' }).ok && s.passes === 1, '地主不要');
  ok(applyAction(s, 1, { t: 'pass' }).ok && s.passes === 0 && s.lastPlay === null && s.turn === 2, '两家不要后清空 lastPlay，回到出牌者');
  ok(applyAction(s, 2, { t: 'play', cards: [20] }).ok, '玩家 2 出最后一张牌');
  ok(s.phase === 'over' && s.result.winner === 2, '出完最后一手即胜利');
  ok(s.result.landlordWin === false && s.result.antiSpring === true && s.result.spring === false, '反春成立');
  eq(s.result.multiplier, 2, '反春 ×2');
  eq(s.result.unit, 2, 'unit = base×multiplier');
  eq(s.result.scores, [-4, 2, 2], '农民胜的得分');
  ok(!applyAction(s, 0, { t: 'play', cards: [0] }).ok, '结束后不能再操作');
  eq(s.history.at(-1).t, 'over', '历史记录 over');
}

{
  const s = rig([[0], [4, 8], [12, 16]]);
  ok(applyAction(s, 0, { t: 'play', cards: [0] }).ok, '春天：地主一口气出完');
  ok(s.result.landlordWin === true && s.result.spring === true, '春天成立');
  eq(s.result.multiplier, 2, '春天 ×2');
  eq(s.result.scores, [4, -2, -2], '地主春天得分');
  eq(s.hands[0].length, 0, '地主手牌清空');
}

{
  const s = rig([[ids(3, 4)[0], ids(3, 4)[1], ids(3, 4)[2], ids(3, 4)[3], 44], [36, 40], [41, 45]]);
  ok(applyAction(s, 0, { t: 'play', cards: ids(3, 4) }).ok, '打出炸弹');
  ok(s.bombs === 1 && s.multiplier === 2, '炸弹使倍数 ×2');
  ok(s.turn === 1 && s.passes === 0, '炸弹后轮到下家');
  ok(applyAction(s, 1, { t: 'pass' }).ok && applyAction(s, 2, { t: 'pass' }).ok, '两家不要炸弹');
  ok(s.turn === 0 && s.lastPlay === null, '炸弹收回牌权');
  ok(applyAction(s, 0, { t: 'play', cards: [44] }).ok, '地主再出 A 并走完');
  ok(s.phase === 'over' && s.result.landlordWin && s.result.spring, '炸弹 + 春天，地主胜');
  eq(s.result.multiplier, 4, '炸弹、春天共 ×4');
  eq(s.result.scores, [8, -4, -4], '炸弹 + 春天的得分');
}

{
  const s = rig([[40, 44], [41, 45], [42, 48]]);
  // 火箭
  s.hands[0] = [52, 53, 44];
  ok(applyAction(s, 0, { t: 'play', cards: [52, 53] }).ok, '王炸可以打出');
  ok(s.rocket === 1 && s.multiplier === 2, '王炸 ×2');
  ok(applyAction(s, 1, { t: 'pass' }).ok && applyAction(s, 2, { t: 'pass' }).ok, '王炸无人能压');
  ok(s.turn === 0 && !s.lastPlay, '王炸后回到自己');
  ok(applyAction(s, 0, { t: 'play', cards: [44] }).ok, '出 A 后手牌清空');
  ok(s.phase === 'over' && s.result.winner === 0, '地主获胜');
}

// ---------- enumeratePlays ----------
{
  const hand = [...ids(3, 4), ...ids(4, 2), ...ids(5, 2), ...ids(6, 1), ...ids(7, 1), 52, 53];
  const plays = enumeratePlays(hand);
  const types = new Set(plays.map((p) => p.combo.type));
  for (const t of ['single', 'pair', 'triple', 'bomb', 'rocket', 'triple_single', 'triple_pair', 'straight', 'pair_straight', 'four_two_single']) {
    ok(types.has(t), `enumeratePlays 能列出 ${t}（${comboLabel({ type: t })}）`);
  }
  // 列出来的每手牌都要能通过 identify，且张数正确
  for (const m of plays) {
    ok(identify(m.cards) !== null, '列出的牌必须合法');
    ok(m.combo.len === m.cards.length, 'len 等于张数');
    ok(m.cards.every((c) => hand.includes(c)), '列出的牌都在手里');
  }
  const keys = plays.map((p) => p.cards.slice().sort((a, b) => a - b).join(','));
  ok(new Set(keys).size === keys.length, '列出的牌组不重复');
  const bomb = plays.find((p) => p.combo.type === 'bomb');
  ok(bomb && bomb.cards.length === 4, '炸弹候选是四张 3');
  const passable = enumeratePlays([0, 4, 8]).length;
  ok(passable === 3, '只有单张候选');
  const noPlays = enumeratePlays([]);
  ok(noPlays.length === 0, '空手牌无候选');
  const legal = legalMoves({ phase: 'play', turn: 1, hand: [8, 12], lastPlay: { combo: { type: 'single', len: 1, rank: 5 } } }, 1);
  ok(legal.length === 1 && legal[0].cards[0] === 12, 'legalMoves 只留下能压过的（单 7 压 5）');
  const legal2 = legalMoves({ phase: 'play', turn: 1, hand: [8, 12], lastPlay: { combo: { type: 'pair', len: 2, rank: 14 } } }, 1);
  ok(legal2.length === 0, '压不过就没有合法出牌');
  const legal3 = legalMoves({ phase: 'play', turn: 1, hand: [...ids(3, 4), 52, 53], lastPlay: { combo: { type: 'single', len: 1, rank: 17 } } }, 1);
  ok(legal3.length === 2 && legal3.some((m) => m.combo.type === 'bomb') && legal3.some((m) => m.combo.type === 'rocket'), '炸弹和王炸能压大王单张');
}

// ---------- 随机对局 fuzz ----------
let fuzzGames = 0;
let fuzzPlays = 0;
let fuzzMaxMult = 1;
for (let seed = 1; seed <= 300; seed++) {
  const rng = mulberry32(seed * 7919);
  const s = createGame(rng);
  let steps = 0;
  try {
    while (s.phase !== 'over' && steps++ < 4000) {
      const seat = s.turn;
      let action;
      if (s.phase === 'bid') {
        const r = rng();
        if (s.bidStage === 'call') action = r < 0.5 ? { t: 'call' } : { t: 'no-call' };
        else action = r < 0.2 ? { t: 'rob' } : { t: 'no-rob' };
      } else if (s.phase === 'double') {
        action = { t: 'double', yes: rng() < 0.25 };
      } else {
        const view = viewFor(s, seat);
        const moves = legalMoves(view, seat);
        if (moves.length === 0 || (s.lastPlay && rng() < 0.22)) action = { t: 'pass' };
        else action = { t: 'play', cards: moves[Math.floor(rng() * moves.length)].cards };
      }
      const r = applyAction(s, seat, action, rng);
      if (!r.ok) throw new Error(`seed ${seed} seat ${seat} action ${JSON.stringify(action).slice(0, 60)}: ${r.error}`);
      if (s.phase === 'play') fuzzPlays++;
    }
    ok(s.phase === 'over', `随机局 seed ${seed} 能结束（steps ${steps}）`);
    if (s.phase === 'over') {
      fuzzGames++;
      ok(s.result.scores.reduce((a, b) => a + b, 0) === 0, `seed ${seed} 得分守恒`);
      ok(s.result.unit === s.multiplier, `seed ${seed} unit=multiplier`);
      ok(s.hands[s.result.winner].length === 0, `seed ${seed} 赢家手牌为空`);
      fuzzMaxMult = Math.max(fuzzMaxMult, s.multiplier);
      // 结束后任何动作都必须被拒绝
      ok(!applyAction(s, s.turn, { t: 'pass' }).ok, '结束后动作被拒');
      // 公共视角下每家手牌张数与 state 一致
      const v = viewFor(s, 0);
      eq(v.hand.length, s.hands[0].length, 'view.hand 长度正确');
      ok(!('hands' in v), 'view 不泄露其他玩家手牌');
    }
  } catch (e) {
    fail++;
    console.error('✗ ' + e.message);
  }
}

console.log(`\n斗地主引擎单测：${pass} 通过，${fail} 失败（随机对局 ${fuzzGames} 局，出牌步数 ${fuzzPlays}，最大倍数 ${fuzzMaxMult}）`);
process.exit(fail ? 1 : 0);
