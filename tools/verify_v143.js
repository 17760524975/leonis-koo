/* v0.143 专项验收：四巧板第 17 关「两块梯形翻面互补」的第二解不被手性闸门误杀
 *
 * 用户截图：第 17 关这样拼过不去，但四块严丝合缝 —— 反解确认是合法第二解：
 *   A 不翻面 + 180°，C 翻面 + 0°，两条斜边互补，四块并集与题库并集一致。
 * 根因：v0.133 的 _hand() 逐块比「能不能只靠旋转对上题库槽位」，
 *   A、C 相对题库各是镜像姿态，于是判 PIECE_MIRROR（「大梯形 翻面了，翻回来」）。
 * 修法：只有「≥2 块只转不翻对不上（翻面互补对）」才解除手性闸门；
 *   同时直接卡住未翻面块到自己槽位的质心距离（≤ FREE.slotTolU），
 *   否则镜像盘里 _driftU 配不齐返回 null，「A/C 翻对了但 B 挪偏」也会跟着过。
 *
 * 用法：node tools/verify_v143.js
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE;
const V = require('./vercmp');
const SETS = globalThis.TANGRAM_SETS || global.SETS;

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [XX] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}
function section(t) { console.log('\n== ' + t + ' =='); }

const S4 = SETS.tangram4, U = S4.dataset.unitScale, LV = S4.levels.find(l => l.id === 17);
const L = {};
Object.keys(S4.dataset.pieces).forEach(id => {
  L[id] = G.makeLocal(S4.dataset.pieces[id].base).map(v => [v[0] * U, v[1] * U]);
});
function mkJudge() {
  const f = new J.FreeJudge();
  f.pass = FREE.passDiff; f.near = FREE.nearDiff;
  f.bandCells = FREE.bandU == null ? FREE.bandCells : Math.max(1, Math.round(FREE.bandU * U / 4));
  f.rawCapDiff = FREE.rawCapDiff; f.rawAltCap = FREE.rawAltCap;
  f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileMinFrac = FREE.tileMinFrac; f.tileMinAltFrac = FREE.tileMinAltFrac;
  f.inPlaceTol = FREE.inPlaceTol; f.spinBadMax = FREE.spinBadMax;
  f.inTolAltAbs = FREE.inTolAltAbs;
  f.inTolAltAbsMirror = FREE.inTolAltAbsMirror == null ? 0.12 : FREE.inTolAltAbsMirror;
  f.gridTolDeg = FREE.gridTolDeg;
  f.driftTol = FREE.slotTolU; f.altMinPieces = FREE.altMinPieces;
  f.altTiling = LV.solution.length >= FREE.altMinPieces;
  f.spin45 = (FREE.wholeRot !== false && FREE.wholeRot !== 0); f.unitPx = U;
  f.setPieces(LV.solution.map(s => G.toWorld(L[s.id], s)));
  f.setPileSlots(LV.solution.map(s => ({ x: s.x, y: s.y + 3000 })));
  return f;
}
function judgePose(poses) {
  return mkJudge().judgeFlex(poses.map(s => G.toWorld(L[s.id], s)), { relaxR: FREE.slotTolU * U });
}
function centroid(p) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length], f = p[i][0] * q[1] - q[0] * p[i][1];
    a += f; cx += (p[i][0] + q[0]) * f; cy += (p[i][1] + q[1]) * f;
  }
  a /= 2;
  return [cx / (6 * a), cy / (6 * a)];
}
function flip(poses, id) {
  return poses.map(s => s.id === id ? Object.assign({}, s, { flipped: !s.flipped }) : s);
}
function shift(poses, id, dxU, dyU) {
  return poses.map(s => s.id === id
    ? Object.assign({}, s, { x: s.x + dxU * U, y: s.y + (dyU || 0) * U })
    : s);
}

section('1. 标准解与第二解的几何关系');
const STD = LV.solution.map(s => ({ id: s.id, x: s.x, y: s.y, angle: s.angle, flipped: !!s.flipped }));
/* 目标矩形内两块梯形的精确姿态：A 未翻面+180°、C 翻面+0° */
const AaltPoly = [[207.5, 305], [467.5, 305], [597.5, 435], [207.5, 435]];
const CaltPoly = [[467.5, 305], [662.5, 305], [662.5, 435], [597.5, 435]];
const cA = centroid(AaltPoly), cC = centroid(CaltPoly);
const ALT = [
  { id: 'A', x: cA[0], y: cA[1], angle: 180, flipped: false },
  { id: 'C', x: cC[0], y: cC[1], angle: 0, flipped: true },
  { id: 'B', x: 705.83, y: 391.67, angle: 0, flipped: false },
  { id: 'D', x: 643.54, y: 527.08, angle: 180, flipped: false }
];
check('第 17 关存在且标准解 A 翻面、C 不翻面',
  LV && LV.solution.some(s => s.id === 'A' && s.flipped) && LV.solution.some(s => s.id === 'C' && !s.flipped),
  LV ? { id: LV.id, name: LV.name } : null);
