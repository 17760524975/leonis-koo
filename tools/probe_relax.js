/* v0.116 探查 2：松弛半径 R 到底卡在哪
 * 量三族样本的 `_relaxRes`（槽位松弛求出的「最远那块残差」，单位 u）：
 *   A 手抖：题库解 + 每块独立随机偏 ±0.15u（真拼对，必须放行）
 *   B 乱摆：每块随机撒在 0.3~0.7u 内、角度仍对（用户说的「很乱」，必须拦）
 *   C 单块错位：0.25/0.30/0.35/0.45u（参考）
 * 用法：node tools/probe_relax.js [--n=400]
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE, SETS = globalThis.TANGRAM_SETS;
const N = (() => {
  const h = process.argv.find(a => a.startsWith('--n='));
  return h ? Number(h.split('=')[1]) : 400;
})();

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
function rnd(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function q(a, p) { const b = a.slice().sort((x, y) => x - y); return +b[Math.min(b.length - 1, Math.floor((b.length - 1) * p))].toFixed(3); }
function line(tag, arr, pass, tot) {
  if (!arr.length) { console.log('  ' + tag + '  无有效松弛样本'); return; }
  console.log('  ' + tag.padEnd(22) + ' res 中位 ' + q(arr, 0.5) + '  p90 ' + q(arr, 0.9) +
    '  p99 ' + q(arr, 0.99) + '  最大 ' + q(arr, 1) +
    (tot ? '   判过 ' + (100 * pass / tot).toFixed(1) + '%' : ''));
}

['tangram4'].forEach(k => {
  const c = ctxOf(k);
  console.log('\n### ' + k + '（' + N + ' 样本/关/族）  R=' + FREE.slotTolU + 'u  步长格=' +
    (FREE.bandU * c.U / 4).toFixed(1));
  c.S.levels.forEach((lv, li) => {
    if (k === 'tangram4' && [21, 25].indexOf(lv.id) < 0) return;   // 先只看用户点名的两关
    const base = lv.solution.map(s => ({ id: s.id, x: s.x, y: s.y, angle: s.angle || 0, flipped: !!s.flipped }));
    const r = rnd(lv.id * 7919 + 3);
    const jit = [], mess = [], one = { 0.25: [], 0.30: [], 0.35: [], 0.45: [] };
    let jitPass = 0, jitTot = 0, messPass = 0, messTot = 0;
    for (let t = 0; t < N; t++) {
      /* A 手抖 ±0.15u */
      const pj = base.map(st => ({ id: st.id, x: st.x + (r() * 2 - 1) * 0.15 * c.U,
        y: st.y + (r() * 2 - 1) * 0.15 * c.U, angle: st.angle, flipped: st.flipped }));
      const pja = pj.map(st => G.toWorld(c.LOCAL[st.id], st));
      const rj = mk(c, lv);
      rj.judgeFlex(pja, { relaxR: FREE.slotTolU * c.U, tryRotate: false });
      jitTot++; if (rj.last && rj.last.ok) jitPass++;
      if (rj._relaxRes != null) jit.push(rj._relaxRes / c.U);
      /* B 乱摆：每块往随机方向撒 0.3~0.7u */
      const pm = base.map(st => {
        const a = r() * Math.PI * 2, d = (0.3 + r() * 0.4) * c.U;
        return { id: st.id, x: st.x + Math.cos(a) * d, y: st.y + Math.sin(a) * d,
          angle: st.angle, flipped: st.flipped };
      });
      const pma = pm.map(st => G.toWorld(c.LOCAL[st.id], st));
      const rm = mk(c, lv);
      rm.judgeFlex(pma, { relaxR: FREE.slotTolU * c.U, tryRotate: false });
      messTot++; if (rm.last && rm.last.ok) messPass++;
      if (rm._relaxRes != null) mess.push(rm._relaxRes / c.U);
      /* C 单块错位 */
      [0.25, 0.30, 0.35, 0.45].forEach(d => {
        const i = Math.floor(r() * base.length), a = r() * Math.PI * 2;
        const po = base.map((st, kk) => kk === i ? Object.assign({}, st,
          { x: st.x + Math.cos(a) * d * c.U, y: st.y + Math.sin(a) * d * c.U }) : st);
        const ro = mk(c, lv);
        ro.judgeFlex(po.map(s => G.toWorld(c.LOCAL[s.id], s)), { relaxR: FREE.slotTolU * c.U, tryRotate: false });
        if (ro._relaxRes != null) one[d].push(ro._relaxRes / c.U);
      });
    }
    console.log('\n-- 第 ' + lv.id + ' 关');
    line('A 手抖 ±0.15u', jit, jitPass, jitTot);
    line('B 乱摆 0.3~0.7u', mess, messPass, messTot);
    [0.25, 0.30, 0.35, 0.45].forEach(d => line('C 单块 ' + d.toFixed(2) + 'u', one[d]));
  });
});
