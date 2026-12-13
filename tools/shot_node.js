/* 真浏览器级截图：用 node-canvas 直接渲染 js/core.js（无需开浏览器）
 * 用法：node tools/shot_node.js [场景名...]
 *   不传参数 = 全部场景；输出到 tools/out/vXX/
 *
 * 为什么不用 headless Chrome/Edge：
 *   本机 msedge.exe --headless --screenshot 会静默退出（exit 0、不出图、无日志），
 *   puppeteer 也报 "Failed to launch the browser process: Code: 0"，
 *   属于环境层面的拦截；node-canvas 走 Skia 的 Node 绑定，完全不依赖浏览器进程。
 *
 * 依赖：npm i canvas（在 tools/ 下装，node_modules 已在 .gitignore 里）
 */
const fs = require('fs');
const path = require('path');
const { createCanvas } = require('canvas');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'out', 'v73');
const W = 375, H = 812, DPR = 2;   // 750×1624 像素，与设计稿 750×1624 对齐

let pendingFrame = null, clock = 0;
global.requestAnimationFrame = cb => { pendingFrame = cb; return 1; };
function step(ms) { clock += (ms || 16); const cb = pendingFrame; pendingFrame = null; if (cb) cb(clock); }
function frames(n) { for (let i = 0; i < n; i++) step(16); }

require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
require(path.join(ROOT, 'js/config.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));

const canvas = createCanvas(W * DPR, H * DPR);
canvas.style = { width: W + 'px', height: H + 'px' };
const rawCtx = canvas.getContext('2d');

/* 字体桥：core 用的是 -apple-system + PingFang 栈（iOS / 微信环境），
 * node-canvas 的字体解析器碰到 `-apple-system` 会整条失败、静默退回 10px sans-serif
 * （截图里字全变小、挤在按钮中间）。这里把栈换成 Windows 上的微软雅黑。 */
function coerceFont(v) {
  if (typeof v !== 'string') return v;
  return v
    .replace(/-apple-system,\s*/g, '')
    .replace(/"PingFang SC"/g, '"Microsoft YaHei"')
    .replace(/"Helvetica Neue"/g, '"Microsoft YaHei"');
}
const ctx = new Proxy(rawCtx, {
  get(t, k) {
    const v = t[k];
    return typeof v === 'function' ? v.bind(t) : v;
  },
  set(t, k, v) {
    t[k] = (k === 'font') ? coerceFont(v) : v;
    return true;
  }
});

/* 图标/纸纹等贴图：node 下没有 wx.createImage，留空即走矢量绘制分支 */
const images = {};
const store = {};
const env = {
  ctx,
  size: () => ({ w: W, h: H }),
  dpr: () => DPR,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { env._input = fn; },
  storage: { get: k => (k in store ? store[k] : null), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
  vibrate() {}, images, share() {}, onHide() {}, onShow() {},
  ad: { placeholder: true, banner() {}, rewarded(k, cb) { cb(true, ''); } }
};

const game = CORE(env);
game.init();
const S = game.state, D = game._debug;

function shot(name) {
  fs.mkdirSync(OUT, { recursive: true });
  const p = path.join(OUT, name + '.png');
  fs.writeFileSync(p, canvas.toBuffer('image/png'));
  console.log('  ' + path.relative(ROOT, p).replace(/\\/g, '/') + '  ' + (fs.statSync(p).size / 1024).toFixed(0) + 'KB');
}

function fullStars(n) {
  const o = {};
  for (let i = 1; i <= n; i++) o[i] = (i % 3) + 1;
  return o;
}

const scenes = {
  /* 首页：全部通关 → 主按钮「已通关」 */
  home_clear() {
    D.useSet('tangram4');
    S.save.starOf = fullStars(D.LEVELS.length);
    S.save.unlockedMax = D.LEVELS.length + 1;
    S.save.resume = null;
    D.go('home'); S.dirty = true; frames(20);
  },
  /* 首页：正常进度 →「继续 第 N 关」 */
  home_playing() {
    D.useSet('tangram4');
    S.save.starOf = { 1: 3, 2: 2, 3: 1, 4: 2 };
    S.save.unlockedMax = 5;
    S.save.resume = null;
    D.go('home'); S.dirty = true; frames(20);
  },
  /* 关卡页（四巧板，解锁 3 关）：无章名副标题 */
  levels4() {
    D.useSet('tangram4');
    S.save.unlockedMax = 3;
    S.save.starOf = { 1: 3, 2: 2, 3: 1 };
    D.go('levels'); S.lvPage = 0; S.lvScroll = 0;
    S.dirty = true; frames(48);
  },
  /* 关卡页（七巧板，只进过第 1 章）：后面 3 个胶囊应是「待解锁」 */
  levels7() {
    D.useSet('tangram7');
    S.save.unlockedMax = 1;
    S.save.starOf = {};
    D.go('levels'); S.lvPage = 0; S.lvScroll = 0;
    S.dirty = true; frames(48);
  },
  /* 对局页：工具栏 5 格（第 5 格是返回） */
  play() {
    D.useSet('tangram4');
    S.save.unlockedMax = 3;
    S.save.starOf = { 1: 3, 2: 2, 3: 1 };
    D.setupLevel(3);
    S.page = 'play'; S.fade = 1; S.pageT = 9999;
    frames(30);
  },
  /* v0.130：全国榜 100 条（验证按视口裁剪后仍只画一屏、行不被裁坏） */
  rank100() {
    const list = [];
    for (let i = 0; i < 100; i++) {
      list.push({ nick: '玩家' + (i + 1), v: Math.max(1, 309 - i * 3), v2: 103 - i,
        me: i === 7, avatar: '', c: '#63C88B' });
    }
    S.overlay = 'rank'; S.rankBack = null; S.rankTab = 0; S.rankT = 999; S.rankErr = '';
    S.rankList = { list, me: null, totalPlayers: 100 }; S.rankListTab = 0;
    S.rankScroll = 0;
    S.dirty = true; frames(20);
  }
};

const want = process.argv.slice(2);
const run = want.length ? want : Object.keys(scenes);
console.log('node-canvas 渲染（' + (W * DPR) + '×' + (H * DPR) + '）：');
run.forEach(k => {
  if (!scenes[k]) { console.log('  未知场景：' + k); return; }
  scenes[k]();
  shot(k);
});
console.log('完成。');
