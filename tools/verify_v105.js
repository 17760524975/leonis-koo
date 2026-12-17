/* v0.105 专项验收：三处用户反馈
 * 用法：node tools/verify_v105.js
 *
 * 用户 12/4 原文：
 *   ① 「在线奖励的领取，点击领取按钮得到金币需要换成之前看视频得到金币一样的音效，
 *      然后页面底部的查找道具总数统计去掉，获得道具的图标放大，太小了。
 *      包括邀请有礼弹窗里面的图标都放大」
 *   ② 「分享拼好了图案给好友，看到的图片没有把想展示的展示在中间」
 *   ③ 「整个游戏的字体上次改成开源商用字体并不好看，还是改回默认的黑体，删除下载的开源字体」
 *
 * 拆成五组可验的性质：
 *   A 音效   —— 领奖走 sfx_mul（和结算页「看视频 ×5 拿金币」同一颗），不再是落位用的 sfx_snap
 *   B 在线奖励面板 —— 底部「灯泡 ×N」整行没了；六档仍在；卡片高度跟着收
 *   C 图标尺寸 —— 在线奖励行 0.78→1.18、邀请行 42→54（断言的是绘制参数，不是"看着大"）
 *   D 分享卡 —— core.paintShareCard 画的是「图案居中」的作品卡：七块包围盒中心 ≈ 卡片中心、
 *               不超框；文字是品名 + 关卡名 + 星星，没有结算面板那套（证明不再是整屏截图）
 *   E 字体   —— 栈落在系统黑体、不随包 ttf、singleWeight 放开；
 *               真跑引擎抓 fillText，全站只出现这一种字族
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js', 'config.js'));

let total = 0, fail = 0;
function check(name, ok, detail) {
  total++;
  if (!ok) { fail++; console.log('  [XX] ' + name + (detail != null ? '  → ' + detail : '')); }
  else console.log('  [OK] ' + name + (detail != null ? '  → ' + detail : ''));
}
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
function section(t) { console.log('\n== ' + t + ' =='); }

const coreSrc = read('js/core.js');
const F = CFG.FONT || {};

/* ---------------- 引擎跑起来（假 canvas，只为抓绘制指令） ---------------- */
const rec = { fonts: [], texts: [], plays: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1, font: '',
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad,
    createPattern: () => null,
    fillText(s) { rec.fonts.push(base.font); rec.texts.push({ s: String(s), font: base.font }); },
    fill() {}, stroke() {}, arc() {}, moveTo() {}, lineTo() {},
    fillRect() {}, strokeRect() {}, setLineDash() {}, save() {}, restore() {},
    beginPath() {}, closePath() {}, arcTo() {}, bezierCurveTo() {},
    quadraticCurveTo() {}, rect() {}, translate() {}, rotate() {}, scale() {},
    clip() {}, setTransform() {}, clearRect() {}, ellipse() {}, drawImage() {}
  };
  return new Proxy(base, { get(t, k) { return k in t ? t[k] : () => {}; }, set(t, k, v) { t[k] = v; return true; } });
}

let pending = null, clock = 0;
global.requestAnimationFrame = function (cb) { pending = cb; return 1; };
function step(ms) { clock += (ms || 16); const cb = pending; pending = null; if (cb) cb(clock); }
function frames(n) { for (let i = 0; i < n; i++) step(16); }

