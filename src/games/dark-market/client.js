const DEFAULT_SERVER = 'https://arena.mathgeo.dpdns.org';
const SERVER_KEY = 'yd-dark-market-server-v1';
const ACTIVE_KEY = 'yd-dark-market-active-v1';
const NAME_KEY = 'yd-dark-market-name-v1';
const MAX_RETRIES = 6;
const TYPES = { gem: { name: '宝石', icon: '◇' }, clock: { name: '古钟', icon: '◷' }, art: { name: '画作', icon: '▧' } };
const ERRORS = {
  invalid_token: '恢复凭据无效，不能认领这个座位。请使用原来的浏览器标签页。',
  not_joined: '还没有完成入场认证，请重新连接。',
  room_full: '这个房间已经满员，最多 4 位玩家。',
  room_not_found: '没有找到这个房间，请检查房间码。',
  not_found: '没有找到这个房间，请检查房间码。',
  game_started: '这局已经开始，不能再加入新玩家。',
  host_only: '这项操作只能由房主完成。',
  players_offline: '还有玩家离线，所有座位在线后才能开始。',
  too_few_players: '至少需要两位在线玩家才能开局。',
  not_enough_players: '至少需要两位在线玩家才能开局。',
  stale_listing: '挂牌已经更新，旧报价失效。请确认新挂牌后重新操作。',
  stale_bid: '这份报价已经撤回或更新，请查看桌上的最新报价。',
  not_owned: '这件货品已不在原持有人手中，请重新选择。',
  insufficient_coins: '金币不足，请修改报价。',
  invalid_text: '文字长度或格式不合要求，请检查后再试。',
  rate_limited: '操作太快了，请稍等片刻再试。',
  not_lobby: '开局后不能移除座位。离开只会断开连接，座位仍会保留。',
  not_playing: '当前不在交易回合中。',
  not_seller: '现在不是你的卖家回合。',
  seller_cannot_bid: '卖家不能给自己的挂牌报价。',
  invalid_bid: '报价需为 0–99 的整数金币，或搭配一件自己的货品。',
  invalid_good: '请选择一件自己持有的货品。',
  invalid_asking: '参考价需为 0–30 的整数，也可以留空。',
  invalid_name: '请输入 1–16 字的昵称。',
  invalid_phase: '房间阶段已经改变，请查看最新状态。',
  no_listing: '卖家尚未挂牌，暂时不能报价。',
  join_timeout: '入场认证超时，请重新连接。',
};
const FATAL_ERRORS = new Set(['invalid_token', 'room_full', 'room_not_found', 'not_found', 'game_started', 'invalid_name']);

/** Only a secure origin or local development loopback is accepted; never read a server from an invite URL. */
export function normalizeServerUrl(raw) {
  let url;
  try { url = new URL(String(raw).trim()); } catch { throw new Error('请输入完整的 HTTPS 房间服务地址。'); }
  const host = url.hostname.toLowerCase();
  const loopback = host === 'localhost' || host === '[::1]' || /^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(host);
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('服务地址只能包含协议、主机和可选端口，不能带账号、路径或查询参数。');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('房间服务必须使用 HTTPS；仅本机回环地址允许 HTTP。');
  }
  return url.origin;
}

function storageRead(storage, key) {
  try { return storage.getItem(key); } catch { return null; }
}
function storageWrite(storage, key, value) {
  try { storage.setItem(key, value); return true; } catch { return false; }
}
function storageRemove(storage, key) {
  try { storage.removeItem(key); } catch { /* Private mode may disable browser storage. */ }
}
function readJSON(storage, key) {
  try { return JSON.parse(storageRead(storage, key) || 'null'); } catch { return null; }
}
function roomStorageKey(server, code) { return `yd-dark-market-seat-v1:${server}:${code}`; }
function draftStorageKey(server, code) { return `yd-dark-market-draft-v1:${server}:${code}`; }
function itemType(good) { return TYPES[good?.type] || { name: '未知货品', icon: '□' }; }
function goodLabel(good, index) { return `${index + 1}. ${itemType(good).name} · ${good.genuine ? '真品' : '赝品'}`; }
function textNode(tag, text, className = '') {
  const node = document.createElement(tag);
  node.textContent = String(text ?? '');
  if (className) node.className = className;
  return node;
}
function emptyText(text) { return textNode('p', text, 'dm-muted'); }

