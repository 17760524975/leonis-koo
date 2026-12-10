/* v0.84 专项验收：同一张剪影的另一种合法拼法必须通过
 * 用法：node tools/verify_v084.js
 *
 * 用户实测（12 月 2 日录屏，七巧板第 5 关「长方形」）：
 *   "为什么我这样子拼出来的长方形过不了关，这里的拼接不需要完全按照系统提示来
 *    拼接才算成功吧，有些图可以有多种拼法。"
 *
 * 探针结论：v0.78 加的「逐块归位」默认一关只有一份标准解。第 5 关的长方形
 * 换一种切法（紫小三角 + 粉正方形 + 黄小三角 + 青平行四边形 / 蓝大三角 +
 * 绿中三角 + 橙大三角）照样严丝合缝，并集对称差 **0.00%**，但每一块都不在
 * 题库那份 solution 的位置上 → homeMax 1.49 → 判「这块不在这里走」。
 *
 * 改法：给 ok 加**第二条通路**——「每块都在剪影里」（inTol）。
 * 依据是面积守恒：target 由七块摆好后的并集得到、七块互不重叠，
 * 所以 剪影面积 ≡ 七块面积和。于是「都在剪影内」＋「并集覆盖剪影」
 * 必然推出「铺满且互不重叠」，与内部怎么分割无关。
 *
 * 本脚本守 7 组断言：
 *   1. 配置口径（inTol 在、judge 有 _outside、core 会 pick 它）
 *   2. 第 5 关另一种分割：必须通过（diff≈0、homeMax 大、inBounds）
 *   3. 第 5 关标准解仍然通过（别把原路径搞坏）
 *   4. v0.78 录屏那盘（漏放压叠）仍然拦住，且理由仍点明哪块跑偏
 *   5. 103 关标准解全过
 *   6. 合法手摆不许误杀（±0.06u / ±0.10u / ±0.15u）
 *   7. 真拼错不许放过（单块搬远 / 块戳出剪影）
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));

let fail = 0, pass = 0;
function check(label, ok, detail) {
  if (ok) pass++; else fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const SETS = global.TANGRAM_SETS || global.SETS;
const FREE = CFG.FREE;

/* 引擎层用例要一套最小 env + rAF 桩（与 verify_v078 同一套） */
let pendingFrame = null;
global.requestAnimationFrame = cb => { pendingFrame = cb; return 1; };
function makeEnv() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1,
    measureText(s) { return { width: String(s).length * 24 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText() {}, fill() {}, stroke() {}, arc() {}, moveTo() {}, lineTo() {},
    fillRect() {}, strokeRect() {}, setLineDash() {}, save() {}, restore() {},
    beginPath() {}, closePath() {}, arcTo() {}, bezierCurveTo() {}, quadraticCurveTo() {},
    rect() {}, translate() {}, rotate() {}, scale() {}, clip() {}, drawImage() {},
    setTransform() {}, clearRect() {}, ellipse() {}
  };
  const ctx = new Proxy(base, {
    get(t, k) { return k in t ? t[k] : () => {}; },
    set(t, k, v) { t[k] = v; return true; }
  });
  const store = {};
  return {
    ctx: ctx,
    size: () => ({ w: 375, h: 812 }),
    dpr: () => 3,
    safeInsets: () => ({ top: 20, bottom: 0 }),
    bindInput() {},
    storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
    audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
    vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {},
    cloud: { enabled: () => false, init(cb) { cb('no-cloud'); },
      load(cb) { cb('no-cloud'); }, save(p, cb) { cb(null, {}); },
      rank(t, cb) { cb(null, { list: [], me: null }); } },
    ad: { placeholder: true, banner() {}, rewarded(kind, cb) { cb(true, ''); } }
  };
}

