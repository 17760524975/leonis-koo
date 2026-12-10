/* v0.87 专项验收：体力分母可见 + 关卡卡片删掉小字关号
 * 用法：node tools/verify_v087.js
 *
 * 用户两条反馈：
 *   1.「体力后面的数字看不见了」——对局页 HUD 体力胶囊里，「14」后面那截「/16」
 *      写的是 rgba(255,255,255,0.72)：白字是 v0.38 深色胶囊时代留下的，
 *      现在胶囊恒为奶油白（pillFill 0.95），白压在奶油上等于没写，真机上整段消失。
 *   2.「关卡下面的计数删掉」——关卡卡片星星行下方那颗小字关号（20 / 25 / 28）。
 *
 * 断言口径：
 *   A. 分母换成墨色后：不是白字、压在胶囊上的对比度 ≥ 4.5:1、仍比主数字淡（层级还在）；
 *      主数字对比度更高，两者色差足够肉眼分层。
 *   B. 关卡页：屏上不再出现纯数字文本（关号），但 20 个 lvl_* 热区、
 *      「待解锁」文案和「↑N」补星标签一个不少。
 *   C. 源码层：那行关号绘制确实被删（不是靠条件隐藏），且没有留下白字分母。
 *   D. 三端一致。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

/* ---------- 记录型 ctx：记文字 + 填充色 ---------- */
const rec = { texts: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1,
    measureText(s) { return { width: String(s).length * 14 }; },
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

function makeGame() {
  const store = {};
  const env = {
    ctx: makeCtx(), tutorial: false,
    size: () => ({ w: 375, h: 812 }), dpr: () => 3,
    safeInsets: () => ({ top: 20, bottom: 0 }),
    bindInput() {},
    storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
    audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
    vibrate() {}, images: {}, onHide() {}, onShow() {}, share() {}
  };
  const g = CORE(env);
  g.init();
  return g;
}

/* ---------- 颜色工具：把任何 fillStyle 解析成 rgba，再按 alpha 合成 ---------- */
function parseColor(s) {
  s = String(s).trim();
  let m = s.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const p = m[1].split(',').map(v => parseFloat(v));
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  }
  m = s.match(/^#([0-9a-f]{6})$/i);
  if (m) {
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255, 1];
  }
  return null;
}
function over(fg, bg) {
  const a = fg[3];
  return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
}
function lum(c) {
  const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}
