/**
 * 将军棋 · 直连战线（主站客户端）
 *
 * 房主浏览器是唯一的规则裁决者：它跑 GeneralsEngine，向每位访客发送
 * 按各自视野裁剪过的 view。Worker 默认只转发房间 / SDP / ICE；直连失败时按访客单独切到WSS中继。
 * 房主仍独占规则裁决；所有来自DataChannel或中继的输入都按不可信处理。
 */
import {
  GeneralsEngine,
  TILE,
  TICK_INTERVAL,
  MAX_PLAYERS,
  MAX_SPECTATORS,
  MAX_MOVE_QUEUE,
  ROOM_SETTINGS,
  cleanName,
} from './engine.js';
import { createBoard } from './board.js';

const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
const DEFAULT_SIGNAL = 'https://arena.mathgeo.dpdns.org';
const ownHost = /^https:\/\/([a-z0-9-]+\.)?mathgeo\.dpdns\.org$/i.test(location.origin) ? location.origin : null;
const SIGNAL = String(qs.get('signal') || window.__GENERALS_SIGNAL__ || ownHost || DEFAULT_SIGNAL).replace(/\/+$/, '');
const WS_BASE = SIGNAL.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
const ROOM_RE = /^[2-9A-HJ-NP-Z]{6}$/;
const NAME_KEY = 'yuandian.generals.name';
const ICE_SERVERS = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
const MAX_CHAT = 100;
const NS = 'http://www.w3.org/2000/svg';
const ZOOM_KEY = 'yuandian.generals.zoom';
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 4;
const ZOOM_STEP = 1.2;

const app = {
  role: null, // 'host' | 'guest'
  code: '',
  hostKey: '',
  name: '',
  screen: 'landing',
  pendingRoom: '',
  engine: null,
  view: null,
  viewElapsedMs: 0,
  viewReceivedAt: 0,
  selected: null,
  cursor: null, // 键盘光标所在的格；与 mouse hover 相互独立。
  localAlert: '',
  chat: [],
  chatSeq: 0,
  unread: 0,
  tab: 'log',
  zoom: 1,
  host: blankHost(),
  guest: blankGuest(),
};

let board = null;
let toastTimer = 0;
let lastLogKey = '';
let lastChatKey = '';
let lastQueueKey = '';
let lastLeaderboardKey = '';
let lastBoardView = null;
let lastBoardSelected = null;
let copyLabelTimer = 0;
let autoSelectedRound = null;

function blankHost() {
  return {
    ws: null,
    wsOpen: false,
    wsState: 'idle', // idle | connecting | open | closed
    peers: new Map(),
    tickWorker: null,
    tickTimer: null,
    gameStartedAt: 0,
    elapsedFrozen: 0,
  };
}

function blankGuest() {
  return {
    active: false,
    ws: null,
    wsOpen: false,
    pc: null,
    dc: null,
    stateDc: null,
    dcOpen: false,
    transport: 'rtc',
    relayTimer: 0,
    relayRequested: false,
    joined: false,
    peerId: null,
    pendingIce: [],
    connectTimer: null,
    failure: '',
    actionId: 0,
    lastRound: null,
    pendingState: null,
    lastStateSeq: 0,
    stateRaf: 0,
    stateRafUsesAnimationFrame: false,
    uiRaf: 0,
    uiRafUsesAnimationFrame: false,
    stateReceived: 0,
    stateApplied: 0,
    stateDropped: 0,
    renderMsTotal: 0,
    renderMsMax: 0,
    receivedRound: null,
    chatResetRound: null,
    optimisticQueue: null,
    queueAckStateReceived: null,
  };
}

/* ================================= helpers ================================= */

function h(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(symbol, className = 'icon') {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(NS, 'use');
  use.setAttribute('href', '#' + symbol);
  svg.append(use);
  return svg;
}

function setInlineError(node, message) {
  node.textContent = message || '';
  node.hidden = !message;
}

function toast(message, tone = '') {
  const node = $('toast');
  window.clearTimeout(toastTimer);
  node.textContent = message;
  if (tone) node.dataset.tone = tone;
  else delete node.dataset.tone;
  node.classList.add('show');
  toastTimer = window.setTimeout(() => node.classList.remove('show'), tone === 'error' ? 4600 : 3200);
}

function wsSend(ws, message) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  try { ws.send(JSON.stringify(message)); return true; } catch { return false; }
}

function dcSend(dc, message) {
  if (!dc || dc.readyState !== 'open') return false;
  try { dc.send(JSON.stringify(message)); return true; } catch { return false; }
}

function makeRelayChannel(sendRaw) {
  return {
    label: 'worker-relay',
    readyState: 'connecting',
    bufferedAmount: 0,
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    send(raw) {
      if (this.readyState !== 'open') throw new Error('relay channel is not open');
      if (!sendRaw(String(raw))) throw new Error('relay websocket is unavailable');
    },
    close() {
      if (this.readyState === 'closed') return;
      this.readyState = 'closed';
      if (this.onclose) window.setTimeout(() => this.onclose?.(), 0);
    },
  };
}

function openRelayChannel(channel) {
  if (!channel || channel.readyState === 'closed') return;
  channel.readyState = 'open';
  channel.onopen?.();
}

function deliverRelayData(channel, payload) {
  if (!channel || channel.readyState !== 'open' || typeof payload !== 'string') return;
  channel.onmessage?.({ data: payload });
}

function clearRelayTimer(owner) {
  if (owner?.relayTimer) window.clearTimeout(owner.relayTimer);
  if (owner) owner.relayTimer = 0;
}

function signalFor(code, role, hostKey = '') {
  const p = new URLSearchParams({ role });
  if (role === 'host') p.set('key', hostKey);
  return `${WS_BASE}/peer/room/${encodeURIComponent(code)}/ws?${p.toString()}`;
}

function typableName(raw) {
  return cleanName(raw, '');
}

function readSavedName() {
  try { return localStorage.getItem(NAME_KEY) || ''; } catch { return ''; }
}

function saveName(name) {
  try { localStorage.setItem(NAME_KEY, name); } catch { /* 隐身 / 禁用存储时仍可加入 */ }
}

function initialOf(name) {
  return Array.from(String(name || '').trim())[0]?.toUpperCase() || '?';
}

function columnName(x) {
  let n = x + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function coordLabel(index, w) {
  return columnName(index % w) + (Math.floor(index / w) + 1);
}

function formatClock(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hours ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

function currentInviteUrl(code) {
  const url = new URL(location.href);
  url.searchParams.delete('hosting');
  url.searchParams.delete('room');
  url.searchParams.set('room', code);
  url.hash = '';
  return url.toString();
}

function removeRoomFromAddress() {
  const url = new URL(location.href);
  url.searchParams.delete('hosting');
  url.searchParams.delete('room');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
}

function cleanChatText(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

function safeHex(value, fallback = '#6f96ff') {
  return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value) : fallback;
}

function openJoinedPeers() {
  return [...app.host.peers.values()].filter((p) => p.joined && p.dc && p.dc.readyState === 'open').length;
}

function localId() {
  if (app.role === 'host') return 'host';
  if (app.role === 'guest') return app.guest.peerId;
  return null;
}

/* ================================= chrome ================================= */

function updateChrome() {
  const badge = $('connBadge');
  let tone = '';
  let text = '本地待命';

  if (app.role === 'host') {
    const connected = openJoinedPeers();
    const activeGame = app.engine && app.engine.phase !== 'waiting';
    if (activeGame && connected > 0) {
      tone = 'ok';
      text = `${connected} 条直连`;
    } else if (app.host.wsOpen) {
      tone = 'ok';
      text = '信令在线';
    } else if (app.host.wsState === 'connecting') {
      tone = 'warn';
      text = '信令连接中';
    } else if (app.host.wsState === 'closed') {
      tone = connected > 0 ? 'warn' : 'bad';
      text = connected > 0 ? `${connected} 条直连 · 信令断开` : '信令已断开';
    }
  } else if (app.role === 'guest') {
    const g = app.guest;
    if (g.failure) {
      tone = 'bad';
      text = '未连接';
    } else if (g.joined) {
      tone = 'ok';
      text = '已直连房主';
    } else if (g.dcOpen) {
      tone = 'warn';
      text = '直连已打开';
    } else if (g.wsOpen) {
      tone = 'warn';
      text = '正在协商直连';
    } else if (g.active) {
      tone = 'warn';
      text = '信令连接中';
    }
  }
  badge.className = 'conn-badge' + (tone ? ` ${tone}` : '');
  $('connText').textContent = text;

  const inRoomScreen = app.screen === 'lobby' || app.screen === 'arena';
  const showRoom = Boolean(app.role && app.code) && inRoomScreen;
  $('topRoom').hidden = !showRoom;
  $('topRoomCode').textContent = showRoom ? app.code : '······';

  $('exitBtn').hidden = !(app.role && inRoomScreen);
  $('exitLabel').textContent = app.role === 'host' ? '解散房间' : '退出房间';
  const hostPlayer = app.engine?.players.get('host');
  const view = app.role === 'host' ? {
    phase: app.engine?.phase,
    me: { canAct: app.engine?.phase === 'playing' && hostPlayer?.alive && !hostPlayer?.spectator },
  } : app.view;
  if ($('findGeneralBtn')) $('findGeneralBtn').hidden = !(app.screen === 'arena' && view?.me?.canAct);
  if ($('surrenderBtn')) $('surrenderBtn').hidden = !(app.screen === 'arena' && view?.me?.canAct);
  if ($('stopRoundBtn')) $('stopRoundBtn').hidden = !(app.role === 'host' && view?.phase === 'playing');
}

function updateNameCount(input) {
  const count = Array.from(input.value).length;
  const target = input.id === 'hostName' ? $('hostNameCount') : $('guestNameCount');
  if (target) target.textContent = `${count} / 20`;
}

function setCreateBusy(busy) {
  $('createBtn').disabled = busy;
  $('createBtnText').textContent = busy ? '正在申请信令室…' : '创建房间';
  $('hostName').disabled = busy;
}

function setJoinBusy(busy, label = '') {
  $('joinBtn').disabled = busy;
  const span = $('joinBtn').querySelector('span');
  if (span) span.textContent = busy ? (label || '正在加入…') : '加入房间';
  $('guestName').disabled = busy;
}

function showScreen(name) {
  const map = {
    landing: 'landingView',
    join: 'joinView',
    connect: 'connectView',
    lobby: 'lobbyView',
    arena: 'arenaView',
  };
  if (!map[name]) return;
  if (name !== 'arena' && isBoardFullscreen()) exitBoardFullscreen();
  for (const [key, id] of Object.entries(map)) $(id).hidden = key !== name;
  const changed = app.screen !== name;
  app.screen = name;
  $('app').dataset.screen = name;
  const shell = document.querySelector('.game-page-shell[data-game="generals"]');
  if (shell) shell.dataset.gaScreen = name;
  updateChrome();
  if (name === 'lobby') renderLobby();
  else if (name === 'arena') {
    renderArena();
    if (board) board.refresh();
  }
  if (changed && name === 'landing') window.scrollTo(0, 0);
}

/* ================================= copy ================================= */

async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* 权限被拒时走手动选中兜底 */ }
  try {
    const face = $('inviteLink');
    if (face && face.value === text) {
      face.focus();
      face.select();
      const ok = document.execCommand('copy');
      face.setSelectionRange(0, 0);
      face.blur();
      if (ok) return true;
    }
    const helper = h('textarea');
    helper.value = text;
    helper.setAttribute('readonly', '');
    helper.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.append(helper);
    helper.select();
    const ok = document.execCommand('copy');
    helper.remove();
    return ok;
  } catch { return false; }
}

async function copyInviteLink() {
  if (!app.code) return;
  const button = $('copyLinkBtn');
  const label = button.querySelector('span');
  const original = label.textContent;
  const ok = await copyToClipboard(currentInviteUrl(app.code));
  window.clearTimeout(copyLabelTimer);
  label.textContent = ok ? '已复制' : '请手动复制';
  if (!ok) $('inviteLink').select();
  copyLabelTimer = window.setTimeout(() => { label.textContent = original; }, 1800);
  toast(ok ? '邀请链接已复制，发给朋友就能入局。' : '浏览器不允许自动复制，请手动复制输入框里的链接。', ok ? 'ok' : 'error');
}

async function copyRoomCode() {
  if (!app.code) return;
  const ok = await copyToClipboard(app.code);
  toast(ok ? '房间代码已复制。' : '复制失败，请手动选中房间代码。', ok ? 'ok' : 'error');
}

/* ================================= HOST ================================= */

function hostElapsed() {
  if (!app.engine) return 0;
  if (app.engine.phase === 'playing' && app.host.gameStartedAt) {
    return Math.max(0, Date.now() - app.host.gameStartedAt);
  }
  return app.host.elapsedFrozen || 0;
}

function hostView() {
  if (!app.engine) return null;
  const v = app.engine.view('host');
  if (!v) return null;
  v.elapsedMs = hostElapsed();
  return v;
}

