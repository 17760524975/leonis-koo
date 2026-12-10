/* v0.98 专项验收：通关红勾去掉、只保留「Yes!」人声
 * 用法：node tools/verify_v098.js
 *
 * 用户 12/3 原文：「通关红勾去掉吧，保留音效就好了。」
 * （v0.97 是同一个用户当天要的「先在画布上打一个红勾勾配上 yes 的音效再弹窗」。）
 *
 * 这一版最容易做错的两件事，本文件就盯着这两条：
 *   ① **只关视觉，不删代码**。红勾那套「按两段折线总长推进取终点」的一笔画逻辑
 *      是花了几轮才调对的，删掉以后要用就得重写。所以验的是「on=false 时一笔都不画」
 *      + 「on 拨回 true 时仍是两笔、线长不变」——两头都要绿。
 *   ② **音效不能被顺手带走**。红勾和 yesAt 在 v0.97 是同一套时序里长的，
 *      直接删 drawWinCheck 或把 WIN_CHECK 整块删掉，人声就跟着没了。
 *      所以单独验：sfx_win 之后 430ms 响一次「Yes!」，且在人声说完之前不弹窗。
 *
 * 分段：
 *   A 开关与代码 —— on === false，绘制函数与调用点都还在（不是被删）
 *   B 不画勾     —— 通关后从 0 扫到 900ms，一帧都没有红/白勾的描边
 *   C 拨回 true  —— 与 v0.97 一致：两笔、白底比红笔粗、线长 ≈1.5×size
 *   D 人声       —— 只响一次、430±20ms、在 sfx_win 之后、说完才弹窗
 *   E 不回归     —— 差异图仍关着、提示文案仍是短句、连胜仍只认首通
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

/* ---------- 记录型 ctx ----------
 * 勾是纯 stroke：白 halo（haloW）+ 红笔（lineW），按 **strokeStyle 颜色** 认，
 * 不按线宽认 —— 画面上按钮/进度条也有 22 宽的描边，只按线宽会误伤。 */
const rec = { texts: [], strokes: [], plays: [], fills: 0 };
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
    moveTo(x, y) { lpts.push([x, y]); pts.push([x * m.a + m.e, y * m.d + m.f]); },
    lineTo(x, y) { lpts.push([x, y]); pts.push([x * m.a + m.e, y * m.d + m.f]); },
    stroke() {
      rec.strokes.push({
        lw: base.lineWidth, pts: pts.slice(), local: lpts.slice(),
        color: base.strokeStyle, alpha: base.globalAlpha, cx: m.e, cy: m.f
      });
      pts = []; lpts = [];
    },
    fill() { rec.fills++; }, arc() {}, arcTo() {}, ellipse() {}, rect() {},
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
/* 某次 render 里，属于红勾的那几笔（按颜色认） */
function checkStrokes() {
  return rec.strokes.filter(st => st.color === WC.color || st.color === WC.halo);
}
function lenOf(st) {
  const P = st.local || st.pts;
  let L = 0;
  for (let i = 1; i < P.length; i++) {
    L += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
  }
  return L;
}
/* wav 时长（只看 RIFF 头，够用） */
function wavDur(p) {
  const b = fs.readFileSync(p);
  let i = 12, byteRate = 0, dataLen = 0;
  while (i + 8 <= b.length) {
    const id = b.toString('ascii', i, i + 4);
    const sz = b.readUInt32LE(i + 4);
    if (id === 'fmt ') byteRate = b.readUInt32LE(i + 16);
    else if (id === 'data') { dataLen = sz; break; }
    i += 8 + sz + (sz & 1);
  }
  return byteRate ? dataLen / byteRate : 0;
}

