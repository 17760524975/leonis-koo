/* v0.94 专项验收：四巧板「错拼放行」堵死 + 结算图改成画玩家自己摆的那副
 * 用法：node tools/verify_v094.js
 *
 * 用户 12 月 3 日原文（同一盘，两条）：
 *   ①「四巧板第六关，这样拼也让过了，明明和题目中出的图案都不一样，
 *      绿色板子放的都不对」
 *   ②「最后提示拼好了的图案也是这样的……和我拼的也不一样。这里拼好了的图案提示，
 *      需要使用玩家拼成什么样子提示就是什么样子，不要自己使用官方解来填充。」
 *
 * 根因：
 *   ① v0.91 的 shapeTol = 0.22，实测等效「偏转 ≤8° 也算过」（8° 残差 0.189 放过、
 *      10° 0.228 拦下）。真机上角度是量化的（按钮/手柄 45°、环拖松手吸附 45°），
 *      正确摆放的残差恒为 0，这个余量根本用不上，只是给错拼留了门。
 *      更要紧的是 v0.84 给七巧板第 5 关开的「另一种合法拼法」通路（inBounds）：
 *      它只要求「每块在剪影里 + 每条边贴得上」，四巧板只有 4 块大板、剪影又小，
 *      近乎随便摆都能贴满，于是错拼从这条通路漏过去。
 *   ② 结算页那张成品图一直读 lv.solution（题库官方解），跟玩家摆成什么样无关。
 *
 * 这一版的口径：
 *   shapeTol 0.22 → 0.12；新增 FREE.altMinPieces = 5，
 *   板数 < 5 的数据集（四巧板）整条「另一解」通路关掉，只认「逐块回家 + 朝向对」；
 *   win() 当场把玩家摆位拍进 state.result.pose，结算图按快照画。
 *
 * 断言口径：
 *   A. 配置与注入：shapeTol / altMinPieces 都在 config.FREE，core 按板数算 altTiling；
 *   B. 四巧板第 6 关：四块任意一块偏 6°/8°/10°/45°/90°/180°/270° 必须全部拦下，
 *      绿色 C 块转 6° 再轻推 0.05~0.20u 也拦；
 *   C. 不许误杀：两套数据集 103 关标准解 100%、整块平移 ±0.10u 手抖 400 次 100%；
 *   D. 七巧板第 5 关「另一种分割」在 altTiling 开时仍过（关掉则不过，
 *      证明它确实是靠这条通路、也证明 S 里那 4 块关掉通路不是把七巧板一起误伤）；
 *   E. 结算图：快照就是玩家摆位；摆完之后再乱挪，图不跟着变；
 *      图上的多边形点集等于「快照推出的形状」，且与「官方解推出的形状」完全不同。
 */
const path = require('path');
const fs = require('fs');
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
const judgeSrc = fs.readFileSync(path.join(ROOT, 'js/judge.js'), 'utf8');
const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');

/* ================================================================
 * A. 配置与注入
 * ================================================================ */
section('A. 配置与注入');

check('FREE.shapeTol 收到 0.12（原 0.22 放过 8° 偏转）', FREE.shapeTol === 0.12,
  String(FREE.shapeTol));
/* v0.101：altMinPieces 从 5 收回成 4 —— 四巧板重新走「另一解」通路。
 * 本脚本原来钉的是 v0.94 的口径（5 = 四巧板关闭）。关掉之后
 * 四巧板第 2 关「绿块与蓝三角互换」这种几何上严丝合缝的合法拼法被判死
 *（用户 12/4 录屏），所以这条开关按 v0.101 反转。
 * 真正堵「绿块被拧着放」的仍是本脚本 B 段的 shapeTol / inPlaceSpin，
 * 与这个开关无关（B 段断言未改，仍全拦）。 */
check('FREE.altMinPieces 回到 4（四巧板也走另一解通路）',
  FREE.altMinPieces === 4, String(FREE.altMinPieces));
