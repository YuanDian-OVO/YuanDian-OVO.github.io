/**
 * 用 Edge headless + CDP 做视觉与行为自检
 * 用法：node tools/verify.js [--port=5180] [--shots]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = path.join(__dirname, 'shots');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT_ARG = process.argv.find((a) => a.startsWith('--port='));
const PORT = PORT_ARG ? PORT_ARG.split('=')[1] : '5180';
const BASE = `http://127.0.0.1:${PORT}`;
const WANT_SHOTS = process.argv.includes('--shots');

fs.mkdirSync(SHOTS, { recursive: true });

const PROFILE = path.join(__dirname, '.edge-profile');
const DEBUG_PORT = 9411;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor(fn, { timeout = 20000, interval = 200, label = 'condition' } = {}) {
  const t0 = Date.now();
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${label}`);
    await sleep(interval);
  }
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.ready = new Promise((res, rej) => {
      this.ws.onopen = () => res();
      this.ws.onerror = (e) => rej(new Error('ws error'));
    });
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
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
          reject(new Error(`timeout: ${method}`));
        }
      }, 30000);
    });
  }
  async eval(expr, awaitPromise = true) {
    const r = await this.send('Runtime.evaluate', {
      expression: expr,
      returnByValue: true,
      awaitPromise,
      userGesture: true,
    });
    if (r.exceptionDetails) {
      throw new Error('eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    }
    return r.result.value;
  }
  close() {
    this.ws.close();
  }
}

async function main() {
  fs.rmSync(PROFILE, { recursive: true, force: true });

  const edge = spawn(
    EDGE,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars',
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${PROFILE}`,
      '--window-size=1440,1000',
      'about:blank',
    ],
    { stdio: 'ignore', detached: false }
  );

  const cleanup = () => {
    try { edge.kill(); } catch {}
    setTimeout(() => {
      try { process.kill(edge.pid, 'SIGKILL'); } catch {}
      try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch {}
    }, 500);
  };
  process.on('exit', cleanup);

  const targets = await waitFor(
    async () => {
      const r = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
      const list = await r.json();
      return list.find((t) => t.type === 'page');
    },
    { label: 'edge devtools', timeout: 30000 }
  );

  const cdp = new CDP(targets.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');

  const consoleErrors = [];
  cdp.ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    }
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      consoleErrors.push(m.params.entry.text + ' @ ' + (m.params.entry.url || ''));
    }
  });

  async function goto(url) {
    consoleErrors.length = 0;
    await cdp.send('Page.navigate', { url });
    await waitFor(
      async () => {
        const r = await cdp.eval('document.readyState');
        return r === 'complete';
      },
      { label: 'page load ' + url }
    );
    await sleep(350);
  }

  async function shot(name, { full = false, width = 1440, height = 1000 } = {}) {
    if (!WANT_SHOTS) return;
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: width < 600,
    });
    await sleep(220);

    // 整页截图前先滚到底再回到顶，让 IntersectionObserver 把 reveal 全部触发
    if (full) {
      await cdp.eval(`(async () => {
        const h = document.documentElement.scrollHeight;
        const step = Math.floor(window.innerHeight * 0.8);
        for (let y = 0; y < h; y += step) {
          window.scrollTo(0, y);
          await new Promise(r => setTimeout(r, 90));
        }
        window.scrollTo(0, h);
        await new Promise(r => setTimeout(r, 200));
        window.scrollTo(0, 0);
        return true;
      })()`);
      // 等入场动画真正结束（含最长 320ms 的 stagger 延迟），否则长截图下半截会是空白
      await cdp.eval(`(async () => {
        const els = [...document.querySelectorAll('.reveal')];
        els.forEach((el) => { el.style.transitionDelay = '0ms'; el.classList.add('in'); });
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        await new Promise(r => setTimeout(r, 800));
        return els.length;
      })()`);
      await sleep(400);
    }

    const metrics = await cdp.send('Page.getLayoutMetrics');
    let clip;
    if (full) {
      const h = Math.min(Math.ceil(metrics.cssContentSize.height), 12000);
      clip = { x: 0, y: 0, width, height: h, scale: 1 };
    }
    const { data } = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: full,
      ...(clip ? { clip } : {}),
    });
    fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(data, 'base64'));
    if (!full) await cdp.send('Emulation.clearDeviceMetricsOverride');
  }

  const results = {};
  const fails = [];

  function check(label, ok, detail) {
    if (!ok) fails.push(`${label}: ${detail}`);
    return ok;
  }

  /* ---------- 首页 ---------- */
  await goto(BASE + '/');
  results.home = await cdp.eval(`(() => ({
    title: document.title,
    h1: document.querySelector('.hero h1')?.innerText.replace(/\\s+/g,' ').trim(),
    cards: document.querySelectorAll('.tool-card').length,
    principles: document.querySelectorAll('.principle').length,
    statNums: [...document.querySelectorAll('.stat-num')].map(e => e.textContent),
    navItems: [...document.querySelectorAll('.nav a')].map(a => a.textContent),
    hasFooter: !!document.querySelector('.site-footer'),
  }))()`);

  // 等数字动画
  await sleep(1400);
  results.home.statFinal = await cdp.eval(`[...document.querySelectorAll('.stat-num')].map(e => e.textContent)`);

  await shot('home-1440', { full: true });

  /* ---------- 工具列表 ---------- */
  await goto(BASE + '/tools/');
  results.tools = await cdp.eval(`(() => ({
    cards: document.querySelectorAll('.tool-card').length,
    soon: document.querySelectorAll('.tool-card.is-soon').length,
    chips: document.querySelectorAll('.chip').length,
    countLine: document.getElementById('count-line')?.textContent,
    links: [...document.querySelectorAll('.tool-card:not(.is-soon)')].map(a => a.getAttribute('href')),
  }))()`);

  // 搜索
  await cdp.eval(`(() => {
    const s = document.getElementById('tool-search');
    s.value = 'json';
    s.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(320);
  results.tools.searchJson = await cdp.eval(`(() => ({
    visible: [...document.querySelectorAll('.tool-card')].filter(c => !c.hidden).length,
    count: document.getElementById('count-line')?.textContent,
  }))()`);

  // 清空
  await cdp.eval(`(() => {
    const s = document.getElementById('tool-search');
    s.value = '';
    s.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(300);

  // 分类筛选
  await cdp.eval(`document.querySelector('.chip[data-cat="code"]').click()`);
  await sleep(200);
  results.tools.filterCode = await cdp.eval(`(() => ({
    visible: [...document.querySelectorAll('.tool-card')].filter(c => !c.hidden).length,
    pressed: document.querySelector('.chip[aria-pressed="true"]')?.dataset.cat,
  }))()`);
  await cdp.eval(`document.querySelector('.chip[data-cat="all"]').click()`);
  await sleep(200);

  // 搜不到
  await cdp.eval(`(() => {
    const s = document.getElementById('tool-search');
    s.value = 'zzzzqqq';
    s.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(320);
  results.tools.empty = await cdp.eval(`document.getElementById('empty').hidden === false`);
  await cdp.eval(`(() => {
    const s = document.getElementById('tool-search');
    s.value = '';
    s.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(300);

  await shot('tools-1440', { full: true });

  /* ---------- JSON 工具 ---------- */
  await goto(BASE + '/tools/json/');
  await cdp.eval(`(() => {
    document.getElementById('input').value = '{"b":2,"a":[1,2,{"c":3}]}';
    document.getElementById('btn-format').click();
  })()`);
  results.json = await cdp.eval(`(() => ({
    out: document.getElementById('output').value,
    status: document.getElementById('status').textContent,
    statusOk: document.getElementById('status').classList.contains('ok'),
  }))()`);
  check('json 格式化', results.json.out.includes('\n  "b": 2') || results.json.out.includes('"b": 2'), results.json.out);

  // 坏 JSON
  await cdp.eval(`(() => {
    document.getElementById('input').value = '{"a": }';
    document.getElementById('btn-format').click();
  })()`);
  results.jsonError = await cdp.eval(`document.getElementById('status').textContent`);
  check('json 报错含行列', /第 \d+ 行/.test(results.jsonError), results.jsonError);

  // 排序
  await cdp.eval(`(() => {
    document.getElementById('input').value = '{"b":1,"a":2}';
    document.getElementById('opt-sort').checked = true;
    document.getElementById('btn-format').click();
  })()`);
  results.jsonSort = await cdp.eval(`document.getElementById('output').value`);
  check('json 排序', results.jsonSort.indexOf('"a"') < results.jsonSort.indexOf('"b"'), results.jsonSort);

  await shot('tool-json-1440', { full: true });

  /* ---------- Base64 ---------- */
  await goto(BASE + '/tools/base64/');
  await cdp.eval(`(() => {
    document.getElementById('plain').value = '你好，世界 👋';
    document.getElementById('btn-encode').click();
  })()`);
  results.b64 = await cdp.eval(`(() => ({
    val: document.getElementById('b64').value,
    status: document.getElementById('status').textContent,
  }))()`);
  check('base64 编码', results.b64.val.length > 0, JSON.stringify(results.b64));

  await cdp.eval(`(() => {
    document.getElementById('plain').value = '';
    document.getElementById('btn-decode').click();
  })()`);
  results.b64Round = await cdp.eval(`document.getElementById('plain').value`);
  check('base64 往返', results.b64Round === '你好，世界 👋', JSON.stringify(results.b64Round));

  /* ---------- URL ---------- */
  await goto(BASE + '/tools/url/');
  await cdp.eval(`(() => {
    document.getElementById('plain').value = '你好 世界&a=1';
    document.getElementById('btn-enc').click();
  })()`);
  results.url = await cdp.eval(`document.getElementById('encoded').value`);
  check('url 编码', results.url.includes('%E4%BD%A0'), results.url);

  /* ---------- 时间戳 ---------- */
  await goto(BASE + '/tools/timestamp/');
  results.ts = await cdp.eval(`(() => ({
    rows: document.querySelectorAll('#rows tr').length,
    text: document.getElementById('rows').innerText.replace(/\\s+/g,' ').slice(0, 200),
  }))()`);
  check('timestamp 首屏有结果', results.ts.rows >= 6, JSON.stringify(results.ts));

  await cdp.eval(`(() => {
    document.getElementById('ts-input').value = '1700000000';
    document.getElementById('btn-convert').click();
  })()`);
  results.tsFixed = await cdp.eval(`document.getElementById('rows').innerText`);
  check('timestamp 1700000000 → 2023-11-14', results.tsFixed.includes('2023-11-14'), results.tsFixed.slice(0, 300));

  /* ---------- 哈希 ---------- */
  await goto(BASE + '/tools/hash/');
  await cdp.eval(`(() => {
    document.getElementById('input').value = 'abc';
    document.getElementById('btn-hash').click();
  })()`);
  await sleep(600);
  results.hash = await cdp.eval(`(() => ({
    text: document.getElementById('results').innerText,
    status: document.getElementById('status').textContent,
  }))()`);
  check(
    'sha256(abc)',
    results.hash.text.includes('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'),
    results.hash.text.slice(0, 400)
  );

  /* ---------- 颜色 ---------- */
  await goto(BASE + '/tools/color/');
  results.color = await cdp.eval(`(() => ({
    hex: document.getElementById('hex').value,
    rgb: document.getElementById('rgb').value,
    hsl: document.getElementById('hsl').value,
    swatches: document.querySelectorAll('.swatch').length,
    contrastRows: document.querySelectorAll('#contrast-rows tr').length,
  }))()`);
  check('color 六色板', results.color.swatches === 6, JSON.stringify(results.color));

  await cdp.eval(`(() => {
    const h = document.getElementById('hex');
    h.value = '#ffffff';
    h.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  results.colorWhite = await cdp.eval(`(() => ({
    rgb: document.getElementById('rgb').value,
    contrast: document.getElementById('contrast-rows').innerText,
  }))()`);
  check('白色 rgb', results.colorWhite.rgb.includes('255'), results.colorWhite.rgb);

  await shot('tool-color-1440', { full: true });

  /* ---------- 密码 ---------- */
  await goto(BASE + '/tools/password/');
  const pw1 = await cdp.eval(`document.getElementById('pw').textContent`);
  await cdp.eval(`document.getElementById('btn-regen').click()`);
  await sleep(150);
  const pw2 = await cdp.eval(`document.getElementById('pw').textContent`);
  results.password = { pw1, pw2, differ: pw1 !== pw2, len: pw1.length };
  check('密码生成与刷新', pw1.length === 20 && pw1 !== pw2, JSON.stringify(results.password));

  await cdp.eval(`document.getElementById('btn-batch').click()`);
  results.passwordBatch = await cdp.eval(`document.querySelectorAll('.batch-row').length`);
  check('密码批量 10 个', results.passwordBatch === 10, String(results.passwordBatch));

  /* ---------- UUID ---------- */
  await goto(BASE + '/tools/uuid/');
  results.uuid = await cdp.eval(`(() => {
    const rows = [...document.querySelectorAll('.uuid-row')].map(r => r.textContent);
    return { n: rows.length, first: rows[0], uniq: new Set(rows).size };
  })()`);
  check('uuid 10 个唯一', results.uuid.n === 10 && results.uuid.uniq === 10, JSON.stringify(results.uuid));
  check(
    'uuid v4 格式',
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(results.uuid.first),
    results.uuid.first
  );

  /* ---------- 文本统计 ---------- */
  await goto(BASE + '/tools/text/');
  await cdp.eval(`(() => {
    const t = document.getElementById('input');
    t.value = 'Hello world! 你好世界。\\n第二行 here.';
    document.getElementById('btn-count').click();
  })()`);
  results.text = await cdp.eval(`(() => ({
    stats: document.getElementById('stats').innerText.replace(/\\s+/g,' '),
    lines: document.querySelectorAll('#line-body tr').length,
  }))()`);
  check('文本统计中文 4 字', results.text.stats.includes('4'), results.text.stats);

  /* ---------- 几何助手 ---------- */
  await goto(BASE + '/tools/geometry/');
  await sleep(900);
  results.geometry = await cdp.eval(`(() => ({
    title: document.getElementById('case-title')?.textContent,
    chips: document.querySelectorAll('.geo-chip').length,
    rows: document.querySelectorAll('#data-body tr').length,
    geo: typeof window.Geo,
    painted: (() => {
      const c = document.getElementById('board');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
      return n;
    })(),
  }))()`);
  check('几何助手 4 道样题', results.geometry.chips === 4, String(results.geometry.chips));
  check('几何引擎已加载', results.geometry.geo === 'object', results.geometry.geo);
  check('几何图形已绘制', results.geometry.painted > 5000, String(results.geometry.painted));

  await cdp.eval(`document.querySelectorAll('.geo-chip')[1].click()`);
  await sleep(600);
  results.geometry.chip3 = await cdp.eval(`(() => ({
    title: document.getElementById('case-title')?.textContent,
    rows: document.querySelectorAll('#data-body tr').length,
    curve: getComputedStyle(document.getElementById('curve').parentElement).display,
  }))()`);
  check('切换第 2 道样题（圆）', /圆/.test(results.geometry.chip3.title || ''), results.geometry.chip3.title);
  check('曲线面板可见', results.geometry.chip3.curve !== 'none', results.geometry.chip3.curve);

  // 回到第一题截图
  await cdp.eval(`document.querySelectorAll('.geo-chip')[0].click()`);
  await sleep(600);
  if (WANT_SHOTS) await shot('tool-geometry-1440', { height: 1000 });

  /* ---------- 笔记 ---------- */
  await goto(BASE + '/notes/');
  results.notes = await cdp.eval(`(() => ({
    rows: document.querySelectorAll('.note-row').length,
    titles: [...document.querySelectorAll('.note-row h2')].map(h => h.textContent),
  }))()`);
  check('笔记列表 3 条', results.notes.rows === 3, String(results.notes.rows));

  await goto(BASE + '/notes/no-framework-for-tools/');
  results.notePage = await cdp.eval(`(() => ({
    title: document.querySelector('.page-head h1')?.textContent,
    h2: document.querySelectorAll('.prose h2').length,
    hasCode: !!document.querySelector('.prose pre code'),
  }))()`);
  check('笔记详情渲染', results.notePage.h2 >= 2 && results.notePage.hasCode, JSON.stringify(results.notePage));

  await shot('note-1440', { full: true });

  /* ---------- 关于 ---------- */
  await goto(BASE + '/about/');
  results.about = await cdp.eval(`(() => ({
    h1: document.querySelector('h1')?.textContent,
    h2: document.querySelectorAll('.prose h2').length,
  }))()`);
  check('关于页 5 个 h2', results.about.h2 === 5, String(results.about.h2));
  await shot('about-1440', { full: true });

  /* ---------- 404 ---------- */
  await goto(BASE + '/nope-xyz/');
  results.notFound = await cdp.eval(`document.querySelector('h1')?.textContent`);

  /* ---------- 深色 ---------- */
  await goto(BASE + '/');
  await cdp.eval(`document.getElementById('theme-toggle').click()`);
  await sleep(500);
  results.dark = await cdp.eval(`(() => ({
    theme: document.documentElement.dataset.theme,
    stored: localStorage.getItem('yd-theme'),
    bg: getComputedStyle(document.body).backgroundColor,
    paper: getComputedStyle(document.documentElement).getPropertyValue('--paper').trim(),
  }))()`);
  check('深色模式', results.dark.theme === 'dark' && results.dark.stored === 'dark', JSON.stringify(results.dark));
  await shot('home-dark-1440', { full: true });

  /* ---------- 移动端 ---------- */
  await goto(BASE + '/');
  await cdp.eval(`localStorage.setItem('yd-theme','light')`);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await goto(BASE + '/');
  results.mobile = await cdp.eval(`(() => ({
    navHidden: getComputedStyle(document.getElementById('nav')).opacity,
    navToggleShown: getComputedStyle(document.getElementById('nav-toggle')).display,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
  }))()`);
  check('移动端无横向溢出', !results.mobile.overflow, JSON.stringify(results.mobile));
  await shot('home-390', { full: true, width: 390, height: 844 });

  await cdp.send('Emulation.clearDeviceMetricsOverride');

  /* ---------- 控制台错误汇总 ---------- */
  results.consoleErrors = consoleErrors.slice(0, 10);

  cdp.close();
  cleanup();

  console.log('=== 结果 ===');
  console.log(JSON.stringify(results, null, 2));
  console.log('\n=== 失败项 ===');
  if (fails.length === 0) console.log('（无）');
  else fails.forEach((f) => console.log('✗ ' + f));
  process.exitCode = fails.length ? 1 : 0;
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(2);
});
