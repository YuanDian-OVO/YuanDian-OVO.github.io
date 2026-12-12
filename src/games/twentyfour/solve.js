/**
 * 24 点 · 出题、求解、算式校验
 *
 * 纯函数，不碰 DOM，node 里能直接跑（tools/twentyfour-check.mjs 拿它自检）。
 *
 * 三个坑，这个文件专门绕开：
 *
 * 1. 浮点。[3,3,8,8] 的答案是 8÷(3−8÷3)，浮点算出来是 23.999999999999996，
 *    用 === 24 判会判错。所以全程走分数 { n, d }，一次浮点都不碰。
 * 2. eval。玩家算式走自己写的词法 + 递归下降，不用 new Function。
 *    表达式来自输入框，能进 eval 的地方迟早会出事。
 * 3. 出题靠搜索会卡。六张牌的组合树有两千万种，随机搜一遍要好几秒。
 *    这里反过来：先随机构造一棵算式树，算出结果，正好 24 就把叶子当牌面。
 *    构造为主，搜索只留在自检脚本里做交叉验证。
 */

/** 算式本身的问题（看不懂、用错牌、不能除 0……），页面上直接显示这句话 */
export class SolveError extends Error {}

const gcd = (a, b) => {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a || 1;
};

/** 造一个最简分数，分母恒为正 */
export const frac = (n, d = 1) => {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d)) {
    throw new SolveError('数字太大，算不动了');
  }
  if (d === 0) throw new SolveError('不能除以 0');
  if (d < 0) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
};

export const fAdd = (a, b) => frac(a.n * b.d + b.n * a.d, a.d * b.d);
export const fSub = (a, b) => frac(a.n * b.d - b.n * a.d, a.d * b.d);
export const fMul = (a, b) => frac(a.n * b.n, a.d * b.d);
export const fDiv = (a, b) => {
  if (b.n === 0) throw new SolveError('不能除以 0');
  return frac(a.n * b.d, a.d * b.n);
};
export const fIsInt = (a) => a.d === 1;
export const fEq = (a, b) => a.n * b.d === b.n * a.d;
export const fText = (a) => (a.d === 1 ? String(a.n) : `${a.n}/${a.d}`);
export const fValue = (a) => a.n / a.d;

/* ------------------------------------------------------------------ *
 * 算式树 → 文字
 * ------------------------------------------------------------------ */

const PREC = { '+': 1, '-': 1, '*': 2, '/': 2 };
const SYMBOL = { '+': '+', '-': '−', '*': '×', '/': '÷' };

/**
 * 按优先级输出，只在必须的时候加括号。
 * 判断依据是「这个孩子在父亲眼里是不是同一优先级且站在危险的一侧」——
 * 减号和除号右边的孩子，同级也要括号：x − (y − z) 和 x ÷ (y × z)。
 *
 * 平方和开方比四则都紧，所以它们自己不用括号，
 * 但孩子是复合式的时候要套一层：√(3 + 1)、(3 + 1)²。
 */
function render(node, parentOp = null, isRight = false) {
  if (!node.op) return String(node.value.n);
  if (node.op === 'sq') {
    const body = node.a.op ? `(${render(node.a)})` : render(node.a);
    return `${body}²`;
  }
  if (node.op === 'sqrt') {
    const body = node.a.op ? `(${render(node.a)})` : render(node.a);
    return `√${body}`;
  }
  const prec = PREC[node.op];
  const parentPrec = parentOp ? PREC[parentOp] : 0;
  const text = `${render(node.a, node.op, false)} ${SYMBOL[node.op]} ${render(node.b, node.op, true)}`;
  const wrap =
    prec < parentPrec ||
    (prec === parentPrec && isRight && (parentOp === '-' || parentOp === '/'));
  return wrap ? `(${text})` : text;
}

const leaf = (v) => ({ op: null, value: frac(v) });

/* ------------------------------------------------------------------ *
 * 构造式出题
 * ------------------------------------------------------------------ */

/**
 * 随机把两个节点合成一个，返回所有合法结果。
 * 减法和除法两种顺序都算，因为 a−b 和 b−a 是两个不同的数。
 */
function mergeCandidates(a, b, integerOnly) {
  const out = [
    { op: '+', x: a, y: b, value: fAdd(a.value, b.value) },
    { op: '*', x: a, y: b, value: fMul(a.value, b.value) },
    { op: '-', x: a, y: b, value: fSub(a.value, b.value) },
    { op: '-', x: b, y: a, value: fSub(b.value, a.value) },
  ];
  if (b.value.n !== 0) out.push({ op: '/', x: a, y: b, value: fDiv(a.value, b.value) });
  if (a.value.n !== 0) out.push({ op: '/', x: b, y: a, value: fDiv(b.value, a.value) });
  return integerOnly ? out.filter((c) => fIsInt(c.value)) : out;
}

