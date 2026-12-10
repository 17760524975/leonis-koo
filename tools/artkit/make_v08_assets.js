/* v0.80 / v0.81 素材构建：把用户交付的新设计图处理成游戏资产。
 *
 * 输入（源图放 assets/img/src/，不进包）：
 *   logo_v080.png   1536×1536  纯 logo，背景是一层中性浅灰棋盘格（导出的「透明」被烘死成像素）
 *   boot_v080.png   1536×2720  加载页整图（logo + 房间 + 进入游戏按钮 + 进度条 + "正在加载资源… 75%"）
 *   home_v080.png   1536×2720  主页房间图（无任何 UI）
 *   level_v083.png  1536×2752  关卡页墙：纯墙面 + 木墙裙，**一个画框都没有**（用户把顶部相框去掉了）
 *   play_v083.png   1536×2752  对局页墙：顶部三幅挂画 + 木墙裙
 *
 * 输出（assets/img/ → 再拷进 miniprogram/preview）：
 *   logo.png     裁到内容 + 抠底出 alpha（奶油描边必须留住，那是 logo 的立体边框）
 *   boot_bg.jpg  擦掉「死的 75%」：进度槽里的金色填充 + 右侧 "75%" 数字，
 *                槽体的奶油内阴影/外圈高光/按钮投影全部原样保留 —— 运行时只往里画活的
 *   home_bg.jpg  主页整屏背景，高质量重编码
 *   level_wall.jpg 关卡页背景（纯墙，无画框）。源图 1536 宽，细长屏 cover 只需要 918 宽，
 *                  这里先 lanczos 缩到 920（缩小也在构建期做，运行期只缩不放），
 *                  再补一次很轻的 unsharp 把 lanczos 缩小后的软边收回来。
 *   play_wall.jpg  对局页背景（顶部三幅挂画）。1536 宽正好是 750 设计宽的 2x，原样输出。
 *
 * 为什么加载页要「擦」而不是重画：进度条是 3D 起鼓的，外圈奶油环 + 内槽顶部内阴影 +
 * 底下落在木地板上的投影，靠 Canvas 复刻不出来。只擦「会变的那部分」（填充与数字），
 * 剩下的静态美术原样留着，比整条重画干净得多。
 *
 * 用法：node tools/artkit/make_v08_assets.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const IMG = path.join(ROOT, 'assets', 'img');
const SRC = path.join(IMG, 'src');
const FF = process.env.FFMPEG || 'C:/Users/MicGu/.workbuddy/binaries/ffmpeg/bin/ffmpeg.exe';
const FFPROBE = FF.replace(/ffmpeg\.exe$/i, 'ffprobe.exe');

/* 用户原始交付的文件名（保留了哈希名，方便对照他是哪张） */
const DROP = {
  logo: 'AnFLaiRLCtektX0oKvX3V.png',
  boot: 'Ql40V51yRaQ1GzGqqNLxb.png',
  home: '-NWFqvyV7jMqiXWytKRcg.png',
  level: 'RCKxKz3E3a3-hkQaYdn8K.png',
  play: 'H9raEQ_lfIBDltLX0eL18.png'
};
/* 每张源图的交付批次，src/ 里按 <key>_<batch>.png 落名 */
const BATCH = { logo: 'v080', boot: 'v080', home: 'v080', level: 'v083', play: 'v083' };

const OUT = ['miniprogram/assets/img', 'preview/assets/img'];

/* ---------------- 基础 IO ---------------- */
function probe(file) {
  const out = execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'stream=width,height',
    '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8' });
  const [w, h] = out.trim().split(/\s+/).map(Number);
  return { w, h };
}

const TMP = path.join(ROOT, 'tools', 'out');
function tmp(name) { if (!fs.existsSync(TMP)) fs.mkdirSync(TMP, { recursive: true }); return path.join(TMP, name); }

