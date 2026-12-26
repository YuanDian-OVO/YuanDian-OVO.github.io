/**
 * 真浏览器验收「将军棋 · 房主直连」线上试验版。
 *
 * 用法：node realtime/test/generals-e2e.mjs
 * 默认验主站 https://yuandian-ovo.ccwu.cc/games/generals/，可用 GENERALS_URL 覆盖。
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
const URL_BASE = process.env.GENERALS_URL || 'https://yuandian-ovo.ccwu.cc/games/generals/';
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
        if (msg.method === 'Page.javascriptDialogOpening') {
          this.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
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
  const browser = { name, child, cdp, targetId: target.id };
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
    settings: v?.settings ? { ...v.settings } : null,
    preview: v?.preview ? { ...v.preview } : null,
    me: v?.me ? {
      id: v.me.id, name: v.me.name, color: v.me.color, alive: v.me.alive, spectator: v.me.spectator,
      canAct: v.me.canAct, queue: Array.isArray(v.me.queue) ? v.me.queue.length : 0,
      lastError: v.me.lastError || '', land: v.me.land, army: v.me.army,
    } : null,
    players: players.map((p) => ({ id: p.id, name: p.name, alive: p.alive, spectator: p.spectator, connected: p.connected, land: p.land, army: p.army })),
    winner: v?.winner || null,
    selected: a.selected, localAlert: a.localAlert || '',
    cursor: a.cursor, activeElement: document.activeElement?.id || document.activeElement?.tagName || '',
    zoom: typeof a.zoom === 'number' ? a.zoom : null,
    zoomLabel: document.getElementById('zoomLabel')?.textContent || '',
    marks: Array.isArray(v?.marks) ? v.marks.map((m) => ({ cell: m.cell, color: m.color })) : [],
    viewport: (() => {
      const el = document.getElementById('boardViewport');
      return el ? { scrollWidth: el.scrollWidth, scrollHeight: el.scrollHeight, clientWidth: el.clientWidth, clientHeight: el.clientHeight, scrollLeft: el.scrollLeft, scrollTop: el.scrollTop } : null;
    })(),
    tab: a.tab || '',
    keyHints: document.getElementById('keyHints')?.innerText.replace(/\\s+/g, ' ').trim() || '',
    chat: Array.isArray(a.chat) ? a.chat.map((m) => ({ from: m.from, name: m.name, text: m.text })) : [],
    unread: a.unread || 0,
    wsOpen: a.host?.wsOpen || false, wsState: a.host?.wsState || '',
    hostTicker: !!(a.host?.tickWorker), hostFallbackTimer: !!a.host?.tickTimer,
    hostPeers: hostPeers.map((p) => ({ id: p.id || '', joined: !!p.joined, dc: p.dc?.readyState || '', stateDc: p.stateDc?.readyState || '', transport: p.transport || 'rtc' })),
    guestDc: a.guest?.dc?.readyState || '', guestStateDc: a.guest?.stateDc?.readyState || '', guestJoined: !!a.guest?.joined, guestTransport: a.guest?.transport || 'rtc',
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
  const panelMetrics = (selector) => {
    const el = document.querySelector(selector);
    if (!el || !visible(el)) return null;
    const r = el.getBoundingClientRect();
    return {
      left: Math.round(r.left), top: Math.round(r.top),
      width: Math.round(r.width), height: Math.round(r.height),
      clientHeight: el.clientHeight, scrollHeight: el.scrollHeight,
      overflowY: getComputedStyle(el).overflowY,
      children: [...el.children].map((child) => {
        const cr = child.getBoundingClientRect();
        return {
          label: child.id ? '#' + child.id : child.tagName.toLowerCase() + '.' + String(child.className || '').trim().replace(/\s+/g, '.'),
          top: Math.round(cr.top), height: Math.round(cr.height),
          clientHeight: child.clientHeight, scrollHeight: child.scrollHeight,
        };
      }),
    };
  };
  const rectOf = (selector) => {
    const el = document.querySelector(selector);
    if (!el || !visible(el)) return null;
    const r = el.getBoundingClientRect();
    return {
      left: Math.round(r.left), top: Math.round(r.top),
      right: Math.round(r.right), bottom: Math.round(r.bottom),
      width: Math.round(r.width), height: Math.round(r.height),
    };
  };
  const sideEl = document.querySelector('.arena-side');
  const feedEl = document.querySelector('.feed-card');
  const chatEl = document.querySelector('.chat-card');
  const boardEl = document.querySelector('.board-card');
  const guideEl = document.querySelector('.prose-tool');
  const roomCardEl = document.querySelector('.arena-side > .room-card');
  const quietSelectors = ['.room-summary', '#roomStatus', '#arenaPlayers', '#selectionBox', '#arenaRoomSettings', '#queueList'];
  const queueBarEl = document.querySelector('.queue-bar');
  const queueBtnVisible = (id) => {
    const el = document.getElementById(id);
    return !!(el && visible(el));
  };
  const lbRow = document.querySelector('.lb-row');
  const lbName = lbRow && lbRow.querySelector('.lb-name');
  let nameColor = '';
  let expectedNameColor = '';
  if (lbRow && lbName) {
    const probe = document.createElement('span');
    probe.style.display = 'none';
    probe.style.color = getComputedStyle(lbRow).getPropertyValue('--pc').trim();
    lbRow.appendChild(probe);
    nameColor = getComputedStyle(lbName).color;
    expectedNameColor = getComputedStyle(probe).color;
    probe.remove();
  }
  const rail = {
    side: rectOf('.arena-side'),
    boardCard: rectOf('.board-card'),
    feed: rectOf('.feed-card'),
    chat: rectOf('.chat-card'),
    feedsInSidebar: !!(sideEl && feedEl && chatEl && sideEl.contains(feedEl) && sideEl.contains(chatEl)),
    feedsRightOfBoard: !!(feedEl && chatEl && boardEl && feedEl.getBoundingClientRect().left >= boardEl.getBoundingClientRect().right - 1),
    guideHidden: !guideEl || !visible(guideEl),
    simpleSidebar: quietSelectors.every((selector) => {
      const el = document.querySelector(selector);
      return !el || !visible(el);
    }),
    queueBarVisible: !!(queueBarEl && visible(queueBarEl)
      && queueBtnVisible('undoQueueBtn') && queueBtnVisible('clearQueueBtn')),
    visibleRoomChildren: roomCardEl
      ? [...roomCardEl.children].filter(visible).map((child) =>
        [...child.classList].filter((name) => name !== 'panel-section').join('.') || child.tagName.toLowerCase())
      : [],
    leaderboardNameUsesTerritoryColor: !!(lbRow && lbName && nameColor && nameColor === expectedNameColor),
    nameColor,
    expectedNameColor,
  };
  return {
    active: active ? label(active) : '', viewportWidth: vw, viewportHeight: window.innerHeight,
    documentScrollWidth: document.documentElement.scrollWidth, documentScrollHeight: document.documentElement.scrollHeight,
    horizontalOverflow: document.documentElement.scrollWidth > vw + 1,
    outsideInteractive: outside.slice(0, 16), clipped: clipped.slice(0, 20),
    panels: {
      landingCard: panelMetrics('.start-card'),
      lobbyGrid: panelMetrics('.lobby-grid'), roster: panelMetrics('.roster-panel'),
      lobbyPlayers: panelMetrics('.lobby-players'), boardViewport: panelMetrics('.board-viewport'),
      roomInfo: panelMetrics('.room-card'),
    },
    canvas: cr ? { left: Math.round(cr.left), top: Math.round(cr.top), width: Math.round(cr.width), height: Math.round(cr.height), bottom: Math.round(cr.bottom), right: Math.round(cr.right) } : null,
    rail,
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
async function clickTile(browser, index, shiftKey = false) {
  return pageFn(browser, (idx, shift) => {
    const a = window.__generalsLab.app;
    const point = window.__generalsLab.board?.getCellClientPoint(idx);
    if (!point) throw new Error('board.getCellClientPoint 无法返回格子坐标 ' + idx);
    const c = document.getElementById('boardCanvas');
    const { x, y } = point;
    c.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y, shiftKey: shift }));
    return { x, y, selected: a.selected, localAlert: a.localAlert, screen: a.screen };
  }, index, shiftKey);
}

/** 对画布上的某一格发右键事件，走真实的 contextmenu 监听链。 */
async function contextTile(browser, index) {
  return pageFn(browser, (idx) => {
    const point = window.__generalsLab.board?.getCellClientPoint(idx);
    if (!point) throw new Error('board.getCellClientPoint 无法返回格子坐标 ' + idx);
    const c = document.getElementById('boardCanvas');
    const { x, y } = point;
    c.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }));
    return { x, y };
  }, index);
}

