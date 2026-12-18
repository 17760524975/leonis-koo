/* v0.70 专项验收：大图保留已确认提示 + 再次提示指向下一块板
 * 用法：node tools/verify_v070.js
 *
 * 用户原文：
 *  1. 「提示后小图中已经有了，但是再次点看查看大图，大图上就没有提示。」
 *  2. 「再次点击提示，不应该还是提示相同位置的摆放：应该是下一步板件应该放在哪里。」
 *
 * 断言口径：
 *  A. 小图与大图走同一条剪影绘制路径；点题目卡放大（qhint.id=null）时，
 *     已确认的提示板仍以自身颜色出现在大图上。
 *  B. 连续三次查提示得到三块不同的板；qpins 按提示顺序记录，qpin 仍是最近一块；
 *     大图同时标出此前查过的板，不再只留最后一块。
 *  C. 已放到标准解槽位的板不会被再次指；重开 / 换关 / 切数据集都清空本关记录。
 *  D. 版本号与三端 js 一致。
 */
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

/* ---------- 画布桩：记录填充路径、矩形、文字，并给每次绘制编号 ----------
 * 大图弹窗下面仍画着棋盘，棋盘板件和大图高亮可能同色；用「遮罩矩形之后」
 * 这个时序把浮层内的填充单独摘出来，避免误判。 */
const rec = { fills: [], rects: [], texts: [], circles: [] };
let seq = 0;
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} }, globalAlpha: 1, fillStyle: '#000000',
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y, seq: seq++ }); },
    moveTo(x, y) { base._pts.push([x, y]); },
    lineTo(x, y) { base._pts.push([x, y]); },
    arc(x, y, r) { base._arc = [x, y, r]; },
    beginPath() { base._pts = []; base._arc = null; },
    closePath() {},
    fill() {
      if (base._arc) rec.circles.push({ x: base._arc[0], y: base._arc[1], r: base._arc[2], seq: seq++ });
      else if (base._pts.length >= 3) rec.fills.push({ pts: base._pts.slice(), fill: String(base.fillStyle), seq: seq++ });
    },
    fillRect(x, y, w, h) { rec.rects.push({ x, y, w, h, fill: String(base.fillStyle), seq: seq++ }); },
    stroke() {}, strokeRect() {}, setLineDash() {},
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
/* renderQHint：cx=(750-600)/2=75，v0.145 起 cy 按 DH() 居中（旧值 316 写死在
 * 1624 高上），剪影盒 470×420 居中在 (375, cy+330) */
const QCY = Math.max(0, D.designH() / 2 - 880 / 2);
const BIG = { x: 375 - 235, y: QCY + 330 - 210, w: 470, h: 420 };
const DIM = 'rgba(44,32,22,0.66)';

function inRect(p, r) {
  return p[0] >= r.x - 2 && p[0] <= r.x + r.w + 2 && p[1] >= r.y - 2 && p[1] <= r.y + r.h + 2;
}
function lastDimSeq() {
  const r = rec.rects.filter(x => x.fill === DIM).pop();
  return r ? r.seq : 0;
}
function colored(r, color, after) {
  const c = String(color || '').toLowerCase();
  return rec.fills.filter(f => f.seq > (after || 0) && String(f.fill).toLowerCase() === c &&
    f.pts.length >= 3 && f.pts.every(p => inRect(p, r)));
}
function colorOf(id) { return (D.dataset.pieces[id] || {}).color; }
function hintAndConfirm() {
  D.useHintItem();
  const id = S.qhint && S.qhint.id;
  D.fireBtn('qhint_ok'); step(16);
  return id;
}

/* ================= A. 小图 / 大图同一组提示 ================= */
section('A. 点题目卡放大后，已确认的提示仍在大图上');
D.useSet('tangram4'); step(16);
D.go('play'); D.setupLevel(0); step(16);
S.save.hintItems = 3; S.overlay = null;

const id1 = hintAndConfirm();
const color1 = colorOf(id1);
check('第一块提示已钉住', S.qpins.length === 1 && S.qpin === id1,
  `qpin=${S.qpin} qpins=${S.qpins.join(',')}`);
rec.fills.length = 0; step(16);
check('小图画出第一块', colored(CARD, color1).length >= 1,
  `color=${color1} 命中=${colored(CARD, color1).length}`);

D.fireBtn('qcard'); step(16);
check('点题目卡是免费放大（qhint.id=null）',
  S.overlay === 'qhint' && !!S.qhint && S.qhint.id === null,
  `qhint=${JSON.stringify(S.qhint)}`);
rec.fills.length = 0; rec.texts.length = 0; step(16);
const dimA = lastDimSeq();
const big1 = colored(BIG, color1, dimA);
check('大图也画出同一块（不再只有小图有）', big1.length >= 1,
  `color=${color1} 命中=${big1.length} 浮层后填充=${rec.fills.filter(f => f.seq > dimA).length}`);
