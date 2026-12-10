/* v0.100 专项验收：复活只 1 次 / 提示看视频只 1 次 / 第 1 关教学演示卡
 * 用法：node tools/verify_v100.js
 *
 * 用户 12/4 原文：
 *   1、「看视频复活或者巧币复活都只有一次机会，用完不能再复活。」
 *   2、「查找道具看视频免费一次改为也只能用一次，用完不能再用。」
 *   3、「现在的教学根本不知道在干嘛，我觉得你应该在画布中央区域把图形怎么拼的图案
 *       画出来，然后使用一个白色的小手放在板件上示意玩家将用手把板件拖动到对应的
 *       位置并使用旋转、反面来将板件调整好，如果需要对板件进行反面的提示玩家双击
 *       板件可以快速反面或者点击反面的按钮，你现在跳过教学的文字放的位置也不对。
 *       应该放到画布右下角」
 *
 * 分段：
 *   A 配置与版本
 *   B 复活：1 次上限、视频与巧币共用、双重守卫、换关重置
 *   C 提示看视频：1 次上限、不占翻倍额度、换关重置、面板置灰文案
 *   D 教学演示卡：几何 / 选块 / 画面元素 / 收起时机 / 跳过在右下角
 *   E 三端一致
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const rec = { texts: [], plays: [] };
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
    beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {},
    ellipse() {}, arc() {}, arcTo() {}, rect() {}, fillRect() {}, strokeRect() {},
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
  tutorial: true,          // v0.100 要验教学演示卡，默认开着
  size: () => ({ w: 375, h: 812 }),
  dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { env._in = fn; },
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: {
    unlock() {}, setEnabled() {}, duck() {}, setVisible() {}, setScene() {}, halt() {},
    play(name) { rec.plays.push({ name }); }
  },
  vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {}
};

const game = CORE(env);
game.init();
const S = game.state, D = game._debug;
for (let i = 0; i < 3; i++) step(16);
const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');

/* ================= A. 配置与版本 ================= */
section('A. 配置与版本');
/* v0.101：改为「≥ v0.100」，避免每推进一版就把这条钉死断言弄红。 */
check('版本号 ≥ v0.100',
  require('./vercmp')(CFG.version) >= require('./vercmp')('v0.100'), CFG.version);
check('复活上限 = 1', CFG.ECON.reviveMax === 1, String(CFG.ECON.reviveMax));
check('提示看视频上限 = 1', CFG.ECON.hintAdMax === 1, String(CFG.ECON.hintAdMax));
check('翻倍看视频额度仍是 3（没被误伤）', CFG.ECON.adPerLevel === 3, String(CFG.ECON.adPerLevel));
check('教学演示卡有尺寸与收起阈值',
  CFG.TUTORIAL.stageW >= 320 && CFG.TUTORIAL.stageH >= 280 &&
  CFG.TUTORIAL.stageOnUntil === 3,
  `${CFG.TUTORIAL.stageW}×${CFG.TUTORIAL.stageH} / until ${CFG.TUTORIAL.stageOnUntil}`);

/* ================= B. 复活只有 1 次 ================= */
section('B. 复活：视频/巧币共用 1 次');
{
  D.useSet('tangram4');
  D.go('play'); D.setupLevel(0);
  S.page = 'play'; S.overlay = 'fail'; S.running = false;
  S.reviveUsed = 0; S.save.coin = 1000;
  D.doRevive(true);
  check('第 1 次（视频）复活成功', S.reviveUsed === 1 && S.overlay === null, 'used=' + S.reviveUsed);

  S.overlay = 'fail'; S.running = false;
  const coin0 = S.save.coin;
  D.doRevive(false);
  check('第 2 次（巧币）被拒且不扣钱',
    S.reviveUsed === 1 && S.overlay === 'fail' && S.save.coin === coin0,
    `used=${S.reviveUsed} coin=${S.save.coin}`);
  D.adStart('revive');
  check('第 2 次（视频）也被 adStart 拦下', !S.adSim && !S.adWait,
    `adSim=${!!S.adSim} adWait=${!!S.adWait}`);

  /* 反过来：先用巧币，视频那条也必须关着 */
  D.setupLevel(1);
  S.page = 'play'; S.overlay = 'fail'; S.running = false;
  S.reviveUsed = 0; S.save.coin = 1000;
  D.doRevive(false);
  check('第 1 次换成巧币也能复活（扣 80）',
    S.reviveUsed === 1 && S.save.coin === 1000 - CFG.ECON.coinRevive,
    `used=${S.reviveUsed} coin=${S.save.coin}`);
  D.adStart('revive');
  check('巧币用掉之后，视频复活同样被拦', !S.adSim && !S.adWait);

  D.setupLevel(2);
  check('换关后复活次数归零', S.reviveUsed === 0, String(S.reviveUsed));
}

