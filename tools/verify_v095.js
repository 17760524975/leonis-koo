/* v0.95 专项验收：拼错一律不扣时 / 提示条上移 / 去掉「拼错不用减3秒」
 * 用法：node tools/verify_v095.js
 *
 * 用户 12 月 3 日原文（一张对局截图，红框圈住那条提示）：
 *   「提示挪到上面去，拼错不用减3秒的提示去掉。
 *     我就是要程序在玩家拼错的情况下都不用减3秒。」
 *
 * 三句话拆成三层，验收也分三层：
 *   ① 行为 —— 拼错**任何时候**都不扣时。不是「只差最后一步才免」（v0.93 口径），
 *      而是从配置层就没有惩罚（FREE.failPenaltySec = 0）。判别必须用「早中期就拼错」
 *      这个最坏场景，不能拿「最后一步」当样本 —— 那个 v0.93 本来就免扣，会假绿。
 *   ② 文案 —— 提示条右侧那条小尾巴（「拼错不用减3秒」）撤掉，只剩主条。
 *   ③ 位置 —— 提示条从棋盘下沿（890）提到盘面上部（LAY.MSG.y = 520）。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

/* ---------- 记录型 ctx（要抓 fillText 的 y，验提示条真的画在新位置） ---------- */
const rec = { texts: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1,
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y, font: base.font }); },
    fill() {}, stroke() {}, arc() {}, moveTo() {}, lineTo() {},
    fillRect() {}, strokeRect() {}, setLineDash() {}, save() {}, restore() {},
    beginPath() {}, closePath() {}, arcTo() {}, bezierCurveTo() {},
    quadraticCurveTo() {}, rect() {}, translate() {}, rotate() {}, scale() {},
    clip() {}, setTransform() {}, clearRect() {}, ellipse() {}, drawImage() {}
  };
  return new Proxy(base, {
    get(t, k) { return k in t ? t[k] : () => {}; },
    set(t, k, v) { t[k] = v; return true; }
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

let fail = 0, total = 0;
function check(label, ok, detail) {
  total++;
  if (!ok) fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const store = {};
const env = {
  ctx: makeCtx(),
  tutorial: false,
  size: () => ({ w: 375, h: 812 }),
  dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { env._in = fn; },
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, duck() {}, setVisible() {}, setScene() {}, play() {} },
  vibrate() {}, images: {},
  share() {}, onHide() {}, onShow() {}
};

const game = CORE(env);
game.init();
const S = game.state, D = game._debug, LAY = CFG.LAYOUT, FREE = CFG.FREE;
const DW = CFG.DESIGN.w;
for (let i = 0; i < 3; i++) step(16);

const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
const cfgSrc = fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8');
const SETS = global.TANGRAM_SETS || global.SETS;

/* ---------- 摆盘工具 ---------- */
function solOf(lvIdx) {
  /* 把第 lvIdx 关的 solution 摆到板上（返回 solution 便于二次改） */
  D.setupLevel(lvIdx);
  S.page = 'play'; S.overlay = null; S.fade = 1;
  const lv = D.LEVELS[lvIdx];
  lv.solution.forEach(st => {
    const p = S.pieces.filter(x => x.id === st.id)[0];
    if (!p) return;
    p.onBoard = true;
    p.x = st.x; p.y = st.y;
    p.angle = st.angle; p.flipped = !!st.flipped;
    p.dAngle = st.angle; p.dFlipped = !!st.flipped;
    p.rot = 0; p.flip = 0;
  });
  S.lastJudgeAt = 0; S.lastReport = null; S.msg = ''; S.msgTag = ''; S.msgT = 0;
  S.dirty = true;
  return lv.solution.map(st => ({ id: st.id, x: st.x, y: st.y, angle: st.angle, flipped: !!st.flipped }));
}
function piece(id) { return S.pieces.filter(p => p.id === id)[0]; }
function judge() { S.autoT = 0; D.autoJudge(); }

/* ================= 0. 版本与配置 ================= */
section('0. 版本 / 配置口径');
check('版本号 ≥ v0.95', /^v0\.(9[5-9]|[1-9]\d+)$/.test(CFG.version), CFG.version);
['preview', 'miniprogram'].forEach(p => {
  const t = fs.readFileSync(path.join(ROOT, p, 'js', 'config.js'), 'utf8');
  check(p + '/js/config.js 版本 ≥ v0.95', /version: *'v0\.(9[5-9]|[1-9]\d+)'/.test(t));
});
check('FREE.failPenaltySec = 0（惩罚在配置层就没有）', FREE.failPenaltySec === 0, String(FREE.failPenaltySec));
check('FREE.lastStepTag 已置空', FREE.lastStepTag === '', JSON.stringify(FREE.lastStepTag));
check('FREE.lastStepTip 保留（主条仍要鼓励）', FREE.lastStepTip === '加油，只差最后一步啦', FREE.lastStepTip);
check('配置注释写明「拼错一律不扣时」', /拼错\*\*?一律不扣时|拼错一律不扣时/.test(cfgSrc));
check('core 里扣时不再带 homeRun 例外',
  /var pen = hard \? \(C\.FREE\.failPenaltySec \|\| 0\) : 0;/.test(coreSrc) && !/pen = .*homeRun/.test(coreSrc));

/* ================= A. 拼错一律不扣时 ================= */
section('A. 拼错一律不扣时（含早中期，不是「最后一步」特例）');

/* A1 —— 只是摆错位置（PIECE_FAR / MISMATCH 一族）：四巧板第 3 关，
 * 把一块挪到盘面左上角的老远，其余全对。这是最典型的「拼错了」。 */
{
  const sol = solOf(2);
  const moved = sol[0];
  const p = piece(moved.id);
  p.x = 150; p.y = 300;                    // 盘面左上，离它的家很远
  const t0 = S.timeLeft, h0 = S.hearts;
  S.lastJudgeAt = 0; S.lastReport = null;
  judge();
  check('摆错一块（早中期，从没进过最后一步）仍不扣时',
    Math.abs(S.timeLeft - t0) < 1e-9, `${t0.toFixed(3)} → ${S.timeLeft.toFixed(3)}`);
  check('心数也不掉', S.hearts === h0, `${h0} → ${S.hearts}`);
  check('提示里不带「-3s」', !/-\d+s/.test(S.msg), `msg="${S.msg}"`);
  check('提示右侧不再挂小条', S.msgTag === '', `tag="${S.msgTag}"`);
  check('确实是判错（不然这条断言没意义）', !S.win && S.msg.length > 0, `msg="${S.msg}"`);
}

/* A2 —— 方向错（PIECE_SPIN）：转 90° 摆在自己家里，最容易「看起来对」。 */
{
  const sol = solOf(2);
  const st = sol[1];
  const p = piece(st.id);
  p.dAngle = (st.angle + 90) % 360; p.angle = p.dAngle;
  const t0 = S.timeLeft;
  S.lastJudgeAt = 0; S.lastReport = null;
  judge();
  check('方向摆错（转 90°）也不扣时', Math.abs(S.timeLeft - t0) < 1e-9,
    `${t0.toFixed(3)} → ${S.timeLeft.toFixed(3)}`);
  check('方向错的提示不带「-3s」', !/-\d+s/.test(S.msg), `msg="${S.msg}"`);
}

/* A3 —— 连判三次都不扣：扣时如果只是「第一次不扣」，这条会红。
 * 三次都**全部上板**（一块都不留在散放区）—— 留在散放区会被 v0.66.1 的静默规则
 * 提前短路，那条路径本来就不扣时，拿它当样本等于没测到扣时分支。 */
{
  const sol = solOf(5);
  const ids = sol.map(s => s.id);
  /* 三种都用「搬到盘面另一头」的位置错：位移必须够大（>1u），
   * 否则会落进 isLastStep 的第二种形态（整幅差异 ≤ 10%），那句「只差最后一步啦」
   * 正好是 v0.93 的免扣口径 —— 拿它当样本测不出「普通拼错也不扣」。 */
  const wrongs = [
    function () { const p = piece(ids[0]); p.x = 150; p.y = 320; },
    function () { const p = piece(ids[1]); p.x = 600; p.y = 330; },
    function () { const p = piece(ids[2]); p.x = 180; p.y = 860; }
  ];
  let okAll = true, seenMsgs = [], allStuck = true;
  for (let k = 0; k < wrongs.length; k++) {
    solOf(5);                                // 每次复位，保证起始是「全对」
    wrongs[k]();
    S.lastJudgeAt = 0; S.lastReport = null;
    const t0 = S.timeLeft;
    judge();
    if (Math.abs(S.timeLeft - t0) > 1e-9) okAll = false;
    if (S.msg === FREE.lastStepTip) allStuck = false;   // 别混进「只差一步」的免扣
    seenMsgs.push(S.msg);
  }
  check('连续三次全上板的错法，一次都不扣', okAll, seenMsgs.filter(Boolean).join(' | '));
  check('三次都不是「只差最后一步」那种（扣时分支真的走到了）', allStuck);
}

/* A4 —— 极端：把四块全摆在错误位置（整幅错得离谱）。 */
{
  const sol = solOf(5);
  sol.forEach((st, i) => {
    const p = piece(st.id);
    p.onBoard = true;
    p.x = 120 + i * 150; p.y = 330;
    p.dAngle = st.angle; p.angle = st.angle;
  });
  const t0 = S.timeLeft;
  S.lastJudgeAt = 0; S.lastReport = null;
  judge();
  check('整盘拼错也不扣时', Math.abs(S.timeLeft - t0) < 1e-9,
    `${t0.toFixed(3)} → ${S.timeLeft.toFixed(3)}`);
}

/* A5 —— 对照组的历史口径：v0.93 的「最后一步免扣」不能成为**唯一**原因。
 * 把 timeLeft 人为设一个非整值，确认拼错后它连小数位都没动。 */
{
  const sol = solOf(2);
  S.timeLeft = 137.5;
  const p = piece(sol[2].id);
  p.y = 1300;
  S.lastJudgeAt = 0; S.lastReport = null;
  judge();
  check('timeLeft 连小数位都不动（137.5 原样）', S.timeLeft === 137.5, String(S.timeLeft));
}

/* ================= B. 提示条位置 ================= */
section('B. 提示条上移到盘面上部');
const MSG_Y = LAY.MSG && LAY.MSG.y;
const OLD_Y = LAY.BOARD.y + LAY.BOARD.size - 60;   // 890，v0.94 及以前
const QH = FREE.qcard;
const Q_BOT = LAY.BOARD.y + QH.dy + QH.h;         // 题目卡底 476
check('LAYOUT.MSG.y 存在', MSG_Y != null, String(MSG_Y));
check('比旧位置（棋盘下沿 890）高至少 300', MSG_Y != null && MSG_Y <= OLD_Y - 300,
  `${MSG_Y} vs ${OLD_Y}`);
check('在盘面内、且落在盘面上半部', MSG_Y != null && MSG_Y > LAY.BOARD.y &&
  MSG_Y < LAY.BOARD.y + LAY.BOARD.size * 0.5, `${MSG_Y}（盘面 ${LAY.BOARD.y}~${LAY.BOARD.y + LAY.BOARD.size}）`);
check('整条不越盘面上沿，且与顶部那排画框留呼吸', MSG_Y != null && MSG_Y - 27 > LAY.BOARD.y + 60,
  `${MSG_Y - 27} > ${LAY.BOARD.y + 60}`);
/* v0.95：360 与题目卡（246~476）纵向相交 —— 这是有意的（上面被画框占、下面是作品），
 * 靠绘制层把它推到卡右侧。所以这里钉的是「必须相交」，然后在下一条断言里验避让。 */
check('纵向与题目卡相交（因此必须横向避让）', MSG_Y != null && MSG_Y - 27 < Q_BOT,
  `${MSG_Y - 27} < ${Q_BOT}`);
check('与卡片右沿之间留出 36 的净空口径（卡有边框和投影）', /gx < qR \+ 36/.test(coreSrc));

/* 真画一帧：抓 fillText 的 y，确认画的就是这个 y（不是只在配置里写了个数） */
{
  solOf(2);
  const p = piece(D.LEVELS[2].solution[0].id);
  p.x = 150; p.y = 300;
  S.lastJudgeAt = 0; S.lastReport = null;
  judge();
  const msgText = S.msg;
  check('判出了提示（才有得量位置）', !!msgText, `msg="${msgText}"`);
  S.msgT = 5000; S.dirty = true;
  rec.texts.length = 0;
  step(16);
  const hit = rec.texts.filter(t => t.s === msgText);
  check('提示条真的画在 LAYOUT.MSG.y', hit.length > 0 && Math.abs(hit[0].y - MSG_Y) < 0.01,
    hit.length ? `y=${hit[0].y}` : '没画出来');
  check('不再画在旧位置（890）', !hit.some(t => Math.abs(t.y - OLD_Y) < 1),
    hit.map(t => t.y).join(','));
  /* 左沿 = 文字中心 − 半宽；宽 = meas(msg) + 52（meas 桩 = 字数 × 15） */
  const mw = msgText.length * 15 + 52;
  const left = hit[0].x - mw / 2, right = hit[0].x + mw / 2;
  const qR = LAY.BOARD.x + QH.dx + QH.w;
  check('提示条整条让开题目卡（左沿在卡右侧 36 之外）', left >= qR + 36 - 0.5,
    `左沿 ${left.toFixed(1)} ≥ 卡右 ${qR} + 36`);
  check('也没被推到自己出界（右沿 < 纸右 − 24）', right <= DW - 24 + 0.5,
    `右沿 ${right.toFixed(1)} ≤ ${DW - 24}`);
}

/* ================= C. 「拼错不用减3秒」小条撤掉 ================= */
section('C. 去掉右侧小条');
{
  solOf(2);
  /* 造「只差最后一块」—— v0.93 出鼓励语的那个场景 */
  const lv = D.LEVELS[2];
  const leaveId = lv.solution[lv.solution.length - 1].id;
  lv.solution.forEach(st => {
    if (st.id === leaveId) return;
    const p = piece(st.id);
    p.onBoard = true; p.x = st.x; p.y = st.y;
    p.angle = st.angle; p.dAngle = st.angle;
    p.flipped = !!st.flipped; p.dFlipped = !!st.flipped;
  });
  const lp = piece(leaveId);
  lp.onBoard = false; lp.y = 1290;
  S.lastJudgeAt = 0; S.lastReport = null;
  judge();
  /* v0.108：这条鼓励主条整条取消（用户 12/4 第 2 关截图：图纸没拼好就念
   * 「只差最后一步啦」）。本脚本原意是「撤右侧小条、留主条」，
   * 主条现在也没了 —— 断言反过来钉住「静默」，见 verify_v108 的 F 段。 */
  check('只差最后一块时不再出鼓励主条（v0.108 取消）',
    S.msg !== FREE.lastStepTip && /不在这里|还差|积木/.test(S.msg || ''),
    `msg="${S.msg}"`);
  check('但右侧不再挂「拼错不用减3秒」', S.msgTag === '', `tag="${S.msgTag}"`);

  S.msgT = 5000; S.dirty = true;
  rec.texts.length = 0;
  step(16);
  check('画面上不再出现「拼错不用减3秒」这几个字',
    !rec.texts.some(t => /拼错不用减/.test(t.s)),
    rec.texts.filter(t => /拼错|减3/.test(t.s)).map(t => t.s).join(',') || '（无）');
}

/* ================= D. 回归：不扣时不等于不判错 ================= */
section('D. 不扣时 ≠ 不判错');
{
  solOf(2);
  const p = piece(D.LEVELS[2].solution[0].id);
  p.x = 150; p.y = 300;
  S.lastJudgeAt = 0; S.lastReport = null;
  judge();
  check('拼错照样报错、照样出提示', S.msg.length > 0 && !S.win, `msg="${S.msg}"`);

  const sol = solOf(2);
  void sol;
  S.lastJudgeAt = 0; S.lastReport = null; S.win = null;
  judge();
  check('拼对照样通关（判定口径没被扣时改动影响）', !!S.win, 'win=' + !!S.win);
}

/* ================= 汇总 ================= */
console.log(`\n${fail === 0 ? '✓ 全部通过' : '× 有失败项'}`);
console.log(`通过 ${total - fail} 项，失败 ${fail} 项`);
process.exit(fail === 0 ? 0 : 1);
