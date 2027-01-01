/**
 * 象棋页面交互：棋盘绘制、选子、三模式（人机 / 联机 / 同屏）、棋钟、棋谱复盘与导出。
 *
 * 规则只信 engine.js（本地）或房间服务（联机）；这里不重新发明任何走法。
 */
import {
  RED, BLACK, K, initialBoard, makePiece, sideOf, isInCheck,
  generateLegalMoves, applyMove, createGame, describeResult, rebuildState, formatMoveLines,
} from './engine.js';
import { createXiangqiRoom, getOrCreateXiangqiToken } from './room-client.js';

const RED_GLYPH = ['', '帅', '仕', '相', '马', '车', '炮', '兵'];
const BLACK_GLYPH = ['', '将', '士', '象', '马', '车', '炮', '卒'];
const INITIAL_MS = 10 * 60 * 1000;
const INCREMENT_MS = 5 * 1000;
const MAX_MS = 60 * 60 * 1000;
const ARENA_KEY = 'yd-xiangqi-arena';
const DEFAULT_ARENA = 'https://arena.mathgeo.dpdns.org';
const LEVEL_LABEL = { easy: '入门', medium: '进阶', hard: '大师' };

const sideKey = (seat) => (seat === RED ? 'red' : 'black');
const sideName = (seat) => (seat === RED ? '红方' : '黑方');
const newClock = () => ({ red: INITIAL_MS, black: INITIAL_MS, increment: INCREMENT_MS, runningSince: null });

