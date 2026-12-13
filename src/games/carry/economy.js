/**
 * 进位 CARRY · 经济模型
 *
 * 这个文件只管数字，不碰 DOM、不碰 canvas、不读 localStorage。
 * 页面负责把这里的值画出来，存档把这里的状态序列化。
 *
 * 三层参数：
 *   1. TIERS     八个世代，价格按 1.15^已有 走，产量按「买满 10 个翻倍」叠加
 *   2. 超频/散热 主动层。按住出货 ×5，但芯片会热；散热器加长安全窗、加快回血
 *   3. 制程      外环。重置换永久加成，跨轮回累加
 *
 * 所有函数都是纯的：同样的输入永远得到同样的输出，方便写脚本调参。
 */

/* ---------- 1. 建筑表 ---------- */

/**
 * cost：首个的价格
 * rate：单个每秒产出
 * 相邻两层大致是「8 倍价钱、6 倍产量」，所以买了下一层不代表上一层就过期了，
 * 上一层靠「买满 10 个翻倍」仍然能追回来——这是放置类不卡住的常见做法。
 */
export const TIERS = [
  { id: 1, name: '继电器', en: 'RELAY', cost: 15, rate: 1, blurb: '簧片吸合，一声轻响。' },
  { id: 2, name: '真空管', en: 'TUBE', cost: 120, rate: 7, blurb: '灯丝亮着，暖得能烤手。' },
  { id: 3, name: '晶体管', en: 'TRANSISTOR', cost: 1100, rate: 42, blurb: '一个巴掌上，挤着几百个。' },
  { id: 4, name: '集成电路', en: 'CHIP', cost: 12000, rate: 240, blurb: '光刻机开始上班了。' },
  { id: 5, name: '微处理器', en: 'CPU', cost: 130000, rate: 1350, blurb: '它开始能算你写的东西了。' },
  { id: 6, name: '核心', en: 'CORE', cost: 1400000, rate: 7600, blurb: '一个核，一条流水线。' },
  { id: 7, name: '集群', en: 'CLUSTER', cost: 20000000, rate: 43000, blurb: '一整个机柜，风在响。' },
  { id: 8, name: '数据中心', en: 'DATACENTER', cost: 330000000, rate: 250000, blurb: '灯一排排亮到底。' },
];

export const TIER_COUNT = TIERS.length;

/** 每买满这么多台，该层的产量翻一倍 */
export const BATCH = 10;

/* ---------- 2. 价格曲线 ---------- */

const PRICE_STEP = 1.15;
const COOLER_BASE = 90;
const COOLER_STEP = 1.62;

/** 第 tier 层从「已有 owned 台」再买一台要多少 */
export function unitCost(tier, owned) {
  return Math.ceil(tier.cost * Math.pow(PRICE_STEP, owned));
}

/** 一次买 count 台的总价（逐台累加，不能直接乘，因为价格在涨） */
export function bulkCost(tier, owned, count) {
  let sum = 0;
  for (let i = 0; i < count; i += 1) sum += unitCost(tier, owned + i);
  return sum;
}

/**
 * 一次最多能买几台。用来做「按住 Shift 买 5 个」和自动填满——
 * 不从 1 开始线性试，那样每帧几十次循环上了八层会很啰嗦。
 */
export function affordableCount(tier, owned, budget, cap = 100) {
  let n = 0;
  let spent = 0;
  while (n < cap) {
    const next = unitCost(tier, owned + n);
    if (spent + next > budget) break;
    spent += next;
    n += 1;
  }
  return { count: n, spent };
}

/* ---------- 3. 产量 ---------- */

/** 买满 10 台翻倍：0~9 台 ×1，10~19 台 ×2，20~29 台 ×4 …… */
export function batchMultiplier(owned) {
  return Math.pow(2, Math.floor(owned / BATCH));
}

/** 距离下一次翻倍还差几台 */
export function untilNextDouble(owned) {
  return BATCH - (owned % BATCH);
}

/** 单层每秒产出（不含超频与制程） */
export function tierRate(tier, owned) {
  return owned * tier.rate * batchMultiplier(owned);
}

/** 全站每秒产出（不含超频与制程） */
export function baseRate(owned) {
  let sum = 0;
  for (const tier of TIERS) sum += tierRate(tier, owned[tier.id] || 0);
  return sum;
}

/* ---------- 4. 超频与散热 ---------- */

/**
 * 温度区间是「0 到 cap」。按住超频时 heat 按 HEAT_RATE 涨，松开按 coolRate 掉。
 * 涨到 cap 就宕机：产量归零 SHUTDOWN_MS 毫秒，然后温度清零重来。
 *
 * 一开始 cap=100 / 涨 24 / 降 14：能按住 4.2 秒，回血 7.1 秒，
 * 平均倍率 (4.2×5 + 7.1×1) / 11.3 ≈ 2.5 倍。加到 30 台散热器之后能按住近 100%，
 * 游戏就自己退化成纯挂机——这个退化本身就是奖励。
 */