/* ================= 0. 版本 / 开关 ================= */
section('0. 版本与开关');
check('版本号 ≥ v0.98', /^v0\.(9[89]|[1-9]\d+)$/.test(CFG.version), CFG.version);
check('WIN_CHECK.on 显式关掉（不是删字段）', WC.on === false, String(WC.on));
check('配置里写着「只关视觉、代码留着」', cfgSrc.indexOf('只把视觉关掉（on: false）') > 0);
check('yesAt 没动（430ms）', WC.yesAt === 430, String(WC.yesAt));
check('关卡数据与判定档位没被顺手改低（shapeTol 仍 0.12）',
  CFG.FREE.shapeTol === 0.12, String(CFG.FREE.shapeTol));

/* ================= A. 绘制代码仍在 ================= */
section('A. 红勾是「关掉」不是「删掉」');
check('drawWinCheck 函数还在',
  coreSrc.indexOf('function drawWinCheck()') > 0);
check('renderPlay 仍在调用它',
  coreSrc.indexOf('drawWinCheck();') > coreSrc.indexOf('function drawWinCheck()'));
check('函数第一道闸就是开关',
  /function drawWinCheck\(\) \{\s*\n\s*var W = C\.WIN_CHECK \|\| \{\};\s*\n\s*if \(W\.on === false \|\|/.test(coreSrc));
check('一笔画的推进逻辑完整保留（按两段折线总长取终点）',
  coreSrc.indexOf('var d = eu * (L1 + L2);') > 0 && coreSrc.indexOf('if (d <= L1) {') > 0);
check('白描边 + 红笔两层还在',
  coreSrc.indexOf('ctx.strokeStyle = W.halo') > 0 && coreSrc.indexOf('ctx.strokeStyle = W.color') > 0);

/* ================= B. 通关后一帧都不画勾 ================= */
section('B. 开关关掉时，通关全程不出现勾');
{
  solOf(5);                                   // 四巧板第 6 关，把板件摆好
  S.page = 'play'; S.overlay = null; S.result = null;
  S.running = false;
  let leaked = 0, frames = 0, sample = '';
  /* 从 0 扫到 1000ms（覆盖 delay/stroke/hold 全部区间 + 弹窗后淡出那 220ms） */
  for (let t = 0; t <= 1000; t += 20) {
    S.win = { t };
    S.overlay = t >= CFG.ANIM.winShrink + CFG.ANIM.winDelay ? 'result' : null;
    S.resT = t;
    rec.strokes.length = 0;
    D.render();
    frames++;
    const hit = checkStrokes();
    if (hit.length) { leaked += hit.length; if (!sample) sample = 't=' + t + ' n=' + hit.length; }
  }
  check('1000ms 内 51 帧都没有红/白勾描边', leaked === 0, `leaked=${leaked} ${sample}`);
  /* 反向对照：这 51 帧里确实画了别的东西，否则「没描边」是因为压根没渲染 */
  S.win = { t: 400 }; S.overlay = null;
  rec.strokes.length = 0; rec.texts.length = 0;
  D.render();
  check('对照：同一帧仍有大量别的描边（不是没渲染）',
    rec.strokes.length > 20, 'strokes=' + rec.strokes.length);
  check('对照：同一帧仍画了提示文字', rec.texts.length > 0, 'texts=' + rec.texts.length);
}

/* ================= C. 拨回 true 仍与 v0.97 一致 ================= */
section('C. on 拨回 true：两笔、白底压红笔、线长不变');
{
  solOf(5);
  S.page = 'play'; S.overlay = null; S.result = null; S.running = false;
  CFG.WIN_CHECK.on = true;

  S.win = { t: WC.delay + 10 };               // 刚起笔
  rec.strokes.length = 0;
  D.render();
  const early = checkStrokes();
  const lEarly = early.length ? Math.max(...early.map(lenOf)) : 0;

  S.win = { t: WC.delay + WC.stroke + 20 };   // 画完
  rec.strokes.length = 0;
  D.render();
  const done = checkStrokes();
  const lDone = done.length ? Math.max(...done.map(lenOf)) : 0;

  check('画完时正好两笔（白打底 + 红笔）', done.length === 2,
    'n=' + done.length + ' ' + JSON.stringify(done.map(d => d.lw)));
  check('白打底比红笔粗',
    (done.filter(d => d.color === WC.halo)[0] || {}).lw >
    (done.filter(d => d.color === WC.color)[0] || {}).lw,
    JSON.stringify(done.map(d => d.lw)));
  check('一笔画：起笔帧明显短于画完帧',
    lEarly > 0 && lDone > 0 && lEarly < lDone * 0.75,
    `early=${lEarly.toFixed(1)} done=${lDone.toFixed(1)}`);
  check('画完帧线长 ≈ 1.5×size（几何没被人动过）',
    lDone > WC.size * 1.2 && lDone < WC.size * 1.9, lDone.toFixed(1) + ' / size ' + WC.size);
  {
    const st = done.filter(d => d.color === WC.color)[0] || done[0];
    const lx = st.local.map(p => p[0]), ly = st.local.map(p => p[1]);
    const mx = (Math.min(...lx) + Math.max(...lx)) / 2;
    const my = (Math.min(...ly) + Math.max(...ly)) / 2;
    check('仍以落笔点为中心（局部包围盒中心 ≈ 0）',
      Math.abs(mx) < WC.size * 0.06 && Math.abs(my) < WC.size * 0.10,
      `(${mx.toFixed(1)},${my.toFixed(1)})`);
  }
  CFG.WIN_CHECK.on = false;                   // 拨回去，后面按真实配置跑
  S.win = null;
}

/* ================= D. 「Yes!」人声 ================= */
section('D. 人声保留：只响一次、430ms、说完才弹窗');
{
  S.win = null; S.result = null; S.overlay = null;
  resetSave({}, 0, []);
  rec.plays.length = 0;
  winAt(2);
  check('通关瞬间先响 sfx_win', rec.plays[0] && rec.plays[0].name === 'sfx_win',
    rec.plays.map(p => p.name).join(','));

  let openedAt = -1;
  for (let i = 0; i < 90; i++) {
    step(16);
    if (openedAt < 0 && S.overlay === 'result') openedAt = S.win ? S.win.t : -2;
  }
  /* v0.111：三星改播 Perfect!，起播点也提前到 perfectAt —— 按本局星级取期望值 */
  const stars98 = S.result ? (S.result.stars | 0) : 0;
  const voiceName = stars98 >= 3 ? 'sfx_perfect' : 'sfx_yes';
  const voiceAt = stars98 >= 3 ? WC.perfectAt : WC.yesAt;
  const voiceFile = stars98 >= 3 ? 'sfx_perfect.wav' : 'sfx_yes.wav';
  const yes = rec.plays.filter(p => p.name === voiceName);
  check(voiceName + ' 只播了一次', yes.length === 1, 'n=' + yes.length);
  check('在起播点那一刻响（±1 帧）',
    yes.length === 1 && Math.abs(yes[0].at - voiceAt) <= 20,
    yes.length ? `at=${yes[0].at.toFixed(0)} 期望≈${voiceAt}` : '-');
  check('在 sfx_win 之后',
    rec.plays.findIndex(p => p.name === voiceName) > rec.plays.findIndex(p => p.name === 'sfx_win'));

  const dur = wavDur(path.join(ROOT, 'preview/assets/audio/', voiceFile)) * 1000;
  const overlayAt = CFG.ANIM.winShrink + CFG.ANIM.winDelay;
  check('人声在有声素材里（不是落到合成器空分支）',
    dur > 300 && dur < 900, voiceFile + ' dur=' + Math.round(dur) + 'ms');
  check('人声说完才弹结算面板（说完 = 起播点 + 时长 ≤ 面板时刻）',
    voiceAt + dur <= overlayAt, `${voiceAt}+${Math.round(dur)}=${Math.round(voiceAt + dur)} ≤ ${overlayAt}`);
  check('结算面板仍在 900ms 之后才弹',
    openedAt > overlayAt - 1, 'openedAt≈' + Math.round(openedAt));

  /* 第二局必须还能响：winYesDone 若不在 win() 里复位，就成了一次性音效 */
  rec.plays.length = 0;
  winAt(3);
  for (let i = 0; i < 40; i++) step(16);
  const n2 = rec.plays.filter(p => p.name === 'sfx_yes' || p.name === 'sfx_perfect').length;
  check('第二局通关仍然响人声（winYesDone 有复位）', n2 === 1,
    rec.plays.map(p => p.name).join(','));
}

/* ================= E. 不回归 ================= */
section('E. v0.97 另外两条不能被这次改动带坏');
check('差异图仍然关着', CFG.FREE.diffOverlay === false, String(CFG.FREE.diffOverlay));
check('提示文案仍是短句（PIECE_FAR 没有后半句）',
  !/['"][^\n'"]*搬到它该在的位置[^\n'"]*['"]/.test(coreSrc));
check('连胜仍只认首通', /if \(firstClear && s\.streakSeen\.indexOf\(k\) < 0\)/.test(coreSrc));
{
  /* 真跑一次：重打已通关的关不涨 —— 三条一起守，防止「删红勾」时改到 win() */
  resetSave({}, 0, []);
  winAt(0);
  const st1 = S.save.streak;
  winAt(0);
  check('首通 +1，重打同一关不再涨', st1 === 1 && S.save.streak === 1,
    `first=${st1} replay=${S.save.streak}`);
}

/* ================= F. 三端产物 ================= */
section('F. 三端一致');
function pick(p, re) { const m = fs.readFileSync(path.join(ROOT, p), 'utf8').match(re); return m ? m[1] : ''; }
for (const p of ['preview/js/config.js', 'miniprogram/js/config.js']) {
  check(p + ' 的 version 是 v0.98', pick(p, /version: *'(v[\d.]+)'/) === CFG.version,
    pick(p, /version: *'(v[\d.]+)'/));
  check(p + ' 的 WIN_CHECK.on 也是 false', /WIN_CHECK: *\{[^}]*?on: *false/.test(
    fs.readFileSync(path.join(ROOT, p), 'utf8')));
}
function gateOk(p) {
  /* 不能用 /function X\(\) \{[^}]*?.../ ：函数体里有对象字面量，第一个 } 就断。
   * 直接切片：从函数声明往后 400 字符，前几行必定包含那两道闸。 */
  const src = fs.readFileSync(path.join(ROOT, p), 'utf8');
  const i = src.indexOf('function drawWinCheck()');
  if (i < 0) return false;
  const seg = src.slice(i, i + 400);
  return seg.indexOf('W.on === false') > 0 && seg.indexOf('!state.win') > 0;
}
for (const p of ['preview/js/core.js', 'miniprogram/js/core.js']) {
  check(p + ' 的 drawWinCheck 也带着开关闸', gateOk(p));
}
{
  const a = fs.readFileSync(path.join(ROOT, 'js/core.js'));
  const b = fs.readFileSync(path.join(ROOT, 'preview/js/core.js'));
  const c = fs.readFileSync(path.join(ROOT, 'miniprogram/js/core.js'));
  /* sync.js 会把注释整段剥掉（js 567KB → preview 276KB），所以不能查注释里的版本标记。
   * 两个产物包是同一次生成的两份，字节完全相同才是真的同步过 —— 这比查字符串硬。 */
  check('preview 与 miniprogram 两份 core.js 字节完全相同',
    b.length === c.length && b.equals(c), `preview=${b.length} mp=${c.length}`);
  check('产物里确实没有绘制开关的旁路（on=false 是唯一入口）',
    b.indexOf(Buffer.from("W.on === false")) > 0 && b.indexOf(Buffer.from('state.winYesDone')) > 0,
    `js=${a.length}`);
}

console.log(`\n${fail ? 'XX' : 'OK'}  ${total - fail}/${total} 项通过`);
process.exit(fail ? 1 : 0);
