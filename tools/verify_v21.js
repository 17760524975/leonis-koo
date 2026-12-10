/* v0.21 专项验收：① 刷新按钮不再重置倒计时 ② 每类游戏第 1 关做教学
 * 用法：node tools/verify_v21.js
 *
 * 用户这版两条需求：
 *   ① 刷新按钮不应该把倒计时都刷新了；
 *   ② 每类游戏（四巧板 / 七巧板）的第 1 关都要做成教学，参考视频的做法。
 *
 * 教学这一条按参考视频的行为立断言：
 *   · 第 1 关里把「标准解」淡显成彩色虚影（有参照物）
 *   · 卡纸顶部一行指令，且指令随「下一块还差什么」切换 拖 / 翻 / 转
 *   · 教学关冻结倒计时（视频里一直是 00:30）
 *   · 教过一次就记进存档，第 2 关起不再出现；可随时跳过
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');

const rec = { texts: [], ops: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1,
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y }); },
    fill() { rec.ops.push({ k: 'fill', color: base.fillStyle, a: base.globalAlpha }); },
    stroke() { rec.ops.push({ k: 'stroke', color: base.strokeStyle, a: base.globalAlpha }); },
    arc() {}, moveTo() {}, lineTo() {}, fillRect() {}, strokeRect() {},
    setLineDash() {}, save() {}, restore() {}, beginPath() {}, closePath() {}, arcTo() {},
    bezierCurveTo() {}, quadraticCurveTo() {}, rect() {}, translate() {},
    rotate() {}, scale() {}, clip() {}, drawImage() {}, setTransform() {},
    clearRect() {}, ellipse() {}
  };
  return new Proxy(base, { get(t, k) { return k in t ? t[k] : () => {}; }, set(t, k, v) { t[k] = v; return true; } });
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
function md5(p) { var __s = p; return require('crypto').createHash('md5').update(/\.js$/i.test(String(__s)) ? Buffer.from(require('./lib/pack.js').strip(require('fs').readFileSync(__s, 'utf8'))) : require('fs').readFileSync(__s)).digest('hex'); }

const store = {};
const env = {
  ctx: makeCtx(),
  size: () => ({ w: 375, h: 812 }),
  dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { env._in = fn; },
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
  vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {},
  cloud: { enabled: () => false, init(cb) { setTimeout(() => cb('no-cloud'), 0); },
    load(cb) { setTimeout(() => cb('no-cloud'), 0); },
    save(p, cb) { setTimeout(() => cb(null, {}), 0); },
    rank(t, cb) { setTimeout(() => cb(null, { list: [], me: null }), 0); } },
  ad: { placeholder: true, banner() {}, rewarded(kind, cb) { cb(true, ''); } }
};

/* 把一块直接摆到标准解位置（模拟玩家照着虚影拼） */
function putSolved(S, lv, id) {
  const st = lv.solution.filter(x => x.id === id)[0];
  const p = S.pieces.filter(x => x.id === id)[0];
  if (!st || !p) return;
  p.onBoard = true; p.x = st.x; p.y = st.y;
  p.angle = st.angle; p.dAngle = st.angle;
  p.flipped = !!st.flipped; p.dFlipped = p.flipped;
}

