/* v0.104 验收：取消吸附后，判定必须自己扛住手摆误差，同时不许放过错拼。
 *
 * 用户 12/4 两条：
 *   ①「板材的吸附做的太过头了，只要有板子隔老远就往上吸，有些上下都有板子，挪几次都挪不好，吸附取消掉」
 *   ② 第 57 关猪拼好了不给过（同一盘，四块同形板互换）
 *
 * 背景：`state.free` 从 v0.66 起就是 true，`snapPiece` 里的 `snapToSolution` 早被
 * `if (!state.free && ...)` 关掉 —— 真正在吸的是顶点(60)/边(30)/网格(65+14)三层。
 * 所以"取消吸附"不是删 solDist，而是让 free 模式下三层全不生效。
 *
 * 单位：1u = 130 世界单位（config.SNAP.grid = 65 即 0.5u）。
 * 用法：node tools/verify_v104.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE;
const SETS = globalThis.TANGRAM_SETS;
const GAME_U = 130;

let fail = 0, total = 0;
function check(label, ok, detail) {
  total++;
  if (!ok) fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
const confSrc = fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8');

/* ---------- 随机（可复现） ---------- */
let seed = 20261204;
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }

function build(setKey, lv) {
  const S = SETS[setKey], DS = S.dataset, U = DS.unitScale;
  const LOCAL = {};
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
  return { f: f, LOCAL: LOCAL, DS: DS, U: U };
}

function poseOf(lv) {
  return lv.solution.map(st => ({ id: st.id, x: st.x, y: st.y, angle: st.angle, flipped: st.flipped }));
}

/* 与游戏一致：走 judgeFlex（原样判不过 → 平移松弛再判） */
function run(b, pose) {
  return b.f.judgeFlex(pose.map(st => G.toWorld(b.LOCAL[st.id], st)),
    { relaxR: (FREE.slotTolU == null ? 0.45 : FREE.slotTolU) * GAME_U });
}

function jitter(pose, r) {
  const rad = r * GAME_U;
  pose.forEach(p => {
    const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * rad;
    p.x += Math.cos(a) * d; p.y += Math.sin(a) * d;
  });
  return pose;
}

/* 同形分组（边长序列一致） */
function shapeKeyOf(LOCAL, id) {
  const p = LOCAL[id], e = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], c = p[(i + 1) % p.length];
    e.push(Math.round(Math.hypot(c[0] - a[0], c[1] - a[1]) * 10));
  }
  return e.sort((x, y) => x - y).join(',');
}

/* 同形块按给定置换换坑位；perm 是 ids 的下标排列 */
function applySwap(lv, pose, ids, perm) {
  const slots = ids.map(id => { const p = pose.find(q => q.id === id); return { x: p.x, y: p.y, angle: p.angle, flipped: p.flipped }; });
  ids.forEach((id, i) => {
    const p = pose.find(q => q.id === id), s = slots[perm[i]];
    p.x = s.x; p.y = s.y; p.angle = s.angle; p.flipped = s.flipped;
  });
  return pose;
}

function eachLevel(setKey, fn) { SETS[setKey].levels.forEach(lv => fn(setKey, lv)); }

/* ================= A. 标准解 ================= */
section('A. 全部关卡标准解（回归基线）');
let okA = 0, nA = 0;
eachLevel('tangram7', (k, lv) => { const b = build(k, lv); if (run(b, poseOf(lv)).ok) okA++; nA++; });
eachLevel('tangram4', (k, lv) => { const b = build(k, lv); if (run(b, poseOf(lv)).ok) okA++; nA++; });
check('标准解全部判过', okA === nA, okA + '/' + nA);

/* ================= B. 同形互换（全排列） ================= */
section('B. 同形板件互换（每种排列都要判过）');
let okB = 0, nB = 0;
function perms(n) {
  if (n <= 1) return [[0]];
  const out = [];
  (function rec(cur, rest) {
    if (!rest.length) { out.push(cur.slice()); return; }
    for (let i = 0; i < rest.length; i++) {
      rec(cur.concat([rest[i]]), rest.slice(0, i).concat(rest.slice(i + 1)));
    }
  })([], Array.from({ length: n }, (_, i) => i));
  return out;
}
eachLevel('tangram7', (k, lv) => {
  const b = build(k, lv);
  const group = {};
  lv.solution.forEach(st => { const kk = shapeKeyOf(b.LOCAL, st.id); (group[kk] = group[kk] || []).push(st.id); });
  Object.keys(group).forEach(kk => {
    const ids = group[kk];
    if (ids.length < 2) return;
    perms(ids.length).forEach(pm => {
      const p = applySwap(lv, poseOf(lv), ids, pm);
      if (run(b, p).ok) okB++; else console.log('    ! L' + lv.id + ' ' + ids.join('/') + ' -> ' + pm.join(''));
      nB++;
    });
  });
});
check('同形互换全部判过', okB === nB, okB + '/' + nB);

