/**
 * 磁带 TAPE · 十关
 *
 * 每关描述：棋盘多大、从哪出生、出口在哪、哪些格子是墙、
 * 压力板在哪、哪些门和激光受哪块板控制。
 *
 * 坐标从 0 开始，左上角是 (0,0)。四边的墙自动补上，不用写。
 * 门默认「踩着板才开」，激光默认「踩着板才关」。
 * 空白格默认全通，walls 里只写要堵的地方。
 */

/** 把矩形摊成格子列表，写关卡时省事 */
const rect = (x1, y1, x2, y2) => {
  const out = [];
  for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) out.push([x, y]);
  return out;
};

export const LEVELS = [
  {
    id: 'slot',
    name: '空位',
    w: 11,
    h: 9,
    spawn: [1, 4],
    exit: [9, 4],
    hint: '先录一盘走去站在压力板上。走完它就停在那儿不动，板会一直被你压着。',
    walls: [...rect(3, 1, 7, 2), ...rect(3, 6, 7, 7)],
    plates: [{ id: 'A', x: 1, y: 2 }],
    doors: [{ need: ['A'], cells: [[5, 4]] }],
  },
  {
    id: 'beam',
    name: '光',
    w: 11,
    h: 9,
    spawn: [1, 4],
    exit: [9, 4],
    hint: '激光不是墙，它只是亮着的时候不能站上去。同样一块板，能把光关掉。',
    walls: [...rect(3, 1, 7, 2), ...rect(3, 6, 7, 7)],
    plates: [{ id: 'A', x: 1, y: 2 }],
    beams: [{ need: ['A'], cells: [[5, 3], [5, 4], [5, 5]] }],
  },
  {
    id: 'pair',
    name: '两块',
    w: 11,
    h: 9,
    spawn: [1, 4],
    exit: [9, 4],
    hint: '门要两块板同时压住才开。一个人只有两只脚，所以得两个你。',
    walls: [...rect(3, 1, 7, 2), ...rect(3, 6, 7, 7)],
    plates: [
      { id: 'A', x: 2, y: 2 },
      { id: 'B', x: 1, y: 1 },
    ],
    doors: [{ need: ['A', 'B'], cells: [[5, 4]] }],
  },
  {
    id: 'window',
    name: '窗口',
    w: 11,
    h: 9,
    spawn: [1, 4],
    exit: [9, 4],
    hint: '磁带走完会停住。想让它只压一拍，就在后面再补一步走开——门就只开那么一下。',
    walls: [...rect(4, 1, 7, 2), ...rect(3, 6, 7, 7)],
    plates: [{ id: 'A', x: 3, y: 2 }],
    doors: [{ need: ['A'], cells: [[6, 4]] }],
  },
  {
    id: 'triple',
    name: '三盘',
    w: 11,
    h: 9,
    spawn: [1, 4],
    exit: [9, 4],
    hint: '两道激光要分别关掉。它们各听各的板，所以得两个人分头去站。',
    walls: [...rect(3, 1, 7, 1), ...rect(3, 7, 7, 7)],
    plates: [
      { id: 'A', x: 1, y: 2 },
      { id: 'B', x: 1, y: 6 },
    ],
    beams: [
      { need: ['A'], cells: [[4, 3], [4, 4], [4, 5]] },
      { need: ['B'], cells: [[7, 3], [7, 4], [7, 5]] },
    ],
  },
  {
    id: 'detour',
    name: '绕',
    w: 11,
    h: 9,
    spawn: [1, 7],
    exit: [9, 1],
    hint: '门在原路上，压板的人在门后面。先去开门的那一盘得绕开这扇门。',
    walls: [...rect(2, 2, 4, 4), ...rect(6, 4, 8, 6)],
    plates: [{ id: 'A', x: 5, y: 1 }],
    doors: [{ need: ['A'], cells: [[5, 5]] }],
  },
  {
    id: 'twowindow',
    name: '两个窗口',
    w: 11,
    h: 9,
    spawn: [1, 4],
    exit: [9, 4],
    hint: '两扇门各只开一拍。数着拍子走：等几拍、再走几步，让到达的时刻对上。',
    walls: [...rect(4, 1, 7, 1), ...rect(3, 7, 7, 7)],
    plates: [
      { id: 'A', x: 1, y: 3 },
      { id: 'B', x: 1, y: 5 },
    ],
    doors: [
      { need: ['A'], cells: [[3, 4]] },
      { need: ['B'], cells: [[6, 4]] },
    ],
  },
  {
    id: 'cross',
    name: '交叉',
    w: 11,
    h: 9,
    spawn: [1, 4],
    exit: [9, 4],
    hint: '中间两道光交叉，它们要的板在完全相反的两头。先去占住近的那块，再去远的。',
    walls: [...rect(4, 2, 6, 2), ...rect(4, 6, 6, 6)],
    plates: [
      { id: 'A', x: 2, y: 1 },
      { id: 'B', x: 8, y: 7 },
    ],
    beams: [{ need: ['A', 'B'], cells: [[4, 4], [5, 4], [6, 4]] }],
  },
  {
    id: 'four',
    name: '四盘',
    w: 11,
    h: 9,
    spawn: [1, 4],
    exit: [9, 4],
    hint: '一扇门、一道激光、外加一条要绕的路。四盘磁带，每一盘只干一件事。',
    walls: [
      ...rect(2, 2, 3, 2),
      ...rect(7, 2, 8, 2),
      ...rect(2, 6, 3, 6),
      ...rect(7, 6, 8, 6),
    ],
    plates: [
      { id: 'A', x: 3, y: 1 },
      { id: 'B', x: 7, y: 1 },
      { id: 'C', x: 5, y: 7 },
    ],
    doors: [{ need: ['A', 'B'], cells: [[5, 4]] }],
    beams: [{ need: ['C'], cells: [[8, 3], [8, 4], [8, 5]] }],
  },
  {
    id: 'final',
    name: '终局',
    w: 11,
    h: 9,
    spawn: [1, 4],
    exit: [9, 4],
    hint: '前一拍压住板，这一拍才能进门——最后这一段，得让开门的和走路的错开一拍。',
    walls: [
      ...rect(2, 2, 2, 6),
      ...rect(8, 2, 8, 6),
      ...rect(4, 1, 6, 1),
      ...rect(4, 7, 6, 7),
    ],
    plates: [
      { id: 'A', x: 3, y: 1 },
      { id: 'B', x: 7, y: 1 },
    ],
    doors: [
      { need: ['A'], cells: [[4, 4]] },
      { need: ['B'], cells: [[6, 4]] },
    ],
    beams: [{ need: ['A', 'B'], cells: [[5, 4]] }],
  },
];

export const LEVEL_COUNT = LEVELS.length;

export function levelByIndex(i) {
  return LEVELS[Math.max(0, Math.min(LEVELS.length - 1, i))];
}
