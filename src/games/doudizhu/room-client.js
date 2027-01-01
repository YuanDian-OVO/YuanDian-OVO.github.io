/**
 * 斗地主 · 联机客户端
 *
 * 只负责收发消息，不判定任何东西：谁先叫牌、能不能压、什么时候算赢都由服务端说了算。
 * 座位靠本地 token 认：刷新、断线重连还能坐回原位。
 * 服务器关掉/房间满员/房间不存在时发出 'fatal' 事件并停止重连，其余断线按指数退避重连。
 */

const HEARTBEAT_MS = 20000;
const PONG_TIMEOUT_MS = 8000;
const TOKEN_KEY = 'yd-doudizhu-token';

export function getOrCreateDoudizhuToken() {
  try {
    const old = localStorage.getItem(TOKEN_KEY);
    if (old) return old;
  } catch {}
  const token =
    'd' +
    Math.random().toString(36).slice(2, 12) +
    Math.random().toString(36).slice(2, 10) +
    Date.now().toString(36);
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {}
  return token;
}

export function createDoudizhuRoom(baseUrl, code, token) {
  const httpBase = baseUrl.replace(/\/+$/, '');
  const wsBase = httpBase.replace(/^http/, 'ws');
  const ROOM = encodeURIComponent(code.toUpperCase());
  const url = `${wsBase}/d/room/${ROOM}?t=${encodeURIComponent(token)}`;

  const listeners = { message: [], open: [], close: [], error: [], fatal: [] };
  let ws = null;
  let closedByUs = false;
  let fatalSent = false;
  let retry = 0;
  let heartbeat = 0;
  let pongTimer = 0;
  let retryTimer = 0;

  function emit(type, payload) {
    for (const fn of listeners[type]) {
      try {
        fn(payload);
      } catch (e) {
        console.error('[doudizhu room] listener error', e);
      }
    }
  }

  function stopHeartbeat() {
    clearInterval(heartbeat);
    clearTimeout(pongTimer);
  }

  function startHeartbeat() {
    stopHeartbeat();
    heartbeat = setInterval(() => {
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      try {
        ws.send(JSON.stringify({ t: 'ping' }));
      } catch {}
      clearTimeout(pongTimer);
      pongTimer = setTimeout(() => {
        try {
          ws?.close();
        } catch {}
      }, PONG_TIMEOUT_MS);
    }, HEARTBEAT_MS);
  }

  function fatal(message) {
    if (fatalSent) return;
    fatalSent = true;
    closedByUs = true;
    stopHeartbeat();
    clearTimeout(retryTimer);
    emit('fatal', { message });
  }

  /** 连不上时问一下 HTTP 状态：房间不存在 / 坐满了 / 正在打牌就不要再重连。 */
  async function diagnose() {
    try {
      const res = await fetch(`${httpBase}/d/room/${ROOM}?t=${encodeURIComponent(token)}`, {
        cache: 'no-store',
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined,
      });
      if (res.status === 404) {
        fatal('房间不存在，或者已经过期了');
        return true;
      }
      const data = await res.json().catch(() => null);
      if (data && data.canEnter === false) {
        fatal(data.active ? '牌局进行中，等这一局打完再来' : '这个房间已经坐满三个人了');
        return true;
      }
    } catch {}
    return false;
  }

  function scheduleRetry() {
    retry = Math.min(retry + 1, 4);
    clearTimeout(retryTimer);
    retryTimer = setTimeout(open, Math.min(800 * 2 ** (retry - 1), 8000));
  }

  function open() {
    if (closedByUs) return;
    emit('open', { attempt: retry });
    ws = new WebSocket(url);

    ws.addEventListener('open', () => {
      retry = 0;
      emit('open', { attempt: 0 });
      startHeartbeat();
    });

    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.t === 'pong' || msg.t === 'welcome' || msg.t === 'state') clearTimeout(pongTimer);
      emit('message', msg);
    });

    ws.addEventListener('close', () => {
      stopHeartbeat();
      if (closedByUs) return;
      emit('close', { willRetry: true });
      diagnose().then((stop) => {
        if (!stop && !closedByUs) scheduleRetry();
      });
    });

    ws.addEventListener('error', () => emit('error', {}));
  }

  open();

  return {
    on(type, fn) {
      if (listeners[type]) listeners[type].push(fn);
      return this;
    },
    send(obj) {
      if (!ws || ws.readyState !== WebSocket.OPEN) return false;
      try {
        ws.send(JSON.stringify(obj));
        return true;
      } catch {
        return false;
      }
    },
    close() {
      closedByUs = true;
      stopHeartbeat();
      clearTimeout(retryTimer);
      try {
        ws?.close();
      } catch {}
    },
  };
}
