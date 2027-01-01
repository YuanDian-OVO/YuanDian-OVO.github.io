// Run after rebuilding dist and starting the existing static server on port 5180:
// C:/Users/admin/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe tools/judge-check.mjs
// Browser/UI contract checks only: the runner is a byte-validating local HTTP mock.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'tools', 'shots', 'judge');
const SITE = 'http://127.0.0.1:5180';
const DEBUG = 'http://127.0.0.1:9414';
const TOKEN = 'test-token123';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const SOURCE = '#include <iostream>\n// judge-check: UTF-8 源码\nint main() { long long x, s=0; while(std::cin>>x) s+=x; std::cout<<s<<"\\n"; }\n';
const INPUT = Buffer.from('1 2 3\r\n-4 5\n', 'utf8');
// Include UTF-8 and binary bytes so accidental string conversion or boundary errors fail.
const EXPECTED = Buffer.concat([Buffer.from('7\r\nPRIVATE_EXPECTED_答案_9414\n', 'utf8'), Buffer.from([0, 255, 128])]);
const PRIVATE_MARKER = 'PRIVATE_EXPECTED_答案_9414';
const results = [], requests = [], mockRequests = [], mockErrors = [], runtimeErrors = [], browserLogs = [];
const timers = new Set();
let edge, ws, mock, activeRun, scenarioIndex = 0, cancelCount = 0, phase = 'idle';
let mockBase = '', expectedCode = SOURCE, expectedMode = 'tokens';
let expectedStandard = 'c++17', expectedLimit = 10;
let id = 0;
const pending = new Map();
const scenarios = [
  { verdict: 'AC', elapsedMs: 12, outputBytes: 3, message: '所有字段一致', diagnostics: '' },
  { verdict: 'WA', elapsedMs: 17, outputBytes: 3, message: '第 2 个字段不同', diagnostics: '', difference: { index: 2, expected: 'expected <tag> & 答案', actual: 'actual <script>never_execute()</script>' } },
  { verdict: 'CE', elapsedMs: null, outputBytes: 0, message: '编译失败', diagnostics: 'main.cpp:3: error: expected ; before return\n<diagnostic>安全文本</diagnostic>' },
  { verdict: 'TLE', elapsedMs: 1000, outputBytes: 0, message: '程序超过运行时限', diagnostics: '' },
  { verdict: 'CANCELLED', elapsedMs: 245, outputBytes: 0, message: '用户停止了测试', diagnostics: '' },
];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function later(fn, ms) {
  const timer = setTimeout(() => { timers.delete(timer); fn(); }, ms);
  timers.add(timer);
  return timer;
}
function check(label, ok, detail = null) {
  const entry = { label, ok: Boolean(ok), detail };
  results.push(entry);
  console.log(`${entry.ok ? 'PASS' : 'FAIL'} ${label}${detail == null ? '' : ` ${JSON.stringify(detail)}`}`);
  if (!ok) throw new Error(`${label}: ${JSON.stringify(detail)}`);
}
function json(res, status, value) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
function finishRun(result) {
  if (!activeRun) return;
  const current = activeRun;
  activeRun = undefined;
  for (const timer of current.timers) { clearTimeout(timer); timers.delete(timer); }
  phase = 'idle';
  json(current.res, 200, result);
}
async function handleMock(req, res) {
  const origin = req.headers.origin;
  mockRequests.push({ method: req.method, path: req.url, origin, authorization: req.headers.authorization, pna: req.headers['access-control-request-private-network'] });
  if (origin === SITE) {
    res.setHeader('Access-Control-Allow-Origin', SITE);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    res.setHeader('Access-Control-Max-Age', '0');
  } else if (origin) {
    return json(res, 403, { message: 'Origin rejected' });
  }
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return json(res, 401, { message: 'Bearer token required' });
  if (req.method === 'GET' && req.url === '/status') return json(res, 200, { version: 1, busy: Boolean(activeRun), phase });
  if (req.method === 'POST' && req.url === '/cancel') {
    cancelCount++;
    assert.equal(activeRun?.result.verdict, 'CANCELLED', 'cancel must target the held fifth run');
    json(res, 200, { ok: true });
    activeRun.timers.push(later(() => finishRun(scenarios[4]), 180));
    return;
  }
  if (req.method !== 'POST' || req.url !== '/run') return json(res, 404, { message: 'Unknown route' });
  assert.equal(activeRun, undefined, 'only one run may be active');
  assert.ok(scenarioIndex < scenarios.length, 'unexpected extra /run');
  assert.match(req.headers['content-type'] || '', /^application\/octet-stream(?:;|$)/);
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    assert.ok(total < 2 * 1024 * 1024, 'fixture request should stay small');
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);
  assert.ok(body.length >= 4, '4-byte length prefix is present');
  const length = body.readUInt32BE(0);
  assert.ok(length > 0 && 4 + length <= body.length, 'JSON length is big-endian and fits body');
  const meta = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(4, 4 + length)));
  assert.deepEqual(Object.keys(meta).sort(), ['code', 'standard', 'mode', 'timeLimit', 'inputSize', 'expectedSize'].sort(), 'metadata has only protocol fields');
  assert.equal(meta.code, expectedCode, 'source is preserved');
  assert.equal(meta.standard, expectedStandard);
  assert.equal(meta.mode, expectedMode);
  assert.equal(meta.timeLimit, expectedLimit);
  assert.equal(meta.inputSize, INPUT.length);
  assert.equal(meta.expectedSize, EXPECTED.length);
  assert.equal(body.length, 4 + length + INPUT.length + EXPECTED.length, 'no trailing bytes');
  assert.deepEqual(body.subarray(4 + length, 4 + length + meta.inputSize), INPUT, 'input is raw bytes');
  assert.deepEqual(body.subarray(4 + length + meta.inputSize), EXPECTED, 'expected is raw bytes');
  assert.ok(!JSON.stringify(meta).includes(PRIVATE_MARKER), 'expected contents are not copied into metadata');
  const result = scenarios[scenarioIndex++];
  results.push({ label: `wire protocol ${result.verdict}`, ok: true, detail: { jsonBytes: length, inputBytes: meta.inputSize, expectedBytes: meta.expectedSize, mode: meta.mode } });
  phase = 'compiling';
  activeRun = { res, result, timers: [] };
  activeRun.timers.push(later(() => { if (activeRun?.res === res) phase = 'running'; }, 450));
  activeRun.timers.push(later(() => { if (activeRun?.res === res) phase = 'comparing'; }, 1250));
  // Permit the page's 1-second status polling and give cancel a deterministic window.
  activeRun.timers.push(later(() => finishRun(result), result.verdict === 'CANCELLED' ? 12000 : 1650));
}
function send(method, params = {}, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const requestId = ++id;
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error(`CDP timeout after ${timeoutMs}ms: ${method}`));
    }, timeoutMs);
    pending.set(requestId, { resolve, reject, timer });
    try { ws.send(JSON.stringify({ id: requestId, method, params })); }
    catch (error) { clearTimeout(timer); pending.delete(requestId); reject(error); }
  });
}
async function evaluate(expression) {
  const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true, timeout: 8000 });
  if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
  return response.result.value;
}
async function until(expression, label = expression, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return;
    if (mockErrors.length) throw new Error(`Mock failure: ${mockErrors.join('\n')}`);
    await delay(100);
  }
  const state = await evaluate('({url:location.href,status:document.querySelector("#status")?.textContent,connection:document.querySelector("#connection")?.textContent,verdict:document.querySelector("#verdict")?.textContent})');
  throw new Error(`UI timeout: ${label}; ${JSON.stringify(state)}`);
}
async function go(route) {
  const url = SITE + route;
  const response = await send('Page.navigate', { url });
  if (response.errorText) throw new Error(`Navigation failed: ${response.errorText}`);
  const expectedPath = new URL(url).pathname;
  await until(`location.pathname === ${JSON.stringify(expectedPath)} && document.readyState === 'complete'`, `load ${route}`);
  await delay(120);
}
async function setFiles(selector, files) {
  const { root } = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
  assert.ok(nodeId, `file input missing: ${selector}`);
  await send('DOM.setFileInputFiles', { nodeId, files });
}
async function click(selector) {
  await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw Error('Missing '+${JSON.stringify(selector)});el.click()})()`);
}
async function setValue(selector, value) {
  await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))})()`);
}
async function screenshot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(DIR, name), Buffer.from(data, 'base64'));
}
async function assertLayout(route, width) {
  const metrics = await evaluate(`({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,offenders:[...document.querySelectorAll('body *')].filter(e=>{const r=e.getBoundingClientRect();const s=getComputedStyle(e);return s.display!=='none'&&s.position!=='fixed'&&r.width>0&&(r.right>document.documentElement.clientWidth+1||r.left < -1)}).slice(0,12).map(e=>({tag:e.tagName,id:e.id,class:e.className,right:Math.round(e.getBoundingClientRect().right)}))})`);
  check(`no horizontal overflow ${route} ${width}px`, metrics.scroll <= metrics.width + 1, metrics);
}
async function assertHelp() {
  const help = await evaluate(`(()=>{const visible=e=>!!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';const warning=document.querySelector('.notice'),help=document.querySelector('.prose-tool');return {warningVisible:visible(warning),warning:warning?.textContent,helpVisible:visible(help),help:help?.textContent}})()`);
  check('safety warning and help are rendered', help.warningVisible && help.helpVisible && help.warning.includes('本机权限') && help.warning.includes('安全沙箱') && help.help.includes('512 MB') && help.help.includes('不会发送到本站服务器') && help.help.includes('墙钟时间'), help);
}
async function runScenario(index) {
  const scenario = scenarios[index];
  await click('#run');
  await until('document.querySelector("#run").disabled && !document.querySelector("#cancel").hidden', `busy ${scenario.verdict}`);
  check(`inputs locked while ${scenario.verdict}`, await evaluate(`[...document.querySelectorAll('#code,#source,#input-file,#answer-file,#standard,#compare,#limit,#connect,#port,#token,#example')].every(e=>e.disabled)`));
  await until(`document.querySelector('#status').textContent.includes('正在运行') || document.querySelector('#status').textContent.includes('正在比较')`, `polling phase ${scenario.verdict}`);
  if (scenario.verdict === 'CANCELLED') {
    await click('#cancel');
    await until('document.querySelector("#cancel").disabled', 'cancel request locked');
  }
  await until(`!document.querySelector('#run').disabled && !document.querySelector('#result').hidden && document.querySelector('#summary').textContent === ${JSON.stringify(scenario.message)}`, `result ${scenario.verdict}`);
  const view = await evaluate(`({verdict:document.querySelector('#verdict').textContent,ok:document.querySelector('#verdict').dataset.ok,status:document.querySelector('#status').textContent,summary:document.querySelector('#summary').textContent,metrics:document.querySelector('#metrics').textContent,diffHidden:document.querySelector('#difference').hidden,position:document.querySelector('#diff-position').textContent,expected:document.querySelector('#expected').textContent,actual:document.querySelector('#actual').textContent,diagnosticsHidden:document.querySelector('#diagnostics-wrap').hidden,diagnostics:document.querySelector('#diagnostics').textContent,cancelHidden:document.querySelector('#cancel').hidden,unlocked:[...document.querySelectorAll('#code,#source,#input-file,#answer-file,#standard,#compare,#limit,#connect,#port,#token,#example')].every(e=>!e.disabled)})`);
  const expectedLabel = { AC: '通过 · AC', WA: '答案错误 · WA', CE: '编译错误 · CE', TLE: '超时 · TLE', CANCELLED: '已停止' }[scenario.verdict];
  check(`render ${scenario.verdict}`, view.verdict === expectedLabel && view.status === `测试完成：${expectedLabel}` && view.ok === String(scenario.verdict === 'AC') && view.summary === scenario.message && view.cancelHidden && view.unlocked, view);
  check(`difference visibility ${scenario.verdict}`, view.diffHidden === !scenario.difference);
  check(`diagnostics visibility ${scenario.verdict}`, view.diagnosticsHidden === !scenario.diagnostics);
  check(`timing ${scenario.verdict}`, view.metrics.includes(scenario.elapsedMs == null ? '未运行' : `${scenario.elapsedMs} ms`) && view.metrics.includes('不含编译时间'), view.metrics);
  if (scenario.difference) {
    check('WA exact byte position and escaped snippets', view.position === '第一处差异：第 2 字节' && view.expected === scenario.difference.expected && view.actual === scenario.difference.actual && !(await evaluate('!!document.querySelector("#actual script,#expected tag")')), view);
    await evaluate('document.querySelector("#result").scrollIntoView({block:"center"})');
    await screenshot('wa-1440.png');
    for (const width of [320, 390, 768, 1440]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width < 600 });
      await assertLayout('/tools/judge/ WA result', width);
      if (width === 390) await screenshot('wa-390.png');
    }
  }
  if (scenario.diagnostics) check('CE diagnostic text preserved', view.diagnostics === scenario.diagnostics, view.diagnostics);
}
async function main() {
  fs.mkdirSync(DIR, { recursive: true });
  const inputPath = path.join(DIR, 'input.bin'), answerPath = path.join(DIR, 'expected.bin'), sourcePath = path.join(DIR, 'source.cpp');
  fs.writeFileSync(inputPath, INPUT);
  fs.writeFileSync(answerPath, EXPECTED);
  fs.writeFileSync(sourcePath, SOURCE);
  // Fail before spawning a second Edge if port 9414 already belongs to another session.
  let occupied = false;
  try { const response = await fetch(`${DEBUG}/json/version`, { signal: AbortSignal.timeout(800) }); occupied = response.ok; } catch {}
  check('dedicated Edge debug port 9414 is free', !occupied);
  const page = await fetch(`${SITE}/tools/judge/`, { signal: AbortSignal.timeout(3000) });
  const html = await page.text();
  check('built judge page is served on existing port 5180', page.ok && html.includes('id="input-file"') && html.includes('id="save-report"'), { status: page.status, url: page.url });
  mock = http.createServer((req, res) => { void handleMock(req, res).catch(error => { mockErrors.push(error.stack || String(error)); json(res, 500, { message: error.message }); }); });
  mock.requestTimeout = 20000;
  mock.headersTimeout = 15000;
  await new Promise((resolve, reject) => { mock.once('error', reject); mock.listen(0, '127.0.0.1', resolve); });
  mockBase = `http://127.0.0.1:${mock.address().port}`;
  const preflight = await fetch(`${mockBase}/run`, { method: 'OPTIONS', headers: { Origin: SITE, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type', 'Access-Control-Request-Private-Network': 'true' }, signal: AbortSignal.timeout(3000) });
  check('mock CORS OPTIONS and PNA', preflight.status === 204 && preflight.headers.get('access-control-allow-origin') === SITE && preflight.headers.get('access-control-allow-private-network') === 'true');
  const unauthorized = await fetch(`${mockBase}/status`, { headers: { Origin: SITE }, signal: AbortSignal.timeout(3000) });
  check('mock rejects missing bearer', unauthorized.status === 401);
  const alien = await fetch(`${mockBase}/status`, { headers: { Origin: 'https://invalid.example', Authorization: `Bearer ${TOKEN}` }, signal: AbortSignal.timeout(3000) });
  check('mock rejects foreign Origin', alien.status === 403);
  edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9414', `--user-data-dir=${path.join(DIR, 'profile')}`, 'about:blank'], { stdio: 'ignore' });
  let spawnError;
  edge.once('error', error => { spawnError = error; });
  let target;
  const startDeadline = Date.now() + 15000;
  while (Date.now() < startDeadline) {
    if (spawnError) throw spawnError;
    try { target = (await (await fetch(`${DEBUG}/json/list`, { signal: AbortSignal.timeout(1000) })).json()).find(item => item.type === 'page'); } catch {}
    if (target) break;
    await delay(150);
  }
  assert.ok(target, 'Edge startup timed out after 15s');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.close(); reject(new Error('CDP WebSocket opening timed out')); }, 5000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP WebSocket opening failed')); }, { once: true });
  });
  ws.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    const promise = pending.get(message.id);
    if (promise) {
      clearTimeout(promise.timer); pending.delete(message.id);
      if (message.error) promise.reject(new Error(JSON.stringify(message.error))); else promise.resolve(message.result);
    }
    if (message.method === 'Network.requestWillBeSent') {
      const request = message.params.request;
      requests.push({ url: request.url, method: request.method, hasPostData: request.hasPostData, postData: request.postData, headers: request.headers, type: message.params.type });
    }
    if (message.method === 'Runtime.exceptionThrown') runtimeErrors.push(message.params.exceptionDetails);
    if (message.method === 'Log.entryAdded') browserLogs.push(message.params.entry);
  });
  ws.addEventListener('close', () => {
    for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(new Error('CDP WebSocket closed')); }
    pending.clear();
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Log.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__judgeDownloads=[];window.__judgeDownloadErrors=[];const originalAnchorClick=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(!this.download)return originalAnchorClick.call(this);const name=this.download;fetch(this.href).then(r=>r.text()).then(text=>window.__judgeDownloads.push({name,text})).catch(e=>window.__judgeDownloadErrors.push(String(e)));};` });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  const route = `/tools/judge/#port=${mock.address().port}&token=${TOKEN}`;
  await go(route);
  await until('document.querySelector("#connection")?.dataset.ok === "true"', 'hash auto-connect');
  check('connection fragment is consumed', await evaluate(`location.hash === '' && document.querySelector('#token').value === ${JSON.stringify(TOKEN)} && !document.querySelector('#run').disabled`));
  await assertHelp();
  const beforeInvalid = scenarioIndex;
  await click('#run');
  await until(`document.querySelector('#status').textContent === '请粘贴程序或选择源码文件'`, 'no code validation');
  check('missing code prevents /run', scenarioIndex === beforeInvalid);
  await click('#example');
  const example = await evaluate('document.querySelector("#code").value');
  check('example uses real newlines and valid main text', example.includes('int main') && example.includes('\nusing namespace std;\n') && !example.includes('\\nusing'), example);
  await setValue('#code', SOURCE);
  await click('#run');
  await until(`document.querySelector('#status').textContent === '请选择输入文件和标准输出文件'`, 'no files validation');
  check('missing files prevents /run', scenarioIndex === beforeInvalid);
  await setFiles('#input-file', [inputPath]);
  await click('#run');
  await until(`document.querySelector('#status').textContent === '请选择输入文件和标准输出文件'`, 'missing expected validation');
  check('missing expected prevents /run', scenarioIndex === beforeInvalid);
  await setFiles('#answer-file', [answerPath]);
  const meta = await evaluate(`({input:document.querySelector('#input-meta').textContent,expected:document.querySelector('#answer-meta').textContent})`);
  check('file metadata displays filename and size only', meta.input.includes('input.bin') && meta.input.includes('KB') && meta.expected.includes('expected.bin') && meta.expected.includes('KB') && !JSON.stringify(meta).includes(PRIVATE_MARKER), meta);
  await runScenario(0);
  await click('#save-report');
  await until('window.__judgeDownloads.length === 1', 'JSON report download');
  const exported = await evaluate('window.__judgeDownloads[0]');
  const report = JSON.parse(exported.text);
  check('report download name and complete metadata', exported.name === 'sample-test-report.json' && report.verdict === 'AC' && report.standard === 'c++17' && report.mode === 'tokens' && report.input.name === 'input.bin' && report.input.bytes === INPUT.length && report.expected.name === 'expected.bin' && report.expected.bytes === EXPECTED.length && Number.isFinite(Date.parse(report.testedAt)), report);
  check('report does not include source, bearer or full fixture answers', !exported.text.includes(TOKEN) && !exported.text.includes(PRIVATE_MARKER) && !Object.hasOwn(report, 'code'));
  fs.writeFileSync(path.join(DIR, 'sample-test-report.json'), exported.text);
  await setValue('#code', '');
  await setFiles('#source', [sourcePath]);
  await until(`document.querySelector('#code').value === ${JSON.stringify(SOURCE)}`, 'source file loads UTF-8');
  check('source picker loads actual source', await evaluate(`document.querySelector('#status').textContent === '已载入 source.cpp'`));
  expectedMode = 'exact'; expectedStandard = 'c++20'; expectedLimit = 1;
  await setValue('#compare', expectedMode);
  await setValue('#standard', expectedStandard);
  await setValue('#limit', String(expectedLimit));
  for (let i = 1; i < scenarios.length; i++) await runScenario(i);
  check('cancel reaches authenticated mock once', cancelCount === 1, cancelCount);
  check('all five requests parsed and mock is idle', scenarioIndex === 5 && !activeRun && phase === 'idle' && mockErrors.length === 0, { scenarioIndex, phase, mockErrors });
  check('busy status polling was exercised', mockRequests.filter(r => r.path === '/status' && r.authorization === `Bearer ${TOKEN}`).length >= 6);
  for (const width of [320, 390, 768, 1440]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width < 600 });
    await go(route);
    await until('document.querySelector("#connection")?.dataset.ok === "true"', `connected ${width}px`);
    await setFiles('#input-file', [inputPath]);
    await setFiles('#answer-file', [answerPath]);
    await setFiles('#source', [sourcePath]);
    await until(`document.querySelector('#code').value === ${JSON.stringify(SOURCE)}`);
    // The real WA result is checked above at all widths; here expand the manual connection form.
    await evaluate(`document.querySelector('.setup details').open=true`);
    await assertLayout('/tools/judge/', width);
    if (width === 390) { await assertHelp(); await screenshot('judge-390.png'); }
    await go('/tools/');
    check(`OI directory category exists ${width}px`, await evaluate(`!!document.querySelector('#chips [data-cat="oi"]')`));
    await click('#chips [data-cat="oi"]');
    await setValue('#tool-search', '大样例');
    await until(`!document.querySelector('.pv-tool-link[href="/tools/judge/"]').closest('.pv-tool').hidden && document.querySelector('#count-line').textContent.includes('找到')`, 'judge category filter');
    const visible = await evaluate(`[...document.querySelectorAll('.pv-tool')].filter(e=>!e.hidden).map(e=>({href:e.querySelector('a.pv-tool-link')?.getAttribute('href'),category:e.dataset.cat}))`);
    check(`OI filter finds judge ${width}px`, visible.length === 1 && visible[0].href === '/tools/judge/' && visible[0].category === 'oi', visible);
    await setValue('#tool-search', '不存在的判题工具__');
    await until(`document.querySelector('#empty').hidden === false`, 'empty filter');
    await setValue('#tool-search', '大样例');
    await until(`!document.querySelector('.pv-tool-link[href="/tools/judge/"]').closest('.pv-tool').hidden`);
    await assertLayout('/tools/', width);
    if (width === 390) await screenshot('tools-oi-390.png');
    await go('/oi/');
    check(`OI page judge entry ${width}px`, await evaluate(`(()=>{const a=document.querySelector('.oi-card[href="/tools/judge/"]');return !!a&&a.getClientRects().length>0&&a.textContent.includes('大样例测试器')})()`));
    await assertLayout('/oi/', width);
    if (width === 390) await screenshot('oi-390.png');
  }
  const forbidden = requests.filter(r => {
    if (!/^https?:/.test(r.url)) return false;
    const localMock = new URL(r.url).origin === mockBase;
    return (!localMock && !['GET', 'HEAD', 'OPTIONS'].includes(r.method)) || (!localMock && r.hasPostData) || (!localMock && (r.url.includes(TOKEN) || r.url.includes(encodeURIComponent(PRIVATE_MARKER)) || r.postData?.includes(PRIVATE_MARKER)));
  });
  check('no sample/source upload outside loopback mock', forbidden.length === 0, forbidden);
  check('only mock receives the five binary POST runs', requests.filter(r => r.method === 'POST' && r.url === `${mockBase}/run`).length === 5);
  check('all browser runner calls carry Origin and Bearer', mockRequests.filter(r => r.authorization === `Bearer ${TOKEN}` && r.origin !== 'https://invalid.example').every(r => r.origin === SITE), mockRequests.length);
  check('no uncaught browser errors', runtimeErrors.length === 0, runtimeErrors);
}
try {
  await main();
} catch (error) {
  results.push({ label: 'fatal', ok: false, detail: error.stack || String(error) });
  console.error(error);
  process.exitCode = 1;
  if (ws?.readyState === WebSocket.OPEN) {
    try { await screenshot('failure.png'); } catch {}
  }
} finally {
  for (const timer of timers) clearTimeout(timer);
  timers.clear();
  if (activeRun) { activeRun.res.destroy(); activeRun = undefined; }
  // Browser.close exits this script's isolated Edge profile, including child processes.
  if (ws?.readyState === WebSocket.OPEN) {
    try { await send('Browser.close', {}, 1500); } catch {}
  }
  if (ws && ws.readyState !== WebSocket.CLOSED) ws.close();
  for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(new Error('Test cleanup')); }
  pending.clear();
  if (mock?.listening) {
    mock.closeAllConnections();
    await new Promise(resolve => mock.close(resolve));
  }
  if (edge?.pid && edge.exitCode == null) {
    await Promise.race([new Promise(resolve => edge.once('exit', resolve)), delay(1200)]);
    if (edge.exitCode == null) edge.kill();
  }
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, 'results.json'), JSON.stringify({ passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length, results, mockErrors, runtimeErrors, browserLogs, mockRequests, requests }, null, 2));
  console.log(`Results: ${results.filter(r => r.ok).length} passed, ${results.filter(r => !r.ok).length} failed. Artifacts: ${DIR}`);
}
