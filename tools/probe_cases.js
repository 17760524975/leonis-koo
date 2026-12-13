/* v0.133 探针：把用户截图里的三类错误摆法逐关复现，量「还能不能判过」。
 *
 * 三类（对应 12/13 截图）：
 *   A 单块平移（四巧板第 5 关小三角、第 9 关小三角）—— 8 方向扫最大仍判过的位移
 *   B 单块翻面（平行四边形那关「还得翻面才拼得上」）—— flipped 取反，位置/角度不动
 *   C 翻面 + 一点位移（玩家会顺手挪一下让它看着更贴合）
 *   D 单块原地转 ±45°（对照组，v0.94 的 shapeTol 就是管这个的）
 *
 * 走 core 的真实入口 judgeFlex（含平移松弛 + 漂移闸门），不是裸 judge。
 * 用法：node tools/probe_cases.js [setKey]
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE;
/* 「翻面是不是恒等」：有些板（本作的小三角、七巧板的大三角）镜像后与原来逐像素相同，
 * 翻它没有任何视觉变化，探针不该把它算成错误样本 —— v0.133 首版就是被这个坑带偏的。 */
function flipDevU(L, U, id) {
  const p0 = G.toWorld(L[id], { x: 0, y: 0, angle: 0, flipped: false });
  const p1 = G.toWorld(L[id], { x: 0, y: 0, angle: 0, flipped: true });
  let w = 0;
  const one = (P, Q) => { for (const p of P) { let m = 1e9; for (const q of Q) m = Math.min(m, Math.hypot(p[0] - q[0], p[1] - q[1])); if (m > w) w = m; } };
  one(p0, p1); one(p1, p0);
  return w / U;
}
const only = process.argv[2] && process.argv[2][0] !== '-' ? process.argv[2] : null;
const SETS = global.TANGRAM_SETS || global.SETS;

function setDistU(p0, p1, U) {
  let w = 0;
  const one = (P, Q) => { for (const p of P) { let m = 1e9; for (const q of Q) m = Math.min(m, Math.hypot(p[0] - q[0], p[1] - q[1])); if (m > w) w = m; } };
  one(p0, p1); one(p1, p0);
  return w / U;
}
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
const STEPS = [0.06,0.08,0.10,0.12,0.14,0.16,0.20,0.25,0.30,0.35,0.40];

function pose(st, over) {
  return Object.assign({ x: st.x, y: st.y, angle: st.angle, flipped: st.flipped }, over || {});
}
function withPiece(it, k, over, dx, dy) {
  return it.lv.solution.map((st, i) => {
    if (i !== k) return G.toWorld(it.LOCAL[st.id], st);
    return G.toWorld(it.LOCAL[st.id], pose(st, Object.assign({ x: st.x + (dx || 0), y: st.y + (dy || 0) }, over)));
  });
}
function judge(it, polys) {
  const f = mk(it);
  return f.judgeFlex(polys, { relaxR: FREE.slotTolU * it.UNIT, tryRotate: false });
}

