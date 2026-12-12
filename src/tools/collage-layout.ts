export type CollageMode = 'vertical' | 'horizontal' | 'grid';
export type ImageSize = { width: number; height: number };
export type Placement = ImageSize & { x: number; y: number };
export type CollageLayout = ImageSize & { placements: Placement[] };
export const MAX_OUTPUT_PIXELS = 16_000_000;
export const MAX_OUTPUT_EDGE = 16_384;

/** All positions use output pixels; the preview uses this same plan at a smaller scale. */
export function planCollage(images: ImageSize[], mode: CollageMode, width: number, gap: number, columns: number): CollageLayout {
  if (!images.length) throw new Error('请先选择图片。');
  if (!Number.isInteger(width) || width < 320 || width > 4096) throw new Error('输出宽度请填写 320–4096 的整数。');
  if (!Number.isInteger(gap) || gap < 0 || gap > 160) throw new Error('间距请填写 0–160 的整数。');
  if (!Number.isInteger(columns) || columns < 1 || columns > 6) throw new Error('网格列数请填写 1–6 的整数。');
  if (images.some((image) => !Number.isFinite(image.width) || !Number.isFinite(image.height) || image.width <= 0 || image.height <= 0)) {
    throw new Error('图片尺寸无效，请移除后重新选择。');
  }
  const placements: Placement[] = [];
  let height = 0;
  if (mode === 'vertical') {
    images.forEach((image, index) => {
      const h = Math.max(1, Math.round(width * image.height / image.width));
      placements.push({ x: 0, y: height, width, height: h });
      height += h + (index < images.length - 1 ? gap : 0);
    });
  } else if (mode === 'horizontal') {
    const available = width - gap * (images.length - 1);
    if (available < images.length) throw new Error('间距占满了画布，请减小间距或增加宽度。');
    const aspectSum = images.reduce((sum, image) => sum + image.width / image.height, 0);
    height = Math.max(1, Math.round(available / aspectSum));
    let x = 0;
    images.forEach((image, index) => {
      const w = available * (image.width / image.height) / aspectSum;
      placements.push({ x, y: 0, width: w, height });
      x += w + (index < images.length - 1 ? gap : 0);
    });
  } else {
    const cols = Math.min(columns, images.length);
    const cell = (width - gap * (cols - 1)) / cols;
    if (cell < 1) throw new Error('网格间距过大，请减小间距或列数。');
    const rows = Math.ceil(images.length / cols);
    height = Math.ceil(rows * cell + (rows - 1) * gap);
    images.forEach((image, index) => {
      const scale = Math.min(cell / image.width, cell / image.height);
      const w = image.width * scale, h = image.height * scale;
      placements.push({ x: (index % cols) * (cell + gap) + (cell - w) / 2, y: Math.floor(index / cols) * (cell + gap) + (cell - h) / 2, width: w, height: h });
    });
  }
  if (height > MAX_OUTPUT_EDGE || width * height > MAX_OUTPUT_PIXELS) {
    throw new Error('结果超过 1600 万像素或单边 16384 px，请减小宽度、间距，或移除部分图片。');
  }
  return { width, height, placements };
}

export function paintCollage(canvas: HTMLCanvasElement, layout: CollageLayout, images: CanvasImageSource[], background: string, preview = false) {
  const scale = preview ? Math.min(1, 1600 / Math.max(layout.width, layout.height), Math.sqrt(1_000_000 / (layout.width * layout.height))) : 1;
  canvas.width = Math.max(1, Math.round(layout.width * scale));
  canvas.height = Math.max(1, Math.round(layout.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器无法创建画布，请关闭部分标签页后重试。');
  ctx.scale(canvas.width / layout.width, canvas.height / layout.height);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, layout.width, layout.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  layout.placements.forEach((box, index) => ctx.drawImage(images[index], box.x, box.y, box.width, box.height));
}
