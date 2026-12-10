/* 参数扫描：恢复四巧板「另一解」通路后，tileTolU 取多少既能容纳手摆、又不放过错拼 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE;
const SETS = globalThis.TANGRAM_SETS;

const ITEMS = [];
Object.keys(SETS).forEach(function (k) {
  const s = SETS[k], ds = s.dataset, U = ds.unitScale, LOCAL = {};
  Object.keys(ds.pieces).forEach(function (id) {
    LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(function (v) { return [v[0] * U, v[1] * U]; });
  });
  s.levels.forEach(function (lv) { ITEMS.push({ set: k, lv: lv, LOCAL: LOCAL, UNIT: U, DS: ds }); });
});
function mk(it, opt) {
  opt = opt || {};
  const f = new J.FreeJudge();
  f.pass = FREE.passDiff; f.near = FREE.nearDiff;
  f.bandCells = FREE.bandU == null ? FREE.bandCells : Math.max(1, Math.round(FREE.bandU * it.UNIT / 4));
  f.rawCapDiff = FREE.rawCapDiff; f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileTolU = opt.tileTolU == null ? FREE.tileTolU : opt.tileTolU;
  f.tileMinFrac = opt.tileMinFrac == null ? FREE.tileMinFrac : opt.tileMinFrac;
  f.inTolAlt = FREE.inTolAlt; f.inPlaceTol = FREE.inPlaceTol; f.unitPx = it.UNIT;
  f.altMinPieces = opt.altMin == null ? 4 : opt.altMin;
  f.altTiling = it.DS.pieceOrder.length >= f.altMinPieces;
  f.setPieces(it.lv.solution.map(function (st) { return G.toWorld(it.LOCAL[st.id], st); }));
  return f;
}
function pose(it) {
  return it.lv.solution.map(function (st) { return { id: st.id, x: st.x, y: st.y, angle: st.angle, flipped: !!st.flipped }; });
}
function polys(it, p) { return p.map(function (st) { return G.toWorld(it.LOCAL[st.id], st); }); }
function jit(p, U, f, seed) {
  let s = seed;
  const r = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648 - 0.5; };
  return p.map(st => Object.assign({}, st, { x: st.x + r() * 2 * f * U, y: st.y + r() * 2 * f * U }));
}

/* 第 2 关用户那一盘：绿块与蓝三角互换 */
const it2 = ITEMS.filter(x => x.set === 'tangram4' && x.lv.id === 2)[0];
const alt2 = pose(it2).map(s => {
  const o = Object.assign({}, s);
  if (s.id === 'B') { o.x = 619.2; o.y = 586.7; o.angle = 270; o.flipped = false; }
  if (s.id === 'C') { o.x = 537.9; o.y = 554.2; o.angle = 0; o.flipped = false; }
  return o;
});

const angles = [8, 10, 20, 45, 90, 180, 270];
function audit(opt) {
  const by = {};
  const bump = (k, f) => { by[k] = by[k] || { legalPass: 0, legalTot: 0, wrongBlocked: 0, wrongTot: 0 }; by[k][f]++; };
  ITEMS.forEach(it => {
    const base = pose(it);
    /* 标准解 + 手摆 */
    [0, 0.10, 0.15].forEach(fr => {
      for (let k = 0; k < 12; k++) {
        const p = fr ? jit(base, it.UNIT, fr, 1000 + k + it.lv.id * 31) : base;
        bump(it.set, 'legalTot');
        if (mk(it, opt).judge(polys(it, p), { tryRotate: false }).ok) bump(it.set, 'legalPass');
      }
    });
    /* 错拼：每块原地转 */
    base.forEach(st => {
      angles.forEach(da => {
        const p = base.map(s => s.id === st.id ? Object.assign({}, s, { angle: ((s.angle + da) % 360 + 360) % 360 }) : Object.assign({}, s));
        bump(it.set, 'wrongTot');
        if (!mk(it, opt).judge(polys(it, p), { tryRotate: false }).ok) bump(it.set, 'wrongBlocked');
      });
    });
  });
  return by;
}

console.log('第 2 关「绿/蓝互换」：');
[0.18, 0.22, 0.26, 0.30, 0.34].forEach(tt => {
  const r0 = mk(it2, { tileTolU: tt }).judge(polys(it2, alt2), { tryRotate: false });
  let p1 = 0, p15 = 0;
  for (let k = 0; k < 40; k++) {
    if (mk(it2, { tileTolU: tt }).judge(polys(it2, jit(alt2, it2.UNIT, 0.10, 500 + k)), { tryRotate: false }).ok) p1++;
    if (mk(it2, { tileTolU: tt }).judge(polys(it2, jit(alt2, it2.UNIT, 0.15, 600 + k)), { tryRotate: false }).ok) p15++;
  }
  console.log(`  tileTolU=${tt}  无抖动=${r0.ok ? 'Y' : 'n'}  ±0.10u=${p1}/40  ±0.15u=${p15}/40`);
});

console.log('\n分组审计（错拼＝每块原地转 8/10/20/45/90/180/270°）：');
[[0.30, 4], [0.30, 5], [0.18, 5]].forEach(([tt, am]) => {
  const by = audit({ tileTolU: tt, altMin: am });
  console.log(`  tileTolU=${tt} altMin=${am}` + (am === 5 ? '（四巧板关通路＝v0.94 基线）' : '（四巧板开通路）'));
  Object.keys(by).forEach(k => {
    const a = by[k];
    console.log(`    ${k}: 合法通过 ${a.legalPass}/${a.legalTot}` +
      `  错拼拦截 ${a.wrongBlocked}/${a.wrongTot}` +
      `（放过 ${a.wrongTot - a.wrongBlocked}，${((a.wrongTot - a.wrongBlocked) / a.wrongTot * 100).toFixed(1)}%）`);
  });
});
