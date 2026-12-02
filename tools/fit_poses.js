/* 从录屏截图中逐块拟合七巧板位姿，得到「玩家实际摆法」的精确多边形。
 *
 * 为什么不能用颜色掩码直接当多边形：板件有斜面高光 + 深棕描边，
 * 掩码比真实边界大约 3%（线性），拿它做对称差会凭空多出 14% 面积。
 * 所以这里按「形状拟合」来：已知每块板的精确形状，对每种颜色块搜索
 * 转角 + 平移，取 Dice 最高的一组，得到的是精确多边形而非像素团。
 *
 * 用法：node tools/fit_poses.js <png> <setId> <levelId>
 */
const path = require('path');
const { readPng } = require('./png.js');
const G = require('../js/geom.js');
const C = require('../js/config.js');
require('../js/levels.js');

const file = process.argv[2] || './tools/out/v077v/f46.png';
const setId = process.argv[3] || 'tangram7';
const lvId = +(process.argv[4] || 3);

const S = global.TANGRAM_SETS[setId];
const ds = S.dataset, U = ds.unitScale;
const PIECES = Object.keys(ds.pieces);
const LOCAL = {};
PIECES.forEach(function (id) {
  LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(function (v) { return [v[0] * U, v[1] * U]; });
});

const img = readPng(file);
const s = (C.LAYOUT.BOARD.size / 1000) * (img.w / C.DESIGN.w);   // px / 世界单位

/* 参考色（录屏里板件的代表色） */
const REF = {
  blue: [72, 157, 218], orange: [252, 132, 88], teal: [73, 193, 183],
  green: [102, 195, 137], pink: [241, 117, 157], purple: [157, 113, 228],
  yellow: [252, 193, 72]
};

/* 按「色度」分类（除以亮度），对明暗渐变免疫 */
function chroma(r, g, b) {
  const t = r + g + b || 1;
  return [r / t, g / t, b / t];
}
const REFC = {};
Object.keys(REF).forEach(function (k) { REFC[k] = chroma(REF[k][0], REF[k][1], REF[k][2]); });

/* RY0=350：避开左上角关卡卡片（上面的胶带是黄的，会把 yellow 色块污染） */
const RX0 = 8, RX1 = img.w - 8, RY0 = 350, RY1 = Math.min(img.h, 890);
const blobs = {};
Object.keys(REF).forEach(function (k) { blobs[k] = []; });
for (let y = RY0; y < RY1; y++) {
  for (let x = RX0; x < RX1; x++) {
    const i = (y * img.w + x) * 3;
    const r = img.px[i], g = img.px[i + 1], b = img.px[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx - mn < 45 || mx < 80) continue;
    const c = chroma(r, g, b);
    let best = null, bd = 1e9;
    Object.keys(REFC).forEach(function (k) {
      const rc = REFC[k];
      const d = (c[0] - rc[0]) ** 2 + (c[1] - rc[1]) ** 2 + (c[2] - rc[2]) ** 2;
      if (d < bd) { bd = d; best = k; }
    });
    if (bd < 0.012) blobs[best].push([x, y]);
  }
}
Object.keys(blobs).forEach(function (k) {
  const arr = blobs[k];
  /* 抽稀，拟合用不到全部像素 */
  const step = Math.max(1, Math.floor(arr.length / 900));
  const thin = [];
  for (let i = 0; i < arr.length; i += step) thin.push(arr[i]);
  blobs[k] = { all: arr, thin: thin };
  console.log('色块', k.padEnd(7), arr.length + ' px');
});

function rotPoly(poly, deg) {
  const a = deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
  return poly.map(function (v) { return [v[0] * ca - v[1] * sa, v[0] * sa + v[1] * ca]; });
}
function polyAreaPx(poly) { return Math.abs(G.area(poly)); }

/* 某块板在 (角度, 平移) 下与某色块的 Dice */
function dice(piecePoly, pts) {
  let inside = 0;
  for (let i = 0; i < pts.length; i++) {
    if (G.pointInPoly(pts[i], piecePoly)) inside++;
  }
  const blobArea = inside / (pts.length) * 1;   // 仅比例
  return { inside: inside, ratio: inside / pts.length };
}

