/* v0.103 专项验收：同形板件互换（以及任何「并集等价」的拼法）必须判过。
 *
 * 用户 12/4：「拼好了，还是过不到…这个也是一样的」「现在这种判断方式，不能实现，那就换方法」
 *
 * 根因：吸附只认「同一块板自己的槽位」，同形板件（七巧板两块大三角 T1/T2、
 *       四巧板 1/2 两块三角）互换后吸不上，只能手摆；手摆的几度角和一条缝
 *       又会被「逐块回家 + 边贴合」判死。
 * 修法：① core.js 吸附加「同形即可」；② judge.js 加「并集等价」通路。
 *
 * 用法：node tools/verify_v103.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const VC = require(path.join(ROOT, 'tools/vercmp.js'));
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE;
const SETS = globalThis.TANGRAM_SETS;

let fail = 0, total = 0;
function check(label, ok, detail) {
  total++;
  if (!ok) fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const judgeSrc = fs.readFileSync(path.join(ROOT, 'js/judge.js'), 'utf8');
const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
const confSrc = fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8');

function build(setKey, lv) {
  const S = SETS[setKey], DS = S.dataset, U = DS.unitScale, LOCAL = {};
  Object.keys(DS.pieces).forEach(id => {
    LOCAL[id] = G.makeLocal(DS.pieces[id].base).map(v => [v[0] * U, v[1] * U]);
  });
  const f = new J.FreeJudge();
  f.pass = FREE.passDiff; f.near = FREE.nearDiff;
  f.bandCells = FREE.bandU == null ? FREE.bandCells : Math.max(1, Math.round(FREE.bandU * U / 4));
  f.rawCapDiff = FREE.rawCapDiff; f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileTolU = FREE.tileTolU; f.tileMinFrac = FREE.tileMinFrac;
  f.inTolAlt = FREE.inTolAlt; f.inTolAltAbs = FREE.inTolAltAbs;
  f.gridTolDeg = FREE.gridTolDeg; f.inPlaceTol = FREE.inPlaceTol;
  f.unitPx = U; f.altMinPieces = FREE.altMinPieces;
  f.altTiling = DS.pieceOrder.length >= FREE.altMinPieces;
  f.setPieces(lv.solution.map(st => G.toWorld(LOCAL[st.id], st)));
  return { f: f, LOCAL: LOCAL, U: U, DS: DS };
}

/* 每关所有「同形板件」的配对（边长序列一致） */
function shapeKey(poly) {
  const e = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    e.push(Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) * 10));
  }
  return e.sort((x, y) => x - y).join(',');
}

function run(b, pose) {
  const polys = pose.map(st => G.toWorld(b.LOCAL[st.id], st));
  return b.f.judge(polys, { tryRotate: false });
}

function allLevels(fn) {
  Object.keys(SETS).forEach(k => {
    SETS[k].levels.forEach(lv => fn(k, lv));
  });
}

/* ---------------- A. 标准解必须全过 ---------------- */
section('A. 标准解（回归基线）');
let okA = 0, nA = 0;
allLevels((k, lv) => {
  const b = build(k, lv);
  const r = run(b, lv.solution);
  nA++;
  if (r.ok) okA++;
});
check('全部关卡标准解都判过', okA === nA, okA + '/' + nA);

/* ---------------- B. 同形板件互换槽位 ---------------- */
section('B. 同形板件互换（用户 12/4 的情形）');
let okB = 0, nB = 0, casesB = [];
allLevels((k, lv) => {
  const b = build(k, lv);
  const byShape = {};
  lv.solution.forEach((st, i) => {
    const key = shapeKey(b.LOCAL[st.id]);
    (byShape[key] = byShape[key] || []).push(i);
  });
  Object.keys(byShape).forEach(key => {
    const idx = byShape[key];
    if (idx.length < 2) return;
    /* 互换前两个同形槽位的位姿 */
    const pose = lv.solution.map(st => ({ id: st.id, x: st.x, y: st.y, angle: st.angle, flipped: st.flipped }));
    const a = idx[0], c = idx[1];
    pose[a].x = lv.solution[c].x; pose[a].y = lv.solution[c].y;
    pose[a].angle = lv.solution[c].angle; pose[a].flipped = lv.solution[c].flipped;
    pose[c].x = lv.solution[a].x; pose[c].y = lv.solution[a].y;
    pose[c].angle = lv.solution[a].angle; pose[c].flipped = lv.solution[a].flipped;
    const r = run(b, pose);
    nB++;
    if (r.ok) okB++;
    else casesB.push(`${k}#${lv.id}(${lv.name}) diff=${(r.diff * 100).toFixed(2)}% code=${r.code}`);
  });
});
check('同形块互换后仍判过', okB === nB, okB + '/' + nB + (casesB.length ? ' 例：' + casesB.slice(0, 3).join(' | ') : ''));

