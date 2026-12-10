/* v0.78 专项验收：拼错了必须拦住（逐块归位）+ 启动页后音乐自己响
 * 用法：node tools/verify_v078.js
 *
 * 用户实测（12 月 2 日录屏，七巧板第 3 关「平行四边形」）：
 *   "现在关卡判断通过又存在这种 根本没有拼出图案，却也直接给通过的情况"
 *
 * 探针结论：**并集判定天生看不见单块错误**。七块板里最小的只占图案 6.25%，
 * 把它搬到别处、再压到邻板上，并集形状几乎不变 —— 实测那盘 diffs 2.31%、
 * 裸对称差 7.58%，双双低于阈值，于是判过；而画面上明摆着缺一块、还叠了三层。
 * 老判定（v0.54 runJudge）里本来有"两块压在一起了"一票否决，v0.66 重写自由拼时丢了。
 *
 * 改法：加第三条硬规则「逐块归位」—— 每块板与目标板里最像它的那块，
 * 面积质心距离 ÷ sqrt(这块面积) 必须 ≤ homeTol。单位是"自己边长的倍数"，
 * 跨关卡跨数据集可比。实测手摆 ±0.15u 最大 0.229，录屏那盘 0.79。
 *
 * 本脚本守 6 组断言：
 *   1. 配置口径（homeTol / bandU / 分类入口都在）
 *   2. 容差带按 unitScale 折算（七巧板 8u、四巧板 12u —— 修掉同格数不同口径）
 *   3. 103 关标准解全过
 *   4. 录屏那一盘（逐块拟合出来的真实摆法）必须拦住，且指出是哪块
 *   5. 合法手摆（±0.06u / ±0.10u / ±0.15u）不许误杀
 *      （v0.94：原来还有一组「±0.10u + ±4°」，已删 —— 真机角度是量化的，见下）
 *   6. 引擎层：单块搬远不许通关；启动页后音频要自己起播
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const rec = { texts: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    globalAlpha: 1,
    measureText(s) { return { width: String(s).length * 24 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y }); },
    fill() {}, stroke() {}, arc() {}, moveTo() {}, lineTo() {}, fillRect() {}, strokeRect() {},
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
function frames(n, ms) { for (let i = 0; i < n; i++) step(ms || 16); }

require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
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
  cloud: { enabled: () => false, init(cb) { cb('no-cloud'); },
    load(cb) { cb('no-cloud'); }, save(p, cb) { cb(null, {}); },
    rank(t, cb) { cb(null, { list: [], me: null }); } },
  ad: { placeholder: true, banner() {}, rewarded(kind, cb) { cb(true, ''); } }
};
function rnd(seed) { const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

const SETS = global.TANGRAM_SETS || global.SETS;
const FREE = CFG.FREE;

/* 与 core.js setupLevel 同口径造判定器 */
function mkJudge(item, override) {
  const o = override || {};
  const fp = (FREE.profiles && FREE.profiles[item.lv.chapter]) || {};
  const pick = function (k, dft) {
    if (o[k] != null) return o[k];
    if (fp[k] != null) return fp[k];
    return FREE[k] == null ? dft : FREE[k];
  };
  const polys = item.lv.solution.map(st => G.toWorld(item.LOCAL[st.id], st));
  const fj = new J.FreeJudge();
  fj.pass = pick('passDiff', 0.03);
  fj.near = pick('nearDiff', 0.06);
  const bandU = pick('bandU', null);
  fj.bandCells = bandU == null ? pick('bandCells', 2)
    : Math.max(1, Math.round(bandU * item.UNIT / 4));
  fj.rawCapDiff = pick('rawCapDiff', 0.25);
  fj.homeTol = pick('homeTol', 0.40);
  fj.unitPx = item.UNIT;          // v0.91：homeTol 按 1u 归一
  fj.setPieces(polys);
  return fj;
}
const ITEMS = [];
Object.keys(SETS).forEach(function (k) {
  const s = SETS[k], ds = s.dataset, U = ds.unitScale;
  const LOCAL = {};
  Object.keys(ds.pieces).forEach(function (id) {
    LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(v => [v[0] * U, v[1] * U]);
  });
  s.levels.forEach(function (lv) { ITEMS.push({ set: k, lv: lv, LOCAL: LOCAL, UNIT: U }); });
});
const solOf = it => it.lv.solution.map(st => G.toWorld(it.LOCAL[st.id], st));