export const HEAT_RATE = 24;
export const BASE_CAP = 100;
export const BASE_COOL = 14;
export const CAP_PER_COOLER = 18;
export const COOL_PER_COOLER = 3;
export const OVERCLOCK_STEADY = 3;  // 稳态超频只给 3 倍，按住是 5 倍
export const OVERCLOCK_RATE = 5;
export const SHUTDOWN_MS = 10000;

export function coolerCost(owned) {
  return Math.ceil(COOLER_BASE * Math.pow(COOLER_STEP, owned));
}

export function heatCap(coolers) {
  return BASE_CAP + CAP_PER_COOLER * coolers;
}

export function coolRate(coolers) {
  return BASE_COOL + COOL_PER_COOLER * coolers;
}

/** 当前超频倍率：按住 5，宕机 0，其余 1 */
export function overclockMultiplier({ holding, shutDown }) {
  if (shutDown) return 0;
  return holding ? OVERCLOCK_RATE : 1;
}

/* ---------- 5. 制程（重置） ---------- */

/**
 * 第一次重置的门槛。之后每级乘 RESET_STEP。
 * 这个数会被 tools/carry-tune.mjs 模拟校准，别手改到没验证过的值。
 *
 * 校准结果（懒玩家策略）：
 *   门槛 2.5e5 → 4 分 47 秒   ← 想让它落在「5 分钟左右」，够得着又不至于太早
 *   门槛 3.0e6 → 7 分 44 秒（制程 1）
 *   门槛 3.6e7 → 约 13 分钟（制程 2）
 * 每级 ×12 的意思是：重置一次之后，下一级要攒够上一级 12 倍的算力。
 * 这一条把「重置」从「无聊了就来一发」变成「确实攒到了再推一层」。
 */
export const RESET_BASE = 250000;
export const RESET_STEP = 12;
/** 每级制程的永久加成 */
export const PROCESS_BONUS = 0.1;

export function resetThreshold(processLevel) {
  return Math.ceil(RESET_BASE * Math.pow(RESET_STEP, processLevel));
}

export function processMultiplier(processLevel) {
  return 1 + PROCESS_BONUS * processLevel;
}

/** 制程等级对应的名字，单纯的文案，没有逻辑 */
export const PROCESS_NAMES = ['微米', '纳米', '埃'];

export function processName(level) {
  if (level < PROCESS_NAMES.length) return PROCESS_NAMES[level];
  return `${PROCESS_NAMES[PROCESS_NAMES.length - 1]}+${level - PROCESS_NAMES.length + 1}`;
}

/** 重置之后能拿到几级制程——累计算力决定，一次可以涨很多级 */
export function processGain(total, processLevel) {
  let n = 0;
  while (total >= resetThreshold(processLevel + n)) n += 1;
  return n;
}

/* ---------- 6. 一帧的总产出 ---------- */

/**
 * @param {object} s  状态：{ owned, coolers, process, holding, shutDown }
 * @returns {number} 这一秒会产多少
 */
export function totalRate(s) {
  const base = baseRate(s.owned || {});
  return base * processMultiplier(s.process || 0) * overclockMultiplier(s);
}

/* ---------- 7. 离线结算 ---------- */

/**
 * 离线按 50% 效率补齐，最多算 8 小时。
 * 必须封顶：不然关掉页面一周再回来，一打开就把所有前期跳过去了。
 */
export const OFFLINE_EFFICIENCY = 0.5;
export const OFFLINE_CAP_MS = 8 * 3600 * 1000;

export function offlineGain(rate, elapsedMs, efficiency = 1) {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0;
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  const ms = Math.min(elapsedMs, OFFLINE_CAP_MS);
  // efficiency 是叠加在基础 50% 之上的倍率（纪元 + 遗物），总效率封顶 100%。
  return rate * Math.min(1, OFFLINE_EFFICIENCY * efficiency) * (ms / 1000);
}

/* ---------- 8. 数字显示 ---------- */

/**
 * 一万以下给整数，亿以下用「万」，万亿以下用「亿」，再往上科学计数。
 * 放置游戏数字会失控，不早点换单位，后面全是数不清的 0。
 */
export function format(n) {
  const v = Number(n) || 0;
  const abs = Math.abs(v);
  if (abs < 10000) return String(Math.round(v));
  if (abs < 1e8) return trim((v / 1e4).toFixed(2)) + '万';
  if (abs < 1e12) return trim((v / 1e8).toFixed(2)) + '亿';
  if (abs < 1e16) return trim((v / 1e12).toFixed(2)) + '万亿';
  return v.toExponential(2).replace('e+', 'e');
}

function trim(s) {
  return s.replace(/\.?0+$/, '');
}

/** 速率专用：每秒多少，小的时候保留一位小数，免得前几秒一直显示 0 */
export function formatRate(n) {
  const v = Number(n) || 0;
  if (v > 0 && v < 10) return trim(v.toFixed(1));
  return format(v);
}

/** 把毫秒说成人话，离线奖励用 */
export function formatDuration(ms) {
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec} 秒`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} 分钟`;
  const hr = Math.floor(min / 60);
  const rest = min % 60;
  if (hr < 24) return rest ? `${hr} 小时 ${rest} 分` : `${hr} 小时`;
  const day = Math.floor(hr / 24);
  return `${day} 天 ${hr % 24} 小时`;
}
