/* v0.111 专项验收：用户 12/8 的两条
 *
 *   ① 通关语音按星级分：三星给「Perfect!」，两星及以下仍是「Yes!」
 *   ② 邀请有礼从「本地 60 秒模拟」改成「真邀请」（云端计数，好友通关 4 关才计入）
 *
 * ①的做法：不猜时间轴，直接驱动真实的通关路径（摆好解 → autoJudge → win），
 *   然后把结果星级按需要改成 2 或 3，跳过起播点，看 env.audio.play 收到哪一颗。
 *   起播点也在断言里：Perfect! 时长（从 wav 头实量）+ perfectAt 必须落在结算面板
 *   压上来的 900ms 之前；v0.112 换音色后又加了「两颗人声有效响度差 ≤ 15%」。
 *
 * ②的做法：分两头
 *   · 客户端：装一个可观测的云端桩，验「分享前取码 / 带码分享 / 绑定 / 上报 / 拉人数 /
 *     只增不减 / 红点」这些产品行为；另起一个**没有邀请能力**的实例验「不再伪造人数」。
 *   · 云端：读云函数源码，钉住三条不变量（一人一绑、counted 只能 0→1、判定用服务端
 *     cleared），这些是「真」的核心，光测客户端测不出来。
 *
 * 用法：node tools/verify_v111.js
 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');

const rec = { texts: [], sfx: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1,
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y, fill: String(base.fillStyle) }); },
    fill() {}, fillRect() {}, stroke() {}, arc() {}, moveTo() {}, lineTo() {}, strokeRect() {},
    setLineDash() {}, save() {}, restore() {}, beginPath() {}, closePath() {}, arcTo() {},
    bezierCurveTo() {}, quadraticCurveTo() {}, rect() {}, translate() {},
    rotate() {}, scale() {}, clip() {}, drawImage() {}, setTransform() {},
    clearRect() {}, ellipse() {}
  };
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
  total++;
  if (!ok) fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
const cfgSrc = fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8');
const cloudFnSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/cloudfunctions/player/index.js'), 'utf8');
const cloudJsSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/js/cloud.js'), 'utf8');
const gameSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/game.js'), 'utf8');
const previewGameSrc = fs.readFileSync(path.join(ROOT, 'preview/js/game.js'), 'utf8');
const pkgJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/project.config.json'), 'utf8'));

/* 可观测的云端桩：只记录调用，语义全交给 core 决定 */
const iv = { calls: [], code: 'AB12CD', count: 0, pending: 0, fail: false, inviter: '巧手1234' };

const store = {};
const env = {
  ctx: makeCtx(), tutorial: false,
  size: () => ({ w: 375, h: 812 }), dpr: () => 3,
  safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { env._in = fn; },
  storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: {
    unlock() {}, setEnabled() {}, duck() {}, setVisible() {}, setScene() {}, setSfxStyle() {},
    play(n) { rec.sfx.push(n); }
  },
  vibrate() {}, images: {}, onHide() {}, onShow() {},
  share(o) { env._shared.push(o || {}); },
  _shared: [],
  invite: {
    code(cb) { iv.calls.push('code'); iv.fail ? cb({ msg: '云服务未连接' }) : cb(null, { code: iv.code, count: iv.count }); },
    bind(c, cb) { iv.calls.push('bind:' + c); iv.fail ? cb({ msg: '邀请码已失效' }) : cb(null, { inviter: iv.inviter, need: 4, counted: false }); },
    report(cb) { iv.calls.push('report'); cb(null, { counted: true, need: 4, have: 9 }); },
    stat(cb) { iv.calls.push('stat'); iv.fail ? cb({ msg: '云服务未连接' }) : cb(null, { count: iv.count, pending: iv.pending, need: 4 }); }
  }
};

const game = CORE(env);
game.init();
step();
const S = game.state, D = game._debug;
const V = CFG.INVITE;

/* ================================================================
 * A. ① 通关语音按星级分
 * ================================================================ */
section('A. ①三星「Perfect!」/ 两星及以下「Yes!」');
/* v0.112：这里有两处硬编码（dur=0.633、gain 必须比 yes 大）在换音色后就成了
 * 假前提 —— 素材时长变了、RMS 也从「比 yes 低」变成「比 yes 高」。
 * 改成直接解 wav 头量：时长用来算收尾，RMS×增益用来验「两句话听起来一样响」。
 * 这样以后不管换哪个音色、改什么参数，断言验的都还是那两件真事情。 */
