/* v0.136 专项验收：七巧板第 8 关「另一种合法铺法」不再被误杀
 *
 * 用户 12/15 真机两条（同一关）：
 *   ① 「七巧板第八关存在多种拼法，但是拼成功以后不给通过」（图 ca4e1aea）
 *   ② 「另一种拼法又给过了」（图 4c571473，题库解）
 *
 * 根因：第 8 关（直角梯形）确实存在第二种严丝合缝的铺法 —— T1/T3/T4/P 留在原位，
 *   T2、S、T5 三块换到别的空位，七块并集与剪影完全重合（实测并集差 0、两两重叠 0）。
 *   但从截图反解出来的位姿里，每块板的「形状+朝向」仍与题库里某个同形槽位同向
 *   （T2 angle90、S 正方形、T5 angle90）→ shapeBadN = 0、badMin = 0。
 *   v0.133 给「另一解」通路加的门是「至少 2 块朝向不对」，这一盘 0 块朝向不对，
 *   于是被整条挡死，报「大三角② 不在这里」（图一）。
 *
 * 修法（judge.js altReloc）：给「每块朝向都对、只是换了位置」的合法铺法再开一条口：
 *   shapeBadN === 0（原帧一块朝向都没错）
 *   + 至少一块离所有同形槽位 ≥ FREE.relocMinU（0.5u）
 *   + 已经过了 inBounds 的全部面积闸（整幅越界 ≤ inTolAltAbs、贴边 ≥ tileMinFrac、
 *     45° 网格、裸差 ≤ rawAltCap、非原地转身）—— 后面照旧还要过粗块差/空洞/手性。
 *   距离必须取「到最近同形槽位的距离」：同形板（两块大三角/两块小三角）走 _shapeAssign
 *   的 ownDist 时，一块挪 0.25u 就会被贪心指派成互换槽位、ownDist 虚高到 3u，
 *   把 v0.134 的「整幅旋转 + 单块错摆」整批复活（实测 71 例漏网）。
 *
 * 用法：node tools/verify_v136.js
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE;
const SETS = globalThis.TANGRAM_SETS || global.SETS;

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [x] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}
function section(t) { console.log('\n== ' + t + ' =='); }

const U7 = SETS.tangram7.dataset.unitScale;
const LC = {};
function localOf(set) {
  const U = set.dataset.unitScale;
  if (!LC[U]) {
    const L = {};
    Object.keys(set.dataset.pieces).forEach(id => {
      L[id] = G.makeLocal(set.dataset.pieces[id].base).map(v => [v[0] * U, v[1] * U]);
    });
    LC[U] = L;
  }
  return LC[U];
}
function mkJudge(set, lv) {
  const U = set.dataset.unitScale;
  const f = new J.FreeJudge();
  f.pass = FREE.passDiff; f.near = FREE.nearDiff;
  f.bandCells = FREE.bandU == null ? FREE.bandCells : Math.max(1, Math.round(FREE.bandU * U / 4));
  f.rawCapDiff = FREE.rawCapDiff; f.rawAltCap = FREE.rawAltCap;
  f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileMinFrac = FREE.tileMinFrac; f.inPlaceTol = FREE.inPlaceTol;
  f.spinBadMax = FREE.spinBadMax; f.inTolAltAbs = FREE.inTolAltAbs;
  f.gridTolDeg = FREE.gridTolDeg; f.driftTol = FREE.slotTolU;
  f.altMinPieces = FREE.altMinPieces; f.altTiling = lv.solution.length >= FREE.altMinPieces;
  f.spin45 = (FREE.wholeRot !== 0);
  f.unitPx = U;
  f.relocMinU = FREE.relocMinU;
  f.setPieces(lv.solution.map(s => G.toWorld(localOf(set)[s.id], s)));
  f.setPileSlots(lv.solution.map(s => ({ x: s.x, y: s.y + 3000 })));
  return f;
}
function judgePose(set, lv, pose) {
  const polys = pose.map(s => G.toWorld(localOf(set)[s.id], s));
  return mkJudge(set, lv).judgeFlex(polys, { relaxR: FREE.slotTolU * set.dataset.unitScale });
}

const T7 = SETS.tangram7;
const LV8 = T7.levels.find(l => l.id === 8);
const STD = LV8.solution.map(s => ({ id: s.id, x: s.x, y: s.y, angle: s.angle, flipped: !!s.flipped }));
/* 另一种合法铺法（从用户截图 ca4e1aea 反解并吸附到 45°/网格后的精确位姿）：
 * T1/T3/T4/P 原位，S 上移到 (596,404)，T5 上移到 (660,308)，T2 下移到 (628,596)。 */
