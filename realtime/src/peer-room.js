/**
 * 房主直连 · 短命信令房间
 *
 * 转发 WebRTC 信令；ICE 直连失败后，也允许房主和访客用同一条 WSS 作数据回退。
 * 回退只在双方请求时启用，房主仍是唯一游戏权威；房主退出后房间会通知访客。
 *
 * 一个六位房间码对应一个 Durable Object；它自己串行处理消息，
 * 因此不需要给信令加房间锁。房主拥有创建房间时拿到的密钥，
 * 访客只有房间码，不能抢占房主席位。
 */

// 将军棋经典房间：16 个玩家席 + 16 个观战席，房主占一个连接。
// 各游戏仍由自己的权威逻辑限制入席人数；信令只负责容纳连接。
const MAX_GUESTS = 31;
const MAX_SIGNAL_BYTES = 64 * 1024;
const MAX_RELAY_BYTES = 96 * 1024;
const MAX_MESSAGE_BYTES = MAX_SIGNAL_BYTES + MAX_RELAY_BYTES + 1024;
const ROOM_TTL_MS = 3 * 60 * 60 * 1000;

function send(ws, message) {
  try {
    ws.send(JSON.stringify(message));
    return true;
  } catch {
    return false;
  }
}

function attachments(ctx) {
  return ctx.getWebSockets().map((ws) => {
    try {
      return { ws, ...(ws.deserializeAttachment() || {}) };
    } catch {
      return null;
    }
  }).filter(Boolean);
}

export class PeerSignalRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/init' && request.method === 'POST') {
      return this.init();
    }
    if (url.pathname === '/ws' && request.headers.get('Upgrade') === 'websocket') {
      return this.connect(request);
    }
    return new Response('not found', { status: 404 });
  }

  async init() {
    const existing = await this.ctx.storage.get('hostKey');
    if (existing) return Response.json({ ok: false, error: 'room_exists' }, { status: 409 });
    const hostKey = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
    await this.ctx.storage.put({ hostKey, createdAt: Date.now() });
    await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL_MS);
    return Response.json({ ok: true, hostKey });
  }

  async connect(request) {
    const url = new URL(request.url);
    const role = url.searchParams.get('role');
    if (role !== 'host' && role !== 'guest') {
      return new Response('bad role', { status: 400 });
    }
    if (role === 'host') {
      const current = attachments(this.ctx);
      const hostKey = await this.ctx.storage.get('hostKey');
      if (!hostKey || url.searchParams.get('key') !== hostKey) {
        return new Response('forbidden', { status: 403 });
      }
      if (current.some((p) => p.role === 'host')) {
        return new Response('host already online', { status: 409 });
      }
    } else if (attachments(this.ctx).filter((p) => p.role === 'guest').length >= MAX_GUESTS) {
      return new Response('room full', { status: 429 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    const attachment = {
      role,
      id: role === 'host' ? 'host' : crypto.randomUUID().slice(0, 8),
      joinedAt: Date.now(),
    };
    server.serializeAttachment(attachment);

    send(server, { t: 'welcome', role, id: attachment.id, now: Date.now(), maxGuests: MAX_GUESTS });
    if (role === 'host') {
      for (const peer of attachments(this.ctx)) {
        if (peer.role === 'guest' && peer.id !== attachment.id) {
          send(server, { t: 'peer-present', id: peer.id });
        }
      }
    } else {
      const host = attachments(this.ctx).find((p) => p.role === 'host');
      if (!host) {
        send(server, { t: 'host-offline' });
      } else {
        send(host.ws, { t: 'peer-joined', id: attachment.id });
      }
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    let msg;
    let byteLength;
    try {
      const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
      byteLength = new TextEncoder().encode(text).byteLength;
      if (byteLength > MAX_MESSAGE_BYTES) {
        send(ws, { t: 'relay-error', code: 'too-large' });
        return;
      }
      msg = JSON.parse(text);
    } catch {
      return;
    }
    const sender = ws.deserializeAttachment() || {};
    if (!sender.id) return;
    if (msg?.t === 'signal' && typeof msg.to === 'string' && msg.payload && typeof msg.payload === 'object') {
      if (byteLength > MAX_SIGNAL_BYTES) return;
      const target = attachments(this.ctx).find((p) => p.id === msg.to && p.id !== sender.id);
      if (!target) {
        send(ws, { t: 'signal-miss', to: msg.to });
        return;
      }
      // 按服务端记录的身份定向转发；不改变负载，也不广播给其他访客。
      send(target.ws, { t: 'signal', from: sender.id, payload: msg.payload });
    } else if (msg?.t === 'relay-request' && sender.role === 'guest') {
      const host = attachments(this.ctx).find((p) => p.role === 'host');
      if (!host) {
        send(ws, { t: 'relay-error', code: 'host-offline' });
      } else if (!send(host.ws, { t: 'relay-request', from: sender.id })) {
        send(ws, { t: 'relay-error', code: 'send-failed' });
      }
    } else if (msg?.t === 'relay-start' && sender.role === 'host' && typeof msg.to === 'string') {
      const target = attachments(this.ctx).find((p) => p.id === msg.to && p.role === 'guest');
      if (!target) {
        send(ws, { t: 'relay-error', code: 'peer-offline', to: msg.to });
      } else if (!send(target.ws, { t: 'relay-start', from: 'host' })) {
        send(ws, { t: 'relay-error', code: 'send-failed', to: msg.to });
      }
    } else if (msg?.t === 'relay-data' && typeof msg.payload === 'string'
      && new TextEncoder().encode(msg.payload).byteLength <= MAX_RELAY_BYTES) {
      const target = sender.role === 'host'
        ? attachments(this.ctx).find((p) => p.id === msg.to && p.role === 'guest')
        : sender.role === 'guest' && msg.to === 'host'
          ? attachments(this.ctx).find((p) => p.role === 'host')
          : null;
      if (!target) {
        send(ws, { t: 'relay-error', code: 'peer-offline', to: msg.to });
        return;
      }
      if (!send(target.ws, { t: 'relay-data', from: sender.id, payload: msg.payload })) {
        send(ws, { t: 'relay-error', code: 'send-failed', to: msg.to });
      }
    } else if (msg?.t === 'relay-data') {
      send(ws, { t: 'relay-error', code: 'too-large' });
    }
  }

  async webSocketClose(ws) {
    await this.peerGone(ws);
  }

  async webSocketError(ws) {
    await this.peerGone(ws);
  }

  peerGone(ws) {
    let peer;
    try {
      peer = ws.deserializeAttachment() || {};
    } catch {
      return;
    }
    if (!peer.id) return;
    for (const other of attachments(this.ctx)) {
      if (other.id === peer.id) continue;
      send(other.ws, peer.role === 'host'
        ? { t: 'host-left' }
        : { t: 'peer-left', id: peer.id });
    }
  }

  async alarm() {
    if (attachments(this.ctx).length) {
      await this.ctx.storage.setAlarm(Date.now() + 60 * 60 * 1000);
      return;
    }
    await this.ctx.storage.deleteAll();
  }
}
