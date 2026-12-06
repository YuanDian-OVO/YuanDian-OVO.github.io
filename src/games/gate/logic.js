/**
 * 门路工坊 · 逻辑层
 *
 * 四扇门、组合电路求值、真值表。全是纯函数，没有副作用，也没有 eval。
 *
 * 电路按「列」求值：连线只允许从更小的列指向更大的列，所以天然无环，
 * 从左到右扫一遍就够了，不需要真的做拓扑排序。
 */

export const GATES = {
  and: { label: 'AND', en: '与', ins: 2, tip: '两路都是 1 才输出 1', fn: (a, b) => (a && b ? 1 : 0) },
  or: { label: 'OR', en: '或', ins: 2, tip: '有一路是 1 就输出 1', fn: (a, b) => (a || b ? 1 : 0) },
  not: { label: 'NOT', en: '非', ins: 1, tip: '把 0 变成 1、1 变成 0', fn: (a) => (a ? 0 : 1) },
  xor: { label: 'XOR', en: '异或', ins: 2, tip: '两路不一样才输出 1', fn: (a, b) => (a !== b ? 1 : 0) },
};

export const GATE_IDS = Object.keys(GATES);

/** 槽位 id 形如 "2-1"：第 2 列第 1 行，都从 1 开始 */
export const slotId = (col, row) => `${col}-${row}`;
export const slotCol = (id) => Number(String(id).split('-')[0]);
export const slotRow = (id) => Number(String(id).split('-')[1]);

/** 一关里所有槽位 id，按列优先 */
export function slotIds(level) {
  const out = [];
  for (let c = 1; c <= level.cols; c++) {
    for (let r = 1; r <= level.rows; r++) out.push(slotId(c, r));
  }
  return out;
}

/** 枚举 n 路的全部输入组合。顺序固定，真值表、点阵、开关都靠它对齐 */
export function inputCombos(names) {
  const n = names.length;
  const out = [];
  for (let i = 0; i < 1 << n; i++) {
    const v = {};
    names.forEach((name, k) => {
      v[name] = (i >> (n - 1 - k)) & 1;
    });
    out.push(v);
  }
  return out;
}

/**
 * 把一组输入灌进电路。
 * 返回 { value, val }：value 是灯读到的电平，val 里每个端口的位置以 `in:名` / `slot:id` 为键。
 */
export function simulate(slots, lamp, level, values) {
  const val = {};
  for (const name of level.ins) val['in:' + name] = values && values[name] ? 1 : 0;

  for (let col = 1; col <= level.cols; col++) {
    for (let row = 1; row <= level.rows; row++) {
      const id = slotId(col, row);
      const s = slots[id];
      if (!s || !s.gate) continue;
      const gate = GATES[s.gate];
      if (!gate) continue;
      const args = [];
      for (let i = 0; i < gate.ins; i++) {
        const src = s.inputs && s.inputs[i];
        args.push(typeof val[src] === 'number' ? val[src] : 0);
      }
      val['slot:' + id] = gate.fn(...args);
    }
  }

  const v = lamp ? val['slot:' + lamp] : 0;
  return { value: typeof v === 'number' ? v : 0, val };
}

/** 整张真值表：每组输入都算一遍，跟关卡要求比 */
export function evaluate(slots, lamp, level) {
  const rows = inputCombos(level.ins).map((vals) => {
    const got = simulate(slots, lamp, level, vals).value;
    const want = level.target(vals) ? 1 : 0;
    return { in: vals, want, got, ok: got === want };
  });
  const pass = rows.filter((r) => r.ok).length;
  return { rows, pass, total: rows.length, ok: pass === rows.length };
}

/** 电路够不够完整可以判定。空槽、空输入、没接灯都算没做完。 */
export function status(slots, lamp, level) {
  const placed = slotIds(level).filter((id) => slots[id] && slots[id].gate);
  if (!placed.length) return { ok: false, why: '点一个空格子放门' };
  if (!lamp || !slots[lamp] || !slots[lamp].gate) return { ok: false, why: '把灯接到一扇门的输出上' };
  for (const id of placed) {
    const gate = GATES[slots[id].gate];
    if (!gate) return { ok: false, why: '有槽位放着不认识的门' };
    for (let i = 0; i < gate.ins; i++) {
      const src = slots[id].inputs && slots[id].inputs[i];
      if (!src) return { ok: false, why: `第 ${slotCol(id)} 列第 ${slotRow(id)} 行有个输入空着` };
      if (String(src).startsWith('slot:')) {
        const srcId = String(src).slice(5);
        if (!slots[srcId] || !slots[srcId].gate) return { ok: false, why: '有条线接在空槽位上' };
        if (slotCol(srcId) >= slotCol(id)) return { ok: false, why: '信号只能从左往右流' };
      }
    }
  }
  return { ok: true, why: '' };
}

/** 某个端口能不能接到某个槽位的输入（源必须在本列左边） */
export function canFeed(src, dstSlotId) {
  if (!src) return false;
  if (src.startsWith('in:')) return true;
  if (!src.startsWith('slot:')) return false;
  return slotCol(src.slice(5)) < slotCol(dstSlotId);
}

/** 已经用了几扇门 */
export function gateCount(slots, level) {
  return slotIds(level).filter((id) => slots[id] && slots[id].gate).length;
}