/** 通过画布像素确认经典灰色格、山地斜纹以及 ◆/★ 标记实际绘制。 */
async function inspectBoardVisuals(browser) {
  return pageFn(browser, () => {
    const lab = window.__generalsLab;
    const v = lab.app.view;
    const board = lab.board;
    const canvas = document.getElementById('boardCanvas');
    const ctx = canvas?.getContext('2d');
    if (!v || !board || !canvas || !ctx) return null;
    const mountain = v.grid.findIndex((tile) => Number(tile) === 2);
    const silhouette = v.grid.findIndex((tile) => Number(tile) === 5);
    const city = v.grid.findIndex((tile) => Array.isArray(tile) && tile[0] === 1);
    const general = v.grid.findIndex((tile) => Array.isArray(tile) && tile[0] === 3);
    const plain = v.grid.findIndex((tile) => Array.isArray(tile) && tile[0] === 0 && tile[2] < 0);
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / Math.max(1, rect.width);
    const sy = canvas.height / Math.max(1, rect.height);
    // 一次读回后在内存采样，避免测试本身触发 Canvas 多次读回警告与性能扰动。
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const pixel = (index, fx, fy) => {
      const p = board.getCellClientPoint(index);
      if (!p) return null;
      const x = Math.max(0, Math.min(canvas.width - 1, Math.round((p.left - rect.left + p.width * fx) * sx)));
      const y = Math.max(0, Math.min(canvas.height - 1, Math.round((p.top - rect.top + p.height * fy) * sy)));
      const offset = (y * canvas.width + x) * 4;
      return [...pixels.subarray(offset, offset + 4)];
    };
    const colors = (index, from = 0.16, to = 0.84, steps = 9) => {
      if (index < 0) return [];
      const out = new Set();
      for (let y = 0; y < steps; y++) for (let x = 0; x < steps; x++) {
        const p = pixel(index, from + (to - from) * x / (steps - 1), from + (to - from) * y / (steps - 1));
        if (p) out.add(p.slice(0, 3).join(','));
      }
      return [...out];
    };
    const bright = (index) => colors(index, 0.04, 0.48, 13).filter((value) => value.split(',').map(Number).some((channel) => channel > 185)).length;
    const gray = [plain, city, mountain, silhouette].filter((index) => index >= 0).some((index) => colors(index, 0.35, 0.65, 3).some((value) => {
      const [r, g, b] = value.split(',').map(Number);
      return Math.max(r, g, b) - Math.min(r, g, b) <= 45;
    }));
    return {
      mountain, silhouette, city, general, plain,
      mountainColors: colors(mountain),
      mountainStripeVariance: colors(mountain).length,
      gray,
      cityGlyphPixels: bright(city),
      generalGlyphPixels: bright(general),
      points: [mountain, city, general].filter((index) => index >= 0).map((index) => ({ index, point: board.getCellClientPoint(index) })),
    };
  });
}

/** CSS 主城脉冲层须与对应 Canvas 格完全重合，避免格子内描边偏移。 */
async function inspectPulseAlignment(browser) {
  return pageFn(browser, () => {
    const lab = window.__generalsLab;
    const v = lab?.app?.view;
    const board = lab?.board;
    const layer = document.querySelector('.generals-board-pulse-layer');
    if (!v || !board || !layer || layer.hidden) return { visible: false, matched: false, count: 0 };
    const cells = [];
    for (let index = 0; index < v.grid.length; index++) {
      const tile = v.grid[index];
      if (Array.isArray(tile) && tile[0] === 3) {
        const point = board.getCellClientPoint(index);
        if (point) cells.push(point);
      }
    }
    const nodes = [...layer.querySelectorAll('.generals-board-general-pulse:not([hidden])')];
    const matched = nodes.length === cells.length && nodes.every((node) => {
      const rect = node.getBoundingClientRect();
      return cells.some((cell) => Math.abs(rect.left - cell.left) <= 2
        && Math.abs(rect.top - cell.top) <= 2
        && Math.abs(rect.width - cell.width) <= 2
        && Math.abs(rect.height - cell.height) <= 2);
    });
    return { visible: true, matched, count: nodes.length, cellCount: cells.length };
  });
}

