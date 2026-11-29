/* v0.72 软件光栅截图：主页切换后「第一帧」长什么样
 * 关键对照：切换后立刻截一帧 —— 修好之前这一帧会被一层不透明底色（#F6E9D4）盖满，
 * 也就是用户说的「白屏的瞬间」；修好后这一帧就是正常主页（七巧板已选中）。
 * 用法：node tools/shot_v72_soft.js && node tools/bmp2png.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(__dirname, 'render.js'), 'utf8');
const MARK = '/* ---------------- 驱动核心跑出几个画面 ---------------- */';
const head = src.split(MARK)[0];
if (head === src) { console.log('render.js 结构变了，找不到驱动分隔标记'); process.exit(1); }

const driver = `
require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));
let pendingFrame = null;
global.requestAnimationFrame = function (cb) { pendingFrame = cb; return 1; };
let clock = 0;
function step(ms) { clock += (ms || 16); const cb = pendingFrame; pendingFrame = null; if (cb) cb(clock); }

const W = 375, H = 812;
const surface = makeSurface(W, H);
const ctx = makeCtx(surface);
const store = {};
const env = {
  ctx,
  size: () => ({ w: W, h: H }),
  dpr: () => 1,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { env._input = fn; },
  storage: { get: k => (k in store ? store[k] : null), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
  vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {},
  ad: { placeholder: true, banner() {}, rewarded(k, cb) { cb(true, ''); } }
};
const game = CORE(env);
game.init();
const S = game.state, D = game._debug;
ctx.canvas = { width: W, height: H, style: {} };

function shot(name) {
  writeBMP(path.join(ROOT, 'tools/out/' + name + '.bmp'), surface);
  console.log('  写出 tools/out/' + name + '.bmp');
}

/* 先让主页淡入跑完 */
D.useSet('tangram4');
S.save.unlockedMax = 4;
D.go('home');
for (let i = 0; i < 40; i++) step(16);
shot('v72_home_t4');

/* 切到七巧板：只走一帧就截图 —— 这一帧就是玩家眼睛里「闪一下」的那一帧 */
D.fireBtn('set_t7');
step(16);
shot('v72_home_switch_frame1');

/* 再稳两帧，看稳定后的选中态 */
for (let i = 0; i < 6; i++) step(16);
shot('v72_home_t7');

console.log('完成');
`;

const code = head + driver;
new Function('require', '__dirname', '__filename', 'module', 'exports', code)(
  require, __dirname, __filename, { exports: {} }, {}
);
