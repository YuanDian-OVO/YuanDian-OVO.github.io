/**
 * MP4 音轨原样提取（AAC → ADTS 裸流）
 *
 * 视频里本来就是 AAC 的时候没必要重新编码：把采样帧从 mdat 里剪出来，套上 ADTS 头
 * 就是能直接播的 .aac 裸流，零损失、零耗时。
 *
 * 只处理「单音轨、样本表在同一文件里」的常规 MP4。分片 MP4（moov 里没有 stsz，
 * 样本表在 moof 里）会直接返回 null，调用方退回重新编码。
 */

const SR = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd', 'edts', 'udta']);

function walkBoxes(buf, view) {
  const boxes = [];
  const walk = (start, end, depth, path) => {
    let p = start;
    while (p + 8 <= end) {
      const size = view.getUint32(p);
      const type = String.fromCharCode(buf[p + 4], buf[p + 5], buf[p + 6], buf[p + 7]);
      if (size < 8) break;
      const boxEnd = Math.min(p + size, end);
      boxes.push({ type, start: p, end: boxEnd, body: p + 8, depth, path });
      const child = path ? `${path}/${type}` : type;
      if (CONTAINERS.has(type)) {
        // stsd 是 fullbox：4 字节版本标志 + 4 字节条目数，之后才是样本条
        walk(type === 'stsd' ? p + 16 : p + 8, boxEnd, depth + 1, child);
      } else if (type === 'mp4a') {
        // 音频样本条固定头 28 字节（6 reserved + 2 dref + 8 reserved + 2 ch + 2 size + 2 pre + 2 res + 4 rate）
        walk(p + 8 + 28, boxEnd, depth + 1, child);
      }
      p = boxEnd;
    }
  };
  walk(0, buf.length, 0, '');
  return boxes;
}

/** ADTS 头（无 CRC，7 字节） */
export function adtsHeader(payloadSize, profile, srIdx, channels) {
  const h = new Uint8Array(7);
  const len = payloadSize + 7;
  h[0] = 0xff;
  h[1] = 0xf1; // MPEG-4, layer 0, no CRC
  h[2] = ((profile - 1) << 6) | ((srIdx & 0x0f) << 2) | ((channels >> 2) & 0x01);
  h[3] = ((channels & 0x03) << 6) | ((len >> 11) & 0x03);
  h[4] = (len >> 3) & 0xff;
  h[5] = ((len & 0x07) << 5) | 0x1f;
  h[6] = 0xfc;
  return h;
}

/**
 * 解析 MP4，返回 { blob, ext } 或 null。
 * @param {Uint8Array} buf 整个文件
 */
export function extractAacTrack(buf) {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let boxes;
  try {
    boxes = walkBoxes(buf, view);
  } catch {
    return null;
  }

  const traks = boxes.filter((b) => b.type === 'trak');
  for (const trak of traks) {
    const inner = boxes.filter((b) => b.start > trak.start && b.end <= trak.end);
    const sampleEntry = inner.find((b) => b.type === 'mp4a');
    if (!sampleEntry) continue;

    const stbl = inner.find((b) => b.type === 'stbl');
    if (!stbl) continue;
    const si = boxes.filter((b) => b.start > stbl.start && b.end <= stbl.end);
    const get = (t) => si.find((b) => b.type === t);

    const stsz = get('stsz');
    const stco = get('stco') || get('co64');
    const stsc = get('stsc');
    const mdhd = inner.find((b) => b.type === 'mdhd');
    if (!stsz || !stco || !stsc) continue;

    // 每帧字节数
    const fixed = view.getUint32(stsz.body + 4);
    const frameCount = view.getUint32(stsz.body + 8);
    const sizes = new Uint32Array(frameCount);
    for (let i = 0; i < frameCount; i++) {
      sizes[i] = fixed || view.getUint32(stsz.body + 12 + i * 4);
    }

    // 每个 chunk 的起始偏移
    const is64 = stco.type === 'co64';
    const chunkCount = view.getUint32(stco.body + 4);
    const offsets = new Float64Array(chunkCount);
    for (let i = 0; i < chunkCount; i++) {
      offsets[i] = is64
        ? Number(view.getBigUint64(stco.body + 8 + i * 8))
        : view.getUint32(stco.body + 8 + i * 4);
    }

    // 每个 chunk 装几帧：run 里记的是「从第 first 个 chunk 起，每 chunk N 帧」
    const runCount = view.getUint32(stsc.body + 4);
    const runs = [];
    for (let i = 0; i < runCount; i++) {
      const o = stsc.body + 8 + i * 12;
      runs.push({ first: view.getUint32(o), per: view.getUint32(o + 4) });
    }

    // 采样率与声道：mdhd.timescale 就是采样率；样本条里 offset 16 是 channelcount
    const timescale = mdhd ? view.getUint32(mdhd.body + (buf[mdhd.body] === 1 ? 20 : 12)) : 44100;
    const channels = view.getUint16(sampleEntry.body + 16) || 2;

    const srIdx = SR.indexOf(timescale);
    const parts = [];
    let frame = 0;
    let runIdx = 0;
    for (let ci = 0; ci < chunkCount && frame < frameCount; ci++) {
      while (runIdx + 1 < runs.length && ci + 1 >= runs[runIdx + 1].first) runIdx++;
      const per = runs[runIdx]?.per || 1;
      let p = offsets[ci];
      for (let k = 0; k < per && frame < frameCount; k++) {
        const size = sizes[frame];
        parts.push(adtsHeader(size, 2, srIdx < 0 ? 4 : srIdx, channels));
        parts.push(buf.subarray(p, p + size));
        p += size;
        frame++;
      }
    }
    if (!frame) continue;
    return { blob: new Blob(parts, { type: 'audio/aac' }), ext: '.aac', frames: frame, channels, rate: timescale };
  }
  return null;
}