check('第二解相对标准解 A/C 的翻面状态正好对调',
  ALT[0].flipped !== STD.find(s => s.id === 'A').flipped &&
  ALT[1].flipped !== STD.find(s => s.id === 'C').flipped);

section('2. 完美铺满与截图片姿都要判过');
const rStd = judgePose(STD);
const rAlt = judgePose(ALT);
check('标准解判过', rStd.ok, { code: rStd.code, diff: rStd.diff });
check('精确第二解判过（翻面互补对不再报 PIECE_MIRROR）', rAlt.ok,
  { code: rAlt.code, diff: rAlt.diff, flipBad: rAlt.flipBad, mirrorShiftU: rAlt.mirrorShiftU });
check('精确第二解确实是逐像素铺满', rAlt.diff <= 1e-9 && rAlt.rawDiff <= 1e-9 && rAlt.outAbs <= 1e-9,
  { diff: rAlt.diff, rawDiff: rAlt.rawDiff, outAbs: rAlt.outAbs });
/* 用户截图按面积质心反解出的位姿：A/C 翻面互补，B/D 保持在解里。
 * 它不是逐像素零差（rawDiff≈3.7%），正好证明旧的 perfectTile 逃生口不够。 */
const SHOT = [
  { id: 'A', x: 362.9, y: 368.7, angle: 180, flipped: false },
  { id: 'C', x: 593.1, y: 353.6, angle: 0, flipped: true },
  { id: 'B', x: 708.0, y: 385.2, angle: 0, flipped: false },
  { id: 'D', x: 646.6, y: 526.4, angle: 180, flipped: false }
];
const rShot = judgePose(SHOT);
check('截图片姿判过', rShot.ok,
  { code: rShot.code, diff: rShot.diff, rawDiff: rShot.rawDiff,
    outAbs: rShot.outAbs, tile: rShot.tile.min, flipBad: rShot.flipBad,
    mirrorShiftU: rShot.mirrorShiftU });
check('截图片姿确实带手摆误差（旧 perfectTile 不会触发）', rShot.rawDiff > 1e-6,
  { rawDiff: rShot.rawDiff });
check('截图片姿被识别为两块翻面互补', rShot.flipBad >= 2, { flipBad: rShot.flipBad });

section('3. 单块翻面与单块挪位仍判否');
const wA = judgePose(flip(SHOT, 'A'));
const wC = judgePose(flip(SHOT, 'C'));
check('只把 A 翻回来（错拼）仍判否', !wA.ok,
  { code: wA.code, diff: wA.diff, flipBad: wA.flipBad });
check('只把 C 翻回来（错拼）仍判否', !wC.ok,
  { code: wC.code, diff: wC.diff, flipBad: wC.flipBad });
/* 关键回归：翻面互补只解释 A/C，B 挪偏 0.14u 不能顺手放行。
 * _driftU 在镜像盘配不齐会返回 null，必须由 mirrorShiftU 这道闸直接拦住。 */
const sB = judgePose(shift(SHOT, 'B', 0.14));
check('翻面互补盘里单块挪偏 0.14u 仍判否', !sB.ok,
  { code: sB.code, diff: sB.diff, mirrorShiftU: sB.mirrorShiftU });
check('位移闸把合法盘与错拼盘分开',
  rShot.mirrorShiftU <= FREE.slotTolU && sB.mirrorShiftU > FREE.slotTolU,
  { pass: rShot.mirrorShiftU, reject: sB.mirrorShiftU, tol: FREE.slotTolU });

section('4. 版本与三端同步');
check('config.version ≥ v0.143', V(CFG.version) >= V('v0.143'), CFG.version);
['js/judge.js', 'miniprogram/js/judge.js', 'preview/js/judge.js'].forEach(f => {
  const src = require('fs').readFileSync(path.join(ROOT, f), 'utf8');
  check(f + ' 含翻面互补判据', /mirrorPair/.test(src) && /mirrorShiftU/.test(src));
  check(f + ' 已移除逐像素 perfectTile 逃生口', !/perfectTile/.test(src));
});

console.log('\n结果：' + ok + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
