/* v0.74 专项验收：白纸自由拼「拼对了必须判过」
 * 用法：node tools/verify_v074.js
 *
 * 用户实测（第 52/55/57 关截图 + 录屏）："有一部分关卡明明已经拼出题目图案了，
 * 但是程序判断不出来已经通关，这个问题非常致命。"
 *
 * 探针结论（两条，缺一条都会复发）：
 *   A. **判定量太严**：旧口径是裸对称差 ≤4%，等于要求每块手摆误差 ≤0.1u
 *      （≈屏幕 3.5px）。把用户截图逐块量出来，误差 0.1~0.15u —— 几何上完全正确，
 *      却稳定判不过。现改为「带容差带的对称差」：细缝忽略，形状错才判错。
 *   B. **按钮旋转/翻转之后不重新判定**：↺ / ↻ / 翻转 三条路径只改角度，
 *      既不 snapPiece 也不排期判定。玩家用按钮收尾时，最后一次判定还是"不对"，
 *      之后永远不再判 —— 一声不吭卡死。双击翻转同样漏了。
 *
 * 本脚本守 6 组断言：
 *   1. 配置口径（容差带 / 阈值 / 裸差上限都在）
 *   2. 标准解必须过；带 0.12u 手摆误差也必须过（三关：52 马 / 55 鸡 / 57 猪）
 *   3. 真拼错必须拦（单块平移 1u）
 *   4. 按钮旋转 → 动画结束要吸附 + 排期判定 → 最终通关
 *   5. 按钮翻转 → 同上（55 关的平行四边形必须翻面）
 *   6. 双击翻转 → 也要排期判定
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const rec = { texts: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1,
    measureText(s) { return { width: String(s).length * 24 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y }); },
    fill() {}, stroke() {}, arc() {}, moveTo() {}, lineTo() {}, fillRect() {}, strokeRect() {},
    setLineDash() {}, save() {}, restore() {}, beginPath() {}, closePath() {}, arcTo() {},
    bezierCurveTo() {}, quadraticCurveTo() {}, rect() {}, translate() {},
    rotate() {}, scale() {}, clip() {}, drawImage() {}, setTransform() {},
    clearRect() {}, ellipse() {}
  };
  return new Proxy(base, { get(t, k) { return k in t ? t[k] : () => {}; }, set(t, k, v) { t[k] = v; return true; } });
}
let pendingFrame = null;
global.requestAnimationFrame = cb => { pendingFrame = cb; return 1; };
let clock = 0;
function step(ms) {
  clock += ms;
  const cb = pendingFrame; pendingFrame = null;
  if (cb) cb(clock);
}
function frames(n, ms) { for (let i = 0; i < n; i++) step(ms || 16); }

require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));

let fail = 0, pass = 0;
function check(label, ok, detail) {
  if (ok) pass++; else fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const store = {};
const env = {
  ctx: makeCtx(),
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

/* 一块摆到标准解位姿 */
function putSolved(S, lv, id, dAng) {
  const st = lv.solution.filter(x => x.id === id)[0];
  const p = S.pieces.filter(x => x.id === id)[0];
  if (!st || !p) return null;
  p.onBoard = true;
  p.x = st.x; p.y = st.y;
  p.angle = (st.angle || 0) + (dAng || 0);
  p.dAngle = p.angle;
  p.flipped = !!st.flipped;
  p.dFlipped = p.flipped;
  return { p, st };
}
function rnd(seed) { const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

(async function main() {
  console.log('v0.74 验收：白纸自由拼「拼对了必须判过」');
  const game = CORE(env);
  game.init();
  frames(2);
  const S = game.state, D = game._debug;
  const F = CFG.FREE;

  /* 默认数据集是四巧板（36 关），本脚本要测七巧板的 52/55/57 关 */
  D.useSet('tangram7');
  D.go('play');
  /* 上一组结算后 canvas 上会留一层 result 面板，挡指针事件；每组开新关都清一次 */
  function fresh(idx) {
    D.setupLevel(idx);
    S.page = 'play';
    S.overlay = null;
    S.autoT = 0;
    S.lastTap = null;
    S.selId = null;
    S.msg = ''; S.msgT = 0;
    S.lastJudgeAt = 0;
    frames(2, 16);
  }

  /* ---------------- 1. 配置口径 ---------------- */
  section('1. 判定口径（容差带必须存在）');
  check('判定阈值是"带容差带"的口径（2%~8%）', F.passDiff >= 0.02 && F.passDiff <= 0.08, 'passDiff=' + F.passDiff);
  check('容差带半径 ≥ 1 格（1 格 = 4 世界单位）', F.bandCells >= 1, 'bandCells=' + F.bandCells + '（' + (F.bandCells * 4) + ' 世界单位）');
  check('裸对称差上限兜底存在（形状整体错时不许放过）',
    F.rawCapDiff > 0.1 && F.rawCapDiff < 0.6, 'rawCapDiff=' + F.rawCapDiff);

  /* ---------------- 2. 拼对了必须过 ---------------- */
  section('2. 拼对了必须判过（含 0.12u 手摆误差）');
  [52, 55, 57].forEach(function (id) {
    const idx = id - 1;
    D.setupLevel(idx);
    const lv = D.LEVELS[idx];
    const ids = lv.solution.map(s => s.id);
    ids.forEach((pid, i) => {
      const r = putSolved(S, lv, pid);
      if (!r) return;
      r.p.x += (rnd(id * 13 + i * 3 + 1) * 2 - 1) * 0.12 * 96;
      r.p.y += (rnd(id * 13 + i * 3 + 2) * 2 - 1) * 0.12 * 96;
      /* v0.136 补：v0.131~134 把单块漂移闸门收到 0.12u（0.14u 起判死，见 verify_v133），
       * 而「每块各自 ±0.12u 抖动」的合成位移可到 0.17u —— 旧用例直接把这些板交给判定，
       * 绕过了真机「松手→snapOnOverlap 钉回槽位」这一步，在 v0.131 之后本来就不再匹配
       * 真实链路（HEAD v0.135 上它已经失败，不是本轮判定改动造成）。
       * 按配置注释里量过的真实链路补上吸附：抖 ±0.12u → 松手吸附 → 判。 */
      D.snapOnOverlap(r.p);
    });
    S.lastJudgeAt = 0; S.msg = ''; S.msgT = 0;
    D.autoJudge();
    check('第 ' + id + ' 关（' + (lv.name || '') + '）带手摆误差仍判通过',
      S.fres && S.fres.ok === true,
      'ok=' + (S.fres && S.fres.ok) + ' diff=' + (S.fres ? (S.fres.diff * 100).toFixed(2) : '-') + '%');
    check('第 ' + id + ' 关判过后直接结算', !!S.win, S.win ? 'win' : 'no-win');
  });

  /* ---------------- 3. 拼错了必须拦 ---------------- */
  section('3. 真拼错了必须拦住');
  (function () {
    const idx = 51;                       // 第 52 关
    D.setupLevel(idx);
    const lv = D.LEVELS[idx];
    const ids = lv.solution.map(s => s.id);
    ids.forEach(pid => putSolved(S, lv, pid));
    /* 把最小的那块平移 1u（96 世界单位）—— 视觉上就是一个明显缺口 */
    const small = ids.filter(id => id === 'T4' || id === 'T5')[0] || ids[0];
    const p = S.pieces.filter(x => x.id === small)[0];
    p.x += 96;
    S.lastJudgeAt = 0; S.msg = ''; S.msgT = 0;
    D.autoJudge();
    check('单块平移 1u → 不判通过', S.fres && S.fres.ok === false,
      'ok=' + (S.fres && S.fres.ok) + ' diff=' + (S.fres ? (S.fres.diff * 100).toFixed(2) : '-') + '%');
    check('不通过时给出文字理由', !!S.msg, JSON.stringify(S.msg));
    check('不通过时不结算', !S.win, S.win ? 'win!' : 'no-win');
  })();

  /* ---------------- 4. 按钮旋转 → 吸附 + 重新判定 ---------------- */
  section('4. 用 ↻ 按钮收尾：旋转结束要重新判定（旧版在这里卡死）');
  (function () {
    const idx = 51;
    fresh(idx);
    const lv = D.LEVELS[idx];
    const ids = lv.solution.map(s => s.id);
    /* 把最大那块（T1，大三角）整体转错 90°，其余全部到位 */
    const target = ids[0];
    ids.forEach(pid => putSolved(S, lv, pid, pid === target ? -90 : 0));
    S.lastJudgeAt = 0; S.msg = ''; S.msgT = 0;
    D.autoJudge();
    check('有一块转错 90° → 先判不过', S.fres && S.fres.ok === false, S.fres && S.fres.code);
    check('此时还没结算', !S.win, S.win ? 'win!' : 'no-win');

    /* 选中这块，连按两次 ↻ 转回来 —— 这正是玩家会做的动作 */
    S.selId = target;
    S.autoT = 0;
    D.fireBtn('rot_cw');
    check('按 ↻ 之后动画在跑', !!S.pieces.filter(x => x.id === target)[0].rot, 'rot anim');
    frames(14, 16);                        // 第一段动画走完
    D.fireBtn('rot_cw');                   // 再转 45°
    frames(14, 16);
    check('★ 旋转动画结束后排上了判定（state.autoT > 0）', S.autoT > 0, 'autoT=' + S.autoT);
    S.lastJudgeAt = 0;                     // 绕开 2.2s 冷却（无头跑不动真实时间）
    frames(60, 16);                        // 960ms 后判定落地
    check('★ 旋转到位后自动通关（不需要再拖一下）', !!S.win, S.win ? 'win' : 'no-win');
  })();

  /* ---------------- 5. 按钮翻转 → 也要排期判定 ---------------- */
  section('5. 用翻转按钮收尾：翻面结束也要重新判定');
  (function () {
    const idx = 54;
    fresh(idx);
    const lv = D.LEVELS[idx];
    const ids = lv.solution.map(s => s.id);
    /* 留一块偏 1u 的错位，保证这一局不会先被判过 */
    ids.forEach((pid, i) => {
      const r = putSolved(S, lv, pid);
      if (r && i === 0) r.p.x += 96;
    });
    const flipId = ids[1];
    S.selId = flipId;
    S.autoT = 0;
    D.fireBtn('flip');
    check('按翻转按钮后动画在跑', !!S.pieces.filter(x => x.id === flipId)[0].flip, 'flip anim');
    frames(24, 16);
    check('★ 翻面动画结束后排上了判定', S.autoT > 0, 'autoT=' + S.autoT);
    check('错位还在 → 不会被判过', (function () {
      S.lastJudgeAt = 0; frames(60, 16); return !S.win;
    })(), S.win ? 'win!' : 'no-win');
  })();

  /* ---------------- 6. 双击翻转也要排期 ---------------- */
  section('6. 双击板件翻转（另一条不经过按钮的路径）');
  (function () {
    const idx = 51;
    fresh(idx);
    const lv = D.LEVELS[idx];
    const ids = lv.solution.map(s => s.id);
    ids.forEach(pid => putSolved(S, lv, pid));
    const pid = ids[0];
    const p = S.pieces.filter(x => x.id === pid)[0];
    const c = G.centroid(D.piecePoly(p));
    const dx = D.w2d(c[0]), dy = D.h2d(c[1]);
    S.autoT = 0;
    frames(2, 16);
    /* 两次干净的短点按 = 双击 */
    D.onDown(dx, dy); step(16); D.onUp(dx, dy); step(16);
    D.onDown(dx, dy); step(16); D.onUp(dx, dy); step(16);
    check('双击让这块开始翻面', !!p.flip, p.flip ? 'flip anim' : 'no anim');
    frames(24, 16);
    check('★ 双击翻转结束后也排上了判定', S.autoT > 0, 'autoT=' + S.autoT);
  })();

  console.log('\n' + (fail === 0
    ? `v0.74 验收全部通过（${pass} 项）`
    : `!! ${fail} 项失败 / ${pass} 项通过`));
  process.exit(fail === 0 ? 0 : 1);
})();