/* 解码成 RGB24 裸数据 */
function decodeRGB(file) {
  const { w, h } = probe(file);
  const raw = tmp('.dec.raw');
  execFileSync(FF, ['-y', '-loglevel', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw]);
  const data = fs.readFileSync(raw);
  fs.unlinkSync(raw);
  if (data.length !== w * h * 3) throw new Error(`尺寸对不上：${w}×${h} vs ${data.length}`);
  return { w, h, data };
}

function encodeJPEG(rgb, w, h, q, dst) {
  const raw = tmp('.enc.raw');
  fs.writeFileSync(raw, rgb);
  execFileSync(FF, ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
    '-s', w + 'x' + h, '-i', raw, '-q:v', String(q), '-pix_fmt', 'yuvj420p', dst]);
  fs.unlinkSync(raw);
}

/* ---------------- PNG 编码（RGBA8，无第三方依赖） ---------------- */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function encodePNG(rgba, w, h, dst) {
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  /* 自适应行滤波：这张 logo 是大面积柔和渐变，filter=none 时 deflate 几乎压不动
   * （1000 宽要 863KB）。逐行在 None/Sub/Up/Paeth 里挑「残差绝对值最小」的那个，
   * 同样的像素能压到 1/3 左右。 */
  const prev = Buffer.alloc(stride);
  const cand = [Buffer.alloc(stride), Buffer.alloc(stride), Buffer.alloc(stride), Buffer.alloc(stride)];
  for (let y = 0; y < h; y++) {
    const line = rgba.subarray(y * stride, y * stride + stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? line[i - 4] : 0;
      const b = prev[i];
      const c = i >= 4 ? prev[i - 4] : 0;
      cand[0][i] = line[i];
      cand[1][i] = (line[i] - a) & 0xFF;
      cand[2][i] = (line[i] - b) & 0xFF;
      /* Paeth */
      const p = a + b - c;
      const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
      cand[3][i] = (line[i] - pred) & 0xFF;
    }
    let best = 0, bestScore = Infinity;
    for (let f = 0; f < 4; f++) {
      let s = 0;
      for (let i = 0; i < stride; i++) { const v = cand[f][i]; s += v < 128 ? v : 256 - v; }
      if (s < bestScore) { bestScore = s; best = f; }
    }
    const FILTER_ID = [0, 1, 2, 4];
    const o = y * (stride + 1);
    raw[o] = FILTER_ID[best];
    cand[best].copy(raw, o + 1);
    line.copy(prev);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
  fs.writeFileSync(dst, png);
  return png.length;
}

/* ---------------- 1. logo：中性白底 → alpha ---------------- */
/* 背景是 R=G=B 的浅灰棋盘（235~255），logo 本体是暖奶油 / 深棕 / 彩色件。
 * 只用「饱和度」当判据：棋盘 sat≈0，奶油 #FCF4E4 sat=24，深棕 sat≈130，蓝件 sat≈170。
 * 灰投影（sat 也接近 0）会被一并去掉 —— 正好，那层灰影铺到暖色墙上就是脏边。 */
function buildLogo(srcFile, dst) {
  const { w, h, data } = decodeRGB(srcFile);
  const N = w * h;
  let mask = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2];
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    mask[i] = sat >= 12 ? 1 : 0;
  }
  /* 膨胀 1px：抗锯齿把奶油边压到 sat 8~11 的那些像素，不收回来会缺一圈 */
  mask = dilate(mask, w, h);
  /* 填内洞：被 mask 完全围住的 0（高光白点、浅色接缝）都是本体的一部分 */
  mask = fillHoles(mask, w, h);

  /* 羽化：3×3 均值一次 → 边缘 1px 过渡，放大后不会是锯齿轮廓 */
  const alpha = new Float32Array(N);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy; if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx; if (xx < 0 || xx >= w) continue;
          s += mask[yy * w + xx]; n++;
        }
      }
      alpha[y * w + x] = s / n;
    }
  }

  /* 裁到内容包围盒 + 8px 留白（原图四周一大片空白，留着只是白占包体） */
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (alpha[y * w + x] > 0.02) {
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  const pad = 8;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;

  /* 反预乘：边缘像素是「本体 + 白底」的混合，直接留会有一圈亮边。
   * 按 bg≈(247,246,244) 反解出本体色。 */
  const bg = [247, 246, 244];
  const rgba = Buffer.alloc(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const si = (y + y0) * w + (x + x0);
      const a = Math.min(1, alpha[si]);
      const o = (y * cw + x) * 4;
      for (let k = 0; k < 3; k++) {
        let v = data[si * 3 + k];
        if (a > 0.02 && a < 0.98) v = (v - bg[k] * (1 - a)) / a;
        rgba[o + k] = Math.max(0, Math.min(255, Math.round(v)));
      }
      rgba[o + 3] = Math.round(a * 255);
    }
  }

  /* 缩到 1000 宽再编码：原图 1489 宽，PNG 要 1.5MB。
   * 实际显示宽度 ≤ 560 设计 px × 2.5dpr ≈ 1400 设备 px，看上去 1000 也够，
   * 但 1000 更省 —— 且这张图是纯色块 + 柔和渐变，Lanczos 缩下来肉眼看不出差别。 */
  const out = downscaleRGBA(rgba, cw, ch, 1000);
  const bytes = encodePNG(out.data, out.w, out.h, dst);
  return { w: out.w, h: out.h, bytes };
}

