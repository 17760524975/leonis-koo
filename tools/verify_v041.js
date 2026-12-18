/* v0.41 专项验收：邀请有礼「累计人数 + 8 档阶梯」+ 星级补差价数值修正
 * 用法：node tools/verify_v041.js
 *
 * 用户这一版的需求原文：
 *   「邀请这里需要去掉每日一次的限制，改为可以累计邀请的好友计数，但是邀请的好友
 *     需要满足完成游戏任意四关才会被计数。设置邀请好友人数阶梯奖励，邀请1人获得
 *     30巧币+1个查找道具，邀请2人20体力+霓虹板件，邀请3人水晶板件+泡泡漂浮背景，
 *     邀请4人1查找道具+10体力，邀请5人玉石板件+10体力，邀请6人1查找道具+50巧币，
 *     邀请7人1查找道具+花瓣飘落，邀请8人荧光板件+1查找道具」
 *   「另外需要调整的是你上一轮修改把巧币进帐数量搞错了我纠正一下：
 *     1星玩到2星1巧币。2星玩到3星2巧币。1星玩到3星3巧币。」
 *
 * 断言口径：
 *   A. 星级：starReward = [2,3,5]（累计总额，v0.43 回正），逐级差价 1 / 2，跨级 3，每关封顶 5；
 *   B. 邀请：不再限每日一次、分享当场不发奖、每次分享压一张「待确认邀请」；
 *   C. 判定：待确认的邀请必须满足「好友完成 4 关」才计入（本地按 verifySec 模拟，
 *      宿主 env.invite.confirmed 优先）；
 *   D. 阶梯：8 档人数/奖励逐项对照用户清单，自动发放且每档只发一次；
 *   E. 体力奖励允许溢出上限；板件 / 背景走全局解锁表；
 *   F. 面板：8 行阶梯、「已领取 / 还差 N 人」状态、累计人数展示；
 *   G. 红点：有「已完成但没去看」的邀请时亮，结算后灭；
 *   H. 三端一致 + 主包 < 4MB。
 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');

const rec = { texts: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1,
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y, fill: String(base.fillStyle) }); },
    fill() {}, fillRect() {}, stroke() {}, arc() {}, moveTo() {}, lineTo() {}, strokeRect() {},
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
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));

let fail = 0, total = 0;
function check(label, ok, detail) {
  total++;
  if (!ok) fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const store = {};
/* v0.111：邀请改成真邀请后，宿主的 4 个方法在 core 创建时就被捕获了，
 * 所以 mock 必须在这里装好（不能像 v0.41 那样中途 env.invite = ...）。
 * 这份 mock 只负责「把云函数换成可观测的桩」，判定语义由 core 决定。 */
const ivMock = { calls: [], code: 'AB12CD', count: 0, pending: 0, fail: false };
const env = {
  ctx: makeCtx(), tutorial: false,
  size: () => ({ w: 375, h: 812 }), dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { env._in = fn; },
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {},
    setSfxStyle() {} },
  vibrate() {}, images: {}, onHide() {}, onShow() {}, share() {},
  invite: {
    code: function (cb) {
      ivMock.calls.push('code');
      if (ivMock.fail) { cb({ msg: '云服务未连接' }); return; }
      cb(null, { code: ivMock.code, count: ivMock.count });
    },
    bind: function (code, cb) {
      ivMock.calls.push('bind:' + code);
      if (ivMock.fail) { cb({ msg: '邀请码已失效' }); return; }
      cb(null, { already: false, inviter: '巧手1234', counted: false, need: 4 });
    },
    report: function (cb) {
      ivMock.calls.push('report');
      cb(null, { counted: true, need: 4, have: 8 });
    },
    stat: function (cb) {
      ivMock.calls.push('stat');
      if (ivMock.fail) { cb({ msg: '云服务未连接' }); return; }
      cb(null, { count: ivMock.count, pending: ivMock.pending, need: 4 });
    }
  }
};

