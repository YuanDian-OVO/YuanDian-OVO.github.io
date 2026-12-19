/**
 * 将军棋 · 棋盘绘制
 *
 * 只读 Host 发来的裁剪视图；不持有权威数据，也不会从隐藏格推导对手信息。
 * 输入用 pointer 坐标算格子，绘制用 devicePixelRatio 保证高分屏清晰。
 */
import { TILE } from './engine.js';

const FONT_STACK = '"Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif';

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

function drawCrown(ctx, cx, cy, size, color) {
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(3.5, 8);
  ctx.lineTo(8, 11.5);
  ctx.lineTo(12, 4.8);
  ctx.lineTo(16, 11.5);
  ctx.lineTo(20.5, 8);
  ctx.lineTo(18.8, 19);
  ctx.lineTo(5.2, 19);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

function drawCity(ctx, cx, cy, size, color) {
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(size / 24, size / 24);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(4, 20);
  ctx.lineTo(4, 8);
  ctx.lineTo(8, 8);
  ctx.lineTo(8, 11);
  ctx.lineTo(10.4, 11);
  ctx.lineTo(10.4, 8);
  ctx.lineTo(15.6, 8);
  ctx.lineTo(15.6, 11);
  ctx.lineTo(18, 11);
  ctx.lineTo(18, 8);
  ctx.lineTo(22, 8);
  ctx.lineTo(22, 20);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawMountain(ctx, x, y, w, h) {
  const cx = x + w / 2;
  const base = y + h * 0.83;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x + w * 0.18, base);
  ctx.lineTo(cx - w * 0.04, y + h * 0.23);
  ctx.lineTo(x + w * 0.84, base);
  ctx.closePath();
  ctx.fillStyle = '#17253a';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - w * 0.31, base);
  ctx.lineTo(cx - w * 0.19, y + h * 0.43);
  ctx.lineTo(cx + w * 0.22, base);
  ctx.closePath();
  ctx.fillStyle = '#223651';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - w * 0.04, y + h * 0.23);
  ctx.lineTo(cx - w * 0.15, y + h * 0.47);
  ctx.lineTo(cx + w * 0.01, y + h * 0.4);
  ctx.lineTo(cx + w * 0.1, y + h * 0.51);
  ctx.closePath();
  ctx.fillStyle = '#425c80';
  ctx.globalAlpha = 0.62;
  ctx.fill();
  ctx.restore();
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{onPick:(index:number)=>void}} options
 */
