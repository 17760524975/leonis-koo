/* v0.38 专项验收：夜间护眼配色 / 皮肤页签文字居中 / 开始按钮下移 + 关卡卡片缩小
 * 用法：node tools/verify_v038.js
 *
 * 用户这版需求原文：
 *   1.「皮肤面板分类文字需要向下居中，现在比较靠下了，看上去不均匀」；
 *   2.「落日和海岸两个配色去掉，改成一个深色调的配色，主要用于夜晚护眼模式使用」；
 *   3.「把开始游戏的按钮放到关卡的下面去，同时把关卡的按钮缩小一点点」。
 *
 * 断言口径：
 *   A. 配色表只剩 4 套，sunset / ocean 已下线，dusk（夜间护眼）是 dark 皮肤且字段完整；
 *   B. 切到 dusk 后用 DARK_PAL 打底 + 皮肤覆盖：bg / card / board / targetEdge 全部生效；
 *   C. 从 dusk 切回暖木，只出现在深色板里的字段（board / targetEdge / mask）能回到浅色，
 *      不会残留上一套深色（v0.38 的基准色重建）；
 *   D. 老存档 skin='sunset' 静默回落 warm，面板不会「一个都不高亮」；
 *   E. 皮肤面板 4 个页签文字与胶囊中线偏差 ≤ 3px（文案垂直居中）；
 *   F. 主页竖向顺序 四巧板 → 七巧板 → 开始 → 星数，间距 118 / 126，热区 y 同步；
 *   G. 入口卡片 408×100（比 v0.37 的 440×112 缩小一档），热区仍 ≥ MIN_HIT；
 *   H. 深色皮肤下卡纸文字走浅墨（inkOnCard），教学提示条改深底；
 *   I. 三端 core.js / config.js 逐字节一致。
 */
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

/* ---------- 画布桩：记录文字 / 填充色，方便断言「深底浅字」 ---------- */
const rec = { texts: [], fills: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1,
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y, fill: String(base.fillStyle) }); },
    fill() { rec.fills.push(String(base.fillStyle)); },
    fillRect() {}, stroke() {}, arc() {}, moveTo() {}, lineTo() {}, strokeRect() {},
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
const env = {
  ctx: makeCtx(), tutorial: true,     // 教学开着，才能验证卡纸上的提示条改深底
  size: () => ({ w: 375, h: 812 }), dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { env._in = fn; },
  storage: { get: k => (k in store ? store[k] : null), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
  vibrate() {}, images: {}, onHide() {}, onShow() {}, share() {}
};

const game = CORE(env);
game.init();
step();
const S = game.state, D = game._debug, LAY = CFG.LAYOUT;

/* 亮度判定：'#RRGGBB' / 'rgba(r,g,b,a)' → 0..255 加权亮度 */
function luma(c) {
  const s = String(c || '');
  let r = 0, g = 0, b = 0;
  const hex = s.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const v = parseInt(hex[1], 16);
    r = (v >> 16) & 255; g = (v >> 8) & 255; b = v & 255;
  } else {
    const m = s.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/i);
    if (!m) return null;
    r = +m[1]; g = +m[2]; b = +m[3];
  }
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/* ================= 1. 配色表 ================= */
section('1. 配色表：v0.67 只剩三套浅色皮肤');
const skins = Object.keys(CFG.SKINS);
check('配色共 3 套（暖木 / 薄荷 / 夜空）', skins.length === 3, skins.join(','));
check('sunset / ocean / dusk 全部下线',
  !CFG.SKINS.sunset && !CFG.SKINS.ocean && !CFG.SKINS.dusk, skins.join(','));
check('没有皮肤再带 dark:true（深色皮肤已整体下线）',
  skins.every(k => !CFG.SKINS[k].dark), skins.filter(k => CFG.SKINS[k].dark).join(',') || 'none');
/* 用户原话：「皮肤中把夜间护眼配色去掉」—— 三套都必须是浅底深字，
 * 不允许再有一套反过来把整个界面拽进深色。 */
check('三套皮肤全是浅底（bg 亮度 > 150）',
  skins.every(k => luma(CFG.SKINS[k].bg) > 150),
  skins.map(k => k + '=' + luma(CFG.SKINS[k].bg)).join(' '));
