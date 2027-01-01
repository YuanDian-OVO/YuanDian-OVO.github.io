/**
 * 斗地主 · 页面交互
 *
 * 单机：本地一份完整牌局，两个电脑座位用 AI 走棋。
 * 联机：只认服务端广播的「我这一座」的视图，前端不判定任何规则，只发操作意图。
 */

import {
  RANK_LABEL,
  SUIT_LABEL,
  createGame,
  applyAction,
  viewFor,
  sortCards,
  rankOf,
  isRedCard,
  comboLabel,
  legalMoves,
} from './engine.js';
import { aiDecide } from './ai.js';
import { createDoudizhuRoom, getOrCreateDoudizhuToken } from './room-client.js';

const ARENA_KEY = 'yd-doudizhu-arena';
const DEFAULT_ARENA = 'https://arena.mathgeo.dpdns.org';
const LEVEL_LABEL = { easy: '入门', medium: '进阶', hard: '大师' };
const ACTION_BUTTONS = ['callBtn', 'noCallBtn', 'robBtn', 'noRobBtn', 'doubleBtn', 'noDoubleBtn', 'hintBtn', 'passBtn', 'playBtn'];

const $ = (id) => document.getElementById(id);

const S = {
  mode: 'ai',
  level: 'medium',
  ai: null,
  aiGameNo: 1,
  online: null,
  client: null,
  room: null,
  netConnected: false,
  arenaBase: DEFAULT_ARENA,
  selected: new Set(),
  hintKey: '',
  hintIndex: 0,
  botTimer: 0,
  toastTimer: 0,
  resultKey: '',
  joinMsg: '',
  confirmOnOk: null,
  mounted: false,
};

/* ------------------------------ 小工具 ------------------------------ */

