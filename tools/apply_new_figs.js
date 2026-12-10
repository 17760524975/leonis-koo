/* 把「按书上照片重建的三关图形」写进 js/levels.js（只改第 6/8/14 关，其余原样不动）。
 *
 * 用法：node tools/apply_new_figs.js [--write]
 *   不带 --write 只打印将要写入的内容并做几何自检。
 *
 * 三关图形（u 坐标，姿势里 x/y 是「基准多边形直接平移量」，与 tools/_draft.js 一致）：
 *   第 6 关  箭头形（书上第 74 页图形：这套板穷举不出原图，取同风格的箭头拼法）
 *   第 8 关  帆船（书上第 76 页图形：船身 = A + C 梯形，帆 + 桅杆尖 = D + B）
 *   第 14 关 飞机/十字（书上第 61 页图形：竖杆 1×5 + 两侧 45° 翼）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js', 'levels.js'));
const G = require(path.join(ROOT, 'js', 'geom.js'));
const JUDGE = require(path.join(ROOT, 'js', 'judge.js'));

const WRITE = process.argv.includes('--write');
const SET = globalThis.TANGRAM_DATA;
const DS = SET.dataset;
const U = DS.unitScale;

/* ---------- 三关的拼法（u 坐标） ---------- */
/* par 是人工定值，不按 ds 硬算（ds 公式里的「解数」无法枚举，硬算会把第 6 关顶到
 * 106s/25 步，比第 7/8/9 关都难，难度曲线倒挂）。口径：夹在相邻两关之间、允许相等。
 *   v0.114 修正：首版给的是 98/99/103，撞上 verify_v08 的「用时递增不倒退」
 *   （第 6 关 98 > 第 7 关 97；第 8 关 99 > 第 9 关 98；第 14 关 103 > 第 15 关 102）。
 *   现值对齐：5(94) 6(96) 7(97) 8(98) 9(98) … 13(101) 14(102) 15(102)。 */
const FIGS = {
  6: {
    name: '箭头',
    par: [96, 22],
    tip: '先把那条最长的斜边贴出来，剩下的全是 45° 收口',
    poses: [
      { id: 'A', x: 0, y: 0, angle: 0, flipped: false },
      { id: 'C', x: 1.5, y: 1, angle: 0, flipped: false },
      { id: 'D', x: 2, y: 1, angle: 0, flipped: true },
      { id: 'B', x: 1.5, y: -1, angle: 0, flipped: true }
    ]
  },
  8: {
    name: '帆船',
    par: [98, 23],
    tip: '梯形船身由两块拼成，帆上那个小三角只有一个位置放得下',
    poses: [
      { id: 'A', x: 0, y: 0, angle: 0, flipped: false },
      { id: 'C', x: 3, y: 0, angle: 0, flipped: false },
      { id: 'D', x: 3.5, y: -2, angle: 0, flipped: true },
      { id: 'B', x: 3.5, y: -1, angle: 0, flipped: true }
    ]
  },
  14: {
    name: '飞机',
    par: [102, 24],
    tip: '竖杆先立稳，两侧的 45° 翼各只有一种填法',
    poses: [
      { id: 'A', x: 1, y: 2, angle: 90, flipped: false },
      { id: 'D', x: -1, y: 3, angle: 270, flipped: false },
      { id: 'C', x: 0, y: 0, angle: 270, flipped: true },
      { id: 'B', x: 1, y: 1.5, angle: 0, flipped: false }
    ]
  }
};

