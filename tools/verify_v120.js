/* v0.120 专项验收：四件事
 *   ① 排行榜的**星图标恒用金色**，只有数字按星数分档（用户 12/10 第三次说明）
 *   ② 好友榜：**官方「开放数据域不能向主域发消息」** —— 回执通道根本不存在，
 *      界面必须自给自足（子域自画滚动条 / 自报原因，主域只转发位移 + 页签重试），
 *      并补上关系链需要的隐私授权闸门
 *   ③ 本周榜：上榜条件写进界面；云端回执覆盖「重复上报」，队列不再永远清不掉
 *   ④ 上线前清档：数据纪元 → 清本机进度 + 清云端本账号进度（先清再拉）
 *
 * 用法：node tools/verify_v120.js
 * 口径来源：用户 12/10 的三条反馈 + 「现在要把当前这个版本发布到线上版本」。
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

/* ---------------- 假平台 ---------------- */
function makeEnv(store, logs) {
  const fakeCloud = {
    enabled: () => true,
    init(cb) { setTimeout(() => cb(null, { openid: 'o1', nick: '巧手0921', avatar: '', src: 'auto', auth: false }), 0); },
    load(cb) { logs.cloudPulls++; setTimeout(() => cb(null, { sets: {} }), 0); },
    reset(cb) { logs.cloudResets++; setTimeout(() => cb(null, { ok: true }), 0); },
    save(p, cb) { logs.cloudSaves.push(p); setTimeout(() => cb(null, { me: { v: p.stats.stars, rank: 1 }, weekApplied: [] }), 0); },
    rank(tab, cb) { setTimeout(() => cb(null, { list: [], me: { v: 0, rank: 1 } }), 0); }
  };
  const fakeFriend = {
    available: () => true,
    image: () => ({ __fakeSharedCanvas: true }),
    show(o) { logs.shows.push(o); return true; },
    scroll(y) { logs.scrolls.push(y); return true; },
    drag(dy) { logs.drags.push(dy); return true; },
    reload() { logs.reloads++; return true; },
    publish(s) { logs.published.push(s); return true; },
    onRank(cb) { logs.rankCbs.push(cb); }
  };
  const privacy = {
    calls: 0, ok: true,
    ensure(cb) { privacy.calls++; logs.privacyCalls++; cb(privacy.ok); }
  };
  const env = {
    ctx: makeCtx(), tutorial: false,
    size: () => ({ w: 375, h: 812 }), dpr: () => 3,
    safeInsets: () => ({ top: 20, bottom: 0 }),
    bindInput(fn) { env._in = fn; },
    storage: { get: k => (k in store ? store[k] : null), set: (k, v) => { store[k] = v; } },
    audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {},
      setSfxStyle() {} },
    vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {},
    cloud: fakeCloud, friend: fakeFriend, privacy,
    ad: { placeholder: true, banner() {}, rewarded(k, cb) { cb(true, ''); } }
  };
  return { env, fakeFriend, privacy };
}
function makeLogs() {
  return { shows: [], scrolls: [], drags: [], reloads: 0, published: [], rankCbs: [],
    privacyCalls: 0, cloudPulls: 0, cloudResets: 0, cloudSaves: [] };
}

