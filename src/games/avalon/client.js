/**
 * 阿瓦隆 · 房主直连客户端
 *
 * Worker 只做 WebRTC 信令。房主浏览器持有 AvalonEngine，访客经 DataChannel
 * 收自己那份 view、发操作和聊天；所有网络输入都先在房主这边校验，再把新的
 * 状态快照广播给每个人。
 */
import {
  AvalonEngine,
  MIN_PLAYERS,
  MAX_PLAYERS,
  ROLE_CAMP,
  cleanName,
  cleanChat,
} from './engine.js';

const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
const DEFAULT_SIGNAL = 'https://arena.mathgeo.dpdns.org';
const ownHost = /^https:\/\/([a-z0-9-]+\.)?mathgeo\.dpdns\.org$/i.test(location.origin) ? location.origin : null;
const SIGNAL = String(qs.get('signal') || window.__AVALON_SIGNAL__ || ownHost || DEFAULT_SIGNAL).replace(/\/+$/, '');
const WS_BASE = SIGNAL.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
const ROOM_RE = /^[2-9A-HJ-NP-Z]{6}$/;
const NAME_KEY = 'yuandian.avalon.name';
const ICE_SERVERS = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];

const ROLE_LINES = {
  梅林: '看见所有坏人，别暴露自己',
  派西维尔: '看见梅林与莫甘娜，分辨二者',
  忠臣: '没有夜晚信息，靠推理与发言',
  莫甘娜: '假装梅林，扰乱派西维尔',
  刺客: '随时可以刺杀梅林',
  爪牙: '隐藏身份，配合坏人破坏任务',
};

const app = {
  role: null, // 'host' | 'guest'
  code: '',
  hostKey: '',
  name: '',
  screen: 'landing',
  pendingRoom: '',
  engine: null,
  view: null,
  viewReceivedAt: 0,
  teamPick: new Set(),
  phaseKey: '',
  roleHidden: false,
  assassinOpen: false,
  assassinTarget: '',
  host: blankHost(),
  guest: blankGuest(),
};

let toastTimer = 0;
let hostTick = 0;
let copyTimer = 0;
let lastChatCount = -1;
let lastLogCount = -1;

function blankHost() {
  return { ws: null, wsOpen: false, wsState: 'idle', peers: new Map() };
}

function blankGuest() {
  return {
    active: false,
    ws: null,
    wsOpen: false,
    pc: null,
    dc: null,
    dcOpen: false,
    joined: false,
    peerId: null,
    pendingIce: [],
    connectTimer: null,
    failure: '',
    actionId: 0,
  };
}

/* ================================= helpers ================================= */

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function readSavedName() {
  try {
    let value = localStorage.getItem(NAME_KEY) || '';
    if (!/[\u3400-\u9fff]/.test(value)) {
      try { value = decodeURIComponent(escape(atob(value))) || value; } catch { /* plain text */ }
    }
    return value.slice(0, 20);
  } catch {
    return '';
  }
}

function saveName(name) {
  try { localStorage.setItem(NAME_KEY, name); } catch { /* private mode */ }
}

function wsSend(ws, message) {
  if (!ws || ws.readyState !== 1) return false;
  try { ws.send(JSON.stringify(message)); return true; } catch { return false; }
}

function dcSend(dc, message) {
  if (!dc || dc.readyState !== 'open') return false;
  try { dc.send(JSON.stringify(message)); return true; } catch { return false; }
}

function signalFor(code, role, hostKey = '') {
  const q = new URLSearchParams({ role });
  if (role === 'host') q.set('key', hostKey);
  return `${WS_BASE}/peer/room/${code}/ws?${q.toString()}`;
}

function inviteUrl(code) {
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', code);
  if (qs.get('signal')) url.searchParams.set('signal', qs.get('signal'));
  return url.href;
}

function clearRoomParams() {
  const url = new URL(location.href);
  url.searchParams.delete('room');
  url.searchParams.delete('hosting');
  const search = url.searchParams.toString();
  history.replaceState(null, '', url.pathname + (search ? '?' + search : '') + url.hash);
}

function isTypingTarget(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function setError(id, message) {
  const node = $(id);
  node.textContent = message || '';
  node.hidden = !message;
}

function toast(message, tone = '') {
  const node = $('avToast');
  node.textContent = message;
  node.className = 'av-toast' + (tone ? ' is-' + tone : '');
  node.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { node.hidden = true; }, 3600);
}

function formatClock(at) {
  try {
    return new Date(at).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function showScreen(name) {
  app.screen = name;
  $('avLanding').hidden = name !== 'landing';
  $('avConnect').hidden = name !== 'connect';
  $('avRoom').hidden = name !== 'room';
}

/* ================================= landing ================================= */

async function createRoom() {
  if (app.role || app.screen !== 'landing' || $('createBtn').disabled) return;
  setError('landingError', '');
  const name = cleanName($('hostName').value);
  if (!name) {
    setError('landingError', '先给自己起一个名字，再创建圆桌。');
    $('hostName').focus();
    return;
  }
  saveName(name);
  $('createBtn').disabled = true;
  $('createBtn').textContent = '正在铺开桌布…';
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
    app.engine = new AvalonEngine();
    const added = app.engine.addPlayer('host', name);
    if (!added.ok) throw new Error(added.error || '无法入座');
    app.teamPick.clear();
    app.phaseKey = '';
    app.roleHidden = false;
    app.view = app.engine.view('host');
    app.viewReceivedAt = performance.now();
    app.host = blankHost();
    showScreen('room');
    connectHostSignal();
    syncHost();
    startHostClock();
    toast('房间已开好。把邀请链接发给朋友吧。', 'ok');
  } catch (error) {
    setError('landingError', '建房失败：' + (error?.message || '信令服务暂时不可用') + '。请确认网络正常后重试。');
  } finally {
    $('createBtn').disabled = false;
    $('createBtn').textContent = '创建圆桌 →';
  }
}

function startHostClock() {
  window.clearInterval(hostTick);
  hostTick = window.setInterval(() => {
    if (app.role !== 'host' || !app.engine) return;
    if (app.engine.phase === 'night' && app.engine.tick(Date.now())) syncHost();
    tickCountdown();
  }, 200);
}

function connectHostSignal() {
  const host = app.host;
  const ws = new WebSocket(signalFor(app.code, 'host', app.hostKey));
  host.ws = ws;
  host.wsOpen = false;
  host.wsState = 'connecting';
  updateChrome();

  ws.onopen = () => { if (app.host === host && host.ws === ws) updateChrome(); };
  ws.onerror = () => {
    if (app.host !== host || host.ws !== ws || app.role !== 'host' || host.wsOpen) return;
    host.wsState = 'closed';
    updateChrome();
  };
  ws.onclose = () => {
    if (app.host !== host || host.ws !== ws || app.role !== 'host') return;
    const wasOpen = host.wsOpen;
    host.wsOpen = false;
    host.wsState = 'closed';
    if (wasOpen) toast('信令连接断开了。已有直连不受影响，但新的朋友暂时无法加入。', 'error');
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
      if (!host.peers.has(msg.id)) hostPeerJoined(msg.id);
    }
  };
}