async function createRoom() {
  if (app.role || app.screen !== 'landing') return;
  if ($('createBtn').disabled) return;
  setInlineError($('landingError'), '');
  const name = typableName($('hostName').value);
  if (!name) {
    setInlineError($('landingError'), '先给自己起一个指挥官名，再创建房间。');
    $('hostName').focus();
    return;
  }
  saveName(name);
  setCreateBusy(true);
  app.host = blankHost();
  try {
    const res = await fetch(SIGNAL + '/peer/new', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    let data;
    try { data = await res.json(); } catch { throw new Error(`信令服务没有返回 JSON（HTTP ${res.status}）`); }
    if (!res.ok || !data.ok || !data.hostKey) throw new Error(data.error || `创建房间失败（HTTP ${res.status}）`);
    const code = String(data.code || '').toUpperCase();
    if (!ROOM_RE.test(code)) throw new Error('房间码格式异常');
    if (app.screen !== 'landing' || app.role) return;

    app.role = 'host';
    app.code = code;
    app.hostKey = data.hostKey;
    app.name = name;
    app.engine = new GeneralsEngine();
    app.engine.createHost('host', name);
    app.view = null;
    app.viewElapsedMs = 0;
    app.selected = null;
    app.cursor = null;
    app.localAlert = '';
    app.chat = [];
    app.chatSeq = 0;
    app.unread = 0;
    app.tab = 'log';
    lastLogKey = '';
    lastChatKey = '';
    lastBoardView = null;
    lastBoardSelected = null;
    $('inviteLink').value = currentInviteUrl(code);

    const url = new URL(location.href);
    url.searchParams.delete('room');
    url.searchParams.set('hosting', code);
    history.replaceState(null, '', url.pathname + url.search + url.hash);

    setCreateBusy(false);
    showScreen('lobby');
    connectHostSignal();
    toast('房间已经开好，把邀请链接发给朋友。', 'ok');
  } catch (error) {
    setCreateBusy(false);
    setInlineError($('landingError'), '建房失败：' + (error?.message || '信令服务暂时不可用') + '。请确认网络正常后重试。');
  }
}

function connectHostSignal() {
  const host = app.host;
  const ws = new WebSocket(signalFor(app.code, 'host', app.hostKey));
  host.ws = ws;
  host.wsOpen = false;
  host.wsState = 'connecting';
  updateChrome();

  ws.onopen = () => {
    if (app.host !== host || host.ws !== ws || app.role !== 'host') return;
    if (host.wsState === 'connecting') updateChrome();
  };
  ws.onerror = () => {
    if (app.host !== host || host.ws !== ws || app.role !== 'host' || host.wsOpen) return;
    if (host.wsState === 'connecting') {
      host.wsState = 'closed';
      toast('没能连接信令服务，房间暂时无法接纳新朋友。', 'error');
      updateChrome();
    }
  };
  ws.onclose = () => {
    if (app.host !== host || host.ws !== ws || app.role !== 'host') return;
    const wasOpen = host.wsOpen;
    host.wsOpen = false;
    host.wsState = 'closed';
    for (const [id, peer] of host.peers) {
      if (peer.transport === 'relay') dropHostPeer(id, '中继连接断开');
    }
    if (wasOpen) toast('信令连接断开了。已有直连不受影响，新的朋友暂时无法加入。', 'error');
    updateChrome();
  };
  ws.onmessage = (event) => {
    if (app.host !== host || host.ws !== ws || app.role !== 'host') return;
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'welcome') {
      host.wsOpen = true;
      host.wsState = 'open';
      updateChrome();
    } else if (msg.t === 'peer-joined' && typeof msg.id === 'string') {
      hostPeerJoined(msg.id);
    } else if (msg.t === 'peer-left' && typeof msg.id === 'string') {
      dropHostPeer(msg.id, '掉线了');
    } else if (msg.t === 'signal' && typeof msg.from === 'string') {
      onHostSignal(msg.from, msg.payload).catch(() => {});
    } else if (msg.t === 'peer-present' && typeof msg.id === 'string') {
      // 信令重连时的在线访客提示；正常流程里由 peer-joined 触发。
      if (!host.peers.has(msg.id)) hostPeerJoined(msg.id);
    } else if (msg.t === 'relay-request' && typeof msg.from === 'string') {
      const peer = host.peers.get(msg.from);
      if (peer) activateHostRelay(peer, '访客网络无法直连');
    } else if (msg.t === 'relay-data' && typeof msg.from === 'string') {
      const peer = host.peers.get(msg.from);
      if (peer?.transport === 'relay') deliverRelayData(peer.dc, msg.payload);
    } else if (msg.t === 'relay-error' && typeof msg.to === 'string') {
      const peer = host.peers.get(msg.to);
      if (peer?.transport === 'relay') dropHostPeer(peer.id, '中继发送失败');
    }
  };
}

function createHostPeer(id) {
  const host = app.host;
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS, bundlePolicy: 'max-bundle' });
  const peer = {
    id, pc, dc: null, stateDc: null, joined: false, name: '',
    pendingIce: [], closed: false, transport: 'rtc', relayTimer: 0,
  };
  host.peers.set(id, peer);
  pc.onicecandidate = (event) => {
    if (!event.candidate || peer.closed) return;
    wsSend(host.ws, {
      t: 'signal', to: id,
      payload: { kind: 'ice', candidate: event.candidate.toJSON() },
    });
  };
  pc.onconnectionstatechange = () => {
    if (peer.closed) return;
    if (pc.connectionState === 'failed') activateHostRelay(peer, '直连失败');
  };
  pc.ondatachannel = () => {};
  const dc = pc.createDataChannel('generals-game', { ordered: true });
  peer.dc = dc;
  // 状态快照允许丢包和乱序：只保留最新一张，不与操作、聊天争抢可靠队列。
  const stateDc = pc.createDataChannel('generals-state', { ordered: false, maxRetransmits: 0 });
  peer.stateDc = stateDc;
  stateDc.onopen = () => { if (!peer.closed) updateChrome(); };
  stateDc.onclose = () => {
    if (peer.stateDc === stateDc) peer.stateDc = null;
    if (!peer.closed) updateChrome();
  };
  stateDc.onerror = () => {};
  dc.onopen = () => {
    if (peer.closed) return;
    clearRelayTimer(peer);
    updateChrome();
  };
  dc.onmessage = (event) => {
    if (!peer.closed) onHostData(peer, event.data);
  };
  dc.onclose = () => {
    if (!peer.closed && peer.transport === 'rtc') activateHostRelay(peer, '直连断开');
  };
  dc.onerror = () => {};
  peer.relayTimer = window.setTimeout(() => {
    if (!peer.closed && peer.transport === 'rtc' && peer.dc?.readyState !== 'open') {
      activateHostRelay(peer, '直连超时');
    }
  }, 12000);
  return peer;
}

function hostPeerJoined(id) {
  const host = app.host;
  if (!app.engine) return;
  if (host.peers.has(id)) dropHostPeer(id, '重新连接');
  const peer = createHostPeer(id);
  offerHostPeer(peer).catch(() => {
    if (host.peers.get(id) === peer) dropHostPeer(id, '握手失败');
  });
}

async function offerHostPeer(peer) {
  const host = app.host;
  const offer = await peer.pc.createOffer();
  if (peer.closed) return;
  await peer.pc.setLocalDescription(offer);
  if (peer.closed) return;
  wsSend(host.ws, {
    t: 'signal', to: peer.id,
    payload: { kind: 'offer', sdp: { type: peer.pc.localDescription.type, sdp: peer.pc.localDescription.sdp } },
  });
}

async function onHostSignal(from, payload) {
  const peer = app.host.peers.get(from);
  if (!peer || peer.closed || !payload || typeof payload !== 'object') return;
  try {
    if (payload.kind === 'answer' && payload.sdp) {
      if (peer.pc.signalingState !== 'have-local-offer') return;
      await peer.pc.setRemoteDescription(payload.sdp);
      const pending = peer.pendingIce.splice(0);
      for (const candidate of pending) {
        try { await peer.pc.addIceCandidate(candidate); } catch { /* 过期候选不影响已建立路径 */ }
      }
    } else if (payload.kind === 'ice' && payload.candidate) {
      if (!peer.pc.remoteDescription) peer.pendingIce.push(payload.candidate);
      else await peer.pc.addIceCandidate(payload.candidate).catch(() => {});
    }
  } catch {
    // 握手失败会由连接状态 / 候选项超时呈现；不要在这里清空别的 peer。
  }
}

function closeRtcPeer(peer) {
  const stateDc = peer?.stateDc;
  if (stateDc) {
    stateDc.onopen = null;
    stateDc.onmessage = null;
    stateDc.onclose = null;
    stateDc.onerror = null;
    try { stateDc.close(); } catch { /* already closed */ }
  }
  if (peer) peer.stateDc = null;
  const dc = peer?.dc;
  if (dc && dc.label !== 'worker-relay') {
    dc.onopen = null;
    dc.onmessage = null;
    dc.onclose = null;
    dc.onerror = null;
    try { dc.close(); } catch { /* already closed */ }
  }
  const pc = peer?.pc;
  if (pc) {
    pc.onicecandidate = null;
    pc.onconnectionstatechange = null;
    pc.ondatachannel = null;
    try { pc.close(); } catch { /* already closed */ }
  }
  if (peer) peer.pc = null;
}

function activateHostRelay(peer, reason = '直连失败') {
  const host = app.host;
  if (!peer || peer.closed || peer.transport === 'relay' || host.peers.get(peer.id) !== peer) return;
  if (!host.wsOpen || host.ws?.readyState !== WebSocket.OPEN) {
    dropHostPeer(peer.id, reason);
    return;
  }
  clearRelayTimer(peer);
  peer.transport = 'relay';
  closeRtcPeer(peer);
  peer.stateDc = null;
  const channel = makeRelayChannel((payload) => wsSend(host.ws, {
    t: 'relay-data', to: peer.id, payload,
  }));
  peer.dc = channel;
  channel.onopen = () => { if (!peer.closed) updateChrome(); };
  channel.onmessage = (event) => { if (!peer.closed) onHostData(peer, event.data); };
  channel.onclose = () => { if (!peer.closed) dropHostPeer(peer.id, '中继连接断开'); };

  // WebSocket preserves message order: the guest receives relay-start before any game data.
  if (!wsSend(host.ws, { t: 'relay-start', to: peer.id })) {
    dropHostPeer(peer.id, '中继启动失败');
    return;
  }
  openRelayChannel(channel);
  if (peer.joined && app.engine?.players.has(peer.id)) {
    const s = app.engine.view(peer.id);
    if (s) {
      peer.stateSeq = (peer.stateSeq || 0) + 1;
      dcSend(channel, { t: 'state', s, elapsedMs: hostElapsed(), seq: peer.stateSeq });
    }
  }
  updateChrome();
}

function closeHostPeerTransport(peer) {
  clearRelayTimer(peer);
  peer.closed = true;
  if (peer.stateDc) {
    peer.stateDc.onopen = null;
    peer.stateDc.onclose = null;
    try { peer.stateDc.close(); } catch { /* already closed */ }
    peer.stateDc = null;
  }
  if (peer.dc) {
    peer.dc.onopen = null;
    peer.dc.onmessage = null;
    peer.dc.onclose = null;
    peer.dc.onerror = null;
    try { peer.dc.close(); } catch { /* already closed */ }
  }
  if (peer.pc) {
    peer.pc.onicecandidate = null;
    peer.pc.onconnectionstatechange = null;
    peer.pc.ondatachannel = null;
    try { peer.pc.close(); } catch { /* already closed */ }
  }
}

function dropHostPeer(id, reason) {
  const host = app.host;
  const peer = host.peers.get(id);
  if (!peer) return;
  host.peers.delete(id);
  closeHostPeerTransport(peer);
  let changed = false;
  if (app.role === 'host' && app.engine && peer.joined && app.engine.players.has(id)) {
    changed = app.engine.removePlayer(id, reason);
  }
  if (changed) syncHostAfterChange();
  else updateChrome();
}