/* ================= C. 手摆抖动（最坏情况：一块都没被吸附） ================= */
section('C. 手摆抖动（最坏情况：假设一块都没被吸附，只作记录）');
/* v0.116：这一节原来的前提「吸附取消后的真实误差」在 v0.106 之后就不成立了 ——
 * free 模式改成了「只走重叠吸附」（板子压上去 ≥65% 就钉到槽位）。
 * 加上容差由 0.35u 收到 0.22u，n 块各抖 ±0.2u 时块与块之间最多能拉开 0.4u，
 * 判否是对的（那确实是「块与块互相对不齐」）。所以整条阶梯降级为记录，
 * 只留一条锚：±0.10u（容差内）必须 ≥95%。真机口径看 C3。 */
const NO_SNAP = {};
[0.1, 0.2, 0.3, 0.35].forEach(r => {
  let ok = 0, n = 0;
  eachLevel('tangram7', (k, lv) => {
    const b = build(k, lv);
    for (let t = 0; t < 10; t++) {
      if (run(b, jitter(poseOf(lv), r)).ok) ok++;
      n++;
    }
  });
  NO_SNAP[r] = ok / n;
  console.log('  [--] 各块独立抖 ±' + r + 'u（无吸附，最坏情况）通过率  ' +
    (100 * NO_SNAP[r]).toFixed(1) + '%（' + ok + '/' + n + '）');
});
check('最坏情况下各块独立抖 ±0.10u 通过率 ≥ 95%', NO_SNAP[0.1] >= 0.95,
  (100 * NO_SNAP[0.1]).toFixed(1) + '%');

/* ================= C3. 真机链路：松手先重叠吸附，再判 ================= */
section('C3. 真机链路（core.snapOnOverlap：压上去 ≥65% 就钉到槽位，再判）');
/* 玩家的真实体验在这一节：抖动本身不是问题，松手时的吸附会把它吃掉。
 * 没被吸附的块才是「真散了」，那本来就该判否。 */
{
  const NEED = CFG.SNAP.overlapFrac;
  [0.1, 0.2, 0.3].forEach(r => {
    let ok = 0, n = 0;
    eachLevel('tangram7', (k, lv) => {
      const b = build(k, lv);
      for (let t = 0; t < 6; t++) {
        const pose = jitter(poseOf(lv), r);
        const busy = {};
        const polys = pose.map((st, i) => {
          const pp = G.toWorld(b.LOCAL[st.id], st);
          const tgt = lv.solution[i];
          const tp = G.toWorld(b.LOCAL[tgt.id], tgt);
          const frac = G.overlapArea(pp, tp) / Math.abs(G.area(pp));
          if (frac >= NEED && !busy[tgt.id]) { busy[tgt.id] = 1; return tp; }
          return pp;
        });
        const res = b.f.judgeFlex(polys, { relaxR: FREE.slotTolU * GAME_U, tryRotate: false });
        if (res.ok) ok++;
        n++;
      }
    });
    const rate = ok / n;
    /* v0.131：手摆级门槛从 ±0.20u 收到 ±0.10u —— 容差线本身从 0.22u 收到 0.12u，
     * 0.20u 的偏差在新口径下属于「该判否的错位」，不再拿它当不误伤的基线。 */
    if (r <= 0.1) {
      check('吸附后 ±' + r + 'u 通过率 ≥ 98%（玩家手摆级误差不许误伤）', rate >= 0.98,
        (100 * rate).toFixed(1) + '%（' + ok + '/' + n + '）');
    } else {
      console.log('  [--] 吸附后 ±' + r + 'u 通过率（记录值，超出手摆量级）  ' +
        (100 * rate).toFixed(1) + '%（' + ok + '/' + n + '）');
    }
  });
}

section('C2. 抖动 + 同形互换（最坏情况，只作记录）');
/* 同形互换本身是合法的（同形同朝向的块可以互换，判定的配对会自动配到另一边）。
 * 但叠加「每块各抖 ±0.2u」之后，块间相对残差同样能到 0.4u —— 与 C 节同因，
 * 所以这里也只留 ±0.10u 的锚，其余记录。 */