function createHostPeer(id) {
  const host = app.host;
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS, bundlePolicy: 'max-bundle' });
  const peer = { id, pc, dc: null, joined: false, name: '', pendingIce: [], closed: false };
  host.peers.set(id, peer);
  pc.onicecandidate = (event) => {
    if (!event.candidate || peer.closed) return;
    wsSend(host.ws, { t: 'signal', to: id, payload: { kind: 'ice', candidate: event.candidate.toJSON() } });
  };
  pc.onconnectionstatechange = () => {
    if (peer.closed) return;
    if (pc.connectionState === 'failed') dropHostPeer(id, '直连失败');
  };
  const dc = pc.createDataChannel('avalon-game', { ordered: true });
  peer.dc = dc;
  dc.onmessage = (event) => { if (!peer.closed) onHostData(peer, event.data); };
  dc.onclose = () => { if (!peer.closed) dropHostPeer(id, '掉线了'); };
  dc.onerror = () => {};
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
    t: 'signal',
    to: peer.id,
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
        try { await peer.pc.addIceCandidate(candidate); } catch { /* stale candidate */ }
      }
    } else if (payload.kind === 'ice' && payload.candidate) {
      if (!peer.pc.remoteDescription) peer.pendingIce.push(payload.candidate);
      else await peer.pc.addIceCandidate(payload.candidate).catch(() => {});
    }
  } catch {
    // 握手失败由连接状态和超时呈现。
  }
}

function closeHostPeerTransport(peer) {
  peer.closed = true;
  if (peer.dc) {
    peer.dc.onopen = null; peer.dc.onmessage = null; peer.dc.onclose = null; peer.dc.onerror = null;
    try { peer.dc.close(); } catch { /* already closed */ }
  }
  if (peer.pc) {
    peer.pc.onicecandidate = null; peer.pc.onconnectionstatechange = null; peer.pc.ondatachannel = null;
    try { peer.pc.close(); } catch { /* already closed */ }
  }
}

function dropHostPeer(id, reason) {
  const host = app.host;
  const peer = host.peers.get(id);
  if (!peer) return;
  host.peers.delete(id);
  closeHostPeerTransport(peer);
  if (app.role === 'host' && app.engine && peer.joined) {
    const changed = app.engine.removePlayer(id, reason);
    if (changed) syncHost();
    else render();
  } else {
    updateChrome();
  }
}

function handleAction(actorId, action) {
  if (!app.engine) return { ok: false, error: '牌局不在。' };
  if (!action || typeof action !== 'object') return { ok: false, error: '未知行动' };
  switch (action.type) {
    case 'select_team':
      return app.engine.selectTeam(actorId, Array.isArray(action.ids) ? action.ids : []);
    case 'vote':
      return app.engine.vote(actorId, Boolean(action.approve));
    case 'mission':
      return app.engine.missionVote(actorId, Boolean(action.success));
    case 'assassinate':
      return app.engine.assassinate(actorId, action.targetId);
    case 'pass_assassinate':
      return app.engine.passAssassinate(actorId);
    default:
      return { ok: false, error: '未知行动' };
  }
}

function onHostData(peer, raw) {
  if (!app.engine || app.role !== 'host' || peer.closed) return;
  let msg;
  try { msg = JSON.parse(raw); } catch { return; }
  if (!msg || typeof msg !== 'object') return;

  if (msg.t === 'hello') {
    if (peer.joined) return;
    const result = app.engine.addPlayer(peer.id, msg.name);
    if (!result.ok) {
      dcSend(peer.dc, { t: 'reject', message: result.error || '加入失败' });
      return;
    }
    peer.joined = true;
    peer.name = result.player.name;
    syncHost();
    return;
  }

  if (!peer.joined) return;
  if (msg.t === 'action') {
    const id = Number.isFinite(msg.id) ? msg.id : null;
    const result = handleAction(peer.id, msg.action);
    if (!result.ok) {
      if (id != null) dcSend(peer.dc, { t: 'reject', id, message: result.error || '这条操作没有执行' });
    } else {
      syncHost();
    }
    return;
  }
  if (msg.t === 'chat') {
    const result = app.engine.addChat(peer.id, msg.text);
    if (!result.ok) {
      dcSend(peer.dc, { t: 'reject', message: result.error || '消息没发出去' });
      return;
    }
    syncHost();
  }
}

function broadcastStates() {
  const engine = app.engine;
  if (!engine || app.role !== 'host') return;
  for (const peer of app.host.peers.values()) {
    if (!peer.joined || peer.closed || !peer.dc || peer.dc.readyState !== 'open') continue;
    const view = engine.view(peer.id);
    if (view) dcSend(peer.dc, { t: 'state', s: view });
  }
}

function ingestView(view) {
  if (!view || typeof view !== 'object' || !view.me) return false;
  const previous = app.view;
  app.view = view;
  app.viewReceivedAt = performance.now();
  const key = `${view.phase}|${view.round}|${view.leaderId}|${(view.proposedTeam || []).join(',')}`;
  if (key !== app.phaseKey) {
    app.phaseKey = key;
    app.teamPick.clear();
    if (view.phase === 'waiting' || view.phase === 'night' || view.phase === 'ended') app.roleHidden = false;
    if (view.phase === 'ended' || view.phase === 'waiting') closeAssassinModal(false);
  }
  if (view.phase !== 'team_select') app.teamPick.clear();
  if (view.phase === 'ended') {
    app.roleHidden = false;
    closeAssassinModal(false);
  }
  if (!previous || previous.me.role !== view.me.role) {
    app.roleHidden = false;
    closeAssassinModal(false);
  }
  return true;
}

function syncHost() {
  if (app.role !== 'host' || !app.engine) return;
  ingestView(app.engine.view('host'));
  broadcastStates();
  render();
  updateChrome();
}

function stopHost() {
  window.clearInterval(hostTick);
  hostTick = 0;
  const host = app.host;
  for (const peer of host.peers.values()) closeHostPeerTransport(peer);
  host.peers.clear();
  if (host.ws) {
    host.ws.onopen = null; host.ws.onerror = null; host.ws.onclose = null; host.ws.onmessage = null;
    try { host.ws.close(); } catch { /* already closed */ }
  }
  app.host = blankHost();
}

