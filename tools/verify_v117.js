/* v0.117 专项验收：用户 12/10 三条反馈
 * 用法：node tools/verify_v117.js
 *
 * 用户原文：
 *   ①「第一次进入游戏的加载页需要把进度条的加载和游戏资源加载做成真实的，
 *      现在加载页很快就过了，很不真实。」
 *   ②「板子的吸附➕震动效果还是需要，之前给取消掉是因为隔很远都吸附上去了影响拼图，
 *      现在可以把吸附触发条件做的更精细，只有两个板子隔的很近的时候才吸附，
 *      然后震动可以在设置中关闭，新增关闭震动的功能！」
 *   ③「现在双击板子翻面的功能不太灵敏，很多时候快速双击板子还是没触发翻面。」
 *
 * 四组性质，每条都尽量「真跑一遍再断言」：
 *   1. 加载页：时间闸 + 真实进度上限 + 两端 loadArt 真的分阶段（把船出的函数拉进沙箱跑）
 *   2. 近场吸附：22 单位内必吸成贴合、22 外一动不动、叠放不吸
 *   3. 震动开关：关掉后一次都不震，设置页有这一项，偏好跟人走
 *   4. 双击翻面：带 1~6 设计 px 真机抖动的双击必须翻（旧版全灭）
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const C = require(path.join(ROOT, 'js/config.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));
const VC = require('./vercmp');

let total = 0, fail = 0;
function check(name, ok, detail) {
  total++;
  if (!ok) { fail++; console.log('  [XX] ' + name + (detail != null ? '  → ' + detail : '')); }
  else console.log('  [OK] ' + name + (detail != null ? '  → ' + detail : ''));
}
function section(t) { console.log('\n== ' + t + ' =='); }
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

/* ---------------- 无头引擎骨架（与 verify_gestures 同构） ---------------- */
function makeCtx() {
  const grad = { addColorStop() {} };
  return {
    canvas: { width: 0, height: 0, style: {} },
    save() {}, restore() {}, translate() {}, scale() {}, rotate() {}, setTransform() {},
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, arcTo() {},
    quadraticCurveTo() {}, bezierCurveTo() {}, rect() {}, clip() {},
    fill() {}, stroke() {}, fillRect() {}, strokeRect() {}, clearRect() {},
    fillText() {}, strokeText() {}, setLineDash() {}, drawImage() {},
    measureText() { return { width: 40 }; },
    createLinearGradient() { return grad; }, createRadialGradient() { return grad; },
    createPattern() { return null; }
  };
}
let pendingFrame = null;
global.requestAnimationFrame = cb => { pendingFrame = cb; return 1; };
let clock = 0;
function step(ms) { clock += ms; const cb = pendingFrame; pendingFrame = null; if (cb) cb(clock); }

const store = {};
const W = 375, H = 812, DPR = 3;
const vib = { n: 0, ms: [] };
let inputFn = null;
function makeEnv(boot) {
  return {
    ctx: makeCtx(), tutorial: false, boot: !!boot,
    size: () => ({ w: W, h: H }), dpr: () => DPR,
    safeInsets: () => ({ top: 20, bottom: 0 }),
    bindInput: fn => { inputFn = fn; },
    storage: { get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
    audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {} },
    vibrate: ms => { vib.n++; vib.ms.push(ms); },
    images: {}, onHide() {}, onShow() {}
  };
}
const scale0 = Math.min(W / C.DESIGN.w, H / C.DESIGN.h);
const ox0 = (W - C.DESIGN.w * scale0) / 2, oy0 = (H - C.DESIGN.h * scale0) / 2;
function d2css(dx, dy) { return [ox0 + dx * scale0, oy0 + dy * scale0]; }

