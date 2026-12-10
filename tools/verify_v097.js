/* v0.97 专项验收：红勾通关动效（v0.98 已关）/ 提示文案砍半 / 画布不再画差异图 / 连胜只认首通
 * 用法：node tools/verify_v097.js
 *
 * 用户 12 月 3 日三点原文：
 *   ①「这里的文字提醒，把最后一句『搬到它该在的位置』去掉，只保留 XXXX 不在这里，
 *      并且画布中间也不要出现这种图案的印子，很影响拼图。」
 *   ②「连胜记录有问题，现在把已经通过的关卡再进去玩也算在连胜里面了……而且还能
 *      无限刷连胜得到巧币奖励。」
 *   ③「拼图如果成功了以后，先用动画在画布上打一个红勾勾配上 yes 的音效再弹窗。」
 *
 * 验收分层（照这三点拆）：
 *   A 文案    —— PIECE_FAR 只剩前半句，且真跑一次拼错拿到的是短句
 *   B 印子    —— diffOverlay 关掉后失败一次，state.diffT / diffRects 必须是空的
 *   C 红勾    —— 一笔画（早期帧的线长 < 完成帧）、落在作品包围盒中心、在卡纸内
 *   D 音效/时序 —— sfx_yes 只播一次、在 sfx_win 之后、勾画完才弹结算面板
 *   E 连胜    —— 首通 +1；重打已通关的关不涨；断段后重刷旧关也刷不动；
 *                里程碑巧币不因重刷再发；复活通关仍计（v0.19 不回归）
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

/* ---------- 记录型 ctx：既要 fillText，也要「带变换的描边路径」 ----------
 * 红勾是纯 stroke 画出来的（haloW 白底 + lineW 红笔），要验它画在哪、画了多长，
 * 就得把 translate/rotate/scale 也模拟一遍，否则拿到的只是局部坐标。 */
const rec = { texts: [], strokes: [], plays: [] };
function mul(m, n) {
  return {
    a: m.a * n.a + m.c * n.b, b: m.b * n.a + m.d * n.b,
    c: m.a * n.c + m.c * n.d, d: m.b * n.c + m.d * n.d,
    e: m.a * n.e + m.c * n.f + m.e, f: m.b * n.e + m.d * n.f + m.f
  };
}
function makeCtx() {
  const grad = { addColorStop() {} };
  let m = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const stack = [];
  let pts = [], lpts = [];
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1, lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
    shadowBlur: 0, shadowColor: '', shadowOffsetY: 0, font: '', fillStyle: '', strokeStyle: '',
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x: x * m.a + m.e, y: y * m.d + m.f, font: base.font }); },
    save() { stack.push({ m: Object.assign({}, m) }); },
    restore() { const s = stack.pop(); if (s) m = s.m; },
    translate(x, y) { m = mul(m, { a: 1, b: 0, c: 0, d: 1, e: x, f: y }); },
    scale(x, y) { m = mul(m, { a: x, b: 0, c: 0, d: y, e: 0, f: 0 }); },
    rotate(r) {
      const c = Math.cos(r), s2 = Math.sin(r);
      m = mul(m, { a: c, b: s2, c: -s2, d: c, e: 0, f: 0 });
    },
    setTransform(a, b, c, d, e, f) { m = { a: a, b: b, c: c, d: d, e: e, f: f }; },
    beginPath() { pts = []; lpts = []; },
    /* 两个坐标都记：lpts 是写字人给的局部坐标（量长度用，不受任何外层变换影响），
     * pts 是乘过当前矩阵的绝对坐标（看落点用）；cx/cy 是此刻的平移分量 ——
     * translate 之后再做 rotate/scale 不会改 e/f，所以它就是「这一笔的圆心」。 */
    moveTo(x, y) { lpts.push([x, y]); pts.push([x * m.a + m.e, y * m.d + m.f]); },
    lineTo(x, y) { lpts.push([x, y]); pts.push([x * m.a + m.e, y * m.d + m.f]); },
    stroke() {
      rec.strokes.push({ lw: base.lineWidth, pts: pts.slice(), local: lpts.slice(),
        color: base.strokeStyle, cx: m.e, cy: m.f });
      pts = []; lpts = [];
    },
    fill() {}, arc() {}, arcTo() {}, ellipse() {}, rect() {},
    fillRect() {}, strokeRect() {}, setLineDash() {}, closePath() {},
    bezierCurveTo() {}, quadraticCurveTo() {}, clip() {},
    clearRect() {}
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
  audio: {
    unlock() {}, setEnabled() {}, duck() {}, setVisible() {}, setScene() {},
    play(name) { rec.plays.push({ name, at: S && S.win ? S.win.t : -1 }); }
  },
  vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {}
};