/** 从一堆叶子开始随机合并，直到只剩一个节点；中途无路可走就返回 null */
function growTree(values, mode, rand) {
  let nodes = values.map(leaf);
  while (nodes.length > 1) {
    const i = Math.floor(rand() * nodes.length);
    let j = Math.floor(rand() * (nodes.length - 1));
    if (j >= i) j += 1;
    const picks = mergeCandidates(nodes[i], nodes[j], mode.integerOnly);
    if (!picks.length) return null;
    const pick = picks[Math.floor(rand() * picks.length)];
    nodes = nodes.filter((_, k) => k !== i && k !== j);
    let merged = { op: pick.op, a: pick.x, b: pick.y, value: pick.value };
    if (mode.unary) merged = maybeUnary(merged, rand);
    nodes.push(merged);
  }
  return nodes[0];
}

/**
 * 挑战及以上模式允许 x² 和 √，出题时顺手把中间结果套一层。
 * 两个约束是刻意的：
 * - √ 只开完全平方数（和判定规则一致），而且只开大于 1 的，别出 √9=3 这种白捡；
 * - 平方只套在 9 以内，不然一步就冲到 81，最后很难落回 24。
 */
function maybeUnary(node, rand) {
  if (rand() > 0.45) return node;
  const v = node.value;
  if (v.d !== 1) return node;
  const options = [];
  if (v.n >= 4) {
    const root = Math.round(Math.sqrt(v.n));
    if (root * root === v.n) options.push({ op: 'sqrt', a: node, value: frac(root) });
  }
  if (Math.abs(v.n) <= 9) {
    options.push({ op: 'sq', a: node, value: frac(v.n * v.n) });
  }
  if (!options.length) return node;
  return options[Math.floor(rand() * options.length)];
}

const sorted = (values) => [...values].sort((a, b) => a - b).join(',');

/**
 * 出一道题。
 *
 * 做法是「先有解，再出牌」：随机构造算式树，算出 24 就把叶子当牌面。
 * 这样出的题一定有解，而且不用搜索，六张牌也不卡。
 * 出完再把渲染出来的算式重新解析一遍——渲染和解析是两段代码，
 * 互相校验才算真的对。
 */
export function makePuzzle(mode, rand = Math.random, attempts = 6000) {
  const seen = new Set();
  for (let t = 0; t < attempts; t += 1) {
    const values = Array.from({ length: mode.cards }, () => 1 + Math.floor(rand() * 13));
    const tree = growTree(values, mode, rand);
    if (!tree || !fEq(tree.value, frac(24))) continue;

    const solution = render(tree);
    // 同一个牌面（不管花色）只出一次，免得连续两题重复
    const id = sorted(values);
    if (seen.has(id)) continue;

    let verdict;
    try {
      verdict = evaluate(tokenize(solution), mode);
    } catch (e) {
      continue; // 渲染出来的式子自己都读不懂，那是 bug，跳过重出
    }
    if (!fEq(verdict.value, frac(24))) continue;
    if (!sameMultiset(values, verdict.numbers)) continue;

    seen.add(id);
    return { values, solution };
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * 玩家算式：词法
 * ------------------------------------------------------------------ */

const CHAR_MAP = new Map([
  ['＋', '+'], ['﹢', '+'], ['－', '-'], ['−', '-'], ['–', '-'], ['—', '-'],
  ['＊', '*'], ['×', '*'], ['·', '*'], ['⋅', '*'], ['／', '/'], ['÷', '/'],
  ['（', '('], ['）', ')'], ['【', '('], ['】', ')'], ['[', '('], [']', ')'],
  ['，', ''], ['、', ''], [',', ''],
]);

const RANK_LETTER = { A: 1, J: 11, Q: 12, K: 13 };

/** 全角字母数字转半角，其他原样返回 */
function toAscii(ch) {
  const code = ch.charCodeAt(0);
  if (code >= 0xff21 && code <= 0xff3a) return String.fromCharCode(code - 0xfee0);
  if (code >= 0xff41 && code <= 0xff5a) return String.fromCharCode(code - 0xfee0);
  if (code >= 0xff10 && code <= 0xff19) return String.fromCharCode(code - 0xfee0);
  return ch;
}

/** A / J / Q / K 代表 1 / 11 / 12 / 13，大小写与全角都认；不是字母返回 null */
function rankOf(ch) {
  const v = RANK_LETTER[toAscii(ch).toUpperCase()];
  return v === undefined ? null : v;
}

/**
 * 切成 [{ type: 'num', value } | { type: 'op', value } | { type: '(' | ')' }]。
 * 一个数字整体一个 token ——「12」不能拆成 1 和 2，这是判断有没有用对牌的基础。
 */
export function tokenize(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\u3000') {
      i += 1;
      continue;
    }

    const head = toAscii(ch);
    if (head >= '0' && head <= '9') {
      let digits = '';
      let j = i;
      while (j < text.length) {
        const d = toAscii(text[j]);
        if (d < '0' || d > '9') break;
        digits += d;
        j += 1;
      }
      tokens.push({ type: 'num', value: Number(digits) });
      i = j;
      continue;
    }

    const rank = rankOf(ch);
    if (rank !== null) {
      tokens.push({ type: 'num', value: rank });
      i += 1;
      continue;
    }

    const mapped = CHAR_MAP.has(ch) ? CHAR_MAP.get(ch) : ch;
    if (mapped === '') {
      i += 1;
      continue;
    }
    if (mapped === '+' || mapped === '-' || mapped === '*' || mapped === '/') {
      tokens.push({ type: 'op', value: mapped });
      i += 1;
      continue;
    }
    if (mapped === '(' || mapped === ')') {
      tokens.push({ type: mapped });
      i += 1;
      continue;
    }
    // 平方：键盘插的是上标 ²，手打习惯是 ^2，两种都收。
    if (ch === '²' || ch === '³') {
      if (ch === '³') throw new SolveError('只支持平方，三次方算不动');
      tokens.push({ type: 'sq' });
      i += 1;
      continue;
    }
    if (ch === '^') {
      let j = i + 1;
      while (j < text.length && (text[j] === ' ' || text[j] === '\t')) j += 1;
      if (text[j] === '²') {
        tokens.push({ type: 'sq' });
        i = j + 1;
        continue;
      }
      if (text[j] === '2') {
        tokens.push({ type: 'sq' });
        i = j + 1;
        continue;
      }
      throw new SolveError('只支持平方，写成 ^2 或者用 ² 键');
    }
    if (ch === '√') {
      tokens.push({ type: 'sqrt' });
      i += 1;
      continue;
    }
    throw new SolveError(`看不懂「${ch}」这个符号`);
  }
  return tokens;
}