(async function main() {
  console.log('v0.21 验收：刷新不重置倒计时 / 每类第 1 关教学');
  const game = CORE(env);
  game.init();
  step(16);
  const S = game.state, D = game._debug, T = CFG.TUTORIAL;

  /* ================= 1. 版本与配置 ================= */
  section('1. 版本与教学配置');
  check('版本 v0.21 起（v0.23 继续沿用本版规则）', /^v0\.\d+(\.\d+)?$/.test(CFG.version), CFG.version);
  check('教学开关 + 只教第 1 关', T && T.on === true && T.levels === 1, `on=${T && T.on} levels=${T && T.levels}`);
  check('教学关冻结倒计时', T.freezeTimer === true);
  /* v0.66：白纸模式不再画虚影 —— 虚影正是这次要删掉的东西。
   * ghostAlpha 这条配置还剩着（旧模式的渲染路径读它），但 free 模式下
   * drawTutGhost 第一行就 return，所以这里改验"新玩法真的生效了"。 */
  check('白纸模式开着（教学必须换成新话术的前提）',
    !!(CFG.FREE && CFG.FREE.on === true), 'FREE.on=' + (CFG.FREE && CFG.FREE.on));
  /* v0.33/v0.34：卡纸 y 302→184、U 107→96，轮廓最高点随之变化 —— 从关卡数据实算，别抄魔数 */
  const OUTLINE_TOP = Math.min.apply(null, D.LEVELS[0].outline.map(p => p[1]));
  check('指令行落在卡纸顶部空白带（BOARD.y+textY < 轮廓最高点）',
    CFG.LAYOUT.BOARD.y + T.textY < OUTLINE_TOP,
    `y=${CFG.LAYOUT.BOARD.y + T.textY} < ${OUTLINE_TOP}`);

  /* ================= 2. 刷新不重置倒计时 ================= */
  section('2. 重开（工具栏刷新）不再重置倒计时');
  /* v0.26：第 1 关永远是教学形式（冻结计时），这一节只想单独测计时，
   * 所以临时关掉教学开关 env.tutorial（这是给验收脚本用的旁路，不是玩家可见的开关）。 */
  env.tutorial = false;
  D.go('play'); D.setupLevel(0);
  check('关掉教学开关后进关 → 没有教学接管', !S.tut);
  S.timeLeft = 30; S.timeLimit = 195; S.elapsed = 12; S.reviveUsed = 1;
  S.hearts = D.heartsOf(30, 195);
  const hearts0 = S.hearts;
  /* v0.66：白纸模式没有托盘，"放回原样"= 每块板回到开局摊放位置 */
  const homePos = S.pieces.map(p => [p.id, Math.round(p.x), Math.round(p.y), Math.round(p.dAngle)]);
  D.fireBtn('restart'); step(16);
  check('刷新后倒计时仍是 30s（旧版会回满 195s）', Math.abs(S.timeLeft - 30) < 0.1,
    'timeLeft=' + S.timeLeft.toFixed(2));
  check('刷新后生命值跟着剩余时间（不回满 3 心）', S.hearts === hearts0, `hearts=${S.hearts} expect=${hearts0}`);
  check('刷新后已用复活次数不被退还', S.reviveUsed === 1, 'reviveUsed=' + S.reviveUsed);
  check('刷新后用时继续累计（不给"重开就重算"的机会）', S.elapsed >= 12, 'elapsed=' + S.elapsed);
  check('刷新把板子全部放回开局摊放位置（白纸模式没有托盘）',
    S.pieces.every((p, i) => Math.abs(p.x - homePos[i][1]) < 1 &&
      Math.abs(p.y - homePos[i][2]) < 1 && Math.round(p.dAngle) === homePos[i][3]),
    S.pieces.map(p => Math.round(p.x) + ',' + Math.round(p.y)).join(' '));
  check('刷新后提示/选中状态清空', !S.hint && !S.selId);

  /* 快进 3 秒：倒计时继续走，证明"不重置"不是"冻结" */
  const before = S.timeLeft;
  for (let i = 0; i < 8; i++) step(120);
  check('刷新后倒计时照常递减（没有变成"冻结"）',
    before - S.timeLeft > 0.3, `${before.toFixed(2)}→${S.timeLeft.toFixed(2)}`);

  section('2b. 换关 / 结算重玩仍然重置倒计时');
  D.setupLevel(3);
  check('换到第 4 关 → 倒计时回满', Math.abs(S.timeLeft - S.timeLimit) < 0.001,
    `${S.timeLeft}/${S.timeLimit}`);
  S.timeLeft = 5; S.reviveUsed = 2; S.overlay = 'result'; S.win = { t: 0 };
  S.result = { stars: 3, time: 10, steps: 5 };
  D.fireBtn('replay'); step(16);
  check('结算页「再来一次」→ 倒计时回满（这是新的一局）',
    Math.abs(S.timeLeft - S.timeLimit) < 0.1, `${S.timeLeft.toFixed(2)}/${S.timeLimit}`);
  check('结算页「再来一次」→ 复活次数归零', S.reviveUsed === 0, 'reviveUsed=' + S.reviveUsed);

  /* ================= 3. 教学只在每类第 1 关 ================= */
  section('3. 教学与关号 / 数据集的关系');
  env.tutorial = true;          // v0.26：第 2 节临时关过，这里恢复
  store['tangram_save_v1'] = null; delete store['tangram_save_v1'];
  delete store['tangram7_save_v1'];
  const g2 = CORE(env); g2.init(); step(16);
  const S2 = g2.state, D2 = g2._debug;
  D2.go('play'); D2.setupLevel(0);
  check('四巧板第 1 关 → 进教学', !!S2.tut);
  D2.setupLevel(1);
  check('四巧板第 2 关 → 没有教学', !S2.tut);
  D2.setupLevel(0);
  check('回到第 1 关 → 教学还在（没教完就不会跳过关卡）', !!S2.tut);

  D2.useSet('tangram7');
  D2.go('play'); D2.setupLevel(0);
  check('七巧板第 1 关 → 独立一段教学（两套各有自己的"第一关"）', !!S2.tut);
  D2.setupLevel(1);
  check('七巧板第 2 关 → 没有教学', !S2.tut);

  /* ================= 4. 第一关的指令（v0.66 换成白纸口径） ================= */
  section('4. 指令只讲与答案无关的事，绝不点名某一块');
  D2.useSet('tangram4');
  D2.go('play'); D2.setupLevel(0);
  const L4 = D2.LEVELS[0];
  let st0 = D2.tutStep();
  /* v0.66：白纸模式的第一关指令换了整套口径 —— 旧教学教的是「拖到同色虚影上」
   * 「靠近会自动吸住」，而虚影与吸附正是这次要删掉的东西。
   * 新指令只讲三件**与答案无关**的事：题目在哪、角靠近会粘住、停手自动判。
   * 最要紧的一条：绝不点名某一块板 —— 点名等于直接给答案，这一关就白拆了。 */
  check('初始指令存在', !!st0);
  check('初始指令不点名任何一块板（点名 = 给答案）',
    st0 && st0.id === undefined, st0 && String(st0.id));
  check('初始指令先把玩家引到题目上', st0 && /题目/.test(st0.text), st0 && st0.text);
  check('旧话术已清干净（不再提"虚影"/"吸住"）',
    st0 && !/虚影|吸住/.test(st0.text), st0 && st0.text);

  rec.texts.length = 0; rec.ops.length = 0; step(16);
  /* 虚影那条断言已废止：白纸模式 drawTutGhost 直接 return，画面上不再有落点。
   * 这不是"没测到"，是"这个东西按要求删掉了" —— 所以明确标出来，而不是让它
   * 靠别的半透明填充蒙混过关（旧写法数 alpha 层数，删了虚影照样"通过"）。 */
  console.log('  [--] 虚影真的画出来了  （已废止：白纸模式不画虚影）');
  check('顶部指令画在卡纸顶部（y 落在 BOARD.y ~ BOARD.y+150 之间）',
    rec.texts.some(t => /题目/.test(t.s) &&
      t.y > CFG.LAYOUT.BOARD.y && t.y < CFG.LAYOUT.BOARD.y + 150),
    rec.texts.filter(t => /题目/.test(t.s)).map(t => Math.round(t.y)).join(','));
  check('右下角有「跳过教学」出口', rec.texts.some(t => t.s === T.skipText), T.skipText);

  /* 指令随"走到哪一步"换口，但换的始终是通用提示，不是具体落点 */
  S2.steps = 1;
  let st1 = D2.tutStep();
  /* v0.100：白纸模式第 2 步的文案从「两块板靠近会自动粘住」改成
   * 「按住板子，拖到纸上」—— 因为中央演示卡已经把拖动演了一遍，
   * 顶栏这句话的职责变成"叫玩家自己上手"，不再解释吸附算法。 */
  check('走过一步 → 指令叫玩家自己上手（拖到纸上）',
    st1 && /拖到纸上/.test(st1.text), st1 && st1.text);

  /* 判定发生过（且不是"还没动手"）→ 教学退场：玩家已经把整个循环走过一遍 */
  S2.fres = { code: 'PIECE_OUT' };
  /* v0.106 反转：判定发生过之后**教学仍在**（旧版在这里整条收掉，玩家看到的
   * 就是「拼法示意拼着拼着没了」）。收场只由「通关」或「点跳过教学」触发。 */
  const stAfterJudge = D2.tutStep();
  check('真正判过一次后教学仍在（不是判一次就收场）',
    !!stAfterJudge && !!stAfterJudge.text, stAfterJudge && stAfterJudge.text);
  step(16);
  check('下一帧教学还在（只由通关/跳过收起）', !!S2.tut);
  check('不再弹「教学完成」提示（收场是通关或玩家自己点跳过）',
    !(S2.toast && /教学完成/.test(S2.toast.text || '')), S2.toast && S2.toast.text);

  /* "板还摊在下面"不算教完 —— 那是玩家没动手，不是学会了 */
  D2.setupLevel(0);
  S2.fres = { code: 'NOT_STARTED' };
  const stN = D2.tutStep();
  check('"板还没挪上来"不算教完（还会继续教）',
    !!stN && /看中间的拼法/.test(stN.text), stN && stN.text);
  S2.fres = null;

  section('5. 教学关的收尾：自动完成 / 跳过 / 通关后仍是教学');
  {
    delete store['tangram_save_v1'];
    const g3 = CORE(env); g3.init(); step(16);
    const S3 = g3.state, D3 = g3._debug;
    D3.go('play'); D3.setupLevel(0);
    check('新存档第一次进第 1 关 → 教学出现', !!S3.tut);
    /* 冻结计时 */
    const t0 = S3.timeLeft;
    for (let i = 0; i < 10; i++) step(500);
    check('教学关 5 秒不扣时间（参考视频里倒计时一直是 00:30）',
      Math.abs(S3.timeLeft - t0) < 0.001, `${t0}→${S3.timeLeft}`);
    /* v0.66：白纸模式的教学**不再替玩家指路**，所以「教学关不许买提示」这条拦截
     * 必须放开 —— 查找道具（放大题目 + 高亮某一块）正是新玩法里最需要教会的东西。 */
    S3.save.hintItems = 1;
    const item0 = S3.save.hintItems;
    D3.fireBtn('hint'); step(16);
    check('教学关也能用查找道具（新玩法必须教一次）',
      S3.save.hintItems === item0 - 1, `items=${item0}→${S3.save.hintItems}`);
    check('提示真的发出去了（题目浮层指到某一块）',
      !!(S3.qhint && S3.qhint.id), 'qhint=' + (S3.qhint && S3.qhint.id));
    S3.overlay = null;

    /* 全部拼对 → 自动判定通过 → 教学收起（v0.25：收起只关本次，不落档） */
    const L3 = D3.LEVELS[0];
    L3.solution.forEach(s => putSolved(S3, L3, s.id));
    D3.autoJudge();
    check('全部摆对（停手自动判定）→ 教学收起', !S3.tut);
    check('收起不写存档标记（判据已换成"永远是教学"）', S3.save.tutDone === undefined,
      JSON.stringify(S3.save.tutDone));
    /* v0.26：第 1 关永远是教学形式 —— 通关后重进来依然有虚影和指令。
     * 这是用户明确要的（"不管是否通关都是教学的形式"）。 */
    S3.save.starOf['1'] = 3;
    D3.setupLevel(0);
    check('第 1 关通关（3 星）后重进 → 依然是教学形式', !!S3.tut, String(!!S3.tut));

    /* 跳过路径 */
    delete store['tangram_save_v1'];
    const g4 = CORE(env); g4.init(); step(16);
    const S4 = g4.state, D4 = g4._debug;
    D4.go('play'); D4.setupLevel(0);
    check('新玩家 → 教学出现', !!S4.tut);
    D4.fireBtn('tut_skip'); step(16);
    check('点「跳过教学」→ 立刻收起', !S4.tut);
    check('跳过不落档（未通关时下次还会教）', S4.save.tutDone === undefined,
      JSON.stringify(S4.save.tutDone));
    D4.setupLevel(0);
    check('跳过后再进第 1 关（仍未通关）→ 仍会教', !!S4.tut);
  }

  /* ================= 6. 不误伤既有功能 ================= */
  section('6. 回归：教学与新计时不破坏原逻辑');
  delete store['tangram_save_v1'];
  const g5 = CORE(env); g5.init(); step(16);
  const S5 = g5.state, D5 = g5._debug;
  D5.go('play'); D5.setupLevel(2);   // 第 3 关，非教学
  check('普通关卡没有教学接管', !S5.tut);
  S5.save.hintItems = 1;
  D5.fireBtn('hint'); step(16);
  /* v0.66：白纸模式的提示画在"题目浮层"上（state.qhint），不再是画布上的
   * 虚线箭头（state.hint）—— 画布上已经没有虚影可指了。 */
  check('普通关卡提示照常可用', !!(S5.qhint && S5.qhint.id), 'qhint=' + (S5.qhint && S5.qhint.id));
  D5.fireBtn('restart'); step(16);
  check('重开清掉提示（否则会指着一块已经回摊放区的板）', !S5.qhint);

  /* ================= 7. 三端一致 ================= */
  section('7. 三端一致 + 版本号');
  for (const m of ['config', 'core', 'geom', 'judge', 'levels']) {
    const a = md5(path.join(ROOT, 'js', m + '.js'));
    const b = md5(path.join(ROOT, 'preview', 'js', m + '.js'));
    const c = md5(path.join(ROOT, 'miniprogram', 'js', m + '.js'));
    check(`${m}.js 三端一致`, a === b && a === c, a.slice(0, 8));
  }
  const mpProj = JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram', 'project.config.json'), 'utf8'));
  /* 旧写法 /v0\.(2\d|[3-9]\d)/ 只认两位次版本号，v0.108 的三位数一过就红；
   * parseFloat('0.108') 也不靠谱（比 0.21 还小）。改成取数字比大小。 */
  const descM = (mpProj.description || '').match(/v0\.(\d+)/);
  const descMinor = descM ? parseInt(descM[1], 10) : -1;
  check('小程序工程说明跟着版本走（不低于 v0.21）',
    descMinor >= 21 && /方寸巧拼/.test(mpProj.description || ''),
    'v0.' + descMinor + ' | ' + (mpProj.description || '').slice(0, 12));

  console.log('\n' + (fail === 0 ? 'v0.21 验收全部通过' : `!! ${fail} 项失败`));
  process.exit(fail === 0 ? 0 : 1);
})();
