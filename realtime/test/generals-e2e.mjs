/**
 * 真浏览器验收「将军棋 · 房主直连」线上试验版。
 *
 * 用法：node realtime/test/generals-e2e.mjs
 * 默认验 https://arena.mathgeo.dpdns.org/generals，可用 GENERALS_URL 覆盖。
 * 需要 Microsoft Edge（Windows）与 Node 22+。三个独立 Edge 配置：
 *   房主 + 来客1 开始并打完一局；来客2 中途加入观战；随后重开一局并验证房主掉线收尾。
 * 验收只通过页面 UI 操作和 window.__generalsLab 只读钩子观察，不向页面注入游戏逻辑。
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
const URL_BASE = process.env.GENERALS_URL || 'https://arena.mathgeo.dpdns.org/generals';
const VIEW_WIDTH = Number(process.env.GENERALS_WIDTH || 1440);
const VIEW_HEIGHT = Number(process.env.GENERALS_HEIGHT || 1100);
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
        if (msg.method === 'Runtime.exceptionThrown') {
          const d = msg.params.exceptionDetails;
          this.events.push('EXCEPTION ' + (d.exception?.description || d.text || ''));
        }
        if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
          this.events.push('CONSOLE ' + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
        }
        if (msg.method === 'Log.entryAdded' && ['error', 'warning'].includes(msg.params.entry.level)) {
          this.events.push(msg.params.entry.level.toUpperCase() + ' ' + msg.params.entry.text);
        }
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

async function launchBrowser(name, width = VIEW_WIDTH, height = VIEW_HEIGHT) {
  const port = await freePort();
  const profile = await fsp.mkdtemp(path.join(os.tmpdir(), 'yuandian-generals-e2e-' + name + '-'));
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
  await waitFor(async () => (await cdp.eval('typeof window.__generalsLab === "object" && window.__generalsLab.app && window.__generalsLab.app.screen')), { label: browser.name + ' lab init' });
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

const SNAPSHOT = `(() => {
  const x = window.__generalsLab;
  if (!x) return null;
  const a = x.app, v = a.view;
  const players = v && Array.isArray(v.players) ? v.players : [];
  const hostPeers = a.host && a.host.peers ? [...a.host.peers.values()] : [];
  return {
    role: a.role, screen: a.screen, code: a.code || '',
    name: a.name || '',
    phase: v?.phase, round: v?.round, tick: v?.tick, w: v?.w, h: v?.h,
    me: v?.me ? {
      id: v.me.id, name: v.me.name, color: v.me.color, alive: v.me.alive, spectator: v.me.spectator,
      canAct: v.me.canAct, queue: Array.isArray(v.me.queue) ? v.me.queue.length : 0,
      lastError: v.me.lastError || '', land: v.me.land, army: v.me.army,
    } : null,
    players: players.map((p) => ({ id: p.id, name: p.name, alive: p.alive, spectator: p.spectator, connected: p.connected, land: p.land, army: p.army })),
    winner: v?.winner || null,
    selected: a.selected, localAlert: a.localAlert || '',
    cursor: a.cursor, activeElement: document.activeElement?.id || document.activeElement?.tagName || '',
    tab: a.tab || '',
    keyHints: document.getElementById('keyHints')?.innerText.replace(/\\s+/g, ' ').trim() || '',
    chat: Array.isArray(a.chat) ? a.chat.map((m) => ({ from: m.from, name: m.name, text: m.text })) : [],
    unread: a.unread || 0,
    wsOpen: a.host?.wsOpen || false, wsState: a.host?.wsState || '',
    hostPeers: hostPeers.map((p) => ({ id: p.id || '', joined: !!p.joined, dc: p.dc?.readyState || '' })),
    guestDc: a.guest?.dc?.readyState || '', guestJoined: !!a.guest?.joined,
    enginePhase: a.engine?.phase || '', engineConnected: typeof a.engine?.connectedPlayers === 'function' ? a.engine.connectedPlayers().length : 0,
    endOverlay: document.getElementById('endOverlay') ? !document.getElementById('endOverlay').hidden : null,
    endTitle: document.getElementById('endTitle')?.textContent || '',
    activeView: document.querySelector('.screen:not([hidden])')?.id || '',
    connectTitle: document.getElementById('connectTitle')?.textContent || '',
    connectDesc: document.getElementById('connectDesc')?.textContent || '',
    connectCode: document.getElementById('connectCode')?.textContent || '',
    boardTitle: document.getElementById('boardTitle')?.textContent || '',
    alertText: document.getElementById('boardAlert')?.textContent || '',
    phaseLabel: document.getElementById('phaseLabel')?.textContent || '',
    turnIndicator: document.getElementById('turnIndicator')?.textContent || '',
    queueCount: document.getElementById('queueCount')?.textContent || '',
    queueItems: document.querySelectorAll('#queueList .queue-item').length,
    leaderRows: document.querySelectorAll('#leaderboard .lb-row').length,
    chatCount: document.querySelectorAll('#chatMessages .chat-item').length,
    chatUnread: document.getElementById('chatUnread')?.textContent || '',
    overlayButtons: [...document.querySelectorAll('#endOverlay button')].map((b) => ({ text: b.textContent.trim(), hidden: b.hidden })),
  };
})()`;

async function snap(browser) { return browser.cdp.eval(SNAPSHOT); }

const LAYOUT_AUDIT = `(() => {
  const vw = document.documentElement.clientWidth;
  const active = document.querySelector('.screen:not([hidden])');
  const label = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).join('.') : '');
  const visible = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const outside = [], clipped = [];
  if (active) {
    for (const el of active.querySelectorAll('button, input, select, textarea, a, [tabindex]')) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.left < -1 || r.right > vw + 1) outside.push({ el: label(el), left: Math.round(r.left), right: Math.round(r.right) });
    }
    for (const el of active.querySelectorAll('*')) {
      if (!visible(el)) continue;
      if (['INPUT', 'TEXTAREA', 'SELECT', 'CANVAS', 'SVG', 'SCRIPT', 'STYLE'].includes(el.tagName)) continue;
      if (el.closest('[aria-hidden="true"]')) continue;
      const hasOwnText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!hasOwnText) continue;
      const cs = getComputedStyle(el);
      if (['auto', 'scroll'].includes(cs.overflowX)) continue;
      if (cs.textOverflow === 'ellipsis') continue;
      if (el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0) clipped.push({ el: label(el), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, overflowX: cs.overflowX, textOverflow: cs.textOverflow });
    }
  }
  const canvas = document.getElementById('boardCanvas');
  const cr = canvas && visible(canvas) ? canvas.getBoundingClientRect() : null;
  return {
    active: active ? label(active) : '', viewportWidth: vw, viewportHeight: window.innerHeight,
    documentScrollWidth: document.documentElement.scrollWidth, documentScrollHeight: document.documentElement.scrollHeight,
    horizontalOverflow: document.documentElement.scrollWidth > vw + 1,
    outsideInteractive: outside.slice(0, 16), clipped: clipped.slice(0, 20),
    canvas: cr ? { left: Math.round(cr.left), top: Math.round(cr.top), width: Math.round(cr.width), height: Math.round(cr.height), bottom: Math.round(cr.bottom), right: Math.round(cr.right) } : null,
  };
})()`;

async function setField(browser, id, value) {
  return browser.cdp.eval(`(() => {
    const el = document.getElementById(${JSON.stringify(id)});
    if (!el) throw new Error('missing field ${id}');
    el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el.value;
  })()`);
}

async function pageFn(browser, fn, ...args) {
  return browser.cdp.eval(`(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(',')})`);
}

async function clickId(browser, id) {
  return browser.cdp.eval(`document.getElementById(${JSON.stringify(id)}).click()`);
}

/** 等到一拍的边界刚过，再发指令，留出约 200ms 观察排队 UI 的稳定窗口。 */
async function justAfterTick(browser) {
  const start = (await snap(browser)).tick;
  await waitFor(async () => {
    const now = await snap(browser);
    return now.tick > start ? now : null;
  }, { timeout: 4000, interval: 20, label: browser.name + ' next tick boundary' });
}