check('深色调色板仍在（供将来深色模式复用，当前无入口）',
  !!CFG.DARK_PAL && luma(CFG.DARK_PAL.bg) < 70, CFG.DARK_PAL && CFG.DARK_PAL.bg);

/* ================= 2. 换肤生效 / 撤回不残留 ================= */
section('2. 换肤：三套浅色切换、切回不残留');
D.applyBgFx('geometric');
D.applySkin('night'); step(16);
const COL = D.COLORS;
check('切到夜空：bg / card / text 用皮肤自己的值',
  COL.bg === CFG.SKINS.night.bg && COL.card === CFG.SKINS.night.card && COL.text === CFG.SKINS.night.text,
  `${COL.bg} / ${COL.card} / ${COL.text}`);
check('没有任何深色标记（darkSkin / darkFx 都是 false）',
  !S.darkSkin && !S.darkFx && !S.darkUi, `darkSkin=${S.darkSkin} darkFx=${S.darkFx} darkUi=${S.darkUi}`);

D.applySkin('warm'); step(16);
check('切回暖木：bg / card / text 全部回来（没残留上一套颜色）',
  COL.bg === CFG.SKINS.warm.bg && COL.card === CFG.SKINS.warm.card && COL.text === CFG.SKINS.warm.text,
  `${COL.bg} / ${COL.card} / ${COL.text}`);
check('浅色皮肤 darkSkin 标记复位', !S.darkSkin, String(S.darkSkin));

/* ================= 3. 老存档兼容 ================= */
section('3. 老存档：已下线的皮肤一律静默回落暖木');
S.save.skin = 'sunset';
D.applyBgFx('geometric');            // 这一步会重刷调色板
check('未知皮肤回落 warm', S.save.skin === 'warm' && COL.bg === CFG.SKINS.warm.bg, S.save.skin);
/* v0.67：夜间护眼下线，老存档里存着 'dusk' 的玩家不能因为查不到皮肤就把界面卡在
 * 上一套配色上，也不能一个高亮都没有 —— 必须和 sunset 一样静默回落。 */
S.save.skin = 'dusk';
D.applyBgFx('geometric');
check('已下线的 dusk 同样回落 warm', S.save.skin === 'warm' && COL.bg === CFG.SKINS.warm.bg, S.save.skin);
check('回落之后 darkUi 不会残留', !S.darkUi && !S.darkSkin, `darkUi=${S.darkUi} darkSkin=${S.darkSkin}`);

/* ================= 4. 皮肤面板页签文字居中 ================= */
section('4. 皮肤面板：页签文字垂直居中');
S.overlay = 'skin'; S.skinTab = 0;
rec.texts.length = 0;
step(16);
const hit0 = D.hitList().find(h => h.id === 'skin_tab_0');
const tabTxt = rec.texts.find(t => t.s === '配色');
check('采集到页签文字与热区', !!hit0 && !!tabTxt,
  hit0 ? `hitY=${hit0.y}` : 'no hit');
/* addHit 存的是左上角（且高度被 MIN_HIT 抬到 88），中线 = y + h/2 */
const ctr = h => h.y + h.h / 2;
if (hit0 && tabTxt) {
  const dy = tabTxt.y - ctr(hit0);
  check('「配色」文字与胶囊中线偏差 ≤ 3px', Math.abs(dy) <= 3, `dy=${dy.toFixed(1)}`);
}
/* v0.77：第 4 个页签从「音效」换成「底图」（音效只留一套，不再给玩家挑） */
const offs = ['背景', '板件', '底图'].map((label, i) => {
  const t2 = rec.texts.find(t => t.s === label);
  const h2 = D.hitList().find(h => h.id === 'skin_tab_' + (i + 1));
  return (t2 && h2) ? (t2.y - ctr(h2)) : 999;
});
check('其余三个页签同样居中', offs.every(v => Math.abs(v) <= 3), offs.map(v => v.toFixed(1)).join(','));