/* ================================= guest ================================= */

function disposeGuestTransport(g) {
  if (!g) return;
  g.active = false;
  if (g.connectTimer) window.clearTimeout(g.connectTimer);
  g.connectTimer = null;
  if (g.ws) {
    g.ws.onopen = null; g.ws.onerror = null; g.ws.onclose = null; g.ws.onmessage = null;
    try { g.ws.close(); } catch { /* already closed */ }
  }
  g.ws = null;
  g.wsOpen = false;
  if (g.dc) {
    g.dc.onopen = null; g.dc.onmessage = null; g.dc.onclose = null; g.dc.onerror = null;
    try { g.dc.close(); } catch { /* already closed */ }
  }
  g.dc = null;
  g.dcOpen = false;
  if (g.pc) {
    g.pc.onicecandidate = null; g.pc.onconnectionstatechange = null; g.pc.ondatachannel = null;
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
  app.teamPick.clear();
  app.phaseKey = '';
  app.roleHidden = false;
  app.assassinOpen = false;
  app.guest = blankGuest();
  app.guest.active = true;
  showScreen('connect');
  updateConnectStage('signal');
  $('avRetryBtn').hidden = true;
  $('avConnectTitle').textContent = '正在敲房主的门';
  $('avConnectDesc').textContent = '先接入信令室，再和房主交换一条加密直连。';
  $('avConnectCode').textContent = code;
  connectGuestSignal();
  updateChrome();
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
    if (!g.wsOpen) guestFail('连不上信令服务。请检查网络，或确认邀请链接里的地址可以打开，然后再试一次。');
  };
  ws.onclose = () => {
    if (g !== app.guest || g.ws !== ws || app.role !== 'guest' || g.failure) return;
    g.wsOpen = false;
    if (g.joined && g.dcOpen) { updateChrome(); return; }
    guestFail('与信令室的连接断开了，这次没有连上房主。请确认房主页面仍在线后重试。');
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
      $('avConnectTitle').textContent = '正在和房主握手';
      $('avConnectDesc').textContent = '已经进入信令室，等房主递来一条连接提议。';
      updateChrome();
    } else if (msg.t === 'host-offline') {
      guestFail('房主不在线。先让房主保持房间页面打开，然后再试一次。');
    } else if (msg.t === 'host-left') {
      if (g.joined && g.dcOpen) return; // 信令断了不等于直连断了。
      guestFail('房主已经离开，这条房间关闭了。');
    } else if (msg.t === 'signal' && msg.from === 'host') {
      onGuestSignal(msg.from, msg.payload, g).catch(() => {});
    }
  };
}

function updateConnectStage(stage) {
  const order = ['signal', 'offer', 'direct'];
  const activeIndex = stage === 'ready' ? order.length : order.indexOf(stage);
  for (let i = 0; i < order.length; i++) {
    const node = document.querySelector(`.av-step[data-step="${order[i]}"]`);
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
        g.pc.onicecandidate = null; g.pc.onconnectionstatechange = null; g.pc.ondatachannel = null;
        try { g.pc.close(); } catch { /* replace failed pc */ }
      }
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS, bundlePolicy: 'max-bundle' });
      g.pc = pc;
      g.dcOpen = false;
      g.joined = false;
      pc.onicecandidate = (event) => {
        if (!event.candidate || g.pc !== pc) return;
        wsSend(g.ws, { t: 'signal', to: from, payload: { kind: 'ice', candidate: event.candidate.toJSON() } });
      };
      pc.onconnectionstatechange = () => {
        if (g !== app.guest || g.pc !== pc || g.failure) return;
        if (pc.connectionState === 'failed') {
          guestFail('两端没能协商出一条可用的直连路径。本工具没有配置 TURN 中继，请换一个网络再试一次。');
        } else updateChrome();
      };
      pc.ondatachannel = (event) => {
        if (g !== app.guest || g.pc !== pc) return;
        const dc = event.channel;
        g.dc = dc;
        dc.onopen = () => {
          if (g !== app.guest || g.dc !== dc) return;
          g.dcOpen = true;
          onGuestChannelOpen(g, dc);
        };
        dc.onmessage = (messageEvent) => {
          if (g === app.guest && g.dc === dc) onGuestData(messageEvent, g);
        };
        dc.onclose = () => {
          if (g !== app.guest || g.dc !== dc || g.failure) return;
          if (g.joined) guestFail('和房主的直连断开了。请确认房主页面仍然在线，然后再试一次。');
        };
        dc.onerror = () => {};
      };
      await pc.setRemoteDescription(payload.sdp);
      if (g !== app.guest || g.pc !== pc) return;
      const pending = g.pendingIce.splice(0);
      for (const candidate of pending) {
        try { await pc.addIceCandidate(candidate); } catch { /* stale candidate */ }
      }
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (g !== app.guest || g.pc !== pc) return;
      wsSend(g.ws, {
        t: 'signal', to: from,
        payload: { kind: 'answer', sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } },
      });
      updateConnectStage('direct');
      $('avConnectTitle').textContent = '正在打通直连';
      $('avConnectDesc').textContent = '握手完成，浏览器正在寻找最短的传输路径。';
    } else if (payload.kind === 'ice' && payload.candidate) {
      if (!g.pc || !g.pc.remoteDescription) g.pendingIce.push(payload.candidate);
      else await g.pc.addIceCandidate(payload.candidate).catch(() => {});
    }
  } catch (error) {
    if (g === app.guest && g.active && !g.failure) {
      guestFail('建立直连时出错：' + (error?.message || '浏览器拒绝了握手') + '。请重试一次。');
    }
  }
}

function onGuestChannelOpen(g, dc) {
  updateConnectStage('ready');
  $('avConnectTitle').textContent = '直连已经打开';
  $('avConnectDesc').textContent = '加密数据通道已就绪，正在递上你的座位名牌。';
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
  $('avConnectTitle').textContent = '没有连上';
  $('avConnectDesc').textContent = message;
  $('avRetryBtn').hidden = false;
  updateConnectStage('failed');
  showScreen('connect');
  updateChrome();
}

function joinRoomFromForm() {
  if (app.role || $('joinBtn').disabled) return;
  setError('joinError', '');
  const name = cleanName($('guestName').value);
  if (!name) {
    setError('joinError', '先报上你的名字，再加入房间。');
    $('guestName').focus();
    return;
  }
  const code = String($('joinCode').value || app.pendingRoom || '').trim().toUpperCase();
  if (!ROOM_RE.test(code)) {
    setError('joinError', '房间码是 6 位字母和数字（没有 0、1、I、L、O），请再核对一下。');
    $('joinCode').focus();
    return;
  }
  saveName(name);
  beginGuestJoin(name, code);
}

