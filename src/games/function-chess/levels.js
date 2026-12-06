/**
 * 函数棋 · 关卡层
 *
 * 只管「棋盘长什么样」——一堆绿色目标格、一堆红色禁区。
 * 不碰 DOM、不碰 localStorage，纯数据进纯数据出。
 *
 * 棋盘坐标系：x ∈ [−6, 6]，y ∈ [−5, 5]，切成 12 × 10 格。
 */

import { parse } from './expr.js';

export const W = 12;
export const H = 10;
export const XMIN = -6;
export const XMAX = 6;
export const YMIN = -5;
export const YMAX = 5;
export const SAMPLES = 3000;

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** 世界坐标 → 格子下标；出界返回 null */
export function cellAt(x, y) {
  if (!Number.isFinite(y) || x < XMIN || x > XMAX || y < YMIN || y > YMAX) return null;
  return [clamp(Math.floor(x - XMIN), 0, W - 1), clamp(Math.floor(y - YMIN), 0, H - 1)];
}

export const keyOf = (c, r) => c + ',' + r;

/** 32 位种子伪随机，同一 seed 永远生成同一张棋盘 */
export function mulberry32(a) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 12 道固定关卡。expr 是标准答案，hints 是三条提示。 */
export const specs = [
  { name: '起步线', expr: '0.8x', diff: '热身', hints: ['一条过原点的直线就够了。', '先观察左下到右上的目标排列，斜率略缓于 1。', '尝试 y=0.8x。'] },
  { name: '错位接应', expr: '0.5x+1', diff: '入门', hints: ['还是直线，但斜率比上一关缓。', '它在 y 轴上的截距是 1。', '试试 y=x/2+1。'] },
  { name: '碗形轨迹', expr: 'x^2/8-2', diff: '入门', hints: ['这条曲线关于 y 轴对称。', '最低点在 (0,−2)。', '尝试开口向上的二次函数。'] },
  { name: '折线假象', expr: 'abs(x)/2-2', diff: '进阶', hints: ['图像有一个尖尖的最低点。', '左右两边互为镜像。', '用绝对值函数构造 V 形。'] },
  { name: '潮汐', expr: '1.6sin(x/1.5)', diff: '进阶', hints: ['这是周期曲线，中心线经过原点。', '振幅略大于 1，周期比 sin(x) 长。', '尝试 1.6sin(x/1.5)。'] },
  { name: '缓慢转向', expr: '0.025x^3-0.4x', diff: '进阶', hints: ['它是奇函数，原点两侧中心对称。', '中间会有一个小波谷和一个小波峰。', '试试低系数三次项减去一次项。'] },
  { name: '双峰之间', expr: '2cos(x/2)', diff: '高手', hints: ['从 y 轴看，它在最高处起步。', '振幅是 2，周期约为 4π。', '尝试 2cos(x/2)。'] },
  { name: '根号漫步', expr: 'sqrt(abs(x))-1.5', diff: '高手', hints: ['两边对称，原点附近是最低处。', '向两侧增长，但增长得越来越慢。', '试试 sqrt(abs(x)) 再整体下移。'] },
  { name: '拍频', expr: '1.5sin(x)+0.12x', diff: '高手', hints: ['波浪的中线不是水平线，而是缓慢上升。', '正弦波叠加一个小斜率。', '尝试 1.5sin(x)+0.12x。'] },
  { name: '涟漪碗', expr: '0.12x^2-2.5+0.3sin(2x)', diff: '专家', hints: ['整体像开口向上的浅碗，碗底带细波纹。', '二次项系数很小，波纹频率更高。', '试试 0.12x²−2.5，再叠加 0.3sin(2x)。'] },
  { name: '斜坡波', expr: '2sin(x/2)+0.15x', diff: '专家', hints: ['周期较长的波浪，平均走势缓慢向上。', '最大振幅约 2。', '尝试 2sin(x/2)+0.15x。'] },
  { name: '终局：交织', expr: '1.5cos(x/2)+0.35sin(2x)', diff: '终局', hints: ['慢波与快波叠加；从 y 轴附近的高点开始。', '第二项频率是第一项的 4 倍左右。', '试试 1.5cos(x/2)+0.35sin(2x)。'] },
];

const DEFAULT_HINTS = [
  '先观察绿色目标的位置，猜测曲线的大致趋势。',
  '尝试不同的基础函数组合。',
  '用键盘输入表达式，预览曲线后再提交。',
];

/**
 * 造一张棋盘
 * 目标格固定在 6 个 x 采样点上；禁区从「曲线不经过、且离目标不远」的格子里随机挑。
 * index 为 -1 表示无尽模式（多挑一个红格）。
 */
