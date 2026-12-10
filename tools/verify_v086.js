/* v0.86 专项验收：皮肤面板删除「配色」页签
 * 用法：node tools/verify_v086.js
 *
 * 用户原话：「皮肤设置中把配色删除掉，不需要了」。
 *
 * 断言口径（四层，从玩家能看到的到存档里躺着的）：
 *   A. 面板只剩 背景 / 板件 / 底图 三枚页签，文字里再也找不到「配色」；
 *   B. 三页内容各自还在（背景 6 / 板件 9 / 底图 6），页签等宽等距、居中、不越界；
 *   C. 点击层：面板不再产出任何 skin_* 卡片热区，switch 里也不再有 skin_warm/mint/night；
 *   D. 存档层：老存档里存着 mint / night 的玩家，启动后静默落到暖木 ——
 *      否则他们会被永久锁在一层改不掉的色罩上（面板里已经没有入口）。
 */
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

/* ---------- 画布桩：记录文字，用来断言「配色」字样确实消失 ---------- */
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
/* 皮肤面板属于 STATIC_OVERLAY：只在 state.dirty 时才重画。
 * 脚本直接改 state.skinTab 不经过输入层，必须自己置脏，否则量到的是上一页的缓存。 */
function draw() { S.dirty = true; step(16); }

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
function makeEnv() {
  const env = {
    ctx: makeCtx(), tutorial: false,
    size: () => ({ w: 375, h: 812 }), dpr: () => 3,
    safeInsets: () => ({ top: 20, bottom: 0 }),
    bindInput(fn) { env._in = fn; },
    storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
    audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
    vibrate() {}, images: {}, onHide() {}, onShow() {}, share() {}
  };
  return env;
}

const game = CORE(makeEnv());
game.init();
step(16);
const S = game.state;
const D = game._debug;

const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
const cfgSrc = fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8');

/* ================= A. 面板结构 ================= */
section('A. 面板只剩三枚页签，「配色」字样消失');
S.page = 'home'; S.overlay = 'skin'; S.skinTab = 0; S.fade = 1;
rec.texts.length = 0;
draw();
const TAB_LABEL = ['背景', '板件', '底图'];
const tabHits = D.hitList().filter(h => /^skin_tab_/.test(h.id));
check('分类页签收到 3 个（原 4 个）', tabHits.length === 3, tabHits.map(h => h.id).join(','));
check('页签文字里没有「配色」', !rec.texts.some(t => t.s === '配色'),
  rec.texts.map(t => t.s).filter(s => s.indexOf('配') >= 0).join(' | ') || 'clean');
check('三枚页签文字齐了（背景 / 板件 / 底图）',
  TAB_LABEL.every(l => rec.texts.some(t => t.s === l)), TAB_LABEL.join(' / '));
check('面板标题仍是「皮肤」', rec.texts.some(t => t.s === '皮肤'));
check('越界页签回落第一页（tab=9 → 背景）',
  (function () {
    S.skinTab = 9; rec.texts.length = 0; draw();
    return !!rec.texts.find(t => t.s === '皮肤') && D.hitList().filter(h => /^bgfx_/.test(h.id)).length === 6;
  })(), 'clamped');
S.skinTab = 0; draw();

/* ================= B. 三页内容与页签几何 ================= */
section('B. 三页内容各就各位，页签等宽等距');
const pages = [
  { tab: 0, rese: /^bgfx_/, n: 6, name: '背景' },
  { tab: 1, rese: /^pstyle_/, n: 6, name: '板件' },   // v0.90：删掉糖果/马卡龙/金属 → 6 套
  { tab: 2, rese: /^boardbg_/, n: 6, name: '底图' }
];
pages.forEach(p => {
  S.skinTab = p.tab; draw();
  const cells = D.hitList().filter(h => p.rese.test(h.id));
  check(`tab ${p.tab} = ${p.name} 页，${p.n} 个格子`, cells.length === p.n,
    cells.length + ' :: ' + cells.map(h => h.id).join(','));
  const close = D.hitList().find(h => h.id === 'close_sheet');
  check(`tab ${p.tab} 关闭按钮仍在屏内`, !!close && close.y > 0 && close.y < 1624,
    close && Math.round(close.y));
});
const xs = tabHits.map(h => ({ x: h.x, w: h.w })).sort((a, b) => a.x - b.x);
check('三枚页签等宽', xs.every(o => o.w === xs[0].w), xs.map(o => o.w).join(','));
check('页签间距一致（等距）',
  Math.abs((xs[1].x - xs[0].x) - (xs[2].x - xs[1].x)) < 0.01,
  `${(xs[1].x - xs[0].x).toFixed(1)} / ${(xs[2].x - xs[1].x).toFixed(1)}`);