/* ---------- 几何工具 ---------- */
function rotFlip(p, deg, flip) {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const x = flip ? -p[0] : p[0], y = p[1];
  return [x * c - y * s, x * s + y * c];
}
function shoelace(p) {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; }
  return a / 2;
}
function centroidOf(p) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[i], r = p[(i + 1) % p.length];
    const cr = q[0] * r[1] - r[0] * q[1];
    a += cr; cx += (q[0] + r[0]) * cr; cy += (q[1] + r[1]) * cr;
  }
  a *= 0.5;
  return [cx / (6 * a), cy / (6 * a)];
}
function bboxOf(polys) {
  let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
  for (const poly of polys) for (const v of poly) { a = Math.min(a, v[0]); b = Math.min(b, v[1]); c = Math.max(c, v[0]); d = Math.max(d, v[1]); }
  return [a, b, c, d];
}
/* 并集轮廓：切段 + 中点法向采样判内外 + 串环（与 tools/enumerate.js 同法，但取样距离更大更稳） */
function unionOutline(polys) {
  const segs = [];
  for (const poly of polys) for (let i = 0; i < poly.length; i++) segs.push([poly[i], poly[(i + 1) % poly.length]]);
  const parts = [];
  for (let i = 0; i < segs.length; i++) {
    const [a, b] = segs[i];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
    if (len < 1e-12) continue;
    const ts = [0, 1];
    for (let j = 0; j < segs.length; j++) {
      if (i === j) continue;
      const [c, d] = segs[j];
      const ex = d[0] - c[0], ey = d[1] - c[1];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) {
        const cr = ((c[0] - a[0]) * dy - (c[1] - a[1]) * dx) / len;
        if (Math.abs(cr) > 1e-7) continue;
        for (const q of [c, d]) {
          const t = ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (len * len);
          if (t > 1e-9 && t < 1 - 1e-9) ts.push(t);
        }
        continue;
      }
      const t = ((c[0] - a[0]) * ey - (c[1] - a[1]) * ex) / den;
      const u = ((c[0] - a[0]) * dy - (c[1] - a[1]) * dx) / den;
      if (t > 1e-9 && t < 1 - 1e-9 && u > -1e-9 && u < 1 + 1e-9) ts.push(t);
    }
    ts.sort((x, y) => x - y);
    for (let k = 0; k + 1 < ts.length; k++) {
      if (ts[k + 1] - ts[k] < 1e-9) continue;
      parts.push([
        [a[0] + dx * ts[k], a[1] + dy * ts[k]],
        [a[0] + dx * ts[k + 1], a[1] + dy * ts[k + 1]]
      ]);
    }
  }
  const inside = (pt) => polys.some(poly => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a[1] > pt[1]) !== (b[1] > pt[1]) &&
        pt[0] < (b[0] - a[0]) * (pt[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  });
  const keep = [];
  const seen = new Set();
  for (const [m0, m1] of parts) {
    const dx = m1[0] - m0[0], dy = m1[1] - m0[1], L = Math.hypot(dx, dy);
    if (L < 1e-9) continue;
    const nx = -dy / L * 0.01, ny = dx / L * 0.01;
    const mx = (m0[0] + m1[0]) / 2, my = (m0[1] + m1[1]) / 2;
    const pos = inside([mx + nx, my + ny]), neg = inside([mx - nx, my - ny]);
    if (pos === neg) continue;
    const [p, q] = pos ? [m0, m1] : [m1, m0];
    const k1 = p[0].toFixed(6) + ',' + p[1].toFixed(6) + '|' + q[0].toFixed(6) + ',' + q[1].toFixed(6);
    const k2 = q[0].toFixed(6) + ',' + q[1].toFixed(6) + '|' + p[0].toFixed(6) + ',' + p[1].toFixed(6);
    if (seen.has(k1) || seen.has(k2)) continue;
    seen.add(k1); seen.add(k2);
    keep.push([p, q]);
  }
  /* 串环 */
  const byStart = new Map();
  keep.forEach((s, i) => {
    const k = s[0][0].toFixed(5) + ',' + s[0][1].toFixed(5);
    if (!byStart.has(k)) byStart.set(k, []);
    byStart.get(k).push(i);
  });
  const used = new Array(keep.length).fill(false);
  const loops = [];
  for (let i = 0; i < keep.length; i++) {
    if (used[i]) continue;
    const loop = [];
    let cur = i, guard = 0;
    while (cur !== -1 && !used[cur] && guard++ < 200) {
      used[cur] = true;
      loop.push(keep[cur][0]);
      const endK = keep[cur][1][0].toFixed(5) + ',' + keep[cur][1][1].toFixed(5);
      const cands = byStart.get(endK) || [];
      cur = cands.find(c => !used[c]);
      if (cur === undefined) cur = -1;
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}
function simplify(poly) {
  const out = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[(i - 1 + n) % n], b = poly[i], c = poly[(i + 1) % n];
    const cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
    if (Math.abs(cr) / len > 1e-6) out.push(b);
  }
  return out.length >= 3 ? out : poly;
}
function feats(poly) {
  const n = poly.length, s = shoelace(poly), ori = Math.sign(s);
  let reflex = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n], c = poly[(i + 2) % n];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.sign(cr) !== ori) reflex++;
  }
  const bb = bboxOf([poly]);
  const w = bb[2] - bb[0], h = bb[3] - bb[1];
  return { n, reflex, w, h, aspect: Math.max(w, h) / Math.min(w, h), fill: Math.abs(s) / (w * h), area: Math.abs(s) };
}

/* ---------- 逐关生成 ---------- */
const BASE = {};
for (const id of ['A', 'B', 'C', 'D']) BASE[id] = DS.pieces[id].base;

