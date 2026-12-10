/* v0.72 专项验收：主页切玩法不白屏 / 不弹「已切换」/ 切换不重建数据集
 * 用法：node tools/verify_v072.js
 *
 * 用户原文：
 *  「主页切换游戏类型，整个页面有白屏的瞬间，需要解决掉，然后也不需要已切换文字提示。」
 *
 * 根因：useSet() 结尾无条件 go('home')，而 go() 把 state.fade 归零 ——
 * 每帧渲染末尾那层「底色 * (1 - fade)」就是不透明的，再按 C.ANIM.pageFade(200ms)
 * 淡出，玩家看到的就是闪一下白。所以这里既要断言「切换后 fade 不被重启」，
 * 也要断言「切换后的那一帧里没有铺满全屏的不透明底色」。
 */
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

/* ---------- 记录型画布：文字 / 填充 / 铺底矩形 ---------- */
const rec = { texts: [], fills: [], rects: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} }, globalAlpha: 1, fillStyle: '#000', strokeStyle: '#000',
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y }); },
    fill() { rec.fills.push({ fill: String(base.fillStyle).toUpperCase(), pts: (base._pts || []).slice() }); },
    fillRect(x, y, w, h) {
      rec.rects.push({
        x, y, w, h,
        fill: String(base.fillStyle).toUpperCase(),
        a: base.globalAlpha
      });
    },
    moveTo(x, y) { base._pts.push([x, y]); },
    lineTo(x, y) { base._pts.push([x, y]); },
    arc() {}, beginPath() { base._pts = []; }, closePath() {},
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

/* 「铺满全屏的不透明底色」= fade 遮罩。按设计宽高 + DH() 放一档余量判断。 */
const DW = CFG.DESIGN.w, DHMAX = CFG.DESIGN.h + 400;
function fullOpaqueCovers(list) {
  return list.filter(r => r.w >= DW - 0.5 && r.h >= DW && r.a > 0.85 && r.h <= DHMAX);
}

/* ================= A. 切换不重启页面过渡 ================= */
section('A. 主页切换：不重放 fade（白屏的根因）');
D.useSet('tangram4'); step(16);
D.go('home');
for (let i = 0; i < 40; i++) step(16);          // 让 200ms 淡入跑完
check('主页淡入已完成（fade = 1）', S.fade === 1, 'fade=' + S.fade);
const fadeBefore = S.fade, pageTBefore = S.pageT, pageBefore = S.page;
D.fireBtn('set_t7');
check('切换后仍停在主页', S.page === 'home' && pageBefore === 'home', 'page=' + S.page);
check('切换后 fade 没有被归零', S.fade === 1 && fadeBefore === 1, 'fade=' + S.fade);
check('切换后 pageT 没有归零（不重放入场动画）', S.pageT >= pageTBefore,
  `pageT ${pageTBefore.toFixed(0)} → ${S.pageT.toFixed(0)}`);

rec.rects.length = 0;
step(16);                                        // 切换后的第一帧
const covers = fullOpaqueCovers(rec.rects);
check('切换后那一帧没有铺满全屏的不透明底色', covers.length === 0,
  covers.length ? covers.map(c => `${c.fill}@${Math.round(c.a * 100)}% ${c.w}x${c.h}`).join(' ') : 'none');

/* 连切多次也不该抖回淡入 */
let fadeBroke = false;
for (let i = 0; i < 6; i++) {
  D.fireBtn(i % 2 ? 'set_t4' : 'set_t7'); step(16);
  if (S.fade !== 1 || S.page !== 'home') fadeBroke = true;
}
check('连切 6 次 fade 始终为 1、页面始终在主页', !fadeBroke, 'fade=' + S.fade + ' page=' + S.page);