function toast(message) {
  const el = $('ddzToast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('is-on');
  clearTimeout(S.toastTimer);
  S.toastTimer = setTimeout(() => el.classList.remove('is-on'), 2600);
}

function getMe() {
  return S.mode === 'online' && S.online ? S.online.you : 0;
}

function getView() {
  if (S.mode === 'online') return S.online && S.online.game ? S.online.game : null;
  return S.ai ? viewFor(S.ai, 0) : null;
}

/** 相对座：你 / 上家 / 下家（按出牌顺序，你的下一家是「下家」）。 */
function relSeat(seat, me) {
  if (seat === me) return '你';
  return seat === (me + 1) % 3 ? '下家' : '上家';
}

function roleText(v, seat) {
  if (v.landlord === null) return '待定';
  return v.landlord === seat ? '地主' : '农民';
}

function levelLabel(level) {
  return LEVEL_LABEL[level] || '进阶';
}

function makeCardFace(card) {
  const frag = document.createDocumentFragment();
  if (card === null) return frag;
  const rank = rankOf(card);
  if (rank >= 16) {
    const r = document.createElement('span');
    r.className = 'ddz-card-rank';
    r.textContent = rank === 17 ? '大' : '小';
    const s = document.createElement('span');
    s.className = 'ddz-card-suit';
    s.textContent = '王';
    frag.append(r, s);
  } else {
    const r = document.createElement('span');
    r.className = 'ddz-card-rank';
    r.textContent = RANK_LABEL[rank];
    const s = document.createElement('span');
    s.className = 'ddz-card-suit';
    s.textContent = SUIT_LABEL[card % 4];
    frag.append(r, s);
  }
  return frag;
}

/** 桌面上的牌（非交互）。card 为 null 时是牌背。 */
function cardEl(card) {
  const el = document.createElement('span');
  el.className = 'ddz-card ddz-card-mini';
  if (card === null) {
    el.classList.add('ddz-card-back');
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
  if (isRedCard(card)) el.classList.add('is-red');
  if (rankOf(card) >= 16) el.classList.add('is-joker');
  el.append(makeCardFace(card));
  return el;
}

/* ------------------------------ 渲染 ------------------------------ */

function renderAll() {
  renderTabs();
  renderPanels();
  renderLevels();
  if (S.mode === 'online' && S.client) renderRoomBits();

  const v = getView();
  const me = getMe();
  const dlg = $('resultDialog');
  if (dlg && dlg.open && (!v || v.phase !== 'over')) dlg.close();

  if (!v) {
    renderEmpty(me);
    return;
  }

  if (v.phase !== 'play' || v.turn !== me) S.selected.clear();
  else for (const c of [...S.selected]) if (!v.hand.includes(c)) S.selected.delete(c);

  renderSeats(v, me);
  renderKitchen(v);
  renderPlayZone(v, me);
  renderHand(v, me);
  renderActions(v, me);
  renderStatus(v, me);
  renderLog(v, me);
  maybeShowResult(v, me);
}

function renderTabs() {
  const ai = $('tabAi');
  const online = $('tabOnline');
  if (!ai || !online) return;
  ai.classList.toggle('is-on', S.mode === 'ai');
  ai.setAttribute('aria-selected', S.mode === 'ai' ? 'true' : 'false');
  online.classList.toggle('is-on', S.mode === 'online');
  online.setAttribute('aria-selected', S.mode === 'online' ? 'true' : 'false');
}

function renderPanels() {
  const join = $('onlineJoin');
  const room = $('onlineRoom');
  if (!join || !room) return;
  $('aiPanel').hidden = S.mode !== 'ai';
  join.hidden = !(S.mode === 'online' && !S.client);
  room.hidden = !(S.mode === 'online' && !!S.client);
  $('joinMsg').textContent = S.joinMsg || '';
  if (S.client) $('roomCode').textContent = (S.room && S.room.code) || '------';
}

function renderLevels() {
  const seg = $('levelSeg');
  if (seg) {
    for (const btn of seg.querySelectorAll('button[data-level]')) {
      btn.setAttribute('aria-pressed', btn.dataset.level === S.level ? 'true' : 'false');
    }
  }
  const bot = $('botLevelSeg');
  if (bot) {
    const active = S.online ? S.online.botLevel : null;
    for (const btn of bot.querySelectorAll('button[data-level]')) {
      btn.setAttribute('aria-pressed', btn.dataset.level === active ? 'true' : 'false');
    }
  }
}

function renderRoomBits() {
  const o = S.online;
  $('netBadge').textContent = S.netConnected ? '已连接' : '连接断了';
  $('netBadge').classList.toggle('is-off', !S.netConnected);

  const start = $('startBtn');
  start.disabled = !!(o && o.active);
  start.textContent = o && o.active ? '牌局进行中' : o && o.gameNo ? '再来一局' : '开始发牌';

  let msg = '';
  if (!S.netConnected) msg = '连接断了，正在重连…';
  else if (!o) msg = '正在等房间回话…';
  else if (!o.game) msg = `已入座：${o.you + 1}号位。人不够会有电脑补上，点「开始发牌」。`;
  else if (o.game.phase === 'over') msg = '这一局打完了。点「再来一局」，或等别人开下一局。';
  else msg = `已入座：${o.you + 1}号位 · 第 ${o.gameNo} 局进行中`;
  if (o) msg += ` · 你的总积分 ${o.totals[o.you] > 0 ? '+' : ''}${o.totals[o.you] || 0}`;
  $('onlineMsg').textContent = msg;

  const ul = $('roomSeats');
  ul.innerHTML = '';
  if (!o) return;
  for (let i = 0; i < 3; i++) {
    const li = document.createElement('li');
    li.className = 'ddz-roomseat' + (i === o.you ? ' is-you' : '');
    const nm = document.createElement('span');
    nm.className = 'ddz-roomseat-name';
    nm.textContent = `${i + 1}号位${o.game && o.game.landlord === i ? ' · 地主' : ''}`;
    const st = document.createElement('span');
    st.className = 'ddz-roomseat-state';
    if (i === o.you) st.textContent = '你';
    else if (o.seats[i].bot) st.textContent = `电脑 · ${levelLabel(o.botLevel)}`;
    else if (o.seats[i].online) st.textContent = '已入座';
    else st.textContent = '离线（稍后电脑代打）';
    li.append(nm, st);
    ul.append(li);
  }
}

function renderEmpty(me) {
  $('leftRole').textContent = '待定';
  $('rightRole').textContent = '待定';
  $('meRole').textContent = '待定';
  $('leftCount').textContent = '—';
  $('rightCount').textContent = '—';
  $('meCount').textContent = '— 张';
  $('leftNote').textContent = '';
  $('rightNote').textContent = '';
  $('meNote').textContent = '';
  for (const id of ['seatLeft', 'seatRight']) $(id).classList.remove('is-landlord', 'is-turn');

  const kitchen = $('kitchenCards');
  kitchen.innerHTML = '';
  for (let i = 0; i < 3; i++) kitchen.append(cardEl(null));

  $('playWho').textContent = '还没有牌局';
  $('playCombo').textContent = '';
  $('playCards').innerHTML = '';
  $('hand').innerHTML = '';
  $('logList').innerHTML = '';
  $('historyCount').textContent = '0 条';

  for (const id of ACTION_BUTTONS) {
    $(id).hidden = true;
    $(id).disabled = true;
  }
  if (S.mode === 'online') {
    $('turnLine').textContent = S.online ? '房间里还没有牌局' : '正在连接房间…';
    $('subLine').textContent = S.online ? `房间 ${S.online.code} · 你是 ${S.online.you + 1} 号位` : '底分 1 · 倍数 ×1';
    $('actionHint').textContent = S.online ? '点「开始发牌」开一局。' : '正在连接房间…';
  } else {
    $('turnLine').textContent = '正在发牌…';
    $('subLine').textContent = '底分 1 · 倍数 ×1';
    $('actionHint').textContent = '正在发牌…';
  }
  $('multiLine').textContent = '×1';
  $('baseLine').textContent = '1';
  $('gameLine').textContent = '—';
}

function seatNote(v, seat, me) {
  const bits = [];
  if (S.mode === 'online' && S.online) {
    const st = S.online.seats[seat];
    if (st) {
      if (st.bot) bits.push(`电脑 · ${levelLabel(S.online.botLevel)}`);
      else if (st.online) bits.push('已入座');
      else bits.push('离线');
    }
  } else if (seat !== me) {
    bits.push('电脑');
  }
  if (v.phase === 'bid') {
    if (v.turn === seat) bits.push(v.bidStage === 'call' ? '正在叫…' : '正在抢…');
  } else if (v.phase === 'double') {
    if (v.doubles[seat] === null) {
      if (v.turn === seat) bits.push('正在想…');
    } else bits.push(v.doubles[seat] ? '已加倍' : '不加倍');
  } else if (v.phase === 'play') {
    if (v.turn === seat) bits.push('出牌中…');
  } else if (v.phase === 'over' && v.result && v.result.winner === seat) {
    bits.push('赢家');
  }
  return bits.join(' · ');
}

function renderSeats(v, me) {
  const left = (me + 2) % 3;
  const right = (me + 1) % 3;

  $('leftRole').textContent = roleText(v, left);
  $('rightRole').textContent = roleText(v, right);
  $('meRole').textContent = roleText(v, me);
  $('leftCount').textContent = String(v.counts[left]);
  $('rightCount').textContent = String(v.counts[right]);
  $('meCount').textContent = `${v.hand.length} 张`;

  $('leftNote').textContent = seatNote(v, left, me);
  $('rightNote').textContent = seatNote(v, right, me);
  $('meNote').textContent = seatNote(v, me, me);

  for (const [id, seat] of [['seatLeft', left], ['seatRight', right]]) {
    const el = $(id);
    el.classList.toggle('is-landlord', v.landlord === seat);
    el.classList.toggle('is-turn', v.phase !== 'over' && v.turn === seat);
  }
}

function renderKitchen(v) {
  const box = $('kitchenCards');
  box.innerHTML = '';
  const open = Array.isArray(v.bottom) && v.bottom.length === 3;
  box.classList.toggle('is-open', open);
  const cards = open ? sortCards(v.bottom) : [null, null, null];
  for (const c of cards) box.append(cardEl(c));
}

function renderPlayZone(v, me) {
  const box = $('playCards');
  const who = $('playWho');
  const combo = $('playCombo');
  box.innerHTML = '';

  if (v.lastPlay) {
    who.textContent = `${relSeat(v.lastPlay.seat, me)} 出了`;
    for (const c of v.lastPlay.cards) box.append(cardEl(c));
    combo.textContent = `${comboLabel(v.lastPlay.combo)} · ${v.lastPlay.cards.length} 张`;
  } else if (v.phase === 'play') {
    who.textContent = v.turn === me ? '该你领出' : `等 ${relSeat(v.turn, me)} 先出`;
    combo.textContent = '';
  } else if (v.phase === 'bid') {
    who.textContent = '叫地主阶段';
    combo.textContent = '三家轮流表态，有人叫了还能抢。';
  } else if (v.phase === 'double') {
    who.textContent = '加倍阶段';
    combo.textContent = '地主先选，两位农民接着选。';
  } else if (v.phase === 'over') {
    who.textContent = '这一局打完了';
    combo.textContent = '';
  }
}

function renderHand(v, me) {
  const box = $('hand');
  box.innerHTML = '';
  const hand = sortCards(v.hand);
  box.style.setProperty('--n', String(hand.length));

  if (!hand.length) {
    const empty = document.createElement('p');
    empty.className = 'ddz-hand-empty';
    empty.textContent = v.phase === 'over' ? '手牌出完了。' : '手上没有牌了。';
    box.append(empty);
    return;
  }

  for (const card of hand) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ddz-card ddz-hand-card';
    btn.dataset.card = String(card);
    if (isRedCard(card)) btn.classList.add('is-red');
    if (rankOf(card) >= 16) btn.classList.add('is-joker');
    if (S.selected.has(card)) btn.classList.add('is-picked');
    btn.setAttribute('aria-pressed', S.selected.has(card) ? 'true' : 'false');
    btn.setAttribute('aria-label', `${RANK_LABEL[rankOf(card)]}${rankOf(card) < 16 ? SUIT_LABEL[card % 4] : ''}`);
    btn.append(makeCardFace(card));
    box.append(btn);
  }
}

function renderActions(v, me) {
  const myTurn = v.turn === me && v.phase !== 'over';
  const inBid = myTurn && v.phase === 'bid';
  const inPlay = myTurn && v.phase === 'play';

  const show = (id, on) => {
    // 不可操作时同时 hidden + disabled：看得见的是能点的，不是自己回合脚本也点不动。
    $(id).hidden = !on;
    $(id).disabled = !on;
  };
  show('callBtn', inBid && v.bidStage === 'call');
  show('noCallBtn', inBid && v.bidStage === 'call');
  show('robBtn', inBid && v.bidStage === 'rob');
  show('noRobBtn', inBid && v.bidStage === 'rob');
  show('doubleBtn', myTurn && v.phase === 'double');
  show('noDoubleBtn', myTurn && v.phase === 'double');
  show('hintBtn', inPlay);
  show('playBtn', inPlay);
  show('passBtn', inPlay && !!v.lastPlay);

  let hint = '';
  if (v.phase === 'over') hint = '这一局结束了。';
  else if (!myTurn) hint = `等 ${relSeat(v.turn, me)} 走…`;
  else if (v.phase === 'bid') {
    hint = v.bidStage === 'call' ? '这手牌，你要不要当地主？' : '有人叫了地主。你抢，还是让给他？';
  } else if (v.phase === 'double') hint = '加倍？赢了多拿一倍，输了也多赔一倍。';
  else if (v.phase === 'play') {
    hint = v.lastPlay ? `上家出了 ${comboLabel(v.lastPlay.combo)}，能压就压。` : '这一轮你先出牌。';
  }
  if (S.mode === 'online' && S.client && !S.netConnected) hint = '连接断了，正在重连…';
  $('actionHint').textContent = hint;
}

function renderStatus(v, me) {
  let turn = '';
  if (v.phase === 'over') {
    turn = v.result ? `${v.result.landlordWin ? '地主' : '农民'}胜` : '本局结束';
  } else if (v.phase === 'bid') {
    if (v.bidStage === 'call') turn = v.turn === me ? '轮到你叫地主' : `${relSeat(v.turn, me)}正在叫地主…`;
    else turn = v.turn === me ? '轮到你抢地主' : `${relSeat(v.turn, me)}正在抢地主…`;
  } else if (v.phase === 'double') {
    turn = v.turn === me ? '这一把，加不加倍？' : `${relSeat(v.turn, me)}正在想加倍…`;
  } else if (v.phase === 'play') {
    if (v.turn === me) turn = v.lastPlay ? '轮到你出牌' : '轮到你出牌 · 你先出';
    else turn = `${relSeat(v.turn, me)}正在出牌…`;
  }
  $('turnLine').textContent = turn;

  const bits = [`底分 ${v.base}`, `倍数 ×${v.multiplier}`];
  if (v.landlord !== null) bits.push(`地主：${relSeat(v.landlord, me)}`);
  else if (v.bidStage === 'rob' && v.calledBy !== null) bits.push(`叫地主：${relSeat(v.calledBy, me)}`);
  if (S.mode === 'online' && S.online) bits.push(`你 ${S.online.totals[me] > 0 ? '+' : ''}${S.online.totals[me] || 0} 分`);
  $('subLine').textContent = bits.join(' · ');

  $('multiLine').textContent = `×${v.multiplier}`;
  $('baseLine').textContent = String(v.base);
  const no = S.mode === 'online' ? (S.online ? S.online.gameNo : 0) : S.aiGameNo;
  $('gameLine').textContent = no ? `第 ${no} 局` : '—';
}

function logText(h) {
  switch (h.t) {
    case 'call':
      return '叫地主';
    case 'no-call':
      return '不叫';
    case 'rob':
      return '抢地主';
    case 'no-rob':
      return '不抢';
    case 'double':
      return h.yes ? '加倍' : '不加倍';
    case 'landlord':
      return '当了地主';
    case 'redeal':
      return '三家都不叫，重新发牌';
    case 'pass':
      return '不出';
    case 'play':
      return `出 ${comboLabel(h.combo)} · ${h.cards.map((c) => RANK_LABEL[rankOf(c)]).join(' ')}`;
    case 'over':
      return h.landlordWin ? '地主胜' : '农民胜';
    default:
      return '';
  }
}

function renderLog(v, me) {
  const list = $('logList');
  list.innerHTML = '';
  $('historyCount').textContent = `${v.history.length} 条`;
  for (const h of v.history) {
    const li = document.createElement('li');
    li.className = `ddz-logitem ddz-log-${h.t}`;
    const who = document.createElement('b');
    who.textContent = typeof h.seat === 'number' && h.t !== 'landlord' ? relSeat(h.seat, me) : '';
    const what = document.createElement('span');
    what.textContent = logText(h);
    li.append(who, what);
    list.append(li);
  }
  list.scrollTop = list.scrollHeight;
}

function maybeShowResult(v, me) {
  if (v.phase !== 'over' || !v.result) return;
  const tag = S.mode === 'online' ? `o${S.online ? S.online.gameNo : 0}` : `a${S.aiGameNo}`;
  const key = `${tag}:${v.history.length}:${v.result.scores.join(',')}`;
  if (S.resultKey === key) return;
  S.resultKey = key;

  const r = v.result;
  const mine = r.scores[me] || 0;
  const title = mine > 0 ? '你赢了' : mine < 0 ? '你输了' : '打平了';
  const lines = [];
  lines.push(`${r.landlordWin ? '地主' : '农民'}获胜 · 地主：${relSeat(r.landlord, me)}`);
  lines.push(`底分 ${v.base} × 倍数 ${r.multiplier} → 你 ${mine > 0 ? '+' : ''}${mine} 分`);
  const tags = [];
  if (r.spring) tags.push('春天');
  if (r.antiSpring) tags.push('反春');
  if (r.bombs) tags.push(`炸弹 ${r.bombs}`);
  if (r.rocket) tags.push(`王炸 ${r.rocket}`);
  if (tags.length) lines.push(tags.join(' · '));
  if (S.mode === 'online' && S.online) {
    lines.push(`总积分 ${S.online.totals.map((t) => (t > 0 ? '+' : '') + t).join(' / ')}`);
  }
  openResult(title, lines.join('\n'));
}

function openResult(title, text) {
  $('resultTitle').textContent = title;
  $('resultText').textContent = text;
  $('resultAgainBtn').textContent = '再来一局';
  const d = $('resultDialog');
  if (!d.open) d.showModal();
}

/* ------------------------------ 本地单机 ------------------------------ */

function fallbackAction(view) {
  if (view.phase === 'bid') return { t: view.bidStage === 'call' ? 'no-call' : 'no-rob' };
  if (view.phase === 'double') return { t: 'double', yes: false };
  if (view.phase === 'play') {
    if (view.lastPlay) return { t: 'pass' };
    const sorted = sortCards(view.hand);
    if (sorted.length) return { t: 'play', cards: [sorted[sorted.length - 1]] };
  }
  return { t: 'pass' };
}

function startLocalGame(showToast = true) {
  clearTimeout(S.botTimer);
  S.aiGameNo += 1;
  S.ai = createGame();
  S.selected.clear();
  S.hintKey = '';
  S.hintIndex = 0;
  S.resultKey = '';
  renderAll();
  if (showToast) toast('重新发牌。');
  scheduleLocalBots(640);
}

function scheduleLocalBots(delay = 560) {
  clearTimeout(S.botTimer);
  if (S.mode !== 'ai' || !S.ai) return;
  if (S.ai.phase === 'over' || S.ai.turn === 0) return;
  S.botTimer = setTimeout(runOneBotTurn, delay);
}

function runOneBotTurn() {
  if (S.mode !== 'ai' || !S.ai) return;
  const state = S.ai;
  if (state.phase === 'over' || state.turn === 0) return;
  const seat = state.turn;
  const view = viewFor(state, seat);
  let res = applyAction(state, seat, aiDecide(view, seat, S.level, Math.random));
  if (!res.ok) res = applyAction(state, seat, fallbackAction(view));
  if (!res.ok) {
    toast(`电脑这一步没走成：${res.error || '未知错误'}`);
    return;
  }
  if (res.redealt) toast('三家都不叫，重新发牌。');
  S.selected.clear();
  S.hintKey = '';
  S.hintIndex = 0;
  renderAll();
  scheduleLocalBots(560 + Math.floor(Math.random() * 320));
}

function localAct(action) {
  if (S.mode !== 'ai' || !S.ai) return;
  const res = applyAction(S.ai, 0, action);
  if (!res.ok) {
    toast(res.error || '这一步走不了。');
    return;
  }
  if (res.redealt) toast('三家都不叫，重新发牌。');
  S.selected.clear();
  S.hintKey = '';
  S.hintIndex = 0;
  renderAll();
  scheduleLocalBots(600);
}

function act(action) {
  if (S.mode === 'ai') {
    localAct(action);
    return;
  }
  if (!S.client) return;
  if (!S.client.send({ t: 'act', action })) toast('连接断了，等一下再试。');
}

function onHint() {
  const v = getView();
  const me = getMe();
  if (!v || v.phase !== 'play' || v.turn !== me) return;
  const moves = legalMoves(v, me);
  if (!moves.length) {
    toast(v.lastPlay ? '没有能压过的牌，点「不出」就好。' : '手里没有能出的牌了。');
    return;
  }
  const key = `${v.history.length}:${v.lastPlay ? v.lastPlay.cards.join(',') : 'free'}`;
  if (S.hintKey !== key) {
    S.hintKey = key;
    S.hintIndex = 0;
  }
  moves.sort((a, b) => a.cards.length - b.cards.length || a.combo.rank - b.combo.rank);
  const pick = moves[S.hintIndex % moves.length];
  S.hintIndex += 1;
  S.selected = new Set(pick.cards);
  renderAll();
}

function submitPlay() {
  const v = getView();
  const me = getMe();
  if (!v || v.phase !== 'play' || v.turn !== me) return;
  if (!S.selected.size) {
    toast('先点选要出的牌。');
    return;
  }
  act({ t: 'play', cards: [...S.selected] });
}

function onHandClick(ev) {
  const btn = ev.target.closest('button.ddz-card');
  if (!btn) return;
  const v = getView();
  const me = getMe();
  if (!v || v.phase !== 'play' || v.turn !== me) return;
  const card = Number(btn.dataset.card);
  if (S.selected.has(card)) S.selected.delete(card);
  else S.selected.add(card);
  renderAll();
}

/* ------------------------------ 联机 ------------------------------ */

function baseArena() {
  try {
    const saved = localStorage.getItem(ARENA_KEY);
    if (saved) return saved;
  } catch {}
  return DEFAULT_ARENA;
}

function readArenaBase() {
  const el = $('arenaUrl');
  let v = (el.value || '').trim().replace(/\/+$/, '');
  if (!v) v = DEFAULT_ARENA;
  if (!/^https?:\/\/[^\s/]+/i.test(v)) {
    toast('房间服务地址要以 http:// 或 https:// 开头。');
    return null;
  }
  S.arenaBase = v;
  try {
    localStorage.setItem(ARENA_KEY, v);
  } catch {}
  el.value = v;
  return v;
}

function setArenaInput() {
  const el = $('arenaUrl');
  if (el) el.value = S.arenaBase;
}

function syncRoomQuery(code) {
  try {
    const url = new URL(location.href);
    if (code) url.searchParams.set('room', code);
    else url.searchParams.delete('room');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  } catch {}
}

function joinRoom(rawCode) {
  const code = String(rawCode || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12);
  if (code.length < 4) {
    S.joinMsg = '房间码不对，应该是六位字母数字。';
    renderPanels();
    return;
  }
  if (S.client) {
    const old = S.client;
    S.client = null;
    try {
      old.close();
    } catch {}
  }

  S.mode = 'online';
  S.joinMsg = '';
  S.online = null;
  S.netConnected = false;
  S.selected.clear();
  S.resultKey = '';
  S.room = { code };

  let client;
  try {
    client = createDoudizhuRoom(S.arenaBase || DEFAULT_ARENA, code, getOrCreateDoudizhuToken());
  } catch (err) {
    S.client = null;
    S.room = null;
    S.joinMsg = `进不去：${(err && err.message) || '房间服务连不上'}`;
    renderAll();
    return;
  }
  S.client = client;

  client.on('message', (msg) => {
    if (S.client !== client) return;
    handleOnlineMessage(msg);
  });
  client.on('close', () => {
    if (S.client !== client) return;
    S.netConnected = false;
    renderAll();
  });
  client.on('fatal', (info) => {
    if (S.client !== client) return;
    onlineFatal((info && info.message) || '进不去这个房间');
  });

  syncRoomQuery(code);
  renderAll();
}

function onlineFatal(message) {
  const c = S.client;
  S.client = null;
  if (c) {
    try {
      c.close();
    } catch {}
  }
  S.online = null;
  S.room = null;
  S.netConnected = false;
  S.joinMsg = `进不去：${message}`;
  syncRoomQuery('');
  renderAll();
}

function leaveRoom(silent = false) {
  const c = S.client;
  S.client = null;
  if (c) {
    try {
      c.send({ t: 'leave' });
    } catch {}
    try {
      c.close();
    } catch {}
  }
  S.online = null;
  S.room = null;
  S.netConnected = false;
  S.joinMsg = '';
  syncRoomQuery('');
  renderAll();
  if (!silent) toast('已离开房间。');
}

function handleOnlineMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.t === 'state') {
    const prev = S.online;
    S.online = msg;
    S.netConnected = true;
    if (!S.room || S.room.code !== msg.code) S.room = { code: msg.code };
    if (prev && prev.game && msg.game) {
      const oldKey = `${prev.gameNo}:${prev.game.turn}:${prev.game.phase}:${prev.game.history.length}`;
      const newKey = `${msg.gameNo}:${msg.game.turn}:${msg.game.phase}:${msg.game.history.length}`;
      if (oldKey !== newKey) {
        S.selected.clear();
        S.hintKey = '';
        S.hintIndex = 0;
      }
    }
    renderAll();
  } else if (msg.t === 'error') {
    toast(msg.message || '操作没成功。');
  }
}