/* ------------------------------------------------------------------ *
 * 玩家算式：语法
 * ------------------------------------------------------------------ */

/**
 * 开方：只认完全平方数。
 * 和参考版同一个理由——√5 没有精确结果，一放开就得用小数，
 * 整套「精确分数」就白搭了。所以宁可明确拒绝，也不给近似值。
 */
function squareRoot(value) {
  if (value.d !== 1) throw new SolveError(`√ 只能开整数，${fText(value)} 开不了`);
  if (value.n < 0) throw new SolveError('负数开不了平方根');
  const root = Math.round(Math.sqrt(value.n));
  if (root * root !== value.n) throw new SolveError(`√ 只接受完全平方数，√${value.n} 开不出来`);
  return frac(root);
}

/**
 * 递归下降求值，返回 { value: 分数, numbers: [用到的数字] }。
 *
 *   expr    := term (('+' | '-') term)*
 *   term    := unary (('*' | '/') unary)*
 *   unary   := '-' unary | '√' unary | square
 *   square  := primary ('²')*
 *   primary := number | '(' expr ')'
 *
 * 四则、括号，挑战及以上模式再加平方和开方。中间结果是不是必须是整数，
 * 由 integerOnly 决定：「整数」关里出现 7÷2 直接判不合法，
 * 而不是等最后对不上 24 才说不清。
 */
export function evaluate(tokens, mode = {}) {
  const integerOnly = !!mode.integerOnly;
  const numbers = [];
  let pos = 0;

  if (!mode.unary && tokens.some((t) => t.type === 'sq' || t.type === 'sqrt')) {
    throw new SolveError('这个模式不能用 ² 和 √，换个模式再试');
  }

  const peek = () => tokens[pos];
  const take = () => tokens[pos++];

  const guard = (value) => {
    if (integerOnly && value.d !== 1) {
      throw new SolveError(`这一关只用整数运算，中间不能出现 ${fText(value)}`);
    }
    return value;
  };

  function parseExpr() {
    let left = parseTerm();
    while (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = take().value;
      const right = parseTerm();
      left = guard(op === '+' ? fAdd(left, right) : fSub(left, right));
    }
    return left;
  }

  function parseTerm() {
    let left = parseUnary();
    while (peek() && peek().type === 'op' && (peek().value === '*' || peek().value === '/')) {
      const op = take().value;
      const right = parseUnary();
      left = guard(op === '*' ? fMul(left, right) : fDiv(left, right));
    }
    return left;
  }

  function parseUnary() {
    const token = peek();
    if (token && token.type === 'op' && token.value === '-') {
      take();
      return guard(fSub(frac(0), parseUnary()));
    }
    if (token && token.type === 'sqrt') {
      take();
      return guard(squareRoot(parseUnary()));
    }
    return parseSquare();
  }

  /** 平方是后缀，比四则紧、比括号松：3² = 9，(−3)² = 9，−3² = −9 */
  function parseSquare() {
    let node = parsePrimary();
    while (peek() && peek().type === 'sq') {
      take();
      node = guard(fMul(node, node));
    }
    return node;
  }

  function parsePrimary() {
    const token = peek();
    if (!token) throw new SolveError('算式好像没写完');
    if (token.type === 'num') {
      take();
      numbers.push(token.value);
      return frac(token.value);
    }
    if (token.type === '(') {
      take();
      const inner = parseExpr();
      if (!peek() || peek().type !== ')') throw new SolveError('括号没有闭合');
      take();
      return inner;
    }
    if (token.type === 'op') throw new SolveError('运算符前后少了东西');
    throw new SolveError('括号里是空的');
  }

  const value = parseExpr();
  if (pos < tokens.length) throw new SolveError('算式后面还有多余的内容');
  return { value, numbers };
}