export function createBoard(canvas, { onPick }) {
  let view = null;
  let selected = null;
  let cursor = null;
  let hovered = -1;
  let metrics = null;
  let raf = 0;
  let lastKey = '';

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
    const x = metrics.pad + col * metrics.cw;
    const y = metrics.pad + row * metrics.ch;
    return { x, y, w: metrics.cw, h: metrics.ch, col, row };
  }

  function indexAt(clientX, clientY) {
    if (!view || !metrics || !view.w || !view.h) return -1;
    const rect = canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const col = Math.floor((px - metrics.pad) / metrics.cw);
    const row = Math.floor((py - metrics.pad) / metrics.ch);
    if (col < 0 || row < 0 || col >= view.w || row >= view.h) return -1;
    return row * view.w + col;
  }

  canvas.addEventListener('pointermove', (event) => {
    if (!view) return;
    const next = indexAt(event.clientX, event.clientY);
    if (next !== hovered) {
      hovered = next;
      queueDraw();
    }
  });
  canvas.addEventListener('pointerleave', () => {
    if (hovered !== -1) {
      hovered = -1;
      queueDraw();
    }
  });
  canvas.addEventListener('click', (event) => {
    if (!view) return;
    const index = indexAt(event.clientX, event.clientY);
    if (index >= 0) onPick(index);
  });
  window.addEventListener('resize', queueDraw);

  /**
   * 更新要画的视图。只有视图 / 选中格变化时才重绘，悬停由内部事件触发。
   * 传入 null 会清掉旧棋盘，避免对局切换时闪回上一局。
   */
  function setState(nextView, nextSelected, nextCursor) {
    const prevKey = lastKey;
    view = nextView && nextView.w > 0 && nextView.h > 0 ? nextView : null;
    selected = Number.isInteger(nextSelected) ? nextSelected : null;
    cursor = Number.isInteger(nextCursor) ? nextCursor : null;
    if (view) {
      const ratio = `${view.w} / ${view.h}`;
      if (canvas.style.aspectRatio !== ratio) canvas.style.aspectRatio = ratio;
      lastKey = `${view.round}|${view.tick}|${view.phase}|${view.w}|${selected}|${cursor}`;
      // 同一张快照（例如聊天或窗口事件）不重复渲染整张棋盘。
      if (lastKey === prevKey && view.phase !== 'playing') return;
    } else {
      lastKey = '';
    }
    queueDraw();
  }

  function refresh() {
    lastKey = '';
    queueDraw();
  }

  function draw() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 2) return;
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = rect.width;

    if (!view) {
      const h = Math.max(140, cssW / 1.875);
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, h);
      ctx.fillStyle = '#09111f';
      ctx.fillRect(0, 0, cssW, h);
      metrics = null;
      return;
    }

    const w = view.w;
    const h = view.h;
    const cssH = cssW * h / w;
    const pixelW = Math.max(1, Math.round(cssW * dpr));
    const pixelH = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const bg = ctx.createLinearGradient(0, 0, cssW, cssH);
    bg.addColorStop(0, '#0c182b');
    bg.addColorStop(0.52, '#091321');
    bg.addColorStop(1, '#08101b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, cssW, cssH);

    const pad = Math.max(6, Math.min(12, cssW * 0.012));
    const cw = (cssW - pad * 2) / w;
    const ch = (cssH - pad * 2) / h;
    const gap = Math.max(1.1, Math.min(2.7, Math.min(cw, ch) * 0.105));
    metrics = { pad, cw, ch, w, h };

    const players = Array.isArray(view.players) ? view.players : [];
    const me = view.me || null;
    const myPlayer = me ? players.find((p) => p.id === me.id) : null;
    const myColor = myPlayer?.color?.hex || '#6f96ff';
    const queue = Array.isArray(me?.queue) ? me.queue : [];
    const queuedSources = new Set(queue.map((op) => op.from));
    const canAct = Boolean(me?.canAct);
    const selectedValid = canAct && selected != null && selected >= 0 && selected < view.grid.length;
    const cursorValid = canAct && cursor != null && cursor >= 0 && cursor < view.grid.length;

    for (let index = 0; index < view.grid.length; index++) {
      const tile = view.grid[index];
      const col = index % w;
      const row = Math.floor(index / w);
      const tx = pad + col * cw + gap / 2;
      const ty = pad + row * ch + gap / 2;
      const tw = cw - gap;
      const th = ch - gap;
      const rad = Math.min(5.2, tw * 0.24);

      if (!Array.isArray(tile)) {
        const type = Number(tile);
        if (type === TILE.FOG) {
          roundRect(ctx, tx, ty, tw, th, rad);
          ctx.fillStyle = '#07111e';
          ctx.fill();
          ctx.strokeStyle = 'rgba(132, 155, 205, 0.065)';
          ctx.lineWidth = 0.7;
          ctx.stroke();
        } else if (type === TILE.SILHOUETTE) {
          roundRect(ctx, tx, ty, tw, th, rad);
          ctx.fillStyle = '#0b1627';
          ctx.fill();
          ctx.strokeStyle = 'rgba(151, 176, 225, 0.10)';
          ctx.lineWidth = 0.7;
          ctx.stroke();
          const sz = Math.min(tw, th) * 0.17;
          ctx.save();
          ctx.translate(tx + tw / 2, ty + th / 2);
          ctx.rotate(Math.PI / 4);
          ctx.fillStyle = 'rgba(151, 176, 225, 0.13)';
          ctx.fillRect(-sz, -sz, sz * 2, sz * 2);
          ctx.restore();
        } else if (type === TILE.MOUNTAIN) {
          roundRect(ctx, tx, ty, tw, th, rad);
          ctx.fillStyle = '#0e192b';
          ctx.fill();
          ctx.strokeStyle = 'rgba(160, 184, 229, 0.08)';
          ctx.lineWidth = 0.7;
          ctx.stroke();
          drawMountain(ctx, tx, ty, tw, th);
        }
        continue;
      }

      const type = tile[0];
      const army = Number(tile[1]) || 0;
      const ownerIdx = tile[2];
      const owner = Number.isInteger(ownerIdx) && ownerIdx >= 0 ? players[ownerIdx] : null;
      const ownerHex = owner?.color?.hex || '#6f96ff';
      const isOwn = Boolean(owner && me && owner.id === me.id);

      roundRect(ctx, tx, ty, tw, th, rad);
      if (owner) {
        ctx.fillStyle = ownerHex;
        ctx.fill();
        ctx.strokeStyle = type === TILE.GENERAL ? 'rgba(255, 255, 255, 0.73)' : rgba('#ffffff', 0.18);
        ctx.lineWidth = type === TILE.GENERAL ? Math.min(1.5, Math.max(0.9, tw * 0.055)) : 0.65;
        ctx.stroke();
        ctx.save();
        ctx.globalAlpha = type === TILE.GENERAL ? 0.26 : 0.2;
        if (type === TILE.GENERAL) drawCrown(ctx, tx + tw / 2, ty + th / 2, Math.min(tw, th) * 0.82, '#07101c');
        else if (type === TILE.CITY) drawCity(ctx, tx + tw / 2, ty + th * 0.52, Math.min(tw, th) * 0.78, '#07101c');
        ctx.restore();
      } else if (type === TILE.CITY) {
        ctx.fillStyle = '#3e3420';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 201, 104, 0.48)';
        ctx.lineWidth = Math.max(0.8, Math.min(1.25, tw * 0.05));
        ctx.stroke();
        ctx.save();
        ctx.globalAlpha = 0.27;
        drawCity(ctx, tx + tw / 2, ty + th * 0.52, Math.min(tw, th) * 0.8, '#ffc968');
        ctx.restore();
      } else {
        ctx.fillStyle = '#0c1a2d';
        ctx.fill();
        ctx.strokeStyle = 'rgba(156, 180, 227, 0.075)';
        ctx.lineWidth = 0.65;
        ctx.stroke();
      }

      if (owner || type === TILE.CITY) {
        const text = String(army);
        let fontSize = Math.min(13.2, Math.max(8.2, Math.min(tw, th) * 0.5));
        if (text.length >= 4) fontSize *= 0.69;
        else if (text.length === 3) fontSize *= 0.84;
        ctx.font = `750 ${fontSize}px ${FONT_STACK}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = owner ? '#07111c' : '#ffe1a1';
        ctx.fillText(text, tx + tw / 2, ty + th / 2 + 0.6);
      }
      if (isOwn && type === TILE.GENERAL) {
        ctx.fillStyle = myColor;
        // 主城边界留白，方便在混战中一眼定位自己的老巢。
        ctx.strokeStyle = 'rgba(255,255,255,.47)';
        ctx.lineWidth = 0.8;
        roundRect(ctx, tx + 0.9, ty + 0.9, tw - 1.8, th - 1.8, Math.max(1, rad - 1));
        ctx.stroke();
      }
    }

    // 可走的相邻格：只提示范围，不把目标格的兵力 / 归属透露出来。
    if (selectedValid) {
      const col = selected % w;
      const row = Math.floor(selected / w);
      const candidates = [];
      if (col > 0) candidates.push(selected - 1);
      if (col < w - 1) candidates.push(selected + 1);
      if (row > 0) candidates.push(selected - w);
      if (row < h - 1) candidates.push(selected + w);
      for (const index of candidates) {
        const tile = view.grid[index];
        if (tile === TILE.MOUNTAIN || tile === TILE.FOG || tile === TILE.SILHOUETTE) continue;
        if (Number.isInteger(tile)) continue;
        const m = tileMetrics(index);
        if (!m) continue;
        const tx = m.x + gap / 2;
        const ty = m.y + gap / 2;
        const tw = cw - gap;
        const th = ch - gap;
        roundRect(ctx, tx + 0.8, ty + 0.8, tw - 1.6, th - 1.6, Math.min(4.3, tw * 0.2));
        ctx.fillStyle = 'rgba(215, 255, 122, 0.045)';
        ctx.fill();
        ctx.strokeStyle = hovered === index || (cursorValid && cursor === index) ? 'rgba(215, 255, 122, 0.72)' : 'rgba(215, 255, 122, 0.31)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    if (selectedValid) {
      const m = tileMetrics(selected);
      if (m) {
        const tx = m.x + gap / 2;
        const ty = m.y + gap / 2;
        const tw = cw - gap;
        const th = ch - gap;
        ctx.save();
        ctx.shadowColor = 'rgba(215, 255, 122, 0.6)';
        ctx.shadowBlur = 11;
        roundRect(ctx, tx + 0.8, ty + 0.8, tw - 1.6, th - 1.6, Math.min(4.5, tw * 0.22));
        ctx.strokeStyle = '#d7ff7a';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 已经排入队列的源头：右上角的一个小光点。
    for (const index of queuedSources) {
      const m = tileMetrics(index);
      if (!m) continue;
      const tx = m.x + gap / 2;
      const ty = m.y + gap / 2;
      const tw = cw - gap;
      const th = ch - gap;
      ctx.beginPath();
      ctx.arc(tx + tw - Math.min(4, tw * 0.19), ty + Math.min(4, th * 0.19), Math.max(1.3, Math.min(2.2, tw * 0.085)), 0, Math.PI * 2);
      ctx.fillStyle = '#efffc7';
      ctx.fill();
      ctx.strokeStyle = 'rgba(7, 17, 28, 0.6)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    // 鼠标悬停描边；不改变任何格的可见信息。
    if (hovered >= 0 && hovered < view.grid.length && hovered !== selected) {
      const m = tileMetrics(hovered);
      if (m) {
        const tx = m.x + gap / 2;
        const ty = m.y + gap / 2;
        const tw = cw - gap;
        const th = ch - gap;
        roundRect(ctx, tx + 0.75, ty + 0.75, tw - 1.5, th - 1.5, Math.min(4.5, tw * 0.22));
        ctx.strokeStyle = 'rgba(240, 247, 255, 0.65)';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
    }

    // 键盘光标：四角取景框式描边，在明暗不同的领地色上都清晰可辨。
    if (cursorValid) {
      const m = tileMetrics(cursor);
      if (m) {
        const tx = m.x + gap / 2;
        const ty = m.y + gap / 2;
        const tw = cw - gap;
        const th = ch - gap;
        const inset = 2.2;
        const corner = Math.max(4, Math.min(10, Math.min(tw, th) * 0.3));
        const left = tx + inset;
        const right = tx + tw - inset;
        const top = ty + inset;
        const bottom = ty + th - inset;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(left, top + corner);
        ctx.lineTo(left, top);
        ctx.lineTo(left + corner, top);
        ctx.moveTo(right - corner, top);
        ctx.lineTo(right, top);
        ctx.lineTo(right, top + corner);
        ctx.moveTo(right, bottom - corner);
        ctx.lineTo(right, bottom);
        ctx.lineTo(right - corner, bottom);
        ctx.moveTo(left + corner, bottom);
        ctx.lineTo(left, bottom);
        ctx.lineTo(left, bottom - corner);
        ctx.lineWidth = Math.max(2.8, Math.min(3.4, tw * 0.13));
        ctx.strokeStyle = 'rgba(4, 10, 20, 0.86)';
        ctx.stroke();
        ctx.lineWidth = Math.max(1.5, Math.min(1.9, tw * 0.075));
        ctx.strokeStyle = '#f8fbff';
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  return { setState, refresh, queueDraw };
}
