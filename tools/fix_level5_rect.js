/* v0.75 修复：七巧板几何章第 5 关（凹六边形）与第 6 关（凹七边形）是同一个形
 *
 * 用户实测截图：关卡页第 5、6 张卡片图案一模一样。数据核对也确实如此 ——
 * 两关的 outline 只差「顶边压低了 23.29、末尾多插一个共线点」，肉眼完全分不出，
 * 玩家连着两关拼同一个东西。
 *
 * 修法：把第 5 关整个换成长方形（七巧板经典 2:1 长方形，短边 2√2 u、长边 4√2 u，面积 16u²）。
 * 这个形由两条 2√2 正方形拼成：左半是两块大三角，右半是剩下五块，
 * 所以「照着卡片拼」是能被精确复现的，不是画出来的假轮廓。
 *
 * 拼法怎么来的：tools/solve_poly.js 在对角坐标系里解
 * （长边 4√2、短边 2√2 的矩形转 45° 后顶点正好落在整点上），
 * 解出来 144 套精确解，这里固定用其中「零翻面」的一套，再整体回转 -45° 摆正。
 *
 * 幂等：已经是长方形就只做校验，不重复写文件。
 * 用法：node tools/fix_level5_rect.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'js/levels.js');

const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
require(path.join(ROOT, 'js/levels.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));

const ID = 5;
const NAME = '长方形';
const DS = globalThis.TANGRAM_SETS.tangram7;
const UNIT = DS.dataset.unitScale;
const LOCAL = {};
for (const id in DS.dataset.pieces) {
  LOCAL[id] = G.makeLocal(DS.dataset.pieces[id].base).map(function (v) { return [v[0] * UNIT, v[1] * UNIT]; });
}

/* ---- 对角坐标系里的解（tools/solve_poly.js 输出，零翻面那套） ----
 * 目标矩形顶点：(0,2) (2,0) (6,4) (4,6)  —— 短边 2√2、长边 4√2 */
const DIAG = [
  { id: 'T1', x: 4 / 3, y: 2, angle: 90, flipped: false },
  { id: 'T2', x: 8 / 3, y: 2, angle: 270, flipped: false },
  { id: 'T3', x: 14 / 3, y: 10 / 3, angle: 270, flipped: false },
  { id: 'S', x: 3, y: 4, angle: 0, flipped: false },
  { id: 'T4', x: 11 / 3, y: 3, angle: 90, flipped: false },
  { id: 'T5', x: 4, y: 16 / 3, angle: 0, flipped: false },
  { id: 'P', x: 4.5, y: 4.5, angle: 0, flipped: false }
];
const DIAG_CORNERS = [[0, 2], [2, 0], [6, 4], [4, 6]];

/* ---- 1. 对角坐标 → 摆正（回转 -45°）→ 世界坐标 ---- */
const C45 = Math.SQRT1_2;
function rotMinus45(v) { return [(v[0] + v[1]) * C45, (v[1] - v[0]) * C45]; }

const diagPolys = DIAG.map(function (st) {
  return { id: st.id, poly: G.toWorld(LOCAL[st.id], { x: st.x * UNIT, y: st.y * UNIT, angle: st.angle, flipped: st.flipped }),
    angle: st.angle, flipped: st.flipped };
});
const rotated = diagPolys.map(function (q) { return q.poly.map(rotMinus45); });

/* 顶点同样先乘 UNIT 再回转，跟板件保持同一量纲（世界单位） */
const corners = DIAG_CORNERS.map(function (v) { return rotMinus45([v[0] * UNIT, v[1] * UNIT]); });
let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
corners.forEach(function (v) {
  x0 = Math.min(x0, v[0]); x1 = Math.max(x1, v[0]);
  y0 = Math.min(y0, v[1]); y1 = Math.max(y1, v[1]);
});
/* 摆正后必须真的是轴对齐矩形：四条边都要落在 bbox 上 */
corners.forEach(function (v) {
  const onX = Math.abs(v[0] - x0) < 1e-9 || Math.abs(v[0] - x1) < 1e-9;
  const onY = Math.abs(v[1] - y0) < 1e-9 || Math.abs(v[1] - y1) < 1e-9;
  if (!onX || !onY) throw new Error('回转 -45° 后不是轴对齐矩形：' + JSON.stringify(v));
});