/* 用 ffmpeg 做 RGBA 缩放（lanczos），比手写双线性干净 */
function downscaleRGBA(rgba, w, h, targetW) {
  if (w <= targetW) return { data: rgba, w, h };
  const tin = tmp('.rgba.in'), tout = tmp('.rgba.out');
  fs.writeFileSync(tin, rgba);
  execFileSync(FF, ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba',
    '-s', w + 'x' + h, '-i', tin, '-vf',
    `scale=${targetW}:-1:flags=lanczos`, '-pix_fmt', 'rgba', '-f', 'rawvideo', tout]);
  const data = fs.readFileSync(tout);
  fs.unlinkSync(tin); fs.unlinkSync(tout);
  const nw = targetW, nh = Math.round(data.length / 4 / targetW);
  return { data, w: nw, h: nh };
}

function dilate(mask, w, h) {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let dy = -1; dy <= 1 && !v; dy++) {
        const yy = y + dy; if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx; if (xx < 0 || xx >= w) continue;
          if (mask[yy * w + xx]) { v = 1; break; }
        }
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

function fillHoles(mask, w, h) {
  /* 从四边泛洪标记「外部背景」，剩下的 0 就是内洞 */
  const out = mask.slice();
  const seen = new Uint8Array(mask.length);
  const stack = [];
  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = y * w + x;
    if (seen[i] || mask[i]) return;
    seen[i] = 1; stack.push(i);
  };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  while (stack.length) {
    const i = stack.pop();
    const x = i % w, y = (i / w) | 0;
    push(x - 1, y); push(x + 1, y); push(x, y - 1); push(x, y + 1);
  }
  for (let i = 0; i < out.length; i++) if (!out[i] && !seen[i]) out[i] = 1;
  return out;
}

/* ---------------- 2. 加载页：擦掉旧的烘焙品牌、填充与百分比 ----------------
 * 设计稿像素坐标（1536×2720，量自原图，见 docs/v0.80）：
 *   旧品牌区块   x 268..1334  y 124..762
 *   外圈胶囊     x 340..1196  y 2290..2368
 *   内槽         x 354..1195  y 2303..2354   （圆角半径 = 高度/2）
 *   数字 75%     x 937..1027  y 2417..2449
 */
