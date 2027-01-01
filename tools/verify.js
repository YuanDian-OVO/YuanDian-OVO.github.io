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
const root = path.resolve(__dirname, '..');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT_ARG = process.argv.find((a) => a.startsWith('--port='));
const PORT = PORT_ARG ? PORT_ARG.split('=')[1] : '5180';
const BASE = `http://127.0.0.1:${PORT}`;
const WANT_SHOTS = process.argv.includes('--shots');
// 需要真实素材的断言（音频页要拖一个 MP4 进去）：素材放在 .tooling/v2a/ 下，
// 没有就跳过——别让自检依赖一堆二进制文件。
const WANT_FIXTURES = !process.argv.includes('--no-fixtures');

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
    h1: document.querySelector('main h1')?.textContent.trim(),
    hello: document.querySelector('.hello')?.textContent.trim(),
    tools: document.querySelectorAll('.shortcuts a').length,
    notes: document.querySelectorAll('.journal time').length,
    games: document.querySelectorAll('.game-rows a').length,
    navItems: [...document.querySelectorAll('.nav a')].map(a => a.textContent),
    hasFooter: !!document.querySelector('.site-footer'),
  }))()`);

  check('首页有署名、工具、笔记和游戏', results.home.h1?.includes('弯路') && results.home.hello?.includes('原点') && results.home.tools && results.home.notes && results.home.games, JSON.stringify(results.home));
  results.home.sketch = await cdp.eval(`(() => {
    const el = document.getElementById('shortest-path');
    const slider = el.querySelector('[role=slider]');
    const toggle = el.querySelector('button');
    const value = () => el.querySelector('.sum b').textContent;
    const initial = value();
    slider.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowLeft'}));
    const moved = value();
    toggle.click();
    const solved = !el.querySelector('figcaption').hidden && value() === '√5';
    toggle.click();
    return { initial, moved, solved, restored: value() === moved && el.querySelector('figcaption').hidden };
  })()`);
  const sketch = results.home.sketch;
  check('首页几何图可微调、翻折和还原', sketch.initial !== sketch.moved && sketch.solved && sketch.restored, JSON.stringify(sketch));
  if (WANT_SHOTS) await goto(BASE + '/');

  await shot('home-1440', { full: true });

  /* ---------- 工具列表 ---------- */
  await goto(BASE + '/tools/');
  results.tools = await cdp.eval(`(() => ({
    cards: document.querySelectorAll('.pv-tool').length,
    cardCount: document.querySelectorAll('.pv-tool').length,
    soon: document.querySelectorAll('.pv-tool[data-ready="0"]').length,
    chips: document.querySelectorAll('.pv-chip').length,
    countLine: document.getElementById('count-line')?.textContent,
    links: [...document.querySelectorAll('.pv-tool-link')].map(a => a.getAttribute('href')),
  }))()`);
  // 首屏所有卡片都该真实绘制（不是只靠 hidden 属性判断）
  results.tools.cards = (await cdp.eval(
    `[...document.querySelectorAll('.pv-tool')].filter(c => c.getBoundingClientRect().height > 0).length`,
  ));
  results.tools.cardCount = await cdp.eval(`document.querySelectorAll('.pv-tool').length`);

  // 搜索
  await cdp.eval(`(() => {
    const s = document.getElementById('tool-search');
    s.value = 'json';
    s.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(320);
  // 注意：必须量真实布局（getBoundingClientRect），不能只看 c.hidden 属性。
  // 曾经因为 CSS 里缺 [hidden]{display:none}，属性设对了但卡片照样渲染，
  // 只断言属性的测试会「通过」，而用户看到的筛选根本没生效。
  results.tools.searchJson = await cdp.eval(`(() => ({
    visible: [...document.querySelectorAll('.pv-tool')].filter(c => c.getBoundingClientRect().height > 0).length,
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
  await cdp.eval(`document.querySelector('.pv-chip[data-cat="code"]').click()`);
  await sleep(200);
  results.tools.filterCode = await cdp.eval(`(() => ({
    visible: [...document.querySelectorAll('.pv-tool')].filter(c => c.getBoundingClientRect().height > 0).length,
    painted: [...document.querySelectorAll('.pv-tool')].filter((c, i) => c.getBoundingClientRect().height > 0 && c.dataset.ready !== '1').length,
    pressed: document.querySelector('.pv-chip[aria-pressed="true"]')?.dataset.cat,
  }))()`);
  await cdp.eval(`document.querySelector('.pv-chip[data-cat="all"]').click()`);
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

  check('工具卡默认全部可见', results.tools.cards === results.tools.cardCount, results.tools.cards + '/' + results.tools.cardCount);
  check('工具卡共 25 张（全部已上线）', results.tools.cardCount === 25, String(results.tools.cardCount));
  check('可用工具链接 25 个', results.tools.links.length === 25, String(results.tools.links.length));

  check('搜 json 后只显示 1 张卡', results.tools.searchJson.visible === 1, JSON.stringify(results.tools.searchJson));
  check('分类筛选只剩编码类 5 张', results.tools.filterCode.visible === 5, JSON.stringify(results.tools.filterCode));
  check('分类筛选无未上线工具', results.tools.filterCode.painted === 0, String(results.tools.filterCode.painted));
  check('搜不到时显示空态', results.tools.empty === true, String(results.tools.empty));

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

  /* ---------- 图片转换 ---------- */
  await goto(BASE + '/tools/image/');
  results.imageFormats = await cdp.eval(`(() => ({
    radios: document.querySelectorAll('#formats input').length,
    enabled: [...document.querySelectorAll('#formats input')].filter(i => !i.disabled).length,
  }))()`);
  check('图片工具 4 种输出格式', results.imageFormats.radios === 4, JSON.stringify(results.imageFormats));
  check('至少 PNG 可用', results.imageFormats.enabled >= 1, JSON.stringify(results.imageFormats));

  // 造一张 300×200 的 PNG 塞进 input，走真实的 change 事件
  results.imageSource = await cdp.eval(`(async () => {
    const c = document.createElement('canvas');
    c.width = 300; c.height = 200;
    const g = c.getContext('2d');
    g.fillStyle = '#3f66f5';
    g.fillRect(0, 0, 300, 200);
    g.fillStyle = '#ffffff';
    g.fillRect(20, 20, 80, 40);
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'verify-test.png', { type: 'image/png' }));
    const input = document.getElementById('file');
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
    return { bytes: blob.size };
  })()`);

  await waitFor(
    async () => cdp.eval(`document.getElementById('btn-download').disabled === false`),
    { label: '图片转换完成' },
  );
  results.imagePng = await cdp.eval(`(() => ({
    workShown: document.getElementById('work').hidden === false,
    figures: document.getElementById('figures').textContent,
    status: document.getElementById('status').textContent,
    preview: document.getElementById('preview-img').getAttribute('src')?.slice(0, 5),
  }))()`);
  check('转换后展开工作区', results.imagePng.workShown === true, JSON.stringify(results.imagePng));
  check('PNG 输出有尺寸信息', /PNG · 300 × 200/.test(results.imagePng.figures), results.imagePng.figures);
  check('预览用 blob URL', results.imagePng.preview === 'blob:', String(results.imagePng.preview));
  check('状态提示成功', /好了/.test(results.imagePng.status), results.imagePng.status);

  // 切 JPEG：应该出现底色选择（JPEG 没有透明通道）
  await cdp.eval(`document.querySelector('#formats input[value="jpeg"]').click()`);
  await waitFor(
    async () => cdp.eval(`/JPEG/.test(document.getElementById('figures').textContent)`),
    { label: 'JPEG 转换完成' },
  );
  results.imageJpeg = await cdp.eval(`(() => ({
    figures: document.getElementById('figures').textContent,
    bgShown: document.getElementById('bg-field').hidden === false,
  }))()`);
  check('JPEG 输出有尺寸信息', /JPEG · 300 × 200/.test(results.imageJpeg.figures), results.imageJpeg.figures);
  check('JPEG 显示底色选项', results.imageJpeg.bgShown === true, JSON.stringify(results.imageJpeg));

  await shot('tool-image-1440', { full: true });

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

  /* ---------- 视频转音频 ---------- */
  await goto(BASE + '/tools/audio/');
  await sleep(700);
  results.audio = await cdp.eval(`(() => ({
    title: document.title,
    formats: document.querySelectorAll('input[name="fmt"]').length,
    drop: !!document.getElementById('drop'),
    workHidden: document.getElementById('work').hidden,
    convertDisabled: document.getElementById('btn-convert').disabled,
    emptyShown: !document.getElementById('empty-note').hidden,
  }))()`);
  check('视频转音频 4 种格式', results.audio.formats === 4, String(results.audio.formats));
  check('空态时转换按钮禁用', results.audio.convertDisabled === true, String(results.audio.convertDisabled));

  // 拖一个真的 MP4 进去：从 /api 拿不到素材，改用页面里现成的一张录音不行，
  // 所以这里只在有 fixture 时才跑（verify 保持不依赖外部文件）。
  if (WANT_FIXTURES) {
    const fixture = process.env.AUDIO_FIXTURE || path.resolve(root, '..', '.tooling', 'v2a', 'test.mp4');
    if (fs.existsSync(fixture)) {
      const b64 = fs.readFileSync(fixture).toString('base64');
      await cdp.eval(`(async () => {
        const bin = Uint8Array.from(atob('${b64}'), (c) => c.charCodeAt(0));
        const dt = new DataTransfer();
        dt.items.add(new File([bin], 'fixture.mp4', { type: 'video/mp4' }));
        document.getElementById('drop').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 2200));
      })()`);
      results.audioLoaded = await cdp.eval(`(() => ({
        workHidden: document.getElementById('work').hidden,
        badge: document.getElementById('track-badge').textContent,
        rows: document.querySelectorAll('#track-info tr').length,
        painted: (() => {
          const c = document.getElementById('wave');
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          let n = 0;
          for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
          return n;
        })(),
        status: document.getElementById('status-text').textContent,
      }))()`);
      check('音频页载入 MP4 后可用', results.audioLoaded.workHidden === false, JSON.stringify(results.audioLoaded));
      check('波形已绘制', results.audioLoaded.painted > 1000, String(results.audioLoaded.painted));
      await cdp.eval(`document.querySelector('input[name="fmt"][value="wav"]').click()`);
      await sleep(200);
      results.audioBtn = await cdp.eval(`document.getElementById('btn-convert').disabled`);
      check('选好格式后转换按钮可用', results.audioBtn === false, String(results.audioBtn));
      if (WANT_SHOTS) await shot('tool-audio-1440', { height: 1100 });
    }
  }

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

  // 回到第一题
  await cdp.eval(`document.querySelectorAll('.geo-chip')[0].click()`);
  await sleep(600);

  results.geometry.hero = await cdp.eval(`(() => {
    const panel = document.getElementById('board-panel');
    const td = document.querySelector('#data-body tr.is-wide td');
    return {
      heroName: document.getElementById('hero-name')?.textContent.trim(),
      heroNum: document.getElementById('hero-num')?.textContent.trim(),
      heroShown: !document.getElementById('hero')?.hidden,
      verdict: document.getElementById('verdict')?.textContent.trim(),
      verdictShown: !document.getElementById('verdict')?.hidden,
      segFits: td ? td.getBoundingClientRect().width <= panel.parentElement.getBoundingClientRect().width : true,
      segLines: td ? Math.round(td.getBoundingClientRect().height / 22) : 0,
    };
  })()`);
  check('目标量卡片有值', !!results.geometry.hero.heroNum && results.geometry.hero.heroShown, results.geometry.hero.heroNum);
  check('结论行给出取到最值的取值', /最小值|最大值/.test(results.geometry.hero.verdict || ''), results.geometry.hero.verdict);
  check('线段行没撑破右侧面板', results.geometry.hero.segFits === true, String(results.geometry.hero.segFits));

  // 全屏：面板固定、画布重新量过、站点头尾让位
  await cdp.eval(`document.getElementById('btn-full').click()`);
  await sleep(700);
  results.geometry.full = await cdp.eval(`(() => {
    const panel = document.getElementById('board-panel');
    const head = document.querySelector('.site-header');
    return {
      on: panel.classList.contains('is-full'),
      pos: getComputedStyle(panel).position,
      body: document.body.classList.contains('geo-full-open'),
      pressed: document.getElementById('btn-full').getAttribute('aria-pressed'),
      headHidden: getComputedStyle(head).visibility,
      boardW: Math.round(document.getElementById('board').getBoundingClientRect().width),
    };
  })()`);
  check('全屏按钮把画布面板固定住', results.geometry.full.on && results.geometry.full.pos === 'fixed', results.geometry.full.pos);
  check('全屏时站点头让位', results.geometry.full.headHidden === 'hidden', results.geometry.full.headHidden);
  check('全屏后画布铺满', results.geometry.full.boardW > 900, String(results.geometry.full.boardW));
  await cdp.eval(`document.getElementById('btn-full').click()`);
  await sleep(500);

  if (WANT_SHOTS) await shot('tool-geometry-1440', { height: 1000 });

  /* 几何助手的用法页 */
  await goto(BASE + '/tools/geometry/guide/');
  await sleep(700);
  results.geoGuide = await cdp.eval(`(() => ({
    title: document.title,
    secs: document.querySelectorAll('.rule-sec').length,
    toc: document.querySelectorAll('.rule-toc a').length,
    tables: document.querySelectorAll('.rule-html table').length,
    back: document.querySelector('.rule-foot a')?.getAttribute('href'),
    here: document.querySelector('.crumb [aria-current="page"]')?.textContent,
  }))()`);
  check('几何用法页 6 个小节', results.geoGuide.secs === 6, String(results.geoGuide.secs));
  check('几何用法页目录 7 条', results.geoGuide.toc === 7, String(results.geoGuide.toc));
  check('几何用法页有表格', results.geoGuide.tables === 2, String(results.geoGuide.tables));
  check('几何用法页面包屑写「用法」', results.geoGuide.here === '用法', String(results.geoGuide.here));
  check('几何用法页能返回工具', results.geoGuide.back === '/tools/geometry/', String(results.geoGuide.back));
  if (WANT_SHOTS) await shot('tool-geometry-guide-1440', { height: 1000 });

  /* ---------- PDF / Word 互转 ---------- */
  await goto(BASE + '/tools/pdf-docx/');
  await sleep(1200);
  results.pdfdocx = await cdp.eval(`(() => ({
    dirs: document.querySelectorAll('.pd-dir-btn').length,
    dirActive: document.querySelector('.pd-dir-btn.active')?.dataset.dir,
    dropTitle: document.getElementById('drop-title')?.textContent,
    inputAccept: document.getElementById('files')?.accept,
    modes: [...document.querySelectorAll('.pd-mode')].map(b => b.dataset.mode),
    pdfWorker: typeof window.pdfjsLib !== 'undefined',
    workerOk: false,
  }))()`);
  check('PDF 工具两个方向按钮', results.pdfdocx.dirs === 2, String(results.pdfdocx.dirs));
  check('默认方向是 PDF→DOCX', results.pdfdocx.dirActive === 'p2d', String(results.pdfdocx.dirActive));
  check('默认拖放区提示 PDF', /PDF/.test(results.pdfdocx.dropTitle || ''), results.pdfdocx.dropTitle);
  check('默认 accept 是 PDF', /pdf/i.test(results.pdfdocx.inputAccept || ''), results.pdfdocx.inputAccept);
  check('默认两种模式', results.pdfdocx.modes.join(',') === 'editable,image', JSON.stringify(results.pdfdocx.modes));
  results.pdfdocx.dropW2d = await cdp.eval(`Math.round(document.getElementById('drop').getBoundingClientRect().width)`);
  // 方向切到 DOCX→PDF
  await cdp.eval(`document.querySelector('[data-dir="d2p"]').click()`);
  await sleep(350);
  results.pdfdocx.dropWd2p = await cdp.eval(`Math.round(document.getElementById('drop').getBoundingClientRect().width)`);
  check('切换方向拖放区宽度不变', results.pdfdocx.dropW2d === results.pdfdocx.dropWd2p, results.pdfdocx.dropW2d + ' vs ' + results.pdfdocx.dropWd2p);
  // 移动端窄屏也要恒定（提示文案不同长度不应撑宽整列）
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(200);
  const dropM2d = await cdp.eval(`Math.round(document.getElementById('drop').getBoundingClientRect().width)`);
  await cdp.eval(`document.querySelector('[data-dir="p2d"]').click()`);
  await sleep(200);
  const dropMp2d = await cdp.eval(`Math.round(document.getElementById('drop').getBoundingClientRect().width)`);
  check('移动端切换方向拖放区宽度不变', dropM2d === dropMp2d, dropM2d + ' vs ' + dropMp2d);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  await cdp.eval(`document.querySelector('[data-dir="d2p"]').click()`);
  await sleep(200);
  results.pdfdocx.d2p = await cdp.eval(`(() => ({
    dirActive: document.querySelector('.pd-dir-btn.active')?.dataset.dir,
    dropTitle: document.getElementById('drop-title')?.textContent,
    inputAccept: document.getElementById('files')?.accept,
    modes: [...document.querySelectorAll('.pd-mode')].map(b => b.dataset.mode),
    printShown: !document.getElementById('print')?.hidden,
    label: document.getElementById('convert-label')?.textContent,
  }))()`);
  check('切到 DOCX→PDF 后方向正确', results.pdfdocx.d2p.dirActive === 'd2p', String(results.pdfdocx.d2p.dirActive));
  check('DOCX→PDF 接受 docx', /docx/i.test(results.pdfdocx.d2p.inputAccept || ''), results.pdfdocx.d2p.inputAccept);
  check('DOCX→PDF 显示打印保真按钮', results.pdfdocx.d2p.printShown === true, String(results.pdfdocx.d2p.printShown));
  check('DOCX→PDF 主按钮文案更新', /PDF/.test(results.pdfdocx.d2p.label || ''), results.pdfdocx.d2p.label);

  // 用 CDP 塞一个文件看选文件链路。pickFile 只校验扩展名，内容随便给。
  await cdp.eval(`(() => {
    const file = new File([new Uint8Array([80,75,3,4])], 'sample.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    const dt = new DataTransfer(); dt.items.add(file);
    const inp = document.getElementById('files'); inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await sleep(350);
  results.pdfdocx.picked = await cdp.eval(`(() => ({
    panelShown: !document.getElementById('panel')?.hidden,
    name: document.getElementById('file-name')?.textContent,
    status: document.getElementById('status-text')?.textContent,
  }))()`);
  check('选文件后出现文件面板', results.pdfdocx.picked.panelShown === true, JSON.stringify(results.pdfdocx.picked));
  check('文件名回填', results.pdfdocx.picked.name === 'sample.docx', results.pdfdocx.picked.name);
  // 注意：转换依赖浏览器实际排版，headless 下只验按钮可点、不验下载字节（会受画布/DOM 影响）。
  if (WANT_SHOTS) await shot('tool-pdf-docx-1440', { height: 1150 });

  /* ---------- 游戏 ---------- */
  await goto(BASE + '/games/');
  await sleep(700);
  results.games = await cdp.eval(`(() => ({
    title: document.title,
    cards: document.querySelectorAll('.pv-game[data-game]').length,
    links: [...document.querySelectorAll('.pv-game[data-game] .pv-game-main')].map((a) => a.getAttribute('href')),
    rules: [...document.querySelectorAll('.pv-game[data-game] .pv-game-links a[aria-label$="的规则"]')].map((a) => a.getAttribute('href')),
    arenas: [...document.querySelectorAll('.pv-game[data-game] .pv-game-links a[aria-label$="的联机对战"]')].map((a) => a.getAttribute('href')),
    nav: [...document.querySelectorAll('.nav a')].map((a) => a.textContent.trim()),
  }))()`);
  check('游戏厅至少有 7 个可玩游戏', results.games.cards >= 7, String(results.games.cards));
  check('游戏厅第一个链接是穿格', results.games.links[0] === '/games/chuange/', String(results.games.links[0]));
  check('游戏厅第二个链接是门路工坊', results.games.links[1] === '/games/gate-workshop/', String(results.games.links[1]));
  check('游戏厅第四个链接是磁带', results.games.links[3] === '/games/tape/', String(results.games.links[3]));
  check('游戏厅第五个链接是 24 点', results.games.links[4] === '/games/twentyfour/', String(results.games.links[4]));
  check('游戏厅第六个链接是重力四子棋', results.games.links[5] === '/games/connect-four/', String(results.games.links[5]));
  check('游戏厅第七个链接是步步为营', results.games.links[6] === '/games/quoridor/', String(results.games.links[6]));
  check('游戏厅第八个链接是五子棋', results.games.links[7] === '/games/gomoku/', String(results.games.links[7]));
  check('游戏厅第九个链接是算式数独', results.games.links[8] === '/games/kenken/', String(results.games.links[8]));
  check('游戏厅前七个游戏都有规则页入口', results.games.rules.length >= 7 && results.games.rules[0] === '/games/chuange/rules/' && results.games.rules[1] === '/games/gate-workshop/rules/' && results.games.rules[2] === '/games/carry/rules/' && results.games.rules[3] === '/games/tape/rules/' && results.games.rules[4] === '/games/twentyfour/rules/' && results.games.rules[5] === '/games/connect-four/rules/' && results.games.rules[6] === '/games/quoridor/rules/', JSON.stringify(results.games.rules));
  check('算式数独有规则页入口', results.games.rules.includes('/games/kenken/rules/'), JSON.stringify(results.games.rules));
  check('穿格有对战入口，门路工坊没有', results.games.arenas.length === 1 && results.games.arenas[0] === '/games/chuange/arena/', JSON.stringify(results.games.arenas));
  check('导航里有「游戏」', results.games.nav.includes('游戏'), results.games.nav.join('/'));
  if (WANT_SHOTS) await shot('hall-1440', { height: 900 });

  await goto(BASE + '/oi/');
  await sleep(800);
  results.oi = await cdp.eval(`(() => ({
    title: document.title,
    h1: document.querySelector('h1')?.textContent.trim(),
    primaryEntry: document.querySelector('.oi-start')?.getAttribute('href'),
    entries: [...document.querySelectorAll('.oi-start')].map((a) => a.getAttribute('href')),
    count: document.querySelector('.oi-count')?.textContent.trim(),
    cards: document.querySelectorAll('.oi-card').length,
    soon: document.querySelectorAll('.oi-card.is-soon').length,
    links: [...document.querySelectorAll('.oi-card')].map((c) => c.getAttribute('href')),
    current: document.querySelector('.nav a[aria-current="page"]')?.textContent.trim(),
    nav: [...document.querySelectorAll('.nav a')].map((a) => a.textContent.trim()),
    height: Math.round(document.querySelector('.oi-card')?.getBoundingClientRect().height || 0),
  }))()`);
  check('OI 页标题', results.oi.title === 'OI · 原点', results.oi.title);
  check('OI 页首可直接打开测试器', results.oi.primaryEntry === '/tools/judge/', String(results.oi.primaryEntry));
  check('OI 页首可独立打开对拍器', results.oi.entries.includes('/tools/stress/'), JSON.stringify(results.oi.entries));
  check('OI 开放数量包含两个工具', results.oi.count === '已开放 2 / 6 个分区', results.oi.count);
  check('OI 页有两个工具和 4 个板块', results.oi.cards === 6, String(results.oi.cards));
  check('OI 测试器可访问，其他板块仍为占位', results.oi.links.filter((h) => h === '/tools/judge/').length === 1 && results.oi.soon === 4, JSON.stringify(results.oi.links));
  check('OI 页导航高亮', results.oi.current === 'OI', String(results.oi.current));
  check('导航里有「OI」', results.oi.nav.includes('OI'), results.oi.nav.join('/'));
  if (WANT_SHOTS) await shot('oi-1440', { height: 900 });

  await goto(BASE + '/games/chuange/');
  await sleep(900);
  results.funcChess = await cdp.eval(`(() => ({
    title: document.title,
    h1: document.querySelector('h1')?.textContent,
    painted: (() => {
      const c = document.querySelector('#board');
      const g = c.getContext('2d');
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
      return n;
    })(),
    slots: document.querySelectorAll('.fc-cell').length,
    level: document.getElementById('levelName')?.textContent,
  }))()`);
  check('穿格页标题', results.funcChess.h1 === '穿格', results.funcChess.h1);
  check('棋盘已绘制', results.funcChess.painted > 5000, String(results.funcChess.painted));
  check('关卡进度 12 格', results.funcChess.slots === 12, String(results.funcChess.slots));

  // 解第 1 关
  await cdp.eval(`(() => { const i = document.querySelector('#expr'); i.value = '0.8x'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#submitBtn').click(); })()`);
  await sleep(300);
  results.funcChess.run = await cdp.eval(`(() => ({
    text: document.getElementById('feedbackText')?.textContent,
    ok: document.getElementById('feedback')?.className,
    score: document.getElementById('score')?.textContent,
    next: !document.getElementById('nextBtn')?.hidden,
  }))()`);
  check('第 1 关能通关', /盘内 .* 个采样点都合规/.test(results.funcChess.run.text || ''), results.funcChess.run.text);
  check('通关后出现「下一关」', results.funcChess.run.next === true, String(results.funcChess.run.next));
  check('通关加分', Number(results.funcChess.run.score) > 0, results.funcChess.run.score);

  // 提示用掉后点重置不应恢复
  await cdp.eval(`document.querySelector('#hintBtn').click()`);
  await sleep(150);
  const hintA = await cdp.eval(`document.getElementById('hintBtn').textContent`);
  await cdp.eval(`document.querySelector('#resetBtn').click()`);
  await sleep(150);
  const hintB = await cdp.eval(`document.getElementById('hintBtn').textContent`);
  check('重置不清空已用提示', hintA === hintB, hintA + ' -> ' + hintB);

  // 错答要有反馈
  await cdp.eval(`(() => { const i = document.querySelector('#expr'); i.value = 'x+9'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#submitBtn').click(); })()`);
  await sleep(250);
  results.funcChess.bad = await cdp.eval(`document.getElementById('feedbackText')?.textContent`);
  check('盘外曲线只判盘内那段', /还差|禁区/.test(results.funcChess.bad || ''), results.funcChess.bad);

  // 刷新后回到该打的关
  await goto(BASE + '/games/chuange/');
  await sleep(900);
  results.funcChess.reload = await cdp.eval(`({
    level: document.getElementById('levelName')?.textContent,
    badge: document.getElementById('levelBadge')?.textContent,
  })`);
  check('刷新后停在第 2 关', results.funcChess.reload.badge === '02', JSON.stringify(results.funcChess.reload));

  // 键盘：常用 / 函数两组
  results.funcChess.pad = await cdp.eval(`(() => ({
    tabs: [...document.querySelectorAll('#padTabs .fc-tab')].map((b) => b.textContent.trim()),
    mainKeys: document.querySelectorAll('#keypad .fc-key').length,
    fnKeys: document.querySelectorAll('#keypadFn .fc-key').length,
    fnHidden: document.getElementById('keypadFn').hidden,
  }))()`);
  check('键盘分成「常用」「函数」两组', results.funcChess.pad.tabs.join('/') === '常用/函数', results.funcChess.pad.tabs.join('/'));
  check('函数键盘默认收起', results.funcChess.pad.fnHidden === true && results.funcChess.pad.fnKeys > 20, `${results.funcChess.pad.mainKeys}/${results.funcChess.pad.fnKeys}`);

  await cdp.eval(`document.querySelector('#padTabs .fc-tab[data-pad="fn"]').click()`);
  await sleep(160);
  results.funcChess.padOpen = await cdp.eval(`({
    fn: !document.getElementById('keypadFn').hidden,
    main: !document.getElementById('keypad').hidden,
  })`);
  check('点「函数」翻到函数键盘', results.funcChess.padOpen.fn === true && results.funcChess.padOpen.main === false, JSON.stringify(results.funcChess.padOpen));

  await cdp.eval(`document.querySelector('#keypadFn .fc-key[data-action="main"]').click()`);
  await sleep(140);
  results.funcChess.padBack = await cdp.eval(`document.getElementById('keypad').hidden === false && document.getElementById('keypadFn').hidden === true`);
  check('「返回」翻回常用键盘', results.funcChess.padBack === true, String(results.funcChess.padBack));

  // x² 插进去的是上标字符，解析时要当成 ^2
  await cdp.eval(`(() => {
    const i = document.querySelector('#expr');
    i.value = '';
    document.querySelector('#keypad .fc-key[data-insert="x"]').click();
    document.querySelector('#keypad .fc-key[data-insert="²"]').click();
  })()`);
  results.funcChess.sup = await cdp.eval(`document.getElementById('expr').value`);
  check('x² 按钮插入上标字符', results.funcChess.sup === 'x²', results.funcChess.sup);
  await cdp.eval(`document.querySelector('#submitBtn').click()`);
  await sleep(220);
  results.funcChess.supMeter = await cdp.eval(`document.getElementById('sampleMeter').textContent`);
  check('上标 ² 能当乘方解析', results.funcChess.supMeter !== '表达式错误', results.funcChess.supMeter);

  // 画笔动画：提交后曲线是一段段画出来的，不是一下全给。
  // 判定方式：同一帧间隔内画布自比，动画进行中还有新像素在出现，停笔后两帧完全一致。
  await cdp.eval(`document.querySelector('#resetBtn').click()`);
  await sleep(220);
  await cdp.eval(`(() => { const i = document.querySelector('#expr'); i.value = '0.8x'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const snap = `(() => { const c = document.querySelector('#board'); window.__snap = c.getContext('2d').getImageData(0, 0, c.width, c.height).data.slice(); })()`;
  const selfDiff = `(() => {
    const c = document.querySelector('#board');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const s = window.__snap;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - s[i]) + Math.abs(d[i + 1] - s[i + 1]) + Math.abs(d[i + 2] - s[i + 2]) > 24) n++;
    }
    return n;
  })()`;
  await cdp.eval(`document.querySelector('#submitBtn').click()`);
  await sleep(130);
  await cdp.eval(snap);
  await sleep(200);
  const inkEarly = await cdp.eval(selfDiff); // 动画途中：仍在长
  await sleep(3000);
  await cdp.eval(snap);
  await sleep(220);
  const inkSettled = await cdp.eval(selfDiff); // 停笔后：纹丝不动
  check('提交后曲线逐帧画入', inkEarly > 800 && inkSettled === 0, `动画中变化 ${inkEarly}px，停笔后 ${inkSettled}px`);

  // 截图留一张干净的：重置后只打字不提交，画布上是一条实时预览的蓝线。
  await cdp.eval(`document.querySelector('#resetBtn').click()`);
  await sleep(200);
  await cdp.eval(`(() => { const i = document.querySelector('#expr'); i.value = '0.5x+1'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(250);

  if (WANT_SHOTS) await shot('game-1440', { height: 1000 });

  /* ---------- 24 点 ---------- */
  await goto(BASE + '/games/twentyfour/');
  await sleep(700);
  results.twentyfour = await cdp.eval(`(() => ({
    title: document.title,
    h1: document.querySelector('h1')?.textContent.trim(),
    modes: [...document.querySelectorAll('.tf-mode')].map((b) => b.dataset.start),
    menuVisible: !document.querySelector('#menuScreen').hidden,
    gameHidden: document.querySelector('#gameScreen').hidden,
  }))()`);
  check('24 点页面标题正确', results.twentyfour.title.startsWith('24 点'), results.twentyfour.title);
  check('24 点有五种模式', results.twentyfour.modes.join('/') === 'normal/challenge/hell/big/timed', results.twentyfour.modes.join('/'));
  check('24 点开局只显示模式选择', results.twentyfour.menuVisible && results.twentyfour.gameHidden, JSON.stringify(results.twentyfour));

  // 进普通模式：四张牌，点牌能填进算式。
  await cdp.eval(`document.querySelector('.tf-mode[data-start="normal"]').click()`);
  await sleep(400);
  const dealt = await cdp.eval(`(() => ({
    cards: [...document.querySelectorAll('.tf-card')].map((c) => c.dataset.value ?? c.textContent.trim()),
    ranks: [...document.querySelectorAll('.tf-card .tf-card-rank')].map((s) => s.textContent.trim()),
    gameVisible: !document.querySelector('#gameScreen').hidden,
    submitHidden: document.querySelector('#submitBtn').hidden,
  }))()`);
  results.twentyfour.cards = dealt;
  check('24 点发四张牌', dealt.ranks.length === 4, JSON.stringify(dealt.ranks));
  check('24 点进对局后牌桌可见', dealt.gameVisible === true, JSON.stringify(dealt));
  const firstRank = dealt.ranks[0];
  await cdp.eval(`document.querySelectorAll('.tf-card')[0].click()`);
  await sleep(180);
  const tapped = await cdp.eval(`(() => ({
    expr: document.getElementById('expr').value,
    used: document.querySelectorAll('.tf-card.is-used').length,
  }))()`);
  check('点牌面能填进算式并标成已用', tapped.expr.length > 0 && tapped.used === 1, `${tapped.expr} / 已用 ${tapped.used}`);

  // 普通模式不许平方开方：那两个键整行收起，算式里写了也要被拒。
  const padNormal = await cdp.eval(`(() => ({
    keys: document.querySelectorAll('.tf-key-unary').length,
    hidden: [...document.querySelectorAll('.tf-key-unary')].filter((b) => b.hidden).length,
  }))()`);
  check('普通模式收起平方开方键', padNormal.keys === 2 && padNormal.hidden === 2, JSON.stringify(padNormal));
  await cdp.eval(`(() => {
    const i = document.getElementById('expr');
    i.value = '√9';
    i.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#submitBtn').click();
  })()`);
  await sleep(250);
  const unaryRejected = await cdp.eval(`document.getElementById('hintline').textContent`);
  check('普通模式里写 √ 会被拒', /不能用/.test(unaryRejected), unaryRejected.trim().slice(0, 40));

  // 提示会给一条能直接提交的解法，提交后应该判对。
  await cdp.eval(`document.querySelector('#clearBtn').click()`);
  await cdp.eval(`document.querySelector('#hintBtn').click()`);
  await sleep(300);
  const hintText = await cdp.eval(`document.getElementById('hintline').textContent`);
  const hintExpr = (/一种解法：(.+?) = 24/.exec(hintText) || [])[1];
  check('提示给出一条解法', typeof hintExpr === 'string' && hintExpr.length > 0, hintText.trim().slice(0, 60));
  if (hintExpr) {
    await cdp.eval(`(() => {
      const i = document.getElementById('expr');
      i.value = ${JSON.stringify(hintExpr)};
      i.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await cdp.eval(`document.querySelector('#submitBtn').click()`);
    await sleep(450);
    const afterSubmit = await cdp.eval(`(() => ({
      hint: document.getElementById('hintline').textContent,
      good: document.getElementById('hintline').classList.contains('is-good'),
    }))()`);
    // 答对后 1.1 秒会自动出下一题，提示条会被新一题的引导语覆盖，所以先读它再等换题。
    await sleep(1200);
    afterSubmit.level = await cdp.eval(`document.getElementById('level').textContent`);
    results.twentyfour.afterSubmit = afterSubmit;
    check('提示的解法提交后判对', afterSubmit.good === true && /对了/.test(afterSubmit.hint), afterSubmit.hint.trim().slice(0, 60));
    check('答对后自动出下一题', afterSubmit.level === '2', afterSubmit.level);
  }

  // 错答案要给出人话提示，而且不能算分。
  await cdp.eval(`(() => {
    const i = document.getElementById('expr');
    i.value = '1+1';
    i.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#submitBtn').click();
  })()`);
  await sleep(300);
  const wrong = await cdp.eval(`(() => ({
    hint: document.getElementById('hintline').textContent,
    bad: document.getElementById('hintline').classList.contains('is-bad'),
  }))()`);
  results.twentyfour.wrong = wrong;
  check('错答案给出提示且标红', wrong.bad === true && wrong.hint.length > 4, wrong.hint.trim().slice(0, 60));

  // 挑战模式：键盘多出 √ 和 x²，提示给的解法（可能含平方开方）也要能直接提交通过。
  await cdp.eval(`document.querySelector('#menuBtn').click()`);
  await sleep(300);
  await cdp.eval(`document.querySelector('.tf-mode[data-start="challenge"]').click()`);
  await sleep(400);
  const padChallenge = await cdp.eval(`(() => ({
    hidden: [...document.querySelectorAll('.tf-key-unary')].filter((b) => b.hidden).length,
    mode: document.getElementById('modeName').textContent,
  }))()`);
  check('挑战模式放出平方开方键', padChallenge.hidden === 0 && padChallenge.mode === '挑战', JSON.stringify(padChallenge));
  await cdp.eval(`document.querySelector('#hintBtn').click()`);
  await sleep(300);
  const chHint = await cdp.eval(`document.getElementById('hintline').textContent`);
  const chExpr = (/一种解法：(.+?) = 24/.exec(chHint) || [])[1];
  check('挑战模式给出解法', typeof chExpr === 'string' && chExpr.length > 0, chHint.trim().slice(0, 60));
  if (chExpr) {
    await cdp.eval(`(() => {
      const i = document.getElementById('expr');
      i.value = ${JSON.stringify(chExpr)};
      i.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#submitBtn').click();
    })()`);
    await sleep(450);
    const chAfter = await cdp.eval(`(() => ({
      text: document.getElementById('hintline').textContent,
      good: document.getElementById('hintline').classList.contains('is-good'),
    }))()`);
    results.twentyfour.challenge = { hint: chHint, after: chAfter.text };
    check('挑战模式的解法能提交通过', chAfter.good === true, chAfter.text.trim().slice(0, 60));
  }

  if (WANT_SHOTS) await shot('game-24-1440', { height: 900 });

  /* ---------- 重力四子棋 ---------- */
  await goto(BASE + '/games/connect-four/');
  await sleep(700);
  results.connectFour = await cdp.eval(`(() => ({
    title: document.title,
    h1: document.querySelector('h1')?.textContent.trim(),
    cells: document.querySelectorAll('.cf-cell').length,
    pieces: document.querySelectorAll('.cf-piece.is-p1, .cf-piece.is-p2').length,
    levels: [...document.querySelectorAll('#level option')].map(o => o.value),
    firsts: [...document.querySelectorAll('#first option')].map(o => o.value),
    status: document.getElementById('status')?.textContent,
    undoDisabled: document.getElementById('undo')?.disabled,
  }))()`);
  check('重力四子棋标题正确', results.connectFour.title.startsWith('重力四子棋'), results.connectFour.title);
  check('重力四子棋棋盘 42 格', results.connectFour.cells === 42, String(results.connectFour.cells));
  check('重力四子棋开局空盘', results.connectFour.pieces === 0 && results.connectFour.undoDisabled === true, JSON.stringify(results.connectFour));
  check('重力四子棋三档难度', results.connectFour.levels.join('/') === 'easy/normal/hard', results.connectFour.levels.join('/'));
  check('重力四子棋先手可选', results.connectFour.firsts.join('/') === 'you/ai', results.connectFour.firsts.join('/'));

  // 切成简单难度，点中间列落子，等电脑回一手
  await cdp.eval(`(() => {
    const s = document.getElementById('level');
    s.value = 'easy';
    s.dispatchEvent(new Event('change'));
  })()`);
  await cdp.eval(`document.querySelectorAll('.cf-cell')[24].click()`);
  await sleep(1200);
  results.connectFour.play = await cdp.eval(`(() => ({
    pieces: document.querySelectorAll('.cf-piece.is-p1, .cf-piece.is-p2').length,
    status: document.getElementById('status')?.textContent,
    undoDisabled: document.getElementById('undo')?.disabled,
  }))()`);
  check('重力四子棋落子后电脑回手', results.connectFour.play.pieces === 2, JSON.stringify(results.connectFour.play));
  check('重力四子棋悔棋可用', results.connectFour.play.undoDisabled === false, JSON.stringify(results.connectFour.play));

  // 悔棋一次撤掉两手，回到空盘
  await cdp.eval(`document.getElementById('undo').click()`);
  await sleep(300);
  results.connectFour.undo = await cdp.eval(`(() => ({
    pieces: document.querySelectorAll('.cf-piece.is-p1, .cf-piece.is-p2').length,
    status: document.getElementById('status')?.textContent,
  }))()`);
  check('重力四子棋悔棋撤掉两手', results.connectFour.undo.pieces === 0, JSON.stringify(results.connectFour.undo));

  if (WANT_SHOTS) await shot('game-connect-four-1440', { height: 900 });

  /* ---------- 步步为营 ---------- */
  await goto(BASE + '/games/quoridor/');
  await sleep(700);
  results.quoridor = await cdp.eval(`(() => ({
    title: document.title,
    h1: document.querySelector('h1')?.textContent.trim(),
    tabs: [...document.querySelectorAll('.qd-tab')].map(t => t.dataset.mode),
    levels: [...document.querySelectorAll('#aiLevel option')].map(o => o.value),
    aiCanvas: !!document.getElementById('aiBoard'),
    onlineCanvas: !!document.getElementById('onlineBoard'),
    status: document.getElementById('aiStatus')?.textContent,
  }))()`);
  check('步步为营标题正确', results.quoridor.title.startsWith('步步为营'), results.quoridor.title);
  check('步步为营两种模式', results.quoridor.tabs.join('/') === 'ai/online', results.quoridor.tabs.join('/'));
  check('步步为营三档难度', results.quoridor.levels.join('/') === 'easy/normal/hard', results.quoridor.levels.join('/'));
  check('步步为营双棋盘就绪', results.quoridor.aiCanvas && results.quoridor.onlineCanvas, JSON.stringify(results.quoridor));

  // 人机模式：点你正前方那格走一步，等电脑回手后状态栏会再提示轮到你
  const qBefore = await cdp.eval(`document.getElementById('aiStatus').textContent`);
  await cdp.eval(`(() => {
    const c = document.getElementById('aiBoard');
    const rect = c.getBoundingClientRect();
    const px = (x) => rect.left + x * (rect.width / 600);
    const py = (y) => rect.top + y * (rect.height / 600);
    // P1 起点 (8,4)，正前方 (7,4)：canvas 坐标 x=8+4*66+28, y=8+7*66+28
    const x = 8 + 4 * 66 + 28, y = 8 + 7 * 66 + 28;
    c.dispatchEvent(new MouseEvent('click', { clientX: px(x), clientY: py(y), bubbles: true }));
  })()`);
  await sleep(1400);
  const qAfter = await cdp.eval(`document.getElementById('aiStatus').textContent`);
  check('步步为营人机走子后电脑回手', qBefore !== qAfter && qAfter.includes('轮到你'), `${qBefore} -> ${qAfter}`);

  // 切到联机模式，能看到进房面板
  await cdp.eval(`document.querySelector('.qd-tab[data-mode="online"]').click()`);
  await sleep(200);
  const qOnline = await cdp.eval(`(() => ({
    joinShown: !document.getElementById('joinPanel').hidden,
    paneShown: !document.getElementById('paneOnline').hidden,
  }))()`);
  check('步步为营联机面板可切换', qOnline.joinShown && qOnline.paneShown, JSON.stringify(qOnline));

  if (WANT_SHOTS) await shot('game-quoridor-1440', { height: 980 });

  /* ---------- 算式数独 ---------- */
  await goto(BASE + '/games/kenken/');
  await sleep(500);
  results.kenken = await cdp.eval(`(() => ({
    title: document.title,
    modes: [...document.querySelectorAll('.kk-mode')].map(b => b.dataset.start),
  }))()`);
  check('算式数独标题正确', results.kenken.title.startsWith('算式数独'), results.kenken.title);
  check('算式数独三档难度', results.kenken.modes.join('/') === 'easy/normal/hard', results.kenken.modes.join('/'));
  // 进 4×4，检查棋盘/数字键/预填单格笼
  await cdp.eval(`document.querySelector('.kk-mode[data-start="easy"]').click()`);
  await sleep(300);
  const kkBoard = await cdp.eval(`(() => ({
    cells: document.querySelectorAll('.kk-cell').length,
    nums: document.querySelectorAll('.kk-num').length,
    given: document.querySelectorAll('.kk-cell.is-given').length,
    labels: document.querySelectorAll('.kk-cage-label').length,
    playShown: !document.getElementById('kkPlay').hidden,
  }))()`);
  check('算式数独 4×4 棋盘 16 格', kkBoard.cells === 16, JSON.stringify(kkBoard));
  check('算式数独数字键 1..4', kkBoard.nums === 4, JSON.stringify(kkBoard));
  check('算式数独有单格笼且每笼一个标签', kkBoard.given >= 1 && kkBoard.labels >= 4, JSON.stringify(kkBoard));
  // 填一格：点第一个非给定格，再点数字 1，值应出现在格子里
  await cdp.eval(`(() => {
    const cells = [...document.querySelectorAll('.kk-cell')];
    const free = cells.find(c => !c.classList.contains('is-given'));
    free.click();
    document.querySelector('.kk-num[data-num="1"]').click();
  })()`);
  await sleep(150);
  const kkFilled = await cdp.eval(`document.querySelector('.kk-cell.is-selected .kk-val').textContent`);
  check('算式数独填数生效', kkFilled === '1', String(kkFilled));
  if (WANT_SHOTS) await shot('game-kenken-1440', { height: 980 });

  /* ---------- 笔记 ---------- */
  await goto(BASE + '/notes/');
  results.notes = await cdp.eval(`(() => ({
    rows: document.querySelectorAll('.note-row').length,
    titles: [...document.querySelectorAll('.note-row h2')].map(h => h.textContent),
  }))()`);
  check('笔记列表至少 3 条', results.notes.rows >= 3, String(results.notes.rows));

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

  /* ---------- 卡片密度：工具页 / 游戏厅 ---------- */
  await goto(BASE + '/tools/');
  results.density = await cdp.eval(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const cols = () => getComputedStyle(document.getElementById('tool-list')).gridTemplateColumns.split(' ').length;
    const card = () => document.querySelector('.pv-tool-link');
    const before = { btn: document.querySelectorAll('[data-density-set]').length, cols: cols(), pad: getComputedStyle(card()).paddingTop };
    document.querySelector('[data-density-set="compact"]').click();
    await sleep(260);
    const compact = {
      attr: document.documentElement.dataset.density,
      ls: localStorage.getItem('yd-density'),
      cols: cols(),
      pad: getComputedStyle(card()).paddingTop,
    };
    // 紧凑下筛选不能坏（卡片高度变了，可见性要按几何量）
    document.querySelector('.pv-chip[data-cat="code"]').click();
    await sleep(220);
    compact.filtered = [...document.querySelectorAll('.pv-tool')].filter((c) => c.getBoundingClientRect().height > 0).length;
    document.querySelector('.pv-chip[data-cat="all"]').click();
    document.querySelector('[data-density-set="comfy"]').click();
    await sleep(200);
    return { before, compact, restored: document.documentElement.dataset.density || '(none)' };
  })()`);
  check('工具页有密度切换按钮', results.density.before.btn === 2, JSON.stringify(results.density.before));
  check('默认经典 2 列', results.density.before.cols === 2, String(results.density.before.cols));
  check('紧凑模式保留可读的 2 列', results.density.compact.cols === 2, JSON.stringify(results.density.compact));
  check('紧凑后卡片内边距变小', parseFloat(results.density.compact.pad) < parseFloat(results.density.before.pad), results.density.before.pad + ' → ' + results.density.compact.pad);
  check('密度存在 localStorage', results.density.compact.ls === 'compact', String(results.density.compact.ls));
  check('紧凑下筛选仍正确', results.density.compact.filtered === 5, String(results.density.compact.filtered));
  check('切回经典后属性清空', results.density.restored === '(none)', results.density.restored);
  if (WANT_SHOTS) await shot('tools-compact-1440', { height: 900 });

  await goto(BASE + '/games/');
  results.densityHall = await cdp.eval(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const card = () => document.querySelector('.pv-game[data-game]');
    const before = { toggle: document.querySelectorAll('[data-density-set]').length, h: Math.round(card().getBoundingClientRect().height) };
    document.querySelector('[data-density-set="compact"]').click();
    await sleep(260);
    const after = { attr: document.documentElement.dataset.density, h: Math.round(card().getBoundingClientRect().height) };
    document.querySelector('[data-density-set="comfy"]').click();
    await sleep(200);
    return { before, after };
  })()`);
  check('游戏厅有密度切换按钮', results.densityHall.before.toggle === 2, String(results.densityHall.before.toggle));
  check('紧凑后游戏卡变矮', results.densityHall.after.h < results.densityHall.before.h, JSON.stringify(results.densityHall));

  /* ---------- 站点基建：favicon / manifest / sitemap / robots ---------- */
  await goto(BASE + '/tools/');
  results.infra = await cdp.eval(`(async () => {
    const head = {
      ico: !!document.querySelector('link[rel="icon"][href="/favicon.ico"]'),
      // 脚下这个 href 会被首帧脚本按主题改成 favicon-dark.svg，
      // 所以只认「有一个带 data-yd-favicon 的 svg 图标」，再核它落在两个已知文件上。
      svg: document.querySelector('link[rel="icon"][type="image/svg+xml"][data-yd-favicon]') !== null,
      svgHref: document.querySelector('[data-yd-favicon]')?.getAttribute('href'),
      apple: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href'),
      manifest: document.querySelector('link[rel="manifest"]')?.getAttribute('href'),
      sitemap: document.querySelector('link[rel="sitemap"]')?.getAttribute('href'),
      ogImage: document.querySelector('meta[property="og:image"]')?.content,
      colorScheme: document.querySelector('meta[name="color-scheme"]')?.content,
      favHref: document.querySelector('[data-yd-favicon]')?.getAttribute('href'),
    };
    const m = await fetch('/manifest.webmanifest').then(r => r.json()).catch(() => null);
    const sm = await fetch('/sitemap-0.xml').then(r => r.text()).catch(() => '');
    const rb = await fetch('/robots.txt').then(r => r.text()).catch(() => '');
    return {
      ...head,
      manifestName: m?.name, manifestIcons: m?.icons?.length, manifestDisplay: m?.display,
      sitemapCount: (sm.match(/<loc>/g) || []).length,
      sitemapHas404: sm.indexOf('/404') >= 0,
      robotsHasSitemap: rb.indexOf('Sitemap: https') >= 0,
    };
  })()`);
  check('favicon.ico 已声明', results.infra.ico, JSON.stringify(results.infra));
  check('favicon.svg 已声明', results.infra.svg && ['/favicon.svg', '/favicon-dark.svg'].includes(results.infra.svgHref), JSON.stringify(results.infra));
  check('apple-touch-icon 指向 PNG', results.infra.apple === '/apple-touch-icon.png', results.infra.apple);
  check('manifest 已声明', results.infra.manifest === '/manifest.webmanifest', results.infra.manifest);
  check('manifest 可解析且有 4 个图标', results.infra.manifestIcons === 4, String(results.infra.manifestIcons));
  check('manifest 名称正确', results.infra.manifestName === '原点 · 工具与笔记', results.infra.manifestName);
  check('sitemap 至少收录 43 个页面', results.infra.sitemapCount >= 43, String(results.infra.sitemapCount));
  check('sitemap 不含 404 页', results.infra.sitemapHas404 === false, String(results.infra.sitemapHas404));
  check('robots.txt 指向 sitemap', results.infra.robotsHasSitemap, String(results.infra.robotsHasSitemap));
  check('og:image 是绝对地址', String(results.infra.ogImage || '').startsWith('https://'), results.infra.ogImage);

  /* ---------- 浅色默认，切到深色再切回来 ---------- */
  await goto(BASE + '/');
  // 现在默认是浅色（纸面），先确认首屏就是浅色，再点一次切到深色，再点回来
  results.lightDefault = await cdp.eval(`(() => ({
    theme: document.documentElement.dataset.theme,
    stored: localStorage.getItem('yd-theme'),
    themeColor: document.querySelector('meta[name="theme-color"]')?.content,
    art: getComputedStyle(document.body, '::before').backgroundImage,
  }))()`);
  check('默认是浅色', results.lightDefault.theme === 'light', JSON.stringify(results.lightDefault));
  check('默认浅色 theme-color 同步', results.lightDefault.themeColor === '#f4f2ee', String(results.lightDefault.themeColor));
  check('默认浅色用白昼水彩背景', results.lightDefault.art.includes('/backgrounds/yuandian-bg-light-2560x1440.webp'), String(results.lightDefault.art));

  await cdp.eval(`document.getElementById('theme-toggle').click()`);
  await sleep(400);
  results.dark = await cdp.eval(`(() => ({
    theme: document.documentElement.dataset.theme,
    stored: localStorage.getItem('yd-theme'),
    paper: getComputedStyle(document.documentElement).getPropertyValue('--paper').trim(),
    favicon: document.querySelector('[data-yd-favicon]')?.getAttribute('href'),
    themeColor: document.querySelector('meta[name="theme-color"]')?.content,
    art: getComputedStyle(document.body, '::before').backgroundImage,
  }))()`);
  check('能切到深色', results.dark.theme === 'dark' && results.dark.stored === 'dark', JSON.stringify(results.dark));
  check('深色换深色图标', results.dark.favicon === '/favicon-dark.svg', String(results.dark.favicon));
  check('深色 theme-color 同步', results.dark.themeColor === '#151a2b', String(results.dark.themeColor));
  check('深色换屋顶观星背景', results.dark.art.includes('/backgrounds/yuandian-bg-dark-2560x1440.webp'), String(results.dark.art));
  await shot('home-dark-1440', { full: true });

  await cdp.eval(`document.getElementById('theme-toggle').click()`);
  await sleep(400);
  results.light = await cdp.eval(`(() => ({
    theme: document.documentElement.dataset.theme,
    stored: localStorage.getItem('yd-theme'),
    bg: getComputedStyle(document.body).backgroundColor,
    paper: getComputedStyle(document.documentElement).getPropertyValue('--paper').trim(),
    favicon: document.querySelector('[data-yd-favicon]')?.getAttribute('href'),
    themeColor: document.querySelector('meta[name="theme-color"]')?.content,
    art: getComputedStyle(document.body, '::before').backgroundImage,
  }))()`);
  check('切回浅色', results.light.theme === 'light' && results.light.stored === 'light', JSON.stringify(results.light));
  check('浅色换回普通图标', results.light.favicon === '/favicon.svg', String(results.light.favicon));
  check('浅色 theme-color 同步', results.light.themeColor === '#f4f2ee', String(results.light.themeColor));
  check('切回浅色换回白昼水彩背景', results.light.art.includes('/backgrounds/yuandian-bg-light-2560x1440.webp'), String(results.light.art));
  await shot('home-light-1440', { full: true });

  /* ---------- 门路工坊：输入口多于棋盘行数时，左栏不能挤出边界 ---------- */
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1040, deviceScaleFactor: 1, mobile: false });
  results.gateRail = {};
  for (const lv of [3, 8, 9, 10]) {
    await goto(BASE + '/games/gate-workshop/');
    await cdp.eval(`localStorage.setItem('yd-gate-workshop', JSON.stringify({ unlocked: ${lv}, completed: {}, best: {} }))`);
    await goto(BASE + '/games/gate-workshop/');
    const rail = await cdp.eval(`(() => {
      const el = document.querySelector('.gw-rail-in');
      const box = el.getBoundingClientRect();
      const inputs = [...el.querySelectorAll('.gw-input')].map((row) => row.getBoundingClientRect());
      return {
        level: document.querySelector('.gw-level-name')?.textContent.trim() || document.querySelector('.gw-level')?.textContent.trim(),
        count: inputs.length,
        overflow: inputs.some((r) => r.top < box.top - 1 || r.bottom > box.bottom + 1) || el.scrollHeight > el.clientHeight + 1,
        heights: inputs.map((r) => Math.round(r.height * 10) / 10),
      };
    })()`);
    results.gateRail[lv] = rail;
    check(`门路工坊第 ${lv} 关输入栏不溢出`, rail.count > 0 && !rail.overflow, JSON.stringify(rail));
  }
  const gateHit = await cdp.eval(`(() => {
    const sw = document.querySelector('.gw-input .gw-sw');
    const src = document.querySelector('.gw-input .gw-src');
    const hit = (el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); };
    const before = sw.getAttribute('aria-pressed');
    sw.click();
    const after = document.querySelector('.gw-input .gw-sw').getAttribute('aria-pressed');
    document.querySelector('.gw-input .gw-src').click();
    const picked = document.querySelector('.gw-input .gw-src').classList.contains('is-src');
    return { before, after, picked, hitSwitch: hit(document.querySelector('.gw-input .gw-sw')), hitSource: hit(document.querySelector('.gw-input .gw-src')) };
  })()`);
  results.gateRail.interaction = gateHit;
  check('门路工坊密集输入仍可点开关与取线点', gateHit.before !== gateHit.after && gateHit.picked && gateHit.hitSwitch && gateHit.hitSource, JSON.stringify(gateHit));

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