function retryGuestJoin() {
  if (app.role !== 'guest') return;
  const { name, code } = app;
  if (!ROOM_RE.test(code)) return;
  beginGuestJoin(name, code);
}

function onGuestData(event, g) {
  let msg;
  try { msg = JSON.parse(event.data); } catch { return; }
  if (!msg || typeof msg !== 'object') return;
  if (msg.t === 'state') {
    const s = msg.s;
    if (!s || typeof s !== 'object' || !s.me || !Array.isArray(s.players)) return;
    g.joined = true;
    if (g.connectTimer) window.clearTimeout(g.connectTimer);
    g.connectTimer = null;
    ingestView(s);
    if (app.screen !== 'room') {
      showScreen('room');
      toast(s.phase === 'waiting' ? '已入座圆桌，等房主发牌。' : '已入座，牌局正在进行。', 'ok');
    }
    render();
    updateChrome();
    return;
  }
  if (msg.t === 'reject') {
    const message = String(msg.message || '这条操作没有执行').slice(0, 200);
    toast(message, 'error');
  }
}

function leaveRoom() {
  if (app.role === 'host') {
    stopHost();
  } else if (app.role === 'guest') {
    const g = app.guest;
    if (g) {
      dcSend(g.dc, { t: 'leave' });
      disposeGuestTransport(g);
    }
  }
  window.clearInterval(hostTick);
  hostTick = 0;
  app.role = null;
  app.code = '';
  app.hostKey = '';
  app.engine = null;
  app.view = null;
  app.teamPick.clear();
  app.phaseKey = '';
  app.roleHidden = false;
  app.assassinOpen = false;
  app.host = blankHost();
  app.guest = blankGuest();
  clearRoomParams();
  showScreen('landing');
  updateChrome();
}

/* ================================= rendering ================================= */

function roleCardHtml(view) {
  const me = view.me;
  if (!me.role) {
    return `<div class="av-role-glyph">?</div><div class="av-role-text"><span class="av-role-camp">WAITING FOR DEAL</span><strong>等待发牌</strong><small>房主开始游戏后，你会在这里看到自己的身份。</small></div>`;
  }
  if (app.roleHidden) {
    return `<div class="av-role-glyph">✦</div><div class="av-role-text"><span class="av-role-camp">IDENTITY HIDDEN</span><strong>身份已隐藏</strong><small>按 H 或点右上角「显示」查看你的身份牌。</small></div>`;
  }
  const camp = ROLE_CAMP[me.role] || 'good';
  return `<div class="av-role-glyph">${esc(me.role.slice(0, 1))}</div><div class="av-role-text"><span class="av-role-camp">${camp === 'bad' ? 'EVIL' : 'GOOD'} · ${camp === 'bad' ? '坏人阵营' : '好人阵营'}</span><strong>${esc(me.role)}</strong><small>${esc(ROLE_LINES[me.role] || '')}</small></div>`;
}

function renderIdentity(view) {
  const role = view.me.role;
  const card = $('avRoleCard');
  const hideBtn = $('avHideRole');
  hideBtn.hidden = !role;
  hideBtn.disabled = !role;
  hideBtn.setAttribute('aria-pressed', String(app.roleHidden));
  hideBtn.innerHTML = app.roleHidden ? '显示 <span class="av-key">H</span>' : '隐藏 <span class="av-key">H</span>';
  card.dataset.camp = !role ? 'wait' : (app.roleHidden ? 'hidden' : (ROLE_CAMP[role] || 'good'));
  card.innerHTML = roleCardHtml(view);
  $('avIdentity').classList.toggle('is-role-hidden', Boolean(role && app.roleHidden));
  const info = $('avNightInfo');
  if (!role) {
    info.innerHTML = '<p class="av-night-empty">开局发牌后，这里显示只有你能看到的夜眼信息。</p>';
  } else if (app.roleHidden) {
    info.innerHTML = '<p class="av-night-empty">身份已隐藏，夜眼信息也收起来了。</p>';
  } else {
    const lines = view.nightInfo || [];
    info.innerHTML = lines.map((line, index) => `<p class="av-night-line${index === 0 ? ' is-lead' : ''}">${esc(line)}</p>`).join('');
  }
}

function renderSeats(view) {
  $('avSeatCount').textContent = `${view.players.length} / ${MAX_PLAYERS}`;
  const hostId = view.hostId;
  const meId = view.me.id;
  const team = new Set(view.proposedTeam || []);
  const voters = new Set(view.votes || []);
  const missionVoters = new Set(view.missionVotes || []);
  $('avSeats').innerHTML = view.players.map((p) => {
    const tags = [];
    if (p.id === hostId) tags.push('<span class="av-seat-tag is-host">房主</span>');
    if (view.phase !== 'waiting' && view.phase !== 'ended' && p.id === view.leaderId) tags.push('<span class="av-seat-tag is-leader">队长</span>');
    if (team.has(p.id) && ['vote', 'mission', 'assassinate'].includes(view.phase)) tags.push('<span class="av-seat-tag is-team">队伍</span>');
    if (view.phase === 'vote' && voters.has(p.id)) tags.push('<span class="av-seat-tag is-voted">已投</span>');
    if (view.phase === 'mission' && missionVoters.has(p.id)) tags.push('<span class="av-seat-tag is-voted">已表决</span>');
    if (p.id === meId) tags.push('<span class="av-seat-tag is-me">你</span>');
    const isLeader = p.id === view.leaderId && view.phase !== 'waiting' && view.phase !== 'ended';
    return `<li class="av-seat${p.id === meId ? ' is-current' : ''}${isLeader ? ' is-leader' : ''}">
      <span class="av-seat-no">${p.number}</span>
      <span class="av-seat-name">${esc(p.name)}</span>
      <span class="av-seat-tags">${tags.join('')}</span>
    </li>`;
  }).join('');
}

function pips(filled, total, kind) {
  let html = '';
  for (let i = 0; i < total; i++) html += `<i class="${i < filled ? 'is-on ' + kind : ''}"></i>`;
  return html;
}

