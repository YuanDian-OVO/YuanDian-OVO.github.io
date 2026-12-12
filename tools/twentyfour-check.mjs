/**
 * 24 点的自检：node tools/twentyfour-check.mjs
 *
 * 三个方向各测一遍：
 *   1. 分数运算对不对（尤其是 8÷(3−8÷3) 这种浮点会失真的）
 *   2. 判定的各种失败路径说的是不是人话
 *   3. 出题器出的题，解法重新解析回来是否真的等于 24，且牌面对得上
 */
import {
  makePuzzle, judge, evaluate, tokenize, fText, sameMultiset, scoreFor, frac, fEq,
} from '../src/games/twentyfour/solve.js';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) {
    pass += 1;
  } else {
    fail += 1;
    console.log(`  x ${name}${extra ? ' — ' + extra : ''}`);
  }
};

/* ---------- 1. 分数运算 ---------- */
const ev = (s, mode = {}) => fText(evaluate(tokenize(s), mode).value);

ok('8÷(3−8÷3) 精确等于 24', ev('8/(3-8/3)') === '24', ev('8/(3-8/3)'));
ok('3×8 等于 24', ev('3*8') === '24');
ok('(1+2+3)×4 等于 24', ev('(1+2+3)*4') === '24');
ok('(1+2+3)×4 全角也认', ev('（1＋2＋3）×4') === '24');
ok('12 不被拆成 1 和 2', ev('12*2') === '24');
ok('J 当 11 用', ev('J+13') === '24');
ok('A 当 1 用', ev('A*(1+2+3)*4') === '24');
ok('负数中间结果', ev('1-8') === '-7');
ok('一元负号', ev('-(3+5)+32') === '24');
ok('除不尽时保留分数', ev('7/2') === '7/2', ev('7/2'));
ok('除以 0 报错', (() => { try { ev('5/0'); return false; } catch (e) { return /除以 0/.test(e.message); } })());
ok('整数关拒绝分数中间值', (() => {
  try { ev('7/2', { integerOnly: true }); return false; } catch (e) { return /只用整数/.test(e.message); }
})());

/* ---------- 1b. 平方与开方 ---------- */
const UNARY = { integerOnly: true, unary: true };
ok('√9 = 3', ev('√9', UNARY) === '3', ev('√9', UNARY));
ok('√(3+1) = 2', ev('√(3+1)', UNARY) === '2');
ok('3² = 9', ev('3²', UNARY) === '9');
ok('(1+2)² = 9', ev('(1+2)²', UNARY) === '9');
ok('^2 也当平方', ev('4^2', UNARY) === '16');
ok('平方比负号紧：-3² = -9', ev('-3²', UNARY) === '-9', ev('-3²', UNARY));
ok('√ 只开完全平方数', (() => {
  try { ev('√5', UNARY); return false; } catch (e) { return /完全平方数/.test(e.message); }
})());
ok('分数开不了方', (() => {
  try { ev('√(1/4)', { unary: true }); return false; } catch (e) { return /只能开整数/.test(e.message); }
})());
ok('普通模式拒绝 √ 和 ²', (() => {
  try { ev('√9', { integerOnly: true }); return false; } catch (e) { return /不能用/.test(e.message); }
})());
ok('整数模式里平方出来是整数', ev('(1+1)²', UNARY) === '4');

/* ---------- 2. 判定 ---------- */
const m = (msg, ok2) => ok(msg, ok2, String(ok2));
m('正确答案通过', judge([1, 2, 3, 4], '(1+2+3)*4').ok);
m('牌没用全', !judge([1, 2, 3, 4], '1+2+3').ok);
m('牌用多了', !judge([1, 2, 3, 4], '1+2+3+4+4').ok);
m('算错', !judge([1, 2, 3, 4], '1+2+3+4').ok);
m('空输入', !judge([1, 2, 3, 4], '   ').ok);
m('括号没闭合', !judge([1, 2, 3, 4], '(1+2+3*4').ok);
m('乱字符', !judge([1, 2, 3, 4], '1+2+3+4x').ok);
ok('提示语带上算出的值', /10/.test(judge([1, 2, 3, 4], '1+2+3+4').message));

/* ---------- 3. 出题 ---------- */
const MODES = [
  { key: 'normal', cards: 4, integerOnly: true, unary: false },
  { key: 'challenge', cards: 4, integerOnly: true, unary: true },
  { key: 'hell', cards: 4, integerOnly: false, unary: true },
  { key: 'big', cards: 6, integerOnly: false, unary: true },
];
for (const mode of MODES) {
  const t0 = Date.now();
  let bad = 0;
  let unaryCount = 0;
  let dup = new Set();
  for (let i = 0; i < 300; i += 1) {
    const p = makePuzzle(mode);
    if (!p) {
      bad += 1;
      continue;
    }
    // 解法要能过判定，不只是能求值——判定还会核对牌面
    if (!judge(p.values, p.solution, mode).ok) bad += 1;
    const v = evaluate(tokenize(p.solution), mode);
    if (!fEq(v.value, frac(24))) bad += 1;
    if (!sameMultiset(p.values, v.numbers)) bad += 1;
    if (p.values.some((x) => x < 1 || x > 13)) bad += 1;
    if (/[√²]/.test(p.solution)) unaryCount += 1;
    dup.add(p.values.slice().sort((a, b) => a - b).join(','));
  }
  const ms = Date.now() - t0;
  ok(`${mode.key}：300 题全部有解且牌面对得上`, bad === 0, `${bad} 题不合格`);
  // 四张牌的整数可解牌型本来就只有几百种，抽 300 次必然撞车；
  // 这里只保证「不是反复出同一批」，阈值按 60% 拉开就够了。
  ok(`${mode.key}：300 题够分散`, dup.size > 180, `只有 ${dup.size} 种`);
  ok(`${mode.key}：出题够快`, ms < 4000, `用了 ${ms}ms`);
  if (mode.unary) ok(`${mode.key}：确实会出到平方/开方`, unaryCount > 30, `${unaryCount}/300`);
  if (!mode.unary) ok(`${mode.key}：不许出现平方/开方`, unaryCount === 0, `${unaryCount}/300`);
}

/* ---------- 4. 计分 ---------- */
const s = scoreFor({ seconds: 10, streak: 2 });
ok('计分：10 秒 + 连胜 2', s.total === 90 + 20, JSON.stringify(s));
ok('计分：用过提示减半', scoreFor({ seconds: 10, hintUsed: true }).adjusted === 45);
ok('计分：很慢也保底 20', scoreFor({ seconds: 500 }).base === 20);
ok('计分：连胜最多加 50', scoreFor({ seconds: 10, streak: 99 }).streakBonus === 50);

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
