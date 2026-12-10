/* v0.69 专项验收：提示常驻小图 + 4 分钟倒计时 + 放大镜让开图案
 * 用法：node tools/verify_v069.js
 *
 * 用户原文：
 *  1. 「点击了提示以后，弹出题目中板件在图案中的摆放位置后，确认以后弹窗关掉，
 *      板件的摆放位置需要再小图中一直存在，不然看到就消失玩家会忘记的。」
 *  2. 「每个关卡的倒计时改为4分钟，复活以后给2分钟，现在难度增加玩家时间会不够。」
 *  3. 「题目中的放大镜需要换个位置，现在挡住了题目的图案了。」
 *
 * 断言口径：
 *  A. 花道具 → 确认 → qpin 钉住；小图实画里出现那块板件自己的颜色；快进仍在；
 *     「只放大看题目」不覆盖；换关/重开清掉。
 *  B. 时限 180s（v0.93：3 分钟，103 关全覆盖）、HUD 03:00、复活固定 +120s 且心数按新时限算。
 *  C. 放大镜圆心挪到题目卡底部关名行，整枚圆都不进入剪影绘制区。
 *  D. 三端 js 逐字节一致。
 */
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

/* ---------- 画布桩：同时记录填充路径的顶点、圆、文字 ---------- */
const rec = { fills: [], circles: [], texts: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} }, globalAlpha: 1, fillStyle: '#000000',
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y }); },
    moveTo(x, y) { base._pts.push([x, y]); },
    lineTo(x, y) { base._pts.push([x, y]); },
    arc(x, y, r) { base._arc = [x, y, r]; },
    beginPath() { base._pts = []; base._arc = null; },
    closePath() {},
    fill() {
      if (base._arc) rec.circles.push({ x: base._arc[0], y: base._arc[1], r: base._arc[2], fill: String(base.fillStyle), a: base.globalAlpha });
      else if (base._pts.length >= 3) rec.fills.push({ pts: base._pts.slice(), fill: String(base.fillStyle), a: base.globalAlpha });
    },
    fillRect() {}, stroke() {}, strokeRect() {}, setLineDash() {},
    save() {}, restore() {}, arcTo() {}, bezierCurveTo() {}, quadraticCurveTo() {},
    rect() {}, translate() {}, rotate() {}, scale() {}, clip() {}, drawImage() {},
    setTransform() {}, clearRect() {}, ellipse() {}
  };
  base._pts = [];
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

const store = {};
const env = {
  ctx: makeCtx(), size: () => ({ w: 375, h: 812 }), dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }), bindInput() {},
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
  vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {},
  ad: { placeholder: true, banner() {}, rewarded(k, cb) { cb(true, ''); } }
};
const game = CORE(env);
game.init(); step();
const S = game.state, D = game._debug;
const B = CFG.LAYOUT.BOARD, Q = CFG.FREE.qcard;
const CARD = { x: B.x + Q.dx, y: B.y + Q.dy, w: Q.w, h: Q.h };

function coloredInCard(color) {
  return rec.fills.filter(f => String(f.fill).toLowerCase() === String(color || '').toLowerCase() &&
    f.pts.every(p => p[0] >= CARD.x - 2 && p[0] <= CARD.x + CARD.w + 2 &&
      p[1] >= CARD.y - 2 && p[1] <= CARD.y + CARD.h + 2));
}
function zoomCircle() {
  return rec.circles.filter(c => c.r === 13 && c.x > CARD.x + CARD.w - 40 && c.y > CARD.y + CARD.h - 60);
}

/* ================= A. 提示结果钉在小图上 ================= */
section('A. 查找道具：确认后继续钉在题目小图');
D.useSet('tangram4'); step(16);
D.go('play'); D.setupLevel(0); step(16);
const lv = D.LEVELS[0];
S.save.hintItems = 2;
S.overlay = null;

