/**
 * 门路工坊 · 关卡表
 *
 * 一张关卡 = 一块网格 + 一条目标真值表 + 可用的门。
 * 目标写成函数（布尔），比手写 16 行真值表清楚，也顺手给真值表供了数据。
 *
 * 网格是 cols × rows。信号只能从左往右流，所以电路天然无环。
 */

export const LEVELS = [
  {
    id: 1,
    name: '先认识 XOR',
    goal: 'XOR 在两路不一样时输出 1。把它接到两路输入上，再看看右边的真值表。',
    ins: ['A', 'B'],
    gates: ['and', 'or', 'not', 'xor'],
    cols: 1,
    rows: 2,
    target: (v) => v.A !== v.B,
    hint: 'XOR 就像「二选一」：一个为 1、另一个为 0 时才亮。',
  },
  {
    id: 2,
    name: '反过来',
    goal: '这次要相反的结果：两路一样时输出 1。',
    ins: ['A', 'B'],
    gates: ['and', 'or', 'not', 'xor'],
    cols: 2,
    rows: 2,
    target: (v) => v.A === v.B,
    hint: '第 1 关的 XOR，再接一个 NOT。',
  },
  {
    id: 3,
    name: '二选一',
    goal: 'S 是 0 时输出 A，S 是 1 时输出 B。这是所有电路里最常见的一块。',
    ins: ['A', 'B', 'S'],
    gates: ['and', 'or', 'not'],
    cols: 3,
    rows: 2,
    target: (v) => (v.S ? v.B : v.A),
    hint: 'S 为 0 时要让 B 那条线彻底安静下来——用什么门能把一路信号按住？',
  },
  {
    id: 4,
    name: '德摩根第一课',
    goal: '只用 AND 和 NOT，做出一个 OR。',
    ins: ['A', 'B'],
    gates: ['and', 'not'],
    cols: 3,
    rows: 2,
    target: (v) => v.A || v.B,
    hint: '「A 或 B」等于「不是（都不是）」。先把两路各自反过来。',
  },
  {
    id: 5,
    name: '多数表决',
    goal: '三路里有两路或以上是 1，输出就是 1。',
    ins: ['A', 'B', 'C'],
    gates: ['and', 'or'],
    cols: 3,
    rows: 3,
    target: (v) => v.A + v.B + v.C >= 2,
    hint: '三个人两两握手，一共三对；任意一对都成立，结果就成立。',
  },
  {
    id: 6,
    name: '全加器 · 和',
    goal: '三位相加，输出「个位」：也就是三路里 1 的个数是奇数。',
    ins: ['A', 'B', 'Cin'],
    gates: ['and', 'or', 'not', 'xor'],
    cols: 2,
    rows: 3,
    target: (v) => (v.A + v.B + v.Cin) % 2 === 1,
    hint: '两个 XOR 串起来。',
  },
  {
    id: 7,
    name: '全加器 · 进位',
    goal: '同三位输入，这次输出「进位」：三路里有两路以上是 1。',
    ins: ['A', 'B', 'Cin'],
    gates: ['and', 'or'],
    cols: 3,
    rows: 3,
    target: (v) => v.A + v.B + v.Cin >= 2,
    hint: '第 5 关做过一模一样的事，只是名字换了。',
  },
  {
    id: 8,
    name: '奇偶校验',
    goal: '五路输入，1 的个数是奇数时输出 1。',
    ins: ['A', 'B', 'C', 'D', 'E'],
    gates: ['and', 'or', 'not', 'xor'],
    cols: 4,
    rows: 2,
    target: (v) => (v.A + v.B + v.C + v.D + v.E) % 2 === 1,
    hint: '一串 XOR 链下去，长度随输入数增长。',
  },
  {
    id: 9,
    name: '四选一',
    goal: '两个选择信号 S1S0 决定把 A、B、C、D 里的哪一路送到输出。',
    ins: ['A', 'B', 'C', 'D', 'S1', 'S0'],
    gates: ['and', 'or', 'not'],
    cols: 5,
    rows: 4,
    target: (v) => {
      const k = v.S1 * 2 + v.S0;
      return [v.A, v.B, v.C, v.D][k] ? 1 : 0;
    },
    hint: '每一路都配一个「命中条件」：高位选中我、低位也选中我。四个与门，最后并到一个或门。',
  },
  {
    id: 10,
    name: '两位数比较',
    goal: 'A1A0 和 B1B0 是两个二进制数，A 比 B 大时输出 1。',
    ins: ['A1', 'A0', 'B1', 'B0'],
    gates: ['and', 'or', 'not', 'xor'],
    cols: 4,
    rows: 3,
    target: (v) => v.A1 * 2 + v.A0 > v.B1 * 2 + v.B0,
    hint: '先比高位：高位已经分出胜负，低位就不用管了。',
  },
];

export const LEVEL_COUNT = LEVELS.length;

export function levelByIndex(i) {
  return LEVELS[i];
}

/** 这关允许放哪些门 */
export function allowedGates(level) {
  return level.gates.slice();
}
