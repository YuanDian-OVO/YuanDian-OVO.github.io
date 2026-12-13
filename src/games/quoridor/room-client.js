/**
 * 步步为营 · 联机客户端
 *
 * 复用穿格 arena-client 的思路，但地址走 /q/ 前缀，
 * 而且进房要带一个本地生成的 token，刷新后能坐回原位。
 * 只负责收发消息，不做任何游戏判定。
 */

const HEARTBEAT_MS = 20000;
const PONG_TIMEOUT_MS = 8000;

export function createQuoridorRoom(baseUrl, code, token) {
  const wsBase = baseUrl.replace(/^http/, 'ws').replace(/\/+$/, '');
  const url = `${wsBase}/q/room/${encodeURIComponent(code.toUpperCase())}?t=${encodeURIComponent(token)}`;

  const listeners = { message: [], open: [], close: [], error: [] };
  let ws = null;
  let closedByUs = false;
  let retry = 0;
  let heartbeat = 0;
  let pongTimer = 0;

  function emit(type, payload) {
    for (const fn of listeners[type]) {
      try {
        fn(payload);
      } catch (e) {
        console.error('[quoridor room] listener error', e);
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
          ws.close();
        } catch {}
      }, PONG_TIMEOUT_MS);
    }, HEARTBEAT_MS);
  }

  function open() {
    if (closedByUs) return;
    emit('open', { attempt: retry });
    ws = new WebSocket(url);

    ws.addEventListener('open', () => {
      retry = 0;
      startHeartbeat();
    });

    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.t === 'pong' || msg.t === 'welcome' || msg.t === 'state') {
        clearTimeout(pongTimer);
      }
      emit('message', msg);
    });

    ws.addEventListener('close', () => {
      stopHeartbeat();
      emit('close', { willRetry: !closedByUs });
      if (closedByUs) return;
      retry = Math.min(retry + 1, 4);
      setTimeout(open, Math.min(800 * 2 ** (retry - 1), 8000));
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
      try {
        ws?.close();
      } catch {}
    },
  };
}

/** 本地生成一个稳定的座位 token，刷新后还能回来 */
export function getOrCreateToken() {
  try {
    const old = localStorage.getItem('yd-qd-token');
    if (old) return old;
    const t = 't_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    localStorage.setItem('yd-qd-token', t);
    return t;
  } catch {
    return 't_' + Math.random().toString(36).slice(2, 10);
  }
}
