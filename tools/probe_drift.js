/* 判定容忍度探针：固定其余块，单块沿 8 方向平移 d，量「最大仍判过」的 d。
 * 走 core 的真实入口 judgeFlex（含平移松弛 + 漂移闸门），不是 audit_falsepass 的 judge。
 * 用法：node tools/probe_drift.js [setKey] [--all]
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE;
const only = process.argv[2] && process.argv[2][0] !== '-' ? process.argv[2] : null;
const SETS = global.TANGRAM_SETS || global.SETS;

function bandOf(U) { return FREE.bandU == null ? FREE.bandCells : Math.max(1, Math.round(FREE.bandU * U / 4)); }
function mk(it) {
  const polys = it.lv.solution.map(st => G.toWorld(it.LOCAL[st.id], st));
  const f = new J.FreeJudge();
  f.pass = FREE.passDiff; f.near = FREE.nearDiff; f.bandCells = bandOf(it.UNIT);
  f.rawCapDiff = FREE.rawCapDiff; f.rawAltCap = FREE.rawAltCap;
  f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileMinFrac = FREE.tileMinFrac; f.inPlaceTol = FREE.inPlaceTol;
  f.spinBadMax = FREE.spinBadMax; f.inTolAltAbs = FREE.inTolAltAbs;
  f.gridTolDeg = FREE.gridTolDeg; f.driftTol = FREE.slotTolU;
  f.altMinPieces = FREE.altMinPieces; f.altTiling = it.n >= FREE.altMinPieces;
  f.spin45 = (FREE.wholeRot !== 0);
  f.unitPx = it.UNIT;
  f.setPieces(polys);
  f.setPileSlots(it.lv.solution.map(st => ({ x: st.x, y: st.y })));
  return f;
}
const DIRS = [[1,0],[-1,0],[0,1],[0,-1],[0.7071,0.7071],[-0.7071,0.7071],[0.7071,-0.7071],[-0.7071,-0.7071]];
const STEPS = [0.06,0.08,0.10,0.12,0.14,0.16,0.18,0.20,0.22,0.25,0.30,0.35];
const rows = [];
Object.keys(SETS).forEach(key => {
  if (only && key !== only) return;
  const set = SETS[key], ds = set.dataset, U = ds.unitScale;
  const LOCAL = {};
  Object.keys(ds.pieces).forEach(id => { LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(v => [v[0]*U, v[1]*U]); });
  set.levels.forEach(lv => {
    const it = { key, lv, LOCAL, UNIT: U, n: lv.solution.length };
    const sol = lv.solution.map(st => G.toWorld(LOCAL[st.id], st));
    for (let i = 0; i < lv.solution.length; i++) {
      let worst = 0, worstD = null, worstDir = null;
      for (const d of STEPS) {
        let pass = false, hitDir = null;
        for (const dr of DIRS) {
          const polys = sol.map((p, k) => {
            if (k !== i) return p;
            const st = lv.solution[i];
            return G.toWorld(LOCAL[st.id], { x: st.x + dr[0]*d*U, y: st.y + dr[1]*d*U, angle: st.angle, flipped: st.flipped });
          });
          const f = mk(it);
          const r = f.judgeFlex(polys, { relaxR: FREE.slotTolU * U, tryRotate: false });
          if (r.ok) { pass = true; hitDir = dr.join(','); break; }
        }
        if (pass) { worst = d; worstDir = hitDir; }
      }
      if (worst >= 0.12) rows.push({ key, id: lv.id, piece: lv.solution[i].id, idx: i, tol: worst, dir: worstDir });
    }
  });
});
rows.sort((a,b) => b.tol - a.tol);
console.log('阈值 slotTolU=' + FREE.slotTolU + 'U  homeTol=' + FREE.homeTol + ' shapeTol=' + FREE.shapeTol +
  ' holeTol=' + FREE.holeTol + ' pass=' + FREE.passDiff);
console.log('单块位移「仍判过」的最大 d ≥ 0.12u 的样本：' + rows.length + ' 个');
const hist = {};
rows.forEach(r => { const k = r.tol.toFixed(2); hist[k] = (hist[k] || 0) + 1; });
Object.keys(hist).sort((a,b)=>b-a).forEach(k => console.log('  ' + k + 'u : ' + hist[k]));
console.log('--- 最严重的 25 个');
rows.slice(0, 25).forEach(r => console.log('  ' + r.key + '#' + r.id + ' ' + r.piece + '(' + r.idx + ') 忍到 ' + r.tol.toFixed(2) + 'u dir=' + r.dir));
