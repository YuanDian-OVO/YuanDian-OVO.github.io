/**
 * 游戏注册表
 * 加一个游戏只需两步：
 *   1. 在 src/pages/games/<slug>.astro 新建页面
 *   2. 在下面 GAMES 数组里加一条，把 ready 改成 true
 *
 * ready: false 的会显示成「准备中」的虚线卡，点不开。
 */
export const GAMES = [
  {
    slug: 'chuange',
    title: '穿格',
    en: 'GRID PASS',
    desc: '输入函数，让曲线穿过目标、避开禁区。',
    icon: 'game',
    tags: ['数学', '解谜'],
    mode: '单机 / 对战',
    pace: '一关三分钟',
    rules: '/games/chuange/rules/',
    arena: '/games/chuange/arena/',
    // 玩法出处。这个不是客套——核心机制（网格 + 绿格必穿 + 红格即死 + 输入 y=f(x) 采样判定）
    // 是 Shaihai工作室 在 2026 年 5 月先做出来的，我们这版是照着重写的实现。
    // 名字、代码、关卡都是自己的，但思路不是。写在这里，页脚和规则页会自动带上。
    credit: {
      who: 'Shaihai工作室',
      work: '函数棋 Function Chess',
      url: 'https://www.bilibili.com/video/BV1PMG26qEtu',
      note: '玩法思路来自这里。名字、代码、12 道关卡是重新写的，没有复制原作任何素材。',
    },
    ready: true,
  },
  {
    slug: 'gate-workshop',
    title: '门路工坊',
    en: 'GATE WORKS',
    desc: '连接逻辑门，搭出符合真值表的电路。',
    icon: 'grid',
    tags: ['逻辑', '解谜'],
    mode: '单机',
    pace: '一关五分钟',
    rules: '/games/gate-workshop/rules/',
    ready: true,
  },
  {
    slug: 'carry',
    title: '进位',
    en: 'CARRY',
    desc: '从继电器建到数据中心，在超频与散热间平衡算力。',
    icon: 'grid',
    tags: ['放置', '养成'],
    mode: '单机',
    pace: '随时来一下',
    rules: '/games/carry/rules/',
    ready: true,
  },
  {
    slug: 'tape',
    title: '磁带',
    en: 'TAPE',
    desc: '录下走位，与过去的自己配合，解开时序谜题。',
    icon: 'refresh',
    tags: ['逻辑', '解谜'],
    mode: '单机',
    pace: '一关五分钟',
    rules: '/games/tape/rules/',
    ready: true,
  },
  {
    slug: 'twentyfour',
    title: '24 点',
    en: 'TWENTY FOUR',
    desc: '用四张牌和加减乘除凑出 24，多种模式可选。',
    icon: 'calc',
    tags: ['数学', '速算'],
    mode: '单机',
    pace: '一题三十秒',
    rules: '/games/twentyfour/rules/',
    ready: true,
  },
  {
    slug: 'connect-four',
    title: '重力四子棋',
    en: 'GRAVITY FOUR',
    desc: '棋子落到底，横竖斜先连成四子。AI 三档难度可调。',
    icon: 'grid',
    tags: ['对战', '策略'],
    mode: '单机 / 对战 AI',
    pace: '一局两三分钟',
    rules: '/games/connect-four/rules/',
    ready: true,
  },
  {
    slug: 'quoridor',
    title: '步步为营',
    en: 'QUORIDOR',
    desc: '走一步或放一面墙，先走到对面底线。可人机、可联机。',
    icon: 'grid',
    tags: ['策略', '对战'],
    mode: '人机 / 联机',
    pace: '一局五分钟',
    rules: '/games/quoridor/rules/',
    ready: true,
  },
  {
    slug: 'gomoku',
    title: '五子棋',
    en: 'GOMOKU',
    desc: '15×15 棋盘，横竖斜先连成五子。AI 三档难度，也能联机对战。',
    icon: 'grid',
    tags: ['对战', '策略', '联机'],
    mode: '人机 / 联机',
    pace: '一局五分钟',
    rules: '/games/gomoku/rules/',
    ready: true,
  },
  {
    slug: 'kenken',
    title: '算式数独',
    en: 'MATH SUDOKU',
    desc: 'n×n 填数，行列不重复，每个笼按左上角运算凑出目标。',
    icon: 'grid',
    tags: ['数学', '解谜'],
    mode: '单机',
    pace: '一局十分钟',
    rules: '/games/kenken/rules/',
    ready: true,
  },
];

GAMES.push({
  slug: 'dark-market',
  title: '暗箱交易',
  en: 'DARK MARKET',
  desc: '藏好收藏目标，用真假货物和口头承诺，和朋友做一局交易。',
  icon: 'game',
  tags: ['联机', '谈判', '心理博弈'],
  mode: '2–4 人在线',
  pace: '一局 5–15 分钟',
  rules: '/games/dark-market/rules/',
  ready: true,
});

GAMES.push({
  slug: 'generals',
  title: '将军棋',
  en: 'GENERALS',
  desc: '扩张领地、佯攻牵制、围攻主城。开一间房，用键盘和朋友在 200ms 一拍的战场上对弈。',
  icon: 'game',
  tags: ['联机', '策略', '即时对战'],
  mode: '2–16 人在线',
  pace: '实时对弈',
  rules: '/games/generals/rules/',
  ready: true,
});

GAMES.push({
  slug: 'avalon',
  title: '阿瓦隆',
  en: 'AVALON',
  desc: '围坐圆桌，抽身份、组队、投票、做任务。在夜眼、谎言和刺杀里，找出并保护梅林。',
  icon: 'game',
  tags: ['联机', '推理', '社交'],
  mode: '5–10 人在线',
  pace: '一局 10–20 分钟',
  rules: '/games/avalon/rules/',
  ready: true,
});

GAMES.push({
  slug: 'xiangqi',
  title: '象棋',
  en: 'XIANGQI',
  desc: '标准中国象棋。三档 AI 和人机、联机、同屏双人，带棋钟、中式记谱与复盘。',
  icon: 'game',
  tags: ['对战', '策略', '联机'],
  mode: '人机 / 联机 / 同屏',
  pace: '一局 5–20 分钟',
  rules: '/games/xiangqi/rules/',
  ready: true,
});

GAMES.push({
  slug: 'doudizhu',
  title: '斗地主',
  en: 'DOUDIZHU',
  desc: '叫地主、抢地主、加倍，三人一副牌。三档电脑陪你练，也可以开房叫上朋友，空位电脑补上。',
  icon: 'game',
  tags: ['对战', '卡牌', '联机'],
  mode: '人机 / 联机三人',
  pace: '一局 5–15 分钟',
  rules: '/games/doudizhu/rules/',
  ready: true,
});

export const READY_GAMES = GAMES.filter((g) => g.ready);
export const GAME_COUNT = READY_GAMES.length;

/** 取单个游戏定义，找不到返回 undefined */
export function getGame(slug) {
  return GAMES.find((g) => g.slug === slug);
}