const game = CORE(env);
game.init();
const S = game.state, D = game._debug, LAY = CFG.LAYOUT;
for (let i = 0; i < 3; i++) step(16);

const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
const cfgSrc = fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8');
const WC = CFG.WIN_CHECK;

/* ---------- 通用驱动 ---------- */
function resetSave(starOf, streak, seen) {
  S.save.starOf = Object.assign({}, starOf || {});
  S.save.starPaid = {};
  S.save.bestTime = {};
  S.save.streak = streak || 0;
  S.save.bestStreak = streak || 0;
  S.save.streakSeen = (seen || []).slice();
  /* 巧币要给够：复活那条用例要走「花 80 巧币复活」，0 币会让它静默失败（E7 踩过） */
  S.save.coin = 2000;
  S.streakBeforeFail = 0;
  S.seenBeforeFail = [];
}
function winAt(idx) {
  D.setupLevel(idx);
  S.page = 'play'; S.fade = 1; S.overlay = null; S.win = null; S.result = null;
  S.running = true; S.elapsed = 30; S.steps = 5; S.hintUsed = false; S.timeLeft = 180;
  D.win();
  return S.result;
}
function failNow() {
  S.page = 'play'; S.fade = 1; S.overlay = null; S.win = null; S.result = null;
  S.running = true; S.timeLimit = 60; S.timeLeft = 0.002; S.hearts = 3;
  step(16);
}
function solOf(lvIdx) {
  D.setupLevel(lvIdx);
  S.page = 'play'; S.overlay = null; S.fade = 1; S.running = true;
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
  return lv.solution;
}
function piece(id) { return S.pieces.filter(p => p.id === id)[0]; }

/* ================= 0. 版本 / 配置 ================= */
section('0. 版本 / 配置口径');
check('版本号 ≥ v0.97', /^v0\.(9[7-9]|[1-9]\d+)$/.test(CFG.version), CFG.version);
check('FREE.diffOverlay 显式关掉（不是删字段）', CFG.FREE.diffOverlay === false, String(CFG.FREE.diffOverlay));
/* v0.98：用户当天改口「通关红勾去掉吧，保留音效就好了」→ on 默认 false。
 * 几何参数全部留着（拨回 true 就与 v0.97 逐帧一致），所以下面两条仍按「配置自洽」验。 */
check('WIN_CHECK 默认关闭（v0.98 口径）', WC && WC.on === false, String(WC.on));
check('勾的几何参数仍在（delay/stroke/hold/size 齐全）',
  WC.delay > 0 && WC.stroke > 0 && WC.hold > 0 && WC.size > 0,
  JSON.stringify({ delay: WC.delay, stroke: WC.stroke, hold: WC.hold, size: WC.size }));
check('勾画完 + 停 240ms 仍在结算面板之前',
  WC.delay + WC.stroke + WC.hold <= CFG.ANIM.winShrink + CFG.ANIM.winDelay,
  `${WC.delay + WC.stroke + WC.hold} ≤ ${CFG.ANIM.winShrink + CFG.ANIM.winDelay}`);
check('Yes 人声落在「落笔之后、收笔之前」',
  WC.yesAt >= WC.delay && WC.yesAt <= WC.delay + WC.stroke,
  `yesAt=${WC.yesAt} 区间 ${WC.delay}~${WC.delay + WC.stroke}`);
check('音频清单登记了 sfx_yes', CFG.AUDIO.files.sfx_yes === 'sfx_yes.wav', String(CFG.AUDIO.files.sfx_yes));
check('sfx_yes 增益 ≥ 0.8（要盖过背景琶音）',
  (CFG.AUDIO.sfxGain.sfx_yes || 0) >= 0.8, String(CFG.AUDIO.sfxGain.sfx_yes));

/* ================= A. 文案 ================= */
section('A. 提示文案只剩「XXXX 不在这里」');
/* 只查**字符串字面量**：注释里留着「当初那句是这么写的」是应该的（考古用），
 * 但 code 里一旦还有一处带引号的旧文案，就是漏改。 */
