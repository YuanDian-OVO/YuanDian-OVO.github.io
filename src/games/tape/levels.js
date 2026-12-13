/**
 * 磁带 TAPE · 十关（循环磁带版）
 *
 * 每关描述：棋盘多大、从哪出生、出口在哪、哪些格子是墙、
 * 压力板在哪、哪些门和激光受哪块板控制、最多几盘磁带。
 *
 * 坐标从 0 开始，左上角是 (0,0)。四边的墙自动补上，不用写。
 * 门默认「踩着板才开」，激光默认「踩着板才关」。
 * 关键设计：出口被竖墙封死，只能经门/激光通过；磁带走到底会倒带
 * 循环，板只在特定拍被压住——所以必须数拍编排，停板站桩行不通。
 */

/** 把矩形摊成格子列表，写关卡时省事 */
const rect = (x1, y1, x2, y2) => {
  const out = [];
  for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) out.push([x, y]);
  return out;
};

/** 竖墙：x 列，y1..y2 全封，skip 是留洞的 y（门/激光格） */
const vwall = (x, y1, y2, skip = []) => {
  const out = [];
  for (let y = y1; y <= y2; y++) if (!skip.includes(y)) out.push([x, y]);
  return out;
};

export const LEVELS = [
  {
    id: 'slot',
    name: '空位',
    w: 11,
    h: 9,
    spawn: [1, 7],
    exit: [9, 4],
    maxTapes: 2,
    hint: '磁带走到底会倒带、再正放，一直循环。派一盘去踩板，门只在它被压住的那几拍开——数着拍子进。',
    walls: [...vwall(5, 1, 7, [4])],
    plates: [{ id: 'A', x: 2, y: 2 }],
    doors: [{ need: ['A'], cells: [[5, 4]] }],
  },
  {
    id: 'beam',
    name: '光',
    w: 11,
    h: 9,
    spawn: [1, 7],
    exit: [9, 4],
    maxTapes: 2,
    hint: '激光亮着时不能站上去，而且它挡住了唯一的通道。让磁带周期性踩板关光，等光灭的那几拍通过。',
    walls: [...vwall(5, 1, 7, [4])],
    plates: [{ id: 'A', x: 2, y: 2 }],
    beams: [{ need: ['A'], cells: [[5, 4]] }],
  },
  {
    id: 'pair',
    name: '两块',
    w: 11,
    h: 9,
    spawn: [1, 7],
    exit: [9, 4],
    maxTapes: 3,
    hint: '一扇门要两块板同时压住才开。两盘磁带得在同一拍都站在各自的板上——错一拍都不行。',
    walls: [...vwall(5, 1, 7, [4])],
    plates: [{ id: 'A', x: 2, y: 2 }, { id: 'B', x: 2, y: 6 }],
    doors: [{ need: ['A', 'B'], cells: [[5, 4]] }],
  },
  {
    id: 'window',
    name: '窗口',
    w: 11,
    h: 9,
    spawn: [1, 7],
    exit: [9, 4],
    maxTapes: 2,
    hint: '板在门上方，不在直路上，得专门派一盘磁带上去踩。门只在它踩住板的那几拍开，来晚了就得等下一个循环。',
    walls: [...vwall(5, 1, 7, [4])],
    plates: [{ id: 'A', x: 4, y: 2 }],
    doors: [{ need: ['A'], cells: [[5, 4]] }],
  },
  {
    id: 'triple',
    name: '三盘',
    w: 11,
    h: 9,
    spawn: [1, 7],
    exit: [9, 4],
    maxTapes: 3,
    hint: '两道门分别听两块板。得各派一盘磁带去踩，还要让两道门在你经过时都开着。',
    walls: [...vwall(5, 1, 7, [3, 5])],
    plates: [{ id: 'A', x: 2, y: 2 }, { id: 'B', x: 2, y: 6 }],
    doors: [{ need: ['A'], cells: [[5, 3]] }, { need: ['B'], cells: [[5, 5]] }],
  },
  {
    id: 'detour',
    name: '绕',
    w: 11,
    h: 9,
    spawn: [1, 7],
    exit: [9, 4],
    maxTapes: 3,
    hint: '板在门的另一头，但墙顶留了个缺口：先绕到缺口、从上面翻过去踩板，再算好回来穿门的拍子。',
    walls: [...vwall(5, 2, 7, [4]), ...rect(6, 2, 9, 2)],
    plates: [{ id: 'A', x: 8, y: 1 }],
    doors: [{ need: ['A'], cells: [[5, 4]] }],
  },
  {
    id: 'twowindow',
    name: '两个窗口',
    w: 11,
    h: 9,
    spawn: [1, 7],
    exit: [9, 4],
    maxTapes: 3,
    hint: '两扇门各听一块板，各只在特定拍开。用「等」键调整你到达的时刻，两个窗口都要对上。',
    walls: [...vwall(5, 1, 7, [4]), ...vwall(7, 1, 3, [4]), ...vwall(7, 5, 7, [4])],
    plates: [{ id: 'A', x: 3, y: 2 }, { id: 'B', x: 3, y: 6 }],
    doors: [{ need: ['A'], cells: [[5, 4]] }, { need: ['B'], cells: [[7, 4]] }],
  },
  {
    id: 'cross',
    name: '交叉',
    w: 11,
    h: 9,
    spawn: [1, 7],
    exit: [9, 4],
    maxTapes: 3,
    hint: '一扇门要两头的板同时压住。两盘磁带一上一下，路不一样长，得算准它们在中间那几拍同时踩住板。',
    walls: [...vwall(5, 1, 7, [4])],
    plates: [{ id: 'A', x: 2, y: 2 }, { id: 'B', x: 4, y: 6 }],
    doors: [{ need: ['A', 'B'], cells: [[5, 4]] }],
  },
  {
    id: 'four',
    name: '四盘',
    w: 11,
    h: 9,
    spawn: [1, 7],
    exit: [9, 4],
    maxTapes: 4,
    hint: '一扇门要两块板同时压住，门后的激光又要第三块板关掉。三盘磁带各管一件，逐一算准节拍。',
    walls: [...vwall(5, 1, 7, [4]), ...vwall(7, 1, 3, [4]), ...vwall(7, 5, 7, [4])],
    plates: [{ id: 'A', x: 2, y: 2 }, { id: 'B', x: 2, y: 6 }, { id: 'C', x: 4, y: 6 }],
    doors: [{ need: ['A', 'B'], cells: [[5, 4]] }],
    beams: [{ need: ['C'], cells: [[7, 4]] }],
  },
  {
    id: 'final',
    name: '终局',
    w: 11,
    h: 9,
    spawn: [1, 7],
    exit: [9, 4],
    maxTapes: 4,
    hint: '门、光、时机全叠在一起。第二块板在第一道门后，第三块板在第二道门后——只能一盘接一盘把路打开。',
    walls: [...vwall(5, 1, 7, [4]), ...vwall(7, 1, 3, [4]), ...vwall(7, 5, 7, [4])],
    plates: [{ id: 'A', x: 2, y: 2 }, { id: 'B', x: 6, y: 2 }, { id: 'C', x: 8, y: 6 }],
    doors: [{ need: ['A'], cells: [[5, 4]] }, { need: ['B'], cells: [[7, 4]] }],
    beams: [{ need: ['C'], cells: [[9, 4]] }],
  },
];

export const LEVEL_COUNT = LEVELS.length;

export function levelByIndex(i) {
  return LEVELS[Math.max(0, Math.min(LEVELS.length - 1, i))];
}
