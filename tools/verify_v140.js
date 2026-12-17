/* v0.140 专项验收：三类分享图各走各的路
 *
 * 用户 12/17 截图：邀请分享发出去是「当前页面截图」（HUD + 邀请弹窗）。
 * 官方 wx.shareAppMessage 的 imageUrl 可以是「相对代码包根目录的图片文件路径」，
 * 且 imageUrl 与 imageUrlId 同传时 imageUrl 优先 —— 旧实现两者都没给，微信就截屏。
 *
 * 本轮：
 *   1. 邀请有礼       → 包内 share_invite.jpg
 *   2. 分享作品       → share_work.jpg 底图 + 当前关卡真实板件（中间图案动态替换）
 *   3. 其他所有分享   → 包内 share_cover.jpg（右上角菜单 / 朋友圈共用 sharePayload）
 *
 * 用法：node tools/verify_v140.js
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

/* 从出厂文件里原样抠函数，不复制逻辑 */
function grabFn(src, marker) {
  const at = src.indexOf(marker);
  if (at < 0) return null;
  const fi = src.indexOf('function', at);
  const bi = src.indexOf('{', fi);
  let depth = 0;
  for (let k = bi; k < src.length; k++) {
    if (src[k] === '{') depth++;
    else if (src[k] === '}') { depth--; if (!depth) return src.slice(fi, k + 1); }
  }
  return null;
}

/* ---------------- 无头引擎骨架 ---------------- */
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
function makeEnv(boot) {
  const shares = [];
  const env = {
    ctx: makeCtx(), tutorial: false, boot: !!boot,
    size: () => ({ w: 375, h: 812 }), dpr: () => 3,
    safeInsets: () => ({ top: 20, bottom: 0 }),
    bindInput() {},
    storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
    audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
    vibrate() {}, images: {}, onHide() {}, onShow() {},
    share(o) { shares.push(o || {}); }
  };
  env.__shares = shares;
  return env;
}

/* 记录型 2D 上下文：只关心板件多边形 */
function polyCtx() {
  const polys = [];
  let cur = null;
  return {
    polys,
    beginPath() { cur = []; polys.push(cur); },
    closePath() {},
    moveTo(x, y) { if (cur) cur.push([x, y]); },
    lineTo(x, y) { if (cur) cur.push([x, y]); },
    fill() {}, stroke() {},
    set fillStyle(v) {}, set strokeStyle(v) {}, set lineWidth(v) {}
  };
}
function boardPolys(polys) {
  return polys.filter(p => p.length === 3 || p.length === 4);
}

/* ================================================================
 * A. 配置与素材
 * ================================================================ */
section('A. 配置与三张包内素材');
check('config.version ≥ v0.140', V(C.version) >= V('v0.140'), C.version);
const SI = C.SHARE_IMG || {};
check('SHARE_IMG 三类路径齐全',
  /^assets\/img\/share_invite\.jpg$/.test(SI.invite || '') &&
  /^assets\/img\/share_work\.jpg$/.test(SI.work || '') &&
  /^assets\/img\/share_cover\.jpg$/.test(SI.cover || ''), SI);
check('作品卡底图在 ART.files（启动时预载给离屏画布）',
  C.ART && C.ART.files && C.ART.files.share_work === 'share_work.jpg',
  C.ART && C.ART.files && C.ART.files.share_work);
check('作品卡清除区 / 图案框在 500×400 设计坐标内',
  SI.workLayout && SI.workLayout.clear && SI.workLayout.stage &&
  SI.workLayout.clear.x > 90 && SI.workLayout.clear.x + SI.workLayout.clear.w < 460 &&
  SI.workLayout.clear.y > 29 && SI.workLayout.clear.y + SI.workLayout.clear.h < 294 &&
  SI.workLayout.stage.cx === 250 && SI.workLayout.stage.cy < 200,
  SI.workLayout);

const srcImg = {
  invite: path.join(ROOT, 'cover/share/方寸巧拼_分享图1_邀请卡.jpg'),
  work: path.join(ROOT, 'cover/share/方寸巧拼_分享图2_作品卡.jpg'),
  cover: path.join(ROOT, 'cover/交付/方寸巧拼_封面_主推_全景观深.jpg')
};
['invite', 'work', 'cover'].forEach(kind => {
  ['miniprogram', 'preview'].forEach(pkg => {
    const p = path.join(ROOT, pkg, 'assets/img', 'share_' + kind + '.jpg');
    let exist = false, same = false, jpeg = false;
    try {
      const b = fs.readFileSync(p), s = fs.readFileSync(srcImg[kind]);
      exist = true; jpeg = b[0] === 0xFF && b[1] === 0xD8;
      same = b.equals(s);
    } catch (e) {}
    check(pkg + ' 的 share_' + kind + '.jpg 与用户给图逐字节一致', exist && same && jpeg,
      pkg + '/' + kind + ' exist=' + exist + ' jpeg=' + jpeg + ' same=' + same);
  });
});

const mpSrc = read('miniprogram/game.js');

/* ================================================================
 * B. 邀请有礼：带包内邀请卡，不再截屏
 * ================================================================ */
