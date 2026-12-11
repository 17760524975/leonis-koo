/* v0.35 专项验收：卡纸下探 / 托盘收窄 / 糖果工具栏 / 每关视频上限 3 次 / 体力 5 倍
 * 用法：node tools/verify_v035.js
 *
 * 用户这版需求原文：
 *   ①「卡纸扩大往托盘位置，托盘位置高度收窄」
 *   ②「查找道具的图标给我改成黄色的灯泡……左右旋转按钮、翻转按钮，刷新按钮，
 *      把UI风格替换掉，按照可爱样式调整」
 *   ③「每个关卡控制下看视频的次数，最多看三次」
 *   ④「看视频获取体力改为5倍」
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');

const rec = { texts: [], fills: [], strokes: [], stops: [] };
function makeCtx() {
  /* 糖果按钮的底色是渐变，fill() 记到的是 gradient 对象本身，
   * 所以颜色要停在 addColorStop 这一层收 */
  const grad = { addColorStop(o, c) { rec.stops.push(String(c).toUpperCase()); } };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1,
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y }); },
    fill() { rec.fills.push({ c: base.fillStyle, a: base.globalAlpha }); },
    stroke() { rec.strokes.push({ c: base.strokeStyle }); },
    arc() {}, moveTo() {}, lineTo() {}, fillRect() {}, strokeRect() {},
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
function settle() { if (S.win) S.win.t = 9999; step(16); step(16); }

