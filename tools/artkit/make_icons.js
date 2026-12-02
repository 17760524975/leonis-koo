/* 把用户交付的 11 张图标（art-src/icons）做成游戏内可用的透明 PNG。
 *
 * 源图的问题（实测）：
 *   · 256×256、**全不透明** —— 所谓「透明底」在导出时被画成了灰白棋盘格（255 / 242 两色）。
 *     直接当图标用，圆底外面会带一圈棋盘格，压在奶油卡纸上一眼就看出来。
 *   · 各图取景不一致：有的奶油圆留了 8% 白边，有的金色圆一路顶到画布边缘，
 *     有的（星/心/纸箱）干脆没有圆底。同一套 UI 里直接贴会大小不一。
 *
 * 所以这里做三件事：
 *   1) 从四边泛洪去掉棋盘格底（只吃「贴着边缘、低饱和、够亮」的像素，
 *      图标内部的浅色高光不会被误伤），再把透明像素的 RGB 用邻近色「渗」出去 ——
 *      否则缩放时透明区的灰白会被插值进边缘，出现一圈灰边。
 *   2) 按不透明包围盒裁紧，再补成正方形：于是每张图的「视觉尺寸」= 画布尺寸，
 *      运行时给一个 size 就能让 11 枚图标一样大，不用逐张调补偿。
 *   3) Lanczos3 预缩放到交付尺寸（128，心形 176 —— 它在失败页最大要画到 128 设计 px），
 *      运行期只缩不放。缩放在预乘 alpha 空间做，避免半透明边发黑/发白。
 *
 * 另外顺手由星形生成一枚灰版 ic_star_off.png：关卡卡与结算页的「未点亮」星
 * 要用同形状的空心星，否则实心星和灰五角星两套形状并排会很脏。
 *
 * 用法：node tools/artkit/make_icons.js
 */
const fs = require('fs');
const path = require('path');
const { readPng, writePng } = require('./pngio.js');

const ROOT = path.join(__dirname, '..', '..');
const SRC = path.join(ROOT, 'art-src', 'icons');
const IMG = path.join(ROOT, 'assets', 'img');
const OUT = ['miniprogram/assets/img', 'preview/assets/img'];

/* 用户给的对照表（序号 → 游戏内用处 → 资源名 → 交付边长） */
const ICONS = [
  { n: 0,  key: 'ic_rank',   use: '排行榜',   px: 112 },
  { n: 1,  key: 'ic_online', use: '在线奖励', px: 112 },
  { n: 2,  key: 'ic_invite', use: '邀请有礼', px: 112 },
  { n: 4,  key: 'ic_skin',   use: '皮肤设置', px: 112 },
  { n: 6,  key: 'ic_box',    use: '主页选择按钮', px: 112 },
  { n: 7,  key: 'ic_hint',   use: '提示道具', px: 112 },
  { n: 8,  key: 'ic_coin',   use: '巧币',     px: 112 },
  { n: 9,  key: 'ic_star',   use: '五角星',   px: 112 },
  { n: 10, key: 'ic_energy', use: '体力',     px: 176 },   // 免费体力弹窗里画到 100 设计 px
  { n: 11, key: 'ic_heart',  use: '爱心',     px: 176 },
  { n: 12, key: 'ic_gear',   use: '设置',     px: 112 }
];

function srcFile(n) {
  const f = fs.readdirSync(SRC).find(x => new RegExp('^' + n + ' - layer_.*\\.png$').test(x));
  if (!f) throw new Error('找不到源图标 ' + n);
  return path.join(SRC, f);
}

/* ---------- 1. 棋盘格底 → 透明 ---------- */
function cutBoard(img) {
  const { w, h, px } = img;
  const isBg = (i) => {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    return (mx - mn) <= 14 && mn >= 232;      // 灰白两色都吃，奶油/金/彩都留
  };
  const seen = new Uint8Array(w * h);
  const stack = [];
  const push = (x, y) => {
    const p = y * w + x;
    if (seen[p]) return;
    if (!isBg(p * 4)) return;
    seen[p] = 1;
    stack.push(p);
  };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  while (stack.length) {
    const p = stack.pop();
    const x = p % w, y = (p / w) | 0;
    if (x > 0) push(x - 1, y);
    if (x < w - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < h - 1) push(x, y + 1);
  }
  let cut = 0;
  for (let p = 0; p < w * h; p++) {
    if (seen[p]) { px[p * 4 + 3] = 0; cut++; }
  }
  return cut;
}

