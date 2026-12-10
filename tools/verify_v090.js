/* v0.90 专项验收：皮肤定价收敛 + 设置页精简 + 进主页授权 + 弹窗后背景动画不再卡
 * 用法：node tools/verify_v090.js
 *
 * 这一版用户的三条要求：
 *   1. 板件删掉糖果 / 马卡龙 / 金属（看不出区别）；默认经典，其余 200 巧币；
 *      底图默认奶油漆面，其余 200；背景默认暖木微光，其余 300；
 *   2. 设置页关闭键换成和其他弹窗一致的红色圆叉；删掉「云端存档：已同步」；
 *      微信授权改成「进主页就调用」，设置里不再有授权与改昵称；
 *   3. 弹窗出来后背景动画一卡一卡 —— 要修。
 *
 * 断言口径：
 *   A. 价格表：三类的默认项免费、其余按 200 / 200 / 300 收费；被删的三套确实没了；
 *   B. 底图也进商店：点锁着的底图进确认页、付款后应用并记入全局解锁表；
 *   C. 默认值与老存档迁移：bgFx 默认 classic、geometric 老值迁到 classic、被删板件回落经典；
 *   D. 设置页：只有资料卡 + 两个开关 + 红色圆叉，没有改昵称 / 云端存档 / 授权按钮；
 *   E. 授权浮层：进主页自动弹、授权按钮与画布按钮同位、「以后再说」记 7 天冷却；
 *   F. 渲染循环：浮层开着仍然每帧重画（背景动画连贯）、lowFps 带滞回不逐帧翻转。
 */
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

/* ---------- 画布桩：只记录文字 / 绘制次数 ---------- */
const rec = { texts: [], draws: 0 };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 750, height: 1624, style: {} },
    globalAlpha: 1,
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y }); },
    fill() {}, stroke() {}, arc() {}, moveTo() {}, lineTo() {}, strokeRect() {},
    setLineDash() {}, save() {}, restore() {}, beginPath() {}, closePath() {}, arcTo() {},
    bezierCurveTo() {}, quadraticCurveTo() {}, rect() {}, translate() {},
    rotate() {}, scale() {}, clip() {}, drawImage() {}, setTransform() {},
    clearRect() {}, ellipse() {},
    fillRect() { rec.draws++; }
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

/* 资料桩：canAuth=true，place/hide 只记录，模拟真机上的原生按钮 */
const profRec = { placed: [], hidden: 0, auth: false };
const store = {};
const env = {
  ctx: makeCtx(), tutorial: false,
  size: () => ({ w: 375, h: 812 }), dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { env._in = fn; },
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {}, setSfxStyle() {} },
  vibrate() {}, images: {}, onHide() {}, onShow() {}, share() {},
  profile: {
    enabled: () => true, canAuth: () => true,
    restore() {}, boot() {}, onChange(fn) { this._cb = fn; },
    request(cb) { cb({ msg: '请点上面的按钮完成授权' }); },
    place(r) { profRec.placed.push(r); return true; },
    hide() { profRec.hidden++; },
    imageOf: () => null
  }
};

const game = CORE(env);
game.init();
step();
const S = game.state, D = game._debug;

/* ================= A. 价格表 ================= */
section('A. 三类风格的价目表');
const psKeys = Object.keys(CFG.PIECE_STYLES);
check('板件只剩 6 套', psKeys.join(',') === 'classic,wood,neon,crystal,jade,glow', psKeys.join(','));
check('糖果 / 马卡龙 / 金属已删除',
  !CFG.PIECE_STYLES.candy && !CFG.PIECE_STYLES.pastel && !CFG.PIECE_STYLES.metal);
check('板件：经典免费，其余 200',
  !CFG.PIECE_STYLES.classic.price &&
  psKeys.filter(k => k !== 'classic').every(k => CFG.PIECE_STYLES[k].price === 200),
  psKeys.map(k => k + '=' + (CFG.PIECE_STYLES[k].price || 0)).join(' '));
check('底图：奶油漆面免费，其余 200',
  !CFG.BOARD_BG.cream.price &&
  Object.keys(CFG.BOARD_BG).filter(k => k !== 'cream').every(k => CFG.BOARD_BG[k].price === 200),
  Object.keys(CFG.BOARD_BG).map(k => k + '=' + (CFG.BOARD_BG[k].price || 0)).join(' '));
check('背景：暖木微光免费，其余 300',
  !CFG.BG_FX.classic.price &&
  Object.keys(CFG.BG_FX).filter(k => k !== 'classic').every(k => CFG.BG_FX[k].price === 300),
  Object.keys(CFG.BG_FX).map(k => k + '=' + (CFG.BG_FX[k].price || 0)).join(' '));

/* ================= C. 默认值（要在 B 改过存档之前看） ================= */
section('C. 默认值');
check('新档默认背景 = 暖木微光', S.save.bgFx === 'classic', S.save.bgFx);
check('新档默认底图 = 奶油漆面', S.save.boardBg === 'cream', S.save.boardBg);
check('新档默认板件 = 经典', S.save.pieceStyle === 'classic', S.save.pieceStyle);

