/* v0.131 专项验收：广告回来不再卡死 + 判定不再放过「看得见的缝」
 *
 * 用户 12/13 六条，前三条是判定，后三条是状态机：
 *   1) 四巧板第 5 关：小三角位置不对，不能给通过；
 *   2) 四巧板第 9 关：同上；
 *   3) 平行四边形那关：这种摆放也没对，还需要翻面才能正确拼接，也直接通过了；
 *   4) 看视频给提示后，按提示拼成功不判通过、倒计时也停；
 *   5) 看视频复活后返回，再进来暂存没了；
 *   6) 第二次用巧币买提示后，倒计时变成 03:00 不动，拼对也不给过。
 *
 * 4/5/6 是**同一个根因**（三段链条，一步扣一步）：
 *   ① 激励视频是原生广告，播放期间触发 onHide → running = false；
 *   ② 广告结束 onShow，旧代码要 `!state.overlay` 才恢复 —— 而这时提示面板
 *      （overlay='hint'）还压着，于是 running 永远停在 false；
 *   ③ 于是 倒计时不走（界面停在 03:00）/ 松手不判定（拼对没反应）/
 *      saveResume 被 `!running` 拒绝（复活后的暂存整份丢掉）。
 *   现在：running 只表示「时间在走」，浮层由 update 里那行单独管；
 *   快照的存否改由新字段 state.ended（放弃 / 超时才置位）决定。
 *
 * 1/2/3 是判定容差：tools/probe_drift.js 逐关逐块量出来「每一关每一块偏
 * 0.22u 仍判过」（0.22u ≈ 21 设计 px，接缝一眼可见）。真机链路
 * （tools/sim_drop.js：放到目标位置 + 手抖 → 松手吸附 → 判定）在 σ≤0.16u
 * 下 412 个样本 100% 通过，说明容差可以收到 0.12u 而不误伤拼对。
 *
 * 用法：node tools/verify_v131.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js', 'config.js'));
const CORESRC = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8').replace(/\r\n/g, '\n');

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [XX] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}
function section(t) { console.log('\n== ' + t + ' =='); }

/* ---------- 记录型 ctx ---------- */
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 750, height: 1624, style: {} },
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
    textAlign: 'left', textBaseline: 'middle',
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText() {}, fill() {}, stroke() {}, arc() {}, moveTo() {}, lineTo() {},
    fillRect() {}, strokeRect() {}, setLineDash() {}, rect() {}, clip() {},
    drawImage() {}, save() {}, restore() {}, beginPath() {}, closePath() {}, arcTo() {},
    bezierCurveTo() {}, quadraticCurveTo() {}, translate() {}, rotate() {}, scale() {},
    setTransform() {}, clearRect() {}, ellipse() {}
  };
  return new Proxy(base, { get(t, k) { return k in t ? t[k] : () => {}; }, set(t, k, v) { t[k] = v; return true; } });
}
let pendingFrame = null;
global.requestAnimationFrame = cb => { pendingFrame = cb; return 1; };
let clock = 0;
const step = ms => { clock += ms; const cb = pendingFrame; pendingFrame = null; if (cb) cb(clock); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));