function renderProgress(view) {
  $('avProgress').innerHTML = `
    <div class="av-meter av-meter-good" title="好人完成 3 次任务获胜"><span>任务成功</span><span class="av-pips">${pips(view.successCount, 3, 'good')}</span><b>${view.successCount}/3</b></div>
    <div class="av-meter av-meter-bad" title="坏人破坏 3 次任务获胜"><span>任务失败</span><span class="av-pips">${pips(view.failCount, 3, 'bad')}</span><b>${view.failCount}/3</b></div>
    <div class="av-meter av-meter-reject" title="连续 5 次否决坏人直接胜利"><span>连续否决</span><span class="av-pips">${pips(view.rejectCount, 5, 'reject')}</span><b>${view.rejectCount}/5</b></div>`;
}

function phaseMeta(view) {
  const me = view.me;
  const leader = view.players.find((p) => p.id === view.leaderId);
  const teamNums = (view.proposedTeam || []).map((id) => view.players.find((p) => p.id === id)?.number).filter(Boolean);
  const teamText = teamNums.join('、');
  const isLeader = me.id === view.leaderId;
  switch (view.phase) {
    case 'waiting': {
      const n = view.players.length;
      return {
        kicker: `WAITING ROOM · ${n} / ${MAX_PLAYERS}`,
        title: n >= MIN_PLAYERS ? '人已到齐，等房主发牌' : '等待更多玩家入座',
        desc: view.isHost
          ? (n >= MIN_PLAYERS ? '可以开局了。开始后每人会拿到一张只有自己可见的身份牌。' : `还差 ${MIN_PLAYERS - n} 人。把邀请链接发给朋友，凑够 ${MIN_PLAYERS} 人就能开局。`)
          : (n >= MIN_PLAYERS ? '人都到齐了，等房主点击开始。' : '等房主凑够人开局。可以先在右边聊天。'),
        action: view.isHost
          ? `<div class="av-action-box">
              <div class="av-wait-number"><b>${n}</b><span>/ ${MAX_PLAYERS} 人已入座</span></div>
              <p class="av-action-note">${n >= MIN_PLAYERS ? '所有朋友都到了吗？发牌后座位就固定了。' : `至少还需要 ${MIN_PLAYERS - n} 位玩家。`}</p>
              <button class="av-btn av-btn-primary av-btn-wide" data-av-action="start-game" type="button" ${n >= MIN_PLAYERS ? '' : 'disabled'}>开始游戏 · 发身份牌</button>
            </div>`
          : `<div class="av-action-box av-waiting-line"><span class="av-spinner" aria-hidden="true"></span><div><strong>等待房主开始游戏</strong><p class="av-action-note">开局后身份牌会自动发到这里。</p></div></div>`,
      };
    }
    case 'night':
      return {
        kicker: `NIGHT · 第 ${view.round} 轮`,
        title: '天黑请闭眼',
        desc: '坏人互相确认身份。天亮后自动进入组队。<span class="av-countdown" data-av-countdown>…</span>',
        action: `<div class="av-action-box av-waiting-line"><span class="av-moon" aria-hidden="true">☾</span><div><strong>看你的夜眼信息</strong><p class="av-action-note">左栏身份卡下方写着只有你知道的事。记住它，然后等天亮。</p></div></div>`,
      };
    case 'team_select': {
      if (!isLeader) {
        return {
          kicker: `TEAM SELECT · 第 ${view.round} 轮`,
          title: '队长正在组队',
          desc: `这一轮要选出 <strong>${view.teamSize}</strong> 人。队长是【${leader ? leader.number : '?'}号${leader ? ' ' + esc(leader.name) : ''}】。等队长提名，然后所有人一起表决。`,
          action: `<div class="av-action-box av-waiting-line"><span class="av-spinner" aria-hidden="true"></span><div><strong>等待队长提名</strong><p class="av-action-note">队长选好队伍后，全体玩家会进入投票。</p></div></div>`,
        };
      }
      const valid = new Set(view.players.map((p) => p.id));
      for (const id of [...app.teamPick]) if (!valid.has(id)) app.teamPick.delete(id);
      if (app.teamPick.size > view.teamSize) app.teamPick.clear();
      const picks = view.players.map((p) => {
        const picked = app.teamPick.has(p.id);
        const disabled = !picked && app.teamPick.size >= view.teamSize;
        return `<label class="av-pick${picked ? ' is-picked' : ''}${disabled ? ' is-locked' : ''}">
          <input type="checkbox" data-team-id="${esc(p.id)}" ${picked ? 'checked' : ''} ${disabled ? 'disabled' : ''} />
          <span class="av-pick-no">${p.number}</span>
          <span class="av-pick-name">${esc(p.name)}</span>
        </label>`;
      }).join('');
      return {
        kicker: `TEAM SELECT · 第 ${view.round} 轮`,
        title: '轮到你组队',
        desc: `你是这一轮队长。挑 <strong>${view.teamSize}</strong> 人执行任务——也可以选自己。选满后提交，全员表决。`,
        action: `<div class="av-action-box">
          <p class="av-action-title">选择 ${view.teamSize} 位队员 <span class="av-count" id="avPickCount">${app.teamPick.size} / ${view.teamSize}</span></p>
          <div class="av-team-grid">${picks}</div>
          <button class="av-btn av-btn-primary av-btn-wide" data-av-action="submit-team" type="button" ${app.teamPick.size === view.teamSize ? '' : 'disabled'}>提交组队（${app.teamPick.size}/${view.teamSize}）→</button>
        </div>`,
      };
    }
    case 'vote': {
      const voted = (view.votes || []).includes(me.id);
      return {
        kicker: `VOTE · 第 ${view.round} 轮`,
        title: voted ? '已投票，等大家' : '圆桌表决',
        desc: `队长【${leader ? leader.number : '?'}号】提名了 <strong>${teamText}号</strong>。所有人投票，赞成票过半则通过。已投 <b>${(view.votes || []).length}</b> / ${view.players.length} 人。`,
        action: voted
          ? `<div class="av-action-box av-waiting-line"><span class="av-spinner" aria-hidden="true"></span><div><strong>你的这一票已经投出</strong><p class="av-action-note">结果会在所有人投完后公布。已投：${(view.votes || []).map((id) => view.players.find((p) => p.id === id)?.number).filter(Boolean).map((n) => n + '号').join('、') || '—'}。</p></div></div>`
          : `<div class="av-action-box">
              <p class="av-action-title">你同意这份任务队伍吗？</p>
              <div class="av-choices">
                <button class="av-choice av-choice-yes" data-av-action="vote" data-value="yes" type="button"><b>赞成</b><span>同意让他们出任务</span></button>
                <button class="av-choice av-choice-no" data-av-action="vote" data-value="no" type="button"><b>反对</b><span>否决这份名单</span></button>
              </div>
              <p class="av-action-note">连续 5 次组队被否决，坏人会直接获胜。</p>
            </div>`,
      };
    }
    case 'mission': {
      const inTeam = (view.proposedTeam || []).includes(me.id);
      const voted = (view.missionVotes || []).includes(me.id);
      const isBad = ROLE_CAMP[me.role] === 'bad';
      return {
        kicker: `MISSION · 第 ${view.round} 轮`,
        title: '任务表决',
        desc: `第 ${view.round} 次任务。队伍：<strong>${teamText}号</strong>。队员各自秘密表决；只要有一票失败，这次任务就失败。已表决 <b>${(view.missionVotes || []).length}</b> / ${(view.proposedTeam || []).length} 人。`,
        action: inTeam && !voted
          ? `<div class="av-action-box">
              <p class="av-action-title">你被选中执行这次任务。</p>
              <div class="av-choices${isBad ? '' : ' single'}">
                ${isBad ? '<button class="av-choice av-choice-no" data-av-action="mission" data-value="fail" type="button"><b>投失败</b><span>破坏这次任务</span></button>' : ''}
                <button class="av-choice av-choice-yes" data-av-action="mission" data-value="success" type="button"><b>投成功</b><span>让任务完成</span></button>
              </div>
              <p class="av-action-note">${isBad ? '你是坏人：可以投成功隐藏自己，也可以投失败破坏任务。' : '你是好人，只能投成功。'}</p>
            </div>`
          : `<div class="av-action-box av-waiting-line"><span class="av-spinner" aria-hidden="true"></span><div><strong>${inTeam && voted ? '你的任务票已秘密投出' : '等待任务队伍表决'}</strong><p class="av-action-note">任务结果会立刻公布。已表决：${(view.missionVotes || []).map((id) => view.players.find((p) => p.id === id)?.number).filter(Boolean).map((n) => n + '号').join('、') || '—'}。</p></div></div>`,
      };
    }
    case 'assassinate': {
      return {
        kicker: `ASSASSINATION · 第 ${view.round} 轮`,
        title: '终局 · 刺客的匕首',
        desc: '好人已经完成 3 次任务。刺客可以随时刺杀一名玩家：刺中梅林，坏人翻盘；刺错或放弃，好人胜利。',
        action: me.role === '刺客'
          ? `<div class="av-action-box av-assassinate-box">
              <p class="av-action-title">你是刺客。决定好人命运的时刻到了。</p>
              <p class="av-action-note">也可以提前在顶栏点「刺杀」随时发动——无论哪个阶段。这里按下去之后，机会只有一次。</p>
              <button class="av-btn av-btn-primary av-btn-wide" data-av-action="open-assassin" type="button">打开刺杀面板 →</button>
            </div>`
          : `<div class="av-action-box av-waiting-line"><span class="av-spinner" aria-hidden="true"></span><div><strong>等待刺客做出最后的选择…</strong><p class="av-action-note">如果刺客是坏人，他可能在任何时候动手。</p></div></div>`,
      };
    }
    case 'ended': {
      const good = view.winner === 'good';
      const winTitle = good ? '好人阵营胜利' : '坏人阵营胜利';
      const roles = (view.allRoles || []).map((r) => {
        const camp = ROLE_CAMP[r.role] || 'good';
        return `<div class="av-reveal-row" data-camp="${camp}"><span class="av-reveal-no">${r.number}</span><span class="av-reveal-name">${esc(r.name)}</span><span class="av-reveal-role">${esc(r.role)}</span></div>`;
      }).join('');
      return {
        kicker: 'GAME OVER',
        title: winTitle,
        desc: good ? '三次任务成功，或刺客没有刺中梅林。好人守住了圆桌。' : '坏人破坏了三次任务，或刺客成功刺中了梅林。',
        action: `<div class="av-action-box">
          <div class="av-result-card ${good ? 'is-good' : 'is-bad'}"><div><span class="av-result-label">${good ? 'GOOD WINS' : 'EVIL WINS'}</span><strong>${winTitle}</strong></div></div>
          <p class="av-action-title">身份揭晓</p>
          <div class="av-reveal">${roles}</div>
          ${view.isHost ? '<div class="av-result-actions"><button class="av-btn av-btn-primary" data-av-action="restart" type="button">再来一局</button><button class="av-btn" data-av-action="reset-lobby" type="button">回到大厅</button></div>' : '<p class="av-action-note">等房主开下一局，或点右上角离开。</p>'}
        </div>`,
      };
    }
    default:
      return { kicker: 'AVALON', title: '圆桌', desc: '', action: '' };
  }
}