[0.1, 0.2, 0.3].forEach(r => {
  let ok = 0, n = 0;
  eachLevel('tangram7', (k, lv) => {
    const b = build(k, lv);
    const group = {};
    lv.solution.forEach(st => { const kk = shapeKeyOf(b.LOCAL, st.id); (group[kk] = group[kk] || []).push(st.id); });
    const pairs = Object.keys(group).filter(kk => group[kk].length >= 2);
    for (let t = 0; t < 10; t++) {
      const p = poseOf(lv);
      pairs.forEach(kk => { const ids = group[kk]; applySwap(lv, p, ids, ids.map((_, i) => (i + 1) % ids.length)); });
      if (run(b, jitter(p, r)).ok) ok++;
      n++;
    }
  });
  const rate = ok / n;
  if (r <= 0.1) {
    check('互换 + 各块独立抖 ±' + r + 'u 通过率 ≥ 90%', rate >= 0.90,
      (100 * rate).toFixed(1) + '%（' + ok + '/' + n + '）');
  } else {
    console.log('  [--] 互换 + 各块独立抖 ±' + r + 'u 通过率（最坏情况，记录）  ' +
      (100 * rate).toFixed(1) + '%（' + ok + '/' + n + '）');
  }
});

/* ================= D. 错拼必须拦下 ================= */
section('D. 错拼拦截');
function wrongRate(setKey, mk) {
  let bad = 0, n = 0;
  eachLevel(setKey, (k, lv) => {
    const b = build(k, lv);
    mk(lv, b).forEach(pose => { if (run(b, pose).ok) bad++; n++; });
  });
  return { bad: bad, n: n };
}

/* D1 单块原地转 45°（角度换一档，位置不动） */
let d1 = wrongRate('tangram7', (lv) => {
  const out = [];
  lv.solution.forEach(st => {
    const p = poseOf(lv);
    const t = p.find(q => q.id === st.id);
    t.angle = (t.angle + 45) % 360;
    out.push(p);
  });
  return out;
});
check('单块原地转 45° 全部拦下', d1.bad === 0, d1.bad + '/' + d1.n);

/* D2 单块平移 0.8u */
let d2 = wrongRate('tangram7', (lv) => {
  const out = [];
  lv.solution.forEach(st => {
    const p = poseOf(lv);
    const t = p.find(q => q.id === st.id);
    t.x += 0.8 * GAME_U;
    out.push(p);
  });
  return out;
});
check('单块偏 0.8u 全部拦下', d2.bad === 0, d2.bad + '/' + d2.n);

/* D3 少一块（留在下面没上板 = 不放进 pose） */
let d3 = wrongRate('tangram7', (lv) => {
  return lv.solution.map(st => {
    const p = poseOf(lv).filter(q => q.id !== st.id);
    /* 用一块压到远处假装还在板上 */
    return p;
  });
});
check('少一块全部拦下', d3.bad === 0, d3.bad + '/' + d3.n);

/* D4 不同形块互换（会破坏剪影） */
let d4 = wrongRate('tangram7', (lv, b) => {
  const out = [];
  const ids = lv.solution.map(s => s.id);
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      if (shapeKeyOf(b.LOCAL, ids[i]) === shapeKeyOf(b.LOCAL, ids[j])) continue;
      const p = poseOf(lv);
      const A = p.find(q => q.id === ids[i]), B = p.find(q => q.id === ids[j]);
      const ax = A.x, ay = A.y, aa = A.angle, af = A.flipped;
      A.x = B.x; A.y = B.y; A.angle = B.angle; A.flipped = B.flipped;
      B.x = ax; B.y = ay; B.angle = aa; B.flipped = af;
      out.push(p);
    }
  }
  return out;
});
/* 已知边缘：v0.103 基线同样是 31/1273，全部集中在「剪影几乎不变」的关卡
 * （方形与平行四边形/小三角互换后差异只有 1%~3%，肉眼也难分）。
 * 这里钉成「不许变多」，避免以后再放宽阈值把它放大。 */
check('不同形块互换漏放不超过 v0.103 基线', d4.bad <= 31, d4.bad + '/' + d4.n);

/* D5 同形块互换但转 45°（换位合法、角度不合法） */
let d5 = wrongRate('tangram7', (lv, b) => {
  const out = [];
  const group = {};
  lv.solution.forEach(st => { const kk = shapeKeyOf(b.LOCAL, st.id); (group[kk] = group[kk] || []).push(st.id); });
  Object.keys(group).forEach(kk => {
    const ids = group[kk];
    if (ids.length < 2) return;
    const p = applySwap(lv, poseOf(lv), ids, ids.map((_, i) => (i + 1) % ids.length));
    p.find(q => q.id === ids[0]).angle = (p.find(q => q.id === ids[0]).angle + 45) % 360;
    out.push(p);
  });
  return out;
});
check('同形互换 + 转 45° 全部拦下', d5.bad === 0, d5.bad + '/' + d5.n);

