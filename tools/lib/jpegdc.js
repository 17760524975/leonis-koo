/* 极简 baseline JPEG 解码器：只取每个 8×8 块的 DC 系数（= 该块的平均颜色）
 *
 * 用途：从玩家截图里按板件配色做区域分割，量出「玩家实际把每块板放在哪」。
 * 不做 IDCT、不做 AC 重建 —— 每个块只要平均值，正好是 DC*qt[0]/8 + 128。
 * 所以输出是「块分辨率」的 RGB 图（图宽/8 × 图高/8），对颜色聚类足够。
 *
 * 支持：SOF0/SOF1、4:4:4 / 4:2:2 / 4:2:0、DRI 重启标记、0xFF00 字节填充。
 * 不支持：SOF2 progressive（遇到直接抛错）。
 */
'use strict';

function makeTable(bits, vals) {
  const cnt = new Uint16Array(17);
  const base = new Int32Array(17).fill(-1);
  const ptr = new Uint16Array(17);
  for (let l = 1; l <= 16; l++) cnt[l] = bits[l] || 0;
  let code = 0, k = 0;
  for (let l = 1; l <= 16; l++) {
    if (cnt[l]) { base[l] = code; ptr[l] = k; }
    k += cnt[l];
    code = (code + cnt[l]) << 1;
  }
  return { cnt, base, ptr, vals };
}

