/* v0.118 专项验收：分享链路改造（cover/share/分享链路改造.md）
 * 用法：node tools/verify_v118.js
 *
 * 改造文档三件事 + 一件「不做就白做」的补全：
 *   1. 通关卡把「七巧板」写死了 —— 四巧板 36 关分享出去也印七巧板。
 *   2. 通关分享不带关卡参数 —— 卡上写「点开就拼这一关」，点开落回主页。
 *   3. 后台三个分享图位没接线 —— 邀请分享没有图，微信截游戏画面（露金币/倒计时）。
 *   4. 只带 query 不会自动跳关，必须有人解析并开这一关（文档第 2 条末尾那段）。
 *
 * 四组性质，能真跑的都真跑：
 *   A 通关卡标签    —— 两套题各画一张卡，标签分别是「四巧板 / 七巧板 · 第 N 关」
 *   B 分享参数      —— sharePattern 的标题与 query；game.js doShare 真的把 iv 与 lv/s 合并
 *   C 直达关卡      —— 启动页期间只登记、启动页收尾落到对的那一关、不收体力、不误掀半局
 *   D 图位          —— config 三个槽 + doInviteShare 传 imageUrlId 且不传 capture
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const C = require(path.join(ROOT, 'js/config.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));
const V = require('./vercmp');

let total = 0, fail = 0;
function check(name, ok, detail) {
  total++;
  if (!ok) { fail++; console.log('  [XX] ' + name + (detail != null ? '  → ' + detail : '')); }
  else console.log('  [OK] ' + name + (detail != null ? '  → ' + detail : ''));
}
function section(t) { console.log('\n== ' + t + ' =='); }
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

/* ---------------- 无头引擎骨架（与其他 verify 同构） ---------------- */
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
const shares = [];
function makeEnv(boot) {
  return {
    ctx: makeCtx(), tutorial: false, boot: !!boot,
    size: () => ({ w: 375, h: 812 }), dpr: () => 3,
    safeInsets: () => ({ top: 20, bottom: 0 }),
    bindInput() {},
    storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
    audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
    vibrate() {}, images: {}, onHide() {}, onShow() {},
    share(o) { shares.push(o || {}); }
  };
}

/* 把出厂的那份函数连text抓出来跑（不复制逻辑，跑的就是包里的代码） */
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

/* ================================================================
 * A. 通关卡：数据集名不许写死
 * ================================================================ */
section('A. 通关卡标签：四巧板印四巧板');
{
  const coreSrc = read('js/core.js');
  check('标签取 DS.name（不再写死「七巧板」）',
    /\(DS\.name \|\| '七巧板'\) \+ ' · 第 ' \+ \(state\.levelIdx \+ 1\) \+ ' 关'/.test(coreSrc));
  check('旧写法「第 N 关 · 七巧板」已删', coreSrc.indexOf("' 关 · 七巧板'") < 0);
  check('卡片上没有『来挑战一下』这句（改成点开就拼）',
    coreSrc.indexOf("txt('来挑战一下'") < 0 && coreSrc.indexOf("txtTrack('来挑战一下'") < 0);
}