check('大图顶点都在剪影盒内', big1.length >= 1 && big1.every(f => f.pts.length >= 3));
check('副标题说明大图带已查标记',
  rec.texts.some(t => t.s === '题目原大一览 · 已标出查过的 1 块'),
  rec.texts.filter(t => /题目原大一览/.test(t.s)).map(t => t.s).join(' | '));
D.fireBtn('qhint_ok'); step(16);

/* ================= B. 连续提示 = 下一步 ================= */
section('B. 再次查提示指向下一块板');
D.setupLevel(0); step(16);
S.save.hintItems = 3; S.overlay = null;
const ids = [];
for (let i = 0; i < 3; i++) {
  const id = hintAndConfirm();
  ids.push(id);
  check(`第 ${i + 1} 次提示发出一块板`, !!id, 'id=' + id);
}
check('三次提示指向三块不同的板', new Set(ids).size === 3, ids.join(' → '));
check('qpins 按提示顺序记下三块', S.qpins.join(',') === ids.join(','), S.qpins.join(','));
check('qpin 仍是最近一块', S.qpin === ids[2], `qpin=${S.qpin}`);

D.fireBtn('qcard'); step(16);
rec.fills.length = 0; step(16);
const dimB = lastDimSeq();
check('大图同时标出前两次查过的板',
  colored(BIG, colorOf(ids[0]), dimB).length >= 1 &&
  colored(BIG, colorOf(ids[1]), dimB).length >= 1,
  ids.slice(0, 2).map(id => colorOf(id) + ':' + colored(BIG, colorOf(id), dimB).length).join(' '));
D.fireBtn('qhint_ok'); step(16);

/* ================= C. 已放好的不再指 / 换关清空 ================= */
section('C. 选块推进与状态清理');
D.setupLevel(0); step(16);
S.save.hintItems = 2; S.overlay = null;
const first = hintAndConfirm();
const lv = D.LEVELS[0];
const st0 = lv.solution.filter(s => s.id === first)[0];
const p0 = S.pieces.filter(p => p.id === first)[0];
p0.x = st0.x; p0.y = st0.y; p0.angle = st0.angle; p0.flipped = !!st0.flipped; p0.onBoard = true;
check('第一块已按标准解放好', D.slotCovered(st0), 'id=' + first);
check('已放好的板不再被提示指到', D.pickFreeHint() !== first,
  `${first} → ${D.pickFreeHint()}`);
check('下一步指题目顺序里的下一块',
  D.pickFreeHint() === lv.solution.filter(s => s.id !== first)[0].id,
  `${D.pickFreeHint()} 期望=${lv.solution.filter(s => s.id !== first)[0].id}`);

D.fireBtn('restart'); step(16);
check('重开清空本关提示记录', S.qpins.length === 0 && !S.qpin,
  `qpin=${S.qpin} qpins=${JSON.stringify(S.qpins)}`);
S.save.hintItems = 1; hintAndConfirm();
check('重开后确实又有提示', S.qpins.length === 1);
D.setupLevel(1); step(16);
check('换关清空提示记录', S.qpins.length === 0 && !S.qpin);
D.useSet('tangram7'); step(16);
check('切数据集清空提示记录', S.qpins.length === 0 && !S.qpin);

/* 没有空槽 = 没东西可指：与托盘模式口径一致，不能扣了道具再硬指一块 */
D.useSet('tangram4'); step(16);
D.setupLevel(0); step(16);
S.page = 'play'; S.win = null; S.overlay = null; S.save.hintItems = 1;
const lvAll = D.LEVELS[0];
lvAll.solution.forEach(st => {
  const p = S.pieces.filter(q => q.id === st.id)[0];
  p.onBoard = true; p.x = st.x; p.y = st.y;
  p.angle = p.dAngle = st.angle; p.flipped = p.dFlipped = !!st.flipped;
});
check('全部槽位都被几何覆盖', lvAll.solution.every(st => D.slotCovered(st)));
D.useHintItem();
check('没有空槽时不发提示、不吞道具',
  !S.qhint && S.save.hintItems === 1 && S.qpins.length === 0,
  `qhint=${JSON.stringify(S.qhint)} items=${S.save.hintItems}`);
check('不再弹「这一关已经拼好啦」', !(S.toast && /拼好/.test(S.toast.text || '')),
  S.toast && S.toast.text);

/* ================= D. 版本与三端同步 ================= */
section('D. 版本与三端一致');
/* v0.80：版本号跨过 0.79 → 0.80，原来写死 /^v0\.7\d/ 的前缀判据会误杀。
 * 改成真正的数值比较：v0.80 就是 80 分，永远 ≥ v0.70 的 70 分。 */
function verScore(v) { var m = /^v(\d+)\.(\d+)/.exec(String(v)); return m ? (+m[1]) * 100 + (+m[2]) : -1; }
check('version ≥ v0.70', verScore(CFG.version) >= 70, String(CFG.version));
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

console.log(`\n==== v0.70 验收：${total - fail}/${total} 通过，${fail} 项未通过 ====`);
process.exit(fail ? 1 : 0);