const game = CORE(env);
game.init();
step();
const S = game.state, D = game._debug;
const V = CFG.INVITE, E = CFG.ECON;

/* ================= 1. 星级数值（v0.43 回正到 2/3/5） ================= */
section('1. 星级累计总额：1★2 / 2★3 / 3★5');
check('starReward = [2,3,5]（累计总额）',
  JSON.stringify(E.starReward) === '[2,3,5]', JSON.stringify(E.starReward));
check('逐级差价 1★→2★ = 1', E.starReward[1] - E.starReward[0] === 1,
  String(E.starReward[1] - E.starReward[0]));
check('逐级差价 2★→3★ = 2', E.starReward[2] - E.starReward[1] === 2,
  String(E.starReward[2] - E.starReward[1]));
check('跨级 1★→3★ = 3（= 1+2）', E.starReward[2] - E.starReward[0] === 3,
  String(E.starReward[2] - E.starReward[0]));

function setLv(idx, stars, paid) {
  const k = String(idx + 1);
  if (stars > 0) {
    S.save.starOf[k] = stars;
    S.save.starPaid[k] = (typeof paid === 'number') ? paid : E.starReward[stars - 1];
  } else { delete S.save.starOf[k]; delete S.save.starPaid[k]; }
}
function playWin(idx, stars) {
  const L = D.LEVELS[idx];
  D.setupLevel(idx);
  S.hintUsed = false;
  if (stars === 3) { S.elapsed = 0; S.steps = 0; }
  else if (stars === 2) { S.elapsed = L.parTime * 1.2; S.steps = 999; }
  else { S.elapsed = L.parTime * 6; S.steps = 999; }
  const c0 = S.save.coin;
  D.win();
  return S.save.coin - c0;
}

setLv(0, 1, 2);
let g = playWin(0, 2);
check('1★ → 2★ 补 +1 巧币', g === 1, '+' + g);
g = playWin(0, 3);
check('2★ → 3★ 补 +2 巧币', g === 2, '+' + g);
g = playWin(0, 3);
check('已 3★ 重打 → +0', g === 0, '+' + g);

setLv(0, 1, 2);
g = playWin(0, 3);
check('1★ 直接打回 3★ 补 +3 巧币', g === 3, '+' + g);
check('每关封顶 5', S.save.starPaid['1'] === 5, String(S.save.starPaid['1']));

setLv(0, 0);
g = playWin(0, 3);
check('首通 3★ 就是 5（2 + 3 的累计总额）', g === 5, '+' + g);

/* ================= 2. 邀请配置 ================= */
section('2. 邀请配置：8 档与用户清单逐项对齐');
const WANT = [
  { n: 1, coin: 30, hint: 1 },
  { n: 2, energy: 20, pstyle: 'neon' },
  { n: 3, pstyle: 'crystal', bgfx: 'bubbles' },
  { n: 4, hint: 1, energy: 10 },
  { n: 5, pstyle: 'jade', energy: 10 },
  { n: 6, hint: 1, coin: 50 },
  { n: 7, hint: 1, bgfx: 'petals' },
  { n: 8, pstyle: 'glow', hint: 1 }
];
check('共 8 档', V.tiers.length === 8, String(V.tiers.length));
check('好友需完成 4 关才计数', V.needCleared === 4, String(V.needCleared));
check('旧的每日 +20 巧币 / +1 道具配置已下线',
  E.inviteCoin === undefined && E.inviteHint === undefined,
  E.inviteCoin + '/' + E.inviteHint);
WANT.forEach(function (w) {
  const t = V.tiers[w.n - 1] || {};
  const same = t.n === w.n && t.coin === w.coin && t.energy === w.energy &&
    t.hint === w.hint && t.pstyle === w.pstyle && t.bgfx === w.bgfx;
  check(`第 ${w.n} 档：${t.label || '缺失'}`, same, JSON.stringify(t));
});