function contrast(a, b) {
  const l1 = lum(a), l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/* ================= A. 对局页 HUD：体力分母要看得见 ================= */
section('A. 对局页 HUD：体力「/16」不再隐形');
const g1 = makeGame();
g1._debug.setupLevel(2);
g1.state.page = 'play';
g1.state.overlay = null;
g1.state.fade = 1;
rec.texts.length = 0;
g1._debug.render();

const HM = CFG.LAYOUT.HUD_MIN;
const pillRgb = over(parseColor(HM.pillFill), [255, 255, 255]);   // 胶囊压在浅底上
const energy = g1.state.save.energy, emax = g1.state.save.energyMax;
const subTxt = rec.texts.find(t => t.s === '/' + emax);
const numTxt = rec.texts.find(t => t.s === String(energy));
check('采集到体力分母「/' + emax + '」', !!subTxt, subTxt && subTxt.s);
check('采集到体力主数字「' + energy + '」', !!numTxt, numTxt && numTxt.s);
if (subTxt && numTxt) {
  const subC = parseColor(subTxt.fill);
  const numC = parseColor(numTxt.fill);
  check('分母不是白字（v0.38 遗留的 rgba(255,255,255,*) 已换掉）',
    !(subC[0] === 255 && subC[1] === 255 && subC[2] === 255), subTxt.fill);
  const subOnPill = over(subC, pillRgb);
  const cSub = contrast(subOnPill, pillRgb);
  check('分母压在胶囊上的对比度 ≥ 4.5:1', cSub >= 4.5, cSub.toFixed(2) + ':1');
  const cNum = contrast(over(numC, pillRgb), pillRgb);
  check('主数字仍是最高对比度（层级没颠倒）', cNum > cSub, `${cNum.toFixed(2)} vs ${cSub.toFixed(2)}`);
  check('两者色差够分层（主数字更黑，分母至少淡 40 级亮度）',
    lum(pillRgb) - lum(subOnPill) >= 0.25,
    `Δlum=${(lum(pillRgb) - lum(subOnPill)).toFixed(2)}`);
}
check('分母仍然紧跟主数字（x 递增，不叠在一起）',
  !!subTxt && !!numTxt && subTxt.x > numTxt.x, `${numTxt && numTxt.x} → ${subTxt && subTxt.x}`);

/* ================= B. 关卡页：小字关号已删 ================= */
section('B. 关卡页：星星行下方的计数不再出现');
const g2 = makeGame();
const S2 = g2.state, D2 = g2._debug;
S2.save.unlockedMax = 20;
for (let i = 1; i < 20; i++) S2.save.starOf[String(i)] = (i % 3) + 1;   // 造出 1~3 星混合
S2.page = 'levels';
S2.overlay = null;
S2.dirty = true;
rec.texts.length = 0;
D2.render();

const bareNums = rec.texts.filter(t => /^\d+$/.test(t.s));
check('屏上不再有任何纯数字文本（关号）', bareNums.length === 0,
  bareNums.map(t => t.s).join(',') || 'none');
const hits = D2.hitList();
const lvlHits = hits.filter(h => /^lvl_\d+$/.test(h.id));
check('20 个关卡热区一个没少（点哪关还是哪关）', lvlHits.length === 20,
  lvlHits.length + ' :: ' + lvlHits.slice(0, 3).map(h => h.id).join(','));
const gainTags = rec.texts.filter(t => /^↑\d+$/.test(t.s));
check('「↑N」补星标签保留（有价签的卡都还在）', gainTags.length >= 5,
  gainTags.map(t => t.s).join(','));
check('未解锁卡仍有「待解锁」文案',
  rec.texts.filter(t => t.s === '待解锁').length === 1,
  String(rec.texts.filter(t => t.s === '待解锁').length));   // unlockedMax=20 → 只剩第 20 关是锁的
const starTexts = rec.texts.filter(t => /^★+$/.test(t.s));
check('星星行本身没被动（不出现 ★ 文本，星星走贴图 / 矢量）', starTexts.length === 0);

/* ================= C. 源码层：删的是那行绘制，不是被条件藏起来 ================= */
section('C. 源码层：白字分母与关号绘制都已消失');
const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
check('不再有 text(String(idx + 1), cx, cellY + 74 …) 这行',
  !/text\(String\(idx \+ 1\), cx, cellY \+ 74/.test(coreSrc));
check('分母那行不再是白字（text(r.sub, … rgba(255,255,255…) 已绝迹）',
  !/text\(r\.sub,[\s\S]{0,160}?rgba\(255,255,255/.test(coreSrc));
check('别处仍该有白 0.72 的高光渐变（只清文字，不动光效）',
  /'rgba\(255,255,255,0\.72\)'/.test(coreSrc));
check('分母色改成从正文墨色派生（hexA(M.textColor, …)）',
  /text\(r\.sub,[\s\S]{0,80}hexA\(M\.textColor, 0\.72\)/.test(coreSrc));

/* ================= D. 三端一致 ================= */
section('D. 三端逐字节一致');
['core.js', 'config.js'].forEach(f => {
  const strip = src => require('./lib/pack.js').strip(src);
  const a = strip(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'));
  ['preview', 'miniprogram'].forEach(pkg => {
    const b = strip(fs.readFileSync(path.join(ROOT, pkg, 'js', f), 'utf8'));
    check(`${pkg}/js/${f} ≡ js/${f}（语义）`, a === b, a.length + ' bytes');
  });
});
const verNum = require('./vercmp')((fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8')
  .match(/version:\s*'v([\d.]+)'/) || [0, 0])[1]);
check('版本号 ≥ v0.87', verNum >= require('./vercmp')('v0.87'), CFG.version);

console.log('\n' + (fail === 0
  ? `v0.87 验收全部通过（${total} 项）`
  : `!! ${fail}/${total} 项未通过`));
process.exit(fail === 0 ? 0 : 1);