function onHostData(peer, raw) {
  if (!app.engine || app.role !== 'host' || peer.closed) return;
  let msg;
  try { msg = JSON.parse(raw); } catch { return; }
  if (!msg || typeof msg !== 'object') return;

  if (msg.t === 'hello') {
    if (peer.joined) return;
    const engine = app.engine;
    if (engine.connectedPlayers().length >= MAX_PLAYERS + MAX_SPECTATORS) {
      dcSend(peer.dc, { t: 'reject', message: `房间已满（${MAX_PLAYERS} 个玩家席、${MAX_SPECTATORS} 个观战席）。` });
      return;
    }
    let p;
    try { p = engine.addPlayer(peer.id, msg.name); } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      dcSend(peer.dc, { t: 'reject', message: error.message });
      return;
    }
    peer.joined = true;
    peer.name = p.name;
    syncHostAfterChange();
    return;
  }

  if (!peer.joined || !app.engine.players.has(peer.id)) return;

  if (msg.t === 'action') {
    const id = Number.isFinite(msg.id) ? msg.id : null;
    const action = msg.action && typeof msg.action === 'object' ? msg.action : {};
    let result = { ok: false, error: '未知行动' };
    if (action.kind === 'queue') {
      result = app.engine.enqueue(peer.id, action.from, action.to);
    } else if (action.kind === 'mark') {
      result = app.engine.mark(peer.id, action.cell);
    } else if (action.kind === 'undo') {
      result = app.engine.cancelQueue(peer.id, false) ? { ok: true } : { ok: false, error: '当前不能撤回指令' };
    } else if (action.kind === 'clear') {
      result = app.engine.cancelQueue(peer.id, true) ? { ok: true } : { ok: false, error: '当前不能清空队列' };
    } else if (action.kind === 'surrender') {
      result = app.engine.surrender(peer.id);
    }
    if (!result.ok) {
      if (id != null) dcSend(peer.dc, { t: 'reject', id, message: result.error || '行动无效' });
    } else {
      syncHostAfterChange();
      if (id != null && ['queue', 'undo', 'clear'].includes(action.kind)) {
        const view = app.engine.view(peer.id);
        dcSend(peer.dc, {
          t: 'queue',
          id,
          tick: view?.tick,
          queue: Array.isArray(view?.me?.queue) ? view.me.queue : [],
        });
      }
    }
    return;
  }

  if (msg.t === 'chat') {
    const text = cleanChatText(msg.text);
    if (!text) return;
    const p = app.engine.players.get(peer.id);
    if (!p) return;
    const entry = makeChatEntry(peer.id, p.name, p.color.hex, text);
    pushChat(entry);
    for (const other of app.host.peers.values()) {
      if (other.joined && other.dc) dcSend(other.dc, { t: 'chat', entry });
    }
  }
}

function broadcastStates() {
  const engine = app.engine;
  if (!engine || app.role !== 'host') return;
  const elapsedMs = hostElapsed();
  for (const peer of app.host.peers.values()) {
    if (!peer.joined || peer.closed || !peer.dc || peer.dc.readyState !== 'open') continue;
    if (!engine.players.has(peer.id)) continue;
    const channel = peer.stateDc?.readyState === 'open' ? peer.stateDc : peer.dc;
    // 页面暂时处理不过来时宁可少发一张旧快照，也不要积压一串过期局面。
    if (channel.bufferedAmount > 64 * 1024) continue;
    const s = engine.view(peer.id);
    if (s) {
      peer.stateSeq = (peer.stateSeq || 0) + 1;
      dcSend(channel, { t: 'state', s, elapsedMs, seq: peer.stateSeq });
    }
  }
}

/*
 * 房主节拍不能交给页面 setInterval：浏览器会把隐藏标签页的定时器压到约 1 秒一次，
 * 房主一切去聊天窗口，整局就变成 1 拍/秒。Worker 的定时器不受这层节流影响，
 * 仍按 200ms 发消息，主线程只负责在收到消息后推进游戏并广播。
 */
const HOST_TICK_WORKER_SOURCE = `
  var interval = ${Number(TICK_INTERVAL)};
  var next = performance.now() + interval;
  function schedule() {
    setTimeout(function () {
      var now = performance.now();
      postMessage(0);
      next += interval;
      // 笔记本睡眠/长时间卡顿之后重新对齐，不补发一串积压的节拍。
      if (now - next > interval) next = now + interval;
      schedule();
    }, Math.max(0, next - performance.now()));
  }
  schedule();
`;

function stopHostTicker() {
  const host = app.host;
  if (host.tickWorker) {
    host.tickWorker.onmessage = null;
    host.tickWorker.onerror = null;
    try { host.tickWorker.terminate(); } catch { /* already stopped */ }
    host.tickWorker = null;
  }
  if (host.tickTimer) {
    window.clearInterval(host.tickTimer);
    host.tickTimer = null;
  }
}

function runHostTick() {
  if (app.role !== 'host' || !app.engine || app.engine.phase !== 'playing') {
    stopHostTicker();
    return;
  }
  app.engine.tickOnce();
  if (app.engine.phase !== 'playing') {
    app.host.elapsedFrozen = Math.max(0, Date.now() - app.host.gameStartedAt);
    stopHostTicker();
  }
  broadcastStates();
  renderArena();
  updateChrome();
}

function startHostTicker() {
  stopHostTicker();
  const host = app.host;
  let worker = null;
  let workerUrl = '';
  if (typeof Worker === 'function') {
    try {
      workerUrl = URL.createObjectURL(new Blob([HOST_TICK_WORKER_SOURCE], { type: 'text/javascript' }));
      worker = new Worker(workerUrl);
    } catch {
      worker = null;
    } finally {
      if (workerUrl) URL.revokeObjectURL(workerUrl);
    }
  }
  if (worker) {
    host.tickWorker = worker;
    worker.onmessage = runHostTick;
    worker.onerror = () => {
      if (host.tickWorker !== worker) return;
      stopHostTicker();
      toast('对局计时出现异常，请刷新页面后重试。', 'error');
    };
    return;
  }
  // 极老的浏览器没有 Worker 时才走这条降级路径。
  host.tickTimer = window.setInterval(runHostTick, TICK_INTERVAL);
}

function syncHostAfterChange() {
  if (app.role !== 'host' || !app.engine) return;
  const host = app.host;
  if (app.engine.phase !== 'playing' && (host.tickWorker || host.tickTimer)) {
    stopHostTicker();
    if (!host.elapsedFrozen && host.gameStartedAt) host.elapsedFrozen = Math.max(0, Date.now() - host.gameStartedAt);
  }
  // 对局中的正式状态由 200ms tick 发送。操作回显不再额外广播整张视图，
  // 否则按住方向键时会把访客推入几十次/秒的全量重绘；拒绝消息仍会即时返回。
  if (app.engine.phase !== 'playing') broadcastStates();
  if (app.screen === 'lobby') renderLobby();
  else if (app.screen === 'arena') renderArena();
  updateChrome();
}

function startHostRound() {
  if (app.role !== 'host' || !app.engine) return;
  if (app.engine.phase === 'playing') return;
  const result = app.engine.startRound();
  if (!result.ok) {
    toast(result.error || '现在还不能开始对局', 'error');
    return;
  }
  app.host.gameStartedAt = Date.now();
  app.host.elapsedFrozen = 0;
  app.selected = null;
  app.cursor = null;
  app.localAlert = '';
  showScreen('arena');
  broadcastStates();
  renderArena();
  focusBoard();
  startHostTicker();
}

function stopHost() {
  const host = app.host;
  stopHostTicker();
  for (const peer of host.peers.values()) closeHostPeerTransport(peer);
  host.peers.clear();
  if (host.ws) {
    host.ws.onopen = null;
    host.ws.onerror = null;
    host.ws.onclose = null;
    host.ws.onmessage = null;
    try { host.ws.close(); } catch { /* already closed */ }
  }
  host.ws = null;
  host.wsOpen = false;
  host.wsState = 'idle';
  app.host = blankHost();
}

/* ================================= GUEST ================================= */

function disposeGuestTransport(g) {
  if (!g) return;
  g.active = false;
  clearRelayTimer(g);
  cancelGuestFrame(g, 'stateRaf');
  cancelGuestFrame(g, 'uiRaf');
  g.pendingState = null;
  if (g.connectTimer) window.clearTimeout(g.connectTimer);
  g.connectTimer = null;
  if (g.ws) {
    g.ws.onopen = null;
    g.ws.onerror = null;
    g.ws.onclose = null;
    g.ws.onmessage = null;
    try { g.ws.close(); } catch { /* already closed */ }
  }
  g.ws = null;
  g.wsOpen = false;
  if (g.stateDc) {
    g.stateDc.onopen = null;
    g.stateDc.onmessage = null;
    g.stateDc.onclose = null;
    g.stateDc.onerror = null;
    try { g.stateDc.close(); } catch { /* already closed */ }
  }
  g.stateDc = null;
  if (g.dc) {
    g.dc.onopen = null;
    g.dc.onmessage = null;
    g.dc.onclose = null;
    g.dc.onerror = null;
    try { g.dc.close(); } catch { /* already closed */ }
  }
  g.dc = null;
  g.dcOpen = false;
  if (g.pc) {
    g.pc.onicecandidate = null;
    g.pc.onconnectionstatechange = null;
    g.pc.ondatachannel = null;
    try { g.pc.close(); } catch { /* already closed */ }
  }
  g.pc = null;
  g.pendingIce = [];
}

function beginGuestJoin(name, code) {
  if (app.guest) disposeGuestTransport(app.guest);
  app.role = 'guest';
  app.name = name;
  app.code = code;
  app.engine = null;
  app.view = null;
  app.viewElapsedMs = 0;
  app.selected = null;
  app.localAlert = '';
  app.chat = [];
  app.unread = 0;
  app.chatSeq = 0;
  lastChatKey = '';
  lastLogKey = '';
  lastBoardView = null;
  lastBoardSelected = null;
  app.guest = blankGuest();
  app.guest.active = true;
  showScreen('connect');
  updateConnectStage('signal');
  $('connectTitle').textContent = '正在敲房主的门';
  $('connectDesc').textContent = '先接入信令室，再和房主交换一条加密直连。';
  $('connectCode').textContent = code;
  $('retryJoinBtn').hidden = true;
  updateChrome();
  connectGuestSignal();
}

function connectGuestSignal() {
  const g = app.guest;
  if (!g || !g.active || app.role !== 'guest') return;
  const ws = new WebSocket(signalFor(app.code, 'guest'));
  g.ws = ws;
  g.connectTimer = window.setTimeout(() => {
    if (g !== app.guest || !g.active || g.joined) return;
    guestFail('连接超时：房主没有回应，或当前网络打不通直连。请确认房主页面仍然在线，然后再试一次。');
  }, 20000);

  ws.onopen = () => {
    if (g !== app.guest || g.ws !== ws || app.role !== 'guest') return;
    g.wsOpen = true;
    updateChrome();
  };
  ws.onerror = () => {
    if (g !== app.guest || g.ws !== ws || app.role !== 'guest' || g.failure) return;
    if (!g.wsOpen) {
      guestFail('连不上信令服务。请检查网络，或确认邀请链接里的地址可以打开，然后再试一次。');
    }
  };
  ws.onclose = () => {
    if (g !== app.guest || g.ws !== ws || app.role !== 'guest' || g.failure) return;
    if (g.transport !== 'relay' && g.joined && g.dcOpen) return; // 直连建成后信令断开不影响RTC。
    g.wsOpen = false;
    guestFail(g.transport === 'relay'
      ? '房间中继连接断开了。请重新加入房间。'
      : '与信令室的连接断开了，这次没有连上房主。请确认房主页面仍在线后重试。');
  };
  ws.onmessage = (event) => {
    if (g !== app.guest || g.ws !== ws || app.role !== 'guest' || g.failure) return;
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'welcome') {
      g.wsOpen = true;
      g.peerId = typeof msg.id === 'string' ? msg.id : null;
      updateConnectStage('offer');
      $('connectTitle').textContent = '正在和房主握手';
      $('connectDesc').textContent = '已经进入信令室，等房主递来一条连接提议。';
      updateChrome();
    } else if (msg.t === 'host-offline') {
      guestFail('房主不在线。先让房主保持房间页面打开，然后再试一次。');
    } else if (msg.t === 'host-left') {
      guestFail('房主已经离开，这条房间关闭了。');
    } else if (msg.t === 'signal' && msg.from === 'host') {
      onGuestSignal(msg.from, msg.payload, g).catch(() => {});
    } else if (msg.t === 'relay-start' && msg.from === 'host') {
      activateGuestRelay(g);
    } else if (msg.t === 'relay-data' && msg.from === 'host') {
      if (g.transport === 'relay') deliverRelayData(g.dc, msg.payload);
    } else if (msg.t === 'relay-error') {
      guestFail(msg.code === 'host-offline'
        ? '房主已经离开，无法建立中继。'
        : '房间中继发送失败。请确认网络正常后重新加入。');
    }
  };
}

function updateConnectStage(stage) {
  const order = ['signal', 'offer', 'direct'];
  const activeIndex = stage === 'ready' ? order.length : order.indexOf(stage);
  for (let i = 0; i < order.length; i++) {
    const node = document.querySelector(`.join-step[data-step="${order[i]}"]`);
    if (!node) continue;
    node.classList.toggle('done', i < activeIndex);
    node.classList.toggle('active', i === activeIndex);
  }
}