require(path.join(ROOT, 'js/levels.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));

let fail = 0;
function check(label, ok, detail) {
  if (!ok) fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const store = {};
const env = {
  ctx: makeCtx(), tutorial: false,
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
const S = game.state, D = game._debug, LAY = CFG.LAYOUT;

/* ================= 1. 版式（v0.66 白纸模式） ================= */
section('1. 版式：一张纸装下盘面 + 摊放带');
/* v0.66 把「卡纸 + 纸外托盘」合并成「一张纸」：
 *   纸 734×1132（y 216~1348），上半是 734×734 的盘面（= 1000×1000 世界 1:1），
 *   下半 958~1338 是摊放带，板件开场就摊在纸内。
 * 进度条整条删除（自由拼没有「已拼 N/块」这把尺子，改由判定给结论）。 */
const cardBottom = LAY.BOARD.y + LAY.BOARD.h;
check('盘面用满屏宽（734 = 750 − 2×8）', LAY.BOARD.size === 734, 'size=' + LAY.BOARD.size);
check('纸比盘面高（装得下摊放带）',
  LAY.BOARD.h > LAY.BOARD.size && cardBottom === 1348, `h=${LAY.BOARD.h} bottom=${cardBottom}`);
check('纸底不越工具栏', cardBottom <= LAY.TOOLBAR.y - 8,
  `cardBottom=${cardBottom} toolbar=${LAY.TOOLBAR.y}`);
check('摊放带在纸内（不再有纸外托盘）',
  LAY.TRAY.top >= LAY.BOARD.y && LAY.TRAY.bottom <= cardBottom,
  `tray ${LAY.TRAY.top}~${LAY.TRAY.bottom} 纸 ${LAY.BOARD.y}~${cardBottom}`);
check('摊放带高度 ≈ 380（够摊开七块又不挤成一坨）',
  Math.abs((LAY.TRAY.bottom - LAY.TRAY.top) - 380) <= 40,
  'h=' + (LAY.TRAY.bottom - LAY.TRAY.top));
check('工具栏仍在底部锚定、不被摊放带顶到', LAY.TOOLBAR.y > LAY.TRAY.bottom,
  `toolbar ${LAY.TOOLBAR.y} > tray.bottom ${LAY.TRAY.bottom}`);
check('工具栏底不越安全区', LAY.TOOLBAR.y + LAY.TOOLBAR.h <= CFG.DESIGN.h - CFG.SAFE.bottom,
  `bottom=${LAY.TOOLBAR.y + LAY.TOOLBAR.h}`);

/* 板件簇必须落在摊放带里（canonical 数据 + 真实打包结果） */
const b7 = D.buildSet('tangram7'), b4 = D.buildSet('tangram4');
[b4, b7].forEach((b, i) => {
  const nm = i ? '七巧板' : '四巧板';
  check(`${nm}板件簇落在摊放带里（不出纸、不压工具栏）`,
    b.fit.totalH <= (LAY.TRAY.bottom - LAY.TRAY.top) && b.fit.totalW <= LAY.BOARD.size,
    `簇 ${Math.round(b.fit.totalW)}×${Math.round(b.fit.totalH)} 带高=${LAY.TRAY.bottom - LAY.TRAY.top}`);
});

/* ================= 2. 工具栏：五枚糖果按钮 ================= */
section('2. 工具栏：糖果按钮 + 黄色灯泡');
/* 直接重画一帧对局页，检查五个工具热区都在、并且提示按钮带角标数据 */
D.go('play');
D.setupLevel(1);
/* 选中一块：旋转 / 翻转两枚才不是置灰态，五枚糖果底色才会全画出来 */
S.selId = S.pieces[1].id;
rec.texts.length = 0; rec.fills.length = 0; rec.stops.length = 0;
step(16);
const hits = D.hitList();
/* v0.71：第 5 格由刷新改成返回；四枚工具 + 返回 = 五格 */
const toolIds = ['rot_ccw', 'rot_cw', 'flip', 'hint', 'back_levels'];
check('五个工具热区齐全', toolIds.every(id => hits.some(h => h.id === id)),
  hits.map(h => h.id).filter(id => toolIds.indexOf(id) >= 0).join(','));
check('刷新按钮已从工具栏移除', !hits.some(h => h.id === 'restart'));
/* v0.76：五格从「蓝/绿/紫/黄/暖橙」的糖果底改成同一套奶油底 + 各自 accent
 * （青瓷 / 橄榄 / 陶土 / 蜜金 / 赤陶）。渐变起色仍必须是五种可区分的暖色。 */
/* 现在四枚操作键共用同一张奶油卡（#FFFCF3），只有提示键是蜜金（#FFF7DE）；
 * 冷色糖果（蓝/绿/紫）必须一个都不剩 —— 那才是这条断言真正要守的东西。 */
const cream = '#FFFCF3', honey = '#FFF7DE';
const coldCandy = ['#EAF6FF', '#E9FBF3', '#F5EFFF'].filter(c => rec.stops.indexOf(c) >= 0);
check('五格用同一套奶油底 + 蜜金提示键，旧冷色糖果已清干净',
  rec.stops.indexOf(cream) >= 0 && rec.stops.indexOf(honey) >= 0 && coldCandy.length === 0,
  `cream=${rec.stops.indexOf(cream) >= 0} honey=${rec.stops.indexOf(honey) >= 0} 残留冷色=${coldCandy.join(',') || 'none'}`);
/* 灯泡：玻璃球的高光点是白色圆，横向居中偏左（hint 按钮中心 511） */
check('查找道具图标是灯泡（黄色玻璃球 + 螺纹底座的两道横线）',
  rec.strokes.filter(s => String(s.c).toUpperCase() === '#C57C16').length >= 2,
  'strokes=' + rec.strokes.filter(s => String(s.c).toUpperCase() === '#C57C16').length);

/* ================= 3. 看视频额度（v0.100：三类各自独立） ================= */
section('3. 看视频额度：翻倍 3 次 / 提示 1 次 / 复活 1 次');
check('ECON.adPerLevel = 3', CFG.ECON.adPerLevel === 3, String(CFG.ECON.adPerLevel));
check('新关卡额度是满的（3/3）', D.adLvLeft() === 3, String(D.adLvLeft()));

function watchOnce(kind) {
  D.adStart(kind);
  const started = !!S.adSim;
  if (started) D.adFinish();
  return started;
}
/* v0.100：用户要求「查找道具看视频免费一次改为也只能用一次」——
 * 提示那条从 adPerLevel 里摘出来，单独 1 次；这里先把翻倍的 3 次跑完，
 * 再验提示的 1 次与复活的 1 次互不串台。 */
check('第 1 次翻倍看视频成功', watchOnce('coin10') && D.adLvLeft() === 2, 'left=' + D.adLvLeft());
check('第 2 次翻倍看视频成功', watchOnce('coin10') && D.adLvLeft() === 1, 'left=' + D.adLvLeft());
check('第 3 次翻倍看视频成功', watchOnce('coin10') && D.adLvLeft() === 0, 'left=' + D.adLvLeft());
check('第 4 次翻倍被拦下（不启动广告、不发奖）',
  watchOnce('coin10') === false && !S.adSim && D.adLvLeft() === 0, 'left=' + D.adLvLeft());
check('提示看视频只有 1 次（v0.100）',
  D.hintAdLeft() === 1 && watchOnce('hint') === true && D.hintAdLeft() === 0,
  'hintLeft=' + D.hintAdLeft());
check('第 2 次提示看视频被拦下（用完不能再用）',
  watchOnce('hint') === false && !S.adSim, 'hintLeft=' + D.hintAdLeft());
check('复活额度独立且只有 1 次',
  D.reviveLeft() === 1 && watchOnce('revive') === true && D.reviveLeft() === 0,
  'reviveLeft=' + D.reviveLeft() + ' adLvLeft=' + D.adLvLeft());

/* 体力面板的看视频不占关内额度 */
S.adLv = 0;
check('体力面板的看视频不占关内额度', watchOnce('energy') && D.adLvLeft() === 3,
  'left=' + D.adLvLeft());

/* 换关重置；重开（keepTimer）不重置 */
S.adLv = 3;
D.setupLevel(2, { keepTimer: true });
check('"重开"不返还额度（同一局接着打）', D.adLvLeft() === 0, String(D.adLvLeft()));
D.setupLevel(3);
check('换到新关卡额度重置为 3', D.adLvLeft() === 3, String(D.adLvLeft()));

/* ================= 4. 结算页：额度用完时 ×5 置灰且不可点 ================= */
section('4. 结算页：额度用完时「看视频 ×5」置灰不可点');
D.go('play');
D.setupLevel(0);
S.adLv = 3;            // setupLevel 会把额度重置成 3，所以要在它之后再打光
S.elapsed = 0; S.steps = 0;
D.win();
settle();
check('结算页已弹出', S.overlay === 'result', 'overlay=' + S.overlay);
let hl = D.hitList();
check('额度用完 → ×5 不注册热区（点不进去）', !hl.some(h => h.id === 'win_ad5'),
  hl.map(h => h.id).join(','));
check('「下一关」照常可点', hl.some(h => h.id === 'next' || h.id === 'to_list'));

/* 有额度时两枚并排且等宽 */
S.adLv = 0;
step(16);
hl = D.hitList();
const hAd = hl.find(h => h.id === 'win_ad5'), hNext = hl.find(h => h.id === 'next' || h.id === 'to_list');
check('有额度 → ×5 与下一关并排等宽等高',
  !!hAd && !!hNext && hAd.w === hNext.w && Math.abs(hAd.h - hNext.h) < 0.5 &&
  Math.abs(hAd.y - hNext.y) < 0.5, hAd && hNext ? `${hAd.w}×${hAd.h} vs ${hNext.w}×${hNext.h}` : 'missing');

/* ================= 5. 看视频体力 5 倍 ================= */
section('5. 看视频获得体力 = 2 × 5 = 10 点');
check('ECON.freeEnergyAdMul = 5', CFG.ECON.freeEnergyAdMul === 5, String(CFG.ECON.freeEnergyAdMul));
S.save.energy = 4; S.save.energyMax = 16;
S.save.freeEnergyDay = ''; S.save.freeEnergyUsed = 0;
const before = S.save.energy;
D.grantFreeEnergy(true);
check('一次看视频 +10 体力', S.save.energy === before + 10,
  `${before} → ${S.save.energy}`);

console.log(fail ? `\n!! ${fail} 项未通过` : '\nv0.35 验收全部通过');
process.exit(fail ? 1 : 0);