check('config 注释写清了「按板数分开关」的来龙去脉',
  /板数/.test(fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8').split('altMinPieces')[0].slice(-2000)));

check('judge.js 的 shapeTol 默认值也是 0.12', /this\.shapeTol = 0\.12;/.test(judgeSrc));
check('judge.js 有 altTiling 开关', /this\.altTiling = true;/.test(judgeSrc));
check('judge.js 有 altMinPieces 默认 5', /this\.altMinPieces = 5;/.test(judgeSrc));
/* inBounds 前面挂总开关：altTiling === false 时整条通路作废 */
const inBExpr = (judgeSrc.match(/var inBounds = ([\s\S]{0,400}?);\n/) || ['', ''])[1];
check('inBounds 由 altTiling 总开关控制', /this\.altTiling !== false/.test(inBExpr),
  inBExpr.replace(/\s+/g, ' ').slice(0, 80));
check('altTiling 关掉后 inBounds 必为 false（短路 && 写在最前）',
  /var inBounds = this\.altTiling !== false &&/.test(judgeSrc));

check('core 注入了 altMinPieces', /FJ\.altMinPieces = C\.FREE\.altMinPieces/.test(coreSrc));
check('core 按数据集板数算 altTiling',
  /FJ\.altTiling = DS\.pieceOrder\.length >= FJ\.altMinPieces/.test(coreSrc));
check('四巧板 4 块 ≥ 4 → 走另一解通路（v0.101 反转）',
  SETS.tangram4.dataset.pieceOrder.length >= FREE.altMinPieces,
  SETS.tangram4.dataset.pieceOrder.length + ' 块');
check('七巧板 7 块 ≥ 5 → 保留另一解通路',
  SETS.tangram7.dataset.pieceOrder.length >= FREE.altMinPieces,
  SETS.tangram7.dataset.pieceOrder.length + ' 块');

check('版本号不低于 v0.94', /^v0\.(9[4-9]|[1-9]\d+)$/.test(CFG.version), CFG.version);

/* ================================================================
 * 判定器装配（与 core.js 的 FJ 注入口径逐项对齐）
 * ================================================================ */
const ITEMS = [];
Object.keys(SETS).forEach(function (k) {
  const s = SETS[k], ds = s.dataset, U = ds.unitScale;
  const LOCAL = {};
  Object.keys(ds.pieces).forEach(function (id) {
    LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(function (v) { return [v[0] * U, v[1] * U]; });
  });
  s.levels.forEach(function (lv) {
    ITEMS.push({ set: k, lv: lv, LOCAL: LOCAL, UNIT: U, DS: ds });
  });
});
function mk(it, altTiling) {
  const f = new J.FreeJudge();
  f.pass = FREE.passDiff; f.near = FREE.nearDiff;
  f.bandCells = FREE.bandU == null ? FREE.bandCells
    : Math.max(1, Math.round(FREE.bandU * it.UNIT / 4));
  f.rawCapDiff = FREE.rawCapDiff; f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileTolU = FREE.tileTolU; f.tileMinFrac = FREE.tileMinFrac; f.inTolAlt = FREE.inTolAlt;
  f.inPlaceTol = FREE.inPlaceTol; f.unitPx = it.UNIT;
  f.altMinPieces = FREE.altMinPieces;
  f.altTiling = altTiling == null
    ? it.DS.pieceOrder.length >= FREE.altMinPieces
    : altTiling;
  f.setPieces(it.lv.solution.map(function (st) { return G.toWorld(it.LOCAL[st.id], st); }));
  return f;
}
function poseOf(it, tweak) {
  return it.lv.solution.map(function (st) {
    const o = { id: st.id, x: st.x, y: st.y, angle: st.angle, flipped: !!st.flipped };
    const t = tweak && tweak[st.id];
    if (t) {
      if (t.da) o.angle = ((o.angle + t.da) % 360 + 360) % 360;
      if (t.dx) o.x += t.dx;
      if (t.dy) o.y += t.dy;
    }
    return o;
  });
}
function polysOf(it, tweak) {
  return poseOf(it, tweak).map(function (st) { return G.toWorld(it.LOCAL[st.id], st); });
}

/* ================================================================
 * B. 四巧板第 6 关：四块任意一块转身都必须拦
 * ================================================================ */
section('B. 四巧板第 6 关（用户截图那一盘）');
const it6 = ITEMS.filter(function (x) { return x.set === 'tangram4' && x.lv.id === 6; })[0];
check('第 6 关存在', !!it6, it6 && it6.lv.name);
/* v0.101：四巧板重新走另一解通路；错拼仍靠 B 段那批断言（shapeTol / inPlaceSpin）拦。 */
check('这一关是四巧板（altTiling 已开）', it6 && mk(it6).altTiling === true);
check('标准解仍然通过',
  mk(it6).judge(polysOf(it6), { tryRotate: false }).ok === true);

/* 绿色小梯形 = C 块（#63C88B），用户点名的就是它 */
check('绿色小梯形是 C 块',
  (SETS.tangram4.dataset.pieces.C || {}).color === '#63C88B',
  (SETS.tangram4.dataset.pieces.C || {}).color);

/* 45 的倍数才是 UI 真能摆出来的角度；6/8/10 是「看得出的偏一点」带 */
const ANGLES = [6, 8, 10, 20, 45, 90, 135, 180, 270];
let spinPass = [], spinCodes = [];
['A', 'B', 'C', 'D'].forEach(function (id) {
  ANGLES.forEach(function (deg) {
    const r = mk(it6).judge(polysOf(it6, (function () {
      const t = {}; t[id] = { da: deg }; return t;
    })()), { tryRotate: false });
    if (r.ok) spinPass.push(id + ' 转' + deg + '° ' + r.code);
    else spinCodes.push(r.code);
  });
});
check('四块各转 ' + ANGLES.join('/') + '°（共 ' + (4 * ANGLES.length) + ' 组）全部拦下',
  spinPass.length === 0, spinPass.slice(0, 6).join(' | '));
check('拒绝理由基本都是「方向不对」（PIECE_SPIN）',
  spinCodes.filter(function (c) { return c === 'PIECE_SPIN'; }).length >= spinCodes.length * 0.9,
  spinCodes.length + ' 组里 ' + spinCodes.filter(function (c) { return c === 'PIECE_SPIN'; }).length + ' 组是 PIECE_SPIN');

/* 绿色块转 6° 再轻推 —— 用户说的「位置都不对」 */
let cPush = [];
[0.05, 0.10, 0.15, 0.20].forEach(function (d) {
  [0, 1, -1].forEach(function (sign) {
    const s = sign === 0 ? { da: 6, dx: d * it6.UNIT }
      : { da: 6, dx: sign * d * it6.UNIT, dy: sign * d * it6.UNIT * 0.6 };
    const r = mk(it6).judge(polysOf(it6, { C: s }), { tryRotate: false });
    if (r.ok) cPush.push('推' + d + 'u/' + sign);
  });
});
check('绿色 C 块转 6° 再沿不同方向轻推 0.05~0.20u 也全拦', cPush.length === 0, cPush.join(' | '));

/* 余量：2° 还过（真机量化不到这个精度，只是留一点光栅余量） */
let tolOk = 0;
['A', 'B', 'C', 'D'].forEach(function (id) {
  const t = {}; t[id] = { da: 2 };
  if (mk(it6).judge(polysOf(it6, t), { tryRotate: false }).ok) tolOk++;
});
check('2° 这点光栅余量仍然放行（4/4）', tolOk === 4, tolOk + '/4');

/* ================================================================
 * C. 不许误杀：全部关卡标准解 + 整块平移手抖
 * ================================================================ */
section('C. 两套数据集全关卡不许误杀');
let stdOk = 0, stdBad = [];
ITEMS.forEach(function (it) {
  if (mk(it).judge(it.lv.solution.map(function (st) {
    return G.toWorld(it.LOCAL[st.id], st);
  }), { tryRotate: false }).ok) stdOk++;
  else stdBad.push(it.set + ':' + it.lv.id);
});
check('103 关标准解全部通过', stdOk === ITEMS.length, stdOk + '/' + ITEMS.length +
  (stdBad.length ? ' 失败 ' + stdBad.slice(0, 5).join(',') : ''));

/* 手抖是「整块平移」，不是逐个顶点抖 —— 后者会真的改形状，不属于合法摆法 */
let jN = 0, jOk = 0, jBad = [];
ITEMS.forEach(function (it) {
  for (let sd = 1; sd <= 4; sd++) {
    let seed = sd * 97 + it.lv.id * 13 + (it.set === 'tangram7' ? 1 : 0);
    const rnd = function () { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
    const j = it.lv.solution.map(function (st) {
      const p = G.toWorld(it.LOCAL[st.id], st);
      const dx = rnd() * 2 * 0.10 * it.UNIT, dy = rnd() * 2 * 0.10 * it.UNIT;
      return p.map(function (v) { return [v[0] + dx, v[1] + dy]; });
    });
    jN++;
    if (mk(it).judge(j, { tryRotate: false }).ok) jOk++;
    else jBad.push(it.set + ':' + it.lv.id + '#' + sd);
  }
});
check('整块平移 ±0.10u 手抖 ' + jN + ' 次全部通过', jOk === jN,
  jOk + '/' + jN + (jBad.length ? ' 失败 ' + jBad.slice(0, 5).join(',') : ''));

/* ================================================================
 * D. 七巧板第 5 关「另一种分割」不能被一起误伤
 * ================================================================ */
section('D. 七巧板第 5 关：另一种拼法仍然通过');

/* 长方形 543.06 × 271.52，u = 135.76 = 96√2，v = 271.52 = 96·2√2；
 * 七块面积和 = 长方形面积。每块都与题库 solution 位置不同，但都严格在长方形内。
 * 与 tools/verify_v084.js 的 altRectSolution() 完全一致。 */
function altRect() {
  const X0 = 228.47, Y0 = 364.24;
  const u = 135.76, v = 271.52, W = 543.06;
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
const it5 = ITEMS.filter(function (x) { return x.set === 'tangram7' && x.lv.id === 5; })[0];
check('第 5 关是七巧板的长方形', !!it5 && it5.lv.name === '长方形', it5 && it5.lv.name);
const rAlt = mk(it5).judge(altRect(), { tryRotate: false });
check('另一种分割仍然通过（altTiling 开）', rAlt.ok === true, rAlt.code + ' homeMax=' + (rAlt.homeMax || 0).toFixed(2));
/* 反向对照：把开关关掉它就不该过 —— 证明 S 里「按板数关掉」确实只是收掉了这条通路，
 * 而不是顺手把别的判据也收紧了。 */
const rAltOff = mk(it5, false).judge(altRect(), { tryRotate: false });
check('把 altTiling 关掉它就不过（说明这条通路真的在起作用）',
  rAltOff.ok === false, rAltOff.code);
check('七巧板第 5 关标准解两条通路都过',
  mk(it5).judge(polysOf(it5), { tryRotate: false }).ok === true &&
  mk(it5, false).judge(polysOf(it5), { tryRotate: false }).ok === true);

/* ================================================================
 * E. 结算图 = 玩家摆的那一副
 * ================================================================ */
section('E. 结算页成品图用玩家摆位，不是解库');
check('drawSolved 接受 pose 参数', /function drawSolved\(lv, cx, cy, maxSide, k, pose\)/.test(coreSrc));
check('drawSolved 优先读 pose，缺省才回落到 lv.solution',
  /var src = \(pose && pose\.length\) \? pose : lv\.solution;/.test(coreSrc));
check('调用点把 state.result.pose 传进去了',
  /drawSolved\(lv, bx, byc, W\.shapeMax,[\s\S]{0,80}state\.result && state\.result\.pose\)/.test(coreSrc));
check('win() 里给 result 拍了 pose 快照',
  /var poseSnap = state\.pieces\.map\(function \(pp\) \{[\s\S]{0,220}?angle: pp\.dAngle/.test(coreSrc));
/* 快照必须取「显示角度」dAngle，而不是动画中间态 p.rot */
check('快照取 dAngle / dFlipped（显示态，不是动画中间态）',
  /angle: pp\.dAngle, flipped: !!pp\.dFlipped/.test(coreSrc));

/* ---- 真跑一遍引擎：装 ctx、进结算页、把画出来的多边形点收集起来 ---- */
const rec = { paths: [] };
let cur = null;
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1,
    measureText: function (s) { return { width: String(s).length * 15 }; },
    createLinearGradient: function () { return grad; },
    createRadialGradient: function () { return grad; },
    createPattern: function () { return null; },
    fillText: function () {}, fill: function () {}, stroke: function () {}, arc: function () {},
    beginPath: function () { cur = []; rec.paths.push(cur); },
    moveTo: function (x, y) { if (cur) cur.push([x, y]); },
    lineTo: function (x, y) { if (cur) cur.push([x, y]); },
    fillRect: function () {}, strokeRect: function () {}, setLineDash: function () {},
    save: function () {}, restore: function () {}, closePath: function () {},
    arcTo: function () {}, bezierCurveTo: function () {}, quadraticCurveTo: function () {},
    rect: function () {}, translate: function () {}, rotate: function () {},
    scale: function () {}, clip: function () {}, setTransform: function () {},
    clearRect: function () {}, ellipse: function () {}, drawImage: function () {}
  };
  return new Proxy(base, {
    get: function (t, k) { return k in t ? t[k] : function () {}; },
    set: function (t, k, v) { t[k] = v; return true; }
  });
}
let pendingFrame = null, clock = 0;
global.requestAnimationFrame = function (cb) { pendingFrame = cb; return 1; };
function step(ms) { clock += ms; const cb = pendingFrame; pendingFrame = null; if (cb) cb(clock); }

const CORE = require(path.join(ROOT, 'js/core.js'));
const store = {};
const env = {
  ctx: makeCtx(), tutorial: false,
  size: function () { return { w: 375, h: 812 }; },
  dpr: function () { return 3; },
  safeInsets: function () { return { top: 20, bottom: 0 }; },
  bindInput: function (fn) { env._in = fn; },
  storage: { get: function (k) { return k in store ? store[k] : null; }, set: function (k, v) { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, duck() {}, setVisible() {}, setScene() {}, play() {} },
  vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {}
};
const game = CORE(env);
game.init();
const S = game.state, D = game._debug, W = CFG.WIN, DW = CFG.DESIGN.w;
for (let i = 0; i < 3; i++) step(16);
D.useSet('tangram4'); step(16);
D.setupLevel(5); step(16);
const lv6 = D.LEVELS[5];
const DS4 = SETS.tangram4.dataset;
const LOC4 = {};
Object.keys(DS4.pieces).forEach(function (id) {
  LOC4[id] = G.makeLocal(DS4.pieces[id].base).map(function (v) {
    return [v[0] * DS4.unitScale, v[1] * DS4.unitScale];
  });
});
function place(pose) {
  pose.forEach(function (st) {
    const p = S.pieces.filter(function (x) { return x.id === st.id; })[0];
    if (!p) return;
    p.onBoard = true; p.x = st.x; p.y = st.y;
    p.angle = st.angle; p.dAngle = st.angle;
    p.flipped = !!st.flipped; p.dFlipped = !!st.flipped;
    p.rot = 0; p.flip = 0;
  });
  S.dirty = true;
}
/* 结算页里图案框的位置（W.shapeY 就是框心，resT≥panelFade 时 dy=0） */
const BX = DW / 2, BY = W.shapeY, BOX = W.shapeBox;
function shapePaths() {
  rec.paths.length = 0;
  S.page = 'play'; S.fade = 1; S.overlay = 'result';
  S.resT = 2000; S.starShown = 3; S.dirty = true;
  step(16);
  /* 只留框内 3~8 个点的闭合多边形 —— 框本身是 5 点路径但会顶满整框，靠范围滤掉 */
  return rec.paths.filter(function (p) {
    if (!p.length || p.length > 8) return false;
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    p.forEach(function (q) {
      if (q[0] < minX) minX = q[0]; if (q[0] > maxX) maxX = q[0];
      if (q[1] < minY) minY = q[1]; if (q[1] > maxY) maxY = q[1];
    });
    return maxX - minX < BOX - 8 && maxY - minY < BOX - 8 &&
      minX > BX - BOX / 2 - 6 && maxX < BX + BOX / 2 + 6 &&
      minY > BY - BOX / 2 - 6 && maxY < BY + BOX / 2 + 6;
  });
}
/* 复刻 drawSolved 的归一化，推出「这里应该画成什么样」 */
function expectShape(pose) {
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  const out = [];
  pose.forEach(function (st) {
    if (!LOC4[st.id]) return;
    const wp = G.toWorld(LOC4[st.id], st);
    out.push(wp);
    wp.forEach(function (q) {
      if (q[0] < minX) minX = q[0]; if (q[0] > maxX) maxX = q[0];
      if (q[1] < minY) minY = q[1]; if (q[1] > maxY) maxY = q[1];
    });
  });
  const bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
  const s = W.shapeMax / Math.max(bw, bh);
  const ox = BX - bw * s / 2 - minX * s, oy = BY - bh * s / 2 - minY * s;
  return out.map(function (wp) {
    return wp.map(function (q) { return [ox + q[0] * s, oy + q[1] * s]; });
  });
}
/* 期望点里有多少能被画出来的点覆盖（0.6px 内算命中） */
function cover(exp, drawn) {
  let hit = 0, tot = 0;
  exp.forEach(function (pl) {
    pl.forEach(function (q) {
      tot++;
      if (drawn.some(function (dp) {
        return dp.some(function (d) {
          return Math.abs(d[0] - q[0]) < 0.6 && Math.abs(d[1] - q[1]) < 0.6;
        });
      })) hit++;
    });
  });
  return { hit: hit, tot: tot, pct: tot ? hit / tot : 0 };
}

/* E-1 标准解：快照 == 当场摆位，图 == 解（此时两者本来就该一样） */
place(lv6.solution);
D.win();
const snapA = S.result.pose;
check('win() 之后 result.pose 存在且四块齐全',
  Array.isArray(snapA) && snapA.length === S.pieces.length, (snapA || []).length + ' 块');
const sameA = snapA.every(function (st) {
  const p = S.pieces.filter(function (x) { return x.id === st.id; })[0];
  return p && Math.abs(p.x - st.x) < 1e-6 && Math.abs(p.y - st.y) < 1e-6 &&
    p.dAngle === st.angle && !!p.dFlipped === !!st.flipped;
});
check('快照逐块等于当下摆位（x / y / dAngle / dFlipped）', sameA);
const drawnSol = shapePaths();
const covSol = cover(expectShape(snapA), drawnSol);
check('标准解这一帧：画出来的就是快照推出的形状',
  drawnSol.length >= 4 && covSol.pct >= 0.99,
  drawnSol.length + ' 条路径，点覆盖 ' + covSol.hit + '/' + covSol.tot);

/* E-2 玩家自己摆的（每块都换位置/换角度）：图必须跟着变 */
const custom = lv6.solution.map(function (st) {
  const dx = st.id === 'A' ? 60 : st.id === 'B' ? -40 : st.id === 'C' ? 25 : 0;
  const dy = st.id === 'C' ? 50 : st.id === 'D' ? -30 : 0;
  return { id: st.id, x: st.x + dx, y: st.y + dy, angle: (st.angle + 90) % 360, flipped: !!st.flipped };
});
place(custom);
D.win();
const snapB = S.result.pose;
const drawnCustom = shapePaths();
const covCustom = cover(expectShape(snapB), drawnCustom);
const covAsSol = cover(expectShape(lv6.solution), drawnCustom);
check('自定义摆位这一帧：画出来的确实是自定义形状',
  covCustom.pct >= 0.99, '点覆盖 ' + covCustom.hit + '/' + covCustom.tot);
check('同一帧完全不是官方解的形状（用户抱怨的那件事）',
  covAsSol.pct < 0.20, '官方解形状点覆盖只有 ' + covAsSol.hit + '/' + covAsSol.tot);
check('两帧的路径点集不一样（图真的变了）',
  JSON.stringify(drawnSol) !== JSON.stringify(drawnCustom));

/* E-3 win 之后再乱挪，结算图不跟着漂（快照是死的） */
const before = JSON.stringify(S.result.pose);
S.pieces.forEach(function (p, i) {
  p.x = 200 + i * 30; p.y = 900; p.dAngle = 0; p.angle = 0;
});
S.dirty = true;
const drawnAfter = shapePaths();
check('通关后乱挪板件，result.pose 不变', JSON.stringify(S.result.pose) === before);
check('结算图仍是快照那副，不跟当前摆位跑',
  cover(expectShape(S.result.pose), drawnAfter).pct >= 0.99,
  '快照覆盖 ' + cover(expectShape(S.result.pose), drawnAfter).hit);

/* ================================================================
 * F. 三端一致
 * ================================================================ */
section('F. 三端同步');
let syncMsg = '';
try {
  syncMsg = require('child_process').execFileSync(process.execPath,
    [path.join(ROOT, 'tools/sync.js'), '--check'], { encoding: 'utf8' });
} catch (e) {
  syncMsg = String((e.stdout || '') + (e.stderr || ''));
}
check('preview / miniprogram 与源码语义一致', !/不一致|DIFF|mismatch/i.test(syncMsg),
  syncMsg.trim().split('\n').slice(-1)[0]);

/* ================================================================ */
console.log('\n' + (fail ? '!! 未通过 ' + fail + ' 项' : '✓ 全部通过'));
console.log('通过 ' + (total - fail) + ' 项，失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