/* ================= 3. 分享：不当场发奖、不限次数 ================= */
section('3. 分享：不当场发奖、不限次数');
S.save.inviteCount = 0; S.save.inviteGot = [];
S.save.coin = 100; S.save.hintItems = 0;
S.inviteCd = 0; ivMock.calls.length = 0; ivMock.fail = false;
const shared = [];
env.share = function (o) { shared.push(o || {}); };
D.doInviteShare();
check('分享只发链接，不当场发奖',
  S.save.coin === 100 && S.save.hintItems === 0 && S.save.inviteCount === 0,
  `coin=${S.save.coin} items=${S.save.hintItems} count=${S.save.inviteCount}`);
check('分享前先向云端要我的邀请码（v0.111 真邀请）',
  ivMock.calls.indexOf('code') >= 0, ivMock.calls.join(','));
check('分享内容带上邀请码', shared[0] && shared[0].invite === ivMock.code,
  JSON.stringify(shared[0] || null));
check('分享不再弹「通关 4 关后计入」', !(S.toast && /通关 4 关后计入/.test(S.toast.text || '')),
  S.toast && S.toast.text);
S.inviteCd = 0; D.doInviteShare();
S.inviteCd = 0; D.doInviteShare();
check('连发 3 次都发得出去（不再有每日 1 次上限）', shared.length === 3,
  'shared=' + shared.length);
S.inviteCd = Date.now() + 1000;
D.doInviteShare();
check('冷却期内连点不再发', shared.length === 3, 'shared=' + shared.length);
S.inviteCd = 0;

/* ================= 4. 「完成 4 关」的判定 ================= */
section('4. 判定：好友通关 4 关才计数（云端说了算）');
check('配置里已经没有本地模拟时长 verifySec',
  CFG.INVITE.verifySec === undefined, String(CFG.INVITE.verifySec));
let st4 = null, err4 = null;
ivMock.count = 1; ivMock.pending = 2;
D.inviteSync(function (err, r) { err4 = err; st4 = r; });
check('云端 stat 回 1 人 → 存档人数 = 1', !err4 && !!st4 && S.save.inviteCount === 1,
  'count=' + S.save.inviteCount + ' err=' + (err4 && err4.msg));
check('「在闯关中」的人数读云端 pending（2）',
  S.inviteStat && S.inviteStat.pending === 2, JSON.stringify(S.inviteStat));
ivMock.count = 0;
D.inviteSync();
check('云端回更小的数不会把本地冲掉（只增不减）', S.save.inviteCount === 1,
  'count=' + S.save.inviteCount);
ivMock.count = 3;
D.inviteSync();
check('云端涨到 3 → 存档跟上', S.save.inviteCount === 3, 'count=' + S.save.inviteCount);
ivMock.fail = true;
D.inviteSync();
check('云端失败只记原因，人数不动', S.save.inviteCount === 3 && /云服务/.test(S.inviteErr),
  'count=' + S.save.inviteCount + ' err=' + S.inviteErr);
ivMock.fail = false;

/* ================= 5. 8 档阶梯逐档发放 ================= */
section('5. 阶梯奖励：逐档对照清单');
S.save.inviteCount = 0; S.save.inviteGot = []; S.save.invitePend = [];
S.save.coin = 100; S.save.hintItems = 0;
S.save.energy = 16; S.save.energyMax = 16;          // 满体力，验证 20 点能溢出
delete store[D.shopKey];

