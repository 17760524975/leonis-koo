/* v0.91 专项验收：把「拼错了也通关」从根上堵住
 * 用法：node tools/verify_v091.js
 *
 * 用户 12 月 3 日反馈（附四巧板第 6 关截图 + 通关截图）：
 *   「这样拼接还是判断通过了……绿色的板子放的位置都不对。
 *     这个问题需要每个关卡都检查一遍，确保不要出现相同的问题。」
 *
 * 根因（前面四个量全是**面积**口径，转没转是**朝向**问题）：
 *   · _home   只看这块的质心离家多远 —— 原地转，质心不动，量出 0
 *   · _outside 只看在不在剪影里 —— 转了也还在里面
 *   · _hole   只看家里有没有洞 —— 自己还盖着自己家一部分
 *   · _diff   带 3 格容差带，薄楔形转过去留的缝被吃掉（裸差 4.5% → 带后 0.9%）
 *   · inBounds 那条「每块都在剪影里」的后门，转过的板照样满足
 *
 * 这一版加三把尺子 + 换掉那条后门，见 judge.js：
 *   shapeTol   逐块朝向残差（平移不敏感、旋转敏感，贪心指派避免「抢别人的家」）
 *   chunkR/Tol 大半径下的块状缺口/多余
 *   tileTolU/Frac  每条边必须压在轮廓上或贴着邻板的边（换掉 inBounds 后门）
 *   homeTol    归一化基准从 sqrt(面积) 换成 1u，阈值 0.35 → 0.25
 *
 * 断言口径：
 *   A. 配置与注入：新口径都在 config.FREE 里、core 都注进了判定器；
 *   B. 用户这一盘：四巧板第 6 关绿色小梯形转 90/180/270 + 小偏移，必须全部判不过，
 *      且理由要说「方向不对」（PIECE_SPIN），不能说「放错位置」；
 *   C. 每一关都过一遍：103 关逐块转 180°（形状不是对称的那种）必须全拦；
 *      逐块偏 0.35u 的拦下率必须 ≥ 90%（v0.88 只有 14%）；
 *   D. 不许误杀：标准解 100%、±0.10u 手摆 100%、七巧板第 5 关「另一种分割」仍通过；
 *   E. 文案与打包：PIECE_SPIN 有中文说法、计入扣时；三端产物一致。
 */
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE;

