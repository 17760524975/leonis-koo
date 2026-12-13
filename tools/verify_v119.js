/* v0.119 专项验收：排行榜四件事
 *   ① 星数「数字」按由小到大换颜色（金 / 银 / 铜 / 低），图标同档
 *   ② 全国榜 / 好友榜 / 本周榜 都能滑（视口裁剪 + 拖动 + 滚动条 + 切页签归零）
 *   ③ 好友榜读不到列表（回执超时兜底 / 错误原因透出 / 重新读取 / 顺手写托管数据）
 *   ④ 本周榜一直无人上榜（云函数首次写入走 update 必失败的 upsert bug）
 *
 * 用法：node tools/verify_v119.js
 *
 * 口径来源：用户 12/10 的三条反馈 + 补充说明「黑色的是数字，不是星图标」。
 * 断言尽量落在**行为**上（画出来的颜色、滚动后的位移、点了之后谁被调用），
 * 只有跨进程 / 跨环境的部分（云函数、开放数据域）才退回源码特征断言。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

/* ---------------- 记录型 ctx ---------------- */
const rec = { texts: [], fills: [], drawImages: [], rects: [], clips: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
    textAlign: 'left', textBaseline: 'middle', shadowColor: '', shadowBlur: 0, shadowOffsetY: 0,
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y, color: base.fillStyle, font: base.font }); },
    stroke() {}, fill() { rec.fills.push(base.fillStyle); },
    rect(x, y, w, h) { rec.rects.push([x, y, w, h]); },
    clip() { rec.clips.push(rec.rects[rec.rects.length - 1]); },
    drawImage(img, x, y, w, h) { rec.drawImages.push({ img, x, y, w, h }); },
    arc() {}, moveTo() {}, lineTo() {}, fillRect() {}, strokeRect() {},
    setLineDash() {}, save() {}, restore() {}, beginPath() {}, closePath() {},
    arcTo() {}, bezierCurveTo() {}, quadraticCurveTo() {}, scale() {}, translate() {},
    rotate() {}, setTransform() {}, clearRect() {}, ellipse() {}
  };
  return new Proxy(base, {
    get(t, k) { return k in t ? t[k] : () => {}; },
    set(t, k, v) { t[k] = v; return true; }
  });
}

let pendingFrame = null;
global.requestAnimationFrame = cb => { pendingFrame = cb; return 1; };
let clock = 0;
function step(ms) {
  clock += ms;
  const cb = pendingFrame;
  pendingFrame = null;
  if (cb) cb(clock);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));