async function createRoom() {
  const base = readArenaBase();
  if (!base) return;
  const btn = $('createRoomBtn');
  if (btn.disabled) return;
  btn.disabled = true;
  S.joinMsg = '正在开房…';
  renderPanels();
  try {
    const res = await fetch(`${base}/d/new`, { method: 'POST' });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '房间服务暂时不可用');
    S.joinMsg = '';
    joinRoom(data.code);
  } catch (err) {
    S.joinMsg = '开房失败：连不上房间服务，请检查网络或服务地址。';
    toast(S.joinMsg);
    renderPanels();
  } finally {
    btn.disabled = false;
  }
}

function requestMode(mode) {
  if (S.mode === mode) return;
  if (mode === 'ai') {
    if (S.client) {
      askConfirm('离开这间房？', '离开后你的座位会交给电脑，想回来得重新进房。', '离开，回单机', () => {
        leaveRoom(true);
        enterAiMode();
      });
      return;
    }
    enterAiMode();
    return;
  }
  clearTimeout(S.botTimer);
  S.mode = 'online';
  S.joinMsg = '';
  renderAll();
}

function enterAiMode() {
  S.mode = 'ai';
  if (!S.ai || S.ai.phase === 'over') {
    startLocalGame();
    return;
  }
  renderAll();
  scheduleLocalBots(500);
}