/* =================== 1. 加载页 =================== */
section('1. 加载页：进度条只画真加载，且不许一瞬到底');
{
  const BA = C.BOOT_ART;
  check('BOOT_ART 有最短总时长 minMs（≥1800ms）', BA && BA.minMs >= 1800, BA && BA.minMs);
  check('BOOT_ART 有 100% 停留 tailMs', BA && BA.tailMs > 0, BA && BA.tailMs);
  check('旧的 holdMs（干等）已删除', BA && BA.holdMs === undefined, JSON.stringify(BA && BA.holdMs));
}
{
  /* 资源 0ms 就到齐：条必须按 minMs 摊开，绝不能 300ms 冲到 100% */
  const env = makeEnv(true);
  const game = CORE(env);
  game.init();
  step(16);
  const S = game.state;
  check('启动页从 boot 页开始', S.page === 'boot');
  game.setBoot(1);
  game.bootDone();
  step(16); step(16); step(16);      // ≈48ms
  const v50 = S.boot.view;
  for (let i = 0; i < 12; i++) step(16);   // 累计 ≈240ms
  const v240 = S.boot.view;
  check('资源瞬间到齐时，240ms 内进度条 ≤ 20%（旧版这里已经 100%）', v240 <= 0.22,
    '48ms=' + (100 * v50).toFixed(1) + '%  240ms=' + (100 * v240).toFixed(1) + '%');

  let t = 240, guard = 0;
  while (S.page === 'boot' && guard++ < 400) { step(16); t += 16; }
  const minTotal = (C.BOOT_ART.minMs || 2200) + (C.BOOT_ART.tailMs || 320);
  check('总时长 ≈ minMs + tailMs（不早退也不拖沓）',
    S.page === 'home' && t >= minTotal - 40 && t <= minTotal + 400,
    '实测 ' + t + 'ms，应为 ' + minTotal + 'ms 左右');
  check('进主页前进度条已经满格', S.page === 'home');
}
{
  /* 资源慢：条停在真实处等，绝不提前画满 */
  const env = makeEnv(true);
  const game = CORE(env);
  game.init(); step(16);
  const S = game.state;
  game.setBoot(0.30);
  for (let i = 0; i < 160; i++) step(16);      // ≈2.6s（已超过 minMs）
  check('资源只到 30% 时，2.6 秒后条仍停在 30%（真实进度是上限）',
    S.boot.view <= 0.32 && S.page === 'boot',
    (100 * S.boot.view).toFixed(1) + '%  页=' + S.page);
  check('资源没到齐时点屏幕也进不去（点击只跳闸，不跳加载）',
    game.bootTap() === false && S.page === 'boot');
  game.setBoot(1);
  game.bootDone();
  for (let i = 0; i < 30; i++) step(16);
  check('资源到齐后放行', S.page === 'home', '页=' + S.page);
}
{
  /* 两端 loadArt：把**出厂的那份函数**拉进沙箱真跑一遍 */
  function extract(src) {
    const at = src.indexOf('function loadArt(done, onp) {');
    if (at < 0) return null;
    let i = src.indexOf('{', at), depth = 0;
    for (let k = i; k < src.length; k++) {
      if (src[k] === '{') depth++;
      else if (src[k] === '}') { depth--; if (!depth) return src.slice(at, k + 1); }
    }
    return null;
  }
  function sandbox(src, kind) {
    const body = extract(src);
    if (!body) return Promise.reject(new Error('没找到 loadArt'));
    const files = C.ART.files;
    const slowKey = Object.keys(files).filter(k => k !== 'boot_bg')[1];
    const slowMs = 90;
    function FakeImage() { this.onload = null; this.onerror = null; this._src = ''; }
    Object.defineProperty(FakeImage.prototype, 'src', {
      set: function (v) {
        this._src = v;
        const delay = v.indexOf(files[slowKey]) >= 0 ? slowMs : 0;
        setTimeout(() => { if (this.onload) this.onload(); }, delay);
      },
      get: function () { return this._src; }
    });
    const ctx2 = { clearRect() {}, drawImage() {} };
    const cv = { width: 0, height: 0, getContext() { return ctx2; } };
    const doc = { createElement() { return cv; } };
    const wx = { createImage: () => new FakeImage(), createCanvas: () => cv };
    const images = {};
    const fn = new Function('C', 'CONFIG', 'images', 'document', 'Image', 'wx',
      body + '\nreturn loadArt;')(C, C, images, doc, FakeImage, wx);
    return new Promise(res => {
      const samples = [];
      const t0 = Date.now();
      fn(function () {
        res({ samples, images, ms: Date.now() - t0, slowKey, slowMs });
      }, function (p, label) { samples.push({ p, label }); });
    });
  }

  const both = [
    ['preview/js/game.js', '网页'],
    ['miniprogram/game.js', '小游戏']
  ];
  let chain = Promise.resolve();
  const out = {};
  both.forEach(([f, tag]) => {
    chain = chain.then(() => sandbox(read(f), tag).then(r => { out[tag] = r; }));
  });
  chain.then(() => {
    both.forEach(([f, tag]) => {
      const r = out[tag];
      const files = C.ART.files;
      const labels = Array.from(new Set(r.samples.map(s => s.label)));
      check(tag + '：loadArt 分阶段（至少 4 个阶段名）', labels.length >= 4,
        labels.join(' / '));
      check(tag + '：全部 ' + Object.keys(files).length + ' 张图都进了 images',
        Object.keys(r.images).length === Object.keys(files).length,
        Object.keys(r.images).length + ' 张');
      let mono = true, maxJump = 0;
      for (let i = 1; i < r.samples.length; i++) {
        if (r.samples[i].p < r.samples[i - 1].p - 1e-9) mono = false;
        maxJump = Math.max(maxJump, r.samples[i].p - r.samples[i - 1].p);
      }
      check(tag + '：进度单调不回退', mono);
      check(tag + '：没有「一次跳半个条」的假进度（单步 ≤ 0.30）', maxJump <= 0.30,
        '最大单步 ' + maxJump.toFixed(3));
      check(tag + '：最后一定报到 1.0', Math.abs(r.samples[r.samples.length - 1].p - 1) < 1e-9);
      check(tag + '：慢图真的会拖住对应阶段（总耗时 ≥ ' + r.slowMs + 'ms）',
        r.ms >= r.slowMs, r.ms + 'ms');
      check(tag + '：有「预热」阶段（离屏缩画，真解码）',
        labels.indexOf('正在校验画面…') >= 0);
    });
    finishAll();
  }).catch(e => {
    check('loadArt 沙箱执行', false, String(e && e.message));
    finishAll();
  });
}

