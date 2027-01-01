/**
 * 斗地主页面 UI 自检（headless Edge + CDP）。
 * 运行前先起静态站：node tools/serve.js 5180
 * 运行：node tools/doudizhu-ui-check.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const DEBUG_PORT = Number(process.env.DDZ_DEBUG_PORT || 5396);
const PROFILE = path.join(ROOT, '.tmp-doudizhu-profile-' + Date.now());
const BASE = 'http://127.0.0.1:5180';
const URL = `${BASE}/games/doudizhu/`;
const SHOTS = path.join(ROOT, 'tools', 'shots');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, timeout = 30000) {
  const t0 = Date.now();
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    if (Date.now() - t0 > timeout) throw new Error('timeout: ' + label);
    await sleep(150);
  }
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.onopen = () => res();
      this.ws.onerror = () => rej(new Error('ws error'));
    });
    this.ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) reject(new Error(m.error.message));
        else resolve(m.result);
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
          reject(new Error('timeout: ' + method));
        }
      }, 30000);
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.exceptionDetails) throw new Error('eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) {
    pass++;
    console.log('  ✓', msg);
  } else {
    fail++;
    console.error('  ✗', msg);
  }
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const edge = spawn(
    EDGE,
    [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--hide-scrollbars', `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${PROFILE}`, '--window-size=1440,1000', 'about:blank',
    ],
    { stdio: 'ignore' },
  );

  let cdp = null;
  try {
    const target = await waitFor(async () => {
      const r = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
      return (await r.json()).find((t) => t.type === 'page');
    }, 'devtools', 30000);
    cdp = new CDP(target.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');

    const errors = [];
    const logs = [];
    cdp.ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') logs.push(m.params.args.map((a) => a.value || a.description || '').join(' '));
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') logs.push(m.params.entry.text + ' ' + (m.params.entry.url || ''));
    });

    const txt = (id) => cdp.eval(`(document.getElementById('${id}')?.textContent || '').trim()`);
    const click = async (id) => {
      await cdp.eval(`document.getElementById('${id}').click()`);
      await sleep(80);
    };
    const visibleButtons = () =>
      cdp.eval(`[...document.querySelectorAll('#actionBar .tt-btn')].filter((b) => !b.hidden).map((b) => b.id)`);
    const picked = () => cdp.eval(`document.querySelectorAll('.ddz-hand-card.is-picked').length`);
    const resultOpen = () => cdp.eval(`document.getElementById('resultDialog').open`);
    const shot = async (name, clipSel = null) => {
      let clip;
      if (clipSel) {
        clip = await cdp.eval(`(() => { const r = document.querySelector('${clipSel}').getBoundingClientRect(); return { x: Math.max(0, r.left + scrollX - 8), y: Math.max(0, r.top + scrollY - 8), width: r.width + 16, height: r.height + 16, scale: 1 }; })()`);
      }
      const params = { format: 'png' };
      if (clip) {
        params.clip = clip;
        params.captureBeyondViewport = true;
      }
      const res = await cdp.send('Page.captureScreenshot', params);
      const file = path.join(SHOTS, name);
      fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
      console.log('  📸', path.relative(ROOT, file));
    };

    await cdp.send('Page.navigate', { url: URL });
    await waitFor(async () => (await cdp.eval('document.readyState')) === 'complete', 'load');
    await waitFor(async () => (await cdp.eval(`document.querySelectorAll('#hand .ddz-hand-card').length`)) >= 17, 'deal', 15000);

    console.log('\n— 页面结构 —');
    ok((await cdp.eval(`document.querySelectorAll('.ddz-tab').length`)) === 2, '两个模式标签：单机练牌 / 联机三人');
    ok((await cdp.eval(`document.getElementById('aiPanel').hidden`)) === false, '默认显示单机面板');
    ok((await cdp.eval(`document.getElementById('onlineJoin').hidden`)) === true, '联机进房面板默认隐藏');
    const handN = await cdp.eval(`document.querySelectorAll('#hand .ddz-hand-card').length`);
    ok(handN === 17 || handN === 20, '起手 17 张（当地主后 20 张）: ' + handN);
    ok((await cdp.eval(`document.querySelectorAll('#kitchenCards .ddz-card').length`)) === 3, '底牌区有三张牌');
    const sum = Number(await txt('leftCount')) + Number(await txt('rightCount')) + parseInt(await txt('meCount'), 10);
    ok(sum === 51 || sum === 54, '三家手牌数加起来对得上: ' + sum);
    ok((await txt('leftNote')).includes('电脑') && (await txt('rightNote')).includes('电脑'), '两位对手标为电脑');
    ok(['待定', '地主', '农民'].includes(await txt('meRole')), '自己的身份标签已渲染: ' + (await txt('meRole')));
    ok(/底分 1 · 倍数 ×\d+/.test(await txt('subLine')), '底分与倍数显示: ' + (await txt('subLine')));
    ok((await cdp.eval(`document.querySelector('#levelSeg button[aria-pressed="true"]').dataset.level`)) === 'medium', '默认进阶难度');
    await shot('doudizhu-desktop-start.png', '.ddz');

    console.log('\n— 切到入门难度 —');
    await cdp.eval(`document.querySelector('#levelSeg button[data-level="easy"]').click()`);
    await waitFor(async () => (await txt('ddzToast')).includes('入门'), 'level toast', 3000);
    ok(true, '切难度有提示: ' + (await txt('ddzToast')));
    ok((await cdp.eval(`document.querySelector('#levelSeg button[aria-pressed="true"]').dataset.level`)) === 'easy', '难度按钮状态切到入门');

    console.log('\n— 打完一整局（全用提示出牌）—');
    const t0 = Date.now();
    let handChecked = false;
    let sawPlay = false;
    let sawPass = false;
    let sawBid = false;
    // 全程盯着操作按钮：非我回合必须一个都点不了，轮到自己时必须都能点。
    await cdp.eval(`(() => {
      const bs = [...document.querySelectorAll('#actionBar .tt-btn')];
      window.__b2 = { idleSeen: 0, visibleSeen: 0, hiddenEnabled: [], visibleDisabled: [], probe: null };
      window.__b2.timer = setInterval(() => {
        const b2 = window.__b2;
        if (bs.every((b) => b.hidden)) {
          b2.idleSeen++;
          for (const b of bs) if (!b.disabled) b2.hiddenEnabled.push(b.id);
          if (!b2.probe) {
            const btn = document.getElementById('callBtn');
            const toast = document.getElementById('ddzToast');
            const beforeToast = toast ? toast.textContent : '';
            const beforeHint = document.getElementById('actionHint').textContent;
            btn.click();
            b2.probe = {
              disabled: btn.disabled,
              toastUnchanged: (toast ? toast.textContent : '') === beforeToast,
              hintUnchanged: document.getElementById('actionHint').textContent === beforeHint,
              toast: toast ? toast.textContent : '',
              buttonsAfter: [...document.querySelectorAll('#actionBar .tt-btn')].filter((b) => !b.hidden).map((b) => b.id),
            };
          }
        } else {
          b2.visibleSeen++;
          for (const b of bs) if (!b.hidden && b.disabled) b2.visibleDisabled.push(b.id);
        }
      }, 25);
    })()`);
    while (Date.now() - t0 < 150000) {
      if (await resultOpen()) break;
      const buttons = await visibleButtons();
      if (buttons.includes('callBtn')) {
        sawBid = true;
        await click('callBtn');
      } else if (buttons.includes('robBtn')) {
        await click('robBtn');
      } else if (buttons.includes('doubleBtn')) {
        await click('doubleBtn');
      } else if (buttons.includes('hintBtn')) {
        if (!handChecked) {
          await cdp.eval(`document.querySelector('#hand .ddz-hand-card').click()`);
          await sleep(90);
          ok((await picked()) === 1, '轮到自己出牌时，点手牌能选中一张');
          const stack = await cdp.eval(`(() => {
            const cards = [...document.querySelectorAll('#hand .ddz-hand-card')];
            const i = cards.findIndex((c) => c.classList.contains('is-picked'));
            const a = cards[i].getBoundingClientRect();
            const b = cards[i + 1].getBoundingClientRect();
            const atOverlap = document.elementFromPoint(b.left + 4, b.top + 4);
            return {
              lifted: a.top < b.top - 5,
              pickedZ: getComputedStyle(cards[i]).zIndex,
              nextZ: getComputedStyle(cards[i + 1]).zIndex,
              nextOnTop: atOverlap?.closest('.ddz-hand-card') === cards[i + 1],
            };
          })()`);
          ok(stack.lifted, '选中的牌确实抬起来了: ' + JSON.stringify(stack));
          ok(stack.pickedZ === stack.nextZ && stack.nextOnTop, '选中的牌抬起后保持原来的图层，后面的牌仍压在它上面: ' + JSON.stringify(stack));
          await cdp.eval(`document.querySelector('.ddz-hand-card.is-picked').click()`);
          await sleep(90);
          ok((await picked()) === 0, '再点一次能取消选中');
          handChecked = true;
        }
        await click('hintBtn');
        await sleep(120);
        const n = await picked();
        if (n > 0) {
          sawPlay = true;
          ok((await cdp.eval(`document.querySelectorAll('.ddz-hand-card').length`)) >= n, '提示选中的牌都在自己手里');
          await click('playBtn');
        } else {
          ok(buttons.includes('passBtn'), '没有能压的牌时，提示后可以点「不出」');
          sawPass = true;
          await click('passBtn');
        }
      }
      await sleep(130);
    }
    ok(await resultOpen(), '一局打完并弹出结果对话框');
    ok(sawBid, '走过叫地主环节');
    ok(sawPlay, '用提示成功出过牌');
    const b2 = await cdp.eval(`(() => { clearInterval(window.__b2.timer); return { ...window.__b2, timer: undefined }; })()`);
    ok(b2.idleSeen > 0, '整局里观察到了非我回合');
    ok(b2.visibleSeen > 0, '整局里观察到了轮到自己时显示的操作按钮');
    ok(b2.hiddenEnabled.length === 0, '非我回合的隐藏按钮全部 disabled' + (b2.hiddenEnabled.length ? ': ' + b2.hiddenEnabled.slice(0, 4).join(', ') : ''));
    ok(b2.visibleDisabled.length === 0, '轮到自己时显示的操作按钮全部 enabled' + (b2.visibleDisabled.length ? ': ' + b2.visibleDisabled.slice(0, 4).join(', ') : ''));
    ok(b2.probe && b2.probe.disabled, '非我回合时「叫地主」带着 disabled');
    ok(b2.probe && b2.probe.toastUnchanged && !b2.probe.toast.includes('还没轮到你'), '非我回合脚本点「叫地主」不弹「还没轮到你叫牌」');
    ok(b2.probe && b2.probe.hintUnchanged && b2.probe.buttonsAfter.length === 0, '非我回合的误触没有改变牌桌状态');

    if (await resultOpen()) {
      const title = await txt('resultTitle');
      const text = await txt('resultText');
      ok(title === '你赢了' || title === '你输了', '结算标题合理: ' + title);
      ok(text.includes('底分') && text.includes('倍数') && text.includes('→ 你 '), '结算里写清底分、倍数和得分');
      ok(text.includes('地主') && text.includes('获胜'), '结算写明哪一方获胜');
      ok(/地主胜|农民胜/.test(await txt('turnLine')), '牌桌状态变成终局: ' + (await txt('turnLine')));
      ok(/第 \d+ 局/.test(await txt('gameLine')), '局数已显示: ' + (await txt('gameLine')));
      await shot('doudizhu-desktop-result.png', null);
      await click('resultCloseBtn');
      ok((await resultOpen()) === false, '“先看看牌桌”能关掉结果框');
      await cdp.eval(`document.getElementById('ddz').scrollIntoView({ block: 'start' })`);
      await sleep(200);
      await shot('doudizhu-desktop-table.png', null);
    }

    console.log('\n— 重新发牌 —');
    const beforeLine = await txt('gameLine');
    await click('aiRestart');
    await waitFor(async () => (await txt('gameLine')) !== beforeLine, 'new local game', 3000);
    ok((await txt('ddzToast')).includes('重新发牌'), '重新发牌有提示: ' + (await txt('ddzToast')));
    ok((await cdp.eval(`document.querySelectorAll('#hand .ddz-hand-card').length`)) >= 17, '新一局又发好了手牌');
    ok((await cdp.eval(`document.getElementById('resultDialog').open`)) === false, '新一局没有残留的结果框');

    console.log('\n— 联机面板（错误路径）—');
    await click('tabOnline');
    await waitFor(async () => (await cdp.eval(`document.getElementById('onlineJoin').hidden`)) === false, 'online join panel', 3000);
    ok((await cdp.eval(`document.getElementById('onlineRoom').hidden`)) === true, '未进房时显示进房面板');
    ok((await cdp.eval(`document.getElementById('arenaUrl').value`)).includes('arena.'), '默认服务地址已填');
    await cdp.eval(`(() => { const i = document.getElementById('arenaUrl'); i.value = 'ftp://bad'; i.dispatchEvent(new Event('change')); })()`);
    await click('createRoomBtn');
    await waitFor(async () => (await txt('ddzToast')).includes('https://'), 'bad arena toast', 3000);
    ok(true, '非法服务地址被拦下: ' + (await txt('ddzToast')));
    await cdp.eval(`(() => { const i = document.getElementById('arenaUrl'); i.value = 'http://127.0.0.1:59999'; i.dispatchEvent(new Event('change')); })()`);
    await click('createRoomBtn');
    await waitFor(async () => (await txt('joinMsg')).includes('开房失败'), 'create room fail', 8000);
    ok((await txt('joinMsg')).includes('连不上房间服务'), '连不上服务器时有可读提示: ' + (await txt('joinMsg')));
    ok((await cdp.eval(`document.getElementById('createRoomBtn').disabled`)) === false, '开房失败后按钮恢复可用');
    await cdp.eval(`(() => { const i = document.getElementById('joinCodeInput'); i.value = 'ab'; i.dispatchEvent(new Event('input')); })()`);
    await click('joinRoomBtn');
    await waitFor(async () => (await txt('joinMsg')).includes('六位'), 'short code message', 3000);
    ok(true, '太短的房间码有提示: ' + (await txt('joinMsg')));
    await click('tabAi');
    await waitFor(async () => (await cdp.eval(`document.getElementById('aiPanel').hidden`)) === false, 'back to ai panel', 3000);
    ok(true, '切回单机面板正常');

    console.log('\n— 手机视口 390×844 —');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await cdp.send('Page.navigate', { url: URL });
    await waitFor(async () => (await cdp.eval('document.readyState')) === 'complete', 'mobile load');
    await waitFor(async () => (await cdp.eval(`document.querySelectorAll('#hand .ddz-hand-card').length`)) >= 17, 'mobile deal', 15000);
    const m = await cdp.eval(`(() => {
      const r = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; };
      return { iw: innerWidth, sw: document.documentElement.scrollWidth, table: r('#table'), tabs: r('.ddz-tabs'), tab: r('#tabOnline'), actionbar: r('#actionBar'), hand: r('#hand'), handN: document.querySelectorAll('#hand .ddz-hand-card').length };
    })()`);
    ok(m.iw === 390, '视口宽度为 390: ' + m.iw);
    ok(m.sw <= m.iw + 1, `手机没有整页横向溢出（scrollWidth ${m.sw}）`);
    ok(m.table && m.table.l >= 0 && m.table.r <= 390, '牌桌完整落在屏幕内: ' + JSON.stringify(m.table));
    ok(m.tabs && m.tabs.r <= 390, '两个模式标签都在屏幕内');
    ok(m.hand && m.hand.r <= 390 && m.hand.w >= 320, '手牌区不超出屏幕: ' + JSON.stringify(m.hand));
    ok(m.handN === 17 || m.handN === 20, '手机手牌数量正常: ' + m.handN);
    await cdp.eval(`document.querySelector('.ddz').scrollIntoView({ block: 'start' })`);
    await sleep(300);
    await shot('doudizhu-mobile-390.png', null);

    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 2, mobile: true });
    await sleep(400);
    const sw360 = await cdp.eval(`[innerWidth, document.documentElement.scrollWidth, Math.round(document.getElementById('table').getBoundingClientRect().width)]`);
    ok(sw360[1] <= sw360[0] + 1, `360px 宽也无整页横向溢出（scrollWidth ${sw360[1]}，牌桌 ${sw360[2]}px）`);
    await shot('doudizhu-mobile-360.png', null);

    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await cdp.eval(`document.documentElement.setAttribute('data-theme', 'dark')`);
    await cdp.eval(`document.querySelector('.ddz').scrollIntoView({ block: 'start' })`);
    await sleep(350);
    await shot('doudizhu-desktop-dark.png', null);

    console.log('\n— 控制台 —');
    const realLogs = logs.filter((s) => !/favicon/i.test(s));
    ok(errors.length === 0, '无 JS 异常' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
    if (realLogs.length) console.log('    console errors:', realLogs.slice(0, 6));

    const rulesRes = await fetch(`${BASE}/games/doudizhu/rules/`);
    const rulesHtml = await rulesRes.text();
    ok(rulesRes.status === 200 && rulesHtml.includes('斗地主的规则') && rulesHtml.includes('抢地主') && rulesHtml.includes('四带两对'), '规则页可打开并包含内容');
    const hall = await (await fetch(`${BASE}/games/`)).text();
    ok(hall.includes('/games/doudizhu/') && hall.includes('斗地主'), '游戏厅列出斗地主入口');

    console.log(`\n斗地主 UI 自检：${pass} 通过，${fail} 失败`);
    cdp.close();
    cdp = null;
  } finally {
    try { cdp?.close(); } catch {}
    try { edge.kill(); } catch {}
    await Promise.race([
      new Promise((r) => edge.once('exit', r)),
      sleep(1200),
    ]);
    try { process.kill(edge.pid, 'SIGKILL'); } catch {}
    await sleep(300);
    for (let i = 0; i < 5; i++) {
      try {
        fs.rmSync(PROFILE, { recursive: true, force: true });
        break;
      } catch {
        await sleep(300);
      }
    }
  }
  return fail;
}

main().then(
  (failed) => process.exit(failed ? 1 : 0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
