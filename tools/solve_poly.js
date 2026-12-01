/* 给定目标多边形 + 若干板件，求精确铺法（1/6 网格 + 0/90 旋转）
 * 用法：node tools/solve_poly.js diamond|rect
 *
 * 用途：新增/替换关卡时，先在这里解出「标准解」，再交给 fix_*.js 写回 levels.js。
 * 例：v0.75 第 5 关换成长方形，用的就是 rect 模式（对角坐标系下的 4√2 × 2√2 矩形），
 *     解出 144 套精确解，取零翻面的那套，整体回转 -45° 摆正。
 *
 * 坐标要点：板件局部坐标按质心归零，质心落在 1/3 / 1/2 处，
 * 所以平移必须取 1/6 网格，旋转只取 0/90/180/270（转 45° 会把坐标带进 √2 对不齐）。
 * 目标多边形的顶点也都在整数/半整数上，两边就能咬合。
 */
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));

const MODE = process.argv[2] || 'diamond';
const STEP = 1 / 6, CELL = 0.25;
const ds = global.TANGRAM_SETS['tangram7'].dataset;
const LOCAL = {};
Object.keys(ds.pieces).forEach(function (id) { LOCAL[id] = G.makeLocal(ds.pieces[id].base); });

/* 5 块小板拼成的 2√2 正方形（在对角摆放的坐标系里是一个菱形，边长 2√2） */
const DIAMOND = [[4, 2], [6, 4], [4, 6], [2, 4]];
/* 整块长方形在同一个坐标系里：2:1，短边 2√2、长边 4√2 */
const RECT = [[0, 2], [2, 0], [6, 4], [4, 6]];

const CFG = MODE === 'rect'
  ? { tgt: RECT, ids: ['T1', 'T2', 'T3', 'S', 'T4', 'T5', 'P'], tag: '长方形 4√2×2√2（对角坐标系）' }
  : { tgt: DIAMOND, ids: ['T3', 'S', 'T4', 'T5', 'P'], tag: '5 块小板拼 2√2 正方形（对角坐标系）' };

const TGT = CFG.tgt, IDS = CFG.ids;
const BB = G.bbox([TGT]);
const X0 = Math.floor(BB[0]) - 1, Y0 = Math.floor(BB[1]) - 1;
const NX = Math.ceil((BB[2] - X0) / CELL), NY = Math.ceil((BB[3] - Y0) / CELL);
const NC = NX * NY;
const JX = 0.0031, JY = 0.0047;

function xform(poly, ang, flip) {
  const a = ang * Math.PI / 180, ca = Math.round(Math.cos(a)), sa = Math.round(Math.sin(a)), fx = flip ? -1 : 1;
  return poly.map(function (v) {
    const x = v[0] * fx, y = v[1];
    return [x * ca - y * sa, x * sa + y * ca];
  });
}
function bboxOf(poly) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  poly.forEach(function (v) {
    if (v[0] < x0) x0 = v[0]; if (v[0] > x1) x1 = v[0];
    if (v[1] < y0) y0 = v[1]; if (v[1] > y1) y1 = v[1];
  });
  return [x0, y0, x1, y1];
}
/* 目标区域栅格 */
const tgtMask = new Uint8Array(NC);
let tgtCells = 0;
for (let j = 0; j < NY; j++) {
  for (let i = 0; i < NX; i++) {
    const px = X0 + (i + 0.5) * CELL + JX, py = Y0 + (j + 0.5) * CELL + JY;
    if (G.pointInPoly([px, py], TGT)) { tgtMask[j * NX + i] = 1; tgtCells++; }
  }
}
const tgtArea = Math.abs(G.area(TGT));
const sumArea = IDS.reduce(function (s, id) { return s + G.area(LOCAL[id]); }, 0);
console.log(CFG.tag);
console.log('板面积和 ' + sumArea.toFixed(4) + '  目标面积 ' + tgtArea.toFixed(4) +
  '  目标格 ' + tgtCells + '（约 ' + (tgtCells * CELL * CELL).toFixed(3) + '）');