/** 从 from 到相邻的 to 应按下哪个方向键。 */
function stepKeyBetween(from, to, w, style = 'arrows') {
  const dx = (to % w) - (from % w), dy = Math.floor(to / w) - Math.floor(from / w);
  if (style === 'wasd') return dx === 1 ? 'd' : dx === -1 ? 'a' : dy === 1 ? 's' : 'w';
  return dx === 1 ? 'ArrowRight' : dx === -1 ? 'ArrowLeft' : dy === 1 ? 'ArrowDown' : 'ArrowUp';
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
  q: { key: 'q', code: 'KeyQ', vk: 81 },
  t: { key: 't', code: 'KeyT', vk: 84 },
  z: { key: 'z', code: 'KeyZ', vk: 90 },
  Space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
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
async function moveCursorWithKeys(browser, target, style = 'arrows', { shift = true } = {}) {
  const start = await snap(browser);
  if (!Number.isInteger(start.cursor)) throw new Error('键盘光标尚未初始化');
  const w = start.w, h = start.h;
  let col = start.cursor % w, row = Math.floor(start.cursor / w);
  const tc = target % w, tr = Math.floor(target / w);
  let presses = 0;
  const modifiers = shift ? 8 : 0;
  while (col !== tc) {
    const goRight = tc > col;
    await pressKey(browser, style === 'wasd' ? (goRight ? 'd' : 'a') : (goRight ? 'ArrowRight' : 'ArrowLeft'), { modifiers });
    col += goRight ? 1 : -1;
    presses++;
  }
  while (row !== tr) {
    const goDown = tr > row;
    await pressKey(browser, style === 'wasd' ? (goDown ? 's' : 'w') : (goDown ? 'ArrowDown' : 'ArrowUp'), { modifiers });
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
    const q0 = await snap(browser);
    const picked = await clickTile(browser, pick.from, true);
    const selected = await snap(browser);
    if (selected.selected !== pick.from || selected.me.queue !== q0.me.queue) { last = { stage: 'select', selected }; continue; }
    await justAfterTick(browser);
    await pressKey(browser, stepKeyBetween(pick.from, pick.to, selected.w));
    const queued = await snap(browser);
    if (queued.me.queue < 1 || queued.queueItems < 1 || queued.selected !== pick.to) { last = { stage: 'queue', queued, picked }; continue; }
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
  const landingLayout = await host.cdp.eval(`(() => {
    const card = document.querySelector('#landingView .start-card');
    const rect = card?.getBoundingClientRect();
    const note = document.querySelector('#landingView .join-note');
    return {
      visible: !!card && !card.closest('[hidden]'),
      inViewport: !!rect && rect.left >= 0 && rect.right <= innerWidth && rect.top < innerHeight,
      viewportWidth: innerWidth,
      left: rect?.left || 0,
      width: rect?.width || 0,
      joinNoteVisible: !!note && getComputedStyle(note).display !== 'none' && note.getBoundingClientRect().width > 180,
      createButton: document.getElementById('createBtn')?.textContent.includes('创建房间') || false,
    };
  })()`);
  report.landingLayout = landingLayout;
  check('landing uses the paper entry with a create card and invitation note', landingLayout.visible && landingLayout.inViewport && landingLayout.width >= 220 && landingLayout.width <= 600 && landingLayout.joinNoteVisible && landingLayout.createButton);
  await setField(host, 'hostName', '老周');
  await clickId(host, 'createBtn');
  const lobby = await waitFor(async () => {
    const s = await snap(host);
    return s.role === 'host' && s.screen === 'lobby' && s.code && s.wsOpen ? s : null;
  }, { label: '房主创建房间并连上信令' });
  report.room = lobby.code;
  const invite = await host.cdp.eval('document.getElementById("inviteLink").value');
  const inviteUrl = new URL(invite);
  check('invite carries room code', inviteUrl.searchParams.get('room') === lobby.code);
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
  const lobbySettings = await Promise.all([host, guest].map((browser) => browser.cdp.eval(`(() => {
    const box = document.getElementById('roomSettings');
    const selects = [...(box?.querySelectorAll('select') || [])];
    return {
      count: selects.length,
      values: selects.map((select) => select.value),
      disabled: selects.map((select) => select.disabled),
      preview: box?.querySelector('.settings-preview')?.textContent || '',
    };
  })()`)));
  check('classic room exposes four settings with host edit and guest read-only',
    lobbySettings[0].count === 4 && lobbySettings[1].count === 4
      && lobbySettings[0].disabled.every((disabled) => !disabled)
      && lobbySettings[1].disabled.every(Boolean));
  const settingChange = await host.cdp.eval(`(() => {
    const select = [...document.querySelectorAll('#roomSettings select')].find((node) => node.options.length > 1);
    if (!select) return null;
    select.value = select.options[1].value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return { key: select.dataset.setting, value: select.value };
  })()`);
  check('host can change a classic room setting before start', Boolean(settingChange));
  const changedSettings = await waitFor(async () => {
    const [h, g] = await Promise.all([snap(host), snap(guest)]);
    return h.settings && g.settings && JSON.stringify(h.settings) === JSON.stringify(g.settings)
      && h.preview && g.preview && JSON.stringify(h.preview) === JSON.stringify(g.preview) ? { h, g } : null;
  }, { timeout: 5000, interval: 100, label: '房间设置同步到来客' });
  check('classic room settings and preview match on both clients',
    changedSettings.h.settings[settingChange.key] === settingChange.value
      && JSON.stringify(changedSettings.h.settings) === JSON.stringify(changedSettings.g.settings)
      && JSON.stringify(changedSettings.h.preview) === JSON.stringify(changedSettings.g.preview));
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
  const playingSettings = await Promise.all([host, guest].map((browser) => browser.cdp.eval(`(() => {
    const box = document.getElementById('arenaRoomSettings');
    const selects = [...(box?.querySelectorAll('select') || [])];
    const pane = (id) => {
      const el = document.getElementById(id), cs = el && getComputedStyle(el), r = el?.getBoundingClientRect();
      return Boolean(el && cs && cs.display !== 'none' && cs.visibility !== 'hidden' && r && r.width > 1 && r.height > 1);
    };
    return { values: selects.map((select) => select.value), disabled: selects.map((select) => select.disabled), logVisible: pane('logPane'), chatVisible: pane('chatPane') };
  })()`)));
  check('room settings lock for both clients while playing',
    playingSettings.every((state) => state.values.length === 4 && state.disabled.every(Boolean))
      && JSON.stringify(playingSettings[0].values) === JSON.stringify(playingSettings[1].values));
  check('log and chat panes are visible at the same time', playingSettings.every((state) => state.logVisible && state.chatVisible));
  check('host UI shows round and players', /1/.test(playing.h.phaseLabel + playing.h.boardTitle) || playing.h.round === 1);
  await sleep(1000);
  const ticking = await snap(host);
  const tickingGuest = await snap(guest);
  const stateChannel = { peers: ticking.hostPeers, guestStateDc: tickingGuest.guestStateDc, guestDc: tickingGuest.guestDc };
  report.stateChannel = stateChannel;
  check('game actions and state snapshots use separate data channels',
    stateChannel.peers.some((peer) => peer.joined && peer.dc === 'open' && peer.stateDc === 'open')
      && stateChannel.guestDc === 'open' && stateChannel.guestStateDc === 'open');
  check('tick advances on host', ticking.tick > playing.h.tick);
  report.snapshots.push({ name: 'two-player-start', at: new Date().toISOString(), host: ticking, guest: await snap(guest) });
  report.screenshots.hostArena = await screenshot(host, path.join(SHOTS, 'generals-host-arena.png'));
  report.screenshots.guestArena = await screenshot(guest, path.join(SHOTS, 'generals-guest-arena.png'));
  report.layouts.push({ name: 'host-arena', ...(await host.cdp.eval(LAYOUT_AUDIT)) }, { name: 'guest-arena', ...(await guest.cdp.eval(LAYOUT_AUDIT)) });
  const fullscreenMetrics = () => host.cdp.eval(`(() => {
    const card = document.getElementById('boardCard'), viewport = document.getElementById('boardViewport');
    const canvas = document.getElementById('boardCanvas'), button = document.getElementById('fullscreenBtn');
    const r = card.getBoundingClientRect(), v = viewport.getBoundingClientRect(), c = canvas.getBoundingClientRect();
    return {
      active: document.fullscreenElement === card || card.classList.contains('is-board-fullscreen'),
      native: document.fullscreenElement === card,
      pressed: button.getAttribute('aria-pressed') || '', label: button.textContent.trim(),
      cardWidth: Math.round(r.width), cardHeight: Math.round(r.height),
      viewportWidth: Math.round(v.width), viewportHeight: Math.round(v.height),
      canvasWidth: Math.round(c.width), canvasHeight: Math.round(c.height),
      canvasTop: Math.round(c.top), canvasBottom: Math.round(c.bottom),
      viewportTop: Math.round(v.top), viewportBottom: Math.round(v.bottom),
      innerWidth: window.innerWidth, innerHeight: window.innerHeight,
    };
  })()`);
  const fullscreenBefore = await fullscreenMetrics();
  check('arena map is widened on desktop', fullscreenBefore.canvasWidth >= 1000 && fullscreenBefore.cardWidth >= 1100);
  await clickId(host, 'fullscreenBtn');
  const fullscreenOn = await waitFor(async () => {
    const m = await fullscreenMetrics();
    return m.active && m.pressed === 'true'
      && m.canvasWidth > fullscreenBefore.canvasWidth + 100 && m.canvasHeight > fullscreenBefore.canvasHeight + 50 ? m : null;
  }, { timeout: 5000, interval: 80, label: '棋盘进入全屏' });
  report.fullscreen = { before: fullscreenBefore, on: fullscreenOn };
  check('fullscreen mode expands the board card and grows the map',
    fullscreenOn.cardWidth >= fullscreenOn.innerWidth - 2 && fullscreenOn.cardHeight >= fullscreenOn.innerHeight - 2
      && fullscreenOn.canvasWidth > fullscreenBefore.canvasWidth + 100 && fullscreenOn.canvasHeight > fullscreenBefore.canvasHeight + 50
      && fullscreenOn.canvasTop >= fullscreenOn.viewportTop - 2 && fullscreenOn.canvasBottom <= fullscreenOn.viewportBottom + 2);
  await clickId(host, 'fullscreenBtn');
  const fullscreenOff = await waitFor(async () => {
    const m = await fullscreenMetrics();
    return !m.active && m.pressed === 'false'
      && m.canvasWidth <= fullscreenBefore.canvasWidth + 2 && m.canvasHeight <= fullscreenBefore.canvasHeight + 2 ? m : null;
  }, { timeout: 5000, interval: 80, label: '退出棋盘全屏' });
  report.fullscreen.off = fullscreenOff;
  check('leaving fullscreen restores the arena layout',
    fullscreenOff.canvasWidth <= fullscreenBefore.canvasWidth + 2 && fullscreenOff.canvasHeight <= fullscreenBefore.canvasHeight + 2
      && fullscreenOff.label === '全屏');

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

  // Simulate ICE failure after the room is active; all app messages should move to the Worker relay.
  const relayGuestId = chatBoth.h.hostPeers.find((peer) => peer.joined)?.id;
  const relayRequested = await guest.cdp.eval('window.__generalsLab.requestRelay()');
  check('guest requests Worker relay after simulated ICE failure', relayRequested === true);
  const relayed = await waitFor(async () => {
    const [h, g] = await Promise.all([snap(host), snap(guest)]);
    const hp = h.hostPeers.find((peer) => peer.id === relayGuestId);
    return hp?.transport === 'relay' && g.guestTransport === 'relay' && g.guestDc === 'open' ? { h, g } : null;
  }, { timeout: 8000, interval: 100, label: 'guest switches to Worker relay' });
  check('guest and host enter Worker relay mode', relayed.g.guestTransport === 'relay' && relayed.h.hostPeers.find((peer) => peer.id === relayGuestId)?.transport === 'relay');
  await sendChat(guest, '中继路径已接管消息。');
  const relayChat = await waitFor(async () => {
    const [h, g] = await Promise.all([snap(host), snap(guest)]);
    return h.chat.some((m) => m.text.includes('中继路径已接管')) && g.chat.some((m) => m.text.includes('中继路径已接管')) ? { h, g } : null;
  }, { timeout: 8000, interval: 100, label: 'chat passes through Worker relay' });
  check('chat and acknowledgement use the Worker relay', relayChat.h.chat.some((m) => m.text.includes('中继路径已接管')) && relayChat.g.chat.some((m) => m.text.includes('中继路径已接管')));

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
    const farQueueBefore = beforeBad.me.queue;
    await clickTile(host, hostMoves.far.index);
    await sleep(120);
    const afterBad = await snap(host);
    check('clicking a non-adjacent tile moves the selection instead of issuing a move',
      afterBad.selected === hostMoves.far.index && afterBad.me.queue === farQueueBefore && !afterBad.localAlert);
    report.badMove = { target: hostMoves.far.index, selected: afterBad.selected, queue: afterBad.me.queue };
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

  // 房主切到别的标签页（比如去群里喊人）时，节拍不能跟着掉到 1 拍/秒。
  check('host game tick runs in a worker', ticking.hostTicker === true && ticking.hostFallbackTimer === false);
  const hiddenBlank = await host.cdp.send('Target.createTarget', { url: 'about:blank', background: false });
  await host.cdp.send('Target.activateTarget', { targetId: hiddenBlank.targetId });
  await waitFor(async () => (await host.cdp.eval('document.visibilityState')) === 'hidden', { label: '房主标签页进入后台' });
  await sleep(300);
  const bg0h = await snap(host), bg0g = await snap(guest);
  const bgStarted = Date.now();
  await sleep(2400);
  const bg1h = await snap(host), bg1g = await snap(guest);
  const bgElapsedMs = Date.now() - bgStarted;
  report.hiddenHost = { elapsedMs: bgElapsedMs, hostTickDelta: bg1h.tick - bg0h.tick, guestTickDelta: bg1g.tick - bg0g.tick, visibility: await host.cdp.eval('document.visibilityState') };
  check('host tick stays at full rate while its tab is hidden', bg1h.tick - bg0h.tick >= 7 && bgElapsedMs < 3500);
  check('guest still receives full-rate state while host tab is hidden', bg1g.tick - bg0g.tick >= 7);
  await host.cdp.send('Target.activateTarget', { targetId: host.targetId });
  await host.cdp.send('Target.closeTarget', { targetId: hiddenBlank.targetId });
  await waitFor(async () => (await host.cdp.eval('document.visibilityState')) === 'visible', { label: '房主标签页回到前台' });
  await sleep(300);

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
  const fullMapVisuals = await inspectBoardVisuals(spectator);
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
  const pulseAlignment = await inspectPulseAlignment(spectator);
  report.pulseAlignment = pulseAlignment;
  check('general pulse overlays align with their canvas tiles', pulseAlignment.visible && pulseAlignment.matched && pulseAlignment.count > 0);

  // ---------- 4b. 键盘/鼠标操控：对齐原版，不依赖 Enter 确认 ----------
  const boardVisuals = fullMapVisuals;
  report.boardVisuals = boardVisuals;
  check('classic board draws gray tiles, diagonal mountain stripes and ◆/★ glyph pixels',
    boardVisuals && boardVisuals.mountain >= 0 && boardVisuals.city >= 0 && boardVisuals.general >= 0
      && boardVisuals.gray && boardVisuals.mountainStripeVariance >= 2
      && boardVisuals.cityGlyphPixels > 0 && boardVisuals.generalGlyphPixels > 0);
  report.keyboard = { wasd: [], arrows: [], shiftCursorOnly: [], hostMove: null, guestMove: null, undo: null, clear: null };
  const keyboardStartH = await snap(host), keyboardStartG = await snap(guest);
  report.keyboard.legend = keyboardStartH.keyHints;
  check('keyboard legend lists the original movement, cursor, mouse, zoom, cancel and chat keys',
    ['方向键', 'WASD', '移动并出兵', 'Shift', '只移光标', 'Q', '空格', '回到主城', '右键', '标记', 'Ctrl', '滚轮', '缩放', 'Esc', 'Z', 'Shift+Z', '清空队列', 'T', '聊天'].every((t) => keyboardStartH.keyHints.includes(t)));
  check('boards own keyboard focus after entering the new round',
    keyboardStartH.activeElement === 'boardCanvas' && keyboardStartG.activeElement === 'boardCanvas');

  const keyW = keyboardStartH.w, keyH = keyboardStartH.h;
  // 找一个上下左右都不是山的中心格，确保八个方向键都能检查。
  const safeCenter = await host.cdp.eval(`(() => {
    const a = window.__generalsLab.app, e = a.view, w = e.w, h = e.h;
    const blocked = (tile) => tile === 2 || tile === 5 || Boolean(tile?.mountain);
    for (let r = 1; r < h - 1; r++) for (let c = 1; c < w - 1; c++) {
      const i = r * w + c;
      if (![i, i - 1, i + 1, i - w, i + w].some((index) => blocked(e.grid[index]))) return i;
    }
    return -1;
  })()`);
  check('there is a safe cross of non-mountain tiles for keyboard checks', safeCenter >= 0);
  report.keyboard.center = safeCenter;

  // 先腾空队列，再用 Shift+左键把选中格放到安全中心。Shift 只移光标，不出兵。
  if ((await snap(host)).me.queue > 0) await clickId(host, 'clearQueueBtn');
  await waitFor(async () => (await snap(host)).me.queue === 0, { timeout: 2000, interval: 20, label: '键盘测试前清空队列' });
  await clickTile(host, safeCenter, true);
  await sleep(60);
  const centerSnap = await snap(host);
  check('Shift+click selects a tile without enqueueing a move', centerSnap.selected === safeCenter && centerSnap.me.queue === 0);

  // Shift + 方向键只移动光标 / 选中格，不入队（原版 cursorOnly）。
  for (const [key, dx, dy] of [['d', 1, 0], ['a', -1, 0], ['s', 0, 1], ['w', 0, -1]]) {
    await clickTile(host, safeCenter, true);
    await sleep(20);
    const before = await snap(host);
    const expected = (Math.floor(safeCenter / keyW) + dy) * keyW + (safeCenter % keyW) + dx;
    await pressKey(host, key, { modifiers: 8 });
    const after = await snap(host);
    report.keyboard.shiftCursorOnly.push({ key, from: before.selected, expected, actual: after.selected, queue: after.me.queue });
    check(`Shift+WASD ${key} moves only the cursor`, after.selected === expected && after.selected !== before.selected && after.me.queue === 0);
  }
  for (const [key, dx, dy] of [['ArrowRight', 1, 0], ['ArrowLeft', -1, 0], ['ArrowDown', 0, 1], ['ArrowUp', 0, -1]]) {
    await clickTile(host, safeCenter, true);
    await sleep(20);
    const before = await snap(host);
    const expected = (Math.floor(safeCenter / keyW) + dy) * keyW + (safeCenter % keyW) + dx;
    await pressKey(host, key, { modifiers: 8 });
    const after = await snap(host);
    report.keyboard.shiftCursorOnly.push({ key, from: before.selected, expected, actual: after.selected, queue: after.me.queue });
    check(`Shift+${key} moves only the cursor`, after.selected === expected && after.selected !== before.selected && after.me.queue === 0);
  }

  // 方向键 / WASD 默认就是「移动到相邻格 + 出兵」，不需要 Enter。
  for (const [key, dx, dy] of [['d', 1, 0], ['a', -1, 0], ['s', 0, 1], ['w', 0, -1]]) {
    await waitFor(async () => (await snap(host)).me.queue === 0, { timeout: 2000, interval: 20, label: 'WASD 测试前队列为空' });
    await justAfterTick(host);
    await clickTile(host, safeCenter, true);
    await sleep(10);
    const before = await snap(host);
    const expected = (Math.floor(safeCenter / keyW) + dy) * keyW + (safeCenter % keyW) + dx;
    await pressKey(host, key);
    const after = await snap(host);
    report.keyboard.wasd.push({ key, from: before.selected, expected, actual: after.selected, queued: after.me.queue });
    check(`WASD ${key} moves the cursor one tile and enqueues directly`, after.selected === expected && after.selected !== before.selected && after.me.queue >= 1);
  }
  for (const [key, dx, dy] of [['ArrowRight', 1, 0], ['ArrowLeft', -1, 0], ['ArrowDown', 0, 1], ['ArrowUp', 0, -1]]) {
    await waitFor(async () => (await snap(host)).me.queue === 0, { timeout: 2000, interval: 20, label: '方向键测试前队列为空' });
    await justAfterTick(host);
    await clickTile(host, safeCenter, true);
    await sleep(10);
    const before = await snap(host);
    const expected = (Math.floor(safeCenter / keyW) + dy) * keyW + (safeCenter % keyW) + dx;
    await pressKey(host, key);
    const after = await snap(host);
    report.keyboard.arrows.push({ key, from: before.selected, expected, actual: after.selected, queued: after.me.queue });
    check(`${key} moves the cursor one tile and enqueues directly`, after.selected === expected && after.selected !== before.selected && after.me.queue >= 1);
  }
  await waitFor(async () => (await snap(host)).me.queue === 0, { timeout: 2000, interval: 20, label: '方向键测试后队列结算' });

  // Q / 空格回到自己的主城；Esc 取消选中。
  const ownGeneral = await host.cdp.eval(`(() => {
    const v = window.__generalsLab.app.view, me = v.me.id;
    for (let i = 0; i < v.grid.length; i++) { const t = v.grid[i]; if (Array.isArray(t) && t[0] === 3 && v.players[t[2]]?.id === me) return i; }
    return -1;
  })()`);
  check('host can find its own general in the view', ownGeneral >= 0);
  await clickTile(host, safeCenter, true);
  await pressKey(host, 'q');
  let afterQ = await snap(host);
  check('Q jumps the selection back to own general', afterQ.selected === ownGeneral);
  await clickTile(host, safeCenter, true);
  await clickId(host, 'findGeneralBtn');
  check('find general button jumps the selection back to own general', (await snap(host)).selected === ownGeneral);
  await clickTile(host, safeCenter, true);
  await pressKey(host, 'Space');
  afterQ = await snap(host);
  check('Space jumps the selection back to own general', afterQ.selected === ownGeneral);
  await pressKey(host, 'Escape');
  check('Escape clears the selection and keeps the board focused', (await snap(host)).selected === null);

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
  await clickTile(host, khp.from, true);
  const keySelectedHost = await snap(host);
  check('Shift+click selects the keyboard source without queueing', keySelectedHost.selected === khp.from && keySelectedHost.me.queue === 0 && keySelectedHost.activeElement === 'boardCanvas');
  const hostLandBeforeKey = landOf(keySelectedHost);
  await justAfterTick(host);
  await pressKey(host, stepKeyBetween(khp.from, khp.to, keyW));
  const keyHostQueued = await snap(host);
  report.keyboard.hostQueued = keyHostQueued;
  check('a direction key on the selected source queues the host move without Enter',
    keyHostQueued.me.queue >= 1 && keyHostQueued.queueItems >= 1 && keyHostQueued.selected === khp.to && keyHostQueued.queueCount.trim().startsWith('1'));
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
  await clickTile(guest, kgp.from, true);
  const keySelectedGuest = await snap(guest);
  check('Shift+click selects the keyboard source for a guest too', keySelectedGuest.selected === kgp.from && keySelectedGuest.me.queue === 0);
  const guestLandBeforeKey = landOf(keySelectedGuest);
  await justAfterTick(guest);
  await pressKey(guest, stepKeyBetween(kgp.from, kgp.to, keyboardStartG.w, 'wasd'));
  const keyGuestQueued = await waitFor(async () => {
    const g = await snap(guest);
    return g.me.queue >= 1 ? g : null;
  }, { timeout: 2000, interval: 20, label: '来客键盘指令送到房主并回传排队状态' });
  check('guest WASD command is queued directly and visible before execution', keyGuestQueued.me.queue >= 1 && keyGuestQueued.queueItems >= 1 && keyGuestQueued.selected === kgp.to);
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

  // ---------- 4c. 右键私人标记、Ctrl+滚轮缩放、拖动平移（对齐原版） ----------
  const markCell = await host.cdp.eval(`(() => {
    const v = window.__generalsLab.app.view;
    for (let i = 0; i < v.grid.length; i++) { const t = v.grid[i]; if (Array.isArray(t) && t[0] !== 2) return i; }
    return -1;
  })()`);
  check('a visible non-mountain tile is available for the mark test', markCell >= 0);
  await contextTile(host, markCell);
  const marked = await waitFor(async () => {
    const [h, g] = await Promise.all([snap(host), snap(guest)]);
    return h.marks.some((m) => m.cell === markCell) && g.marks.length === 0 ? { h, g } : null;
  }, { timeout: 3000, interval: 50, label: '右键标记在房主界面出现且来客看不到' });
  check('right-click creates a private mark only on the host view', marked.h.marks.some((m) => m.cell === markCell) && marked.g.marks.every((m) => m.cell !== markCell));
  report.mark = { cell: markCell, hostMarks: marked.h.marks, guestMarks: marked.g.marks };
  report.snapshots.push({ name: 'right-click-private-mark', at: new Date().toISOString(), host: marked.h, guest: marked.g });

  // 对局进行中采样一次真实浏览器的帧间隔、长任务和来客渲染耗时。
  // 这段数据只读，不改变棋局；后续性能/全屏改动都用同一套采样对比。
  report.perf = {};
  for (const browser of browsers.filter((item) => item.name !== 'spectator')) {
    report.perf[browser.name] = await browser.cdp.eval(`(async () => {
      const lab = window.__generalsLab;
      const g = lab.app.guest;
      const before = lab.perf();
      const totalsBefore = g ? { rendered: g.stateApplied, time: g.renderMsTotal, dropped: g.stateDropped } : null;
      const probe = window.__generalsPerfProbe = { active: true, last: performance.now(), gaps: [], long: [] };
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) probe.long.push(Math.round(entry.duration * 10) / 10);
      });
      try { observer.observe({ entryTypes: ['longtask'] }); } catch {}
      const tick = (now) => {
        if (!probe.active) return;
        probe.gaps.push(Math.round((now - probe.last) * 10) / 10);
        probe.last = now;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      await new Promise((resolve) => setTimeout(resolve, 3000));
      probe.active = false;
      observer.disconnect();
      const after = lab.perf();
      const sorted = [...probe.gaps].sort((a, b) => a - b);
      return {
        before, after, totalsBefore,
        totalsAfter: g ? { rendered: g.stateApplied, time: g.renderMsTotal, dropped: g.stateDropped } : null,
        rafFrames: probe.gaps.length,
        rafMean: probe.gaps.length ? +(probe.gaps.reduce((a, b) => a + b, 0) / probe.gaps.length).toFixed(1) : null,
        rafP95: sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : null,
        rafMax: sorted.length ? sorted[sorted.length - 1] : null,
        longTasks: probe.long.length,
        longMax: probe.long.length ? Math.max(...probe.long) : 0,
        longTotal: probe.long.reduce((a, b) => a + b, 0),
        viewBytes: (() => { try { return new Blob([JSON.stringify(lab.app.view)]).size; } catch { return null; } })(),
      };
    })()`);
  }
  console.log('PERF_BASELINE', JSON.stringify(report.perf));

  const zoomInitial = await snap(host);
  await clickId(host, 'zoomInBtn');
  await sleep(40);
  await clickId(host, 'zoomInBtn');
  await sleep(80);
  const zoomed = await snap(host);
  report.zoom = { initial: zoomInitial.zoom, zoomed: zoomed.zoom, zoomLabel: zoomed.zoomLabel, viewport: zoomed.viewport };
  check('zoom in button enlarges the board and the label shows a percentage',
    zoomed.zoom > zoomInitial.zoom && /^\d+%$/.test(zoomed.zoomLabel.trim()));
  const zoomScrollable = zoomed.viewport.scrollWidth > zoomed.viewport.clientWidth
    || zoomed.viewport.scrollHeight > zoomed.viewport.clientHeight;
  check('zoomed board is scrollable inside the board viewport', zoomScrollable);
  const wheelBefore = await host.cdp.eval(`(() => {
    const v = document.getElementById('boardViewport'), a = window.__generalsLab.app;
    const before = a.zoom;
    const e = new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, bubbles: true, cancelable: true });
    v.dispatchEvent(e);
    return { before, prevented: e.defaultPrevented };
  })()`);
  await sleep(40);
  const wheelAfter = await snap(host);
  report.zoom.wheelBefore = wheelBefore.before; report.zoom.wheelAfter = wheelAfter.zoom;
  check('Ctrl + wheel zooms the board and keeps the page from zooming', wheelBefore.prevented && wheelAfter.zoom > wheelBefore.before);

  // 把棋盘滚进可见窗口，再用真实鼠标拖动平移（拖动超过 5px 不应误触发落子点击）。
  await host.cdp.eval(`(() => {
    const v = document.getElementById('boardViewport');
    v.scrollIntoView({ block: 'center' });
    const r = v.getBoundingClientRect();
    // 拉到贴顶时先给站点头部与浏览器留出安全距离，否则鼠标点会落在页头上。
    if (r.top < 120) window.scrollBy(0, r.top - 120);
  })()`);
  await sleep(80);
  const panRect = await host.cdp.eval(`(() => {
    const r = document.getElementById('boardViewport').getBoundingClientRect();
    const c = document.getElementById('boardCanvas').getBoundingClientRect();
    const left = Math.max(r.left, c.left), right = Math.min(r.right, c.right);
    const top = Math.max(r.top, c.top, 120), bottom = Math.min(r.bottom, c.bottom, window.innerHeight - 16);
    const x = (left + right) / 2, y = (top + bottom) / 2;
    return { x, y, visibleWidth: right - left, visibleHeight: bottom - top, hit: document.elementFromPoint(x, y)?.id || '' };
  })()`);
  report.zoom.panPoint = panRect;
  const panBefore = await snap(host);
  const panMoveX = panRect.x + (panBefore.viewport.scrollLeft > 20 ? 90 : -90);
  const panMoveY = panRect.y + (panBefore.viewport.scrollTop > 20 ? 50 : -50);
  await host.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: panRect.x, y: panRect.y, button: 'left', buttons: 1, clickCount: 1 });
  await host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (panRect.x + panMoveX) / 2, y: (panRect.y + panMoveY) / 2, button: 'left', buttons: 1 });
  await host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: panMoveX, y: panMoveY, button: 'left', buttons: 1 });
  await host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: panMoveX, y: panMoveY, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(120);
  const panAfter = await snap(host);
  report.zoom.panBefore = panBefore.viewport; report.zoom.panAfter = panAfter.viewport;
  check('dragging the zoomed board pans its viewport',
    (panAfter.viewport.scrollLeft !== panBefore.viewport.scrollLeft || panAfter.viewport.scrollTop !== panBefore.viewport.scrollTop));
  check('dragging the board does not queue a move', panAfter.me.queue === panBefore.me.queue && panAfter.selected === panBefore.selected);

  await clickId(host, 'zoomResetBtn');
  await sleep(80);
  const zoomReset = await snap(host);
  report.zoom.reset = zoomReset.zoom; report.zoom.resetLabel = zoomReset.zoomLabel;
  const zoomFits = zoomReset.zoom === 1 && zoomReset.zoomLabel.trim() === '适应'
    && zoomReset.viewport.scrollWidth <= zoomReset.viewport.clientWidth + 1
    && zoomReset.viewport.scrollHeight <= zoomReset.viewport.clientHeight + 1;
  check('zoom reset returns the board to the fitted view', zoomFits);
  report.snapshots.push({ name: 'after-zoom-and-mark-tests', at: new Date().toISOString(), host: zoomReset, guest: await snap(guest) });

  // ---------- 5. 投降保留连接与房主结束本局 ----------
  const guestBeforeSurrender = await snap(guest);
  await clickId(guest, 'surrenderBtn');
  const surrendered = await waitFor(async () => {
    const [h, g, s] = await Promise.all([snap(host), snap(guest), snap(spectator)]);
    return g.me && !g.me.alive && !g.me.canAct && g.guestDc === 'open'
      && h.phase === 'playing' && s.phase === 'playing' ? { h, g, s } : null;
  }, { timeout: 5000, interval: 100, label: '投降后保留连接并转为观战' });
  check('surrender keeps guest connected as a full-map spectator while game continues',
    surrendered.g.guestDc === 'open' && !surrendered.g.me.alive && !surrendered.g.me.canAct
      && surrendered.g.phase === 'playing' && surrendered.g.w === guestBeforeSurrender.w
      && surrendered.h.phase === 'playing' && surrendered.s.phase === 'playing');
  check('surrender control is visible only for an acting player',
    !surrendered.g.me.alive && surrendered.h.me.canAct
      && await host.cdp.eval('document.getElementById("surrenderBtn").hidden') === false
      && await guest.cdp.eval('document.getElementById("surrenderBtn").hidden') === true);
  report.snapshots.push({ name: 'guest-surrender-spectating', at: new Date().toISOString(), host: surrendered.h, guest: surrendered.g, spectator: surrendered.s });

  // ---------- 6. 对局中一人掉线：移出棋盘、房主结束并重开 ----------
  const beforeLeave = await snap(host);
  await guest.cdp.send('Page.navigate', { url: 'about:blank' });
  const afterLeave = await waitFor(async () => {
    const [h, s] = await Promise.all([snap(host), snap(spectator)]);
    return h.engineConnected === 2 && h.players.length === 2 && s.players.length === 2 && h.phase === 'playing' ? { h, s } : null;
  }, { timeout: 15000, interval: 250, label: '一人掉线后房主和另一位玩家继续' });
  check('dropped player removed but round continues', afterLeave.h.phase === 'playing' && beforeLeave.phase === 'playing' && afterLeave.h.players.every((p) => p.id !== 'guest'));
  report.snapshots.push({ name: 'after-guest-drop', at: new Date().toISOString(), host: afterLeave.h, spectator: afterLeave.s });
  report.screenshots.hostAfterDrop = await screenshot(host, path.join(SHOTS, 'generals-host-after-drop.png'));

  await clickId(host, 'stopRoundBtn');
  const stopped = await waitFor(async () => {
    const [h, s] = await Promise.all([snap(host), snap(spectator)]);
    return h.enginePhase === 'waiting' && h.screen === 'lobby' && s.phase === 'waiting' ? { h, s } : null;
  }, { timeout: 5000, interval: 100, label: '房主结束本局并返回候场' });
  check('host can stop a round and return all connected clients to lobby',
    stopped.h.enginePhase === 'waiting' && stopped.s.phase === 'waiting'
      && stopped.h.players.length === 2 && stopped.s.players.length === 2);
  const stoppedSettings = await host.cdp.eval(`(() => [...document.querySelectorAll('#roomSettings select')].map((node) => node.value))()`);
  check('room settings persist when the host stops a round',
    JSON.stringify(stoppedSettings) === JSON.stringify(Object.values(stopped.h.settings)));
  await clickId(host, 'lobbyStartBtn');
  const restarted = await waitFor(async () => {
    const [h, s] = await Promise.all([snap(host), snap(spectator)]);
    return h.phase === 'playing' && h.round === stopped.h.round + 1 && s.phase === 'playing' ? { h, s } : null;
  }, { timeout: 10000, interval: 120, label: '房主结束后能够重开一局' });
  check('stopped room can start a fresh next round', restarted.h.phase === 'playing' && restarted.h.round === stopped.h.round + 1);

  // ---------- 7. 房主离开时来客收到提示 ----------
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

  // ---------- 8. 控制台与横向溢出检查 ----------
  report.console = browsers.map((b) => ({ name: b.name, events: b.cdp.events }));
  report.checks['no visible controls leave viewport'] = report.layouts.every((x) => x.outsideInteractive.length === 0);
  report.checks['no document-level horizontal overflow in any screen'] = report.layouts.every((x) => !x.horizontalOverflow);
  report.checks['no clipped text in active screens'] = report.layouts.every((x) => x.clipped.length === 0);
  report.checks['board uses at least 40% of desktop viewport width'] = report.layouts
    .filter((x) => x.canvas).every((x) => x.canvas.width >= x.viewportWidth * 0.4);
  report.checks['lobby roster stays within its compact viewport cap'] = report.layouts
    .filter((x) => x.panels?.roster).every((x) => x.panels.roster.height <= x.viewportHeight * 0.53);
  const arenaAudits = report.layouts.filter((x) => x.canvas);
  report.checks['arena keeps battle log and chat in the right sidebar'] = arenaAudits
    .every((x) => x.rail?.feedsInSidebar && x.rail?.feedsRightOfBoard && x.rail.chat.top >= x.rail.feed.bottom - 1);
  report.checks['arena hides the long how-to guide below the board'] = arenaAudits.every((x) => x.rail?.guideHidden);
  report.checks['arena board viewport uses most of the desktop height'] = arenaAudits
    .every((x) => x.panels.boardViewport.height >= x.viewportHeight * 0.72 && x.panels.boardViewport.height <= x.viewportHeight);
  report.checks['leaderboard names use their territory color'] = arenaAudits
    .every((x) => x.rail?.leaderboardNameUsesTerritoryColor);
  report.checks['arena sidebar keeps only ranking, queue strip, battle log and chat'] = arenaAudits
    .every((x) => x.rail?.simpleSidebar && x.rail?.queueBarVisible
      && JSON.stringify(x.rail?.visibleRoomChildren) === JSON.stringify(['rank-section', 'queue-bar']));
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
    report.failureState = Object.fromEntries(await Promise.all(browsers.map(async (b) => {
      try { return [b.name, await snap(b)]; } catch (snapshotError) { return [b.name, { error: String(snapshotError) }]; }
    })));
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
