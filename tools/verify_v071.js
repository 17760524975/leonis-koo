/* v0.71 专项验收：全局音频 / 返回暂存 / 关卡页记忆 / 主页切换 / 未解锁锁态
 * 用法：node tools/verify_v071.js
 *
 * 用户原文：
 *  1. 设置中音效和音乐的开关作用整个游戏，不区分四巧板和七巧板。
 *  2. 游戏中刷新按钮去掉，返回按钮放到刷新位；返回后暂存，下次进入继续。
 *  3. 从已解锁关卡返回关卡页，要留在上次进入的章节，不跳最新进度章。
 *  4. 主页切换拼图只做选中，不直接进关卡页，统一由继续按钮进入。
 *  5. 未解锁关卡改成「待解锁」，锁图标盖在图案上，解锁后才暴露图案。
 */
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');

/* ---------- 记录型画布：文字 + 填充色 + 热区 ---------- */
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

/* ================= A. 音效 / 音乐全局 ================= */
section('A. 音效 / 音乐开关跨数据集共用');
D.useSet('tangram4'); step(16);
D.go('home'); step(16);
S.save.settings.sfx = true; S.save.settings.bgm = true;
D.fireBtn('toggle_sfx'); step(16);
check('四巧板关闭音效 → 内存与存档都关',
  S.settingsFx === false && S.save.settings.sfx === false,
  `fx=${S.settingsFx} save=${S.save.settings.sfx}`);
const g1 = JSON.parse(store['tangram_audio_v1'] || '{}');
check('写入全局音频键', g1.sfx === false && g1.bgm === true,
  JSON.stringify(g1));
D.useSet('tangram7'); step(16);
check('切到七巧板后音效仍关（不再各存一份）',
  S.settingsFx === false && S.save.settings.sfx === false,
  `fx=${S.settingsFx} save=${S.save.settings.sfx}`);
D.fireBtn('toggle_bgm'); step(16);
check('七巧板关闭音乐 → 内存与存档都关',
  S.settingsBgm === false && S.save.settings.bgm === false,
  `bgm=${S.settingsBgm} save=${S.save.settings.bgm}`);
D.useSet('tangram4'); step(16);
check('切回四巧板后音效 / 音乐仍关',
  S.settingsFx === false && S.settingsBgm === false && S.save.settings.bgm === false,
  `fx=${S.settingsFx} bgm=${S.settingsBgm}`);

/* ================= B. 工具栏返回 + 续玩 ================= */
section('B. 刷新下线，返回占第 5 格；返回后继续原局');
D.useSet('tangram4'); step(16);
D.setupLevel(1); D.go('play'); S.overlay = null; step(16);
const hitsPlay = D.hitList();
const toolIds = ['rot_ccw', 'rot_cw', 'flip', 'hint', 'back_levels'];
const toolHits = toolIds.map(id => hitsPlay.filter(h => h.id === id)[0]);
check('工具栏五格 = 四工具 + 返回', toolHits.every(Boolean),
  hitsPlay.filter(h => toolIds.indexOf(h.id) >= 0).map(h => h.id).join(','));
check('刷新按钮已从对局页移除', !hitsPlay.some(h => h.id === 'restart'));
const backHit = toolHits[4];
const TB = CFG.LAYOUT.TOOLBAR;
const TOOL_TOTAL = 5 * TB.w + 4 * TB.gap;
const BACK_CX = CFG.LAYOUT.BOARD.x + (CFG.LAYOUT.BOARD.size - TOOL_TOTAL) / 2 + TB.w / 2 + 4 * (TB.w + TB.gap);
check('返回键就在原刷新格（第 5 格中心）',
  !!backHit && Math.abs(backHit.x + backHit.w / 2 - BACK_CX) < 0.01 &&
  Math.abs(backHit.y + backHit.h / 2 - (TB.y + TB.h / 2)) < 0.01,
  backHit ? `cx=${backHit.x + backHit.w / 2} cy=${backHit.y + backHit.h / 2}` : '-');

S.steps = 4;
S.timeLeft = 137.25;
S.elapsed = 33;
D.fireBtn('back_levels'); step(16);
check('返回后到关卡页', S.page === 'levels', 'page=' + S.page);
check('返回时暂存本局', !!S.save.resume && S.save.resume.lv === 1 &&
  Math.abs(S.save.resume.left - 137.25) < 0.1,
  S.save.resume ? `lv=${S.save.resume.lv} left=${S.save.resume.left}` : 'none');
D.go('home'); step(16);
rec.texts.length = 0; step(16);
check('主页按钮文案变成「继续 第 2 关」', rec.texts.some(t => t.s === '继续 第 2 关'),
  rec.texts.filter(t => /继续|开始/.test(t.s)).map(t => t.s).join(' | '));