/* ------------------------------------------------------------------ *
 * 牌面核对
 * ------------------------------------------------------------------ */

const tally = (list) => {
  const map = new Map();
  list.forEach((v) => map.set(v, (map.get(v) || 0) + 1));
  return map;
};

/** 两组数字是不是同一个多重集（1,1,2 和 1,2,1 算一样） */
export function sameMultiset(a, b) {
  if (a.length !== b.length) return false;
  const need = tally(a);
  for (const [value, count] of tally(b)) {
    if ((need.get(value) || 0) !== count) return false;
  }
  return true;
}

/** 核对「四张牌各用一次」，返回一句能直接显示的话 */
export function checkCards(values, used) {
  const need = tally(values);
  const extra = [];
  used.forEach((value) => {
    const left = need.get(value) || 0;
    if (left > 0) need.set(value, left - 1);
    else extra.push(value);
  });
  const missing = [];
  for (const [value, count] of need) {
    for (let i = 0; i < count; i += 1) missing.push(value);
  }

  if (extra.length && missing.length) {
    return { ok: false, message: `多用了 ${extra.join('、')}，还差 ${missing.join('、')} 没用` };
  }
  if (extra.length) return { ok: false, message: `${extra.join('、')} 用多了，每张牌只能用一次` };
  if (missing.length) return { ok: false, message: `还差 ${missing.join('、')} 没用上` };
  return { ok: true, message: '' };
}

/* ------------------------------------------------------------------ *
 * 一句完整判定：从原始输入到「对 / 不对」
 * ------------------------------------------------------------------ */

/**
 * 返回 { ok, message }。
 * 全部失败路径都给出人话，不要只说「错误」——玩家改起来得知道改哪儿。
 */
export function judge(values, raw, mode = {}) {
  const text = String(raw || '').trim();
  if (!text) return { ok: false, message: '先写一个算式。' };

  let tokens;
  try {
    tokens = tokenize(text);
  } catch (e) {
    return { ok: false, message: e instanceof SolveError ? e.message : '这个算式读不懂。' };
  }
  if (!tokens.length) return { ok: false, message: '先写一个算式。' };

  // 模式不允许平方开方时先说这一句：比「还差 3、4 没用上」更贴近玩家的真实意图
  if (!mode.unary && tokens.some((t) => t.type === 'sq' || t.type === 'sqrt')) {
    return { ok: false, message: '这个模式不能用 ² 和 √，换个模式再试' };
  }

  const used = tokens.filter((t) => t.type === 'num').map((t) => t.value);
  const cards = checkCards(values, used);
  if (!cards.ok) return { ok: false, message: cards.message };

  let result;
  try {
    result = evaluate(tokens, mode);
  } catch (e) {
    return { ok: false, message: e instanceof SolveError ? e.message : '这个算式读不懂。' };
  }

  if (!fEq(result.value, frac(24))) {
    return { ok: false, message: `算出来是 ${fText(result.value)}，还不是 24。` };
  }
  return { ok: true, message: '' };
}

/* ------------------------------------------------------------------ *
 * 计分
 * ------------------------------------------------------------------ */

/**
 * 基础分看速度：110 分起，每秒扣 2 分，最低 20。
 * 看过答案的话这题基础分减半（连胜另外清零，在页面里做）。
 * 连胜最多加 50，封顶是为了别让一次长连胜把分数拉飞。
 */
export function scoreFor({ seconds, hintUsed = false, streak = 0 }) {
  const base = Math.max(20, Math.round(110 - seconds * 2));
  const adjusted = hintUsed ? Math.round(base / 2) : base;
  const streakBonus = Math.min(50, Math.max(0, streak) * 10);
  return { base, adjusted, streakBonus, total: adjusted + streakBonus };
}
