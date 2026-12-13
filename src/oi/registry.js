/**
 * OI 分区目录
 *
 * 这一块是给「做题」这件长期的事留的位置：训练怎么排、模板存哪、
 * 每道题卡在哪、比赛输在哪。现在只有骨架，加内容时：
 *   1. 在 src/pages/oi/<slug>.astro 新建页面
 *   2. 把下面这一条的 ready 改成 true
 *
 * ready: false 的会显示成「准备中」的虚线卡，点不开。
 */
export const OI_SECTIONS = [
  {
    slug: 'judge',
    href: '/tools/judge/',
    title: '大样例测试器',
    desc: '放入 C++ 程序与多组输入 / 答案，编译一次批量测试，逐组定位差异。',
    icon: 'code',
    note: 'OI · 本地运行',
    ready: true,
  },
  {
    slug: 'stress',
    href: '/tools/stress/',
    title: '自动对拍器',
    desc: '生成随机数据，对比标程与待测程序，找到错误后保存输入与两份输出。',
    icon: 'code',
    note: 'OI · 本地对拍',
    ready: true,
  },
  {
    slug: 'training',
    title: '训练',
    en: 'TRAINING',
    desc: '按知识块排的训练计划：这一周练什么、做哪几道、卡住了先看什么。',
    icon: 'target',
    note: '按周推进',
    ready: false,
  },
  {
    slug: 'templates',
    title: '模板',
    en: 'TEMPLATES',
    desc: '常用算法与数据结构的可复制代码。写熟了就存下来，别每次都重打一遍。',
    icon: 'code',
    note: '随手可取',
    ready: false,
  },
  {
    slug: 'solutions',
    title: '题解',
    en: 'SOLUTIONS',
    desc: '做过的题：当时的想法、卡在第几步、看完题解重写的版本。',
    icon: 'file',
    note: '只记卡住的',
    ready: false,
  },
  {
    slug: 'contests',
    title: '比赛',
    en: 'CONTEST LOG',
    desc: '每场比赛的复盘：哪道题慢在实现、哪道题根本不该开。',
    icon: 'clock',
    note: '输了也记',
    ready: false,
  },
];

/** 已经能点开的部分 */
export const READY_SECTIONS = OI_SECTIONS.filter((s) => s.ready);

/** 取单个板块定义，找不到返回 undefined */
export function getSection(slug) {
  return OI_SECTIONS.find((s) => s.slug === slug);
}
