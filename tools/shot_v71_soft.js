/* v0.71 软件光栅截图（无浏览器兜底）
 * 复用 tools/render.js 的 Canvas2D 光栅器，只替换驱动部分，导出三张 BMP：
 *   v71_levels_locked   —— 只解锁 3 关，其余格应是「虚线圆 + 锁 + 待解锁」
 *   v71_levels_unlocked —— 全解锁，格子里应是真实图案缩略图
 *   v71_play_toolbar    —— 对局页工具栏第 5 格应是返回键
 * 用法：node tools/shot_v71_soft.js   然后 node tools/bmp2png.js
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
  audio: { unlock() {}, setEnabled() {}, play() {} },
  vibrate() {}, images: {}, onHide() {}, onShow() {}
};
const game = CORE(env);
game.init();
const S = game.state;
const D = game._debug;
ctx.canvas = { width: W, height: H, style: {} };

function shot(name) {
  step(16);
  writeBMP(path.join(ROOT, 'tools/out/' + name + '.bmp'), surface);
  console.log('  写出 tools/out/' + name + '.bmp');
}

/* 1) 未解锁态 */
D.useSet('tangram4');
S.save.unlockedMax = 3;
S.save.starOf = { 1: 3, 2: 2, 3: 1 };
D.go('levels');
S.lvPage = 0; S.lvScroll = 0;
for (let i = 0; i < 60; i++) step(16);
shot('v71_levels_locked');

/* 2) 全解锁态 */
S.save.unlockedMax = 999;
S.lvScroll = 0;
for (let i = 0; i < 60; i++) step(16);
shot('v71_levels_unlocked');

/* 3) 对局页工具栏 */
S.save.unlockedMax = 3;
D.setupLevel(3);
D.go('play');
for (let i = 0; i < 80; i++) step(16);
shot('v71_play_toolbar');

console.log('完成');
`;

const code = head + driver;
const mod = { exports: {} };
new Function('require', '__dirname', '__filename', 'module', 'exports', code)(
  require, __dirname, __filename, mod, mod.exports
);