/* ================= B. 不再弹「已切换」提示 ================= */
section('B. 切换不再弹「已切换」toast');
check('切换后没有 toast', !S.toast, S.toast ? JSON.stringify(S.toast) : 'null');
rec.texts.length = 0; step(16);
check('画面上没有「已切换」文案',
  !rec.texts.some(t => /已切换/.test(t.s)),
  rec.texts.filter(t => /切换/.test(t.s)).map(t => t.s).join('|') || 'none');
const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
const setBranch = /case 'set_t4':([\s\S]*?)case 'settings':/.exec(coreSrc);
check('set_t4/set_t7 分支里不再调 toast', !!setBranch && !/toast\(/.test(setBranch[1]),
  setBranch ? 'branch ok' : 'branch missing');

/* ================= C. 数据确实切过去了 ================= */
section('C. 切换仍然是真的切数据集（只去掉过渡）');
D.useSet('tangram4'); step(16);
const n4 = D.LEVELS.length, key4 = S.setKey, saveRef4 = S.save;
D.fireBtn('set_t7'); step(16);
const n7 = D.LEVELS.length, key7 = S.setKey;
check('四巧 / 七巧的关卡数不同，切过去就是另一套',
  n4 !== n7 && key4 === 'tangram4' && key7 === 'tangram7', `${key4}=${n4}关 ${key7}=${n7}关`);
check('存档对象换成另一份（不是同一引用）', S.save !== saveRef4,
  'save ref ' + (S.save === saveRef4 ? 'same' : 'switched'));
D.fireBtn('set_t4'); step(16);
check('切回来仍恢复四巧板', S.setKey === 'tangram4' && D.LEVELS.length === n4,
  `${S.setKey} ${D.LEVELS.length}关`);

/* ================= D. 已切换到别页时仍然回主页 ================= */
section('D. 不在主页时切数据集仍然回主页（保留旧行为）');
D.go('levels'); step(16);
check('先到关卡页', S.page === 'levels', 'page=' + S.page);
D.useSet('tangram7'); step(16);
check('从关卡页切数据集 → 回主页', S.page === 'home' && S.setKey === 'tangram7',
  `page=${S.page} set=${S.setKey}`);

/* ================= E. buildSet 结果缓存 ================= */
section('E. buildSet 按数据集缓存（切换不再重算散放打包）');
const cacheGuard = /if \(SET_CACHE\[key\]\) return SET_CACHE\[key\];/.test(coreSrc);
const cacheWrite = /SET_CACHE\[key\] = out;/.test(coreSrc);
check('buildSet 入口先查缓存', cacheGuard, cacheGuard ? 'hit' : 'missing');
check('buildSet 出口写回缓存', cacheWrite, cacheWrite ? 'hit' : 'missing');
/* 功能性验证：两次切到同一数据集，LOCAL 必须是同一个对象（没重建） */
D.useSet('tangram4'); step(16);
const slotsA = D.slots;
D.useSet('tangram7'); step(16);
D.useSet('tangram4'); step(16);
check('切回四巧板复用同一份 SLOT_POS（未重建）', D.slots === slotsA,
  D.slots === slotsA ? 'same ref' : 'rebuilt');
/* 耗时兜底：热切换应远小于一次打包 */
const t0 = Date.now();
D.useSet('tangram7'); step(16);
const warmMs = Date.now() - t0;
check('热切换耗时 < 20ms', warmMs < 20, warmMs + 'ms');

/* ================= F. 版本与三端 ================= */
section('F. 版本与三端一致');
/* v0.80：版本号跨过 0.79 → 0.80，原来写死 /^v0\.7\d/ 的前缀判据会误杀。
 * 改成真正的数值比较：v0.80 就是 80 分，永远 ≥ v0.70 的 70 分。 */
function verScore(v) { var m = /^v(\d+)\.(\d+)/.exec(String(v)); return m ? (+m[1]) * 100 + (+m[2]) : -1; }
check('version 不低于 v0.72', verScore(CFG.version) >= 72, String(CFG.version));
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

console.log(`\n==== v0.72 验收：${total - fail}/${total} 通过，${fail} 项未通过 ====`);
process.exit(fail ? 1 : 0);
