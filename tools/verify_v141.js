/* v0.141 专项验收：作品分享真正出设计作品卡，不再截当前页面
 *
 * 用户 12/17 二次反馈：v0.140 后「拼好了」的分享图仍是当前游戏截图。
 * 根因：miniprogram/game.js 调了小程序 API wx.canvasToTempFilePath，
 * 小游戏没有这个 API（正确是离屏 Canvas.toTempFilePath[Sync]），
 * 所以 cardShare() 第一行判断直接 false，落到 screenShare 整屏截图。
 *
 * 本轮钉死：
 *   1. 平台层用 Canvas.toTempFilePathSync 导出 1000×800 JPG，图片路径进 wx.shareAppMessage；
 *   2. 底图上的「一关四十秒」被白色盖掉，写「用时 X 秒 · 获得 N 星」；
 *   3. 「103 关，关关不同」是底图原字，不重画（用户明确只改第一行）；
 *   4. 任一步失败也不退回整屏截图：至少用包内 share_work.jpg。
 *
 * 用法：node tools/verify_v141.js
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const C = require(path.join(ROOT, 'js/config.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));
const V = require('./vercmp');

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  → ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [XX] ' + name + (extra === undefined ? '' : '  → ' + JSON.stringify(extra))); }
}
function section(t) { console.log('\n== ' + t + ' =='); }
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
function grabFn(src, marker) {
  const at = src.indexOf(marker);
  if (at < 0) return null;
  const fi = src.indexOf('function', at), bi = src.indexOf('{', fi);
  let d = 0;
  for (let k = bi; k < src.length; k++) {
    if (src[k] === '{') d++;
    else if (src[k] === '}') { d--; if (!d) return src.slice(fi, k + 1); }
  }
  return null;
}

/* ---------------- 无头引擎骨架（与 verify_v140 同口径） ---------------- */
function makeCtx() {
  const grad = { addColorStop() {} };
  return {
    canvas: { width: 0, height: 0, style: {} },
    save() {}, restore() {}, translate() {}, scale() {}, rotate() {}, setTransform() {},
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, arcTo() {},
    quadraticCurveTo() {}, bezierCurveTo() {}, rect() {}, clip() {},
    fill() {}, stroke() {}, fillRect() {}, strokeRect() {}, clearRect() {},
    fillText() {}, strokeText() {}, setLineDash() {}, drawImage() {},
    measureText() { return { width: 40 }; },
    createLinearGradient() { return grad; }, createRadialGradient() { return grad; },
    createPattern() { return null; }
  };
}
let pendingFrame = null, clock = 0;
global.requestAnimationFrame = cb => { pendingFrame = cb; return 1; };
function step(ms) { clock += (ms || 16); const cb = pendingFrame; pendingFrame = null; if (cb) cb(clock); }
const store = {};
function makeEnv() {
  const shares = [];
  const env = {
    ctx: makeCtx(), tutorial: false, boot: false,
    size: () => ({ w: 375, h: 812 }), dpr: () => 3,
    safeInsets: () => ({ top: 20, bottom: 0 }), bindInput() {},
    storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
    audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
    vibrate() {}, images: {}, onHide() {}, onShow() {},
    share(o) { shares.push(o || {}); }
  };
  env.__shares = shares;
  return env;
}

section('A. 版本与文案版式');
check('config.version ≥ v0.141', V(C.version) >= V('v0.141'), C.version);
const SI = C.SHARE_IMG || {}, F = SI.workLayout && SI.workLayout.footer;
check('footer 版式存在（clear / line1 / line2 坐标齐全）',
  !!(F && F.clear && F.line1 && F.line2), F);
check('footer 清除区只盖第一行，不碰底图「103 关，关关不同」',
  F && F.clear.y >= 296 && F.clear.y + F.clear.h <= 330 &&
  F.line2.y > F.clear.y + F.clear.h, F);
check('footer 两行都在作品卡白纸内（500×400）',
  F && F.line1.cx > 100 && F.line1.cx < 400 &&
  F.line2.cx > 100 && F.line2.cx < 400 &&
  F.line1.y > 290 && F.line2.y < 370, F);