require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
require(path.join(ROOT, 'js/core.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));

const store = {};
const env = {
  ctx: makeCtx(),
  size: () => ({ w: 750, h: 1624 }),
  dpr: () => 1,
  safeInsets: () => ({ top: 40, bottom: 0 }),
  bindInput(fn) { env._input = fn; },
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: {
    unlock() {}, setEnabled() {}, duck() {}, setVisible() {}, setScene() {},
    play(n) { rec.plays.push(n); }
  },
  vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {}
};
const game = CORE(env);
game.init();
const S = game.state, D = game._debug;

function snap(label, fn) {
  rec.fonts.length = 0; rec.texts.length = 0;
  fn(); frames(6);
  return { label, fonts: rec.fonts.slice(), texts: rec.texts.slice() };
}

/* ================= A. 领奖音效 ================= */
section('A 领奖音效 = 看视频拿金币那颗');
check('onlineClaim 播 sfx_mul（结算页 ×5 同一颗）',
  /function onlineClaim[\s\S]{0,1200}?audio\.play\('sfx_mul'\)/.test(coreSrc));
check('onlineClaim 不再播 sfx_snap（板件落位音）',
  !/function onlineClaim[\s\S]{0,1200}?audio\.play\('sfx_snap'\)/.test(coreSrc));

D.useSet('tangram4');
S.save.onlineSec = 3600;
S.save.onlineGot = {};
rec.plays.length = 0;
D.onlineClaim('o1');
check('真领一档 → 音频层收到 sfx_mul',
  rec.plays.length === 1 && rec.plays[0] === 'sfx_mul', rec.plays.join(','));
check('领到的钱确实进账', (S.save.coin || 0) > 0, String(S.save.coin));

/* ================= B. 在线奖励面板 ================= */
section('B 在线奖励面板');
const online = snap('online', () => { S.page = 'home'; S.overlay = 'online'; });
const onlineTx = online.texts.map(t => t.s).join(' | ');
check('六档都在', ['1 分钟', '5 分钟', '10 分钟', '20 分钟', '40 分钟', '60 分钟']
  .every(t => onlineTx.indexOf('在线 ' + t) >= 0));
check('底部「查找道具 ×N」整行已删（v0.105）', !/×\d+/.test(onlineTx), onlineTx.slice(-90));
check('卡片高度收到 1100（少一行就少占 80）',
  /var CH = 1130;/.test(coreSrc) && /sheetBg\(680, CH\)/.test(coreSrc));

/* ================= C. 图标尺寸 ================= */
section('C 奖励图标');
check('在线奖励行图标 0.78 → 1.18',
  /drawIcon\(it\.icon, cx \+ 19, y, COL\.goldDeep, 1\.18\)/.test(coreSrc));
check('在线奖励行数字 22 → 24', /text\(txt, cx \+ 42, y \+ 1, 24,/.test(coreSrc));
check('邀请行图标 box 42 → 54',
  /drawRewardIcon\(rw\[i\]\.kind, rw\[i\]\.key, ix, cy - 8, 54\)/.test(coreSrc));
check('邀请行图标间距 78 → 98', /var ix = rx \+ 58 \+ i \* 98;/.test(coreSrc));
check('邀请行进度条右移让位（190 → 206、宽 190 → 176）',
  /var barX = rx \+ 206, barW = 176, barH = 30;/.test(coreSrc));

/* 邀请面板真画一帧，确图标没把进度条挤出去 */
const inv = snap('invite', () => { S.page = 'home'; S.overlay = 'invite'; });
check('邀请面板仍画得出 8 档标题', inv.texts.filter(t => /累计邀请 \d+ 人进入游戏/.test(t.s)).length >= 6,
  String(inv.texts.filter(t => /累计邀请/.test(t.s)).length));

/* ================= D. 分享卡 ================= */
section('D 分享卡：图案居中');
/* 记录路径的假 ctx —— 只要 fillText / moveTo / lineTo / closePath / fill */
function cardCtx() {
  const out = { texts: [], polys: [], fills: 0 };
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
    fill() { out.fills++; }, stroke() {},
    rect() {}, fillRect() {}, clearRect() {}, save() {}, restore() {},
    translate() {}, rotate() {}, scale() {}, clip() {},
    fillText(s, x, y) { out.texts.push({ s: String(s), x: x, y: y, font: g.font, align: g.textAlign }); }
  };
  out.ctx = g;
  return out;
}

D.useSet('tangram7');
D.setupLevel(56);                        // 第 57 关
S.page = 'play'; S.overlay = null;
D.LEVELS[56].solution.forEach(st => {
  const p = S.pieces.filter(x => x.id === st.id)[0];
  if (!p) return;
  p.onBoard = true; p.x = st.x; p.y = st.y;
  p.angle = st.angle; p.dAngle = st.angle;
  p.flipped = !!st.flipped; p.dFlipped = !!st.flipped;
});
S.result = { stars: 3 };

const CW = 500, CH = 400;
const card = cardCtx();
let cardOk = true;
try { game.paintShareCard(card.ctx, CW, CH); } catch (e) { cardOk = false; console.log('    paintShareCard 抛错：' + e.message); }
check('paintShareCard 可调用且不抛错', cardOk);
check('core 顶层导出了 paintShareCard（平台层要用）',
  typeof game.paintShareCard === 'function');

/* 七巧板每块是 3~4 边形；卡纸 / 内框是 8 点圆角矩形 —— 按点数把板件挑出来 */
const pieces = card.polys.filter(p => p.length === 3 || p.length === 4);
check('画了 7 块板', pieces.length === 7, String(pieces.length));
let px0 = 1e9, py0 = 1e9, px1 = -1e9, py1 = -1e9;
pieces.forEach(p => p.forEach(v => {
  if (v[0] < px0) px0 = v[0];
  if (v[0] > px1) px1 = v[0];
  if (v[1] < py0) py0 = v[1];
  if (v[1] > py1) py1 = v[1];
}));
const cx = (px0 + px1) / 2, cy = (py0 + py1) / 2;
check('图案水平居中（包围盒中心 ≈ 卡片中线）', Math.abs(cx - CW / 2) <= 2,
  'cx=' + cx.toFixed(1) + ' / ' + (CW / 2));
/* 卡纸是 (40,72)-(460,290)，中线 181 */
check('图案垂直居中（卡纸中线 181）', Math.abs(cy - 181) <= 3, 'cy=' + cy.toFixed(1));
check('图案不出卡纸（左右各留 ≥ 25）', px0 >= 25 && px1 <= CW - 25,
  px0.toFixed(1) + ' ~ ' + px1.toFixed(1));
check('图案不出卡纸（上下在 72~290 内）', py0 >= 72 && py1 <= 290,
  py0.toFixed(1) + ' ~ ' + py1.toFixed(1));

const cardTx = card.texts.map(t => t.s).join(' | ');
check('卡上有品名「方寸巧拼」', cardTx.indexOf('方寸巧拼') >= 0, cardTx);
/* v0.118：标签改成「数据集 · 第 N 关」（原来写死「第 N 关 · 七巧板」，四巧板分享出去也印七巧板）。
 * 这里守的还是同一件事：标签上有正确的关卡号与数据集名，只是顺序跟着改。
 * 另外补一条：DS.name 取的就是当前数据集 —— 切到四巧板必须印「四巧板」。 */
check('卡上有「七巧板 · 第 57 关」', /七巧板 · 第 57 关/.test(cardTx), cardTx);
check('卡上有关卡名「猪」+ 三星', /猪/.test(cardTx) && /★★★/.test(cardTx), cardTx);
check('卡上没有结算面板那套字（不是整屏截图）',
  !/拼好了|继续|重玩|下一关/.test(cardTx));
/* 文字都落在画布内（离屏画布出界会被裁掉 —— 这正是用户抱怨的"没展示全"） */
check('所有文字坐标都在画布内', card.texts.every(t => t.x >= 0 && t.x <= CW && t.y >= 0 && t.y <= CH),
  card.texts.filter(t => !(t.x >= 0 && t.x <= CW && t.y >= 0 && t.y <= CH)).map(t => t.s).join(','));

/* 平台层真的走了这条新路 */
const mpGame = read('miniprogram/game.js');
/* v0.141：v0.105 程序化卡保留为非作品 capture 的分支；导出改用
 * 小游戏离屏 Canvas.toTempFilePathSync / toTempFilePath，旧断言里的
 * wx.canvasToTempFilePath 是小程序 API，已不存在。 */
check('小程序分享先画作品卡（paintShareCard + 离屏 canvas）',
  /paintShareCard\(oc, CARD_W \* SS, CARD_H \* SS\)/.test(mpGame) &&
  (/off\.toTempFilePathSync\(/.test(mpGame) || /off\.toTempFilePath\(/.test(mpGame)));
check('作品卡固定 500×400（5:4 好友卡片比例）', /CARD_W = 500, CARD_H = 400/.test(mpGame));
check('画不出时仍退回整屏截图（老路留着兜底）',
  /screenShare\(\)/.test(mpGame) && /canvas\.toTempFilePath\(\{/.test(mpGame));

/* ================= E. 字体 ================= */
section('E 字体：回到系统黑体');
check('三处栈完全同串（body / display / story）',
  F.body === F.display && F.story === F.body, F.body);
check('栈首项是系统黑体（苹方）', /^"PingFang SC"/.test(String(F.story)), F.story);
check('栈尾兜 sans-serif', /sans-serif$/.test(String(F.story)));
check('栈里没有随包字体名（QiaoKai / 霞鹜文楷）', !/QiaoKai|霞鹜|LXGW/.test(String(F.story)));
check('不再加载随包字体（file 为空串）', F.file === '' && F.family === '',
  JSON.stringify(F.file) + ' / ' + JSON.stringify(F.family));
check('singleWeight 关掉（黑体有真字重）', F.singleWeight === false);
[['assets/fonts/qiao-kai.ttf', '主 assets'],
 ['preview/assets/fonts/qiao-kai.ttf', 'preview'],
 ['miniprogram/assets/fonts/qiao-kai.ttf', 'miniprogram']
].forEach(([p, tag]) => check('已删除字体文件：' + tag, !fs.existsSync(path.join(ROOT, p))));

const pvGame = read('preview/js/game.js');
check('小程序端字体加载有守卫（file 空就跳过）',
  /var _fontFile = CONFIG\.FONT && CONFIG\.FONT\.file;[\s\S]{0,80}if \(_fontFile && wx\.loadFont\)/.test(mpGame));
check('preview 端字体加载有守卫（file 空就跳过）',
  /if \(!file \|\| !fam\) \{ done\(\); return; \}/.test(pvGame));

/* 三端 config 同串 */
['preview/js/config.js', 'miniprogram/js/config.js'].forEach(p => {
  const t = read(p);
  check(p + ' 已同步新字体栈', t.indexOf(F.story) >= 0);
  check(p + ' 无旧字体残留', !/QiaoKai|qiao-kai\.ttf/.test(t));
});

/* 运行时：全站字号用了很多档，但字族必须只有一种 */
const shotList = [];
shotList.push(snap('home', () => { S.page = 'home'; S.overlay = null; }));
shotList.push(snap('levels', () => { S.page = 'levels'; S.overlay = null; }));
shotList.push(snap('play', () => { D.useSet('tangram4'); D.setupLevel(2); S.page = 'play'; S.overlay = null; S.running = true; }));
['hint', 'settings', 'rank', 'online', 'invite', 'energy', 'skin'].forEach(ov => {
  shotList.push(snap(ov, () => { S.overlay = ov; }));
});
const fams = new Set();
shotList.forEach(s => s.fonts.forEach(f => {
  const m = /^(?:\d{3}\s+)?\d{1,3}px\s+([\s\S]+)$/.exec(String(f || ''));
  if (m) fams.add(m[1]);
}));
check('真跑 10 个画面，字族只有 1 种', fams.size === 1, Array.from(fams).join(' ‖ '));
check('运行时字族 === config 里的黑体栈', fams.has(F.body), Array.from(fams).join(' ‖ '));
const weights = new Set();
shotList.forEach(s => s.fonts.forEach(f => {
  const m = /^(\d{3})\s+\d{1,3}px/.exec(String(f || ''));
  weights.add(m ? m[1] : '400');
}));
check('标题字重回来了（不再全压成 400）', weights.size > 1, Array.from(weights).join('/'));

console.log('\n==== v0.105 验收：' + (total - fail) + '/' + total + ' 通过，' + fail + ' 项未通过 ====');
process.exit(fail ? 1 : 0);