const midSum = xs[0].x + xs[0].w / 2 + xs[2].x + xs[2].w / 2;
check('页签组水平居中（两端中线之和 = 设计宽）', Math.abs(midSum - CFG.DESIGN.w) < 0.01,
  midSum.toFixed(2));
check('页签组不超出面板（总宽 < 660）', xs[2].x + xs[2].w - xs[0].x < 660,
  (xs[2].x + xs[2].w - xs[0].x).toFixed(0));

/* ================= C. 点击层：没有 skin_* 卡片热区 ================= */
section('C. 点击层：配色卡片热区与分支一并移除');
pages.forEach(p => {
  S.skinTab = p.tab; draw();
  const stray = D.hitList().filter(h => /^skin_(?!tab_)/.test(h.id) && h.id !== 'skin_buy');
  check(`tab ${p.tab} 没有遗留 skin_* 卡片热区`, stray.length === 0,
    stray.map(h => h.id).join(',') || 'none');
});
check('switch 里已无 skin_warm / skin_mint / skin_night 分支',
  !/case 'skin_(warm|mint|night)'/.test(coreSrc));
check('面板不再渲染「配色」页签标题', !/label: '配色'/.test(coreSrc));
check('面板代码不再遍历 C.SKINS 生成网格', !/Object\.keys\(C\.SKINS\)/.test(coreSrc));
check('skinOptionBox 仍被「购买确认页」用着（没被误删）',
  (coreSrc.match(/skinOptionBox\(/g) || []).length >= 2);

/* ================= D. 存档层：老存档的 mint / night 回落暖木 ================= */
section('D. 老存档：mint / night 一律回落暖木');
const saveKey = D.saveKey;
['mint', 'night', 'dusk', 'sunset'].forEach(sk => {
  /* 钱包是全局键（v0.5），首次升级时用当前存档播种 —— 不一起种的话
   * 巧币会被上一实例留下的钱包值覆盖，看起来像「进度丢了」。 */
  store[saveKey] = JSON.stringify({ skin: sk, coin: 777, unlockedMax: 3 });
  store['tangram_wallet_v1'] = JSON.stringify({ coin: 777 });
  const g2 = CORE(makeEnv());
  g2.init();
  step(16);
  check(`皮肤 '${sk}' → 暖木`,
    g2.state.save.skin === 'warm' && g2._debug.COLORS.bg === CFG.SKINS.warm.bg,
    `${g2.state.save.skin} / ${g2._debug.COLORS.bg}`);
  check(`皮肤 '${sk}' 回落时巧币进度不丢`, g2.state.save.coin === 777, String(g2.state.save.coin));
  g2.state.overlay = 'skin'; g2.state.skinTab = 0;
  rec.texts.length = 0;
  g2.state.dirty = true; step(16);
  check(`皮肤 '${sk}' 启动后面板仍是 3 页签（没有第 4 枚空页签）`,
    g2._debug.hitList().filter(h => /^skin_tab_/.test(h.id)).length === 3);
});
delete store[saveKey];

/* 全局视觉键也不能把 mint / night 带回来（两套玩法共用一份） */
const g3game = CORE(makeEnv());
g3game.init();
step(16);
g3game.state.save.skin = 'mint';
g3game._debug.applyBgFx('geometric');       // 换背景会重刷调色板并把视觉键落盘
check('运行时强行改回 mint 也只是临时（refreshPalette 认存档值）',
  g3game.state.save.skin === 'mint', g3game.state.save.skin);
['warm', 'mint', 'night'].forEach(k => {
  check(`SKINS.${k} 仍在配置里（铺色机制要用），面板无入口`,
    !!CFG.SKINS[k] && !/case 'skin_/.test(coreSrc));
});

/* ================= E. 三端一致 ================= */
section('E. 三端逐字节一致');
['core.js', 'config.js'].forEach(f => {
  const sem = p => require('./lib/pack.js').strip(fs.readFileSync(p, 'utf8'));
  const a = sem(path.join(ROOT, 'js', f));
  ['preview', 'miniprogram'].forEach(pkg => {
    const b = sem(path.join(ROOT, pkg, 'js', f));
    check(`${pkg}/js/${f} ≡ js/${f}（语义）`, a === b, a.length + ' bytes');
  });
});
/* 不锁死小版本号：这一页的断言与后续版本无关，锁死只会每次升级都假红 */
const verNum = require('./vercmp')((cfgSrc.match(/version:\s*'v([\d.]+)'/) || [0, ''])[1]);
check('版本号 ≥ v0.86', verNum >= require('./vercmp')('v0.86'), CFG.version);

console.log('\n' + (fail === 0
  ? `v0.86 皮肤面板删除配色验收全部通过（${total} 项）`
  : `!! ${fail}/${total} 项未通过`));
process.exit(fail === 0 ? 0 : 1);