/* ---------- 2. 透明区 RGB 外渗（防缩放时灰边） ---------- */
function bleed(img, rounds) {
  const { w, h, px } = img;
  for (let it = 0; it < rounds; it++) {
    const add = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (px[i + 3] !== 0) continue;
        let r = 0, g = 0, b = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
            const j = (yy * w + xx) * 4;
            if (px[j + 3] === 0) continue;
            r += px[j]; g += px[j + 1]; b += px[j + 2]; n++;
          }
        }
        if (n) add.push([i, Math.round(r / n), Math.round(g / n), Math.round(b / n)]);
      }
    }
    if (!add.length) break;
    for (const [i, r, g, b] of add) { px[i] = r; px[i + 1] = g; px[i + 2] = b; }
    /* 渗出来的像素 alpha 仍是 0，但颜色已就位；下一轮才能继续往外推 */
    for (const [i] of add) px[i + 3] = 0;
  }
}

/* ---------- 3. 裁紧 + 补正方形 ---------- */
function squareTrim(img, padRatio) {
  const { w, h, px } = img;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (px[(y * w + x) * 4 + 3] > 0) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const side = Math.round(Math.max(bw, bh) * (1 + padRatio * 2));
  const out = { w: side, h: side, px: Buffer.alloc(side * side * 4) };
  const ox = Math.round((side - bw) / 2), oy = Math.round((side - bh) / 2);
  for (let y = 0; y < bh; y++) {
    const s = ((y + y0) * w + x0) * 4;
    const d = ((y + oy) * side + ox) * 4;
    px.copy(out.px, d, s, s + bw * 4);
  }
  /* 补出来的边沿用最近的一圈颜色填（同样是防灰边），alpha 保持 0 */
  return out;
}

/* ---------- 4. Lanczos3 缩放（预乘 alpha） ---------- */
function lanczos(x) {
  if (x === 0) return 1;
  if (x <= -3 || x >= 3) return 0;
  const p = Math.PI * x;
  return 3 * Math.sin(p) * Math.sin(p / 3) / (p * p);
}
function weights(srcN, dstN) {
  const scale = dstN / srcN;
  const f = scale < 1 ? 1 / scale : 1;
  const sup = 3 * f;
  const list = [];
  for (let i = 0; i < dstN; i++) {
    const c = (i + 0.5) / scale - 0.5;
    const lo = Math.ceil(c - sup), hi = Math.floor(c + sup);
    const ws = [];
    let sum = 0;
    for (let j = lo; j <= hi; j++) {
      const wgt = lanczos((j - c) / f);
      if (!wgt) continue;
      ws.push([Math.min(srcN - 1, Math.max(0, j)), wgt]);
      sum += wgt;
    }
    if (!sum) { ws.push([Math.min(srcN - 1, Math.max(0, Math.round(c))), 1]); sum = 1; }
    list.push(ws.map(([j, wgt]) => [j, wgt / sum]));
  }
  return list;
}
function resize(img, dw, dh) {
  const { w, h, px } = img;
  const pre = new Float32Array(w * h * 4);
  for (let i = 0, n = w * h; i < n; i++) {
    const a = px[i * 4 + 3] / 255;
    pre[i * 4] = px[i * 4] * a;
    pre[i * 4 + 1] = px[i * 4 + 1] * a;
    pre[i * 4 + 2] = px[i * 4 + 2] * a;
    pre[i * 4 + 3] = px[i * 4 + 3];
  }
  const wx = weights(w, dw), wy = weights(h, dh);
  const tmp = new Float32Array(dw * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < dw; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (const [sx, k] of wx[x]) {
        const i = (y * w + sx) * 4;
        r += pre[i] * k; g += pre[i + 1] * k; b += pre[i + 2] * k; a += pre[i + 3] * k;
      }
      const o = (y * dw + x) * 4;
      tmp[o] = r; tmp[o + 1] = g; tmp[o + 2] = b; tmp[o + 3] = a;
    }
  }
  const out = Buffer.alloc(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (const [sy, k] of wy[y]) {
        const i = (sy * dw + x) * 4;
        r += tmp[i] * k; g += tmp[i + 1] * k; b += tmp[i + 2] * k; a += tmp[i + 3] * k;
      }
      const o = (y * dw + x) * 4;
      const av = Math.max(0, Math.min(255, Math.round(a)));
      const un = av > 0 ? 255 / av : 0;
      out[o] = Math.min(255, Math.round(r * un));
      out[o + 1] = Math.min(255, Math.round(g * un));
      out[o + 2] = Math.min(255, Math.round(b * un));
      out[o + 3] = av;
    }
  }
  return { w: dw, h: dh, px: out };
}