/* ================= C. 提示看视频只有 1 次 ================= */
section('C. 提示「免费一次」只有 1 次');
{
  D.setupLevel(0);
  S.page = 'play'; S.overlay = null; S.hintAd = 0; S.adLv = 0;
  check('新关卡提示广告额度是 1', D.hintAdLeft() === 1, String(D.hintAdLeft()));
  D.adStart('hint');
  check('第 1 次能拉起视频', !!S.adSim, JSON.stringify(S.adSim && S.adSim.kind));
  D.adFinish();
  check('用掉之后额度归零', D.hintAdLeft() === 0, String(D.hintAdLeft()));
  D.adStart('hint');
  check('第 2 次被拦下（不启动广告）', !S.adSim && !S.adWait);
  check('提示这条不占翻倍额度（adLv 还是 0）', (S.adLv || 0) === 0 && D.adLvLeft() === 3,
    `adLv=${S.adLv} left=${D.adLvLeft()}`);

  D.setupLevel(1);
  check('换关后提示额度重置为 1', D.hintAdLeft() === 1, String(D.hintAdLeft()));

  /* 面板置灰文案 */
  check('面板文案：还能用时写「免费一次」', coreSrc.indexOf("'免费一次'") > 0);
  check('面板文案：用完后写「本关免费机会已用完」',
    coreSrc.indexOf('本关免费机会已用完') > 0);
  check('面板底部写清「每关只能看 1 次视频换提示」',
    coreSrc.indexOf('每关只能看 1 次视频换提示') > 0);
}

