// Root must build and serve the site/backend first; this script never starts either server.
// TRADE_SERVER=http://127.0.0.1:8788 TRADE_SITE=http://127.0.0.1:5180 node tools/trade-check.mjs
// Standard-library-only real-backend integration; isolated Edge/CDP 9418, no mock.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'tools/shots/trade');
const SITE = (process.env.TRADE_SITE || process.env.SITE || 'http://127.0.0.1:5180').replace(/\/$/, '');
const SERVER = (process.env.TRADE_SERVER || 'http://127.0.0.1:8788').replace(/\/$/, '');
const DEBUG = 'http://127.0.0.1:9418';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROUTE = '/games/dark-market/';
const checks = [], runtimeErrors = [], requests = [], pages = [], contexts = [];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let edge, browser, failure;
function check(label, ok, detail = null) {
  checks.push({ label, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail === null ? '' : ' ' + JSON.stringify(detail)}`);
  if (!ok) throw new Error(`${label}: ${JSON.stringify(detail)}`);
}
class CDP {
  constructor(ws) {
    this.ws = ws; this.serial = 0; this.pending = new Map(); this.events = [];
    ws.addEventListener('message', ({ data }) => {
      const m = JSON.parse(data), p = this.pending.get(m.id);
      if (p) { clearTimeout(p.timer); this.pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
      else this.events.push(m);
      if (m.method === 'Runtime.exceptionThrown') runtimeErrors.push(m.params.exceptionDetails);
      if (m.method === 'Network.requestWillBeSent') requests.push({ method: m.params.request.method, url: m.params.request.url, type: m.params.type });
      if (m.method === 'Network.webSocketCreated') requests.push({ method: 'WS', url: m.params.url });
    });
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    return new CDP(ws);
  }
  send(method, params = {}, timeout = 12000) {
    return new Promise((resolve, reject) => {
      const id = ++this.serial;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP timeout ${method}`)); }, timeout);
      this.pending.set(id, { resolve, reject, timer }); this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  close() {
    this.ws.close();
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('CDP cleanup')); }
    this.pending.clear();
  }
}
async function until(fn, label, timeout = 14000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const value = await fn(); if (value) return value; await delay(90); }
  throw new Error(`Timeout: ${label}`);
}
async function ready(page, expression, label, timeout) { return until(() => page.eval(expression), label, timeout); }
async function click(page, selector) {
  await ready(page, `!!document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled`, `enabled ${selector}`);
  await page.eval(`document.querySelector(${JSON.stringify(selector)}).click()`);
}
async function value(page, selector, text) {
  await page.eval(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('missing ${selector}');e.value=${JSON.stringify(String(text))};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
}
async function state(page) { return page.eval('window.__tradeState'); }
async function waitState(page, predicate, label, timeout) { return until(async () => { const s = await state(page); return s && predicate(s) ? s : false; }, label, timeout); }
async function raw(page, message) { return page.eval(`window.__tradeSend(${JSON.stringify(message)})`); }
async function rejected(page, message, label) {
  const before = await page.eval('window.__tradeErrors.length');
  await raw(page, message);
  await ready(page, `window.__tradeErrors.length > ${before}`, label);
  const error = await page.eval('window.__tradeErrors.at(-1).error');
  check(label, typeof error === 'string' && !!error, error);
}
const instrumentation = `(()=>{
  const NativeWS=window.WebSocket;
  if(location.origin===${JSON.stringify(SITE)})localStorage.setItem('yd-dark-market-server-v1',${JSON.stringify(SERVER)});
  window.__tradeSockets=[];window.__tradeFrames=[];window.__tradeErrors=[];window.__tradeState=null;window.__tradeOutbound=[];
  window.__tradeDocument=Math.random().toString(36);
  window.WebSocket=class extends NativeWS{constructor(url,protocols){super(url,...(protocols===undefined?[]:[protocols]));window.__tradeSockets.push(this);this.addEventListener('message',event=>{try{const m=JSON.parse(event.data);window.__tradeFrames.push(m);if(m.t==='state')window.__tradeState=m;if(m.t==='error')window.__tradeErrors.push(m);}catch{}});}send(data){try{window.__tradeOutbound.push(JSON.parse(data));}catch{}return super.send(data);}};
  window.__tradeSend=m=>{const w=window.__tradeSockets.findLast(w=>w.readyState===NativeWS.OPEN);if(!w)throw Error('no open trade socket');w.send(JSON.stringify(m));};
})();`;
async function newPage(label, invite) {
  const { browserContextId } = await browser.send('Target.createBrowserContext'); contexts.push(browserContextId);
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const target = await until(async () => (await (await fetch(DEBUG + '/json/list')).json()).find(t => t.id === targetId), 'isolated page target');
  const page = await CDP.connect(target.webSocketDebuggerUrl); page.label = label; page.context = browserContextId; pages.push(page);
  await page.send('Page.enable'); await page.send('Runtime.enable'); await page.send('Network.enable');
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: instrumentation });
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await navigate(page, SITE + ROUTE + (invite ? '?room=' + invite : ''), '!!document.querySelector("#trade-name")');
  return page;
}
async function navigate(page, url, expression) {
  const previous = await page.eval('window.__tradeDocument');
  await page.send('Page.navigate', { url });
  await ready(page, `location.href===${JSON.stringify(url)} && window.__tradeDocument!==${JSON.stringify(previous)} && document.readyState==='complete' && (${expression})`, `load ${url}`);
}
async function screenshot(page, name) {
  const image = await page.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(DIR, name + '.png'), Buffer.from(image.data, 'base64'));
}
async function layout(page, phase) {
  for (const width of [320, 390, 768, 1440]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width < 600 });
    await delay(90);
    const m = await page.eval(`({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,offenders:[...document.querySelectorAll('body *')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.right>document.documentElement.clientWidth+1}).map(e=>e.id||e.tagName).slice(0,12)})`);
    check(`${phase}: no horizontal overflow ${width}px`, m.scroll <= m.width + 1, m);
    await screenshot(page, `${phase}-${width}`);
  }
}
async function room(count, prefix) {
  const host = await newPage(prefix + '-host'); await value(host, '#trade-name', prefix + '甲'); await click(host, '#create-room');
  const lobby = await waitState(host, s => s.phase === 'lobby' && s.players.length === 1, 'host created room');
  check(`${prefix}: room code format`, /^[A-HJ-NP-Z2-9]{6}$/.test(lobby.code), lobby.code);
  const group = [host];
  for (let n = 1; n < count; n++) {
    const page = await newPage(prefix + '-' + n, lobby.code); group.push(page);
    check(`${prefix}: invite reads room without creating seat ${n}`, !(await state(page)) && await page.eval(`document.querySelector('#room-code').value === ${JSON.stringify(lobby.code)} && !window.__tradeOutbound.some(m=>m.t==='join')`));
    await value(page, '#trade-name', `${prefix}${n}<b>`); await click(page, '#join-room');
    await waitState(page, s => s.players.length === n + 1, 'join actual browser session');
  }
  await waitState(host, s => s.players.length === count, `${count} room members`);
  const ids = await Promise.all(group.map(async p => (await state(p)).youId));
  check(`${prefix}: ${count} genuinely distinct browser sessions`, new Set(ids).size === count && new Set(group.map(p => p.context)).size === count, { seats: ids, contexts: group.length });
  await privacy(group, prefix + '-lobby');
  return group;
}
async function privacy(group, label) {
  const facts = await Promise.all(group.map(p => p.eval('({frames:window.__tradeFrames,url:location.href,joins:window.__tradeOutbound.filter(m=>m.t==="join")})')));
  const tokens = facts.flatMap(f => f.frames.filter(m => m.t === 'welcome').map(m => m.you?.token)).filter(Boolean);
  for (let i = 0; i < facts.length; i++) {
    const f = facts[i];
    assert.ok(!/[?&#](?:token|secret|credential)=/i.test(f.url));
    assert.ok(tokens.every(t => !f.url.includes(t)), 'URL excludes all credentials');
    for (const m of f.frames) {
      if (m.t !== 'state' || m.phase === 'finished') continue;
      assert.ok(!m.results || m.results.length === 0, 'no early results');
      const { self, results, ...publicState } = m;
      const inspect = o => {
        if (!o || typeof o !== 'object') return;
        for (const [k, v] of Object.entries(o)) {
          assert.ok(!['genuine', 'goal', 'deck', 'seed', 'token', 'secret'].includes(k), `private field in public state: ${k}`);
          if (k === 'goods') assert.ok(!Array.isArray(v) || v.every(g => typeof g === 'string'), 'public inventory reveals only opaque IDs/counts');
          inspect(v);
        }
      };
      inspect(publicState);
      assert.ok(tokens.every(t => !JSON.stringify(m).includes(t)), 'state contains no resume credentials');
      if (m.phase === 'playing') assert.ok(self && Array.isArray(self.goods) && ['gem', 'clock', 'art'].includes(self.goal));
      if (self?.goods) for (const g of self.goods) { assert.equal(typeof g.genuine, 'boolean'); assert.ok(['gem', 'clock', 'art'].includes(g.type)); }
    }
    check(`${label}: private inventory/goal isolated for player ${i + 1}; no secret URL`, true, { states: f.frames.filter(m => m.t === 'state').length });
  }
  return tokens;
}
async function start(group, label) {
  await rejected(group[1], { t: 'start' }, `${label}: nonhost cannot start`);
  await click(group[0], '#start-game');
  await Promise.all(group.map(p => waitState(p, s => s.phase === 'playing', 'game started')));
  const states = await Promise.all(group.map(state));
  check(`${label}: three complete cycles configured`, states.every(s => s.totalTurns === group.length * 3 && s.turn === 1 && s.cycle === 1), { turns: states[0].totalTurns });
  check(`${label}: initial economy and sealed inventory`, states.every(s => s.self.goods.length === 4 && s.players.every(p => p.coins === 12 && p.goodsCount === 4)));
  await privacy(group, label + '-started');
}
async function sellerPage(group) { const id = (await state(group[0])).sellerId; for (const p of group) if ((await state(p)).youId === id) return p; throw Error('seller page missing'); }
async function publish(page, goodId, claim = 'sealed claim <b>稀有真品</b> &', asking = 7) {
  await value(page, '#list-good', goodId); await value(page, '#list-claim', claim); await value(page, '#list-asking', asking);
  const previous = (await state(page)).listing?.id;
  await click(page, '#publish-listing');
  return waitState(page, s => s.listing && s.listing.id !== previous, 'new listing id');
}
async function bid(page, listingId, coins, goodId = null, claim = '<svg onload="window.__tradeInjected=1">') {
  await waitState(page, s => s.listing?.id === listingId, 'bid sees listing');
  await value(page, '#bid-coins', coins); await value(page, '#bid-good', goodId || ''); await value(page, '#bid-claim', claim);
  await click(page, '#send-bid');
  return waitState(page, s => s.bids.some(b => b.playerId === s.youId), 'bid published');
}
async function accept(page, id) {
  const before = (await state(page)).listing?.id;
  const selected = await page.eval(`(()=>{const root=document.querySelector('#trade-bids');const buttons=[...root.querySelectorAll('button')];const exact=buttons.find(b=>[b.dataset.bidId,b.dataset.accept,b.value].includes(${JSON.stringify(id)}));const e=exact||buttons.find(b=>/接受|成交|accept/i.test(b.textContent));if(!e||e.disabled)return false;e.click();return true;})()`);
  check('seller accepts through visible bid control', selected);
  await waitState(page, s => !s.listing || s.listing.id !== before, 'accepted listing closed');
}
async function pass(group) {
  const page = await sellerPage(group), old = await state(page);
  await click(page, '#pass-turn');
  await Promise.all(group.map(p => waitState(p, s => s.phase === 'finished' || s.turn > old.turn, `advance turn ${old.turn}`)));
}
function score(goods, goal, coins) { return coins + goods.reduce((n, g) => n + (g.genuine ? 6 : 1) + (g.type === goal ? g.genuine ? 5 : 2 : 0), 0); }
async function finish(group, label, tieRequired = false) {
  let count = 0;
  while ((await state(group[0])).phase !== 'finished') { assert.ok(count++ < group.length * 3 + 1, 'bounded full game'); await pass(group); }
  const s = await state(group[0]); assert.equal(s.results.length, group.length);
  for (const r of s.results) {
    const base = r.goods.reduce((n, g) => n + (g.genuine ? 6 : 1), 0);
    const bonus = r.goods.reduce((n, g) => n + (g.type === r.goal ? g.genuine ? 5 : 2 : 0), 0);
    assert.equal(r.baseScore, base); assert.equal(r.bonus, bonus); assert.equal(r.score, r.coins + base + bonus);
  }
  const max = Math.max(...s.results.map(r => r.score)); const winners = s.results.filter(r => r.score === max).map(r => r.id).sort();
  check(`${label}: independent final scores and complete winner/tie set`, JSON.stringify([...s.winners].sort()) === JSON.stringify(winners) && (!tieRequired || winners.length > 1), { totalTurns: s.totalTurns, scores: s.results.map(r => ({ name: r.name, coins: r.coins, base: r.baseScore, bonus: r.bonus, score: r.score })), winners: winners.length });
  const each = await Promise.all(group.map(state));
  check(`${label}: all real sessions receive identical final reveals`, each.every(x => JSON.stringify(x.results) === JSON.stringify(s.results) && JSON.stringify(x.winners) === JSON.stringify(s.winners)));
  check(`${label}: final results visible`, await group[0].eval('!document.querySelector("#trade-results").hidden && document.querySelector("#trade-results").textContent.trim().length>0'));
  return s;
}
async function twoPlayer() {
  const group = await room(2, '双人'); await layout(group[0], 'lobby'); await start(group, '2-player');
  const sell = await sellerPage(group), buy = group.find(p => p !== sell);
  const ss = await state(sell), bs = await state(buy), sold = ss.self.goods[0], offered = bs.self.goods[0];
  await layout(sell, 'playing');
  const listed = await publish(sell, sold.id), first = await bid(buy, listed.listing.id, 3, offered.id);
  const bid1 = first.bids.find(b => b.playerId === first.youId);
  await raw(buy, { t: 'withdraw', listingId: listed.listing.id });
  await waitState(sell, s => s.bids.length === 0, 'withdraw clears bid');
  await rejected(sell, { t: 'accept', listingId: listed.listing.id, bidId: bid1.id }, 'withdrawn bid cannot be accepted');
  const again = await bid(buy, listed.listing.id, 3, offered.id), bid2 = again.bids.find(b => b.playerId === again.youId);
  const revised = await publish(sell, sold.id, 'revised sealed claim');
  check('revising listing invalidates all existing bids', revised.bids.length === 0 && revised.listing.id !== listed.listing.id);
  await rejected(sell, { t: 'accept', listingId: listed.listing.id, bidId: bid2.id }, 'revised listing rejects stale accept');
  await bid(buy, revised.listing.id, 3, offered.id);
  await privacy(group, 'active-bids');
  const soldBid = (await state(buy)).bids.find(b => b.playerId === bs.youId); await waitState(sell, s => s.bids.some(b => b.id === soldBid.id), 'seller sees bid');
  await accept(sell, soldBid.id);
  await waitState(buy, s => s.self.goods.some(g => g.id === sold.id), 'buyer receives accepted good');
  const afterS = await state(sell), afterB = await state(buy);
  check('atomic barter transfers both exact goods/truths and coins', afterS.self.goods.some(g => JSON.stringify(g) === JSON.stringify(offered)) && afterB.self.goods.some(g => JSON.stringify(g) === JSON.stringify(sold)) && !afterS.self.goods.some(g => g.id === sold.id) && !afterB.self.goods.some(g => g.id === offered.id) && afterS.players.find(p => p.id === ss.youId).coins === 15 && afterB.players.find(p => p.id === bs.youId).coins === 9);
  const text = '<img src=x onerror="window.__tradeInjected=1"> & 中文';
  await value(buy, '#chat-input', text); await click(buy, '#chat-form button[type="submit"]');
  for (const page of group) {
    await ready(page, `document.querySelector('#trade-log').textContent.includes(${JSON.stringify(text)})`, 'chat propagated');
    check('chat and hostile names/claims render as escaped text: ' + page.label, await page.eval('!window.__tradeInjected && !document.querySelector("#trade-log img,#trade-log script,#trade-log svg,#trade-bids svg")'));
  }
  const before = await state(buy), previousDocument = await buy.eval('window.__tradeDocument'); await buy.send('Page.reload', { ignoreCache: true });
  await ready(buy, `window.__tradeDocument!==${JSON.stringify(previousDocument)} && document.readyState==='complete'`, 'fresh document after reload');
  const resumed = await waitState(buy, s => s.phase === 'playing' && s.youId === before.youId && s.self.goods.some(g => g.id === sold.id), 'reload reconnect with secret resume token');
  check('reconnect resumes inventory and original seat', resumed.players.length === 2 && resumed.youId === before.youId && JSON.stringify(resumed.self.goods) === JSON.stringify(before.self.goods));
  await privacy(group, 'after-trade-reconnect');
  await finish(group, '2-player six-turn game'); await layout(group[0], 'finished');
  await rejected(group[1], { t: 'rematch' }, 'nonhost cannot rematch');
  await click(group[0], '#rematch'); await Promise.all(group.map(p => waitState(p, s => s.phase === 'playing' && s.turn === 1, 'host direct rematch')));
  check('host rematch keeps seats and resets coins/inventory', (await state(group[0])).players.every(p => p.coins === 12 && p.goodsCount === 4));
  const expSeller = await sellerPage(group), expBuyer = group.find(p => p !== expSeller), expS = await state(expSeller);
  const expListed = await publish(expSeller, expS.self.goods[0].id), expB = await bid(expBuyer, expListed.listing.id, 1), expBid = expB.bids.find(b => b.playerId === expB.youId);
  const deadline = expListed.deadline;
  check('server supplies real future 90-second deadline', deadline > Date.now() && deadline <= Date.now() + 91000, { remainingMs: deadline - Date.now() });
  console.log('WAIT real server turn deadline; no timer or state mocking');
  await waitState(expSeller, s => s.turn > 1, 'real server alarm expires listing', Math.max(15000, deadline - Date.now() + 20000));
  await rejected(expSeller, { t: 'accept', listingId: expListed.listing.id, bidId: expBid.id }, 'expired listing rejects stale accept');
  check('expired turn does not move money or inventory', (await state(expSeller)).players.every(p => p.coins === 12 && p.goodsCount === 4));
  await finish(group, '2-player deadline/rematch game');
  await privacy(group, 'complete-2-player');
  for (const p of group) await browser.send('Target.disposeBrowserContext', { browserContextId: p.context });
}
function tiedTrade(states) {
  const inventory = states.map(s => s.self.goods), goals = states.map(s => s.self.goal), ids = states.map(s => s.youId);
  for (let a = 0; a < states.length; a++) for (let b = 0; b < states.length; b++) {
    if (a === b) continue;
    for (const good of inventory[a]) for (const barter of [null, ...inventory[b]]) for (let coins = 0; coins <= 12; coins++) {
      if (!coins && !barter) continue;
      const goods = inventory.map(g => [...g]); goods[a] = goods[a].filter(g => g.id !== good.id); goods[b].push(good);
      if (barter) { goods[b] = goods[b].filter(g => g.id !== barter.id); goods[a].push(barter); }
      const totals = goods.map((g, i) => score(g, goals[i], 12 + (i === a ? coins : i === b ? -coins : 0)));
      if (totals.filter(n => n === Math.max(...totals)).length > 1) return { sellerId: ids[a], buyerId: ids[b], goodId: good.id, barterId: barter?.id || null, coins, expected: totals };
    }
  }
  return null;
}
async function fourPlayer() {
  const group = await room(4, '四人'); await start(group, '4-player');
  let states = await Promise.all(group.map(state)), plan = tiedTrade(states);
  // Random dealing remains real; retry a whole completed game if its scores cannot tie
  // through one legal trade. Never alter the backend random source or private state.
  for (let attempt = 0; !plan && attempt < 5; attempt++) {
    await finish(group, `4-player random-deal preparation ${attempt + 1}`);
    await click(group[0], '#rematch');
    await Promise.all(group.map(p => waitState(p, s => s.phase === 'playing' && s.turn === 1, 'tie preparation rematch')));
    states = await Promise.all(group.map(state)); plan = tiedTrade(states);
  }
  check('construct legal observable trade yielding tied winners', !!plan, plan && { coins: plan.coins, barter: !!plan.barterId, expectedScores: plan.expected });
  while ((await state(group[0])).sellerId !== plan.sellerId) await pass(group);
  const sell = group[states.findIndex(s => s.youId === plan.sellerId)], buy = group[states.findIndex(s => s.youId === plan.buyerId)];
  const listed = await publish(sell, plan.goodId, 'tie scenario sealed advertisement');
  const bought = await bid(buy, listed.listing.id, plan.coins, plan.barterId), wanted = bought.bids.find(b => b.playerId === plan.buyerId);
  await waitState(sell, s => s.bids.some(b => b.id === wanted.id), 'four-player seller sees bid'); await accept(sell, wanted.id);
  await privacy(group, '4-player-active');
  const final = await finish(group, '4-player twelve-turn tied game', true);
  check('final scores equal precomputed legal trade scenario', final.results.every(r => r.score === plan.expected[states.findIndex(s => s.youId === r.id)]));
  await layout(group[0], 'four-player-results'); await privacy(group, 'complete-4-player');
}
async function main() {
  fs.mkdirSync(DIR, { recursive: true });
  let occupied = false; try { occupied = (await fetch(DEBUG + '/json/version', { signal: AbortSignal.timeout(700) })).ok; } catch {}
  check('isolated Edge CDP9418 is free', !occupied);
  const health = await fetch(SERVER + '/trade/health', { signal: AbortSignal.timeout(4000) }); const h = await health.json();
  check('real backend health/protocol before browser test', health.ok && h.ok && h.service === 'yuandian-trade' && h.protocol === 1, { server: SERVER, health: h });
  const site = await fetch(SITE + ROUTE, { signal: AbortSignal.timeout(4000) });
  check('root built and serves real trade UI', site.ok && (await site.text()).includes('id="trade-name"'), { site: SITE });
  edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9418', `--user-data-dir=${path.join(DIR, 'profile-' + Date.now())}`, 'about:blank'], { stdio: 'ignore' });
  let spawnError; edge.once('error', error => { spawnError = error; });
  const version = await until(async () => { if (spawnError) throw spawnError; try { return await (await fetch(DEBUG + '/json/version', { signal: AbortSignal.timeout(800) })).json(); } catch { return false; } }, 'Edge debugging startup');
  browser = await CDP.connect(version.webSocketDebuggerUrl);
  await twoPlayer(); await fourPlayer();
  const page = await newPage('directory');
  await navigate(page, SITE + '/games/', '!!document.querySelector(\'a[href="/games/dark-market/"]\')');
  check('game hall links standalone dark-market game', await page.eval('!!document.querySelector(\'a[href="/games/dark-market/"]\')'));
  await navigate(page, SITE + ROUTE + 'rules/', 'document.body.innerText.includes("暗箱交易")');
  const rules = await page.eval('document.body.innerText');
  check('standalone rules explain genuine values, objective, timer and promises', /6/.test(rules) && /1/.test(rules) && /5/.test(rules) && /2/.test(rules) && /90/.test(rules) && /目标/.test(rules) && /聊天|承诺/.test(rules));
  await layout(page, 'rules');
  check('all browser JS paths avoid runtime exceptions', runtimeErrors.length === 0, runtimeErrors);
  const calls = requests.filter(r => /\/trade\/(?:new|health|room\/)/.test(r.url));
  check('all trade requests use real configured backend; no token query URLs', calls.length > 0 && calls.every(r => new URL(r.url).host === new URL(SERVER).host && !/[?&](?:token|secret)=/i.test(r.url)), { backendRequests: calls.length });
}
try { await main(); }
catch (error) {
  failure = error.stack || String(error); checks.push({ label: 'fatal', ok: false, detail: failure }); console.error(error); process.exitCode = 1;
  for (const p of pages) if (p.ws.readyState === WebSocket.OPEN) { try { await screenshot(p, 'failure-' + p.label); } catch {} }
}
finally {
  if (browser?.ws.readyState === WebSocket.OPEN) { try { await browser.send('Browser.close', {}, 1500); } catch {} }
  for (const p of pages) p.close(); browser?.close();
  if (edge?.pid && edge.exitCode == null) { await Promise.race([new Promise(resolve => edge.once('exit', resolve)), delay(1200)]); if (edge.exitCode == null) edge.kill(); }
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, 'results.json'), JSON.stringify({ method: 'real local backend; actual UI controls; isolated browser contexts; WebSocket observation; no mocks; real expiry alarm', site: SITE, server: SERVER, passed: checks.filter(c => c.ok).length, failed: checks.filter(c => !c.ok).length, checks, runtimeErrors, requests, failure }, null, 2));
  console.log(`Results: ${checks.filter(c => c.ok).length} passed, ${checks.filter(c => !c.ok).length} failed. ${DIR}`);
}