const ALT = [
  { id: 'T1', x: 500, y: 276, angle: 0, flipped: false },
  { id: 'T2', x: 628, y: 596, angle: 90, flipped: false },
  { id: 'T3', x: 372, y: 340, angle: 270, flipped: false },
  { id: 'S', x: 596, y: 404, angle: 0, flipped: false },
  { id: 'T4', x: 500, y: 532, angle: 0, flipped: false },
  { id: 'T5', x: 660, y: 308, angle: 90, flipped: false },
  { id: 'P', x: 452, y: 452, angle: 0, flipped: true }
];
/* 用户截图反解的原始位姿（带手摆/拟合误差） */
const SHOT = [
  { id: 'T1', x: 505.3, y: 280.8, angle: 0, flipped: false },
  { id: 'T2', x: 631.0, y: 612.3, angle: 90, flipped: false },
  { id: 'T3', x: 376.4, y: 350.4, angle: 180, flipped: true },
  { id: 'S', x: 603.5, y: 413.3, angle: 90, flipped: false },
  { id: 'T4', x: 500.1, y: 545.8, angle: 0, flipped: false },
  { id: 'T5', x: 674.0, y: 318.7, angle: 90, flipped: false },
  { id: 'P', x: 457.9, y: 464.9, angle: 0, flipped: true }
];
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1],
  [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071]];