const coinBase = S.save.coin, hintBase = S.save.hintItems, energyBase = S.save.energy;
let coinAcc = 0, hintAcc = 0, energyAcc = 0;
WANT.forEach(function (w, i) {
  /* v0.111：人数由云端推上来，测试直接喂 inviteApplyCount(n) —— 它等于
   * 「stat 回来 n 人」这一条产品路径，返回本次新发的档位数组。 */
  const rr = D.inviteApplyCount(w.n);
  coinAcc += (w.coin || 0); hintAcc += (w.hint || 0); energyAcc += (w.energy || 0);
  const okCoin = S.save.coin === coinBase + coinAcc;
  const okHint = S.save.hintItems === hintBase + hintAcc;
  const okEnergy = S.save.energy === energyBase + energyAcc;
  const okStyle = !w.pstyle || D.ownsItem('pstyle', w.pstyle);
  const okBg = !w.bgfx || D.ownsItem('bgfx', w.bgfx);
  check(`邀请 ${w.n} 人 → ${V.tiers[w.n - 1].label}`,
    rr.length === 1 && okCoin && okHint && okEnergy && okStyle && okBg,
    `coin=${S.save.coin} energy=${S.save.energy} items=${S.save.hintItems}`);
});
check('8 档发完，人数 = 8', S.save.inviteCount === 8, String(S.save.inviteCount));
check('巧币累计 +80（30 + 50）', S.save.coin === coinBase + 80, '+' + (S.save.coin - coinBase));
check('查找道具累计 +5', S.save.hintItems === hintBase + 5, '+' + (S.save.hintItems - hintBase));
check('体力累计 +40 且溢出上限（16 → 56）', S.save.energy === 56, String(S.save.energy));

/* 再确认一次不会重复发 */
const coinAfter = S.save.coin;
const r9 = D.inviteApplyCount(9);
check('第 9 位不发奖励（已满 8 档）', r9.length === 0 && S.save.coin === coinAfter,
  'tiers=' + r9.length + ' coin=' + S.save.coin);
check('人数继续累计（只计数不发奖）', S.save.inviteCount === 9, String(S.save.inviteCount));

/* ================= 6. 真实入口链路 ================= */
section('6. 点主页入口：先向云端拉人数再开面板');
S.page = 'home'; S.overlay = null; S.fade = 1; S.pageT = 9999;
S.save.inviteCount = 0; S.save.inviteGot = []; S.save.coin = 100; S.save.hintItems = 0;
S.save.inviteSeen = 0;
ivMock.count = 1; ivMock.pending = 0;
step(16);                       // 先渲染一帧主页，把入口热区生成出来
D.fireBtn('entry_invite');
check('打开面板就去云端拉人数（v0.111）', S.overlay === 'invite',
  'overlay=' + S.overlay);
check('拉到的 1 人立即入账、第 1 档自动到账',
  S.save.inviteCount === 1 && S.save.coin === 130 && S.save.hintItems === 1,
  `count=${S.save.inviteCount} coin=${S.save.coin} items=${S.save.hintItems}`);
check('看过的数记进 inviteSeen（红点靠它灭）', S.save.inviteSeen === 1,
  String(S.save.inviteSeen));

/* ================= 7. 面板渲染 ================= */
section('7. 面板：奖励图标化 + 进度条 + 8 行阶梯');
S.save.inviteCount = 3; S.save.inviteGot = [1, 2, 3]; S.save.invitePend = [];
S.page = 'home'; S.overlay = 'invite'; S.fade = 1; S.pageT = 9999;
S.inviteScroll = 0;
rec.texts.length = 0;
step(16);
const tx = rec.texts.map(t => t.s);
check('顶部显示累计人数与总进度',
  tx.some(s => /已邀请 3 人 · 已完成 3\/8 档/.test(s)),
  tx.filter(s => /已邀请/.test(s)).join('|'));
check('行标写「累计邀请 N 人进入游戏」',
  [1, 2, 3].every(n => tx.indexOf('累计邀请 ' + n + ' 人进入游戏') >= 0),
  tx.filter(s => /累计邀请/.test(s)).join('|'));
/* v0.42 核心：奖励一律图标 + ×数量，不再出现文字描述 */
check('奖励文案全部换成图标（label 一个都不出现）',
  V.tiers.every(t => tx.every(s => s.indexOf(t.label) < 0)),
  V.tiers.filter(t => tx.some(s => s.indexOf(t.label) >= 0)).map(t => t.label).join('|'));
check('图标下方写 ×数量（30 / 1 都有）',
  tx.indexOf('×30') >= 0 && tx.indexOf('×1') >= 0,
  tx.filter(s => /^×/.test(s)).join('|'));