/* ================= E. 代码与配置口径 ================= */
section('E. 代码与配置口径');
check('config 有 SNAP.freeOff 且为 true', /freeOff\s*:\s*true/.test(confSrc));
/* v0.106 反转：用户 12/4 第二轮「板子靠近吸附这个功能可以去掉，但是板子放在重叠在一起了需要自动吸附」
 * —— free 模式从「一律不吸」改成「只走重叠吸附」，顶点/边/网格那三层仍然关着。 */
/* v0.117：这句从「只有重叠吸附」扩成「重叠吸附 + 近场贴合」——
 * 用户 12/10 第 2 条「吸附➕震动还是要，但只有两块板隔得很近才吸」。
 * 顶点(60)/边(30)/网格(65) 那三层**仍然关着**，这是本版不能回退的部分，
 * 所以断言改成「free 分支里只有这两个函数、且不再出现那三层」。 */
check('core 在 free 模式下走「重叠吸附 + 近场贴合」（三层老吸附仍关着）',
  /if \(state\.free && C\.SNAP\.freeOff\) \{/.test(coreSrc) &&
  /function snapOnOverlap\(p\)/.test(coreSrc) &&
  /function snapNearFree\(p\)/.test(coreSrc) &&
  /if \(snapNearFree\(p\)\) \{ state\.lastSnap = null; state\.lastEdge = null; return true; \}/.test(coreSrc) &&
  /if \(snapOnOverlap\(p\)\) return true;/.test(coreSrc) &&
  /* 白纸模式永远不吸「标准解」，这条从 v0.66 起就没松过 */
  /if \(!state\.free && snapToSolution\(p\)\) return true;/.test(coreSrc));
/* v0.116：slotTolU 0.35 → 0.22（用户 12/9「乱摆不能给过」）。
 * 断言相应从「≥0.3」改成「落在 0.15~0.25 这个窗口里」—— 上限是防它被放宽回去，
 * 下限是防它被压到 0.1u 以下（那会误伤手摆，用户历史上最痛的一条）。 */
check('config 有槽位分配半径 slotTolU（v0.131 口径 0.12u）',
  FREE.slotTolU === 0.12,
  'slotTolU=' + FREE.slotTolU);
const judgeSrc = fs.readFileSync(path.join(ROOT, 'js/judge.js'), 'utf8');
check('judge 有平移松弛 relaxBySlots / judgeFlex',
  /prototype\.relaxBySlots/.test(judgeSrc) && /prototype\.judgeFlex/.test(judgeSrc));
check('core 判定走 judgeFlex', /fj\.judgeFlex/.test(coreSrc));
/* v0.108：tileMinFrac 0.95 → 0.92。四巧板第 36 关那条合法「另一解」实测贴边 0.938
 * （只差一条边一个采样点），0.95 会把它判死；同一批把 inTolAltAbs 收到 0.08、
 * 新增 rawAltCap 0.13，第 6 关那张错拼（贴边 0.854 / 越界 0.110 / 裸差 0.129）三道尺子
 * 同时过不去 —— 所以这不是单点放宽，是把口径从「贴边一道定生死」换成四道一起看。 */
check('判定阈值没被放宽（passDiff / homeTol 保持 v0.103 口径，v0.108 只动 tile 0.95→0.92）',
  FREE.passDiff === 0.03 && FREE.tileMinFrac === 0.92 && FREE.homeTol === 0.25,
  [FREE.passDiff, FREE.tileMinFrac, FREE.homeTol].join(' / '));
/* 两包是 sync.js 瘦身过的（剥注释），不能跟 js/ 比字节，只能两包互比 + 查标记 */
const pMini = path.join(ROOT, 'miniprogram/js/core.js'), pPrev = path.join(ROOT, 'preview/js/core.js');
const mSrc = fs.readFileSync(pMini, 'utf8'), vSrc = fs.readFileSync(pPrev, 'utf8');
check('两包 core.js 字节一致', mSrc === vSrc,
  fs.statSync(pMini).size + ' / ' + fs.statSync(pPrev).size);
check('两包 core.js 都带 freeOff 判定', mSrc.indexOf('freeOff') >= 0 && vSrc.indexOf('freeOff') >= 0);
const mJ = fs.readFileSync(path.join(ROOT, 'miniprogram/js/judge.js'), 'utf8');
check('两包 judge.js 都带 relaxBySlots',
  mJ.indexOf('relaxBySlots') >= 0 &&
  mJ === fs.readFileSync(path.join(ROOT, 'preview/js/judge.js'), 'utf8'));

console.log('\n合计 ' + (total - fail) + '/' + total + ' 项通过');
process.exit(fail ? 1 : 0);