function renderMain(view) {
  const meta = phaseMeta(view);
  $('avPhaseKicker').textContent = meta.kicker;
  $('avPhaseTitle').textContent = meta.title;
  $('avPhaseDesc').innerHTML = meta.desc;
  $('avAction').innerHTML = meta.action;
  renderProgress(view);
  renderHistory(view);
}

function renderHistory(view) {
  const history = view.history || [];
  if (!history.length) {
    $('avHistory').innerHTML = '<p class="av-muted">还没有轮次，等开局后这里会记录每次组队与任务。</p>';
    return;
  }
  const rounds = new Map();
  for (const item of history) {
    if (!rounds.has(item.round)) rounds.set(item.round, []);
    rounds.get(item.round).push(item);
  }
  const html = [...rounds.entries()].sort((a, b) => a[0] - b[0]).map(([round, items]) => {
    const rows = items.map((item) => {
      if (item.kind === 'vote') {
        return `<li class="av-history-row ${item.passed ? 'is-ok' : 'is-no'}">
          <span class="av-history-mark">${item.passed ? '✓' : '×'}</span>
          <span><b>组队表决 · ${item.passed ? '通过' : '否决'}</b><small>队长 ${item.leaderNum}号 · 队伍 ${item.teamNums.join('、')}号 · 赞成 ${item.approveCount} / 反对 ${item.rejectCount}</small></span>
        </li>`;
      }
      return `<li class="av-history-row ${item.success ? 'is-ok' : 'is-no'}">
        <span class="av-history-mark">${item.success ? '✓' : '×'}</span>
        <span><b>任务${item.success ? '成功' : '失败'}</b><small>队伍 ${item.teamNums.join('、')}号 · 失败票 ${item.fails} · 累计 ${item.successTotal} 成功 / ${item.failTotal} 失败</small></span>
      </li>`;
    }).join('');
    return `<div class="av-history-round"><span class="av-round-no">R${round}</span><ul>${rows}</ul></div>`;
  }).join('');
  $('avHistory').innerHTML = html;
}

