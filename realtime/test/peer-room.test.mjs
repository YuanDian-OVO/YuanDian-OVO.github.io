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