check('工程描述版本 ≥ v0.141',
  V(JSON.parse(read('miniprogram/project.config.json')).description.match(/v\d+\.\d+/)[0]) >= V('v0.141'));

section('B. core 把真实用时 / 星数交给作品卡');
{
  const env = makeEnv();
  const game = CORE(env);
  game.init(); step(16);
  check('paintShareFooter 在产品路径导出', typeof game.paintShareFooter === 'function');
  const S = game.state, D = game._debug;
  D.useSet('tangram7'); D.setupLevel(0);
  S.result = { stars: 3, time: 42.4, steps: 7 };
  env.__shares.length = 0;
  env.images.share_work = { width: 800, height: 640 };
  D.sharePattern();
  const so = env.__shares[0] || {};
  check('sharePattern 传 shareStats（秒四舍五入、星取整）',
    so.shareStats && so.shareStats.time === 42 && so.shareStats.stars === 3, so.shareStats);
  check('作品分享其余链路没回退（kind / capture / 底图 / 版式）',
    so.kind === 'work' && so.capture === true &&
    so.shareBg === env.images.share_work && so.shareLayout === SI.workLayout);

  /* 记录型 ctx：只关心白纸擦除与文案 */
  const calls = { fills: [], texts: [] };
  const g = {
    set fillStyle(v) { this._fill = v; }, get fillStyle() { return this._fill; },
    font: '', textAlign: '', textBaseline: '',
    fillRect(x, y, w, h) { calls.fills.push([x, y, w, h, this._fill]); },
    fillText(t, x, y) { calls.texts.push([t, x, y, this.font, this.textAlign]); }
  };
  game.paintShareFooter(g, F, so.shareStats, 2);
  check('先用白色盖掉旧「一关四十秒」',
    calls.fills.length === 1 && calls.fills[0][4] === '#FFFFFF' &&
    calls.fills[0][0] === F.clear.x * 2 && calls.fills[0][1] === F.clear.y * 2 &&
    calls.fills[0][2] === F.clear.w * 2 && calls.fills[0][3] === F.clear.h * 2, calls.fills);
  check('写出「用时 42 秒 · 获得 3 星」（2 倍出图字号 34px）',
    calls.texts.length === 1 && calls.texts[0][0] === '用时 42 秒  ·  获得 3 星' &&
    calls.texts[0][3] === 'bold 34px sans-serif', calls.texts);
  check('文案落在第一行中心（500×400 → 1000×800）',
    calls.texts[0][1] === F.line1.cx * 2 && calls.texts[0][2] === F.line1.y * 2, calls.texts[0]);
  check('不重画「103 关，关关不同」（底图原字保留）',
    calls.texts.every(t => t[0].indexOf('103') < 0));
}
{
  /* 0 星 / 0 秒也不能画成空白或 NaN */
  const env = makeEnv();
  const game = CORE(env);
  game.init(); step(16);
  const calls = [];
  const g = { set fillStyle(v) {}, fillRect() {}, fillText(t) { calls.push(t); } };
  game.paintShareFooter(g, F, { time: 0, stars: 0 }, 1);
  check('0 秒 0 星兜底文案正确', calls[0] === '用时 0 秒  ·  获得 0 星', calls);
}