const rows = { A: [], B: [], C: [], D: [] };
Object.keys(SETS).forEach(key => {
  if (only && key !== only) return;
  const set = SETS[key], ds = set.dataset, U = ds.unitScale;
  const LOCAL = {};
  Object.keys(ds.pieces).forEach(id => { LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(v => [v[0]*U, v[1]*U]); });
  set.levels.forEach(lv => {
    const it = { key, lv, LOCAL, UNIT: U, n: lv.solution.length };
    lv.solution.forEach((st, i) => {
      /* A 单块平移：最大仍判过的位移 */
      let worst = 0, worstDir = null;
      for (const d of STEPS) {
        let hit = null;
        for (const dr of DIRS) {
          const r = judge(it, withPiece(it, i, null, dr[0]*d*U, dr[1]*d*U));
          if (r.ok) { hit = dr.join(','); break; }
        }
        if (hit) { worst = d; worstDir = hit; }
      }
      rows.A.push({ key, id: lv.id, piece: st.id, idx: i, tol: worst, dir: worstDir });

      /* B 单块翻面：位置角度都不动，只把 flipped 取反 */
      const rB = judge(it, withPiece(it, i, { flipped: !st.flipped }));
      if (flipDevU(LOCAL, U, st.id) <= 0.01) {          // 翻面=逐像素相同，判过是对的
        rows.Bident = (rows.Bident || 0) + 1;
      } else if (rB.ok) {
        rows.B.push({ key, id: lv.id, piece: st.id, idx: i, diff: rB.diff });
      }

      /* C 翻面 + 小位移（0.02~0.12u，8 方向），玩家会顺手挪一下 */
      let hitC = null;
      for (const d of [0.02, 0.04, 0.06, 0.08, 0.10, 0.12]) {
        for (const dr of DIRS) {
          const r = judge(it, withPiece(it, i, { flipped: !st.flipped }, dr[0]*d*U, dr[1]*d*U));
          if (r.ok) { hitC = { d, dir: dr.join(',') }; break; }
        }
        if (hitC) break;
      }
      if (hitC && flipDevU(LOCAL, U, st.id) > 0.01) {
        rows.C.push({ key, id: lv.id, piece: st.id, idx: i, d: hitC.d, dir: hitC.dir });
      } else if (hitC) {
        rows.Cident = (rows.Cident || 0) + 1;   // 翻面=恒等，画面没变，判过是对的
      }

      /* D 单块原地转 45°（对照组） */
      let hitD = null, sameTurn = 0;
      for (const a of [45, -45, 90, 180]) {
        const p0 = G.toWorld(LOCAL[st.id], st);
        const p1 = G.toWorld(LOCAL[st.id], { x: st.x, y: st.y, angle: (st.angle + a + 720) % 360, flipped: st.flipped });
        if (setDistU(p0, p1, U) <= 0.01) { sameTurn++; continue; }   // 转了等于没转（正方形/平行四边形）
        const r = judge(it, withPiece(it, i, { angle: (st.angle + a + 720) % 360 }));
        if (r.ok) { hitD = a; break; }
      }
      if (hitD != null) rows.D.push({ key, id: lv.id, piece: st.id, idx: i, a: hitD });
      else if (sameTurn === 4) rows.Dident = (rows.Dident || 0) + 1;
    });
  });
});

const nLv = Object.keys(SETS).reduce((s, k) => (!only || k === only ? s + SETS[k].levels.length : s), 0);
console.log('阈值 slotTolU=' + FREE.slotTolU + 'U shapeTol=' + FREE.shapeTol + ' homeTol=' + FREE.homeTol +
  ' holeTol=' + FREE.holeTol + ' holeAbsTol=' + FREE.holeAbsTol + ' pass=' + FREE.passDiff);
console.log('覆盖 ' + nLv + ' 关\n');

const hist = {};
rows.A.forEach(r => { const k = r.tol.toFixed(2); hist[k] = (hist[k] || 0) + 1; });
console.log('A 单块平移「仍判过」的最大位移分布（' + rows.A.length + ' 样本）：');
Object.keys(hist).sort((a, b) => b - a).forEach(k => console.log('   ' + k + 'u : ' + hist[k]));
const still = rows.A.filter(r => r.tol >= 0.14);
console.log('  → ≥0.14u 仍判过：' + still.length + ' 个' + (still.length ? ' ⚠' : ' ✓'));
still.slice(0, 20).forEach(r => console.log('     ' + r.key + '#' + r.id + ' ' + r.piece + ' 忍到 ' + r.tol.toFixed(2) + 'u dir=' + r.dir));

console.log('\nB 单块翻面（位置角度不动，只翻面）仍判过：' + rows.B.length + ' / ' + rows.A.length +
  (rows.B.length ? ' ⚠' : ' ✓') + '（另有 ' + (rows.Bident || 0) + ' 例翻面=逐像素相同，判过正确）');
rows.B.slice(0, 20).forEach(r => console.log('     ' + r.key + '#' + r.id + ' ' + r.piece + ' diff=' + (r.diff || 0).toFixed(4)));

console.log('\nC 翻面 + 小位移仍判过：' + rows.C.length + ' / ' + rows.A.length + (rows.C.length ? ' ⚠' : ' ✓') +
  '（另有 ' + (rows.Cident || 0) + ' 例是「翻面=逐像素相同」的板件，判过正确）');
rows.C.slice(0, 20).forEach(r => console.log('     ' + r.key + '#' + r.id + ' ' + r.piece + ' 偏 ' + r.d + 'u dir=' + r.dir));

console.log('\nD 单块原地转 45°/90°/180° 仍判过：' + rows.D.length + ' / ' + rows.A.length + (rows.D.length ? ' ⚠' : ' ✓') + '（另有 ' + (rows.Dident || 0) + ' 例是转了等于没转的正方形/平行四边形，判过正确）');
rows.D.slice(0, 20).forEach(r => console.log('     ' + r.key + '#' + r.id + ' ' + r.piece + ' +' + r.a + '°'));