/* 老存档迁移放到最后单独跑（见 H）：两个实例会抢同一个 rAF 队列，
 * 先起的那个从此不再被 step 到，前面的渲染断言会全部读到旧帧。 */

/* ================= B. 底图购买流程 ================= */
section('B. 底图（第三类）也走「先确认再扣币」');
delete store[D.shopKey];
S.save.coin = 500;
S.page = 'home'; S.overlay = 'skin'; S.skinTab = 2;
const c0 = S.save.coin;
D.pickSkinItem('boardbg', 'felt');
check('点锁定的底图进确认页', S.overlay === 'buy' && S.buyItem && S.buyItem.kind === 'boardbg',
  S.buyItem ? S.buyItem.kind + ':' + S.buyItem.key : 'null');
check('底图单价 200', !!S.buyItem && S.buyItem.price === 200, String(S.buyItem && S.buyItem.price));
check('没扣币、没换纸', S.save.coin === c0 && S.save.boardBg !== 'felt', S.save.boardBg);
D.buySkinItem();
check('扣了 200', S.save.coin === c0 - 200, `${c0} → ${S.save.coin}`);
check('记入全局解锁表', D.ownsItem('boardbg', 'felt'), String(store[D.shopKey] || ''));
check('已应用到对局底板', S.save.boardBg === 'felt', S.save.boardBg);
check('买过的底图再点不收费', (function () {
  const c1 = S.save.coin;
  D.pickSkinItem('boardbg', 'cream');     // 先切回免费项，再点回已购项
  D.pickSkinItem('boardbg', 'felt');
  return S.save.coin === c1 && S.save.boardBg === 'felt' && S.overlay === 'skin';
})(), String(S.save.boardBg));

/* ================= D. 设置页 ================= */
section('D. 设置页：只剩资料卡 + 两个开关 + 红色圆叉');
S.page = 'home'; S.overlay = 'settings'; S.fade = 1;
profRec.placed.length = 0; profRec.hidden = 0;
rec.texts.length = 0;
step(16);
const st = rec.texts.map(t => t.s);
check('有昵称', st.indexOf(D.meNick()) >= 0, st.join('|'));
check('有音效 / 音乐两个开关项', st.indexOf('音效') >= 0 && st.indexOf('音乐') >= 0);
check('没有「改昵称」', st.indexOf('改昵称') < 0);
check('没有「云端存档」文案', !st.some(s => s.indexOf('云端存档') >= 0), st.join('|'));
check('没有授权按钮文案', st.indexOf(CFG.PLAYER.authLabel) < 0);
check('没有授权状态小字', !st.some(s => /已授权|未授权/.test(s)));
check('没有画布「关闭」大按钮（改成圆叉）', st.indexOf('关闭') < 0);
const closeHit = D.hitList().find(h => h.id === 'close_settings');
check('关闭热区仍在、且落在卡片内', !!closeHit &&
  closeHit.x > 0 && closeHit.x + closeHit.w < CFG.DESIGN.w &&
  closeHit.y + closeHit.h < D.designH(), closeHit ? `x=${closeHit.x} y=${closeHit.y}` : 'missing');
check('设置页不再挂原生授权按钮', profRec.placed.length === 0 && profRec.hidden > 0,
  `place=${profRec.placed.length} hide=${profRec.hidden}`);
const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
check('关闭件复用 sheetClose（与其他弹窗同一套红色圆叉）',
  /sheetClose\(cy \+ CH \/ 2 - 56, 'close_settings'\)/.test(coreSrc));

/* ================= E. 进主页的微信授权 ================= */
section('E. 进主页就弹授权');
store[CFG.SAVE_KEY] = JSON.stringify({ updatedAt: 1 });     // 干净存档
S.save.authSkipAt = 0; S.authShown = false; S.overlay = null;
S.me.auth = false;
D.go('home');
step(16);
check('进主页自动弹授权浮层', S.overlay === 'auth', String(S.overlay));
profRec.placed.length = 0;
rec.texts.length = 0;
step(16);
check('浮层上有「使用微信昵称头像」', rec.texts.some(t => t.s === CFG.PLAYER.authLabel));
check('浮层上有「以后再说」', rec.texts.some(t => t.s === '以后再说'));
check('原生按钮盖在画布按钮上', profRec.placed.length === 1, String(profRec.placed.length));
check('原生按钮宽度 = 浮层按钮宽（配置 420 设计 px）',
  !!profRec.placed[0] && Math.abs(profRec.placed[0].width - CFG.PLAYER.authBtn.w * (375 / 750)) < 1.5,
  profRec.placed[0] ? profRec.placed[0].width.toFixed(1) : '');
/* 「以后再说」→ 关浮层 + 记 7 天冷却 */
D.fireBtn('auth_skip');
step(16);
check('点「以后再说」关掉浮层', S.overlay !== 'auth', String(S.overlay));
check('记住放弃时间（7 天内不再问）', S.save.authSkipAt > 0, String(S.save.authSkipAt));
check('落盘（下次启动也不会立刻再问）',
  /authSkipAt/.test(store[CFG.SAVE_KEY] || ''), (store[CFG.SAVE_KEY] || '').slice(0, 120));
