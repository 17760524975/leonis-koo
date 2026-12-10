/* v0.67 + v0.68 合并验收：下线夜间护眼配色 + 去掉黑底 + 删除四套背景特效
 * 用法：node tools/verify_v067.js
 *
 * 需求原文：
 *   v0.67「皮肤中把夜间护眼配色去掉，还有背景中的黑色背景都去掉，有星夜流萤 萤火之森 星云流转」；
 *   v0.68「直接把星夜流萤、星云流转、流光溢彩、烟雨绵绵背景直接删除掉，不要」。
 *
 * 断言口径：
 *   A. 皮肤表只剩三套浅色（暖木 / 薄荷 / 夜空），dusk 与 sunset / ocean 都不在；
 *   B. 背景表只剩 6 套，被删的 stars / nebula / aurora / rain 四项彻底不在；
 *   C. 现有背景下配色原封不动停在皮肤自己那套，darkSkin / darkFx / darkUi 全 false；
 *   D. 实画：主页渲染里不存在「铺满全屏且亮度 < 90」的填充；
 *   E. 实画：萤火之森的招牌粒子画出来了，且浅底可读（亮度差 ≥ 60）；
 *   F. 配色面板 3 格、背景面板 6 格，卡片高度跟着行数收，关闭按钮仍在屏内；
 *   G. 老存档 skin='dusk' 静默回落暖木；
 *   H. 三端 core.js / config.js 逐字节一致。
 *
 * 注：v0.68 的四套删除专项另见 verify_v068.js（含老存档 bgFx 回落、源码不留绘制分支）。
 */
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

/* ---------- 画布桩：记录文字 / 填充 / 圆弧（圆弧用来数粒子） ---------- */
const rec = { texts: [], fills: [], rects: [], circles: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1,
    fillStyle: '#000000',
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y, fill: String(base.fillStyle) }); },
    fill() {
      const c = String(base.fillStyle);
      rec.fills.push(c);
      if (base._arc) rec.circles.push({ fill: c, r: base._arc, a: base.globalAlpha });
    },
    fillRect(x, y, w, h) {
      const c = String(base.fillStyle);
      rec.rects.push({ fill: c, x, y, w, h, a: base.globalAlpha });
    },
    arc(x, y, r) { base._arc = r; },
    stroke() {}, moveTo() {}, lineTo() {}, strokeRect() {},
    setLineDash() {}, save() {}, restore() {}, beginPath() { base._arc = 0; }, closePath() {}, arcTo() {},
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
const env = {
  ctx: makeCtx(),
  size: () => ({ w: 375, h: 812 }), dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { env._in = fn; },
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
  vibrate() {}, images: {}, onHide() {}, onShow() {}, share() {}
};

const game = CORE(env);
game.init();
step();
const S = game.state, D = game._debug;

/* '#RRGGBB' / 'rgba(r,g,b,a)' → 0..255 加权亮度 */
function luma(c) {
  let r, g, b;
  if (!c) return null;
  c = String(c);
  if (c[0] === '#') {
    let h = c.slice(1);
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length < 6) return null;
    const v = parseInt(h, 16);
    r = (v >> 16) & 255; g = (v >> 8) & 255; b = v & 255;
  } else {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(',').map(Number);
    r = p[0]; g = p[1]; b = p[2];
  }
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/* ================= A. 皮肤表只剩三套浅色 ================= */
section('A. 皮肤表：只剩暖木 / 薄荷 / 夜空');
const skinKeys = Object.keys(CFG.SKINS);
check('配色共 3 套', skinKeys.length === 3, skinKeys.join(','));
check('三套是 warm / mint / night',
  ['warm', 'mint', 'night'].every(k => !!CFG.SKINS[k]), skinKeys.join(','));
check('夜间护眼 dusk 已下线', !CFG.SKINS.dusk);
check('更早下线的 sunset / ocean 也没有回来', !CFG.SKINS.sunset && !CFG.SKINS.ocean);
check('没有一套皮肤带 dark:true', skinKeys.every(k => !CFG.SKINS[k].dark),
  skinKeys.filter(k => CFG.SKINS[k].dark).join(',') || 'none');
check('三套皮肤全是浅底（bg 亮度 > 150）',
  skinKeys.every(k => luma(CFG.SKINS[k].bg) > 150),
  skinKeys.map(k => k + '=' + Math.round(luma(CFG.SKINS[k].bg))).join(' '));

