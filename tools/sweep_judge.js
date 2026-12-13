/* 判定阈值标定：在「错位必须拦」与「手摆必须过」之间找 R。
 * 用法：node tools/sweep_judge.js [tangram4|tangram7|all]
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
  f.pass = FREE.passDiff;
  f.near = FREE.nearDiff;
  f.bandCells = FREE.bandU == null ? FREE.bandCells : Math.max(1, Math.round(FREE.bandU * it.UNIT / 4));
  f.rawCapDiff = FREE.rawCapDiff; f.rawAltCap = FREE.rawAltCap;
  f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileMinFrac = FREE.tileMinFrac; f.inPlaceTol = FREE.inPlaceTol;
  f.spinBadMax = FREE.spinBadMax; f.inTolAltAbs = FREE.inTolAltAbs;
  f.gridTolDeg = FREE.gridTolDeg; f.driftTol = R;
  f.altMinPieces = FREE.altMinPieces; f.altTiling = it.n >= FREE.altMinPieces;
  f.spin45 = FREE.wholeRot !== 0;
  f.unitPx = it.UNIT;
  f.setPieces(polys);
  f.setPileSlots(it.lv.solution.map(st => ({ x: st.x, y: st.y })));
  return f;
}
/* 线性同余伪随机，保证可复现 */
let seed = 20261213;
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }

const DIRS = [[1,0],[-1,0],[0,1],[0,-1],[0.7071,0.7071],[-0.7071,0.7071],[0.7071,-0.7071],[-0.7071,-0.7071]];
const OFFS = [0.14, 0.16, 0.18, 0.20, 0.22];
const RO = process.argv.find(a => a.indexOf('--R=') === 0);
const RS = RO ? [parseFloat(RO.slice(4))] : [0.22, 0.18, 0.16, 0.14, 0.12];
const SIGMAS = [0.06, 0.10, 0.14];
const NNOISE = 6;

const items = [];
Object.keys(SETS).forEach(k => {
  if (which !== 'all' && k !== which) return;
  const set = SETS[k], ds = set.dataset, U = ds.unitScale;
  const LOCAL = {};
  Object.keys(ds.pieces).forEach(id => {
    LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(v => [v[0] * U, v[1] * U]);
  });
  set.levels.forEach(lv => items.push({ key: k, lv, LOCAL, UNIT: U, n: lv.solution.length }));
});
console.log('样本 ' + items.length + ' 关（' + which + '）');

/* 预生成：错位样本与噪声样本（与 R 无关，避免重复构造） */
const offsets = items.map(it => {
  const sol = it.lv.solution.map(st => G.toWorld(it.LOCAL[st.id], st));
  const out = [];
  for (let i = 0; i < it.lv.solution.length; i++) {
    OFFS.forEach(d => {
      DIRS.forEach(dr => {
        out.push({ i, d, polys: sol.map((p, k) => {
          if (k !== i) return p;
          const st = it.lv.solution[i];
          return G.toWorld(it.LOCAL[st.id], { x: st.x + dr[0]*d*it.UNIT, y: st.y + dr[1]*d*it.UNIT,
            angle: st.angle, flipped: st.flipped });
        }) });
      });
    });
  }
  return out;
});
const noises = items.map(it => {
  const arr = [];
  for (let t = 0; t < NNOISE; t++) {
    SIGMAS.forEach(sig => {
      arr.push({ sig, polys: it.lv.solution.map(st => G.toWorld(it.LOCAL[st.id], {
        x: st.x + (rnd()*2-1)*sig*it.UNIT, y: st.y + (rnd()*2-1)*sig*it.UNIT,
        angle: st.angle, flipped: st.flipped })) });
    });
  }
  return arr;
});

const t0 = Date.now();
RS.forEach(R => {
  let offN = 0, offPass = 0;
  const perD = {};
  let noiseN = 0, noisePass = 0;
  const perSig = {};
  items.forEach((it, k) => {
    const f = mk(it, R);
    offsets[k].forEach(o => {
      const r = f.judgeFlex(o.polys, { relaxR: R * it.UNIT, tryRotate: false });
      offN++; if (r.ok) { offPass++; perD[o.d.toFixed(2)] = (perD[o.d.toFixed(2)] || 0) + 1; }
    });
    noises[k].forEach(o => {
      const f2 = k === 0 ? f : mk(it, R);
      const r = f2.judgeFlex(o.polys, { relaxR: R * it.UNIT, tryRotate: false });
      noiseN++; if (r.ok) noisePass++; else perSig[o.sig.toFixed(2)] = (perSig[o.sig.toFixed(2)] || 0) + 1;
    });
  });
  console.log('\nR=' + R + 'u');
  console.log('  错位放过 ' + (100*offPass/offN).toFixed(2) + '%  (' + offPass + '/' + offN + ')  ' + JSON.stringify(perD));
  console.log('  手摆通过 ' + (100*noisePass/noiseN).toFixed(2) + '%  (' + noisePass + '/' + noiseN + ')  失败分布 ' + JSON.stringify(perSig));
});
console.log('\n耗时 ' + ((Date.now()-t0)/1000).toFixed(1) + 's');