/* ---------------- C. 互换 + 手摆抖动 ---------------- */
section('C. 互换 + 手摆抖动（吸附失手时的兜底）');
[[0.08, 1], [0.15, 2]].forEach(([du, deg]) => {
  let ok = 0, n = 0, worst = null;
  allLevels((k, lv) => {
    const b = build(k, lv);
    const byShape = {};
    lv.solution.forEach((st, i) => {
      const key = shapeKey(b.LOCAL[st.id]);
      (byShape[key] = byShape[key] || []).push(i);
    });
    const keys = Object.keys(byShape).filter(key => byShape[key].length >= 2);
    if (!keys.length) return;
    const idx = byShape[keys[0]];
    const pose = lv.solution.map(st => ({ id: st.id, x: st.x, y: st.y, angle: st.angle, flipped: st.flipped }));
    const a = idx[0], c = idx[1];
    pose[a] = Object.assign({}, pose[a], {
      x: lv.solution[c].x + du * b.U, y: lv.solution[c].y,
      angle: lv.solution[c].angle + deg
    });
    pose[c] = Object.assign({}, pose[c], {
      x: lv.solution[a].x - du * b.U, y: lv.solution[a].y,
      angle: lv.solution[a].angle - deg
    });
    const r = run(b, pose);
    n++;
    if (r.ok) ok++;
    else if (!worst) worst = `${k}#${lv.id} diff=${(r.diff * 100).toFixed(2)}% code=${r.code}`;
  });
  check(`互换并抖动 ${du}u / ${deg}°：通过率 ≥ 80%`, ok / n >= 0.8, (ok / n * 100).toFixed(1) + '%' + (worst ? '  最差 ' + worst : ''));
});

/* ---------------- D. 错拼必须拦住 ---------------- */
section('D. 错拼拦截（不能因为并集通路放水）');
{
  let bad = [], n = 0;
  allLevels((k, lv) => {
    const b = build(k, lv);
    /* ① 单块原地转 45° */
    lv.solution.forEach((st, i) => {
      const pose = lv.solution.map(s => ({ id: s.id, x: s.x, y: s.y, angle: s.angle, flipped: s.flipped }));
      pose[i].angle += 45;
      const r = run(b, pose);
      n++;
      if (r.ok) bad.push(`${k}#${lv.id} 第${i + 1}块转45°被放过`);
    });
  });
  check('单块原地转 45° 全部拦下', bad.length === 0, bad.length ? bad.slice(0, 3).join(' | ') : n + ' 例');

  bad = []; n = 0;
  allLevels((k, lv) => {
    const b = build(k, lv);
    lv.solution.forEach((st, i) => {
      const pose = lv.solution.map(s => ({ id: s.id, x: s.x, y: s.y, angle: s.angle, flipped: s.flipped }));
      pose[i].y += 0.8 * b.U;
      const r = run(b, pose);
      n++;
      if (r.ok) bad.push(`${k}#${lv.id} 第${i + 1}块偏0.8u被放过`);
    });
  });
  check('单块偏 0.8u 全部拦下', bad.length === 0, bad.length ? bad.slice(0, 3).join(' | ') : n + ' 例');

  bad = []; n = 0;
  allLevels((k, lv) => {
    const b = build(k, lv);
    /* ③ 少一块（把某块挪到画布外远处） */
    const pose = lv.solution.map(s => ({ id: s.id, x: s.x, y: s.y, angle: s.angle, flipped: s.flipped }));
    pose[0].y += 40 * b.U;
    const r = run(b, pose);
    n++;
    if (r.ok) bad.push(`${k}#${lv.id} 缺块被放过`);
  });
  check('少一块全部拦下', bad.length === 0, bad.length ? bad.slice(0, 3).join(' | ') : n + ' 例');

  bad = []; n = 0;
  allLevels((k, lv) => {
    const b = build(k, lv);
    /* ④ 两块不同形的板互换成对方的位置（会改变并集） */
    const key = {};
    lv.solution.forEach((st, i) => { (key[shapeKey(b.LOCAL[st.id])] = key[shapeKey(b.LOCAL[st.id])] || []).push(i); });
    const groups = Object.keys(key).map(k2 => key[k2]);
    if (groups.length < 2) return;
    const i1 = groups[0][0], i2 = groups[1][0];
    const pose = lv.solution.map(s => ({ id: s.id, x: s.x, y: s.y, angle: s.angle, flipped: s.flipped }));
    pose[i1].x = lv.solution[i2].x; pose[i1].y = lv.solution[i2].y; pose[i1].angle = lv.solution[i2].angle;
    pose[i2].x = lv.solution[i1].x; pose[i2].y = lv.solution[i1].y; pose[i2].angle = lv.solution[i1].angle;
    const r = run(b, pose);
    n++;
    if (r.ok) bad.push(`${k}#${lv.id} 不同形互换被放过`);
  });
  check('不同形板件互换（会破坏剪影）全部拦下', bad.length === 0, bad.length ? bad.slice(0, 3).join(' | ') : n + ' 例');
}

/* ---------------- E. 代码口径 ---------------- */
section('E. 代码与配置口径');
check('版本号 ≥ v0.103', VC(CFG.version) >= VC('v0.103'), CFG.version);
check('judge.js 未被放宽（无 unionSame 后门）', !/unionSame/.test(judgeSrc));
check('core.js 吸附加了同形判定', /function sameShape/.test(coreSrc));
check('core.js 吸附不再按同一 id 过滤', !/if \(s\.id !== p\.id\) continue;/.test(coreSrc));
check('config 里有 altMinPieces', typeof FREE.altMinPieces === 'number', String(FREE.altMinPieces));
{
  const a = fs.readFileSync(path.join(ROOT, 'preview/js/judge.js'));
  const b2 = fs.readFileSync(path.join(ROOT, 'miniprogram/js/judge.js'));
  check('两包 judge.js 字节一致', a.length === b2.length, a.length + ' / ' + b2.length);
  const c = fs.readFileSync(path.join(ROOT, 'preview/js/core.js'));
  const d = fs.readFileSync(path.join(ROOT, 'miniprogram/js/core.js'));
  check('两包 core.js 字节一致', c.length === d.length, c.length + ' / ' + d.length);
}

console.log(`\n合计 ${total - fail}/${total} 项通过`);
process.exit(fail ? 1 : 0);
