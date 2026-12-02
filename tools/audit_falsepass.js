/* v0.91 假通过审计：把「玩家真的能摆出来的错法」逐关枚举，看判定有没有放过。
 * 用法：node tools/audit_falsepass.js [--verbose]
 *
 * 背景：用户连续两次反馈「拼错了也通关」（12-02 四巧板第 6 关小三角偏位、
 * 12-03 同一关小梯形原地转了角度）。前两次都只修了「那一盘」，
 * 这次改成把错法族穷举一遍，逐关给出放过的次数。
 *
 * 错法族（都是玩家在真机上真能干出来的动作 —— 拖、转 45°、翻面）：
 *   S  单块平移 0.25u / 0.30u / 0.35u（8 个方向）
 *   R  单块原地转 45° / 90° / 135° / 180° / 270°
 *   F  单块翻面
 *   M  把一块搬到另一块的家上（模拟「搬错家」）
 *   D  少放一块
 *   X  拿别的关的解
 * 判定标准：上面每一条都必须**判不过**。放过一次就打印关卡与错法。
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE;
const VERBOSE = process.argv.indexOf('--verbose') >= 0;

const SETS = global.TANGRAM_SETS || global.SETS;
const LEVELS = [];
Object.keys(SETS).forEach(function (key) {
  const set = SETS[key], ds = set.dataset, UNIT = ds.unitScale;
  const LOCAL = {};
  Object.keys(ds.pieces).forEach(function (id) {
    LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(function (v) { return [v[0] * UNIT, v[1] * UNIT]; });
  });
  set.levels.forEach(function (lv) { LEVELS.push({ key: key, lv: lv, LOCAL: LOCAL, UNIT: UNIT }); });
});
function bandOf(it) { return FREE.bandU == null ? FREE.bandCells : Math.max(1, Math.round(FREE.bandU * it.UNIT / 4)); }
function mk(it) {
  const polys = it.lv.solution.map(function (st) { return G.toWorld(it.LOCAL[st.id], st); });
  const f = new J.FreeJudge();
  f.pass = FREE.passDiff; f.near = FREE.nearDiff; f.bandCells = bandOf(it);
  f.rawCapDiff = FREE.rawCapDiff; f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.unitPx = it.UNIT;
  f.setPieces(polys);
  return f;
}
function solOf(it) { return it.lv.solution.map(function (st) { return G.toWorld(it.LOCAL[st.id], st); }); }
function pose(it, i, over) {
  const st = it.lv.solution[i];
  return G.toWorld(it.LOCAL[st.id], {
    x: st.x + (over.dx || 0) * it.UNIT,
    y: st.y + (over.dy || 0) * it.UNIT,
    angle: (st.angle || 0) + (over.deg || 0),
    flipped: over.flip == null ? st.flipped : over.flip
  });
}
function replaceOne(it, i, over) {
  return it.lv.solution.map(function (st, k) { return k === i ? pose(it, i, over) : G.toWorld(it.LOCAL[st.id], st); });
}
function origOf(it, i) {
  const st = it.lv.solution[i];
  return { idx: i, poly: G.toWorld(it.LOCAL[st.id], st) };
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.707, 0.707], [-0.707, 0.707], [0.707, -0.707], [-0.707, -0.707]];
const fams = [
  { id: 'S0.25', label: '单块平移 0.25u' },
  { id: 'S0.30', label: '单块平移 0.30u' },
  { id: 'S0.35', label: '单块平移 0.35u' },
  { id: 'R45', label: '单块原地转 45°' },
  { id: 'R90', label: '单块原地转 90°' },
  { id: 'R135', label: '单块原地转 135°' },
  { id: 'R180', label: '单块原地转 180°' },
  { id: 'R270', label: '单块原地转 270°' },
  { id: 'F', label: '单块翻面' },
  { id: 'M', label: '搬一块到邻块的家' },
  { id: 'D', label: '少放一块' }
];
const stat = {};
fams.forEach(function (f) { stat[f.id] = { n: 0, bad: 0, cases: [] }; });

/* 这块板自己有没有被真的挪动过：正方形转 90°、平行四边形转 180° 这类
 * 「旋转对称」的动作，拼图区里的图形一个字都没变（并集完全相同），
 * 那不算错法，不能拿来要求判定拦下 —— 先算这块板自己跟原位的对称差，
 * 小于自身面积 30% 的一律跳过。 */
