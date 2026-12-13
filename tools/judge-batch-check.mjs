// Rebuild dist first, then serve it at http://127.0.0.1:5180.
// node tools/judge-batch-check.mjs
// Uses an isolated Edge profile (9416) and validates all binary requests in a local mock.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'tools/shots/judge-batch');
const SITE = 'http://127.0.0.1:5180';
const DEBUG = 'http://127.0.0.1:9416';
const TOKEN = 'batch-token-9416';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const SOURCE = '#include <iostream>\n// 批量浏览器测试\nint main(){std::cout << 6 << char(10);}\n';
const SECRET = 'PRIVATE_BATCH_答案_9416';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const checks = [], errors = [], runtimeErrors = [], requests = [], mockRequests = [];
let edge, ws, server, base, route, active, expectedCases = [], expectedMode = 'tokens', capabilities = true;
let scenario = 'mixed', phase = 'idle', calls = 0, singleCalls = 0, cancelCalls = 0, id = 0;
const pending = new Map(), timers = new Set();
const bytes = (...values) => Buffer.from(values);
const fixture = (name, input, expected) => ({ name, input: Buffer.from(input), expected: Buffer.from(expected) });
const standardCases = [
  fixture('case2', bytes(49, 0, 255, 128), Buffer.concat([Buffer.from(SECRET), bytes(10, 0, 254)])),
  fixture('case10', Buffer.from('中文 10\r\n'), Buffer.from('10\n')),
  fixture('case20', Buffer.from('20\n'), Buffer.from('20\n')),
  fixture('case30', Buffer.from('30\n'), Buffer.from('30\n')),
];
const verdicts = ['AC', 'WA', 'RE', 'TLE'];
function result(item, index, verdict = verdicts[index] || 'AC') {
  return { index: index + 1, name: item.name, verdict, elapsedMs: 12 + index, outputBytes: 8, message: `结果 ${verdict}`, diagnostics: verdict === 'RE' ? '<img src=x onerror=alert(1)> stderr' : '', ...(verdict === 'WA' ? { difference: { index: 2, expected: '<tag>答案 &', actual: '<script>window.__injected=1</script>' } } : {}) };
}
function check(label, ok, detail = null) {
  checks.push({ label, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail === null ? '' : ' ' + JSON.stringify(detail)}`);
  if (!ok) throw new Error(`${label}: ${JSON.stringify(detail)}`);
}
function later(fn, ms) { const timer = setTimeout(() => { timers.delete(timer); fn(); }, ms); timers.add(timer); return timer; }
function json(res, status, data) { if (!res.destroyed && !res.writableEnded) { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); } }
function finish(data) { const current = active; if (!current) return; active = undefined; phase = 'idle'; for (const timer of current.timers) { clearTimeout(timer); timers.delete(timer); } json(current.res, 200, data); }
async function mock(req, res) {
  mockRequests.push({ method: req.method, path: req.url, origin: req.headers.origin, auth: req.headers.authorization });
  if (req.headers.origin === SITE) { res.setHeader('Access-Control-Allow-Origin', SITE); res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS'); res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type'); res.setHeader('Access-Control-Allow-Private-Network', 'true'); }
  else if (req.headers.origin) return json(res, 403, { message: 'origin rejected' });
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return json(res, 401, { message: 'token required' });
  if (req.url === '/status') return json(res, 200, { version: 1, busy: !!active, phase, ...(capabilities ? { capabilities: ['batch-v1'] } : {}), ...(active && active.batch ? { batch: { total: expectedCases.length, completed: active.results.length, currentIndex: Math.min(active.results.length + 1, expectedCases.length), results: active.results } } : {}) });
  if (req.url === '/cancel') { cancelCalls++; check('cancel targets active batch', !!active?.batch); json(res, 200, { ok: true }); const current = active; current.timers.push(later(() => finish({ results: current.results, total: expectedCases.length, completed: current.results.length, passed: current.results.filter(r => r.verdict === 'AC').length, cancelled: true, compileResult: null }), 160)); return; }
  assert.equal(req.method, 'POST');
  assert.ok(req.url === '/batch' || req.url === '/run', 'only known execution endpoint');
  assert.ok(!active, 'one active job');
  const chunks = []; let length = 0;
  for await (const chunk of req) { length += chunk.length; assert.ok(length < 2 * 1024 * 1024); chunks.push(chunk); }
  const body = Buffer.concat(chunks); assert.ok(body.length >= 4);
  const jsonLength = body.readUInt32BE(0); assert.ok(jsonLength > 0 && jsonLength + 4 <= body.length);
  const metadata = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(4, 4 + jsonLength)));
  assert.equal(metadata.code, SOURCE); assert.equal(metadata.standard, 'c++20'); assert.equal(metadata.mode, expectedMode); assert.equal(metadata.timeLimit, 2);
  if (req.url === '/run') { singleCalls++; return json(res, 200, { verdict: 'AC', elapsedMs: 1, outputBytes: 2, message: '旧运行器单组通过', diagnostics: '' }); }
  calls++;
  assert.ok(capabilities, 'old runner must never receive /batch');
  assert.deepEqual(Object.keys(metadata).sort(), ['code', 'standard', 'mode', 'timeLimit', 'cases'].sort());
  assert.deepEqual(metadata.cases, expectedCases.map(item => ({ name: item.name, inputSize: item.input.length, expectedSize: item.expected.length })));
  let offset = 4 + jsonLength;
  for (const item of expectedCases) { assert.deepEqual(body.subarray(offset, offset + item.input.length), item.input); offset += item.input.length; assert.deepEqual(body.subarray(offset, offset + item.expected.length), item.expected); offset += item.expected.length; }
  assert.equal(offset, body.length, 'no trailing request bytes'); assert.ok(!JSON.stringify(metadata).includes(SECRET));
  check(`binary batch wire ${scenario}`, true, { names: metadata.cases.map(c => c.name), bytes: body.length });
  active = { res, batch: true, results: [], timers: [] }; phase = 'compiling'; const current = active;
  if (scenario === 'ce') { current.timers.push(later(() => finish({ results: [], total: expectedCases.length, completed: 0, passed: 0, cancelled: false, compileResult: { verdict: 'CE', elapsedMs: null, outputBytes: 0, message: '编译失败', diagnostics: '<diagnostic>expected semicolon</diagnostic>' } }), 1300)); return; }
  current.timers.push(later(() => { phase = 'running'; current.results.push(result(expectedCases[0], 0)); }, 400));
  if (scenario === 'cancel') return;
  current.timers.push(later(() => { current.results = expectedCases.map((item, index) => result(item, index)); finish({ results: current.results, total: expectedCases.length, completed: expectedCases.length, passed: current.results.filter(r => r.verdict === 'AC').length, cancelled: false, compileResult: null }); }, 2400));
}
function send(method, params = {}, timeoutMs = 10000) { return new Promise((resolve, reject) => { const requestId = ++id; const timer = setTimeout(() => { pending.delete(requestId); reject(new Error(`CDP timeout: ${method}`)); }, timeoutMs); pending.set(requestId, { resolve, reject, timer }); ws.send(JSON.stringify({ id: requestId, method, params })); }); }
async function evaluate(expression) { const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }); if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text); return response.result.value; }
async function until(expression, label = expression, timeout = 10000) { const deadline = Date.now() + timeout; while (Date.now() < deadline) { if (errors.length) throw new Error(errors.join('\n')); if (await evaluate(expression)) return; await delay(80); } throw new Error(`Timeout ${label}: ${await evaluate('document.querySelector("#status")?.textContent')}`); }
async function click(selector) { await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); }
async function value(selector, value) { await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))})()`); }
async function go() { await send('Page.navigate', { url: 'about:blank' }); await until('location.href === "about:blank" && document.readyState === "complete"', 'blank before navigation'); await send('Page.navigate', { url: SITE + route }); await until('document.readyState === "complete" && document.querySelector("#batch-mode") && document.querySelector("#connection").dataset.ok === "true"', 'load and connect'); }
async function select(selector, files) {
  const serialized = files.map(f => ({ name: f.path.split('/').at(-1), relative: f.relative || '', content: Array.from(f.content || []), size: f.size }));
  await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),dt=new DataTransfer();for(const a of ${JSON.stringify(serialized)}){const f=new File([new Uint8Array(a.content)],a.name);if(a.relative)Object.defineProperty(f,'webkitRelativePath',{value:a.relative});if(a.size!==undefined)Object.defineProperty(f,'size',{value:a.size});dt.items.add(f)}e.files=dt.files;e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
}
const selection = cases => cases.flatMap(item => [{ path: `${item.name}.in`, content: item.input }, { path: `${item.name}.out`, content: item.expected }]);
async function batch(files = selection(standardCases), selector = '#batch-files') { await select(selector, files); }
async function blocked(label, files) { await batch(files); const before = calls; await click('#run'); await delay(180); check(label, calls === before && !(await evaluate('document.querySelector("#run").disabled')), await evaluate('({status:document.querySelector("#status").textContent,pairs:document.querySelector("#pair-list").textContent.slice(0,600)})')); }
async function layout(width) { await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width < 600 }); const metrics = await evaluate('({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth})'); check(`batch no horizontal overflow ${width}px`, metrics.scroll <= metrics.width + 1, metrics); }
async function screenshot(name) { const image = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(path.join(DIR, name), Buffer.from(image.data, 'base64')); }
async function download() { const before = await evaluate('window.__downloads.length'); await click('#save-report'); await until(`window.__downloads.length > ${before}`, 'download report'); return evaluate('window.__downloads.at(-1)'); }
async function begin(mode = 'mixed') { scenario = mode; await click('#run'); await until('document.querySelector("#run").disabled', 'batch busy'); check(`all batch inputs locked ${mode}`, await evaluate('["batch-mode","batch-files","batch-folder","code","standard","compare","limit"].every(id=>document.getElementById(id).disabled)')); check(`pending test points ${mode}`, await evaluate(`document.querySelectorAll('#testpoint-grid .testpoint[data-verdict="PENDING"]').length === ${expectedCases.length}`)); }
async function finished() { await until('!document.querySelector("#run").disabled && !document.querySelector("#batch-results").hidden', 'batch completion'); }
async function main() {
  fs.mkdirSync(DIR, { recursive: true });
  let occupied = false; try { occupied = (await fetch(DEBUG + '/json/version', { signal: AbortSignal.timeout(700) })).ok; } catch {}
  check('isolated browser port 9416 free', !occupied);
  const response = await fetch(SITE + '/tools/judge/', { signal: AbortSignal.timeout(2500) }); const html = await response.text(); check('batch UI was built before test', response.ok && html.includes('id="batch-mode"') && html.includes('id="batch-files"'));
  server = http.createServer((req, res) => { void mock(req, res).catch(error => { errors.push(error.stack || String(error)); json(res, 500, { message: error.message }); }); });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); }); base = `http://127.0.0.1:${server.address().port}`; route = `/tools/judge/#port=${server.address().port}&token=${TOKEN}`;
  edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9416', `--user-data-dir=${path.join(DIR, 'profile')}`, 'about:blank'], { stdio: 'ignore' });
  let spawnError; edge.once('error', error => { spawnError = error; });
  let target; const deadline = Date.now() + 15000; while (Date.now() < deadline) { if (spawnError) throw spawnError; try { target = (await (await fetch(DEBUG + '/json/list', { signal: AbortSignal.timeout(800) })).json()).find(t => t.type === 'page'); } catch {} if (target) break; await delay(120); } assert.ok(target);
  ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  ws.addEventListener('message', ({ data }) => { const message = JSON.parse(data), entry = pending.get(message.id); if (entry) { clearTimeout(entry.timer); pending.delete(message.id); if (message.error) entry.reject(new Error(JSON.stringify(message.error))); else entry.resolve(message.result); } if (message.method === 'Runtime.exceptionThrown') runtimeErrors.push(message.params.exceptionDetails); if (message.method === 'Network.requestWillBeSent') { const r = message.params.request; requests.push({ url: r.url, method: r.method, hasPostData: r.hasPostData }); } });
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__downloads=[];const oldClick=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(!this.download)return oldClick.call(this);fetch(this.href).then(r=>r.text()).then(text=>window.__downloads.push({name:this.download,text}));};` });
  await layout(1440); await go();
  check('single mode is the default', !(await evaluate('document.querySelector("#batch-mode").checked')));
  check('connection hash consumed', await evaluate('location.hash === ""'));
  await value('#code', SOURCE); await value('#standard', 'c++20'); await value('#limit', '2'); await click('#batch-mode');
  await blocked('missing batch files blocks request', []);
  check('empty batch validation is meaningful', /选择|至少|没有|样例/.test(await evaluate('document.querySelector("#status").textContent')));
  await blocked('unmatched input blocks every case', [{ path: 'lonely.in', content: bytes(1) }]);
  check('unmatched pair listed', /lonely/.test(await evaluate('document.querySelector("#pair-list").textContent')));
  await blocked('duplicate .out and .ans blocks every case', [{ path: 'a.in' }, { path: 'a.out' }, { path: 'a.ans' }]);
  check('duplicate error listed', /重复|多个|冲突|歧义/.test(await evaluate('document.querySelector("#pair-list").textContent')));
  await blocked('basename is case-sensitive', [{ path: 'A.in' }, { path: 'a.out' }]);
  await blocked('duplicate input extension rejected', [{ path: 'd.in' }, { path: 'd.IN' }, { path: 'd.out' }]);
  await blocked('case name over 200 characters rejected', [{ path: 'n'.repeat(201) + '.in' }, { path: 'n'.repeat(201) + '.out' }]);
  await blocked('101 pairs rejected', Array.from({ length: 101 }, (_, i) => [{ path: `${i}.in` }, { path: `${i}.out` }]).flat());
  await blocked('file exceeding 512MiB rejected', [{ path: 'big.in', size: 512 * 1048576 + 1 }, { path: 'big.out' }]);
  await blocked('batch exceeding 2GiB rejected', Array.from({ length: 3 }, (_, i) => [{ path: `${i}.in`, size: 512 * 1048576 }, { path: `${i}.out`, size: 512 * 1048576 }]).flat());
  // Native chooser path validates the actual FileList flow as well as synthetic relative paths below.
  const nativePaths = [];
  for (const f of selection(standardCases.slice(0, 1))) { const full = path.join(DIR, f.path); fs.writeFileSync(full, f.content); nativePaths.push(full); }
  const { root } = await send('DOM.getDocument'); const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#batch-files' }); await send('DOM.setFileInputFiles', { nodeId, files: nativePaths });
  check('native multi-file chooser pairs files', await evaluate('document.querySelector("#pair-list").textContent.includes("case2") && document.querySelector("#pair-summary").textContent.includes("1")'));
  const reversed = selection(standardCases).reverse().map(f => f.path === 'case2.in' ? { ...f, path: 'case2.IN' } : f.path === 'case2.out' ? { ...f, path: 'case2.ANS' } : f);
  await batch(reversed); const names = await evaluate('document.querySelector("#pair-list").textContent'); check('natural 2 before 10 before 20', names.indexOf('case2') < names.indexOf('case10') && names.indexOf('case10') < names.indexOf('case20'), names);
  check('selection replaced old set', !names.includes('big') && !names.includes('lonely') && (await evaluate('document.querySelector("#pair-summary").textContent')).includes('4'));
  expectedCases = standardCases; await begin('mixed');
  await until('document.querySelector("#run").disabled && [...document.querySelectorAll("#batch-results .case-row")].some(r=>r.textContent.includes("case2")&&r.textContent.includes("AC"))', 'intermediate result while busy'); check('polling reveals completed case before final response', !!active); check('points show completed and currently running case', await evaluate('document.querySelectorAll("#testpoint-grid .testpoint[data-verdict=AC]").length === 1 && document.querySelectorAll("#testpoint-grid .testpoint[data-verdict=RUNNING]").length === 1'));
  await finished();
  const rows = await evaluate('[...document.querySelectorAll("#batch-results .case-row")].map(e=>e.textContent)');
  check('all four rows retain AC WA RE TLE', rows.length === 4 && rows.every((row, i) => row.includes(standardCases[i].name) && row.includes(verdicts[i])), rows);
  const summary = await evaluate('document.querySelector("#batch-summary").textContent'); check('batch summary exposes passed and total', summary.includes('4') && summary.includes('1'), summary);
  const pointColors = await evaluate('[...document.querySelectorAll("#testpoint-grid .testpoint")].map(e=>({verdict:e.dataset.verdict,text:e.textContent,bg:getComputedStyle(e).backgroundColor}))');
  check('test points retain AC WA RE TLE labels', pointColors.map(p=>p.verdict).join(',') === 'AC,WA,RE,TLE' && pointColors.every(p=>p.text.includes(p.verdict)), pointColors);
  check('each verdict uses a distinct visible color', new Set(pointColors.map(p=>p.bg)).size === 4 && pointColors.every(p=>!['transparent','rgba(0, 0, 0, 0)'].includes(p.bg)), pointColors);
  check('AC green and WA red match requested palette', pointColors[0].bg === 'rgb(82, 196, 26)' && pointColors[1].bg === 'rgb(231, 76, 60)', pointColors);
  await click('#testpoint-grid .testpoint[data-verdict="WA"]');
  check('clicking WA test point opens corresponding case details', await evaluate('document.querySelectorAll("#batch-results .case-row")[1].querySelector("details").open'));
  await evaluate('document.querySelectorAll("#batch-results details").forEach(e=>e.open=true)');
  check('difference and diagnostics remain escaped text', await evaluate('document.querySelector("#batch-results").textContent.includes("<script>window.__injected=1</script>") && document.querySelector("#batch-results").textContent.includes("<img src=x onerror=alert(1)>") && !document.querySelector("#batch-results script,#batch-results img,#batch-results tag") && !window.__injected'));
  const exported = await download(); const report = JSON.parse(exported.text); check('batch report retains all case outcomes', report.results?.length === 4 && report.total === 4 && report.completed === 4 && report.passed === 1, report);
  check('report omits code token and full answers', !exported.text.includes(SOURCE) && !exported.text.includes(TOKEN) && !exported.text.includes(SECRET) && !Object.hasOwn(report, 'code'));
  fs.writeFileSync(path.join(DIR, 'batch-report.json'), exported.text);
  for (const width of [320, 390, 1440]) { await layout(width); if (width === 390) await screenshot('batch-390.png'); }
  // Equal basenames in separate folders must stay independent; changing the chooser replaces the prior set.
  const nested = [fixture('data/alpha/t1', bytes(1), bytes(2)), fixture('data/beta/t1', bytes(3), bytes(4))];
  await batch(selection(nested).map(f => ({ ...f, relative: f.path })), '#batch-folder'); expectedCases = nested; expectedMode = 'exact'; await value('#compare', 'exact');
  const nestedText = await evaluate('document.querySelector("#pair-list").textContent'); check('folder pairing is relative-path-aware and replaces set', nestedText.includes('alpha/t1') && nestedText.includes('beta/t1') && !nestedText.includes('case2'), nestedText);
  await begin('ce'); await finished(); const ceText = await evaluate('document.querySelector("#result").textContent'); check('CE runs no case and shows diagnostic', ceText.includes('CE') && ceText.includes('expected semicolon') && !ceText.includes('· AC'), ceText); check('compile error response did not create case results', !(await download()).text.includes('"completed": 2')); check('compile failure colors every test point CE', await evaluate(`document.querySelectorAll('#testpoint-grid .testpoint[data-verdict="CE"]').length === ${nested.length}`));
  expectedCases = standardCases; await batch(); await begin('cancel');
  await until('[...document.querySelectorAll("#batch-results .case-row")].some(r=>r.textContent.includes("case2")&&r.textContent.includes("AC"))', 'cancel after first completed case'); await click('#cancel'); await finished();
  const cancelled = await evaluate('({rows:[...document.querySelectorAll("#batch-results .case-row")].map(e=>e.textContent),summary:document.querySelector("#batch-summary").textContent,status:document.querySelector("#status").textContent})');
  check('cancel retains completed case and marks pending unrun', cancelled.rows.length === 4 && cancelled.rows[0].includes('AC') && cancelled.rows.slice(1).every(row => /未运行|未测试|未执行|待测试/.test(row)), cancelled);
  check('cancel sent exactly once', cancelCalls === 1); check('cancel preserves AC color and marks remaining points skipped', await evaluate('document.querySelectorAll("#testpoint-grid .testpoint[data-verdict=AC]").length === 1 && document.querySelectorAll("#testpoint-grid .testpoint[data-verdict=SKIPPED]").length === 3'));
  capabilities = false; await go(); await value('#code', SOURCE); await value('#standard', 'c++20'); await value('#limit', '2'); expectedMode = 'tokens'; await click('#batch-mode'); await batch(); const before = calls; await click('#run'); await delay(180);
  check('old runner batch blocked with update help', calls === before && /更新|重新下载|不支持/.test(await evaluate('document.querySelector("#status").textContent + document.querySelector("#batch-upgrade").textContent')));
  await click('#batch-mode'); await select('#input-file', [{ path: 'single.in', content: bytes(1) }]); await select('#answer-file', [{ path: 'single.out', content: bytes(2) }]); await click('#run'); await until('document.querySelector("#summary").textContent === "旧运行器单组通过"', 'old runner single mode still works'); check('old runner single request allowed', singleCalls === 1);
  check('no mock or browser exceptions', errors.length === 0 && runtimeErrors.length === 0, { errors, runtimeErrors });
  const forbidden = requests.filter(r => !r.url.startsWith(base + '/') && r.method === 'POST'); check('no upload outside local runner mock', forbidden.length === 0, forbidden);
  check('batch runs are exactly mixed CE cancel', calls === 3, calls);
}
try { await main(); } catch (error) { checks.push({ label: 'fatal', ok: false, detail: error.stack || String(error) }); console.error(error); process.exitCode = 1; if (ws?.readyState === WebSocket.OPEN) { try { await screenshot('failure.png'); } catch {} } }
finally {
  for (const timer of timers) clearTimeout(timer); timers.clear(); if (active) { active.res.destroy(); active = undefined; }
  if (ws?.readyState === WebSocket.OPEN) { try { await send('Browser.close', {}, 1500); } catch {} } ws?.close();
  for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(new Error('test cleanup')); } pending.clear();
  if (server?.listening) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  if (edge?.pid && edge.exitCode == null) { await Promise.race([new Promise(resolve => edge.once('exit', resolve)), delay(1200)]); if (edge.exitCode == null) edge.kill(); }
  fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(path.join(DIR, 'results.json'), JSON.stringify({ passed: checks.filter(c => c.ok).length, failed: checks.filter(c => !c.ok).length, checks, errors, runtimeErrors, requests, mockRequests }, null, 2));
  console.log(`Results: ${checks.filter(c => c.ok).length} passed, ${checks.filter(c => !c.ok).length} failed. ${DIR}`);
}
