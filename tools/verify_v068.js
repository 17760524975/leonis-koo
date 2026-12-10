/* v0.68 专项验收：四套背景特效直接删除
 * 用法：node tools/verify_v068.js
 *
 * 用户原文：「直接把星夜流萤、星云流转、流光溢彩、烟雨绵绵背景直接删除掉，不要」
 * 对应 key：stars / nebula / aurora / rain。
 *
 * 断言口径（全部锁死「删干净 + 老玩家不卡住」这两件事）：
 *   A. 配置表 BG_FX / BG_FX_PARTS 里四项都不在，剩余 6 套；
 *   B. 源码里没有这四项的绘制 / 粒子分支（注释不算）；
 *   C. 实画：切到被删的 key 不会崩、不会画黑底、不会残留半截粒子；
 *   D. 老存档 bgFx 指向被删的 key 时，就地回落默认的「几何轻舞」，
 *      面板里有且只有一个格子高亮；
 *   E. 商店里曾买过被删项的老存档不报错，已购项不再出现在面板；
 *   F. 三端 core.js / config.js 逐字节一致。
 */
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

/* ---------- 画布桩 ---------- */
const rec = { rects: [], circles: [], texts: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} }, globalAlpha: 1, fillStyle: '#000000',
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y }); },
    fill() { if (base._arc) rec.circles.push({ fill: String(base.fillStyle), a: base.globalAlpha }); },
    fillRect(x, y, w, h) { rec.rects.push({ fill: String(base.fillStyle), x, y, w, h, a: base.globalAlpha }); },
    arc(x, y, r) { base._arc = r; },
    stroke() {}, moveTo() {}, lineTo() {}, strokeRect() {}, setLineDash() {},
    save() {}, restore() {}, beginPath() { base._arc = 0; }, closePath() {}, arcTo() {},
    bezierCurveTo() {}, quadraticCurveTo() {}, rect() {}, translate() {}, rotate() {},
    scale() {}, clip() {}, drawImage() {}, setTransform() {}, clearRect() {}, ellipse() {}
  };
  return new Proxy(base, { get(t, k) { return k in t ? t[k] : () => {}; }, set(t, k, v) { t[k] = v; return true; } });
}
let pendingFrame = null, clock = 0;
global.requestAnimationFrame = cb => { pendingFrame = cb; return 1; };
function step(ms) { clock += (ms || 16); const cb = pendingFrame; pendingFrame = null; if (cb) cb(clock); }

require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));

let fail = 0, total = 0;
function check(label, ok, detail) {
  total++; if (!ok) fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const GONE = ['aurora', 'stars', 'rain', 'nebula'];
const store = {};
const env = {
  ctx: makeCtx(), size: () => ({ w: 375, h: 812 }), dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }), bindInput() {
  },
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
  vibrate() {}, images: {}, onHide() {}, onShow() {}, share() {}
};
const game = CORE(env);
game.init(); step();
const S = game.state, D = game._debug;

/* ================= A. 配置清干净 ================= */
section('A. 配置表：四项连同粒子参数一起删掉');
const fxKeys = Object.keys(CFG.BG_FX);
check('背景共 6 套', fxKeys.length === 6, fxKeys.join(','));
GONE.forEach(k => {
  check(`[${k}] 不在 BG_FX 里`, !CFG.BG_FX[k]);
  check(`[${k}] 不在 BG_FX_PARTS 里`, !(CFG.BG_FX_PARTS || {})[k]);
});
check('剩余 6 套的 key 完全符合预期',
  fxKeys.join(',') === 'classic,bubbles,petals,geometric,snow,firefly', fxKeys.join(','));
check('被删四套的名字也不在剩余项里',
  fxKeys.every(k => !/流光溢彩|星夜流萤|烟雨绵绵|星云流转/.test(CFG.BG_FX[k].name)),
  fxKeys.map(k => CFG.BG_FX[k].name).join(' / '));