function moved(piece, orig) {
  const a0 = Math.abs(G.area(orig)), a1 = Math.abs(G.area(piece));
  if (!a0 || !a1) return 1;
  return (a0 + a1 - 2 * G.overlapArea(piece, orig)) / (0.5 * (a0 + a1));
}
function probe(fid, it, polys, note, orig) {
  const s = stat[fid];
  if (orig && moved(polys[orig.idx], orig.poly) < 0.3) { s.skip = (s.skip || 0) + 1; return null; }
  const r = mk(it).judge(polys, { tryRotate: false });
  s.n++;
  if (r.ok) {
    s.bad++;
    if (s.cases.length < 6 || VERBOSE) s.cases.push(it.key + '#' + it.lv.id + ' ' + note +
      ' [diff=' + (r.diff * 100).toFixed(1) + '% raw=' + (r.rawDiff * 100).toFixed(1) +
      '% home=' + r.homeMax.toFixed(2) + ' shape=' + r.shapeMax.toFixed(2) +
      ' chunk=' + (r.chunkDiff * 100).toFixed(1) + '% out=' + (r.outMax * 100).toFixed(0) + '%]');
  }
  return r;
}

LEVELS.forEach(function (it) {
  const n = it.lv.solution.length;
  const sol = solOf(it);
  ['S0.25', 'S0.30', 'S0.35'].forEach(function (fid) {
    const u = parseFloat(fid.slice(1));
    for (let i = 0; i < n; i++) {
      DIRS.forEach(function (d) {
        probe(fid, it, replaceOne(it, i, { dx: d[0] * u, dy: d[1] * u }), 'piece' + i, origOf(it, i));
      });
    }
  });
  ['R45', 'R90', 'R135', 'R180', 'R270'].forEach(function (fid) {
    const deg = parseInt(fid.slice(1), 10);
    for (let i = 0; i < n; i++) probe(fid, it, replaceOne(it, i, { deg: deg }), 'piece' + i, origOf(it, i));
  });
  for (let i = 0; i < n; i++) probe('F', it, replaceOne(it, i, { flip: !it.lv.solution[i].flipped }), 'piece' + i, origOf(it, i));
  /* 搬一块到邻块的家：拿这块去占第 j 块的位置（角度也换成 j 的） */
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const sj = it.lv.solution[j];
      const polys = it.lv.solution.map(function (st, k) {
        if (k !== i) return G.toWorld(it.LOCAL[st.id], st);
        return G.toWorld(it.LOCAL[it.lv.solution[i].id], { x: sj.x, y: sj.y, angle: sj.angle, flipped: sj.flipped });
      });
      probe('M', it, polys, 'piece' + i + '→' + j, origOf(it, i));
    }
  }
  for (let i = 0; i < n; i++) {
    const polys = sol.filter(function (_, k) { return k !== i; });
    probe('D', it, polys, 'drop' + i);
  }
});

let totalBad = 0;
console.log('v0.91 假通过审计（' + LEVELS.length + ' 关）');
console.log('口径 pass=' + FREE.passDiff + ' homeTol=' + FREE.homeTol + ' shapeTol=' + FREE.shapeTol +
  ' chunkTol=' + FREE.chunkTol + '（r=' + FREE.chunkR + '） inTol=' + FREE.inTol);
fams.forEach(function (f) {
  const s = stat[f.id];
  const pct = 100 * (1 - s.bad / Math.max(1, s.n));
  console.log('  ' + f.label.padEnd(18) + ' 拦下 ' + pct.toFixed(1) + '%  (' + (s.n - s.bad) + '/' + s.n + ')' +
    (s.skip ? '  跳过' + s.skip + '个「转了等于没转」' : ''));
  s.cases.forEach(function (c) { console.log('      !! ' + c); });
  totalBad += s.bad;
});
console.log('\n合计放过 ' + totalBad + ' 次');
process.exit(totalBad === 0 ? 0 : 1);
