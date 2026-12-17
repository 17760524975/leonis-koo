/* v0.139 专项验收：七巧板第 18 关「纸飞机」合法另一解不再被贴边闸误杀
 *
 * 用户 12/17 真机截图（73bbc626）：这样拼过不去。
 *   反解确认这是第 18 关的合法另一解 —— T1/T2/T3/P 留在题库原位，
 *   S 正方形搬到 (500,308)，T4/T5 补到 S 原来的位置；
 *   七块并集 = 剪影（覆盖率 100%、两两重叠 0、越界 0）。
 *
 * 根因：v0.136 的 altReloc 通路（「每块朝向都对、只是搬了位置」）复用了
 *   主通路的贴边线 tileMinFrac=0.92。被搬走的三块**压不中题库槽位**，
 *   松手时 snapOnOverlap 拿不到吸附、只能靠手放，留下 ~0.10~0.12u 接缝；
 *   多块累积后有的边整段悬空，贴边掉到 0.59~0.88 < 0.92 —— 尽管 diff
 *   ≤1.2%、越界 ≤7%、网格/形状/离家距离全过，仍报 PIECE_FAR。
 *
 * 修法：altReloc 专用贴边线 tileMinAltFrac=0.75，只放宽另一解通路，
 *   主通路原地转身仍用 0.92。0.75 的依据（tools 实测）：
 *     · 用户盘手摆 ±0.10u：197/200 过（原 0.92 时 90/100≈180/200）；
 *     · v0.136「另一解再挪偏 0.3u」那道错拼贴边 0.667，0.75 仍拦；
 *       放到 0.65 才会漏 —— 故 0.75 只救手摆、不放错拼。
 *   能走到 altReloc 的错拼本就极少：relocMax 闸门先拦，单块挪偏 ≤0.3u
 *   的 56 例候选 0。
 *
 * 用法：node tools/verify_v139.js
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
const V = require('./vercmp');   /* v0.140 起版本号继续递增，本脚本只要求 ≥ v0.139 */

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [XX] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}
function section(t) { console.log('\n== ' + t + ' =='); }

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
/* 与 core.setupLevel 的注入口径逐项对齐（含 v0.139 的 tileTolU / tileMinAltFrac） */
function mkJudge(set, lv) {
  const U = set.dataset.unitScale;
  const f = new J.FreeJudge();
  f.pass = FREE.passDiff; f.near = FREE.nearDiff;
  f.bandCells = FREE.bandU == null ? FREE.bandCells : Math.max(1, Math.round(FREE.bandU * U / 4));
  f.rawCapDiff = FREE.rawCapDiff; f.rawAltCap = FREE.rawAltCap;
  f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileMinFrac = FREE.tileMinFrac; f.tileTolU = FREE.tileTolU;
  f.tileMinAltFrac = FREE.tileMinAltFrac;
  f.inPlaceTol = FREE.inPlaceTol;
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
function rng(seed) {
  return function () {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const T7 = SETS.tangram7;
const U7 = T7.dataset.unitScale;
const LV18 = T7.levels.find(l => l.id === 18);
const STD18 = LV18.solution.map(s => ({ id: s.id, x: s.x, y: s.y, angle: s.angle, flipped: !!s.flipped }));
/* 用户另一解：T1/T2/T3/P 原位；S 从 (596,404) 搬到 (500,308)（图里粉方块处）；
 * T4/T5 补到 S 原来的菱形空位。顶点与剪影严丝合缝。 */
const ALT18 = [
  { id: 'T1', x: 404, y: 436, angle: 180, flipped: false },
  { id: 'T2', x: 404, y: 564, angle: 0, flipped: false },
  { id: 'T3', x: 660, y: 564, angle: 0, flipped: false },
  { id: 'S',  x: 500, y: 308, angle: 0, flipped: false },
  { id: 'T4', x: 596, y: 436, angle: 0, flipped: false },
  { id: 'T5', x: 596, y: 372, angle: 180, flipped: false },
  { id: 'P',  x: 548, y: 644, angle: 90, flipped: true }
];

/* ---------------- 1. 配置与实现 ---------------- */
section('1. 配置与实现');
{
  check('config.version ≥ v0.139', V(CFG.version) >= V('v0.139'), CFG.version);
  check('FREE.tileMinAltFrac = 0.75（另一解专用贴边线）', FREE.tileMinAltFrac === 0.75, FREE.tileMinAltFrac);
  check('FREE.tileMinFrac 主通路仍 0.92（未被放宽）', FREE.tileMinFrac === 0.92, FREE.tileMinFrac);
  const judgeSrc = fs.readFileSync(path.join(ROOT, 'js/judge.js'), 'utf8');
  const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
  check('judge altBaseOk 用 tileOkAlt 而非主通路 tileOk',
    /var tileOkAlt = tile\.min >= altTileMin;/.test(judgeSrc) &&
    /var altBaseOk = res\.outAbs <= inTolAltAbs && tileOkAlt && gridOk && rawAltOk;/.test(judgeSrc));
  check('altTileMin 缺省回退到 tileMinFrac（老调用口径不变）',
    /var altTileMin = this\.tileMinAltFrac == null \? \(this\.tileMinFrac == null \? 0\.95 : this\.tileMinFrac\) : this\.tileMinAltFrac;/.test(judgeSrc));
  check('core 注入 tileMinAltFrac', /FJ\.tileMinAltFrac = pick\('tileMinAltFrac', 0\.75\)/.test(coreSrc));
}

/* ---------------- 2. 第 18 关另一解几何上严丝合缝 ---------------- */
section('2. 第 18 关另一解几何上严丝合缝');
{
  const polys = ALT18.map(s => G.toWorld(localOf(T7)[s.id], s));
  const oa = Math.abs(G.area(LV18.outline));
  let inside = 0, ov = 0, area = 0;
  polys.forEach((p, i) => {
    area += Math.abs(G.area(p));
    inside += G.overlapArea(p, LV18.outline);
    for (let j = i + 1; j < polys.length; j++) ov += G.overlapArea(p, polys[j]);
  });
  check('剪影面积 = 七块面积和 = 16u²', Math.abs(oa / (U7 * U7) - 16) < 1e-6 && Math.abs(area - oa) < 1e-6,
    { oa: oa / (U7 * U7), sum: area / (U7 * U7) });
  check('七块全落在剪影内（覆盖 100%）', inside / area > 0.99999, (inside / area).toFixed(5));
  check('七块两两不重叠', ov / oa < 1e-6, (ov / oa).toFixed(8));
  /* 三块确实换了位置（≥1u） */
  const moved = ALT18.filter((s, i) => Math.hypot(s.x - STD18[i].x, s.y - STD18[i].y) / U7 >= 1);
  check('S/T4/T5 三块确实搬家（≥1u）', moved.length === 3, moved.map(s => s.id).join(','));
}

/* ---------------- 3. 另一解判过 · 标准解仍判过 ---------------- */
section('3. 另一解判过 · 标准解仍判过');
{
  const rAlt = judgePose(T7, LV18, ALT18);
  check('第 18 关另一解（精确位姿）判过', rAlt.ok === true,
    { code: rAlt.code, diff: +rAlt.diff.toFixed(4), tile: +rAlt.tileMin.toFixed(3), altReloc: rAlt.altReloc });
  check('走 altReloc 通路（relocMax ≥ 0.5）', rAlt.inBounds === true && rAlt.altReloc === true && rAlt.relocMax >= 0.5,
    { relocMax: +(rAlt.relocMax || 0).toFixed(3) });
  const rStd = judgePose(T7, LV18, STD18);
  check('题库标准解仍判过（不能把标准解判死）', rStd.ok === true, rStd.code);
}

/* ---------------- 4. 另一解手摆容错（核心修复目标） ---------------- */
section('4. 另一解手摆容错：被搬走的三块吸附不到槽位、误差更大');
{
  function jitterPass(amp, reps) {
    const rnd = rng(777); let pass = 0;
    for (let rep = 0; rep < reps; rep++) {
      const p = ALT18.map(s => ({
        id: s.id, x: s.x + (rnd() * 2 - 1) * amp * U7, y: s.y + (rnd() * 2 - 1) * amp * U7,
        angle: s.angle, flipped: s.flipped
      }));
      if (judgePose(T7, LV18, p).ok) pass++;
    }
    return pass;
  }
  const p10 = jitterPass(0.10, 200);
  check('±0.10u 手摆：≥ 95% 判过（修复前约 90%）', p10 / 200 >= 0.95, p10 + '/200');
  const p12 = jitterPass(0.12, 200);
  check('±0.12u 手摆：≥ 80% 判过', p12 / 200 >= 0.80, p12 + '/200');
}

/* ---------------- 5. 放宽贴边不放错拼 ---------------- */
section('5. 放宽贴边不能放过错拼');
{
  /* v0.136 第 8 关另一解：把 T2 再挪偏 0.3u（那道靠贴边拦的错拼） */
  const LV8 = T7.levels.find(l => l.id === 8);
  const ALT8 = [
    { id: 'T1', x: 500, y: 276, angle: 0, flipped: false },
    { id: 'T2', x: 628, y: 596, angle: 90, flipped: false },
    { id: 'T3', x: 372, y: 340, angle: 270, flipped: false },
    { id: 'S', x: 596, y: 404, angle: 0, flipped: false },
    { id: 'T4', x: 500, y: 532, angle: 0, flipped: false },
    { id: 'T5', x: 660, y: 308, angle: 90, flipped: false },
    { id: 'P', x: 452, y: 452, angle: 0, flipped: true }
  ];
  const moved = ALT8.map(s => s.id === 'T2' ? { ...s, x: s.x + 0.3 * U7 } : s);
  const rMoved = judgePose(T7, LV8, moved);
  check('第 8 关另一解再把一块挪偏 0.3u → 仍判否（贴边 0.667 < 0.75）',
    rMoved.ok === false && rMoved.tileMin < FREE.tileMinAltFrac,
    { code: rMoved.code, tile: +rMoved.tileMin.toFixed(3) });

  /* 第 18 关：另一解里制造真缺口/手性错误，都要判否。
   * 注意 T5 是小三角（等腰直角），翻面等于自身镜像、形状不变 —— 那种盘本来就是
   * 合法铺满，不该拿来当错拼用例；这里改用「搬走一块」和「原地转身」。 */
  const move18 = ALT18.map(s => s.id === 'T4' ? { ...s, x: s.x + 0.5 * U7 } : s);
  check('第 18 关另一解把 T4 挪偏 0.5u → 判否', judgePose(T7, LV18, move18).ok === false);
  const spin18 = ALT18.map(s => s.id === 'T1' ? { ...s, angle: (s.angle + 90) % 360 } : s);
  check('第 18 关另一解把 T1 原地转 90° → 判否', judgePose(T7, LV18, spin18).ok === false);
  /* 平行四边形是手性件：翻面破坏了和 S 原位的互补，必须判否 */
  const flipP = ALT18.map(s => s.id === 'P' ? { ...s, flipped: !s.flipped } : s);
  check('第 18 关另一解把 P 翻面 → 判否', judgePose(T7, LV18, flipP).ok === false);

  /* 单块挪偏 ≤0.3u 的标准解，不得因放宽而漏（v0.134 口径） */
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1],
    [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071]];
  let leak = 0, n = 0;
  for (const d of [0.14, 0.20, 0.30]) {
    STD18.forEach((s, i) => DIRS.forEach(dv => {
      n++;
      const p = STD18.map((q, j) => j === i ? {
        id: q.id, x: q.x + dv[0] * d * U7, y: q.y + dv[1] * d * U7, angle: q.angle, flipped: q.flipped
      } : q);
      if (judgePose(T7, LV18, p).ok) leak++;
    }));
  }
  check('第 18 关单块挪偏 {0.14,0.20,0.30}u × 8 方向 → 0 放过', leak === 0, leak + ' / ' + n);
}

/* ---------------- 6. 四巧板历史另一解不回归 ---------------- */
section('6. 四巧板历史另一解仍放行');
{
  const T4 = SETS.tangram4;
  const lv2 = T4.levels.find(l => l.id === 2);
  const alt2 = lv2.solution.map(s => {
    if (s.id === 'B') return { id: 'B', x: 619.2, y: 586.7, angle: 270, flipped: false };
    if (s.id === 'C') return { id: 'C', x: 537.9, y: 554.2, angle: 0, flipped: false };
    return { id: s.id, x: s.x, y: s.y, angle: s.angle, flipped: !!s.flipped };
  });
  check('四巧板第 2 关 绿/蓝互换仍判过', judgePose(T4, lv2, alt2).ok === true);
  const lv36 = T4.levels.find(l => l.id === 36);
  const alt36 = [
    { id: 'A', x: 504.33, y: 595.33, angle: 90, flipped: false },
    { id: 'B', x: 651.67, y: 326.67, angle: 270, flipped: false },
    { id: 'C', x: 375.42, y: 294.17, angle: 0, flipped: false },
    { id: 'D', x: 518.96, y: 332.08, angle: 180, flipped: true }
  ];
  check('四巧板第 36 关 整盘镜像拼法仍判过', judgePose(T4, lv36, alt36).ok === true);
}

/* ---------------- 7. 三端同步 ---------------- */
section('7. 三端产物同步');
{
  let out = '';
  try { out = execSync('node tools/sync.js --check', { cwd: ROOT, encoding: 'utf8' }); }
  catch (e) { out = (e.stdout || '') + (e.stderr || ''); }
  check('sync --check 通过', out.indexOf('不一致') < 0, out.trim().split('\n').slice(-1)[0]);
}

console.log('\n==== v0.139 验收：' + ok + '/' + (ok + fail) + ' 通过 ====');
process.exit(fail === 0 ? 0 : 1);