/* ================= 5. 主页竖向顺序 / 卡片尺寸 ================= */
section('5. 主页：开始按钮挪到关卡下方 + 卡片缩小');
S.overlay = null; S.page = 'home'; S.pageT = 9999;
const L = D.homeLayout();
check('顺序 四巧板 → 七巧板 → 开始 → 星数',
  L.set4Y < L.set7Y && L.set7Y < L.startY && L.startY < L.starY,
  `${L.set4Y.toFixed(0)} / ${L.set7Y.toFixed(0)} / ${L.startY.toFixed(0)} / ${L.starY.toFixed(0)}`);
check('间距：入口 118、开始 126',
  Math.abs((L.set7Y - L.set4Y) - 118) < 0.01 && Math.abs((L.startY - L.set7Y) - 126) < 0.01,
  `${(L.set7Y - L.set4Y).toFixed(0)} / ${(L.startY - L.set7Y).toFixed(0)}`);
check('入口卡片缩到 408×100', LAY.HOME.setW === 408 && LAY.HOME.setH === 100,
  `${LAY.HOME.setW}×${LAY.HOME.setH}`);
check('卡片仍高于最小热区', LAY.HOME.setH >= LAY.MIN_HIT, `${LAY.HOME.setH} ≥ ${LAY.MIN_HIT}`);

step(16);
const hits = D.hitList();
const hitOf = id => hits.find(h => h.id === id);
check('主页三个热区都在', !!hitOf('start') && !!hitOf('set_t4') && !!hitOf('set_t7'));
const ctrOf = id => { const h = hitOf(id); return h.y + h.h / 2; };
check('热区中心 y 与布局一致（开始在最下）',
  Math.abs(ctrOf('start') - L.startY) < 0.01 &&
  Math.abs(ctrOf('set_t4') - L.set4Y) < 0.01 &&
  Math.abs(ctrOf('set_t7') - L.set7Y) < 0.01,
  `${ctrOf('set_t4').toFixed(0)} / ${ctrOf('set_t7').toFixed(0)} / ${ctrOf('start').toFixed(0)}`);
check('卡片热区宽高 = 408×100',
  hitOf('set_t4').w === 408 && hitOf('set_t4').h === 100,
  `${hitOf('set_t4').w}×${hitOf('set_t4').h}`);

/* ================= 6. 深色皮肤下的卡纸文字 ================= */
section('6. 纸面可读性：三套皮肤下关名都压得住纸');
/* v0.67：夜间护眼下线，这里原本测的是「深色皮肤下纸面文字要改浅墨」。
 * 现在三套都是浅纸，断言反过来：纸面上的关名必须是**深墨**，压在白纸上看得清。
 * （v0.66 白纸模式后，原来那条"拖进来 / 跳过教学"的教学提示已经没了，
 *   纸面上只剩题目卡的关名，所以采样对象就是它。） */
['warm', 'mint', 'night'].forEach(function (skinKey) {
  D.applySkin(skinKey);
  S.overlay = null;
  D.setupLevel(0);            // 用正常开局重画一遍
  S.page = 'play'; S.fade = 1;
  rec.texts.length = 0;
  step(16);
  const ti = rec.texts.filter(t => t.s.indexOf('第 1 关') === 0);
  check('[' + skinKey + '] 采集到纸面关名', ti.length >= 1,
    ti.map(t => t.s).join(' | ').slice(0, 40));
  check('[' + skinKey + '] 关名是深墨（亮度 < 175）', ti.length >= 1 && ti.every(t => (luma(t.fill) || 0) < 175),
    ti.map(t => t.fill).join(' / '));
});
D.applySkin('warm');

/* ================= 7. 三端一致 ================= */
section('7. 三端逐字节一致');
['core.js', 'config.js'].forEach(f => {
  const sem = p => require('./lib/pack.js').strip(fs.readFileSync(p, 'utf8'));
  const a = sem(path.join(ROOT, 'js', f));
  ['preview', 'miniprogram'].forEach(pkg => {
    const b = sem(path.join(ROOT, pkg, 'js', f));
    check(`${pkg}/js/${f} ≡ js/${f}（语义）`, a === b, a.length + ' bytes');
  });
});

console.log('\n' + (fail === 0 ? `v0.38 验收全部通过（${total} 项）` : `!! ${fail}/${total} 项未通过`));
process.exit(fail === 0 ? 0 : 1);
