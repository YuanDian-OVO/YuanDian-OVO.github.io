/**
 * 函数棋 · 判定引擎
 *
 * 沿 x 轴均匀取 3000 个点，检查三件事：
 *   1. 每个点都落在棋盘内
 *   2. 曲线不碰任何红格
 *   3. 每个绿格至少被穿过一次
 *
 * 纯函数：给一条曲线和一张棋盘，返回结论。不碰 DOM。
 */

import { SAMPLES, XMIN, XMAX, cellAt, keyOf } from './levels.js';

/**
 * @param {object} level  makeLevel 的产物
 * @param {(x:number)=>number} fn  已解析的曲线
 * @returns {{ok:boolean, hit:Set<string>, firstRed:number|null, firstOut:number|null,
 *            undefinedCount:number, hitCount:number, targetCount:number,
 *            reason:'ok'|'red'|'out'|'undefined'|'miss'}}
 */
export function judge(level, fn) {
  const hit = new Set();
  let firstRed = null;
  let firstOut = null;
  let undefinedCount = 0;

  for (let i = 0; i < SAMPLES; i++) {
    const x = XMIN + ((XMAX - XMIN) * i) / (SAMPLES - 1);
    let y;
    try {
      y = fn(x);
    } catch (e) {
      y = NaN;
    }
    if (!Number.isFinite(y)) {
      undefinedCount++;
      continue;
    }
    const c = cellAt(x, y);
    if (!c) {
      if (firstOut === null) firstOut = x;
      continue;
    }
    const k = keyOf(c[0], c[1]);
    if (level.reds.has(k)) {
      if (firstRed === null) firstRed = x;
    }
    if (level.targets.has(k)) hit.add(k);
  }

  const hitCount = hit.size;
  const targetCount = level.targets.size;
  let reason = 'ok';
  if (firstRed !== null) reason = 'red';
  else if (firstOut !== null) reason = 'out';
  else if (undefinedCount) reason = 'undefined';
  else if (hitCount < targetCount) reason = 'miss';

  return {
    ok: reason === 'ok',
    hit,
    firstRed,
    firstOut,
    undefinedCount,
    hitCount,
    targetCount,
    reason,
  };
}

/**
 * 通关奖励：基础分 + 表达式长度奖励 + 少用提示奖励
 * 表达式越短给得越多，最多 90；提示每少用一条加 8 分，最多 24。
 */
export function scoreFor({ endless, expr, hintsUsed }) {
  const base = endless ? 140 : 100;
  const shortBonus = Math.max(0, 45 - Math.floor(expr.length / 3)) * 2;
  const hintBonus = Math.max(0, 3 - hintsUsed) * 8;
  return { base, shortBonus, hintBonus, total: base + shortBonus + hintBonus };
}

/** 判定失败的说明文案 */
export function explain(result) {
  switch (result.reason) {
    case 'red':
      return `曲线进入禁区（约 x=${result.firstRed.toFixed(2)}）。红格一碰即失败。`;
    case 'out':
      return `曲线在 x≈${result.firstOut.toFixed(2)} 越出棋盘。需要全程留在边界内。`;
    case 'undefined':
      return `函数在部分位置无定义（${result.undefinedCount} 个采样点）。避开除以 0 或负数开方。`;
    case 'miss':
      return `安全通过，但还差 ${result.targetCount - result.hitCount} 个目标格。调整函数再试。`;
    default:
      return '三条同时满足，通关。';
  }
}
