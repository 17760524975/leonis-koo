/* v0.50 对局验证：磁吸 + 判定 + 进度条 三件事能否串起来
 *
 * 验的东西（对应本轮用户反馈的 ①②③）：
 *   ①「拼好了却停在 99%」→ 七块都吸到标准解后进度必须是 100% 且过关
 *   ②「板件之间留缝 / 某块凸出剪影」→ 吸附必须把板钉在标准解上，误差 = 0
 *   ③「提示不消失」→ 提示目标一旦就位，金色提示必须自己消失
 * 还顺带验：磁吸只在「接近正确答案」时生效，乱拖不会被吸走。
 *
 * 用法：node tools/verify_v050_play.js
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');

/* ---------- 假 Canvas ---------- */
function makeCtx() {
  const grad = { addColorStop() {} };
  const ctx = {
    canvas: { width: 0, height: 0, style: {} },
    save() {}, restore() {}, translate() {}, scale() {}, rotate() {}, setTransform() {},
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, arcTo() {},
    quadraticCurveTo() {}, bezierCurveTo() {}, rect() {}, clip() {},
    fill() {}, stroke() {}, fillRect() {}, strokeRect() {}, clearRect() {},
    fillText() {}, strokeText() {}, setLineDash() {}, drawImage() {},
    measureText() { return { width: 40 }; },
    createLinearGradient() { return grad; },
    createRadialGradient() { return grad; },
    createPattern() { return null; }
  };
  ['fillStyle', 'strokeStyle', 'lineWidth', 'font', 'textAlign', 'textBaseline',
    'globalAlpha', 'shadowBlur', 'shadowColor', 'shadowOffsetY', 'lineJoin', 'lineCap']
    .forEach(p => { let v = null; Object.defineProperty(ctx, p, { get: () => v, set: x => { v = x; } }); });
  return ctx;
}
let pendingFrame = null;
global.requestAnimationFrame = cb => { pendingFrame = cb; return 1; };
let clock = 0;
function step(ms) {
  clock += ms;
  const cb = pendingFrame; pendingFrame = null;
  if (cb) cb(clock);
}

require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));

const W = 375, H = 812;
const store = {};
const env = {
  ctx: makeCtx(),
  size: () => ({ w: W, h: H }),
  dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput() {},
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {} },
  vibrate() {}, images: {}, onHide() {}, onShow() {}
};

let fail = 0;
function check(label, ok, detail) {
  if (!ok) fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}

const game = CORE(env);
game.init();
step(16);
const S = game.state;
const D = game._debug;

/* 设计坐标 → CSS（与 core 内部同一套） */
const scale = Math.min(W / CFG.DESIGN.w, H / CFG.DESIGN.h);
const ox = (W - CFG.DESIGN.w * scale) / 2, oy = (H - CFG.DESIGN.h * scale) / 2;
const css = (dx, dy) => [ox + dx * scale, oy + dy * scale];
const LAY = CFG.LAYOUT;
const WS = LAY.BOARD.size / 1000;
const w2d = x => LAY.BOARD.x + x * WS;
const h2d = y => LAY.BOARD.y + y * WS;

/* 用「按下→移动→松开」把一块已上板的板挪一下，触发吸附。
 * 注意：_debug 暴露的 onDown/onMove/onUp 收的是**设计坐标**（750×1334），
 * CSS 坐标的换算在 env.bindInput 那一层做，测试里别重复换算。 */
function nudge(p, dxWorld, dyWorld) {
  D.onDown(w2d(p.x), h2d(p.y));
  step(16);
  D.onMove(w2d(p.x + dxWorld), h2d(p.y + dyWorld));
  step(16);
  D.onUp(w2d(p.x + dxWorld), h2d(p.y + dyWorld));
  step(16);
}

console.log('==== v0.66 对局验证：磁吸不再对准答案 ====');
/* 这个脚本原本验的是 v0.50 的「磁吸把板钉回标准解」（snapToSolution）。
 * v0.66 白纸模式把那一层整个删掉了 —— 它就是「依葫芦画瓢」的本体：
 * 玩家只要把板拖到答案附近 120 单位内，就被钉到题库解上，等于没在拼。
 * 所以这里反过来锁死：**不许**再把板钉到答案上；判定/通关链路则另验。 */
D.useSet('tangram7');
step(16);

