// Build first, then run: node tools/image-pdf-check.mjs (Windows Edge required).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { PDFDocument, degrees } from 'pdf-lib';

const require = createRequire(import.meta.url);
const root = path.resolve('dist');
const dir = path.resolve('tools/shots/image-pdf');
fs.mkdirSync(dir, { recursive: true });
const results = [], errors = [];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (label, ok, detail = '') => {
  results.push({ label, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' — ' + JSON.stringify(detail) : ''}`);
  if (!ok) throw new Error(label);
};
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  let file = req.url === '/__test__/pdf.mjs' ? require.resolve('pdfjs-dist') : path.join(root, decodeURIComponent(req.url.split('?')[0]));
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(5197, '127.0.0.1', resolve); });
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [
  '--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=9427',
  `--user-data-dir=${path.join(dir, 'profile-' + process.pid)}`, 'about:blank',
], { stdio: 'ignore' });
let ws;
try {
  let target;
  for (let i = 0; i < 100; i++) {
    try { target = (await (await fetch('http://127.0.0.1:9427/json/list')).json()).find(t => t.type === 'page'); } catch {}
    if (target) break;
    await delay(100);
  }
  if (!target) throw new Error('Edge startup timeout');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text);
    const request = pending.get(message.id);
    if (request) { pending.delete(message.id); message.error ? request.reject(message.error) : request.resolve(message.result); }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); ws.send(JSON.stringify({ id: n, method, params })); });
  const evaluate = async expression => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async expression => {
    for (let i = 0; i < 300; i++) { if (await evaluate(expression)) return; await delay(100); }
    throw new Error('Timed out: ' + expression);
  };
  await send('Page.enable'); await send('Runtime.enable');
  const go = async route => {
    await send('Page.navigate', { url: 'http://127.0.0.1:5197' + route });
    await until(`location.pathname===${JSON.stringify(route)} && document.readyState === "complete"`);
    await delay(150);
    await evaluate(`window.exports=[];HTMLAnchorElement.prototype.click=function(){const name=this.download;fetch(this.href).then(r=>r.blob()).then(blob=>new Promise(resolve=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.readAsDataURL(blob)})).then(data=>exports.push({name,data}))}`);
  };
  const file = async (selector, files) => { const { root } = await send('DOM.getDocument'); const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector }); await send('DOM.setFileInputFiles', { nodeId, files }); };
  const download = async selector => { const count = await evaluate('exports.length'); await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); await until(`exports.length>${count}`); return evaluate('exports.at(-1)'); };
  const change = (selector, value, event = 'input') => evaluate(`document.querySelector(${JSON.stringify(selector)}).value=${JSON.stringify(value)};document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new Event(${JSON.stringify(event)},{bubbles:true}))`);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const imageReady = () => until('!document.querySelector("#btn-download").disabled');
  await go('/tools/image/');
  const png = await evaluate(`(()=>{const c=document.createElement('canvas');c.width=800;c.height=600;const x=c.getContext('2d');const d=x.createImageData(800,600);let seed=31;for(let i=0;i<d.data.length;i+=4){for(let j=0;j<3;j++){seed=(seed*1664525+1013904223)>>>0;d.data[i+j]=seed>>>24}d.data[i+3]=255}x.putImageData(d,0,0);return c.toDataURL().split(',')[1]})()`);
  const photo = path.join(dir, 'noise.png'); fs.writeFileSync(photo, Buffer.from(png, 'base64'));
  await file('#file', [photo]); await imageReady();
  await click('#target-mode'); await change('#target-size', '150'); await imageReady();
  let output = await download('#btn-download');
  check('WebP meets 150KB target', output.name.endsWith('.webp') && Buffer.from(output.data, 'base64').length <= 150 * 1024, Buffer.from(output.data, 'base64').length);
  await click('input[value="jpeg"]'); await imageReady(); output = await download('#btn-download');
  check('JPEG meets 150KB target', output.name.endsWith('.jpg') && Buffer.from(output.data, 'base64').length <= 150 * 1024, Buffer.from(output.data, 'base64').length);
  const blocked = await evaluate(`document.querySelector('#target-size').value='0';document.querySelector('#target-size').dispatchEvent(new Event('input'));document.querySelector('#btn-download').click();document.querySelector('#btn-download').disabled`);
  check('Setting change immediately blocks stale download', blocked);
  await until('document.querySelector("#status").textContent.includes("10 到")');
  check('Invalid target rejected', await evaluate('document.querySelector("#btn-download").disabled'));
  await change('#target-size', '10'); await imageReady(); output = await download('#btn-download');
  check('Unreachable target disclosed honestly', Buffer.from(output.data, 'base64').length > 10 * 1024 && (await evaluate('document.querySelector("#status").textContent')).includes('高于目标'));
  await click('input[value="png"]'); await imageReady();
  check('PNG hides target-size options', await evaluate('document.querySelector("#target-mode-wrap").hidden'));
  output = await download('#btn-download'); check('PNG conversion still exports', output.name.endsWith('.png'));
  await click('#btn-remove'); check('Reset disables old output', await evaluate('document.querySelector("#btn-download").disabled && document.querySelector("#work").hidden'));

  const fixture = await PDFDocument.create();
  for (const angle of [0, 90, 180, 270]) { const page = fixture.addPage([400 + angle / 90, 600]); page.setRotation(degrees(angle)); page.setCropBox(10, 20, 380, 560); }
  const pdf = path.join(dir, 'rotated.pdf'); fs.writeFileSync(pdf, await fixture.save());
  await go('/tools/pdf/'); await file('#files', [pdf]); await until('!document.querySelector("#download").disabled && document.querySelectorAll(".pdf-file").length===1');
  output = await download('#download');
  check('Existing merge export preserves pages', (await PDFDocument.load(Buffer.from(output.data, 'base64'))).getPageCount() === 4);
  await change('#mode', 'extract', 'change'); await change('#range', '1,3');
  output = await download('#download');
  check('Existing range export preserves selected order', (await PDFDocument.load(Buffer.from(output.data, 'base64'))).getPages().map(p => p.getWidth()).join(',') === '400,402');
  await change('#range', '99'); await click('#download'); await until('!document.querySelector("#download").disabled');
  check('Existing invalid range rejected', (await evaluate('document.querySelector("#status-text").textContent')).includes('1 到 4'));
  await change('#mode', 'organize', 'change'); await click('#add-page-numbers'); await click('#watermark-enabled');
  await change('#watermark-text', '仅供预览 · 本地测试'); await change('#crop-margin', '5');
  output = await download('#download'); fs.writeFileSync(path.join(dir, 'enhanced.pdf'), Buffer.from(output.data, 'base64'));
  let doc = await PDFDocument.load(Buffer.from(output.data, 'base64'));
  check('PDF preserves all rotations', doc.getPages().map(p => p.getRotation().angle).join(',') === '0,90,180,270');
  check('PDF crop applies in millimetres', doc.getPages().every(p => Math.abs(p.getCropBox().width - (380 - 10 * 72 / 25.4)) < 0.001));
  const parsed = await evaluate(`(async()=>{const lib=await import('/__test__/pdf.mjs');lib.GlobalWorkerOptions.workerSrc='/js/pdf.worker.min.mjs';const data=Uint8Array.from(atob(exports.at(-1).data),c=>c.charCodeAt(0));const doc=await lib.getDocument({data}).promise;const info=[];for(let i=1;i<=doc.numPages;i++){const p=await doc.getPage(i);const v=p.getViewport({scale:1});const t=(await p.getTextContent()).items.find(x=>x.str===String(i));const m=t?lib.Util.transform(v.transform,t.transform):null;const ops=await p.getOperatorList();info.push({page:i,width:v.width,height:v.height,m,images:ops.fnArray.filter(x=>x===lib.OPS.paintImageXObject||x===lib.OPS.paintInlineImageXObject).length})}return info})()`);
  for (const p of parsed) {
    check(`Page ${p.page} number is upright at visible bottom`, p.m && Math.abs(p.m[0] - 10) < 0.01 && Math.abs(p.m[1]) < 0.01 && Math.abs(p.m[4] + 2.78 - p.width / 2) < 0.1 && Math.abs(p.m[5] - (p.height - 10)) < 0.1, p);
    check(`Page ${p.page} watermark present`, p.images > 0);
  }
  await click('#watermark-enabled'); await click('#add-page-numbers'); await change('#crop-margin', '0');
  await click('.pdf-page input'); await click('#rotate-right'); output = await download('#download'); doc = await PDFDocument.load(Buffer.from(output.data, 'base64'));
  check('Selected page rotates without changing others', doc.getPages().map(p => p.getRotation().angle).join(',') === '90,90,180,270');
  await click('#move-down'); output = await download('#download'); doc = await PDFDocument.load(Buffer.from(output.data, 'base64'));
  check('Rotation follows page through reorder', doc.getPages().map(p => p.getWidth()).join(',') === '401,400,402,403' && doc.getPages()[1].getRotation().angle === 90);
  await change('#crop-margin', '100'); await click('#download'); await until('!document.querySelector("#download").disabled');
  check('Over-large crop rejected', (await evaluate('document.querySelector("#status-text").textContent')).includes('不能裁切'));
  await change('#crop-margin', '0'); await click('#watermark-enabled'); await change('#watermark-text', ''); await click('#download'); await until('!document.querySelector("#download").disabled');
  check('Empty watermark rejected', (await evaluate('document.querySelector("#status-text").textContent')).includes('填写水印'));
  check('Crop privacy limitation disclosed', await evaluate('document.querySelector("#page-edits").textContent.includes("不会删除")'));
  await click('#watermark-enabled'); await click('#delete-pages'); output = await download('#download');
  check('Existing selected-page deletion works', (await PDFDocument.load(Buffer.from(output.data, 'base64'))).getPages().map(p => p.getWidth()).join(',') === '401,402,403');

  for (const width of [320, 390, 1440]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
    for (const route of ['/tools/image/', '/tools/pdf/']) {
      await go(route);
      if (route.includes('/image/')) { await file('#file', [photo]); await imageReady(); await click('#target-mode'); await imageReady(); }
      else { await file('#files', [pdf]); await until('document.querySelectorAll(".pdf-file").length===1 && !document.querySelector("#download").disabled'); await change('#mode', 'organize', 'change'); }
      const m = await evaluate('({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth})');
      check(`No overflow ${route} ${width}px`, m.scroll <= m.viewport + 1, m);
      if (width === 390) { const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }); fs.writeFileSync(path.join(dir, route.includes('/image/') ? 'image-390.png' : 'pdf-390.png'), Buffer.from(data, 'base64')); }
    }
  }
  check('No uncaught browser exceptions', errors.length === 0, errors);
  console.log(`${results.length}/${results.length} passed`);
} catch (error) { console.error(error); process.exitCode = 1; }
finally { fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(results, null, 2)); ws?.close(); edge.kill(); await new Promise(resolve => server.close(resolve)); }