/* ------------------------------ 弹窗 ------------------------------ */

function askConfirm(title, text, okLabel, onOk) {
  $('confirmTitle').textContent = title;
  $('confirmText').textContent = text;
  $('confirmOkBtn').textContent = okLabel || '确定';
  S.confirmOnOk = onOk;
  const d = $('confirmDialog');
  if (!d.open) d.showModal();
}

function closeConfirm(run) {
  const cb = S.confirmOnOk;
  S.confirmOnOk = null;
  const d = $('confirmDialog');
  if (d.open) d.close();
  if (run && cb) cb();
}

function onAgain() {
  const d = $('resultDialog');
  if (d.open) d.close();
  if (S.mode === 'ai') {
    startLocalGame();
    return;
  }
  if (!S.client) return;
  if (S.online && S.online.active) {
    toast('这一局还没结束。');
    return;
  }
  if (!S.client.send({ t: 'start' })) toast('连接断了，等一下再试。');
}

/* ------------------------------ 挂载 ------------------------------ */

export function mountDoudizhu() {
  const root = document.getElementById('ddz');
  if (!root || S.mounted) return;
  S.mounted = true;

  S.arenaBase = baseArena();
  setArenaInput();
  S.aiGameNo = 0;
  startLocalGame(false);

  $('tabAi').addEventListener('click', () => requestMode('ai'));
  $('tabOnline').addEventListener('click', () => requestMode('online'));

  $('levelSeg').addEventListener('click', (ev) => {
    const btn = ev.target.closest('button[data-level]');
    if (!btn) return;
    S.level = btn.dataset.level;
    renderLevels();
    toast(`电脑难度：${levelLabel(S.level)}`);
  });

  $('botLevelSeg').addEventListener('click', (ev) => {
    const btn = ev.target.closest('button[data-level]');
    if (!btn || !S.client) return;
    if (!S.client.send({ t: 'botLevel', level: btn.dataset.level })) toast('连接断了，等一下再试。');
  });

  $('aiRestart').addEventListener('click', () => startLocalGame());
  $('hand').addEventListener('click', onHandClick);

  $('callBtn').addEventListener('click', () => act({ t: 'call' }));
  $('noCallBtn').addEventListener('click', () => act({ t: 'no-call' }));
  $('robBtn').addEventListener('click', () => act({ t: 'rob' }));
  $('noRobBtn').addEventListener('click', () => act({ t: 'no-rob' }));
  $('doubleBtn').addEventListener('click', () => act({ t: 'double', yes: true }));
  $('noDoubleBtn').addEventListener('click', () => act({ t: 'double', yes: false }));
  $('hintBtn').addEventListener('click', onHint);
  $('passBtn').addEventListener('click', () => act({ t: 'pass' }));
  $('playBtn').addEventListener('click', submitPlay);

  $('createRoomBtn').addEventListener('click', createRoom);
  $('joinRoomBtn').addEventListener('click', () => {
    const base = readArenaBase();
    if (!base) return;
    const code = ($('joinCodeInput').value || '').trim();
    if (code.replace(/[^a-zA-Z0-9]/g, '').length < 4) {
      S.joinMsg = '输入朋友给你的房间码（六位字母数字）。';
      renderPanels();
      return;
    }
    joinRoom(code);
  });
  $('joinCodeInput').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') $('joinRoomBtn').click();
  });

  $('startBtn').addEventListener('click', () => {
    if (!S.client) return;
    if (S.online && S.online.active) {
      toast('这一局还没打完。');
      return;
    }
    if (!S.client.send({ t: 'start' })) toast('连接断了，等一下再试。');
  });

  $('leaveRoomBtn').addEventListener('click', () => {
    askConfirm('离开这间房？', '离开后你的座位会交给电脑，想回来得重新进房。', '离开房间', () => {
      leaveRoom();
    });
  });

  $('copyCodeBtn').addEventListener('click', async () => {
    const code = (S.room && S.room.code) || '';
    if (!code) return;
    await copyText(code, `房间码 ${code} 已复制。`);
  });
  $('copyLinkBtn').addEventListener('click', async () => {
    const code = (S.room && S.room.code) || '';
    if (!code) return;
    const link = `${location.origin}${location.pathname}?room=${code}`;
    await copyText(link, '邀请链接已复制。');
  });

  $('resultCloseBtn').addEventListener('click', () => {
    const d = $('resultDialog');
    if (d.open) d.close();
  });
  $('resultAgainBtn').addEventListener('click', onAgain);

  $('confirmCancelBtn').addEventListener('click', () => closeConfirm(false));
  $('confirmOkBtn').addEventListener('click', () => closeConfirm(true));

  const room = (new URLSearchParams(location.search).get('room') || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (room.length >= 4) {
    S.mode = 'online';
    joinRoom(room);
  } else {
    renderAll();
    scheduleLocalBots(520);
  }
}

async function copyText(text, okMessage) {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMessage);
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast(okMessage);
    } catch {
      toast(`复制失败：${text}`);
    }
  }
}