D.useHintItem();
const hintId = S.qhint && S.qhint.id;
check('花道具后浮层里带着一块板', !!hintId, 'id=' + hintId);
check('确认前小图不提前钉住', !S.qpin, 'qpin=' + JSON.stringify(S.qpin));
D.fireBtn('qhint_ok'); step(16);
check('点「知道了」→ 浮层关闭，qpin 留下',
  S.overlay === null && !S.qhint && S.qpin === hintId,
  `overlay=${S.overlay} qhint=${JSON.stringify(S.qhint)} qpin=${S.qpin}`);

const pieceColor = (D.dataset.pieces[hintId] || {}).color;
rec.fills.length = 0; rec.circles.length = 0; rec.texts.length = 0;
step(16);
const pinned = coloredInCard(pieceColor);
check('小图里实画出了那块板件自己的颜色', pinned.length >= 1,
  `color=${pieceColor} 命中=${pinned.length} 全部填充=${rec.fills.length}`);
check('钉住的板顶点都落在题目卡内', pinned.length >= 1 && pinned.every(f => f.pts.length >= 3),
  pinned.length ? '顶点数=' + pinned[0].pts.length : '-');

/* 快进仍要看得见（不是几帧的过场） */
for (let i = 0; i < 30; i++) step(16);
rec.fills.length = 0;
step(16);
check('快进 30 帧后仍在小图上', coloredInCard(pieceColor).length >= 1);

/* 再点卡片「只放大看题目」→ 确认后不能把钉住项清掉 */
D.fireBtn('qcard'); step(16);
check('点题目卡是免费放大（qhint.id=null，不动 qpin）',
  S.overlay === 'qhint' && !!S.qhint && S.qhint.id === null && S.qpin === hintId,
  `qhint=${JSON.stringify(S.qhint)} qpin=${S.qpin}`);
D.fireBtn('qhint_ok'); step(16);
check('关掉放大后仍保留提示', S.qpin === hintId, 'qpin=' + S.qpin);

/* 换一块提示 → 钉住项替换（选块器可能仍指同一块，所以直接换 qhint 来验替换逻辑） */
const otherId = lv.solution.filter(s => s.id !== hintId)[0].id;
S.qhint = { id: otherId, t: 0 };
D.fireBtn('qhint_ok'); step(16);
check('再查另一块 → 钉住项跟着换', S.qpin === otherId,
  `${hintId} → ${S.qpin}`);

/* 换关 / 重开清掉 */
D.setupLevel(1); step(16);
check('换关后不残留上一关的钉住项', !S.qpin, 'qpin=' + JSON.stringify(S.qpin));
D.setupLevel(0);
S.save.hintItems = 1; D.useHintItem(); D.fireBtn('qhint_ok'); step(16);
check('重开前确有钉住项', S.qpin === hintId);
D.fireBtn('restart'); step(16);
check('重开后清掉钉住项', !S.qpin, 'qpin=' + JSON.stringify(S.qpin));

/* ================= B. 倒计时 4 分钟 / 复活 2 分钟 ================= */
section('B. 时限 180s，复活 +120s');
check('TIMER.fixedSec = 180', CFG.TIMER.fixedSec === 180, String(CFG.TIMER.fixedSec));
check('TIMER.reviveSec = 120', CFG.TIMER.reviveSec === 120, String(CFG.TIMER.reviveSec));
check('maxSec 不小于 180（兜底口径也不会把固定时限夹回去）', CFG.TIMER.maxSec >= 180, String(CFG.TIMER.maxSec));
let all240 = true, seen = {};
['tangram4', 'tangram7'].forEach(k => {
  D.useSet(k); step(16);
  D.LEVELS.forEach(l => { const t = D.timeLimitOf(l); seen[k + ':' + l.id] = t; if (t !== 180) all240 = false; });
});
check('两套数据集 103 关全部 180 秒', all240,
  Object.keys(seen).length + ' 关，取值 ' + Array.from(new Set(Object.values(seen))).join('/'));

D.useSet('tangram7'); step(16);
D.setupLevel(0); S.page = 'play'; S.win = null; step(16);
rec.texts.length = 0; step(16);
check('对局 HUD 显示 03:00', rec.texts.some(t => t.s === '03:00'),
  rec.texts.filter(t => /^\d\d:\d\d$/.test(t.s)).map(t => t.s).join(','));