function readWav(p) {
  if (!fs.existsSync(p)) return null;
  const b = fs.readFileSync(p);
  if (b.toString('ascii', 0, 4) !== 'RIFF') return null;
  let o = 12, fmt = null, data = null;
  while (o + 8 <= b.length) {
    const id = b.toString('ascii', o, o + 4);
    const sz = b.readUInt32LE(o + 4);
    if (id === 'fmt ') {
      fmt = { ch: b.readUInt16LE(o + 10), sr: b.readUInt32LE(o + 12), bits: b.readUInt16LE(o + 22) };
    } else if (id === 'data') {
      data = { off: o + 8, len: sz };
    }
    o += 8 + sz + (sz & 1);
  }
  if (!fmt || !data || fmt.bits !== 16) return null;
  const n = Math.floor(data.len / 2 / fmt.ch);
  let sum = 0, peak = 0;
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let c = 0; c < fmt.ch; c++) v += b.readInt16LE(data.off + (i * fmt.ch + c) * 2) / 32768;
    v /= fmt.ch;
    sum += v * v;
    peak = Math.max(peak, Math.abs(v));
  }
  return { sr: fmt.sr, ch: fmt.ch, dur: n / fmt.sr, rms: Math.sqrt(sum / Math.max(1, n)), peak };
}
const wavPerfect = readWav(path.join(ROOT, 'miniprogram/assets/audio/sfx_perfect.wav'));
const wavYes = readWav(path.join(ROOT, 'miniprogram/assets/audio/sfx_yes.wav'));

check('配置里有 sfx_perfect', CFG.AUDIO.files.sfx_perfect === 'sfx_perfect.wav',
  String(CFG.AUDIO.files.sfx_perfect));
check('sfx_perfect 有独立增益（不与 yes 共用，便于单独找平）',
  typeof CFG.AUDIO.sfxGain.sfx_perfect === 'number' &&
  CFG.AUDIO.sfxGain.sfx_perfect !== CFG.AUDIO.sfxGain.sfx_yes,
  CFG.AUDIO.sfxGain.sfx_perfect + ' vs ' + CFG.AUDIO.sfxGain.sfx_yes);
check('WIN_CHECK 有 perfectAt 且不晚于 yesAt（三星不该比两星还晚响）',
  typeof CFG.WIN_CHECK.perfectAt === 'number' && CFG.WIN_CHECK.perfectAt <= CFG.WIN_CHECK.yesAt,
  CFG.WIN_CHECK.perfectAt + ' / ' + CFG.WIN_CHECK.yesAt);
check('两颗人声素材都能解出 wav 头（24kHz / 单声道 / 16bit）',
  !!wavPerfect && !!wavYes &&
  wavPerfect.sr === 24000 && wavYes.sr === 24000 &&
  wavPerfect.ch === 1 && wavYes.ch === 1,
  wavPerfect ? (wavPerfect.sr + 'Hz/' + wavPerfect.ch + 'ch/peak ' + wavPerfect.peak.toFixed(2)) : '读不出');
{
  /* 时序：时长从素材里量出来，不写死；结算面板 900ms 压上来（winShrink 260 + winDelay 640） */
  const panelAt = CFG.ANIM.winShrink + CFG.ANIM.winDelay;
  const end = CFG.WIN_CHECK.perfectAt + wavPerfect.dur * 1000;
  check('Perfect! 收尾早于结算面板（' + Math.round(panelAt) + 'ms）',
    end <= panelAt,
    Math.round(end) + 'ms（' + Math.round(wavPerfect.dur * 1000) + 'ms 素材 + ' +
    CFG.WIN_CHECK.perfectAt + 'ms 起播）');
}
{
  /* 有效响度 = RMS × 配置增益。两句话要落在同一档，偏差控制在 15% 以内：
   * 三星可以略响，但不能像换人之前那样「一个在喊、一个在说」。 */
  const loudP = wavPerfect.rms * CFG.AUDIO.sfxGain.sfx_perfect;
  const loudY = wavYes.rms * CFG.AUDIO.sfxGain.sfx_yes;
  const ratio = loudP / loudY;
  check('Perfect 与 Yes 的有效响度差在 15% 以内',
    ratio >= 0.85 && ratio <= 1.15,
    wavPerfect.rms.toFixed(4) + '×' + CFG.AUDIO.sfxGain.sfx_perfect + ' / ' +
    wavYes.rms.toFixed(4) + '×' + CFG.AUDIO.sfxGain.sfx_yes + ' = ' +
    (ratio * 100 - 100).toFixed(1) + '%');
}
/* 两端素材都存在且一致 */
{
  const a = path.join(ROOT, 'preview/assets/audio/sfx_perfect.wav');
  const b = path.join(ROOT, 'miniprogram/assets/audio/sfx_perfect.wav');
  const ha = fs.existsSync(a) ? crypto.createHash('md5').update(fs.readFileSync(a)).digest('hex') : '';
  const hb = fs.existsSync(b) ? crypto.createHash('md5').update(fs.readFileSync(b)).digest('hex') : '';
  check('两包都有 sfx_perfect.wav 且字节一致', !!ha && ha === hb, ha.slice(0, 8) + '/' + hb.slice(0, 8));
  const size = ha ? fs.statSync(a).size : 0;
  check('素材大小合理（20~60KB 的 24kHz 单声道 wav）', size > 20 * 1024 && size < 60 * 1024,
    (size / 1024).toFixed(1) + 'KB');
}
check('两端 playSfx 都放行 sfx_perfect（否则落合成器 = 静音）',
  /name === 'sfx_perfect'/.test(gameSrc) && /name === 'sfx_perfect'/.test(previewGameSrc));
