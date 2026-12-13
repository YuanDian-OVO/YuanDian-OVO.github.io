/**
 * 进位 CARRY · 自动化（二期）
 *
 * 自动温控和采购经理都是「用晶片买来的奖励」，不是自然退化出来的挂机。
 * 纯逻辑：只做解锁判定、购买结算和决策，不碰 DOM、不碰 localStorage。
 */

import { TIERS, unitCost, tierRate, coolerCost } from './economy.js';

export const AUTOMATIONS = [
  {
    id: 'thermal',
    name: '自动温控',
    desc: '温度降到 35% 自动超频，升到 82% 自动收手，不会宕机。',
    cost: 5,
    unlockProcess: 2,
  },
  {
    id: 'manager',
    name: '采购经理',
    desc: '每 1.5 秒自动买一次性价比最高的建筑；挑战禁散热器时不买散热器。',
    cost: 10,
    unlockProcess: 3,
  },
];

export function automationById(id) {
  return AUTOMATIONS.find((a) => a.id === id) || null;
}

export function automationUnlocked(id, process) {
  const a = automationById(id);
  return !!a && (Number(process) || 0) >= a.unlockProcess;
}

/** 返回 ok / error；晶片不够、没解锁、已经买过都会拒绝 */
export function buyAutomation(id, chips, process, owned) {
  const a = automationById(id);
  if (!a) return { ok: false, error: '没有这项自动化。' };
  if (owned?.[id]) return { ok: false, error: '已经解锁了。' };
  if (!automationUnlocked(id, process)) {
    return { ok: false, error: `制程 ${a.unlockProcess} 之后才能解锁。` };
  }
  if ((Number(chips) || 0) < a.cost) {
    return { ok: false, error: `晶片不够，需要 ${a.cost} 枚。` };
  }
  return { ok: true, chips: (Number(chips) || 0) - a.cost, id };
}

/** 自动温控的按住判定；手动按住时不会被它抢走控制权 */
export function autoThermalDecision(heat, cap, down, enabled) {
  if (!enabled || down) return false;
  if (heat >= cap * 0.82) return false;
  if (heat <= cap * 0.35) return true;
  return null; // 保持现状，避免在中间区间反复抖动
}

/**
 * 采购经理挑一次最划算的买入。
 * 建筑按「每秒产量增量 / 价格」排序，散热器在挑战禁用或已有 2 台时跳过。
 * 返回 null 表示现在没什么值得买的。
 */
export function autoBuyPick(state, { allowCoolers = true, now = Date.now(), lastAt = 0 } = {}) {
  if (now - lastAt < 1500) return null;
  let best = null;
  for (const tier of TIERS) {
    const n = state.owned?.[tier.id] || 0;
    const cost = unitCost(tier, n);
    if (cost > state.money) continue;
    const gain = tierRate(tier, n + 1) - tierRate(tier, n);
    const value = gain / cost;
    if (!best || value > best.value) best = { kind: 'tier', id: tier.id, cost, value };
  }
  if (allowCoolers && (state.coolers || 0) < 2) {
    const cost = coolerCost(state.coolers || 0);
    if (cost <= state.money && (!best || cost < best.cost * 2)) {
      // 散热器不直接产算力，但前两台的安全窗收益很大，优先补上。
      best = { kind: 'cooler', id: null, cost, value: Infinity };
    }
  }
  return best;
}