async function onGuestSignal(from, payload, g) {
  if (!payload || typeof payload !== 'object' || g !== app.guest || !g.active) return;
  try {
    if (payload.kind === 'offer' && payload.sdp) {
      if (g.pc) {
        g.pc.onicecandidate = null;
        g.pc.onconnectionstatechange = null;
        g.pc.ondatachannel = null;
        try { g.pc.close(); } catch { /* replace failed pc */ }
      }
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS, bundlePolicy: 'max-bundle' });
      g.pc = pc;
      g.dcOpen = false;
      g.stateDc = null;
      g.lastStateSeq = 0;
      g.joined = false;
      g.transport = 'rtc';
      g.relayRequested = false;
      pc.onicecandidate = (event) => {
        if (!event.candidate || g.pc !== pc) return;
        wsSend(g.ws, {
          t: 'signal', to: from,
          payload: { kind: 'ice', candidate: event.candidate.toJSON() },
        });
      };
      pc.onconnectionstatechange = () => {
        if (g !== app.guest || g.pc !== pc || g.failure) return;
        if (pc.connectionState === 'failed') {
          requestGuestRelay(g, '直连失败');
        } else {
          updateChrome();
        }
      };
      pc.ondatachannel = (event) => {
        if (g !== app.guest || g.pc !== pc) return;
        const dc = event.channel;
        if (dc.label === 'generals-state') {
          g.stateDc = dc;
          dc.onopen = () => {};
          dc.onmessage = (messageEvent) => {
            if (g === app.guest && g.pc === pc) onGuestData(messageEvent, g);
          };
          dc.onclose = () => {
            if (g === app.guest && g.stateDc === dc) g.stateDc = null;
          };
          dc.onerror = () => {};
          return;
        }
        if (dc.label !== 'generals-game') return;
        g.dc = dc;
        dc.onopen = () => {
          if (g !== app.guest || g.dc !== dc) return;
          clearRelayTimer(g);
          g.dcOpen = true;
          onGuestChannelOpen(g, dc);
        };
        dc.onmessage = (messageEvent) => {
          if (g === app.guest && g.dc === dc) onGuestData(messageEvent, g);
        };
        dc.onclose = () => {
          if (g !== app.guest || g.dc !== dc || g.failure) return;
          if (g.transport === 'rtc') requestGuestRelay(g, '直连断开');
        };
        dc.onerror = () => {};
      };
      await pc.setRemoteDescription(payload.sdp);
      if (g !== app.guest || g.pc !== pc) return;
      const pending = g.pendingIce.splice(0);
      for (const candidate of pending) {
        try { await pc.addIceCandidate(candidate); } catch { /* 过期候选不影响新 offer */ }
      }
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (g !== app.guest || g.pc !== pc) return;
      wsSend(g.ws, {
        t: 'signal', to: from,
        payload: { kind: 'answer', sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } },
      });
      updateConnectStage('direct');
      $('connectTitle').textContent = '正在打通直连';
      $('connectDesc').textContent = '握手完成，浏览器正在寻找最短的传输路径。';
      clearRelayTimer(g);
      g.relayTimer = window.setTimeout(() => {
        if (g === app.guest && g.active && !g.failure && g.transport === 'rtc' && !g.dcOpen) {
          requestGuestRelay(g, '直连握手超时');
        }
      }, 12000);
    } else if (payload.kind === 'ice' && payload.candidate) {
      if (!g.pc || !g.pc.remoteDescription) {
        g.pendingIce.push(payload.candidate);
      } else {
        await g.pc.addIceCandidate(payload.candidate).catch(() => {});
      }
    }
  } catch (error) {
    if (g === app.guest && g.active && !g.failure) {
      guestFail('建立直连时出错：' + (error?.message || '浏览器拒绝了握手') + '。请重试一次。');
    }
  }
}

function requestGuestRelay(g, reason = '直连失败') {
  if (!g || g !== app.guest || !g.active || g.failure || g.transport === 'relay' || g.relayRequested) return;
  if (!g.wsOpen || g.ws?.readyState !== WebSocket.OPEN) {
    guestFail(`${reason}，而且信令连接也不可用。请检查网络后重新加入。`);
    return;
  }
  g.relayRequested = true;
  $('connectTitle').textContent = '正在切换到房间中继';
  $('connectDesc').textContent = '直连暂时不可用，正在通过房间服务建立备用连接。';
  updateChrome();
  if (!wsSend(g.ws, { t: 'relay-request' })) {
    guestFail('中继请求没有发出去。请确认网络正常后重新加入。');
  }
}

function activateGuestRelay(g) {
  if (!g || g !== app.guest || !g.active || g.failure || g.transport === 'relay') return;
  if (!g.wsOpen || g.ws?.readyState !== WebSocket.OPEN) {
    guestFail('房间中继需要信令连接，但当前信令连接已经断开。');
    return;
  }
  clearRelayTimer(g);
  if (g.stateDc) {
    g.stateDc.onopen = null;
    g.stateDc.onmessage = null;
    g.stateDc.onclose = null;
    g.stateDc.onerror = null;
    try { g.stateDc.close(); } catch { /* already closed */ }
  }
  g.stateDc = null;
  if (g.dc) {
    g.dc.onopen = null;
    g.dc.onmessage = null;
    g.dc.onclose = null;
    g.dc.onerror = null;
    try { g.dc.close(); } catch { /* already closed */ }
  }
  if (g.pc) {
    g.pc.onicecandidate = null;
    g.pc.onconnectionstatechange = null;
    g.pc.ondatachannel = null;
    try { g.pc.close(); } catch { /* already closed */ }
  }
  g.pc = null;
  g.transport = 'relay';
  g.relayRequested = false;
  const channel = makeRelayChannel((payload) => wsSend(g.ws, {
    t: 'relay-data', to: 'host', payload,
  }));
  g.dc = channel;
  g.stateDc = null;
  g.dc.onopen = () => {
    if (g !== app.guest || !g.active || g.dc !== channel) return;
    g.dcOpen = true;
    onGuestChannelOpen(g, channel);
    toast('直连不可用，已切换到房间中继。', '');
  };
  g.dc.onmessage = (event) => {
    if (g === app.guest && g.dc === channel) onGuestData(event, g);
  };
  g.dc.onclose = () => {
    if (g === app.guest && g.dc === channel && !g.failure) guestFail('房间中继连接已关闭，请重新加入。');
  };
  openRelayChannel(channel);
}

function onGuestChannelOpen(g, dc) {
  updateConnectStage('ready');
  $('connectTitle').textContent = g.transport === 'relay' ? '房间中继已打开' : '直连已经打开';
  $('connectDesc').textContent = g.transport === 'relay'
    ? '备用数据通道已就绪，正在递上你的名号。'
    : '加密数据通道已就绪，正在递上你的名号。';
  updateChrome();
  if (!dcSend(dc, { t: 'hello', name: app.name })) {
    guestFail('直连刚刚打开又合上了，握手消息没有发出去。请重试一次。');
  }
}

function guestFail(message) {
  const g = app.guest;
  if (!g || g.failure || app.role !== 'guest') return;
  g.failure = message;
  disposeGuestTransport(g);
  $('connectTitle').textContent = '没有连上';
  $('connectDesc').textContent = message;
  $('retryJoinBtn').hidden = false;
  showScreen('connect');
  updateChrome();
}

