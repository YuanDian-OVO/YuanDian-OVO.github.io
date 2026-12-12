/**
 * 穿格 · 判定引擎
 *
 * 沿 x 轴均匀取 3000 个点，只关心两件事：
 *   1. 曲线不碰任何红格
 *   2. 每个绿格至少被穿过一次
 *
 * 「跑出棋盘」和「某点无定义」都不算失败——棋盘外面的部分直接喀掉不判，
 * 画布上也看不到。所以 x^2、tan x、log x、sqrt(x) 这些只在部分区间有意义的
 * 函数，都能拿来用：只要它们在盘内那段把活干完就行。
 *
 * 纯函数：给一条曲线和一张棋盘，返回结论。不碰 DOM。
 */

import { SAMPLES, XMIN, XMAX, cellAt, keyOf } from './levels.js';

/**
 * @param {object} level  makeLevel 的产物
 * @param {(x:number)=>number} fn  已解析的曲线
 * @returns {{ok:boolean, hit:Set<string>, firstRed:number|null,
 *            outsideCount:number, undefinedCount:number, inBoardCount:number,
 *            hitCount:number, targetCount:number, reason:'ok'|'red'|'miss'}}
 */
export function judge(level, fn) {
  const hit = new Set();
  let firstRed = null;
  let outsideCount = 0;
  let undefinedCount = 0;
  let inBoardCount = 0;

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
      // 出界：盘外那段不参与判定，既不扣分也不算错。
      outsideCount++;
      continue;
    }
    inBoardCount++;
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
  else if (hitCount < targetCount) reason = 'miss';

  return {
    ok: reason === 'ok',
    hit,
    firstRed,
    outsideCount,
    undefinedCount,
    inBoardCount,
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

/**
 * 盘外 / 无定义的点多不多，用来给一句「这些点被跳过了」的说明。
 * 只做事后提示，不影响成败。
 */
export function skippedNote(result) {
  // 整条曲线都在盘外时，explain() 已经把话说完了，不用再补一句统计。
  if (!result.inBoardCount) return '';
  const bits = [];
  if (result.outsideCount) bits.push(`${result.outsideCount} 个点在盘外`);
  if (result.undefinedCount) bits.push(`${result.undefinedCount} 个点无定义`);
  if (!bits.length) return '';
  return `${bits.join('，')}，这些位置跳过了。`;
}

/** 判定失败的说明文案 */
export function explain(result) {
  switch (result.reason) {
    case 'red':
      return `曲线进入禁区（约 x=${result.firstRed.toFixed(2)}）。红格一碰即失败。`;
    case 'miss': {
      const gap = result.targetCount - result.hitCount;
      if (!result.inBoardCount) return '曲线整段都在棋盘外，没有经过任何格子。试试让它在 −6 到 6 之间有值。';
      return `还差 ${gap} 个目标格没穿到。调整函数再试。`;
    }
    default:
      return '两条同时满足，通关。';
  }
}
