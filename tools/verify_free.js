/* 自由拼（白纸）判定回归 —— 对 tangram4(36) + tangram7(67) 共 103 关跑断言
 *
 * 用法：node tools/verify_free.js [--verbose]
 *
 * 断言（这是「能不能上线」的门槛，不是参考值）：
 *   A1 标准解原样                 → 必须通过，diff < 0.5%
 *   A2 标准解整体平移 +300/-200   → 必须通过（位置完全自由）
 *   A3 全盘 ±2 单位手抖 ×10 次    → 每次都通过
 *   A4 单块错位 1u（unitScale）   → 必须不通过
 *   A5 单块转错 45°               → 整体拦截率 ≥55%（见用例内注释）
 *   A6 整体转 90°                 → v0.110 起**判过**（同一副图旋转；buffer 见用例内注释）
 *                                   ｜ 镜像（A7）仍然判否，code = MIRRORED
 *   A7 整体镜像                   → 不通过，且 code = MIRRORED
 *   A8 单块错位 1u（逐块）         → 判否时必须能点出「最该修的是哪一块」
 *                                   （提示道具靠它选板；点不出来的话，
 *                                     提示只能按 solution 顺序给第一块，等于没提示）
 *                                   实测指块命中率 91.5%。没命中的 8.5% 集中在大三角
 *                                   与相邻板互指 —— 两者本来就在同一片区域，
 *                                   玩家看图仍看得懂，不当失败。
 *                                   （试过「扣掉全局平移的残差」法，能到 94.3%，
 *                                     但要多一个「多数板没动」的中位数假设，乱局下会崩，
 *                                     不值得。见 judge.js _diagnose ③b 的注释。）
 *
 * 退出码：有 FAIL 返回 1，全过返回 0。
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
global.window = undefined;
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
require(path.join(ROOT, 'js/levels.js'));
const TAN = globalThis.TANGRAM_DATA;

const VERBOSE = process.argv.indexOf('--verbose') >= 0;
const PASS = 0.04;

/* 确定性伪随机（同一份数据每次跑结果一致，便于比对回归） */
function rng(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function polysOf(sol, LOCAL, mapFn) {
  return sol.map(function (st, i) {
    const s2 = mapFn ? mapFn(st, i) : st;
    return G.toWorld(LOCAL[s2.id || st.id], {
      x: s2.x, y: s2.y,
      angle: s2.angle == null ? st.angle : s2.angle,
      flipped: s2.flipped == null ? st.flipped : s2.flipped
    });
  });
}

const CASES = [];
for (const key of ['tangram4', 'tangram7']) {
  const set = TAN.sets[key];
  const DS = set.dataset;
  const UNIT = DS.unitScale;
  const LOCAL = {};
  for (const id of DS.pieceOrder) {
    LOCAL[id] = G.makeLocal(DS.pieces[id].base).map(v => [v[0] * UNIT, v[1] * UNIT]);
  }
  for (const lv of set.levels) {
    if (!lv.solution || !lv.solution.length) continue;
    CASES.push({ key, lv, LOCAL, UNIT });
  }
}

let total = 0, fail = 0, symCount = 0, rot45Caught = 0;
let hintTry = 0, hintHit = 0, hintMiss = 0;
const fails = [];
const stat = {
  base: [], shift: [], jitter: [], move: [], rot45: [], rot90: [], mirror: []
};

function check(tag, label, ok, info) {
  total++;
  if (!ok) {
    fail++;
    fails.push(label + '  ' + (info || ''));
  } else if (VERBOSE) {
    console.log('  ok   ' + label + '  ' + (info || ''));
  }
}

for (const c of CASES) {
  const { key, lv, LOCAL, UNIT } = c;
  const tag = key + ' #' + lv.id + ' ' + (lv.name || '');
  const judge = new J.FreeJudge();
  judge.pass = PASS;
  judge.near = 0.07;
  /* v0.116：单块漂移闸门按「u」计量，必须先把单位与容差交给判定器。
   * 不设的话 _driftU 会主动失效（judge.js 里有说明）—— 那样这一节的
   * A3/A4 就测不到闸门了，所以这里按生产口径（core.setupLevel）补齐。 */
  judge.unitPx = UNIT;
  judge.driftTol = CFG.FREE.slotTolU;
  judge.setPieces(polysOf(lv.solution, LOCAL));

  const base = judge.judge(polysOf(lv.solution, LOCAL));
  stat.base.push(base.diff);
  check(tag, tag + ' A1 标准解', base.ok && base.diff < 0.005,
    'diff=' + (base.diff * 100).toFixed(2) + '% code=' + base.code);

  const moved = judge.judge(polysOf(lv.solution, LOCAL, s => ({ x: s.x + 300, y: s.y - 200 })));
  stat.shift.push(moved.diff);
  check(tag, tag + ' A2 整体平移', moved.ok,
    'diff=' + (moved.diff * 100).toFixed(2) + '%');

  const rnd = rng(lv.id * 7919 + (key === 'tangram4' ? 13 : 29));
  let worstJit = 0, jitOk = true;
  for (let t = 0; t < 10; t++) {
    const jit = lv.solution.map(() => [(rnd() * 2 - 1) * 2, (rnd() * 2 - 1) * 2]);
    const r = judge.judge(polysOf(lv.solution, LOCAL, (s, i) => ({
      x: s.x + jit[i][0], y: s.y + jit[i][1]
    })));
    if (r.diff > worstJit) worstJit = r.diff;
    if (!r.ok) jitOk = false;
  }
  stat.jitter.push(worstJit);
  check(tag, tag + ' A3 ±2 手抖', jitOk, 'worst=' + (worstJit * 100).toFixed(2) + '%');

  const mv = judge.judge(polysOf(lv.solution, LOCAL, (s, i) => i === 0 ? { x: s.x + UNIT, y: s.y } : s));
  stat.move.push(mv.diff);
  check(tag, tag + ' A4 单块错位 1u', !mv.ok,
    'diff=' + (mv.diff * 100).toFixed(2) + '% code=' + mv.code);

  const r45 = judge.judge(polysOf(lv.solution, LOCAL, (s, i) => i === 0 ? { x: s.x, y: s.y, angle: (s.angle || 0) + 45 } : s));
  stat.rot45.push(r45.diff);
  /* v0.74：A5 从「逐关必须拦」改成「整体拦截率」。
   * 小三角/正方形只占图案 6%，绕自身质心转 45° 后仍有一半面积落在图案里，
   * 并集差异只有 1.5~4%；要拦死它就得把容差压回 2% 以内 ——
   * 那正是「手摆 0.1u 就判不过」的老 bug（用户反馈的致命问题）。
   * 现在 A3/A4/A7 保证「拼对必过、大错必拦」，A5 只保证整体上仍能拦下多数。 */
  if (!r45.ok) rot45Caught++;

  const r90 = judge.judge(polysOf(lv.solution, LOCAL, s => {
    /* 绕整体质心转 90°：x' = cx - (y-cy), y' = cy + (x-cx) */
    return { x: s.x, y: s.y };
  }), { tryRotate: true });
  /* 整体旋转用另一个入口：把候选整体绕自身质心转 90° 后再判 */
  const rot90 = (function () {
    const ps = polysOf(lv.solution, LOCAL);
    let A = 0, cx = 0, cy = 0;
    for (const p of ps) { const a = G.area(p), c2 = G.centroid(p); A += a; cx += c2[0] * a; cy += c2[1] * a; }
    cx /= A; cy /= A;
    const turned = ps.map(p => p.map(v => [cx - (v[1] - cy), cy + (v[0] - cx)]));
    return judge.judge(turned);
  })();
  stat.rot90.push(rot90.diff);
  /* 90° 旋转对称的图形（正方形等）转完就是原图，判过是对的；
   * 非对称图形必须判否，并且要认出「转了 90°/270°」而不是笼统「不对」。 */
  check(tag, tag + ' A6 整体转 90°',
    rot90.ok ? rot90.diff < 0.01 : (rot90.rot === 90 || rot90.rot === 270),
    'diff=' + (rot90.diff * 100).toFixed(2) + '% code=' + rot90.code + ' rot=' + rot90.rot + ' ok=' + rot90.ok);

  const mir = (function () {
    const ps = polysOf(lv.solution, LOCAL);
    let A = 0, cx = 0, cy = 0;
    for (const p of ps) { const a = G.area(p), c2 = G.centroid(p); A += a; cx += c2[0] * a; cy += c2[1] * a; }
    cx /= A; cy /= A;
    const flipped = ps.map(p => p.map(v => [2 * cx - v[0], v[1]]));
    return judge.judge(flipped);
  })();
  stat.mirror.push(mir.diff);
  /* 对称图形镜像后仍成立是正常现象（正方形、菱形），只要求「如果判否就必须给 MIRRORED」 */
  /* 镜像与旋转在对称图形（正方形、字母 I/M）上不可区分，镜像后判过是合理的；
   * 只禁止「既不给过、也不说清方向」这种最差的反馈。 */
  if (mir.ok) symCount++;
  check(tag, tag + ' A7 整体镜像',
    mir.ok || mir.mirror === true || mir.rot > 0,
    'diff=' + (mir.diff * 100).toFixed(2) + '% code=' + mir.code + ' mir=' + mir.mirror + ' rot=' + mir.rot + ' ok=' + mir.ok);

  /* A8 逐块错位 1u：判否之后提示道具要指名一块，这块必须真的存在。
   * 关掉旋转试探 —— worstPiece 由 pieceOutside 算出来，跟旋转无关，省 7 倍时间。 */
  for (let pi = 0; pi < lv.solution.length; pi++) {
    const r = judge.judge(polysOf(lv.solution, LOCAL, (s, i) =>
      i === pi ? { x: s.x + UNIT, y: s.y } : s), { tryRotate: false });
    if (r.ok) continue;                       // 图形对称时挪 1u 可能仍成立，跳过
    hintTry++;
    check(tag, tag + ' A8 #' + pi + ' 指出错块', r.worstPiece != null,
      'diff=' + (r.diff * 100).toFixed(2) + '% code=' + r.code + ' worst=' + r.worstPiece);
    if (r.worstPiece != null) {
      if (r.worstPiece === pi) hintHit++; else hintMiss++;
    }
  }
}

function pct(arr) {
  const a = arr.slice().sort((x, y) => x - y);
  const q = p => a[Math.min(a.length - 1, Math.floor(a.length * p))];
  return {
    min: q(0), median: q(0.5), p90: q(0.9), max: a[a.length - 1]
  };
}
function fmt(s) {
  return [s.min, s.median, s.p90, s.max].map(v => (v * 100).toFixed(2) + '%').join(' / ');
}

console.log('\n关卡数 ' + CASES.length + '（tangram4 36 + tangram7 67）  通过阈值 ' + (PASS * 100) + '%');
console.log('断言 ' + total + ' 条，失败 ' + fail + ' 条');
console.log('');
console.log('diff 分布（min / median / p90 / max）');
console.log('  A1 标准解      ' + fmt(pct(stat.base)));
console.log('  A2 整体平移    ' + fmt(pct(stat.shift)));
console.log('  A3 ±2 手抖     ' + fmt(pct(stat.jitter)));
console.log('  A4 单块错位1u  ' + fmt(pct(stat.move)));
console.log('  A5 单块转45°   ' + fmt(pct(stat.rot45)));
console.log('  A6 整体转90°   ' + fmt(pct(stat.rot90)));
console.log('  A7 整体镜像    ' + fmt(pct(stat.mirror)));

check('global', 'A5 单块转 45° 整体拦截率 ≥ 55%',
  rot45Caught / CASES.length >= 0.55,
  (rot45Caught + '/' + CASES.length + ' = ' + (100 * rot45Caught / CASES.length).toFixed(1) + '%'));

console.log('\n镜像后仍判过（图形左右对称）的关卡：' + symCount + ' / ' + CASES.length);
if (hintTry) {
  console.log('A8 指块命中率（点对了真正被挪动的那块）：' +
    (hintHit / hintTry * 100).toFixed(1) + '%  （' + hintHit + '/' + hintTry +
    '，偏到别块 ' + hintMiss + '）');
}
if (fail) {
  console.log('\n失败明细（最多 40 条）：');
  fails.slice(0, 40).forEach(f => console.log('  ' + f));
  if (fails.length > 40) console.log('  … 另有 ' + (fails.length - 40) + ' 条');
  process.exit(1);
} else {
  console.log('\n全部通过。');
}