section('C. 平台层用正确的小游戏 API 导出作品卡');
const mpSrc = read('miniprogram/game.js');
check('平台层不再调用不存在的 wx.canvasToTempFilePath（注释提及不算）',
  !/wx\.canvasToTempFilePath\s*\(/.test(mpSrc));
check('平台层调用离屏 Canvas.toTempFilePathSync / toTempFilePath',
  mpSrc.indexOf('.toTempFilePathSync(') >= 0 && mpSrc.indexOf('.toTempFilePath(') >= 0);
{
  const fnText = grabFn(mpSrc, 'share: function (opt) {');
  const calls = { img: [], fills: [], puzzle: [], footer: [], exports: [] };
  const ctx = {
    fillStyle: '', font: '', textAlign: '', textBaseline: '',
    drawImage(img, x, y, w, h) { calls.img.push([img, x, y, w, h]); },
    fillRect(x, y, w, h) { calls.fills.push([x, y, w, h, this.fillStyle]); },
    fillText(t, x, y) { calls.footer.push([t, x, y]); },
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {}
  };
  const fakeGame = {
    paintSharePuzzle(g, cx, cy, w, h, lw) { calls.puzzle.push([cx, cy, w, h, lw]); },
    paintShareFooter(g, footer, stats, k) {
      calls.footerStats = [footer, stats, k];
      g.fillStyle = '#FFFFFF';
      g.fillRect(footer.clear.x * k, footer.clear.y * k, footer.clear.w * k, footer.clear.h * k);
      g.fillText('用时 ' + stats.time + ' 秒', 0, 0);
    },
    paintShareCard() { calls.oldCard = (calls.oldCard || 0) + 1; }
  };
  const sent = [];
  const wx = {
    shareAppMessage(o) { sent.push(o); },
    createCanvas() {
      return { width: 0, height: 0, getContext() { return ctx; },
        toTempFilePathSync(o) { calls.exports.push(o); return '/tmp/real-work-card.jpg'; } };
    }
  };
  const fn = new Function('wx', 'canvas', 'globalThis', 'CONFIG', 'return (' + fnText + ');')(
    wx, {}, { __game: fakeGame }, { SHARE_IMG: SI });
  fn({ title: '作品', capture: true, kind: 'work', shareBg: { tag: 'bg' },
       shareLayout: SI.workLayout, shareStats: { time: 42, stars: 3 },
       query: 'lv=57&s=tangram7' });

  check('离屏画底图 + 当前关图案 + 动态文案三件都做了',
    calls.img.length === 1 && calls.puzzle.length === 1 &&
    !!calls.footerStats && calls.footerStats[2] === 2,
    { img: calls.img.length, puzzle: calls.puzzle.length, footer: !!calls.footerStats });
  check('离屏白掉两个占位区（图案 + 第一行文案）', calls.fills.length >= 3, calls.fills);
  check('作品卡经 Canvas.toTempFilePathSync 导出 5:4 1000×800 JPG',
    calls.exports.length === 1 && calls.exports[0].fileType === 'jpg' &&
    calls.exports[0].destWidth === 1000 && calls.exports[0].destHeight === 800, calls.exports[0]);
  check('微信收到的是作品卡临时文件，不是整屏截图',
    sent.length === 1 && sent[0].imageUrl === '/tmp/real-work-card.jpg', sent[0]);
  check('分享仍带直达关卡参数', /lv=57&s=tangram7/.test(sent[0].query || ''), sent[0].query);
}
{
  /* 导出彻底失败：必须退回包内作品底图，绝不能截当前画面 */
  const fnText = grabFn(mpSrc, 'share: function (opt) {');
  const sent = [];
  const wx = { shareAppMessage(o) { sent.push(o); } };
  const fn = new Function('wx', 'canvas', 'globalThis', 'CONFIG', 'return (' + fnText + ');')(
    wx, {}, {}, { SHARE_IMG: SI });
  fn({ title: '作品', capture: true, kind: 'work', query: 'lv=1&s=tangram7' });
  check('离屏不可用时退回包内作品底图（不截屏）',
    sent.length === 1 && sent[0].imageUrl === SI.work, sent[0]);
}

section('D. 三端一致');
check('五份共享模块与源码语义一致', (() => {
  try {
    const out = execSync('node tools/sync.js --check', { cwd: ROOT, encoding: 'utf8' });
    return /11 份产物语义一致/.test(out);
  } catch (e) { return false; }
})());
check('两个包的 core 都带 v0.141 文案函数',
  ['miniprogram', 'preview'].every(p => {
    try { return read(p + '/js/core.js').indexOf('paintShareFooter') >= 0; }
    catch (e) { return false; }
  }));

console.log('\n==== v0.141 验收：' + ok + '/' + (ok + fail) + ' 通过 ====');
if (fail) process.exit(1);
