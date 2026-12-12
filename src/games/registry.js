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
    slug: 'function-chess',
    title: '函数棋',
    en: 'CURVE RUNNER',
    desc: '输入一个函数，让它的曲线穿过所有目标格、绕开所有禁区。12 关，每关 3000 点判定。',
    icon: 'game',
    tags: ['数学', '解谜'],
    mode: '单机 / 对战',
    pace: '一关三分钟',
    rules: '/games/function-chess/rules/',
    arena: '/games/function-chess/arena/',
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
];

export const READY_GAMES = GAMES.filter((g) => g.ready);
export const GAME_COUNT = READY_GAMES.length;

/** 取单个游戏定义，找不到返回 undefined */
export function getGame(slug) {
  return GAMES.find((g) => g.slug === slug);
}