function cancelGuestFrame(guest, key) {
  const id = guest && guest[key];
  if (!id) return;
  const usesAnimationFrame = Boolean(guest[`${key}UsesAnimationFrame`]);
  if (usesAnimationFrame && typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(id);
  else window.clearTimeout(id);
  guest[key] = 0;
  guest[`${key}UsesAnimationFrame`] = false;
}

function guestPerfSnapshot() {
  const g = app.guest || blankGuest();
  return {
    stateReceived: g.stateReceived,
    stateApplied: g.stateApplied,
    stateDropped: g.stateDropped,
    statePending: Boolean(g.pendingState),
    renderMsMean: g.stateApplied ? +(g.renderMsTotal / g.stateApplied).toFixed(2) : 0,
    renderMsMax: +g.renderMsMax.toFixed(2),
  };
}

function scheduleGuestUiRender() {
  if (app.role !== 'guest' || app.screen !== 'arena') return renderArena();
  const g = app.guest;
  if (!g || g.uiRaf) return;
  const flush = () => {
    g.uiRaf = 0;
    if (g === app.guest && app.role === 'guest' && app.screen === 'arena') renderGuestInteraction();
  };
  g.uiRafUsesAnimationFrame = typeof window.requestAnimationFrame === 'function';
  g.uiRaf = g.uiRafUsesAnimationFrame ? window.requestAnimationFrame(flush) : window.setTimeout(flush, 50);
}

function renderGuestInteraction() {
  if (app.role !== 'guest' || app.screen !== 'arena' || !app.view?.me) return;
  const v = app.view;
  normalizeSelection(v);
  normalizeBoardCursor(v);
  const me = v.me;
  const myColor = safeHex(me.color && me.color.hex);
  const sel = app.selected;
  const selectedTile = Number.isInteger(sel) ? v.grid[sel] : null;
  let tipText;
  if (v.phase === 'ended') tipText = '本局已经结束。等房主开启下一局。';
  else if (me.spectator) tipText = '你正在观战。下一局按空席与末位轮换规则安排入场。全图可见。';
  else if (!me.alive) tipText = '你的主城已被攻占，正在观战本局。全图可见。';
  else if (Array.isArray(selectedTile)) {
    const army = selectedTile[1] || 0;
    tipText = `已选中 ${coordLabel(sel, v.w)} · ${army} 兵。点击相邻格，或按方向键 / WASD 直接出兵；Shift + 方向键只移动光标。`;
  } else if (Number.isInteger(sel)) {
    tipText = `已选中 ${coordLabel(sel, v.w)}（${tileSelectionText(v, sel)}）。点击相邻格，或按方向键 / WASD 直接出兵。`;
  } else tipText = '点击任意格选中；方向键 / WASD 直接向相邻格出兵，Shift + 方向键只移动光标，Q / 空格回到主城。';
  $('boardTip').querySelector('span').textContent = tipText;
  const alertText = v.phase === 'playing' ? (me.lastError || app.localAlert || '') : '';
  const alertNode = $('boardAlert');
  alertNode.hidden = !alertText;
  alertNode.textContent = alertText;
  const cursorCoord = Number.isInteger(app.cursor) ? coordLabel(app.cursor, v.w) : '—';
  $('boardCanvas').setAttribute('aria-label', me.canAct
    ? `将军棋对战地图。当前选中 ${cursorCoord}。方向键或 WASD 向相邻格出兵并移动选中，Shift 加方向键只移动光标，Q 或空格回到我方主城，Esc 取消选中，右键标记 10 秒，Ctrl 滚轮缩放。也可以点击起点再点相邻目标。`
    : '将军棋对战地图。你正在观战或本局已无法行动，鼠标与键盘不能修改棋盘。');
  renderSelection(v, me, myColor);
  if (board) board.setState(v, app.selected, app.cursor);
}

function renderGuestQueueEcho() {
  if (app.role !== 'guest' || app.screen !== 'arena' || !app.view?.me) return;
  renderQueue(app.view, app.view.me);
}

function applyGuestState(s, elapsedMs, g) {
  const startedAt = performance.now();
  const roundChanged = g.lastRound !== null && g.lastRound !== s.round;
  if (roundChanged && g.chatResetRound !== s.round) {
    app.cursor = null;
    g.chatResetRound = s.round;
  }
  g.lastRound = s.round;
  app.view = Array.isArray(g.optimisticQueue) ? { ...s, me: { ...s.me, queue: g.optimisticQueue } } : s;
  app.viewElapsedMs = Number(elapsedMs) || 0;
  app.viewReceivedAt = performance.now();
  app.selected = normalizeSelection(app.view);
  if (app.view.phase === 'waiting') {
    if (app.screen !== 'lobby') {
      showScreen('lobby');
      toast('已进入房间，等候房主开战。', 'ok');
    } else {
      renderLobby();
    }
  } else if (app.screen !== 'arena') {
    showScreen('arena');
    toast(app.view.phase === 'ended' ? '已进入房间，上一局刚刚结束。' : '已进入战场。', 'ok');
    focusBoard();
  } else {
    renderArena();
    // 再来一局时，来客可能还停留在上一局的按钮或输入框上；把键盘焦点交还棋盘。
    if (roundChanged) focusBoard();
  }
  updateChrome();
  g.stateApplied++;
  const renderMs = performance.now() - startedAt;
  g.renderMsTotal += renderMs;
  g.renderMsMax = Math.max(g.renderMsMax, renderMs);
}

function scheduleGuestState(g) {
  if (g.stateRaf) return;
  const flush = () => {
    g.stateRaf = 0;
    if (g !== app.guest || !g.active || !g.pendingState) return;
    const pending = g.pendingState;
    g.pendingState = null;
    applyGuestState(pending.state, pending.elapsedMs, g);
  };
  g.stateRafUsesAnimationFrame = typeof window.requestAnimationFrame === 'function';
  g.stateRaf = g.stateRafUsesAnimationFrame ? window.requestAnimationFrame(flush) : window.setTimeout(flush, 50);
}

function joinRoomFromForm() {
  if (app.role) return;
  if ($('joinBtn').disabled) return;
  setInlineError($('joinError'), '');
  const name = typableName($('guestName').value);
  if (!name) {
    setInlineError($('joinError'), '先报上你的指挥官名，再加入房间。');
    $('guestName').focus();
    return;
  }
  const code = String(app.pendingRoom || '').trim().toUpperCase();
  if (!ROOM_RE.test(code)) {
    setInlineError($('joinError'), '房间代码无效。请打开房主发来的完整邀请链接。');
    return;
  }
  saveName(name);
  setJoinBusy(true);
  beginGuestJoin(name, code);
}

function retryGuestJoin() {
  if (app.role !== 'guest') return;
  const name = app.name;
  const code = app.code;
  if (!ROOM_RE.test(code)) return;
  beginGuestJoin(name, code);
}

function onGuestData(event, g) {
  let msg;
  try { msg = JSON.parse(event.data); } catch { return; }
  if (!msg || typeof msg !== 'object') return;

  if (msg.t === 'state') {
    const s = msg.s;
    if (!s || typeof s !== 'object' || !Array.isArray(s.grid) || !s.me) return;
    // 状态通道允许乱序；旧快照不能把已经看到的新局面倒回去。
    if (Number.isFinite(msg.seq)) {
      if (msg.seq <= g.lastStateSeq) return;
      g.lastStateSeq = msg.seq;
    }
    g.joined = true;
    if (g.connectTimer) window.clearTimeout(g.connectTimer);
    g.connectTimer = null;
    g.stateReceived++;
    const roundChanged = g.receivedRound !== null && g.receivedRound !== s.round;
    if (roundChanged) {
      // 聊天属于房间，原版重开不清空；仅重置本地操作与回执。
      app.cursor = null;
      g.chatResetRound = s.round;
      g.optimisticQueue = null;
      g.queueAckStateReceived = null;
    }
    g.receivedRound = s.round;
    if (Array.isArray(g.optimisticQueue)
      && Number.isInteger(g.queueAckStateReceived)
      && g.stateReceived > g.queueAckStateReceived) {
      g.optimisticQueue = null;
      g.queueAckStateReceived = null;
    }
    if (g.pendingState) g.stateDropped++;
    g.pendingState = { state: s, elapsedMs: msg.elapsedMs };
    scheduleGuestState(g);
    return;
  }

  if (msg.t === 'chat') {
    const entry = msg.entry;
    if (entry && typeof entry === 'object') pushChat(entry);
    return;
  }

  if (msg.t === 'queue') {
    if (app.view?.me && Array.isArray(msg.queue)) {
      // 快照可能先于可靠通道上的回执到达，不能让已执行的旧回执重新盖上去。
      if (Number.isFinite(msg.tick) && Number.isFinite(app.view.tick) && app.view.tick > msg.tick) return;
      // 只回显访客自己的排队数据，避免为每个按键重新传输和绘制整张棋盘。
      g.optimisticQueue = msg.queue;
      g.queueAckStateReceived = g.stateReceived;
      app.view = { ...app.view, me: { ...app.view.me, queue: g.optimisticQueue } };
      renderGuestQueueEcho();
    }
    return;
  }

  if (msg.t === 'reject') {
    app.localAlert = String(msg.message || '这条指令没有执行').slice(0, 160);
    if (app.screen === 'arena') renderArena();
    else toast(app.localAlert, 'error');
  }
}

function cleanupGuest() {
  const g = app.guest;
  if (g) disposeGuestTransport(g);
  app.guest = blankGuest();
}

/* ================================= leaving ================================= */

function leaveToLanding() {
  if (app.role === 'host') stopHost();
  else if (app.role === 'guest') cleanupGuest();
  app.role = null;
  app.code = '';
  app.hostKey = '';
  app.engine = null;
  app.view = null;
  app.viewElapsedMs = 0;
  app.selected = null;
  app.cursor = null;
  app.localAlert = '';
  app.chat = [];
  app.unread = 0;
  app.chatSeq = 0;
  app.tab = 'log';
  app.pendingRoom = '';
  autoSelectedRound = null;
  lastLogKey = '';
  lastChatKey = '';
  lastBoardView = null;
  lastBoardSelected = null;
  removeRoomFromAddress();
  $('landingError').hidden = true;
  setCreateBusy(false);
  setJoinBusy(false);
  $('retryJoinBtn').hidden = true;
  if (board) board.setState(null, null);
  switchTab('log');
  showScreen('landing');
  updateChrome();
}

function requestExit() {
  if (!app.role) return;
  const host = app.role === 'host';
  let message;
  if (host) {
    const active = app.engine && app.engine.phase === 'playing';
    message = active
      ? '对局还在进行。解散房间后所有人都会断开，确定要离开吗？'
      : '解散房间后，直接连上的朋友都会被移出。确定要离开吗？';
  } else {
    const active = app.view?.phase === 'playing' && app.view?.me?.alive && !app.view?.me?.spectator;
    message = active ? '你的主城和领地会被释放给战场。确定现在退出吗？' : '确定要离开这个房间吗？';
  }
  if (window.confirm(message)) leaveToLanding();
}

/* ================================= lobby UI ================================= */

function lobbyParticipants() {
  if (app.role === 'host' && app.engine) return app.engine.connectedPlayers();
  if (app.role === 'guest' && app.view && Array.isArray(app.view.players)) return app.view.players;
  return [];
}

function renderLobby() {
  if (app.screen !== 'lobby' || !app.role) return;
  if (app.role === 'host') app.view = hostView();
  const code = app.code || '';
  const codeBox = $('codeLarge');
  const codeKey = code || '------';
  if (codeBox.dataset.code !== codeKey) {
    codeBox.dataset.code = codeKey;
    codeBox.replaceChildren(...Array.from(codeKey, (letter) => h('span', '', letter)));
  }
  const invite = code ? currentInviteUrl(code) : '';
  if (invite && $('inviteLink').value !== invite) $('inviteLink').value = invite;

  const players = lobbyParticipants();
  const local = localId();
  const seated = players.filter((p) => !p.spectator).length;
  $('lobbyCount').textContent = `${seated} / ${MAX_PLAYERS} · 观战 ${players.length - seated}`;
  const roster = $('lobbyPlayers');
  if (!players.length) {
    const empty = h('li', 'lobby-empty');
    empty.append(icon('users'), h('span', '', '还没有人入席。把邀请链接发给朋友，等他们连上来。'));
    roster.replaceChildren(empty);
  } else {
    const frag = document.createDocumentFragment();
    for (const p of players) {
      const row = h('li', 'lobby-player');
      row.style.setProperty('--pc', safeHex(p.color && p.color.hex));
      row.append(h('span', 'avatar', initialOf(p.name)));
      const info = h('div', 'lp-info');
      info.append(h('b', '', p.name));
      const small = `[${p.number}]${p.spectator ? ' 观战' : ''}${p.id === local ? ' · 你' : ''}`;
      info.append(h('small', '', small));
      row.append(info);
      if (p.id === 'host') {
        const crown = h('span', 'lp-crown');
        crown.append(icon('crown'), h('span', '', '房主'));
        crown.lastChild.style.fontSize = '10px';
        row.append(crown);
      } else {
        const tag = h('span', 'lp-tag');
        tag.append(h('i'), h('span', '', '已入席'));
        row.append(tag);
      }
      frag.append(row);
    }
    roster.replaceChildren(frag);
  }

  const start = $('lobbyStartBtn');
  const label = start.querySelector('span');
  const hint = $('lobbyHint');
  if (app.role === 'host') {
    start.disabled = seated < 2 || seated > MAX_PLAYERS || app.engine.phase !== 'waiting';
    label.textContent = '开始对局';
    if (players.length < 2) hint.textContent = `还差 ${2 - players.length} 位指挥官。连上一位朋友就能开战。`;
    else hint.textContent = '已经可以开战；也可以再等朋友入席。';
  } else {
    start.disabled = true;
    label.textContent = '等待房主开战';
    if (players.length < 2) hint.textContent = `还差 ${2 - players.length} 位指挥官。稍等一下，房主会开战。`;
    else hint.textContent = '人齐了，等房主按下开始。';
  }
  renderRoomSettings();
}

/* ================================= arena UI ================================= */

function renderRoomSettings() {
  const view = app.view;
  if (!view) return;
  const editable = app.role === 'host' && view.phase !== 'playing';
  const key = JSON.stringify([view.settings, view.preview, editable]);
  for (const id of ['roomSettings', 'arenaRoomSettings']) {
    const box = $(id);
    if (!box || box.dataset.renderKey === key) continue;
    box.dataset.renderKey = key;
    const frag = document.createDocumentFragment();
    frag.append(h('h2', '', '房间设置'));
    for (const spec of ROOM_SETTINGS) {
      const row = h('label', 'setting-row');
      const select = h('select');
      select.dataset.setting = spec.key;
      select.setAttribute('aria-label', spec.label);
      select.disabled = !editable;
      for (const option of spec.options) {
        const node = h('option', '', option.label);
        node.value = option.value;
        select.append(node);
      }
      select.value = view.settings?.[spec.key] || spec.default;
      row.append(h('span', '', spec.label), select);
      frag.append(row);
    }
    const preview = view.preview;
    if (preview) frag.append(h('p', 'settings-preview', `开局预计：${preview.w}×${preview.h} · 无主城 ${preview.cities} · 山地约 ${preview.mountains}`));
    if (app.role === 'host') {
      const reset = h('button', 'btn btn-quiet btn-s', '全部恢复默认');
      reset.type = 'button';
      reset.dataset.resetSettings = '';
      reset.disabled = !editable;
      frag.append(reset);
    }
    frag.append(h('p', 'tiny', '经典规则 · 无特殊城 / 药水 / 组队 / AI；设置在对局中锁定。'));
    box.replaceChildren(frag);
  }
}

function renderArenaPlayers(view) {
  const box = $('arenaPlayers');
  if (box) {
    const key = view.players.map((p) => `${p.id}:${p.name}:${p.alive}:${p.spectator}:${p.color?.hex}`).join('|');
    if (box.dataset.renderKey !== key) {
      box.dataset.renderKey = key;
      box.replaceChildren(...view.players.map((p) => {
        const row = h('div', 'player-row' + (!p.alive && !p.spectator ? ' dead' : ''));
        const dot = h('i', 'dot');
        dot.style.background = safeHex(p.color?.hex);
        row.append(dot, h('span', '', `[${p.number}] ${p.name}${p.id === view.me.id ? ' · 你' : ''}${p.id === 'host' ? ' · 房主' : ''}${p.spectator ? ' · 观战' : !p.alive ? ' · 出局' : ''}`));
        return row;
      }));
    }
  }
  if ($('roomStatus')) $('roomStatus').textContent = view.phase === 'ended'
    ? `本局结束 · ${view.winner ? view.winner.name + ' 获胜' : '房主结束本局'}`
    : `进行中 · tick ${view.tick} · ${view.w}×${view.h} · ${view.me.spectator ? '观战' : view.me.alive ? '对战' : '已出局，观战中'}`;
}

function surrender() {
  const view = arenaFrame();
  if (!view?.me?.canAct || !window.confirm('确定投降？领地将变为无主，你会留在房间观战。')) return;
  sendAction({ kind: 'surrender' });
}

function stopRound() {
  if (app.role !== 'host' || app.engine?.phase !== 'playing') return;
  if (!window.confirm('确定结束本局？')) return;
  const result = app.engine.stopRound();
  if (!result.ok) { toast(result.error, 'error'); return; }
  app.selected = null;
  app.cursor = null;
  // round stop sets engine dimensions to 0; clear the prior board before renderArena bails out.
  board?.setState(null, null, null);
  syncHostAfterChange();
  if (app.engine.phase === 'waiting') showScreen('lobby');
}

function applyClassicTheme(light) {
  document.querySelector('.ga')?.classList.toggle('classic-light', light);
  const button = $('themeBtn');
  if (button) button.textContent = light ? '🌙 深色' : '☀️ 浅色';
  try { localStorage.setItem('yuandian.generals.theme', light ? 'light' : 'dark'); } catch { /* 无存储也可切换 */ }
  board?.refresh();
}

function defaultCursorIndex(view) {
  if (!view || !view.w || !view.h || !Array.isArray(view.grid) || !view.me) return null;
  const general = findMyGeneralIndex(view);
  let own = -1;
  for (let i = 0; i < view.grid.length; i++) {
    const tile = view.grid[i];
    if (!Array.isArray(tile)) continue;
    const owner = tile[2] >= 0 ? view.players[tile[2]] : null;
    if (!owner || owner.id !== view.me.id) continue;
    if (own < 0) own = i;
  }
  if (general !== null) return general;
  if (own >= 0) return own;
  return Math.floor(view.h / 2) * view.w + Math.floor(view.w / 2);
}

/** 自己的主城格；Q / 空格与首次自动选中都找它。 */
function findMyGeneralIndex(view) {
  if (!view || !Array.isArray(view.grid) || !view.me) return null;
  for (let i = 0; i < view.grid.length; i++) {
    const tile = view.grid[i];
    if (!Array.isArray(tile) || tile[0] !== TILE.GENERAL) continue;
    const owner = tile[2] >= 0 ? view.players[tile[2]] : null;
    if (owner && owner.id === view.me.id) return i;
  }
  return null;
}

function normalizeBoardCursor(view) {
  if (!view || !view.me || !Number.isInteger(view.w) || !Number.isInteger(view.h) || !Array.isArray(view.grid)) {
    app.cursor = null;
    return null;
  }
  const count = Math.min(view.grid.length, view.w * view.h);
  if (!Number.isInteger(app.cursor) || app.cursor < 0 || app.cursor >= count) {
    app.cursor = defaultCursorIndex(view);
  }
  return app.cursor;
}

function focusBoard() {
  if (app.screen !== 'arena') return;
  const canvas = $('boardCanvas');
  if (canvas) canvas.focus({ preventScroll: true });
}

function updateZoomLabel() {
  const label = $('zoomLabel');
  if (label) label.textContent = Math.abs(app.zoom - 1) < 0.001 ? '适应' : `${Math.round(app.zoom * 100)}%`;
  const out = $('zoomOutBtn');
  const inn = $('zoomInBtn');
  if (out) out.disabled = app.zoom <= ZOOM_MIN + 0.001;
  if (inn) inn.disabled = app.zoom >= ZOOM_MAX - 0.001;
}

function applyZoom(keepView = false) {
  app.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(app.zoom * 100) / 100));
  try { localStorage.setItem(ZOOM_KEY, String(app.zoom)); } catch { /* 隐私模式仍可缩放 */ }
  if (board) board.setZoom(app.zoom);
  updateZoomLabel();
  if (keepView && Number.isInteger(app.selected) && board) board.revealCell(app.selected, true);
}