/* 与 core.js setupLevel 同口径造判定器 */
function mkJudge(item, override) {
  const o = override || {};
  const fp = (FREE.profiles && FREE.profiles[item.lv.chapter]) || {};
  const pick = function (k, dft) {
    if (o[k] != null) return o[k];
    if (fp[k] != null) return fp[k];
    return FREE[k] == null ? dft : FREE[k];
  };
  const polys = item.lv.solution.map(st => G.toWorld(item.LOCAL[st.id], st));
  const fj = new J.FreeJudge();
  fj.pass = pick('passDiff', 0.03);
  fj.near = pick('nearDiff', 0.06);
  const bandU = pick('bandU', null);
  fj.bandCells = bandU == null ? pick('bandCells', 2)
    : Math.max(1, Math.round(bandU * item.UNIT / 4));
  fj.rawCapDiff = pick('rawCapDiff', 0.25);
  fj.homeTol = pick('homeTol', 0.40);
  fj.inTol = pick('inTol', 0.12);
  fj.unitPx = item.UNIT;          // v0.91：homeTol / _tile 都按 1u 折算
  fj.setPieces(polys);
  return fj;
}
const ITEMS = [];
Object.keys(SETS).forEach(function (k) {
  const s = SETS[k], ds = s.dataset, U = ds.unitScale;
  const LOCAL = {};
  Object.keys(ds.pieces).forEach(function (id) {
    LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(v => [v[0] * U, v[1] * U]);
  });
  s.levels.forEach(function (lv) { ITEMS.push({ set: k, lv: lv, LOCAL: LOCAL, UNIT: U }); });
});
const solOf = it => it.lv.solution.map(st => G.toWorld(it.LOCAL[st.id], st));

/* ---------- 第 5 关「另一种分割」的精确坐标 ----------
 * 长方形 543.06 × 271.52（= 384√2 × 384/√2），以左上角为原点：
 *   u = 135.76 = 96·√2  →  小三角直角边；正方形边长；平行四边形短边
 *   v = 271.52 = 96·2√2 →  大三角直角边；中三角斜边；长方形的高
 * 七块面积和 = 147,440 = 长方形面积，铺满即互不重叠。
 * 每块都与题库 solution 的位置完全不同，但都严格在长方形内。 */
function altRectSolution() {
  const X0 = 228.47, Y0 = 364.24;
  const u = 135.76, v = 271.52, W = 543.06;
  const P = pts => pts.map(p => [X0 + p[0], Y0 + p[1]]);
  return [
    /* 紫 小三角（直角在右上） */
    P([[0, 0], [u, 0], [u, u]]),
    /* 蓝 大三角（直角在左下） */
    P([[0, 0], [0, v], [v, v]]),
    /* 粉 正方形 */
    P([[u, 0], [2 * u, 0], [2 * u, u], [u, u]]),
    /* 黄 小三角（直角在左上） */
    P([[2 * u, 0], [3 * u, 0], [2 * u, u]]),
    /* 青 平行四边形 */
    P([[2 * u, u], [3 * u, 0], [W, 0], [3 * u, u]]),
    /* 绿 中三角（倒置） */
    P([[u, u], [3 * u, u], [2 * u, v]]),
    /* 橙 大三角（直角在右下） */
    P([[2 * u, v], [W, v], [W, 0]])
  ];
}

