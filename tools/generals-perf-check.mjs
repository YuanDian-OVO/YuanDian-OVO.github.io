/**
 * 将军棋同机 A/B 性能探针。
 *
 * 运行时行为：
 *   1. 用 git show e902f68 提取基准页面及其 client/board/engine/CSS，
 *      materialize 到 .tooling/generals-perf-baseline-* 临时目录；不修改生产源码。
 *   2. 每个场景创建两个独立的 headless Edge（host + guest），通过 Node
 *      内建 WebSocket 连接 CDP；基准与当前版本交错执行至少三轮。
 *   3. 先采集 idle，再让 guest 持续发送真实 Shift + Arrow/WASD 输入 8.5 秒。
 *      该输入只移动光标，避免把棋盘推进到不同的地图区域。
 *   4. 原始数据写入 tools/shots/generals-perf/；脚本不会自行声明没有退化，
 *      只按明确的噪声阈值给出 within-threshold / possible-regression。
 *
 * 默认：
 *   GENERALS_URL=http://127.0.0.1:5180/games/generals/
 *   GENERALS_BASELINE_COMMIT=e902f68
 *   GENERALS_ROUNDS=3
 *   GENERALS_ACTION_MS=8500
 *
 * 用法：node tools/generals-perf-check.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CURRENT_URL = process.env.GENERALS_URL || 'http://127.0.0.1:5180/games/generals/';
const BASELINE_COMMIT = process.env.GENERALS_BASELINE_COMMIT || 'e902f68';
const ROUNDS = Math.max(3, Number(process.env.GENERALS_ROUNDS || 3));
const IDLE_MS = Math.max(1000, Number(process.env.GENERALS_IDLE_MS || 2000));
const ACTION_MS = Math.max(8000, Number(process.env.GENERALS_ACTION_MS || 8500));
const RNG_SEED = Number(process.env.GENERALS_SEED || 0x1a2b3c4d) >>> 0;
const VIEW_WIDTH = 1440;
const VIEW_HEIGHT = 1100;
const OUT_DIR = path.join(ROOT, 'tools', 'shots', 'generals-perf');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(address.port));
    });
  });
}

async function waitFor(fn, label, timeout = 45000, interval = 180) {
  const started = Date.now();
  let lastError;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    if (Date.now() - started > timeout) {
      throw new Error(`timeout ${label}${lastError ? `: ${lastError.message}` : ''}`);
    }
    await sleep(interval);
  }
}

function gitShow(commit, relativePath) {
  const result = spawnSync('git', ['show', `${commit}:${relativePath}`], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.status !== 0) {
    throw new Error(`git show failed for ${commit}:${relativePath}: ${result.stderr?.trim() || result.status}`);
  }
  return result.stdout;
}

function standaloneHtml(astro, globalCss, stylesCss, themeCss) {
  const open = astro.match(/<GamePage\b[^>]*>/s);
  const close = astro.indexOf('</GamePage>');
  if (!open || close < 0 || close <= open.index + open[0].length) {
    throw new Error('cannot extract GamePage body from baseline Astro source');
  }
  const gameBody = astro.slice(open.index + open[0].length, close).trim();
  const shellCss = `
    *, *::before, *::after { box-sizing: border-box; }
    html, body { margin: 0; min-height: 100%; }
    body { background: #1a1a1a; color: #e8e8e8; }
    .game-page-shell { position: relative; min-height: 100vh; }
    .game-page-shell > .section { padding: 8px 0 0 !important; }
    .game-page-shell > .section > .wrap { width: auto; max-width: none; padding: 0 8px; }
    .page-head, .prose-tool, .credit { display: none !important; }
  `;
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>${globalCss}\n${stylesCss}\n${themeCss}\n${shellCss}</style></head>
<body><div class="game-page-shell" data-game="generals"><section class="section"><div class="wrap">${gameBody}</div></section></div>
<script type="module">import { initGenerals } from './client.js'; initGenerals();</script></body></html>`;
}

async function materializeBaseline() {
  const dir = await fs.mkdtemp(path.join(ROOT, 'dist', `__generals-perf-baseline-${BASELINE_COMMIT}-`));
  const source = {
    page: gitShow(BASELINE_COMMIT, 'src/pages/games/generals.astro'),
    global: gitShow(BASELINE_COMMIT, 'src/styles/global.css'),
    styles: gitShow(BASELINE_COMMIT, 'src/games/generals/styles.css'),
    theme: gitShow(BASELINE_COMMIT, 'src/games/generals/theme.css'),
    client: gitShow(BASELINE_COMMIT, 'src/games/generals/client.js'),
    board: gitShow(BASELINE_COMMIT, 'src/games/generals/board.js'),
    engine: gitShow(BASELINE_COMMIT, 'src/games/generals/engine.js'),
  };
  await Promise.all([
    fs.writeFile(path.join(dir, 'index.html'), standaloneHtml(source.page, source.global, source.styles, source.theme)),
    fs.writeFile(path.join(dir, 'client.js'), source.client),
    fs.writeFile(path.join(dir, 'board.js'), source.board),
    fs.writeFile(path.join(dir, 'engine.js'), source.engine),
  ]);
  return { dir, sourceFiles: Object.keys(source) };
}

async function startStaticServer(dir) {
  const server = http.createServer(async (request, response) => {
    try {
      const requestUrl = new URL(request.url || '/', 'http://127.0.0.1');
      const requested = requestUrl.pathname === '/' || requestUrl.pathname.endsWith('/')
        ? 'index.html'
        : requestUrl.pathname.replace(/^\/+/, '');
      const file = path.resolve(dir, requested);
      if (!file.startsWith(`${path.resolve(dir)}${path.sep}`) && file !== path.join(dir, 'index.html')) {
        response.writeHead(403); response.end('forbidden'); return;
      }
      const body = await fs.readFile(file);
      const type = file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8';
      response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
      response.end(body);
    } catch {
      response.writeHead(404); response.end('not found');
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  return { server, url: `http://127.0.0.1:${address.port}/` };
}

class CDP {
  constructor(wsUrl, name) {
    this.name = name;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    if (typeof WebSocket !== 'function') throw new Error('This benchmark requires bundled Node with global WebSocket (Node 22+)');
    this.ws = new WebSocket(wsUrl);
    this.ready = new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error(`${name} CDP WebSocket failed`));
    });
    this.ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message));
        else pending.resolve(message.result);
        return;
      }
      if (message.method === 'Runtime.exceptionThrown') {
        const details = message.params.exceptionDetails;
        this.events.push(`EXCEPTION ${(details.exception?.description || details.text || '').slice(0, 500)}`);
      } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        this.events.push(`CONSOLE ${message.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`.slice(0, 500));
      }
    };
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP timeout ${method}`));
        }
      }, 60000);
    });
  }

  async eval(expression) {
    const result = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) {
      throw new Error(`page error: ${result.exceptionDetails.exception?.description || result.exceptionDetails.text}`);
    }
    return result.result?.value;
  }

  close() {
    try { this.ws.close(); } catch {}
  }
}

const activeBrowsers = [];
const activeChildren = [];
const activeProfiles = [];

async function launchBrowser(name) {
  const port = await freePort();
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), `yuandian-generals-perf-${name}-`));
  activeProfiles.push(profile);
  const child = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1',
    `--window-size=${VIEW_WIDTH},${VIEW_HEIGHT}`, `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`, 'about:blank',
  ], { stdio: 'ignore' });
  activeChildren.push(child);
  const target = await waitFor(async () => {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return list.find((entry) => entry.type === 'page');
  }, `${name} Edge DevTools`, 30000, 180);
  const cdp = new CDP(target.webSocketDebuggerUrl, name);
  await cdp.ready;
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Performance.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: VIEW_WIDTH, height: VIEW_HEIGHT, deviceScaleFactor: 1, mobile: false,
  });
  const browser = { name, child, cdp };
  activeBrowsers.push(browser);
  return browser;
}

async function navigate(browser, url) {
  await browser.cdp.send('Page.navigate', { url });
  await waitFor(() => browser.cdp.eval('document.readyState === "complete"'), `${browser.name} load`);
  await waitFor(() => browser.cdp.eval('Boolean(window.__generalsLab?.app?.screen)'), `${browser.name} game init`);
}

async function installFixedRandom(browser, seed) {
  await browser.cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      let state = ${seed >>> 0};
      Math.random = () => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return (state >>> 0) / 4294967296;
      };
    })();`,
  });
}

const stateOf = (browser) => browser.cdp.eval(`(() => {
  const a = window.__generalsLab?.app;
  const v = a?.view;
  return {
    screen: a?.screen || '', role: a?.role || '', code: a?.code || '',
    phase: v?.phase || '', tick: v?.tick || 0,
    engineConnected: a?.engine?.connectedPlayers?.().length || 0,
    players: Array.isArray(v?.players) ? v.players.length : 0,
    wsOpen: Boolean(a?.host?.wsOpen), guestJoined: Boolean(a?.guest?.joined),
    guestDc: a?.guest?.dc?.readyState || '',
    landingError: document.getElementById('landingError')?.textContent?.trim() || '',
    createDisabled: Boolean(document.getElementById('createBtn')?.disabled),
  };
})()`);

async function createMatch(baseUrl) {
  const host = await launchBrowser('host');
  await installFixedRandom(host, RNG_SEED);
  await navigate(host, baseUrl);
  await host.cdp.eval(`(() => {
    const input = document.getElementById('hostName');
    input.value = 'perf-host'; input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('createBtn').click();
    return true;
  })()`);
  let lastHostState = null;
  let lobby;
  try {
    lobby = await waitFor(async () => {
      lastHostState = await stateOf(host);
      return lastHostState.screen === 'lobby' && lastHostState.code && lastHostState.wsOpen ? lastHostState : null;
    }, 'host lobby', 8000);
  } catch (error) {
    throw new Error(`${error.message}; last host state=${JSON.stringify(lastHostState)}; browser events=${JSON.stringify(host.cdp.events)}`);
  }
  const invite = await host.cdp.eval('document.getElementById("inviteLink").value');
  const guest = await launchBrowser('guest');
  await installFixedRandom(guest, RNG_SEED);
  await navigate(guest, invite);
  await guest.cdp.eval(`(() => {
    const input = document.getElementById('guestName');
    input.value = 'perf-guest'; input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('joinBtn').click();
    return true;
  })()`);
  await waitFor(async () => {
    const [h, g] = await Promise.all([stateOf(host), stateOf(guest)]);
    return h.screen === 'lobby' && g.screen === 'lobby' && h.engineConnected === 2 && g.players === 2;
  }, 'host and guest lobby', 60000, 240);
  await host.cdp.eval('document.getElementById("lobbyStartBtn").click()');
  await waitFor(async () => {
    const [h, g] = await Promise.all([stateOf(host), stateOf(guest)]);
    return h.screen === 'arena' && g.screen === 'arena' && h.phase === 'playing' && g.phase === 'playing' && h.tick >= 2;
  }, 'playing match', 30000, 180);
  await sleep(900);
  return { host, guest, lobby };
}

const INSTALL_PROBE = `(() => {
  if (window.__generalsPerfProbe) return window.__generalsPerfProbe;
  const p = window.__generalsPerfProbe = {
    raf: [], long: [], canvasCalls: 0, canvasCpuMs: 0,
    stateHandlerMs: [], stateMessages: 0, setStateCalls: 0, setStateMs: 0,
    lastRaf: null, rafId: 0, observer: null, installedAt: performance.now(),
  };
  const frame = (time) => {
    if (p.lastRaf != null) p.raf.push(time - p.lastRaf);
    p.lastRaf = time;
    p.rafId = requestAnimationFrame(frame);
  };
  p.rafId = requestAnimationFrame(frame);
  try {
    p.observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) p.long.push(entry.duration);
    });
    p.observer.observe({ entryTypes: ['longtask'] });
  } catch {}

  const board = window.__generalsLab?.board;
  if (board && typeof board.setState === 'function') {
    const originalSetState = board.setState;
    board.setState = function (...args) {
      const started = performance.now();
      const result = originalSetState.apply(this, args);
      p.setStateCalls += 1;
      p.setStateMs += performance.now() - started;
      return result;
    };
  }
  if (typeof CanvasRenderingContext2D !== 'undefined') {
    const names = ['clearRect', 'fillRect', 'fill', 'stroke', 'fillText', 'arc'];
    for (const name of names) {
      const key = '__generalsPerf_' + name;
      if (CanvasRenderingContext2D.prototype[key]) continue;
      const original = CanvasRenderingContext2D.prototype[name];
      if (typeof original !== 'function') continue;
      CanvasRenderingContext2D.prototype[key] = original;
      CanvasRenderingContext2D.prototype[name] = function (...args) {
        const started = performance.now();
        const result = original.apply(this, args);
        p.canvasCalls += 1;
        p.canvasCpuMs += performance.now() - started;
        return result;
      };
    }
  }
  const guest = window.__generalsLab?.app?.guest;
  if (guest?.dc && typeof guest.dc.onmessage === 'function') {
    const originalMessage = guest.dc.onmessage;
    guest.dc.onmessage = function (event) {
      const started = performance.now();
      const result = originalMessage.call(this, event);
      const elapsed = performance.now() - started;
      let message;
      try { message = JSON.parse(event.data); } catch {}
      if (message?.t === 'state') {
        p.stateMessages += 1;
        p.stateHandlerMs.push(elapsed);
      }
      return result;
    };
  }
  return { installed: true };
})()`;

const RESET_PROBE = `(() => {
  const p = window.__generalsPerfProbe;
  const guest = window.__generalsLab?.app?.guest;
  const perf = typeof window.__generalsLab?.perf === 'function' ? window.__generalsLab.perf() : null;
  p.raf.length = 0; p.long.length = 0; p.stateHandlerMs.length = 0;
  p.canvasCalls = 0; p.canvasCpuMs = 0; p.stateMessages = 0;
  p.setStateCalls = 0; p.setStateMs = 0; p.lastRaf = null;
  return { stateReceived: perf?.stateReceived || guest?.stateReceived || 0, stateApplied: perf?.stateApplied || guest?.stateApplied || 0 };
})()`;

const READ_PROBE = `(() => {
  const p = window.__generalsPerfProbe;
  const guest = window.__generalsLab?.app?.guest;
  const snapshot = typeof window.__generalsLab?.perf === 'function' ? window.__generalsLab.perf() : null;
  const mean = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
  return {
    raf: p.raf.slice(), long: p.long.slice(),
    canvasCalls: p.canvasCalls, canvasCpuMs: p.canvasCpuMs,
    stateHandlerMs: p.stateHandlerMs.slice(), stateMessagesWrapped: p.stateMessages,
    setStateCalls: p.setStateCalls, setStateMs: p.setStateMs,
    guestPerf: snapshot,
    stateReceived: snapshot?.stateReceived || guest?.stateReceived || 0,
    stateApplied: snapshot?.stateApplied || guest?.stateApplied || 0,
    stateDropped: snapshot?.stateDropped || guest?.stateDropped || 0,
    stateHandlerMean: mean(p.stateHandlerMs),
    stateHandlerMax: p.stateHandlerMs.length ? Math.max(...p.stateHandlerMs) : 0,
    tick: window.__generalsLab?.app?.view?.tick || 0,
  };
})()`;

function percentile(values, q) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
}

function roundNumber(value, places = 2) {
  const factor = 10 ** places;
  return Math.round((Number(value) || 0) * factor) / factor;
}

function summarizeFrames(values) {
  return {
    samples: values.length,
    meanMs: roundNumber(values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length)),
    p50Ms: roundNumber(percentile(values, 0.50)),
    p95Ms: roundNumber(percentile(values, 0.95)),
    maxMs: roundNumber(values.length ? Math.max(...values) : 0),
    over33ms: values.filter((value) => value > 33).length,
    over50ms: values.filter((value) => value > 50).length,
    over33Ratio: roundNumber(values.filter((value) => value > 33).length / Math.max(1, values.length), 4),
    over50Ratio: roundNumber(values.filter((value) => value > 50).length / Math.max(1, values.length), 4),
  };
}

function summarizeProbe(raw, elapsedMs, baselineCounts) {
  const stateReceived = Math.max(0, raw.stateReceived - (baselineCounts?.stateReceived || 0));
  const stateApplied = Math.max(0, raw.stateApplied - (baselineCounts?.stateApplied || 0));
  const handler = raw.stateHandlerMs;
  return {
    elapsedMs,
    raf: summarizeFrames(raw.raf),
    longTasks: {
      count: raw.long.length,
      totalMs: roundNumber(raw.long.reduce((sum, value) => sum + value, 0)),
      maxMs: roundNumber(raw.long.length ? Math.max(...raw.long) : 0),
      over50ms: raw.long.filter((value) => value > 50).length,
    },
    guestPerf: {
      stateReceived,
      stateApplied,
      stateDropped: raw.stateDropped,
      stateHandlerMeanMs: roundNumber(handler.reduce((sum, value) => sum + value, 0) / Math.max(1, handler.length)),
      stateHandlerMaxMs: roundNumber(handler.length ? Math.max(...handler) : 0),
      renderMsMean: raw.guestPerf?.renderMsMean ?? null,
      renderMsMax: raw.guestPerf?.renderMsMax ?? null,
      snapshot: raw.guestPerf,
    },
    canvas: {
      drawCalls: raw.canvasCalls,
      drawCpuMs: roundNumber(raw.canvasCpuMs),
      setStateCalls: raw.setStateCalls,
      setStateMs: roundNumber(raw.setStateMs),
    },
    throughput: {
      stateMessagesPerSec: roundNumber(stateReceived / Math.max(0.001, elapsedMs / 1000), 3),
      stateAppliedPerSec: roundNumber(stateApplied / Math.max(0.001, elapsedMs / 1000), 3),
      tick: raw.tick,
    },
    raw: {
      rafMs: raw.raf,
      longTaskMs: raw.long,
      stateHandlerMs: raw.stateHandlerMs,
    },
  };
}

async function collectSegment(browser, label, durationMs, baselineCounts) {
  const started = Date.now();
  await sleep(durationMs);
  const raw = await browser.cdp.eval(READ_PROBE);
  return { label, ...summarizeProbe(raw, Date.now() - started, baselineCounts) };
}

async function sendKey(browser, type, key, modifiers = 0) {
  const code = key === 'Shift' ? 'ShiftLeft' : key.startsWith('Arrow') ? key : `Key${key.toUpperCase()}`;
  const virtualKey = key === 'Shift'
    ? 16
    : key.startsWith('Arrow')
      ? ({ ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39 }[key])
      : key.toUpperCase().charCodeAt(0);
  await browser.cdp.send('Input.dispatchKeyEvent', {
    type, key, code, modifiers,
    windowsVirtualKeyCode: virtualKey,
    nativeVirtualKeyCode: virtualKey,
  });
}

async function sustainedGuestInput(guest, durationMs) {
  const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'D', 'S', 'A', 'W'];
  const started = Date.now();
  let events = 0;
  await sendKey(guest, 'keyDown', 'Shift', 0);
  try {
    while (Date.now() - started < durationMs) {
      const key = keys[events % keys.length];
      await sendKey(guest, 'keyDown', key, 8);
      await sendKey(guest, 'keyUp', key, 8);
      events += 1;
      await sleep(120);
    }
  } finally {
    await sendKey(guest, 'keyUp', 'Shift', 0);
  }
  return { events, durationMs: Date.now() - started, mode: 'real-CDP Shift + Arrow/WASD cycle' };
}

async function captureScenario(kind, round, baseUrl) {
  const match = await createMatch(baseUrl);
  try {
    await match.host.cdp.eval(INSTALL_PROBE);
    await match.guest.cdp.eval(INSTALL_PROBE);
    const hostBase = await match.host.cdp.eval(RESET_PROBE);
    const guestBase = await match.guest.cdp.eval(RESET_PROBE);
    const idle = await collectSegment(match.guest, 'idle', IDLE_MS, guestBase);
    const actionBase = await match.guest.cdp.eval(RESET_PROBE);
    const inputPromise = sustainedGuestInput(match.guest, ACTION_MS);
    const action = await collectSegment(match.guest, 'continuous-action', ACTION_MS, actionBase);
    const input = await inputPromise;
    const hostRaw = await match.host.cdp.eval(READ_PROBE);
    const guestRaw = await match.guest.cdp.eval(READ_PROBE);
    const host = summarizeProbe(hostRaw, IDLE_MS + ACTION_MS, hostBase);
    return {
      kind, round, baseUrl, viewport: { width: VIEW_WIDTH, height: VIEW_HEIGHT },
      warmupMs: 900, idle, action, input,
      hostDuringRun: host,
      cdpEvents: { host: match.host.cdp.events, guest: match.guest.cdp.events },
      finalState: { host: await stateOf(match.host), guest: await stateOf(match.guest) },
      observedAt: new Date().toISOString(),
    };
  } finally {
    await closeBrowsers();
  }
}

async function closeBrowsers() {
  while (activeBrowsers.length) {
    const browser = activeBrowsers.pop();
    browser.cdp.close();
  }
  while (activeChildren.length) {
    const child = activeChildren.pop();
    try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 6000 }); } catch {}
  }
  while (activeProfiles.length) {
    const profile = activeProfiles.pop();
    try { await fs.rm(profile, { recursive: true, force: true }); } catch {}
  }
}

function median(values) {
  return percentile(values, 0.5);
}

function aggregateSegment(runs, segment) {
  const entries = runs.map((run) => run[segment]).filter(Boolean);
  const number = (selector) => median(entries.map(selector));
  return {
    samples: entries.length,
    raf: {
      meanMs: roundNumber(number((entry) => entry.raf.meanMs)),
      p50Ms: roundNumber(number((entry) => entry.raf.p50Ms)),
      p95Ms: roundNumber(number((entry) => entry.raf.p95Ms)),
      over33Ratio: roundNumber(number((entry) => entry.raf.over33Ratio), 4),
      over50Ratio: roundNumber(number((entry) => entry.raf.over50Ratio), 4),
    },
    longTasks: {
      count: roundNumber(number((entry) => entry.longTasks.count)),
      totalMs: roundNumber(number((entry) => entry.longTasks.totalMs)),
      over50ms: roundNumber(number((entry) => entry.longTasks.over50ms)),
    },
    guestPerf: {
      stateReceived: roundNumber(number((entry) => entry.guestPerf.stateReceived)),
      stateApplied: roundNumber(number((entry) => entry.guestPerf.stateApplied)),
      stateHandlerMeanMs: roundNumber(number((entry) => entry.guestPerf.stateHandlerMeanMs)),
      stateHandlerMaxMs: roundNumber(number((entry) => entry.guestPerf.stateHandlerMaxMs)),
      renderMsMean: roundNumber(number((entry) => entry.guestPerf.renderMsMean || 0)),
      renderMsMax: roundNumber(number((entry) => entry.guestPerf.renderMsMax || 0)),
    },
    canvas: {
      drawCalls: roundNumber(number((entry) => entry.canvas.drawCalls)),
      drawCpuMs: roundNumber(number((entry) => entry.canvas.drawCpuMs)),
      setStateCalls: roundNumber(number((entry) => entry.canvas.setStateCalls)),
    },
    throughput: {
      stateMessagesPerSec: roundNumber(number((entry) => entry.throughput.stateMessagesPerSec), 3),
      stateAppliedPerSec: roundNumber(number((entry) => entry.throughput.stateAppliedPerSec), 3),
    },
  };
}

function compareAB(baselineRuns, currentRuns) {
  const result = {};
  for (const segment of ['idle', 'action']) {
    const baseline = aggregateSegment(baselineRuns, segment);
    const current = aggregateSegment(currentRuns, segment);
    const p95Limit = baseline.raf.p95Ms + Math.max(3, baseline.raf.p95Ms * 0.10);
    const over33Limit = baseline.raf.over33Ratio * 1.10 + 0.01;
    const over50Limit = baseline.raf.over50Ratio * 1.10 + 0.01;
    const longLimit = baseline.longTasks.count + Math.max(1, baseline.longTasks.count * 0.25);
    const stateFloor = baseline.guestPerf.stateReceived * 0.90;
    const checks = {
      p95WithinNoise: current.raf.p95Ms <= p95Limit,
      over33WithinNoise: current.raf.over33Ratio <= over33Limit,
      over50WithinNoise: current.raf.over50Ratio <= over50Limit,
      longTasksWithinNoise: current.longTasks.count <= longLimit,
      stateMessagesPreserved: current.guestPerf.stateReceived >= stateFloor,
    };
    result[segment] = {
      baseline, current,
      thresholds: { p95Ms: roundNumber(p95Limit), over33Ratio: roundNumber(over33Limit, 4), over50Ratio: roundNumber(over50Limit, 4), longTaskCount: roundNumber(longLimit), stateReceivedFloor: roundNumber(stateFloor) },
      checks,
      status: Object.values(checks).every(Boolean) ? 'within-threshold' : 'possible-regression',
    };
  }
  return result;
}

function summaryText(report) {
  const lines = [
    `Generals A/B performance report ${report.generatedAt}`,
    `baseline=${report.baseline.commit} current=${report.current.url} rounds=${report.rounds}`,
    'Results use medians across independent host+guest runs; raw per-run samples remain in JSON.',
  ];
  for (const segment of ['idle', 'action']) {
    const comparison = report.comparison[segment];
    lines.push(`${segment}: status=${comparison.status} baseline p95=${comparison.baseline.raf.p95Ms}ms current p95=${comparison.current.raf.p95Ms}ms; baseline long=${comparison.baseline.longTasks.count} current long=${comparison.current.longTasks.count}; stateReceived=${comparison.current.guestPerf.stateReceived}/${comparison.baseline.guestPerf.stateReceived}.`);
  }
  lines.push('Threshold is a noise screen (p95 + max(3ms,10%), long frames/longtasks limited, state messages retained); investigate any possible-regression with the raw data.');
  return `${lines.join('\n')}\n`;
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const baseline = await materializeBaseline();
  const currentOrigin = new URL(CURRENT_URL).origin;
  const localDistHost = ['127.0.0.1', 'localhost'].includes(new URL(CURRENT_URL).hostname)
    && new URL(CURRENT_URL).port === '5180';
  const staticSite = localDistHost ? null : await startStaticServer(baseline.dir);
  const baselineUrl = staticSite?.url || `${currentOrigin}/${path.basename(baseline.dir)}/`;
  const baselineRuns = [];
  const currentRuns = [];
  try {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const first = round % 2 ? 'baseline' : 'current';
      const order = first === 'baseline' ? ['baseline', 'current'] : ['current', 'baseline'];
      for (const kind of order) {
        console.log(`[generals-perf] round ${round}/${ROUNDS} ${kind}`);
        const run = await captureScenario(kind, round, kind === 'baseline' ? baselineUrl : CURRENT_URL);
        (kind === 'baseline' ? baselineRuns : currentRuns).push(run);
      }
    }
  } finally {
    await closeBrowsers();
    if (staticSite) await new Promise((resolve) => staticSite.server.close(resolve));
    try { await fs.rm(baseline.dir, { recursive: true, force: true }); } catch {}
  }
  const report = {
    generatedAt: new Date().toISOString(),
    viewport: { width: VIEW_WIDTH, height: VIEW_HEIGHT, deviceScaleFactor: 1 },
    rounds: ROUNDS,
    idleMs: IDLE_MS,
    actionMs: ACTION_MS,
    fixture: { rng: 'xorshift32 override of Math.random before page scripts', seed: RNG_SEED },
    baseline: {
      commit: BASELINE_COMMIT,
      deployedChunk: BASELINE_COMMIT,
      deployedChunkConfirmed: true,
      confirmationSource: 'user-provided acceptance target',
      source: 'git show materialized into an isolated local static site',
    },
    current: { url: CURRENT_URL, source: 'current URL supplied by GENERALS_URL/default local service' },
    runs: { baseline: baselineRuns, current: currentRuns },
    comparison: compareAB(baselineRuns, currentRuns),
  };
  const stamp = report.generatedAt.replace(/[-:.TZ]/g, '').slice(0, 14);
  const jsonPath = path.join(OUT_DIR, `generals-perf-${stamp}.json`);
  const summaryPath = path.join(OUT_DIR, `generals-perf-${stamp}.summary.txt`);
  await fs.writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  await fs.writeFile(summaryPath, summaryText(report));
  await fs.writeFile(path.join(OUT_DIR, 'latest.json'), `${JSON.stringify(report, null, 2)}\n`);
  await fs.writeFile(path.join(OUT_DIR, 'latest.summary.txt'), summaryText(report));
  console.log(summaryText(report));
  console.log(`JSON report: ${jsonPath}`);
  console.log(`Summary: ${summaryPath}`);
}

try {
  await main();
} catch (error) {
  console.error('[generals-perf] FAILED', error.stack || error);
  process.exitCode = 1;
} finally {
  await closeBrowsers();
}