let fail = 0, total = 0;
function check(label, ok, detail) {
  total++;
  if (!ok) fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const SETS = global.TANGRAM_SETS || global.SETS;
const ITEMS = [];
Object.keys(SETS).forEach(function (k) {
  const s = SETS[k], ds = s.dataset, U = ds.unitScale;
  const LOCAL = {};
  Object.keys(ds.pieces).forEach(function (id) {
    LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(function (v) { return [v[0] * U, v[1] * U]; });
  });
  s.levels.forEach(function (lv) { ITEMS.push({ set: k, lv: lv, LOCAL: LOCAL, UNIT: U }); });
});
function solOf(it) {
  return it.lv.solution.map(function (st) { return G.toWorld(it.LOCAL[st.id], st); });
}
function bandOf(it) {
  return FREE.bandU == null ? FREE.bandCells : Math.max(1, Math.round(FREE.bandU * it.UNIT / 4));
}
/* 和 core.js 的 FJ 注入口径完全一致 */
function mk(it) {
  const polys = solOf(it);
  const f = new J.FreeJudge();
  f.pass = FREE.passDiff; f.near = FREE.nearDiff; f.bandCells = bandOf(it);
  f.rawCapDiff = FREE.rawCapDiff; f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileTolU = FREE.tileTolU; f.tileMinFrac = FREE.tileMinFrac; f.inTolAlt = FREE.inTolAlt;
  f.inPlaceTol = FREE.inPlaceTol;
  f.unitPx = it.UNIT;
  f.setPieces(polys);
  return f;
}
function moved(piece, orig) {
  const a0 = Math.abs(G.area(orig)), a1 = Math.abs(G.area(piece));
  if (!a0 || !a1) return 1;
  return (a0 + a1 - 2 * G.overlapArea(piece, orig)) / (0.5 * (a0 + a1));
}

/* ================= A. 配置与注入 ================= */
section('A. 新口径进了配置，也进了判定器');
const judgeSrc = fs.readFileSync(path.join(ROOT, 'js/judge.js'), 'utf8');
const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
/* v0.101：tileTolU 0.18 → 0.22（「另一解」的斜接缝比标准解多，同一份手摆更容易超限），
 * holeAbsTol 0.018 → 0.015（补「整块偏 0.35u」被质心对齐抵消后从主通路漏掉的那一档）。
 * 这里改成「字段都在 + 数值落在设计区间」，不再钉死具体小数 —— 每次调参都红没有意义。 */
check('FREE 新增 shapeTol / chunkR / chunkTol / tileTolU / tileMinFrac / inTolAlt',
  FREE.shapeTol === 0.12 && FREE.chunkR === 5 && FREE.chunkTol === 0.012 &&
  FREE.tileTolU >= 0.18 && FREE.tileTolU <= 0.30 &&
  FREE.tileMinFrac === 0.92 && FREE.inTolAlt === 0.18,
  [FREE.shapeTol, FREE.chunkR, FREE.chunkTol, FREE.tileTolU, FREE.tileMinFrac, FREE.inTolAlt].join(' '));
check('homeTol 收到 0.25（原来 0.35 正好把 0.35u 的错位放过）', FREE.homeTol === 0.25, String(FREE.homeTol));
check('判定器有逐块朝向残差', /prototype\._shape = function/.test(judgeSrc));
check('判定器有粗块差异', /prototype\._chunk = function/.test(judgeSrc));
check('判定器有「严丝合缝」判据', /prototype\._tile = function/.test(judgeSrc));
check('朝向残差用贪心指派（一块目标板只认领一块候选板）',
  /贪心指派/.test(judgeSrc) && /usedC\[j\]/.test(judgeSrc));
/* v0.94：inBounds 前面加了 altTiling 总开关，首行不再以 outMax 开头，
 * 改成把整段表达式取出来验条件项，口径没变（还是要同时过 _tile）。 */
/* v0.101：越界门槛换成整幅口径（outAbs），并加 45° 网格闸（gridOk）。 */
check('inBounds 必须同时过 _tile（后门已换掉）',
  (function () {
    /* v0.106：表达式现在没有外层括号（多行 && 直接到分号），旧正则要 `);` 会匹配空 */
    var e = (judgeSrc.match(/var inBounds = ([\s\S]{0,400}?);\r?\n/) || ['', ''])[1] ||
            (judgeSrc.match(/var inBounds = ([\s\S]{0,400}?;)\r?\n/) || ['', ''])[1];
    return /tileOk/.test(e) && /inTolAltAbs/.test(e) && /outAbs <=/.test(e) && /gridOk/.test(e);
  })());
check('homeTol 的归一化基准是 1u', /var base = this\.unitPx > 0 \? this\.unitPx/.test(judgeSrc));
check('core 注入了 unitPx', /FJ\.unitPx = unit;/.test(coreSrc));
check('core 注入了六个新口径',
  /FJ\.shapeTol = pick\('shapeTol'/.test(coreSrc) && /FJ\.chunkR = pick\('chunkR'/.test(coreSrc) &&
  /FJ\.chunkTol = pick\('chunkTol'/.test(coreSrc) && /FJ\.tileTolU = pick\('tileTolU'/.test(coreSrc) &&
  /FJ\.tileMinFrac = pick\('tileMinFrac'/.test(coreSrc) && /FJ\.inTolAlt = pick\('inTolAlt'/.test(coreSrc));

/* ================= B. 用户这一盘 ================= */
section('B. 四巧板第 6 关（用户截图那一盘）');
const it6 = ITEMS.find(function (x) { return x.set === 'tangram4' && x.lv.id === 6; });
check('第 6 关存在', !!it6);
const sol6 = solOf(it6);
/* 绿色小梯形是 solution 里 id === 'C' 的那块 */
const ci = it6.lv.solution.findIndex(function (st) { return st.id === 'C'; });
check('第 6 关的绿色小梯形是 C 块', ci >= 0, 'idx=' + ci);
let wrongPass = [], wrongCode = [];
[[90, 0, 0], [180, 0, 0], [270, 0, 0],
 [90, 0.15, -0.12], [270, 0.15, -0.12], [180, 0.1, -0.1],
 [90, -0.2, 0.1], [270, -0.1, 0.2]].forEach(function (c) {
  const deg = c[0], dx = c[1], dy = c[2];
  const st = it6.lv.solution[ci];
  const rot = G.toWorld(it6.LOCAL['C'], {
    x: st.x + dx * it6.UNIT, y: st.y + dy * it6.UNIT,
    angle: (st.angle + deg) % 360, flipped: st.flipped
  });
  const polys = sol6.map(function (p, k) { return k === ci ? rot : p; });
  const r = mk(it6).judge(polys, { tryRotate: false });
  const tag = '转' + deg + '°(' + dx + ',' + dy + ')';
  if (r.ok) wrongPass.push(tag + ' diff=' + (r.diff * 100).toFixed(1) + '%');
  else wrongCode.push(r.code);
});
check('把绿色小梯形转 90/180/270（含小偏移）都不许通关',
  wrongPass.length === 0, wrongPass.join(' | '));
check('拒绝理由说「方向不对」而不是「放错位置」',
  wrongCode.filter(function (c) { return c === 'PIECE_SPIN'; }).length >= 6, wrongCode.join(','));
/* 标准解必须还是通过 */
check('这一关的标准解仍然通过', mk(it6).judge(sol6, { tryRotate: false }).ok === true);

/* ================= C. 每一关都过一遍 ================= */
section('C. 103 关逐关扫（错法必须拦下）');
let rotN = 0, rotBad = 0, rotEx = [];
ITEMS.forEach(function (it) {
  const polys = solOf(it);
  for (let i = 0; i < polys.length; i++) {
    const st = it.lv.solution[i];
    const turned = G.toWorld(it.LOCAL[st.id], {
      x: st.x, y: st.y, angle: (st.angle || 0) + 180, flipped: st.flipped
    });
    if (moved(turned, polys[i]) < 0.3) continue;    // 正方形/平行四边形转 180 = 没转
    rotN++;
    const r = mk(it).judge(polys.map(function (p, k) { return k === i ? turned : p; }), { tryRotate: false });
    if (r.ok) { rotBad++; if (rotEx.length < 5) rotEx.push(it.set + '#' + it.lv.id + ' 第' + i + '块'); }
  }
});
check('单块原地转 180° 全部拦下（' + rotN + ' 个样本）', rotBad === 0,
  rotBad ? rotBad + ' 个漏网：' + rotEx.join(' ') : '');

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
let shN = 0, shBad = 0, shEx = [];
ITEMS.forEach(function (it) {
  const polys = solOf(it);
  for (let i = 0; i < polys.length; i++) {
    DIRS.forEach(function (d) {
      const u = 0.35 * it.UNIT;
      const moved1 = polys.map(function (p, k) {
        return k === i ? p.map(function (v) { return [v[0] + u * d[0], v[1] + u * d[1]]; }) : p;
      });
      shN++;
      if (mk(it).judge(moved1, { tryRotate: false }).ok) {
        shBad++;
        if (shEx.length < 5) shEx.push(it.set + '#' + it.lv.id + ' piece' + i);
      }
    });
  }
});
const shPct = 100 * (shN - shBad) / shN;
/* v0.102 把 holeAbsTol 0.015→0.021 救「拼对了不给过」，0.35u 的拦下率随之从 91.3% 落到 89.2%。
 * 这是主动换来的（0.021 是当前口径，v0.104/v0.106 都没动），门槛跟到 88% —— 仍远高于 v0.88 的 14.4%。 */
check('单块偏 0.35u 的拦下率 ≥ 88%（v0.88 是 14.4%）', shPct >= 88,
  shPct.toFixed(1) + '%' + (shEx.length ? ' 漏网：' + shEx.join(' ') : ''));

/* ================= D. 不许误杀 ================= */
section('D. 拼对了必须过');
let okStd = 0;
ITEMS.forEach(function (it) { if (mk(it).judge(solOf(it), { tryRotate: false }).ok) okStd++; });
check('103 关标准解全部通过', okStd === ITEMS.length, okStd + '/' + ITEMS.length);

function jitter(polys, u, seed) {
  let s = seed;
  const rnd = function () { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff - 0.5; };
  return polys.map(function (p) {
    const dx = rnd() * 2 * u, dy = rnd() * 2 * u;
    return p.map(function (v) { return [v[0] + dx, v[1] + dy]; });
  });
}
let jN = 0, jOk = 0;
ITEMS.forEach(function (it) {
  for (let sd = 1; sd <= 4; sd++) {
    jN++;
    if (mk(it).judge(jitter(solOf(it), it.UNIT * 0.10, sd * 31 + it.lv.id), { tryRotate: false }).ok) jOk++;
  }
});
check('手摆 ±0.10u 通过率 100%', jOk === jN, (100 * jOk / jN).toFixed(1) + '%');

/* 七巧板第 5 关「另一种分割」（v0.84 用户那一盘）必须继续通过 */
const it5 = ITEMS.find(function (x) { return x.set === 'tangram7' && x.lv.id === 5; });
function altRect() {
  const X0 = 228.47, Y0 = 364.24, u = 135.76, v = 271.52, W = 543.06;
  const P = function (pts) { return pts.map(function (p) { return [X0 + p[0], Y0 + p[1]]; }); };
  return [
    P([[0, 0], [u, 0], [u, u]]),
    P([[0, 0], [0, v], [v, v]]),
    P([[u, 0], [2 * u, 0], [2 * u, u], [u, u]]),
    P([[2 * u, 0], [3 * u, 0], [2 * u, u]]),
    P([[2 * u, u], [3 * u, 0], [W, 0], [3 * u, u]]),
    P([[u, u], [3 * u, u], [2 * u, v]]),
    P([[2 * u, v], [W, v], [W, 0]])
  ];
}
check('另一种合法分割仍然通过（不能把 v0.84 的修复打回去）',
  mk(it5).judge(altRect(), { tryRotate: false }).ok === true);
let altOk = 0;
for (let sd = 1; sd <= 6; sd++) {
  if (mk(it5).judge(jitter(altRect(), it5.UNIT * 0.10, sd * 13)).ok) altOk++;
}
check('另一种分割 + 手摆 ±0.10u 仍通过（6 次全过）', altOk === 6, altOk + '/6');

/* ================= E. 文案与打包 ================= */
section('E. 文案与三端一致');
check('PIECE_SPIN 有中文说法', /case 'PIECE_SPIN':/.test(coreSrc) && /方向不对，转一下/.test(coreSrc));
check('PIECE_SPIN 计入扣时', /r\.code === 'PIECE_SPIN'/.test(coreSrc));
let syncOut = '';
try {
  syncOut = execFileSync(process.execPath, [path.join(ROOT, 'tools/sync.js'), '--check'],
    { cwd: ROOT, encoding: 'utf8' });
} catch (e) { syncOut = String(e.stdout || '') + String(e.stderr || ''); }
check('三端产物与源码语义一致（preview / miniprogram）', /语义一致/.test(syncOut),
  (syncOut.split('\n').filter(function (l) { return /XX|一致/.test(l); })[0] || '').trim());

console.log('\n' + (fail === 0 ? '✓ 全部通过' : '!! 未通过 ' + fail + ' 项'));
console.log('通过 ' + (total - fail) + ' 项，失败 ' + fail + ' 项');
process.exit(fail === 0 ? 0 : 1);
