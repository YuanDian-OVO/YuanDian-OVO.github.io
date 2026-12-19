/**
 * 真浏览器验收：两位玩家、两个独立的 Edge 进程，经由生产信令后建立 WebRTC 直连。
 * 用法：node realtime/test/peer-webrtc-browser.mjs
 * 依赖：Windows 上的 Microsoft Edge。服务默认走线上试验页，可用 PEER_LAB_URL 覆盖。
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const LAB_URL = process.env.PEER_LAB_URL || 'https://arena.mathgeo.dpdns.org/peer/lab';
const SHOTS = path.join(HERE, 'shots');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, { timeout = 30000, interval = 180, label = 'condition' } = {}) {
  const started = Date.now();
  let last;
  for (;;) {
    try { const value = await fn(); if (value) return value; } catch (error) { last = error; }
    if (Date.now() - started > timeout) throw new Error('等待超时：' + label + (last ? ' (' + last.message + ')' : ''));
    await sleep(interval);
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

class CDP {
  constructor(wsUrl, name) {
    this.name = name;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.ws = new WebSocket(wsUrl);
    this.ready = new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error(name + ' CDP WebSocket 失败'));
    });
    this.ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method) {
        if (msg.method === 'Runtime.exceptionThrown') this.events.push('EXCEPTION ' + (msg.params.exceptionDetails.text || ''));
        if (msg.method === 'Log.entryAdded' && ['error', 'warning'].includes(msg.params.entry.level)) this.events.push(msg.params.entry.level.toUpperCase() + ' ' + msg.params.entry.text);
      }
    };
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('CDP 超时：' + method)); }
      }, 30000);
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('页面脚本异常：' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
  close() { try { this.ws.close(); } catch {} }
}

const children = [];
const profiles = [];
const browsers = [];

async function launchBrowser(name, width = 1440, height = 1100) {
  const port = await freePort();
  const profile = await fsp.mkdtemp(path.join(os.tmpdir(), 'yuandian-peer-e2e-' + name + '-'));
  profiles.push(profile);
  const child = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required',
    `--window-size=${width},${height}`, `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`, 'about:blank',
  ], { stdio: 'ignore' });
  children.push(child);
  const target = await waitFor(async () => {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`);
    const list = await res.json();
    return list.find((t) => t.type === 'page');
  }, { label: name + ' Edge DevTools' });
  const cdp = new CDP(target.webSocketDebuggerUrl, name);
  await cdp.ready;
  const browser = { name, child, cdp };
  browsers.push(browser);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  return browser;
}

async function navigate(browser, url) {
  const { cdp } = browser;
  await cdp.send('Page.navigate', { url });
  await waitFor(async () => (await cdp.eval('document.readyState')) === 'complete', { label: browser.name + ' load' });
  await waitFor(async () => (await cdp.eval('typeof window.__peerLab === "object"')), { label: browser.name + ' lab init' });
}

async function screenshot(browser, file) {
  const { cdp } = browser;
  const metrics = await cdp.send('Page.getLayoutMetrics');
  const size = metrics.cssContentSize;
  const result = await cdp.send('Page.captureScreenshot', {
    format: 'png', fromSurface: true, captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: Math.ceil(size.width), height: Math.ceil(size.height), scale: 1 },
  });
  await fsp.writeFile(file, Buffer.from(result.data, 'base64'));
  return { width: size.width, height: size.height, bytes: (await fsp.stat(file)).size };
}

const LAYOUT_AUDIT = `(() => {
  const vw = document.documentElement.clientWidth;
  const overflowing = [], clipped = [];
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const name = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).join('.') : '');
    if (r.right > vw + 1 || r.left < -1) overflowing.push({ element: name, left: Math.round(r.left), right: Math.round(r.right) });
    if (el.scrollWidth > el.clientWidth + 2 && !['INPUT', 'TEXTAREA', 'PRE'].includes(el.tagName)) clipped.push({ element: name, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth });
  }
  return {
    viewport: vw, documentScrollWidth: document.documentElement.scrollWidth,
    horizontalOverflow: document.documentElement.scrollWidth > vw + 1,
    overflowing: overflowing.slice(0, 12), clipped: clipped.slice(0, 12),
    roomCodeVisible: Boolean(document.getElementById('roomCode')?.getBoundingClientRect().width),
  };
})()`;

function cleanup() {
  for (const browser of browsers) browser.cdp.close();
  for (const child of children) {
    try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 6000 }); } catch {}
  }
}

const report = { ok: false, url: LAB_URL, startedAt: new Date().toISOString(), checks: {}, snapshots: [], screenshots: {}, browserEvents: {} };
try {
  await fsp.mkdir(SHOTS, { recursive: true });
  const host = await launchBrowser('host');
  await navigate(host, LAB_URL);
  const hostIdle = await host.cdp.eval('window.__peerLab.snapshot()');
  if (hostIdle.role !== 'host') throw new Error('无邀请参数时应为房主模式');

  await host.cdp.eval('document.getElementById("createBtn").click()');
  const created = await waitFor(async () => {
    const s = await host.cdp.eval('window.__peerLab.snapshot()');
    return s.wsOpen && s.code ? s : null;
  }, { label: '房主创建并连接信令室' });
  report.room = created.code;
  const invite = await host.cdp.eval('document.getElementById("inviteLink").value');
  if (!invite.includes('?room=' + created.code)) throw new Error('邀请链接未包含房间码');
  report.invite = invite;
  await sleep(500);
  await screenshot(host, path.join(SHOTS, 'peer-host-waiting.png'));

  const guest = await launchBrowser('guest');
  await navigate(guest, invite);
  const guestIdle = await guest.cdp.eval('window.__peerLab.snapshot()');
  if (guestIdle.role !== 'guest') throw new Error('邀请链接应进入访客模式');
  await guest.cdp.eval('document.getElementById("joinBtn").click()');

  const linked = await waitFor(async () => {
    const [h, g] = await Promise.all([host.cdp.eval('window.__peerLab.snapshot()'), guest.cdp.eval('window.__peerLab.snapshot()')]);
    const peer = h.host.peers.find((p) => p.id && p.state === 'connected' && p.dc === 'open');
    return peer && g.guest.dc === 'open' && g.guest.pc === 'connected' ? { h, g } : null;
  }, { timeout: 40000, interval: 300, label: '两端 WebRTC DataChannel 打开' });
  report.checks.initialLink = linked.g.guest.route;

  // 真实稳定窗口：至少收 55 帧（约 11 秒），再核对节拍、延迟、载荷和丢失。
  await waitFor(async () => {
    const g = await guest.cdp.eval('window.__peerLab.snapshot()');
    return g.guest.count >= 55 && g.guest.rtt != null ? g : null;
  }, { timeout: 25000, interval: 400, label: '访客累计接收 55 帧并有 RTT' });

  for (let i = 0; i < 4; i++) {
    const [h, g] = await Promise.all([host.cdp.eval('window.__peerLab.snapshot()'), guest.cdp.eval('window.__peerLab.snapshot()')]);
    report.snapshots.push({ at: new Date().toISOString(), host: h, guest: g });
    if (i < 3) await sleep(1100);
  }
  const finalHost = await host.cdp.eval('window.__peerLab.snapshot()');
  const finalGuest = await guest.cdp.eval('window.__peerLab.snapshot()');
  const peer = finalHost.host.peers.find((p) => p.state === 'connected');
  report.checks.hostSawPeer = Boolean(peer);
  report.checks.guestConnected = finalGuest.guest.dc === 'open' && finalGuest.guest.pc === 'connected';
  report.checks.continuous50Frames = finalGuest.guest.count >= 50;
  report.checks.noLoss = finalGuest.guest.lost === 0;
  report.checks.hasRtt = Number.isFinite(finalGuest.guest.rtt) && finalGuest.guest.rtt >= 0;
  report.checks.payloadOver3KB = finalGuest.guest.bytes / finalGuest.guest.pulses > 3000;
  report.checks.realPulseRate = Number(finalGuest.text.rate) >= 4 && Number(finalGuest.text.rate) <= 6;
  report.checks.routeReported = /P2P/.test(finalGuest.text.route) && Boolean(finalGuest.guest.route);
  report.checks.hostBroadcast = finalHost.host.pulses >= 50 && finalHost.host.peers.some((p) => p.dc === 'open');
  report.checks.hostRoute = Boolean(peer?.route?.local);
  report.checks.hostMeasuredRtt = Number.isFinite(peer?.rtt) && peer.rtt >= 0;
  report.checks.hostMeasuredJitter = Number.isFinite(peer?.jitter);
  report.checks.hostUiSeesPeer = await host.cdp.eval('document.getElementById("peersEmpty").hidden && document.querySelectorAll("#peersList .peer").length === 1');
  report.checks.noBrowserErrors = [...host.cdp.events, ...guest.cdp.events].length === 0;
  report.checks.healthyDirectLink = Object.values(report.checks).every(Boolean);
  report.final = { host: finalHost, guest: finalGuest, hostLog: await host.cdp.eval('window.__peerLab.logTail()'), guestLog: await guest.cdp.eval('window.__peerLab.logTail()') };
  report.browserEvents = { host: host.cdp.events, guest: guest.cdp.events };

  // 桌面端实际会遇到的宽度：从常见 1080p 到窄屏分栏阈值，检查横向溢出与裁字。
  report.layout = [];
  for (const width of [1920, 1440, 1366, 1280, 1120, 1024, 900, 800, 640]) {
    for (const browser of [host, guest]) {
      await browser.cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false });
      await sleep(180);
      report.layout.push({ browser: browser.name, ...(await browser.cdp.eval(LAYOUT_AUDIT)) });
    }
  }
  report.checks.noHorizontalOverflow = report.layout.every((item) => !item.horizontalOverflow && item.overflowing.length === 0);
  report.checks.noClippedText = report.layout.every((item) => item.clipped.length === 0);
  report.checks.responsiveLayoutClean = report.checks.noHorizontalOverflow && report.checks.noClippedText;
  await host.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
  await guest.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
  await sleep(200);

  await sleep(120);
  report.screenshots.host = await screenshot(host, path.join(SHOTS, 'peer-host-connected.png'));
  report.screenshots.guest = await screenshot(guest, path.join(SHOTS, 'peer-guest-connected.png'));
  report.ok = report.checks.healthyDirectLink && report.checks.responsiveLayoutClean;
  report.finishedAt = new Date().toISOString();
  await fsp.writeFile(path.join(SHOTS, 'peer-webrtc-report.json'), JSON.stringify(report, null, 2));

  console.log(JSON.stringify({
    ok: report.ok, room: report.room, checks: report.checks,
    host: { pulses: finalHost.host.pulses, payloadBytes: finalHost.host.payloadBytes, peer: finalHost.host.peers[0] },
    guest: { rttMs: finalGuest.guest.rtt, rate: finalGuest.text.rate, payload: finalGuest.text.payload, jitterMs: finalGuest.guest.jitter, lost: finalGuest.guest.lost, count: finalGuest.guest.count, route: finalGuest.text.route, bytes: finalGuest.guest.bytes },
    screenshots: report.screenshots,
  }, null, 2));
  if (!report.ok) process.exitCode = 1;
} catch (error) {
  report.error = error.stack || error.message;
  report.ok = false;
  report.browserEvents = Object.fromEntries(browsers.map((b) => [b.name, b.cdp.events]));
  try { await fsp.mkdir(SHOTS, { recursive: true }); await fsp.writeFile(path.join(SHOTS, 'peer-webrtc-report.json'), JSON.stringify(report, null, 2)); } catch {}
  console.error(error.stack || error);
  process.exitCode = 1;
} finally {
  cleanup();
  await sleep(350);
  for (const dir of profiles) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
}