function fit(pieceId, colorKey) {
  const local = LOCAL[pieceId];
  const blob = blobs[colorKey];
  if (!blob || blob.all.length < 120) return null;
  const pts = blob.thin;
  const areaPx = G.area(local) * s * s;      // 该板在屏幕上的真实面积
  const blobArea = blob.all.length;
  /* 用质心对齐：板的质心 → 色块质心 */
  let bx = 0, by = 0;
  blob.all.forEach(function (p) { bx += p[0]; by += p[1]; });
  bx /= blob.all.length; by /= blob.all.length;

  let best = null;
  for (let deg = 0; deg < 360; deg += 2) {
    const rp = rotPoly(local.map(function (v) { return [v[0] * s, v[1] * s]; }), deg);
    /* 局部坐标原点 = 面积质心，旋转后仍是 (0,0)，所以平移量就是色块质心 */
    const moved = rp.map(function (v) { return [v[0] + bx, v[1] + by]; });
    let inside = 0;
    for (let i = 0; i < pts.length; i++) if (G.pointInPoly(pts[i], moved)) inside++;
    const recall = inside / pts.length;               // 色块被覆盖比例
    const prec = (inside / pts.length) * blobArea / areaPx;  // 板落在色块内的比例（近似）
    const diceV = 2 * recall * prec / (recall + prec + 1e-9);
    if (!best || diceV > best.dice) best = { deg: deg, dice: diceV, recall: recall, prec: prec, cx: bx, cy: by };
  }
  /* 细化 */
  for (let deg = best.deg - 2; deg <= best.deg + 2; deg += 0.5) {
    const rp = rotPoly(local.map(function (v) { return [v[0] * s, v[1] * s]; }), deg);
    const moved = rp.map(function (v) { return [v[0] + bx, v[1] + by]; });
    let inside = 0;
    for (let i = 0; i < pts.length; i++) if (G.pointInPoly(pts[i], moved)) inside++;
    const recall = inside / pts.length;
    const prec = (inside / pts.length) * blobArea / areaPx;
    const diceV = 2 * recall * prec / (recall + prec + 1e-9);
    if (diceV > best.dice) best = { deg: deg, dice: diceV, recall: recall, prec: prec, cx: bx, cy: by };
  }
  return best;
}

/* 全组合打分，贪心一对一 */
const scores = [];
PIECES.forEach(function (pid) {
  Object.keys(blobs).forEach(function (ck) {
    if (blobs[ck].all.length < 200) return;
    const f = fit(pid, ck);
    if (f) scores.push({ pid: pid, ck: ck, f: f });
  });
});
scores.sort(function (a, b) { return b.f.dice - a.f.dice; });

const usedP = {}, usedC = {}, chosen = {};
scores.forEach(function (sc) {
  if (usedP[sc.pid] || usedC[sc.ck]) return;
  usedP[sc.pid] = 1; usedC[sc.ck] = 1; chosen[sc.pid] = sc;
});
console.log('\n=== 拟合结果 ===');
PIECES.forEach(function (pid) {
  const sc = chosen[pid];
  if (!sc) { console.log(pid, '未匹配'); return; }
  console.log(pid.padEnd(3), '色块', sc.ck.padEnd(7), '角', String(sc.f.deg).padStart(6),
    ' dice', sc.f.dice.toFixed(3), ' recall', sc.f.recall.toFixed(3), ' prec', sc.f.prec.toFixed(3));
});

/* 输出世界坐标多边形（按掩码质心对齐到画布中心，判定期本来也会重新居中） */
let mx = 0, my = 0, mn = 0;
Object.keys(blobs).forEach(function (k) {
  blobs[k].all.forEach(function (p) { mx += p[0]; my += p[1]; mn++; });
});
mx /= mn; my /= mn;
const out = [];
PIECES.forEach(function (pid) {
  const sc = chosen[pid];
  if (!sc) return;
  const local = LOCAL[pid];
  const rp = rotPoly(local.map(function (v) { return [v[0] * s, v[1] * s]; }), sc.f.deg);
  const world = rp.map(function (v) {
    const px = v[0] + sc.f.cx, py = v[1] + sc.f.cy;
    return [(px - mx) / s + 500, (py - my) / s + 500];
  });
  out.push({ id: pid, poly: world, angle: sc.f.deg });
});
/* 落到 fixtures（入库）：v0.78 的验收脚本要用这份真实摆法当回归样本。
 * tools/out/ 是被 gitignore 的临时目录，放那儿新克隆就跑不了。 */
const outDir = path.join(__dirname, 'fixtures');
if (!require('fs').existsSync(outDir)) require('fs').mkdirSync(outDir);
require('fs').writeFileSync(path.join(outDir, 'v078_lv3_players_moves.json'),
  JSON.stringify(out, null, 1));
console.log('\n写出 tools/fixtures/v078_lv3_players_moves.json');