function zoomStep(direction) {
  const next = app.zoom * (direction > 0 ? ZOOM_STEP : 1 / ZOOM_STEP);
  app.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(next * 100) / 100));
  applyZoom(true);
}

function zoomReset() {
  app.zoom = 1;
  applyZoom(true);
}

function isBoardFullscreen() {
  const card = $('boardCard');
  return Boolean(card && (document.fullscreenElement === card || card.classList.contains('is-board-fullscreen')));
}

function syncBoardFullscreen() {
  const card = $('boardCard');
  const button = $('fullscreenBtn');
  const active = isBoardFullscreen();
  document.body.classList.toggle('board-fullscreen-open', Boolean(active && document.fullscreenElement !== card));
  if (button) {
    button.textContent = active ? '退出全屏' : '全屏';
    button.setAttribute('aria-pressed', String(active));
  }
  if (card) {
    window.requestAnimationFrame(() => {
      if (board) board.refresh();
    });
  }
}

async function exitBoardFullscreen() {
  const card = $('boardCard');
  if (document.fullscreenElement === card && document.exitFullscreen) {
    try { await document.exitFullscreen(); } catch { /* 浏览器已退出全屏 */ }
  }
  if (card) card.classList.remove('is-board-fullscreen');
  document.body.classList.remove('board-fullscreen-open');
  syncBoardFullscreen();
}

async function toggleBoardFullscreen() {
  const card = $('boardCard');
  if (!card) return;
  if (isBoardFullscreen()) {
    await exitBoardFullscreen();
    return;
  }
  try {
    if (typeof card.requestFullscreen !== 'function') throw new Error('当前浏览器不支持全屏');
    await card.requestFullscreen();
  } catch {
    // iOS 或不允许 Fullscreen API 的内嵌窗口：同一张棋盘用固定定位铺满视口。
    card.classList.add('is-board-fullscreen');
  }
  syncBoardFullscreen();
}

function arenaFrame() {
  if (app.screen !== 'arena' || !app.role) return null;
  const view = app.role === 'host' ? hostView() : app.view;
  if (!view || !view.w || !Array.isArray(view.grid) || !view.me) return null;
  app.view = view;
  return view;
}

function normalizeSelection(view) {
  const s = app.selected;
  if (!view || !view.me || !view.me.canAct) {
    app.selected = null;
    return null;
  }
  if (!Number.isInteger(s) || s < 0 || s >= view.grid.length) {
    app.selected = null;
    return null;
  }
  return s;
}

function guestOrHostElapsedMs() {
  if (app.role === 'host') return hostElapsed();
  const v = app.view;
  if (!v) return 0;
  if (v.phase !== 'playing') return app.viewElapsedMs || 0;
  return (app.viewElapsedMs || 0) + (performance.now() - app.viewReceivedAt);
}

function updateArenaClock() {
  if (app.screen !== 'arena' || !app.view) return;
  $('matchTime').textContent = formatClock(guestOrHostElapsedMs());
}

function tileSelectionText(view, index) {
  const tile = view.grid[index];
  if (!Array.isArray(tile)) {
    if (tile === TILE.FOG) return '未探明迷雾';
    if (tile === TILE.SILHOUETTE) return '视野外山 / 暗城';
    if (tile === TILE.MOUNTAIN) return '山脉';
    return '未知地形';
  }
  const owner = tile[2] >= 0 ? view.players[tile[2]] : null;
  const mine = Boolean(owner && owner.id === view.me.id);
  if (tile[0] === TILE.GENERAL) return mine ? '我方主城' : '敌方主城';
  if (tile[0] === TILE.CITY) return mine ? '我方城市' : owner ? '敌方城市' : '中立城市';
  return mine ? '我方领地' : owner ? '敌方领地' : '中立领地';
}

function queueTargetLabel(view, target) {
  const tile = Number.isInteger(target) ? view.grid[target] : null;
  if (!Array.isArray(tile)) return '推进';
  const ownerIdx = tile[2];
  const owner = ownerIdx >= 0 ? view.players[ownerIdx] : null;
  if (owner && owner.id === view.me.id) return '增援';
  if (owner) return '进攻';
  return tile[0] === TILE.CITY ? '攻城' : '推进';
}

function renderQueue(view, me) {
  const queue = Array.isArray(me.queue) ? me.queue : [];
  $('queueBadge').textContent = queue.length ? `${queue.length} 步待命` : '队列空闲';
  $('queueCount').textContent = `${queue.length} / ${MAX_MOVE_QUEUE}`;
  $('undoQueueBtn').disabled = !me.canAct || !queue.length;
  $('clearQueueBtn').disabled = !me.canAct || !queue.length;
  // 每一拍重绘时，队列大多数条目都没变；只在内容/目标类型变化时重建 DOM，
  // 避免 60 条指令在 5Hz 下反复创建几百个节点，打断点击和滚轮。
  const key = [
    view.w, me.canAct ? 1 : 0,
    queue.map((op) => `${op?.from ?? -1}>${op?.to ?? -1}:${queueTargetLabel(view, op?.to)}`).join(','),
  ].join('|');
  if (key === lastQueueKey) return;
  lastQueueKey = key;
  const list = $('queueList');
  const frag = document.createDocumentFragment();
  if (!queue.length) {
    frag.append(h('p', 'empty-line', me.canAct
      ? '队列为空。点相邻格，或按方向键 / WASD 直接出兵。'
      : '本局已无法再下达新指令。'));
  } else {
    for (let i = 0; i < queue.length; i++) {
      const op = queue[i] || {};
      const from = Number.isInteger(op.from) && op.from >= 0 && op.from < view.grid.length ? op.from : -1;
      const to = Number.isInteger(op.to) && op.to >= 0 && op.to < view.grid.length ? op.to : -1;
      const item = h('div', 'queue-item');
      item.append(h('span', 'qi-num', '#' + String(i + 1).padStart(2, '0')));
      item.append(h('span', 'qi-path', from >= 0 ? coordLabel(from, view.w) : '—'));
      item.append(h('span', 'qi-arrow', '→'));
      item.append(h('span', 'qi-path', to >= 0 ? coordLabel(to, view.w) : '—'));
      item.append(h('span', 'qi-meta', `${i === 0 ? '下一拍' : `第 ${i + 1} 拍`} · ${queueTargetLabel(view, to)}`));
      frag.append(item);
    }
  }
  list.replaceChildren(frag);
  if (queue.length && list.scrollHeight > list.clientHeight) list.scrollTop = list.scrollHeight;
}

function renderLeaderboard(view, me) {
  const ranked = [...view.players].sort((a, b) =>
    (Number(b.alive) - Number(a.alive)) ||
    ((Number(b.army) || 0) - (Number(a.army) || 0)) ||
    ((Number(b.land) || 0) - (Number(a.land) || 0)) ||
    (a.number - b.number));
  const key = ranked.map((p) => [
    p.id, p.name, p.alive, p.spectator, p.army || 0, p.land || 0,
    p.kills || 0, p.color?.hex || '', p.number,
  ].join(':')).join('|') + '|' + me.id;
  if (key === lastLeaderboardKey) return;
  lastLeaderboardKey = key;
  const frag = document.createDocumentFragment();
  ranked.forEach((p, index) => {
    const row = h('li', 'lb-row' + (p.id === me.id ? ' is-me' : '') + (!p.alive ? ' is-dead' : ''));
    row.style.setProperty('--pc', safeHex(p.color && p.color.hex));
    row.title = `${p.name} · ${p.army || 0} 兵 · ${p.land || 0} 格 · 击杀 ${p.kills || 0}`;
    row.append(h('span', 'lb-rank', String(index + 1).padStart(2, '0')));
    row.append(h('span', 'lb-avatar', initialOf(p.name)));
    const info = h('span', 'lb-info');
    info.append(h('span', 'lb-name', p.name));
    if (p.id === 'host') info.append(icon('crown', 'lb-crown'));
    let tag = '';
    if (p.spectator) tag = '观战';
    else if (p.id === me.id) tag = '你';
    else if (!p.alive) tag = '出局';
    info.append(h('span', 'lb-tag', tag));
    row.append(info);
    const army = h('span', 'lb-army');
    army.append(h('b', '', String(p.army || 0)), h('span', '', `${p.land || 0} 格`));
    row.append(army);
    frag.append(row);
  });
  $('leaderboard').replaceChildren(frag);
}

function renderSelection(view, me, myColor) {
  const box = $('selectionBox');
  const glyph = box.querySelector('use');
  const title = box.querySelector('b');
  const desc = box.querySelector('span');
  const sel = app.selected;
  const tile = Number.isInteger(sel) ? view.grid[sel] : null;
  box.style.setProperty('--pc', myColor);
  if (!Number.isInteger(sel) || sel < 0 || sel >= view.grid.length) {
    box.className = 'selection-box empty';
    glyph.setAttribute('href', '#i-shield');
    title.textContent = '还没有选中领地';
    desc.textContent = me.canAct
      ? '点击格子选中，或按 Q / 空格回到我方主城。'
      : (me.spectator ? '你正在观战。下一局按空席与末位轮换规则安排入场。' : '本局已无法下达新指令。');
    return;
  }
  box.className = 'selection-box filled';
  glyph.setAttribute('href', tile[0] === TILE.GENERAL ? '#i-crown' : '#i-shield');
  title.textContent = `${tileSelectionText(view, sel)} · ${coordLabel(sel, view.w)}`;
  if (!Array.isArray(tile)) {
    desc.textContent = tile === TILE.MOUNTAIN
      ? '山脉不可通行，也不能出兵。'
       : (tile === TILE.SILHOUETTE ? '视野外的山或城市，以暗山显示；需要先照亮再通行。' : '尚未探明 · 方向键 / WASD 或点相邻格仍可向这里出兵。');
    return;
  }
  const owner = tile[2] >= 0 ? view.players[tile[2]] : null;
  const army = tile[1] || 0;
  box.style.setProperty('--pc', owner && owner.color ? safeHex(owner.color.hex) : myColor);
  if (owner && owner.id === me.id) desc.textContent = `${army} 兵驻守 · 可派出 ${Math.max(0, army - 1)} 兵`;
  else if (owner) desc.textContent = `${owner.name} 的领地 · ${army} 兵驻守`;
  else desc.textContent = `中立${tile[0] === TILE.CITY ? '城市' : '领地'} · ${army} 兵驻守`;
}