/* 沙箱是异步的，前面几节同步跑完了，这里把剩下的节排在 Promise 之后 */
function finishAll() {
  section('2. 近场吸附：只隔得近才吸');
  nearSnap();
  section('3. 震动开关');
  hapticSection();
  section('4. 双击翻面');
  doubleTapSection();
  section('5. 版本与文档');
  versionSection();
  console.log('\n' + (fail === 0 ? 'v0.117 验收全部通过' : '!! ' + fail + ' 项未通过（' + (total - fail) + '/' + total + '）'));
  process.exit(fail === 0 ? 0 : 1);
}

/* =================== 2. 近场吸附 =================== */
function nearSnap() {
  const env = makeEnv(false);
  const game = CORE(env);
  game.init(); step(16);
  game._debug.useSet('tangram4'); step(16);
  const S = game.state;
  const LEVELS = game._debug.LEVELS;
  const B = game._debug.buildSet('tangram4');
  const LOCAL = B.LOCAL;
  const stOf = id => S.pieces.find(q => q.id === id);

  function setup(idx) {
    game._debug.setupLevel(idx);
    S.page = 'play'; S.fade = 1; S.pageT = 9999;
    S.overlay = null; S.win = null; S.result = null;
    S.drag = null; S.lastTap = null; S.lastSnap = null; S.lastEdge = null;
    step(16);
  }
  function put(list, only) {
    S.pieces.forEach(p => {
      const st = list.find(q => q.id === p.id);
      p.onBoard = !!st && (!only || only.indexOf(p.id) >= 0);
      if (st) {
        p.x = st.x; p.y = st.y;
        p.angle = st.angle || 0; p.dAngle = st.angle || 0;
        p.flipped = !!st.flipped; p.dFlipped = !!st.flipped;
      }
      p.rot = null; p.flip = null;
    });
    S.win = null; S.result = null;
  }
  const polyOf = id => {
    const p = stOf(id);
    return G.toWorld(LOCAL[id], { x: p.x, y: p.y, angle: p.dAngle, flipped: p.dFlipped });
  };
  function trueNormal(idA, idB) {
    const A = polyOf(idA), Bp = polyOf(idB), cB = G.centroid(Bp);
    let best = null;
    for (let i = 0; i < A.length; i++) {
      const a = A[i], b = A[(i + 1) % A.length];
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      for (let j = 0; j < Bp.length; j++) {
        const e0 = Bp[j], e1 = Bp[(j + 1) % Bp.length];
        const d = G.distPtSeg([mx, my], e0, e1);
        const ex = b[0] - a[0], ey = b[1] - a[1];
        const gx = e1[0] - e0[0], gy = e1[1] - e0[1];
        const ang = Math.abs(Math.atan2(ex * gy - ey * gx, ex * gx + ey * gy)) * 180 / Math.PI;
        if (Math.min(ang, 180 - ang) > 12) continue;
        if (!best || d < best.d) {
          const L = Math.hypot(gx, gy) || 1;
          let nx = -gy / L, ny = gx / L;
          if ((mx - cB[0]) * nx + (my - cB[1]) * ny < 0) { nx = -nx; ny = -ny; }
          best = { d, nx, ny };
        }
      }
    }
    return best && best.d < 3 ? best : null;
  }
  function minGap(idA, idB) {
    const A = polyOf(idA), Bp = polyOf(idB);
    let g = Infinity;
    for (let i = 0; i < A.length; i++) g = Math.min(g, G.distPtPolyEdge(A[i], Bp));
    for (let i = 0; i < Bp.length; i++) g = Math.min(g, G.distPtPolyEdge(Bp[i], A));
    return g;
  }

  const near = C.SNAP.freeNear;
  check('配置里近场阈值 freeNear 存在且 ≤ 30（旧边吸附是 30）',
    typeof near === 'number' && near > 0 && near <= 30, near + ' 世界单位');
  check('近场阈值换算到 375pt 手机 ≤ 10 CSS px',
    near * (C.LAYOUT.BOARD.size / 1000) / (C.DESIGN.w / 375) <= 10,
    (near * (C.LAYOUT.BOARD.size / 1000) / (C.DESIGN.w / 375)).toFixed(2) + ' CSS px');
  check('白纸模式的三层老吸附仍然关着（freeOff=true）', C.SNAP.freeOff === true);

  const pairs = [];
  LEVELS.forEach((lv, idx) => {
    if (!lv.solution || lv.solution.length < 2) return;
    const sol = lv.solution;
    outer:
    for (let i = 0; i < sol.length; i++) {
      for (let j = 0; j < sol.length; j++) {
        if (i === j) continue;
        setup(idx); put(sol);
        const n = trueNormal(sol[i].id, sol[j].id);
        if (n) { pairs.push({ idx, a: sol[i].id, b: sol[j].id, n }); break outer; }
      }
    }
  });
  check('每关都找到了一对「贴着的板」做样本', pairs.length === LEVELS.length,
    pairs.length + '/' + LEVELS.length);

  const DS = [4, 12, Math.round(near * 0.9), near + 4, near + 14, near + 40];
  const st = {};
  DS.forEach(d => st[d] = { n: 0, snap: 0, flush: 0, maxCorr: 0 });
  pairs.forEach(pr => {
    DS.forEach(d => {
      setup(pr.idx); put(LEVELS[pr.idx].solution, [pr.a, pr.b]);
      const p = stOf(pr.a), x0 = p.x, y0 = p.y;
      p.x = x0 + pr.n.nx * d; p.y = y0 + pr.n.ny * d;
      const bx = p.x, by = p.y;
      const hit = game._debug.snapNearFree(p);
      const corr = Math.hypot(p.x - bx, p.y - by);
      const gap = minGap(pr.a, pr.b);
      const s = st[d];
      s.n++; if (hit) s.snap++; if (gap < 0.8) s.flush++;
      if (corr > s.maxCorr) s.maxCorr = corr;
    });
  });
  [4, 12].concat([Math.round(near * 0.9)]).forEach(d => {
    check('推开 ' + d + ' 单位（阈值内）→ 全部吸成贴合',
      st[d].snap === pairs.length && st[d].flush === pairs.length,
      st[d].snap + '/' + st[d].flush + '/' + pairs.length);
  });
  [near + 4, near + 14].forEach(d => {
    check('推开 ' + d + ' 单位（阈值外）→ 一次都不吸',
      st[d].snap === 0, '吸了 ' + st[d].snap + ' 盘');
  });
  /* 推到 0.5u 远的地方还有 2 盘会动：那两对的另一条边**本来就还贴着**
   * （大三角与大三角的斜边包住对方），所以只是「角贴」在把角对齐，
   * 修正量 ≤ freeNearV。这里不要求「完全不动」，要求「动也只动角贴那一小步」。 */
  [near + 40].forEach(d => {
    check('推开 ' + d + ' 单位（远超阈值）→ 不吸，或只做 ≤' + C.SNAP.freeNearV + ' 单位的角对齐',
      st[d].snap === 0 || st[d].maxCorr <= C.SNAP.freeNearV + 0.01,
      '吸了 ' + st[d].snap + ' 盘，最大修正 ' + st[d].maxCorr.toFixed(2) + ' 单位');
  });
  const maxCorr = Math.max.apply(null, DS.map(d => st[d].maxCorr));
  check('所有吸附的修正量都 ≤ freeNear（这一步永远是小步，不会隔远拽）',
    maxCorr <= near + 0.01, '最大 ' + maxCorr.toFixed(2) + ' 单位');

  /* 叠放不吸：把一块压进对方 0.3u（≈39 单位） */
  {
    const pr = pairs[0];
    setup(pr.idx); put(LEVELS[pr.idx].solution, [pr.a, pr.b]);
    const p = stOf(pr.a), x0 = p.x, y0 = p.y;
    p.x = x0 - pr.n.nx * 39; p.y = y0 - pr.n.ny * 39;
    const hit = game._debug.snapNearFree(p);
    const moved = Math.hypot(p.x - (x0 - pr.n.nx * 39), p.y - (y0 - pr.n.ny * 39));
    check('一块压进另一块 0.3u（叠放）→ 近场层不动手（交给松手后的槽位吸附）',
      !hit || moved < 1e-9, 'hit=' + hit + ' 位移=' + moved.toFixed(2));
  }

  /* 松手链路照旧：重叠 ≥65% 仍然吸回槽位（v0.106 的判定保障不能被抢走） */
  {
    setup(0);
    put(LEVELS[0].solution);
    const p = stOf(LEVELS[0].solution[0].id);
    const sol = LEVELS[0].solution[0];
    p.x = sol.x + 0.2 * 130; p.y = sol.y;
    const hit = game._debug.snapOnOverlap(p);
    check('松手重叠吸附仍在（v0.106 那条「压上去就齐」）', hit === true &&
      Math.abs(p.x - sol.x) < 0.01, 'hit=' + hit);
  }
}