const BAR = { x0: 340, x1: 1196, y0: 2290, y1: 2368 };
const SLOT = { x0: 354, x1: 1195, y0: 2303, y1: 2354 };
const PCT = { x0: 930, x1: 1035, y0: 2406, y1: 2458 };

/* v0.82：旧品牌是烘死在墙上的（「七巧板 / 拼图游戏 / 用七块图形·拼出无限创意」），
 * 换名字之后必须从墙面里抹掉，logo 改由运行期画 logo.png。
 *
 * 面墙是「窗口射入的暖光」，颜色随位置缓变、纹理极弱。试过三种填法：
 *   · Coons 双线性 —— 四角留马鞍伪影，8bit 下看得见；
 *   · 逐行插值   —— 左端点在窗杆阴影里，整行被带偏，出现横向暗带；
 *   · 逐列插值   —— 每一列的两端都是这列真实的墙面，垂直渐变天然连续，胜出。
 * 逐列插值的代价是「端点必须干净」，所以端点落在非墙像素上时，向左右找最近合格列替代。
 *
 * 左侧 x<452 的下方是窗杆（y≥700），这些列只能吃到 696；右侧可以吃满 764（口号底 708）。
 * yB(x) 在 452..530 之间用 smoothstep 平滑换行 —— 直接分段会在换行处留一道竖缝。 */
const ERASE = {
  x0: 268, x1: 1334, y0: 124, y1: 690,   // 主区（下界止于窗杆之前）
  x1b: 450, y1b: 762,                    // 右侧延伸区（口号与投影）
  yTop: 100,                             // 上端点采样行（纯墙）
  yBotL: 660, yBotR: 764, blendTo: 530   // 下端点行：左 676 → 右侧 764，530 之后固定
};

