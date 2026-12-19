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
 * @param {{onPick:(index:number, event:MouseEvent)=>void}} options
 */
export function createBoard(canvas, { onPick }) {
  let view = null;
  let selected = null;
  let cursor = null;
  let hovered = -1;
  let metrics = null;
  let raf = 0;
  let lastKey = '';
  let zoom = 1;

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
    if (index >= 0) onPick(index, event);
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
      const markKey = Array.isArray(view.marks) ? view.marks.map((m) => `${m.cell}:${m.color}`).join(',') : '';
      const queueKey = Array.isArray(view.me?.queue) ? view.me.queue.map((op) => Number.isInteger(op?.from) ? op.from : -1).join(',') : '';
      lastKey = `${view.round}|${view.tick}|${view.phase}|${view.w}|${selected}|${cursor}|${markKey}|${queueKey}`;
      // 同一张快照（例如聊天、窗口事件或本地输入合并）不重复渲染整张棋盘。
      if (lastKey === prevKey) return;
    } else {
      lastKey = '';
    }
    queueDraw();
  }

  function refresh() {
    lastKey = '';
    queueDraw();
  }

  /** zoom=1 为「适应」整幅铺满；放大后由外层滚动容器承担滚动与拖动平移。 */
  function setZoom(next) {
    const value = Number(next);
    if (!Number.isFinite(value)) return;
    zoom = Math.max(0.5, Math.min(4, value));
    canvas.style.width = Math.abs(zoom - 1) < 0.001 ? '100%' : `${Math.round(zoom * 10000) / 100}%`;
    lastKey = '';
    queueDraw();
  }

  /** 把某格滚到滚动容器中央（键盘找主城 / 缩放后保持视野）。 */
  function revealCell(index, smooth = false) {
    if (!view || !Number.isInteger(index) || index < 0 || index >= view.w * view.h) return;
    const scroller = canvas.parentElement;
    if (!scroller) return;
    requestAnimationFrame(() => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w || !h) return;
      const cr = canvas.getBoundingClientRect();
      const sr = scroller.getBoundingClientRect();
      const pad = Math.max(6, Math.min(12, w * 0.012));
      const cw = (w - pad * 2) / view.w;
      const ch = (h - pad * 2) / view.h;
      const col = index % view.w;
      const row = Math.floor(index / view.w);
      const left = scroller.scrollLeft + (cr.left - sr.left) + pad + (col + 0.5) * cw;
      const top = scroller.scrollTop + (cr.top - sr.top) + pad + (row + 0.5) * ch;
      scroller.scrollTo({
        left: Math.max(0, left - scroller.clientWidth / 2),
        top: Math.max(0, top - scroller.clientHeight / 2),
        behavior: smooth ? 'smooth' : 'auto',
      });
    });
  }

  function draw() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 2) return;
    const ctx = canvas.getContext('2d');
    const cssW = rect.width;
    // 放大到 4 倍时 CSS 画布可达数千像素；限制背板最长边，避免高分屏上分配过大的位图。
    const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.max(0.5, 4096 / Math.max(1, cssW)));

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
      const isGeneral = type === TILE.GENERAL;
      const isCity = type === TILE.CITY;

      roundRect(ctx, tx, ty, tw, th, rad);
      if (owner) {
        ctx.fillStyle = ownerHex;
        ctx.fill();
        if (isCity) {
          ctx.fillStyle = 'rgba(255, 201, 104, 0.18)';
          ctx.fill();
        }
        ctx.strokeStyle = isGeneral
          ? 'rgba(255, 244, 190, 0.96)'
          : isCity ? 'rgba(255, 211, 119, 0.92)' : rgba('#ffffff', 0.18);
        ctx.lineWidth = isGeneral
          ? Math.min(2.1, Math.max(1.2, tw * 0.075))
          : isCity ? Math.min(1.6, Math.max(0.95, tw * 0.06)) : 0.65;
        ctx.stroke();
        if (isGeneral) {
          ctx.save();
          ctx.shadowColor = 'rgba(255, 214, 114, 0.72)';
          ctx.shadowBlur = Math.max(3, Math.min(10, tw * 0.35));
          drawCrown(ctx, tx + tw / 2, ty + th / 2, Math.min(tw, th) * 0.78, '#fff0b0');
          ctx.restore();
          roundRect(ctx, tx + 1.5, ty + 1.5, tw - 3, th - 3, Math.max(1, rad - 1.5));
          ctx.strokeStyle = 'rgba(255, 231, 157, 0.48)';
          ctx.lineWidth = 0.8;
          ctx.stroke();
        } else if (isCity) {
          roundRect(ctx, tx + 1.4, ty + 1.4, tw - 2.8, th - 2.8, Math.max(1, rad - 1.4));
          ctx.strokeStyle = 'rgba(255, 238, 178, 0.48)';
          ctx.lineWidth = 0.75;
          ctx.stroke();
          ctx.save();
          ctx.shadowColor = 'rgba(255, 211, 119, 0.48)';
          ctx.shadowBlur = Math.max(2, Math.min(7, tw * 0.24));
          drawCity(ctx, tx + tw / 2, ty + th * 0.51, Math.min(tw, th) * 0.72, '#fff0b0');
          ctx.restore();
        }
      } else if (isCity) {
        ctx.fillStyle = '#3e3420';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 211, 119, 0.92)';
        ctx.lineWidth = Math.max(1, Math.min(1.6, tw * 0.065));
        ctx.stroke();
        roundRect(ctx, tx + 1.5, ty + 1.5, tw - 3, th - 3, Math.max(1, rad - 1.5));
        ctx.strokeStyle = 'rgba(255, 236, 171, 0.44)';
        ctx.lineWidth = 0.75;
        ctx.stroke();
        ctx.save();
        ctx.shadowColor = 'rgba(255, 201, 104, 0.72)';
        ctx.shadowBlur = Math.max(3, Math.min(9, tw * 0.32));
        drawCity(ctx, tx + tw / 2, ty + th * 0.51, Math.min(tw, th) * 0.78, '#ffd477');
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
      if (isOwn && isGeneral) {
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

    // 原版右键标记：上右角的小圆点，带同色光晕，10 秒后自动消失。
    const marks = Array.isArray(view.marks) ? view.marks : [];
    for (const mark of marks) {
      if (!mark || !Number.isInteger(mark.cell) || mark.cell < 0 || mark.cell >= view.grid.length) continue;
      const m = tileMetrics(mark.cell);
      if (!m) continue;
      const tx = m.x + gap / 2;
      const ty = m.y + gap / 2;
      const tw = cw - gap;
      const th = ch - gap;
      const color = /^#[0-9a-f]{6}$/i.test(String(mark.color || '')) ? mark.color : '#f8fbff';
      const radius = Math.max(1.6, Math.min(3.2, Math.min(tw, th) * 0.115));
      const cx = tx + tw - Math.min(5, tw * 0.2);
      const cy = ty + Math.min(5, th * 0.2);
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = Math.max(6, Math.min(14, tw * 0.22));
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(5, 12, 24, 0.75)';
      ctx.lineWidth = Math.max(0.8, radius * 0.35);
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

  return { setState, refresh, queueDraw, setZoom, revealCell, indexAtClient: indexAt };
}
