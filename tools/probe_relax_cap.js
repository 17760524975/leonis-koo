/* v0.110 探查：槽位松弛到底该收紧到哪。
 *
 * 松弛通路会把每块平移回槽位再判，于是「一块偏 0.55u」在它眼里等于完美 ——
 * 用户 12/5 第 4 条：四巧板第 6 关拼错了还是能过。
 * 这里量三组数：
 *   A. 手摆抖动 0.05/0.10/0.15/0.20u：**未松弛**的带容差 diff 有多大（松弛该放行的上限）
 *   B. 单块错位 0.25/0.35/0.45/0.55/0.70u：未松弛 diff 有多大（松弛该拦下的下限）
 *   C. 两组各自的 judgeFlex 通过率（当前 slotTolU）
 * 用法：node tools/probe_relax_cap.js
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE, SETS = globalThis.TANGRAM_SETS;

function ctxOf(k) {
  const S = SETS[k], DS = S.dataset, U = DS.unitScale, P = DS.pieces;
  const LOCAL = {};
  Object.keys(P).forEach(id => { LOCAL[id] = G.makeLocal(P[id].base).map(v => [v[0] * U, v[1] * U]); });
  return { S, DS, U, LOCAL };
}
function mk(c, lv) {
  const f = new J.FreeJudge(), U = c.U;
  f.pass = FREE.passDiff; f.near = FREE.nearDiff;
  f.bandCells = FREE.bandU == null ? FREE.bandCells : Math.max(1, Math.round(FREE.bandU * U / 4));
  f.rawCapDiff = FREE.rawCapDiff; f.rawAltCap = FREE.rawAltCap;
  f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileTolU = FREE.tileTolU; f.tileMinFrac = FREE.tileMinFrac;
  f.inTolAlt = FREE.inTolAlt; f.inTolAltAbs = FREE.inTolAltAbs;
  f.gridTolDeg = FREE.gridTolDeg; f.inPlaceTol = FREE.inPlaceTol; f.spinBadMax = FREE.spinBadMax;
  f.unitPx = U; f.altMinPieces = FREE.altMinPieces;
  f.altTiling = c.DS.pieceOrder.length >= FREE.altMinPieces;
  f.setPieces(lv.solution.map(st => G.toWorld(c.LOCAL[st.id], st)));
  return f;
}
function polys(c, lv, pose) {
  return pose.map(st => G.toWorld(c.LOCAL[st.id], st));
}
function basePose(lv) {
  return lv.solution.map(s => ({ id: s.id, x: s.x, y: s.y, angle: s.angle, flipped: !!s.flipped }));
}
function rnd(seed) {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648 - 0.5; };
}

const ITEMS = [];
['tangram4', 'tangram7'].forEach(k => {
  const c = ctxOf(k);
  c.S.levels.forEach((lv, li) => ITEMS.push({ k, c, lv, li }));
});

function stats(arr) {
  arr = arr.slice().sort((a, b) => a - b);
  const q = p => +arr[Math.min(arr.length - 1, Math.floor((arr.length - 1) * p))].toFixed(4);
  return { n: arr.length, min: q(0), p50: q(0.5), p90: q(0.9), max: q(1) };
}

/* A. 手摆抖动：每块独立随机偏，各 4 组种子 */
const jit = { 0.05: [], 0.10: [], 0.15: [], 0.20: [], 0.25: [] };
const jitPass = { 0.05: 0, 0.10: 0, 0.15: 0, 0.20: 0, 0.25: 0 };
let jitN = 0;
[0.05, 0.10, 0.15, 0.20, 0.25].forEach(j => {
  let passN = 0, tot = 0;
  ITEMS.forEach(it => {
    for (let s = 1; s <= 2; s++) {
      const r = rnd(s * 7919 + it.li * 31 + 13);
      const pose = basePose(it.lv).map(st => Object.assign({}, st,
        { x: st.x + r() * 2 * j * it.c.U, y: st.y + r() * 2 * j * it.c.U }));
      const p = polys(it.c, it.lv, pose);
      const res = mk(it.c, it.lv).judge(p, { tryRotate: false });   // 未松弛（旋转试探与本测量无关）
      jit[j].push(res.diff);
      const rf = mk(it.c, it.lv).judgeFlex(p, { relaxR: FREE.slotTolU * it.c.U, tryRotate: false });
      tot++; if (rf.ok) passN++;
    }
  });
  jitPass[j] = passN / tot;
  jitN = tot;
});
console.log('A. 手摆抖动（未松弛的带容差 diff / judgeFlex 通过率，样本/档 =', jitN, '）');
[0.05, 0.10, 0.15, 0.20, 0.25].forEach(j => {
  const s = stats(jit[j]);
  console.log('  ±' + j.toFixed(2) + 'u  diff 中位 ' + s.p50 + '  p90 ' + s.p90 +
    '  最大 ' + s.max + '   judgeFlex 通过 ' + (jitPass[j] * 100).toFixed(1) + '%');
});

/* B. 单块错位（其余精确）：每关每块往 4 个方向推 */
const off = { 0.25: [], 0.35: [], 0.45: [], 0.55: [], 0.70: [] };
const offPass = { 0.25: 0, 0.35: 0, 0.45: 0, 0.55: 0, 0.70: 0 };
const offTot = { 0.25: 0, 0.35: 0, 0.45: 0, 0.55: 0, 0.70: 0 };
ITEMS.forEach(it => {
  const base = basePose(it.lv);
  base.forEach((st, idx) => {
    [0, Math.PI / 2].forEach(ang => {
      [0.25, 0.35, 0.45, 0.55, 0.70].forEach(d => {
        const pose = base.map(o => o.id === st.id
          ? Object.assign({}, o, { x: o.x + Math.cos(ang) * d * it.c.U, y: o.y + Math.sin(ang) * d * it.c.U })
          : o);
        const p = polys(it.c, it.lv, pose);
        const res = mk(it.c, it.lv).judge(p, { tryRotate: false });
        off[d].push(res.diff);
        const rf = mk(it.c, it.lv).judgeFlex(p, { relaxR: FREE.slotTolU * it.c.U, tryRotate: false });
        offTot[d]++; if (rf.ok) offPass[d]++;
      });
    });
  });
});
console.log('\nB. 单块错位（未松弛 diff 分布 / judgeFlex 通过率）');
[0.25, 0.35, 0.45, 0.55, 0.70].forEach(d => {
  const s = stats(off[d]);
  console.log('  推 ' + d.toFixed(2) + 'u  diff 中位 ' + s.p50 + '  p10 ' + s.min +
    '  最大 ' + s.max + '   judgeFlex 通过 ' + (offPass[d] / offTot[d] * 100).toFixed(1) +
    '% (' + offPass[d] + '/' + offTot[d] + ')');
});