function eraseBrandBlock(data, w, h) {
  const at = (x, y) => (y * w + x) * 3;
  const px = (x, y) => { const i = at(x, y); return [data[i], data[i + 1], data[i + 2]]; };
  const isWall = (x, y) => {
    const c = px(x, y);
    const s = Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
    const l = (c[0] + c[1] + c[2]) / 3;
    return l > 186 && l < 250 && s > 35 && s < 105;
  };
  const safe = (x, y) => {
    if (isWall(x, y)) return px(x, y);
    for (let r = 1; r <= 90; r++) {
      if (isWall(x + r, y)) return px(x + r, y);
      if (isWall(x - r, y)) return px(x - r, y);
    }
    return px(x, y);
  };
  /* 端点序列：不合格的列不是「就近抓一个替身」，而是沿 x 在左右最近的合格列之间线性插值。
   * 就近抓替身看起来更省事，实测会在窗杆边缘产生 4px 周期的左右横跳（x=384 抓右边、
   * x=388 抓左边），插值出来就是墙上一道 20 级的花纹 —— 比留一小块脏更难看。 */
  const endpoints = (yOf) => {
    const n = E.x1 - E.x0 + 1;
    const arr = new Float64Array(n * 3);
    const ok = new Uint8Array(n);
    for (let x = E.x0; x <= E.x1; x++) {
      const y = yOf(x), c = px(x, y), i = x - E.x0;
      ok[i] = isWall(x, y) ? 1 : 0;
      arr[i * 3] = c[0]; arr[i * 3 + 1] = c[1]; arr[i * 3 + 2] = c[2];
    }
    for (let i = 0; i < n; i++) {
      if (ok[i]) continue;
      let l = i - 1; while (l >= 0 && !ok[l]) l--;
      let r = i + 1; while (r < n && !ok[r]) r++;
      if (l < 0 && r >= n) continue;
      const A = l < 0 ? r : l, B = r >= n ? l : r;
      const t = (l < 0) ? 1 : (r >= n) ? 0 : (i - l) / (r - l);
      for (let k = 0; k < 3; k++) {
        arr[i * 3 + k] = arr[A * 3 + k] * (1 - t) + arr[B * 3 + k] * t;
      }
    }
    return arr;
  };
  const E = ERASE;
  const inside = (x, y) =>
    (x >= E.x0 && x <= E.x1b && y >= E.y0 && y <= E.y1) ||
    (x > E.x1b && x <= E.x1 && y >= E.y0 && y <= E.y1b);
  const distIn = (x, y) => {
    for (let r = 1; r <= 11; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) if (!inside(x + dx, y + dy)) return r;
      }
    }
    return 11;
  };
  const yBot = (x) => {
    if (x <= E.x1b) return E.yBotL;
    if (x >= E.blendTo) return E.yBotR;
    const t = (x - E.x1b) / (E.blendTo - E.x1b);
    return Math.round(E.yBotL + (E.yBotR - E.yBotL) * t * t * (3 - 2 * t));
  };

  let seed = 20261202;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };

  /* 端点再走一遍 5 列中值滤波：上面那步保证了「没有跳变」，这一步把剩下的单列毛刺（JPEG
   * 前就有的 1~2 级噪点）压平 —— 逐列插值对端点的噪声是「整列放大」的，2 级噪声会变成
   * 一道看得见的竖纹。真实横向渐变是同向的，中值滤波不会动它。 */
  const medFilter = (src, R) => {
    const dst = new Float64Array(src.length);
    const buf = [];
    for (let x = E.x0; x <= E.x1; x++) {
      const i = x - E.x0;
      for (let k = 0; k < 3; k++) {
        buf.length = 0;
        for (let d = -R; d <= R; d++) {
          const j = Math.max(0, Math.min(E.x1 - E.x0, i + d));
          buf.push(src[j * 3 + k]);
        }
        buf.sort((p, q) => p - q);
        dst[i * 3 + k] = buf[buf.length >> 1];
      }
    }
    return dst;
  };
  const cTop = medFilter(endpoints(() => E.yTop), 2);
  const cBot = medFilter(endpoints(yBot), 6);

  for (let x = E.x0; x <= E.x1; x++) {
    const yb = yBot(x), i = x - E.x0;
    const ct = [cTop[i * 3], cTop[i * 3 + 1], cTop[i * 3 + 2]];
    const cb = [cBot[i * 3], cBot[i * 3 + 1], cBot[i * 3 + 2]];
    const yEnd = x <= E.x1b ? E.y1 : E.y1b;
    for (let y = E.y0; y <= yEnd; y++) {
      if (!inside(x, y)) continue;
      const t = (y - E.yTop) / (yb - E.yTop);
      const a = Math.min(1, distIn(x, y) / 11);   // 边缘羽化回原像素，台阶不成硬边
      for (let k = 0; k < 3; k++) {
        const v = ct[k] * (1 - t) + cb[k] * t + rnd() * 1.1;
        const o = (y * w + x) * 3 + k;
        data[o] = Math.round(v * a + data[o] * (1 - a));
      }
    }
  }
}