function maskOf(poly) {
  let cnt = 0;
  const m = new Uint8Array(NC);
  for (let j = 0; j < NY; j++) {
    for (let i = 0; i < NX; i++) {
      const px = X0 + (i + 0.5) * CELL + JX, py = Y0 + (j + 0.5) * CELL + JY;
      if (!G.pointInPoly([px, py], poly)) continue;
      const c = j * NX + i;
      if (!tgtMask[c]) return null;          // 出界
      m[c] = 1; cnt++;
    }
  }
  return cnt ? m : null;
}


function onTgtEdge(v) {
  for (let k = 0; k < TGT.length; k++) {
    const a = TGT[k], b = TGT[(k + 1) % TGT.length];
    const L2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
    let t = ((v[0] - a[0]) * (b[0] - a[0]) + (v[1] - a[1]) * (b[1] - a[1])) / (L2 || 1);
    t = Math.max(0, Math.min(1, t));
    if (Math.hypot(v[0] - (a[0] + t * (b[0] - a[0])), v[1] - (a[1] + t * (b[1] - a[1]))) < 1e-9) return true;
  }
  return false;
}
function inTgt(poly) {
  for (const v of poly) if (!G.pointInPoly(v, TGT) && !onTgtEdge(v)) return false;
  return true;
}

const PLACE = [];
IDS.forEach(function (id) {
  const list = [], seen = {};
  for (const flip of [false, true]) {
    for (let k = 0; k < 4; k++) {
      const ang = k * 90;
      const rot = xform(LOCAL[id], ang, flip);
      const rb = bboxOf(rot);
      const t0x = Math.ceil((X0 - rb[0]) / STEP - 1e-9) * STEP;
      const t0y = Math.ceil((Y0 - rb[1]) / STEP - 1e-9) * STEP;
      for (let tx = t0x; tx <= BB[2] - rb[2] + 1e-9; tx += STEP) {
        for (let ty = t0y; ty <= BB[3] - rb[3] + 1e-9; ty += STEP) {
          const poly = rot.map(function (v) { return [v[0] + tx, v[1] + ty]; });
          const key = poly.map(function (v) { return v[0].toFixed(4) + ',' + v[1].toFixed(4); }).sort().join('|');
          if (seen[key]) continue; seen[key] = 1;
          const m = maskOf(poly);
          if (!m) continue;
          if (!inTgt(poly)) continue;
          list.push({ id: id, poly: poly, mask: m, ang: ang, flip: flip });
        }
      }
    }
  }
  PLACE.push(list);
  console.log('  ' + id.padEnd(3) + ' 落位 ' + list.length);
});

const byCell = [];
for (let c = 0; c < NC; c++) byCell.push([]);
PLACE.forEach(function (list, pi) {
  list.forEach(function (pl, ii) { for (let c = 0; c < NC; c++) if (pl.mask[c]) byCell[c].push([pi, ii]); });
});

const cover = new Int16Array(NC).fill(-1);
const used = new Array(IDS.length).fill(false);
const pick = new Array(IDS.length).fill(null);
const sols = [];
const placedExact = [];
let nodes = 0;
function dfs() {
  if (sols.length >= 200 || nodes > 3e6) return;
  nodes++;
  let c = -1, bestN = 1e9;
  for (let i = 0; i < NC; i++) {
    if (!tgtMask[i] || cover[i] >= 0) continue;
    let n = 0;
    for (const [pi, ii] of byCell[i]) {
      if (used[pi]) continue;
      const m = PLACE[pi][ii].mask; let bad = false;
      for (let q = 0; q < NC; q++) if (m[q] && cover[q] >= 0) { bad = true; break; }
      if (!bad) n++;
    }
    if (n < bestN) { bestN = n; c = i; if (n === 0) break; }
  }
  if (c < 0) { sols.push(pick.slice()); return; }
  if (bestN === 0) return;
  for (const [pi, ii] of byCell[c]) {
    if (used[pi]) continue;
    const pl = PLACE[pi][ii];
    /* 真几何判定：与已放置的每一块交集面积为 0（相切＝面积为 0，合法） */
    let bad = false;
    for (const q of placedExact) {
      if (G.convexOverlapArea(pl.poly, q) > 1e-9) { bad = true; break; }
    }
    if (bad) continue;
    used[pi] = true; pick[pi] = pl;
    placedExact.push(pl.poly);
    for (let q = 0; q < NC; q++) if (pl.mask[q]) cover[q] = pi;
    dfs();
    for (let q = 0; q < NC; q++) if (cover[q] === pi) cover[q] = -1;
    placedExact.pop();
    used[pi] = false; pick[pi] = null;
    if (sols.length >= 200) return;
  }
}
dfs();
console.log('栅格候选 ' + sols.length + '（节点 ' + nodes + '）');

