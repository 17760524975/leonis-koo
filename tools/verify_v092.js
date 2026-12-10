/* v0.92 专项验收：结算弹窗改版 + 通关特效改「顶部散落」
 * 用法：node tools/verify_v092.js
 *
 * 用户 12 月 3 日原文（五条）：
 *   ①「把分享图案和排行榜按钮去掉，使用图标的方式悬浮在弹窗的左右侧，图标放大一点」
 *   ②「下一关按钮中把本次需要扣除的体力也标记出来，使用体力图标后面跟 -0 还是 -2」
 *   ③「奖励那一行的提示把文字改成图标+具体数字，并且把巧币增加改为动效+音效，不要使用汉字」
 *   ④「改为从屏幕的顶上散落出来…图案上的发光动画去掉，彩带、花瓣、蝴蝶掉落完就消失」
 *   ⑤「连胜后面的礼物箱子改为巧币图标，并往右边靠一点，现在奖杯和礼物箱子都太靠边了」
 *
 * 断言口径：
 *   A. 两枚浮动圆钮的中心压在卡片左右边缘上、图标放大 1.5×、热区仍 ≥88
 *   B. 按钮上显示的体力数与「真的点下去扣了多少」逐条对齐（显示 -2 就必须扣 2）
 *   C. 奖励行零汉字、形如 +N、从 0 走字、sfx_coin 恰好播一次
 *   D. 彩带/花瓣/蝴蝶起点全在 y<0、有寿命上限、不循环、图案无金色光带
 *   E. 连胜条末端是巧币图标（礼物箱已删）、两端都从卡边往里收
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

/* ---------- 记录型 ctx ---------- */
const rec = { texts: [], fills: [], strokes: [], ops: [], arcs: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1,
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y, font: base.font, color: base.fillStyle }); },
    fill() { rec.fills.push(base.fillStyle); rec.ops.push({ k: 'fill', color: base.fillStyle }); },
    stroke() { rec.strokes.push(base.strokeStyle); rec.ops.push({ k: 'stroke', color: base.strokeStyle, w: base.lineWidth }); },
    arc(x, y, r) { rec.arcs.push({ x, y, r }); },
    moveTo() {}, lineTo() {}, fillRect() {}, strokeRect() {},
    setLineDash() {}, save() {}, restore() {}, beginPath() {}, closePath() {}, arcTo() {},
    bezierCurveTo() {}, quadraticCurveTo() {}, rect() {}, translate() {},
    rotate() {}, scale() {}, clip() {}, drawImage() {}, setTransform() {},
    clearRect() {}, ellipse() {}
  };
  return new Proxy(base, {
    get(t, k) { return k in t ? t[k] : () => {}; },
    set(t, k, v) { if (k === 'font') rec.font = v; t[k] = v; return true; }
  });
}

let pendingFrame = null;
global.requestAnimationFrame = cb => { pendingFrame = cb; return 1; };
let clock = 0;
function step(ms) { clock += ms; const cb = pendingFrame; pendingFrame = null; if (cb) cb(clock); }

require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));

