/* v0.116：一盘的体检报告 —— 松弛前/后的判定量、每块偏移、两种「公共帧」的残差
 * 用法：node tools/diag_mess.js 21 "A:524.9:444.4:135:0;D:549.3:604.6:135:0;C:718.0:411.3:315:0;B:579.9:474.9:135:0"
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE, SETS = globalThis.TANGRAM_SETS;

const lvId = Number(process.argv[2]);
const spec = process.argv[3];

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
const c = ctxOf('tangram4');
const lv = c.S.levels.find(l => l.id === lvId);
const pose = spec.split(';').map(s => {
  const f = s.split(':');
  return { id: f[0], x: +f[1], y: +f[2], angle: +f[3], flipped: f[4] === '1' };
});
const p = pose.map(st => G.toWorld(c.LOCAL[st.id], st));

console.log('== 第 ' + lvId + ' 关');
pose.forEach(st => {
  const t = lv.solution.find(s => s.id === st.id);
  const d = Math.hypot(st.x - t.x, st.y - t.y) / c.U;
  console.log('  ' + st.id + '  偏 ' + d.toFixed(3) + 'u  (' + (st.x - t.x).toFixed(1) + ', ' +
    (st.y - t.y).toFixed(1) + ')  角度 ' + st.angle + '/' + t.angle);
});

const raw = mk(c, lv).judge(p, { tryRotate: false });
console.log('  松弛前： ok=' + raw.ok + ' diff=' + (raw.diff * 100).toFixed(1) + '% raw=' +
  (raw.rawDiff * 100).toFixed(1) + '% home=' + raw.homeMax.toFixed(2) +
  ' shape=' + raw.shapeMax.toFixed(2) + ' chunk=' + (raw.chunkDiff * 100).toFixed(1) +
  '% out=' + (raw.outAbs * 100).toFixed(1) + '% tile=' + raw.tileMin.toFixed(3));

const f2 = mk(c, lv);
const relaxed = f2.relaxBySlots(p, FREE.slotTolU * c.U);
console.log('  松弛： 1-center 残差 = ' + (f2._relaxRes / c.U).toFixed(3) + 'u  R=' + FREE.slotTolU + 'u  配对=' + (relaxed ? '成' : '败'));
if (relaxed) {
  /* 每块真正被挪了多少 */
  let mx = 0;
  pose.forEach((st, i) => {
    const t = G.toWorld(c.LOCAL[st.id], lv.solution.find(s => s.id === st.id));
    const a = G.centroid(p[i]), b = G.centroid(t);
    console.log('    ' + st.id + ' 需要挪 ' + (Math.hypot(b[0] - a[0], b[1] - a[1]) / c.U).toFixed(3) + 'u');
  });
  const r3 = f2.judge(relaxed, { tryRotate: false });
  console.log('  松弛后： ok=' + r3.ok + ' diff=' + (r3.diff * 100).toFixed(1) + '% raw=' +
    (r3.rawDiff * 100).toFixed(1) + '% home=' + r3.homeMax.toFixed(2) +
    ' chunk=' + (r3.chunkDiff * 100).toFixed(1) + '% out=' + (r3.outAbs * 100).toFixed(1) + '%');
}
