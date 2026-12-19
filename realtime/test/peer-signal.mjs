/**
 * 信令房间自检：node test/peer-signal.mjs [http://127.0.0.1:8788]
 * 不启动浏览器、不建立 WebRTC，只验证 Worker 的建房、鉴权与定向转发。
 */
import assert from 'node:assert/strict';
import WebSocket from 'ws';

const HTTP = (process.argv[2] || 'http://127.0.0.1:8788').replace(/\/$/, '');
const WS = HTTP.replace(/^http/, 'ws');
const ORIGIN = 'http://127.0.0.1:5180';

function roomUrl(code, query) {
  return `${WS}/peer/room/${code}/ws?${new URLSearchParams(query)}`;
}

/** 极简 WebSocket 收件箱：按断言顺序取消息，不丢先到的 early 消息。 */
class Inbox {
  constructor(url) {
    this.url = url;
    this.queue = [];
    this.waiters = [];
    this.ws = new WebSocket(url, { headers: { Origin: ORIGIN } });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      const waiter = this.waiters.shift();
      if (waiter) waiter.resolve(msg);
      else this.queue.push(msg);
    });
    this.closed = new Promise((resolve) => {
      this.ws.addEventListener('close', (event) => resolve({ code: event.code }));
      this.ws.addEventListener('error', () => resolve({ error: true }));
    });
  }

  next(type, timeout = 4000) {
    const consume = (messages) => {
      const at = messages.findIndex((m) => !type || m.t === type);
      if (at < 0) return null;
      return messages.splice(at, 1)[0];
    };
    const early = consume(this.queue);
    if (early) return Promise.resolve(early);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const at = this.waiters.findIndex((w) => w.resolve === waiter.resolve);
        if (at >= 0) this.waiters.splice(at, 1);
        reject(new Error(`等待 ${type || '消息'} 超时：${this.url}`));
      }, timeout);
      const waiter = {
        resolve: (msg) => {
          if (type && msg.t !== type) {
            this.queue.push(msg);
            this.waiters.unshift(waiter);
            return;
          }
          clearTimeout(timer);
          resolve(msg);
        },
        reject,
      };
      this.waiters.push(waiter);
    });
  }

  send(msg) {
    this.ws.send(JSON.stringify(msg));
  }

  close() {
    try { this.ws.close(); } catch {}
  }
}

async function refused(url) {
  const box = new Inbox(url);
  const outcome = await Promise.race([
    box.closed.then((event) => Boolean(event.error) || event.code !== 1000),
    box.next('welcome').then(() => false),
    new Promise((_, reject) => setTimeout(() => reject(new Error('连接既未拒绝也未放行')), 4000)),
  ]);
  box.close();
  assert.equal(outcome, true, '无密钥或重复房主应被拒绝');
}

async function main() {
  const health = await fetch(`${HTTP}/peer/health`).then((r) => r.json());
  assert.equal(health.service, 'yuandian-peer');

  const created = await fetch(`${HTTP}/peer/new`, {
    method: 'POST',
    headers: { Origin: ORIGIN },
  }).then((r) => r.json());
  assert.equal(created.ok, true);
  assert.match(created.code, /^[2-9A-HJ-NP-Z]{6}$/);
  assert.ok(created.hostKey?.length >= 32);
  console.log('建房、健康检查通过', created.code);

  const host = new Inbox(roomUrl(created.code, { role: 'host', key: created.hostKey }));
  const welcomeHost = await host.next('welcome');
  assert.equal(welcomeHost.role, 'host');

  await refused(roomUrl(created.code, { role: 'host', key: 'wrong' }));
  await refused(roomUrl(created.code, { role: 'host', key: created.hostKey }));
  console.log('错误密钥、重复房主均被拒绝');

  const guest = new Inbox(roomUrl(created.code, { role: 'guest' }));
  const welcomeGuest = await guest.next('welcome');
  assert.equal(welcomeGuest.role, 'guest');
  assert.ok(welcomeGuest.id);
  const joined = await host.next('peer-joined');
  assert.equal(joined.id, welcomeGuest.id);

  const offer = { kind: 'offer', sdp: 'v=0-test-offer' };
  host.send({ t: 'signal', to: welcomeGuest.id, payload: offer });
  const gotOffer = await guest.next('signal');
  assert.equal(gotOffer.from, 'host');
  assert.deepEqual(gotOffer.payload, offer);

  const answer = { kind: 'answer', sdp: 'v=0-test-answer' };
  guest.send({ t: 'signal', to: 'host', payload: answer });
  const gotAnswer = await host.next('signal');
  assert.equal(gotAnswer.from, welcomeGuest.id);
  assert.deepEqual(gotAnswer.payload, answer);

  guest.send({ t: 'signal', to: 'not-a-peer', payload: answer });
  const miss = await guest.next('signal-miss');
  assert.equal(miss.to, 'not-a-peer');
  console.log('offer / answer 定向转发通过，陌生目标不扩散');

  const second = new Inbox(roomUrl(created.code, { role: 'guest' }));
  const welcomeSecond = await second.next('welcome');
  assert.equal((await host.next('peer-joined')).id, welcomeSecond.id);
  second.close();
  assert.equal((await host.next('peer-left')).id, welcomeSecond.id);
  console.log('第二名访客加入/退出通知通过');

  host.close();
  assert.equal((await guest.next('host-left')).t, 'host-left');
  guest.close();
  console.log('房主退出通知通过');
}

main().then(() => {
  console.log('全部信令检查通过');
}).catch((error) => {
  console.error(error);
  process.exit(1);
});