section('B. 邀请有礼走邀请卡');
{
  const env = makeEnv(false);
  const game = CORE(env);
  game.init(); step(16);
  game._debug.doInviteShare();
  const o = env.__shares[0] || {};
  check('邀请分享明确标记 kind=invite', o.kind === 'invite', o.kind);
  check('邀请分享带包内邀请卡 imageUrl', o.imageUrl === SI.invite, o.imageUrl);
  check('邀请分享仍不传 capture（不触发整屏截图）', !('capture' in o), JSON.stringify(o));
  check('邀请分享标题不变', o.title === '缺的那块，留给你', o.title);
  check('后台图位仍可透传（运营覆盖入口保留）', 'imageUrlId' in o, JSON.stringify(o));
}
{
  const fnText = grabFn(mpSrc, 'share: function (opt) {');
  const sent = [], shot = [];
  const wx = {
    shareAppMessage(o) { sent.push(o); },
    createCanvas() { return { width: 0, height: 0, toTempFilePath(o) { shot.push(o); o.success({ tempFilePath: '/tmp/shot.jpg' }); } }; }
  };
  const fn = new Function('wx', 'canvas', 'globalThis', 'return (' + fnText + ');')(wx, {}, {});
  fn({ title: '邀请', invite: 'ABC123', imageUrl: SI.invite });
  const o = sent[0] || {};
  check('平台层把静态 imageUrl 原样交给微信', o.imageUrl === SI.invite, o.imageUrl);
  check('静态分享不生成整屏截图', shot.length === 0 && !('capture' in o), JSON.stringify(o));
  check('邀请码仍写进 query', /iv=ABC123/.test(o.query || ''), o.query);
}

/* ================================================================
 * C. 分享作品：底图固定，中间图案按当前关生成
 * ================================================================ */
section('C. 作品卡中间图案随关卡变化');
check('core 顶层导出 paintSharePuzzle（平台层合成用）',
  typeof CORE === 'function');
{
  const env = makeEnv(false);
  const game = CORE(env);
  game.init(); step(16);
  check('paintSharePuzzle 在产品路径上可用', typeof game.paintSharePuzzle === 'function');

  const D = game._debug, S = game.state;
  const take = idx => {
    D.useSet('tangram7');
    D.setupLevel(idx);
    /* 自由拼模式开局就把板件摊在托盘位，必须按该关题解摆上盘，
     * 才算「玩家拼出了这一关」—— 否则两关取到的都是同一副摊放姿态。 */
    (D.LEVELS[idx].solution || []).forEach(st => {
      const p = S.pieces.filter(x => x.id === st.id)[0];
      if (!p) return;
      p.onBoard = true; p.x = st.x; p.y = st.y;
      p.angle = st.angle; p.dAngle = st.angle;
      p.flipped = !!st.flipped; p.dFlipped = !!st.flipped;
    });
    const g = polyCtx();
    game.paintSharePuzzle(g, 250, 156, 220, 190, 2.4);
    const ps = boardPolys(g.polys);
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    ps.forEach(p => p.forEach(v => {
      x0 = Math.min(x0, v[0]); x1 = Math.max(x1, v[0]);
      y0 = Math.min(y0, v[1]); y1 = Math.max(y1, v[1]);
    }));
    return { ps, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, x0, x1, y0, y1,
      sig: JSON.stringify(ps.map(p => p.map(v => v.map(n => Math.round(n * 10) / 10)))) };
  };

  const a = take(56);   // 第 57 关
  check('作品卡图案仍是 7 块板', a.ps.length === 7, a.ps.length);
  check('图案按传入画框水平居中', Math.abs(a.cx - 250) <= 2, a.cx);
  check('图案按传入画框垂直居中', Math.abs(a.cy - 156) <= 2, a.cy);
  check('图案不越出 stage', a.x0 >= 140 && a.x1 <= 360 && a.y0 >= 61 && a.y1 <= 251,
    [a.x0, a.y0, a.x1, a.y1]);

  const b = take(0);    // 第 1 关
  check('不同关卡画出的拼图确实不同（不是写死示例图）', a.sig !== b.sig);

  /* sharePattern 要把底图与版式交给平台层 */
  env.__shares.length = 0;
  env.images.share_work = { width: 800, height: 640 };
  D.sharePattern();
  const so = env.__shares[0] || {};
  check('sharePattern 标记 kind=work', so.kind === 'work', so.kind);
  check('sharePattern 把预载底图交给平台层', so.shareBg === env.images.share_work);
  check('sharePattern 把清除区 / 图案框交给平台层', so.shareLayout === SI.workLayout);
  check('作品分享仍保留 capture 和直达 query', so.capture === true && /lv=1&s=tangram7/.test(so.query || ''), so.query);
}
{
  /* v0.141：小游戏导出走离屏 canvas 实例的 toTempFilePathSync，
   * 不再是不存在的 wx.canvasToTempFilePath。mock 同步跟真机接口对齐。 */
  const fnText = grabFn(mpSrc, 'share: function (opt) {');
  const calls = { img: [], fill: [], puzzle: [], footer: [], oldCard: 0, exports: [] };
  const ctx = {
    fillStyle: '', font: '', textAlign: '', textBaseline: '',
    drawImage(img, x, y, w, h) { calls.img.push([img, x, y, w, h]); },
    fillRect(x, y, w, h) { calls.fill.push([x, y, w, h, this.fillStyle]); },
    fillText(text, x, y) { calls.footer.push([text, x, y, this.font]); },
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {}
  };
  const fakeGame = {
    paintSharePuzzle(g, cx, cy, w, h, lw) { calls.puzzle.push([cx, cy, w, h, lw]); },
    paintShareFooter(g, footer, stats, k) { calls.footerStats = [footer, stats, k]; },
    paintShareCard() { calls.oldCard++; }
  };
  const sent = [];
  const wx = {
    shareAppMessage(o) { sent.push(o); },
    createCanvas() {
      return {
        width: 0, height: 0,
        getContext() { return ctx; },
        toTempFilePathSync(o) { calls.exports.push(o); return '/tmp/work-card.jpg'; }
      };
    }
  };
  const fn = new Function('wx', 'canvas', 'globalThis', 'CONFIG', 'return (' + fnText + ');')(
    wx, {}, { __game: fakeGame }, { SHARE_IMG: SI });
  fn({ title: '作品', capture: true, kind: 'work', shareBg: { tag: 'work-bg' },
       shareLayout: SI.workLayout, query: 'lv=57&s=tangram7' });

  check('作品卡先画用户给的底图', calls.img.length === 1 && calls.img[0][0].tag === 'work-bg', calls.img.length);
  check('作品卡用纯白盖掉旧示例图案', calls.fill.some(f =>
    f[0] === SI.workLayout.clear.x * 2 && f[1] === SI.workLayout.clear.y * 2 &&
    f[2] === SI.workLayout.clear.w * 2 && f[3] === SI.workLayout.clear.h * 2), calls.fill);
  check('作品卡按当前关把图案画进同一画框（2 倍出图）', calls.puzzle.length === 1 &&
    calls.puzzle[0][0] === SI.workLayout.stage.cx * 2 &&
    calls.puzzle[0][1] === SI.workLayout.stage.cy * 2 &&
    calls.puzzle[0][2] === SI.workLayout.stage.w * 2, calls.puzzle[0]);
  check('走设计作品卡时不画 v0.105 旧程序化卡', calls.oldCard === 0, calls.oldCard);
  check('作品卡用 Canvas.toTempFilePathSync 导出临时文件给微信',
    calls.exports.length && sent.length === 1 && sent[0].imageUrl === '/tmp/work-card.jpg', sent[0]);
  check('导出参数按官方 5:4 口径（1000×800 jpg）', calls.exports[0] &&
    calls.exports[0].destWidth === 1000 && calls.exports[0].destHeight === 800 &&
    calls.exports[0].fileType === 'jpg', calls.exports[0]);

  calls.oldCard = 0; calls.img.length = 0; calls.exports.length = 0; sent.length = 0;
  fn({ title: '兜底', capture: true });
  check('非作品 capture 仍走 v0.105 程序化卡（不退回截屏）',
    calls.oldCard === 1 && calls.img.length === 0 && calls.exports.length === 1,
    { oldCard: calls.oldCard, exports: calls.exports.length });
}