S.authShown = false;
D.go('home'); step(16);
check('冷却期内再进主页不弹', S.overlay !== 'auth', String(S.overlay));
S.save.authSkipAt = Date.now() - 8 * 24 * 3600 * 1000;   // 8 天前
S.authShown = false;
D.go('home'); step(16);
check('冷却过期后重新问一次', S.overlay === 'auth', String(S.overlay));
/* 已授权的人永远不问 */
S.overlay = null; S.me.auth = true;
S.save.authSkipAt = 0; S.authShown = false;
D.go('home'); step(16);
check('已授权的人进主页不打扰', S.overlay !== 'auth', String(S.overlay));
S.me.auth = false;

/* ================= F. 渲染循环：浮层不跳帧 / lowFps 不抖 ================= */
section('F. 弹窗后背景动画（v0.62 的跳帧已撤）');
S.overlay = 'rank'; S.rankList = { list: [], me: null };
S.fade = 1; S.toast = null;
step(16); step(16);
rec.draws = 0;
for (let i = 0; i < 12; i++) step(16);
check('排行榜开着时 12 帧画了 12 次（不再空转跳帧）', rec.draws >= 12 * 2,
  'fillRect=' + rec.draws);      // 每帧至少：整屏铺底 + 遮罩
check('源码里已无 STATIC_OVERLAY 白名单', !/STATIC_OVERLAY/.test(coreSrc));
S.overlay = null; step(16);

section('F2. lowFps 带滞回，不再逐帧翻转');
/* 先跑一段正常帧稳定在 high */
for (let i = 0; i < 40; i++) step(16);
check('正常帧下 lowFps=false', S.lowFps === false, String(S.lowFps));
/* 单帧卡一下不该立刻降档 */
step(60);
check('单帧卡顿不立刻降档（旧版会翻）', S.lowFps === false, String(S.lowFps));
/* 连续慢帧 → 降档 */
for (let i = 0; i < 40; i++) step(45);
check('连续慢帧后降到低帧模式', S.lowFps === true, String(S.lowFps));
/* 中间带（22ms ≈ 45fps）不该来回翻 */
const ping = [];
for (let i = 0; i < 60; i++) { step(22); ping.push(S.lowFps); }
check('40~50fps 的临界区间不会来回翻转',
  ping.every(v => v === ping[0]), ping.map(v => (v ? 1 : 0)).join('').slice(0, 40));
/* 持续快帧 → 升回来 */
for (let i = 0; i < 60; i++) step(16);
check('持续流畅后升回正常档', S.lowFps === false, String(S.lowFps));

/* ================= H. 老存档迁移（放最后：会起第二个实例抢 rAF） ================= */
section('H. 老存档迁移');
const store2 = {};
store2[CFG.SAVE_KEY] = JSON.stringify({ bgFx: 'geometric', pieceStyle: 'candy', boardBg: 'oak', updatedAt: 1 });
const g2 = CORE(Object.assign({}, env, {
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store2) ? '1' : (k in store2 ? store2[k] : null)), set: (k, v) => { store2[k] = v; } }
}));
g2.init(); step();
check('老档 geometric → classic（旧默认不当作已购）', g2.state.save.bgFx === 'classic', g2.state.save.bgFx);
check('老档 pieceStyle=candy → classic（款式已删）', g2.state.save.pieceStyle === 'classic', g2.state.save.pieceStyle);
check('老档底图 oak 保留（不夺走玩家手上的纸）', g2.state.save.boardBg === 'oak', g2.state.save.boardBg);
check('老档正在用的底图自动记为已购', g2._debug.ownsItem('boardbg', 'oak'));
check('没在用的底图仍是锁的', !g2._debug.ownsItem('boardbg', 'clay'));

/* 「以后再说」的时间戳必须跨启动活下来，否则每次开游戏都堵在脸上 */
const store3 = {};
store3[CFG.SAVE_KEY] = JSON.stringify({ authSkipAt: 1700000000000, updatedAt: 1 });
const g3 = CORE(Object.assign({}, env, {
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store3) ? '1' : (k in store3 ? store3[k] : null)), set: (k, v) => { store3[k] = v; } }
}));
g3.init();
check('authSkipAt 跨启动保留（不会每次启动都问）',
  g3.state.save.authSkipAt === 1700000000000, String(g3.state.save.authSkipAt));

/* ================= G. 三端一致 ================= */
section('G. 三端产物语义一致');
['config.js', 'core.js'].forEach(f => {
  const sem = p => require('./lib/pack.js').strip(fs.readFileSync(p, 'utf8'));
  const a = sem(path.join(ROOT, 'js', f));
  ['preview', 'miniprogram'].forEach(pkg => {
    check(`${pkg}/js/${f} ≡ js/${f}`, a === sem(path.join(ROOT, pkg, 'js', f)), a.length + ' bytes');
  });
});

console.log('\n' + (fail === 0 ? `v0.90 验收全部通过（${total} 项）` : `!! ${fail}/${total} 项未通过`));
process.exit(fail === 0 ? 0 : 1);
