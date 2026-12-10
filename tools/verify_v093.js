/* v0.93 专项验收：倒计时 3 分钟 / 最后一步鼓励 tips / 结算页三处修正
 * 用法：node tools/verify_v093.js
 *
 * 用户 12 月 3 日原文（四条）：
 *   ①「每关的倒计时改成 3 分钟，这类基础配置在代码哪里告诉我，以后我自己手动设置」
 *   ②「最后拼接还差一点提示：位置放在提示条的右边做一个 tips，
 *      提示改为：加油，只差最后一步啦。拼错不用减3秒」
 *   ③「拼好了牌子和进度条重叠了，需要调整」
 *   ④「连胜的图标换一个不要用排行榜的图标，另外分享的图标不要使用黑色，
 *      换成与主题接近的温馨颜色，然后把分享和排行榜图标再放大一点」
 *
 * 断言口径：
 *   A. 时限：配置 180 / 103 关全 180 / HUD 03:00 / 三颗心 60 秒一档
 *   B. tips：只剩一块在散放区就出、两块不出、拼对了不出；
 *      文案与 tag 精确匹配；出过 tips 之后本关不再扣时（对照组：早中期照扣 3 秒）
 *   C. 结算页：木牌底边与连胜条顶边有净空、卡底不越界
 *   D. 皇冠：源码不再借排行榜贴图；连胜条区域不出 rank 贴图
 *   E. 卡侧圆钮：分享暖色（≠ 正文墨色）、两枚 68 圆盘 + 1.62 放大、热区仍 88
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

/* ---------- 记录型 ctx ---------- */
const rec = { texts: [], fills: [], strokes: [], ops: [], arcs: [], images: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1,
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y, font: base.font, color: base.fillStyle }); },
    fill() { rec.fills.push(base.fillStyle); rec.ops.push({ k: 'fill', color: base.fillStyle }); },
    stroke() { rec.strokes.push(base.strokeStyle); rec.ops.push({ k: 'stroke', color: base.strokeStyle, w: base.lineWidth }); },
    arc(x, y, r) { rec.arcs.push({ x, y, r }); },
    moveTo() {}, lineTo() {}, fillRect() {}, strokeRect() {},
    setLineDash() {}, save() {}, restore() {}, beginPath() {}, closePath() {}, arcTo() {},
    bezierCurveTo() {}, quadraticCurveTo() {}, rect() {}, translate() {},
    rotate() {}, scale() {}, clip() {}, setTransform() {},
    clearRect() {}, ellipse() {},
    drawImage(img, dx, dy, dw, dh) { rec.images.push({ img, dx, dy, dw, dh }); }
  };
  return new Proxy(base, {
    get(t, k) { return k in t ? t[k] : () => {}; },
    set(t, k, v) { if (k === 'font') rec.font = v; t[k] = v; return true; }
  });
}

let pendingFrame = null;
global.requestAnimationFrame = cb => { pendingFrame = cb; return 1; };
let clock = 0;
function step(ms) { clock += ms; const cb = pendingFrame; pendingFrame = null; if (cb) cb(clock); }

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
function clearRec() {
  rec.texts.length = 0; rec.fills.length = 0; rec.strokes.length = 0;
  rec.ops.length = 0; rec.arcs.length = 0; rec.images.length = 0;
}

const store = {};
const env = {
  ctx: makeCtx(),
  tutorial: false,
  size: () => ({ w: 375, h: 812 }),
  dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { env._in = fn; },
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, duck() {}, setVisible() {}, setScene() {}, play() {} },
  vibrate() {}, images: {},
  share() {}, onHide() {}, onShow() {}
};

const game = CORE(env);
game.init();
const S = game.state, D = game._debug, W = CFG.WIN, DW = CFG.DESIGN.w;
for (let i = 0; i < 3; i++) step(16);

const coreTxt = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
const CARD_T = W.cy - W.cardH / 2, CARD_B = W.cy + W.cardH / 2;
const CARD_L = DW / 2 - W.cardW / 2, CARD_R = DW / 2 + W.cardW / 2;

/* ================= 0. 版本 ================= */
section('0. 版本与三端同步');
/* v0.94：版本号此后还会往前走，这里只钉「不低于 v0.93」。 */
check('版本号不低于 v0.93', /^v0\.(9[3-9]|[1-9]\d+)$/.test(CFG.version), CFG.version);
['preview', 'miniprogram'].forEach(p => {
  const t = fs.readFileSync(path.join(ROOT, p, 'js', 'config.js'), 'utf8');
  check(p + '/js/config.js 版本不低于 v0.93', /version: *'v0\.(9[3-9]|[1-9]\d+)'/.test(t));
});