function renderChat(view) {
  const list = $('avChatList');
  const chat = view.chat || [];
  $('avChatCount').textContent = String(chat.length);
  if (!chat.length) {
    list.innerHTML = '<p class="av-chat-empty">还没有人说话。先打个招呼，或者观察一下谁在带节奏。</p>';
  } else {
    list.innerHTML = chat.map((m) => `<div class="av-chat-msg${m.id === view.me.id ? ' is-me' : ''}"><div class="av-chat-meta"><b>${m.number}号 ${esc(m.name)}</b><time>${formatClock(m.at)}</time></div><p>${esc(m.text)}</p></div>`).join('');
  }
  if (chat.length !== lastChatCount) {
    lastChatCount = chat.length;
    list.scrollTop = list.scrollHeight;
  }
}

function renderLog(view) {
  const list = $('avLogList');
  const log = view.log || [];
  $('avLogList').innerHTML = log.length
    ? log.map((item) => `<p class="av-log-line"><time>${formatClock(item.at)}</time><span>${esc(item.text)}</span></p>`).join('')
    : '<p class="av-muted">开局后，这里会记录每一步。</p>';
  if (log.length !== lastLogCount) {
    lastLogCount = log.length;
    list.scrollTop = list.scrollHeight;
  }
}

function updateTopbar(view) {
  $('avRoomCode').textContent = app.code || '······';
  const role = view?.me?.role;
  const active = view && view.phase !== 'waiting' && view.phase !== 'ended';
  $('avDaggerBtn').hidden = !(role === '刺客' && !app.roleHidden && active);
  $('avResetBtn').hidden = !(view?.isHost && view?.phase !== 'waiting');
  $('avResetBtn').textContent = view?.phase === 'ended' ? '回到大厅' : '结束本局';
  $('avCopyBtn').textContent = copyTimer ? '已复制' : '复制邀请';
}

function render() {
  const view = app.view;
  if (!view) return;
  renderIdentity(view);
  renderSeats(view);
  renderMain(view);
  renderChat(view);
  renderLog(view);
  updateTopbar(view);
  if (app.assassinOpen) renderAssassinModal();
}

function updateChrome() {
  const conn = $('avConn');
  const text = $('avConnText');
  if (!conn || !text) return;
  conn.classList.remove('is-ok', 'is-warn', 'is-bad');
  if (!app.role) {
    text.textContent = '等待连接';
    return;
  }
  if (app.role === 'host') {
    if (app.host.wsOpen) { text.textContent = '房主 · 信令在线'; conn.classList.add('is-ok'); }
    else if (app.host.wsState === 'connecting') { text.textContent = '信令连接中'; conn.classList.add('is-warn'); }
    else { text.textContent = '信令未连接'; conn.classList.add('is-bad'); }
  } else if (app.guest && app.guest.joined && app.guest.dcOpen) {
    text.textContent = '已直连房主';
    conn.classList.add('is-ok');
  } else if (app.guest && app.guest.wsOpen) {
    text.textContent = '正在握手';
    conn.classList.add('is-warn');
  } else {
    text.textContent = '正在连接';
    conn.classList.add('is-warn');
  }
}

/* ================================= interactions ================================= */

function sendAction(action) {
  if (app.role === 'host') {
    const result = handleAction('host', action);
    if (!result.ok) {
      toast(result.error || '这条操作没有执行', 'error');
      return false;
    }
    syncHost();
    return true;
  }
  if (app.role === 'guest') {
    const g = app.guest;
    if (!g || !g.dcOpen) { toast('还没有连上房主，稍等一下。', 'error'); return false; }
    g.actionId += 1;
    if (!dcSend(g.dc, { t: 'action', id: g.actionId, action })) {
      toast('消息没有发出去，请确认房主还在线。', 'error');
      return false;
    }
    return true;
  }
  return false;
}

function startGame() {
  if (app.role !== 'host' || !app.engine) return;
  const result = app.engine.startGame(app.engine.hostId || 'host', Date.now());
  if (!result.ok) { toast(result.error || '现在还不能开局', 'error'); return; }
  startHostClock();
  syncHost();
}

function submitTeam() {
  const view = app.view;
  if (!view || view.phase !== 'team_select' || view.me.id !== view.leaderId) return;
  if (app.teamPick.size !== view.teamSize) { toast(`要选满 ${view.teamSize} 人。`, 'error'); return; }
  sendAction({ type: 'select_team', ids: [...app.teamPick] });
}

function openAssassinModal() {
  const view = app.view;
  if (!view || view.me.role !== '刺客' || app.roleHidden) return;
  if (view.phase === 'waiting' || view.phase === 'ended') return;
  app.assassinOpen = true;
  app.assassinTarget = '';
  setError('avAssassinError', '');
  renderAssassinModal();
  $('avAssassinModal').hidden = false;
}

function closeAssassinModal(shouldRender = true) {
  app.assassinOpen = false;
  if ($('avAssassinModal')) $('avAssassinModal').hidden = true;
  if (shouldRender && app.view) render();
}

function renderAssassinModal() {
  const view = app.view;
  if (!view || !$('avAssassinModal')) return;
  const others = view.players.filter((p) => p.id !== view.me.id);
  const canGiveUp = view.phase === 'assassinate';
  $('avAssassinList').innerHTML = others.map((p) => `<label class="av-pick av-assassin-pick${app.assassinTarget === p.id ? ' is-picked' : ''}"><input type="radio" name="av-assassin-target" value="${esc(p.id)}" ${app.assassinTarget === p.id ? 'checked' : ''} /><span class="av-pick-no">${p.number}</span><span class="av-pick-name">${esc(p.name)}</span></label>`).join('');
  $('avAssassinGiveUp').hidden = !canGiveUp;
  $('avAssassinConfirm').disabled = !app.assassinTarget;
  $('avAssassinError').hidden = true;
}

function copyInvite() {
  const text = inviteUrl(app.code);
  const done = () => {
    copyTimer = window.setTimeout(() => { copyTimer = 0; updateTopbar(app.view); }, 1600);
    updateTopbar(app.view);
    toast('邀请链接已复制。', 'ok');
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
  } else fallbackCopy(text, done);
}

function fallbackCopy(text, done) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (ok) done();
    else toast('复制失败，请手动复制地址栏链接。', 'error');
  } catch {
    toast('复制失败，请手动复制地址栏链接。', 'error');
  }
}

function toggleRoleHidden() {
  const role = app.view?.me?.role;
  if (!role || app.view.phase === 'ended') return;
  app.roleHidden = !app.roleHidden;
  if (app.roleHidden) closeAssassinModal(false);
  render();
}