/* ================= B. 背景表删掉四套 ================= */
section('B. 背景特效：四套已删除，无 dark');
const fxKeys = Object.keys(CFG.BG_FX);
const darkFx = fxKeys.filter(k => CFG.BG_FX[k].dark);
check('没有任何背景特效带 dark:true', darkFx.length === 0, darkFx.join(',') || 'none');
check('背景共 6 套', fxKeys.length === 6, fxKeys.join(','));
check('流光溢彩 / 星夜流萤 / 烟雨绵绵 / 星云流转 四项都不在配置里',
  ['aurora', 'stars', 'rain', 'nebula'].every(k => !CFG.BG_FX[k]), fxKeys.join(','));
check('粒子参数表也跟着删干净',
  ['aurora', 'stars', 'rain', 'nebula'].every(k => !(CFG.BG_FX_PARTS || {})[k]),
  Object.keys(CFG.BG_FX_PARTS).join(','));
check('剩下的六套都是浅底可读的悬浮效果',
  fxKeys.join(',') === 'classic,bubbles,petals,geometric,snow,firefly', fxKeys.join(','));

/* ================= C. 配色不再被拽进深色 ================= */
section('C. 选任何现存背景：配色必须停在皮肤自己那套');
D.applySkin('warm');
fxKeys.forEach(k => {
  D.applyBgFx(k); step(16);
  const C = game._debug.COLORS;
  check(`[${k}] COL.bg 仍是暖木底色`, C.bg === CFG.SKINS.warm.bg, C.bg);
  check(`[${k}] COL.text 没被换成 DARK_PAL 的近白字`, C.text !== CFG.DARK_PAL.text, C.text);
  check(`[${k}] darkFx / darkUi 都是 false`,
    !S.darkFx && !S.darkSkin && !S.darkUi, `fx=${S.darkFx} skin=${S.darkSkin} ui=${S.darkUi}`);
});

/* ================= D. 实画：没有全屏黑底 ================= */
section('D. 实画：主页里不存在「铺满全屏且很暗」的填充');
fxKeys.forEach(k => {
  D.applyBgFx(k); S.page = 'home'; S.overlay = null; S.fade = 1;
  rec.rects.length = 0; rec.circles.length = 0;
  for (let i = 0; i < 6; i++) step(16);
  /* 黑底是 drawFxDarkBase 的 ctx.fillRect(0, 0, W, H)，一定会命中这条：
   * 面积覆盖整幅（w ≥ 700 且 h ≥ 1400）且颜色亮度 < 90。 */
  const darkFull = rec.rects.filter(r =>
    r.w >= 700 && r.h >= 1400 && r.a > 0.5 && luma(r.fill) !== null && luma(r.fill) < 90);
  check(`[${k}] 没有全屏深色填充`, darkFull.length === 0,
    darkFull.map(r => r.fill + ' ' + Math.round(luma(r.fill))).join(' | ') || 'none');
  /* 反过来也要有底：皮肤底色必须真的铺满，不能什么都没有 */
  const anyLight = rec.rects.some(r => r.w >= 700 && luma(r.fill) > 150);
  check(`[${k}] 皮肤底色照常铺满（不是留空）`, anyLight);
});

/* ================= E. 萤火粒子画出来了，且浅底看得见 ================= */
section('E. 萤火之森的粒子：画得出、浅底可读');
/* 招牌色 = v0.67 按浅底重挑的那两个（core.js firefly 分支） */
const SIGN = ['#7FA83A', '#C9812A'];
D.applyBgFx('firefly'); S.page = 'home'; S.overlay = null; S.fade = 1;
rec.circles.length = 0;
for (let i = 0; i < 6; i++) step(16);
const hit = rec.circles.filter(c => SIGN.indexOf(c.fill) >= 0);
check('招牌粒子画出来了（≥ 10 个圆）', hit.length >= 10, hit.length + ' 个');
/* 可读性：粒子色与皮肤底色亮度差 ≥ 60，低于这个数在米色纸上看就是一片雾 */
const bg = CFG.SKINS[S.save.skin || 'warm'].bg;
const gap = Math.round(Math.abs(luma(bg) - luma(SIGN[0])));
check('粒子色与底色亮度差 ≥ 60', gap >= 60, `${Math.round(luma(bg))} vs ${Math.round(luma(SIGN[0]))} → ${gap}`);
/* 初雪是白点 + 冷色描边，不在上面的亮度差口径里，但必须真的画出粒子 */
D.applyBgFx('snow'); rec.circles.length = 0;
for (let i = 0; i < 6; i++) step(16);
check('初雪纷飞的白色粒子照常画出（≥ 10 个圆）',
  rec.circles.filter(c => c.fill === '#FFFFFF').length >= 10,
  rec.circles.filter(c => c.fill === '#FFFFFF').length + ' 个');