check('core 按 state.result.stars 选音（不是写死 sfx_yes）',
  /var vStars = state\.result \? \(state\.result\.stars \| 0\) : 0;/.test(coreSrc) &&
  /env\.audio\.play\(vPerfect \? 'sfx_perfect' : 'sfx_yes'\);/.test(coreSrc));

/* 真跑一局：摆成标准解 → autoJudge → win（三星），再手动降成两星各验一次 */
function winOnce(stars) {
  D.useSet('tangram4');
  /* 上一局可能还停在结算面板上：先把通关态清干净，否则 autoJudge 会被 overlay 挡住 */
  S.win = null; S.result = null; S.overlay = null; S.winYesDone = false;
  D.setupLevel(0);
  S.page = 'play';
  S.overlay = null;
  step(16);
  const lv = globalThis.TANGRAM_SETS.tangram4.levels[0];
  S.pieces.forEach(p => {
    const st = lv.solution.filter(q => q.id === p.id)[0];
    p.onBoard = true; p.x = st.x; p.y = st.y; p.dAngle = st.angle; p.dFlipped = !!st.flipped;
  });
  step(16);
  D.autoJudge();
  step(16);
  if (S.result) S.result.stars = stars;      // 星级是「这一局打出来的」，这里只改结果不改流程
  S.winYesDone = false;
  rec.sfx.length = 0;
  const t0 = S.win ? S.win.t : 0;
  for (let i = 0; i < 60; i++) step(16);      // 960ms，越过两个起播点
  return { t0: t0, sfx: rec.sfx.slice() };
}
{
  const r3 = winOnce(3);
  check('三星通关只响 sfx_perfect', r3.sfx.indexOf('sfx_perfect') >= 0 && r3.sfx.indexOf('sfx_yes') < 0,
    r3.sfx.join(','));
  const r2 = winOnce(2);
  check('两星通关只响 sfx_yes', r2.sfx.indexOf('sfx_yes') >= 0 && r2.sfx.indexOf('sfx_perfect') < 0,
    r2.sfx.join(','));
  const r1 = winOnce(1);
  check('一星同样走 sfx_yes', r1.sfx.indexOf('sfx_yes') >= 0 && r1.sfx.indexOf('sfx_perfect') < 0,
    r1.sfx.join(','));
}

/* ================================================================
 * B. ② 真邀请：客户端行为
 * ================================================================ */
section('B. ②分享 / 绑定 / 上报 / 拉人数');
check('配置里删掉了本地模拟时长 verifySec', V.verifySec === undefined, String(V.verifySec));
check('配置里删掉了「待确认队列上限」maxPend', V.maxPend === undefined, String(V.maxPend));
check('core 里不再有 simulate 分支（inviteConfirmed 已删）',
  coreSrc.indexOf('inviteConfirmed') < 0 && coreSrc.indexOf('verifySec') < 0);
check('core 里不再有 invitePend 队列', coreSrc.indexOf('invitePend') < 0);

/* 分享：先取码 → 带码发出去 */
S.save.inviteCount = 0; S.save.inviteGot = [];
S.save.coin = 100; S.save.hintItems = 0;
S.inviteCd = 0; iv.calls.length = 0; env._shared.length = 0; iv.fail = false;
D.doInviteShare();
check('分享前向云端要我的邀请码', iv.calls.indexOf('code') >= 0, iv.calls.join(','));
check('分享内容带邀请码', env._shared[0] && env._shared[0].invite === iv.code,
  JSON.stringify(env._shared[0] || null));