/* 真画两张卡：四巧板 / 七巧板，各自的标签必须对 */
function cardCtx() {
  const out = { texts: [], polys: [], fills: [] };
  let cur = [];
  const g = {
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 1,
    textAlign: 'left', textBaseline: 'middle', globalAlpha: 1,
    shadowColor: '', shadowBlur: 0, shadowOffsetY: 0,
    measureText(s) { return { width: String(s).length * 12 }; },
    createLinearGradient: () => ({ addColorStop() {} }),
    beginPath() { cur = []; },
    moveTo(x, y) { cur.push([x, y]); },
    lineTo(x, y) { cur.push([x, y]); },
    arcTo() {}, closePath() { if (cur.length) out.polys.push(cur.slice()); },
    fill() { out.fills.push({ pts: cur.slice(), fill: String(g.fillStyle) }); },
    stroke() {},
    rect() {}, fillRect() {}, clearRect() {}, save() {}, restore() {},
    translate() {}, rotate() {}, scale() {}, clip() {},
    fillText(s, x, y) { out.texts.push({ s: String(s), x: x, y: y, align: g.textAlign }); }
  };
  out.ctx = g;
  return out;
}
function drawCard(setKey, lv, stars) {
  const env = makeEnv(false);
  const game = CORE(env);
  game.init(); step(16);
  const S = game.state, D = game._debug;
  D.useSet(setKey);
  D.setupLevel(lv - 1);
  S.page = 'play'; S.overlay = null;
  (D.LEVELS[lv - 1].solution || []).forEach(st => {
    const p = S.pieces.filter(x => x.id === st.id)[0];
    if (!p) return;
    p.onBoard = true; p.x = st.x; p.y = st.y;
    p.angle = st.angle; p.dAngle = st.angle;
    p.flipped = !!st.flipped; p.dFlipped = !!st.flipped;
  });
  S.result = { stars: stars };
  const rec = cardCtx();
  let err = null;
  try { game.paintShareCard(rec.ctx, 500, 400); } catch (e) { err = e; }
  const joined = rec.texts.map(t => t.s).join('');
  /* 板件用纯色填充（DS.pieces[id].color 是 #RRGGBB），卡纸是 rgba / 渐变。
   * 按填充色挑板件比按点数猜可靠 —— 四巧板的燕尾块是 5 边形，圆角卡纸的点数也不固定。 */
  const polys = rec.fills
    .filter(f => /^#[0-9A-Fa-f]{6}$/.test(f.fill))
    .map(f => f.pts);
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  polys.forEach(p => p.forEach(v => {
    if (v[0] < x0) x0 = v[0]; if (v[0] > x1) x1 = v[0];
    if (v[1] < y0) y0 = v[1]; if (v[1] > y1) y1 = v[1];
  }));
  return { rec, joined, err, polys, box: { x0, y0, x1, y1 },
    levelName: D.LEVELS[lv - 1].name || '' };
}
{
  const a4 = drawCard('tangram4', 12, 3);
  check('四巧板第 12 关的卡不抛错', !a4.err, a4.err && a4.err.message);
  check('四巧板 → 印「四巧板 · 第 12 关」',
    /四巧板 · 第 12 关/.test(a4.joined), a4.joined);
  check('四巧板卡片上不出现「七巧板」', a4.joined.indexOf('七巧板') < 0);

  const a7 = drawCard('tangram7', 57, 2);
  check('七巧板 → 印「七巧板 · 第 57 关」',
    /七巧板 · 第 57 关/.test(a7.joined), a7.joined);

  /* 底部 CTA 改成疏排的「点开就拼这一关」—— 逐字画，拼起来要连成一句 */
  check('底部文案是「点开就拼这一关」', /点开就拼这一关$/.test(a4.joined), a4.joined);
  const cta = a4.rec.texts.slice(-7);
  const ctaCx = (cta[0].x + cta[cta.length - 1].x) / 2;
  check('CTA 疏排后仍水平居中（7 字中线 ≈ 250）', Math.abs(ctaCx - 250) <= 12,
    'cx=' + ctaCx.toFixed(1) + '，首字 x=' + cta[0].x.toFixed(1));
  check('CTA 字距拉开了（不是原样挤在一起）',
    (cta[1].x - cta[0].x) > 12 + 3, '步进 ' + (cta[1].x - cta[0].x).toFixed(1) + 'px');

  /* 图案区按 pad=0.02 内缩 12：最紧的一边距卡纸 12（旧版左右留 30） */
  const b = a4.box;
  const pad = Math.min(b.x0 - 40, 460 - b.x1, b.y0 - 72, 290 - b.y1);
  check('图案吃满卡纸（最紧一边内缩 = 12，旧版 24/30）', Math.abs(pad - 12) <= 0.8,
    'pad=' + pad.toFixed(2));
  check('图案不出卡纸', b.x0 >= 40 && b.x1 <= 460 && b.y0 >= 72 && b.y1 <= 290,
    b.x0.toFixed(1) + '~' + b.x1.toFixed(1) + ' / ' + b.y0.toFixed(1) + '~' + b.y1.toFixed(1));
  check('两套题都画满 4/7 块',
    a4.polys.length === 4 && a7.polys.length === 7,
    a4.polys.length + ' / ' + a7.polys.length);
}

/* ================================================================
 * B. 分享参数：标题 + query
 * ================================================================ */
section('B. 分享参数：标题说清楚，query 带得动');
const mpSrc = read('miniprogram/game.js');
const pvSrc = read('preview/js/game.js');
{
  const env = makeEnv(false);
  const game = CORE(env);
  game.init(); step(16);
  const S = game.state, D = game._debug;
  D.useSet('tangram7');
  D.setupLevel(43);
  S.page = 'play'; S.result = { stars: 2 };
  shares.length = 0;
  D.sharePattern();
  const o = shares[0] || {};
  check('分享被唤起一次', shares.length === 1, 'shared=' + shares.length);
  check('标题是「点开就拼」而不是「来挑战一下」', /点开就拼/.test(o.title || ''), o.title);
  check('标题仍带关卡名与星级', /★★/.test(o.title || '') && (o.title || '').indexOf(D.LEVELS[43].name) >= 0,
    o.title);
  check('query 带关卡号（lv=44）', /(^|&)lv=44(&|$)/.test(o.query || ''), o.query);
  check('query 带数据集（s=tangram7，两套题的同一关号是两道不同的题）',
    /(^|&)s=tangram7(&|$)/.test(o.query || ''), o.query);
  check('作品卡仍要截图（capture:true）', o.capture === true);

  /* 没星星时标题不留孤零零的逗号 */
  S.result = { stars: 0 };
  shares.length = 0;
  D.sharePattern();
  check('零星时标题不带多余逗号', !/，点开就拼/.test(shares[0].title), shares[0].title);
}
{
  /* game.js 的 doShare：把出厂那份函数拉出来，喂假 wx 真跑一遍 */
  const fnText = grabFn(mpSrc, 'share: function (opt) {');
  check('能从 game.js 取出 share 函数', !!fnText);
  function runShare(opt) {
    const sent = [];
    const wx = { shareAppMessage(o) { sent.push(o); } };
    const canvas = {};
    const fn = new Function('wx', 'canvas', 'globalThis', 'CONFIG', 'return (' + fnText + ');')(
      wx, canvas, {}, { SHARE_IMG: {} });
    fn(opt);
    return sent[0] || null;
  }
  let o = runShare({ title: 't', invite: 'AB12CD', query: 'lv=5&s=tangram4' });
  check('邀请码与关卡参数合并（不是二选一）',
    o && o.query === 'iv=AB12CD&lv=5&s=tangram4', o && o.query);
  o = runShare({ title: 't', query: 'lv=5&s=tangram4' });
  check('没有邀请码时只带关卡参数', o && o.query === 'lv=5&s=tangram4', o && o.query);
  o = runShare({ title: 't', invite: 'AB12CD' });
  check('没有关卡参数时只带邀请码', o && o.query === 'iv=AB12CD', o && o.query);
  o = runShare({ title: 't' });
  check('两者都没有时干脆不带 query 字段', o && !('query' in o), JSON.stringify(o));
  o = runShare({ title: 't', imageUrlId: 'IMG_001' });
  check('图位编号透传给 shareAppMessage', o && o.imageUrlId === 'IMG_001', JSON.stringify(o));
  o = runShare({ title: 't' });
  check('没配图位时不多传一个空字段', o && !('imageUrlId' in o), JSON.stringify(o));

  /* 作品卡这条路要给 capture 一块离屏画布；这里让它失败 → 退到整屏截图 → 仍然带 query */
  const sent2 = [];
  const wx2 = {
    shareAppMessage(o2) { sent2.push(o2); },
    createCanvas() { return null; },          // 拿不到画布 = 画不出作品卡
    canvasToTempFilePath() {}
  };
  const cv2 = {
    width: 750, height: 1624,
    toTempFilePath(o2) { o2.success({ tempFilePath: '/tmp/screen.png' }); }
  };
  const fn2 = new Function('wx', 'canvas', 'globalThis', 'CONFIG', 'return (' + fnText + ');')(
    wx2, cv2, {}, { SHARE_IMG: {} });
  fn2({ title: 't', capture: true, query: 'lv=3&s=tangram4' });
  const o2 = sent2[0] || {};
  check('兜底整屏截图时 query 没丢',
    !!o2.imageUrl && o2.query === 'lv=3&s=tangram4', JSON.stringify(o2));
}

/* ================================================================
 * C. 直达关卡：从卡片落到这一关
 * ================================================================ */
section('C. 直达关卡：启动页排队，收尾落点');
{
  const coreSrc = read('js/core.js');
  check('core 顶层导出 openSharedLevel（产品路径，不是验收钩子）',
    /\n      openSharedLevel: openSharedLevel,/.test(coreSrc));
  check('启动页出口改走 bootLanding()（切页仍只有一个触发点）',
    /bt\.doneT >= tailMs\) \{ bt\.view = 1; bootLanding\(\); \}/.test(coreSrc));
  check('不走 openLevel（拉新入口不设体力门票）',
    !/function jumpTo[\s\S]{0,600}?openLevel\(/.test(coreSrc));
}
{
  /* 冷启动：启动页期间不能抢跑，收尾才落到对的那一关 */
  const env = makeEnv(true);
  const game = CORE(env);
  game.init(); step(16);
  const S = game.state, D = game._debug;
  check('从启动页开始', S.page === 'boot');
  const energy0 = S.save.energy;
  const ok = game.openSharedLevel('tangram7', '44');
  check('启动页期间登记待办但不动页', ok === true && S.page === 'boot' &&
    S.jump && S.jump.lv === 44, JSON.stringify(S.jump));
  S.boot.ended = true; S.boot.p = 1;
  let guard = 0, t = 0;
  while (S.page === 'boot' && guard++ < 400) { step(16); t += 16; }
  check('启动页收尾直接落到对局页（不再先回主页）', S.page === 'play', '页=' + S.page + ' / ' + t + 'ms');
  check('数据集已切到 tangram7', S.setKey === 'tangram7', S.setKey);
  check('落点是第 44 关', S.levelIdx === 43, String(S.levelIdx + 1));
  check('盘面就是这一关（板数 7）', S.pieces.length === 7, String(S.pieces.length));
  check('不收体力（票外入口）', S.save.energy === energy0, energy0 + ' → ' + S.save.energy);
  check('有待办时待办被消费掉（不会下一次启动又跳）', S.jump === null, JSON.stringify(S.jump));
  check('给了一句落地提示', !!S.toast && /44/.test(S.toast.text), S.toast && S.toast.text);
}
{
  /* 没有待办：照旧回主页 —— 这条必须仍然成立，否则所有正常启动都会掉进第 1 关 */
  const env = makeEnv(true);
  const game = CORE(env);
  game.init(); step(16);
  const S = game.state;
  S.boot.ended = true; S.boot.p = 1;
  let guard = 0;
  while (S.page === 'boot' && guard++ < 400) step(16);
  check('没带分享参数 → 回主页', S.page === 'home', '页=' + S.page);
}
{
  /* 越界与脏参数 */
  const env = makeEnv(false);
  const game = CORE(env);
  game.init(); step(16);
  const S = game.state, D = game._debug;
  D.useSet('tangram4');
  S.page = 'home';
  game.openSharedLevel('tangram4', '999');
  check('关卡号超出本套题 → 夹到最后一关', S.levelIdx === D.LEVELS.length - 1,
    'idx=' + S.levelIdx + ' / 共 ' + D.LEVELS.length);
  S.page = 'home';
  check('lv=0 → 不受理', game.openSharedLevel('tangram4', '0') === false);
  check('lv=abc → 不受理', game.openSharedLevel('tangram4', 'abc') === false);
  check('脏参数不改页', S.page === 'home', S.page);
  S.page = 'home';
  game.openSharedLevel('', '5');
  check('不带 s 时留在当前数据集', S.setKey === 'tangram4' && S.levelIdx === 4,
    S.setKey + ' / ' + (S.levelIdx + 1));
}
{
  /* 热启动：已经在同一关 → 不许把半局掀了（重开会把 elapsed 归零） */
  const env = makeEnv(false);
  const game = CORE(env);
  game.init(); step(16);
  const S = game.state, D = game._debug;
  D.useSet('tangram4');
  S.page = 'home';
  game.openSharedLevel('tangram4', '8');
  S.elapsed = 12.5;
  const before = { idx: S.levelIdx, el: S.elapsed };
  S.page = 'play';
  game.openSharedLevel('tangram4', '8');
  check('重复点同一关不重置这一局', S.levelIdx === before.idx && S.elapsed === before.el,
    'elapsed ' + before.el + ' → ' + S.elapsed);
  game.openSharedLevel('tangram4', '9');
  check('点另一关则正常切换', S.levelIdx === 8 && S.elapsed === 0,
    'idx=' + S.levelIdx + ' elapsed=' + S.elapsed);
  /* 热启动最常见的场景：人还在结算面板上就点了分享卡 */
  S.overlay = 'result'; S.win = S.win || { t: 0 };
  game.openSharedLevel('tangram4', '10');
  check('从结算面板落地新关：浮层被关掉（不会出现「新盘面 + 旧结算卡」）',
    S.overlay === null, String(S.overlay));
}
{
  /* game.js 真的把 query 交进去了，且冷/热启动共用一套解析 */
  const fnText = grabFn(mpSrc, 'var applyLaunchQuery = function (query) {');
  check('能从 game.js 取出 applyLaunchQuery', !!fnText);
  const calls = [];
  const fakeGame = {
    bindInvite(c) { calls.push('iv:' + c); },
    openSharedLevel(s, lv) { calls.push('lv:' + s + '/' + lv); }
  };
  const fn = new Function('game', 'return (' + fnText + ');')(fakeGame);
  fn({ iv: 'AB12CD', lv: '44', s: 'tangram7' });
  check('一次落地同时处理邀请码与关卡',
    calls.join(',') === 'iv:AB12CD,lv:tangram7/44', calls.join(','));
  calls.length = 0;
  fn({ iv: 'AB12CD' });
  check('只有邀请码时不碰关卡', calls.join(',') === 'iv:AB12CD', calls.join(','));
  calls.length = 0;
  fn({ lv: '9', s: 'tangram4' });
  check('只有关卡时不碰邀请', calls.join(',') === 'lv:tangram4/9', calls.join(','));
  calls.length = 0;
  fn(null); fn({});
  check('空参数不崩也不误触发', calls.length === 0, calls.join(','));
  check('冷启动与热启动共用一个解析函数',
    /applyLaunchQuery\(_lo && _lo\.query\)/.test(mpSrc) &&
    /wx\.onShow\(function \(res\) \{ applyLaunchQuery\(res && res\.query\); \}\)/.test(mpSrc));
}

/* ================================================================
 * D. 后台图位
 * ================================================================ */
section('D. 图位：三个槽 + invite 走 imageUrlId');
{
  check('config 有 SHARE 三个槽', C.SHARE && 'invite' in C.SHARE && 'work' in C.SHARE && 'theme' in C.SHARE,
    JSON.stringify(C.SHARE));
  check('三个槽默认留空（未上传 = 退回微信默认，不报错）',
    C.SHARE.invite === '' && C.SHARE.work === '' && C.SHARE.theme === '',
    JSON.stringify(C.SHARE));

  const env = makeEnv(false);
  const game = CORE(env);
  game.init(); step(16);
  const S = game.state, D = game._debug;

  shares.length = 0;
  const keep = C.SHARE.invite;
  C.SHARE.invite = '';
  S.inviteCd = 0;
  D.doInviteShare();
  const o0 = shares[0] || {};
  check('图位没配时不硬塞空编号', !('imageUrlId' in o0) || o0.imageUrlId === '',
    JSON.stringify(o0));
  check('邀请分享不传 capture（没有 imageUrl，图位才生效）', !('capture' in o0), JSON.stringify(o0));
  check('邀请分享有自己的标题（不再用默认「一起来拼图」）',
    o0.title === '缺的那块，留给你', o0.title);

  C.SHARE.invite = 'IMG_INVITE_01';
  shares.length = 0;
  S.inviteCd = 0;
  D.doInviteShare();
  const o1 = shares[0] || {};
  check('配了图位就带上编号', o1.imageUrlId === 'IMG_INVITE_01', JSON.stringify(o1));
  C.SHARE.invite = keep;
}
{
  /* 官方规则：imageUrl 与 imageUrlId 同时存在时 imageUrl 优先。
   * 所以「作品卡（capture）」与「图位」不会互相打架 —— 这条是接线的前提，钉住它。 */
  const fnText = grabFn(mpSrc, 'share: function (opt) {');
  const sent = [];
  const wx = {
    shareAppMessage(o) { sent.push(o); },
    createCanvas() { return null; }
  };
  const cv = { width: 750, height: 1624, toTempFilePath(o) { o.success({ tempFilePath: '/tmp/a.png' }); } };
  const fn = new Function('wx', 'canvas', 'globalThis', 'CONFIG', 'return (' + fnText + ');')(
    wx, cv, {}, { SHARE_IMG: {} });
  fn({ title: 't', capture: true, imageUrlId: 'IMG_WORK_01', query: 'lv=2&s=tangram7' });
  const o = sent[0] || {};
  check('作品卡拿到 imageUrl 时图位编号同时在场（平台按 imageUrl 优先，动态卡不被顶掉）',
    !!o.imageUrl && o.imageUrlId === 'IMG_WORK_01', JSON.stringify(o));
}

/* ================================================================
 * E. 三端一致 / 版本
 * ================================================================ */
section('E. 三端一致 / 版本');
check('版本号 ≥ v0.118', V(C.version) >= V('v0.118'), C.version);
{
  const P = require('./lib/pack.js');
  const files = ['config.js', 'core.js', 'geom.js', 'judge.js', 'levels.js'];
  const bad = [];
  files.forEach(f => {
    const src = read('js/' + f);
    const want = P.strip(src);
    const h = ['preview/js', 'miniprogram/js'].map(d => {
      const cur = read(d + '/' + f);
      return P.strip(cur) === P.strip(want)
        ? crypto.createHash('md5').update(cur).digest('hex') : 'MISMATCH';
    });
    if (h[0] === 'MISMATCH' || h[0] !== h[1]) bad.push(f + ':' + h.join('/'));
  });
  check('五个共享模块两包产物一致且等于 strip(源码)', bad.length === 0, bad.join(' '));
}
{
  const pkg = JSON.parse(read('miniprogram/project.config.json'));
  check('工程描述跟着版本走', String(pkg.description || '').indexOf(C.version) >= 0,
    String(pkg.description || '').slice(0, 40));
}
/* preview 端也把 query 带上 —— 网页预览是验收现场，落地链路要能在这里复现 */
check('preview 分享链接带 query，且启动时解析 lv/s（浏览器里能复现落地）',
  /if \(opt\.query\) qs\.push\(opt\.query\)/.test(pvSrc) &&
  /_lq\.get\('lv'\)/.test(pvSrc) && /game\.openSharedLevel\(_lq\.get\('s'\)/.test(pvSrc));

console.log('\n==== v0.118 验收：' + (total - fail) + '/' + total + ' 通过，' + fail + ' 项未通过 ====');
process.exit(fail ? 1 : 0);