function buildBoot(srcFile, dst) {
  const { w, h, data } = decodeRGB(srcFile);
  const at = (x, y) => (y * w + x) * 3;
  const r = (SLOT.y1 - SLOT.y0 + 1) / 2;      // 内槽是纯胶囊（高 52，两端半圆 r=26）

  eraseBrandBlock(data, w, h);

  /* 内槽整段重刷：原先只覆盖「金色像素」，结果填充右端那圈 1px 抗锯齿
   * （金色和奶油混出来的中间色）留成一道淡淡的弧，左圆头也留了一滴金。
   * 现在按胶囊形状整段覆盖，抗锯齿边缘一起抹掉，不留痕。 */
  for (let y = SLOT.y0; y <= SLOT.y1; y++) {
    let sum = [0, 0, 0], n = 0;
    for (let x = 1000; x <= 1175; x++) {
      const i = at(x, y);
      sum[0] += data[i]; sum[1] += data[i + 1]; sum[2] += data[i + 2]; n++;
    }
    const col = sum.map(v => v / n);
    /* 胶囊圆头：上下两端按圆弧收窄这一行的有效 x 区间 */
    let xl = SLOT.x0, xr = SLOT.x1;
    for (const cy of [SLOT.y0 + r, SLOT.y1 - r]) {
      const dy = Math.abs(y - cy);
      if (dy < r) {
        const cut = r - Math.sqrt(Math.max(0, r * r - dy * dy));
        xl = Math.max(xl, SLOT.x0 + cut); xr = Math.min(xr, SLOT.x1 - cut);
      }
    }
    for (let x = Math.ceil(xl); x <= Math.floor(xr); x++) {
      const i = at(x, y);
      data[i] = col[0]; data[i + 1] = col[1]; data[i + 2] = col[2];
    }
  }

  /* (b) 百分比数字：那一小块是平木地板，按行在左右两侧之间线性插值即可，
   *     纹理是横向木纹，插值后看不出补丁。 */
  for (let y = PCT.y0; y <= PCT.y1; y++) {
    const iL = at(PCT.x0 - 12, y), iR = at(PCT.x1 + 12, y);
    const cL = [data[iL], data[iL + 1], data[iL + 2]];
    const cR = [data[iR], data[iR + 1], data[iR + 2]];
    const span = (PCT.x1 - PCT.x0) + 1;
    for (let x = PCT.x0; x <= PCT.x1; x++) {
      const t = (x - PCT.x0) / span;
      const i = at(x, y);
      for (let k = 0; k < 3; k++) data[i + k] = Math.round(cL[k] * (1 - t) + cR[k] * t);
    }
  }

  encodeJPEG(data, w, h, 4, dst);
  return { w, h, bytes: fs.statSync(dst).size };
}

/* ---------------- 3. 主页背景 ---------------- */
function buildHome(srcFile, dst) {
  const { w, h, data } = decodeRGB(srcFile);
  encodeJPEG(data, w, h, 4, dst);
  return { w, h, bytes: fs.statSync(dst).size };
}

/* ---------------- 4. 墙面背景（关卡页 / 对局页） ----------------
 * 这两张的共同要求是「清晰」：不铺色罩、不做 Ken Burns、不加光斑（drawBg 里已按
 * mode 关掉）。这里负责的是源图侧的清晰度 —— cover 铺满细长屏必然要放大，而
 * 运行期 drawImage 的双线性插值会把线稿的描边糊成软边，所以放大放在构建期做，
 * 用 lanczos 保留高频，再用一次很轻的 unsharp 把放大后的软边收回来。
 *
 * 目标宽度按「运行时只缩不放」反推：cover 缩放系数 = max(750/W, 1624/H)。
 *   · level 768×1360 → 1.194 倍（细长屏）→ 输出 920 宽，运行期 0.82~1.00
 *   · play 1536×2752 → 0.590 倍 → 已是 2x，原样输出，运行期只缩
 * unsharp 只用 5×5 / 0.6，再高会在色块边缘rings（线稿的棕色描边最敏感）。 */
function buildWall(srcFile, dst, targetW, q, sharpen) {
  const { w, h } = probe(srcFile);
  const vf = [];
  if (targetW && targetW !== w) {
    const targetH = Math.round(h * targetW / w);
    vf.push(`scale=${targetW}:${targetH}:flags=lanczos`);
  }
  if (sharpen) vf.push('unsharp=5:5:' + sharpen + ':5:5:0');
  const args = ['-y', '-loglevel', 'error', '-i', srcFile];
  if (vf.length) args.push('-vf', vf.join(','));
  args.push('-q:v', String(q), '-pix_fmt', 'yuvj420p', dst);
  execFileSync(FF, args);
  const out = probe(dst);
  return { w: out.w, h: out.h, bytes: fs.statSync(dst).size };
}