export function makeLevel(spec, index, seed) {
  let fn;
  try {
    fn = parse(spec.expr);
  } catch (e) {
    fn = () => 0;
  }

  const targets = new Set();
  const visited = new Set();
  const xs = [-5.5, -3.5, -1.5, 0.5, 2.5, 4.5];
  for (const x of xs) {
    const c = cellAt(x, fn(x));
    if (c) targets.add(keyOf(c[0], c[1]));
  }
  for (let i = 0; i < SAMPLES; i++) {
    const x = XMIN + ((XMAX - XMIN) * i) / (SAMPLES - 1);
    const c = cellAt(x, fn(x));
    if (c) visited.add(keyOf(c[0], c[1]));
  }

  // 候选禁区：没被曲线经过、离某个目标格曼哈顿距离不超过 3
  const candidates = [];
  for (let c = 0; c < W; c++) {
    for (let r = 0; r < H; r++) {
      const k = keyOf(c, r);
      if (targets.has(k) || visited.has(k)) continue;
      let d = 99;
      for (const t of targets) {
        const [tc, tr] = t.split(',').map(Number);
        d = Math.min(d, Math.abs(c - tc) + Math.abs(r - tr));
      }
      if (d <= 3) candidates.push(k);
    }
  }

  const rand = mulberry32(seed >>> 0);
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  const reds = new Set(candidates.slice(0, Math.min(index >= 0 ? 6 : 7, candidates.length)));

  return {
    name: spec.name,
    expr: spec.expr,
    hints: spec.hints || DEFAULT_HINTS,
    diff: spec.diff || '随机挑战',
    targets,
    reds,
    seed,
    index,
  };
}

/** 按关卡下标造关卡，seed 固定 → 每次进来棋盘一样 */
export function levelFor(index) {
  const i = clamp(index, 0, specs.length - 1);
  return makeLevel(specs[i], i, 0xabc100 + i * 191);
}

/** 无尽模式：按 seed 随机挑一种题型，再随机一组系数 */
export function randomSpec(seed) {
  const rand = mulberry32(seed >>> 0);
  const kind = Math.floor(rand() * 5);
  if (kind === 0) {
    const m = rand() * 0.54 - 0.27;
    const b = rand() * 2.4 - 1.2;
    return {
      name: '无尽 · 斜线',
      expr: `${m.toFixed(2)}x${b >= 0 ? '+' : ''}${b.toFixed(2)}`,
      diff: '随机挑战',
      hints: ['尝试一次函数，图像大致是一条斜线。', '观察目标格的升降趋势来判断斜率。', '形式为 y=mx+b。'],
    };
  }
  if (kind === 1) {
    const a = 0.035 + rand() * 0.035;
    const c = -1.8 + rand() * 0.7;
    return {
      name: '无尽 · 浅碗',
      expr: `${a.toFixed(3)}x^2${c >= 0 ? '+' : ''}${c.toFixed(2)}`,
      diff: '随机挑战',
      hints: ['这是开口向上的浅抛物线。', '图像关于 y 轴对称，顶点靠近中间。', '尝试 ax²+c。'],
    };
  }
  if (kind === 2) {
    const a = 1.1 + rand() * 0.9;
    const b = 0.55 + rand() * 0.45;
    const c = rand() * 0.7 - 0.35;
    return {
      name: '无尽 · 波形',
      expr: `${a.toFixed(2)}sin(${b.toFixed(2)}x${c >= 0 ? '+' : ''}${c.toFixed(2)})`,
      diff: '随机挑战',
      hints: ['这是以 x 轴附近为中线的周期波。', '振幅大约在 1 到 2 之间。', '尝试 A·sin(Bx+C)。'],
    };
  }
  if (kind === 3) {
    const a = 0.25 + rand() * 0.32;
    const c = -1.8 + rand() * 0.4;
    return {
      name: '无尽 · 折返',
      expr: `${a.toFixed(2)}abs(x)${c >= 0 ? '+' : ''}${c.toFixed(2)}`,
      diff: '随机挑战',
      hints: ['图像左右对称，中央有一个尖点。', '两翼向外抬升。', '尝试 a·abs(x)+c。'],
    };
  }
  const a = 0.8 + rand() * 0.6;
  const b = 0.35 + rand() * 0.3;
  const c = rand() * 0.3;
  return {
    name: '无尽 · 双频',
    expr: `${a.toFixed(2)}cos(${b.toFixed(2)}x)+${c.toFixed(2)}sin(1.7x)`,
    diff: '随机挑战',
    hints: ['这是两种波形的叠加。', '主要走势由较慢的余弦决定。', '先猜出主波，再考虑小幅快速波纹。'],
  };
}