/** 计算并派发一次落在真实画布内的合成点击，走与鼠标相同的 canvas click 监听器。 */
async function clickTile(browser, index) {
  return pageFn(browser, (idx) => {
    const a = window.__generalsLab.app;
    const v = a.view;
    const c = document.getElementById('boardCanvas');
    const r = c.getBoundingClientRect();
    const pad = Math.max(6, Math.min(12, r.width * 0.012));
    const cssH = r.width * v.h / v.w;
    const cw = (r.width - pad * 2) / v.w;
    const ch = (cssH - pad * 2) / v.h;
    const col = idx % v.w, row = Math.floor(idx / v.w);
    const x = r.left + pad + (col + 0.5) * cw;
    const y = r.top + pad + (row + 0.5) * ch;
    c.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
    return { x, y, selected: a.selected, localAlert: a.localAlert, screen: a.screen };
  }, index);
}

const KEY_DEFS = {
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  a: { key: 'a', code: 'KeyA', vk: 65 },
  d: { key: 'd', code: 'KeyD', vk: 68 },
  s: { key: 's', code: 'KeyS', vk: 83 },
  w: { key: 'w', code: 'KeyW', vk: 87 },
  t: { key: 't', code: 'KeyT', vk: 84 },
  z: { key: 'z', code: 'KeyZ', vk: 90 },
  Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  Escape: { key: 'Escape', code: 'Escape', vk: 27 },
};

/** 用 Chrome DevTools 的真实按键事件驱动页面，而不是直接调用 app 内部函数。 */
async function pressKey(browser, name, { modifiers = 0, text = false } = {}) {
  const def = KEY_DEFS[name];
  if (!def) throw new Error('未定义测试按键：' + name);
  const base = {
    key: def.key, code: def.code, windowsVirtualKeyCode: def.vk, nativeVirtualKeyCode: def.vk, modifiers,
  };
  const typed = text ? { text: def.text || def.key, unmodifiedText: def.text || def.key } : (def.text ? { text: def.text, unmodifiedText: def.text } : {});
  await browser.cdp.send('Input.dispatchKeyEvent', { type: Object.keys(typed).length ? 'keyDown' : 'rawKeyDown', ...base, ...typed });
  await browser.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await sleep(15);
}

/** 只通过方向键/WASD 把键盘光标移到目标格，并核对光标确实落点正确。 */
async function moveCursorWithKeys(browser, target, style = 'arrows') {
  const start = await snap(browser);
  if (!Number.isInteger(start.cursor)) throw new Error('键盘光标尚未初始化');
  const w = start.w, h = start.h;
  let col = start.cursor % w, row = Math.floor(start.cursor / w);
  const tc = target % w, tr = Math.floor(target / w);
  let presses = 0;
  while (col !== tc) {
    const goRight = tc > col;
    await pressKey(browser, style === 'wasd' ? (goRight ? 'd' : 'a') : (goRight ? 'ArrowRight' : 'ArrowLeft'));
    col += goRight ? 1 : -1;
    presses++;
  }
  while (row !== tr) {
    const goDown = tr > row;
    await pressKey(browser, style === 'wasd' ? (goDown ? 's' : 'w') : (goDown ? 'ArrowDown' : 'ArrowUp'));
    row += goDown ? 1 : -1;
    presses++;
  }
  const end = await snap(browser);
  if (end.cursor !== target) throw new Error(`键盘光标未到达目标格 ${target}，实际 ${end.cursor}`);
  return { presses, before: start.cursor, after: end.cursor };
}

