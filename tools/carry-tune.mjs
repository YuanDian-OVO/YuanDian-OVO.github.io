/**
 * 调参脚本：模拟「进位」前 8 小时，看八个世代分别在什么时候被买到。
 *
 * 策略模拟两种玩家：
 *   A. 懒玩家：每次只买一层里最便宜的那台（有钱就买，不挑）
 *   B. 效率玩家：每次买「每块钱换来的产量最高」的那台
 *
 * 只跑数字，不碰浏览器。跑完打印一张表，看节奏有没有断档。
 */
import {
  TIERS, unitCost, tierRate, baseRate, coolerCost, heatCap, resetThreshold,
} from '../src/games/carry/economy.js';

const HOURS = 8;
const DT = 0.25; // 秒，太小会很慢，0.25 够精确

function bestBuy(owned, budget, strategy) {
  let best = null;
  for (const tier of TIERS) {
    const n = owned[tier.id] || 0;
    const price = unitCost(tier, n);
    if (price > budget) continue;
    const gain = tierRate(tier, n + 1) - tierRate(tier, n);
    if (strategy === 'lazy') {
      if (!best || price < best.price) best = { tier, price, gain };
    } else {
      const eff = gain / price;
      if (!best || eff > best.eff) best = { tier, price, gain, eff };
    }
  }
  return best;
}

function run(strategy) {
  const owned = {};
  for (const t of TIERS) owned[t.id] = 0;
  owned[1] = 1; // 开局送一只继电器，否则 cash 与 rate 同时为 0，永远买不起第一台
  let cash = 0;
  let t = 0;
  let earned = 0;
  const resets = {};
  const firstBuy = {};
  const reachTen = {};
  const marks = [];
  let lastMilestone = 0;

  while (t < HOURS * 3600) {
    const tick = baseRate(owned) * DT;
    cash += tick;
    earned += tick;
    t += DT;

    // 第一次重置的时间点单独记：门槛 RESET_BASE
    if (!resets.first && earned >= resetThreshold(0)) resets.first = t;
    for (let lv = 1; lv < 4; lv += 1) {
      if (!resets['lv' + lv] && earned >= resetThreshold(lv)) resets['lv' + lv] = t;
    }

    // 每帧都尝试买（钱够就买），用 while 防止漏掉连续能买的
    let guard = 0;
    while (guard < 500) {
      guard += 1;
      const pick = bestBuy(owned, cash, strategy);
      if (!pick) break;
      cash -= pick.price;
      owned[pick.tier.id] += 1;
      if (firstBuy[pick.tier.id] === undefined) firstBuy[pick.tier.id] = t;
      if (owned[pick.tier.id] === 10 && reachTen[pick.tier.id] === undefined) {
        reachTen[pick.tier.id] = t;
      }
      if (pick.tier.id > lastMilestone) lastMilestone = pick.tier.id;
    }

    // 每到整分钟记一次总产量，看曲线是不是指数
    if (Math.abs(t % 60) < DT / 2) marks.push({ t, rate: baseRate(owned), earned });
  }

  return { owned, cash, firstBuy, reachTen, marks, rate: baseRate(owned), resets };
}

function fmtTime(s) {
  if (s < 60) return `${s.toFixed(0)}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m${Math.round(s % 60)}s`;
  return `${(s / 3600).toFixed(2)}h`;
}

for (const strategy of ['lazy', 'efficient']) {
  const r = run(strategy);
  console.log(`\n=== 策略 ${strategy} ===`);
  console.log('层'.padEnd(10), '首次买到', '  买满10台');
  for (const tier of TIERS) {
    const a = r.firstBuy[tier.id];
    const b = r.reachTen[tier.id];
    console.log(
      tier.name.padEnd(8),
      (a === undefined ? '—' : fmtTime(a)).padStart(8),
      (b === undefined ? '—' : fmtTime(b)).padStart(10),
    );
  }
  console.log('8 小时后：每秒', r.rate.toExponential(2), ' 手头现金', r.cash.toExponential(2));
  console.log('各层数量：', Object.entries(r.owned).map(([k, v]) => `${k}:${v}`).join(' '));
  console.log('第一次够重置门槛：', r.resets.first ? fmtTime(r.resets.first) : '8 小时内没到');
  for (let lv = 1; lv < 4; lv += 1) {
    console.log(`  制程 ${lv} 门槛 ${resetThreshold(lv).toExponential(2)}  首次达到 ${r.resets['lv' + lv] ? fmtTime(r.resets['lv' + lv]) : '—'}`);
  }
}

console.log('\n=== 前 10 分钟产量曲线（效率策略）===');
const r = run('efficient');
for (const m of r.marks.filter((x) => x.t <= 600)) {
  const bar = '#'.repeat(Math.min(60, Math.max(0, Math.round(Math.log10(m.rate + 1) * 10))));
  console.log(fmtTime(m.t).padStart(7), String(Math.round(m.rate)).padStart(9), bar);
}

console.log('\n=== 累计产出（效率策略）===');
for (const m of r.marks.filter((x) => [60,300,600,900,1200,1800,2400,3600,7200,14400].includes(Math.round(x.t)))) {
  console.log(fmtTime(m.t).padStart(8), '累计', m.earned.toExponential(2).padStart(10), ' 速率', m.rate.toExponential(2));
}