const ox = 500 - (x0 + x1) / 2, oy = 500 - (y0 + y1) / 2;   // 居中对到 (500,500)
const WORLD = rotated.map(function (poly) {
  return poly.map(function (v) { return [+(v[0] + ox).toFixed(2), +(v[1] + oy).toFixed(2)]; });
});
const outline = [
  [+(x0 + ox).toFixed(2), +(y0 + oy).toFixed(2)],
  [+(x1 + ox).toFixed(2), +(y0 + oy).toFixed(2)],
  [+(x1 + ox).toFixed(2), +(y1 + oy).toFixed(2)],
  [+(x0 + ox).toFixed(2), +(y1 + oy).toFixed(2)]
];

/* ---- 2. 内部共用边 → splitLines（档位一的分割线提示） ---- */
function segDir(a, b) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
}
function sharedSeg(e1, e2) {
  const [a1, b1] = e1, [a2, b2] = e2;
  const d1 = segDir(a1, b1), d2 = segDir(a2, b2);
  if (Math.abs(d1[0] * d2[1] - d1[1] * d2[0]) > 1e-6) return null;         // 不平行
  /* 共线：a2 到直线(a1,b1) 的距离 */
  const cross = Math.abs((a2[0] - a1[0]) * d1[1] - (a2[1] - a1[1]) * d1[0]);
  if (cross > 1e-4) return null;
  const t = function (p) { return (p[0] - a1[0]) * d1[0] + (p[1] - a1[1]) * d1[1]; };
  const t1 = [0, Math.hypot(b1[0] - a1[0], b1[1] - a1[1])];
  const t2 = [t(a2), t(b2)].sort(function (u, v) { return u - v; });
  const lo = Math.max(t1[0], t2[0]), hi = Math.min(t1[1], t2[1]);
  if (hi - lo < 0.05) return null;                                          // 只共点不算共边
  const at = function (s) { return [+(a1[0] + d1[0] * s).toFixed(2), +(a1[1] + d1[1] * s).toFixed(2)]; };
  return [at(lo), at(hi)];
}
const splitLines = [];
const seenSeg = {};
for (let i = 0; i < WORLD.length; i++) {
  for (let j = i + 1; j < WORLD.length; j++) {
    const A = WORLD[i], B = WORLD[j];
    for (let a = 0; a < A.length; a++) {
      const e1 = [A[a], A[(a + 1) % A.length]];
      for (let b = 0; b < B.length; b++) {
        const e2 = [B[b], B[(b + 1) % B.length]];
        const sg = sharedSeg(e1, e2);
        if (!sg) continue;
        const key = sg.map(function (v) { return v[0].toFixed(1) + ',' + v[1].toFixed(1); }).sort().join('|');
        if (seenSeg[key]) continue; seenSeg[key] = 1;
        splitLines.push(sg);
      }
    }
  }
}

/* ---- 3. 校验：并集 = 轮廓、无压叠、判定必过 ---- */
const sumA = WORLD.reduce(function (s, p) { return s + G.area(p); }, 0);
const outA = G.area(outline);
if (Math.abs(sumA - outA) / outA > 1e-4) throw new Error('面积不符：板 ' + sumA.toFixed(3) + ' vs 轮廓 ' + outA.toFixed(3));
for (let i = 0; i < WORLD.length; i++) {
  for (let j = i + 1; j < WORLD.length; j++) {
    const ov = G.convexOverlapArea(WORLD[i], WORLD[j]);
    const lim = 0.004 * Math.min(G.area(WORLD[i]), G.area(WORLD[j]));
    if (ov > lim) throw new Error('压叠超限：' + DIAG[i].id + '-' + DIAG[j].id + ' ' + ov.toFixed(3));
  }
}
/* FreeJudge（白纸模式的实际判定口径）必须判过，且零差异 */
const fj = new J.FreeJudge();
fj.pass = CFG.FREE.passDiff; fj.near = CFG.FREE.nearDiff;
fj.bandCells = CFG.FREE.bandCells; fj.rawCapDiff = CFG.FREE.rawCapDiff;
fj.setPieces(WORLD);
const rFree = fj.judge(WORLD, { tryRotate: false });
if (!rFree.ok) throw new Error('标准解判不过：diff=' + (rFree.diff * 100).toFixed(2) + '%');

