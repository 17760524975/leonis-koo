/* v0.37 专项验收（v0.71 改口径）：返回键 / 糖果可爱风 / 胶囊占位左上角
 * 用法：node tools/verify_v037.js
 *
 * 用户最新要求：
 *   「游戏中点击刷新的按钮去掉，把返回按钮放在刷新按钮的位置。」
 * 因此旧的「返回键在纸内右上角」断言已废止，改为：
 *   1. 对局页只有一枚 back_levels，位置等于工具栏第 5 格（原刷新位）；
 *   2. 与另外四枚工具、两套数据集的摊放板件都不相交；
 *   3. 模拟点击仍能回关卡页，并写下续玩快照；
 *   4. HUD_MIN.left === 32 且 left + maxW < 255（v0.37 的核心成果保留）；
 *   5. 返回按钮仍用奶白糖果 tone（蓝/绿/紫/黄后第 5 枚暖橙）；
 *   6. js/ 与 preview/js/、miniprogram/js/ 的 core.js / config.js 一致。
 */
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

const rec = { texts: [], fills: [], strokes: [], stops: [], rects: [] };
function makeCtx() {
  /* 糖果按钮的底色走渐变（addColorStop 收颜色）、厚边走 fillRect、图标墨色走 stroke */
  const grad = { addColorStop(o, c) { rec.stops.push(String(c).toUpperCase()); } };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1,
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y }); },
    fill() { rec.fills.push(String(base.fillStyle).toUpperCase()); },
    fillRect() { rec.rects.push(String(base.fillStyle).toUpperCase()); },
    stroke() { rec.strokes.push(String(base.strokeStyle).toUpperCase()); },
    arc() {}, moveTo() {}, lineTo() {}, strokeRect() {},
    setLineDash() {}, save() {}, restore() {}, beginPath() {}, closePath() {}, arcTo() {},
    bezierCurveTo() {}, quadraticCurveTo() {}, rect() {}, translate() {},
    rotate() {}, scale() {}, clip() {}, drawImage() {}, setTransform() {},
    clearRect() {}, ellipse() {}
  };
  return new Proxy(base, { get(t, k) { return k in t ? t[k] : () => {}; }, set(t, k, v) { t[k] = v; return true; } });
}

let pendingFrame = null;
let clock = 0;
global.requestAnimationFrame = cb => { pendingFrame = cb; return 1; };
function step(ms) { clock += (ms || 16); const cb = pendingFrame; pendingFrame = null; if (cb) cb(clock); }

