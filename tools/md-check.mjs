/**
 * Markdown 预览工具的浏览器自检（Edge headless + CDP）
 * 用法：node tools/md-check.mjs [--port=5180]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT_ARG = process.argv.find((a) => a.startsWith('--port='));
const PORT = PORT_ARG ? PORT_ARG.split('=')[1] : '5180';
const BASE = `http://127.0.0.1:${PORT}`;
const PROFILE = path.join(__dirname, '.edge-md-profile');
const DEBUG_PORT = 9423;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, { timeout = 20000, interval = 200, label = 'condition' } = {}) {
  const t0 = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch {}
    if (Date.now() - t0 > timeout) throw new Error('timeout: ' + label);
    await sleep(interval);
  }
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.ready = new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = () => rej(new Error('ws error')); });
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method) this.events.push(msg);
    };
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('timeout: ' + method)); } }, 30000);
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
  close() { this.ws.close(); }
}

async function main() {
  fs.rmSync(PROFILE, { recursive: true, force: true });
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${PROFILE}`, '--window-size=1440,1000', 'about:blank'],
    { stdio: 'ignore' });
  const cleanup = () => {
    try { edge.kill(); } catch {}
    setTimeout(() => { try { process.kill(edge.pid, 'SIGKILL'); } catch {} try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch {} }, 500);
  };

  const results = [];
  const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };

  try {
    const tabs = await waitFor(async () => {
      const r = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
      const j = await r.json();
      return j.find((t) => t.type === 'page');
    }, { label: 'edge debug' });
    const cdp = new CDP(tabs.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send('Page.enable');

    await cdp.send('Page.navigate', { url: BASE + '/tools/markdown/' });
    await waitFor(async () => (await cdp.eval('document.readyState')) === 'complete', { label: 'page load' });
    await waitFor(async () => await cdp.eval('!!document.getElementById("source") && !!window.__mdReady'), { label: 'script init', timeout: 8000 }).catch(() => {});

    // 脚本是否绑定（点示例按钮后 textarea 有值）
    await cdp.eval('document.getElementById("btn-sample").click()');
    await sleep(200);
    const sampleVal = await cdp.eval('document.getElementById("source").value.length');
    check('示例按钮填入内容', sampleVal > 100, `source.length=${sampleVal}`);

    const html = await cdp.eval('document.getElementById("preview").innerHTML');
    check('渲染标题(h2)', /<h2>/.test(html));
    check('渲染粗体', /<strong>/.test(html));
    check('渲染链接', /<a\s/.test(html));
    check('渲染代码块', /<pre[^>]*><code/.test(html));
    check('渲染表格', /<table>/.test(html));
    check('渲染引用', /<blockquote>/.test(html));
    check('渲染无序列表', /<ul>/.test(html));
    check('渲染有序列表', /<ol>/.test(html));
    check('渲染水平线', /<hr/.test(html));
    check('渲染行内代码', /<code>/.test(html));

    // 状态（示例按钮会显示「已填入示例」，属成功态）
    const statusOk = await cdp.eval('document.getElementById("status").classList.contains("ok")');
    check('状态为成功态', statusOk, 'ok=' + statusOk);

    // XSS：脚本标签与 javascript: 链接必须被禁用
    await cdp.eval(`(() => { const t=document.getElementById('source'); t.value='<script>alert(1)<\\/script>\\n\\n[点我](javascript:alert(1))\\n\\n<img src=x onerror=alert(1)>'; t.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    await sleep(150);
    const xssHtml = await cdp.eval('document.getElementById("preview").innerHTML');
    const hasScriptTag = /<script>/i.test(xssHtml);
    const hasJsHref = /href="javascript:/i.test(xssHtml);
    // 只匹配真实标签上的 onerror 属性（转义后是 &lt;img，不构成标签）
    const hasOnerror = /<[a-z]+\s[^>]*\sonerror\s*=/i.test(xssHtml);
    check('XSS-脚本被转义', !hasScriptTag, hasScriptTag ? '出现 <script>' : '');
    check('XSS-javascript链接被禁', !hasJsHref, hasJsHref ? '存在 javascript: href' : '');
    check('XSS-onerror属性被转义', !hasOnerror, hasOnerror ? '存在 onerror' : '');

    // 清空
    await cdp.eval('document.getElementById("btn-clear").click()');
    await sleep(100);
    const emptyStatus = await cdp.eval('document.getElementById("status").textContent');
    check('清空后回到等待输入', /等待输入/.test(emptyStatus), emptyStatus);

    // 桌面端无横向溢出
    const deskOverflow = await cdp.eval('document.documentElement.scrollWidth > window.innerWidth + 1');
    check('桌面无横向溢出', !deskOverflow);

    // 移动端视口无溢出
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await cdp.eval('document.getElementById("btn-sample").click()');
    await sleep(200);
    const mobOverflow = await cdp.eval('document.documentElement.scrollWidth > window.innerWidth + 1');
    check('移动端无横向溢出', !mobOverflow);

    // console 错误
    const errs = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Log.entryAdded' && e.params.entry.level === 'error'));
    check('无脚本运行错误', errs.length === 0, errs.length ? JSON.stringify(errs.slice(0, 2)) : '');

    cdp.close();
  } catch (e) {
    check('自检执行', false, String(e));
  } finally {
    cleanup();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed` + (failed.length ? ` — FAILED: ${failed.map((f) => f.name).join(', ')}` : ' — ALL GREEN'));
  process.exit(failed.length ? 1 : 0);
}

main();
