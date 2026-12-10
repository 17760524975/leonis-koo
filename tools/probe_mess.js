/* v0.116 探查：四巧板第 21 / 25 关「摆得很乱却判过」是怎么漏的
 * 用法：node tools/probe_mess.js [关号...] [--n=2000]
 *
 * 用户的报法只有「很乱」两个字，没有具体位姿。所以这里不猜一盘，
 * 而是把「乱」量化成一个族：每块各自随机（位置在目标质心周围 R 半径内均匀撒、
 * 角度按 45° 量化乱转、翻面随意），统计多大的乱仍会被判过。
 * 只关心一个量：**每个过盘的「最远那块离家多远（u）」**。
 * 手摆抖动（真拼对但手指抖）实测 p90 0.15u 以内；超过 0.3u 就是画面上看得见的缝。
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE, SETS = globalThis.TANGRAM_SETS;

const argN = (k, d) => {
  const hit = process.argv.find(a => a.startsWith('--' + k + '='));
  return hit ? Number(hit.split('=')[1]) : d;
};
const N = argN('n', 2000);
const WANT = process.argv.slice(2).filter(a => !a.startsWith('--')).map(Number);
const LV = WANT.length ? WANT : [21, 25];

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
function rnd(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
function hist(arr, bins) {
  const out = new Array(bins.length).fill(0);
  arr.forEach(v => { for (let i = bins.length - 1; i >= 0; i--) if (v >= bins[i]) { out[i]++; break; } });
  return out;
}

const c4 = ctxOf('tangram4');
LV.forEach(n => {
  const lv = c4.S.levels.find(l => l.id === n);
  if (!lv) { console.log('没有第 ' + n + ' 关'); return; }
  const base = lv.solution.map(s => ({ id: s.id, x: s.x, y: s.y, angle: s.angle || 0, flipped: !!s.flipped }));
  const tgt = base.map(st => G.toWorld(c4.LOCAL[st.id], st));
  const r = rnd(n * 977 + 7);
  let pass = 0, tot = 0;
  const worst = [];
  const homeSeen = [];
  for (let t = 0; t < N; t++) {
    const R = 0.15 + r() * 0.75;                 // 撒点半径（u）
    const rot = r() < 0.5 ? 0 : 1;               // 一半的盘「角度也乱转」
    const pose = base.map(st => {
      const a = Math.atan2(0, 1) + r() * Math.PI * 2;
      const d = R * Math.sqrt(r());
      const k = rot ? ([-1, 0, 1, 2, 3][Math.floor(r() * 2.999)]) * 45 : 0;
      return { id: st.id, x: st.x + Math.cos(a) * d * c4.U, y: st.y + Math.sin(a) * d * c4.U,
        angle: st.angle + k, flipped: st.flipped };
    });
    const p = pose.map(st => G.toWorld(c4.LOCAL[st.id], st));
    const res = mk(c4, lv).judgeFlex(p, { relaxR: FREE.slotTolU * c4.U, tryRotate: false });
    tot++;
    if (res.ok) {
      pass++;
      /* 两个量，别混：
       *   ① 绝对「离家」mx：每块离题解槽位多远（u）。位置本来就自由，
       *      整盘平移会让这个数整体变大却完全合法 —— 不能当「乱」的指标。
       *   ② **相对残差** rel：先把最贴合的那块当作公共帧（与 judge.js
       *      _pairSlots 同一规则），再看最远那块还剩多少（u）。
       *      这才是漂移闸门量的东西，也是「块与块之间对不齐」的真实大小。 */
      let mx = 0, moved2 = 0;
      const dv = pose.map(st => {
        const tc = G.centroid(G.toWorld(c4.LOCAL[st.id], base.find(b => b.id === st.id)));
        const pc = G.centroid(G.toWorld(c4.LOCAL[st.id], st));
        const d = Math.hypot(pc[0] - tc[0], pc[1] - tc[1]) / c4.U;
        if (d > mx) mx = d;
        if (d > 0.2) moved2++;
        return [(pc[0] - tc[0]) / c4.U, (pc[1] - tc[1]) / c4.U];
      });
      let rel = Infinity;
      dv.forEach(fr => {
        let w = 0;
        dv.forEach(v => {
          const rr = Math.hypot(v[0] - fr[0], v[1] - fr[1]);
          if (rr > w) w = rr;
        });
        if (w < rel) rel = w;
      });
      homeSeen.push(rel);
      worst.push({ mx, rel, moved2, R, rot, relaxed: !!res.relaxed, diff: res.diff, raw: res.rawDiff, home: res.homeMax,
        shape: res.shapeMax, chunk: res.chunkDiff, out: res.outAbs, hole: res.pieceHole || 0,
        pose: pose.map(st => st.id + ':' + st.x.toFixed(1) + ':' + st.y.toFixed(1) + ':' + st.angle + ':' + (st.flipped ? 1 : 0)).join(';') });
    }
  }
  /* 最离谱的 3 个过盘（相对残差最大） */
  worst.sort((a, b) => b.rel - a.rel);
  console.log('\n=== 四巧板第 ' + n + ' 关（' + N + ' 盘随机乱摆）判过 ' + (100 * pass / tot).toFixed(1) + '%）');
  if (!pass) return;
  const bins = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1.0];
  const h = hist(homeSeen, bins);
  console.log('  过盘里「块间相对残差」分布（u，去掉公共平移后最远那块还剩多少）:');
  bins.forEach((b, i) => { if (h[i]) console.log('    ≥' + b.toFixed(1) + 'u : ' + h[i] + ' 盘'); });
  worst.slice(0, 3).forEach(w => {
    console.log('  !! 残差 ' + w.rel.toFixed(2) + 'u（绝对离家 ' + w.mx.toFixed(2) + 'u） 撒点 R=' + w.R.toFixed(2) +
      '  diff=' + (w.diff * 100).toFixed(1) + '% raw=' + (w.raw * 100).toFixed(1) +
      '% home=' + w.home.toFixed(2) + ' shape=' + w.shape.toFixed(2) +
      ' chunk=' + (w.chunk * 100).toFixed(1) + '% out=' + (w.out * 100).toFixed(1) + '%' +
      ' hole=' + (w.hole * 100).toFixed(1) + '%');
    console.log('     ' + w.pose);
  });
});