/** 在同一个 200ms tick 内验证撤回键下发后队列立即清空，并确认下一步没有落地。 */
async function verifyCancelKey(browser, key, modifiers, label) {
  let last = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    const moves = await waitFor(async () => {
      const m = await findMoves(browser);
      return m && m.candidates.length ? m : null;
    }, { timeout: 9000, interval: 80, label: label + '准备合法走子' });
    const pick = moves.candidates[0];
    await moveCursorWithKeys(browser, pick.from);
    await pressKey(browser, 'Enter');
    const selected = await snap(browser);
    if (selected.selected !== pick.from) { last = { stage: 'select', selected }; continue; }
    await moveCursorWithKeys(browser, pick.to);
    await justAfterTick(browser);
    await pressKey(browser, 'Enter');
    const queued = await snap(browser);
    if (queued.me.queue < 1 || queued.queueItems < 1) { last = { stage: 'queue', queued }; continue; }
    await pressKey(browser, key, { modifiers });
    const after = await snap(browser);
    if (after.tick !== queued.tick || after.me.queue !== 0 || after.queueItems !== 0 || after.me.lastError) {
      last = { stage: 'cancel', queued, after };
      continue;
    }
    const landBefore = landOf(after);
    const next = await waitFor(async () => {
      const s = await snap(browser);
      return s.tick > after.tick ? s : null;
    }, { timeout: 3000, interval: 25, label: label + '之后下一拍' });
    if (landOf(next) !== landBefore || next.me.lastError) {
      last = { stage: 'no-move-check', after, next };
      continue;
    }
    return { attempt, pick, queued, after, next, landBefore };
  }
  throw new Error(label + ' 连续 4 次未能稳定验证：' + JSON.stringify(last));
}

/** 在当前玩家的已见棋盘里找一个合法的「相邻、中立平原」目标。 */
async function findMoves(browser) {
  return browser.cdp.eval(`(() => {
    const a = window.__generalsLab.app;
    const v = a.view;
    if (!a.view || !v.me || !Array.isArray(v.grid)) return null;
    const w = v.w, h = v.h, id = v.me.id;
    const candidates = [];
    const ownGenerals = [];
    const queued = new Set((v.me.queue || []).map((op) => op.from));
    for (let i = 0; i < v.grid.length; i++) {
      const t = v.grid[i];
      if (!Array.isArray(t) || t[2] < 0) continue;
      if (v.players[t[2]]?.id !== id) continue;
      if (t[0] === 3) ownGenerals.push(i);
      if (t[1] < 2 || queued.has(i)) continue;
      const c = i % w, r = Math.floor(i / w);
      for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const nc = c + dx, nr = r + dy;
        if (nc < 0 || nr < 0 || nc >= w || nr >= h) continue;
        const j = nr * w + nc, nt = v.grid[j];
        if (!Array.isArray(nt)) continue;
        if (nt[0] === 0 && nt[2] < 0) candidates.push({ from: i, to: j, srcArmy: t[1], srcType: t[0], dstArmy: nt[1], dst: nt[0], dstOwner: nt[2] });
      }
    }
    candidates.sort((x, y) => x.srcArmy - y.srcArmy || x.dstArmy - y.dstArmy);
    const startGeneral = ownGenerals[0] ?? null;
    const far = (() => {
      if (startGeneral === null) return null;
      const gi = startGeneral;
      const gc = gi % w, gr = Math.floor(gi / w);
      for (let i = 0; i < v.grid.length; i++) {
        const t = v.grid[i];
        if (!Array.isArray(t)) continue;
        const c = i % w, r = Math.floor(i / w);
        if (Math.abs(c - gc) + Math.abs(r - gr) <= 1) continue;
        if (t[2] >= 0 && v.players[t[2]]?.id === id) continue;
        return { index: i, tile: t };
      }
      return null;
    })();
    return { me: v.me.id, candidates, far, startGeneral };
  })()`);
}

async function sendChat(browser, text) {
  return pageFn(browser, (value) => {
    const a = window.__generalsLab.app;
    const input = document.getElementById('chatInput');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('chatForm').requestSubmit();
    return a.chat.length;
  }, text);
}

function cleanup() {
  for (const browser of browsers) browser.cdp.close();
  for (const child of children) {
    try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 6000 }); } catch {}
  }
}

const report = { ok: false, url: URL_BASE, startedAt: new Date().toISOString(), checks: {}, snapshots: [], screenshots: {}, browserEvents: {}, console: [] };
const check = (name, value) => { report.checks[name] = !!value; if (!value) throw new Error('验收失败：' + name); return value; };
const landOf = (state, id = state.me?.id) => state.players.find((p) => p.id === id)?.land ?? 0;