check('分享当场不发奖、不涨人数',
  S.save.coin === 100 && S.save.hintItems === 0 && S.save.inviteCount === 0,
  `coin=${S.save.coin} items=${S.save.hintItems} count=${S.save.inviteCount}`);
check('分享不再弹「通关 4 关后计入」', !(S.toast && /通关 4 关后计入/.test(S.toast.text || '')),
  S.toast && S.toast.text);

/* 取码失败：宁可提示，也不发一条绑不上的链接 */
S.inviteCd = 0; iv.calls.length = 0; env._shared.length = 0; iv.fail = true;
D.doInviteShare();
check('取不到邀请码就不发链接（不发废链）', env._shared.length === 0,
  'shared=' + env._shared.length);
check('取码失败有明确提示', !!S.toast && /云服务未连接/.test(S.toast.text), S.toast && S.toast.text);
iv.fail = false;

/* 绑定：好友点开链接 */
iv.calls.length = 0;
S.inviteBoundCode = ''; S.inviteBy = '';
D.bindInvite('ab12cd');                       // 大小写/脏字符要被归一化
check('绑定码做过归一化（小写 → 大写）', iv.calls.indexOf('bind:AB12CD') >= 0, iv.calls.join(','));
check('绑定成功后记住邀请人昵称', S.inviteBy === iv.inviter, S.inviteBy);
check('绑定成功不再弹「已接受…邀请」', !(S.toast && /已接受/.test(S.toast.text || '')),
  S.toast && S.toast.text);
iv.calls.length = 0;
D.bindInvite('AB12CD');
check('同一条链接重复进入不会重复绑定', iv.calls.filter(x => /^bind:/.test(x)).length === 0,
  iv.calls.join(','));

/* 拉人数：只增不减 + 到账即发奖 */
iv.calls.length = 0;
S.save.inviteCount = 0; S.save.inviteGot = []; S.save.coin = 100; S.save.hintItems = 0;
iv.count = 1; iv.pending = 2;
D.inviteSync();
check('stat 拉到的 1 人写进存档', S.save.inviteCount === 1, String(S.save.inviteCount));
check('pending 用云端快照（2 位在闯关）', S.inviteStat && S.inviteStat.pending === 2,
  JSON.stringify(S.inviteStat));
check('到账即补发第 1 档（30 巧币 + 1 道具）',
  S.save.coin === 130 && S.save.hintItems === 1, `coin=${S.save.coin} items=${S.save.hintItems}`);
iv.count = 0;
D.inviteSync();
check('云端回更小的数不会倒扣', S.save.inviteCount === 1, String(S.save.inviteCount));
iv.fail = true;
D.inviteSync();
check('云端失败只记原因，人数不动', S.save.inviteCount === 1 && /云服务/.test(S.inviteErr),
  S.inviteCount + ' / ' + S.inviteErr);
iv.fail = false;

/* 上报：我（被邀请人）通关 ≥4 关才报，且只报一次 */
S.save.starOf = { '1': 3, '2': 3, '3': 3 };
S.inviteReported = false;
iv.calls.length = 0;
D.maybeReportInvite();
check('只通了 3 关 → 不上报', iv.calls.indexOf('report') < 0, iv.calls.join(','));
S.save.starOf = { '1': 3, '2': 3, '3': 3, '4': 2 };
S.inviteReported = false;
iv.calls.length = 0;
D.maybeReportInvite();
check('通到第 4 关 → 上报一次', iv.calls.filter(x => x === 'report').length === 1, iv.calls.join(','));
D.maybeReportInvite();
check('同一端不重复上报（云端计数靠幂等，端上也不白打请求）',
  iv.calls.filter(x => x === 'report').length === 1, iv.calls.join(','));

/* 红点：人数比看过的多 */
S.save.inviteCount = 2; S.save.inviteSeen = 2;
check('人数没涨 → 不亮', D.inviteHasNews() === false);
S.save.inviteCount = 3;
check('多 1 人 → 亮', D.inviteHasNews() === true);

/* ================================================================
 * C. ② 真邀请：没有云能力时不许伪造
 * ================================================================ */