/* ---------------- 主流程 ---------------- */
/* v0.114：encodePNG 出来的是真彩色 RGBA —— logo 大面积柔和渐变 + 奶油描边，
 * 一个像素要 1.14 字节，1000×589 就是 653KB。主包硬限 4MB，加了主页曲以后
 * 只剩 230KB 余量，这张图必须瘦下来。分辨率不能降（加载页按
 * BOOT_ART.logo.w=1000 图像像素换算，1080×2400 机型要画 882px，1440 宽的
 * 话 1176px，本来就在放大），所以走调色板量化：256 色 + 抖动，体积 -90%，
 * 2 倍放大肉眼无色带。细节见 tools/opt_png.py 的头注释。
 * 这里是个「构建期闸门」：以后谁重跑这个脚本，产出的 logo.png 仍会是瘦的，
 * 不会悄悄把主包重新顶到 4MB 边缘。python 不在时只告警、不中断构建。 */
function slimLogo(dst) {
  const py = path.join(__dirname, '..', 'opt_png.py');
  if (!fs.existsSync(py)) return 'logo.png      跳过瘦身（找不到 tools/opt_png.py）';
  const r = require('child_process').spawnSync('python', [py, dst, '--min-kb', '100'], { encoding: 'utf8' });
  if (r.error || r.status !== 0) {
    return 'logo.png      瘦身失败（' + (r.error ? r.error.message : ('exit ' + r.status)) + '），仍是真彩色大图';
  }
  return '→ ' + String(r.stdout || '').trim();
}

function run() {
  /* 源图从 assets/img 挪进 src/，和既有素材一个规矩：src 不进包，产物才进包 */
  const pick = (k) => {
    const inSrc = path.join(SRC, `${k}_${BATCH[k]}.png`);
    if (fs.existsSync(inSrc)) return inSrc;
    const dropped = path.join(IMG, DROP[k]);
    if (!fs.existsSync(dropped)) throw new Error(`找不到源图：${DROP[k]}`);
    if (!fs.existsSync(SRC)) fs.mkdirSync(SRC, { recursive: true });
    fs.renameSync(dropped, inSrc);
    return inSrc;
  };

  const log = [];
  const logo = buildLogo(pick('logo'), path.join(IMG, 'logo.png'));
  log.push(`logo.png      ${logo.w}×${logo.h}  ${(logo.bytes / 1024).toFixed(0)} KB`);
  log.push(slimLogo(path.join(IMG, 'logo.png')));
  const boot = buildBoot(pick('boot'), path.join(IMG, 'boot_bg.jpg'));
  log.push(`boot_bg.jpg   ${boot.w}×${boot.h}  ${(boot.bytes / 1024).toFixed(0)} KB`);
  const home = buildHome(pick('home'), path.join(IMG, 'home_bg.jpg'));
  log.push(`home_bg.jpg   ${home.w}×${home.h}  ${(home.bytes / 1024).toFixed(0)} KB`);
  const level = buildWall(pick('level'), path.join(IMG, 'level_wall.jpg'), 920, 3, 0.35);
  log.push(`level_wall.jpg ${level.w}×${level.h}  ${(level.bytes / 1024).toFixed(0)} KB`);
  const play = buildWall(pick('play'), path.join(IMG, 'play_wall.jpg'), 0, 4, 0);
  log.push(`play_wall.jpg ${play.w}×${play.h}  ${(play.bytes / 1024).toFixed(0)} KB`);

  /* 同步进两个交付包 */
  const FILES = ['logo.png', 'boot_bg.jpg', 'home_bg.jpg', 'level_wall.jpg', 'play_wall.jpg'];
  for (const rel of OUT) {
    const dir = path.join(ROOT, rel);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    for (const f of FILES) fs.copyFileSync(path.join(IMG, f), path.join(dir, f));
  }
  console.log(log.join('\n'));
  console.log('→ 已同步到 miniprogram/assets/img 与 preview/assets/img');
}

run();