(async function main() {
  console.log('v0.120 验收：金星图标 / 好友榜自给自足 / 本周榜口径 / 上线清档');

  /* ================= 0. 底子：先建一个带旧档的环境 ================= */
  const store = {};
  store[CFG.SAVE_KEY] = JSON.stringify({
    starOf: { '1': 3, '2': 2 }, starPaid: {}, bestTime: {}, unlockedMax: 5, streak: 4,
    settings: { sfx: false, bgm: false }, coin: 900, energy: 16, weekSeen: { d: { a: 3 } }
  });
  store['tangram7_save_v1'] = JSON.stringify({
    starOf: { '1': 1 }, starPaid: {}, bestTime: {}, unlockedMax: 2, coin: 900, energy: 16
  });
  store['tangram_wallet_v1'] = JSON.stringify({ coin: 900, energy: 16, energyTs: Date.now(), energyMax: 20 });
  store['tangram_audio_v1'] = JSON.stringify({ sfx: false, bgm: false });
  const logs = makeLogs();
  const { env, privacy } = makeEnv(store, logs);

  const game = CORE(env);
  game.init();
  step(16);
  await sleep(20);
  const S = game.state, D = game._debug;

  /* ================= 1. 星图标恒金星 ================= */
  section('1. 星图标恒金色，只有数字分档');
  const GOLDKEY = CFG.ICON_ART.star.on;
  check('四档星数拿到的图标 key 全是同一张金星',
    [250, 199, 120, 55, 8].every(v => D.starTierKey(v, 0) === GOLDKEY), GOLDKEY);
  check('本周榜也一样（不按另一套阈值换图）',
    [60, 40, 12, 1].every(v => D.starTierKey(v, 2) === GOLDKEY));
  check('数字仍然四档（图不换，色要换）',
    D.starTierInk(250, 0) !== D.starTierInk(120, 0) &&
    D.starTierInk(120, 0) !== D.starTierInk(55, 0) &&
    D.starTierInk(55, 0) !== D.starTierInk(8, 0));

  /* 画一屏全国榜：填充色只有金色，档位色只出现在文字里 */
  const list20 = Array.from({ length: 20 }, (_, i) => ({
    nick: '玩家' + (i + 1), v: [250, 120, 55, 8, 243, 110, 48, 40, 12][i % 9],
    v2: 10 + i, me: false, avatar: '', c: '#63C88B'
  }));
  S.overlay = 'rank'; S.rankTab = 0; S.rankT = 999; S.rankErr = '';
  S.rankList = { list: list20, me: null }; S.rankListTab = 0; S.rankScroll = 0;
  clearRec();
  step(16);
  const INK = CFG.RANK.starInk;
  check('榜单星图标只用金色填充（矢量兜底也填金星色）',
    rec.fills.filter(f => f === CFG.COLORS.starOn).length >= 4,
    'gold=' + rec.fills.filter(f => f === CFG.COLORS.starOn).length);
  check('档位色没有被拿去填星（只当文字色）',
    INK.every(c => rec.fills.indexOf(c) < 0));
  const txt = s => rec.texts.filter(t => t.s === s && t.x > 500);
  check('250 星数字用金档色', (txt('250')[0] || {}).color === INK[0], (txt('250')[0] || {}).color);
  check('8 星数字用最低档色', (txt('8')[0] || {}).color === INK[3], (txt('8')[0] || {}).color);

  /* ================= 2. 好友榜：不再依赖回执 ================= */
  section('2. 好友榜：子域自给自足 + 页签重试 + 隐私闸门');
  logs.shows.length = 0; logs.drags.length = 0;
  const pBefore = privacy.calls;
  D.selectRankTab(1);
  check('切到好友榜先申请隐私授权（关系链是隐私接口）', privacy.calls === pBefore + 1,
    'calls=' + privacy.calls);
  const show0 = logs.shows[logs.shows.length - 1];
  check('子域拿到的画布高 = 视口高（不是写死的 608）',
    !!show0 && show0.h === D.rankView().h, show0 ? 'h=' + show0.h : '没发 show');
  check('主域不再给好友榜算可滚距离（拿不到行数就别编）', S.rankScrollMax === 0,
    'max=' + S.rankScrollMax);

  /* 贴画布不再等回执：80ms 后就要贴出来 */
  S.friendT = Date.now() - 200;
  S.friendRankInfo = null;
  clearRec();
  step(16);
  check('回执不来也照样贴子域画布（贴图不再依赖 friendRankInfo）',
    rec.drawImages.some(d => d.img && d.img.__fakeSharedCanvas));

  /* 拖动：主域只转发增量 */
  const V = D.rankView();
  logs.drags.length = 0;
  D.onDown(V.x + V.w / 2, V.y + 300);
  D.onMove(V.x + V.w / 2, V.y + 240);
  D.onMove(V.x + V.w / 2, V.y + 200);
  D.onUp(V.x + V.w / 2, V.y + 200);
  check('好友榜拖动把位移逐段转给子域（60 + 40）',
    JSON.stringify(logs.drags) === JSON.stringify([60, 40]), JSON.stringify(logs.drags));

  /* 再点已在的页签 = 强制重拉 */
  logs.shows.length = 0;
  D.onDown(CFG.DESIGN.w / 2, CFG.RANK.tabsY);
  D.onUp(CFG.DESIGN.w / 2, CFG.RANK.tabsY);
  const show1 = logs.shows[logs.shows.length - 1];
  check('再点一次「好友榜」页签 = reload:true（唯一的重试入口）',
    !!show1 && show1.reload === true, JSON.stringify(show1 && { reload: show1.reload }));

  /* v0.127：这张卡改由开放数据域画（子域知道我第几，前三名能用对应奖牌），
   * 主域不再重复画 —— 所以这里断言「主域一个字都不画」，并检查子域那份几何/文案在位。 */
  clearRec();
  step(16);
  check('好友榜常驻卡交给子域画（主域不再画规则文案）',
    !rec.texts.some(t => /好友榜 · 按总星数排/.test(t.s)));
  check('主域也不编名次（既不画「我」，也不画「第 1 名」）',
    !rec.texts.some(t => t.s === '我') && !rec.texts.some(t => /我的名次 · 第 1 名/.test(t.s)));

  /* 子域源码：自画滚动条 / 重试 / 人话原因 / 增量拖动 */
  const odcSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/openDataContext/index.js'), 'utf8');
  const frSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/js/friendrank.js'), 'utf8');
  check('子域自画滚动条（主域不知道行数）',
    /function scrollBar\(\)/.test(odcSrc) && /maxScroll\(\)/.test(odcSrc));
  check('子域支持 ndrag 增量拖动并自己夹取',
    /msg\.type === 'ndrag'/.test(odcSrc) && /Math\.min\(maxScroll\(\), \(cfg\.scrollY \| 0\) \+ d\)/.test(odcSrc));
  check('子域失败会自己重试两次（600ms / 1400ms）',
    /setTimeout\(request, tries === 1 \? 600 : 1400\)/.test(odcSrc));
  check('子域有 1.5s 冷却（切页签不重复打关系链接口）',
    /now - lastLoadAt < 1500/.test(odcSrc));
  check('子域把 errMsg 翻成人话（隐私声明 / 授权 / 频控 / 网络）',
    /function why\(e\)/.test(odcSrc) && /announce your privacy/.test(odcSrc));
  check('子域自己画「我的名次」卡并按名次用奖牌（v0.127）',
    /function drawMineCard\(\)/.test(odcSrc) &&
    /ART\['ic_medal' \+ myRank\]/.test(odcSrc) &&
    /LAYOUT\.cardHint/.test(odcSrc));
  check('子域星图标恒金星（0 星才用灰星）',
    /return \(v \| 0\) > 0 \? 'ic_star' : 'ic_star_off';/.test(odcSrc));
  check('主域转发合法：drag / reload 都走 postMessage',
    /type: 'ndrag', dy/.test(frSrc) && /type: 'reload'/.test(frSrc));
  check('主域不再依赖「子域回传」（源码里没有 postMessage 回执处理）',
    !/wx\.onMessage\(function \(msg\) \{\s*if \(!msg \|\| msg\.type !== 'friendRank'\)/.test(
      fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8').replace(/\s+/g, ' ')));
  const gameSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/game.js'), 'utf8');
  check('小游戏端接了 requirePrivacyAuthorize（隐私授权闸门）',
    /wx\.requirePrivacyAuthorize\(/.test(gameSrc));

  /* ================= 3. 本周榜 ================= */
  section('3. 本周榜：上榜条件写进界面');
  S.rankTab = 2; S.friendRankInfo = null; S.rankList = { list: [], me: null };
  S.rankListTab = 2; S.overlay = 'rank'; S.rankScroll = 0;
  clearRec();
  step(16);
  check('空榜时说明「本周通关即可上榜 · 周一 00:00 重置」',
    rec.texts.some(t => /本周通关即可上榜/.test(t.s)) &&
    rec.texts.some(t => /周一 00:00 重置/.test(t.s)),
    rec.texts.filter(t => /本周|周一/.test(t.s)).map(t => t.s).join(' | '));

  S.rankList = { list: [{ nick: '阿哲', v: 42, v2: 9, v3: 7, me: false }], me: { nick: '我', v: 18, v2: 5, rank: 2 } };
  clearRec();
  step(16);
  check('有人上榜时也带着重置时间（玩家知道什么时候归零）',
    rec.texts.some(t => /周一 00:00 重置/.test(t.s)));

  /* 云端：known 入账 + reset 分支 */
  const CFN = fs.readFileSync(path.join(ROOT, 'miniprogram/cloudfunctions/player/index.js'), 'utf8');
  check('周星事件回执覆盖「早已入账」（known）',
    /known: true/.test(CFN) && /if \(r\.known\) weekApplied\.push/.test(CFN));
  check('云函数有 reset 分支（清本账号云端进度）',
    /action === 'reset'/.test(CFN) && /collection\(SAVES\)\.doc\(OPENID\)\.remove\(\)/.test(CFN) &&
    /collection\(SEVENTS\)\.where\(\{ openid: OPENID \}\)\.remove\(\)/.test(CFN));
  check('reset 会把 players 的进度字段归零',
    /stars: 0, cleared: 0, streak: 0/.test(CFN) && /weekStars: 0, weekCleared: 0/.test(CFN));

  /* ================= 4. 上线前清档 ================= */
  section('4. 上线前清档：数据纪元 → 本机 + 云端');
  check('config 里有数据纪元（改大就再清一次）', CFG.DATA && CFG.DATA.epoch === 1,
    JSON.stringify(CFG.DATA));
  check('本机旧档确实被清（清之前是 2 关 5 星）',
    Object.keys(S.save.starOf).length === 0 && S.save.unlockedMax === 1,
    'starOf=' + Object.keys(S.save.starOf).length + ' unlocked=' + S.save.unlockedMax);
  check('巧币回到初始值（钱包也一起清）', S.save.coin === CFG.ECON.coinInit,
    'coin=' + S.save.coin);
  check('设备偏好刻意保留（音效被关掉的仍然是关掉的）', S.save.settings.bgm === false,
    'bgm=' + S.save.settings.bgm);
  check('云端 reset 调了一次（清自己这一侧的 saves / 周星 / 邀请）', logs.cloudResets === 1,
    'resets=' + logs.cloudResets);
  check('云端清完才拉云端（不会把旧档合并回来）',
    logs.cloudResets === 1 && logs.cloudPulls === 1 && logs.cloudSaves.length >= 1,
    `pulls=${logs.cloudPulls} resets=${logs.cloudResets}`);
  check('上行的成绩已经是 0（不会再把自己写上榜）',
    (logs.cloudSaves[0] || { stats: {} }).stats.stars === 0,
    JSON.stringify((logs.cloudSaves[0] || {}).stats || {}));
  check('纪元已写回本地（只清一次）', String(store['tangram_data_epoch']) === '1',
    String(store['tangram_data_epoch']));
  check('待办标记已清（云端清成功了）', String(store['tangram_wipe_pending'] || '') === '',
    JSON.stringify(store['tangram_wipe_pending']));

  /* 同一台设备再启动：不能再清一遍，否则玩家刚打的分每启动一次就没了 */
  const logs2 = makeLogs();
  const { env: env2 } = makeEnv(store, logs2);
  store[CFG.SAVE_KEY] = JSON.stringify({ starOf: { '1': 3 }, unlockedMax: 2, coin: 77, energy: 16 });
  const game2 = CORE(env2);
  game2.init();
  step(16);
  await sleep(20);
  check('二次启动不再清档（刚打的进度保住）',
    game2.state.save.starOf['1'] === 3 && logs2.cloudResets === 0,
    'star1=' + game2.state.save.starOf['1'] + ' resets=' + logs2.cloudResets);

  /* ================= 5. 三端一致 / 版本 ================= */
  section('5. 三端一致 / 版本');
  check('config 版本是 v0.120 或更高', require('./vercmp')(CFG.version) >= require('./vercmp')('v0.120'), CFG.version);
  const semHash = p => require('crypto').createHash('md5')
    .update(require('./lib/pack.js').strip(fs.readFileSync(path.join(ROOT, p), 'utf8'))).digest('hex').slice(0, 8);
  check('preview / miniprogram 的 core.js 与源码同语义',
    semHash('js/core.js') === semHash('miniprogram/js/core.js') &&
    semHash('js/core.js') === semHash('preview/js/core.js'));
  check('preview / miniprogram 的 config.js 与源码同语义',
    semHash('js/config.js') === semHash('miniprogram/js/config.js') &&
    semHash('js/config.js') === semHash('preview/js/config.js'));

  console.log(`\n==== v0.120 验收：${ok}/${ok + fail} 通过，${fail} 项未通过 ====`);
  process.exit(fail ? 1 : 0);
})();