const solution = DIAG.map(function (st, i) {
  const c = G.centroid(WORLD[i]);
  return {
    id: st.id,
    x: +c[0].toFixed(2), y: +c[1].toFixed(2),
    angle: (st.angle - 45 + 360) % 360,
    flipped: st.flipped
  };
});
/* 用「写进文件的四舍五入值」再判一次，防止舍入把解判死 */
const check = solution.map(function (st) {
  return G.toWorld(LOCAL[st.id], { x: st.x, y: st.y, angle: st.angle, flipped: st.flipped });
});
const fj2 = new J.FreeJudge();
fj2.pass = CFG.FREE.passDiff; fj2.near = CFG.FREE.nearDiff;
fj2.bandCells = CFG.FREE.bandCells; fj2.rawCapDiff = CFG.FREE.rawCapDiff;
fj2.setPieces(check);
const r2 = fj2.judge(check, { tryRotate: false });
if (!r2.ok) throw new Error('舍入后判不过：diff=' + (r2.diff * 100).toFixed(2) + '%');

/* ---- 4. 写回 levels.js（只替换 id=5 那个对象） ---- */
const text = fs.readFileSync(FILE, 'utf8');
const lvStart = text.indexOf('var LEVELS7');
if (lvStart < 0) throw new Error('找不到 LEVELS7');
const blockStart = text.indexOf('\n  {\n    "id": ' + ID + ',\n', lvStart);
if (blockStart < 0) throw new Error('找不到第 ' + ID + ' 关的数据块');
const blockEnd = text.indexOf('\n  {\n    "id": ' + (ID + 1) + ',\n', blockStart);
if (blockEnd < 0) throw new Error('找不到第 ' + (ID + 1) + ' 关的数据块（用作右边界）');

const oldObj = JSON.parse(text.slice(blockStart, blockEnd).trim().replace(/,$/, ''));
const newObj = {
  id: oldObj.id,
  chapter: oldObj.chapter,
  name: NAME,
  tip: oldObj.tip,
  outline: outline,
  solution: solution,
  splitLines: splitLines,
  hintTier: oldObj.hintTier,
  parTime: oldObj.parTime,
  parSteps: oldObj.parSteps,
  needFlip: solution.some(function (s) { return s.flipped; })
};
const newBlock = '\n' + JSON.stringify(newObj, null, 2).split('\n').map(function (l, i) {
  return i ? '  ' + l : l;
}).join('\n') + ',';

console.log('旧：' + oldObj.name + '  轮廓 ' + oldObj.outline.length + ' 点  面积 ' + G.area(oldObj.outline).toFixed(1));
console.log('新：' + NAME + '  轮廓 ' + outline.length + ' 点  面积 ' + outA.toFixed(1) +
  '  尺寸 ' + ((x1 - x0) / UNIT).toFixed(2) + '×' + ((y1 - y0) / UNIT).toFixed(2) + ' u');
console.log('分割线 ' + splitLines.length + ' 条  标准解 diff ' + (rFree.diff * 100).toFixed(2) + '%（舍入后 ' + (r2.diff * 100).toFixed(2) + '%）');
solution.forEach(function (s) { console.log('  ' + s.id.padEnd(3) + ' x=' + s.x + ' y=' + s.y + ' angle=' + s.angle + ' flipped=' + s.flipped); });

if (text.slice(blockStart, blockEnd) === newBlock) {
  console.log('\n已是目标状态，无需改写');
} else {
  fs.writeFileSync(FILE, text.slice(0, blockStart) + newBlock + text.slice(blockEnd), 'utf8');
  console.log('\n已写入 ' + FILE);
}
