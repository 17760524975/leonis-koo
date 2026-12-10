/* v0.73 专项验收：主页「已通关」/ 关卡页去掉章名副标题 / 章节胶囊「待解锁」
 * 用法：node tools/verify_v073.js
 *
 * 用户原文：
 *  1. 如果当前选中的游戏类型已通关，主页按钮「继续 第 N 关」里的关数改成「已通关」。
 *  2. 关卡页章节胶囊下面那行提示文字删除，不要提示。
 *  3. 章节分类如果还没进入过该章的关卡，胶囊文字改成「待解锁」。
 */
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

/* ---------- 记录型画布：文字 + 填充 + 热区 ---------- */
const rec = { texts: [], fills: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} }, globalAlpha: 1, fillStyle: '#000', strokeStyle: '#000',
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y }); },
    fill() { rec.fills.push({ fill: String(base.fillStyle).toUpperCase(), pts: (base._pts || []).slice() }); },
    moveTo(x, y) { base._pts.push([x, y]); },
    lineTo(x, y) { base._pts.push([x, y]); },
    arc() {}, beginPath() { base._pts = []; }, closePath() {},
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

/* 抓一帧的文字（先清空再推进，只留本次绘制） */
function frame() {
  rec.texts.length = 0;
  S.dirty = true;
  for (let i = 0; i < 3; i++) step(16);
  return rec.texts.slice();
}
function labelsOf(ts) { return ts.map(t => t.s); }
function has(ts, s) { return ts.some(t => t.s === s); }
function findText(ts, re) { return ts.filter(t => re.test(t.s)); }
function hitOf(id) { return D.hitList().find(h => h.id === id); }
/* addHit 记录的是左上角（并把热区撑到 ≥88），这里换回中心 */
function center(h) { return { x: h.x + h.w / 2, y: h.y + h.h / 2 }; }
/* 取章节胶囊上的文字：热区中心与绘制坐标同一个点 */
function tabLabels(ts) {
  return D.hitList().filter(h => /^lvpage_\d+$/.test(h.id))
    .sort((a, b) => a.x - b.x)
    .map(h => {
      const c = center(h);
      const t = ts.filter(o => Math.abs(o.y - c.y) < 3 && Math.abs(o.x - c.x) < 3);
      return t.length ? t[t.length - 1].s : '';
    });
}

/* ================= A. 主页主按钮：全部通关 → 已通关 ================= */
section('A. 全套通关后主页显示「已通关」');
D.useSet('tangram4');
D.go('home'); step(16);
const LV4 = D.LEVELS.length;
check('四巧板 36 关（前置数据自洽）', LV4 === 36, 'len=' + LV4);

/* 一关没打：显示「开始」 */
S.save.starOf = {}; S.save.unlockedMax = 1; S.save.resume = null;
let ts = frame();
check('零进度 → 「开始」', has(ts, '开始'), labelsOf(ts).join('|').slice(0, 60));

/* 打到第 5 关：显示「继续 第 5 关」 */
S.save.unlockedMax = 5;
S.save.starOf = { 1: 3, 2: 2, 3: 1, 4: 2 };
ts = frame();
check('部分进度 → 「继续 第 5 关」', has(ts, '继续 第 5 关'),
  findText(ts, /继续/).map(t => t.s).join('|'));

/* 全部通关（不要求满星）：显示「已通关」，不再写关数 */
const fullStars = () => {
  const o = {};
  for (let i = 1; i <= LV4; i++) o[i] = i % 3 + 1;
  return o;
};
S.save.starOf = fullStars(); S.save.unlockedMax = LV4 + 1;
ts = frame();
check('全通关 → 主按钮「已通关」', has(ts, '已通关'), labelsOf(ts).filter(s => /通关|继续|开始/.test(s)).join('|'));
check('全通关后不再出现「继续 第 N 关」', !findText(ts, /继续 第 \d+ 关/).length,
  findText(ts, /继续/).map(t => t.s).join('|'));

/* 漏一关（第 7 关没星）→ 退回「继续 第 N 关」 */
S.save.starOf = fullStars();
delete S.save.starOf['7'];
ts = frame();
check('有一关没通关 → 不显示「已通关」', !has(ts, '已通关'),
  labelsOf(ts).filter(s => /通关|继续/.test(s)).join('|'));

/* 全部通关但还有未完成的续玩快照 → 优先继续那一关（别把玩家踢去列表） */
S.save.starOf = fullStars();
delete S.save.starOf['12'];
S.save.resume = { lv: 11, tl: 300000, left: 26000, el: 0, st: 0, rv: 0, pc: 0, at: Date.now() };
ts = frame();
check('有未完成快照 → 「继续 第 12 关」优先', has(ts, '继续 第 12 关'),
  findText(ts, /继续|通关/).map(t => t.s).join('|'));
S.save.resume = null;

/* 点「已通关」→ 进关卡页挑关重玩 */
S.save.starOf = fullStars();
S.dirty = true; step(16);
D.fireBtn('start'); step(16);
check('点「已通关」进关卡页', S.page === 'levels', 'page=' + S.page);
D.go('home'); step(16);

