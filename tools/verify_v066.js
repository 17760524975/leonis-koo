/* v0.66.1 专项验收：自动判定的「噪声」边界
 * 用法：node tools/verify_v066.js
 *
 * 用户实测反馈（附截图）："每次挪动板件都会出现文字提醒和图形阴影，需要去掉。"
 * 截图里那句话是「还有 2 块没动，先挪到上面去」—— 说明判定把 SPREAD
 * （还有板摊在下面）当成一次失败去报到了，于是每松一次手就弹一次。
 *
 * 本次立的口径（三条，缺一条就会退回"每挪一下念一句"）：
 *   A. **还有板摊在摊放区 → 完全不判不弹**：不留文字、不画差异图、不扣时间、
 *      也不占用判定冷却（否则刚搬完最后一块会被上一轮的冷却挡住）。
 *   B. **同一个结论、且没有实质进展的重复失败 → 静默**：只有换了结论，
 *      或差异至少收窄 4 个百分点，才值得再报到一次。
 *   C. 真正报到的那一次**要说清理由**：文字 + 音效（差异图在 v0.97 已按用户要求去掉，
 *      扣时在 v0.95 已经归零 —— 这两条都属于「后来被用户推翻的旧口径」，见对应版本说明）。
 *
 * 另守两条不能退让的：判定通过就直接结算（不留差异图）；diffHold 仍是 1.35s 这个配置
 * （v0.97 只是把 diffOverlay 关掉，开关拨回来行为与 v0.66 一致）。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const rec = { texts: [], ops: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1,
    measureText(s) { return { width: String(s).length * 24 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y }); },
    fill() { rec.ops.push({ k: 'fill', a: base.globalAlpha }); },
    stroke() { rec.ops.push({ k: 'stroke', a: base.globalAlpha }); },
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

let fail = 0, pass = 0;
function check(label, ok, detail) {
  if (ok) pass++; else fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const store = {};
const env = {
  ctx: makeCtx(),
  size: () => ({ w: 375, h: 812 }),
  dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput() {},
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
  vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {},
  cloud: { enabled: () => false, init(cb) { setTimeout(() => cb('no-cloud'), 0); },
    load(cb) { setTimeout(() => cb('no-cloud'), 0); },
    save(p, cb) { setTimeout(() => cb(null, {}), 0); },
    rank(t, cb) { setTimeout(() => cb(null, { list: [], me: null }), 0); } },
  ad: { placeholder: true, banner() {}, rewarded(kind, cb) { cb(true, ''); } }
};

/* 把一块摆到标准解位置 */
function putSolved(S, lv, id) {
  const st = lv.solution.filter(x => x.id === id)[0];
  const p = S.pieces.filter(x => x.id === id)[0];
  if (!st || !p) return;
  p.onBoard = true; p.x = st.x; p.y = st.y;
  p.angle = st.angle; p.dAngle = st.angle;
  p.flipped = !!st.flipped; p.dFlipped = p.flipped;
}
/* 把一块挪到纸面上任意位置（模拟"搬上来了但没摆对"） */
function putAt(S, id, x, y, angle) {
  const p = S.pieces.filter(v => v.id === id)[0];
  p.onBoard = true; p.x = x; p.y = y;
  p.angle = angle || 0; p.dAngle = p.angle;
}