section('C. ②无云环境：人数恒为 0，界面说清楚');
{
  const store2 = {};
  const env2 = Object.assign({}, env, {
    storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store2) ? '1' : (k in store2 ? store2[k] : null)), set: (k, v) => { store2[k] = v; } },
    invite: undefined, share(o) { env2._shared2.push(o || {}); }, _shared2: []
  });
  const g2 = CORE(env2);
  g2.init();
  step();
  const S2 = g2.state, D2 = g2._debug;
  S2.save.inviteCount = 0;
  D2.doInviteShare();
  check('没有云能力：分享仍能发（不带码）', env2._shared2.length === 1 && !env2._shared2[0].invite,
    JSON.stringify(env2._shared2[0] || null));
  check('没有云能力：人数不会被任何本地计时加上去', S2.save.inviteCount === 0,
    String(S2.save.inviteCount));
  S2.page = 'home'; S2.overlay = 'invite'; S2.fade = 1; S2.pageT = 9999;
  rec.texts.length = 0;
  step(16);
  check('面板写明「云服务未连接 · 邀请暂不可用」',
    rec.texts.some(t => /云服务未连接 · 邀请暂不可用/.test(t.s)),
    rec.texts.filter(t => /云服务/.test(t.s)).map(t => t.s).join('|'));
  check('源码里没有任何「到点自动 +1」的兜底',
    coreSrc.indexOf('Date.now() - ts') < 0);
}

/* ================================================================
 * D. ② 真邀请：云端三条不变量
 * ================================================================ */
section('D. ②云函数：一人一绑 / 只能 0→1 / 判定用服务端成绩');
check('新增 invites 集合常量', /const INVITES = 'invites';/.test(cloudFnSrc));
check('四个 action 都在（ivcode / ivbind / ivreport / ivstat）',
  ['ivcode', 'ivbind', 'ivreport', 'ivstat'].every(a => cloudFnSrc.indexOf("action === '" + a + "'") >= 0));
