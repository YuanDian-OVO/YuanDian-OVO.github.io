/**
 * 阿瓦隆真浏览器验收（5 人完整一局）。
 *
 * 用法：node realtime/test/avalon-e2e.mjs
 * 默认打开 http://127.0.0.1:5180/games/avalon/（先跑 node tools/serve.js 5180）。
 * 可用 AVALON_URL 覆盖地址，例如 https://yuandian-ovo.ccwu.cc/games/avalon/。
 *
 * 五个独立 Edge 配置：房主 + 4 位来客。流程只通过页面 UI 操作，
 * 观察窗口：window.__avalonLab.app（只读）。覆盖：
 * 建房、邀请加入、聊天双向上行、发牌夜晚、夜眼信息、隐藏身份、
 * 三轮组队→投票→任务、刺客面板、刺错→好人胜利、再来一局、回到大厅。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PAGE_URL = process.env.AVALON_URL || 'http://127.0.0.1:5180/games/avalon/';
const SHOTS = path.join(HERE, 'shots');
const VIEW_WIDTH = Number(process.env.AVALON_WIDTH || 1440);
const VIEW_HEIGHT = Number(process.env.AVALON_HEIGHT || 1100);
const BAD_ROLES = new Set(['莫甘娜', '刺客', '爪牙']);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const report = {
  ok: false,
  url: PAGE_URL,
  startedAt: new Date().toISOString(),
  checks: {},
  layouts: [],
  screenshots: {},
  console: [],
};
const checks = report.checks;
function check(name, condition) {
  checks[name] = Boolean(condition);
  console.log((condition ? '✓ ' : '✗ ') + name);
  return Boolean(condition);
}

async function waitFor(fn, { timeout = 30000, interval = 160, label = 'condition' } = {}) {
  const started = Date.now();
  let last;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    if (Date.now() - started > timeout) {
      throw new Error('等待超时：' + label + (last ? ' (' + last.message + ')' : ''));
    }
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
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('CDP 超时：' + method));
        }
      }, 30000);
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      throw new Error('页面脚本异常：' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    }
    return r.result.value;
  }
  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

const browsers = [];
const profiles = [];
const children = [];

async function launchBrowser(name) {
  const port = await freePort();
  const profile = await fsp.mkdtemp(path.join(os.tmpdir(), 'yuandian-avalon-e2e-' + name + '-'));
  profiles.push(profile);
  const child = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding', '--disable-features=WebRtcHideLocalIpsWithMdns',
    `--window-size=${VIEW_WIDTH},${VIEW_HEIGHT}`, `--user-data-dir=${profile}`,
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
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEW_WIDTH, height: VIEW_HEIGHT, deviceScaleFactor: 1, mobile: false });
  return browser;
}

async function navigate(browser) {
  const { cdp } = browser;
  await cdp.send('Page.navigate', { url: PAGE_URL });
  await waitFor(async () => (await cdp.eval('document.readyState')) === 'complete', { label: browser.name + ' load' });
  await waitFor(async () => cdp.eval('!!(window.__avalonLab && window.__avalonLab.app && window.__avalonLab.app.screen === "landing")'), {
    timeout: 25000,
    label: browser.name + ' Avalon init',
  });
}

async function screenshot(browser, name) {
  try {
    const metrics = await browser.cdp.send('Page.getLayoutMetrics');
    const size = metrics.cssContentSize;
    const result = await browser.cdp.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: Math.ceil(size.width), height: Math.ceil(size.height), scale: 1 },
    });
    const file = path.join(SHOTS, name);
    await fsp.writeFile(file, Buffer.from(result.data, 'base64'));
    report.screenshots[name] = { width: size.width, height: size.height, bytes: (await fsp.stat(file)).size };
  } catch (error) {
    report.screenshots[name] = { error: error.message };
  }
}

const SNAPSHOT = `(() => {
  const lab = window.__avalonLab;
  if (!lab) return null;
  const a = lab.app;
  const v = a.view;
  const byId = (id) => document.getElementById(id);
  return {
    role: a.role || null, screen: a.screen || '', code: a.code || '',
    wsOpen: !!(a.host && a.host.wsOpen), wsState: a.host ? a.host.wsState : '',
    peers: a.host ? Array.from(a.host.peers.values()).map((p) => ({ id: p.id, joined: !!p.joined, dc: p.dc ? p.dc.readyState : '' })) : [],
    guest: a.guest ? { joined: !!a.guest.joined, dcOpen: !!a.guest.dcOpen, failure: a.guest.failure || '', wsOpen: !!a.guest.wsOpen, dcState: a.guest.dc ? a.guest.dc.readyState : '' } : null,
    phase: v ? v.phase : '', round: v ? v.round : 0,
    leaderId: v ? v.leaderId : '', teamSize: v ? v.teamSize : 0,
    proposedTeam: v ? (v.proposedTeam || []) : [], votes: v ? (v.votes || []) : [], missionVotes: v ? (v.missionVotes || []) : [],
    successCount: v ? v.successCount : 0, failCount: v ? v.failCount : 0, rejectCount: v ? v.rejectCount : 0,
    winner: v ? v.winner || '' : '', me: v ? v.me : null, isHost: v ? !!v.isHost : false,
    players: v ? (v.players || []).map((p) => ({ id: p.id, name: p.name, number: p.number })) : [],
    chatCount: v ? (v.chat || []).length : 0, historyCount: v ? (v.history || []).length : 0,
    roleHidden: !!a.roleHidden, assassinOpen: !!a.assassinOpen, assassinTarget: a.assassinTarget || '',
    teamPick: a.teamPick ? Array.from(a.teamPick) : [],
    daggerHidden: byId('avDaggerBtn') ? byId('avDaggerBtn').hidden : null,
    assassinModalHidden: byId('avAssassinModal') ? byId('avAssassinModal').hidden : null,
    assassinOptions: document.querySelectorAll('input[name="av-assassin-target"]').length,
    phaseTitle: byId('avPhaseTitle') ? byId('avPhaseTitle').textContent : '',
    roleText: byId('avRoleCard') ? byId('avRoleCard').innerText : '',
    nightText: byId('avNightInfo') ? byId('avNightInfo').innerText : '',
    chatText: byId('avChatList') ? byId('avChatList').innerText : '',
    revealRows: document.querySelectorAll('#avAction .av-reveal-row').length,
    seatRows: document.querySelectorAll('#avSeats .av-seat').length,
  };
})()`;

async function snap(browser) {
  return browser.cdp.eval(SNAPSHOT);
}

const LAYOUT_AUDIT = `(() => {
  const vw = window.innerWidth;
  const root = document.documentElement;
  const candidates = Array.from(document.querySelectorAll('button, a[href], input, select, textarea'));
  const visible = candidates.filter((el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
  });
  const offscreen = visible.filter((el) => {
    const r = el.getBoundingClientRect();
    return r.left < -1 || r.right > vw + 1;
  }).slice(0, 8).map((el) => ({
    tag: el.tagName, id: el.id, text: (el.innerText || el.value || '').slice(0, 24),
    left: Math.round(el.getBoundingClientRect().left), right: Math.round(el.getBoundingClientRect().right),
  }));
  return {
    vw, docW: root.scrollWidth, bodyW: document.body.scrollWidth,
    horizontalOverflow: root.scrollWidth > vw + 1 || document.body.scrollWidth > vw + 1,
    offscreen,
  };
})()`;

async function auditLayout(browser, label, required = true) {
  const result = await browser.cdp.eval(LAYOUT_AUDIT);
  report.layouts.push({ label, name: browser.name, ...result });
  if (required) {
    check('no horizontal overflow or offscreen controls at ' + label,
      !result.horizontalOverflow && result.offscreen.length === 0);
  }
  return result;
}

async function fill(browser, id, value) {
  const ok = await browser.cdp.eval(`(() => {
    const el = document.getElementById(${JSON.stringify(id)});
    if (!el) return false;
    el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  if (!ok) throw new Error('找不到输入框 #' + id + '（' + browser.name + '）');
}

async function click(browser, selector) {
  return browser.cdp.eval(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.click();
    return true;
  })()`);
}

async function submitChat(browser, text) {
  return browser.cdp.eval(`(() => {
    const input = document.getElementById('avChatInput');
    if (!input) return false;
    input.value = ${JSON.stringify(text)};
    document.getElementById('avChatForm').requestSubmit();
    return true;
  })()`);
}

let host;
let guests = [];
let all = [];

try {
  await fsp.mkdir(SHOTS, { recursive: true });
  host = await launchBrowser('host');
  await navigate(host);
  let s = await snap(host);
  check('Avalon page boots to the landing screen', s.screen === 'landing' && s.role === null);
  check('landing has both create and join controls', await host.cdp.eval("!!document.getElementById('createBtn') && !!document.getElementById('joinBtn')"));
  await auditLayout(host, 'landing');
  await screenshot(host, 'avalon-landing-1440.png');

  await fill(host, 'hostName', 'HostAlpha');
  await click(host, '#createBtn');
  const created = await waitFor(async () => {
    const x = await snap(host);
    return x.role === 'host' && x.code && x.screen === 'room' ? x : null;
  }, { timeout: 20000, label: 'host creates a room' });
  report.room = created.code;
  check('host gets six-character room code', /^[2-9A-HJ-NP-Z]{6}$/.test(created.code));
  const online = await waitFor(async () => {
    const x = await snap(host);
    return x.wsOpen && x.wsState === 'open' ? x : null;
  }, { timeout: 20000, label: 'host signaling socket opens' });
  check('host signaling socket reaches open state', online.wsOpen === true);

  for (let i = 1; i <= 4; i++) {
    const guest = await launchBrowser('guest' + i);
    await navigate(guest);
    await fill(guest, 'guestName', 'Guest' + i);
    await fill(guest, 'joinCode', report.room);
    await click(guest, '#joinBtn');
    const joined = await waitFor(async () => {
      const x = await snap(guest);
      if (x.screen === 'room' && x.guest?.joined && x.guest?.dcOpen) return x;
      if (x.guest?.failure) return { failure: x.guest.failure };
      return null;
    }, { timeout: 45000, label: 'guest' + i + ' direct join' });
    if (joined.failure) throw new Error('guest' + i + ' 入座失败：' + joined.failure);
    guests.push(guest);
    check('guest' + i + ' joins through WebRTC DataChannel', joined.guest.joined && joined.guest.dcOpen && joined.screen === 'room');
    await waitFor(async () => {
      const x = await snap(guest);
      return x.players.length === i + 1 && x.phase === 'waiting' ? x : null;
    }, { timeout: 15000, label: 'guest' + i + ' receives waiting view' });
    await waitFor(async () => {
      const x = await snap(host);
      return x.players.length === i + 1 && x.peers.filter((p) => p.joined).length === i ? x : null;
    }, { timeout: 15000, label: 'host sees guest' + i + ' seated' });
  }

  all = [host, ...guests];
  const lobby = await Promise.all(all.map((b) => snap(b)));
  check('five seats are occupied', lobby.every((x) => x.players.length === 5 && x.seatRows === 5));
  check('player numbers are 1 through 5', JSON.stringify(lobby[0].players.map((p) => p.number)) === JSON.stringify([1, 2, 3, 4, 5]));
  check('all five names reached every browser', lobby.every((x) => x.players.map((p) => p.name).join('|') === 'HostAlpha|Guest1|Guest2|Guest3|Guest4'));
  check('host holds four connected direct peers', lobby[0].peers.length === 4 && lobby[0].peers.every((p) => p.joined && p.dc === 'open'));
  check('guests report direct channel open', lobby.slice(1).every((x) => x.guest?.joined && x.guest?.dcOpen && x.guest?.dcState === 'open'));
  check('every guest is waiting for the host to deal', lobby.slice(1).every((x) => /等房主/.test(x.phaseTitle)));
  check('host sees start-game button enabled with five players', await host.cdp.eval("(() => { const b = document.querySelector('[data-av-action=\"start-game\"]'); return !!b && !b.disabled; })()"));
  await auditLayout(host, 'lobby (host)');
  await auditLayout(guests[0], 'lobby (guest)');
  await screenshot(host, 'avalon-lobby-1440.png');

  await submitChat(host, '欢迎来到阿瓦隆');
  const afterHostChat = await waitFor(async () => {
    const xs = await Promise.all(all.map((b) => snap(b)));
    return xs.every((x) => x.chatCount >= 1) ? xs : null;
  }, { timeout: 8000, label: 'host chat arrives at all browsers' });
  check('host chat is rendered for all five players', afterHostChat.every((x) => x.chatText.includes('欢迎来到阿瓦隆')));
  await submitChat(guests[0], '收到，开始吧');
  const afterGuestChat = await waitFor(async () => {
    const xs = await Promise.all(all.map((b) => snap(b)));
    return xs.every((x) => x.chatCount >= 2) ? xs : null;
  }, { timeout: 8000, label: 'guest chat arrives at all browsers' });
  check('guest chat travels up the DataChannel to everyone', afterGuestChat.every((x) => x.chatText.includes('收到，开始吧')));

  await click(host, '[data-av-action="start-game"]');
  const nightStates = await waitFor(async () => {
    const xs = await Promise.all(all.map((b) => snap(b)));
    return xs.every((x) => x.phase === 'night') ? xs : null;
  }, { timeout: 4000, interval: 80, label: 'all five players enter night' });
  check('starting deals every browser a private night view', nightStates.every((x) => x.me?.role));
  const rolePairs = await host.cdp.eval('Array.from(window.__avalonLab.app.engine.roles.entries())');
  const roles = Object.fromEntries(rolePairs);
  const numberById = Object.fromEntries(lobby[0].players.map((p) => [p.id, p.number]));
  const fiveRoles = rolePairs.map(([, r]) => r).sort().join('|');
  check('five-player deck is Merlin|Percival|loyal|Morgana|Assassin',
    fiveRoles === ['忠臣', '刺客', '梅林', '派西维尔', '莫甘娜'].sort().join('|'));
  check('each player sees only their own dealt role', nightStates.every((x) => !x.me?.role || x.me.role === roles[x.me.id]));
  const merlinState = nightStates.find((x) => x.me?.role === '梅林');
  const badNumbers = Object.entries(roles).filter(([, r]) => BAD_ROLES.has(r)).map(([id]) => numberById[id]);
  check('Merlin is shown both bad players numbers', merlinState && badNumbers.every((n) => merlinState.nightText.includes(String(n))));
  const loyalState = nightStates.find((x) => x.me?.role === '忠臣');
  check('loyal player sees no night information', loyalState && loyalState.nightText.includes('你没有夜晚信息'));
  await screenshot(host, 'avalon-night-1440.png');

  await click(host, '#avHideRole');
  let hidden = await snap(host);
  check('hide-role button masks the identity card', hidden.roleHidden === true && hidden.roleText.includes('身份已隐藏'));
  await click(host, '#avHideRole');
  hidden = await snap(host);
  check('showing the identity again restores it', hidden.roleHidden === false && hidden.roleText.includes(roles['host'] ?? ''));

  async function waitTeamSelect(round) {
    return waitFor(async () => {
      const xs = await Promise.all(all.map((b) => snap(b)));
      return xs.every((x) => x.phase === 'team_select' && x.round === round) ? xs : null;
    }, { timeout: 12000, label: 'round ' + round + ' team selection' });
  }

  async function waitVote(round, teamIds) {
    return waitFor(async () => {
      const xs = await Promise.all(all.map((b) => snap(b)));
      return xs.every((x) => x.phase === 'vote' && x.round === round && teamIds.every((id) => x.proposedTeam.includes(id))) ? xs : null;
    }, { timeout: 8000, label: 'round ' + round + ' vote' });
  }

  async function castActions(selector, phase, needsVote) {
    const done = new Set();
    await waitFor(async () => {
      const xs = await Promise.all(all.map((b) => snap(b)));
      for (let i = 0; i < all.length; i++) {
        const x = xs[i];
        if (x.phase !== phase) continue;
        if (!needsVote(x)) continue;
        const id = x.me.id;
        if (x.votes.includes(id) || x.missionVotes.includes(id) || done.has(id)) continue;
        if (await click(all[i], selector)) done.add(id);
      }
      const h = await snap(host);
      return h.phase !== phase ? true : null;
    }, { timeout: 15000, interval: 220, label: phase + ' actions' });
  }

  for (let round = 1; round <= 3; round++) {
    const states = await waitTeamSelect(round);
    const leaderId = states[0].leaderId;
    const leaderIndex = states.findIndex((x) => x.me.id === leaderId);
    if (leaderIndex < 0) throw new Error('找不到本轮队长');
    const leader = all[leaderIndex];
    const leaderInfo = states[leaderIndex].me;
    const teamSize = states[0].teamSize;
    const goodIds = Object.entries(roles).filter(([, r]) => !BAD_ROLES.has(r)).map(([id]) => id)
      .sort((a, b) => numberById[a] - numberById[b]);
    const teamIds = goodIds.slice(0, teamSize);
    check('round ' + round + ': player ' + leaderInfo.number + ' leads a team of ' + teamSize, teamIds.length === teamSize);

    const picked = await leader.cdp.eval(`(() => {
      const ids = ${JSON.stringify(teamIds)};
      for (const id of ids) {
        const input = Array.from(document.querySelectorAll('input[data-team-id]')).find((x) => x.getAttribute('data-team-id') === id);
        if (!input) return 'missing:' + id;
        if (!input.checked) input.click();
      }
      return 'ok';
    })()`);
    check('round ' + round + ': leader can tick every team member', picked === 'ok');
    await waitFor(async () => {
      const x = await snap(leader);
      return x.teamPick.length === teamSize ? x : null;
    }, { timeout: 4000, label: 'leader team pick complete' });
    const pickedState = await snap(leader);
    check('round ' + round + ': leader selection matches chosen team', teamIds.every((id) => pickedState.teamPick.includes(id)));
    check('round ' + round + ': submit-team is enabled once the team is full', await leader.cdp.eval("(() => { const b = document.querySelector('[data-av-action=\"submit-team\"]'); return !!b && !b.disabled; })()"));
    await click(leader, '[data-av-action="submit-team"]');
    await waitVote(round, teamIds);
    check('round ' + round + ': proposed team reaches every browser', true);
    await screenshot(host, 'avalon-round' + round + '-vote-1440.png');
    await castActions('[data-av-action="vote"][data-value="yes"]', 'vote', (x) => true);
    await waitFor(async () => {
      const xs = await Promise.all(all.map((b) => snap(b)));
      return xs.every((x) => x.phase === 'mission' && x.round === round) ? xs : null;
    }, { timeout: 8000, label: 'round ' + round + ' mission begins' });
    check('round ' + round + ': unanimous approval starts the mission', true);
    await screenshot(host, 'avalon-round' + round + '-mission-1440.png');
    await castActions('[data-av-action="mission"][data-value="success"]', 'mission', (x) => teamIds.includes(x.me.id));
    const afterRound = await waitFor(async () => {
      const xs = await Promise.all(all.map((b) => snap(b)));
      const expected = round < 3 ? 'team_select' : 'assassinate';
      const nextRound = round < 3 ? round + 1 : round;
      return xs.every((x) => x.phase === expected && x.successCount === round && x.failCount === 0 && x.round === nextRound) ? xs : null;
    }, { timeout: 12000, label: 'round ' + round + ' result applied' });
    check('round ' + round + ': mission succeeds and success count is ' + round, afterRound.every((x) => x.successCount === round && x.failCount === 0 && x.rejectCount === 0));
  }

  const finalStates = await waitFor(async () => {
    const xs = await Promise.all(all.map((b) => snap(b)));
    return xs.every((x) => x.phase === 'assassinate' && x.successCount === 3) ? xs : null;
  }, { timeout: 8000, label: 'assassinate phase after three successes' });
  const assassinIndex = finalStates.findIndex((x) => x.me.role === '刺客');
  if (assassinIndex < 0) throw new Error('找不到刺客座位');
  const assassin = all[assassinIndex];
  check('assassin sees the dagger button; others do not', finalStates.every((x, i) => (i === assassinIndex ? x.daggerHidden === false : x.daggerHidden === true)));
  await screenshot(host, 'avalon-assassinate-1440.png');
  await auditLayout(host, 'assassinate phase (host)');
  await click(assassin, '#avDaggerBtn');
  const opened = await waitFor(async () => {
    const x = await snap(assassin);
    return x.assassinOpen && x.assassinModalHidden === false && x.assassinOptions === 4 ? x : null;
  }, { timeout: 4000, label: 'assassination dialog opens' });
  check('dagger dialog offers the four other players', opened.assassinOptions === 4);
  await screenshot(assassin, 'avalon-assassination-dialog-1440.png');
  const wrongId = Object.keys(roles).find((id) => !BAD_ROLES.has(roles[id]) && roles[id] !== '梅林');
  if (!wrongId) throw new Error('找不到可刺杀的好人目标');
  const pickedTarget = await assassin.cdp.eval(`(() => {
    const input = Array.from(document.querySelectorAll('input[name="av-assassin-target"]')).find((x) => x.value === ${JSON.stringify(wrongId)});
    if (!input) return false;
    input.click();
    return true;
  })()`);
  check('assassin can pick a target', pickedTarget === true);
  await waitFor(async () => {
    const x = await snap(assassin);
    return x.assassinTarget === wrongId ? x : null;
  }, { timeout: 3000, label: 'target selection registered' });
  await click(assassin, '#avAssassinConfirm');
  const ended = await waitFor(async () => {
    const xs = await Promise.all(all.map((b) => snap(b)));
    return xs.every((x) => x.phase === 'ended') ? xs : null;
  }, { timeout: 10000, label: 'wrong assassination ends the game' });
  check('assassinating a non-Merlin good player gives good the win', ended.every((x) => x.winner === 'good' && x.phaseTitle === '好人阵营胜利'));
  check('result screen reveals all five roles to everyone', ended.every((x) => x.revealRows === 5));
  await screenshot(host, 'avalon-ended-1440.png');
  await auditLayout(host, 'ended screen (host)');

  await click(host, '[data-av-action="restart"]');
  await waitFor(async () => {
    const x = await snap(host);
    return x.phase === 'night' && x.round === 1 && x.successCount === 0 ? x : null;
  }, { timeout: 5000, label: 'host starts a new game from result screen' });
  check('host can start a new game from the result screen', true);
  await click(host, '#avResetBtn');
  const backLobby = await waitFor(async () => {
    const xs = await Promise.all(all.map((b) => snap(b)));
    return xs.every((x) => x.phase === 'waiting' && x.players.length === 5) ? xs : null;
  }, { timeout: 6000, label: 'host reset returns all five to waiting lobby' });
  check('host reset returns all five players to the waiting lobby', backLobby.every((x) => x.phase === 'waiting' && x.players.length === 5));
  await screenshot(host, 'avalon-after-reset-1440.png');
  report.finalLobby = backLobby[0];
  report.rolesSeen = roles;
  report.assassinRole = finalStates[assassinIndex].me.role;
} catch (error) {
  report.error = error.stack || error.message;
  report.browserEvents = Object.fromEntries(browsers.map((b) => [b.name, b.cdp.events]));
  try {
    report.failureStates = await Promise.all(browsers.map(async (b) => ({ name: b.name, snapshot: await snap(b).catch(() => null) })));
  } catch {}
  console.error(error.stack || error);
} finally {
  report.console = browsers.map((b) => ({ name: b.name, events: b.cdp.events }));
  check('no browser errors logged', report.console.every((x) => x.events.length === 0));
  report.ok = Object.values(report.checks).every(Boolean);
  for (const b of browsers) {
    try { b.cdp.close(); } catch {}
    try { b.child.kill(); } catch {}
  }
  await sleep(350);
  for (const dir of profiles) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
  report.finishedAt = new Date().toISOString();
  await fsp.mkdir(SHOTS, { recursive: true });
  await fsp.writeFile(path.join(SHOTS, 'avalon-e2e-report.json'), JSON.stringify(report, null, 2));
  const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name);
  console.log(JSON.stringify({
    ok: report.ok,
    room: report.room,
    checks: Object.keys(checks).length,
    failed,
    error: report.error || null,
    console: report.console,
    layouts: report.layouts.map((x) => ({ label: x.label, width: x.vw, docWidth: x.docW, offscreen: x.offscreen.length })),
    screenshots: Object.keys(report.screenshots),
  }, null, 2));
  process.exit(report.ok ? 0 : 1);
}
