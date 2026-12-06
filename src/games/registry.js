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
    mode: '单机',
    pace: '一关三分钟',
    rules: '/games/function-chess/rules/',
    ready: true,
  },
];

export const READY_GAMES = GAMES.filter((g) => g.ready);
export const GAME_COUNT = READY_GAMES.length;

/** 取单个游戏定义，找不到返回 undefined */
export function getGame(slug) {
  return GAMES.find((g) => g.slug === slug);
}
