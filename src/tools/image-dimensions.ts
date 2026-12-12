// Read raster headers before asking the browser to allocate decoded pixels.
export async function imageDimensions(file: Blob): Promise<[number, number]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const text = (offset: number, size: number) => String.fromCharCode(...bytes.subarray(offset, offset + size));
  if (bytes.length >= 24 && text(1, 3) === 'PNG') return [view.getUint32(16), view.getUint32(20)];
  if (bytes.length >= 12 && text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP') {
    for (let at = 12; at + 8 <= bytes.length;) {
      const kind = text(at, 4), size = view.getUint32(at + 4, true), start = at + 8;
      if (start + size > bytes.length) break;
      const uint24 = (p: number) => bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16);
      if (kind === 'VP8X' && size >= 10) return [uint24(start + 4) + 1, uint24(start + 7) + 1];
      if (kind === 'VP8 ' && size >= 10 && text(start + 3, 3) === '\x9d\x01\x2a') return [view.getUint16(start + 6, true) & 16383, view.getUint16(start + 8, true) & 16383];
      if (kind === 'VP8L' && size >= 5 && bytes[start] === 47) {
        const bits = view.getUint32(start + 1, true);
        return [(bits & 16383) + 1, ((bits >>> 14) & 16383) + 1];
      }
      at = start + size + (size & 1);
    }
  }
  if (bytes[0] === 255 && bytes[1] === 216) {
    let at = 2;
    while (at + 4 <= bytes.length) {
      if (bytes[at++] !== 255) break;
      while (bytes[at] === 255) at++;
      const marker = bytes[at++];
      if (marker === 218 || marker === 217) break;
      if (marker === 1 || (marker >= 208 && marker <= 215)) continue;
      if (at + 2 > bytes.length) break;
      const length = view.getUint16(at);
      if (length < 2 || at + length > bytes.length) break;
      if ([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker) && length >= 8) return [view.getUint16(at + 5), view.getUint16(at + 3)];
      at += length;
    }
  }
  throw new Error('无法读取图片尺寸，请重新保存为 JPEG、PNG 或 WebP');
}