D.applyBgFx('geometric');

/* ================= F. 面板：配色页已删 / 背景 6 格 / 板件 9 格 ================= */
section('F. 皮肤面板：配色页已删，第一页是 6 格背景');
D.applySkin('warm'); S.overlay = 'skin'; S.skinTab = 0; S.skinScroll = 0; step(16);
const hitsSkin = D.hitList();
/* v0.86：用户要求删掉「配色」页签 → 面板不再产出任何 skin_* 卡片热区 */
const skinCells = hitsSkin.filter(h => /^skin_(?!tab_)/.test(h.id) && h.id !== 'skin_buy');
check('配色页整页消失（0 个 skin_ 卡片热区）', skinCells.length === 0,
  skinCells.map(h => h.id).join(',') || 'none');
check('分类页签收到 3 个', hitsSkin.filter(h => /^skin_tab_/.test(h.id)).length === 3,
  hitsSkin.filter(h => /^skin_tab_/.test(h.id)).map(h => h.id).join(','));
check('第一页（tab 0）就是 6 格背景',
  hitsSkin.filter(h => /^bgfx_/.test(h.id)).length === 6,
  hitsSkin.filter(h => /^bgfx_/.test(h.id)).map(h => h.id).join(','));
const closeHit = hitsSkin.filter(h => h.id === 'close_sheet')[0];
check('关闭按钮仍在可视范围内', !!closeHit && closeHit.y > 0 && closeHit.y < 1624,
  closeHit && Math.round(closeHit.y));
/* 3 套皮肤只占一行（3 列），卡片高度必须从 720 收到 540 ——
 * 否则下面空出小半张卡，看着像少了东西。 */
const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
check('卡片高度有一行档位（rows0 ≤ 1 → 540）',
  /rows0 <= 1 \? 540/.test(coreSrc));
check('已经不再引用 dusk 的任何渲染分支',
  !/skin_dusk|SKINS\.dusk|COLORS\.dusk/.test(coreSrc));
S.skinTab = 1; step(16);
const psCells = D.hitList().filter(h => /^pstyle_/.test(h.id));
check('板件页 6 个格子（v0.90 又删了糖果/马卡龙/金属）', psCells.length === 6,
  psCells.map(h => h.id).join(','));

/* ================= G. 老存档回落 ================= */
section('G. 老存档 skin=dusk 静默回落暖木');
S.overlay = null;
S.save.skin = 'dusk';
D.applyBgFx('snow');            // 换背景会重刷调色板
check('存档里的 dusk 被改写成 warm', S.save.skin === 'warm', S.save.skin);
check('回落之后配色是暖木那套', game._debug.COLORS.bg === CFG.SKINS.warm.bg,
  game._debug.COLORS.bg);
check('回落之后 darkUi 不残留', !S.darkUi && !S.darkSkin,
  `darkUi=${S.darkUi} darkSkin=${S.darkSkin}`);
D.applyBgFx('geometric');

/* ================= H. 三端一致 ================= */
section('H. 三端逐字节一致');
['core.js', 'config.js'].forEach(f => {
  const sem = p => require('./lib/pack.js').strip(fs.readFileSync(p, 'utf8'));
  const a = sem(path.join(ROOT, 'js', f));
  ['preview', 'miniprogram'].forEach(pkg => {
    const b = sem(path.join(ROOT, pkg, 'js', f));
    check(`${pkg}/js/${f} ≡ js/${f}（语义）`, a === b, a.length + ' bytes');
  });
});

console.log('\n' + (fail === 0
  ? `v0.67/0.68 黑底清除 / 背景精简验收全部通过（${total} 项）`
  : `!! ${fail}/${total} 项未通过`));
process.exit(fail === 0 ? 0 : 1);