function rng(seed) {
  return function () {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ================= 1. 配置与实现 ================= */
section('1. 配置与实现');
{
  check('config.version ≥ v0.136', /v(\d+)\.(\d+)/.exec(CFG.version) && (function () {
    const m = /v(\d+)\.(\d+)/.exec(CFG.version); return +m[1] > 0 || +m[2] >= 136;
  })(), CFG.version);
  check('FREE.relocMinU = 0.5（离家距离门槛）', FREE.relocMinU === 0.5, FREE.relocMinU);
  const judgeSrc = fs.readFileSync(path.join(ROOT, 'js/judge.js'), 'utf8');
  const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
  check('judge.js 有 altReloc 且要求原帧 shapeBadN === 0', /var altReloc = shapeBadN === 0 && altBaseOk && relocMax >= relocMinU/.test(judgeSrc));
  /* v0.139 起 altReloc 的贴边闸改用专用 tileOkAlt（0.75），主通路 tileOk 不变；
   * 这里同时接受旧式（tileOk）与新式（tileOkAlt），保留 v0.136 的历史验收语义。 */
  check('altReloc 只在 altBaseOk（越界/贴边/网格/裸差全过）之后生效',
    /var altBaseOk = res\.outAbs <= inTolAltAbs && (tileOk|tileOkAlt) && gridOk && rawAltOk;/.test(judgeSrc));
  check('最近同形槽位距离取 G.centroid 逐槽比较（不用 ownDist 指派）', /离「所有同形槽位」/.test(judgeSrc) && /if \(dd < near\) near = dd;/.test(judgeSrc));
  check('core 把 FREE.relocMinU 注入 FreeJudge', /FJ\.relocMinU = pick\('relocMinU', 0\.5\)/.test(coreSrc));
}

/* ================= 2. 另一解确实是合法铺满 ================= */
section('2. 七巧板第 8 关：另一解几何上严丝合缝');
{
  const polys = ALT.map(s => G.toWorld(localOf(T7)[s.id], s));
  const outline = LV8.outline;
  const oa = Math.abs(G.area(outline));
  let insideSum = 0, ovSum = 0, areaSum = 0;
  polys.forEach((p, i) => {
    areaSum += Math.abs(G.area(p));
    insideSum += G.overlapArea(p, outline);
    for (let j = i + 1; j < polys.length; j++) ovSum += G.overlapArea(p, polys[j]);
  });
  check('轮廓面积 = 七块面积和 = 16u²', Math.abs(oa / (U7 * U7) - 16) < 1e-6 && Math.abs(areaSum - oa) < 1e-6,
    { oa: oa / (U7 * U7), sum: areaSum / (U7 * U7) });
  check('七块全部落在轮廓内（并集覆盖 = 100%）', insideSum / areaSum > 0.99999, (insideSum / areaSum).toFixed(5));
  check('七块两两不重叠', ovSum / oa < 1e-6, (ovSum / oa).toFixed(8));
  check('另一解各块确实换了位置（至少 3 块离原位 ≥ 1u）',
    ALT.filter((s, i) => Math.hypot(s.x - STD[i].x, s.y - STD[i].y) / U7 >= 1).length >= 3,
    ALT.filter((s, i) => Math.hypot(s.x - STD[i].x, s.y - STD[i].y) / U7 >= 1).map(s => s.id).join(','));
}

/* ================= 3. 另一解判过 ================= */
section('3. 另一解判过 · 标准解仍判过');
{
  const rAlt = judgePose(T7, LV8, ALT);
  check('另一解（精确位姿）判过', rAlt.ok === true, { code: rAlt.code, inBounds: rAlt.inBounds, altReloc: rAlt.altReloc });
  check('走的是 inBounds + altReloc 这条口（不是靠主通路）', rAlt.inBounds === true && rAlt.altReloc === true && rAlt.relocMax >= 0.5,
    { relocMax: +(rAlt.relocMax || 0).toFixed(3), homeMax: +(rAlt.homeMax || 0).toFixed(3) });
  const rShot = judgePose(T7, LV8, SHOT);
  check('用户截图反解出的那一盘（带手摆误差）判过', rShot.ok === true,
    { code: rShot.code, diff: +rShot.diff.toFixed(4), raw: +rShot.rawDiff.toFixed(4), outAbs: +rShot.outAbs.toFixed(4), tile: +rShot.tileMin.toFixed(3) });
  const rStd = judgePose(T7, LV8, STD);
  check('题库标准解仍判过（另一解不能把标准解判死）', rStd.ok === true, rStd.code);
}

/* ================= 4. 另一解手摆容错 ================= */
section('4. 另一解手摆误差容错');
{
  const rnd = rng(12345);
  function jitterPass(amp, reps, movedOnly) {
    let pass = 0;
    for (let rep = 0; rep < reps; rep++) {
      const pose = ALT.map(s => {
        if (movedOnly && !(s.id === 'T2' || s.id === 'S' || s.id === 'T5')) return s;
        return { id: s.id, x: s.x + (rnd() * 2 - 1) * amp * U7, y: s.y + (rnd() * 2 - 1) * amp * U7, angle: s.angle, flipped: s.flipped };
      });
      if (judgePose(T7, LV8, pose).ok) pass++;
    }
    return pass;
  }
  /* 原位四块有吸附会钉回槽位，真正手摆的是被搬走的三块 T2/S/T5 —— 按这个真实链路量 */
  const p80 = jitterPass(0.08, 120, true);
  check('被搬走的三块手抖 ±0.08u：120/120 仍判过', p80 === 120, p80 + '/120');
  const p12 = jitterPass(0.12, 120, true);
  check('±0.12u（较大手抖）：≥ 85% 仍判过（不能为收紧要了合法铺法的命）', p12 / 120 >= 0.85, p12 + '/120');
}

/* ================= 5. 单块错摆仍判否（核心回归） ================= */
section('5. 单块错摆仍判否');
{
  let leak = 0, n = 0;
  [0.14, 0.16, 0.5, 1.0].forEach(d => {
    STD.forEach((s, i) => {
      DIRS.forEach(dv => {
        n++;
        const pose = STD.map((q, j) => j === i ? {
          id: q.id, x: q.x + dv[0] * d * U7, y: q.y + dv[1] * d * U7, angle: q.angle, flipped: q.flipped
        } : q);
        if (judgePose(T7, LV8, pose).ok) leak++;
      });
    });
  });
  check('第 8 关 每块 × 8 方向 × {0.14, 0.16, 0.5, 1.0}u → 0 放过', leak === 0, leak + ' / ' + n);
  /* 手摆量级 0.10u 仍要判过（v0.133 口径） */
  let ok10 = 0, n10 = 0;
  const iT4 = STD.findIndex(s => s.id === 'T4');
  DIRS.forEach(dv => {
    n10++;
    const pose = STD.map((q, j) => j === iT4 ? {
      id: q.id, x: q.x + dv[0] * 0.10 * U7, y: q.y + dv[1] * 0.10 * U7, angle: q.angle, flipped: q.flipped
    } : q);
    if (judgePose(T7, LV8, pose).ok) ok10++;
  });
  check('0.10u 手摆量级仍判过（收紧不误伤）', ok10 > 0, ok10 + '/8');
}

/* ================= 6. 另一解里塞错（翻面/挪歪/转歪）仍判否 ================= */
section('6. 另一解上做小动作仍判否');
{
  /* 翻面：P 是手性件，另一解里它本来 flipped=true，改成 false */
  const pFlip = ALT.map(s => s.id === 'P' ? Object.assign({}, s, { flipped: false }) : s);
  const rFlip = judgePose(T7, LV8, pFlip);
  check('另一解里把平行四边形翻面 → 判否', rFlip.ok === false, rFlip.code);

  /* 把另一解里的 T2 再挪 0.3u 离开它的位置（留下可见缝） */
  const pMove = ALT.map(s => s.id === 'T2' ? Object.assign({}, s, { x: s.x + 0.3 * U7 }) : s);
  const rMove = judgePose(T7, LV8, pMove);
  check('另一解里再把一块挪偏 0.3u → 判否', rMove.ok === false, { code: rMove.code, tile: +(rMove.tileMin || 0).toFixed(3), outAbs: +(rMove.outAbs || 0).toFixed(3) });

  /* 把另一解里的 T1 原地转 90° */
  const pSpin = ALT.map(s => s.id === 'T1' ? Object.assign({}, s, { angle: (s.angle + 90) % 360 }) : s);
  const rSpin = judgePose(T7, LV8, pSpin);
  check('另一解里把一块原地转 90° → 判否', rSpin.ok === false, rSpin.code);
}

/* ================= 7. 整幅旋转 + 单块错摆（v0.134 的 71 例漏网点） ================= */
section('7. 整幅旋转 × 单块错摆：不因 altReloc 复辟');
{
  function rotPolys(ps, deg) {
    const a = deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    let cx = 0, cy = 0, tot = 0;
    ps.forEach(p => { const c = G.centroid(p), ar = Math.abs(G.area(p)); cx += c[0] * ar; cy += c[1] * ar; tot += ar; });
    cx /= tot; cy /= tot;
    return ps.map(p => p.map(v => {
      const dx = v[0] - cx, dy = v[1] - cy;
      return [cx + dx * ca - dy * sa, cy + dx * sa + dy * ca];
    }));
  }
  /* 第 25 关（F 形，角度集 0/135/270/315）是上轮最容易从 ownDist 虚高漏网的关 */
  const lv25 = T7.levels.find(l => l.id === 25);
  let leak = 0, n = 0;
  [90, 180, 270].forEach(k => {
    const i4 = lv25.solution.findIndex(s => s.id === 'T4');
    const base = lv25.solution.map((s, j) => G.toWorld(localOf(T7)[s.id],
      j === i4 ? { x: s.x + 0.25 * U7, y: s.y, angle: s.angle, flipped: s.flipped } : s));
    n++;
    if (mkJudge(T7, lv25).judgeFlex(rotPolys(base, k), { relaxR: FREE.slotTolU * U7 }).ok) leak++;
  });
  check('第 25 关：整幅转 90/180/270° + 单块挪 0.25u → 0 放过', leak === 0, leak + ' / ' + n);
  /* 抽 8 关做同样的扫描 */
  const sample = [1, 2, 5, 8, 12, 20, 33, 45];
  let leak2 = 0, n2 = 0;
  sample.forEach(id => {
    const lv = T7.levels.find(l => l.id === id);
    if (!lv) return;
    [90, 180, 270].forEach(k => {
      lv.solution.forEach((s, i) => {
        n2++;
        const pose = lv.solution.map((q, j) => G.toWorld(localOf(T7)[q.id],
          j === i ? { x: q.x + 0.25 * U7, y: q.y, angle: q.angle, flipped: q.flipped } : q));
        if (mkJudge(T7, lv).judgeFlex(rotPolys(pose, k), { relaxR: FREE.slotTolU * U7 }).ok) leak2++;
      });
    });
  });
  check('抽 8 关：整幅旋转 × 每块挪 0.25u → 0 放过', leak2 === 0, leak2 + ' / ' + n2);
}

/* ================= 8. 旧版合法另一解不回归 ================= */
section('8. 旧版两处合法另一解仍放行');
{
  const T4 = SETS.tangram4;
  const lv2 = T4.levels.find(l => l.id === 2);
  const alt2 = lv2.solution.map(s => {
    if (s.id === 'B') return { id: 'B', x: 619.2, y: 586.7, angle: 270, flipped: false };
    if (s.id === 'C') return { id: 'C', x: 537.9, y: 554.2, angle: 0, flipped: false };
    return { id: s.id, x: s.x, y: s.y, angle: s.angle, flipped: !!s.flipped };
  });
  const r2 = judgePose(T4, lv2, alt2);
  check('四巧板第 2 关 绿/蓝互换仍判过', r2.ok === true, 'inBounds=' + r2.inBounds);

  const lv36 = T4.levels.find(l => l.id === 36);
  const alt36 = [
    { id: 'A', x: 504.33, y: 595.33, angle: 90, flipped: false },
    { id: 'B', x: 651.67, y: 326.67, angle: 270, flipped: false },
    { id: 'C', x: 375.42, y: 294.17, angle: 0, flipped: false },
    { id: 'D', x: 518.96, y: 332.08, angle: 180, flipped: true }
  ];
  const r36 = judgePose(T4, lv36, alt36);
  check('四巧板第 36 关 整盘镜像拼法仍判过', r36.ok === true, 'inBounds=' + r36.inBounds);
}

/* ================= 9. 三端同步 ================= */
section('9. 三端产物同步');
{
  let out = '';
  try { out = execSync('node tools/sync.js --check', { cwd: ROOT, encoding: 'utf8' }); } catch (e) { out = (e.stdout || '') + (e.stderr || ''); }
  check('sync --check 通过', out.indexOf('不一致') < 0, out.trim().split('\n').slice(-1)[0]);
}

console.log('\n==== v0.136 验收：' + ok + '/' + (ok + fail) + ' 通过 ====');
process.exit(fail === 0 ? 0 : 1);
