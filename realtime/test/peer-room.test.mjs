import test from 'node:test';
import assert from 'node:assert/strict';
import { PeerSignalRoom } from '../src/peer-room.js';

// 无网络的容量回归，不创建真实账号或访问线上房间。
function roomWithGuests(count) {
  const sockets = Array.from({ length: count }, (_, i) => ({
    deserializeAttachment: () => ({ role: 'guest', id: `g${i}` }),
    send() {},
  }));
  const ctx = {
    getWebSockets: () => sockets,
    acceptWebSocket: (ws) => sockets.push(ws),
  };
  return new PeerSignalRoom(ctx, {});
}

test('signal room supports 31 guests (16 seats + 16 spectators including host)', async () => {
  const NativeResponse = globalThis.Response;
  const NativePair = globalThis.WebSocketPair;
  class Socket {
    serializeAttachment(data) { this.data = data; }
    deserializeAttachment() { return this.data; }
    send() {}
  }
  try {
    globalThis.WebSocketPair = class {
      constructor() { this[0] = new Socket(); this[1] = new Socket(); }
    };
    globalThis.Response = class {
      constructor(body, init) { this.body = body; Object.assign(this, init); }
    };
    const room = roomWithGuests(30);
    const result = await room.connect(new Request('https://test.invalid/ws?role=guest'));
    assert.equal(result.status, 101);
    assert.equal(room.ctx.getWebSockets().length, 31);
    const refused = await room.connect(new Request('https://test.invalid/ws?role=guest'));
    assert.equal(refused.status, 429);
    assert.equal(room.ctx.getWebSockets().length, 31);
  } finally {
    globalThis.Response = NativeResponse;
    if (NativePair === undefined) delete globalThis.WebSocketPair;
    else globalThis.WebSocketPair = NativePair;
  }
});

test('Worker relay is directional and forwards only between a host and its guests', async () => {
  class Socket {
    constructor(data) { this.data = data; this.messages = []; }
    serializeAttachment(data) { this.data = data; }
    deserializeAttachment() { return this.data; }
    send(raw) { this.messages.push(JSON.parse(raw)); }
  }
  const host = new Socket({ role: 'host', id: 'host' });
  const guest = new Socket({ role: 'guest', id: 'g1' });
  const otherGuest = new Socket({ role: 'guest', id: 'g2' });
  const sockets = [host, guest, otherGuest];
  const room = new PeerSignalRoom({ getWebSockets: () => sockets }, {});

  await room.webSocketMessage(guest, JSON.stringify({ t: 'relay-request' }));
  assert.deepEqual(host.messages.pop(), { t: 'relay-request', from: 'g1' });

  await room.webSocketMessage(host, JSON.stringify({ t: 'relay-start', to: 'g1' }));
  assert.deepEqual(guest.messages.pop(), { t: 'relay-start', from: 'host' });

  await room.webSocketMessage(guest, JSON.stringify({ t: 'relay-data', to: 'host', payload: '{"t":"hello"}' }));
  assert.deepEqual(host.messages.pop(), { t: 'relay-data', from: 'g1', payload: '{"t":"hello"}' });

  await room.webSocketMessage(host, JSON.stringify({ t: 'relay-data', to: 'g1', payload: '{"t":"state"}' }));
  assert.deepEqual(guest.messages.pop(), { t: 'relay-data', from: 'host', payload: '{"t":"state"}' });

  await room.webSocketMessage(guest, JSON.stringify({ t: 'relay-data', to: 'g2', payload: 'forbidden' }));
  assert.deepEqual(guest.messages.pop(), { t: 'relay-error', code: 'peer-offline', to: 'g2' });
  assert.equal(otherGuest.messages.length, 0);
});

test('Worker relay rejects oversized game payloads without forwarding them', async () => {
  class Socket {
    constructor(data) { this.data = data; this.messages = []; }
    deserializeAttachment() { return this.data; }
    send(raw) { this.messages.push(JSON.parse(raw)); }
  }
  const host = new Socket({ role: 'host', id: 'host' });
  const guest = new Socket({ role: 'guest', id: 'g1' });
  const room = new PeerSignalRoom({ getWebSockets: () => [host, guest] }, {});
  const payload = 'x'.repeat(96 * 1024 + 1);
  await room.webSocketMessage(guest, JSON.stringify({ t: 'relay-data', to: 'host', payload }));
  assert.deepEqual(guest.messages.pop(), { t: 'relay-error', code: 'too-large' });
  assert.equal(host.messages.length, 0);
});