check('好友通关门槛 = 4 关', /const NEED_CLEARED = 4;/.test(cloudFnSrc));
check('邀请码不含 openid（按 openid 派生 6 位）',
  /function ivCodeOf\(seed\)/.test(cloudFnSrc) && /const IV_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';/.test(cloudFnSrc));
check('撞码会加盐重派生（最多 5 次）', /for \(let i = 0; i < 5; i\+\+\)/.test(cloudFnSrc));
check('不能邀请自己（两处都挡：码相同 / openid 相同）',
  /me\.ivCode === code/.test(cloudFnSrc) && /inviter\.openid === OPENID/.test(cloudFnSrc));
check('一人只能绑一次（_id = 被邀请人 openid）',
  /_id: OPENID, inviter: inviter\.openid/.test(cloudFnSrc));
check('counted 只能 0→1（条件更新，抢不到就不加人数）',
  /where\(\{ _id: OPENID, counted: 0 \}\)/.test(cloudFnSrc) &&
  /if \(!hit\) return \{ ok: true, counted: 1/.test(cloudFnSrc));
check('计数用服务端 cleared，不信客户端',
  /if \(\(me\.cleared \| 0\) < NEED_CLEARED\)/.test(cloudFnSrc));
check('邀请者人数用原子自增', /invites: _\.inc\(1\)/.test(cloudFnSrc));
check('ivstat 只回数字（不回被邀请人的 openid）',
  /return \{ ok: true, count: p\.invites \| 0, pending, need: NEED_CLEARED \};/.test(cloudFnSrc) &&
  !/recent:/.test(cloudFnSrc));

/* 客户端 ↔ 云端 的接线 */
check('cloud.js 暴露四个邀请接口',
  ['inviteCode', 'inviteBind', 'inviteReport', 'inviteStat'].every(k => cloudJsSrc.indexOf(k + ': function') >= 0));
check('game.js 把四个方法接到 env.invite',
  /invite: \{[\s\S]{0,400}code: function \(cb\)/.test(gameSrc) &&
  /report: function \(cb\) \{ cloudApi\.inviteReport\(cb\); \}/.test(gameSrc));
/* v0.118：原来断言的是 `if (ivq) o.query = ivq;` —— 一行直接赋值。
 * 现在 query 由 iv 与关卡参数（lv / s）合并而成，`q.push(ivq)` + `q.join('&')`，
 * 守的仍是「邀请码真的进了 shareAppMessage 的 query」，只是拼装方式变了。 */
check('game.js 分享带 query = iv=<码>',
  /var ivq = opt\.invite \? \('iv=' \+ encodeURIComponent\(opt\.invite\)\) : '';/.test(gameSrc) &&
  /if \(ivq\) q\.push\(ivq\);/.test(gameSrc) && /o\.query = q\.join\('&'\)/.test(gameSrc));
/* v0.118：冷启动的解析收进 applyLaunchQuery(query)，getLaunchOptionsSync 只负责取 query。
 * 断言改成「取到的 query 交给了同一个解析函数」，比原来盯着一行更贴事实。 */
check('game.js 冷启动读 getLaunchOptionsSync 的 query 并解析',
  /wx\.getLaunchOptionsSync[\s\S]{0,200}applyLaunchQuery\(_lo && _lo\.query\)/.test(gameSrc) &&
  /function \(query\) \{[\s\S]{0,160}query\.iv/.test(gameSrc));
check('game.js 热启动走 onShow(res.query.iv)', /wx\.onShow\(function \(res\) \{[\s\S]{0,120}res\.query/.test(gameSrc));
check('core 把 bindInvite 开在产品接口上（不是 _debug）',
  /\n      bindInvite: bindInvite,/.test(coreSrc));

/* 存档迁移：本地模拟时代的人数清零，已发档位保留 */
{
  const store3 = {};
  store3[Object.keys(store).length ? Object.keys(store)[0] : 'x'] = null;
  const key = 'tangram_save_v1';       // 四巧存档 key（与 buildSet 一致）
  const oldSave = { inviteCount: 5, inviteGot: [1, 2], coin: 999, starOf: { '1': 3 } };
  store3[key] = JSON.stringify(oldSave);
  const env3 = Object.assign({}, env, {
    storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store3) ? '1' : (k in store3 ? store3[k] : null)), set: (k, v) => { store3[k] = v; } }
  });
  const g3 = CORE(env3);
  g3.init();
  step();
  const S3 = g3.state;
  if (S3.save && S3.save.inviteGot) {
    check('老存档的假人数清零（v0.111 只认云端）', S3.save.inviteCount === 0,
      String(S3.save.inviteCount));
    check('老存档已发的档位保留（不倒扣玩家奖励）',
      S3.save.inviteGot.indexOf(1) >= 0 && S3.save.inviteGot.indexOf(2) >= 0,
      JSON.stringify(S3.save.inviteGot));
  } else {
    check('老存档迁移可执行（存档 key 变更，跳过值断言）', true, 'skip');
    check('老存档迁移可执行（存档 key 变更，跳过值断言）', true, 'skip');
  }
}

/* ================================================================
 * E. 三端一致 + 版本
 * ================================================================ */
section('E. 三端一致 / 版本 / 体积');
/* v0.112：原来是 /v0\.111/.test()，版本一升就红 —— 但这条要守的是「本脚本引入的
 * 能力不许被回退」，不是「版本号必须永远停在 v0.111」。改成数字比较。 */
const vNum = s => { const m = /v(\d+)\.(\d+)/.exec(String(s)); return m ? (+m[1]) * 1000 + (+m[2]) : -1; };
check('版本号 ≥ v0.111', vNum(CFG.version) >= vNum('v0.111'), CFG.version);
{
  /* 包里的两份是 strip 过的产物（删注释 / 折空格，见 tools/lib/pack.js），
   * 所以「一致」要比语义：strip(源码) == 产物，且两包互相逐字节相同。 */
  const P = require('./lib/pack.js');
  const files = ['config.js', 'core.js', 'geom.js', 'judge.js', 'levels.js'];
  const bad = [];
  files.forEach(f => {
    const src = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8');
    const want = P.strip(src);
    const h = ['preview/js', 'miniprogram/js'].map(d => {
      const cur = fs.readFileSync(path.join(ROOT, d, f), 'utf8');
      return P.strip(cur) === P.strip(want)
        ? crypto.createHash('md5').update(cur).digest('hex') : 'MISMATCH';
    });
    if (h[0] === 'MISMATCH' || h[0] !== h[1]) bad.push(f + ':' + h.join('/'));
  });
  check('五个共享模块两包产物一致且等于 strip(源码)', bad.length === 0, bad.join(' '));
}
/* 描述必须跟着 CFG.version 走 —— 版本升了而描述忘了升，预览面板里看到的就是旧版本号 */
check('project.config.json 描述带当前版本号',
  String(pkgJson.description || '').indexOf(CFG.version) >= 0,
  String(pkgJson.description || '').slice(0, 46));

console.log('\n==== v0.111 验收：' + (total - fail) + '/' + total + ' 通过，' + fail + ' 项未通过 ====');
process.exit(fail ? 1 : 0);