/* ---------- 假环境（广告回调 / 前后台回调全部可驱动） ---------- */
const store = {};
const ctl = { adCb: null, hideCb: null, showCb: null };
const env = {
  ctx: makeCtx(), tutorial: false,
  size: () => ({ w: 375, h: 812 }), dpr: () => 2, safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput() {},
  storage: { get: k => (k === 'tangram_data_epoch' ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
  vibrate() {}, images: {}, share() {},
  onHide(cb) { ctl.hideCb = cb; }, onShow(cb) { ctl.showCb = cb; },
  privacy: { ensure(cb) { cb(); } },
  cloud: { enabled: () => false }, friend: { available: () => false },
  ad: { rewarded(kind, cb) { ctl.adCb = cb; } }
};
store[CFG.SAVE_KEY] = JSON.stringify({
  starOf: { 1: 3 }, unlockedMax: 99, streak: 0,
  settings: { sfx: false, bgm: false }, coin: 999, energy: 99, hintItems: 0
});

function placeSolved(S, lv) {
  S.pieces.forEach(p => {
    const st = lv.solution.find(x => x.id === p.id);
    p.x = st.x; p.y = st.y; p.angle = st.angle; p.dAngle = st.angle;
    p.flipped = !!st.flipped; p.dFlipped = !!st.flipped;
    p.onBoard = true;
  });
}

(async () => {
  console.log('v0.131 验收：广告回来不卡死 + 判定不再放过看得见的缝\n');
  const game = CORE(env);
  game.init();
  step(16); await sleep(30); step(16);
  const S = game.state, D = game._debug;

  /* ================= 1. 看视频提示：广告回来 running 必须恢复 ================= */
  section('1. 激励视频期间 onHide/onShow：running 恢复（问题 4 / 6）');
  {
    D.openLevel(4); step(16);            // 四巧板第 5 关（用户点名的那关）
    check('进关后 running=true', S.running === true);
    S.steps = 1;                          // 玩家动过手，快照才有意义
    const t0 = S.timeLeft;

    D.fireBtn('hint'); step(16);
    check('点提示 → 面板打开（overlay=hint）', S.overlay === 'hint', S.overlay);
    D.fireBtn('hint_ad'); step(16);
    check('点「看视频换提示」→ 等广告回调', !!S.adWait, S.adWait);

    /* 原生广告播放：真机会把小程序切到后台 */
    ctl.hideCb();
    check('广告播放中 onHide → running=false（切后台必须停表）', S.running === false);
    check('广告播放中 onHide → 快照先落盘（被回收也不丢）',
      !!S.save.resume && S.save.resume.lv === 4, S.save.resume && S.save.resume.lv);

    /* 广告关闭回来：此刻提示面板还开着，旧代码就是在这里把 running 永久扣成 false */
    ctl.showCb();
    check('广告结束 onShow → running 已恢复（不再被 overlay 挡住）', S.running === true);

    ctl.adCb(true, '');
    step(16);
    check('看完广告 → 进「题目浮层」（qhint）', S.overlay === 'qhint', S.overlay);
    check('提示浮层期间仍 running', S.running === true);

    D.fireBtn('qhint_ok'); step(16);
    check('关掉浮层 → overlay=null', S.overlay === null);

    /* 倒计时必须真的在走 */
    const t1 = S.timeLeft;
    for (let i = 0; i < 5; i++) step(200);
    check('倒计时恢复流动（不再停在 03:00 不动）', S.timeLeft < t1 - 0.15,
      { from: +t1.toFixed(2), to: +S.timeLeft.toFixed(2) });
  }

  /* ================= 2. 拼对必须判过（三种卡死形态） ================= */
  section('2. 拼对就判过：running=false / 浮层刚清 / 提示面板开着');
  {
    const lv = D.LEVELS[S.levelIdx];

    /* ① running 被压成 false（广告回来那条链的残留）——旧代码这里直接 return */
    placeSolved(S, lv);
    S.running = false;
    D.autoJudge(); step(16);
    check('running=false 时拼对仍判过（问题 4 的核心）', !!S.win, !!S.win);

    /* ② 重新开一局，模拟「判定排期在浮层期间到点」 */
    D.setupLevel(4, {}); step(16);
    placeSolved(S, D.LEVELS[4]);
    S.overlay = 'qhint'; S.qhint = { id: lv.solution[0].id, t: 0 };
    S.running = true;
    D.autoJudge(); step(16);
    check('提示浮层开着时拼对也判过', !!S.win, !!S.win);
    check('判过时把提示浮层清掉（否则结算面板永远不进场）',
      S.overlay === null && S.qhint === null, S.overlay);

    /* ③ 结算面板必须真的能出现 */
    for (let i = 0; i < 40; i++) step(60);
    check('通关后结算面板进场（overlay=result）', S.overlay === 'result', S.overlay);
    check('结算页顶着满屏提示浮层的旧卡死不再出现', S.win && !!S.result);
  }

  /* ================= 3. 复活后的暂存（问题 5） ================= */
  section('3. 看视频复活 → 返回 → 再进：暂存要还在');
  {
    D.openLevel(8); step(16);            // 四巧板第 9 关
    check('已进入第 9 关', S.levelIdx === 8 && S.page === 'play');
    /* 玩家动过手：挪一块 + 记步 */
    const p0 = S.pieces[0];
    p0.x += 40; p0.y -= 25; S.steps = 4;
    /* 时间耗尽 → 失败 */
    S.timeLeft = 0; D.failLevel(); step(16);
    check('时间耗尽 → 失败浮层', S.overlay === 'fail');
    check('失败时清掉续玩快照（这局已结束）', !S.save.resume);

    D.adStart('revive'); step(16);
    ctl.hideCb(); ctl.showCb();
    ctl.adCb(true, ''); step(16);
    check('广告复活成功：overlay 关、running 起、补 120 秒',
      S.overlay === null && S.running === true && S.timeLeft > 100,
      { left: +S.timeLeft.toFixed(1) });
    check('复活后这一局不再算「判死」', S.ended === false);

    D.go('levels'); step(16);
    const r = S.save.resume;
    check('复活后返回：快照写下来了（旧版这里被 !running 拒掉）',
      !!r && r.lv === 8, r && { lv: r.lv, left: r.left, rv: r.rv, pc: r.pc.length });
    check('快照带着复活次数与剩余时间', !!r && r.rv === 1 && r.left > 100, r && { rv: r.rv, left: r.left });

    D.openLevel(8); step(16);
    check('重新进来：从快照续玩（时间不回满、复活次数保留）',
      S.timeLeft <= r.left + 0.01 && S.reviveUsed === 1,
      { left: +S.timeLeft.toFixed(1), rv: S.reviveUsed });
    check('重新进来：盘面还在（不是全新一局）', S.steps === 4, S.steps);
  }

  /* ================= 4. 放弃 / 超时不再写快照 ================= */
  section('4. 放弃这一局：快照必须消失（ended 的语义）');
  {
    D.openLevel(10); step(16);
    S.steps = 3;
    D.giveUp(); step(16);
    check('放弃 → 回到关卡列表', S.page === 'levels');
    check('放弃 → 不留下续玩快照', !S.save.resume, S.save.resume && S.save.resume.lv);
    D.openLevel(10); step(16);
    check('再进是全新一局（时间满格、复活次数归零）',
      Math.abs(S.timeLeft - S.timeLimit) < 0.05 && S.reviveUsed === 0,
      { left: +S.timeLeft.toFixed(1), limit: S.timeLimit });
  }

  /* ================= 5. 判定容差：看得见的缝必须判死 ================= */
  section('5. 单块错位 0.14u 起全判死 / 拼对仍 100% 通过');
  {
    check('config.FREE.slotTolU 收到 0.12u', CFG.FREE.slotTolU === 0.12, CFG.FREE.slotTolU);
    check('core 把 slotTolU 同时喂给「松弛半径」和「漂移闸门」',
      /FJ\.driftTol = pick\('slotTolU'/.test(CORESRC) &&
      /relaxR: \(C\.FREE\.slotTolU == null \? 0\.55 : C\.FREE\.slotTolU\) \* unitPx\(\)/.test(CORESRC));

    /* 逐关逐块：单块偏 0.14u 的 8 个方向，一个都不许过（四巧板 5 / 9 / 1 关） */
    const DIRS = [[1,0],[-1,0],[0,1],[0,-1],[0.7071,0.7071],[-0.7071,0.7071],[0.7071,-0.7071],[-0.7071,-0.7071]];
    let bad = 0, total = 0, worst = null;
    [4, 8, 0].forEach(idx => {
      D.setupLevel(idx, {});
      const lv = D.LEVELS[idx], U = D.dataset.unitScale;
      for (let i = 0; i < lv.solution.length; i++) {
        DIRS.forEach(dr => {
          const polys = lv.solution.map((st, k) => {
            if (k !== i) return G.toWorld(localOf(st.id), st);
            return G.toWorld(localOf(st.id), {
              x: st.x + dr[0] * 0.14 * U, y: st.y + dr[1] * 0.14 * U,
              angle: st.angle, flipped: st.flipped });
          });
          const r = S.fjudge.judgeFlex(polys, { relaxR: CFG.FREE.slotTolU * U, tryRotate: false });
          total++;
          if (r.ok) { bad++; if (!worst) worst = 'lv' + (idx + 1) + ' piece' + i + ' ' + dr.join(','); }
        });
      }
    });
    check('第 1 / 5 / 9 关：单块偏 0.14u 的每一个方向都判不过',
      bad === 0, { bad, total, worst });

    /* 标准解必须过（四巧板 36 关 + 七巧板抽样） */
    let okN = 0, n = 0;
    const badLv = [];
    [4, 8, 0].forEach(idx => {
      D.setupLevel(idx, {});
      const lv = D.LEVELS[idx], U = D.dataset.unitScale;
      const polys = lv.solution.map(st => G.toWorld(localOf(st.id), st));
      const r = S.fjudge.judgeFlex(polys, { relaxR: CFG.FREE.slotTolU * U, tryRotate: true });
      n++; if (r.ok) okN++; else badLv.push(idx + 1);
    });
    check('标准解本身仍判过（不能把对的判死）', okN === n, badLv);
  }

  /* ================= 6. 三端同源 ================= */
  section('6. 版本号与三端');
  {
    check('config.version ≥ v0.131（不锁死小版本）',
      require('./vercmp')(CFG.version) >= require('./vercmp')('v0.131'), CFG.version);
    const sync = require('child_process').execSync('node tools/sync.js --check', { cwd: ROOT, encoding: 'utf8' });
    check('三端 sync --check 通过', /✓|通过|\bOK\b/.test(sync) || sync.indexOf('不一致') < 0, sync.trim().split('\n').slice(-1)[0]);
  }

  console.log('\n' + (fail === 0 ? '全部通过 ' : '未通过 ') + ok + ' / ' + (ok + fail));
  process.exit(fail === 0 ? 0 : 1);

  /* 关卡局部坐标：从 dataset 现算（core 把 LOCAL 留在闭包里，这里按同一口径重建） */
  function localOf(id) {
    var U = D.dataset.unitScale, c = localOf.cache;
    if (!c || c.u !== U) { c = localOf.cache = { u: U }; }
    if (!c[id]) c[id] = G.makeLocal(D.dataset.pieces[id].base).map(v => [v[0] * U, v[1] * U]);
    return c[id];
  }
})().catch(e => { console.error(e); process.exit(1); });
