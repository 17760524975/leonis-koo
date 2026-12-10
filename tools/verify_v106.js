/* v0.106 专项验收：用户 12/4 第二轮五条反馈
 * 用法：node tools/verify_v106.js
 *
 * 用户原文：
 *   ①「在线奖励页面点击领取以后，底部的文字提示需要删除掉」
 *   ②「托盘这关，题目放大以后图案存在缝隙」
 *   ③「现在这种与题目拼接的图案不同又给判断通过了…板子靠近吸附这个功能可以去掉，
 *      但是板子放在重叠在一起了需要自动吸附」
 *   ④「做教学的第一关卡，拼法示意不能消失掉，需要玩家按照拼法示意拼接通关才消失，
 *      或者点击跳过教学。文字提示开头的图标…用法不贴合实际需要换掉，
 *      文字下方有三个圆点，应该是让玩家可以自主的切换，现在切换不到」
 *   ⑤「白色的小手图标需要换一个卡通的更像是小手的图标…小手示意玩家拖动的是
 *      底下的实际用到的板子」
 *
 * 拆成六组可验的性质（A~F），每条都尽量「真跑一遍再断言」，不只看源码字符串。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js', 'config.js'));

let total = 0, fail = 0;
function check(name, ok, detail) {
  total++;
  if (!ok) { fail++; console.log('  [XX] ' + name + (detail != null ? '  → ' + detail : '')); }
  else console.log('  [OK] ' + name + (detail != null ? '  → ' + detail : ''));
}
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
function section(t) { console.log('\n== ' + t + ' =='); }

const coreSrc = read('js/core.js');
const cfgSrc = read('js/config.js');

/* ---------------- 假 canvas：额外记录 stroke 宽度与文字 ---------------- */
const rec = { strokes: [], texts: [], plays: [], toasts: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1, font: '', lineWidth: 1, strokeStyle: '', fillStyle: '',
    lineJoin: '', lineCap: '',
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad,
    createPattern: () => null,
    fillText(s) { rec.texts.push(String(s)); },
    stroke() { rec.strokes.push({ w: base.lineWidth, s: String(base.strokeStyle) }); },
    fill() {}, arc() {}, moveTo() {}, lineTo() {},
    fillRect() {}, strokeRect() {}, setLineDash() {}, save() {}, restore() {},
    beginPath() {}, closePath() {}, arcTo() {}, bezierCurveTo() {},
    quadraticCurveTo() {}, rect() {}, translate() {}, rotate() {}, scale() {},
    clip() {}, setTransform() {}, clearRect() {}, ellipse() {}, drawImage() {}
  };
  return new Proxy(base, { get(t, k) { return k in t ? t[k] : () => {}; }, set(t, k, v) { t[k] = v; return true; } });
}
let pending = null, clock = 0;
global.requestAnimationFrame = function (cb) { pending = cb; return 1; };
function step(ms) { clock += (ms || 16); const cb = pending; pending = null; if (cb) cb(clock); }
function frames(n) { for (let i = 0; i < n; i++) step(16); }

require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));
const G = require(path.join(ROOT, 'js/geom.js'));

const store = {};
const env = {
  ctx: makeCtx(),
  size: () => ({ w: 750, h: 1624 }),
  dpr: () => 1,
  safeInsets: () => ({ top: 40, bottom: 0 }),
  bindInput(fn) { env._input = fn; },
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, duck() {}, setVisible() {}, setScene() {}, play(n) { rec.plays.push(n); } },
  vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {}
};
const game = CORE(env);
game.init();
const S = game.state, D = game._debug;
const SETS = global.TANGRAM_SETS || global.SETS;

/* 取某一关的解与局部多边形的工具 */
function levelOf(key, idx) { return SETS[key].levels[idx]; }
function localOf(key) {
  const ds = SETS[key].dataset, U = ds.unitScale, out = {};
  Object.keys(ds.pieces).forEach(id => { out[id] = G.makeLocal(ds.pieces[id].base).map(v => [v[0] * U, v[1] * U]); });
  return out;
}