function renderEndOverlay(view, me) {
  const overlay = $('endOverlay');
  const ended = view.phase === 'ended';
  overlay.hidden = !ended;
  if (!ended) return;
  const winner = view.winner;
  const isWinner = Boolean(winner && winner.id === me.id);
  const myRow = view.players.find((p) => p.id === me.id);
  const emblem = $('endEmblem');
  emblem.className = 'end-emblem' + (isWinner ? '' : ' dim');
  emblem.replaceChildren(icon('crown'));

  if (winner) {
    $('endKicker').textContent = isWinner
      ? 'VICTORY · 你是最后的胜者'
      : (winner.id === 'host' ? 'DEFEAT · 房主守住了战场' : 'DEFEAT · 本局已有胜者');
    $('endTitle').textContent = isWinner ? '主城尚在，战场归你。' : `${winner.name} 赢下了这一局。`;
    if (me.spectator) $('endDesc').textContent = '你这一局在观战席。下一局按空席与末位轮换规则安排席位。';
    else if (!me.alive) $('endDesc').textContent = '你的主城已经失守。等房主开启下一局，再拿回来。';
    else $('endDesc').textContent = '下一局会重新发牌。在线玩家保留席位，空席按入房顺序补入观战者。';
  } else {
    $('endKicker').textContent = 'DRAW · 战至最后';
    $('endTitle').textContent = '战至最后，无人幸存。';
    $('endDesc').textContent = '下一局会重新发牌，主城与领地全部重置。';
  }
  const frag = document.createDocumentFragment();
  for (const [value, label] of [
    [String(view.round).padStart(2, '0'), '本局局数'],
    [String(view.tick), '总计拍数'],
    [String(myRow ? myRow.kills || 0 : 0), '我的击杀'],
  ]) {
    const stat = h('div', 'end-stat');
    stat.append(h('b', '', value), h('span', '', label));
    frag.append(stat);
  }
  $('endStats').replaceChildren(frag);
  $('rematchBtn').hidden = !(app.role === 'host');
  $('rematchHint').textContent = app.role === 'host'
    ? '会带着所有在线玩家重开；观战席上的朋友也能上场。'
    : '等待房主开启下一局。';
}

function renderLog(entries) {
  const log = Array.isArray(entries) ? entries : [];
  const key = log.map((e) => e.id).join(',') || 'empty';
  const pane = $('logPane');
  if (key !== lastLogKey) {
    lastLogKey = key;
    const frag = document.createDocumentFragment();
    if (!log.length) {
      frag.append(h('p', 'empty-line', '等待第一份战报。'));
    } else {
      for (const entry of log) {
        const tone = /^[a-z-]+$/.test(entry.tone || '') ? entry.tone : 'info';
        const item = h('div', 'log-item' + (tone === 'info' || tone === 'muted' ? '' : ` tone-${tone}`));
        item.append(h('span', 'log-mark'), h('span', 'log-text', String(entry.text || '')));
        frag.append(item);
      }
    }
    pane.replaceChildren(frag);
  }
  if (app.tab === 'log') pane.scrollTop = pane.scrollHeight;
}

function updateUnreadTag() {
  const node = $('chatUnread');
  node.hidden = app.unread <= 0;
  node.textContent = app.unread > 99 ? '99+' : String(app.unread);
}

function makeChatEntry(from, name, color, text) {
  return {
    id: `${Date.now()}-${++app.chatSeq}`,
    from,
    name,
    color,
    text,
    at: Date.now(),
  };
}

function pushChat(entry) {
  if (!entry || typeof entry !== 'object') return;
  const id = String(entry.id ?? '');
  if (!id || app.chat.some((e) => e.id === id)) return;
  const clean = {
    id: id.slice(0, 60),
    from: String(entry.from ?? '').slice(0, 80),
    name: cleanName(entry.name, '指挥官'),
    color: safeHex(entry.color),
    text: cleanChatText(entry.text),
    at: Number(entry.at) || Date.now(),
  };
  if (!clean.text) return;
  app.chat.push(clean);
  if (app.chat.length > MAX_CHAT) app.chat.splice(0, app.chat.length - MAX_CHAT);
  if (!(app.screen === 'arena' && app.tab === 'chat')) app.unread = Math.min(99, app.unread + 1);
  renderChat();
  updateUnreadTag();
}

function renderChat() {
  const box = $('chatMessages');
  const key = app.chat.map((e) => e.id).join(',') || `empty-${app.role || 'none'}`;
  if (key !== lastChatKey) {
    lastChatKey = key;
    const frag = document.createDocumentFragment();
    if (!app.chat.length) {
      frag.append(h('div', 'chat-empty', '战场很安静。发一条消息，打个招呼吧。'));
    } else {
      for (const entry of app.chat) {
        const mine = entry.from === localId();
        const row = h('div', 'chat-item' + (mine ? ' mine' : ''));
        row.style.setProperty('--pc', safeHex(entry.color));
        const who = h('span', 'chat-who', initialOf(entry.name));
        const main = h('div', 'chat-main');
        main.append(h('span', 'chat-name', entry.name + (mine ? ' · 你' : '')));
        main.append(h('span', 'chat-text', entry.text));
        row.append(who, main);
        frag.append(row);
      }
    }
    box.replaceChildren(frag);
  }
  if (app.tab === 'chat') box.scrollTop = box.scrollHeight;
  updateUnreadTag();
}

function switchTab(tab) {
  app.tab = tab === 'chat' ? 'chat' : 'log';
  const isChat = app.tab === 'chat';
  $('tabLogBtn').classList.toggle('active', !isChat);
  $('tabChatBtn').classList.toggle('active', isChat);
  $('tabLogBtn').setAttribute('aria-selected', String(!isChat));
  $('tabChatBtn').setAttribute('aria-selected', String(isChat));
  // 原版战报和聊天并排常驻；保留 tab 状态给 T 快捷键与无障碍语义。
  $('logPane').hidden = false;
  $('chatPane').hidden = false;
  if (isChat) {
    app.unread = 0;
    renderChat();
  } else {
    renderLog(app.view ? app.view.log : []);
  }
  updateUnreadTag();
}

function renderArena() {
  if (app.screen !== 'arena' || !app.role) return;
  const v = app.role === 'host' ? hostView() : app.view;
  if (!v || !v.w || !Array.isArray(v.grid) || !v.me) return;
  app.view = v;
  if (v.phase === 'playing' && v.me.canAct && autoSelectedRound !== v.round) {
    const general = findMyGeneralIndex(v);
    if (general !== null) {
      app.selected = general;
      app.cursor = general;
      autoSelectedRound = v.round;
    }
  }
  normalizeSelection(v);
  normalizeBoardCursor(v);
  const me = v.me;
  const myColor = safeHex(me.color && me.color.hex);
  const myRow = v.players.find((p) => p.id === me.id);

  const arena = $('arenaView');
  arena.dataset.phase = v.phase;
  $('phaseLabel').textContent = v.phase === 'ended' ? '本局已结束' : '对局进行中';
  $('roundNumber').textContent = String(v.round).padStart(2, '0');
  $('tickChip').textContent = `TICK ${v.tick}`;
  const hostPlayer = v.players.find((p) => p.id === 'host');
  $('hostNameLabel').textContent = hostPlayer ? hostPlayer.name : '—';

  const indicator = $('turnIndicator');
  let indicatorClass = 'turn-indicator';
  let indicatorText = '可以行动 · 每 200ms 一拍';
  if (v.phase === 'ended') {
    indicatorText = '本局结束';
  } else if (!me.alive && !me.spectator) {
    indicatorClass += ' dead';
    indicatorText = '已出局 · 观战中';
  } else if (me.spectator) {
    indicatorClass += ' spectating';
    indicatorText = '观战席 · 全图可见';
  }
  indicator.className = indicatorClass;
  indicator.querySelector('span').textContent = indicatorText;

  $('boardTitle').textContent = v.phase === 'playing' && !me.canAct
    ? (me.spectator ? '观战席 · 全图可见' : '你已出局 · 全图可见')
    : '占领战场，守住主城';
  const alertText = v.phase === 'playing' ? (me.lastError || app.localAlert || '') : '';
  const alertNode = $('boardAlert');
  alertNode.hidden = !alertText;
  alertNode.textContent = alertText;

  const sel = app.selected;
  const selectedTile = Number.isInteger(sel) ? v.grid[sel] : null;
  let tipText;
  if (v.phase === 'ended') tipText = '本局已经结束。等房主开启下一局。';
  else if (me.spectator) tipText = '你正在观战。下一局按空席与末位轮换规则安排入场。全图可见。';
  else if (!me.alive) tipText = '你的主城已被攻占，正在观战本局。全图可见。';
  else if (Array.isArray(selectedTile)) {
    const army = selectedTile[1] || 0;
    tipText = `已选中 ${coordLabel(sel, v.w)} · ${army} 兵。点击相邻格，或按方向键 / WASD 直接出兵；Shift + 方向键只移动光标。`;
  } else if (Number.isInteger(sel)) {
    tipText = `已选中 ${coordLabel(sel, v.w)}（${tileSelectionText(v, sel)}）。点击相邻格，或按方向键 / WASD 直接出兵。`;
  } else tipText = '点击任意格选中；方向键 / WASD 直接向相邻格出兵，Shift + 方向键只移动光标，Q / 空格回到主城。';
  $('boardTip').querySelector('span').textContent = tipText;
  const cursorCoord = Number.isInteger(app.cursor) ? coordLabel(app.cursor, v.w) : '—';
  $('boardCanvas').setAttribute('aria-label', me.canAct
    ? `将军棋对战地图。当前选中 ${cursorCoord}。方向键或 WASD 向相邻格出兵并移动选中，Shift 加方向键只移动光标，Q 或空格回到我方主城，Esc 取消选中，右键标记 10 秒，Ctrl 滚轮缩放。也可以点击起点再点相邻目标。`
    : '将军棋对战地图。你正在观战或本局已无法行动，鼠标与键盘不能修改棋盘。');

  renderSelection(v, me, myColor);
  renderQueue(v, me);
  renderLeaderboard(v, me);
  renderEndOverlay(v, me);
  renderLog(v.log);
  renderChat();
  renderRoomSettings();
  renderArenaPlayers(v);

  if (board && (lastBoardView !== v || lastBoardSelected !== app.selected || lastBoardView === null)) {
    lastBoardView = v;
    lastBoardSelected = app.selected;
    board.setState(v, app.selected, app.cursor);
  } else if (board) {
    board.setState(v, app.selected, app.cursor);
  }
  updateArenaClock();
  updateZoomLabel();
}

/* ================================= actions ================================= */

function hostAction(kind, extra = {}) {
  if (app.role !== 'host' || !app.engine) return { ok: false, error: '当前不是房主' };
  let result;
  if (kind === 'queue') result = app.engine.enqueue('host', extra.from, extra.to);
  else if (kind === 'mark') result = app.engine.mark('host', extra.cell);
  else if (kind === 'surrender') result = app.engine.surrender('host');
  else if (kind === 'undo') result = app.engine.cancelQueue('host', false) ? { ok: true } : { ok: false, error: '当前不能撤回指令' };
  else if (kind === 'clear') result = app.engine.cancelQueue('host', true) ? { ok: true } : { ok: false, error: '当前不能清空队列' };
  else result = { ok: false, error: '未知行动' };

  if (result.ok) {
    app.localAlert = '';
    syncHostAfterChange();
  } else {
    app.localAlert = result.error || '这条指令没有执行';
    if (app.screen === 'arena') renderArena();
  }
  return result;
}

function sendAction(action) {
  if (app.role === 'host') {
    if (action.kind === 'queue') hostAction('queue', action);
    else if (action.kind === 'mark') hostAction('mark', action);
    else if (['undo', 'clear', 'surrender'].includes(action.kind)) hostAction(action.kind);
    return;
  }
  if (app.role !== 'guest') return;
  const g = app.guest;
  if (!g || !g.active || !g.dc || !g.dcOpen || !g.joined) {
    app.localAlert = '直连还没有准备好，稍等片刻再试。';
    if (app.screen === 'arena') renderArena();
    return;
  }
  const id = ++g.actionId;
  app.localAlert = '';
  if (!dcSend(g.dc, { t: 'action', id, action })) {
    app.localAlert = '这条指令没能发出去，请检查连接后再试。';
    if (app.screen === 'arena') renderArena();
  }
}

function isAdjacentCell(a, b, w) {
  if (!Number.isInteger(a) || !Number.isInteger(b) || !Number.isInteger(w) || w <= 0) return false;
  return Math.abs((a % w) - (b % w)) + Math.abs(Math.floor(a / w) - Math.floor(b / w)) === 1;
}

/**
 * 恢复原版鼠标操作：左键点任意非山脉格都会把选中格移过去（包括迷雾/敌格）；
 * 若上一选中格与它是相邻格且未按 Shift，就把「上一步 → 这一步」加入队列。
 * 是否真的能出兵（归属/兵力/山）留给每拍结算裁决，因此支持连续路径排队。
 */
function handleTileClick(index, event) {
  if (app.screen !== 'arena' || !app.role) return;
  const v = arenaFrame();
  if (!v) return;
  if (!Number.isInteger(index) || index < 0 || index >= v.grid.length) return;
  if (!v.me.canAct) return;
  if (v.grid[index] === TILE.MOUNTAIN || v.grid[index] === TILE.SILHOUETTE) return;
  app.cursor = index;
  const prev = app.selected;
  app.selected = index;
  app.localAlert = '';
  if (!(event && event.shiftKey) && Number.isInteger(prev) && prev !== index && isAdjacentCell(prev, index, v.w)) {
    sendAction({ kind: 'queue', from: prev, to: index });
  }
  scheduleGuestUiRender();
  focusBoard();
}