/* ================================================================
 * D. 其他分享：右上角菜单 / 朋友圈统一封面
 * ================================================================ */
section('D. 其他分享统一主推封面');
{
  const payloadText = grabFn(mpSrc, 'var sharePayload = function () {');
  check('menu sharePayload 可提取', !!payloadText);
  const cfg = { SHARE: { work: 'IMG_WORK_01' }, SHARE_IMG: SI };
  const payload = new Function('CONFIG', 'shareInvite', 'return (' + payloadText + ');')(cfg, 'INV123');
  const o = payload();
  check('菜单转发带主推封面图', o.imageUrl === SI.cover, o.imageUrl);
  check('菜单转发仍带邀请码', o.query === 'iv=INV123', o.query);
  check('imageUrl 优先于后台图位（两者同传）', o.imageUrlId === 'IMG_WORK_01', o.imageUrlId);
  check('onShareAppMessage / onShareTimeline 都复用这一个 payload',
    mpSrc.indexOf('wx.onShareAppMessage(sharePayload)') >= 0 &&
    mpSrc.indexOf('wx.onShareTimeline(sharePayload)') >= 0);
}

/* ================================================================
 * E. 三端一致
 * ================================================================ */
section('E. 三端一致');
check('五份共享模块与源码语义一致', (() => {
  try {
    const out = execSync('node tools/sync.js --check', { cwd: ROOT, encoding: 'utf8' });
    return /11 份产物语义一致/.test(out);
  } catch (e) { return false; }
})());
check('工程描述版本 ≥ v0.140', V(JSON.parse(read('miniprogram/project.config.json')).description.match(/v\d+\.\d+/)[0]) >= V('v0.140'));

console.log('\n==== v0.140 验收：' + ok + '/' + (ok + fail) + ' 通过 ====');
if (fail) process.exit(1);