check('开局剩余时间 = 180', Math.abs(S.timeLeft - 180) < 0.01, String(S.timeLeft));

/* 前一段动过盘面，先把这局清成"正常在玩"再走超时流程。
 * 第 1 关是教学关会冻结倒计时，必须一并清掉，否则永远走不到归零分支。 */
S.win = null; S.running = true; S.overlay = null; S.tut = null; step(16);
S.timeLeft = 0.004; step(20);
check('归零触发失败弹窗', S.overlay === 'fail', String(S.overlay));
D.doRevive(true);
check('复活补 120 秒（不是 180/3=60）', Math.abs(S.timeLeft - 120) < 1,
  'left=' + S.timeLeft.toFixed(1));
check('复活后心数按新时限算（120/240 → 2 心）', S.hearts === 2,
  'hearts=' + S.hearts + ' heartsOf=' + D.heartsOf(120, 240));

/* ================= C. 放大镜不压剪影 ================= */
section('C. 放大镜挪到关名行右端');
D.useSet('tangram4'); step(16);
D.go('play'); D.setupLevel(0); S.overlay = null; step(16);
rec.circles.length = 0; step(16);
const zc = zoomCircle();
check('题目卡底部画出了放大镜', zc.length >= 1,
  zc.map(c => `(${c.x.toFixed(0)},${c.y.toFixed(0)})r${c.r}`).join(' '));
check('放大镜圆心在关名基线（卡片底 -22）',
  zc.length >= 1 && Math.abs(zc[0].y - (CARD.y + CARD.h - 22)) < 1,
  zc.length ? 'y=' + zc[0].y.toFixed(0) + ' 期望=' + (CARD.y + CARD.h - 22) : '-');
check('不在旧位置（卡片顶 +26）', !rec.circles.some(c => c.r === 13 &&
  Math.abs(c.x - (CARD.x + CARD.w - 26)) < 1 && Math.abs(c.y - (CARD.y + 26)) < 1));
/* 剪影绘制区：topPad=26、botPad=44；放大镜最上沿必须在它下方 */
const silBottom = CARD.y + CARD.h - 44;
check('整枚放大镜都在剪影区下方（不挡图案）',
  zc.length >= 1 && zc[0].y - zc[0].r >= silBottom,
  zc.length ? `圆上沿=${(zc[0].y - zc[0].r).toFixed(0)} 剪影底=${silBottom}` : '-');
check('关名仍画在卡内', rec.texts.some(t => /^第 1 关/.test(t.s) &&
  t.x >= CARD.x && t.x <= CARD.x + CARD.w && t.y > CARD.y && t.y < CARD.y + CARD.h),
  rec.texts.filter(t => /^第 \d+ 关/.test(t.s)).map(t => `(${t.x.toFixed(0)},${t.y.toFixed(0)})`).join(' '));
/* 整张卡仍是放大热区 */
const hitQ = D.hitList().filter(h => h.id === 'qcard');
check('题目卡整体热区仍在', hitQ.length === 1,
  hitQ.map(h => `${h.x.toFixed(0)},${h.y.toFixed(0)} ${h.w}×${h.h}`).join(' '));

/* ================= D. 三端一致 ================= */
section('D. 三端同步');
/* 交付包是 strip() 之后的瘦身产物，不是逐字节拷贝 —— 按同步脚本自己的口径比。 */
const PACK = require(path.join(ROOT, 'tools/lib/pack.js'));
['config.js', 'core.js'].forEach(f => {
  const a = PACK.strip(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'));
  ['preview', 'miniprogram'].forEach(dir => {
    const b = fs.readFileSync(path.join(ROOT, dir, 'js', f), 'utf8');
    check(`js/${f} == ${dir}/js/${f}（strip 后）`, PACK.strip(b) === a);
  });
});
check('preview 与 miniprogram 两份产物逐字节相同',
  fs.readFileSync(path.join(ROOT, 'preview/js/core.js')).equals(
    fs.readFileSync(path.join(ROOT, 'miniprogram/js/core.js'))));

console.log(`\n==== v0.69 验收：${total - fail}/${total} 通过，${fail} 项未通过 ====`);
process.exit(fail ? 1 : 0);