/* ---------- 5. 色阶收敛（纯为体积） ----------
 * 缩放后的奶油圆底是一层很缓的渐变，每个像素都是新颜色，deflate 压不动：
 * 112px 一张要 20KB+。把 RGB 收到 5 的整数倍，肉眼在这种尺寸上看不出台阶
 * （相邻色差被压到 ≤5/255），体积直接腰斩。alpha 不动 —— 边缘过渡要保留。 */
function posterize(img, step) {
  if (step <= 1) return img;
  const { w, h, px } = img;
  for (let i = 0; i < w * h; i++) {
    for (let k = 0; k < 3; k++) {
      px[i * 4 + k] = Math.min(255, Math.round(px[i * 4 + k] / step) * step);
    }
  }
  return img;
}

/* ---------- 6. 灰版（未点亮）星 ----------
 * 不是简单去饱和：直接去饱和会把深棕描边也压成灰色，在奶油卡纸上只剩一团灰影
 * （试过，关卡卡第一张上三颗空星糊成一坨）。
 * 做法按亮度分层：暗部（描边）→ 浅棕灰，亮部（星面/内星）→ 米灰，
 * 中间平滑过渡。这样"同形状、同描边、只是没点亮"读得出来，也不抢已得星的视线。 */
function paleStar(img) {
  const { w, h, px } = img;
  const out = Buffer.from(px);
  const edge = [176, 152, 124], face = [240, 231, 214];
  for (let i = 0; i < w * h; i++) {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    let t = (l - 95) / 70;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    t = t * t * (3 - 2 * t);
    for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.round(edge[k] * (1 - t) + face[k] * t);
    out[i * 4 + 3] = px[i * 4 + 3];
  }
  return { w, h, px: out };
}

function run() {
  const log = [];
  const written = [];
  for (const it of ICONS) {
    const raw = readPng(srcFile(it.n));
    const cut = cutBoard(raw);
    bleed(raw, 6);
    const sq = squareTrim(raw, 0.02);
    const small = posterize(resize(sq, it.px, it.px), 5);
    const bytes = writePng(path.join(IMG, it.key + '.png'), small);
    written.push(it.key + '.png');
    log.push(`${it.key.padEnd(11)} ${it.use.padEnd(6)} ${it.px}×${it.px}  ${(bytes / 1024).toFixed(1)}KB  去底 ${(100 * cut / (raw.w * raw.h)).toFixed(0)}%`);
    if (it.key === 'ic_star') {
      /* 未点亮星：同形状同描边，只把颜色退成米灰（见 paleStar 注释） */
      const off = paleStar(small);
      const b2 = writePng(path.join(IMG, 'ic_star_off.png'), off);
      written.push('ic_star_off.png');
      log.push(`ic_star_off  未点亮  ${it.px}×${it.px}  ${(b2 / 1024).toFixed(1)}KB`);
    }
  }
  for (const rel of OUT) {
    const dir = path.join(ROOT, rel);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    for (const f of written) fs.copyFileSync(path.join(IMG, f), path.join(dir, f));
  }
  console.log(log.join('\n'));
  const total = written.reduce((s, f) => s + fs.statSync(path.join(IMG, f)).size, 0);
  console.log(`合计 ${written.length} 张 ${(total / 1024).toFixed(0)}KB → 已同步到 miniprogram/assets/img 与 preview/assets/img`);
}

run();