for (const idx of [0, 19]) {
  D.setupLevel(idx);
  S.page = 'play';
  step(16);
  const lv = globalThis.TANGRAM_SETS.tangram7.levels[idx];
  const sol = lv.solution;
  check(`第 ${idx + 1} 关（${lv.name}）载入`, !!lv && S.pieces.length === 7);

  /* ① 七块都摆到「标准解 + 40 单位」的偏差位置，然后逐块过一遍吸附 */
  S.pieces.forEach(p => {
    const s = sol.find(q => q.id === p.id);
    p.onBoard = true;
    p.x = s.x + 40; p.y = s.y - 40;
    p.dAngle = s.angle;
    p.dFlipped = !!s.flipped;
  });
  step(16);
  S.pieces.forEach(p => D.snapPiece(p, false));
  step(16);

  const maxErr = Math.max(...S.pieces.map(p => {
    const s = sol.find(q => q.id === p.id);
    return Math.hypot(p.x - s.x, p.y - s.y);
  }));
  check('偏差 40 的板不会被钉回标准解（题库解吸附已删）', maxErr > 20,
    'maxErr=' + maxErr.toFixed(2) + '（<20 说明还在吸向答案）');

  /* ② 整盘平移 40 单位**必须判过** —— 判定是按质心对齐的，和放在纸面哪个角落无关。
   * 这条正好反证「吸附被删了不影响游玩」：玩家不需要被吸到某个固定位置也能通关。
   *
   * v0.110 修正（这里原来是一条假前提）：
   * 上面那轮 snapPiece 走的是 snapOnOverlap —— 只要一块有 ≥65% 面积压在自己
   * 的目标槽位上，就被**钉到该槽位**。第 20 关实测 T1 和 P 被钉回 d=(0,0)
   *（两块的角度恰好是和题库解同向的 135°），其余 5 块留在 (40,-40)，
   * 于是这个盘面根本不是「整盘平移」，而是「2 块在标准位 + 5 块各偏 0.435u」。
   * 这种相对错位在 v0.109 的 0.55u 松弛下还能被吃掉（当轮判过），
   * v0.110 收到 0.35u 后按设计判死 —— 这正是用户 12/5「四巧第六关拼错了还能过」
   * 要收掉的那类漏判。所以这里把盘面**重新摆成刚体平移**再看判定：
   * 七块统一摆到 solution+(40,-40)，平移后必须 diff=0、必须判过，
   * 这才验的是「判定与板放在纸面哪个角落无关」。 */
  S.pieces.forEach(p => {
    const s = sol.find(q => q.id === p.id);
    p.x = s.x + 40; p.y = s.y - 40;
    p.dAngle = s.angle;
    p.dFlipped = !!s.flipped;
  });
  step(16);
  D.autoJudge();
  check('整盘平移 40 单位仍判过（判定与位置无关）', !!S.win,
    'win=' + !!S.win + ' code=' + (S.fres || {}).code +
    ' diff=' + ((S.fres ? S.fres.diff * 100 : 0)).toFixed(2) + '%');

  /* ③ 精确摆到标准解 → 自动判定必须通关（判定链路端到端） */
  S.pieces.forEach(p => {
    const s = sol.find(q => q.id === p.id);
    p.x = s.x; p.y = s.y;
    p.dAngle = s.angle;
    p.dFlipped = !!s.flipped;
  });
  step(16);
  D.autoJudge();
  check('精确摆到标准解 → 通关', !!S.win,
    'win=' + !!S.win + ' diff=' + ((S.fres ? S.fres.diff * 100 : 0)).toFixed(2) + '%');
}

/* ================= 板对板吸附仍然要生效 ================= */
/* 删的是「吸到答案」，不是「吸到隔壁那块板」—— 后者是硬缝合，没了七块就拼不住。 */
D.setupLevel(0);
S.page = 'play'; S.win = null; S.overlay = null;
step(16);
(function () {
  const lv0 = globalThis.TANGRAM_SETS.tangram7.levels[0];
  const a = S.pieces[0], b = S.pieces[1];
  const sa = lv0.solution.find(q => q.id === a.id);
  const sb = lv0.solution.find(q => q.id === b.id);
  /* A 摆到标准位；B 摆到「相对 A 的正确答案，但整体平移 300」的位置，
   * 这样 B 唯一能吸到的东西就是 A 的顶点（标准解在别处，吸不到）。 */
  S.pieces.forEach(p => { p.onBoard = false; });
  a.onBoard = true; a.x = sa.x; a.y = sa.y; a.dAngle = sa.angle; a.dFlipped = !!sa.flipped;
  b.onBoard = true;
  b.x = sb.x + 300 + 30; b.y = sb.y + 30;
  b.dAngle = sb.angle; b.dFlipped = !!sb.flipped;
  step(16);
  /* 标准解里两块本来是贴着的，所以把 B 从标准位平移 20 单位后，
   * B 与 A 的顶点间距正好是 20（< vertex 60），唯一的吸附目标就是 A 的顶点。 */
  b.x = sb.x + 20; b.y = sb.y;
  step(16);
  const bx0 = b.x;
  D.snapPiece(b, false);
  step(16);
  const moved = Math.abs(b.x - bx0);
  check('板对板吸附仍然生效（往邻板顶点靠）', moved > 10,
    '位移=' + moved.toFixed(1) + '（应约 20）');
})();

/* 离得远时不会被吸走 */
D.setupLevel(0);
S.page = 'play';
step(16);
S.pieces.forEach(p => { p.onBoard = false; });
step(16);
const p0 = S.pieces[0];
const s0 = globalThis.TANGRAM_SETS.tangram7.levels[0].solution.find(q => q.id === p0.id);
p0.onBoard = true;
p0.x = s0.x + 400; p0.y = s0.y + 400;
p0.dAngle = s0.angle; p0.dFlipped = !!s0.flipped;
nudge(p0, 0, 0);
step(16);
check('离得远时不会被磁吸', Math.hypot(p0.x - s0.x, p0.y - s0.y) > 200,
  'dist=' + Math.hypot(p0.x - s0.x, p0.y - s0.y).toFixed(0));

/* 角度不对时也不会被吸到答案上 */
p0.x = s0.x + 30; p0.y = s0.y + 30;
p0.dAngle = ((s0.angle + 90) % 360 + 360) % 360;
nudge(p0, 0, 0);
step(16);
check('角度差 90° 时不会被吸到答案上', Math.hypot(p0.x - s0.x, p0.y - s0.y) > 1,
  'dist=' + Math.hypot(p0.x - s0.x, p0.y - s0.y).toFixed(1));

console.log(fail ? '\n[FAIL] ' + fail + ' 项' : '\n全部通过');
process.exit(fail ? 1 : 0);