/* ================= A. 倒计时 3 分钟 ================= */
section('A. 每关倒计时 180 秒');
check('TIMER.fixedSec = 180', CFG.TIMER.fixedSec === 180, String(CFG.TIMER.fixedSec));
check('TIMER 段注释写清了「唯一时限开关」', /唯一时限开关/.test(fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8')));

const SETS = global.TANGRAM_SETS || global.SETS;
let seen = {}, secOk = true, nLv = 0;
Object.keys(SETS).forEach(k => {
  SETS[k].levels.forEach(lv => {
    nLv++;
    const t = D.timeLimitOf(lv);
    seen[k + ':' + lv.id] = t;
    if (t !== 180) secOk = false;
  });
});
check(`两套数据集 ${nLv} 关全部 180 秒`, secOk, Object.keys(seen).length + ' 关取值 ' + [...new Set(Object.values(seen))].join('/'));

D.setupLevel(0);
S.page = 'play'; S.overlay = null; S.fade = 1;
clearRec(); S.dirty = true; step(16);
/* 画了一帧，倒计时已经走掉 16ms —— 容差 0.05 秒，别为这点误差假红 */
check('开局剩余时间 = 180', Math.abs(S.timeLeft - 180) < 0.05, S.timeLeft.toFixed(3));
check('HUD 显示 03:00', rec.texts.some(t => t.s === '03:00'),
  rec.texts.filter(t => /^\d\d:\d\d$/.test(t.s)).map(t => t.s).join(','));
check('三颗心按 60 秒一档（180/3）',
  Math.abs(CFG.TIMER.fixedSec / CFG.TIMER.hearts - 60) < 1e-9,
  String(CFG.TIMER.fixedSec / CFG.TIMER.hearts));
check('心数分档：180→3 / 130→3 / 110→2 / 50→1',
  D.heartsOf(180, 180) === 3 && D.heartsOf(130, 180) === 3 &&
  D.heartsOf(110, 180) === 2 && D.heartsOf(50, 180) === 1,
  [D.heartsOf(180, 180), D.heartsOf(130, 180), D.heartsOf(110, 180), D.heartsOf(50, 180)].join('/'));

/* ================= B. 最后一步的鼓励 tips ================= */
section('B. 只差最后一步：鼓励文案 + 右侧 tips + 免扣时');

/* 当前关卡（台子上那一套）的解：按板件 id 集合去各数据集里找 */
function solOf(idx) {
  const ids = S.pieces.map(p => p.id).sort().join(',');
  const found = [];
  Object.keys(SETS).forEach(k => {
    const lv = SETS[k].levels[idx];
    if (!lv || !lv.solution) return;
    if (lv.solution.map(t => t.id).sort().join(',') === ids) found.push(lv.solution);
  });
  return found[0] || null;
}
/* 把除 keepId 以外的板全摆到解上 */
function placeAll(idx, keepId) {
  D.setupLevel(idx);
  S.page = 'play'; S.overlay = null;
  const sol = solOf(idx);
  if (!sol) return null;
  sol.forEach(st => {
    if (st.id === keepId) return;
    const p = S.pieces.filter(x => x.id === st.id)[0];
    if (!p) return;
    p.onBoard = true;
    p.x = st.x; p.y = st.y;
    p.angle = st.angle; p.flipped = !!st.flipped;
    p.dAngle = st.angle; p.dFlipped = !!st.flipped;
  });
  S.lastJudgeAt = 0; S.lastReport = null;
  return sol;
}
function judgeNow() { S.autoT = 0; D.autoJudge(); }

check('配置文案：主条「加油，只差最后一步啦」', CFG.FREE.lastStepTip === '加油，只差最后一步啦', CFG.FREE.lastStepTip);
/* v0.95：用户要求去掉这条小尾巴（「拼错不用减3秒」），并且扣时已经全局取消。
 * 所以这里钉的是「置空」，不是「等于某句文案」。 */
check('v0.95：右侧 tips 已去掉（lastStepTag 为空串）', CFG.FREE.lastStepTag === '', JSON.stringify(CFG.FREE.lastStepTag));

const sol2 = placeAll(2);
const lastId = sol2[sol2.length - 1].id;
placeAll(2, lastId);
const t0 = S.timeLeft;
judgeNow();
/* v0.108：用户 12/4 第 2 关截图，四块都没拼好却念「只差最后一步」。
 * 这条提示整条取消；这里钉「静默」，避免以后又把它加回来。 */
check('v0.108：只剩一块在散放区 → 不再出「最后一步」提示',
  S.msg === '' && S.msgTag === '',
  `msg="${S.msg}" tag="${S.msgTag}"`);
check('这一步不扣时', Math.abs(S.timeLeft - t0) < 0.01, `${t0} → ${S.timeLeft}`);
check('不误判通关', !S.win);

/* 两块都没放 → 保持静默（不能一路报「只差最后一步」） */
placeAll(2, sol2[sol2.length - 1].id);
const second = S.pieces.filter(p => p.id !== sol2[sol2.length - 1].id)[0];
second.y = 1390; second.x = 120;   // 扔回散放区（世界 y > 1000 即算摊着）
S.msg = ''; S.msgTag = ''; S.lastJudgeAt = 0;
judgeNow();
check('两块在散放区 → 仍静默（不出 tips）', S.msg === '' && S.msgTag === '', `msg="${S.msg}"`);

/* 摆对了 → 直接通关，不出 tips */
placeAll(2);
S.msg = ''; S.msgTag = ''; S.win = null;
judgeNow();
check('全部摆对 → 通关且不出 tips', !!S.win && S.msg === '', 'win=' + !!S.win + ' msg="' + S.msg + '"');

/* 「拼错不用减3秒」要真的兑现：出过 tips 之后本关不再扣时，但失败理由仍照实说。
 * 注意对照组必须**全部上板**：只要还有板摊在散放区，autoJudge 本来就不扣时
 * （v0.66.1 的静默规则），拿那个当对照组会假绿。 */
placeAll(2, lastId);
judgeNow();                                  // 第一次：出 tips，homeRun 置真
check('进过最后一步 → state.homeRun = true', S.homeRun === true);
const t1 = S.timeLeft;
/* 把最后那块也搬上板（摆到解上），再把另一块搬到板上远处 —— 无 pile，走正常失败分支 */
const solA = sol2;
solA.forEach(st => {
  const p = S.pieces.filter(x => x.id === st.id)[0];
  if (!p) return;
  p.onBoard = true; p.x = st.x; p.y = st.y;
  p.angle = st.angle; p.flipped = !!st.flipped;
  p.dAngle = st.angle; p.dFlipped = !!st.flipped;
});
const away = S.pieces.filter(p => p.id !== lastId)[0];
away.x = 60; away.y = 300; away.dAngle = away.angle;
S.lastJudgeAt = 0; S.lastReport = null; S.msg = ''; S.msgTag = '';
judgeNow();
check('进过最后一步后拼错不扣时', Math.abs(S.timeLeft - t1) < 0.01, `${t1} → ${S.timeLeft}`);
check('仍按真实理由报错（不是无脑鼓励）',
  S.msg !== CFG.FREE.lastStepTip && S.msg.length > 0 && S.msgTag === '', `msg="${S.msg}"`);

/* 对照组：同样的错法，但本关还没进过最后一步。
 * v0.95：扣时已全局取消（FREE.failPenaltySec = 0），这里必须**也不扣**——
 * 旧断言是「必须扣 3 秒」，那是 v0.93 的条件免扣口径，已被用户推翻。 */
D.setupLevel(2);
S.page = 'play'; S.overlay = null;
sol2.forEach(st => {
  const p = S.pieces.filter(x => x.id === st.id)[0];
  if (!p) return;
  p.onBoard = true; p.x = st.x; p.y = st.y;
  p.angle = st.angle; p.flipped = !!st.flipped;
  p.dAngle = st.angle; p.dFlipped = !!st.flipped;
});
const away2 = S.pieces[0];
away2.x = 120; away2.y = 260; away2.dAngle = away2.angle;
S.homeRun = false; S.lastJudgeAt = 0; S.lastReport = null; S.msg = '';
const t2 = S.timeLeft;
judgeNow();
check('未到最后一步时拼错同样不扣时（v0.95 全局免扣）',
  Math.abs(S.timeLeft - t2) < 0.01, `${t2} → ${S.timeLeft}（${S.msg}）`);
check('拼错提示里不再出现「-3s」', !/-\d+s\s*$/.test(S.msg), `msg="${S.msg}"`);

/* ================= C. 结算页：木牌不再压连胜条 ================= */
section('C. 木牌 / 连胜条 / 卡底');
const plateBottom = CARD_T + 42;             // 木牌高 84，中心压卡顶边
const barTop = W.streakY - W.streakH / 2;
check('木牌底边 ' + plateBottom + ' < 连胜条顶边 ' + barTop, plateBottom < barTop, '净空 ' + (barTop - plateBottom) + 'px');
check('净空 ≥ 4px（不会视觉贴死）', barTop - plateBottom >= 4, String(barTop - plateBottom));
check('结算卡底 ' + CARD_B + ' 不压屏底', CARD_B <= CFG.DESIGN.h - 40, String(CARD_B));
check('第三排（重玩/返回）整行在卡内',
  W.row3Y + W.row3H / 2 <= CARD_B, String(W.row3Y + W.row3H / 2));

D.setupLevel(3);
S.page = 'play'; S.fade = 1;
S.result = { stars: 3, time: 63, steps: 9, first: true, gain: 5, adUsed: false };
S.starShown = 3; S.resT = 2000; S.overlay = 'result';
clearRec(); S.dirty = true; step(16);
const resTexts = rec.texts.map(t => t.s);
check('结算页仍画「拼好了！」木牌', resTexts.indexOf('拼好了！') >= 0);
check('连胜条仍在卡内', W.streakY > CARD_T && W.streakY < CARD_B);

/* ================= D. 连胜图标换成皇冠 ================= */
section('D. 连胜图标：皇冠，不再借排行榜');
check('源码有 drawStreakCrown', /function drawStreakCrown/.test(coreTxt));
check('连胜条调用皇冠（drawStreakCrown 在 drawStreakBar 里）',
  /drawStreakCrown\(W\.streakX0/.test(coreTxt));
check('drawTrophy 已不再被调用', !/drawTrophy\(/.test(coreTxt));
check('连胜条里不再出现 drawIcon(\'rank\'', !/drawIcon\('rank',\s*W\.streakX0/.test(coreTxt));
/* 真的画没画 rank 贴图：给 env.images 塞一枚假 rank 图，重绘结算页，看连胜条左侧有没有贴图 */
env.images.ic_rank = { fake: 'rank', width: 112, height: 112 };
env.images.ic_coin = { fake: 'coin', width: 112, height: 112 };
clearRec(); S.dirty = true; step(16);
const nearStreak = rec.images.filter(im => im.img === env.images.ic_rank &&
  Math.abs(im.dx + im.dw / 2 - W.streakX0) < 24);
check('连胜条左侧不贴 rank 贴图（贴图只出现在右侧排行榜圆钮）', nearStreak.length === 0,
  '命中 ' + nearStreak.length + ' 次');
const rankKnob = rec.images.filter(im => im.img === env.images.ic_rank &&
  Math.abs(im.dx + im.dw / 2 - W.sideIconR) < 8);
check('排行榜圆钮里仍是 rank 贴图', rankKnob.length === 1, '命中 ' + rankKnob.length + ' 次');
delete env.images.ic_rank; delete env.images.ic_coin;

/* ================= E. 卡侧圆钮：暖色分享 + 放大 ================= */
section('E. 分享暖色 / 两枚图标放大');
check('分享色与正文墨色不同', W.shareIconColor && W.shareIconColor !== CFG.COLORS.text,
  W.shareIconColor + ' vs ' + CFG.COLORS.text);
check('分享色是暖色（R > B 且偏亮）', (() => {
  const hex = String(W.shareIconColor).replace('#', '');
  const r = parseInt(hex.slice(0, 2), 16), b = parseInt(hex.slice(4, 6), 16);
  return r > b + 40;
})(), W.shareIconColor);
check('圆钮直径放大到 68', W.sideIconS === 68, String(W.sideIconS));
check('图标本体放大到 1.62', W.sideIconScale === 1.62, String(W.sideIconScale));
check('rank 贴图 32×1.62 仍在 68 圆盘内环里', 32 * W.sideIconScale < W.sideIconS - 6.8,
  (32 * W.sideIconScale).toFixed(1) + ' vs ' + (W.sideIconS - 6.8));
const hShare = D.hitList().filter(h => h.id === 'share_pattern')[0];
const hRank = D.hitList().filter(h => h.id === 'open_rank')[0];
check('两枚圆钮热区仍 ≥88（放大后可点）', !!hShare && !!hRank && hShare.w >= 88 && hRank.w >= 88,
  hShare && hRank && `${hShare.w}×${hShare.h} / ${hRank.w}×${hRank.h}`);
check('左钮圆心仍压在卡左边缘', !!hShare && Math.abs(hShare.x + hShare.w / 2 - CARD_L) < 2,
  hShare && String(hShare.x + hShare.w / 2));
check('右钮圆心仍压在卡右边缘', !!hRank && Math.abs(hRank.x + hRank.w / 2 - CARD_R) < 2,
  hRank && String(hRank.x + hRank.w / 2));
check('分享图标用配置色绘制', /drawSideIcon\('share_pattern'[\s\S]{0,160}W\.shareIconColor/.test(coreTxt));

console.log(`\n通过 ${total - fail} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