/* 未全通关时点主按钮仍然直接进对局 */
S.save.starOf = { 1: 3 }; S.save.unlockedMax = 2;
D.fireBtn('start'); step(16);
check('未全通关 → 主按钮仍直接进对局', S.page === 'play', 'page=' + S.page);
S.save.resume = null; D.go('home'); step(16);

/* ================= B. 关卡页删掉章名副标题 ================= */
section('B. 章节胶囊下面那行提示文字已删除');
D.useSet('tangram4');
S.save.unlockedMax = 3; S.save.starOf = { 1: 3, 2: 2, 3: 1 };
D.go('levels');
for (let i = 0; i < 20; i++) step(16);
ts = frame();
check('没有「第 N 章 · xx A-B 关」这行', !findText(ts, /^第 \d+ 章 · /).length,
  findText(ts, /章 ·/).map(t => t.s).join('|'));
check('没有「xx 1-20 关」这种区间提示', !findText(ts, /^\S+\s+\d+-\d+ 关$/).length,
  findText(ts, /-\d+ 关/).map(t => t.s).join('|'));
const src = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
check('源码里 capTxt 已移除', src.indexOf('capTxt') < 0 && src.indexOf("' 章 · '") < 0);

/* 网格上移：删掉那行后，第 1 格中心应从 402 抬到 372（少 30px 空档）。
 * v0.83 卡片高 196→185，首格中心跟着从 372 变 366.5（半高少 5.5）——
 * 这里只锁「比 402 抬上去了」这件事，容差放宽到 ±10。 */
const h1 = hitOf('lvl_1');
check('删掉副标题后网格上移（首格中心 y≈366）', h1 && Math.abs(center(h1).y - 366) < 10,
  'y=' + (h1 && center(h1).y));
check('4×5 一屏放得下、不需要滚', S.lvScrollMax === 0 && !S.lvView,
  'max=' + S.lvScrollMax + ' view=' + JSON.stringify(S.lvView));

/* ================= C. 章节胶囊：没进入过的章写「待解锁」 ================= */
section('C. 没进入过的章节显示「待解锁」');
D.useSet('tangram7');
S.save.unlockedMax = 1; S.save.starOf = {};
D.go('levels'); S.lvPage = 0;
for (let i = 0; i < 20; i++) step(16);
ts = frame();
const tabs = tabLabels(ts);
check('七巧板共 4 个章节胶囊', tabs.length === 4, tabs.join('/'));
check('第 1 章（已进入）显示章名', tabs[0] && tabs[0] !== '待解锁', tabs[0]);
check('第 2~4 章显示「待解锁」', tabs.slice(1).every(s => s === '待解锁'),
  tabs.slice(1).join('/'));

/* 打通第一章最后一关 → 第二章徽标恢复章名 */
S.save.unlockedMax = 20; S.dirty = true;
for (let i = 0; i < 20; i++) step(16);
ts = frame();
const tabs2 = tabLabels(ts);
check('解锁第 2 章后其胶囊恢复章名', tabs2[1] && tabs2[1] !== '待解锁', tabs2[1]);
check('第 3/4 章仍是「待解锁」', tabs2[2] === '待解锁' && tabs2[3] === '待解锁',
  tabs2.slice(2).join('/'));

/* 进入第 3 章 → 前 3 章都是章名 */
const tabHits = () => D.hitList().filter(h => /^lvpage_\d+$/.test(h.id)).sort((a, b) => a.x - b.x);
S.save.unlockedMax = 60; S.dirty = true;
for (let i = 0; i < 20; i++) step(16);
ts = frame();
const tabs3 = tabLabels(ts);
check('已进入第 1/2/3 章时都显示章名', tabs3.slice(0, 3).every(s => s && s !== '待解锁'),
  tabs3.join('/'));

/* 锁定章的胶囊依然保留热区与足够宽度（「待解锁」三个字放得下） */
S.save.unlockedMax = 1; S.dirty = true;
for (let i = 0; i < 5; i++) step(16);
const hitLockedTab = tabHits()[1];
check('「待解锁」章仍有热区（可点进去看）', !!hitLockedTab,
  hitLockedTab ? `w=${hitLockedTab.w} h=${hitLockedTab.h}` : 'none');
check('胶囊宽度放得下「待解锁」三个字', hitLockedTab && hitLockedTab.w >= 3 * 14 + 14,
  'w=' + (hitLockedTab && hitLockedTab.w));

/* ================= D. 版本与三端一致 ================= */
section('D. 版本 / 三端同步');
check('version ≥ v0.73（不锁死具体小版本）', require('./vercmp')(CFG.version) >= require('./vercmp')('v0.73'), String(CFG.version));
const strip = require(path.join(ROOT, 'tools/lib/pack.js')).strip;
const raw = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8').replace(/\r\n/g, '\n');
const files = ['preview/js/core.js', 'miniprogram/js/core.js'];
let same = 0;
files.forEach(f => {
  const v = fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
  if (String(strip(raw)) === String(strip(v))) same++;
});
check('preview / miniprogram 的 core.js 与单一真源一致', same === files.length, same + '/' + files.length);

console.log(`\n${fail ? 'FAIL' : 'PASS'}  total=${total} failed=${fail}`);
process.exit(fail ? 1 : 0);