/**
 * 恢复原版键盘操作：方向键 / WASD 把选中格移到相邻格（默认同时出兵），
 * Shift + 方向键只移光标。不再需要 Enter 确认。
 */
function moveBoardCursor(dx, dy, cursorOnly = false) {
  const view = arenaFrame();
  if (!view || !view.me.canAct) return false;
  let current = app.selected;
  if (!Number.isInteger(current) || current < 0 || current >= view.grid.length) {
    current = findMyGeneralIndex(view);
    if (current === null) return false;
  }
  const col = current % view.w;
  const row = Math.floor(current / view.w);
  const nx = col + dx;
  const ny = row + dy;
  if (nx < 0 || nx >= view.w || ny < 0 || ny >= view.h) return false;
  const next = ny * view.w + nx;
  if (view.grid[next] === TILE.MOUNTAIN || view.grid[next] === TILE.SILHOUETTE) return false;
  app.selected = next;
  app.cursor = next;
  app.localAlert = '';
  if (!cursorOnly) sendAction({ kind: 'queue', from: current, to: next });
  scheduleGuestUiRender();
  return true;
}

function findMyGeneral() {
  const view = arenaFrame();
  if (!view || !view.me.canAct) return;
  const gi = findMyGeneralIndex(view);
  if (gi === null) {
    app.localAlert = '地图上暂时找不到你的主城。';
    scheduleGuestUiRender();
    return;
  }
  app.selected = gi;
  app.cursor = gi;
  app.localAlert = '';
  scheduleGuestUiRender();
  if (board) board.revealCell(gi, true);
  focusBoard();
}

function handleBoardContextMenu(event) {
  if (app.screen !== 'arena' || !app.role || !board) return;
  const view = arenaFrame();
  if (!view) return;
  const index = board.indexAtClient(event.clientX, event.clientY);
  if (index < 0) return;
  event.preventDefault();
  if (view.phase !== 'playing' || !view.me.alive || view.me.spectator) return;
  sendAction({ kind: 'mark', cell: index });
}

function isTextEntryTarget(target) {
  if (!(target instanceof Element)) return false;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('textarea, select, input:not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="range"])'));
}

function isNativeControl(target) {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('button, a[href], input, select, textarea, summary, [role="button"], [contenteditable="true"]'));
}

function handleBoardKeyboard(event) {
  if (!app.role || app.screen !== 'arena' || event.defaultPrevented || event.isComposing) return;
  const target = event.target;
  const textEntry = isTextEntryTarget(target);

  if (event.key === 'Escape') {
    if (textEntry) {
      event.preventDefault();
      target.blur();
      focusBoard();
      return;
    }
    if (Number.isInteger(app.selected)) {
      event.preventDefault();
      app.selected = null;
      app.localAlert = '';
      renderArena();
      focusBoard();
    }
    return;
  }
  if (textEntry) return;

  const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
  const code = event.code || '';
  let dx = 0;
  let dy = 0;
  if (plain) {
    if (event.key === 'ArrowLeft' || code === 'KeyA') dx = -1;
    else if (event.key === 'ArrowRight' || code === 'KeyD') dx = 1;
    else if (event.key === 'ArrowUp' || code === 'KeyW') dy = -1;
    else if (event.key === 'ArrowDown' || code === 'KeyS') dy = 1;
  }
  if (dx || dy) {
    event.preventDefault();
    const view = arenaFrame();
    if (!view || !view.me.canAct) return;
    // 到达棋盘边缘仍吞掉方向键，页面不会突然滚动。
    moveBoardCursor(dx, dy, event.shiftKey);
    focusBoard();
    return;
  }

  const view = arenaFrame();
  if (!view || !view.me.canAct) return;

  if (plain && (event.key === 'q' || event.key === 'Q' || event.key === ' ')) {
    if (isNativeControl(target)) return;
    event.preventDefault();
    if (event.repeat) return;
    findMyGeneral();
    return;
  }

  if (plain && code === 'KeyZ') {
    event.preventDefault();
    if (event.repeat) return;
    const queue = Array.isArray(view.me.queue) ? view.me.queue : [];
    if (!queue.length) {
      app.localAlert = event.shiftKey ? '队列已是空的，无需清空。' : '没有待执行的指令可以撤回。';
      scheduleGuestUiRender();
      return;
    }
    sendAction({ kind: event.shiftKey ? 'clear' : 'undo' });
    focusBoard();
    return;
  }

  if (plain && code === 'KeyT' && !event.repeat) {
    event.preventDefault();
    switchTab('chat');
    $('chatInput').focus();
  }
}

function sendChat() {
  if (app.screen !== 'arena' || !app.role) return;
  const input = $('chatInput');
  const text = cleanChatText(input.value);
  if (!text) { input.focus(); return; }
  if (app.role === 'host') {
    const p = app.engine && app.engine.players.get('host');
    if (!p) return;
    const entry = makeChatEntry('host', p.name, p.color.hex, text);
    input.value = '';
    pushChat(entry);
    for (const peer of app.host.peers.values()) {
      if (peer.joined && peer.dc) dcSend(peer.dc, { t: 'chat', entry });
    }
  } else {
    const g = app.guest;
    if (!g || !g.active || !g.dcOpen || !g.dc) {
      toast('直连还没有准备好，稍后再发。', 'error');
      return;
    }
    if (!dcSend(g.dc, { t: 'chat', text })) {
      toast('消息没有发出去，请检查连接。', 'error');
      return;
    }
    input.value = '';
  }
  input.focus();
}

/* ================================= boot ================================= */

function bindEvents() {
  $('hostName').addEventListener('input', () => {
    updateNameCount($('hostName'));
    setInlineError($('landingError'), '');
  });
  $('hostName').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      createRoom();
    }
  });
  $('createBtn').addEventListener('click', createRoom);
  $('guestName').addEventListener('input', () => {
    updateNameCount($('guestName'));
    setInlineError($('joinError'), '');
  });
  $('guestName').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      joinRoomFromForm();
    }
  });
  $('joinBtn').addEventListener('click', joinRoomFromForm);
  $('lobbyStartBtn').addEventListener('click', startHostRound);
  $('rematchBtn').addEventListener('click', startHostRound);
  $('findGeneralBtn')?.addEventListener('click', findMyGeneral);
  $('surrenderBtn')?.addEventListener('click', surrender);
  $('stopRoundBtn')?.addEventListener('click', stopRound);
  $('themeBtn')?.addEventListener('click', () => applyClassicTheme(!document.querySelector('.ga')?.classList.contains('classic-light')));
  for (const id of ['roomSettings', 'arenaRoomSettings']) {
    const box = $(id);
    box?.addEventListener('change', (event) => {
      const select = event.target;
      if (!(select instanceof HTMLSelectElement) || !select.dataset.setting || app.role !== 'host') return;
      const result = app.engine.setSetting(select.dataset.setting, select.value);
      if (!result.ok) toast(result.error, 'error');
      syncHostAfterChange();
    });
    box?.addEventListener('click', (event) => {
      if (!(event.target instanceof Element) || !event.target.closest('[data-reset-settings]') || app.role !== 'host') return;
      const result = app.engine.resetSettings();
      if (!result.ok) toast(result.error, 'error');
      syncHostAfterChange();
    });
  }
  $('exitBtn').addEventListener('click', requestExit);
  $('connectBackBtn').addEventListener('click', leaveToLanding);
  $('retryJoinBtn').addEventListener('click', retryGuestJoin);
  $('copyCodeBtn').addEventListener('click', copyRoomCode);
  $('copyLinkBtn').addEventListener('click', copyInviteLink);
  $('inviteLink').addEventListener('click', () => $('inviteLink').select());
  $('undoQueueBtn').addEventListener('click', () => sendAction({ kind: 'undo' }));
  $('clearQueueBtn').addEventListener('click', () => sendAction({ kind: 'clear' }));
  $('zoomOutBtn').addEventListener('click', () => zoomStep(-1));
  $('zoomInBtn').addEventListener('click', () => zoomStep(1));
  $('zoomResetBtn').addEventListener('click', zoomReset);
  $('fullscreenBtn').addEventListener('click', toggleBoardFullscreen);
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) $('boardCard')?.classList.remove('is-board-fullscreen');
    syncBoardFullscreen();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isBoardFullscreen() && document.fullscreenElement !== $('boardCard')) {
      exitBoardFullscreen();
    }
  });
  $('tabLogBtn').addEventListener('click', () => switchTab('log'));
  $('tabChatBtn').addEventListener('click', () => switchTab('chat'));
  $('chatForm').addEventListener('submit', (event) => {
    event.preventDefault();
    sendChat();
  });
  document.addEventListener('keydown', handleBoardKeyboard);

  // 原版缩放/平移：Ctrl（或 ⌘）+ 滚轮缩放；放大后可在棋盘内按住左键/中键拖动。
  const viewport = $('boardViewport');
  viewport.addEventListener('wheel', (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    zoomStep(event.deltaY < 0 ? 1 : -1);
  }, { passive: false });
  viewport.addEventListener('contextmenu', handleBoardContextMenu);
  let panning = false;
  let moved = false;
  let swallowClick = false;
  let panActiveId = null;
  let panX = 0;
  let panY = 0;
  let panLeft = 0;
  let panTop = 0;
  const canPan = () => viewport.scrollWidth > viewport.clientWidth + 1 || viewport.scrollHeight > viewport.clientHeight + 1;
  viewport.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch') return;
    if (event.button !== 0 && event.button !== 1) return;
    if (!canPan()) return;
    panning = true;
    moved = false;
    panActiveId = event.pointerId;
    panX = event.clientX;
    panY = event.clientY;
    panLeft = viewport.scrollLeft;
    panTop = viewport.scrollTop;
    if (event.button === 1 && event.cancelable) event.preventDefault();
  });
  window.addEventListener('pointermove', (event) => {
    if (!panning || event.pointerId !== panActiveId) return;
    const dx = event.clientX - panX;
    const dy = event.clientY - panY;
    if (!moved && Math.abs(dx) + Math.abs(dy) < 5) return;
    if (!moved) {
      moved = true;
      viewport.classList.add('grabbing');
    }
    viewport.scrollLeft = panLeft - dx;
    viewport.scrollTop = panTop - dy;
    if (event.cancelable) event.preventDefault();
  });
  const endPan = (event) => {
    if (!panning || (event && event.pointerId !== undefined && event.pointerId !== panActiveId)) return;
    panning = false;
    panActiveId = null;
    viewport.classList.remove('grabbing');
    if (moved) swallowClick = true;
  };
  window.addEventListener('pointerup', endPan);
  window.addEventListener('pointercancel', endPan);
  window.addEventListener('blur', () => endPan(null));
  viewport.addEventListener('click', (event) => {
    if (swallowClick) {
      swallowClick = false;
      event.stopPropagation();
      event.preventDefault();
    }
  }, true);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && app.role && app.screen === 'arena') {
      renderArena();
      updateChrome();
    }
  });
}

function initFromAddress() {
  const room = String(qs.get('room') || '').trim().toUpperCase();
  if (room) {
    if (ROOM_RE.test(room)) {
      app.pendingRoom = room;
      $('joinCode').textContent = room;
      showScreen('join');
    } else {
      showScreen('landing');
      setInlineError($('landingError'), '邀请链接里的房间代码不完整或已经失效。请向房主再要一条新的邀请链接。');
    }
    return;
  }
  // ?hosting=... 只用于刷新时保留地址痕迹；新房间会覆盖它，直接回到入口即可。
  showScreen('landing');
}

let initialized = false;

export function initGenerals() {
  if (initialized) return;
  initialized = true;
  const saved = typableName(readSavedName());
  $('hostName').value = saved;
  $('guestName').value = saved;
  updateNameCount($('hostName'));
  updateNameCount($('guestName'));
  board = createBoard($('boardCanvas'), { onPick: handleTileClick });
  let light = false;
  try { light = localStorage.getItem('yuandian.generals.theme') === 'light'; } catch { /* 默认深色 */ }
  applyClassicTheme(light);
  try {
    const savedZoom = Number.parseFloat(localStorage.getItem(ZOOM_KEY));
    if (Number.isFinite(savedZoom) && savedZoom >= ZOOM_MIN && savedZoom <= ZOOM_MAX) app.zoom = savedZoom;
  } catch { /* 无存储时按适应显示 */ }
  board.setZoom(app.zoom);
  updateZoomLabel();
  // 轻量验收钩子：暴露状态与棋盘；本机验收环境额外允许切换中继。
  window.__generalsLab = { app, board };
  window.__generalsLab.perf = guestPerfSnapshot;
  if (location.hostname === '127.0.0.1' || location.hostname === 'localhost') {
    window.__generalsLab.requestRelay = () => {
      if (app.role !== 'guest' || !app.guest) return false;
      requestGuestRelay(app.guest, '本地回归触发直连失败');
      return app.guest.relayRequested || app.guest.transport === 'relay';
    };
  }
  bindEvents();
  switchTab('log');
  initFromAddress();
  window.setInterval(updateArenaClock, 250);
}