let fail = 0;
function check(label, ok, detail) {
  if (!ok) fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const store = {};
const shareLog = [];
const sfxLog = [];
const env = {
  ctx: makeCtx(),
  tutorial: false,
  size: () => ({ w: 375, h: 812 }),
  dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { env._in = fn; },
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: {
    unlock() {}, setEnabled() {}, duck() {}, setVisible() {}, setScene() {},
    play(n) { sfxLog.push(n); }
  },
  vibrate() {}, images: {},
  share(o) { shareLog.push(o || {}); },
  onHide() {}, onShow() {}
};

const game = CORE(env);
game.init();
const S = game.state, D = game._debug, W = CFG.WIN, DW = CFG.DESIGN.w;
for (let i = 0; i < 3; i++) step(16);

const scale = Math.min(375 / CFG.DESIGN.w, 812 / CFG.DESIGN.h);
const ox = (375 - CFG.DESIGN.w * scale) / 2;
const oy = (812 - CFG.DESIGN.h * scale) / 2;
const css = (dx, dy) => [ox + dx * scale, oy + dy * scale];
function tap(dx, dy) {
  const p = css(dx, dy);
  env._in('down', p[0], p[1]); step(16);
  env._in('up', p[0], p[1]); step(16);
}
function clearRec() { rec.texts.length = 0; rec.fills.length = 0; rec.strokes.length = 0; rec.ops.length = 0; rec.arcs.length = 0; }

/* 摆一张结算页（resT 直接给，跳过入场动画） */
function showResult(levelIdx, res, resT) {
  D.setupLevel(levelIdx);
  S.page = 'play'; S.fade = 1;
  S.result = res;
  S.starShown = 3; S.resT = resT == null ? 2000 : resT;
  S.overlay = 'result';
  clearRec();
  step(16);
  return { tx: rec.texts.map(t => t.s), texts: rec.texts.slice(), hits: D.hitList(), ops: rec.ops.slice() };
}

const coreTxt = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
const CARD_L = DW / 2 - W.cardW / 2, CARD_R = DW / 2 + W.cardW / 2;

/* ================= 0. 版本 ================= */
section('0. 版本');
check('版本号 ≥ v0.92', require('./vercmp')(CFG.version) >= require('./vercmp')('v0.92'), CFG.version);

/* ================= 1. 悬浮图标（要求①） ================= */
section('1. 分享 / 排行榜：卡外悬浮圆钮');
let f = showResult(3, { stars: 3, time: 63.4, steps: 9, first: true, gain: 5, adUsed: false });
check('卡内已无「分享图案」「排行榜」文字',
  !f.tx.some(t => t === '分享图案' || t === '排行榜'),
  f.tx.filter(t => /分享|排行/.test(t)).join('|') || '无');
const hShare = f.hits.find(h => h.id === 'share_pattern');
const hRank = f.hits.find(h => h.id === 'open_rank');
check('左右各一枚悬浮钮热区', !!hShare && !!hRank,
  f.hits.map(h => h.id).join(','));
check('左钮圆心压在卡左边缘（x = ' + CARD_L + '）',
  !!hShare && Math.abs(hShare.x + hShare.w / 2 - CARD_L) < 2,
  hShare && String(hShare.x + hShare.w / 2));
check('右钮圆心压在卡右边缘（x = ' + CARD_R + '）',
  !!hRank && Math.abs(hRank.x + hRank.w / 2 - CARD_R) < 2,
  hRank && String(hRank.x + hRank.w / 2));
check('两钮纵向对齐（同一 y）',
  !!hShare && !!hRank && Math.abs((hShare.y + hShare.h / 2) - (hRank.y + hRank.h / 2)) < 0.5,
  hShare && hRank && `${hShare.y + hShare.h / 2} / ${hRank.y + hRank.h / 2}`);
check('圆钮在卡片纵向范围内（不是挂在卡外上下）',
  !!hShare && hShare.y + hShare.h / 2 > W.cy - W.cardH / 2 &&
  hShare.y + hShare.h / 2 < W.cy + W.cardH / 2);
check('圆钮直径 ' + W.sideIconS + '（比原来的小按钮更显眼）', W.sideIconS >= 56, String(W.sideIconS));
check('图标本体放大 1.5×（一眼能看见）', W.sideIconScale >= 1.45, String(W.sideIconScale));
check('热区仍补齐到 88（浮层里点得到）',
  !!hShare && hShare.w >= 88 && hShare.h >= 88 && !!hRank && hRank.w >= 88 && hRank.h >= 88,
  hShare && hRank && `${hShare.w}×${hShare.h} / ${hRank.w}×${hRank.h}`);
/* 圆盘本体真的画出来了（奶油底 + 金描边）：arc 半径 = sideIconS/2 */
const knobArcs = rec.arcs.filter(a => Math.abs(a.r - W.sideIconS / 2) < 0.6);
check('两枚奶油圆盘已绘制（arc r = 32）', knobArcs.length >= 2, knobArcs.length + ' 个');

shareLog.length = 0;
tap(W.sideIconL, W.sideIconY);
step(16);
check('点左钮唤起分享', shareLog.length === 1, JSON.stringify(shareLog[0] || {}));
check('分享文案带星级', shareLog[0] && /★/.test(shareLog[0].title || ''));
tap(W.sideIconR, W.sideIconY);
step(16);
check('点右钮打开排行榜', S.overlay === 'rank', 'overlay=' + S.overlay);
S.overlay = 'result';

/* ================= 2. 下一关按钮的体力标注（要求②） ================= */
section('2. 「下一关」标出本次扣多少体力');
/* 2.1 未通关的下一关 → -2，且点下去真的扣 2 */
S.save.starOf = {};
S.save.energy = 12;
S.save.energyTs = Date.now();
delete S.save.resume;
f = showResult(0, { stars: 3, time: 40, steps: 6, first: true, gain: 5, adUsed: false });
const cost = CFG.ECON.energyCostLevel;
check('按钮上出现「-' + cost + '」', f.tx.some(t => t === '-' + cost),
  f.tx.filter(t => /^-\d+$/.test(t)).join('|') || 'none');
check('「下一关」文字仍在左边', f.tx.some(t => t === '下一关'));
const eBefore = S.save.energy;
D.fireBtn('next');
step(16);
check('点下去真的扣 ' + cost + ' 点体力',
  eBefore - S.save.energy === cost, `${eBefore} → ${S.save.energy}`);
check('显示的 -' + cost + ' 与实际扣除一致',
  (eBefore - S.save.energy) === cost);

/* 2.2 下一关已通关 → -0，且不扣 */
S.save.starOf = { 2: 3 };
S.save.energy = 12;
S.save.energyTs = Date.now();
f = showResult(0, { stars: 3, time: 40, steps: 6, first: false, gain: 0, adUsed: false });
check('已通关的下一关显示「-0」', f.tx.some(t => t === '-0'),
  f.tx.filter(t => /^-\d+$/.test(t)).join('|') || 'none');
const eBefore2 = S.save.energy;
D.fireBtn('next');
step(16);
check('已通关的下一关不扣体力', eBefore2 - S.save.energy === 0,
  `${eBefore2} → ${S.save.energy}`);

/* 2.3 有续玩快照 → -0，且不扣（takeResume 是纯查询，预演不会吃掉快照）
 * 注意方向：结算页停在第 idx 关时，「下一关」是 idx+1，所以快照要存在 idx+1 上。 */
S.save.starOf = {};
S.save.energy = 12;
S.save.energyTs = Date.now();
S.save.resume = null;
D.setupLevel(1);
S.page = 'play';
S.running = true; S.win = null; S.tut = null;
S.timeLeft = 60; S.steps = 3;
D.saveResume();
check('第 2 关已存续玩快照', !!D.takeResume(1),
  JSON.stringify(S.save.resume && { lv: S.save.resume.lv, st: S.save.resume.st }));
f = showResult(0, { stars: 3, time: 40, steps: 6, first: true, gain: 5, adUsed: false });
check('有快照时「下一关」显示「-0」', f.tx.some(t => t === '-0'),
  f.tx.filter(t => /^-\d+$/.test(t)).join('|') || 'none');
check('预演成本不会消费掉快照（还能取到）', !!D.takeResume(1));
const eBefore3 = S.save.energy;
/* 这一下会真的进第 2 关并走续玩（不扣体力）——顺带验证显示值与实际一致 */
D.fireBtn('next');
step(16);
check('续玩分支实际不扣体力', eBefore3 - S.save.energy === 0,
  `${eBefore3} → ${S.save.energy}`);
check('续玩后确实进了第 2 关', S.levelIdx === 1, 'idx=' + S.levelIdx);
S.save.resume = null;

/* 2.4 最后一关：没有「下一关」，不标体力 */
S.levelIdx = D.LEVELS.length - 1;
S.result = { stars: 3, time: 30, steps: 10, first: true, gain: 5, adUsed: false };
S.starShown = 3; S.resT = 2000; S.overlay = 'result';
clearRec(); step(16);
check('最后一关不显示体力数字', !rec.texts.some(t => /^-\d+$/.test(t.s)),
  rec.texts.filter(t => /^-\d+$/.test(t.s)).map(t => t.s).join('|') || 'none');
check('最后一关主按钮写「返回」', rec.texts.some(t => t.s === '返回'));

/* ================= 3. 奖励行：图标 + 数字（要求③） ================= */
section('3. 奖励行只剩「巧币图标 + 数字」，走字 + 音效');
S.save.starOf = {};
S.save.energy = 12;
f = showResult(3, { stars: 3, time: 63.4, steps: 9, first: true, gain: 5, adUsed: false });
const rowTx = f.texts.filter(t => Math.abs(t.y - W.rewardY) < 26);
const gNum = rowTx.find(t => /^\+\d+$/.test(t.s));
check('奖励行输出「+N」', !!gNum, rowTx.map(t => t.s).join('|') || 'none');
check('奖励行零汉字（不含「首通奖励」等文案）',
  rowTx.length > 0 && rowTx.every(t => !/[\u4e00-\u9fa5]/.test(t.s)),
  rowTx.map(t => t.s).join('|'));
check('奖励行只有一段文本（没有冗余说明）', rowTx.length === 1, String(rowTx.length));
check('奖励行数字取值 = result.gain', !!gNum && Number(gNum.s.slice(1)) === 5,
  gNum && gNum.s);
/* 巧币图标画在数字左侧：源码里 drawIcon('coin', rx0 + coinS/2, ry, …) */
check('数字左侧画了 coin 图标',
  /drawIcon\('coin', rx0 \+ coinS \/ 2, ry/.test(coreTxt));

/* 走字：resT 刚过 rewardAnimAt 时数字 < 终值 */
const fMid = showResult(3, { stars: 3, time: 63.4, steps: 9, first: true, gain: 5, adUsed: false },
  W.rewardAnimAt + 40);
const midNum = fMid.texts.filter(t => Math.abs(t.y - W.rewardY) < 26 && /^\+\d+$/.test(t.s))[0];
check('数字从 0 走字到终值（动效）',
  !!midNum && Number(midNum.s.slice(1)) < 5, midNum && midNum.s);

/* 音效：resT 越过 rewardAnimAt 时播一次 sfx_coin，且只播一次 */
sfxLog.length = 0;
showResult(3, { stars: 3, time: 63.4, steps: 9, first: true, gain: 5, adUsed: false }, 0);
for (let i = 0; i < 40; i++) step(16);        // 推进 ~640ms，越过 260ms
const coinHits = sfxLog.filter(n => n === 'sfx_coin');
check('巧币进账播 sfx_coin', coinHits.length === 1, coinHits.length + ' 次 / ' + sfxLog.join(','));
for (let i = 0; i < 60; i++) step(16);
check('sfx_coin 只播一次（不循环）', sfxLog.filter(n => n === 'sfx_coin').length === 1,
  sfxLog.filter(n => n === 'sfx_coin').length + ' 次');
check('配置里登记了 sfx_coin 文件', CFG.AUDIO.files && CFG.AUDIO.files.sfx_coin === 'sfx_coin.wav',
  CFG.AUDIO.files && CFG.AUDIO.files.sfx_coin);
check('音效增益单独可调（不蹭别的音）',
  CFG.AUDIO.sfxGain && typeof CFG.AUDIO.sfxGain.sfx_coin === 'number',
  CFG.AUDIO.sfxGain && String(CFG.AUDIO.sfxGain.sfx_coin));

/* 没进账（重复通关）→ 灰色 +0，不播音效 */
sfxLog.length = 0;
S.save.starOf = { 4: 3 };
f = showResult(3, { stars: 3, time: 63.4, steps: 9, first: false, gain: 0, adUsed: false }, 0);
for (let i = 0; i < 40; i++) step(16);
check('无进账时仍显示「+0」（信息不丢）', f.tx.some(t => t === '+0'),
  f.tx.filter(t => /^\+\d+$/.test(t)).join('|') || 'none');
check('无进账不播巧币音效', sfxLog.filter(n => n === 'sfx_coin').length === 0,
  sfxLog.join(',') || '无声');

/* 看视频翻倍 → 数字变成翻倍总额 + ×N 角标 */
const mul = CFG.ECON.coinWinAdMul;
f = showResult(3, { stars: 3, time: 63.4, steps: 9, first: true, gain: 5, adUsed: true });
check('翻倍后数字 = gain × ' + mul, f.tx.some(t => t === '+' + (5 * mul)),
  f.tx.filter(t => /^\+\d+$/.test(t)).join('|') || 'none');
check('翻倍后挂「×' + mul + '」角标（仍是图标不是汉字）',
  f.tx.some(t => t === '×' + mul), f.tx.filter(t => /^×/.test(t)).join('|') || 'none');

/* ================= 4. 通关特效：顶部散落、落完即消失（要求④） ================= */
section('4. 彩带 / 花瓣 / 蝴蝶从顶部散落，落完即消失');
check('持续花流已下线（FLOWER.stream = null）', CFG.FLOWER.stream == null,
  String(CFG.FLOWER.stream));
check('_debug.flowerStream 已移除', typeof D.flowerStream === 'undefined');
S.save.starOf = {};
D.setupLevel(0);
S.page = 'play'; S.running = true; S.win = null; S.tut = null;
S.elapsed = 30; S.steps = 5;
D.win();
step(16);
const fx = S.winFx, ps = S.petalScene;
check('彩带场景已生成', !!fx && fx.parts.length > 100, fx ? fx.parts.length + ' 片' : 'null');
check('彩带起点全在屏幕上方（y < 0）', !!fx && fx.parts.every(p => p.y < 0),
  fx && ('max y = ' + Math.max.apply(null, fx.parts.map(p => p.y)).toFixed(0)));
check('花瓣场景已生成', !!ps && ps.petals.length > 10, ps ? ps.petals.length + ' 瓣' : 'null');
check('花瓣起点全在屏幕上方', !!ps && ps.petals.every(p => p.y0 < 0),
  ps && ('max y0 = ' + Math.max.apply(null, ps.petals.map(p => p.y0)).toFixed(0)));
check('蝴蝶起点全在屏幕上方', !!ps && ps.butterflies.every(b => b.y0 < 0),
  ps && ('max y0 = ' + Math.max.apply(null, ps.butterflies.map(b => b.y0)).toFixed(0)));
check('起点没有一个是「图案中心炸开」（无 cx/cy 圆周分布）',
  !!ps && ps.petals.every(p => {
    const dx = p.x0 - ps.cx;
    return Math.abs(dx) > 4 || p.y0 < 0;
  }), ps && 'cx=' + ps.cx);
check('整场寿命有上限（彩带 ' + CFG.WIN_FX.life + 'ms / 花瓣 ' + CFG.WIN_FX.petalTotal + 'ms）',
  CFG.WIN_FX.life > 0 && CFG.WIN_FX.life < 8000 &&
  CFG.WIN_FX.petalTotal > 0 && CFG.WIN_FX.petalTotal < 8000);
/* 落完即消失：跑过寿命后场景对象被置空，不再补发。
 * 说明：花瓣/蝴蝶的时钟仍是老字段 state.flower（现在只当 {t:0} 计时器用，
 * 花流绘制本体已删），到点由主循环置 null，绘制入口也 gate 在它上面。 */
for (let k = 0; k < 30; k++) step(16);
S.resT = CFG.WIN_FX.petalTotal + 500;
S.winFx.t = CFG.WIN_FX.life + 500;
S.flower.t = CFG.WIN_FX.petalTotal + 500;
for (let k = 0; k < 10; k++) step(16);
check('超过寿命后彩带场景被清空（不循环）', !S.winFx, S.winFx ? 'still there' : 'null');
check('超过寿命后花瓣场景被清空（不循环）', !S.petalScene, S.petalScene ? 'still there' : 'null');
check('花瓣时钟同步清空（不会一直挂着）', !S.flower, S.flower ? 't=' + S.flower.t : 'null');
/* 图案不再发光：rgba(255,190,72,…) 是全项目唯一的发光色，已无引用 */
check('图案金色光带代码已删（无 rgba(255,190,72）',
  !/rgba\(255,\s*190,\s*72/.test(coreTxt));
const glow = rec.ops.filter(o => o.k === 'stroke' && /rgba\(255, ?190, ?72/.test(String(o.color)));
check('当前帧没有任何发光描边', glow.length === 0, glow.length + ' 条');

/* ================= 5. 连胜条：礼物箱换巧币 + 两端内移（要求⑤） ================= */
section('5. 连胜条末端换成巧币图标，两端往里收');
check('礼物箱绘制函数已删除', !/function drawChest/.test(coreTxt));
check('连胜条末端改画 coin 图标', /drawIcon\('coin', W\.streakX1/.test(coreTxt));
const dL = W.streakX0 - CARD_L, dR = CARD_R - W.streakX1;
check('奖杯离卡左边缘 ' + dL.toFixed(0) + 'px（原来 31，太贴边）', dL >= 44, dL.toFixed(0) + 'px');
check('巧币离卡右边缘 ' + dR.toFixed(0) + 'px（原来 31，太贴边）', dR >= 36, dR.toFixed(0) + 'px');
check('两端留白都不到 70px（还在条内，不是缩成一团）', dL <= 70 && dR <= 70,
  `${dL.toFixed(0)} / ${dR.toFixed(0)}`);
/* 槽本身从 154~588 挪到 168~596：左端跟着奖杯右移，右端留给巧币 */
check('进度槽两端同步内移', /var x0 = 168, x1 = 596/.test(coreTxt));

/* ================= 6. 三端一致 ================= */
section('6. 三端模块一致');
function md5(p) {
  return require('crypto').createHash('md5')
    .update(Buffer.from(require('./lib/pack.js').strip(fs.readFileSync(p, 'utf8'))))
    .digest('hex');
}
for (const m of ['config', 'core', 'geom', 'judge', 'levels']) {
  const a = md5(path.join(ROOT, 'js', m + '.js'));
  const b = md5(path.join(ROOT, 'preview/js', m + '.js'));
  const c = md5(path.join(ROOT, 'miniprogram/js', m + '.js'));
  check(m + '.js 三端一致', a === b && b === c, a);
}
/* 音效文件两处都要在（sfx 路由是手工改的两端 game.js） */
for (const p of ['preview/assets/audio/sfx_coin.wav', 'miniprogram/assets/audio/sfx_coin.wav']) {
  const ok = fs.existsSync(path.join(ROOT, p));
  check(p + ' 存在', ok, ok ? fs.statSync(path.join(ROOT, p)).size + ' B' : 'missing');
}
for (const p of ['preview/js/game.js', 'miniprogram/game.js']) {
  const t = fs.readFileSync(path.join(ROOT, p), 'utf8');
  check(p + ' 把 sfx_coin 走素材播放', /sfx_coin/.test(t));
}

console.log(fail === 0 ? '\nv0.92 验收全部通过' : `\n!! ${fail} 项未通过`);
process.exit(fail === 0 ? 0 : 1);