/* 真几何复核 */
const good = [];
const why = { area: 0, overlap: 0, outside: 0 };
let worstOv = 0;
sols.forEach(function (s) {
  let sum = 0;
  for (const pl of s) sum += G.area(pl.poly);
  if (Math.abs(sum - tgtArea) > 1e-6) { why.area++; return; }
  for (let i = 0; i < s.length; i++) {
    for (let j = i + 1; j < s.length; j++) {
      const ov = G.convexOverlapArea(s[i].poly, s[j].poly);
      if (ov > worstOv) worstOv = ov;
      if (ov > 1e-7) { why.overlap++; return; }
    }
    /* 每块都得在目标内：质心在内 + 每个顶点在内或贴在目标边上
     * （贴边是正常情况 —— 边界顶点做「往内挪一点」的采样容易踩在 45° 边的歧义上） */
    if (!G.pointInPoly(G.centroid(s[i].poly), TGT)) return;
    for (const v of s[i].poly) {
      if (G.pointInPoly(v, TGT)) continue;
      let onEdge = false;
      for (let k = 0; k < TGT.length; k++) {
        const a = TGT[k], b = TGT[(k + 1) % TGT.length];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        let t = ((v[0] - a[0]) * (b[0] - a[0]) + (v[1] - a[1]) * (b[1] - a[1])) / (L * L);
        t = Math.max(0, Math.min(1, t));
        const d = Math.hypot(v[0] - (a[0] + t * (b[0] - a[0])), v[1] - (a[1] + t * (b[1] - a[1])));
        if (d < 1e-6) { onEdge = true; break; }
      }
      if (!onEdge) { why.outside++; return; }
    }
  }
  good.push(s);
});
console.log('真几何复核通过 ' + good.length + '  失败原因 ' + JSON.stringify(why) + ' 最大交面积 ' + worstOv.toExponential(2));

const uniq = {}, out = [];
good.forEach(function (s) {
  const key = s.map(function (pl) {
    const c = G.centroid(pl.poly);
    return pl.id + ':' + pl.ang + (pl.flip ? 'f' : '') + ':' + c[0].toFixed(3) + ',' + c[1].toFixed(3);
  }).sort().join('|');
  if (uniq[key]) return; uniq[key] = 1;
  out.push(s);
});
console.log('去重 ' + out.length);

const file = path.join(__dirname, 'out', 'poly_' + MODE + '.json');
fs.writeFileSync(file, JSON.stringify({
  tgt: TGT,
  sols: out.map(function (s) {
    return s.map(function (pl) {
      const c = G.centroid(pl.poly);
      return { id: pl.id, x: c[0], y: c[1], angle: pl.ang, flipped: pl.flip, poly: pl.poly };
    });
  })
}, null, 1), 'utf8');
console.log('写出 ' + file);
if (out.length) {
  console.log('\n--- 方案 1 ---');
  out[0].forEach(function (pl) {
    console.log('  ' + pl.id.padEnd(3) + ' x=' + pl.x.toFixed(3) + ' y=' + pl.y.toFixed(3) +
      ' angle=' + pl.angle + ' flipped=' + pl.flipped);
  });
}