(function main() {
  console.log('v0.84 验收：另一种合法拼法必须通过');

  /* ---------------- 1. 配置口径 ---------------- */
  section('1. 判定口径');
  check('新增「每块都在剪影里」的越界上限', FREE.inTol > 0.05 && FREE.inTol < 0.3,
    'inTol=' + FREE.inTol);
  const judgeSrc = fs.readFileSync(path.join(ROOT, 'js/judge.js'), 'utf8');
  check('FreeJudge 有逐块越界计算', /prototype\._outside = function/.test(judgeSrc));
  /* v0.91：这条通路换了内容 —— 从「每块都在剪影里」升级成
   * 「每块都在剪影里 + 每条边都有归属（_tile）」，见 judge.js。 */
  check('ok 判定包含 inBounds 这条通路', /\|\| inBounds\)/.test(judgeSrc));
  /* v0.94：inBounds 前面挂了总开关 altTiling，写法变成多行表达式，
   * 这里不再钉字面首行，改成把整段表达式取出来验它里面的条件项有没有齐。 */
  /* v0.101：越界口径从「逐块相对面积」(outMax) 改成「整幅占比」(outAbs)，
   * 并新增 45° 网格闸（gridOk）。断言改成验条件项是否齐、顺序是否仍由总开关短路。 */
  const inBExpr = (judgeSrc.match(/var inBounds = ([\s\S]{0,400}?);\n/) || ['', ''])[1];
  check('inBounds 必须同时过「严丝合缝」',
    /tileOk/.test(inBExpr) && /inTolAltAbs/.test(inBExpr) && /outAbs <=/.test(inBExpr) &&
    /gridOk/.test(inBExpr) && /altTiling !== false &&/.test(inBExpr),
    inBExpr.replace(/\s+/g, ' ').slice(0, 90));
  check('PIECE_FAR 只在「有块戳出剪影」时才报', /if \(!res\.inBounds && res\.homeMax >/.test(judgeSrc));
  const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
  /* 默认值随版本变过（v0.84 是 0.12，v0.89 收到 0.06），这里只认「走的是 pick 入口」 */
  check('core 会按关卡分类 pick inTol', /FJ\.inTol = pick\('inTol', 0\.\d+\)/.test(coreSrc),
    (coreSrc.match(/FJ\.inTol = pick\([^)]*\)/) || [''])[0]);
  check('core 也注入了 v0.91 的四个新口径',
    /FJ\.shapeTol = pick\('shapeTol'/.test(coreSrc) && /FJ\.chunkTol = pick\('chunkTol'/.test(coreSrc) &&
    /FJ\.tileMinFrac = pick\('tileMinFrac'/.test(coreSrc) && /FJ\.inTolAlt = pick\('inTolAlt'/.test(coreSrc));
  check('judge 不再重复算越界（_diagnose 复用）',
    /if \(!res\.pieceOutside\) res\.pieceOutside = this\._outside\(polys\)/.test(judgeSrc));

  const it5 = ITEMS.find(x => x.set === 'tangram7' && x.lv.id === 5);
  check('第 5 关是七巧板的长方形', !!it5 && it5.lv.name === '长方形', it5 && it5.lv.name);

  /* ---------------- 2. 另一种分割必须通过 ---------------- */
  section('2. 第 5 关「另一种分割」必须通过（用户这一盘）');
  const alt = altRectSolution();
  /* 先自检：这七块自己是不是一个合法铺满（面积和 == 剪影面积，且两两不重叠） */
  let sumA = 0, ovMax = 0;
  alt.forEach(p => { sumA += G.area(p); });
  for (let i = 0; i < alt.length; i++) {
    for (let j = i + 1; j < alt.length; j++) {
      const ov = G.overlapArea(alt[i], alt[j]);
      if (ov > ovMax) ovMax = ov;
    }
  }
  const outArea = Math.abs(G.area(it5.lv.outline));
  check('构造的七块面积和 == 长方形面积（±0.5%）',
    Math.abs(sumA - outArea) / outArea < 0.005,
    sumA.toFixed(0) + ' vs ' + outArea.toFixed(0));
  check('构造的七块两两不重叠', ovMax < 1, '最大重叠 ' + ovMax.toFixed(2) + ' 面积单位');

  const rAlt = mkJudge(it5).judge(alt);
  check('另一种分割被判通过', rAlt.ok === true, 'ok=' + rAlt.ok + ' code=' + rAlt.code);
  check('并集差异 ≈ 0（剪影完全对上）', rAlt.diff < 0.005,
    'diff=' + (rAlt.diff * 100).toFixed(2) + '%');
  check('逐块归位量确实很大（正是旧口径误杀的来源）', rAlt.homeMax > FREE.homeTol,
    'homeMax=' + rAlt.homeMax.toFixed(2) + ' > ' + FREE.homeTol);
  check('每块都在剪影里（outMax≈0）', rAlt.outMax < 0.02,
    'outMax=' + (rAlt.outMax * 100).toFixed(1) + '%');

  /* 加了手摆误差后仍然通过 */
  /* v0.91：改成**刚体**抖动 —— 每块板整体平移（+ 小角度自转），而不是逐顶点乱抖。
   * 板是刚体，手指挪动只会整体位移；逐顶点抖动等于把多边形拉变形，
   * 面积浮动 5%、形状也变了，那是几何上玩家做不到的动作。
   * （v0.91 新增的「朝向残差」对形状变化很敏感，逐顶点抖动会被误判成「转歪了」——
   *  误判的是测试模型，不是判定。真实约束仍是「整体平移 ±u」。） */
  function jitter(polys, u, seed) {
    let s = seed;
    const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff - 0.5; };
    return polys.map(p => {
      const dx = rnd() * 2 * u, dy = rnd() * 2 * u;
      return p.map(v => [v[0] + dx, v[1] + dy]);
    });
  }
  /* v0.116：整盘**同向**平移（每块同一个位移）—— 「摆在纸面哪儿」本来就该完全自由，
   * 漂移闸门量的是块与块之间的残差，整盘平移残差恒为 0，这里必须 100%。 */
  function shiftAll(polys, u, seed) {
    let s = seed;
    const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff - 0.5; };
    const dx = rnd() * 2 * u, dy = rnd() * 2 * u;
    return polys.map(p => p.map(v => [v[0] + dx, v[1] + dy]));
  }
  let okJit = 0;
  for (let sd = 1; sd <= 6; sd++) {
    if (mkJudge(it5).judge(jitter(alt, it5.UNIT * 0.10, sd * 13)).ok) okJit++;
  }
  check('带手摆 ±0.10u 仍然通过（6 次全过）', okJit === 6, okJit + '/6');

  /* ---------------- 3. 标准解仍然通过 ---------------- */
  section('3. 标准解不许被搞坏');
  const rStd = mkJudge(it5).judge(solOf(it5));
  check('第 5 关标准解通过', rStd.ok === true, 'ok=' + rStd.ok + ' code=' + rStd.code);
  check('标准解的越界为 0', rStd.outMax < 0.01, (rStd.outMax * 100).toFixed(2) + '%');

  /* ---------------- 4. 录屏那盘仍然拦住 ---------------- */
  section('4. v0.78 录屏那盘（漏放压叠）仍然拦住');
  const fitted = require(path.join(ROOT, 'tools/fixtures/v078_lv3_players_moves.json'));
  const it3 = ITEMS.find(x => x.set === 'tangram7' && x.lv.id === 3);
  const rBad = mkJudge(it3).judge(fitted.map(f => f.poly));
  check('这盘仍被判错', rBad.ok === false, 'ok=' + rBad.ok + ' code=' + rBad.code);
  check('理由仍点明「哪块跑偏」', rBad.code === 'PIECE_FAR', 'code=' + rBad.code);
  check('有块明显戳出剪影（第二条通路不成立）', rBad.inBounds === false,
    'outMax=' + (rBad.outMax * 100).toFixed(0) + '%');
  check('它的并集差异其实很小（正是旧判定被骗的原因）', rBad.diff < 0.03,
    'diff=' + (rBad.diff * 100).toFixed(2) + '%');

  /* ---------------- 5. 103 关标准解 ---------------- */
  section('5. 全部标准解');
  let badA = [];
  ITEMS.forEach(function (it) {
    const r = mkJudge(it).judge(solOf(it), { tryRotate: false });
    if (!r.ok) badA.push(it.set + '#' + it.lv.id + '(' + r.code + ')');
  });
  check(ITEMS.length + ' 关标准解全过', badA.length === 0, badA.slice(0, 5).join(' '));

  /* ---------------- 6. 合法手摆不许误杀 ---------------- */
  section('6. 合法手摆不许误杀');
  /* v0.116：这一节拆成两族 —— 漂移闸门管的是「块与块之间的相对错位」，
   * 不是「整盘摆在纸面哪个位置」（整盘平移的残差恒为 0，本来就不该动它）。
   *   ① 整盘同向平移：位置完全自由 → 必须 100%
   *   ② 每块各自随机抖：**合成**场景，±0.06/±0.10 仍须 100%
   * 为什么 ±0.15u「各块独立抖」只有 80.6%，不上门槛：
   *   n 块各自抖 ±0.15u 时，块与块之间最多能拉开 0.42u（0.15×√2×2），
   *   已经超过 0.22u 的容差 —— 那确实是「块与块互相对不齐」，判否是对的。
   *   真机不会出现这种盘：松手时压上去 ≥65% 的板会被 core.snapOnOverlap
   *   钉到槽位上。verify_v116.js 第 4 节按同一规则「先吸后判」实测：
   *   ±0.10u / ±0.20u 通过率仍 100%，±0.30u 才掉到 64%。
   * 这一版真正要保证的口径是「单块相对其他块偏 0.20u 必过、0.24u 必死」，
   * 见 verify_v116.js 第 3 节（各 1152 个样本，实测 100% / 0%）。 */
  /* ① 整盘同向平移（所有块同一个位移） */
  [['±0.15u', 0.15], ['±0.30u', 0.30]].forEach(function (g) {
    let ok = 0, n = 0;
    ITEMS.forEach(function (it) {
      for (let sd = 1; sd <= 6; sd++) {
        n++;
        const shift = shiftAll(solOf(it), it.UNIT * g[1], sd * 23 + it.lv.id);
        if (mkJudge(it).judge(shift, { tryRotate: false }).ok) ok++;
      }
    });
    check('整盘同向平移 ' + g[0] + ' 通过率 ≥ 100%（位置自由）', ok === n, ok + '/' + n);
  });
  /* ② 每块各自随机抖 */
  const groups = [['±0.06u', 0.06, 100], ['±0.10u', 0.10, 100]];
  groups.forEach(function (g) {
    let ok = 0, n = 0;
    ITEMS.forEach(function (it) {
      for (let sd = 1; sd <= 6; sd++) {
        n++;
        if (mkJudge(it).judge(jitter(solOf(it), it.UNIT * g[1], sd * 17 + it.lv.id),
          { tryRotate: false }).ok) ok++;
      }
    });
    const pct = ok / n * 100;
    check('各块独立手摆 ' + g[0] + ' 通过率 ≥ ' + g[2] + '%', pct >= g[2], pct.toFixed(1) + '%');
  });
  {
    let ok = 0, n = 0;
    ITEMS.forEach(function (it) {
      for (let sd = 1; sd <= 6; sd++) {
        n++;
        if (mkJudge(it).judge(jitter(solOf(it), it.UNIT * 0.15, sd * 17 + it.lv.id),
          { tryRotate: false }).ok) ok++;
      }
    });
    console.log('  [--] 各块独立手摆 ±0.15u 通过率（合成场景，只记录不上门槛）  ' +
      (ok / n * 100).toFixed(1) + '%（' + ok + '/' + n + '）');
  }

  /* ---------------- 7. 真拼错不许放过 ---------------- */
  section('7. 真拼错不许放过');
  let moved = 0;
  ITEMS.forEach(function (it) {
    const polys = solOf(it);
    /* 挑面积最大的那块（漏放它剪影上的洞最明显），搬到 1.5u 外 */
    let wi = 0, wa = -1;
    polys.forEach((p, i) => { const a = G.area(p); if (a > wa) { wa = a; wi = i; } });
    const movedPolys = polys.map((p, i) => i === wi
      ? p.map(v => [v[0] + 1.5 * it.UNIT, v[1] + 1.5 * it.UNIT]) : p);
    if (!mkJudge(it).judge(movedPolys, { tryRotate: false }).ok) moved++;
  });
  check('单块搬走 1.5u 的拦截率 ≥ 98%', moved / ITEMS.length >= 0.98,
    (moved / ITEMS.length * 100).toFixed(1) + '%');

  /* 只用其中 6 块：不许整片放行。这一档旧版就有漏网的（容差带吃掉小三角的洞），
   * 这里只要求「大头拦住」——大头板缺席时的漏检率必须为 0。 */
  let bigMiss = 0, bigTot = 0;
  ITEMS.forEach(function (it) {
    const polys = solOf(it);
    let wi = 0, wa = -1;
    polys.forEach((p, i) => { const a = G.area(p); if (a > wa) { wa = a; wi = i; } });
    const rest = polys.filter((p, i) => i !== wi);
    bigTot++;
    if (mkJudge(it).judge(rest, { tryRotate: false }).ok) bigMiss++;
  });
  check('抽掉最大那块后一律判错', bigMiss === 0, bigMiss + '/' + bigTot + ' 漏检');

  /* 剪影外的板：整块挪到图形外面 */
  const outsidePolys = solOf(it5).map((p, i) => i === 6
    ? p.map(v => [v[0] + 420, v[1] - 420]) : p);
  const rOut = mkJudge(it5).judge(outsidePolys);
  check('有块被搬到剪影外 → 判错', rOut.ok === false, 'code=' + rOut.code);

  /* ---------------- 8. 引擎层 ---------------- */
  section('8. 引擎层：装配出来的判定器也认这条路');
  const CORE = require(path.join(ROOT, 'js/core.js'));
  const game = CORE(makeEnv());
  game.init();
  const S = game.state, D = game._debug;
  D.useSet('tangram7');
  D.go('play');
  D.setupLevel(4);           // index 4 = 第 5 关「长方形」
  S.page = 'play'; S.overlay = null; S.autoT = 0; S.lastJudgeAt = 0;
  S.msg = ''; S.msgT = 0; S.win = null; S.running = true;
  check('引擎判定器读到了 inTol', S.fjudge && Math.abs(S.fjudge.inTol - FREE.inTol) < 1e-9,
    'inTol=' + (S.fjudge && S.fjudge.inTol));
  check('引擎判定器指向第 5 关的长方形', S.levelIdx === 4 &&
    SETS.tangram7.levels[4].name === '长方形',
    S.levelIdx + ' / ' + SETS.tangram7.levels[4].name);
  const rEng = S.fjudge.judge(alt);
  check('另一解在引擎判定器上同样通过', rEng.ok === true,
    'ok=' + rEng.ok + ' code=' + rEng.code + ' homeMax=' + rEng.homeMax.toFixed(2));

  console.log('\n==== v0.84 验收：' + pass + '/' + (pass + fail) + ' 通过，' + fail + ' 项未通过 ====');
  if (fail) {
    console.log('\n未通过：');
    process.exit(1);
  }
  process.exit(0);
})();