export function initDarkMarket() {
  const root = document.getElementById('dark-market');
  if (!root || root.dataset.initialized) return;
  root.dataset.initialized = 'true';
  const el = (id) => document.getElementById(id);
  // Storage getters themselves can throw in hardened browser configurations.
  let session;
  let local;
  try { session = window.sessionStorage; } catch { session = { getItem() {}, setItem() { throw new Error('storage'); }, removeItem() {} }; }
  try { local = window.localStorage; } catch { local = { getItem() {}, setItem() {}, removeItem() {} }; }
  let server = DEFAULT_SERVER;
  try { server = normalizeServerUrl(storageRead(local, SERVER_KEY) || DEFAULT_SERVER); } catch { /* Ignore obsolete or unsafe stored URLs. */ }
  let snapshot = null;
  let code = '';
  let socket = null;
  let socketVersion = 0;
  let authenticated = false;
  let freshState = false;
  let welcomeId = '';
  let resumeToken = '';
  let nickname = '';
  let stopped = true;
  let terminal = false;
  let retry = 0;
  let retryTimer = 0;
  let heartbeat = 0;
  let pongTimer = 0;
  let authTimer = 0;
  let actionTimer = 0;
  let actionPending = false;
  let entryBusy = false;
  let healthBusy = false;
  let healthReady = false;
  let healthVersion = 0;
  let healthController = null;
  let healthDebounce = 0;
  let inventorySignature = '';
  let bidsSignature = '';
  let logSignature = '';
  let selectedDraft = null;
  let storageWarning = false;
  const formIds = ['list-good', 'list-claim', 'list-asking', 'bid-coins', 'bid-good', 'bid-claim', 'chat-input'];

  el('trade-server').value = server;
  el('trade-name').value = storageRead(session, NAME_KEY) || '';
  const invite = new URL(window.location.href).searchParams.get('room');
  if (invite && /^[A-Z0-9]{6}$/i.test(invite.trim())) el('room-code').value = invite.trim().toUpperCase();

  function status(message, kind = '') {
    el('room-status').textContent = message;
    el('room-status').parentElement.dataset.kind = kind;
    el('connection-dot').dataset.kind = kind;
  }
  function isReady() {
    return !stopped && authenticated && freshState && socket?.readyState === WebSocket.OPEN && snapshot?.youId === welcomeId && !!snapshot?.self && !actionPending;
  }
  function myPlayer() { return snapshot?.players?.find((player) => player.id === snapshot.youId); }
  function isSeller() { return snapshot?.phase === 'playing' && snapshot.sellerId === snapshot.youId; }
  function playerName(id) { return snapshot?.players?.find((player) => player.id === id)?.name || '玩家'; }
  function setPending(value) {
    actionPending = value;
    clearTimeout(actionTimer);
    if (value) actionTimer = window.setTimeout(() => {
      // An action with no authoritative reply is uncertain; fetch a new snapshot by reconnecting, never replay it.
      status('操作确认超时，正在重新同步房间；不会自动重复提交。', 'error');
      actionPending = false;
      freshState = false;
      updateControls();
      socket?.close();
    }, 9000);
  }
  function updateControls() {
    const ready = isReady();
    const connectedRoom = !!code && !stopped;
    const host = snapshot?.hostId === snapshot?.youId;
    const allOnline = snapshot?.players?.length >= 2 && snapshot.players.every((player) => player.online);
    el('create-room').disabled = entryBusy || healthBusy || !healthReady || connectedRoom;
    el('join-room').disabled = entryBusy || healthBusy || !healthReady || connectedRoom;
    el('trade-name').disabled = entryBusy || connectedRoom;
    el('room-code').disabled = entryBusy || connectedRoom;
    el('trade-server').disabled = entryBusy || connectedRoom;
    el('check-server').disabled = healthBusy || entryBusy || connectedRoom;
    el('start-game').hidden = !!snapshot && !host;
    el('start-game').disabled = !(ready && host && allOnline && snapshot.phase === 'lobby');
    el('rematch').hidden = !!snapshot && !host;
    el('rematch').disabled = !(ready && host && allOnline && snapshot.phase === 'finished');
    const goods = snapshot?.self?.goods || [];
    const selling = ready && isSeller();
    const buying = ready && snapshot?.phase === 'playing' && !isSeller() && !!snapshot?.listing;
    for (const id of ['list-good', 'list-claim', 'list-asking', 'publish-listing']) el(id).disabled = !selling || goods.length === 0;
    for (const id of ['bid-coins', 'bid-good', 'bid-claim', 'send-bid']) el(id).disabled = !buying;
    el('pass-turn').disabled = !selling;
    el('withdraw-bid').disabled = !buying || !snapshot?.bids?.some((bid) => bid.playerId === snapshot.youId);
    el('chat-input').disabled = !ready;
    el('send-chat').disabled = !ready;
    el('share-room').disabled = !code;
    root.querySelectorAll('[data-accept]').forEach((button) => { button.disabled = !selling; });
    root.querySelectorAll('[data-kick]').forEach((button) => { button.disabled = !(ready && host && snapshot.phase === 'lobby'); });
    root.querySelectorAll('.dm-good').forEach((button) => { button.disabled = !ready || snapshot?.phase !== 'playing'; });
    el('reconnect-room').hidden = !code || (!stopped && !terminal && (authenticated || retry < MAX_RETRIES));
  }

  function saveDraft() {
    if (!code) return;
    const draft = {};
    formIds.forEach((id) => { draft[id] = el(id).value; });
    storageWrite(session, draftStorageKey(server, code), JSON.stringify(draft));
  }
  function restoreDraft() {
    selectedDraft = readJSON(session, draftStorageKey(server, code));
    formIds.forEach((id) => {
      if (id === 'list-good' || id === 'bid-good') return;
      const value = selectedDraft?.[id];
      if (typeof value === 'string') el(id).value = value;
      else el(id).value = id === 'bid-coins' ? '0' : '';
    });
  }
  formIds.forEach((id) => el(id).addEventListener('input', saveDraft));
  ['list-good', 'bid-good'].forEach((id) => el(id).addEventListener('change', saveDraft));

  async function checkHealth() {
    const version = ++healthVersion;
    healthController?.abort();
    healthController = new AbortController();
    let nextServer;
    try { nextServer = normalizeServerUrl(el('trade-server').value); } catch (error) {
      healthReady = false;
      healthBusy = false;
      el('server-status').textContent = '地址不正确';
      el('server-status').dataset.kind = 'error';
      if (!code) status(error.message, 'error');
      updateControls();
      return false;
    }
    server = nextServer;
    el('trade-server').value = server;
    storageWrite(local, SERVER_KEY, server);
    healthReady = false;
    healthBusy = true;
    el('server-status').textContent = '检查服务中';
    el('server-status').dataset.kind = '';
    updateControls();
    const controller = healthController;
    const timeout = window.setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch(`${server}/trade/health`, { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (!data.ok || data.service !== 'yuandian-trade' || data.protocol !== 1) throw new Error('服务不支持暗箱交易协议');
      if (version !== healthVersion) return false;
      healthReady = true;
      el('server-status').textContent = '房间服务可用';
      el('server-status').dataset.kind = 'ok';
      if (!code) status(invite ? '邀请已填好。输入昵称后，点击加入房间。' : '服务已就绪。输入昵称，邀请朋友来一局。', 'ok');
      return true;
    } catch (error) {
      if (version !== healthVersion) return false;
      healthReady = false;
      el('server-status').textContent = '服务暂不可用';
      el('server-status').dataset.kind = 'error';
      if (!code) status(`连接房间服务失败：${error.name === 'AbortError' ? '请求超时' : error.message}。可检查网络，或在高级设置中重试。`, 'error');
      return false;
    } finally {
      clearTimeout(timeout);
      if (version === healthVersion) { healthBusy = false; updateControls(); }
    }
  }

  function stopTimers() {
    clearTimeout(retryTimer);
    clearInterval(heartbeat);
    heartbeat = 0;
    clearTimeout(pongTimer);
    clearTimeout(authTimer);
    clearTimeout(actionTimer);
  }
  function closeConnection() {
    stopped = true;
    authenticated = false;
    freshState = false;
    setPending(false);
    stopTimers();
    socketVersion += 1;
    try { socket?.close(1000, 'client disconnect'); } catch { /* Already closed. */ }
    socket = null;
    updateControls();
  }
  function storeSeat() {
    if (!resumeToken) return;
    const saved = storageWrite(session, roomStorageKey(server, code), JSON.stringify({ token: resumeToken, id: welcomeId, name: nickname }));
    storageWrite(session, ACTIVE_KEY, JSON.stringify({ server, code, name: nickname }));
    if (!saved) storageWarning = true;
  }
  function terminalError(message) {
    terminal = true;
    closeConnection();
    status(message, 'error');
    updateControls();
  }
  function retryConnection() {
    if (stopped || terminal) return;
    if (retry >= MAX_RETRIES) {
      stopped = true;
      status('暂时无法恢复连接，自动重试已暂停。可点「重新连接」继续；草稿和座位凭据保留。', 'error');
      updateControls();
      return;
    }
    const delay = Math.min(800 * 2 ** retry, 8000);
    retry += 1;
    status(`连接中断，正在尝试恢复座位（${retry}/${MAX_RETRIES}）；交易按钮暂时锁定。`, 'error');
    retryTimer = window.setTimeout(connect, delay);
  }
  function connect() {
    if (stopped || terminal) return;
    clearTimeout(retryTimer);
    const version = ++socketVersion;
    authenticated = false;
    freshState = false;
    welcomeId = '';
    setPending(false);
    updateControls();
    let ws;
    try {
      const url = new URL(`/trade/room/${encodeURIComponent(code)}`, server);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(url.href);
      socket = ws;
    } catch {
      retryConnection();
      return;
    }
    status(resumeToken ? '正在恢复你的座位…' : '正在连接房间并验证入场…');
    authTimer = window.setTimeout(() => {
      if (version === socketVersion && !freshState) ws.close();
    }, 12000);
    ws.addEventListener('open', () => {
      if (version !== socketVersion || stopped) return;
      const join = { t: 'join', name: nickname };
      if (resumeToken) join.token = resumeToken;
      ws.send(JSON.stringify(join));
    });
    ws.addEventListener('message', (event) => {
      if (version !== socketVersion || stopped) return;
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (!message || typeof message !== 'object') return;
      if (message.t === 'pong') { clearTimeout(pongTimer); return; }
      if (message.t === 'welcome') {
        if (!message.you || typeof message.you.id !== 'string' || typeof message.you.token !== 'string' || message.code !== code) {
          terminalError('服务返回的入场凭据不完整，请检查房间服务版本。');
          return;
        }
        welcomeId = message.you.id;
        resumeToken = message.you.token;
        authenticated = true;
        storeSeat();
        // The socket and welcome are insufficient: commands wait for a matching private state.
        updateControls();
        return;
      }
      if (message.t === 'error') {
        setPending(false);
        const error = typeof message.error === 'string' ? message.error : 'unknown';
        const friendly = ERRORS[error] || `操作没有完成（${error.slice(0, 160)}），请查看当前状态后再试。`;
        if (!authenticated || FATAL_ERRORS.has(error)) terminalError(friendly);
        else { status(friendly, 'error'); updateControls(); }
        return;
      }
      if (message.t !== 'state') return;
      if (!authenticated || message.youId !== welcomeId || message.code !== code || !message.self || !Array.isArray(message.players) || !['lobby', 'playing', 'finished'].includes(message.phase)) {
        terminalError('房间状态与当前座位不匹配，已停止操作。请重新连接。');
        return;
      }
      clearTimeout(authTimer);
      clearTimeout(pongTimer);
      const previous = snapshot;
      snapshot = message;
      freshState = true;
      retry = 0;
      setPending(false);
      if (!heartbeat) heartbeat = window.setInterval(() => {
        if (ws.readyState !== WebSocket.OPEN || !authenticated) return;
        ws.send(JSON.stringify({ t: 'ping' }));
        clearTimeout(pongTimer);
        pongTimer = window.setTimeout(() => ws.close(), 8000);
      }, 18000);
      if (previous?.phase === 'finished' && snapshot.phase !== 'finished') {
        formIds.forEach((id) => { el(id).value = id === 'bid-coins' ? '0' : ''; });
        selectedDraft = null;
        saveDraft();
      }
      render();
      let messageText = snapshot.phase === 'lobby' ? '已入场。分享邀请链接，等朋友到齐。' : snapshot.phase === 'finished' ? '三轮交易结束，所有货品已揭晓。' : isSeller() ? '轮到你当卖家。挂牌、接受一份报价，或结束回合。' : `正在等待 ${playerName(snapshot.sellerId)} 的交易回合。`;
      if (previous?.listing?.id && snapshot.listing?.id && previous.listing.id !== snapshot.listing.id) messageText += ' 挂牌已修改，请重新确认后报价。';
      if (storageWarning) messageText += ' 浏览器未允许保存凭据，刷新后可能无法恢复座位。';
      status(messageText, 'ok');
    });
    ws.addEventListener('close', (event) => {
      if (version !== socketVersion) return;
      authenticated = false;
      freshState = false;
      clearInterval(heartbeat);
      heartbeat = 0;
      clearTimeout(pongTimer);
      clearTimeout(authTimer);
      setPending(false);
      if (event.code === 4001) { terminalError('这个座位已在另一处恢复。当前窗口已停止连接，避免重复操作。'); return; }
      if (event.code === 4004) { terminalError('这个房间不存在或已经过期，请离开后重新开房。'); return; }
      if (event.code === 1009) { terminalError('消息超过服务限制，连接已关闭。请缩短文字后重新连接。'); return; }
      if (event.code === 4008) retry = Math.max(retry, 3);
      if (event.code === 4003) {
        storageRemove(session, roomStorageKey(server, code));
        storageRemove(session, ACTIVE_KEY);
        resumeToken = '';
        terminalError('房主已将你移出大厅，请离开房间后重新选择。');
        return;
      }
      updateControls();
      retryConnection();
    });
    ws.addEventListener('error', () => {
      if (version === socketVersion && !stopped) status('网络连接失败，正在等待恢复；不会自动重复提交交易。', 'error');
    });
  }

  function enterRoom(nextCode) {
    if (!/^[A-Z0-9]{6}$/.test(nextCode)) throw new Error('请输入 6 位字母或数字房间码。');
    nickname = el('trade-name').value.trim();
    if (!nickname || nickname.length > 16) throw new Error('请先输入 1–16 字的昵称。');
    closeConnection();
    snapshot = null;
    inventorySignature = '';
    bidsSignature = '';
    logSignature = '';
    code = nextCode;
    resumeToken = readJSON(session, roomStorageKey(server, code))?.token || '';
    storageWrite(session, NAME_KEY, nickname);
    restoreDraft();
    stopped = false;
    terminal = false;
    retry = 0;
    el('active-room-code').textContent = code;
    el('trade-room').hidden = false;
    el('trade-entry').hidden = true;
    el('trade-lobby').hidden = true;
    el('trade-table').hidden = true;
    el('trade-results').hidden = true;
    el('trade-log').replaceChildren(emptyText('正在同步房间记录…'));
    el('phase-label').textContent = '正在入场';
    const url = new URL(window.location.href);
    url.searchParams.delete('server');
    url.searchParams.set('room', code);
    history.replaceState(null, '', url);
    connect();
  }
  function sendAction(message) {
    if (!isReady()) { status('房间尚未同步，或正在等待上一次操作确认，请稍候。', 'error'); return false; }
    try {
      socket.send(JSON.stringify(message));
      setPending(true);
      saveDraft();
      status('操作已发送，等待房间确认…');
      updateControls();
      return true;
    } catch {
      freshState = false;
      updateControls();
      status('发送失败，请等待连接恢复；这次操作不会自动重发。', 'error');
      socket?.close();
      return false;
    }
  }

  function renderPlayers(containerId, lobby) {
    const container = el(containerId);
    const fragment = document.createDocumentFragment();
    for (const player of snapshot.players) {
      const card = textNode('div', '', `dm-player${player.id === snapshot.youId ? ' is-self' : ''}${player.id === snapshot.sellerId && snapshot.phase === 'playing' ? ' is-seller' : ''}`);
      card.append(textNode('strong', `${player.name}${player.id === snapshot.youId ? ' · 你' : ''}`));
      const tags = [player.online ? '在线' : '离线', player.id === snapshot.hostId ? '房主' : '', player.id === snapshot.sellerId && snapshot.phase === 'playing' ? '本回合卖家' : ''].filter(Boolean);
      card.append(textNode('span', tags.join(' · '), 'dm-aux'));
      if (!lobby) card.append(textNode('span', `${player.coins} 金币 · ${player.goodsCount} 件货品`, 'dm-aux'));
      if (lobby && snapshot.hostId === snapshot.youId && player.id !== snapshot.youId) {
        const kick = textNode('button', '移出大厅', 'dm-button dm-small');
        kick.type = 'button';
        kick.dataset.kick = player.id;
        kick.setAttribute('aria-label', `将 ${player.name} 移出大厅`);
        kick.addEventListener('click', () => sendAction({ t: 'kick', playerId: player.id }));
        card.append(kick);
      }
      fragment.append(card);
    }
    if (lobby) for (let i = snapshot.players.length; i < 4; i += 1) fragment.append(textNode('div', '等待朋友入场', 'dm-player dm-player-empty'));
    container.replaceChildren(fragment);
  }
  function syncGoodSelect(select, goods, allowEmpty) {
    const existing = selectedDraft?.[select.id] ?? select.value;
    const fragment = document.createDocumentFragment();
    const first = textNode('option', allowEmpty ? '不搭货品' : '选择一件货品');
    first.value = '';
    fragment.append(first);
    goods.forEach((good, index) => {
      const option = textNode('option', goodLabel(good, index));
      option.value = good.id;
      fragment.append(option);
    });
    select.replaceChildren(fragment);
    select.value = goods.some((good) => good.id === existing) ? existing : '';
  }
  function renderInventory() {
    const goal = TYPES[snapshot.self?.goal];
    el('my-goal').textContent = goal ? `私人目标：${goal.name}。每件目标真品另加 5 分，赝品另加 2 分。` : '开局后，你会收到一个私人目标。';
    const goods = snapshot.self?.goods || [];
    const signature = JSON.stringify(goods);
    if (signature !== inventorySignature) {
      syncGoodSelect(el('list-good'), goods, false);
      syncGoodSelect(el('bid-good'), goods, true);
      selectedDraft = null;
      inventorySignature = signature;
      const fragment = document.createDocumentFragment();
      goods.forEach((good, index) => {
        const type = itemType(good);
        const card = textNode('button', '', `dm-good${good.genuine ? '' : ' is-fake'}`);
        card.type = 'button';
        card.dataset.goodId = good.id;
        card.setAttribute('aria-label', `${goodLabel(good, index)}，选择用于交易`);
        card.append(textNode('span', type.icon, 'dm-good-icon'), textNode('strong', `${index + 1}. ${type.name}`), textNode('span', `${good.genuine ? '真品 · 6 分' : '赝品 · 1 分'}${snapshot.self.goal === good.type ? ` + 目标 ${good.genuine ? 5 : 2} 分` : ''}`, 'dm-aux'));
        card.addEventListener('click', () => {
          if (!isReady()) return;
          const target = isSeller() ? el('list-good') : el('bid-good');
          target.value = good.id;
          saveDraft();
          if (!isSeller() && !snapshot.listing) { status('已选中货品，等待卖家挂牌后可以报价。', 'ok'); return; }
          target.focus();
        });
        fragment.append(card);
      });
      if (!goods.length) fragment.append(emptyText('暂时没有货品，仍可使用金币参与交易。'));
      el('my-goods').replaceChildren(fragment);
    }
    el('my-balance').textContent = `你的钱包：${myPlayer()?.coins ?? 0} 金币 · 当前持有 ${goods.length} 件货品`;
  }
  function renderListing() {
    const listing = snapshot.listing;
    const container = el('current-listing');
    if (!listing) {
      container.replaceChildren(textNode('span', '▣', 'dm-sealed'), emptyText(isSeller() ? '交易台还空着。选一件货，讲一个好故事。' : `${playerName(snapshot.sellerId)} 还没有挂牌。`));
      return;
    }
    const nodes = [textNode('span', '▣', 'dm-sealed'), textNode('h4', `${playerName(listing.sellerId)} 的密封货品`), textNode('p', listing.claim || '卖家没有留下说辞。', 'dm-claim'), textNode('p', listing.asking === null || listing.asking === undefined ? '未设参考价' : `参考价 ${listing.asking} 金币 · 仅作展示`, 'dm-aux'), textNode('p', '真相密封中 · 挂牌说辞不代表真实品类与真假', 'dm-aux')];
    container.replaceChildren(...nodes);
  }
  function renderBids() {
    const bids = snapshot.bids || [];
    const signature = JSON.stringify([snapshot.listing?.id, bids, isSeller(), snapshot.players.map((player) => [player.id, player.name])]);
    el('bid-count').textContent = `${bids.length} 份`;
    if (bidsSignature === signature) return;
    bidsSignature = signature;
    const fragment = document.createDocumentFragment();
    bids.forEach((bid) => {
      const card = textNode('div', '', 'dm-bid');
      card.dataset.bidId = bid.id;
      card.append(textNode('h4', `${playerName(bid.playerId)}${bid.playerId === snapshot.youId ? ' · 你的报价' : ''}`));
      card.append(textNode('p', `${bid.coins} 金币${bid.goodId ? ' ＋ 1 件密封货品' : ''}`, 'dm-bid-price'));
      card.append(textNode('p', bid.claim || '没有附加说辞。', 'dm-claim'));
      if (bid.goodId) card.append(textNode('p', '搭配货品真假未公开，以实际成交后看到的为准。', 'dm-aux'));
      if (isSeller()) {
        const listingId = snapshot.listing?.id;
        const accept = textNode('button', '接受并立即成交', 'dm-button dm-primary');
        accept.type = 'button';
        accept.dataset.accept = bid.id;
        accept.addEventListener('click', () => sendAction({ t: 'accept', listingId, bidId: bid.id }));
        card.append(accept);
      }
      fragment.append(card);
    });
    if (!bids.length) fragment.append(emptyText(snapshot.listing ? '还没有人报价。可以在场边交谈里试探一下。' : '挂牌后，其他玩家可以把价码摆上桌面。'));
    el('trade-bids').replaceChildren(fragment);
  }
  function renderLog() {
    const logs = Array.isArray(snapshot.log) ? snapshot.log.slice(-60) : [];
    const signature = JSON.stringify(logs);
    if (signature === logSignature) return;
    logSignature = signature;
    const container = el('trade-log');
    const atBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 70;
    const fragment = document.createDocumentFragment();
    logs.forEach((entry) => {
      const row = textNode('p', '', `dm-log-line${entry.kind === 'chat' ? '' : ' is-system'}`);
      row.dataset.logId = entry.id;
      if (Number.isFinite(entry.at)) {
        const time = textNode('time', new Date(entry.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }));
        time.dateTime = new Date(entry.at).toISOString();
        row.append(time);
      }
      if (entry.kind === 'chat' && entry.playerId) row.append(textNode('strong', `${playerName(entry.playerId)}：`));
      row.append(document.createTextNode(String(entry.text ?? '')));
      fragment.append(row);
    });
    if (!logs.length) fragment.append(emptyText('还没有消息。向朋友打个招呼吧。'));
    container.replaceChildren(fragment);
    if (atBottom) container.scrollTop = container.scrollHeight;
  }
  function renderResults() {
    const results = Array.isArray(snapshot.results) ? [...snapshot.results].sort((a, b) => b.score - a.score) : [];
    const winners = snapshot.winners || [];
    el('winner-label').textContent = winners.length ? `${winners.map((id) => results.find((result) => result.id === id)?.name || playerName(id)).join('、')}${winners.length > 1 ? ' 并列获胜' : ' 获胜'}` : '交易结束';
    const fragment = document.createDocumentFragment();
    results.forEach((result) => {
      const card = textNode('article', '', `dm-score-card${winners.includes(result.id) ? ' is-winner' : ''}`);
      const top = textNode('div', '', 'dm-score-top');
      top.append(textNode('h4', `${result.name}${result.id === snapshot.youId ? ' · 你' : ''}`), textNode('strong', `${result.score} 分`));
      card.append(top, textNode('p', `金币 ${result.coins} ＋ 藏品 ${result.baseScore} ＋ 目标 ${result.bonus}`, 'dm-aux'), textNode('p', `私人目标：${TYPES[result.goal]?.name || '—'}`, 'dm-aux'));
      const goods = textNode('ul', '', 'dm-final-goods');
      (result.goods || []).forEach((good) => goods.append(textNode('li', `${itemType(good).icon} ${itemType(good).name} · ${good.genuine ? '真品 · 6 分' : '赝品 · 1 分'}${good.type === result.goal ? ` · 目标 +${good.genuine ? 5 : 2}` : ''}`)));
      card.append(goods);
      fragment.append(card);
    });
    el('score-cards').replaceChildren(fragment);
  }
  function tickClock() {
    if (snapshot?.phase !== 'playing' || !Number.isFinite(snapshot.deadline)) return;
    const seconds = Math.max(0, Math.ceil((snapshot.deadline - Date.now()) / 1000));
    el('turn-clock').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    el('turn-clock').parentElement.dataset.urgent = String(seconds <= 15);
    if (seconds === 0) el('turn-clock').textContent = '待结算';
  }
  function render() {
    const phase = snapshot.phase;
    el('trade-lobby').hidden = phase !== 'lobby';
    el('trade-table').hidden = phase !== 'playing';
    el('trade-results').hidden = phase !== 'finished';
    el('phase-label').textContent = phase === 'lobby' ? '等候入场' : phase === 'playing' ? '交易进行中' : '终局揭晓';
    el('leave-room').textContent = phase === 'playing' ? '暂时离开' : '离开房间';
    if (phase === 'lobby') {
      renderPlayers('lobby-players', true);
      const offline = snapshot.players.some((player) => !player.online);
      el('lobby-hint').textContent = snapshot.players.length < 2 ? '再邀请至少一位朋友，房主就能开始。' : offline ? '有人离线，等所有座位恢复在线后开始。' : snapshot.hostId === snapshot.youId ? `${snapshot.players.length} 位玩家已到齐，随时可以开局。` : '玩家已到齐，等待房主开始。';
    }
    if (phase === 'playing') {
      renderPlayers('table-players', false);
      el('cycle-label').textContent = `第 ${snapshot.cycle} / 3 轮 · 回合 ${snapshot.turn} / ${snapshot.totalTurns}`;
      el('turn-label').textContent = isSeller() ? '你是本回合卖家' : `${playerName(snapshot.sellerId)} 正在坐庄`;
      renderInventory();
      renderListing();
      renderBids();
      el('listing-form').hidden = !isSeller();
      el('bid-form').hidden = isSeller() || !snapshot.listing;
      el('pass-turn').hidden = !isSeller();
      el('trade-role').textContent = isSeller() ? '你可以修改挂牌、接受一份报价，或不成交结束回合。' : snapshot.listing ? '报价对所有人公开；卖家接受后，立即交换，不能反悔。' : '等待卖家挂牌。先整理货品，也可以在场边试探对手。';
      el('publish-listing').textContent = snapshot.listing ? '修改挂牌 · 清除旧报价' : '发布挂牌';
      tickClock();
    }
    if (phase === 'finished') {
      renderResults();
      el('rematch-hint').textContent = snapshot.players.some((player) => !player.online) ? '还有玩家离线，全部座位在线后才能再开一局。' : snapshot.hostId === snapshot.youId ? '全员在线。再开一局会重新分配货品、目标与金币。' : '等待房主开启下一局。';
    }
    renderLog();
    updateControls();
  }

  el('check-server').addEventListener('click', () => { checkHealth(); });
  el('trade-server').addEventListener('input', () => {
    healthVersion += 1;
    healthController?.abort();
    healthBusy = false;
    healthReady = false;
    updateControls();
    clearTimeout(healthDebounce);
    healthDebounce = window.setTimeout(checkHealth, 450);
  });
  el('create-room').addEventListener('click', async () => {
    if (entryBusy || !healthReady) return;
    if (!el('trade-name').value.trim()) { status('请先输入一个昵称，再开房间。', 'error'); el('trade-name').focus(); return; }
    entryBusy = true;
    updateControls();
    status('正在开一个新房间…');
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(`${server}/trade/new`, { method: 'POST', signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = await response.json();
      if (!result.ok || typeof result.code !== 'string') throw new Error('服务没有返回有效房间码');
      el('room-code').value = result.code;
      enterRoom(result.code);
    } catch (error) { status(`开房失败：${error.name === 'AbortError' ? '请求超时，请稍后重试' : error.message}`, 'error'); }
    finally { clearTimeout(timer); entryBusy = false; updateControls(); }
  });
  function joinFromEntry() {
    if (entryBusy || !healthReady) return;
    try { enterRoom(el('room-code').value.trim().toUpperCase()); } catch (error) { status(error.message, 'error'); }
  }
  el('join-room').addEventListener('click', joinFromEntry);
  el('room-code').addEventListener('input', () => { el('room-code').value = el('room-code').value.toUpperCase(); });
  el('room-code').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); joinFromEntry(); } });
  el('start-game').addEventListener('click', () => sendAction({ t: 'start' }));
  el('rematch').addEventListener('click', () => sendAction({ t: 'rematch' }));
  el('pass-turn').addEventListener('click', () => sendAction({ t: 'pass' }));
  el('listing-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!isSeller() || !snapshot?.self?.goods?.some((good) => good.id === el('list-good').value)) { status('先选择一件自己持有的货品。', 'error'); return; }
    const value = el('list-asking').value.trim();
    const asking = value === '' ? null : Number(value);
    if (asking !== null && (!Number.isInteger(asking) || asking < 0 || asking > 30)) { status(ERRORS.invalid_asking, 'error'); return; }
    sendAction({ t: 'list', goodId: el('list-good').value, claim: el('list-claim').value.trim(), asking });
  });
  el('bid-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!snapshot?.listing || isSeller()) return;
    const raw = el('bid-coins').value.trim();
    const coins = Number(raw);
    const goodId = el('bid-good').value || null;
    if (!raw || !Number.isInteger(coins) || coins < 0 || coins > 99 || (coins === 0 && !goodId)) { status(ERRORS.invalid_bid, 'error'); return; }
    if (coins > (myPlayer()?.coins ?? 0)) { status(ERRORS.insufficient_coins, 'error'); return; }
    if (goodId && !snapshot.self.goods.some((good) => good.id === goodId)) { status(ERRORS.not_owned, 'error'); return; }
    sendAction({ t: 'bid', coins, goodId, claim: el('bid-claim').value.trim(), listingId: snapshot.listing.id });
  });
  el('withdraw-bid').addEventListener('click', () => { if (snapshot?.listing) sendAction({ t: 'withdraw', listingId: snapshot.listing.id }); });
  el('chat-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const text = el('chat-input').value.trim();
    if (!text) return;
    if (sendAction({ t: 'chat', text })) { el('chat-input').value = ''; saveDraft(); }
  });
  el('reconnect-room').addEventListener('click', () => {
    if (!code) return;
    closeConnection();
    terminal = false;
    stopped = false;
    retry = 0;
    connect();
  });
  el('leave-room').addEventListener('click', () => {
    const oldPhase = snapshot?.phase;
    const removed = oldPhase === 'lobby';
    saveDraft();
    if (removed && authenticated && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ t: 'leave' }));
    closeConnection();
    if (removed) { storageRemove(session, roomStorageKey(server, code)); resumeToken = ''; }
    storageRemove(session, ACTIVE_KEY);
    const retained = !removed && !!resumeToken;
    const oldCode = code;
    code = '';
    snapshot = null;
    terminal = false;
    el('trade-room').hidden = true;
    el('trade-entry').hidden = false;
    el('share-fallback').hidden = true;
    el('room-code').value = oldCode;
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    history.replaceState(null, '', url);
    status(retained ? '已断开连接，座位与凭据保留。用当前昵称和房间码加入即可回来，回合时间仍会继续。' : '已离开房间。可以加入另一间交易所。', 'ok');
    updateControls();
  });
  el('share-room').addEventListener('click', async () => {
    if (!code) return;
    const url = new URL('/games/dark-market/', window.location.origin);
    url.searchParams.set('room', code);
    const link = url.href;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(link);
      status(`邀请链接已复制，房间码 ${code}。${server !== DEFAULT_SERVER ? '朋友也需要在高级设置中使用同一服务地址。' : ''}`, 'ok');
    } catch {
      el('share-fallback').hidden = false;
      el('share-link').value = link;
      el('share-link').focus();
      el('share-link').select();
      status(`浏览器没有允许自动复制，请手动复制下方链接。${server !== DEFAULT_SERVER ? '朋友需设置相同的自定义服务地址。' : ''}`);
    }
  });
  let clockTimer = window.setInterval(tickClock, 1000);
  window.addEventListener('online', () => {
    if (code && !terminal && !authenticated) {
      closeConnection();
      stopped = false;
      retry = 0;
      connect();
    }
  });
  window.addEventListener('pagehide', () => { saveDraft(); closeConnection(); clearInterval(clockTimer); });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      clearInterval(clockTimer);
      clockTimer = window.setInterval(tickClock, 1000);
      if (code && !terminal) { stopped = false; retry = 0; connect(); }
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !code || stopped || terminal) return;
    if (socket?.readyState === WebSocket.CLOSED) { clearTimeout(retryTimer); connect(); }
    else if (authenticated && socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ t: 'ping' }));
      clearTimeout(pongTimer);
      pongTimer = window.setTimeout(() => socket?.close(), 8000);
    }
  });

  // Only resume an explicitly entered seat with its cached secret. A fresh invite never auto-joins.
  const active = readJSON(session, ACTIVE_KEY);
  const activeSeat = active && readJSON(session, roomStorageKey(active.server, active.code));
  let resumed = false;
  if (activeSeat?.token && /^[A-Z0-9]{6}$/.test(active.code || '') && (!invite || invite.toUpperCase() === active.code)) {
    try {
      server = normalizeServerUrl(active.server);
      el('trade-server').value = server;
      el('trade-name').value = activeSeat.name || active.name || el('trade-name').value;
      enterRoom(active.code);
      resumed = true;
    } catch { /* Keep a malformed saved seat out of network requests. */ }
  }
  if (!resumed) { updateControls(); checkHealth(); }
  else {
    el('server-status').textContent = '正在恢复座位';
    el('server-status').dataset.kind = '';
    healthReady = true;
    updateControls();
  }
}