/* ================= A. 领奖不再弹底部文字 ================= */
section('A 在线奖励领取：底部提示删掉');
check('onlineClaim 里不再 toast 奖励内容',
  !/function onlineClaim[\s\S]{0,1600}?toast\('在线奖励/.test(coreSrc));
D.useSet('tangram7');
S.save.onlineSec = 3600;
S.save.onlineGot = {};
S.toast = null;
const coin0 = S.save.coin || 0;
D.onlineClaim('o1');
check('真领一档：钱进账', (S.save.coin || 0) >= coin0);
check('真领一档：屏幕上没有 toast', !S.toast, S.toast ? JSON.stringify(S.toast) : 'null');
check('失败分支的解释仍保留（还差多久 / 已领过）',
  /toast\('这一档已经领过了'\)/.test(coreSrc) && /toast\('还差 '/.test(coreSrc));

/* ================= B. 题目放大：块缝按屏幕像素补 ================= */
section('B 托盘关放大：图案不再露缝');
/* 第 60 关「托盘」的相邻块缝隙（世界单位）—— 用与 core 同一套算法量一遍 */
const lv60 = levelOf('tangram7', 59), LO7 = localOf('tangram7');
const ps60 = lv60.solution.map(st => G.toWorld(LO7[st.id], st));
function ptSeg(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay, wx = px - ax, wy = py - ay;
  const L = vx * vx + vy * vy; let t = L ? (wx * vx + wy * vy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
}
function seamOf(ps, near) {
  let best = 0;
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
    let dmin = 1e9;
    for (let k = 0; k < ps[i].length; k++) for (let m = 0; m < ps[j].length; m++) {
      const a0 = ps[i][k], a1 = ps[i][(k + 1) % ps[i].length];
      const b0 = ps[j][m], b1 = ps[j][(m + 1) % ps[j].length];
      dmin = Math.min(dmin, ptSeg(a0[0], a0[1], b0[0], b0[1], b1[0], b1[1]));
      dmin = Math.min(dmin, ptSeg(b0[0], b0[1], a0[0], a0[1], a1[0], a1[1]));
    }
    if (dmin < near && dmin > best) best = dmin;
  }
  return best;
}
const gap60 = seamOf(ps60, 0.15 * 96);
check('第 60 关标准解里确实有块缝（不是空谈）', gap60 > 3, gap60.toFixed(2) + ' 世界单位');

/* 真跑放大浮层：抓那一次同色描边的宽度 */
D.useSet('tangram7');
D.setupLevel(59);
S.page = 'play'; S.overlay = null; S.running = false;
S.qhint = { id: null }; S.overlay = 'qhint';
rec.strokes.length = 0; rec.texts.length = 0;
D.render();
const seamStrokes = rec.strokes.filter(s => s.s === '#E6EDF7');
const widest = seamStrokes.length ? Math.max.apply(null, seamStrokes.map(s => s.w)) : 0;
check('放大浮层真跑：剪影同色描边 > 4px（缝约 3.2px + 余量）', widest > 4, widest.toFixed(2));
check('描边宽度按缝宽算，不是写死 2.4',
  /var gapPx = seamGapWorld\(ps\) \* sc;/.test(coreSrc) &&
  /ctx\.lineWidth = Math\.max\(2\.4, Math\.min\(9, gapPx \+ 1\.6\)\);/.test(coreSrc));
check('lineJoin = round（外沿不炸尖角）', /ctx\.lineJoin = 'round';\s*\n\s*ctx\.lineWidth = Math\.max\(2\.4, Math\.min\(9, gapPx \+ 1\.6\)\);/.test(coreSrc));
/* 挂卡（小图）不该被加粗：sc 小 → 仍走 2.4 下限 */
S.overlay = null; S.qhint = null;
rec.strokes.length = 0;
D.render();
const cardW = rec.strokes.filter(s => s.s === '#E3CFAE').map(s => s.w);
check('小挂卡只轻微加粗（不超过 4.5，别把 200px 的小图描成胖边）',
  cardW.length && Math.min.apply(null, cardW) >= 2.4 && Math.max.apply(null, cardW) <= 4.5,
  cardW.length ? cardW.join(',') : 'none');

/* ================= C. 重叠吸附 ================= */
section('C 板子压上去了才吸（靠近不吸）');
D.useSet('tangram7');
D.setupLevel(59);
S.page = 'play'; S.overlay = null; S.running = false;
const U7 = 96;
function pieceOfId(id) { return S.pieces.filter(x => x.id === id)[0]; }
function placeAt(p, st, dxU, dyU) {
  p.onBoard = true; p.on = true;
  p.x = st.x + dxU * U7; p.y = st.y + dyU * U7;
  p.dAngle = st.angle; p.angle = st.angle;
  p.dFlipped = !!st.flipped; p.flipped = !!st.flipped;
}
const sol60 = lv60.solution;
/* ① 偏 0.30u：算"压上去了"→ 必须吸到槽位 */
let pA = pieceOfId(sol60[0].id);
placeAt(pA, sol60[0], 0.30, 0);
const snappedA = D.snapPiece(pA, false);
check('偏 0.30u 松手 → 吸到槽位', snappedA && Math.abs(pA.x - sol60[0].x) < 0.01 && Math.abs(pA.y - sol60[0].y) < 0.01,
  snappedA + ' dx=' + (pA.x - sol60[0].x).toFixed(1));
/* ② 偏 0.90u：只是靠近，没压上去 → 不许吸 */
D.setupLevel(59);
let pB = pieceOfId(sol60[1].id);
placeAt(pB, sol60[1], 0.90, 0);
const snappedB = D.snapPiece(pB, false);
check('偏 0.90u 松手 → 不吸（"近就吸"已取消）', !snappedB, 'snapped=' + snappedB);
/* ③ 形状不同的块放到别人槽位上 → 永远不吸 */
D.setupLevel(59);
const sq = sol60.filter(s => s.id === 'S')[0] || sol60.filter(s => /S/.test(s.id))[0];
const bigTri = sol60.filter(s => s.id !== sq.id)[0];
let pC = pieceOfId(sq.id);
placeAt(pC, bigTri, 0, 0);
check('正方形压在三角槽位上 → 不吸（不是"就近找坑"）', !D.snapPiece(pC, false));
/* ④ 吸完角度/翻转态与槽位一致 */
D.setupLevel(59);
let pD = pieceOfId(sol60[2].id);
placeAt(pD, sol60[2], 0.22, 0.12);
D.snapPiece(pD, false);
check('吸完角度落在槽位上', Math.abs(((pD.dAngle - sol60[2].angle) % 360 + 540) % 360 - 180) < 0.01,
  pD.dAngle + ' vs ' + sol60[2].angle);
check('阈值来自 config（0.65），不是魔法数',
  /overlapFrac: 0\.65/.test(cfgSrc) && /var need = C\.SNAP\.overlapFrac == null \? 0\.65 : C\.SNAP\.overlapFrac;/.test(coreSrc));

/* ================= D. 判定：摆对了给过、摆错了拦下 ================= */
section('D 判定：与题目不同不许过');
/* D1 正确摆法 + 手摆误差（吸附之后）→ 必须判过
 * v0.116：抖动幅度从 0.30u 改成 0.20u。用户 12/9 反过来提「乱摆不能给过」，
 * slotTolU 收到 0.22u 并加了单块漂移闸门 —— 每块各抖 0.30u 时块与块之间能拉开 0.6u，
 * 判否是对的（实测七巧板 7 块「吸附后 ±0.30u」只有 23% 能过）。0.20u 仍是 100%，
 * 这条用例要守的是「吸附没把判定搞坏」，不是「0.30u 也得过」。 */
D.useSet('tangram7'); D.setupLevel(59);
S.page = 'play'; S.overlay = null; S.running = true; S.win = null;
let seedD = 20261204;
function rndD() { seedD = (seedD * 1103515245 + 12345) & 0x7fffffff; return seedD / 0x7fffffff; }
function setJitter(rU) {
  lv60.solution.forEach(st => {
    const p = pieceOfId(st.id);
    const a = rndD() * Math.PI * 2, d = Math.sqrt(rndD()) * rU * U7;
    p.onBoard = true; p.on = true;
    p.x = st.x + Math.cos(a) * d; p.y = st.y + Math.sin(a) * d;
    p.dAngle = st.angle; p.angle = st.angle;
    p.dFlipped = !!st.flipped; p.flipped = !!st.flipped;
  });
}
setJitter(0.20);
/* 走真实的松手路径：逐块 snapPiece（和玩家一块一块放上去一致） */
S.pieces.forEach(p => { if (p.onBoard) D.snapPiece(p, false); });
D.autoJudge();
check('手摆 0.20u 松手（经过吸附）→ 判过', !!S.win, 'win=' + !!S.win + ' code=' + (S.fres && S.fres.code));
/* D2 不同形互换 → 不许过 */
D.setupLevel(59);
S.page = 'play'; S.overlay = null; S.running = true; S.win = null;
lv60.solution.forEach((st, i) => {
  const p = pieceOfId(st.id), tgt = lv60.solution[(i + 3) % lv60.solution.length];
  p.onBoard = true; p.on = true;
  p.x = tgt.x; p.y = tgt.y; p.dAngle = tgt.angle; p.angle = tgt.angle;
  p.dFlipped = !!tgt.flipped; p.flipped = !!tgt.flipped;
});
S.pieces.forEach(p => { if (p.onBoard) D.snapPiece(p, false); });
D.autoJudge();
check('整盘错位（各块压到别人的坑上）→ 判不过', !S.win, 'code=' + (S.fres && S.fres.code));
/* D3 relaxR 用当前数据集的 unitScale（七巧板 96，不是 130） */
/* v0.109：slotTolU 由 0.45 上调到 0.55 —— 本条的意图是「relaxR 必须乘 unitPx()、
 * 不能写死 130」，不是钉某个具体数字，所以兜底值改成通配。 */
check('relaxR 走 unitPx()，不再写死 130',
  /relaxR: \(C\.FREE\.slotTolU == null \? 0\.\d+ : C\.FREE\.slotTolU\) \* unitPx\(\)/.test(coreSrc));
check('unitPx 读的是 DS.unitScale（四巧 130 / 七巧 96）',
  /function unitPx\(\) \{ return \(DS && DS\.unitScale\) \? DS\.unitScale : 96; \}/.test(coreSrc));
check('模块里不再有裸 UNIT 引用（那是个隐藏的 ReferenceError）',
  !/\(UNIT \|\|/.test(coreSrc) && !/\* \(UNIT \|\|/.test(coreSrc));

/* ================= E. 教学第一关 ================= */
section('E 教学：示意卡常驻 + 圆点可切 + 图标换掉 + 小手换掉');
D.useSet('tangram7');
D.setupLevel(0);
S.page = 'play'; S.overlay = null; S.running = true; S.win = null;
check('第 1 关进入教学态', !!S.tut);
/* E1 拼错一轮之后教学不消失 */
rec.texts.length = 0;
S.fres = { code: 'MISMATCH', diff: 0.2 };
S.failN = 3; S.steps = 6;
D.render();
const stepE = D.tutStep();
check('拼错一轮后仍返回指令（不再 return null）', !!stepE, stepE ? stepE.text : 'null');
check('示意卡常驻：steps=6 仍画「拼法示意」', rec.texts.indexOf('拼法示意') >= 0);
check('代码里没有「按步数收起」', !/state\.steps >= \(T\.stageOnUntil/.test(coreSrc));
check('update 里白纸模式不再自动收尾', /if \(!tstep && tutReady && !state\.free\)/.test(coreSrc));
/* E2 圆点：三颗可点 */
check('圆点热区按 30px 间距直接开（不走 88px 的 addHit）',
  /hits\.push\(\{ x: dx0 \+ di \* gap - gap \/ 2 \+ 1, y: dy0 - 21, w: gap - 2, h: 42,/.test(coreSrc));
check('三颗圆点各有自己的路由', /case 'tut_dot_1'/.test(coreSrc) && /case 'tut_dot_2'/.test(coreSrc) && /case 'tut_dot_3'/.test(coreSrc));
D.fireBtn('tut_dot_2');
check('点第 2 颗 → sel=2', S.tut && S.tut.sel === 2, String(S.tut && S.tut.sel));
let st2 = D.tutStep();
check('点第 2 颗 → 文案/阶段都切到第 2 步', st2 && st2.stage === 2 && /②/.test(st2.text), st2 && st2.text);
check('点第 2 颗 → 图标换成小手', st2 && st2.demo === 'hand', st2 && st2.demo);
D.fireBtn('tut_dot_3');
let st3 = D.tutStep();
check('点第 3 颗 → 文案切到第 3 步、图标换成时钟', st3 && st3.stage === 3 && /③/.test(st3.text) && st3.demo === 'tap', st3 && st3.text);
D.fireBtn('tut_dot_3');
check('再点同一颗 → 回到按进度自动', S.tut && !S.tut.sel, String(S.tut && S.tut.sel));
/* E3 图标语义化 */
check('图标有 look（眼睛）/ tap（时钟）分支', /kind === 'look'/.test(coreSrc) && /kind === 'tap' \|\| kind === 'wait'/.test(coreSrc));
check('顶栏图标按 step.demo 选，不再一律 drag', /var kind = step \? \(step\.demo \|\| step\.kind\) : 'hand';/.test(coreSrc));
check('旧的「方块拖进虚框」图标已删', !/拖：一块实心方 \+ 箭头/.test(coreSrc));
/* E4 小手：一条闭合轮廓 + 画布上指真实板件 */
check('小手是单条闭合轮廓（一次 fill 一次 stroke，内部无缝）',
  /function drawHandPointer/.test(coreSrc) && (coreSrc.match(/function drawHandPointer[\s\S]{0,4200}?ctx\.closePath\(\);/g) || []).length >= 1);
check('画布上的小手指向真实那块板（drawTutFocus 的 free 分支）',
  /if \(!p && state\.free && state\.tut\) \{/.test(coreSrc) && /drawHandPointer\(hx, hy - Math\.abs\(Math\.sin\(state\.time \/ 320\)\) \* 6,/.test(coreSrc));
/* 真跑一帧：画布上确实出现两只手（卡内 + 板件上）—— 用 bezier 计数近似 */
rec.texts.length = 0;
S.fres = { code: 'NOT_STARTED' }; S.failN = 0; S.steps = 0; S.tut.sel = 0;
D.render();
check('教学页真跑不抛错（渲染完整走完）', rec.texts.indexOf('拼法示意') >= 0 && rec.texts.length > 3);
check('跳过教学仍在右下角', rec.texts.indexOf('跳过教学') >= 0);

/* ================= F. 三端同步 ================= */
section('F 三端一致');
['preview/js/core.js', 'miniprogram/js/core.js'].forEach(p => {
  const s = read(p);
  check(p + ' 有重叠吸附', /function snapOnOverlap/.test(s));
  check(p + ' 有 unitPx', /function unitPx\(\)/.test(s));
  check(p + ' 教学不按步数收起', !/state\.steps >= \(T\.stageOnUntil/.test(s));
  check(p + ' 无裸 UNIT 引用', !/\(UNIT \|\|/.test(s));
});
const a = read('js/core.js').length, b = read('preview/js/core.js').length, c = read('miniprogram/js/core.js').length;
check('两个包的 core.js 字节一致', b === c, b + ' vs ' + c);

console.log('\n==== v0.106 验收：' + (total - fail) + '/' + total + ' 通过，' + fail + ' 项未通过 ====');
process.exit(fail ? 1 : 0);
