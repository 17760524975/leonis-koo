/* 指标可分性诊断：把「单块错位」和「手摆噪声」的各项判定量摊开对比，
 * 找出真正能把两者分开的那一维（而不是一味收紧 R）。
 * 用法：node tools/diag_judge_metrics.js [tangram4|tangram7]
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE;
const which = process.argv[2] || 'tangram4';
const SETS = global.TANGRAM_SETS;
function mk(it, R) {
  const polys = it.lv.solution.map(st => G.toWorld(it.LOCAL[st.id], st));
  const f = new J.FreeJudge();
  f.pass = FREE.passDiff; f.near = FREE.nearDiff;
  f.bandCells = FREE.bandU == null ? FREE.bandCells : Math.max(1, Math.round(FREE.bandU * it.UNIT / 4));
  f.rawCapDiff = FREE.rawCapDiff; f.rawAltCap = FREE.rawAltCap;
  f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileMinFrac = FREE.tileMinFrac; f.inPlaceTol = FREE.inPlaceTol;
  f.spinBadMax = FREE.spinBadMax; f.inTolAltAbs = FREE.inTolAltAbs;
  f.gridTolDeg = FREE.gridTolDeg; f.driftTol = R;
  f.altMinPieces = FREE.altMinPieces; f.altTiling = it.n >= FREE.altMinPieces;
  f.spin45 = FREE.wholeRot !== 0; f.unitPx = it.UNIT;
  f.setPieces(polys);
  f.setPileSlots(it.lv.solution.map(st => ({ x: st.x, y: st.y })));
  return f;
}
let seed = 777;
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
function pct(arr, p) { if (!arr.length) return 0; const a = arr.slice().sort((x,y)=>x-y); return a[Math.min(a.length-1, Math.floor(p*a.length))]; }
const items = [];
Object.keys(SETS).forEach(k => {
  if (k !== which) return;
  const set = SETS[k], ds = set.dataset, U = ds.unitScale, LOCAL = {};
  Object.keys(ds.pieces).forEach(id => { LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(v => [v[0]*U, v[1]*U]); });
  set.levels.forEach(lv => items.push({ key:k, lv, LOCAL, UNIT:U, n:lv.solution.length }));
});
const DIRS = [[1,0],[-1,0],[0,1],[0,-1],[0.7071,0.7071],[-0.7071,0.7071],[0.7071,-0.7071],[-0.7071,-0.7071]];
const R = 10;   // 先不放水：R 设很大只用于让 judge 内部不因 drift 提前退出
const groups = { 'off0.12': [], 'off0.15': [], 'off0.18': [], 'off0.22': [], 'noise0.06': [], 'noise0.10': [], 'noise0.14': [] };
function grab(r) {
  return { diff: r.diff, raw: r.rawDiff, hole: r.pieceHole, holeAbs: r.pieceHoleAbs,
    chunk: r.chunkDiff, outAbs: r.outAbs, outMax: r.outMax, tile: r.tileMin,
    shape: r.shapeMax, home: r.homeMax, drift: r.drift == null ? 0 : r.drift, ok: r.ok };
}
items.forEach(it => {
  const sol = it.lv.solution.map(st => G.toWorld(it.LOCAL[st.id], st));
  const f = mk(it, R);
  [['off0.12',0.12],['off0.15',0.15],['off0.18',0.18],['off0.22',0.22]].forEach(([name,d]) => {
    for (let i = 0; i < it.lv.solution.length; i++) {
      DIRS.forEach(dr => {
        const polys = sol.map((p, k) => {
          if (k !== i) return p;
          const st = it.lv.solution[i];
          return G.toWorld(it.LOCAL[st.id], { x: st.x + dr[0]*d*it.UNIT, y: st.y + dr[1]*d*it.UNIT, angle: st.angle, flipped: st.flipped });
        });
        groups[name].push(grab(f.judge(polys, { tryRotate: false })));
      });
    }
  });
  [['noise0.06',0.06],['noise0.10',0.10],['noise0.14',0.14]].forEach(([name,sig]) => {
    for (let t = 0; t < 20; t++) {
      const polys = it.lv.solution.map(st => G.toWorld(it.LOCAL[st.id], {
        x: st.x + (rnd()*2-1)*sig*it.UNIT, y: st.y + (rnd()*2-1)*sig*it.UNIT, angle: st.angle, flipped: st.flipped }));
      groups[name].push(grab(f.judge(polys, { tryRotate: false })));
    }
  });
});
const keys = ['diff','raw','hole','holeAbs','chunk','outAbs','outMax','tile','shape','home','drift'];
console.log('组别        n     ' + keys.map(k => k.padStart(9)).join('') + '   ok%');
Object.keys(groups).forEach(g => {
  const arr = groups[g];
  const okN = arr.filter(x => x.ok).length;
  console.log(g.padEnd(11) + String(arr.length).padEnd(6) +
    keys.map(k => pct(arr.map(x => x[k]), 0.90).toFixed(3).padStart(9)).join('') +
    '   ' + (100*okN/arr.length).toFixed(1));
});
console.log('\n（每格 = 该量的 p90；ok% = 原样 judge 通过率，仅作参照）');