function decodeJPEGBlocks(buf) {
  const qt = {}, hdc = {}, hac = {};
  let frame = null, restartInterval = 0, scanStart = -1, scanDefs = [];
  let p = 2;
  const u8 = i => buf[i];
  const u16 = i => (buf[i] << 8) | buf[i + 1];
  const comps = [];

  while (p < buf.length) {
    if (u8(p) !== 0xFF) { p++; continue; }
    const m = u8(p + 1);
    if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { p += 2; continue; }
    if (m === 0xD9) break;
    const len = u16(p + 2);
    const seg = p + 4;
    if (m === 0xDB) {
      let q = seg, end = seg + len - 2;
      while (q < end) {
        const pq = u8(q) >> 4, tq = u8(q) & 15; q++;
        const t = new Uint16Array(64);
        for (let i = 0; i < 64; i++) {
          if (pq === 0) { t[i] = u8(q); q += 1; } else { t[i] = u16(q); q += 2; }
        }
        qt[tq] = t;
      }
    } else if (m === 0xC4) {
      let q = seg, end = seg + len - 2;
      while (q < end) {
        const tc = u8(q) >> 4, th = u8(q) & 15; q++;
        const bits = new Uint8Array(17);
        for (let i = 1; i <= 16; i++) bits[i] = u8(q + i - 1);
        q += 16;
        let n = 0;
        for (let i = 1; i <= 16; i++) n += bits[i];
        const vals = new Uint8Array(n);
        for (let i = 0; i < n; i++) vals[i] = u8(q + i);
        q += n;
        (tc === 0 ? hdc : hac)[th] = makeTable(bits, vals);
      }
    } else if (m === 0xC0 || m === 0xC1) {
      const h = u16(seg + 1), w = u16(seg + 3), nc = u8(seg + 5);
      frame = { w, h, nc };
      for (let i = 0; i < nc; i++) {
        const o = seg + 6 + i * 3;
        comps.push({ id: u8(o), h: u8(o + 1) >> 4, v: u8(o + 1) & 15, tq: u8(o + 2) });
      }
    } else if (m === 0xC2) {
      throw new Error('progressive JPEG 不支持（SOF2）');
    } else if (m === 0xDD) {
      restartInterval = u16(seg);
    } else if (m === 0xDA) {
      const ns = u8(seg);
      scanDefs = [];
      for (let i = 0; i < ns; i++) {
        const o = seg + 1 + i * 2;
        scanDefs.push({ cs: u8(o), td: u8(o + 1) >> 4, ta: u8(o + 1) & 15 });
      }
      scanStart = seg + (len - 2);
      break;
    }
    p = seg + (len - 2);
  }

  if (!frame) throw new Error('没有 SOF');
  if (!comps.length) throw new Error('没有分量');
  if (scanStart < 0) throw new Error('没有 SOS');

  /* 去字节填充，记录 RST 位置 */
  const bytes = [], rsts = [];
  let i = scanStart;
  while (i < buf.length) {
    const b = buf[i];
    if (b === 0xFF) {
      const n = buf[i + 1];
      if (n === 0x00) { bytes.push(0xFF); i += 2; continue; }
      if (n >= 0xD0 && n <= 0xD7) { rsts.push(bytes.length); i += 2; continue; }
      break;
    }
    bytes.push(b); i++;
  }
  const data = Uint8Array.from(bytes);

  const maxH = Math.max(...comps.map(c => c.h));
  const maxV = Math.max(...comps.map(c => c.v));
  const bw = Math.ceil(frame.w / 8), bh = Math.ceil(frame.h / 8);
  comps.forEach(c => {
    c.bw = Math.ceil(frame.w * c.h / (8 * maxH));
    c.bh = Math.ceil(frame.h * c.v / (8 * maxV));
    c.blocks = new Float32Array(c.bw * c.bh);
    c.dc = 0;
  });

  let bitPos = 0;
  const totalBits = data.length * 8;
  function nextBit() {
    if (bitPos >= totalBits) return 0;
    const idx = bitPos >> 3, off = 7 - (bitPos & 7);
    bitPos++;
    return (data[idx] >> off) & 1;
  }
  function nextBits(n) { let v = 0; for (let k = 0; k < n; k++) v = (v << 1) | nextBit(); return v; }
  function receiveExtend(n) {
    if (!n) return 0;
    const v = nextBits(n);
    return v < (1 << (n - 1)) ? v - (1 << n) + 1 : v;
  }
  function hdecode(h) {
    let code = 0;
    for (let l = 1; l <= 16; l++) {
      code = (code << 1) | nextBit();
      const b = h.base[l];
      if (b >= 0 && code - b < h.cnt[l]) return h.vals[h.ptr[l] + (code - b)];
    }
    return 0;
  }

  const scanComps = scanDefs.map(s => ({
    c: comps.find(x => x.id === s.cs),
    td: hdc[s.td], ta: hac[s.ta]
  })).filter(s => s.c);

  const mcusX = Math.ceil(frame.w / (8 * maxH));
  const mcusY = Math.ceil(frame.h / (8 * maxV));
  let mcuCount = 0, rstIdx = 0;

  for (let my = 0; my < mcusY; my++) {
    for (let mx = 0; mx < mcusX; mx++) {
      if (restartInterval && mcuCount && mcuCount % restartInterval === 0) {
        if (rstIdx < rsts.length) bitPos = rsts[rstIdx++] * 8;
        comps.forEach(c => { c.dc = 0; });
      }
      mcuCount++;
      for (const sc of scanComps) {
        const c = sc.c;
        for (let v = 0; v < c.v; v++) {
          for (let hh = 0; hh < c.h; hh++) {
            const bx = mx * c.h + hh, by = my * c.v + v;
            /* 越界的块**不能跳过**：它在熵编码流里占着位置，跳过一个块
             * 后面的比特就全错位（表现为整幅按行渐变的色带）。
             * 照常解码，只是不写回。 */
            const keep = bx < c.bw && by < c.bh;
            const t = hdecode(sc.td);
            c.dc += receiveExtend(t);
            if (global.__JDBG && global.__JDBG.length < 40) global.__JDBG.push([c.id, t, c.dc, bitPos]);
            const q = (qt[c.tq] && qt[c.tq][0]) || 1;
            if (keep) c.blocks[by * c.bw + bx] = c.dc * q / 8 + 128;
            /* AC 全部丢掉，但必须走完，否则比特流对不上。
             * 数据耗尽时 hdecode 会一直返回同一个值（ZRL 0xF0），会死循环 ——
             * 所以这里既检查比特余量，也限一个安全上限。 */
            let acN = 0;
            for (let ac = 0; ac < 70; ac++) {
              if (bitPos >= totalBits) break;
              acN++;
              const rs = hdecode(sc.ta);
              const r = rs >> 4, s = rs & 15;
              if (s === 0) { if (r === 15) continue; break; }
              nextBits(s);
            }
            if (global.__JDBG && global.__JDBG.length < 40) global.__JDBG[global.__JDBG.length - 1].push(acN);
          }
        }
      }
    }
  }

  const Y = comps[0];
  const outW = Y.bw, outH = Y.bh;
  const rgb = new Uint8Array(outW * outH * 3);
  const sample = (c, bx, by) => {
    const x = Math.min(c.bw - 1, Math.floor(bx * c.bw / outW));
    const y = Math.min(c.bh - 1, Math.floor(by * c.bh / outH));
    return c.blocks[y * c.bw + x];
  };
  for (let by = 0; by < outH; by++) {
    for (let bx = 0; bx < outW; bx++) {
      const yy = Y.blocks[by * Y.bw + bx];
      let cb = 128, cr = 128;
      if (comps[1]) { cb = sample(comps[1], bx, by); cr = sample(comps[2], bx, by); }
      const r = yy + 1.402 * (cr - 128);
      const g = yy - 0.344136 * (cb - 128) - 0.714136 * (cr - 128);
      const b = yy + 1.772 * (cb - 128);
      const o = (by * outW + bx) * 3;
      rgb[o] = Math.max(0, Math.min(255, Math.round(r)));
      rgb[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
      rgb[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
    }
  }
  return { w: outW, h: outH, cell: 8, data: rgb, imgW: frame.w, imgH: frame.h, dbgFirst: Array.from(data.slice(0, 8)) };
}

module.exports = { decodeJPEGBlocks };