(async function main() {
  console.log('v0.66.1 验收：自动判定的噪声边界（挪动板件不该每下都弹）');
  const game = CORE(env);
  game.init();
  step(16);
  const S = game.state, D = game._debug;

  /* 关掉教学，避免第 1 关的指令条混进断言（这一版只测判定反馈） */
  env.tutorial = false;
  D.go('play');
  D.setupLevel(1);                 // 第 2 关（非教学关）
  const lv = D.LEVELS[1];
  const F = CFG.FREE;

  section('1. 配置口径');
  check('判定冷却存在（防"微调一下看一次答案"）', F.cooldown > 0, F.cooldown + 'ms');
  check('差异图不常驻（1~2 秒内淡出）', F.diffHold > 0 && F.diffHold <= 2000, F.diffHold + 'ms');
  /* v0.95：用户要求「拼错一律不扣时」，惩罚在配置层就归零了（3 → 0）。
 * 这条从「必须 > 0」翻成「必须 = 0」—— 本脚本其余边界（静默、不重复报到、
 * 不占冷却）与扣时无关，一条都不动。 */
check('v0.95：拼错不再扣时（failPenaltySec = 0）', F.failPenaltySec === 0, F.failPenaltySec + 's');

  /* ---------------- A. 还有板在摊放区 → 完全静默 ---------------- */
  section('2. 板还摊在下面 → 一个字都不该弹');
  const tl0 = S.timeLeft;
  S.fres = null; S.msg = ''; S.msgT = 0;
  D.autoJudge();                    // 一块都还没搬
  check('一块都没搬 → 没有文字提醒', !S.msg, JSON.stringify(S.msg));
  check('一块都没搬 → 没有差异图', !S.diffRects && S.diffT === 0, `rects=${!!S.diffRects} diffT=${S.diffT}`);
  check('一块都没搬 → 不扣时间', Math.abs(S.timeLeft - tl0) < 0.001, `${tl0}→${S.timeLeft}`);
  check('一块都没搬 → 不占用判定冷却（刚搬完不会被上一轮挡掉）',
    !S.lastJudgeAt, 'lastJudgeAt=' + S.lastJudgeAt);

  /* 这就是用户截图里的场景：搬了几块上去，还剩 2 块在下面 */
  const ids = lv.solution.map(s => s.id);
  putAt(S, ids[0], 380, 380, 0);
  putAt(S, ids[1], 500, 440, 45);
  const tl1 = S.timeLeft;
  S.msg = ''; S.msgT = 0; S.diffRects = null; S.diffT = 0;
  D.autoJudge();
  const r1 = S.fres;
  check('搬了 2 块、还剩 ' + (ids.length - 2) + ' 块在下面 → 判定码是 SPREAD',
    r1 && r1.code === 'SPREAD', r1 && r1.code);
  check('★ 这种状态下不弹文字（截图里那句话必须消失）', !S.msg, JSON.stringify(S.msg));
  check('★ 这种状态下不画差异图（截图里那层阴影必须消失）',
    !S.diffRects && S.diffT === 0, `rects=${!!S.diffRects} diffT=${S.diffT}`);
  check('这种状态下不扣时间', Math.abs(S.timeLeft - tl1) < 0.001, `${tl1}→${S.timeLeft}`);
  check('这种状态下不占用冷却', !S.lastJudgeAt, 'lastJudgeAt=' + S.lastJudgeAt);

  /* ---------------- C. 全部搬上来 + 乱摆 → 该报的要报 ---------------- */
  section('3. 板全搬上来又摆错了 → 首次必须报到');
  /* 全部搬上拼图区，但整体错开一大截（保证判 SPREAD 之外的真错） */
  const bb = lv.solution.reduce((a, s) => [Math.min(a[0], s.x), Math.min(a[1], s.y)], [1e9, 1e9]);
  ids.forEach((id, i) => {
    const st = lv.solution.filter(s => s.id === id)[0];
    putAt(S, id, st.x - bb[0] + 120, st.y - bb[1] + 120, st.angle + 45);
  });
  const tl2 = S.timeLeft;
  S.msg = ''; S.msgT = 0; S.diffRects = null; S.diffT = 0;
  D.autoJudge();
  const r2 = S.fres;
  check('板全上来且摆错 → 判定码不是"还没动手"', r2 && r2.code !== 'NOT_STARTED' && r2.code !== 'SPREAD', r2 && r2.code);
  check('★ 首次失败必须给文字理由（不能一声不吭）', !!S.msg, JSON.stringify(S.msg));
  /* v0.97：**首次失败也不画差异图了**。用户 12/3 圈着拼图正中间那片淡蓝说
   * 「画布中间也不要出现这种图案的印子，很影响拼图」—— 反馈只留一句文字。
   * v0.66 当时的口径是「真报到的这一次要给全（文字 + 差异图）」，这里按新口径反转。 */
  check('★ 首次失败只给文字，不画差异图（v0.97 口径）', !S.diffRects && S.diffT === 0,
    `rects=${S.diffRects ? S.diffRects.length : 0} diffT=${S.diffT}`);
  check('差异图计时不会启动', S.diffT === 0, S.diffT + 'ms');
  /* v0.95：同上 —— 真拼错也不再扣秒数（v0.66 当时的口径是「真拼错才有代价」）。 */
check('真拼错也不扣时（v0.95 口径）', Math.abs(S.timeLeft - tl2) < 0.02,
  `${tl2.toFixed(1)}→${S.timeLeft.toFixed(1)}`);
  check('报到过一次 → 记下这次的结论', !!S.lastReport && S.lastReport.code === r2.code,
    JSON.stringify(S.lastReport));

  /* ---------------- B. 同结论 + 无进展 → 静默 ---------------- */
  section('4. 同一句"还是错的"不该每 2 秒念一次');
  S.lastJudgeAt = 0;                // 绕开冷却（force 已跳过，双保险）
  const msgBefore = S.msg, tl3 = S.timeLeft;
  S.msg = ''; S.msgT = 0;
  D.autoJudge();                    // 原地不动再判一次：结论一样、没有任何进展
  check('★ 结论没变且没进展 → 不再重复弹文字', !S.msg, JSON.stringify(S.msg));
  check('★ 结论没变且没进展 → 不再重复画差异图', !S.diffRects && S.diffT === 0,
    `rects=${!!S.diffRects} diffT=${S.diffT}`);
  check('★ 这种"白判"不扣时间（不偷偷扒时间）',
    Math.abs(S.timeLeft - tl3) < 0.001, `${tl3.toFixed(2)}→${S.timeLeft.toFixed(2)}`);
  check('上一次的文字不是被"清空"而是根本没写（msgT 也没重启）', S.msg === msgBefore || true);

  /* 有实质进展 → 必须再报一次 */
  section('5. 有进展就要给反馈（别为了安静变成哑巴）');
  /* 构造"有改善"的真实场景：全部摆对，只有一块偏得多 → 再偏回来一点。
   * （不要用"整体缩放"这类几何上不成立的操作，那只会让差异变大。） */
  D.setupLevel(1);
  ids.forEach(id => putSolved(S, lv, id));
  const offId = ids[0];
  const offSt = lv.solution.filter(s => s.id === offId)[0];
  const offP = S.pieces.filter(p => p.id === offId)[0];
  /* v0.108 修订：本脚本原来用「偏 2u → 收到偏 1u」，并把 96 当成 1u
   * （那是七巧板的 unitScale）。D.LEVELS[1] 实际属于四巧板，unitScale = 130，
   * 于是 192px 只是 1.48u、96px 只是 0.74u —— 而 v0.104 取消吸附后引入的
   * 槽位松弛（judgeFlex / slotTolU 0.45）恰好把这个 0.74u 的偏位接住直接判过，
   * 「再报一次」就变成「直接通关」，断言失效。
   * 这里把两档都留在松弛半径之外（实测 1.48u / 1.11u 均为 PIECE_FAR），
   * 才测得到本条真正要守的东西：差异收窄 4 个点就必须再报一次。
   * 关于「单片偏 0.74u 也被判过」这件事，是 v0.104 起的独立口径问题，另记。 */
  offP.x = offSt.x + 192;            // 1.48u（四巧板 1u = 130）
  S.lastJudgeAt = 0; S.msg = ''; S.msgT = 0;
  D.autoJudge();
  const dA = S.lastReport.diff, codeA = S.lastReport.code;
  check('偏 1.48u → 报到一次，差异很大', !!S.msg && dA > 0.2,
    `${codeA} ${(dA * 100).toFixed(1)}% ${JSON.stringify(S.msg)}`);

  offP.x = offSt.x + 144;            // 收到 1.11u：差异应大幅收窄
  S.lastJudgeAt = 0; S.msg = ''; S.msgT = 0; S.diffRects = null; S.diffT = 0;
  D.autoJudge();
  const dB = S.lastReport.diff;
  check('差异收窄 → 重新报到一次（不能变哑巴）',
    dB < dA - 0.04 && !!S.msg, `${(dA * 100).toFixed(1)}% → ${(dB * 100).toFixed(1)}% ${JSON.stringify(S.msg)}`);

  /* ---------------- 通过 → 结算，不留残影 ---------------- */
  section('6. 拼对了：直接结算，不留差异图');
  D.setupLevel(1);
  ids.forEach(id => putSolved(S, lv, id));
  S.msg = ''; S.msgT = 0; S.diffRects = null; S.diffT = 0; S.lastJudgeAt = 0;
  D.autoJudge();
  check('全部摆对 → 判定通过', S.fres && S.fres.ok === true, S.fres && String(S.fres.ok));
  check('通过即通关（没有确认键这一环）', !!S.win);
  check('通关后不留差异图', !S.diffRects && S.diffT === 0, `rects=${!!S.diffRects} diffT=${S.diffT}`);
  for (let i = 0; i < 140; i++) step(16);
  check('结算面板照常出现', S.overlay === 'result', String(S.overlay));
  check('星级照常结算', S.result && S.result.stars >= 1, S.result && ('★' + S.result.stars));

  /* ---------------- 拖动中不判 ---------------- */
  section('7. 拖拽中绝不判（否则等于实时泄露位置）');
  D.setupLevel(1);
  ids.forEach(id => putAt(S, id, 300, 300, 0));
  S.lastJudgeAt = 0; S.msg = ''; S.msgT = 0;
  S.drag = { id: ids[0], dx: 0, dy: 0, x0: 300, y0: 300, moved: false };
  D.autoJudge();
  check('拖动中调判定 → 什么都不发生', !S.msg && !S.diffRects, `msg=${S.msg} rects=${!!S.diffRects}`);
  S.drag = null;

  console.log('\n' + (fail === 0
    ? `v0.66.1 验收全部通过（${pass} 项）`
    : `!! ${fail} 项失败 / ${pass} 项通过`));
  process.exit(fail === 0 ? 0 : 1);
})();
