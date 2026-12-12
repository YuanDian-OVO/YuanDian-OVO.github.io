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
    desc: '输入一个函数，让它的曲线穿过所有目标格、绕开所有禁区。12 关，每关 3000 点判定。',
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
    desc: '用 AND、OR、NOT、XOR 把真值表接出来。十关，从异或一路搭到两位比较器。手机上横过来就能玩。',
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
    desc: '从一只继电器堆到数据中心。按住超频让算力翻五倍，但芯片会热。八层世代，没有关卡，也没有结束。',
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
    desc: '录下自己的走位，它会变成另一个你，替你踩着压力板。一盘一盘往外叠，把几条时间线编排到一起。十关。',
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
    desc: '四张牌，加减乘除，凑出 24。判定走精确分数，3、3、8、8 这种必须绕一道分数的题也能算对。四种模式。',
    icon: 'calc',
    tags: ['数学', '速算'],
    mode: '单机',
    pace: '一题三十秒',
    rules: '/games/twentyfour/rules/',
    ready: true,
  },
];

export const READY_GAMES = GAMES.filter((g) => g.ready);
export const GAME_COUNT = READY_GAMES.length;

/** 取单个游戏定义，找不到返回 undefined */
export function getGame(slug) {
  return GAMES.find((g) => g.slug === slug);
}