require(path.join(ROOT, 'js/levels.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));

let fail = 0;
let total = 0;
function check(label, ok, detail) {
  total++;
  if (!ok) fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const store = {};
const env = {
  ctx: makeCtx(), tutorial: false,
  size: () => ({ w: 375, h: 812 }), dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { env._in = fn; },
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
  vibrate() {}, images: {}, onHide() {}, onShow() {}, share() {}
};

/* 设计坐标 → CSS 坐标（375×812 上 scale=0.5、ox/oy=0，与 verify_v034 同口径） */
const VIEW = Math.min(375 / CFG.DESIGN.w, 812 / CFG.DESIGN.h);
const css = (x, y) => [x * VIEW, y * VIEW];

const game = CORE(env);
game.init();
step();
const S = game.state, D = game._debug, LAY = CFG.LAYOUT;

/* 画一帧真实的对局页，拿到本帧注册的全部热区 + 糖果配色采集 */
D.go('play');
D.setupLevel(0);
rec.stops.length = 0; rec.rects.length = 0; rec.strokes.length = 0;
step(16);
const hits = D.hitList();
const back = hits.find(h => h.id === 'back_levels');

/* ================= 1. 返回键位置（v0.71 移到工具栏刷新位） ================= */
/* 用户原话：「游戏中点击刷新的按钮去掉，把返回按钮放在刷新按钮的位置。」
 * 对局页不再单独挂返回键，工具栏第 5 格（原 restart）改为 back_levels。 */
section('1. 返回键 = 工具栏第 5 格（原刷新位）');
const TB = LAY.TOOLBAR;
const TOOL_N = 5;
const TOOL_TOTAL = TOOL_N * TB.w + (TOOL_N - 1) * TB.gap;
const TOOL_X0 = LAY.BOARD.x + (LAY.BOARD.size - TOOL_TOTAL) / 2;
const BACK_CX = TOOL_X0 + TB.w / 2 + 4 * (TB.w + TB.gap);
const BACK_CY = TB.y + TB.h / 2;
check('对局页注册 back_levels 热区', !!back,
  back ? `x ${back.x}~${back.x + back.w} y ${back.y}~${back.y + back.h}` : 'missing');
const bcx = back ? back.x + back.w / 2 : NaN;
const bcy = back ? back.y + back.h / 2 : NaN;
check('热区中心 x === 工具栏第 5 格中心', bcx === BACK_CX, `cx=${bcx} 期望=${BACK_CX}`);
check('热区中心 y === 工具栏中心 1422', bcy === BACK_CY, `cy=${bcy} 期望=${BACK_CY}`);
check('热区就是工具栏格子（120×100）',
  !!back && back.w === TB.w && back.h === TB.h, back ? `${back.w}×${back.h}` : '-');
check('对局页只有一枚 back_levels（旧右上角已移除）',
  hits.filter(h => h.id === 'back_levels').length === 1,
  hits.filter(h => h.id === 'back_levels').map(h => `${h.x},${h.y}`).join(' | '));
/* 和题目卡（纸内左上角）不能打架 */
const Q = CFG.FREE.qcard || { dx: 16, dy: 30, w: 200, h: 230 };
const qcard = { x: LAY.BOARD.x + Q.dx, y: LAY.BOARD.y + Q.dy, w: Q.w, h: Q.h };
const separated = (a, b) => (a.x + a.w <= b.x || b.x + b.w <= a.x ||
  a.y + a.h <= b.y || b.y + b.h <= a.y);
check('返回键与题目卡不相交',
  !!back && separated(back, qcard),
  `back ${back && back.x}~${back && back.x + back.w} / 卡 ${qcard.x}~${qcard.x + qcard.w}`);

/* ================= 2. 工具栏五格：四工具 + 返回，刷新下线 ================= */
section('2. 工具栏五格：四工具 + 返回，刷新下线');
function overlap(a, b) {
  return !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
}
['tangram4', 'tangram7'].forEach(k => {
  const set = D.buildSet(k);
  const bad = set.SLOT_POS.filter(s => overlap(back,
    { x: s.x - s.w / 2, y: s.y - s.h / 2, w: s.w, h: s.h }));
  check(`${k}：返回键与 ${set.SLOT_POS.length} 块摊放板件 bbox 逐块不相交`,
    bad.length === 0, '重叠=' + bad.length);
});
const toolIds = ['rot_ccw', 'rot_cw', 'flip', 'hint', 'back_levels'];
const toolHits = hits.filter(h => toolIds.indexOf(h.id) >= 0);
check('五格热区齐全（含返回）', toolHits.length === 5, toolHits.map(h => h.id).join(','));
check('刷新按钮已从工具栏移除', !hits.some(h => h.id === 'restart'));
check('返回键与另外四枚工具不重叠',
  toolHits.length === 5 && toolHits.filter(t => t.id !== 'back_levels')
    .every(t => !overlap(back, t)),
  `toolbar y ${toolHits[0].y}~${toolHits[0].y + toolHits[0].h}`);
check('返回键按第 5 格定位（不越出工具栏）',
  !!back && Math.abs(back.x + back.w / 2 - BACK_CX) < 0.01 &&
  Math.abs(back.y + back.h / 2 - BACK_CY) < 0.01,
  back ? `${back.x},${back.y} ${back.w}×${back.h}` : '-');

/* ================= 3. 点击仍有效，并留下续玩快照 ================= */
section('3. 点击 back_levels 回关卡页 + 暂存本局');
/* 第 1 关是教学关，按设计不留快照；换第 2 关验证「返回暂存」 */
D.setupLevel(1); D.go('play'); S.overlay = null;
check('点击前确实在对局页', S.page === 'play' && S.levelIdx === 1,
  `page=${S.page} lv=${S.levelIdx}`);
S.steps = 3;                 // 动过手才写快照，模拟已拼几步
const p = css(bcx, bcy);
env._in('down', p[0], p[1]);
step();
env._in('up', p[0], p[1]);
step();
check('模拟 down/up 后 state.page === levels', S.page === 'levels', `page=${S.page}`);
check('返回时写下续玩快照', !!S.save.resume && S.save.resume.lv === S.levelIdx,
  S.save.resume ? `lv=${S.save.resume.lv} left=${S.save.resume.left}` : 'no resume');
check('CSS 坐标换算正确（设计 647,1422 → 323.5,711）',
  Math.abs(p[0] - 323.5) < 1e-9 && Math.abs(p[1] - 711) < 1e-9, `css=(${p[0]}, ${p[1]})`);

/* ================= 4. 胶囊占位左上角 ================= */
section('4. 胶囊挪到原返回键位置');
const M = LAY.HUD_MIN;
const CAP_L = CFG.DESIGN.w / 2 - 240 / 2;          // 倒计时胶囊左沿
check('倒计时胶囊左沿就是 255', CAP_L === 255, `capL=${CAP_L}`);
check('CFG.LAYOUT.HUD_MIN.left === 32', M.left === 32, `left=${M.left}`);
check('left + maxW < 255（不压倒计时）', M.left + M.maxW < CAP_L,
  `${M.left} + ${M.maxW} = ${M.left + M.maxW} < ${CAP_L}`);
check('胶囊右沿与倒计时净空 ≥ 8', CAP_L - (M.left + M.maxW) >= 8,
  `净空=${CAP_L - (M.left + M.maxW)}`);
check('胶囊左沿与返回键旧左沿 32 对齐（占住腾出的左上角）', M.left === 32, `left=${M.left}`);
check('v0.37 的核心成果保持：left=32 且右锚定关闭（其余字段 v0.46 已放大，见 verify_v046）',
  M.left === 32 && M.rightAnchor === false,
  `left=${M.left} rightAnchor=${M.rightAnchor} | 现 pillH=${M.pillH} rowGap=${M.rowGap} maxW=${M.maxW} topPad=${M.topPad}`);

/* ================= 5. 糖果可爱风 ================= */
section('5. 返回按钮糖果底 + 圆润「←」图标');
/* v0.76：工具栏五枚从「三种塑料糖果色」统一成同一张奶油卡 + 各自 accent，
 * 返回键是陶土一档（原来那套冷蓝/薄荷/淡紫压在奶油纸上像三块塑料）。
 * 断言口径随之改成现在的配色，意图不变：底 / 厚边 / 墨色三件套必须都在。 */
const TONE = { bg1: '#FFFCF3', bg2: '#F8EAD2', edge: '#E2C79B', ink: '#B25C34' };
check('渲染帧采集到糖果渐变 bg1 / bg2',
  rec.stops.indexOf(TONE.bg1) >= 0 && rec.stops.indexOf(TONE.bg2) >= 0,
  `${TONE.bg1}=${rec.stops.indexOf(TONE.bg1) >= 0} ${TONE.bg2}=${rec.stops.indexOf(TONE.bg2) >= 0}`);
check('渲染帧采集到厚底边 edge 色（fillRect）', rec.rects.indexOf(TONE.edge) >= 0,
  `edge=${TONE.edge}`);
check('渲染帧采集到图标墨色 ink（stroke）', rec.strokes.indexOf(TONE.ink) >= 0,
  `ink=${TONE.ink}`);
const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
/* 断言按 TONE 实际值动态拼正则：以后调色只需改上面那张 TONE 表，这里自动跟随 */
const toneRe = new RegExp('back_levels:\\s*\\{\\s*bg1:\\s*\'' + TONE.bg1 +
  '\',\\s*bg2:\\s*\'' + TONE.bg2 + '\',\\s*edge:\\s*\'' + TONE.edge +
  '\',\\s*ink:\\s*\'' + TONE.ink + '\'\\s*\\}');
check('工具栏配色表为 back_levels 配了奶油卡底（与渲染帧一致）',
  toneRe.test(coreSrc), toneRe.source);
const backBranch = /name === 'back'\) \{([\s\S]*?)\} else if \(name === 'rotL'/.exec(coreSrc);
check('back 图标改成粗描边圆头圆角带短尾巴的「←」',
  !!backBranch && /lineWidth = 5\.2/.test(backBranch[1]) &&
  /lineCap = 'round'/.test(backBranch[1]) && /lineJoin = 'round'/.test(backBranch[1]) &&
  /moveTo\(6\.5, -12\)/.test(backBranch[1]) && /moveTo\(-6\.5, 0\); ctx\.lineTo\(9, 0\)/.test(backBranch[1]),
  backBranch ? 'branch matched' : 'branch missing');
check('其它图标分支未被改动（rotL/rotR/flip 仍在）',
  /name === 'rotL' \|\| name === 'rotR'/.test(coreSrc) &&
  /\} else if \(name === 'flip'\)/.test(coreSrc), 'other branches intact');

/* ================= 6. 三端同步 ================= */
section('6. js/ → preview/js/ 与 miniprogram/js/ 语义一致（v0.62 起产物去注释/缩进）');
const pairs = [
  ['js/core.js', 'preview/js/core.js'],
  ['js/core.js', 'miniprogram/js/core.js'],
  ['js/config.js', 'preview/js/config.js'],
  ['js/config.js', 'miniprogram/js/config.js']
];
pairs.forEach(pr => {
  const a = path.join(ROOT, pr[0]), b = path.join(ROOT, pr[1]);
  const sem = p => require('./lib/pack.js').strip(fs.readFileSync(p, 'utf8'));
  const ok = fs.existsSync(b) && sem(a) === sem(b);
  check(`${pr[0]} ≡ ${pr[1]}（语义）`, ok,
    fs.existsSync(b) ? `${fs.statSync(b).size} bytes` : 'missing');
});

console.log('\n' + (fail === 0
  ? `v0.37 验收全部通过（${total} 项）`
  : `!! ${fail} / ${total} 项未通过`));
process.exit(fail === 0 ? 0 : 1);