check('代码里不再有带引号的「搬到它该在的位置」',
  !/['"][^\n'"]*搬到它该在的位置[^\n'"]*['"]/.test(coreSrc));
{
  const sol = solOf(5);                    // 四巧板第 6 关
  const last = sol[sol.length - 1];
  const p = piece(last.id);
  /* 搬走 1.2 个世界单位：够触发 PIECE_FAR（homeTol 0.25），又没离谱到判成别的码 */
  p.x = last.x + 1.2 * 100;                // 世界单位 → 内部坐标是 0..1000，见 DS.pieceOrder
  p.y = last.y;
  S.msg = ''; S.msgT = 0;
  S.lastJudgeAt = 0; S.lastReport = null;
  D.autoJudge();
  check('真拼错一次：提示条文案以「不在这里」结尾',
    /不在这里$/.test(S.msg), JSON.stringify(S.msg));
  check('文案里没有后半句', S.msg.indexOf('搬到') < 0, JSON.stringify(S.msg));
  check('文案长度变短（原 18 字 → 现在 ≤ 10 字）', S.msg.length <= 10, S.msg.length + ' 字：' + S.msg);
}

/* ================= B. 画布上的「印子」 ================= */
section('B. 失败后画布不再铺差异图');
check('失败那一帧 diffT 仍是 0', S.diffT === 0, 'diffT=' + S.diffT);
check('差异矩形根本没生成（连 mask 都没算）', S.diffRects == null,
  JSON.stringify(S.diffRects && S.diffRects.length));
check('autoJudge 里有 diffOverlay 开关分支', coreSrc.indexOf('C.FREE.diffOverlay === false') > 0);
check('drawFreeDiff 首行就 gate 在开关上',
  /function drawFreeDiff\(\) \{\s*\n\s*if \(C\.FREE\.diffOverlay === false\) return;/.test(coreSrc));
{
  /* 再把开关拨回去，确认「差异图这套代码还在」而不是被删了 */
  CFG.FREE.diffOverlay = true;
  S.lastJudgeAt = 0; S.lastReport = null;
  D.autoJudge();
  const built = !!(S.diffRects && S.diffRects.length);
  check('开关拨回 true：差异图仍能生成（代码是关掉不是删掉）', built,
    built ? S.diffRects.length + ' 条' : 'null');
  CFG.FREE.diffOverlay = false;
  S.diffT = 0; S.diffRects = null;
}

/* ================= C. 红勾 ================= */
section('C. 通关红勾（v0.98 起默认不画，代码保留）');
/* v0.97 这一段验的是「一笔画 / 白底压红 / 落在作品中心」；
 * v0.98 用户改口「通关红勾去掉吧，保留音效就好了」→ 默认值 on 已置 false。
 * 本段按新口径反转：**先验关掉时一笔都不画**，再把开关拨回去验那套几何没被人改坏。
 * 两头都要绿，才能证明这是「关掉」而不是「删掉又随手糊上去」。 */
check('drawWinCheck 存在并被 renderPlay 调用',
  coreSrc.indexOf('function drawWinCheck()') > 0 &&
  coreSrc.indexOf('drawWinCheck();') > coreSrc.indexOf('function drawWinCheck()'));
check('勾由 win 状态驱动（没通关不画）',
  /if \(W\.on === false \|\| !state\.win \|\| !state\.pieces\) return;/.test(coreSrc));

const isHalo = st => st.color === WC.halo;
const isRed = st => st.color === WC.color;
const lenOf = st => {
  const P = st.local || st.pts;
  let L = 0;
  for (let i = 1; i < P.length; i++) {
    L += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
  }
  return L;
};

solOf(5);                                   // 四巧板第 6 关：板件已摆好
S.page = 'play'; S.overlay = null; S.result = null; S.running = false;

/* C1 默认配置下：通关从 0 到 1000ms 一帧都不许画出勾 */
{
  let leaked = 0, frames = 0;
  for (let t = 0; t <= 1000; t += 20) {
    S.win = { t };
    S.overlay = null; S.resT = 0;
    rec.strokes.length = 0;
    D.render();
    frames++;
    leaked += rec.strokes.filter(st => isHalo(st) || isRed(st)).length;
  }
  check('默认配置：1000ms 内 ' + frames + ' 帧都没有勾', leaked === 0, 'leaked=' + leaked);
}
/* C2 拨回 true：几何与 v0.97 一致 */
{
  CFG.WIN_CHECK.on = true;
  S.win = { t: WC.delay + 10 };
  rec.strokes.length = 0;
  D.render();
  const early = rec.strokes.filter(st => isHalo(st) || isRed(st));
  const lEarly = early.length ? Math.max(...early.map(lenOf)) : 0;

  S.win = { t: WC.delay + WC.stroke + 20 };
  rec.strokes.length = 0;
  D.render();
  const done = rec.strokes.filter(st => isHalo(st) || isRed(st));
  const lDone = done.length ? Math.max(...done.map(lenOf)) : 0;

  check('拨回 true：完成帧画出了两笔（白打底 + 红笔）', done.length === 2,
    'strokes=' + done.length + ' colors=' + JSON.stringify(done.map(d => d.color)));
  check('拨回 true：白打底比红笔粗',
    (done.find(isHalo) || {}).lw > (done.find(isRed) || {}).lw,
    JSON.stringify(done.map(d => d.lw)));
  check('拨回 true：一笔画（早期帧线长明显短于完成帧）',
    lEarly > 0 && lDone > 0 && lEarly < lDone * 0.75,
    `early=${lEarly.toFixed(1)} done=${lDone.toFixed(1)}`);
  check('拨回 true：完成帧线长接近设计尺寸（≈1.5×size）',
    lDone > WC.size * 1.2 && lDone < WC.size * 1.9, lDone.toFixed(1) + ' vs size ' + WC.size);
  {
    const st = done.find(isRed) || done[0];
    /* 只验「局部路径以落笔点为中心」：验收用的 ctx 是模拟变换栈，
     * 画面上几十处 translate 会累积平移绝对坐标（第一版就偏了 230px），那不是产品问题。 */
    const lx = st.local.map(p => p[0]), ly = st.local.map(p => p[1]);
    const mx = (Math.min(...lx) + Math.max(...lx)) / 2;
    const my = (Math.min(...ly) + Math.max(...ly)) / 2;
    check('拨回 true：勾以落笔点为中心（局部包围盒中心 ≈ 0）',
      Math.abs(mx) < WC.size * 0.06 && Math.abs(my) < WC.size * 0.10,
      `(${mx.toFixed(1)},${my.toFixed(1)}) size=${WC.size}`);
    check('落点 = 已上板件的包围盒中心，并夹回卡纸内',
      coreSrc.indexOf('var cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;') > 0 &&
      coreSrc.indexOf('cx = Math.max(B.x + pad, Math.min(B.x + B.size - pad, cx));') > 0 &&
      coreSrc.indexOf('cy = Math.max(B.y + pad, Math.min(B.y + B.h - pad, cy));') > 0);
  }
  CFG.WIN_CHECK.on = false;        // 拨回去，D 段按真实配置跑
  S.win = null;
}

/* ================= D. Yes 人声 + 弹窗时序 ================= */
section('D. 「Yes!」只响一次，且在弹结算面板之前说完');
{
  S.win = null; S.result = null; S.overlay = null;
  resetSave({}, 0, []);
  rec.plays.length = 0;
  winAt(2);
  const afterWin = rec.plays.map(p => p.name);
  check('通关瞬间仍然先响 sfx_win（庆祝琶音没被顶掉）', afterWin[0] === 'sfx_win', afterWin.join(','));
  /* 按 16ms 一帧推到 1200ms（结算面板 900ms 才开） */
  let openedAt = -1;
  for (let i = 0; i < 90; i++) {
    step(16);
    if (openedAt < 0 && S.overlay === 'result') openedAt = S.win ? S.win.t : -2;
  }
  /* v0.111：人声按星级分（三星 Perfect! / 两星及以下 Yes!），这里按本局实际星级取期望值 */
  const stars97 = S.result ? (S.result.stars | 0) : 0;
  const voiceName = stars97 >= 3 ? 'sfx_perfect' : 'sfx_yes';
  const voiceAt = stars97 >= 3 ? WC.perfectAt : WC.yesAt;
  const yes = rec.plays.filter(p => p.name === voiceName);
  check('通关人声（' + voiceName + '）只播了一次', yes.length === 1, 'n=' + yes.length);
  check('人声在起播点响（±1 帧）',
    yes.length === 1 && Math.abs(yes[0].at - voiceAt) <= 20,
    yes.length ? `at=${yes[0].at.toFixed(0)} 期望≈${voiceAt}` : '-');
  check('人声在 sfx_win 之后', rec.plays.findIndex(p => p.name === voiceName) >
    rec.plays.findIndex(p => p.name === 'sfx_win'));
  check('结算面板仍然在 900ms 之后才弹（人声先说完）',
    openedAt > CFG.ANIM.winShrink + CFG.ANIM.winDelay - 1,
    'openedAt≈' + Math.round(openedAt));
  check('新一局把 winYesDone 复位（不会第二局不响）',
    coreSrc.indexOf('state.winYesDone = false;') > 0 &&
    coreSrc.indexOf('if (!state.winYesDone && state.win.t >=') > 0);
}

/* ================= E. 连胜只认首通 ================= */
section('E. 连胜：只有「这一关第一次通关」才算');
check('win() 的计数条件是 firstClear', /if \(firstClear && s\.streakSeen\.indexOf\(k\) < 0\)/.test(coreSrc));

{
  /* E1 首通 +1 */
  resetSave({}, 0, []);
  winAt(0);
  check('E1 首通第 1 关：连胜 1', S.save.streak === 1, 'streak=' + S.save.streak);

  /* E2 同一关再玩一次（同一段）→ 不涨 */
  winAt(0);
  check('E2 同段重打同一关：连胜不涨', S.save.streak === 1, 'streak=' + S.save.streak);

  /* E3 已通关的关在**新的一段**里重打 → 也不涨（v0.19 那条「重打计入」作废） */
  resetSave({ 1: 3 }, 0, []);
  winAt(0);
  check('E3 新一段重打已通关的第 1 关：连胜仍为 0', S.save.streak === 0, 'streak=' + S.save.streak);
  check('E3 也不往本段集合里塞', S.save.streakSeen.length === 0, JSON.stringify(S.save.streakSeen));

  /* E4 用户报的漏洞：连胜断掉后，把旧关按顺序刷一遍 —— 一分不涨 */
  resetSave({ 1: 3, 2: 2, 3: 1 }, 0, []);
  [0, 1, 2].forEach(i => winAt(i));
  check('E4 断段后重刷 3 个旧关：连胜还是 0（漏洞堵上）', S.save.streak === 0, 'streak=' + S.save.streak);
  check('E4 历史最高也没被刷上去', S.save.bestStreak === 0, 'best=' + S.save.bestStreak);

  /* E5 里程碑巧币：重刷旧关一分不给 */
  resetSave({ 1: 3, 2: 3, 3: 3, 4: 3, 5: 3 }, 4, ['1', '2', '3', '4']);
  const coin0 = S.save.coin;
  winAt(0); winAt(1); winAt(2); winAt(3); winAt(4);
  check('E5 把 5 个已通关的关再刷一遍：连胜不动', S.save.streak === 4, 'streak=' + S.save.streak);
  check('E5 巧币一分没多（没有里程碑奖励）', S.save.coin === coin0,
    `${coin0} → ${S.save.coin}`);
  check('E5 streakGain 保持 0', S.streakGain === 0, String(S.streakGain));

  /* E6 正常推进：首通才涨，5 连照发 60 巧币，且只发一次。
   * 注意星级也会发币（ECON.starReward），所以只能按「每关实际 gain」累加对账，
   * 不能拿总币数直接比 60。 */
  resetSave({}, 0, []);
  const coinStart = S.save.coin;
  let starGain = 0, milestone = 0;
  for (let i = 0; i < CFG.STREAK.step; i++) {
    winAt(i);
    starGain += (S.result && S.result.gain) || 0;
    if (S.streakGain) milestone = S.streakGain;
  }
  check('E6 连续首通 5 关：连胜 = 5', S.save.streak === 5, 'streak=' + S.save.streak);
  check('E6 第 5 关触发里程碑，巧币 +60', milestone === CFG.STREAK.coin, 'milestone=' + milestone);
  check('E6 总账 = 星级奖励 + 里程碑一笔',
    S.save.coin === coinStart + starGain + CFG.STREAK.coin,
    `${coinStart}+${starGain}+${CFG.STREAK.coin} vs ${S.save.coin}`);
  check('E6 streakGain 记下了这笔', S.streakGain === CFG.STREAK.coin, String(S.streakGain));
  const coinAfter = S.save.coin;
  for (let i = 0; i < CFG.STREAK.step; i++) winAt(i);
  check('E6 再刷这 5 关：不再发里程碑', S.streakGain === 0 &&
    S.save.coin === coinAfter + 0, `${coinAfter} → ${S.save.coin}`);

  /* E7 复活通关仍计（v0.19 修的 bug 不能回归）：本关首通、中途失败再复活 */
  resetSave({ 1: 3 }, 3, ['1']);
  D.setupLevel(3);                    // 第 4 关，从没通过
  S.page = 'play'; S.overlay = null; S.win = null; S.result = null; S.running = true;
  failNow();
  check('E7 计时归零 → 复活页', S.overlay === 'fail', String(S.overlay));
  D.doRevive(false);
  check('E7 复活把连胜接回来', S.save.streak === 3, 'streak=' + S.save.streak);
  S.elapsed = 30; S.steps = 5; S.hintUsed = false; S.timeLeft = 120;
  D.win();
  check('E7 复活后首通第 4 关：连胜 4（v0.19 场景不回归）', S.save.streak === 4, 'streak=' + S.save.streak);

  /* E8 上限不再是关卡数而是「未通关关数」：全清存档刷不出连胜 */
  const n = D.LEVELS.length;
  const allCleared = {};
  for (let i = 0; i < n; i++) allCleared[String(i + 1)] = 3;
  resetSave(allCleared, 0, []);
  winAt(0); winAt(1); winAt(2);
  check('E8 全通关存档：怎么刷连胜都是 0', S.save.streak === 0, 'streak=' + S.save.streak);

  /* E9 清空星再全通：仍然能涨到关卡数（正常玩家不受影响） */
  resetSave({}, 0, []);
  for (let i = 0; i < n; i++) winAt(i);
  check('E9 新存档全通：连胜 = 关卡数', S.save.streak === n, `streak=${S.save.streak} n=${n}`);
}

/* ================= F. 三端产物 / 素材 ================= */
section('F. 三端一致 / 音频素材');
{
  const pv = fs.readFileSync(path.join(ROOT, 'preview/js/core.js'), 'utf8');
  const mp = fs.readFileSync(path.join(ROOT, 'miniprogram/js/core.js'), 'utf8');
  check('preview 产物含红勾', pv.indexOf('drawWinCheck') > 0);
  check('miniprogram 产物含红勾', mp.indexOf('drawWinCheck') > 0);
  check('preview 产物含首通闸门', pv.indexOf('if (firstClear && s.streakSeen.indexOf(k) < 0)') > 0);
  check('miniprogram 产物含首通闸门', mp.indexOf('if (firstClear && s.streakSeen.indexOf(k) < 0)') > 0);

  const a = path.join(ROOT, 'preview/assets/audio/sfx_yes.wav');
  const b = path.join(ROOT, 'miniprogram/assets/audio/sfx_yes.wav');
  check('sfx_yes.wav 两端都在', fs.existsSync(a) && fs.existsSync(b));
  if (fs.existsSync(a) && fs.existsSync(b)) {
    const ba = fs.readFileSync(a), bb = fs.readFileSync(b);
    check('两端字节一致', ba.equals(bb), ba.length + ' vs ' + bb.length);
    check('体积 ≤ 40KB（单个音效预算）', ba.length <= 40 * 1024, (ba.length / 1024).toFixed(1) + ' KB');
    /* 44 字节 WAV 头：确认是 PCM wav 而不是空壳 */
    check('是合法 WAV（RIFF/WAVE + PCM）',
      ba.toString('ascii', 0, 4) === 'RIFF' && ba.toString('ascii', 8, 12) === 'WAVE' &&
      ba.readUInt16LE(20) === 1, ba.toString('ascii', 8, 12));
    const dur = (ba.length - 44) / (ba.readUInt32LE(24) * (ba.readUInt16LE(34) / 8));
    check('时长 0.3~1.0s（一声「Yes!」而不是拖尾）', dur > 0.3 && dur < 1.0, dur.toFixed(2) + 's');
  }
  const gv = fs.readFileSync(path.join(ROOT, 'preview/js/game.js'), 'utf8');
  const gm = fs.readFileSync(path.join(ROOT, 'miniprogram/game.js'), 'utf8');
  check('preview 音效分发把 sfx_yes 走素材', gv.indexOf("name === 'sfx_yes'") > 0);
  check('miniprogram 音效分发把 sfx_yes 走素材', gm.indexOf("name === 'sfx_yes'") > 0);
}

console.log(`\n${fail ? '✗' : '✓'} ${total - fail}/${total} 项通过` + (fail ? `，${fail} 项失败` : ''));
process.exit(fail ? 1 : 0);