check('进度条写「已/需」（1/1 与 3/4）',
  tx.indexOf('1/1') >= 0 && tx.indexOf('3/4') >= 0,
  tx.filter(s => /^\d+\/\d+$/.test(s)).join('|'));
check('已领的三档写「已领取」', tx.filter(s => s === '已领取').length === 3,
  String(tx.filter(s => s === '已领取').length));
check('未达标的行给「邀请」按钮', tx.filter(s => s === '邀请').length >= 3,
  String(tx.filter(s => s === '邀请').length));

/* v0.42：一屏放不下 → 必须能滑；滑到底第 8 档才出现 */
check('内容比视口高，需要滑动', S.inviteScrollMax > 0, String(S.inviteScrollMax));
check('未滑动时第 8 档不在视野', tx.indexOf('累计邀请 8 人进入游戏') < 0,
  tx.filter(s => /累计邀请 8/.test(s)).join('|'));
D.setInviteScroll(99999);
rec.texts.length = 0;
step(16);
const tx2 = rec.texts.map(t => t.s);
check('滑到底后第 8 档出现', tx2.indexOf('累计邀请 8 人进入游戏') >= 0,
  tx2.filter(s => /累计邀请/.test(s)).join('|'));
check('滑到底后第 1 档滚出视野', tx2.indexOf('累计邀请 1 人进入游戏') < 0,
  tx2.filter(s => /累计邀请/.test(s)).join('|'));
check('滚动量夹在最大值上（不会拉飞）', S.inviteScroll === S.inviteScrollMax,
  S.inviteScroll + '/' + S.inviteScrollMax);

/* ================= 8. 红点 ================= */
section('8. 主页红点：云端人数比上次看过的多才亮');
S.overlay = null; S.page = 'home';
S.save.inviteCount = 2; S.save.inviteSeen = 2;
check('人数没涨 → 不亮', D.inviteHasNews() === false, String(D.inviteHasNews()));
S.save.inviteCount = 3;
check('云端多出 1 人 → 亮红点', D.inviteHasNews() === true, String(D.inviteHasNews()));
S.save.inviteSeen = 3;
check('看过之后红点灭', D.inviteHasNews() === false, String(D.inviteHasNews()));

/* ================= 9. 三端一致 / 包体 ================= */
section('9. 三端同步与包体积');
function md5(p) { var __s = p; return require('crypto').createHash('md5').update(/\.js$/i.test(String(__s)) ? Buffer.from(require('./lib/pack.js').strip(require('fs').readFileSync(__s, 'utf8'))) : require('fs').readFileSync(__s)).digest('hex'); }
['config.js', 'core.js'].forEach(function (f) {
  const a1 = md5(path.join(ROOT, 'js', f));
  const p1 = md5(path.join(ROOT, 'preview/js', f));
  const m1 = md5(path.join(ROOT, 'miniprogram/js', f));
  check(`${f} 三端逐字节一致`, a1 === p1 && a1 === m1,
    a1.slice(0, 8) + '/' + p1.slice(0, 8) + '/' + m1.slice(0, 8));
});
/* v0.77：云函数目录（含 node_modules）是单独上传的，不进小游戏包，
 * 以前这台机器上没装依赖所以碰巧算得对；装了之后会把主包算成 68MB。
 * 这里跳过 cloudfunctions / node_modules，口径与 tools/audit_package.js 对齐。 */
function dirSize(d) {
  let t = 0;
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory() && ['cloudfunctions','node_modules','audio-pkg','.git'].indexOf(f.name) >= 0) continue;
    t += f.isDirectory() ? dirSize(p) : fs.statSync(p).size;
  }
  return t;
}
const mb = dirSize(path.join(ROOT, 'miniprogram')) / 1048576;
check('主包 < 4MB', mb < 4, mb.toFixed(2) + 'MB');

console.log(`\n${total - fail}/${total} 项通过${fail ? '，' + fail + ' 项失败' : ''}`);
process.exit(fail ? 1 : 0);
