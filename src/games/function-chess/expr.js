/**
 * 函数棋 · 表达式层
 *
 * 把用户输入的字符串（`0.8x`、`1.5sin(x/2)+0.2x`）解析成 `(x) => y`。
 * 递归下降，没有 eval，所以随便往里塞什么都只会得到一条中文报错。
 *
 * 支持：+ − * / ^、括号、隐式乘法（2x 等价 2*x）、
 *       sin cos tan abs sqrt log exp asin acos atan floor ceil round sign min max、
 *       常数 π 与 e、上标 ² ³。
 */

const funcs = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  abs: Math.abs,
  sqrt: Math.sqrt,
  log: Math.log,
  exp: Math.exp,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  sign: Math.sign,
};

const MAX_LENGTH = 120;
const MAX_TOKENS = 140;

/**
 * 词法：把字符串切成 token
 * @param {string} s
 * @returns {{t: string, v: any}[]}
 */
export function tokenize(s) {
  s = s
    .replace(/π/g, 'pi')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/[−–]/g, '-')
    // 键盘上的 x² 插入的是上标字符，这里还原成 ^2 / ^3，
    // 这样「显示得好看」和「能算」就不冲突。
    .replace(/²/g, '^2')
    .replace(/³/g, '^3');
  if (s.length > MAX_LENGTH) throw Error(`表达式太长（最多 ${MAX_LENGTH} 个字符）。`);
  const out = [];
  let i = 0;
  while (i < s.length) {
    if (/\s/.test(s[i])) {
      i++;
      continue;
    }
    const rest = s.slice(i);
    let m;
    if ((m = rest.match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/))) {
      out.push({ t: 'n', v: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if ((m = rest.match(/^[A-Za-z_][A-Za-z_0-9]*/))) {
      out.push({ t: 'id', v: m[0].toLowerCase() });
      i += m[0].length;
      continue;
    }
    if ('+-*/^(),'.includes(s[i])) {
      out.push({ t: s[i], v: s[i] });
      i++;
      continue;
    }
    throw Error('无法识别字符「' + s[i] + '」。');
  }
  out.push({ t: 'eof', v: '' });
  if (out.length > MAX_TOKENS) throw Error('表达式太复杂。');
  return out;
}

/**
 * 语法：递归下降解析成语法树，再编译成求值函数
 * @param {string} s
 * @returns {(x: number) => number}
 */
export function parse(s) {
  const ts = tokenize(s);
  let p = 0;
  const peek = () => ts[p];
  const take = () => ts[p++];

  function primary() {
    const t = take();
    if (t.t === 'n') return { k: 'n', v: t.v };
    if (t.t === '+' || t.t === '-') return { k: 'u', o: t.t, a: expr(25) };
    if (t.t === '(') {
      const a = expr(0);
      if (take().t !== ')') throw Error('括号没有配对。');
      return a;
    }
    if (t.t === 'id') {
      if (t.v === 'x') return { k: 'x' };
      if (t.v === 'pi') return { k: 'n', v: Math.PI };
      if (t.v === 'e') return { k: 'n', v: Math.E };
      if (funcs[t.v] || t.v === 'min' || t.v === 'max') {
        if (take().t !== '(') throw Error('函数 ' + t.v + ' 后需要左括号。');
        const a = expr(0);
        let b = null;
        if (peek().t === ',') {
          take();
          b = expr(0);
        }
        if (take().t !== ')') throw Error('函数括号没有配对。');
        if ((t.v === 'min' || t.v === 'max') && !b) throw Error(t.v + ' 需要两个参数。');
        if (b && t.v !== 'min' && t.v !== 'max') throw Error(t.v + ' 只接受一个参数。');
        return { k: 'f', o: t.v, a, b };
      }
      throw Error('未知名称「' + t.v + '」。');
    }
    throw Error('这里需要数字、x、函数或左括号。');
  }

  function expr(min) {
    let left = primary();
    for (;;) {
      const t = peek();
      let op = t.t;
      let implicit = false;
      let prec;
      if (op === '+' || op === '-') prec = 10;
      else if (op === '*' || op === '/') prec = 20;
      else if (op === '^') prec = 30;
      else if (t.t === 'n' || t.t === 'id' || t.t === '(') {
        prec = 20;
        op = '*';
        implicit = true;
      } else break;
      if (prec < min) break;
      if (!implicit) take();
      const right = expr(op === '^' ? prec : prec + 1);
      left = { k: 'b', o: op, a: left, b: right };
    }
    return left;
  }

  const tree = expr(0);
  if (peek().t !== 'eof') throw Error('表达式中有多余内容。');

  function ev(n, x) {
    switch (n.k) {
      case 'n':
        return n.v;
      case 'x':
        return x;
      case 'u':
        return n.o === '-' ? -ev(n.a, x) : ev(n.a, x);
      case 'b': {
        const a = ev(n.a, x);
        const b = ev(n.b, x);
        switch (n.o) {
          case '+':
            return a + b;
          case '-':
            return a - b;
          case '*':
            return a * b;
          case '/':
            return a / b;
          case '^':
            return Math.pow(a, b);
        }
        return NaN;
      }
      case 'f': {
        const a = ev(n.a, x);
        if (n.o === 'min') return Math.min(a, ev(n.b, x));
        if (n.o === 'max') return Math.max(a, ev(n.b, x));
        return funcs[n.o](a);
      }
    }
    return NaN;
  }

  return (x) => ev(tree, x);
}

/** 解析失败返回 null，不抛错（给实时预览用） */
export function tryParse(s) {
  if (!s || !s.trim()) return null;
  try {
    return parse(s);
  } catch (e) {
    return null;
  }
}
