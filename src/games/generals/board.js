/**
 * 将军棋 · 经典房间棋盘绘制
 *
 * Host 只发送裁剪后的 view；Canvas 只负责把这份协议绘出来，并把指针坐标
 * 换回格子索引。布局、颜色和标记沿用 .tooling/generals-reference 的规则。
 */
import { TILE } from './engine.js';

const FONT_STACK = '"Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif';
const CELL_GAP = 1;
const BOARD_PAD = 4;
const OWNED_CELL_STROKE = 'rgba(255,255,255,0.13)';

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function parseHex(hex) {
  const raw = String(hex || '#6f96ff').replace('#', '');
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  const n = Number.parseInt(full, 16);
  if (!Number.isFinite(n)) return [111, 150, 255];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(hex, alpha) {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

function isLightTheme(canvas) {
  const root = canvas.closest?.('.ga');
  return Boolean(
    root?.classList.contains('classic-light')
      || root?.dataset?.theme === 'light'
      || document.body?.classList.contains('light')
      || document.documentElement?.dataset?.theme === 'light',
  );
}

function paletteFor(canvas) {
  const light = isLightTheme(canvas);
  const root = canvas.closest?.('.ga') || document.documentElement;
  const computed = getComputedStyle(root);
  const variable = (name, fallback) => computed.getPropertyValue(name).trim() || fallback;
  const fallback = light
    ? {
      plain: '#c8ccd6', plainText: '#4a4f5e', city: '#9ea2ac', cityText: '#1a1a1a',
      fog: '#7a7e88', board: '#9a9dac', mountain: '#7a7d88', stripe: 'rgba(0,0,0,.32)',
      dimMountain: '#5a5d68', dimStripe: 'rgba(0,0,0,.4)',
    }
    : {
      plain: '#3a3a44', plainText: '#a0a0b0', city: '#5a5f6a', cityText: '#e6eaf2',
      fog: '#0a0a0a', board: '#0a0a0a', mountain: '#2a2a38', stripe: 'rgba(215,215,245,.6)',
      dimMountain: '#15151f', dimStripe: 'rgba(150,150,170,.5)',
    };
  return {
    plain: variable('--plain-bg', fallback.plain),
    plainText: variable('--plain-text', fallback.plainText),
    city: variable('--city-bg', fallback.city),
    cityText: variable('--city-text', fallback.cityText),
    fog: variable('--fog-bg', fallback.fog),
    board: variable('--board-bg', fallback.board),
    mountain: variable('--mountain-bg', fallback.mountain),
    stripe: variable('--mountain-stripe', fallback.stripe),
    dimMountain: variable('--dim-mountain-bg', fallback.dimMountain),
    dimStripe: variable('--dim-mountain-stripe', fallback.dimStripe),
  };
}

function stripeTile(ctx, x, y, w, h, radius, fill, stripe) {
  roundRect(ctx, x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.save();
  roundRect(ctx, x, y, w, h, radius);
  ctx.clip();
  ctx.strokeStyle = stripe;
  ctx.lineWidth = Math.max(1, Math.min(2, w * 0.055));
  for (let p = x - h; p < x + w + h; p += Math.max(6, w * 0.34)) {
    ctx.beginPath();
    ctx.moveTo(p, y + h);
    ctx.lineTo(p + h, y);
    ctx.stroke();
  }
  ctx.restore();
  roundRect(ctx, x, y, w, h, radius);
  ctx.strokeStyle = 'rgba(0,0,0,.5)';
  ctx.lineWidth = 0.7;
  ctx.stroke();
}

function strokeInset(ctx, x, y, w, h, inset, color, lineWidth, radius = 3) {
  const safeInset = Math.min(inset, Math.max(0, Math.min(w, h) / 2 - 0.5));
  roundRect(ctx, x + safeInset, y + safeInset, w - safeInset * 2, h - safeInset * 2, Math.max(0.5, radius - safeInset));
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function drawCityTag(ctx, x, y, size, color) {
  ctx.save();
  ctx.font = `900 ${size}px ${FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = color;
  ctx.shadowColor = 'rgba(0,0,0,.9)';
  ctx.shadowBlur = Math.max(1, size * 0.12);
  ctx.fillText('◆', x, y);
  ctx.restore();
}

function drawGeneralTag(ctx, x, y, size, color) {
  ctx.save();
  ctx.font = `900 ${size}px ${FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = color;
  ctx.shadowColor = 'rgba(0,0,0,.9)';
  ctx.shadowBlur = Math.max(1, size * 0.12);
  ctx.fillText('★', x, y);
  ctx.restore();
}

function ensurePulseStyle() {
  const styleId = 'generals-board-pulse-style';
  if (document.getElementById(styleId)) return;
  const style = document.createElement('style');
  style.id = styleId;
  style.textContent = `
    @keyframes generalsBoardGeneralPulse {
      0%, 100% { opacity: .72; }
      50% { opacity: 1; }
    }
    .generals-board-general-pulse {
      position: absolute;
      box-sizing: border-box;
      border: 0;
      border-radius: 3px;
      pointer-events: none;
      box-shadow: 0 0 0 2px #fff, 0 0 12px rgba(255,255,255,.84);
      animation: generalsBoardGeneralPulse 1.6s ease-in-out infinite;
    }
    @media (prefers-reduced-motion: reduce) {
      .generals-board-general-pulse { animation: none; opacity: .82; }
    }
  `;
  (document.head || document.documentElement).appendChild(style);
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{onPick:(index:number, event:MouseEvent)=>void}} options
 */
export function createBoard(canvas, { onPick }) {
  let view = null;
  let selected = null;
  let cursor = null;
  let metrics = null;
  let raf = 0;
  let lastKey = '';
  let zoom = 1;
  let palette = null;
  let paletteSignature = '';
  let layoutKey = '';
  let emptyLayoutKey = '';
  let pulseLayer = null;
  const pulseNodes = new Map();
  let pulseGeneralKey = '';
  let pulseLayoutKey = '';
  let pulseVisible = false;
  let pulsePosition = { left: 0, top: 0 };
  // 地块底色、归属描边和城徽只在领土变化时改变；兵数每拍都在变。
  // 把静态层缓存到离屏画布，逐拍只重画数字和交互层，避免每拍重走
  // 整张棋盘的所有 fill / stroke / 贴图路径。
  let baseCanvas = null;
  let baseKey = '';
  let baseGenerals = [];

  function themeSignature() {
    const root = canvas.closest?.('.ga');
    return [
      root?.className || '', root?.dataset?.theme || '',
      document.body?.className || '', document.documentElement?.dataset?.theme || '',
    ].join('|');
  }

  function currentPalette() {
    const signature = themeSignature();
    if (!palette || paletteSignature !== signature) {
      palette = paletteFor(canvas);
      paletteSignature = signature;
    }
    return palette;
  }

  function getPulseLayer() {
    if (pulseLayer) return pulseLayer;
    const parent = canvas.parentElement;
    if (!parent) return null;
    ensurePulseStyle();
    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
    pulseLayer = document.createElement('div');
    pulseLayer.className = 'generals-board-pulse-layer';
    pulseLayer.setAttribute('aria-hidden', 'true');
    pulseLayer.style.position = 'absolute';
    pulseLayer.style.pointerEvents = 'none';
    pulseLayer.style.zIndex = '2';
    parent.appendChild(pulseLayer);
    return pulseLayer;
  }

  function syncPulseOverlay(generalIndices = []) {
    const layer = getPulseLayer();
    if (!layer) return;
    if (!view || !metrics || !Array.isArray(view.grid) || !view.grid.length
      || view.phase === 'waiting' || view.phase === 'ended') {
      layer.hidden = true;
      for (const node of pulseNodes.values()) node.hidden = true;
      pulseVisible = false;
      pulseGeneralKey = '';
      return;
    }
    const generalKey = generalIndices.join(',');
    const nextLayoutKey = `${metrics.width}x${metrics.height}@${pulsePosition.left},${pulsePosition.top}`;
    const layoutChanged = pulseLayoutKey !== nextLayoutKey;
    const generalSetChanged = pulseGeneralKey !== generalKey;
    if (pulseVisible && !layoutChanged && !generalSetChanged) return;
    layer.hidden = false;
    pulseVisible = true;
    if (layoutChanged) {
      layer.style.left = `${pulsePosition.left}px`;
      layer.style.top = `${pulsePosition.top}px`;
      layer.style.width = `${metrics.width}px`;
      layer.style.height = `${metrics.height}px`;
      pulseLayoutKey = nextLayoutKey;
    }
    if (generalSetChanged) pulseGeneralKey = generalKey;
    const visible = generalSetChanged ? new Set(generalIndices) : null;
    for (const index of generalIndices) {
      const m = tileMetrics(index);
      if (!m) continue;
      let node = pulseNodes.get(index);
      if (!node) {
        node = document.createElement('div');
        node.className = 'generals-board-general-pulse';
        node.setAttribute('aria-hidden', 'true');
        layer.appendChild(node);
        pulseNodes.set(index, node);
      }
      node.hidden = false;
      node.style.left = `${m.x}px`;
      node.style.top = `${m.y}px`;
      node.style.width = `${m.w}px`;
      node.style.height = `${m.h}px`;
    }
    if (visible) {
      for (const [index, node] of pulseNodes) {
        if (!visible.has(index)) node.hidden = true;
      }
    }
  }

  function queueDraw() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      draw();
    });
  }

  function tileMetrics(index) {
    if (!metrics || index < 0 || index >= metrics.w * metrics.h) return null;
    const col = index % metrics.w;
    const row = Math.floor(index / metrics.w);
    const step = metrics.cell + metrics.gap;
    return {
      x: metrics.pad + col * step,
      y: metrics.pad + row * step,
      w: metrics.cell,
      h: metrics.cell,
      col,
      row,
    };
  }

  function indexAt(clientX, clientY) {
    if (!view || !metrics || !view.w || !view.h) return -1;
    const rect = canvas.getBoundingClientRect();
    const px = clientX - rect.left - metrics.pad;
    const py = clientY - rect.top - metrics.pad;
    const step = metrics.cell + metrics.gap;
    const col = Math.floor(px / step);
    const row = Math.floor(py / step);
    if (col < 0 || row < 0 || col >= view.w || row >= view.h) return -1;
    const withinX = px - col * step;
    const withinY = py - row * step;
    if (withinX > metrics.cell || withinY > metrics.cell) return -1;
    return row * view.w + col;
  }

  canvas.addEventListener('click', (event) => {
    if (!view) return;
    const index = indexAt(event.clientX, event.clientY);
    if (index >= 0) onPick(index, event);
  });
  window.addEventListener('resize', () => {
    lastKey = '';
    palette = null;
    paletteSignature = '';
    layoutKey = '';
    emptyLayoutKey = '';
    baseKey = '';
    queueDraw();
  });

  /** 更新棋盘快照；重复快照只保留一次 rAF 绘制。 */
  function setState(nextView, nextSelected, nextCursor) {
    const prevKey = lastKey;
    view = nextView && nextView.w > 0 && nextView.h > 0 ? nextView : null;
    selected = Number.isInteger(nextSelected) ? nextSelected : null;
    cursor = Number.isInteger(nextCursor) ? nextCursor : null;
    if (view) {
      emptyLayoutKey = '';
      const markKey = Array.isArray(view.marks)
        ? view.marks.map((m) => `${m.cell}:${m.color}`).join(',') : '';
      const queueKey = Array.isArray(view.me?.queue)
        ? view.me.queue.map((op) => `${op?.from ?? -1}>${op?.to ?? -1}`).join(',') : '';
      lastKey = `${view.round}|${view.tick}|${view.phase}|${view.w}|${view.h}|${selected}|${cursor}|${markKey}|${queueKey}`;
      if (lastKey === prevKey) return;
    } else {
      lastKey = '';
    }
    queueDraw();
  }

  function refresh() {
    lastKey = '';
    palette = null;
    paletteSignature = '';
    layoutKey = '';
    baseKey = '';
    queueDraw();
  }

  /** zoom=1 按原版 fit；放大后滚动容器负责滚动和平移。 */
  function setZoom(next) {
    const value = Number(next);
    if (!Number.isFinite(value)) return;
    zoom = Math.max(0.5, Math.min(4, value));
    lastKey = '';
    layoutKey = '';
    queueDraw();
  }

  /** 把目标格滚到滚动容器中央。坐标直接取当前布局，和命中测试保持一致。 */
  function revealCell(index, smooth = false) {
    if (!view || !Number.isInteger(index) || index < 0 || index >= view.w * view.h) return;
    const scroller = canvas.parentElement;
    if (!scroller) return;
    requestAnimationFrame(() => {
      if (!metrics || metrics.w !== view.w || metrics.h !== view.h) layout(view.w, view.h);
      const m = tileMetrics(index);
      if (!m) return;
      const cr = canvas.getBoundingClientRect();
      const sr = scroller.getBoundingClientRect();
      const left = scroller.scrollLeft + cr.left - sr.left + m.x + m.w / 2;
      const top = scroller.scrollTop + cr.top - sr.top + m.y + m.h / 2;
      scroller.scrollTo({
        left: Math.max(0, left - scroller.clientWidth / 2),
        top: Math.max(0, top - scroller.clientHeight / 2),
        behavior: smooth ? 'smooth' : 'auto',
      });
    });
  }

  /** 返回格子中心的 viewport 坐标，供 E2E/辅助操作读取，不改变状态。 */
  function getCellClientPoint(index) {
    if (!view || !metrics || !Number.isInteger(index)) return null;
    const m = tileMetrics(index);
    if (!m) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: rect.left + m.x + m.w / 2,
      y: rect.top + m.y + m.h / 2,
      left: rect.left + m.x,
      top: rect.top + m.y,
      width: m.w,
      height: m.h,
    };
  }

  function layout(w, h) {
    const scroller = canvas.parentElement;
    const viewportW = Math.max(0, scroller?.clientWidth || canvas.clientWidth || 0);
    const viewportH = Math.max(0, scroller?.clientHeight || (window.innerHeight || 800) - 150);
    const availW = Math.max(0, viewportW - 16);
    const availH = Math.max(320, viewportH - 16);
    if (availW < 2) return null;
    // board-viewport is a centered flex box with 8px padding and a 1px border;
    // client dimensions already include the padding, so these offsets match the
    // canvas position without reading offsetLeft/offsetTop after style writes.
    const nextLayoutKey = `${w}x${h}@${zoom}|${availW}x${availH}|${viewportW}x${viewportH}`;
    if (metrics && layoutKey === nextLayoutKey) return metrics;
    // Fit against the viewport content box so its own padding cannot create
    // scrollbars at 100% or hide the leading edge when zoomed.
    const fitW = Math.floor((availW - 2 * BOARD_PAD - (w - 1) * CELL_GAP) / w);
    const fitH = Math.floor((availH - 2 * BOARD_PAD - (h - 1) * CELL_GAP) / h);
    const fit = Math.max(4, Math.min(fitW, fitH));
    const cell = Math.max(4, Math.min(200, Math.round(fit * zoom)));
    const width = 2 * BOARD_PAD + w * cell + (w - 1) * CELL_GAP;
    const height = 2 * BOARD_PAD + h * cell + (h - 1) * CELL_GAP;
    const widthStyle = `${width}px`;
    const heightStyle = `${height}px`;
    const marginStyle = 'auto';
    if (canvas.style.width !== widthStyle) canvas.style.width = widthStyle;
    if (canvas.style.height !== heightStyle) canvas.style.height = heightStyle;
    if (canvas.style.aspectRatio !== `${width} / ${height}`) canvas.style.aspectRatio = `${width} / ${height}`;
    if (canvas.style.borderRadius !== '8px') canvas.style.borderRadius = '8px';
    if (canvas.style.margin !== marginStyle) canvas.style.margin = marginStyle;
    metrics = { pad: BOARD_PAD, gap: CELL_GAP, cell, w, h, width, height };
    emptyLayoutKey = '';
    layoutKey = nextLayoutKey;
    pulsePosition = {
      left: 8 + Math.max(0, (viewportW - 16 - width) / 2),
      top: 8 + Math.max(0, (viewportH - 16 - height) / 2),
    };
    return { width, height };
  }

  function drawNumber(ctx, text, x, y, size) {
    ctx.fillStyle = '#fff';
    ctx.shadowBlur = 1.1;
    ctx.font = `700 ${size}px ${FONT_STACK}`;
    ctx.fillText(text, x, y);
    ctx.shadowBlur = 0;
  }

  function draw() {
    const p = currentPalette();
    if (!view) {
      const width = Math.max(2, canvas.parentElement?.clientWidth || canvas.clientWidth || 2);
      const height = Math.max(140, width / 1.875);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const nextEmptyLayoutKey = `${width}x${height}@${dpr}`;
      if (emptyLayoutKey !== nextEmptyLayoutKey) {
        canvas.style.width = '100%';
        canvas.style.height = `${height}px`;
        canvas.style.aspectRatio = '1.875';
        canvas.style.borderRadius = '8px';
        canvas.style.margin = '0';
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        emptyLayoutKey = nextEmptyLayoutKey;
      }
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = p.board;
      ctx.fillRect(0, 0, width, height);
      metrics = null;
      syncPulseOverlay();
      return;
    }

    const layoutSize = layout(view.w, view.h);
    if (!layoutSize) return;
    const { width: cssW, height: cssH } = layoutSize;
    const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.max(0.5, 4096 / Math.max(cssW, cssH)));
    const pixelW = Math.max(1, Math.round(cssW * dpr));
    const pixelH = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }
    const players = Array.isArray(view.players) ? view.players : [];
    const me = view.me || null;
    const queue = Array.isArray(me?.queue) ? me.queue : [];
    const canAct = Boolean(me?.canAct);
    const selectedValid = canAct && selected != null && selected >= 0 && selected < view.grid.length;
    const selectedTile = selectedValid ? view.grid[selected] : null;
    const selectedIsPassable = Array.isArray(selectedTile);
    const neighbors = [];
    if (selectedValid && selectedIsPassable) {
      const col = selected % view.w;
      const row = Math.floor(selected / view.w);
      if (col > 0) neighbors.push(selected - 1);
      if (col < view.w - 1) neighbors.push(selected + 1);
      if (row > 0) neighbors.push(selected - view.w);
      if (row < view.h - 1) neighbors.push(selected + view.w);
    }

    const gridLength = Math.min(view.grid.length, view.w * view.h);
    const step = metrics.cell + metrics.gap;
    // 只把地形/归属编码进缓存键；兵数和队列每拍变化，但不需要重画静态层。
    let terrainKey = '';
    for (let index = 0; index < gridLength; index++) {
      const tile = view.grid[index];
      terrainKey += Array.isArray(tile) ? `${tile[0]},${tile[2]};` : `${tile};`;
    }
    const nextBaseKey = [
      view.round, view.w, view.h, pixelW, pixelH,
      players.map((player) => player?.color?.hex || '').join(','),
      Object.values(p).join('|'), terrainKey,
    ].join('~');
    if (!baseCanvas) baseCanvas = document.createElement('canvas');
    if (baseKey !== nextBaseKey) {
      baseKey = nextBaseKey;
      if (baseCanvas.width !== pixelW) baseCanvas.width = pixelW;
      if (baseCanvas.height !== pixelH) baseCanvas.height = pixelH;
      const bctx = baseCanvas.getContext('2d');
      bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      bctx.clearRect(0, 0, cssW, cssH);
      bctx.fillStyle = p.board;
      bctx.fillRect(0, 0, cssW, cssH);
      baseGenerals = [];
      for (let index = 0; index < gridLength; index++) {
        const col = index % view.w;
        const row = Math.floor(index / view.w);
        const tx = metrics.pad + col * step;
        const ty = metrics.pad + row * step;
        const tw = metrics.cell;
        const th = metrics.cell;
        const radius = Math.min(3, tw * 0.12);
        const tile = view.grid[index];
        if (!Array.isArray(tile)) {
          if (Number(tile) === TILE.MOUNTAIN) {
            stripeTile(bctx, tx, ty, tw, th, radius, p.mountain, p.stripe);
          } else if (Number(tile) === TILE.SILHOUETTE) {
            stripeTile(bctx, tx, ty, tw, th, radius, p.dimMountain, p.dimStripe);
          } else {
            roundRect(bctx, tx, ty, tw, th, radius);
            bctx.fillStyle = p.fog;
            bctx.fill();
            bctx.strokeStyle = 'rgba(60,60,90,.35)';
            bctx.lineWidth = 0.7;
            bctx.stroke();
          }
          continue;
        }

        const type = Number(tile[0]);
        const ownerIdx = tile[2];
        const owner = Number.isInteger(ownerIdx) && ownerIdx >= 0 ? players[ownerIdx] : null;
        const ownerHex = owner?.color?.hex || '';
        const isCity = type === TILE.CITY;
        const isGeneral = type === TILE.GENERAL;
        if (isGeneral) baseGenerals.push(index);
        roundRect(bctx, tx, ty, tw, th, radius);
        bctx.fillStyle = ownerHex || (isCity || isGeneral ? p.city : p.plain);
        bctx.fill();

        if (owner && isCity) {
          strokeInset(bctx, tx, ty, tw, th, Math.max(1, tw * 0.055), '#fff5d0', Math.max(1.2, tw * 0.07), radius);
          strokeInset(bctx, tx, ty, tw, th, Math.max(2.8, tw * 0.12), 'rgba(0,0,0,.38)', Math.max(0.7, tw * 0.035), radius);
        } else if (owner && isGeneral) {
          strokeInset(bctx, tx, ty, tw, th, Math.max(0.9, tw * 0.045), '#fff', Math.max(1.1, tw * 0.07), radius);
          strokeInset(bctx, tx, ty, tw, th, Math.max(2.7, tw * 0.13), 'rgba(0,0,0,.42)', Math.max(0.8, tw * 0.04), radius);
          strokeInset(bctx, tx, ty, tw, th, Math.max(4.1, tw * 0.18), '#fff', Math.max(0.7, tw * 0.04), radius);
        } else {
          bctx.strokeStyle = owner ? OWNED_CELL_STROKE : 'rgba(255,255,255,.12)';
          bctx.lineWidth = 0.65;
          bctx.stroke();
        }

        if (isGeneral) {
          drawGeneralTag(bctx, tx + Math.max(1.5, tw * 0.07), ty + Math.max(1, tw * 0.045), tw * 0.38, '#fff');
        } else if (isCity) {
          drawCityTag(bctx, tx + Math.max(1.5, tw * 0.07), ty + Math.max(1, tw * 0.045), tw * 0.34, '#fff');
        }
      }
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.drawImage(baseCanvas, 0, 0, cssW, cssH);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    ctx.shadowColor = 'rgba(0,0,0,.9)';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0.5;

    for (let index = 0; index < gridLength; index++) {
      const tile = view.grid[index];
      if (!Array.isArray(tile)) continue;
      const army = Number(tile[1]) || 0;
      if (army <= 0) continue;
      const col = index % view.w;
      const row = Math.floor(index / view.w);
      const tx = metrics.pad + col * step;
      const ty = metrics.pad + row * step;
      const tw = metrics.cell;
      const th = metrics.cell;
      const text = String(army);
      const ratio = text.length >= 5 ? 0.23 : text.length === 4 ? 0.30 : text.length === 3 ? 0.38 : 0.50;
      const fontSize = Math.max(5, tw * ratio);
      drawNumber(ctx, text, tx + tw / 2, ty + th * 0.63, fontSize);
    }

    // 原版把箭头画在队列目标格，而不是源头格。
    const queueTargets = new Map();
    for (const op of queue) {
      if (!Number.isInteger(op?.from) || !Number.isInteger(op?.to)) continue;
      if (queueTargets.has(op.to)) continue;
      const delta = op.to - op.from;
      queueTargets.set(op.to, delta === 1 ? '→' : delta === -1 ? '←' : delta === view.w ? '↓' : delta === -view.w ? '↑' : '·');
    }
    for (const [index, arrow] of queueTargets) {
      const m = tileMetrics(index);
      if (!m || view.grid[index] === TILE.MOUNTAIN) continue;
      ctx.save();
      ctx.font = `700 ${Math.max(8, m.w * 0.62)}px ${FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(255,225,180,.75)';
      ctx.shadowColor = 'rgba(0,0,0,.8)';
      ctx.shadowBlur = 1.5;
      ctx.fillText(arrow, m.x + m.w / 2, m.y + m.h / 2);
      ctx.restore();
    }

    // 右键标记：原版位置是格子右上角的小圆点。
    for (const mark of Array.isArray(view.marks) ? view.marks : []) {
      if (!mark || !Number.isInteger(mark.cell)) continue;
      const m = tileMetrics(mark.cell);
      if (!m) continue;
      const color = /^#[0-9a-f]{6}$/i.test(String(mark.color || '')) ? mark.color : '#fff';
      const radius = Math.max(1.6, Math.min(3.2, m.w * 0.115));
      const cx = m.x + m.w - Math.min(5, m.w * 0.2);
      const cy = m.y + Math.min(5, m.h * 0.2);
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(5,12,24,.75)';
      ctx.lineWidth = Math.max(0.8, radius * 0.35);
      ctx.stroke();
    }

    // 经典选择/邻格描边均为白色；不绘制黄绿色取景框和自创悬停装饰。
    for (const index of neighbors) {
      if (!Array.isArray(view.grid[index])) continue;
      const m = tileMetrics(index);
      if (!m) continue;
      strokeInset(ctx, m.x, m.y, m.w, m.h, Math.max(1, m.w * 0.045), 'rgba(255,255,255,.6)', Math.max(1.2, m.w * 0.07), Math.min(3, m.w * 0.12));
    }
    if (selectedValid) {
      const m = tileMetrics(selected);
      if (m) {
        ctx.save();
        ctx.shadowColor = 'rgba(255,255,255,.8)';
        ctx.shadowBlur = Math.max(4, Math.min(12, m.w * 0.35));
        strokeInset(ctx, m.x, m.y, m.w, m.h, 1, '#fff', Math.max(1.6, m.w * 0.08), Math.min(3, m.w * 0.12));
        ctx.restore();
      }
    }
    syncPulseOverlay(baseGenerals);
  }

  return {
    setState,
    refresh,
    queueDraw,
    setZoom,
    revealCell,
    getCellClientPoint,
    indexAtClient: indexAt,
  };
}
