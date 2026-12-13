// Build dist first and serve it at http://127.0.0.1:5180, then run:
// node tools/stress-check.mjs
// Owns an isolated Edge profile/debug port 9417 and an ephemeral authenticated mock.
// Screenshots, downloaded fixtures and the machine-readable report are ignored artifacts.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'tools/shots/stress');
const SITE = process.env.STRESS_SITE || 'http://127.0.0.1:5180';
const DEBUG = 'http://127.0.0.1:9417';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const TOKEN = 'private-stress-token-9417';
const SOURCE = '#include <iostream>\n// UTF-8 中文 source-private-9417\nint main(){std::cout << 6 << char(10);}\n';
const SOURCES = Object.fromEntries(['generator', 'reference', 'candidate'].map(key => [key, `// ${key}\n${SOURCE}`]));
const stages = ['generator', 'reference', 'candidate'];
const artifactBytes = {
  'input.txt': Buffer.from([49, 0, 255, 128, 10]),
  'expected.txt': Buffer.concat([Buffer.from('private-answer-9417 中文\r\n'), Buffer.from([0, 254, 255])]),
  'actual.txt': Buffer.from([60, 115, 99, 114, 105, 112, 116, 62, 0, 128]),
};
const checks = [], errors = [], runtimeErrors = [], requests = [], mockRequests = [];
const pending = new Map(), timers = new Set();
let edge, ws, server, base, route, active;
let callId = 0, calls = 0, cancelCalls = 0, wrongTool = false, foreignBusy = false;
let scenario = { verdict: 'WA', stage: 'compare', duration: 1900 }, phase = 'idle';
let expectedSources = { ...SOURCES }, expectedSettings = { standard: 'c++20', mode: 'tokens', rounds: 5, seed: '4294967295', timeLimit: 2 };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function check(label, ok, detail = null) {
  checks.push({ label, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail === null ? '' : ' ' + JSON.stringify(detail)}`);
  if (!ok) throw new Error(`${label}: ${JSON.stringify(detail)}`);
}
function later(fn, ms) {
  const timer = setTimeout(() => { timers.delete(timer); fn(); }, ms);
  timers.add(timer); return timer;
}
function json(res, code, data) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}
function result(verdict = scenario.verdict, stage = scenario.stage) {
  const completed = verdict === 'PASS' ? expectedSettings.rounds : verdict === 'CE' ? 0 : 1;
  return {
    verdict, completed, round: verdict === 'CE' ? null : 2, seed: verdict === 'CE' ? null : '0', stage,
    message: `${verdict} mock result ${stage || 'complete'}`,
    elapsedMs: 42.5, diagnostics: verdict === 'PASS' ? '' : '<img src=x onerror="window.__injected=1"> stderr & 编译信息',
    ...(verdict === 'WA' ? { difference: { index: 7, expected: '<tag>答案 &', actual: '<script>window.__injected=1</script>' } } : {}),
    ...(completed ? { last: { round: 1, seed: '4294967295', generatorMs: 1.25, referenceMs: 2.5, candidateMs: 3.75 } } : {}),
    artifacts: verdict === 'WA' ? Object.entries(artifactBytes).map(([name, bytes]) => ({ name, bytes: bytes.length })) : [],
  };
}
function finish(data) {
  const current = active; if (!current) return;
  active = undefined; phase = 'idle';
  for (const timer of current.timers) { clearTimeout(timer); timers.delete(timer); }
  json(current.res, 200, data);
}
async function mock(req, res) {
  mockRequests.push({ method: req.method, path: req.url, origin: req.headers.origin, auth: req.headers.authorization });
  if (req.headers.origin === SITE) {
    res.setHeader('Access-Control-Allow-Origin', SITE);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  } else if (req.headers.origin) return json(res, 403, { message: 'origin rejected' });
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  assert.equal(req.headers.authorization, `Bearer ${TOKEN}`, 'every local API call uses bearer header');
  const url = new URL(req.url, base);
  assert.ok(!url.searchParams.has('token'), 'token must never travel in request URLs');
  if (req.method === 'GET' && url.pathname === '/status') {
    return json(res, 200, {
      version: 1, tool: wrongTool ? 'judge' : 'stress', busy: !!active || foreignBusy, phase: foreignBusy ? 'candidate' : phase,
      ...(active || foreignBusy ? { progress: { completed: active?.progress || 0, round: 2, seed: '0', ...(active?.progress ? { last: { round: 1, seed: '4294967295', generatorMs: 1.25, referenceMs: 2.5, candidateMs: 3.75 } } : {}) } } : {}),
    });
  }
  if (req.method === 'GET' && url.pathname === '/artifact') {
    assert.deepEqual([...url.searchParams.keys()], ['name']);
    const name = url.searchParams.get('name');
    assert.ok(Object.hasOwn(artifactBytes, name), 'artifact request is whitelisted');
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(artifactBytes[name]); return;
  }
  assert.equal(req.method, 'POST');
  if (url.pathname === '/cancel') {
    cancelCalls++; assert.ok(active, 'cancel only owns an active task');
    json(res, 200, { ok: true });
    phase = 'cancelling'; active.timers.push(later(() => finish(result('CANCELLED', 'candidate')), 120)); return;
  }
  assert.equal(url.pathname, '/stress', 'independent stress endpoint only');
  assert.ok(!active && !foreignBusy, 'only one active task');
  assert.match(req.headers['content-type'] || '', /^application\/json(?:;|$)/);
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; assert.ok(size < 4 * 1048576); chunks.push(chunk); }
  const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  assert.deepEqual(Object.keys(body).sort(), [...stages, ...Object.keys(expectedSettings)].sort(), 'request contains only contract fields');
  assert.deepEqual(body, { ...expectedSources, ...expectedSettings });
  calls++; check(`JSON request ${scenario.verdict}/${scenario.stage || 'complete'}`, true, { call: calls, rounds: body.rounds, seed: body.seed });
  active = { res, progress: 0, timers: [] }; phase = 'compiling_generator';
  const current = active;
  current.timers.push(later(() => { phase = 'candidate'; current.progress = 1; }, 180));
  if (scenario.verdict !== 'CANCELLED') current.timers.push(later(() => finish(result()), scenario.duration || 450));
}
function send(method, params = {}, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const id = ++callId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, timeoutMs);
    pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
  return response.result.value;
}
async function until(expression, label = expression, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (errors.length) throw new Error(errors.join('\n'));
    if (await evaluate(expression)) return;
    await delay(80);
  }
  throw new Error(`Timeout ${label}: ${await evaluate('document.querySelector("#status")?.textContent')}`);
}
async function click(selector) { await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); }
async function value(selector, text) {
  await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(text)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
}
async function navigate(url, ready) {
  await send('Page.navigate', { url: 'about:blank' });
  await until('location.href === "about:blank" && document.readyState === "complete"', 'blank before navigation');
  await send('Page.navigate', { url });
  await until(`document.readyState === "complete" && (${ready})`, 'page loaded');
}
async function go(connected = true) {
  await navigate(SITE + route, 'document.querySelector("#generator-code")');
  await until(connected ? 'document.querySelector("#connection").dataset.ok === "true"' : 'document.querySelector("#connection").textContent.includes("失败")', connected ? 'hash auto-connect' : 'wrong runner rejected');
}
async function configure() {
  for (const key of stages) await value(`#${key}-code`, expectedSources[key]);
  for (const [key, val] of Object.entries(expectedSettings)) await value('#' + ({ mode: 'compare-mode', timeLimit: 'time-limit' }[key] || key), String(val));
}
async function blocked(label) {
  const before = calls; await click('#run'); await delay(130);
  const message = await evaluate('document.querySelector("#status").textContent');
  check(label, calls === before && !(await evaluate('document.querySelector("#run").disabled')) && message.trim().length > 0, message);
}
async function select(selector, file) {
  const serialized = { name: file.name, content: Array.from(file.content || []), size: file.size };
  await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),a=${JSON.stringify(serialized)},dt=new DataTransfer(),f=new File([new Uint8Array(a.content)],a.name);if(a.size!==undefined)Object.defineProperty(f,'size',{value:a.size});dt.items.add(f);e.files=dt.files;e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until('!document.querySelector("#run").disabled', 'source file finished loading');
}
async function begin(verdict, stage = null, duration = 450) {
  scenario = { verdict, stage, duration };
  await click('#run'); await until('document.querySelector("#run").disabled', 'run locks controls');
  // Check controls as a user would encounter them during the pending request.
  check(`source/options locked during ${verdict}/${stage || 'complete'}`, await evaluate('Array.from(document.querySelectorAll(".source input,.source textarea,.options input,.options select,#load-example,#port,#token,#connect")).every(e=>e.disabled)'));
  check(`old result/downloads cleared for ${verdict}/${stage || 'complete'}`, await evaluate('document.querySelector("#result").hidden && document.querySelector("#download-report").disabled && [...document.querySelectorAll("[data-artifact]")].every(e=>e.hidden&&e.disabled)'));
}
async function finished(verdict) {
  await until(`!document.querySelector('#result').hidden && document.querySelector('#verdict').dataset.verdict === ${JSON.stringify(verdict)} && !document.querySelector('#run').disabled`, `${verdict} final response`);
  check(`${verdict} visible textual verdict`, (await evaluate('document.querySelector("#verdict").textContent')).includes(verdict));
}
async function download(selector) {
  const before = await evaluate('window.__downloads.length'); await click(selector);
  await until(`window.__downloads.length > ${before}`, `download ${selector}`);
  return evaluate('window.__downloads.at(-1)');
}
async function layout(width) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width < 600 });
  const metrics = await evaluate('({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,offenders:[...document.querySelectorAll("#stress-tool *")].filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.right>document.documentElement.clientWidth+1}).map(e=>e.id||e.tagName).slice(0,8)})');
  check(`no horizontal document overflow ${width}px`, metrics.scroll <= metrics.width + 1, metrics);
}
async function screenshot(name) {
  const image = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(DIR, name), Buffer.from(image.data, 'base64'));
}
async function main() {
  fs.mkdirSync(DIR, { recursive: true });
  let occupied = false;
  try { occupied = (await fetch(DEBUG + '/json/version', { signal: AbortSignal.timeout(700) })).ok; } catch {}
  check('isolated Edge debug port 9417 is free', !occupied);
  const response = await fetch(SITE + '/tools/stress/', { signal: AbortSignal.timeout(3000) });
  check('stress page built and served before test', response.ok && (await response.text()).includes('id="generator-code"'));
  server = http.createServer((req, res) => { void mock(req, res).catch(error => { errors.push(error.stack || String(error)); json(res, 500, { message: error.message }); }); });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  check('mock does not occupy real runner default port', server.address().port !== 27124);
  base = `http://127.0.0.1:${server.address().port}`;
  route = `/tools/stress/#port=${server.address().port}&token=${TOKEN}`;
  edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9417', `--user-data-dir=${path.join(DIR, 'profile')}`, 'about:blank'], { stdio: 'ignore' });
  let spawnError; edge.once('error', error => { spawnError = error; });
  let target; const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    try { target = (await (await fetch(DEBUG + '/json/list', { signal: AbortSignal.timeout(800) })).json()).find(t => t.type === 'page'); } catch {}
    if (target) break; await delay(120);
  }
  assert.ok(target, 'Edge debugging target available');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  ws.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data), entry = pending.get(message.id);
    if (entry) { clearTimeout(entry.timer); pending.delete(message.id); if (message.error) entry.reject(new Error(JSON.stringify(message.error))); else entry.resolve(message.result); }
    if (message.method === 'Runtime.exceptionThrown') runtimeErrors.push(message.params.exceptionDetails);
    if (message.method === 'Network.requestWillBeSent') { const r = message.params.request; requests.push({ url: r.url, method: r.method, type: message.params.type }); }
  });
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__downloads=[];const oldClick=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(!this.download)return oldClick.call(this);const name=this.download;fetch(this.href).then(r=>r.arrayBuffer()).then(b=>window.__downloads.push({name,bytes:Array.from(new Uint8Array(b))}));};` });
  await layout(1440); await go();
  check('connection fragment removed from address bar', await evaluate('location.hash === ""'));
  check('hash populated local connection fields', await evaluate(`document.querySelector('#port').value === '${server.address().port}' && document.querySelector('#token').value === ${JSON.stringify(TOKEN)}`));
  wrongTool = true; await go(false);
  check('judge or incompatible runner cannot start stress task', await evaluate('document.querySelector("#run").disabled && /stress|独立|对拍运行器/.test(document.querySelector("#status").textContent)'));
  wrongTool = false; await go(); await configure();
  for (const key of stages) { await value(`#${key}-code`, ' \n\t'); await blocked(`${key} source required`); await value(`#${key}-code`, expectedSources[key]); }
  for (const [id, invalid, valid] of [
    ['rounds', '0', '5'], ['rounds', '10001', '5'], ['rounds', '1.5', '5'], ['rounds', '', '5'],
    ['seed', '-1', '4294967295'], ['seed', '4294967296', '4294967295'], ['seed', '1e3', '4294967295'], ['seed', '', '4294967295'],
    ['time-limit', '0', '2'], ['time-limit', '61', '2'], ['time-limit', '1.5', '2'],
  ]) { await value('#' + id, invalid); await blocked(`${id} rejects ${JSON.stringify(invalid)}`); await value('#' + id, valid); }
  await value('#candidate-code', '中'.repeat(349526)); await blocked('pasted source size limit counts UTF-8 bytes'); await value('#candidate-code', SOURCES.candidate);
  for (const key of stages) {
    const text = `// uploaded-${key}-私有源\n${SOURCE}`;
    await select(`#${key}-file`, { name: `${key}.cpp`, content: Buffer.from(text) });
    check(`${key} UTF-8 file upload preserves full source`, await evaluate(`document.querySelector('#${key}-code').value === ${JSON.stringify(text)}`));
    expectedSources[key] = text;
  }
  await select('#candidate-file', { name: 'invalid.cpp', content: Buffer.from([0xc3, 0x28, 0xff]) });
  check('invalid UTF-8 rejected and previous source retained', await evaluate(`document.querySelector('#candidate-code').value === ${JSON.stringify(expectedSources.candidate)} && /UTF-8|失败/.test(document.querySelector('#candidate-meta').textContent)`));
  await select('#candidate-file', { name: 'huge.cpp', size: 1048577 });
  check('oversize uploaded file rejected without replacing source', await evaluate(`document.querySelector('#candidate-code').value === ${JSON.stringify(expectedSources.candidate)} && /1 MiB|超过/.test(document.querySelector('#candidate-meta').textContent)`));
  await click('#load-example');
  const examples = await evaluate('Object.fromEntries(["generator","reference","candidate"].map(k=>[k,document.getElementById(k+"-code").value]))');
  check('example contains three multiline C++ programs', stages.every(key => examples[key].includes('int main(') && examples[key].includes('#include') && examples[key].includes('\n')));
  check('example generator consumes argv seed and sources use valid newline literals', /argv\[1\]/.test(examples.generator) && stages.every(key => !examples[key].includes("'\\\\n'") && (examples[key].includes("'\\n'") || examples[key].includes('char(10)'))));
  await configure();
  await begin('WA', 'compare', 1900);
  await until('!document.querySelector("#progress-panel").hidden && document.querySelector("#progress-text").textContent.includes("已完成 1")', 'intermediate progress before final response');
  check('progress exposes round seed and separate timings while task pending', !!active && await evaluate('document.querySelector("#progress-text").textContent.includes("种子 0") && document.querySelector("#last-round").textContent.includes("4294967295") && document.querySelector("#last-round").textContent.includes("1.3 ms")'));
  await finished('WA');
  check('WA identifies comparison stage and reproducible round/seed', await evaluate('/输出比较/.test(document.querySelector("#summary").textContent) && document.querySelector("#metrics").textContent.includes("2") && document.querySelector("#metrics").textContent.includes("种子 0")'));
  check('difference snippets and diagnostics are escaped text', await evaluate('document.querySelector("#actual").textContent.includes("<script>window.__injected=1</script>") && document.querySelector("#expected").textContent.includes("<tag>答案 &") && document.querySelector("#diagnostics").textContent.includes("<img src=x") && !document.querySelector("#result script,#result img,#result tag") && !window.__injected'));
  const waColor = await evaluate('getComputedStyle(document.querySelector("#verdict")).backgroundColor');
  check('WA verdict uses red', waColor === 'rgb(231, 76, 60)', waColor);
  for (const [name, bytes] of Object.entries(artifactBytes)) {
    const item = await download(`[data-artifact="${name}"]`);
    check(`${name} download keeps raw binary bytes`, Buffer.from(item.bytes).equals(bytes), { name: item.name, bytes: item.bytes.length });
    fs.writeFileSync(path.join(DIR, name), Buffer.from(item.bytes));
  }
  const reportFile = await download('#download-report'), reportText = Buffer.from(reportFile.bytes).toString('utf8'), report = JSON.parse(reportText);
  check('JSON report contains final WA outcome and reproduction metadata', reportText.includes('"WA"') && reportText.includes('4294967295') && reportText.includes('input.txt'), { keys: Object.keys(report) });
  check('report excludes bearer token, source code, and full artifact data', !reportText.includes(TOKEN) && !reportText.includes('source-private-9417') && !reportText.includes('uploaded-') && !reportText.includes('private-answer-9417') && !stages.some(key => reportText.includes(expectedSources[key])));
  fs.writeFileSync(path.join(DIR, 'wa-report.json'), reportText);
  await evaluate('document.querySelector("#diagnostics-wrap").open=true;document.querySelector("#result").scrollIntoView()');
  for (const width of [320, 390, 768, 1440]) { await layout(width); await screenshot(`stress-wa-${width}.png`); }
  for (const stage of stages) {
    await begin('CE', stage); await finished('CE');
    check(`compile failure identifies ${stage} and diagnostic`, await evaluate(`document.querySelector('#summary').textContent.includes(${JSON.stringify({ generator: '生成器', reference: '标准程序', candidate: '待测程序' }[stage])}) && document.querySelector('#diagnostics').textContent.includes('stderr') && document.querySelector('#artifacts').hidden`));
  }
  const colors = { WA: waColor };
  for (const [verdict, stage] of [['RE', 'reference'], ['TLE', 'candidate'], ['OLE', 'generator']]) {
    await begin(verdict, stage); await finished(verdict);
    colors[verdict] = await evaluate('getComputedStyle(document.querySelector("#verdict")).backgroundColor');
    check(`${verdict} keeps failed stage visible`, await evaluate(`document.querySelector('#summary').textContent.includes(${JSON.stringify({ generator: '生成器', reference: '标准程序', candidate: '待测程序' }[stage])})`));
  }
  check('runtime error and time/output limit have distinct visible colors', colors.RE !== colors.WA && colors.RE !== colors.TLE && colors.TLE === colors.OLE && Object.values(colors).every(c => !['transparent', 'rgba(0, 0, 0, 0)'].includes(c)), colors);
  await begin('CANCELLED', 'candidate');
  await until('document.querySelector("#progress-text").textContent.includes("已完成 1")', 'progress before cancellation');
  await click('#cancel'); await finished('CANCELLED');
  check('cancel request sent exactly once', cancelCalls === 1, cancelCalls);
  expectedSettings.mode = 'exact'; expectedSettings.seed = '0';
  await value('#compare-mode', 'exact'); await value('#seed', '0000');
  await begin('PASS', null, 1200); await finished('PASS');
  check('PASS clears old difference diagnostics and artifacts', await evaluate('document.querySelector("#difference").hidden && document.querySelector("#diagnostics-wrap").hidden && document.querySelector("#artifacts").hidden && [...document.querySelectorAll("[data-artifact]")].every(e=>e.hidden)'));
  const passColor = await evaluate('getComputedStyle(document.querySelector("#verdict")).backgroundColor');
  check('PASS verdict uses green', passColor === 'rgb(82, 196, 26)', passColor);
  foreignBusy = true; await click('#connect');
  await until('document.querySelector("#connection").textContent.includes("忙碌")', 'another task busy');
  const beforeBusy = calls;
  await click('#run'); await click('#cancel'); await delay(120);
  check('other task blocks run and cannot be cancelled from this page', calls === beforeBusy && cancelCalls === 1 && await evaluate('document.querySelector("#run").disabled && document.querySelector("#cancel").hidden'));
  foreignBusy = false; await click('#connect'); await until('!document.querySelector("#run").disabled', 'runner idle again');
  const stressLink = JSON.stringify('a[href="/tools/stress/"]');
  await navigate(SITE + '/oi/', `document.querySelector(${stressLink})`);
  check('OI directory links independent stress tool', await evaluate(`[...document.querySelectorAll(${stressLink})].some(e=>e.textContent.includes("对拍"))`));
  await navigate(SITE + '/tools/', `document.querySelector(${stressLink})`);
  check('tool directory exposes stress under OI category', await evaluate(`(()=>{const a=document.querySelector(${stressLink});return a.closest("[data-cat]")?.dataset.cat==="oi" || a.closest("[data-category]")?.dataset.category==="oi"})()`));
  await navigate(SITE + '/tools/judge/', 'document.querySelector("#batch-mode") && document.querySelector("#batch-files")');
  check('separate judge route retains single and batch UI', await evaluate('!!document.querySelector("#code") && !!document.querySelector("#input-file") && !!document.querySelector("#answer-file") && !document.querySelector("#generator-code")'));
  check('no browser or mock exceptions', errors.length === 0 && runtimeErrors.length === 0, { errors, runtimeErrors });
  const apiRequests = requests.filter(r => ['Fetch', 'XHR'].includes(r.type));
  check('XHR/fetch never contains connection token in URL', !apiRequests.some(r => r.url.includes(TOKEN) || /[?&]token=/.test(r.url)));
  check('source uploads stay on authenticated local mock', !requests.some(r => r.method === 'POST' && !r.url.startsWith(base + '/')));
  check('mock received only known authenticated endpoints', mockRequests.filter(r => r.method !== 'OPTIONS').every(r => r.auth === `Bearer ${TOKEN}` && /^\/(status|stress|cancel|artifact)(\?|$)/.test(r.path)));
  check('all expected final scenarios ran', calls === 9, calls);
}
try { await main(); }
catch (error) {
  checks.push({ label: 'fatal', ok: false, detail: error.stack || String(error) });
  console.error(error); process.exitCode = 1;
  if (ws?.readyState === WebSocket.OPEN) { try { await screenshot('failure.png'); } catch {} }
}
finally {
  for (const timer of timers) clearTimeout(timer); timers.clear();
  if (active) { active.res.destroy(); active = undefined; }
  if (ws?.readyState === WebSocket.OPEN) { try { await send('Browser.close', {}, 1500); } catch {} }
  ws?.close();
  for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(new Error('test cleanup')); } pending.clear();
  if (server?.listening) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  if (edge?.pid && edge.exitCode == null) {
    await Promise.race([new Promise(resolve => edge.once('exit', resolve)), delay(1200)]);
    if (edge.exitCode == null) edge.kill();
  }
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, 'results.json'), JSON.stringify({ passed: checks.filter(c => c.ok).length, failed: checks.filter(c => !c.ok).length, checks, errors, runtimeErrors, requests, mockRequests }, null, 2));
  console.log(`Results: ${checks.filter(c => c.ok).length} passed, ${checks.filter(c => !c.ok).length} failed. ${DIR}`);
}