const levels = SET.levels.map(l => ({ ...l }));
const out = [];
for (const idStr of Object.keys(FIGS)) {
  const id = +idStr, fig = FIGS[id];
  const polys = fig.poses.map(st => BASE[st.id].map(p => {
    const q = rotFlip(p, st.angle, !!st.flipped);
    return [+(q[0] + st.x).toFixed(6), +(q[1] + st.y).toFixed(6)];
  }));
  /* 自检：面积和 = 6、无重叠、单环、面积守恒 */
  const sumArea = polys.reduce((s, p) => s + Math.abs(shoelace(p)), 0);
  const loops = unionOutline(polys).map(simplify).filter(l => l.length >= 3);
  if (loops.length !== 1) throw new Error(`第 ${id} 关并集出现 ${loops.length} 个环`);
  const outlineU = loops[0];
  const oArea = Math.abs(shoelace(outlineU));
  if (Math.abs(sumArea - 6) > 1e-9) throw new Error(`第 ${id} 关面积和 ${sumArea}`);
  if (Math.abs(oArea - 6) > 1e-6) throw new Error(`第 ${id} 关并集面积 ${oArea}`);

  /* 世界坐标：bbox 中心对齐 (500,500) */
  const bb = bboxOf([outlineU]);
  const ox = 500 - (bb[0] + bb[2]) / 2 * U;
  const oy = 500 - (bb[1] + bb[3]) / 2 * U;
  const toW = v => [+(v[0] * U + ox).toFixed(2), +(v[1] * U + oy).toFixed(2)];
  const outline = outlineU.map(toW);
  const solution = fig.poses.map(st => {
    const c = centroidOf(BASE[st.id]);
    const rc = rotFlip(c, st.angle, !!st.flipped);
    return {
      id: st.id,
      x: +((st.x + rc[0]) * U + ox).toFixed(2),
      y: +((st.y + rc[1]) * U + oy).toFixed(2),
      angle: ((st.angle % 360) + 360) % 360,
      flipped: !!st.flipped
    };
  });
  /* 反解校验：用 LOCAL + toWorld 重建，必须与上面 polygons 完全一致 */
  const LOCALW = {};
  for (const pid of ['A', 'B', 'C', 'D']) LOCALW[pid] = G.makeLocal(BASE[pid]).map(v => [v[0] * U, v[1] * U]);
  let maxErr = 0;
  solution.forEach((st, i) => {
    const got = G.toWorld(LOCALW[st.id], st);
    const want = polys[i].map(toW);
    for (const g of got) {
      let best = Infinity;
      for (const w of want) best = Math.min(best, Math.hypot(g[0] - w[0], g[1] - w[1]));
      maxErr = Math.max(maxErr, best);
    }
  });
  if (maxErr > 0.02) throw new Error(`第 ${id} 关反解误差 ${maxErr}px`);

  /* 用游戏自己的判定器跑一遍 */
  const judge = new JUDGE.Judge();
  judge.setTarget(outline);
  const r = judge.judge(solution.map(st => [G.toWorld(LOCALW[st.id], st), 0]));
  const f = feats(outlineU);
  const needFlip = solution.some(s => s.flipped);
  const nsol = 1;
  const ds = 1.0 * (f.n / 2) + 1.5 * f.reflex + 1.2 * (needFlip ? 1 : 0)
    + 0.9 * Math.max(0, f.aspect - 1) + 1.1 * (1 - f.fill) + 2.5 / (1 + nsol);
  const entry = {
    id,
    chapter: levels.find(l => l.id === id).chapter,
    name: fig.name,
    tip: fig.tip,
    outline,
    solution,
    /* par 用「与相邻关卡持平」的人工定值：ds 公式里的 解数 无法枚举，硬算会顶到 106~114，
     * 把第 6 关拔高到比第 7/8/9 关都难，破坏难度梯度。 */
    parTime: fig.par[0],
    parSteps: fig.par[1],
    needFlip
  };
  console.log(`第 ${id} 关「${fig.name}」 轮廓 ${outline.length} 顶点 面积 ${oArea.toFixed(4)}u² ` +
    `${(f.w * U).toFixed(0)}×${(f.h * U).toFixed(0)}px 凹角 ${f.reflex} 反解误差 ${maxErr.toFixed(4)}px  ` +
    `覆盖率 ${(r.coverage * 100).toFixed(3)}%  溢出 ${(r.overflow * 100).toFixed(3)}%  重叠对 ${r.overlapPairs.length}  ds ${ds.toFixed(2)} → par ${entry.parTime}s/${entry.parSteps}步`);
  if (r.coverage < 0.99 || r.overflow > 0.01) throw new Error(`第 ${id} 关判定不通过`);
  out.push(entry);
}

/* ---------- 写回 js/levels.js ---------- */
for (const e of out) {
  const i = levels.findIndex(l => l.id === e.id);
  levels[i] = e;
}
const file = path.join(ROOT, 'js', 'levels.js');
const src = fs.readFileSync(file, 'utf8');
const m = src.match(/var LEVELS = ([\s\S]*?);\n\n  root\.TANGRAM_DATA/);
if (!m) throw new Error('没找到 LEVELS 段');
const json = JSON.stringify(levels, null, 2).replace(/\n/g, '\n  ');
const next = src.slice(0, m.index) + 'var LEVELS = ' + json + ';\n\n  root.TANGRAM_DATA' + src.slice(m.index + m[0].length);
if (WRITE) {
  fs.writeFileSync(file, next);
  console.log(`\n已写 ${file}（${Buffer.byteLength(next)} 字节，${levels.length} 关）`);
} else {
  console.log('\n（未写盘，加 --write 生效）');
}