/* ================= D. 教学演示卡 ================= */
section('D. 教学演示卡：中央拼法图 + 白色小手');
{
  D.useSet('tangram4');
  D.go('play'); D.setupLevel(0);
  const lv4 = D.LEVELS[0];
  const geo4 = D.tutStageGeo(lv4);
  check('演示卡算得出来（有几何）', !!geo4 && geo4.k > 0);
  check('卡片落在画布中央区域',
    geo4 && geo4.x > 200 && geo4.x + geo4.w < 700 &&
    geo4.y > 340 && geo4.y + geo4.h < 900,
    geo4 ? `x=${Math.round(geo4.x)} y=${Math.round(geo4.y)} ${geo4.w}×${geo4.h}` : 'null');
  const Q = CFG.FREE.qcard || { dx: 16, w: 200 };
  check('卡片不压左上角题目卡（x 起点在卡右侧）',
    geo4 && geo4.x > 8 + Q.dx + Q.w, geo4 ? Math.round(geo4.x) + ' vs ' + (8 + Q.dx + Q.w) : 'null');
  check('演示块优先挑「要翻面」的那块（四巧板第 1 关是 C）',
    lv4.solution[D.tutDemoIdx(lv4)].id === 'C',
    lv4.solution[D.tutDemoIdx(lv4)].id);

  D.useSet('tangram7');
  D.go('play'); D.setupLevel(0);
  const lv7 = D.LEVELS[0];
  check('七巧板第 1 关挑「要转角度」的那块（T2）',
    lv7.solution[D.tutDemoIdx(lv7)].id === 'T2',
    lv7.solution[D.tutDemoIdx(lv7)].id);
  const geo7 = D.tutStageGeo(lv7);
  check('七巧板也画得出演示卡', !!geo7 && geo7.k > 0,
    geo7 ? `k=${geo7.k.toFixed(2)}` : 'null');

  /* 画面元素：卡片标题 + 说明文字 + 白手 + 拖拽/旋转/翻面三种提示 */
  D.useSet('tangram4');
  D.go('play'); D.setupLevel(0);
  S.steps = 0; rec.texts.length = 0;
  D.render();
  const tx = rec.texts.map(t => t.s);
  check('画面上有「拼法示意」卡', tx.indexOf('拼法示意') >= 0, tx.filter(s => /拼法/.test(s)).join('|'));
  check('画面上有「照着摆」', tx.indexOf('照着摆') >= 0);
  check('卡内说明文字在（拖到虚线处）',
    tx.some(s => /拖到虚线处/.test(s)), tx.filter(s => /拖到|转正|翻面/.test(s)).join('|'));

  check('源码里有白色小手绘制（drawHandPointer）', coreSrc.indexOf('function drawHandPointer') > 0);
  check('白手画的是手形（贝塞尔曲线，不是圆点）',
    /* v0.110：矢量手成了纯兜底（图片在时先 return），窗口从 1400 放到 2400 ——
     * 图片分支和注释把 path() 里的第一条曲线推到 1488 字符处，断言本身没变。 */
    /function drawHandPointer[\s\S]{0,2400}?quadraticCurveTo/.test(coreSrc));
  check('三个阶段的说明都在（拖 / 转正 / 翻面）',
    coreSrc.indexOf('按住板子，拖到虚线处') > 0 &&
    coreSrc.indexOf('拖住小圆点，把板子转正') > 0 &&
    coreSrc.indexOf('要翻面：双击板子，或点下方翻面按钮') > 0);
  check('演示里真的会「翻面」（按 flipped 切几何）',
    /var flipOn = !!demo\.flipped && pFlip >= 0\.5;/.test(coreSrc) && /flipped: flipOn/.test(coreSrc));

  /* 收起时机 */
  S.steps = 3; rec.texts.length = 0;
  D.render();
    /* v0.106 反转：用户 12/4 要求「拼法示意不能消失掉，拼通关或点跳过才消失」，
   * 所以这里断言的是相反的性质 —— 摆到 3 块后卡片仍在，只是缩小让路。 */
  check('摆到 3 块后演示卡仍在（v0.106 反转旧口径）',
    rec.texts.some(t => t.s === '拼法示意'));

  /* 跳过热区：画布右下角 */
  S.steps = 0; rec.texts.length = 0;
  D.render();
  const sk = D.hitList().find(h => h.id === 'tut_skip');
  check('「跳过教学」挂在画布右下角',
    !!sk && sk.x + sk.w / 2 > 600 && sk.y + sk.h / 2 > 1200,
    sk ? `cx=${Math.round(sk.x + sk.w / 2)} cy=${Math.round(sk.y + sk.h / 2)}` : 'missing');
  /* 文字坐标被画布的 dpr 变换放大过，这里只确认"只画了一处"，
   * 位置由上面的热区断言（设计坐标）来守。 */
  check('跳过文字只画一处（不与指令条抢位置）',
    rec.texts.filter(t => t.s === CFG.TUTORIAL.skipText).length === 1,
    rec.texts.filter(t => t.s === CFG.TUTORIAL.skipText).length + ' 处');
}

/* ================= E. 三端一致 ================= */
section('E. 三端一致');
for (const p of ['preview/js/config.js', 'miniprogram/js/config.js']) {
  const cfg = fs.readFileSync(path.join(ROOT, p), 'utf8');
  check(p + ' 版本 ≥ v0.100',
    (function () {
      const m = cfg.match(/version: *'v([\d.]+)'/);
      return !!m && require('../tools/vercmp')(m[1]) >= require('../tools/vercmp')('v0.100');
    })());
  check(p + ' 复活上限 1', /reviveMax: *1/.test(cfg));
  check(p + ' 提示广告上限 1', /hintAdMax: *1/.test(cfg));
}
{
  const a = fs.readFileSync(path.join(ROOT, 'preview/js/core.js'));
  const b = fs.readFileSync(path.join(ROOT, 'miniprogram/js/core.js'));
  check('两个包的 core.js 字节一致', a.length === b.length && a.equals(b), a.length + ' bytes');
}

console.log('\n' + (fail === 0
  ? `v0.100 验收全部通过（${total} 项）`
  : `v0.100 验收：${total - fail}/${total} 项通过，${fail} 项失败`));
process.exit(fail === 0 ? 0 : 1);