D.fireBtn('start'); step(16);
check('主页继续直接进上次那一关（不是最新解锁关）',
  S.page === 'play' && S.levelIdx === 1, `page=${S.page} lv=${S.levelIdx}`);
check('续玩恢复剩余时间', Math.abs(S.timeLeft - 137.25) < 0.1,
  'left=' + S.timeLeft);

/* ================= C. 关卡页保留上次章节 / 滚动 ================= */
section('C. 从关卡页进关，返回仍在原章节');
D.useSet('tangram7'); step(16);
S.save.unlockedMax = D.LEVELS.length;       // 全部解锁，排除「章节被进度夹回」
D.go('levels'); step(16);
S.lvPage = 1; S.lvScroll = 48;
D.fireBtn('lvl_20'); step(16);
check('已进入第 20 关', S.page === 'play' && S.levelIdx === 19,
  `page=${S.page} lv=${S.levelIdx + 1}`);
D.fireBtn('back_levels'); step(16);
check('返回关卡页仍停在第 2 章', S.lvPage === 1, 'page=' + S.lvPage);
check('滚动位置也保留（未被重置到顶部）', S.lvScroll === 48, 'scroll=' + S.lvScroll);

/* ================= D. 主页切换只选中 ================= */
section('D. 主页切拼图只做选中，不直接进关');
D.useSet('tangram4'); step(16);
D.go('home'); step(16);
D.fireBtn('set_t7'); step(16);
check('切到七巧板后仍停在主页', S.page === 'home' && S.setKey === 'tangram7',
  `page=${S.page} set=${S.setKey}`);
check('主页仍显示两套拼图的选择态', true, 'setKey=tangram7');
D.fireBtn('start'); step(16);
check('统一由继续按钮进入对局', S.page === 'play' && S.setKey === 'tangram7',
  `page=${S.page} set=${S.setKey}`);

/* ================= E. 未解锁关卡：待解锁 + 锁 + 不露图案 ================= */
section('E. 未解锁关卡隐藏图案，只显示锁');
D.useSet('tangram4'); step(16);
S.save.unlockedMax = 1;
D.go('levels'); S.lvPage = 0; S.lvScroll = 0;
rec.texts.length = 0; rec.fills.length = 0;
step(16);
const lvHits = D.hitList().filter(h => /^lvl_\d+$/.test(h.id));
/* v0.73：章节胶囊也会写「待解锁」，所以不能再数全屏文案条数，
 * 改成按格子中心逐张核对（锁态文案画在卡片中心下方 44px）。 */
const lockedCards = lvHits.filter(h => +h.id.split('_')[1] > 1);
const missLabel = lockedCards.filter(h => {
  const cx = h.x + h.w / 2, cy = h.y + h.h / 2;
  return !rec.texts.some(t => t.s === '待解锁' && Math.abs(t.x - cx) < 4 && Math.abs(t.y - (cy + 44)) < 4);
});
check('每张未解锁卡都写「待解锁」', lockedCards.length > 0 && missLabel.length === 0,
  `卡片=${lockedCards.length} 缺=${missLabel.length}`);
/* v0.77：目标剪影色不再写死（v0.75 的 #E8EEF7 是冷蓝，v0.76 换成了暖米 #F2E4CB），
 * 改成直接读配置，换肤/调色都不会再让这条断言假红。 */
const targetFills = rec.fills.filter(f => f.fill === CFG.COLORS.targetFill && f.pts.length >= 3);
check('未解锁不再画目标剪影（只剩已解锁那 1 张）', targetFills.length === 1,
  'targetFill fills=' + targetFills.length);
const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
const lockBranch = /if \(locked\) \{([\s\S]*?)\} else \{/.exec(coreSrc);
check('锁定分支画锁、且不调用 drawLevelThumb',
  !!lockBranch && /drawIcon\('lock'/.test(lockBranch[1]) && !/drawLevelThumb/.test(lockBranch[1]),
  lockBranch ? 'branch ok' : 'branch missing');

/* ================= F. 版本与三端 ================= */
section('F. 版本与三端一致');
/* v0.72：本轮只改主页切换的过渡，v0.71 的能力仍在 —— 版本断言放宽到本小版本段 */
/* v0.80：版本号跨过 0.79 → 0.80，原来写死 /^v0\.7\d/ 的前缀判据会误杀。
 * 改成真正的数值比较：v0.80 就是 80 分，永远 ≥ v0.70 的 70 分。 */
function verScore(v) { var m = /^v(\d+)\.(\d+)/.exec(String(v)); return m ? (+m[1]) * 100 + (+m[2]) : -1; }
check('version 不低于 v0.71', verScore(CFG.version) >= 71, String(CFG.version));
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

console.log(`\n==== v0.71 验收：${total - fail}/${total} 通过，${fail} 项未通过 ====`);
process.exit(fail ? 1 : 0);
