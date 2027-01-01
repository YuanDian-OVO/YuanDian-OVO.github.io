/**
 * 象棋页面 UI 自检（headless Edge + CDP）。
 * 运行前先起静态站：node tools/serve.js 5180
 * 运行：node tools/xiangqi-ui-check.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const DEBUG_PORT = Number(process.env.XQ_DEBUG_PORT || 5393);
const PROFILE = path.join(ROOT, '.tmp-xiangqi-profile-' + Date.now());
const BASE = 'http://127.0.0.1:5180';
const URL = `${BASE}/games/xiangqi/`;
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

  const sqSel = (x, y) => `.xq-sq[data-x="${x}"][data-y="${y}"]`;
  const clickSq = async (x, y) => {
    await cdp.eval(`document.querySelector('${sqSel(x, y)}').click()`);
    await sleep(90);
  };
  const txt = (id) => cdp.eval(`(document.getElementById('${id}')?.textContent || '').trim()`);
  const moveCount = () => cdp.eval(`document.querySelectorAll('.xq-move-btn').length`);
  const pieceCount = () => cdp.eval(`document.querySelectorAll('.xq-piece').length`);
  const legalTargets = () => cdp.eval(`[...document.querySelectorAll('.xq-sq.is-to, .xq-sq.is-cap')].map((b) => b.dataset.x + ',' + b.dataset.y)`);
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
  await sleep(700);

  console.log('\n— 页面结构 —');
  ok((await cdp.eval(`document.querySelectorAll('.xq-sq').length`)) === 90, '棋盘有 90 个落点按钮');
  ok((await pieceCount()) === 32, '开局摆好 32 枚棋子');
  ok((await cdp.eval(`getComputedStyle(document.getElementById('aiPanel')).display !== 'none'`)) === true, '默认显示人机面板');
  ok((await txt('turnLine')).includes('轮到你'), '轮到你走: ' + (await txt('turnLine')));
  ok((await txt('roleRed')) === '你' && (await txt('roleBlack')).includes('电脑'), '红方是你，黑方是电脑');
  ok((await cdp.eval(`document.querySelector('#levelSeg button[aria-pressed="true"]').dataset.level`)) === 'medium', '默认进阶难度');
  ok(parseFloat(await cdp.eval(`getComputedStyle(document.getElementById('board')).width`)) > 400, '桌面棋盘宽度够大');

  console.log('\n— 选子与走子（入门 AI）—');
  await cdp.eval(`document.querySelector('#levelSeg button[data-level="easy"]').click()`);
  await sleep(150);
  ok((await txt('xqToast')).includes('入门'), '切难度有提示: ' + (await txt('xqToast')));
  await clickSq(1, 7);
  ok((await cdp.eval(`document.querySelectorAll('.xq-sq.is-sel').length`)) === 1, '选中红炮');
  ok((await cdp.eval(`document.querySelectorAll('.xq-sq.is-to').length`)) === 11, '红炮显示 11 个空位落点');
  ok((await cdp.eval(`document.querySelectorAll('.xq-sq.is-cap').length`)) === 1, '开局红炮可以隔子打黑马（1 个吃子点）');
  await shot('xiangqi-desktop-hint.png', '.xq');
  await clickSq(1, 4);
  ok((await pieceCount()) === 32, '红炮进三后仍 32 枚子');
  ok((await cdp.eval(`document.querySelector('${sqSel(1, 4)} .xq-piece')?.textContent`)) === '炮', '棋子已到新位置');
  const firstNotation = await cdp.eval(`document.querySelector('.xq-move-btn[data-ply="1"]')?.textContent`);
  ok(firstNotation === '炮八进三', '中式记谱写对了: ' + firstNotation);
  ok((await cdp.eval(`document.querySelectorAll('.xq-move-btn.is-now').length`)) === 1, '当前着法高亮');
  await waitFor(async () => (await moveCount()) >= 2 && (await txt('turnLine')).includes('轮到你'), 'AI reply', 20000);
  ok((await moveCount()) === 2, '电脑回了一步（共 2 手）');
  ok((await pieceCount()) === 32 || (await pieceCount()) === 31, '电脑走完棋子数正常: ' + (await pieceCount()));
  ok((await cdp.eval(`document.querySelectorAll('.xq-sq.is-last').length`)) === 2, '最后一步的两个点被标出');
  ok((await cdp.eval(`document.getElementById('aiUndo').disabled`)) === false, '走子后可以悔棋');
  await cdp.eval(`document.getElementById('aiUndo').click()`);
  await sleep(200);
  ok((await moveCount()) === 0 && (await pieceCount()) === 32, '悔棋一次撤掉人机各一手');
  ok((await txt('turnLine')).includes('轮到你'), '悔棋后又轮到你');
  ok((await cdp.eval(`document.getElementById('aiUndo').disabled`)) === true, '空棋盘时悔棋按钮禁用');

  console.log('\n— 换边执黑（电脑先走）—');
  await cdp.eval(`document.querySelector('#sideSeg button[data-side="black"]').click()`);
  await sleep(200);
  ok((await txt('roleRed')).includes('电脑') && (await txt('roleBlack')) === '你', '执黑后电脑执红');
  ok((await txt('aiBadge')).includes('你执黑'), '徽标跟着变: ' + (await txt('aiBadge')));
  const flip = await cdp.eval(`(() => { const b = document.querySelector('${sqSel(0, 9)}'); return [b.style.gridRow, b.style.gridColumn]; })()`);
  ok(flip[0] === '1' && flip[1] === '9', '棋盘翻转，(0,9) 这个角到了右上: ' + flip.join('/'));
  await waitFor(async () => (await moveCount()) >= 1 && (await txt('turnLine')).includes('轮到你'), 'AI opens as red', 20000);
  ok((await moveCount()) === 1, '电脑先手走了一步');
  const lastAiMove = await cdp.eval(`document.querySelector('.xq-move-btn[data-ply="1"]').textContent`);
  ok(/^[车马相仕帅炮兵]/.test(lastAiMove), '电脑的着法用红方中文记谱: ' + lastAiMove);
  await clickSq(1, 2);
  const tg = await legalTargets();
  ok(tg.length >= 1, '黑炮可选落点: ' + tg.join(' | '));
  ok(tg.every((s) => /^\d,\d+$/.test(s)), '落点格式正常');
  if (tg.length) {
    const [tx, ty] = tg[0].split(',').map(Number);
    await clickSq(tx, ty);
    await waitFor(async () => (await moveCount()) >= 3 && (await txt('turnLine')).includes('轮到你'), 'AI reply as red', 20000);
    ok((await moveCount()) === 3, '黑方走完，电脑再回一步');
  }

  console.log('\n— 重开确认框 —');
  await cdp.eval(`document.getElementById('aiRestart').click()`);
  await sleep(250);
  ok((await cdp.eval(`document.getElementById('confirmDialog').open`)) === true, '对局中点新开会弹确认框');
  ok((await txt('confirmTitle')).includes('重新开局'), '确认框标题正确');
  await cdp.eval(`document.getElementById('confirmCancelBtn').click()`);
  await sleep(200);
  ok((await cdp.eval(`document.getElementById('confirmDialog').open`)) === false, '取消后关闭');
  ok((await moveCount()) >= 3, '取消不会清掉棋局');
  await cdp.eval(`document.getElementById('aiRestart').click()`);
  await sleep(250);
  await cdp.eval(`document.getElementById('confirmOkBtn').click()`);
  await sleep(350);
  ok((await cdp.eval(`document.getElementById('confirmDialog').open`)) === false, '确认后关闭');
  ok((await moveCount()) <= 1, '确认后棋盘重置（电脑可能已经先走一手）');
  await cdp.eval(`document.querySelector('#sideSeg button[data-side="red"]').click()`);
  await sleep(300);
  if (await cdp.eval(`document.getElementById('confirmDialog').open`)) {
    await cdp.eval(`document.getElementById('confirmOkBtn').click()`);
    await sleep(350);
  }
  ok((await txt('roleRed')) === '你' && (await txt('roleBlack')).includes('电脑'), '换回执红');
  ok((await cdp.eval(`document.querySelector('${sqSel(0, 9)}').style.gridRow`)) === '10', '棋盘翻回红方在下方');
  ok((await txt('turnLine')).includes('轮到你'), '执红先走');

  console.log('\n— 同屏双人 —');
  await cdp.eval(`document.querySelector('.xq-tab[data-mode="local"]').click()`);
  await sleep(300);
  ok((await cdp.eval(`document.getElementById('localPanel').hidden`)) === false && (await cdp.eval(`document.getElementById('aiPanel').hidden`)) === true, '切到同屏面板');
  ok((await txt('roleRed')) === '玩家一' && (await txt('roleBlack')) === '玩家二', '棋钟标签变成玩家一、玩家二');
  ok((await txt('turnLine')).includes('红方先走'), '同屏红方先走');
  await clickSq(4, 6);
  ok((await cdp.eval(`document.querySelectorAll('.xq-sq.is-to').length`)) === 1, '红兵只能前进一步');
  await clickSq(4, 5);
  ok((await moveCount()) === 1 && (await txt('turnLine')).includes('轮到黑方'), '红走完轮到黑方');
  await clickSq(4, 3);
  await clickSq(4, 4);
  ok((await moveCount()) === 2 && (await txt('turnLine')).includes('轮到红方'), '黑方也走了一步');
  const twoMoves = await cdp.eval(`[...document.querySelectorAll('.xq-move-btn')].map((b) => b.textContent)`);
  ok(/^兵.进一$/.test(twoMoves[0]) && /^卒\d+进1$/.test(twoMoves[1]), '红黑记谱样式不同: ' + twoMoves.join(' / '));
  // 趁有两手棋，先试复盘：点第 1 手（不是最后一手）才进复盘
  await cdp.eval(`document.querySelector('.xq-move-btn[data-ply="1"]').click()`);
  await sleep(200);
  ok((await txt('turnLine')) === '复盘中', '点棋谱进入复盘');
  ok((await cdp.eval(`document.getElementById('liveBtn').hidden`)) === false && (await cdp.eval(`document.getElementById('reviewTag').hidden`)) === false, '复盘按钮与标签出现');
  ok((await cdp.eval(`document.querySelectorAll('.xq-move-btn.is-now').length`)) === 1, '复盘时高亮被查看的那手');
  ok((await cdp.eval(`document.querySelectorAll('.xq-sq.is-last').length`)) === 2, '复盘局面标出那手的起落点');
  await clickSq(0, 6);
  ok((await cdp.eval(`document.querySelectorAll('.xq-sq.is-sel').length`)) === 0, '复盘时不能选子');
  ok((await txt('xqToast')).includes('复盘'), '复盘时点棋盘有提示: ' + (await txt('xqToast')));
  await cdp.eval(`document.getElementById('liveBtn').click()`);
  await sleep(200);
  ok((await cdp.eval(`document.getElementById('reviewTag').hidden`)) === true, '回到当前后复盘标签隐藏');
  ok((await txt('turnLine')).includes('轮到红方'), '回到当前后轮到红方');
  ok((await cdp.eval(`document.getElementById('prevBtn').disabled`)) === false && (await cdp.eval(`document.getElementById('nextBtn').disabled`)) === true, '上一步可用、下一步在最新处禁用');
  await cdp.eval(`document.getElementById('prevBtn').click()`);
  await sleep(150);
  ok((await txt('turnLine')) === '复盘中', '上一步进入复盘');
  await cdp.eval(`document.getElementById('nextBtn').click()`);
  await sleep(150);
  ok((await txt('turnLine')).includes('轮到红方'), '下一步回到最新');
  await cdp.eval(`document.getElementById('localUndo').click()`);
  await sleep(200);
  ok((await moveCount()) === 1 && (await txt('turnLine')).includes('轮到黑方'), '同屏悔棋只撤最后一步');
  ok((await cdp.eval(`document.getElementById('liveBtn').hidden`)) === true, '悔棋后留在当前局面');
  ok((await cdp.eval(`document.getElementById('copyMovesBtn').disabled`)) === false && (await cdp.eval(`document.getElementById('exportBtn').disabled`)) === false, '有棋谱时可复制与导出');
  try {
    await cdp.send('Browser.grantPermissions', { origin: BASE, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
    await cdp.send('Page.bringToFront');
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await cdp.eval(`document.getElementById('copyMovesBtn').click()`);
    await sleep(250);
    ok((await txt('xqToast')).includes('复制'), '点复制有成功提示: ' + (await txt('xqToast')));
    const clip = await cdp.eval(`navigator.clipboard.readText()`);
    ok(clip.includes('象棋棋谱') && clip.includes('同屏双人') && clip.includes('1. 兵五进一'), '复制棋谱内容正确');
    console.log('    —— 剪贴板开头：' + clip.split('\n').slice(0, 3).join(' / '));
  } catch (e) {
    console.log('    （剪贴板读取在无头环境不可用，跳过内容断言）', String(e).slice(0, 80));
  }

  console.log('\n— 联机面板（错误路径）—');
  await cdp.eval(`document.querySelector('.xq-tab[data-mode="online"]').click()`);
  await sleep(300);
  ok((await cdp.eval(`document.getElementById('onlineJoin').hidden`)) === false && (await cdp.eval(`document.getElementById('onlineRoom').hidden`)) === true, '联机未进房时显示进房面板');
  ok((await txt('netBadge')) === '未连接', '未连接徽标');
  ok((await cdp.eval(`document.getElementById('arenaUrl').value`)).includes('arena.'), '默认服务地址已填');
  await cdp.eval(`(() => { const i = document.getElementById('arenaUrl'); i.value = 'ftp://bad'; i.dispatchEvent(new Event('change')); })()`);
  await cdp.eval(`document.getElementById('createRoomBtn').click()`);
  await sleep(200);
  ok((await txt('joinMsg')).includes('https://'), '非法服务地址被拦下: ' + (await txt('joinMsg')));
  await cdp.eval(`(() => { const i = document.getElementById('arenaUrl'); i.value = 'http://127.0.0.1:59999'; i.dispatchEvent(new Event('change')); })()`);
  await cdp.eval(`document.getElementById('createRoomBtn').click()`);
  await waitFor(async () => (await txt('joinMsg')).includes('开房失败'), 'create fail message', 8000);
  ok((await txt('joinMsg')).includes('连不上房间服务'), '连不上服务器时有可读的错误: ' + (await txt('joinMsg')));
  ok((await cdp.eval(`document.getElementById('createRoomBtn').disabled`)) === false, '失败后可以重试开房');
  await cdp.eval(`(() => { const i = document.getElementById('joinCodeInput'); i.value = 'ab'; i.dispatchEvent(new Event('input')); })()`);
  ok((await cdp.eval(`document.getElementById('joinCodeInput').value`)) === 'AB', '房间码自动转大写');
  await cdp.eval(`document.getElementById('joinRoomBtn').click()`);
  await sleep(200);
  ok((await txt('joinMsg')).includes('六位'), '太短的房间码有提示: ' + (await txt('joinMsg')));
  await cdp.eval(`document.querySelector('.xq-tab[data-mode="ai"]').click()`);
  await sleep(300);
  ok((await txt('turnLine')).includes('轮到你'), '切回人机正常');

  console.log('\n— 手机视口 390×844 —');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await cdp.send('Page.navigate', { url: URL });
  await waitFor(async () => (await cdp.eval('document.readyState')) === 'complete', 'mobile load');
  await sleep(800);
  const m = await cdp.eval(`(() => {
    const r = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; };
    return { iw: innerWidth, sw: document.documentElement.scrollWidth, board: r('#board'), tabs: r('.xq-tabs'), lastTab: r('.xq-tab[data-mode="local"]'), clock: r('#clockBlack'), controls: r('.xq-controls') };
  })()`);
  ok(m.iw === 390, '视口宽度为 390: ' + m.iw);
  ok(m.sw <= m.iw + 1, `手机没有整页横向溢出（scrollWidth ${m.sw}）`);
  ok(m.board && m.board.l >= 0 && m.board.r <= 390 && m.board.w >= 320, `棋盘完整落在屏幕内且够大: ${JSON.stringify(m.board)}`);
  ok(m.lastTab && m.lastTab.r <= 390, '三个模式标签都在屏幕内');
  ok(m.controls && m.controls.r <= 390, '控制面板不超出屏幕');
  ok((await cdp.eval(`document.querySelectorAll('.xq-piece').length`)) === 32, '手机首次渲染棋盘正常');
  const tapSize = await cdp.eval(`(() => { const b = document.querySelector('${sqSel(3, 6)}').getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; })()`);
  ok(tapSize[0] >= 36 && tapSize[1] >= 36, '手机落点触控区够大: ' + tapSize.join('×'));
  await cdp.eval(`document.querySelector('.xq').scrollIntoView({ block: 'start' })`);
  await sleep(250);
  await clickSq(1, 7);
  await cdp.eval(`scrollBy(0, -40)`);
  await sleep(250);
  await shot('xiangqi-mobile-hint.png', null);
  ok((await cdp.eval(`document.querySelectorAll('.xq-sq.is-to').length`)) === 11, '手机上选子、标落点正常');
  // 窄 360px 再检查一次
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 2, mobile: true });
  await sleep(300);
  const sw360 = await cdp.eval(`[innerWidth, document.documentElement.scrollWidth, Math.round(document.getElementById('board').getBoundingClientRect().width)]`);
  ok(sw360[1] <= sw360[0] + 1, `360px 宽也无整页横向溢出（scrollWidth ${sw360[1]}，棋盘 ${sw360[2]}px）`);
  await shot('xiangqi-mobile-360.png', null);

  // 深色主题看一眼
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await cdp.eval(`document.documentElement.setAttribute('data-theme', 'dark')`);
  await cdp.eval(`document.querySelector('.xq').scrollIntoView({ block: 'start' })`);
  await sleep(350);
  await shot('xiangqi-desktop-dark.png', null);

  console.log('\n— 控制台 —');
  const realErrors = errors;
  const realLogs = logs.filter((s) => !/favicon/i.test(s));
  ok(realErrors.length === 0, '无 JS 异常' + (realErrors.length ? ': ' + realErrors.slice(0, 3).join(' | ') : ''));
  if (realLogs.length) console.log('    console errors:', realLogs.slice(0, 6));

  // 规则页与游戏列表
  const rules = await fetch(`${BASE}/games/xiangqi/rules/`);
  const rulesHtml = await rules.text();
  ok(rules.status === 200 && rulesHtml.includes('象棋的规则') && rulesHtml.includes('困毙'), '规则页可打开并包含内容');
  const hall = await (await fetch(`${BASE}/games/`)).text();
  ok(hall.includes('/games/xiangqi/') && hall.includes('象棋'), '游戏厅列出象棋入口');

  console.log(`\n象棋 UI 自检：${pass} 通过，${fail} 失败`);
  cdp.close();
  cdp = null;
  } finally {
    // 一定等浏览器真的退出，否则下次启动会复用旧实例、卡在旧 profile 上。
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