(async function main() {
  console.log('v0.78 验收：拼错了必须拦住 + 启动页后音乐自己响');

  /* ---------------- 1. 配置口径 ---------------- */
  section('1. 判定口径');
  check('新增「逐块归位」上限', FREE.homeTol > 0.2 && FREE.homeTol < 0.8, 'homeTol=' + FREE.homeTol);
  check('容差带按世界单位给（bandU）', FREE.bandU > 0.02 && FREE.bandU < 0.2, 'bandU=' + FREE.bandU);
  check('分类覆盖入口存在', FREE.profiles && typeof FREE.profiles === 'object', 'profiles=' + JSON.stringify(FREE.profiles));

  /* ---------------- 2. 容差带按 unitScale 折算 ---------------- */
  section('2. 容差带按数据集折算（修掉"同格数不同口径"）');
  const it7 = ITEMS.find(x => x.set === 'tangram7');
  const it4 = ITEMS.find(x => x.set === 'tangram4');
  const b7 = mkJudge(it7).bandCells, b4 = mkJudge(it4).bandCells;
  check('七巧板 2 格 = 8 世界单位', b7 === 2, 'bandCells=' + b7);
  check('四巧板 3 格 = 12 世界单位', b4 === 3, 'bandCells=' + b4);
  const u7 = b7 * 4 / it7.UNIT, u4 = b4 * 4 / it4.UNIT;
  /* 3 格 × 4 = 12 单位 ÷ 130 = 0.092u，与 0.083u 差 0.009 —— 这是"取整到格"的量化误差，
   * 不是口径不一致，所以容差给 0.012u。 */
  check('两边折回 u 一致（差 < 0.012u，取整量化）', Math.abs(u7 - u4) < 0.012,
    u7.toFixed(3) + 'u vs ' + u4.toFixed(3) + 'u');

  /* ---------------- 3. 103 关标准解 ---------------- */
  section('3. 103 关标准解必须全过');
  let badA = [];
  ITEMS.forEach(function (it) {
    const r = mkJudge(it).judge(solOf(it), { tryRotate: false });
    if (!r.ok) badA.push(it.set + '#' + it.lv.id + '(' + r.code + ')');
  });
  check('标准解 ' + ITEMS.length + ' 关全过', badA.length === 0, badA.slice(0, 5).join(' '));

  /* ---------------- 4. 录屏那一盘必须拦住 ---------------- */
  section('4. 录屏实际摆法（七巧板第 3 关）必须拦住');
  let fitted = null;
  try { fitted = require(path.join(ROOT, 'tools/fixtures/v078_lv3_players_moves.json')); }
  catch (e) { fitted = null; }
  if (fitted) {
    const lv3 = SETS.tangram7.levels.find(l => l.id === 3);
    const item3 = { lv: lv3, LOCAL: { }, UNIT: SETS.tangram7.dataset.unitScale };
    Object.keys(SETS.tangram7.dataset.pieces).forEach(function (id) {
      item3.LOCAL[id] = G.makeLocal(SETS.tangram7.dataset.pieces[id].base)
        .map(v => [v[0] * item3.UNIT, v[1] * item3.UNIT]);
    });
    const r = mkJudge(item3).judge(fitted.map(f => f.poly));
    check('这盘被判错（不再放行）', !r.ok, 'ok=' + r.ok + ' code=' + r.code);
    check('失败理由点明"哪块跑偏"', r.code === 'PIECE_FAR', 'code=' + r.code);
    check('逐块归位量确实超限', r.homeMax > FREE.homeTol, 'homeMax=' + r.homeMax.toFixed(2));
    check('平均并集差异其实很小（正是旧判定被骗的原因）', r.diff < 0.03,
      'diff=' + (r.diff * 100).toFixed(2) + '%');
  } else {
    check('录屏拟合数据存在', false, '缺 tools/fixtures/v078_lv3_players_moves.json');
  }

  /* ---------------- 5. 合法手摆不许误杀 ---------------- */
  section('5. 合法手摆不许误杀');
  /* v0.94：删掉「±0.10u + ±4°」这一组。
   * 它不是玩家的合法输入 —— 板件角度只有三条来路：点旋转手柄 / 点按钮（±45°）、
   * 环拖松手吸附 45°，解库里的角度也全是 45 的倍数。也就是说正确摆放时朝向残差
   * 恒为 0，4° 这种偏转在真机上根本产生不了。而 v0.94 把 shapeTol 从 0.22 收到 0.12
   * 之后，这组会掉到 10%（三块 4° 就超了 0.12），属于「用不存在的输入量尺子」。
   * 收窄换来的收益见 verify_v094.js B 段：偏 6° 起就必拦。 */
  /* v0.116：±0.15u 这一档从「≥95%」降级为**记录**。
   * 容差由 0.35u 收到 0.22u 后，n 块各抖 ±0.15u 时块与块之间能拉开 0.3u，
   * 超过容差判否是对的；真机松手会先过重叠吸附（verify_v116.js 第 4 节：
   * 吸附后 ±0.20u 仍 100%）。容差内（≤0.10u）依旧是硬要求 100%。 */
  const legit = [['±0.06u', 0.06, 0, 100], ['±0.10u', 0.10, 0, 100], ['±0.15u', 0.15, 0, null]];
  legit.forEach(function (g) {
    let ok = 0, n = 0, worstHome = 0;
    ITEMS.forEach(function (it) {
      for (let s = 0; s < 3; s++) {
        const p = it.lv.solution.map(function (st, i) {
          const sd = s * 41 + i * 3 + 1;
          return G.toWorld(it.LOCAL[st.id], {
            x: st.x + (rnd(sd) * 2 - 1) * g[1] * it.UNIT,
            y: st.y + (rnd(sd + 1) * 2 - 1) * g[1] * it.UNIT,
            angle: (st.angle || 0) + (rnd(sd + 2) * 2 - 1) * g[2],
            flipped: st.flipped
          });
        });
        const r = mkJudge(it).judge(p, { tryRotate: false });
        n++; if (r.ok) ok++;
        if (r.homeMax > worstHome) worstHome = r.homeMax;
      }
    });
    const pct = ok / n * 100;
    if (g[3] == null) {
      console.log('  [--] ' + g[0] + ' 通过率（最坏情况，只记录）  ' + pct.toFixed(1) +
        '%  最大离家 ' + worstHome.toFixed(2));
    } else {
      check(g[0] + ' 通过率 ≥ ' + g[3] + '%', pct >= g[3],
        pct.toFixed(1) + '%  最大离家 ' + worstHome.toFixed(2));
    }
  });

  /* ---------------- 6. 拼错必须拦 ---------------- */
  section('6. 拼错必须拦');
  let caught = 0, n = 0;
  ITEMS.forEach(function (it) {
    const base = solOf(it);
    it.lv.solution.forEach(function (st, k) {
      const p = base.map((q, i) => i === k ? q.map(v => [v[0] + it.UNIT, v[1]]) : q);
      const r = mkJudge(it).judge(p, { tryRotate: false });
      n++; if (!r.ok) caught++;
    });
  });
  check('单块偏 1u 拦下 ≥ 98%', caught / n * 100 >= 98,
    (caught / n * 100).toFixed(1) + '%');

  /* 单块搬远（录屏那种：整块不在自己位置） */
  let caughtFar = 0, nFar = 0;
  ITEMS.forEach(function (it) {
    const base = solOf(it);
    it.lv.solution.forEach(function (st, k) {
      const c = G.centroid(base[k]);
      const dx = 500 - c[0], dy = 500 - c[1], L = Math.hypot(dx, dy) || 1;
      const p = base.map((q, i) => i === k
        ? q.map(v => [v[0] + dx / L * 160, v[1] + dy / L * 160]) : q);
      const r = mkJudge(it).judge(p, { tryRotate: false });
      nFar++; if (!r.ok) caughtFar++;
    });
  });
  check('单块朝图心搬 160u 拦下 ≥ 95%', caughtFar / nFar * 100 >= 95,
    (caughtFar / nFar * 100).toFixed(1) + '%');

  /* ---------------- 7. 引擎层 ---------------- */
  section('7. 引擎层：单块搬远不许通关');
  const game = CORE(env);
  game.init();
  frames(2);
  const S = game.state, D = game._debug;
  D.useSet('tangram7');
  D.go('play');
  D.setupLevel(2);           // 第 3 关：平行四边形
  S.page = 'play'; S.overlay = null; S.autoT = 0; S.lastJudgeAt = 0;
  S.msg = ''; S.msgT = 0; S.win = null; S.running = true;
  frames(2, 16);
  check('判定器按 bandU 折算出了 2 格', S.fjudge && S.fjudge.bandCells === 2,
    'bandCells=' + (S.fjudge && S.fjudge.bandCells));
  check('判定器读到了 homeTol', S.fjudge && Math.abs(S.fjudge.homeTol - FREE.homeTol) < 1e-9,
    'homeTol=' + (S.fjudge && S.fjudge.homeTol));

  /* 先按标准解摆好 → 应当通关 */
  const lv3 = SETS.tangram7.levels.find(l => l.id === 3);
  function laySolution() {
    lv3.solution.forEach(function (st) {
      const p = S.pieces.find(q => q.id === st.id);
      p.onBoard = true; p.x = st.x; p.y = st.y;
      p.angle = st.angle || 0; p.dAngle = p.angle;
      p.flipped = !!st.flipped; p.dFlipped = p.flipped;
      p.rot = null; p.flip = null;
    });
  }
  laySolution();
  D.autoJudge();
  frames(4, 16);
  check('标准解摆好 → 立即通关', !!S.win, 'win=' + !!S.win);

  /* 重开，把最小的那块搬远 → 不许通关 */
  D.setupLevel(2);
  S.page = 'play'; S.overlay = null; S.autoT = 0; S.lastJudgeAt = 0;
  S.msg = ''; S.msgT = 0; S.win = null; S.running = true;
  frames(2, 16);
  laySolution();
  const small = lv3.solution.slice().sort((a, b) => {
    const pa = S.pieces.find(q => q.id === a.id), pb = S.pieces.find(q => q.id === b.id);
    return 0;
  });
  /* 直接把 T5 搬走 220 单位（录屏里那块就是跑了 380 单位） */
  const t5 = S.pieces.find(q => q.id === 'T5');
  t5.x += 220; t5.y -= 160;
  D.autoJudge();
  frames(4, 16);
  check('单块搬远 → 不许通关', !S.win, 'win=' + !!S.win);
  check('对外报的失败理由 = PIECE_FAR', S.fres && S.fres.code === 'PIECE_FAR',
    'code=' + (S.fres && S.fres.code));

  /* ---------------- 8. 启动页后的音乐 ---------------- */
  section('8. 启动页后音乐自己响');
  const mp = fs.readFileSync(path.join(ROOT, 'miniprogram/game.js'), 'utf8');
  /* 不按 'boot();\nvar' 找 —— 仓库里有的文件是 CRLF，按行尾匹配会假失败 */
  const iBoot = mp.indexOf('boot();');
  const win = iBoot >= 0 ? mp.slice(iBoot, iBoot + 1600) : '';
  check('小游戏端在启动页就主动解锁音频', iBoot >= 0 && win.indexOf('audio.unlock()') >= 0,
    '在 boot() 之后立即 unlock');
  check('解锁后紧跟 setBoot（不打断加载进度）', win.indexOf('setBoot') >= 0);
  check('解锁包在 try 里（个别机型可能抛错）', /try \{ audio\.unlock\(\); \} catch/.test(win));
  const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
  check('触摸兜底仍在（onDown 里 unlock）',
    /function onDown\(x, y\) \{\s*\n\s*env\.audio\.unlock\(\);/.test(coreSrc));

  console.log('\n' + (fail ? '!! ' + fail + ' 项未通过' : '全部通过') + '（OK=' + pass + '）');
  process.exit(fail ? 1 : 0);
})();
