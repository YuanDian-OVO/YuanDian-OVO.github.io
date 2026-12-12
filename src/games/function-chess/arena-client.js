/**
 * 函数棋 · 对战客户端
 *
 * 一层薄薄的 WebSocket 包装：连房间、收发消息、断线自动重连。
 * 不做任何游戏逻辑——棋盘怎么画、输入怎么拼，都留给页面。
 *
 * 重连这一段是必须的：手机切个后台、Wi-Fi 抖一下，
 * 原生 WebSocket 就死了，但没有 onclose 事件的场景很多，
 * 所以除了 onclose，心跳超时也会触发重连。
 */

const HEARTBEAT_MS = 20000;
const PONG_TIMEOUT_MS = 8000;

/**
 * @param {string} baseUrl  例如 https://yuandian-arena.xxx.workers.dev
 * @param {string} code     房间码
 * @returns {object} 一个可订阅的会话对象
 */
export function createRoom(baseUrl, code) {
  const wsBase = baseUrl.replace(/^http/, 'ws').replace(/\/+$/, '');
  const url = `${wsBase}/room/${encodeURIComponent(code.toUpperCase())}`;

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
        console.error('[arena] listener error', e);
      }
    }
  }

  function startHeartbeat() {
    stopHeartbeat();
    heartbeat = setInterval(() => {
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      try {
        ws.send(JSON.stringify({ t: 'ping' }));
      } catch {}
      // 发了 ping 一段时间没回 pong，就当成假死，主动断掉重连
      clearTimeout(pongTimer);
      pongTimer = setTimeout(() => {
        try {
          ws.close();
        } catch {}
      }, PONG_TIMEOUT_MS);
    }, HEARTBEAT_MS);
  }

  function stopHeartbeat() {
    clearInterval(heartbeat);
    clearTimeout(pongTimer);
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
      // 指数退避，最多 8 秒。房间空着的时候服务端会清房间，
      // 重连失败是正常的，让页面自己处理。
      retry = Math.min(retry + 1, 4);
      const wait = Math.min(800 * 2 ** (retry - 1), 8000);
      setTimeout(open, wait);
    });

    ws.addEventListener('error', () => emit('error', {}));
  }

  open();

  return {
    get readyState() {
      return ws ? ws.readyState : WebSocket.CONNECTING;
    },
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
        ws.close();
      } catch {}
    },
  };
}

/** 建房：向服务端要一个新房间码 */
export async function createRoomCode(baseUrl) {
  const url = baseUrl.replace(/\/+$/, '') + '/new';
  const res = await fetch(url, { method: 'POST' });
  if (!res.ok) throw new Error(`建房失败（HTTP ${res.status}）`);
  const data = await res.json();
  if (!data.code) throw new Error('服务端没给房间码');
  return String(data.code).toUpperCase();
}

/** 健康检查：填地址的时候顺手探一下通不通 */
export async function pingServer(baseUrl, ms = 4000) {
  const url = baseUrl.replace(/\/+$/, '') + '/health';
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    return { ok: !!data.ok, protocol: data.protocol, data };
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? '超时' : e.message };
  } finally {
    clearTimeout(t);
  }
}