export function mountXiangqi() {
  const root = document.getElementById('xq');
  if (!root) return;

  const $ = (id) => document.getElementById(id);
  const el = {
    tabs: [...root.querySelectorAll('.xq-tab')],
    board: $('board'), turnLine: $('turnLine'), subLine: $('subLine'),
    clockRed: $('clockRed'), clockBlack: $('clockBlack'),
    roleRed: $('roleRed'), roleBlack: $('roleBlack'), timeRed: $('timeRed'), timeBlack: $('timeBlack'),
    aiPanel: $('aiPanel'), localPanel: $('localPanel'), onlineJoin: $('onlineJoin'), onlineRoom: $('onlineRoom'),
    aiBadge: $('aiBadge'), levelSeg: $('levelSeg'), sideSeg: $('sideSeg'), aiRestart: $('aiRestart'), aiUndo: $('aiUndo'),
    localRestart: $('localRestart'), localUndo: $('localUndo'),
    createRoomBtn: $('createRoomBtn'), joinRoomBtn: $('joinRoomBtn'), joinCodeInput: $('joinCodeInput'), joinMsg: $('joinMsg'),
    arenaUrl: $('arenaUrl'), netBadge: $('netBadge'), roomCode: $('roomCode'), onlineMsg: $('onlineMsg'), onlineAlert: $('onlineAlert'),
    copyCodeBtn: $('copyCodeBtn'), copyLinkBtn: $('copyLinkBtn'), netUndoBtn: $('netUndoBtn'), netDrawBtn: $('netDrawBtn'),
    netResignBtn: $('netResignBtn'), netRematchBtn: $('netRematchBtn'), leaveRoomBtn: $('leaveRoomBtn'),
    moveList: $('moveList'), reviewTag: $('reviewTag'), prevBtn: $('prevBtn'), nextBtn: $('nextBtn'), liveBtn: $('liveBtn'),
    copyMovesBtn: $('copyMovesBtn'), exportBtn: $('exportBtn'),
    confirmDialog: $('confirmDialog'), confirmTitle: $('confirmTitle'), confirmText: $('confirmText'),
    confirmOkBtn: $('confirmOkBtn'), confirmCancelBtn: $('confirmCancelBtn'),
    resultDialog: $('resultDialog'), resultTitle: $('resultTitle'), resultText: $('resultText'),
    resultCloseBtn: $('resultCloseBtn'), resultAgainBtn: $('resultAgainBtn'), toast: $('xqToast'),
  };
  const squares = [...el.board.querySelectorAll('.xq-sq')];

  let S = {
    mode: 'ai',
    level: 'medium',
    humanSide: RED,
    game: createGame(),
    clock: newClock(),
    selected: null,
    targets: [],
    aiThinking: false,
    thinkSeq: 0,
    reviewPly: null,
    flipped: false,
    lastResultKey: null,
    arenaBase: DEFAULT_ARENA,
    room: null,
    roomClient: null,
    online: null,
    netConnected: false,
    serverOffset: 0,
  };
  try {
    S.arenaBase = localStorage.getItem(ARENA_KEY) || DEFAULT_ARENA;
  } catch {}
  el.arenaUrl.value = S.arenaBase;

  /* ------------------------------ 小工具 ------------------------------ */

  const setText = (node, value) => {
    if (node && node.textContent !== value) node.textContent = value;
  };
  let toastTimer = 0;
  function toast(message, ms = 2400) {
    el.toast.textContent = message;
    el.toast.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('is-on'), ms);
  }
  async function copyText(text, okMessage) {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMessage);
    } catch {
      toast('复制不了，可能是浏览器没给剪贴板权限');
    }
  }
  const activeGame = () => (S.mode === 'online' ? (S.online ? S.online.game : S.game) : S.game);
  const activeClock = () => (S.mode === 'online' ? (S.online ? S.online.clock : S.clock) : S.clock);

  function formatTime(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function outcomeTitle(result) {
    if (!result) return '';
    if (result.winner === 'draw') return '和棋';
    if (S.mode === 'ai') return result.winner === S.humanSide ? '你赢了' : '电脑赢了';
    if (S.mode === 'online') {
      const you = S.online && S.online.you;
      if (you === result.winner) return '你赢了';
      if (you !== null && you !== undefined) return '你输了';
    }
    return result.winner === RED ? '红方胜' : '黑方胜';
  }

  /* ------------------------------ 弹窗 ------------------------------ */

  let confirmResolve = null;
  function finishConfirm(value) {
    const resolve = confirmResolve;
    confirmResolve = null;
    if (el.confirmDialog.open) el.confirmDialog.close();
    if (resolve) resolve(value);
  }
  el.confirmOkBtn.addEventListener('click', () => finishConfirm(true));
  el.confirmCancelBtn.addEventListener('click', () => finishConfirm(false));
  el.confirmDialog.addEventListener('close', () => {
    if (confirmResolve) {
      const resolve = confirmResolve;
      confirmResolve = null;
      resolve(false);
    }
  });
  el.confirmDialog.addEventListener('click', (ev) => {
    if (ev.target === el.confirmDialog) el.confirmDialog.close();
  });
  function askConfirm({ title, text, okLabel = '确定', cancelLabel = '取消' }) {
    if (confirmResolve) finishConfirm(false);
    el.confirmTitle.textContent = title;
    el.confirmText.textContent = text;
    el.confirmOkBtn.textContent = okLabel;
    el.confirmCancelBtn.textContent = cancelLabel;
    if (!el.confirmDialog.open) el.confirmDialog.showModal();
    return new Promise((resolve) => {
      confirmResolve = resolve;
    });
  }

  el.resultDialog.addEventListener('click', (ev) => {
    if (ev.target === el.resultDialog) el.resultDialog.close();
  });
  function openResult(title, text, againLabel, againDisabled = false) {
    el.resultTitle.textContent = title;
    el.resultText.textContent = text;
    el.resultAgainBtn.textContent = againLabel || '再来一局';
    el.resultAgainBtn.disabled = !!againDisabled;
    if (!el.resultDialog.open) el.resultDialog.showModal();
  }
  function closeResultDialog() {
    if (el.resultDialog.open) el.resultDialog.close();
  }
  el.resultCloseBtn.addEventListener('click', () => el.resultDialog.close());
  el.resultAgainBtn.addEventListener('click', () => {
    if (S.mode === 'online') {
      const st = S.online;
      if (!st || st.you == null) return;
      if (st.rematch[sideKey(st.you)]) {
        toast('已经发过请求了，等对方同意');
        return;
      }
      if (!sendOnline({ t: 'rematch' })) {
        toast('连接断开了，正在重连…');
        return;
      }
      el.resultDialog.close();
      toast('已请求再来一局，等对方同意');
      return;
    }
    startLocalGame();
  });

  /* ------------------------------ 本地对局（人机 / 同屏） ------------------------------ */

  function showLocalResultIfNeeded() {
    const g = S.game;
    if (!g.result) return;
    const key = `${S.mode}:${g.moves.length}:${g.result.reason}`;
    if (S.lastResultKey === key) return;
    S.lastResultKey = key;
    openResult(outcomeTitle(g.result), `${describeResult(g.result)}。共 ${g.moves.length} 手。`, '再来一局');
  }

  function finishLocalTimeout(activeSide) {
    S.clock[sideKey(activeSide)] = 0;
    S.clock.runningSince = null;
    S.game = { ...S.game, result: { winner: 1 - activeSide, reason: 'timeout' } };
    S.thinkSeq++;
    S.aiThinking = false;
    S.selected = null;
    S.targets = [];
    if (el.resultDialog.open) el.resultDialog.close();
    renderAll();
    showLocalResultIfNeeded();
  }

  function applyLocalMove(from, to, byAI = false) {
    const g = S.game;
    if (S.mode === 'online' || g.result) return false;
    const now = Date.now();
    const mover = g.turn;
    const key = sideKey(mover);
    if (S.clock.runningSince != null) {
      S.clock[key] = Math.max(0, S.clock[key] - Math.max(0, now - S.clock.runningSince));
      if (S.clock[key] <= 0) {
        finishLocalTimeout(mover);
        return false;
      }
    }
    const res = applyMove(g, { from, to });
    if (!res.ok) {
      if (!byAI) toast(res.error || '这步走不了');
      return false;
    }
    S.clock[key] = Math.min(MAX_MS, S.clock[key] + S.clock.increment);
    S.game = res.state;
    S.clock.runningSince = res.state.result ? null : now;
    S.selected = null;
    S.targets = [];
    S.reviewPly = null;
    renderAll();
    if (res.state.result) {
      if (el.resultDialog.open) el.resultDialog.close();
      showLocalResultIfNeeded();
    } else {
      maybeScheduleAI();
    }
    return true;
  }

  function undoLocal() {
    if (S.mode === 'online') return;
    const g = S.game;
    if (g.moves.length === 0) return;
    S.thinkSeq++;
    S.aiThinking = false;
    let plies = 1;
    if (S.mode === 'ai') plies = g.turn === S.humanSide ? Math.min(2, g.moves.length) : 1;
    const kept = g.moves.slice(0, g.moves.length - plies).map((m) => ({ from: m.from, to: m.to }));
    let rebuilt;
    try {
      rebuilt = rebuildState(kept);
    } catch {
      return;
    }
    const clockStarted = S.clock.runningSince != null || g.moves.length > 0;
    S.game = rebuilt;
    S.selected = null;
    S.targets = [];
    S.reviewPly = null;
    S.lastResultKey = null;
    S.clock.runningSince = clockStarted ? Date.now() : null;
    if (clockStarted) {
      const k = sideKey(rebuilt.turn);
      if (S.clock[k] <= 0) {
        S.clock[k] = 5000;
        toast('时间已尽，悔棋后补 5 秒');
      }
    }
    closeResultDialog();
    renderAll();
    maybeScheduleAI();
  }

  function startLocalGame() {
    S.thinkSeq++;
    S.aiThinking = false;
    S.game = createGame();
    S.clock = newClock();
    S.selected = null;
    S.targets = [];
    S.reviewPly = null;
    S.lastResultKey = null;
    S.flipped = S.mode === 'ai' && S.humanSide === BLACK;
    closeResultDialog();
    renderAll();
    maybeScheduleAI();
  }

  /* ------------------------------ AI（Web Worker，失败则主线程兜底） ------------------------------ */

  let aiWorker = null;
  let aiWorkerBroken = false;
  const pendingAI = new Map();
  let aiRequestId = 0;

  function getAIWorker() {
    if (aiWorkerBroken || typeof Worker === 'undefined') return null;
    if (aiWorker) return aiWorker;
    try {
      aiWorker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
      aiWorker.onmessage = (ev) => {
        const m = ev.data || {};
        const resolve = pendingAI.get(m.id);
        if (resolve) {
          pendingAI.delete(m.id);
          resolve(m.type === 'error' ? null : m);
        }
      };
      aiWorker.onerror = () => {
        aiWorkerBroken = true;
        try {
          aiWorker.terminate();
        } catch {}
        aiWorker = null;
        for (const resolve of pendingAI.values()) resolve(null);
        pendingAI.clear();
      };
    } catch {
      aiWorkerBroken = true;
      return null;
    }
    return aiWorker;
  }

  function runAI(board, side, level) {
    return new Promise((resolve) => {
      const id = ++aiRequestId;
      const worker = getAIWorker();
      if (worker) {
        pendingAI.set(id, resolve);
        worker.postMessage({ type: 'think', id, board, side, level });
      } else {
        import('./ai.js')
          .then(({ chooseMove }) => {
            setTimeout(() => {
              try {
                resolve(chooseMove(board, side, level));
              } catch {
                resolve(null);
              }
            }, 20);
          })
          .catch(() => resolve(null));
      }
    });
  }

  function maybeScheduleAI() {
    if (S.mode !== 'ai' || S.aiThinking) return;
    const g = S.game;
    if (g.result || g.turn === S.humanSide) return;
    const my = ++S.thinkSeq;
    const level = S.level;
    S.aiThinking = true;
    renderAll();
    runAI([...g.board], g.turn, level)
      .then((res) => {
        if (my !== S.thinkSeq || S.mode !== 'ai' || S.game.result) return;
        S.aiThinking = false;
        if (res && res.move) {
          applyLocalMove(res.move.from, res.move.to, true);
          return;
        }
        // 搜索出了问题：走一个合法着法，别让棋局卡住。
        const legal = generateLegalMoves(S.game.board, S.game.turn);
        if (legal.length) applyLocalMove(legal[0].from, legal[0].to, true);
        else renderAll();
      })
      .catch(() => {
        if (my !== S.thinkSeq || S.mode !== 'ai') return;
        S.aiThinking = false;
        const legal = generateLegalMoves(S.game.board, S.game.turn);
        if (legal.length) applyLocalMove(legal[0].from, legal[0].to, true);
        else renderAll();
      });
  }

  /* ------------------------------ 联机 ------------------------------ */

  function sendOnline(obj) {
    if (!S.roomClient) return false;
    return S.roomClient.send(obj);
  }

  function rematchLabel(st) {
    if (!st || st.you == null) return '再来一局';
    if (st.rematch[sideKey(st.you)]) return '已请求，等对方';
    if (st.rematch[sideKey(1 - st.you)]) return '同意再来一局';
    return '再来一局';
  }

  function syncResultDialogForOnline() {
    if (S.mode !== 'online' || !el.resultDialog.open || !S.online || !S.online.game.result) return;
    const label = rematchLabel(S.online);
    el.resultAgainBtn.textContent = label;
    el.resultAgainBtn.disabled = label === '已请求，等对方';
  }

  function showOnlineResultIfNeeded() {
    const st = S.online;
    if (!st) return;
    const g = st.game;
    if (!g.result) {
      closeResultDialog();
      return;
    }
    const key = `${st.gameNo}:${g.moves.length}`;
    if (S.lastResultKey === key) {
      syncResultDialogForOnline();
      return;
    }
    S.lastResultKey = key;
    const label = rematchLabel(st);
    openResult(
      outcomeTitle(g.result),
      `${describeResult(g.result)}。共 ${g.moves.length} 手。双方都点「再来一局」会交换红黑，上一局执红的人这局执黑。`,
      label,
      label === '已请求，等对方',
    );
  }

  function handleOnlineMessage(msg) {
    if (!msg || typeof msg.t !== 'string') return;
    if (msg.t === 'state') {
      // 服务端每次广播都带完整状态；客户端不拼补丁。
      S.online = msg;
      S.netConnected = true;
      S.serverOffset = msg.serverNow - Date.now();
      S.room = { code: msg.code };
      S.selected = null;
      S.targets = [];
      S.reviewPly = null;
      S.flipped = msg.you === BLACK;
      renderAll();
      showOnlineResultIfNeeded();
    } else if (msg.t === 'error') {
      toast(msg.message || '服务端说这步不行');
    }
  }

  function onlineFatal(message) {
    const client = S.roomClient;
    S.roomClient = null;
    if (client) {
      try {
        client.close();
      } catch {}
    }
    S.room = null;
    S.online = null;
    S.netConnected = false;
    S.flipped = false;
    S.selected = null;
    S.targets = [];
    S.reviewPly = null;
    S.lastResultKey = null;
    closeResultDialog();
    try {
      history.replaceState(null, '', location.pathname);
    } catch {}
    el.joinMsg.textContent = message || '进不去这个房间。';
    el.joinMsg.classList.add('is-err');
    renderAll();
  }

  function leaveRoom(quiet) {
    const client = S.roomClient;
    S.roomClient = null;
    if (client) {
      try {
        client.close();
      } catch {}
    }
    const hadRoom = !!S.room || !!S.online;
    S.room = null;
    S.online = null;
    S.netConnected = false;
    S.flipped = false;
    S.serverOffset = 0;
    S.selected = null;
    S.targets = [];
    S.reviewPly = null;
    S.lastResultKey = null;
    closeResultDialog();
    if (hadRoom) {
      try {
        history.replaceState(null, '', location.pathname);
      } catch {}
    }
    if (!quiet) {
      el.joinMsg.classList.remove('is-err');
      el.joinMsg.textContent = '已离开房间。';
      toast('已离开房间');
      renderAll();
    }
  }

  function joinOnlineRoom(code) {
    if (S.mode !== 'online') return;
    leaveRoom(true);
    S.room = { code };
    S.online = null;
    S.netConnected = false;
    S.lastResultKey = null;
    S.selected = null;
    S.targets = [];
    S.reviewPly = null;
    S.flipped = false;
    el.joinMsg.classList.remove('is-err');
    el.joinMsg.textContent = '';
    try {
      history.replaceState(null, '', `${location.pathname}?room=${encodeURIComponent(code)}`);
    } catch {}
    renderAll();
    const client = createXiangqiRoom(S.arenaBase || DEFAULT_ARENA, code, getOrCreateXiangqiToken());
    S.roomClient = client;
    client.on('message', (msg) => {
      if (S.roomClient !== client) return;
      handleOnlineMessage(msg);
    });
    client.on('fatal', (info) => {
      if (S.roomClient !== client) return;
      onlineFatal('进不去：' + (info && info.message ? info.message : '房间进不去'));
    });
    client.on('close', () => {
      if (S.roomClient !== client) return;
      if (S.netConnected) {
        S.netConnected = false;
        renderAll();
      }
    });
  }

  function readArenaBase() {
    let v = el.arenaUrl.value.trim().replace(/\/+$/, '');
    if (!v) v = DEFAULT_ARENA;
    if (!/^https?:\/\/[^\s/]+/i.test(v)) {
      el.joinMsg.textContent = '房间服务地址要以 https:// 开头。';
      el.joinMsg.classList.add('is-err');
      return null;
    }
    S.arenaBase = v;
    try {
      localStorage.setItem(ARENA_KEY, v);
    } catch {}
    return v;
  }

  async function createRoom() {
    const base = readArenaBase();
    if (!base) return;
    el.joinMsg.classList.remove('is-err');
    el.joinMsg.textContent = '正在开一间房…';
    el.createRoomBtn.disabled = true;
    try {
      const res = await fetch(`${base}/x/new`, { method: 'POST' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !data.ok || !data.code) {
        throw new Error((data && data.error) || `房间服务暂时不可用（${res.status}）`);
      }
      el.joinMsg.textContent = '';
      joinOnlineRoom(String(data.code).toUpperCase());
    } catch (err) {
      const message = err && err.name === 'TypeError' ? '连不上房间服务，请检查网络或服务地址' : err.message || String(err);
      el.joinMsg.textContent = '开房失败：' + message;
      el.joinMsg.classList.add('is-err');
    } finally {
      el.createRoomBtn.disabled = false;
    }
  }

  function joinByCode() {
    const code = el.joinCodeInput.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length < 4) {
      el.joinMsg.textContent = '输入朋友给你的房间码（六位字母数字）。';
      el.joinMsg.classList.add('is-err');
      el.joinCodeInput.focus();
      return;
    }
    const base = readArenaBase();
    if (!base) return;
    joinOnlineRoom(code);
  }

  /* ------------------------------ 模式切换 ------------------------------ */

  async function requestMode(mode) {
    if (mode === S.mode) return;
    if (S.mode === 'online' && S.online && S.online.game && !S.online.game.result && S.online.occupied && S.online.occupied.black) {
      const yes = await askConfirm({
        title: '离开这局？',
        text: '切到别的玩法会退出房间，当前对局判不了也给不了对手交代。等这局下完再走更稳妥。',
        okLabel: '离开房间',
        cancelLabel: '继续下',
      });
      if (!yes) return;
    }
    if (S.mode === 'online') leaveRoom(true);
    applyMode(mode);
  }

  function applyMode(mode) {
    S.mode = mode;
    S.selected = null;
    S.targets = [];
    S.reviewPly = null;
    S.thinkSeq++;
    S.aiThinking = false;
    S.lastResultKey = null;
    closeResultDialog();
    root.dataset.mode = mode;
    if (mode === 'online') {
      S.game = createGame();
      S.clock = newClock();
      S.flipped = false;
      renderAll();
    } else {
      startLocalGame();
    }
  }

  /* ------------------------------ 走子交互 ------------------------------ */

  function canInteract() {
    const g = activeGame();
    if (g.result || S.reviewPly !== null) return false;
    if (S.mode === 'ai') return !S.aiThinking && g.turn === S.humanSide;
    if (S.mode === 'local') return true;
    const st = S.online;
    return !!(st && S.netConnected && st.you != null && st.you === g.turn && st.occupied.red && st.occupied.black);
  }

  function onSquareClick(ev) {
    const btn = ev.target.closest && ev.target.closest('.xq-sq');
    if (!btn || !el.board.contains(btn)) return;
    const idx = Number(btn.dataset.y) * 9 + Number(btn.dataset.x);
    const g = activeGame();
    if (S.reviewPly !== null) {
      toast('正在复盘。点「回到当前」再接着下。');
      return;
    }
    if (g.result) return;
    if (S.mode === 'online' && !S.netConnected) {
      toast('连接断了，正在重连…');
      return;
    }
    if (S.mode === 'online' && !S.online) return;
    if (!canInteract()) {
      if (S.mode === 'ai' && S.aiThinking) return;
      if (S.mode === 'online' && S.online && S.online.you != null && S.online.you !== g.turn) {
        toast('还没轮到你走');
      }
      return;
    }
    if (S.selected === idx) {
      S.selected = null;
      S.targets = [];
      renderBoard();
      renderStatus();
      return;
    }
    const isTarget = S.selected !== null && S.targets.some((m) => m.to === idx);
    if (isTarget) {
      const from = S.selected;
      S.selected = null;
      S.targets = [];
      if (S.mode === 'online') {
        if (!sendOnline({ t: 'move', from, to: idx })) toast('连接断开了，正在重连…');
        renderBoard();
      } else {
        applyLocalMove(from, idx);
      }
      return;
    }
    const piece = g.board[idx];
    if (piece && sideOf(piece) === g.turn) {
      S.selected = idx;
      S.targets = generateLegalMoves(g.board, g.turn).filter((m) => m.from === idx).map((m) => ({ from: m.from, to: m.to }));
      renderBoard();
      renderStatus();
      return;
    }
    if (piece && sideOf(piece) !== g.turn) {
      toast(`现在走${sideName(g.turn)}的棋。`);
      return;
    }
    if (S.selected !== null) {
      S.selected = null;
      S.targets = [];
      renderBoard();
      renderStatus();
    }
  }
  el.board.addEventListener('click', onSquareClick);

  /* ------------------------------ 棋盘绘制 ------------------------------ */

  function renderBoard() {
    const g = activeGame();
    const reviewing = S.reviewPly !== null;
    let shown = g;
    if (reviewing) {
      try {
        shown = rebuildState(g.moves.slice(0, S.reviewPly).map((m) => ({ from: m.from, to: m.to })));
      } catch {
        shown = g;
      }
    }
    const live = canInteract();
    el.board.classList.toggle('is-live', live);

    S.flipped = S.mode === 'online' ? !!(S.online && S.online.you === BLACK) : S.mode === 'ai' && S.humanSide === BLACK;

    let selected = null;
    let targets = [];
    if (!reviewing && S.selected !== null && !g.result) {
      selected = S.selected;
      targets = generateLegalMoves(shown.board, shown.turn).filter((m) => m.from === selected);
    }
    S.targets = targets;
    const targetSet = new Set(targets.map((m) => m.to));

    const lastMove = shown.moves.length ? shown.moves[shown.moves.length - 1] : null;
    const lastSquares = lastMove ? new Set([lastMove.from, lastMove.to]) : null;

    let checkSq = -1;
    try {
      if (isInCheck(shown.board, shown.turn)) checkSq = shown.board.indexOf(makePiece(shown.turn, K));
    } catch {}

    for (const btn of squares) {
      const x = Number(btn.dataset.x);
      const y = Number(btn.dataset.y);
      const idx = y * 9 + x;
      const piece = shown.board[idx];

      const dispX = S.flipped ? 8 - x : x;
      const dispY = S.flipped ? 9 - y : y;
      btn.style.gridColumn = `${dispX + 1}`;
      btn.style.gridRow = `${dispY + 1}`;

      const classes = ['xq-sq'];
      if (piece) classes.push('has-piece');
      if (selected === idx) classes.push('is-sel');
      if (targetSet.has(idx)) classes.push(piece ? 'is-cap' : 'is-to');
      if (lastSquares && lastSquares.has(idx)) classes.push('is-last');
      if (checkSq === idx) classes.push('is-check');
      const cls = classes.join(' ');
      if (btn.className !== cls) btn.className = cls;

      const glyph = piece ? (sideOf(piece) === RED ? RED_GLYPH : BLACK_GLYPH)[piece & 7] : '';
      const sideCls = piece ? (sideOf(piece) === RED ? ' red' : ' black') : '';
      const pieceHtml = piece ? `<span class="xq-piece${sideCls}">${glyph}</span>` : '';
      if (btn.dataset.sig !== pieceHtml) {
        btn.innerHTML = pieceHtml;
        btn.dataset.sig = pieceHtml;
      }

      let label = `${x + 1} 列 ${y + 1} 行`;
      if (piece) label = `${sideOf(piece) === RED ? '红方' : '黑方'}${glyph}，${label}`;
      if (selected === idx) label += '，已选中';
      if (targetSet.has(idx)) label += piece ? '，可以吃' : '，可以走';
      if (checkSq === idx) label += '，被将军';
      btn.setAttribute('aria-label', label);
      btn.tabIndex = live && (targetSet.has(idx) || (piece && sideOf(piece) === shown.turn && !shown.result)) ? 0 : -1;
    }
  }

  /* ------------------------------ 状态与棋钟 ------------------------------ */

  function renderStatus() {
    const g = activeGame();
    const moves = g.moves;
    let checked = false;
    try {
      checked = !g.result && isInCheck(g.board, g.turn);
    } catch {}
    let turn = '';
    let sub = '';

    if (S.mode === 'online' && !S.online) {
      turn = '联机对战';
      sub = S.room ? '正在进房…' : '开一间房，或者输入朋友给的房间码。';
    } else if (S.reviewPly !== null) {
      turn = '复盘中';
      sub = `第 ${S.reviewPly} 手后的局面，共 ${moves.length} 手。点「回到当前」接着下。`;
    } else if (g.result) {
      turn = outcomeTitle(g.result);
      sub = `${describeResult(g.result)}。共 ${moves.length} 手。`;
    } else if (S.mode === 'ai') {
      const humanColor = S.humanSide === RED ? '红' : '黑';
      if (S.aiThinking) {
        turn = '电脑正在想…';
        sub = `${LEVEL_LABEL[S.level]} · 你执${humanColor}${checked ? ' · 你被将军了' : ''}`;
      } else if (g.turn === S.humanSide) {
        turn = (moves.length === 0 && S.humanSide === RED ? '红方先走，轮到你' : '轮到你走') + (checked ? ' · 将军' : '');
        sub = `你执${humanColor} · 对手 ${LEVEL_LABEL[S.level]}`;
      } else {
        turn = '电脑正在想…';
        sub = `${LEVEL_LABEL[S.level]} · 你执${humanColor}`;
      }
    } else if (S.mode === 'local') {
      turn = (moves.length === 0 ? '红方先走' : `轮到${sideName(g.turn)}`) + (checked ? ' · 将军' : '');
      sub = `同屏双人 · 第 ${Math.floor(moves.length / 2) + 1} 回合`;
    } else {
      const st = S.online;
      const you = st.you;
      const youColor = you === RED ? '红' : '黑';
      const oppSeat = you === RED ? BLACK : RED;
      const oppOnline = !!(st.online && st.online[sideKey(oppSeat)]);
      // 不管复用哪份状态，在线时都重新算一次将军。
      let onlineChecked = false;
      try {
        onlineChecked = !g.result && isInCheck(g.board, g.turn);
      } catch {}
      if (!st.occupied.red || !st.occupied.black) {
        turn = '等对手进房';
        sub = '把房间码或邀请链接发给朋友。两人到齐，红方先走。';
      } else if (!S.netConnected) {
        turn = '连接断了';
        sub = '正在重连，这局还在房间里。';
      } else if (you == null) {
        turn = `${sideName(g.turn)}走棋`;
        sub = '你还没有座位。';
      } else if (g.turn === you) {
        turn = (moves.length === 0 ? '红方先走，轮到你了' : '轮到你了') + (onlineChecked ? ' · 将军' : '');
        sub = `你执${youColor} · 第 ${Math.floor(moves.length / 2) + 1} 回合${oppOnline ? '' : ' · 对手离线，棋钟照走'}`;
      } else {
        turn = '等对方走棋' + (onlineChecked ? ' · 将军' : '');
        sub = `你执${youColor} · 对手执${oppSeat === RED ? '红' : '黑'}${oppOnline ? '' : ' · 对手离线，棋钟照走'}`;
      }
    }
    setText(el.turnLine, turn);
    setText(el.subLine, sub);
  }

  function roleFor(side) {
    if (S.mode === 'ai') return side === S.humanSide ? '你' : `电脑 · ${LEVEL_LABEL[S.level]}`;
    if (S.mode === 'local') return side === RED ? '玩家一' : '玩家二';
    const st = S.online;
    if (!st) return '—';
    if (!st.occupied[sideKey(side)]) return '空位';
    let role = st.you === side ? '你' : '对手';
    if (!st.online[sideKey(side)]) role += ' · 离线';
    return role;
  }

  function renderClocks() {
    const g = activeGame();
    const c = activeClock();
    const online = S.mode === 'online';
    const now = Date.now();
    const active =
      !g.result && (!online || (S.online && c.runningSince != null)) ? g.turn : null;
    const running = c && c.runningSince != null;

    for (const side of [RED, BLACK]) {
      const k = sideKey(side);
      let ms = c[k];
      if (online) {
        if (running && !g.result && g.turn === side) {
          ms = c[k] - Math.max(0, now + S.serverOffset - c.runningSince);
        }
      } else if (running && !g.result && g.turn === side) {
        ms = c[k] - Math.max(0, now - c.runningSince);
      }
      ms = Math.max(0, ms);
      const timeEl = side === RED ? el.timeRed : el.timeBlack;
      const clockEl = side === RED ? el.clockRed : el.clockBlack;
      const roleEl = side === RED ? el.roleRed : el.roleBlack;
      setText(timeEl, formatTime(ms));
      setText(roleEl, roleFor(side));
      clockEl.classList.toggle('is-active', active === side);
      clockEl.classList.toggle('is-low', ms < 60 * 1000 && ms > 0 && !g.result);
      const offline = online && S.online && S.online.occupied[k] && !S.online.online[k];
      clockEl.classList.toggle('is-offline', !!offline);
    }
  }

  function tick() {
    if (S.mode === 'online') {
      renderClocks();
      return;
    }
    const g = S.game;
    const c = S.clock;
    if (!g.result && c.runningSince != null) {
      const remain = c[sideKey(g.turn)] - (Date.now() - c.runningSince);
      if (remain <= 0) {
        finishLocalTimeout(g.turn);
        return;
      }
    }
    renderClocks();
  }

  /* ------------------------------ 侧栏与按钮状态 ------------------------------ */

  function renderPanels() {
    for (const tab of el.tabs) {
      const on = tab.dataset.mode === S.mode;
      tab.classList.toggle('is-on', on);
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
    }
    el.aiPanel.hidden = S.mode !== 'ai';
    el.localPanel.hidden = S.mode !== 'local';
    el.onlineJoin.hidden = !(S.mode === 'online' && !S.room);
    el.onlineRoom.hidden = !(S.mode === 'online' && !!S.room);

    for (const btn of el.levelSeg.querySelectorAll('button')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.level === S.level));
    }
    for (const btn of el.sideSeg.querySelectorAll('button')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.side === (S.humanSide === RED ? 'red' : 'black')));
    }
    setText(el.aiBadge, S.humanSide === RED ? '你执红 · 先走' : '你执黑 · 后手');
  }

  function renderActionButtons() {
    const g = activeGame();
    const online = S.mode === 'online';
    const st = S.online;
    const over = !!g.result;

    // 人机 / 同屏
    if (S.mode === 'ai') {
      el.aiUndo.disabled = S.game.moves.length === 0;
    } else if (S.mode === 'local') {
      el.localUndo.disabled = S.game.moves.length === 0;
    }

    // 联机
    if (online && st) {
      const active = S.netConnected && st.you != null;
      const started = !!(st.occupied.red && st.occupied.black);
      const pending = !!st.pending;
      el.netUndoBtn.disabled = !active || over || pending || !started || g.moves.length === 0;
      el.netDrawBtn.disabled = !active || over || pending || !started;
      el.netResignBtn.disabled = !active || over || !started;
      el.netRematchBtn.hidden = !over;
      const label = rematchLabel(st);
      el.netRematchBtn.textContent = label;
      el.netRematchBtn.disabled = !active || !over || label === '已请求，等对方';
    } else {
      el.netUndoBtn.disabled = true;
      el.netDrawBtn.disabled = true;
      el.netResignBtn.disabled = true;
      el.netRematchBtn.hidden = true;
    }

    // 棋谱
    const total = g.moves.length;
    const viewed = S.reviewPly === null ? total : S.reviewPly;
    el.prevBtn.disabled = total === 0 || viewed <= 0;
    el.nextBtn.disabled = S.reviewPly === null || viewed >= total;
    el.liveBtn.hidden = S.reviewPly === null;
    el.reviewTag.hidden = S.reviewPly === null;
    el.copyMovesBtn.disabled = total === 0;
    el.exportBtn.disabled = total === 0;
  }

  function renderOnlineText() {
    if (S.mode !== 'online') return;
    if (!S.room) {
      el.netBadge.textContent = '未连接';
      el.netBadge.classList.remove('is-on', 'is-warn');
      return;
    }
    setText(el.roomCode, S.room.code || '------');
    const st = S.online;
    let text = '';
    if (!st) {
      text = '正在连上房间…';
      el.netBadge.textContent = '连接中';
      el.netBadge.classList.remove('is-on');
      el.netBadge.classList.add('is-warn');
    } else if (!S.netConnected) {
      text = '连接断了，正在重连…';
      el.netBadge.textContent = '重连中';
      el.netBadge.classList.remove('is-on');
      el.netBadge.classList.add('is-warn');
    } else {
      el.netBadge.textContent = '已连接';
      el.netBadge.classList.add('is-on');
      el.netBadge.classList.remove('is-warn');
      const g = st.game;
      const you = st.you;
      const youColor = you === RED ? '红' : '黑';
      const opp = you === RED ? BLACK : RED;
      const oppOnline = !!(st.online && st.online[sideKey(opp)]);
      if (!st.occupied.red || !st.occupied.black) {
        text = '等对手进房。把房间码或邀请链接发给朋友。';
      } else if (g.result) {
        const rl = rematchLabel(st);
        text = `${describeResult(g.result)}。${rl === '已请求，等对方' ? '已请求再来一局，等对方同意。' : rl === '同意再来一局' ? '对方想再来一局。' : '想继续下，就点「再来一局」。'}`;
      } else if (you == null) {
        text = '这局正在下，你还没有座位。';
      } else if (!oppOnline) {
        text = `对手离线了。你执${youColor}，棋钟照走，他回来还能坐回原位。`;
      } else if (st.pending) {
        const kind = st.pending.kind === 'draw' ? '和棋' : '悔棋';
        text = st.pending.from === you ? `已向对方提出${kind}，等对方回应。` : `对方提出了${kind}，看上面的提示回应。`;
      } else {
        text = g.turn === you ? `你执${youColor}，轮到你走。` : `你执${youColor}，等对方走棋。`;
      }
    }
    setText(el.onlineMsg, text);
    renderOnlineAlert();
  }

  function span(cls, text) {
    const node = document.createElement('span');
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function alertButton(label, act, primary) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tt-btn' + (primary ? ' primary' : '');
    b.dataset.alert = act;
    b.textContent = label;
    return b;
  }

  function renderOnlineAlert() {
    const box = el.onlineAlert;
    box.textContent = '';
    const st = S.online;
    if (S.mode !== 'online' || !st || !S.netConnected) {
      box.hidden = true;
      return;
    }
    if (st.pending) {
      const kind = st.pending.kind === 'draw' ? '和棋' : '悔棋';
      if (st.pending.from === st.you) {
        box.append(span('xq-alert-text', `已向对方提出${kind}，等对方回应。`));
      } else {
        box.append(span('xq-alert-text', st.pending.kind === 'draw' ? '对方想和棋。' : '对方想悔棋。'));
        box.append(alertButton('同意', 'accept', true), alertButton('不同意', 'decline', false));
      }
      box.hidden = false;
      return;
    }
    if (st.game.result && st.you != null && st.rematch[sideKey(1 - st.you)] && !st.rematch[sideKey(st.you)]) {
      box.append(span('xq-alert-text', '对方想再来一局。'));
      box.append(alertButton('同意', 'rematch', true));
      box.hidden = false;
      return;
    }
    box.hidden = true;
  }

  /* ------------------------------ 棋谱 ------------------------------ */

  function movesText() {
    const g = activeGame();
    const head = ['象棋棋谱'];
    if (S.mode === 'online' && S.online) {
      head.push(`房间 ${S.online.code} · 第 ${S.online.gameNo || 1} 局`);
    } else if (S.mode === 'ai') {
      head.push(`人机对战 · ${LEVEL_LABEL[S.level]} · 你执${S.humanSide === RED ? '红' : '黑'}`);
    } else {
      head.push('同屏双人');
    }
    const lines = [head.join(' · '), ''];
    const body = formatMoveLines(g.moves);
    lines.push(body || '（还没有走子）');
    if (g.result) lines.push('', `结果：${describeResult(g.result)}`);
    lines.push('', '记谱：红方用中文数字，黑方用阿拉伯数字。');
    return lines.join('\n');
  }

  function renderMoves() {
    const g = activeGame();
    const moves = g.moves;
    const total = moves.length;
    const viewed = S.reviewPly === null ? total : S.reviewPly;
    const active = document.activeElement;
    const focusPly = active && active.classList && active.classList.contains('xq-move-btn') ? active.dataset.ply : null;

    el.moveList.textContent = '';
    if (!total) {
      const empty = document.createElement('p');
      empty.className = 'xq-move-empty';
      empty.textContent = S.mode === 'online' && !S.online ? '进房后，着法会记在这里。' : S.mode === 'online' && !(S.online.occupied.red && S.online.occupied.black) ? '等双方到齐，红方先走。' : '还没有走子。红先。';
      el.moveList.append(empty);
      return;
    }
    for (let i = 0; i < total; i += 2) {
      const row = document.createElement('div');
      row.className = 'xq-move-row';
      row.setAttribute('role', 'listitem');
      row.append(span('xq-move-no', String(i / 2 + 1)));
      for (let j = i; j < Math.min(i + 2, total); j++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'xq-move-btn' + (j + 1 === viewed ? ' is-now' : '');
        btn.dataset.ply = String(j + 1);
        btn.textContent = moves[j].notation;
        btn.title = `第 ${j + 1} 手${moves[j].check ? '，将军' : ''}`;
        btn.setAttribute('aria-label', `看第 ${j + 1} 手：${moves[j].notation}${j + 1 === viewed ? '（当前查看）' : ''}`);
        row.append(btn);
      }
      if (i + 1 >= total) row.append(document.createElement('span'));
      el.moveList.append(row);
    }
    const nowBtn = el.moveList.querySelector('.is-now');
    if (nowBtn) {
      const lr = el.moveList.getBoundingClientRect();
      const br = nowBtn.getBoundingClientRect();
      if (br.bottom > lr.bottom) el.moveList.scrollTop += br.bottom - lr.bottom + 6;
      else if (br.top < lr.top) el.moveList.scrollTop -= lr.top - br.top + 6;
    }
    if (focusPly) {
      const again = el.moveList.querySelector(`.xq-move-btn[data-ply="${focusPly}"]`);
      if (again) again.focus({ preventScroll: true });
    }
  }

  function setReview(ply) {
    const g = activeGame();
    const total = g.moves.length;
    const clamped = Math.max(0, Math.min(total, ply));
    S.reviewPly = clamped >= total ? null : clamped;
    S.selected = null;
    S.targets = [];
    renderBoard();
    renderStatus();
    renderMoves();
    renderActionButtons();
  }
  el.moveList.addEventListener('click', (ev) => {
    const btn = ev.target.closest && ev.target.closest('.xq-move-btn');
    if (!btn) return;
    setReview(Number(btn.dataset.ply));
  });
  el.prevBtn.addEventListener('click', () => {
    const g = activeGame();
    const viewed = S.reviewPly === null ? g.moves.length : S.reviewPly;
    setReview(viewed - 1);
  });
  el.nextBtn.addEventListener('click', () => {
    const g = activeGame();
    const viewed = S.reviewPly === null ? g.moves.length : S.reviewPly;
    setReview(viewed + 1);
  });
  el.liveBtn.addEventListener('click', () => setReview(activeGame().moves.length));
  el.copyMovesBtn.addEventListener('click', () => copyText(movesText(), '棋谱已复制'));
  el.exportBtn.addEventListener('click', () => {
    const g = activeGame();
    if (!g.moves.length) return;
    let stamp = '';
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
    const blob = new Blob([movesText() + '\n'], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `象棋棋谱-${stamp}.txt`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('棋谱已导出为 .txt');
  });

  /* ------------------------------ 渲染总入口 ------------------------------ */

  function renderAll() {
    renderPanels();
    renderBoard();
    renderStatus();
    renderClocks();
    renderActionButtons();
    renderMoves();
    renderOnlineText();
  }

  /* ------------------------------ 事件绑定 ------------------------------ */

  for (const tab of el.tabs) {
    tab.addEventListener('click', () => requestMode(tab.dataset.mode));
  }
  root.querySelector('.xq-tabs').addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft' && ev.key !== 'Home' && ev.key !== 'End') return;
    ev.preventDefault();
    const idx = el.tabs.findIndex((t) => t.dataset.mode === S.mode);
    let next = idx;
    if (ev.key === 'ArrowRight') next = (idx + 1) % el.tabs.length;
    else if (ev.key === 'ArrowLeft') next = (idx - 1 + el.tabs.length) % el.tabs.length;
    else if (ev.key === 'Home') next = 0;
    else next = el.tabs.length - 1;
    el.tabs[next].focus();
    requestMode(el.tabs[next].dataset.mode);
  });

  el.levelSeg.addEventListener('click', (ev) => {
    const btn = ev.target.closest && ev.target.closest('button[data-level]');
    if (!btn || S.mode !== 'ai') return;
    const level = btn.dataset.level;
    if (!(level in LEVEL_LABEL) || level === S.level) return;
    S.level = level;
    toast(`难度换成${LEVEL_LABEL[level]}，从电脑下一步开始生效`);
    renderAll();
  });
  el.sideSeg.addEventListener('click', async (ev) => {
    const btn = ev.target.closest && ev.target.closest('button[data-side]');
    if (!btn || S.mode !== 'ai') return;
    const side = btn.dataset.side === 'black' ? BLACK : RED;
    if (side === S.humanSide) return;
    if (S.game.moves.length > 0 && !S.game.result) {
      const yes = await askConfirm({
        title: '换边要重新开局',
        text: `换成执${side === RED ? '红' : '黑'}会重新摆一盘，当前这局不保留。`,
        okLabel: '换边重开',
      });
      if (!yes) {
        renderPanels();
        return;
      }
    }
    S.humanSide = side;
    startLocalGame();
    toast(side === RED ? '你执红先走' : '你执黑后手，电脑先走');
  });
  el.aiRestart.addEventListener('click', async () => {
    if (S.game.moves.length > 0 && !S.game.result) {
      const yes = await askConfirm({ title: '重新开局？', text: '当前这局会结束，棋谱不保留。棋钟会回到 10 分钟。', okLabel: '重新开局' });
      if (!yes) return;
    }
    startLocalGame();
  });
  el.localRestart.addEventListener('click', async () => {
    if (S.game.moves.length > 0 && !S.game.result) {
      const yes = await askConfirm({ title: '重新开局？', text: '当前这局会结束，棋谱不保留。棋钟会回到 10 分钟。', okLabel: '重新开局' });
      if (!yes) return;
    }
    startLocalGame();
  });
  el.aiUndo.addEventListener('click', undoLocal);
  el.localUndo.addEventListener('click', undoLocal);

  el.createRoomBtn.addEventListener('click', createRoom);
  el.joinRoomBtn.addEventListener('click', joinByCode);
  el.joinCodeInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      joinByCode();
    }
  });
  el.joinCodeInput.addEventListener('input', () => {
    const cleaned = el.joinCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
    if (cleaned !== el.joinCodeInput.value) el.joinCodeInput.value = cleaned;
    if (el.joinMsg.classList.contains('is-err')) {
      el.joinMsg.classList.remove('is-err');
      el.joinMsg.textContent = '';
    }
  });
  el.arenaUrl.addEventListener('change', () => {
    readArenaBase();
  });
  el.copyCodeBtn.addEventListener('click', () => {
    if (S.room) copyText(S.room.code, '房间码已复制');
  });
  el.copyLinkBtn.addEventListener('click', () => {
    if (!S.room) return;
    const link = `${location.origin}${location.pathname}?room=${encodeURIComponent(S.room.code)}`;
    copyText(link, '邀请链接已复制，发给朋友就能进这间房');
  });
  el.netUndoBtn.addEventListener('click', () => {
    if (!sendOnline({ t: 'undo-offer' })) toast('连接断开了，正在重连…');
  });
  el.netDrawBtn.addEventListener('click', () => {
    if (!sendOnline({ t: 'draw-offer' })) toast('连接断开了，正在重连…');
  });
  el.netResignBtn.addEventListener('click', async () => {
    const yes = await askConfirm({ title: '认输吗？', text: '认输后这局判对方胜，撤不回来。', okLabel: '认输', cancelLabel: '再想想' });
    if (!yes) return;
    if (!sendOnline({ t: 'resign' })) toast('连接断开了，正在重连…');
  });
  el.netRematchBtn.addEventListener('click', () => {
    const st = S.online;
    if (!st || st.you == null) return;
    if (st.rematch[sideKey(st.you)]) return;
    if (!sendOnline({ t: 'rematch' })) toast('连接断开了，正在重连…');
    el.resultDialog.close();
  });
  el.leaveRoomBtn.addEventListener('click', async () => {
    const st = S.online;
    if (st && st.game && !st.game.result && st.occupied && st.occupied.black) {
      const yes = await askConfirm({ title: '离开房间？', text: '离开后这局就散了，回来不一定还是原来的局面。', okLabel: '离开', cancelLabel: '留下' });
      if (!yes) return;
    }
    leaveRoom(false);
  });
  el.onlineAlert.addEventListener('click', (ev) => {
    const btn = ev.target.closest && ev.target.closest('button[data-alert]');
    if (!btn || !S.online || !S.roomClient) return;
    const act = btn.dataset.alert;
    const p = S.online.pending;
    if (act === 'rematch') {
      sendOnline({ t: 'rematch' });
      el.resultDialog.close();
    } else if (p) {
      if (act === 'accept') sendOnline({ t: p.kind === 'draw' ? 'draw-accept' : 'undo-accept' });
      else if (act === 'decline') sendOnline({ t: p.kind === 'draw' ? 'draw-decline' : 'undo-decline' });
    }
  });

  /* ------------------------------ 启动 ------------------------------ */

  S.mode = 'ai';
  root.dataset.mode = 'ai';
  startLocalGame();

  // 邀请链接带 ?room=CODE：直接进联机模式并进房。
  const roomParam = (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (roomParam.length >= 4) {
    S.mode = 'online';
    root.dataset.mode = 'online';
    S.game = createGame();
    S.clock = newClock();
    S.selected = null;
    S.targets = [];
    S.lastResultKey = null;
    renderAll();
    joinOnlineRoom(roomParam);
  }

  setInterval(tick, 200);
}