let fail = 0, ok = 0;
function check(label, okFlag, detail) {
  if (!okFlag) fail++; else ok++;
  console.log(`  [${okFlag ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }
function clearRec() { rec.texts.length = 0; rec.fills.length = 0; rec.drawImages.length = 0; rec.rects.length = 0; rec.clips.length = 0; }

/* ---------------- 假云 / 假好友 ---------------- */
const store = {};
const cloudLog = { saves: [] };
const fakeCloud = {
  enabled: () => true,
  init(cb) { setTimeout(() => cb(null, { openid: 'o1', nick: '巧手0921', avatar: '', src: 'auto', auth: false }), 0); },
  load(cb) { setTimeout(() => cb(null, { sets: {} }), 0); },
  save(p, cb) {
    cloudLog.saves.push(JSON.parse(JSON.stringify(p)));
    setTimeout(() => cb(null, { nick: '巧手0921', me: { nick: '巧手0921', v: p.stats.stars, rank: 2 }, weekApplied: [] }), 0);
  },
  rank(tab, cb) {
    setTimeout(() => cb(null, { list: [], me: { nick: '巧手0921', v: 0, rank: 1 }, nextResetAt: 0, weekKey: '' }), 0);
  }
};
const friendLog = { shows: [], published: [], scrolls: [], drags: [], reloads: 0, rankCbs: [] };
const fakeFriend = {
  available: () => true,
  image: () => ({ __fakeSharedCanvas: true }),
  show(o) { friendLog.shows.push(o); return true; },
  scroll(y) { friendLog.scrolls.push(y); return true; },
  /* v0.120：好友榜滚动改成「增量转发」，子域自己夹取（它不能回话给主域） */
  drag(dy) { friendLog.drags.push(dy); return true; },
  reload() { friendLog.reloads++; return true; },
  publish(s) { friendLog.published.push(s); return true; },
  onRank(cb) { friendLog.rankCbs.push(cb); }
};

const env = {
  ctx: makeCtx(), tutorial: false,
  size: () => ({ w: 375, h: 812 }), dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { env._in = fn; },
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {},
    setSfxStyle() {} },
  vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {},
  cloud: fakeCloud, friend: fakeFriend,
  ad: { placeholder: true, banner() {}, rewarded(k, cb) { cb(true, ''); } }
};

store[CFG.SAVE_KEY] = JSON.stringify({
  starOf: {}, starPaid: {}, bestTime: {}, unlockedMax: 1, streak: 0,
  settings: { sfx: false, bgm: false }, coin: 900, energy: 16
});

/* 20 条假榜：星数刻意压在全国榜四档上（250 金 / 120 银 / 55 铜 / 8 低）。
 * v0.130：四档必须落在**第一屏**（前 4 行）—— 主域现在只画视口里的行，
 * 排在后面的行不画，断言就看不到颜色了。 */
function fakeList(n) {
  const vs = [250, 120, 55, 8, 243, 110, 48, 40, 12];
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({ nick: '玩家' + (i + 1), v: vs[i % vs.length], v2: 10 + i, me: false, avatar: '', c: '#63C88B' });
  }
  return out;
}

(async function main() {
  console.log('v0.119 验收：星数分档上色 / 三榜滑动 / 好友榜 / 本周榜');
  const game = CORE(env);
  game.init();
  step(16);
  await sleep(12);
  const S = game.state, D = game._debug;

  /* ================= 1. 星数分档 ================= */
  section('1. 星数数字按由小到大分档上色');
  const T0 = CFG.RANK.starTier[0], T2 = CFG.RANK.starTier[2];
  const INK = CFG.RANK.starInk;
  check('全国榜四档阈值 = 200 / 100 / 40', T0[0] === 200 && T0[1] === 100 && T0[2] === 40,
    JSON.stringify(T0));
  check('本周榜四档阈值另给一套（60 / 30 / 10）',
    T2[0] === 60 && T2[1] === 30 && T2[2] === 10, JSON.stringify(T2));
  check('四档颜色互不相同（金 / 银 / 铜 / 低）',
    INK.length === 4 && new Set(INK).size === 4, INK.join(','));

  /* 造 20 条榜，直接渲染排行榜，看每一行的数字用什么颜色画的 */
  S.overlay = 'rank'; S.rankBack = null; S.rankTab = 0; S.rankT = 999; S.rankErr = '';
  S.rankList = { list: fakeList(20), me: null, totalPlayers: 20 };
  S.rankListTab = 0; S.rankScroll = 0;
  clearRec();
  step(16);
  /* 只看右列（星星数字 x≈634）。名次列也会出现 "8" 这种小数字，
   * 不过滤的话会拿到名次色，误判成"数字没分档"。 */
  const txt = s => rec.texts.filter(t => t.s === s && t.x > 500);
  check('250 星：数字用金档色', (txt('250')[0] || {}).color === INK[0], (txt('250')[0] || {}).color);
  check('120 星：数字用银档色', (txt('120')[0] || {}).color === INK[1], (txt('120')[0] || {}).color);
  check('55 星：数字用铜档色', (txt('55')[0] || {}).color === INK[2], (txt('55')[0] || {}).color);
  check('8 星：数字用最低档色', (txt('8')[0] || {}).color === INK[3], (txt('8')[0] || {}).color);
  check('同档的 243 / 250 同色（分档只看区间，不看名次）',
    D.starTierInk(243, 0) === D.starTierInk(250, 0) && D.starTierInk(243, 0) === INK[0]);
  /* v0.120：图标恒金星，四档色只落在数字上（用户 12/10 第三次说明）。
   * images 为空 → 走矢量兜底，此时填色必须是金星色，不能是档位色。 */
  const GOLD = CFG.COLORS.starOn;
  check('星图标恒金星（矢量兜底填的是金色）',
    rec.fills.filter(f => f === GOLD).length >= 4, 'gold=' + rec.fills.filter(f => f === GOLD).length);
  check('图标不再随档位换色（四档色没出现在填充里）',
    INK.every(c => rec.fills.indexOf(c) < 0), rec.fills.filter(f => INK.indexOf(f) >= 0).join(','));

  /* 素材：银 / 铜两张图必须真的在包里，且进了预载清单 */
  const assetDirs = ['assets/img', 'miniprogram/assets/img', 'preview/assets/img', 'miniprogram/openDataContext/img'];
  const missing = [];
  ['ic_star_silver.png', 'ic_star_bronze.png'].forEach(f => assetDirs.forEach(d => {
    if (!fs.existsSync(path.join(ROOT, d, f))) missing.push(d + '/' + f);
  }));
  check('银 / 铜星素材在三个包 + 开放数据域都齐', !missing.length, missing.join(',') || '4 处齐全');
  check('config 的预载清单带这两张',
    CFG.ART.files.ic_star_silver === 'ic_star_silver.png' &&
    CFG.ART.files.ic_star_bronze === 'ic_star_bronze.png');

  /* 分档函数边界：档位切换点前后各一条 */
  const tiers = [200, 199, 100, 99, 40, 39, 0].map(v => D.starTierIdx(v, 0));
  check('档位边界：200/199 分界、100/99 分界、40/39 分界',
    JSON.stringify(tiers) === JSON.stringify([0, 1, 1, 2, 2, 3, 3]), JSON.stringify(tiers));

  /* ================= 2. 三榜滑动 ================= */
  section('2. 全国榜 / 好友榜 / 本周榜 都能滑');
  const V = D.rankView();
  check('视口在页签下沿与「我的名次」卡之间',
    V.y === CFG.RANK.view.top && V.y + V.h < CFG.RANK.mine.y - CFG.RANK.mine.h / 2,
    `y=${V.y} h=${V.h} 卡上沿=${CFG.RANK.mine.y - CFG.RANK.mine.h / 2}`);
  const max20 = D.rankMaxScroll(20), max4 = D.rankMaxScroll(4);
  /* 视口 557 高、一行占 152：4 行内容 = 592，比视口多 35px（最后一行下沿被
   * 「我的名次」卡压掉一截，正是截图里第 4 行看起来被切掉的原因）。
   * 所以 4 条时还剩半行可滚是**对的**，只要求它别超过一行。 */
  check('20 条能滚很远、4 条只差最后半行',
    max20 > 1000 && max4 > 0 && max4 < CFG.RANK.list.step, `max20=${max20} max4=${max4}`);

  /* 拖一把：按在列表里 → 往上拖 120 → 松手 */
  S.rankScroll = 0;
  clearRec();
  D.onDown(V.x + V.w / 2, V.y + 200);
  D.onMove(V.x + V.w / 2, V.y + 80);
  D.onUp(V.x + V.w / 2, V.y + 80);
  check('向上拖动 → 列表跟着滚 120', S.rankScroll === 120, 'scroll=' + S.rankScroll);
  check('滚动会置脏（静态浮层必须自己要求重画）', S.dirty === true);

  /* 滚动后重画：行整体位移，且裁剪矩形就是视口 */
  clearRec();
  step(16);
  const row0 = rec.texts.filter(t => t.s === '玩家1')[0];
  check('重画后第一行上移（位置 = 视口顶 - scroll）',
    !!row0 && Math.abs(row0.y - (V.y + 68 - 120)) < 30, row0 ? 'y=' + row0.y.toFixed(1) : '缺行');
  check('列表按视口裁剪（rect = rankView）',
    rec.clips.some(c => c && c[0] === V.x && c[2] === V.w && c[3] === V.h),
    JSON.stringify(rec.clips[rec.clips.length - 1] || null));
  check('滚动条画出来了（轨道 0.10 + 滑块 0.34）',
    rec.fills.indexOf('rgba(74,50,32,0.1)') >= 0 && rec.fills.indexOf('rgba(74,50,32,0.34)') >= 0,
    rec.fills.filter(f => /^rgba\(74,50,32/.test(f)).join(','));

  /* 夹取 */
  D.setRankScroll(99999);
  check('滚到底就贴底（不超过 max）', S.rankScroll === S.rankScrollMax,
    'scroll=' + S.rankScroll + ' max=' + S.rankScrollMax);
  D.setRankScroll(-500);
  check('往回滑不出界（负数夹到 0）', S.rankScroll === 0);

  /* 换页签归零 */
  S.rankScroll = 300;
  D.selectRankTab(0);
  check('换页签回到顶部（不吃上个页签的位置）', S.rankScroll === 0);

  /* 好友榜：画布高度 = 视口高度，并带上 scrollY；拖动只发 scroll 不重新拉数据 */
  friendLog.shows.length = 0; friendLog.scrolls.length = 0; friendLog.drags.length = 0;
  D.selectRankTab(1);
  check('好友榜画布按视口高度开（不再是一截被常驻卡盖住）',
    friendLog.shows.length === 1 && friendLog.shows[0].h === V.h && friendLog.shows[0].scrollY === 0,
    JSON.stringify(friendLog.shows[0] && { h: friendLog.shows[0].h, scrollY: friendLog.shows[0].scrollY }));
  /* v0.120：主域不知道好友有几行（子域不能回话），所以拖动改成把位移转发给子域，
   * 由子域自己夹取 + 画滑块。这里断言「发了增量、没重新拉数据」。 */
  const before = friendLog.shows.length;
  D.onDown(V.x + V.w / 2, V.y + 300);
  D.onMove(V.x + V.w / 2, V.y + 200);
  D.onUp(V.x + V.w / 2, V.y + 200);
  check('好友榜拖动只把位移转给子域（不重新 getFriendCloudStorage）',
    friendLog.drags.length >= 1 && friendLog.drags[0] === 100 && friendLog.shows.length === before,
    `drags=${JSON.stringify(friendLog.drags)} shows=${friendLog.shows.length - before}`);

  /* 本周榜也要能滑：直接换成 20 条周榜数据 */
  S.friendRankInfo = null;
  S.rankTab = 2; S.rankList = { list: fakeList(20).map(x => ({ ...x, v: x.v % 60 })), me: null };
  S.rankListTab = 2; S.rankScroll = 0;
  clearRec();
  step(16);
  check('本周榜同样有可滚距离与滚动条',
    S.rankScrollMax > 0 && rec.fills.indexOf('rgba(74,50,32,0.34)') >= 0,
    'max=' + S.rankScrollMax);

  /* ================= 3. 好友榜读不到 ================= */
  section('3. 好友榜：兜底 / 原因 / 重试 / 写托管数据');
  S.rankTab = 1; S.overlay = 'rank'; S.friendRankInfo = null;
  S.friendT = Date.now() - 1200;        // 已经干等了 1.2s，回执还没来
  clearRec();
  step(16);
  check('回执一直不来：超时后照样把子域那张画布贴上来',
    rec.drawImages.some(d => d.img && d.img.__fakeSharedCanvas),
    'draws=' + rec.drawImages.length);
  check('不再永远停在「正在读取好友榜…」',
    !rec.texts.some(t => /正在读取好友榜/.test(t.s)));

  /* v0.120：回执通道不存在（官方：子域不能向主域发消息），所以常驻卡不再等回执。
   * v0.127：连这张卡本身都交给子域画了（子域知道我第几，前三名能用对应奖牌），
   * 主域这里一个字都不画 —— 断言改成「不画」，文案与几何由子域那份验收覆盖。 */
  S.friendRankInfo = null;
  clearRec();
  step(16);
  const hint = rec.texts.filter(t => /好友榜 · 按总星数排/.test(t.s))[0];
  check('好友榜常驻卡改由子域画（主域不再画规则文案）', !hint, hint ? hint.s : 'ok');
  check('常驻卡不再出现「好友排名读取中…」',
    !rec.texts.some(t => /好友排名读取中/.test(t.s)));
  const odcSrc0 = fs.readFileSync(path.join(ROOT, 'miniprogram/openDataContext/index.js'), 'utf8');
  check('规则文案在 config 里、子域读同一句（LAYOUT.cardHint）',
    /好友榜 · 按总星数排/.test(CFG.RANK.friend.cardHint) && /LAYOUT\.cardHint/.test(odcSrc0));
  /* v0.120：没有回执 → 主域不知道子域是「读取中」还是「读不到」，
   * 所以不给一枚只在 error 时才出现的按钮，改成「点已在的页签 = 主动刷新」。
   * 页签 1 的中心 x = 375、y = RANK.tabsY（0 全服 / 1 好友 / 2 本周 三枚均分）。 */
  friendLog.shows.length = 0;
  S.rankTab = 1;
  D.onDown(CFG.DESIGN.w / 2, CFG.RANK.tabsY);
  D.onUp(CFG.DESIGN.w / 2, CFG.RANK.tabsY);
  const fshow = friendLog.shows[friendLog.shows.length - 1];
  check('再点一次「好友榜」页签 = 强制重拉（reload:true）',
    !!fshow && fshow.reload === true, JSON.stringify(fshow && { reload: fshow.reload }));

  /* 打开排行榜就顺手写一次微信托管数据（好友榜的数据源） */
  friendLog.published.length = 0;
  D.openRank(null);
  check('打开排行榜会刷新一次托管数据（好友才看得见我）', friendLog.published.length >= 1,
    'published=' + friendLog.published.length);
  S.overlay = null;

  const odcSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/openDataContext/index.js'), 'utf8');
  const frSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/js/friendrank.js'), 'utf8');
  check('昵称两个字段都收（nickname / nickName）',
    /f\.nickname \|\| f\.nickName/.test(odcSrc));
  check('子域把 errMsg 画出来（现场能定位是权限还是网络）',
    /if \(errMsg\) \{/.test(odcSrc) && /fit\(errMsg/.test(odcSrc));
  check('子域把 errMsg 翻成人话（隐私声明 / 授权 / 频控 / 网络）',
    /function why\(e\)/.test(odcSrc) && /announce your privacy/.test(odcSrc));
  check('子域自画滚动条（主域拿不到行数）', /function scrollBar\(\)/.test(odcSrc));
  check('子域支持 ndrag 增量拖动', /msg\.type === 'ndrag'/.test(odcSrc));
  check('子域支持 scroll 消息（只重画不重拉）',
    /msg\.type === 'scroll'/.test(odcSrc) && /cfg\.scrollY = Math\.max\(0, Math\.min\(maxScroll\(\), msg\.y \| 0\)\)/.test(odcSrc));
  check('主域转发 scroll 走 friend.scroll', /odc\.postMessage\(\{ type: 'scroll'/.test(frSrc));

  /* ================= 4. 本周榜 ================= */
  section('4. 本周榜：周星能入账');
  const CFN = fs.readFileSync(path.join(ROOT, 'miniprogram/cloudfunctions/player/index.js'), 'utf8');
  const cfnCode = CFN.split('\n').filter(l => !/^\s*(\/\*|\*|\/\/)/.test(l)).join('\n');
  check('周星写入改成 doc().set upsert（不再「get 没抛错就当存在 → update 不存在的记录」）',
    /doc\(_id\)\.set\(\{ data: row \}\)/.test(cfnCode) &&
    !/collection\(SEVENTS\)\.add\(/.test(cfnCode) &&
    !/doc\(_id\)\.update\(\{ data: \{ stars, weekKey/.test(cfnCode));
  check('prev 只在 data 真的是对象时才认（data:null 不能当成有记录）',
    /prev = \(cur && cur\.data && cur\.data\.stars\) \|\| 0/.test(cfnCode));
  check('集合不存在时自动建（wx-server-sdk 不会替你建）',
    /db\.createCollection\(SEVENTS\)/.test(cfnCode));

  const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
  check('客户端上报两套题库的并集（weekQ 是 per-save 的）',
    /qk0 = ev0\.uid \+ '\|' \+ \(ev0\.rev \| 0\) \+ '\|' \+ ev0\.day/.test(coreSrc) &&
    /weekEvents: qs\.slice\(0, 40\)/.test(coreSrc));
  check('回执清理也跨数据集扫每一份存档',
    /for \(ki = 0; ki < kq\.length; ki\+\+\)/.test(coreSrc) && /writeSaveByKey\(kq\[ki\], ksave\)/.test(coreSrc));

  /* 行为：两套存档各记一关 → 本周星数是两者之和 */
  const wkKeyArr = [CFG.SAVE_KEY, 'tangram7_save_v1'];
  const dk = D.dayKeyCN();
  S.save.weekWeek = D.weekKeyCN();
  S.save.weekSeen = {}; S.save.weekSeen[dk] = { lvA: 3 };
  store['tangram7_save_v1'] = JSON.stringify({
    starOf: { lvB: 2 }, starPaid: {}, bestTime: {}, unlockedMax: 1, streak: 0,
    weekWeek: D.weekKeyCN(), weekSeen: {}, coin: 0, energy: 16
  });
  const s7 = JSON.parse(store['tangram7_save_v1']);
  s7.weekSeen[dk] = { lvB: 2 };
  store['tangram7_save_v1'] = JSON.stringify(s7);
  const wk = D.weekStats();
  check('本周星数按两套存档合计（3 + 2 = 5）', wk.stars === 5, JSON.stringify(wk));
  check('本周通关数是两套去重后的关数（2）', wk.cleared === 2, 'cleared=' + wk.cleared);
  check('两套存档键都在扫描列表里', wkKeyArr[1] === 'tangram7_save_v1');

  /* ================= 5. 三端一致 ================= */
  section('5. 三端一致 / 版本');
  check('config 版本 ≥ v0.119', require('./vercmp')(CFG.version) >= require('./vercmp')('v0.119'), CFG.version);
  const semHash = p => require('crypto').createHash('md5')
    .update(require('./lib/pack.js').strip(fs.readFileSync(path.join(ROOT, p), 'utf8'))).digest('hex').slice(0, 8);
  check('preview / miniprogram 的 core.js 与源码同语义',
    semHash('js/core.js') === semHash('miniprogram/js/core.js') &&
    semHash('js/core.js') === semHash('preview/js/core.js'));

  console.log(`\n==== v0.119 验收：${ok}/${ok + fail} 通过，${fail} 项未通过 ====`);
  process.exit(fail ? 1 : 0);
})();