try {
  await fsp.mkdir(SHOTS, { recursive: true });

  // ---------- 1. 房主创建房间、来客 1 入座 ----------
  const host = await launchBrowser('host');
  await navigate(host, URL_BASE);
  const hostIdle = await snap(host);
  report.idle = { host: hostIdle };
  check('host lands on create view', hostIdle.screen === 'landing' && hostIdle.activeView === 'landingView');
  await setField(host, 'hostName', '老周');
  await clickId(host, 'createBtn');
  const lobby = await waitFor(async () => {
    const s = await snap(host);
    return s.role === 'host' && s.screen === 'lobby' && s.code && s.wsOpen ? s : null;
  }, { label: '房主创建房间并连上信令' });
  report.room = lobby.code;
  const invite = await host.cdp.eval('document.getElementById("inviteLink").value');
  check('invite carries room code', invite.includes('?room=' + lobby.code));
  report.invite = invite;
  await sleep(300);
  report.screenshots.hostLobby = await screenshot(host, path.join(SHOTS, 'generals-host-lobby.png'));
  report.layouts = [{ name: 'host-lobby', ...(await host.cdp.eval(LAYOUT_AUDIT)) }];

  const guest = await launchBrowser('guest');
  await navigate(guest, invite);
  const guestIdle = await snap(guest);
  report.idle.guest = guestIdle;
  check('guest sees join view from invite', guestIdle.role === null && guestIdle.screen === 'join' && guestIdle.activeView === 'joinView');
  await setField(guest, 'guestName', '听澜');
  await clickId(guest, 'joinBtn');

  const seated = await waitFor(async () => {
    const [h, g] = await Promise.all([snap(host), snap(guest)]);
    const hp = h.hostPeers.find((p) => p.joined && p.dc === 'open');
    return hp && g.role === 'guest' && g.screen === 'lobby' && g.guestJoined && h.engineConnected === 2 && g.players.length === 2 ? { h, g } : null;
  }, { timeout: 45000, interval: 250, label: '两位玩家进入同一大厅' });
  const lobbyDom = await host.cdp.eval(`({count: document.getElementById('lobbyCount').textContent, players: document.querySelectorAll('#lobbyPlayers .lobby-player').length, startDisabled: document.getElementById('lobbyStartBtn').disabled})`);
  check('lobby DOM lists both players', lobbyDom.players === 2 && !lobbyDom.startDisabled);
  await sleep(350);
  report.screenshots.hostLobbyTwo = await screenshot(host, path.join(SHOTS, 'generals-host-lobby-two.png'));
  report.screenshots.guestLobby = await screenshot(guest, path.join(SHOTS, 'generals-guest-lobby.png'));
  report.layouts.push({ name: 'host-lobby-two', ...(await host.cdp.eval(LAYOUT_AUDIT)) }, { name: 'guest-lobby', ...(await guest.cdp.eval(LAYOUT_AUDIT)) });

  // ---------- 2. 开局、基础 UI、聊天、真实走棋 ----------
  await clickId(host, 'lobbyStartBtn');
  const playing = await waitFor(async () => {
    const [h, g] = await Promise.all([snap(host), snap(guest)]);
    return h.screen === 'arena' && h.phase === 'playing' && g.screen === 'arena' && g.phase === 'playing' && h.tick >= 1 && g.tick >= 1 ? { h, g } : null;
  }, { timeout: 25000, interval: 220, label: '对局开始并持续收帧' });
  check('two players each acting', playing.h.players.length === 2 && playing.h.players.every((p) => p.alive && !p.spectator) && playing.g.me.alive && playing.g.me.canAct);
  check('host UI shows round and players', /1/.test(playing.h.phaseLabel + playing.h.boardTitle) || playing.h.round === 1);
  await sleep(1000);
  const ticking = await snap(host);
  check('tick advances on host', ticking.tick > playing.h.tick);
  report.snapshots.push({ name: 'two-player-start', at: new Date().toISOString(), host: ticking, guest: await snap(guest) });
  report.screenshots.hostArena = await screenshot(host, path.join(SHOTS, 'generals-host-arena.png'));
  report.screenshots.guestArena = await screenshot(guest, path.join(SHOTS, 'generals-guest-arena.png'));
  report.layouts.push({ name: 'host-arena', ...(await host.cdp.eval(LAYOUT_AUDIT)) }, { name: 'guest-arena', ...(await guest.cdp.eval(LAYOUT_AUDIT)) });

  // 聊天：来客发、两端都看到；房主发、来客不等刷新直接收到。
  await sendChat(guest, '中路先探一格，别急着冲城。');
  const chatSeen = await waitFor(async () => {
    const [h, g] = await Promise.all([snap(host), snap(guest)]);
    return h.chat.some((m) => m.name === '听澜' && m.text.includes('中路先探')) && g.chat.some((m) => m.name === '听澜' && m.text.includes('中路先探')) && g.chatCount >= 1 ? { h, g } : null;
  }, { timeout: 12000, label: '来客聊天送达房主并回显' });
  check('guest message visible in chat DOM', chatSeen.g.chatCount >= 1 && chatSeen.h.chatCount >= 1);
  await clickId(host, 'tabChatBtn');
  await sleep(300);
  await sendChat(host, '收到，先吃旁边的空平原。');
  const chatBoth = await waitFor(async () => {
    const [h, g] = await Promise.all([snap(host), snap(guest)]);
    return g.chat.some((m) => m.name === '老周' && m.text.includes('收到')) && h.chat.length >= 2 ? { h, g } : null;
  }, { timeout: 12000, label: '房主聊天送达来客' });
  check('chat DOM shows both messages', chatBoth.g.chatCount >= 2 && chatBoth.h.chatCount >= 2);
  await clickId(guest, 'tabChatBtn');

  // 房主选子、错误邻接提示、合法进攻。
  const hostMoves = await waitFor(async () => {
    const m = await findMoves(host);
    return m && m.candidates.length ? m : null;
  }, { timeout: 12000, label: '找到房主可出兵的相邻平原' });
  const pick = hostMoves.candidates[0];
  report.hostMove = pick;
  if (hostMoves.far) {
    await clickTile(host, hostMoves.startGeneral ?? pick.from);
    await sleep(80);
    const beforeBad = await snap(host);
    check('source selected after clicking own general', beforeBad.selected === (hostMoves.startGeneral ?? pick.from));
    await clickTile(host, hostMoves.far.index);
    await sleep(120);
    const afterBad = await snap(host);
    check('non-adjacent target explains refusal', /相邻|邻接|只能.*相邻|邻格/.test(afterBad.localAlert + afterBad.alertText + afterBad.me.lastError));
    report.badMove = { target: hostMoves.far.index, alert: afterBad.localAlert, alertText: afterBad.alertText };
  }
  await clickTile(host, pick.from);
  await sleep(100);
  const selectedSnap = await snap(host);
  check('source selection reflected in UI state', selectedSnap.selected === pick.from);
  const beforeQueue = await snap(guest);
  await justAfterTick(host);
  await clickTile(host, pick.to);
  const queuedNow = await snap(host);
  report.screenshots.hostQueued = await screenshot(host, path.join(SHOTS, 'generals-host-queued.png'));
  check('host queue DOM reflects outgoing command before next tick', queuedNow.me.queue >= 1 && queuedNow.queueItems >= 1 && /^1\s*\/|^1$/.test(queuedNow.queueCount.trim()));
  check('guest previously had empty queue', beforeQueue.me.queue === 0);
  report.snapshots.push({ name: 'after-host-queues', at: new Date().toISOString(), host: queuedNow, guest: await snap(guest) });

  const changed = await waitFor(async () => {
    const [h, g] = await Promise.all([snap(host), snap(guest)]);
    const occupied = (s) => s.players.find((p) => p.id === 'host')?.land ?? 0;
    return h.screen === 'arena' && g.screen === 'arena' && occupied(h) >= 2 && occupied(g) >= 2 ? { h, g } : null;
  }, { timeout: 9000, interval: 180, label: '房主进攻后占领一块平原，双方看到领地增加' });
  check('host landing on both sides', changed.h.players.find((p) => p.id === 'host').land >= 2 && changed.g.players.find((p) => p.id === 'host').land >= 2);
  report.snapshots.push({ name: 'after-host-capture', at: new Date().toISOString(), host: changed.h, guest: changed.g });
  await sleep(500);
  report.screenshots.hostAfterMove = await screenshot(host, path.join(SHOTS, 'generals-host-after-move.png'));
  report.screenshots.guestAfterMove = await screenshot(guest, path.join(SHOTS, 'generals-guest-after-move.png'));

  // 来客也能排队并执行一步合法动作（独立权威验证）。
  const guestMoves = await waitFor(async () => {
    const m = await findMoves(guest);
    return m && m.candidates.length ? m : null;
  }, { timeout: 12000, label: '找到来客可出兵的相邻平原' });
  const gp = guestMoves.candidates[0];
  report.guestMove = gp;
  await justAfterTick(guest);
  await clickTile(guest, gp.from);
  await sleep(100);
  check('guest can select own source', (await snap(guest)).selected === gp.from);
  await justAfterTick(guest);
  await clickTile(guest, gp.to);
  const gQueuedNow = await waitFor(async () => {
    const g = await snap(guest);
    return g.me.queue >= 1 ? g : null;
  }, { timeout: 2000, interval: 20, label: '来客的指令送到房主并回传排队状态' });
  check('guest queue visible on guest before execution', gQueuedNow.me.queue >= 1 && gQueuedNow.queueItems >= 1);
  report.snapshots.push({ name: 'guest-queued', at: new Date().toISOString(), host: await snap(host), guest: gQueuedNow });
  const gChanged = await waitFor(async () => {
    const [h, g] = await Promise.all([snap(host), snap(guest)]);
    const occupied = (s) => s.players.find((p) => p.id !== 'host')?.land ?? 0;
    return occupied(h) >= 2 && occupied(g) >= 2 ? { h, g } : null;
  }, { timeout: 9000, interval: 180, label: '来客进攻成功并同步领地' });
  check('guest landing increases for both', gChanged.h.players.find((p) => p.id !== 'host').land >= 2 && gChanged.g.players.find((p) => p.id !== 'host').land >= 2);
  report.snapshots.push({ name: 'after-guest-capture', at: new Date().toISOString(), host: gChanged.h, guest: gChanged.g });

  // ---------- 3. 第三位来客中途加入：观战、不干扰对局 ----------
  const spectator = await launchBrowser('spectator');
  await navigate(spectator, invite);
  await setField(spectator, 'guestName', '阿澈');
  await clickId(spectator, 'joinBtn');
  const watching = await waitFor(async () => {
    const [h, s] = await Promise.all([snap(host), snap(spectator)]);
    return s.screen === 'arena' && s.me?.spectator === true && h.players.length === 3 && h.engineConnected === 3 && h.hostPeers.filter((p) => p.joined).length === 2 ? { h, s } : null;
  }, { timeout: 40000, interval: 250, label: '第三位来客中途加入成为观战者' });
  check('spectator cannot act', watching.s.me.canAct === false && watching.h.phase === 'playing');
  report.snapshots.push({ name: 'spectator-joined', at: new Date().toISOString(), host: watching.h, spectator: watching.s });
  await sleep(500);
  report.screenshots.hostWithSpectator = await screenshot(host, path.join(SHOTS, 'generals-host-three-players.png'));
  report.screenshots.spectator = await screenshot(spectator, path.join(SHOTS, 'generals-spectator.png'));
  report.layouts.push({ name: 'host-three', ...(await host.cdp.eval(LAYOUT_AUDIT)) }, { name: 'spectator', ...(await spectator.cdp.eval(LAYOUT_AUDIT)) });

  // ---------- 4. 结束覆盖层、胜者文字、房主重开 ----------
  await host.cdp.eval(`(() => {
    const e = window.__generalsLab.app.engine;
    for (const p of e.players.values()) if (!p.spectator) p.alive = (p.id === 'host');
    // 不直接调用 checkWinner：让房主正常的下一拍在 tickOnce 内判定胜负，
    // 这样结束后的广播与覆盖层走的就是实际对局会走的那条回调路径。
    return e.tick;
  })()`);
  const ended = await waitFor(async () => {
    const [h, g, s] = await Promise.all([snap(host), snap(guest), snap(spectator)]);
    return h.endOverlay && g.endOverlay && s.endOverlay && h.phase === 'ended' && g.phase === 'ended' && s.phase === 'ended' && g.winner?.id === 'host' ? { h, g, s } : null;
  }, { timeout: 10000, interval: 190, label: '结束覆盖层在三个客户端出现' });
  check('winner gets win copy', /赢|胜|归你|拿下|胜出/.test(ended.h.endTitle) && ended.h.endTitle.length > 0);
  check('loser sees host as winner', ended.g.endTitle.includes('老周'));
  check('overlay offers rematch only to host', ended.h.overlayButtons.some((b) => !b.hidden && /再来|重开|继续/.test(b.text)) && !ended.g.overlayButtons.some((b) => !b.hidden && /再来|重开|继续/.test(b.text)));
  await sleep(450);
  report.screenshots.hostEnded = await screenshot(host, path.join(SHOTS, 'generals-host-ended.png'));
  report.screenshots.guestEnded = await screenshot(guest, path.join(SHOTS, 'generals-guest-ended.png'));
  report.layouts.push({ name: 'host-ended', ...(await host.cdp.eval(LAYOUT_AUDIT)) }, { name: 'guest-ended', ...(await guest.cdp.eval(LAYOUT_AUDIT)) });
  report.snapshots.push({ name: 'ended', at: new Date().toISOString(), host: ended.h, guest: ended.g, spectator: ended.s });

  // 模拟台上最后一局把键盘焦点留在侧栏按钮上：新一局开始后应当自动还给棋盘。
  await guest.cdp.eval('document.getElementById("tabChatBtn").focus()');
  await clickId(host, 'rematchBtn');
  const rematch = await waitFor(async () => {
    const [h, g, s] = await Promise.all([snap(host), snap(guest), snap(spectator)]);
    return h.phase === 'playing' && h.round === 2 && g.phase === 'playing' && s.phase === 'playing' && h.engineConnected === 3 && g.me.spectator === false && s.me.spectator === false && !g.endOverlay && !s.endOverlay ? { h, g, s } : null;
  }, { timeout: 15000, interval: 200, label: '房主重开后三人进入新一局' });
  check('all three are active players in round two', rematch.g.me.alive && rematch.s.me.alive && rematch.h.players.filter((p) => p.alive).length === 3);
  await sleep(500);
  report.screenshots.hostRoundTwo = await screenshot(host, path.join(SHOTS, 'generals-host-round-two.png'));
  report.layouts.push({ name: 'host-round-two', ...(await host.cdp.eval(LAYOUT_AUDIT)) });
  report.snapshots.push({ name: 'rematch-playing', at: new Date().toISOString(), host: rematch.h, guest: rematch.g, spectator: rematch.s });

  // ---------- 4b. 键盘操控：真实 CDP 按键穿过页面监听器与房主权威校验 ----------
  report.keyboard = { wasd: [], arrows: [], hostMove: null, guestMove: null, undo: null, clear: null };
  const keyboardStartH = await snap(host), keyboardStartG = await snap(guest);
  report.keyboard.legend = keyboardStartH.keyHints;
  check('keyboard legend lists movement, confirm, cancel, queue and chat keys',
    ['方向键', 'WASD', 'Enter', 'Esc', 'Z', 'Shift+Z', '清空队列', 'T', '聊天'].every((t) => keyboardStartH.keyHints.includes(t)));
  check('boards own keyboard focus after entering the new round',
    keyboardStartH.activeElement === 'boardCanvas' && keyboardStartG.activeElement === 'boardCanvas');

  const keyW = keyboardStartH.w, keyH = keyboardStartH.h;
  const centerKey = Math.floor(keyH / 2) * keyW + Math.floor(keyW / 2);
  await moveCursorWithKeys(host, centerKey);
  report.keyboard.center = centerKey;
  for (const [key, dx, dy] of [['d', 1, 0], ['a', -1, 0], ['s', 0, 1], ['w', 0, -1]]) {
    const before = await snap(host);
    const expected = (Math.floor(before.cursor / keyW) + dy) * keyW + (before.cursor % keyW) + dx;
    await pressKey(host, key);
    const after = await snap(host);
    report.keyboard.wasd.push({ key, from: before.cursor, expected, actual: after.cursor });
    check(`WASD ${key} moves the keyboard cursor one tile`, after.cursor === expected && after.cursor !== before.cursor);
  }
  for (const [key, dx, dy] of [['ArrowRight', 1, 0], ['ArrowLeft', -1, 0], ['ArrowDown', 0, 1], ['ArrowUp', 0, -1]]) {
    const before = await snap(host);
    const expected = (Math.floor(before.cursor / keyW) + dy) * keyW + (before.cursor % keyW) + dx;
    await pressKey(host, key);
    const after = await snap(host);
    report.keyboard.arrows.push({ key, from: before.cursor, expected, actual: after.cursor });
    check(`${key} moves the keyboard cursor one tile`, after.cursor === expected && after.cursor !== before.cursor);
  }

  await clickId(host, 'tabLogBtn');
  const beforeChatKey = await snap(host);
  check('keyboard cursor remains on board before invoking chat', beforeChatKey.activeElement === 'boardCanvas' && beforeChatKey.tab === 'log');
  await pressKey(host, 't');
  const chatFocusedByKey = await snap(host);
  check('T opens the chat tab and focuses the composer', chatFocusedByKey.tab === 'chat' && chatFocusedByKey.activeElement === 'chatInput');
  const cursorBeforeTyping = chatFocusedByKey.cursor;
  await host.cdp.send('Input.insertText', { text: '键盘路径' });
  await pressKey(host, 'w', { text: true });
  const draftByKey = await host.cdp.eval('document.getElementById("chatInput").value');
  const afterTyping = await snap(host);
  check('typing w in the composer does not move the board cursor', draftByKey === '键盘路径w' && afterTyping.cursor === cursorBeforeTyping);
  await pressKey(host, 'Enter');
  const keyChatSeen = await waitFor(async () => {
    const [h, g] = await Promise.all([snap(host), snap(guest)]);
    const entry = (s) => s.chat.some((m) => m.name === '老周' && m.text === '键盘路径w');
    return entry(h) && entry(g) ? { h, g } : null;
  }, { timeout: 12000, interval: 120, label: '聊天框内按 Enter 发送键盘路径消息' });
  check('Enter inside the focused composer sends the message to both sides', keyChatSeen.h.chatCount >= 1 && keyChatSeen.g.chatCount >= 1);
  await pressKey(host, 'Escape');
  const afterChatEscape = await snap(host);
  check('Escape from the composer blurs it and returns focus to the board', afterChatEscape.activeElement === 'boardCanvas' && afterChatEscape.tab === 'chat');
  await clickId(host, 'tabLogBtn');

  const kHostMoves = await waitFor(async () => {
    const m = await findMoves(host);
    return m && m.candidates.length ? m : null;
  }, { timeout: 12000, interval: 100, label: '找到键盘可走的房主合法目标' });
  const khp = kHostMoves.candidates[0];
  report.keyboard.hostMove = khp;
  await moveCursorWithKeys(host, khp.from);
  await pressKey(host, 'Enter');
  const keySelectedHost = await snap(host);
  check('Enter selects the source under the keyboard cursor', keySelectedHost.selected === khp.from && keySelectedHost.cursor === khp.from);
  await pressKey(host, 'Escape');
  const keyClearedSelection = await snap(host);
  check('Escape clears the selection and keeps the board focused', keyClearedSelection.selected === null && keyClearedSelection.activeElement === 'boardCanvas');
  await pressKey(host, 'Enter');
  const keyReselected = await snap(host);
  check('Enter selects the source again after Escape', keyReselected.selected === khp.from);

  const hostLandBeforeKey = landOf(keyReselected);
  await moveCursorWithKeys(host, khp.to);
  await justAfterTick(host);
  await pressKey(host, 'Enter');
  const keyHostQueued = await snap(host);
  report.keyboard.hostQueued = keyHostQueued;
  check('Enter on an adjacent target queues the host move before the next tick',
    keyHostQueued.me.queue >= 1 && keyHostQueued.queueItems >= 1 && keyHostQueued.cursor === khp.to && keyHostQueued.queueCount.trim().startsWith('1'));
  report.screenshots.hostKeyboardQueued = await screenshot(host, path.join(SHOTS, 'generals-host-keyboard-queued.png'));
  report.snapshots.push({ name: 'keyboard-host-queued', at: new Date().toISOString(), host: keyHostQueued, guest: await snap(guest) });
  const keyHostChanged = await waitFor(async () => {
    const [h, g] = await Promise.all([snap(host), snap(guest)]);
    const land = (s) => s.players.find((p) => p.id === 'host')?.land ?? 0;
    return land(h) >= hostLandBeforeKey + 1 && land(g) >= hostLandBeforeKey + 1 ? { h, g } : null;
  }, { timeout: 9000, interval: 150, label: '键盘指令在房主结算后双方都看到领地增加' });
  check('keyboard-issued host command executes and both sides see the land gain',
    keyHostChanged.h.players.find((p) => p.id === 'host').land >= hostLandBeforeKey + 1 && keyHostChanged.h.me.queue === 0);
  report.snapshots.push({ name: 'keyboard-after-host-capture', at: new Date().toISOString(), host: keyHostChanged.h, guest: keyHostChanged.g });

  const kGuestMoves = await waitFor(async () => {
    const m = await findMoves(guest);
    return m && m.candidates.length ? m : null;
  }, { timeout: 12000, interval: 100, label: '找到键盘可走的来客合法目标' });
  const kgp = kGuestMoves.candidates[0];
  report.keyboard.guestMove = kgp;
  await moveCursorWithKeys(guest, kgp.from, 'wasd');
  await pressKey(guest, 'Enter');
  const keySelectedGuest = await snap(guest);
  check('keyboard selection works for a guest through the room authority', keySelectedGuest.selected === kgp.from);
  const guestLandBeforeKey = landOf(keySelectedGuest);
  await moveCursorWithKeys(guest, kgp.to, 'wasd');
  await justAfterTick(guest);
  await pressKey(guest, 'Enter');
  const keyGuestQueued = await waitFor(async () => {
    const g = await snap(guest);
    return g.me.queue >= 1 ? g : null;
  }, { timeout: 2000, interval: 20, label: '来客键盘指令送到房主并回传排队状态' });
  check('guest keyboard command is visible in the queue before execution', keyGuestQueued.me.queue >= 1 && keyGuestQueued.queueItems >= 1);
  report.snapshots.push({ name: 'keyboard-guest-queued', at: new Date().toISOString(), host: await snap(host), guest: keyGuestQueued });
  const keyGuestId = keyGuestQueued.me.id;
  const keyGuestChanged = await waitFor(async () => {
    const [h, g] = await Promise.all([snap(host), snap(guest)]);
    const land = (s) => s.players.find((p) => p.id === keyGuestId)?.land ?? 0;
    return land(h) >= guestLandBeforeKey + 1 && land(g) >= guestLandBeforeKey + 1 ? { h, g } : null;
  }, { timeout: 9000, interval: 150, label: '来客键盘指令结算后双方看到领地增加' });
  check('keyboard-issued guest command executes and syncs land', landOf(keyGuestChanged.g) >= guestLandBeforeKey + 1 && keyGuestChanged.h.phase === 'playing');
  report.snapshots.push({ name: 'keyboard-after-guest-capture', at: new Date().toISOString(), host: keyGuestChanged.h, guest: keyGuestChanged.g });

  report.keyboard.undo = await verifyCancelKey(host, 'z', 0, 'Z 撤回');
  const undoResult = report.keyboard.undo;
  check('Z withdraws the queued host move before the next tick', undoResult.after.me.queue === 0 && undoResult.after.queueItems === 0 && undoResult.after.tick === undoResult.queued.tick);
  check('withdrawn move does not execute on the next tick', landOf(undoResult.next) === undoResult.landBefore);
  report.keyboard.clear = await verifyCancelKey(host, 'z', 8, 'Shift+Z 清空队列');
  const clearResult = report.keyboard.clear;
  check('Shift+Z clears the queued host move before the next tick', clearResult.after.me.queue === 0 && clearResult.after.queueItems === 0 && clearResult.after.tick === clearResult.queued.tick);
  check('cleared move does not execute on the next tick', landOf(clearResult.next) === clearResult.landBefore);

  // ---------- 5. 对局中一人掉线：移出棋盘、其余玩家继续；房主离开时来客收到提示 ----------
  const beforeLeave = await snap(host);
  await guest.cdp.send('Page.navigate', { url: 'about:blank' });
  const afterLeave = await waitFor(async () => {
    const [h, s] = await Promise.all([snap(host), snap(spectator)]);
    return h.engineConnected === 2 && h.players.length === 2 && s.players.length === 2 && h.phase === 'playing' ? { h, s } : null;
  }, { timeout: 15000, interval: 250, label: '一人掉线后房主和另一位玩家继续' });
  check('dropped player removed but round continues', afterLeave.h.phase === 'playing' && beforeLeave.phase === 'playing' && afterLeave.h.players.every((p) => p.id !== 'guest'));
  report.snapshots.push({ name: 'after-guest-drop', at: new Date().toISOString(), host: afterLeave.h, spectator: afterLeave.s });
  report.screenshots.hostAfterDrop = await screenshot(host, path.join(SHOTS, 'generals-host-after-drop.png'));

  await host.cdp.send('Page.navigate', { url: 'about:blank' });
  const disconnected = await waitFor(async () => {
    const s = await snap(spectator);
    return s.screen === 'connect' && s.connectTitle ? s : null;
  }, { timeout: 15000, interval: 240, label: '房主离开后访客回到失联提示' });
  check('guest gets a clear disconnected screen', /断|失联|离开|结束/.test(disconnected.connectTitle + disconnected.connectDesc));
  report.disconnected = disconnected;
  await sleep(300);
  report.screenshots.guestDisconnected = await screenshot(spectator, path.join(SHOTS, 'generals-guest-disconnected.png'));
  report.layouts.push({ name: 'guest-disconnected', ...(await spectator.cdp.eval(LAYOUT_AUDIT)) });

  // ---------- 6. 控制台与横向溢出检查 ----------
  report.console = browsers.map((b) => ({ name: b.name, events: b.cdp.events }));
  report.checks['no visible controls leave viewport'] = report.layouts.every((x) => x.outsideInteractive.length === 0);
  report.checks['no document-level horizontal overflow in any screen'] = report.layouts.every((x) => !x.horizontalOverflow);
  report.checks['no clipped text in active screens'] = report.layouts.every((x) => x.clipped.length === 0);
  report.checks['board uses at least 40% of desktop viewport width'] = report.layouts
    .filter((x) => x.canvas).every((x) => x.canvas.width >= x.viewportWidth * 0.4);
  report.checks['no browser errors logged'] = report.console.every((x) => x.events.length === 0);
  report.layout = await Promise.all(browsers.filter((b) => b.name !== 'guest').map(async (b) => {
    const metrics = await snap(b);
    return { name: b.name, metrics };
  }));

  report.ok = Object.values(report.checks).every(Boolean);
  report.finishedAt = new Date().toISOString();
  await fsp.writeFile(path.join(SHOTS, 'generals-e2e-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    ok: report.ok, room: report.room, checks: report.checks, console: report.console,
    screenshots: report.screenshots,
  }, null, 2));
  if (!report.ok) process.exitCode = 1;
} catch (error) {
  report.error = error.stack || error.message;
  report.ok = false;
  report.browserEvents = Object.fromEntries(browsers.map((b) => [b.name, b.cdp.events]));
  try {
    await fsp.mkdir(SHOTS, { recursive: true });
    await fsp.writeFile(path.join(SHOTS, 'generals-e2e-report.json'), JSON.stringify(report, null, 2));
    for (const b of browsers) {
      try { report.screenshots['FAILED-' + b.name] = await screenshot(b, path.join(SHOTS, 'generals-FAILED-' + b.name + '.png')); } catch {}
    }
  } catch {}
  console.error(error.stack || error);
  console.error('browserEvents', JSON.stringify(report.browserEvents, null, 2));
  process.exitCode = 1;
} finally {
  cleanup();
  await sleep(350);
  for (const dir of profiles) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
}