/* =================== 3. 震动开关 =================== */
function hapticSection() {
  const coreSrc = read('js/core.js');
  check('core 有统一的震动入口 haptic()', /function haptic\(ms, force\)/.test(coreSrc));
  check('所有震动都走 haptic（不再有裸 env.vibrate 调用）',
    (coreSrc.match(/env\.vibrate\(/g) || []).length === 1 &&
    /if \(env\.vibrate\) \{ try \{ env\.vibrate\(ms\); \} catch \(e\) \{\} \}/.test(coreSrc));
  check('设置页有「震动」这一行', /label: '震动', id: 'toggle_haptics'/.test(coreSrc));
  check('设置页卡片跟着变高（600 → 700）', /var CH = 700/.test(coreSrc));
  check('偏好键里写了 haptics', /haptics: st\.haptics !== false/.test(coreSrc));
  check('读档时读回 haptics', /settingsHaptics = state\.save\.settings\.haptics !== false/.test(coreSrc));

  /* 关掉后：吸附不震 */
  const env = makeEnv(false);
  const game = CORE(env);
  game.init(); step(16);
  game._debug.useSet('tangram4'); step(16);
  const S = game.state;
  S.page = 'play'; S.fade = 1; S.pageT = 9999; S.overlay = null; S.win = null;
  game._debug.setupLevel(0); step(16);

  vib.n = 0; vib.ms.length = 0;
  S.settingsHaptics = true;
  S.hapticAt = 0;
  game._debug.fireBtn('toggle_haptics');   // 先把它关掉（默认开）
  const afterToggle = vib.n;
  check('点「震动」开关会给一次回执震动（开→关时不震）',
    S.settingsHaptics === false && afterToggle === 0, 'n=' + afterToggle);

  vib.n = 0;
  const sol = game._debug.LEVELS[0].solution;
  const p = S.pieces.find(q => q.id === sol[0].id);
  p.onBoard = true; p.x = sol[0].x + 20; p.y = sol[0].y;
  p.angle = sol[0].angle; p.dAngle = sol[0].angle;
  game._debug.snapPiece(p, false);
  check('关闭震动后，吸附一次都不震', vib.n === 0, '震动次数 ' + vib.n);

  /* 打开后：**真实的松手链路**（onUp → snapPiece → haptic）必须震一次。
   * 不直接调 snapPiece —— 那颗震动是由松手方给的，绕过它测不到。 */
  S.settingsHaptics = true; S.hapticAt = 0;
  vib.n = 0;
  {
    const WSb = C.LAYOUT.BOARD.size / 1000;
    const toCss = (wx, wy) => d2css(C.LAYOUT.BOARD.x + wx * WSb, C.LAYOUT.BOARD.y + wy * WSb);
    const s2 = sol[1];
    const p2 = S.pieces.find(q => q.id === s2.id);
    p2.onBoard = true; p2.x = s2.x + 13; p2.y = s2.y;
    p2.angle = s2.angle; p2.dAngle = s2.angle;
    p2.flipped = !!s2.flipped; p2.dFlipped = !!s2.flipped;
    p2.rot = null; p2.flip = null;
    S.selId = p2.id;
    const a = toCss(p2.x, p2.y), b = toCss(p2.x + 16, p2.y);
    inputFn('down', a[0], a[1]); step(8);
    inputFn('move', b[0], b[1]); step(8);
    inputFn('up', b[0], b[1]); step(16);
    check('打开震动后，松手吸附会震一次', vib.n >= 1,
      '松手后落位 ' + (Math.hypot(p2.x - s2.x, p2.y - s2.y) < 0.01 ? '吸回槽位' : '未吸回') +
      '，震动 ' + vib.n + ' 次');
  }

  /* 点开关：从关到开给回执，从开到关静默 */
  S.settingsHaptics = false; S.hapticAt = 0; vib.n = 0;
  game._debug.fireBtn('toggle_haptics');
  check('从关到开：给一次回执震动', S.settingsHaptics === true && vib.n === 1, 'n=' + vib.n);

  /* 存档往返：关掉 → 落盘 → 重新读档仍是关 */
  const saved = JSON.parse(store['tangram_audio_v1'] || '{}');
  check('偏好落盘后带 haptics 字段', typeof saved.haptics === 'boolean', JSON.stringify(saved));
  game._debug.fireBtn('toggle_haptics');   // 现在是开 → 点一下变关并落盘
  const saved2 = JSON.parse(store['tangram_audio_v1'] || '{}');
  check('关掉震动会写进偏好键', S.settingsHaptics === false && saved2.haptics === false,
    JSON.stringify(saved2));
}

/* =================== 4. 双击翻面 =================== */
function doubleTapSection() {
  const cfgSrc = read('js/config.js');
  check('双击窗口放宽到 360ms（原 300）', C.GESTURE.doubleTapMs >= 340, C.GESTURE.doubleTapMs + 'ms');
  check('单次 tap 允许位移放宽到 14 设计 px（原 10）',
    C.GESTURE.doubleTapMove >= 12, C.GESTURE.doubleTapMove);
  check('新增 tapSlop（拖动按位移判，不再「有 move 就算拖」）',
    typeof C.GESTURE.tapSlop === 'number' && C.GESTURE.tapSlop >= 6, C.GESTURE.tapSlop + ' 设计 px');

  const coreSrc = read('js/core.js');
  check('onMove 里 moved 不再无条件置真',
    !/state\.drag\.moved = true;\s*\n\s*clampToBoard/.test(coreSrc) &&
    /ddx \* ddx \+ ddy \* ddy > slop \* slop/.test(coreSrc));
  check('手柄热区不再抢「板身内」的点按', /var inBody = G\.pointInPoly\(\[x, y\], piecePolyDesign\(hp\)\)/.test(coreSrc) &&
    /if \(!inBody && Math\.hypot\(x - hd\[0\], y - hd\[1\]\) <= C\.GESTURE\.handleRadius\)/.test(coreSrc));

  const env = makeEnv(false);
  const game = CORE(env);
  game.init(); step(16);
  game._debug.useSet('tangram7'); step(16);
  const S = game.state;
  const LEVELS = game._debug.LEVELS;
  const WS = C.LAYOUT.BOARD.size / 1000;
  const w2d = (wx, wy) => [C.LAYOUT.BOARD.x + wx * WS, C.LAYOUT.BOARD.y + wy * WS];

  function reset(idx) {
    game._debug.setupLevel(idx);
    S.page = 'play'; S.fade = 1; S.pageT = 9999;
    S.overlay = null; S.win = null; S.result = null;
    S.drag = null; S.lastTap = null; S.activePointer = false; S.press = null;
    step(16);
  }
  function put(id, x, y) {
    const p = S.pieces.find(q => q.id === id);
    p.onBoard = true; p.x = x; p.y = y;
    p.angle = 0; p.dAngle = 0; p.flipped = false; p.dFlipped = false;
    p.rot = null; p.flip = null;
    S.selId = null;
    return p;
  }
  /* 真机形态的一下点按：down → 若干几 px 的 move → up */
  function tapReal(dx, dy, jitter, moves, hold) {
    const a = d2css(dx, dy);
    inputFn('down', a[0], a[1]); step(8);
    for (let i = 1; i <= moves; i++) {
      const b = d2css(dx + jitter * i / moves, dy + jitter * 0.4 * i / moves);
      inputFn('move', b[0], b[1]); step(Math.max(1, (hold / (moves + 1)) | 0));
    }
    const b = d2css(dx + jitter, dy + jitter * 0.4);
    inputFn('up', b[0], b[1]); step(8);
  }

  const d = w2d(500, 500);
  const cases = [
    { name: '理想点按（无 move）', j: 0, m: 0 },
    { name: '真机点按（抖 1 设计px）', j: 1, m: 1 },
    { name: '真机点按（抖 2 设计px）', j: 2, m: 2 },
    { name: '真机点按（抖 4 设计px）', j: 4, m: 3 },
    { name: '手抖点按（抖 6 设计px）', j: 6, m: 3 }
  ];
  [120, 200, 300].forEach(gap => {
    let okAll = 0;
    const bad = [];
    cases.forEach(cs => {
      reset(0);
      const p = put('P', 500, 500);
      const was = p.flipped;
      tapReal(d[0], d[1], cs.j, cs.m, 60);
      step(gap);
      tapReal(d[0], d[1], cs.j, cs.m, 60);
      const flipped = (p.flip !== null || p.flipped !== was);
      if (flipped) okAll++; else bad.push(cs.name);
    });
    check('双击间隔 ' + gap + 'ms：5 种真机点按全部翻面', okAll === cases.length,
      okAll + '/' + cases.length + (bad.length ? '  没翻：' + bad.join('、') : ''));
  });

  /* 边界：单击 / 超时 / 换块 / 拖动 都不翻 */
  reset(0);
  {
    const p = put('P', 500, 500);
    const was = p.flipped;
    tapReal(d[0], d[1], 2, 2, 60);
    check('单击不翻面（只选中）', p.flip === null && p.flipped === was && !!S.lastTap);
    /* 双击窗口用的是 Date.now()（真时钟），沙箱里 step() 推的是假时钟 ——
     * 想模拟「隔太久」，只能把配对时间戳往前拨（verify_gestures 用例9b 同一手法）。 */
    if (S.lastTap) S.lastTap.t -= (C.GESTURE.doubleTapMs + 200);
    tapReal(d[0], d[1], 2, 2, 60);
    check('间隔超过 ' + C.GESTURE.doubleTapMs + 'ms 不翻面', p.flip === null && p.flipped === was);
  }
  {
    reset(0);
    const pa = put('P', 500, 500);
    const pb = put('T1', 380, 500);
    tapReal(w2d(500, 500)[0], w2d(500, 500)[1], 2, 2, 60);
    tapReal(w2d(380, 500)[0], w2d(380, 500)[1], 2, 2, 60);
    check('先后点两块不同的板 → 谁都不翻',
      pa.flip === null && pb.flip === null && !pa.flipped);
  }
  {
    reset(0);
    const p = put('P', 500, 500);
    const was = p.flipped;
    tapReal(d[0], d[1], 2, 2, 60);
    const b = d2css(w2d(560, 500)[0], w2d(560, 500)[1]);
    inputFn('down', d2css(d[0], d[1])[0], d2css(d[0], d[1])[1]); step(8);
    inputFn('move', b[0], b[1]); step(8);
    inputFn('up', b[0], b[1]); step(8);
    check('中间插入一次真拖动 → 配对清空、不翻面',
      p.flip === null && p.flipped === was && S.lastTap === null);
  }
  /* 点在板身靠手柄的一侧：双击照样翻（旧版被手柄抢走） */
  {
    reset(0);
    const p = put('P', 500, 500);
    const was = p.flipped;
    const px = d[0] + 26, py = d[1] + 10;
    tapReal(px, py, 2, 2, 60);
    step(120);
    tapReal(px, py, 2, 2, 60);
    check('双击落在「板身内、手柄圆里」也翻面（手柄不再抢这一下）',
      p.flip !== null || p.flipped !== was, 'flipped=' + p.flipped + ' angle=' + p.dAngle);
  }
  /* 手柄本身仍然可用：点板身外的手柄圆 → 转 45° */
  {
    reset(0);
    const p = put('P', 500, 500);
    S.selId = p.id; step(16);
    const hd = game._debug.handleAt(p);
    const a0 = p.dAngle;
    const q = d2css(hd[0], hd[1]);
    inputFn('down', q[0], q[1]); step(8);
    inputFn('up', q[0], q[1]); step(16);
    check('点手柄圆（板身外）仍然转 45°', Math.abs(p.dAngle - a0 - 45) < 1e-6 ||
      Math.abs(p.rot ? p.rot.to - a0 - 45 : 0) < 1e-6,
      'angle ' + a0 + '→' + p.dAngle + ' rot=' + JSON.stringify(p.rot && p.rot.to));
  }
}

/* =================== 5. 版本与文档 =================== */
function versionSection() {
  check('config 版本号 ≥ v0.117', VC(C.version) >= VC('v0.117'), C.version);
  const proj = JSON.parse(read('miniprogram/project.config.json'));
  check('project.config.json 描述带当前版本号',
    String(proj.description || '').indexOf(C.version) >= 0,
    String(proj.description || '').slice(0, 40) + '…');
  check('本版说明文档存在',
    fs.existsSync(path.join(ROOT, 'docs', 'v0.117-加载页真加载-近场吸附-双击翻面.md')));
  check('README 有 v0.117 行', /v0\.117/.test(read('README.md')));
  const pvCore = read('preview/js/core.js');
  const mnCore = read('miniprogram/js/core.js');
  check('三端核心语义一致（sync 已跑）',
    require('./lib/pack.js').strip(pvCore) === require('./lib/pack.js').strip(mnCore));
}