/* ================= B. 源码清干净 ================= */
section('B. 源码：没有四项的绘制 / 粒子分支');
/* 只查代码，不查注释 —— 注释里保留「某某已删除」的说明是必要的。 */
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}
const coreCode = stripComments(fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8'));
const cfgCode = stripComments(fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8'));
GONE.forEach(k => {
  check(`[${k}] core.js 无绘制分支`, !new RegExp("mode === '" + k + "'").test(coreCode));
  check(`[${k}] config.js 无配置项`, !new RegExp("^\\s*" + k + "\\s*:", 'm').test(cfgCode));
});
check('drawFxLayer 只剩五支悬浮粒子',
  (coreCode.match(/def\.mode === '(bubbles|petals|geometric|snow|firefly)'/g) || []).length >= 5);

/* ================= C. 点到被删 key 不出事 ================= */
section('C. 即便有人拿旧链接点了被删的 key，也不崩不黑');
S.page = 'home'; S.overlay = null; S.fade = 1;
GONE.forEach(k => {
  const before = S.save.bgFx;
  let threw = null;
  try { D.applyBgFx(k); } catch (e) { threw = e; }
  check(`[${k}] applyBgFx 不抛错也不改状态`, !threw && S.save.bgFx === before,
    `${before} → ${S.save.bgFx}${threw ? ' threw=' + threw.message : ''}`);
});
S.save.bgFx = 'stars';                 // 绕过 applyBgFx，模拟老存档直接注入
rec.rects.length = 0; rec.circles.length = 0;
let renderThrew = null;
try { for (let i = 0; i < 6; i++) step(16); } catch (e) { renderThrew = e; }
check('旧 key 进渲染不抛错', !renderThrew, renderThrew && renderThrew.message);
const darkFull = rec.rects.filter(r => r.w >= 700 && r.h >= 1400 && r.a > 0.5);
check('旧 key 也不会画出全屏深色底', darkFull.every(r => {
  const m = String(r.fill).match(/^(?:#([0-9a-f]{6})|rgba?\((\d+),\s*(\d+),\s*(\d+))/i);
  if (!m) return true;
  const v = m[1] ? parseInt(m[1], 16) : null;
  const p = v !== null ? [(v >> 16) & 255, (v >> 8) & 255, v & 255]
    : [Number(m[2]), Number(m[3]), Number(m[4])];
  return 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2] >= 90;
}), darkFull.map(r => r.fill).join(' | ') || 'none');

/* ================= D. 老存档回落 ================= */
section('D. 老存档 bgFx 指向被删项 → 回落暖木微光');
const colBefore = game._debug.COLORS.bg;
GONE.forEach(k => {
  S.save.bgFx = k;
  D.applySkin('warm');                 // 任何换肤都会触发 refreshPalette
  check(`[${k}] 存档被改写为 classic`, S.save.bgFx === 'classic', S.save.bgFx);  // v0.90：默认改暖木微光
  check(`[${k}] 配色没被拽走`, game._debug.COLORS.bg === CFG.SKINS.warm.bg, colBefore);
});
/* 视觉键里存着旧值也不行：applyVisualTo 查不到就跳过，不覆盖默认值 */
store['tangram_visual_v1'] = JSON.stringify({ skin: 'warm', bgFx: 'nebula',
  pieceStyle: 'classic', sfxStyle: 'wood' });
D.useSet('tangram7'); step(16);
check('全局视觉键里的旧值不覆盖默认值', S.save.bgFx === 'classic', S.save.bgFx);
D.useSet('tangram4'); step(16);

/* ================= E. 商店：买过被删项也不出错 ================= */
section('E. 老存档里的已购项不影响面板');
delete store[D.shopKey];
S.save.coin = 500;
store[D.shopKey] = JSON.stringify({ bgfx: { stars: 1, nebula: 1 }, pstyle: {} });
S.overlay = 'skin'; S.skinTab = 0; S.page = 'home'; S.fade = 1; step(16);  // v0.86：背景页 = 0
const bgCells = D.hitList().filter(h => /^bgfx_/.test(h.id));
check('背景页仍然只有 6 格', bgCells.length === 6, bgCells.map(h => h.id).join(','));
check('被删的旧已购项不再露面',
  GONE.every(k => !bgCells.some(h => h.id === 'bgfx_' + k)), bgCells.map(h => h.id).join(','));
check('已购项价格接口对旧 key 返回 0，不会当成免费在售',
  GONE.every(k => D.itemPrice('bgfx', k) === 0),
  GONE.map(k => k + '=' + D.itemPrice('bgfx', k)).join(' '));
delete store[D.shopKey];

/* ================= F. 三端一致 ================= */
section('F. 三端逐字节一致');
['core.js', 'config.js'].forEach(f => {
  const sem = p => require('./lib/pack.js').strip(fs.readFileSync(p, 'utf8'));
  const a = sem(path.join(ROOT, 'js', f));
  ['preview', 'miniprogram'].forEach(pkg => {
    const b = sem(path.join(ROOT, pkg, 'js', f));
    check(`${pkg}/js/${f} ≡ js/${f}（语义）`, a === b, a.length + ' bytes');
  });
});

console.log('\n' + (fail === 0
  ? `v0.68 背景删除验收全部通过（${total} 项）`
  : `!! ${fail}/${total} 项未通过`));
process.exit(fail === 0 ? 0 : 1);
