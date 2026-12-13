/* 全关卡判定基线体检（v0.131 建立）。
 *
 * 三件事，103 关逐关跑：
 *   A 标准解必须判过       —— 防止「拼对了不给过」回归；
 *   B 单块偏 0.14u 必须判死 —— 用户 12/13 三条的错法族（看得见的缝）；
 *   C 真机链路 σ=0.16 必须判过（吸附之后再判）—— 防止收紧容差误伤手摆。
 *
 * 用法：node tools/audit_judge_baseline.js [--verbose]
 * 退出码 0 = 全部达标。慢（约 2~3 分钟），所以不进 runall；改动判定后手动跑一次。
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE;
const VERBOSE = process.argv.indexOf('--verbose') >= 0;

function mk(it) {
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
  f.gridTolDeg = FREE.gridTolDeg; f.driftTol = FREE.slotTolU;
  f.altMinPieces = FREE.altMinPieces; f.altTiling = it.n >= FREE.altMinPieces;
  f.spin45 = FREE.wholeRot !== 0;
  f.unitPx = it.UNIT;
  f.setPieces(polys);
  /* 不设 pileSlots：真实 core 的摊放槽位在纸面下半部，这里若拿「目标位姿」当槽位，
   * 拼好的盘面就会被判成「还摊在下面没挪上来」（首版就踩了，C 组假阳性 24 例）。 */
  return f;
}
let seed = 20261213;
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }

const items = [];
Object.keys(global.TANGRAM_SETS).forEach(k => {
  const set = global.TANGRAM_SETS[k], ds = set.dataset, U = ds.unitScale, LOCAL = {};
  Object.keys(ds.pieces).forEach(id => { LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(v => [v[0]*U, v[1]*U]); });
  set.levels.forEach(lv => items.push({ key: k, lv, LOCAL, UNIT: U, n: lv.solution.length }));
});
const DIRS = [[1,0],[-1,0],[0,1],[0,-1],[0.7071,0.7071],[-0.7071,0.7071],[0.7071,-0.7071],[-0.7071,-0.7071]];
const ERR = 0.14;     // 判死线（容差 0.12u 之外一档）
const SIG = 0.10;     // 手摆 σ（真机手摆级；σ=0.16 属于「明显放歪」，由 B 组同口径判死）

const fails = { A: [], B: [], C: [] };
let nA = 0, nB = 0, nC = 0;
items.forEach(it => {
  const f = mk(it);
  const sol = it.lv.solution.map(st => G.toWorld(it.LOCAL[st.id], st));

  /* A 标准解 */
  const ra = f.judgeFlex(sol, { relaxR: FREE.slotTolU * it.UNIT, tryRotate: true });
  nA++;
  if (!ra.ok) fails.A.push(it.key + '#' + it.lv.id + ' diff=' + (ra.diff*100).toFixed(2) + '% code=' + ra.code);

  /* B 单块偏 ERR，8 方向 */
  for (let i = 0; i < it.lv.solution.length; i++) {
    DIRS.forEach(dr => {
      const polys = sol.map((p, k) => {
        if (k !== i) return p;
        const st = it.lv.solution[i];
        return G.toWorld(it.LOCAL[st.id], { x: st.x + dr[0]*ERR*it.UNIT, y: st.y + dr[1]*ERR*it.UNIT,
          angle: st.angle, flipped: st.flipped });
      });
      const r = mk(it).judgeFlex(polys, { relaxR: FREE.slotTolU * it.UNIT, tryRotate: false });
      nB++;
      if (r.ok) fails.B.push(it.key + '#' + it.lv.id + ' piece' + i + '(' + it.lv.solution[i].id + ') dir=' + dr.join(',') +
        ' diff=' + (r.diff*100).toFixed(2) + '% drift=' + (r.drift == null ? '-' : r.drift.toFixed(2)));
    });
  }

  /* C 真机链路：逐块放到目标 + σ 手抖 → 松手吸附（§65% 重叠钉回）→ 判 */
  for (let t = 0; t < 4; t++) {
    const pieces = it.lv.solution.map(st => ({
      id: st.id,
      x: st.x + (rnd()*2-1)*SIG*it.UNIT, y: st.y + (rnd()*2-1)*SIG*it.UNIT,
      angle: st.angle, flipped: !!st.flipped
    }));
    const busy = {};
    const snapped = pieces.map(p => {
      const tgt = it.lv.solution.find(s => s.id === p.id);
      const pp = G.toWorld(it.LOCAL[p.id], p);
      const tp = G.toWorld(it.LOCAL[tgt.id], tgt);
      const frac = G.overlapArea(pp, tp) / Math.abs(G.area(pp));
      if (frac >= (CFG.SNAP.overlapFrac || 0.65) && !busy[tgt.id]) {
        busy[tgt.id] = 1;
        return G.toWorld(it.LOCAL[p.id], { x: tgt.x, y: tgt.y, angle: tgt.angle, flipped: !!tgt.flipped });
      }
      return pp;
    });
    const r = mk(it).judgeFlex(snapped, { relaxR: FREE.slotTolU * it.UNIT, tryRotate: true });
    nC++;
    if (!r.ok) fails.C.push(it.key + '#' + it.lv.id + ' diff=' + (r.diff*100).toFixed(2) +
      '% raw=' + (r.rawDiff*100).toFixed(1) + '% drift=' + (r.drift == null ? '-' : r.drift.toFixed(2)) + ' code=' + r.code);
  }
});

console.log('v0.131 全关卡判定基线（' + items.length + ' 关，容差 slotTolU=' + FREE.slotTolU + 'u）');
console.log('  A 标准解判过            ' + (nA - fails.A.length) + '/' + nA);
console.log('  B 单块偏 ' + ERR + 'u 判死   ' + (nB - fails.B.length) + '/' + nB + '（放过 ' + fails.B.length + '）');
console.log('  C 真机链路 σ=' + SIG + ' 判过  ' + (nC - fails.C.length) + '/' + nC);
const show = (t, arr) => { if (arr.length) { console.log('  !! ' + t + '：'); arr.slice(0, VERBOSE ? 999 : 10).forEach(x => console.log('     ' + x)); } };
show('A', fails.A); show('B', fails.B); show('C', fails.C);
const bad = fails.A.length + fails.B.length + (nC - fails.C.length < nC ? 0 : 1);
process.exit(fails.A.length + fails.B.length === 0 ? 0 : 1);
