/* v0.99 专项验收：10 倍奖励翻倍音效+金币动画 / 复活独立 3 次 / 第 1 关教学预备
 * 用法：node tools/verify_v099.js
 *
 * 用户 12/3 原文：
 *   1、「10 倍奖励看完视频以后要加一个金币翻倍得到的音效和金币增加的动画。」
 *   2、「每关卡挑战只要倒计时没有了以后，还可以通过看视频和使用巧币进行复活，
 *       但是不能无限使用，三次视频机会用完，倒计时没有了以后巧币也不能复活，
 *       只能重新挑战，连胜也需要重算。」
 *   3、「两个关卡1做的教学关卡都有问题了，需要重新做教学关卡……你先改一版我确认」
 *      （第 3 条是"先出一版确认"，教学代码本轮不动，只在 G 段守住现状没被带坏。）
 *
 * 这一版最容易出错的三件事，本文件盯着它们：
 *   ① 音效"落空"：sfx_mul 是预渲染 wav，合成器里没有这个键。名单没加就静音。
 *   ② 额度串台：复活必须独立于提示/翻倍的 adPerLevel，且视频与巧币共用同一个 3 次。
 *   ③ 面板文案时序：rvOk 若在副标题之后才 var 赋值，取到的是 undefined，
 *      会导致"还能复活"时错显示"连胜已经清零"（本轮实际抓到并修掉的 bug）。
 *
 * 分段：
 *   A 版本与配置
 *   B 翻倍音效（素材 / 名单 / 播放 / 幂等）
 *   C 翻倍动画（mulFx / 数字滚动 / 金币 / 图标脉冲 / ×10 角标 / 复位）
 *   D 复活额度（3 次上限 / 视频巧币共用 / 与提示解耦 / 双重守卫 / 换关重置）
 *   E 失败面板（两枚按钮置灰 / 文案时序 / 只剩重新挑战）
 *   F 连胜重算 + 不回归
 *   G 三端一致
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

/* ---------- 记录型 ctx ---------- */
const rec = { texts: [], strokes: [], ellipses: [], plays: [], fills: 0 };
function mul(m, n) {
  return {
    a: m.a * n.a + m.c * n.b, b: m.b * n.a + m.d * n.b,
    c: m.a * n.c + m.c * n.d, d: m.b * n.c + m.d * n.d,
    e: m.a * n.e + m.c * n.f + m.e, f: m.b * n.e + m.d * n.f + m.f
  };
}
function makeCtx() {
  const grad = { addColorStop() {} };
  let m = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const stack = [];
  let pts = [], lastEllipse = null;
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1, lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
    shadowBlur: 0, shadowColor: '', shadowOffsetY: 0, font: '', fillStyle: '', strokeStyle: '',
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createPattern: () => null,
    fillText(s, x, y) {
      rec.texts.push({ s: String(s), x: x * m.a + m.e, y: y * m.d + m.f, font: base.font });
    },
    save() { stack.push({ m: Object.assign({}, m) }); },
    restore() { const s = stack.pop(); if (s) m = s.m; },
    translate(x, y) { m = mul(m, { a: 1, b: 0, c: 0, d: 1, e: x, f: y }); },
    scale(x, y) { m = mul(m, { a: x, b: 0, c: 0, d: y, e: 0, f: 0 }); },
    rotate(r) {
      const c = Math.cos(r), s2 = Math.sin(r);
      m = mul(m, { a: c, b: s2, c: -s2, d: c, e: 0, f: 0 });
    },
    setTransform(a, b, c, d, e, f) { m = { a: a, b: b, c: c, d: d, e: e, f: f }; },
    beginPath() { pts = []; lastEllipse = null; },
    moveTo(x, y) { pts.push([x * m.a + m.e, y * m.d + m.f]); },
    lineTo(x, y) { pts.push([x * m.a + m.e, y * m.d + m.f]); },
    stroke() {
      rec.strokes.push({ lw: base.lineWidth, pts: pts.slice(), color: base.strokeStyle, alpha: base.globalAlpha });
      /* 真实 canvas 里 strokeStyle 是 stroke() 那一刻读的。push 的是同一个对象引用，
       * 所以这里补上的 stroke 会反映到 fill() 时已经记进 rec.ellipses 的那条记录。 */
      if (lastEllipse) lastEllipse.stroke = base.strokeStyle;
      pts = [];
    },
    fill() {
      rec.fills++;
      if (lastEllipse) {
        lastEllipse.fill = base.fillStyle;
        lastEllipse.alpha = base.globalAlpha;
        rec.ellipses.push(lastEllipse);
      }
    },
    /* 翻倍金币靠这里记录：三层填充色是刻意区分的（深金边 / 金饼 / 亮金内盘） */
    ellipse(x, y, rx, ry) {
      lastEllipse = {
        x: x * m.a + m.e, y: y * m.d + m.f,
        rx: rx * Math.abs(m.a), ry: ry * Math.abs(m.d)
      };
    },
    arc() {}, arcTo() {}, rect() {}, fillRect() {}, strokeRect() {},
    setLineDash() {}, closePath() {}, bezierCurveTo() {}, quadraticCurveTo() {},
    clip() {}, clearRect() {}
  };
  return new Proxy(base, {
    get(t, k) { return k in t ? t[k] : () => {}; },
    set(t, k, v) { t[k] = v; return true; }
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

const store = {};
const env = {
  ctx: makeCtx(),
  tutorial: false,
  size: () => ({ w: 375, h: 812 }),
  dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { env._in = fn; },
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: {
    unlock() {}, setEnabled() {}, duck() {}, setVisible() {}, setScene() {}, halt() {},
    play(name) { rec.plays.push({ name, at: S && S.win ? S.win.t : -1 }); }
  },
  vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {}
};

const game = CORE(env);
game.init();
const S = game.state, D = game._debug;
for (let i = 0; i < 3; i++) step(16);

const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
const cfgSrc = fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8');

/* ---------- 通用驱动 ---------- */
function resetSave(starOf, streak, seen) {
  S.save.starOf = Object.assign({}, starOf || {});
  S.save.starPaid = {};
  S.save.bestTime = {};
  S.save.streak = streak || 0;
  S.save.bestStreak = streak || 0;
  S.save.streakSeen = (seen || []).slice();
  S.save.coin = 2000;
  S.streakBeforeFail = 0;
  S.seenBeforeFail = [];
}
function winAt(idx) {
  D.setupLevel(idx);
  S.page = 'play'; S.fade = 1; S.overlay = null; S.win = null; S.result = null;
  S.running = true; S.elapsed = 30; S.steps = 5; S.hintUsed = false; S.timeLeft = 180;
  S.mulFx = null;
  D.win();
  return S.result;
}
function textsHit(s) { return rec.texts.filter(t => t.s === s || t.s.indexOf(s) >= 0); }
function wavDur(p) {
  const b = fs.readFileSync(p);
  let i = 12, byteRate = 0, dataLen = 0;
  while (i + 8 <= b.length) {
    const id = b.toString('ascii', i, i + 4);
    const sz = b.readUInt32LE(i + 4);
    if (id === 'fmt ') byteRate = b.readUInt32LE(i + 16);
    else if (id === 'data') { dataLen = sz; break; }
    i += 8 + sz + (sz & 1);
  }
  return byteRate ? dataLen / byteRate : 0;
}
/* 结算页按指定 mulFx 进度画一帧，返回这一帧的所有文本与金币椭圆 */
function resultFrame(t, resT) {
  S.page = 'play'; S.overlay = 'result'; S.resT = resT == null ? 1000 : resT;
  S.mulFx = t == null ? null : { t: t, from: S.result.gain, to: S.result.gain * CFG.ECON.coinWinAdMul };
  rec.texts.length = 0; rec.ellipses.length = 0;
  D.render();
  return {
    texts: rec.texts.slice(),
    coins: rec.ellipses.filter(e => e.fill === '#F2A93B'),
    inner: rec.ellipses.filter(e => e.fill === '#FFD98A')
  };
}

/* ================= A. 版本与配置 ================= */
section('A. 版本与配置');
/* v0.101：不再钉死具体小版本，只要 ≥ v0.100（后面每版都会推进版本号）。 */
check('版本号已推进到 v0.100 或更高',
  require('./vercmp')(CFG.version) >= require('./vercmp')('v0.100'), CFG.version);
check('复活上限显式配置为 1', CFG.ECON.reviveMax === 1, String(CFG.ECON.reviveMax));
check('翻倍动画两个时长都在', CFG.WIN.mulAnimMs === 520 && CFG.WIN.mulBurstMs === 700,
  `${CFG.WIN.mulAnimMs}/${CFG.WIN.mulBurstMs}`);
check('sfx_mul 注册进 AUDIO.files', CFG.AUDIO.files.sfx_mul === 'sfx_mul.wav',
  String(CFG.AUDIO.files.sfx_mul));
check('sfx_mul 有独立音量档', CFG.AUDIO.sfxGain.sfx_mul === 0.95,
  String(CFG.AUDIO.sfxGain.sfx_mul));
check('提示/翻倍广告额度仍是 3（没被复活挤掉）', CFG.ECON.adPerLevel === 3,
  String(CFG.ECON.adPerLevel));
check('提示看视频另有 1 次上限（v0.100）', CFG.ECON.hintAdMax === 1,
  String(CFG.ECON.hintAdMax));

/* ================= B. 翻倍音效 ================= */
section('B. 翻倍音效：素材在、名单在、只播一次');
{
  const p = path.join(ROOT, 'preview/assets/audio/sfx_mul.wav');
  check('preview 有 sfx_mul.wav', fs.existsSync(p));
  const dur = wavDur(p) * 1000;
  check('音效是 620ms 上行的预渲染素材（不是空文件）', dur > 400 && dur < 900,
    'dur=' + Math.round(dur) + 'ms');
  const mp = fs.readFileSync(p), cp = fs.readFileSync(path.join(ROOT, 'miniprogram/assets/audio/sfx_mul.wav'));
  check('小游戏包里同一份音频（字节一致）', mp.length === cp.length && mp.equals(cp),
    `preview=${mp.length} mp=${cp.length}`);
  for (const f of ['preview/js/game.js', 'miniprogram/game.js']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    check(f + ' 的 file-first 名单含 sfx_mul', /sfx_mul/.test(src) && /name === 'sfx_mul'/.test(src));
  }

  resetSave({}, 0, []);
  rec.plays.length = 0;
  const r = winAt(2);
  check('首通确实有可翻倍的奖励', r && r.gain > 0, 'gain=' + (r && r.gain));
  const before = S.save.coin, gain = r.gain, mul = CFG.ECON.coinWinAdMul;
  D.grantWinAdMul();
  check('播放的是 sfx_mul（不是复用 sfx_snap）',
    rec.plays.filter(p => p.name === 'sfx_mul').length === 1,
    rec.plays.map(p => p.name).join(','));
  check('只补发差额：余额 = 原余额 + gain×(mul-1)',
    S.save.coin === before + gain * (mul - 1),
    `${before} → ${S.save.coin}，期望 ${before + gain * (mul - 1)}`);
  check('result.extra 记下的就是差额', r.extra === gain * (mul - 1), String(r.extra));
  const after = S.save.coin;
  rec.plays.length = 0;
  D.grantWinAdMul();
  check('重复点击不再发钱也不再播音效（adUsed 幂等）',
    S.save.coin === after && rec.plays.length === 0,
    `coin=${S.save.coin} plays=${rec.plays.length}`);
}

/* ================= C. 翻倍动画 ================= */
section('C. 翻倍动画：数字滚动 + 9 枚金币 + 图标脉冲');
{
  const r = S.result, gain = r.gain, mul = CFG.ECON.coinWinAdMul;
  const f0 = resultFrame(0), f1 = resultFrame(260), fEnd = resultFrame(CFG.WIN.mulAnimMs);
  const numOf = f => {
    const t = f.texts.filter(x => /^\+\d+$/.test(x.s));
    return t.length ? parseInt(t[t.length - 1].s.slice(1), 10) : -1;
  };
  check('点击瞬间显示原奖励 N', numOf(f0) === gain, `N=${numOf(f0)} 期望 ${gain}`);
  check('中途数字在 N 与 10N 之间', numOf(f1) > gain && numOf(f1) < gain * mul,
    `mid=${numOf(f1)}`);
  check('520ms 后停在 10N', numOf(fEnd) === gain * mul, `end=${numOf(fEnd)} 期望 ${gain * mul}`);
  check('每一帧都撒出 9 枚金币',
    [f0, f1, fEnd].every(f => f.coins.length === 9),
    [f0, f1, fEnd].map(f => f.coins.length).join('/'));
  check('金币有深金描边（不是白珠子）',
    f1.coins.every(c => c.stroke === '#C9761A'), String(f1.coins[0] && f1.coins[0].stroke));
  check('金币有亮金内盘（币面读得出来）', f1.inner.length > 0, 'inner=' + f1.inner.length);
  check('中途金币有翻转（横半轴与纵半轴不等）',
    f1.coins.some(c => Math.abs(c.rx - c.ry) > 1),
    'rx=' + (f1.coins[0] && f1.coins[0].rx.toFixed(1)));
  check('撒完后收干净（mulBurstMs 之后不再画）',
    resultFrame(CFG.WIN.mulBurstMs + 1).coins.length === 0);
  check('×10 角标出现', fEnd.texts.some(t => t.s === '×' + mul),
    'mul=' + mul);
  check('没看视频时结算页没有金币雨（平时画面不变）',
    resultFrame(null).coins.length === 0);

  /* 时钟推进：mulFx.t 由 update 在 result 页推进，截图/验收都不能靠外部计时 */
  S.mulFx = { t: 100, from: gain, to: gain * mul };
  S.overlay = 'result'; S.page = 'play';
  step(16);
  check('update 每帧推进 mulFx.t', S.mulFx.t > 100, 't=' + S.mulFx.t.toFixed(1));

  /* 下一局必须复位，否则第二关一进来就撒金币 */
  winAt(3);
  check('新一局 mulFx 复位为 null', S.mulFx === null, String(S.mulFx));
  rec.plays.length = 0;
  resultFrame(null);
  check('新一局结算页没有残留金币雨', rec.ellipses.filter(e => e.fill === '#F2A93B').length === 0);
}

/* ================= D. 复活额度 ================= */
section('D. 复活：每关 1 次、视频与巧币共用、与提示解耦');
{
  check('reviveMax()/reviveLeft() 暴露给验收', D.reviveMax() === 1 && D.reviveLeft() >= 0,
    `${D.reviveMax()}/${D.reviveLeft()}`);
  check('AD_LV_KINDS 只剩 coin10（复活、提示都已各自独立）',
    coreSrc.indexOf("var AD_LV_KINDS = { coin10: 1 };") > 0);
  check('adStart 有复活独立闸', /kind === 'revive' && reviveLeft\(\) <= 0/.test(coreSrc));
  check('doRevive 有第二道闸（广告回调晚到/连点也拦得住）',
    /function doRevive\(byAd\)[\s\S]{0,600}?reviveLeft\(\) <= 0/.test(coreSrc));

  /* 1 次用完：视频用掉，巧币也不能再复活 */
  D.setupLevel(0);
  S.page = 'play'; S.overlay = 'fail'; S.running = false;
  S.reviveUsed = 0; S.save.coin = 1000;
  D.doRevive(true);
  check('第 1 次视频复活成功', S.reviveUsed === 1 && S.overlay === null, 'used=' + S.reviveUsed);
  S.overlay = 'fail'; S.running = false;
  const coinBefore2 = S.save.coin, usedBefore2 = S.reviveUsed;
  D.doRevive(false);
  check('第 2 次（巧币）被拒：次数用完，钱也没扣',
    S.reviveUsed === usedBefore2 && S.save.coin === coinBefore2 && S.overlay === 'fail',
    `used=${S.reviveUsed} coin=${S.save.coin}`);
  rec.plays.length = 0;
  D.adStart('revive');
  check('第 2 次（视频）也被 adStart 拦下', !S.adSim && !S.adWait,
    `adSim=${!!S.adSim} adWait=${!!S.adWait}`);

  /* 提示/翻倍用了 2 次，不该吃掉复活额度 */
  D.setupLevel(1);
  S.page = 'play'; S.overlay = 'fail'; S.running = false;
  S.reviveUsed = 0; S.save.coin = 1000; S.adLv = 2;
  D.doRevive(true);
  check('本关已看 2 次翻倍/提示后，仍能复活（额度解耦）',
    S.reviveUsed === 1 && S.adLv === 2, `used=${S.reviveUsed} adLv=${S.adLv}`);

  /* 换关重置 */
  D.setupLevel(2);
  check('进入下一关 reviveUsed 归零', S.reviveUsed === 0, String(S.reviveUsed));
}

/* ================= E. 失败面板 ================= */
section('E. 失败面板：两枚按钮置灰 + 文案时序');
{
  D.setupLevel(0);
  /* 复活成功提示已按用户要求删除：这里清掉前面「额度用完」留下的气泡，
   * 否则那句 toast 会混进按钮文案断言，把失败页本身验成失败。 */
  S.toast = null;
  S.page = 'play'; S.overlay = 'fail'; S.failT = 1200; S.running = false;
  S.reviveUsed = 0; S.save.streak = 0; S.streakBeforeFail = 5;
  S.save.coin = 1000;
  let f = resultFrame(null, 0);
  /* resultFrame 会强制 overlay='result'，这里单独画失败页 */
  S.overlay = 'fail'; rec.texts.length = 0; D.render();
  check('还有次数时说「复活可以保持连胜」（rvOk 时序正确）',
    textsHit('复活可以保持连胜').length === 1,
    rec.texts.filter(t => t.y > 0).map(t => t.s).filter(s => /连胜|复活/.test(s)).join(' | '));
  /* v0.102：按钮下方的解释行被用户要求删掉，额度只由按钮文案表达 */
  check('按钮下方不再有「每关仅此 1 次」说明行', textsHit('每关仅此 1 次').length === 0);
  /* v0.102：标题下的「倒计时归零 · 复活可继续本关」同样被要求删掉 */
  check('标题下方不再有「倒计时归零 · 复活可继续本关」说明行',
    textsHit('倒计时归零').length === 0);
  check('有次数时底部是「忍痛放弃」', textsHit('忍痛放弃').length === 1);

  S.reviveUsed = 1;
  rec.texts.length = 0; D.render();
  check('次数用尽时说「连胜已经清零，重新挑战从头开始」',
    textsHit('连胜已经清零，重新挑战从头开始').length === 1,
    rec.texts.filter(t => /连胜|复活/.test(t.s)).map(t => t.s).join(' | '));
  check('两枚按钮都置灰',
    textsHit('本关复活次数已用完').length === 1 && textsHit('复活次数已用完').length >= 1);
  check('底部改成「重新挑战」',
    textsHit('重新挑战').length >= 1 && textsHit('忍痛放弃').length === 0);
  /* v0.102：副标题「复活机会已用完 · 只能重新挑战」随说明行一并删除，
   * 用尽的信息改由按钮文案承载，这里断言那行确实没了。 */
  check('次数用完不再有「只能重新挑战」说明行',
    textsHit('只能重新挑战').length === 0);
}

/* ================= F. 连胜重算 + 不回归 ================= */
section('F. 连胜重算与 v0.97/v0.98 不回归');
{
  check('倒计时归零立即清零连胜（failLevel 里落盘 + 上行）',
    /function failLevel\(\)[\s\S]{0,1200}?s\.streak = 0/.test(coreSrc) &&
    /function failLevel\(\)[\s\S]{0,1200}?s\.streakSeen = \[\]/.test(coreSrc));
  check('复活才接回断点（重挑战不接）',
    /function doRevive\(byAd\)[\s\S]{0,1400}?s\.streak = state\.streakBeforeFail/.test(coreSrc));
  check('红勾仍关着（v0.98 的口径没被带坏）', CFG.WIN_CHECK.on === false);
  check('sfx_yes 仍在（430ms）', CFG.WIN_CHECK.yesAt === 430);
  check('差异图仍关着', CFG.FREE.diffOverlay === false);
  check('提示仍是短句', !/['"][^\n'"]*搬到它该在的位置[^\n'"]*['"]/.test(coreSrc));
  check('连胜仍只认首通', /if \(firstClear && s\.streakSeen\.indexOf\(k\) < 0\)/.test(coreSrc));

  /* 首通 +1，重打不涨 */
  resetSave({}, 0, []);
  winAt(0);
  const st1 = S.save.streak;
  winAt(0);
  check('首通 +1、重打同一关不再涨', st1 === 1 && S.save.streak === 1,
    `first=${st1} replay=${S.save.streak}`);
}

/* ================= G. 三端一致 ================= */
section('G. 三端一致');
function pick(p, re) { const m = fs.readFileSync(path.join(ROOT, p), 'utf8').match(re); return m ? m[1] : ''; }
for (const p of ['preview/js/config.js', 'miniprogram/js/config.js']) {
  check(p + ' 的 version 是 v0.99', pick(p, /version: *'(v[\d.]+)'/) === CFG.version,
    pick(p, /version: *'(v[\d.]+)'/));
  check(p + ' 的 reviveMax 是 1', /reviveMax: *1/.test(fs.readFileSync(path.join(ROOT, p), 'utf8')));
}
for (const p of ['preview/js/core.js', 'miniprogram/js/core.js']) {
  const src = fs.readFileSync(path.join(ROOT, p), 'utf8');
  check(p + ' 有 reviveLeft 闸', src.indexOf('reviveLeft()') > 0);
  check(p + ' 有 mulFx 撒金币', src.indexOf('drawCoinBurst') > 0);
  const atRv = src.search(/var rvOk\s*=\s*rvLeft\s*>\s*0/);
  check(p + ' 的 rvOk 在副标题之前赋值',
    atRv > 0 && atRv < src.indexOf('复活可以保持连胜'),
    `at=${atRv} subtitle=${src.indexOf('复活可以保持连胜')}`);
}
{
  const a = fs.readFileSync(path.join(ROOT, 'js/core.js'));
  const b = fs.readFileSync(path.join(ROOT, 'preview/js/core.js'));
  const c = fs.readFileSync(path.join(ROOT, 'miniprogram/js/core.js'));
  check('preview 与 miniprogram 两份 core.js 字节完全相同',
    b.length === c.length && b.equals(c), `preview=${b.length} mp=${c.length}`);
  check('产物里保留了 sfx_mul 与 mulFx（没被瘦身误删）',
    b.indexOf(Buffer.from('sfx_mul')) > 0 && b.indexOf(Buffer.from('mulFx')) > 0,
    `js=${a.length}`);
}

console.log(`\n${fail ? 'XX' : 'OK'}  ${total - fail}/${total} 项通过`);
process.exit(fail ? 1 : 0);