function sendChat() {
  const input = $('avChatInput');
  const text = cleanChat(input.value);
  if (!text) return;
  if (!app.role) return;
  if (app.role === 'host') {
    const result = app.engine.addChat('host', text);
    if (!result.ok) { toast(result.error || '消息没发出去', 'error'); return; }
    input.value = '';
    syncHost();
  } else if (app.role === 'guest') {
    const g = app.guest;
    if (!g || !g.dcOpen) { toast('还没有连上房主。', 'error'); return; }
    if (dcSend(g.dc, { t: 'chat', text })) input.value = '';
    else toast('消息没有发出去。', 'error');
  }
}

function tickCountdown() {
  if (app.screen !== 'room' || !app.view || app.view.phase !== 'night') return;
  const node = document.querySelector('[data-av-countdown]');
  if (!node) return;
  let remaining;
  if (app.role === 'host' && app.engine) remaining = app.engine.nightDeadline - Date.now();
  else remaining = app.view.nightRemainingMs - (performance.now() - app.viewReceivedAt);
  node.textContent = Math.max(0, remaining / 1000).toFixed(1) + ' 秒';
}

/* ================================= events ================================= */

function bindEvents() {
  $('createBtn').addEventListener('click', createRoom);
  $('joinBtn').addEventListener('click', joinRoomFromForm);
  $('hostName').addEventListener('keydown', (e) => { if (e.key === 'Enter') createRoom(); });
  $('guestName').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoomFromForm(); });
  $('joinCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoomFromForm(); });
  $('joinCode').addEventListener('input', () => {
    $('joinCode').value = $('joinCode').value.toUpperCase().replace(/[^2-9A-HJ-NP-Z]/g, '');
  });
  $('hostName').addEventListener('input', () => { if (document.activeElement === $('hostName')) $('guestName').value = $('hostName').value; });
  $('guestName').addEventListener('input', () => { if (document.activeElement === $('guestName')) $('hostName').value = $('guestName').value; });

  $('avRetryBtn').addEventListener('click', retryGuestJoin);
  $('avCancelConnectBtn').addEventListener('click', () => {
    if (app.guest) disposeGuestTransport(app.guest);
    app.role = null;
    app.code = '';
    app.guest = blankGuest();
    app.screen = 'landing';
    showScreen('landing');
    updateChrome();
  });

  $('avAction').addEventListener('change', (event) => {
    const input = event.target.closest('input[data-team-id]');
    if (!input || !app.view) return;
    const id = input.getAttribute('data-team-id');
    if (input.checked) {
      if (app.teamPick.size >= app.view.teamSize) { input.checked = false; toast(`这次只能选 ${app.view.teamSize} 人。`, 'error'); return; }
      app.teamPick.add(id);
    } else app.teamPick.delete(id);
    renderMain(app.view);
  });

  $('avAction').addEventListener('click', (event) => {
    const btn = event.target.closest('[data-av-action]');
    if (!btn || btn.disabled) return;
    const action = btn.getAttribute('data-av-action');
    if (action === 'start-game') startGame();
    else if (action === 'submit-team') submitTeam();
    else if (action === 'vote') sendAction({ type: 'vote', approve: btn.getAttribute('data-value') === 'yes' });
    else if (action === 'mission') sendAction({ type: 'mission', success: btn.getAttribute('data-value') === 'success' });
    else if (action === 'open-assassin') openAssassinModal();
    else if (action === 'restart') {
      if (app.role !== 'host' || !app.engine) return;
      const r = app.engine.startGame('host', Date.now());
      if (!r.ok) toast(r.error || '现在不能开始', 'error'); else { startHostClock(); syncHost(); }
    } else if (action === 'reset-lobby') {
      if (app.role !== 'host' || !app.engine) return;
      const r = app.engine.reset('host');
      if (!r.ok) toast(r.error || '不能重置', 'error'); else syncHost();
    }
  });

  $('avChatForm').addEventListener('submit', (event) => { event.preventDefault(); sendChat(); });

  $('avCopyBtn').addEventListener('click', copyInvite);
  $('avDaggerBtn').addEventListener('click', openAssassinModal);
  $('avResetBtn').addEventListener('click', () => {
    if (app.role !== 'host' || !app.engine) return;
    const r = app.engine.reset('host');
    if (!r.ok) toast(r.error || '不能重置', 'error'); else { syncHost(); toast('已结束本局，回到大厅。', 'ok'); }
  });
  $('avLeaveBtn').addEventListener('click', leaveRoom);
  $('avHideRole').addEventListener('click', toggleRoleHidden);

  $('avAssassinList').addEventListener('change', (event) => {
    const radio = event.target.closest('input[name="av-assassin-target"]');
    if (!radio) return;
    app.assassinTarget = radio.value;
    $('avAssassinConfirm').disabled = false;
    for (const label of $('avAssassinList').querySelectorAll('.av-pick')) label.classList.toggle('is-picked', label.querySelector('input')?.value === app.assassinTarget);
  });
  $('avAssassinConfirm').addEventListener('click', () => {
    if (!app.assassinTarget) { setError('avAssassinError', '先选一个目标。'); return; }
    const ok = sendAction({ type: 'assassinate', targetId: app.assassinTarget });
    if (ok) { app.assassinTarget = ''; closeAssassinModal(); }
  });
  $('avAssassinGiveUp').addEventListener('click', () => {
    if (sendAction({ type: 'pass_assassinate' })) closeAssassinModal();
  });
  $('avAssassinCancel').addEventListener('click', () => closeAssassinModal());
  $('avAssassinModal').addEventListener('click', (event) => { if (event.target === $('avAssassinModal')) closeAssassinModal(); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && app.assassinOpen) { closeAssassinModal(); return; }
    if (event.key.toLowerCase() === 'h' && !event.ctrlKey && !event.metaKey && !event.altKey && !isTypingTarget(event.target)) {
      if (app.screen === 'room' && app.view?.me?.role) { event.preventDefault(); toggleRoleHidden(); }
    }
  });
}

/* ================================= boot ================================= */

function boot() {
  const saved = readSavedName();
  if (saved) { $('hostName').value = saved; $('guestName').value = saved; }
  const room = String(qs.get('room') || '').toUpperCase();
  if (ROOM_RE.test(room)) {
    app.pendingRoom = room;
    $('joinCode').value = room;
    $('avConnectCode').textContent = room;
  }
  if (qs.get('hosting')) {
    const url = new URL(location.href);
    url.searchParams.delete('hosting');
    history.replaceState(null, '', url.pathname + (url.searchParams.toString() ? '?' + url.searchParams.toString() : '') + url.hash);
  }
  bindEvents();
  showScreen('landing');
  updateChrome();
  window.setInterval(tickCountdown, 200);
  window.__avalonLab = { app, signal: SIGNAL };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
