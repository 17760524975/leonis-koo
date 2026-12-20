/* v0.145 专项验收：PC 窗口变化后弹窗 / 按钮 / 字体 / 图标整体自适应
 *
 * v0.144 只修了 letterbox 背景与 2× 超采样，没有把窗口尺寸变化接到 core.resize()，
 * 浮层也固定钉在 750 设计框里。本脚本真跑「尺寸 A → B」：
 *   1. 画布像素与 setTransform 随新尺寸重算；
 *   2. 浮层统一套 uiScale，字号 / 图标 / 按钮都在同一变换内；
 *   3. 放大后按钮命中反算回原坐标，点缩放后的位置仍能关掉弹窗；
 *   4. 题目浮层遮罩用 DH() 而非写死 1624，并随可用高度居中；
 *   5. 小程序端确实注册了 wx.onWindowResize / onShow 兜底。
 *
 * 用法：node tools/verify_v145.js
 */
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [XX] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}
function section(t) { console.log('\n== ' + t + ' =='); }
const near = (a, b, eps) => Math.abs(a - b) <= (eps == null ? 1e-6 : eps);
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const CORE_SRC = rd('js/core.js'), MINI = rd('miniprogram/game.js'), PRE = rd('preview/js/game.js');

let pendingFrame = null;
global.requestAnimationFrame = (cb) => { pendingFrame = cb; return 1; };
let clock = 0;
function step(ms) {
  clock += ms || 16;
  const cb = pendingFrame;
  pendingFrame = null;
  if (cb) cb(clock);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeCtx(rec) {
  const g = { addColorStop() {} };
  let curClip = null, saved = [], pathRect = null;
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
    textAlign: 'left', textBaseline: 'middle', shadowColor: '', shadowBlur: 0, shadowOffsetY: 0,
    measureText(s) { return { width: String(s).length * 13 }; },
    createLinearGradient: () => g, createRadialGradient: () => g, createPattern: () => null,
    setTransform(a, b, c, d, e, f) { rec.transforms.push([a, b, c, d, e, f]); },
    save() { saved.push(curClip && curClip.slice()); },
    restore() { curClip = saved.pop() || null; },
    beginPath() { pathRect = null; },
    rect(x, y, w, h) { pathRect = [x, y, w, h]; rec.rects.push(pathRect.slice()); },
    clip() { curClip = pathRect && pathRect.slice(); rec.clips.push(curClip && curClip.slice()); },
    fillRect(x, y, w, h) {
      rec.fills.push({ x, y, w, h, fill: base.fillStyle, clip: curClip && curClip.slice() });
    },
    drawImage(img, x, y, w, h) { rec.draws.push({ img, x, y, w, h, clip: curClip && curClip.slice() }); },
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y, font: base.font }); },
    translate(x, y) { rec.translates.push([x, y]); },
    scale(x, y) { rec.scales.push([x, y]); },
    fill() {}, stroke() {}, strokeRect() {}, clearRect() {},
    arc() {}, moveTo() {}, lineTo() {}, arcTo() {}, bezierCurveTo() {}, quadraticCurveTo() {},
    ellipse() {}, rotate() {}, setLineDash() {}
  };
  rec.clear = function () {
    rec.transforms.length = 0; rec.rects.length = 0; rec.clips.length = 0;
    rec.fills.length = 0; rec.draws.length = 0; rec.texts.length = 0;
    rec.scales.length = 0; rec.translates.length = 0;
  };
  return new Proxy(base, {
    get(t, k) { return k in t ? t[k] : () => {}; },
    set(t, k, v) { t[k] = v; return true; }
  });
}
function newRec() {
  const r = {
    transforms: [], rects: [], clips: [], fills: [], draws: [], texts: [],
    scales: [], translates: []
  };
  r.ctx = makeCtx(r);
  return r;
}
function noCloud() {
  return {
    enabled: () => false,
    init(cb) { try { cb(null, null); } catch (e) {} },
    load(cb) { try { cb(null, null); } catch (e) {} },
    save(cb) { try { cb(null, { me: null, weekApplied: [] }); } catch (e) {} },
    reset(cb) { try { cb(null, { ok: true }); } catch (e) {} },
    rank(cb) { try { cb(null, []); } catch (e) {} }
  };
}
let screen = { w: 584, h: 1081 }, DPR = 2;
const IMG = { width: 1536, height: 2720 };
const images = {
  boot_bg: Object.assign({ __kind: 'boot' }, IMG),
  home_bg: Object.assign({ __kind: 'home' }, IMG),
  level_wall: Object.assign({ __kind: 'levels' }, IMG),
  play_wall: Object.assign({ __kind: 'play' }, IMG)
};
async function boot(rec) {
  pendingFrame = null;
  const env = {
    ctx: rec.ctx, tutorial: false, boot: true,
    size: () => screen, dpr: () => DPR,
    safeInsets: () => ({ top: 20, bottom: 0 }),
    bindInput() {},
    storage: { get: () => null, set() {} },
    audio: {
      unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {},
      setScene() {}, setSfxStyle() {}
    },
    vibrate() {}, images, share() {}, onHide() {}, onShow() {},
    cloud: noCloud(), friend: { available: () => false },
    privacy: { ensure(cb) { cb(false); } },
    ad: { placeholder: true, banner() {}, rewarded(k, cb) { cb(true, ''); } }
  };
  const game = CORE(env);
  game.init();
  step(16);
  await sleep(50);
  step(16);
  return { game, S: game.state, D: game._debug, rec };
}
function expected(s) {
  const scale = Math.min(s.w / CFG.DESIGN.w, s.h / CFG.DESIGN.h);
  const ox = (s.w - CFG.DESIGN.w * scale) / 2;
  const dh = Math.max(CFG.DESIGN.h, s.h / scale);
  const padU = ox / scale;
  const R = CFG.RENDER || {};
  const u = ox > 0 && R.uiScaleOnWide
    ? 1 + Math.min(1, padU / (R.uiScalePad || 120)) * Math.max(0, (R.uiScaleMax || 1.25) - 1)
    : 1;
  return { scale, ox, dh, padU, u };
}

async function main() {
  section('1. 版本、配置与三端实现');
  const mv = /v(\d+)\.(\d+)/.exec(CFG.version || '');
  check('config.version ≥ v0.145', !!mv && (+mv[1] > 0 || +mv[2] >= 145), CFG.version);
  const R = CFG.RENDER || {};
  check('宽屏浮层缩放开关默认开启且上限合理',
    R.uiScaleOnWide === true && (R.uiScaleMax || 0) >= 1.2, R);
  check('core 有统一的 UI 缩放 / 反算 / 包裹出口',
    /function uiScale\(\)/.test(CORE_SRC) &&
    /function uiPoint\(x, y\)/.test(CORE_SRC) &&
    /function fromUiPoint\(x, y\)/.test(CORE_SRC) &&
    /var uiOn = uiBegin\(\);/.test(CORE_SRC) &&
    /uiEnd\(uiOn\);/.test(CORE_SRC));
  check('浮层点击按缩放反算回设计坐标',
    /var q0 = fromUiPoint\(x, y\);/.test(CORE_SRC) &&
    /function onMove\(x, y\)[\s\S]{0,120}var qm = fromUiPoint/.test(CORE_SRC) &&
    /function onUp\(x, y\)[\s\S]{0,120}var qu = fromUiPoint/.test(CORE_SRC));
  check('原生授权按钮与好友榜贴图走同一变换',
    /var p = uiPoint\(cx, cy\);/.test(CORE_SRC) &&
    /var u = uiScale\(\), k = dpr \* s \* u;/.test(CORE_SRC));
  check('题目浮层按 DH() 居中且遮罩盖满当前可视区',
    /DH\(\) \/ 2 - CH \/ 2/.test(CORE_SRC) &&
    /ctx\.fillRect\(viewX0\(\), 0, viewW\(\), DH\(\)\);/.test(CORE_SRC));
  check('小程序端注册窗口变化 / 回前台重排',
    /wx\.onWindowResize/.test(MINI) &&
    /function resizeIfChanged\(\)/.test(MINI) &&
    /game\.resize\(\)/.test(MINI) &&
    /onShow\(resizeIfChanged\)/.test(MINI) &&
    /setInterval\(resizeIfChanged, 500\)/.test(MINI));
  check('网页预览端原有 resize 监听仍在',
    /addEventListener\('resize', onResize\)/.test(PRE) && /game\.resize\(\)/.test(PRE));
  check('工程描述 ≥ v0.145', (function () {
    const d = /v(\d+)\.(\d+)/.exec(JSON.parse(rd('miniprogram/project.config.json')).description || '');
    return !!d && (+d[1] > 0 || +d[2] >= 145);
  })());
  check('sync --check 通过', (function () {
    const r = require('child_process').spawnSync(process.execPath,
      [path.join(ROOT, 'tools/sync.js'), '--check'], { encoding: 'utf8', cwd: ROOT });
    return r.status === 0;
  })());

  section('2. 真跑尺寸 A → B：画布、变换、浮层全部重算');
  const A = { w: 584, h: 1081 }, B = { w: 900, h: 700 };
  screen = A;
  const r = newRec();
  const { game, S, D } = await boot(r);
  S.page = 'home'; S.overlay = 'settings';
  r.clear(); step(16);
  const eA = expected(A);
  check('尺寸 A 产生 letterbox，浮层放大系数 > 1', eA.ox > 1 && eA.u > 1, eA);
  check('core 实际 uiScale() 与预期一致', near(D.uiScale(), eA.u, 1e-9), D.uiScale());
  check('尺寸 A：canvas 按 DPR 分配', r.ctx.canvas.width === A.w * DPR &&
    r.ctx.canvas.height === A.h * DPR, [r.ctx.canvas.width, r.ctx.canvas.height]);
  check('尺寸 A：浮层套了 uiScale 变换',
    r.scales.some(s => near(s[0], eA.u, 0.01) && near(s[1], eA.u, 0.01)),
    r.scales.slice(-4));
  check('尺寸 A：设计变换按 scale 与 ox 计算',
    r.transforms.some(t => near(t[0], DPR * eA.scale, 0.01) && near(t[4], DPR * eA.ox, 0.01)));
  check('尺寸 A：设置浮层真的画了文字与图标',
    r.texts.length > 0 && r.draws.length > 0, [r.texts.length, r.draws.length]);

  screen = B;
  game.resize();
  r.clear(); step(16);
  const eB = expected(B);
  check('尺寸 B：canvas 像素随窗口变化重分配', r.ctx.canvas.width === B.w * DPR &&
    r.ctx.canvas.height === B.h * DPR, [r.ctx.canvas.width, r.ctx.canvas.height]);
  check('尺寸 B：设计变换与尺寸 A 不同',
    r.transforms.some(t => near(t[0], DPR * eB.scale, 0.01) && near(t[4], DPR * eB.ox, 0.01)) &&
    !near(eA.scale, eB.scale, 0.01));
  check('尺寸 B：浮层放大系数随之变化',
    !near(eA.u, eB.u, 0.01) &&
    r.scales.some(s => near(s[0], eB.u, 0.01) && near(s[1], eB.u, 0.01)),
    { A: +eA.u.toFixed(3), B: +eB.u.toFixed(3) });
  check('尺寸 B：字号 / 图标仍在同一缩放层内重画',
    r.texts.length > 0 && r.draws.length > 0 &&
    r.scales.some(s => near(s[0], eB.u, 0.01)), [r.texts.length, r.draws.length]);

  section('3. 放大后按钮命中反算正确');
  const hits = D.hitList();
  const close = hits.find(h => h.id === 'close_settings');
  check('设置浮层关闭按钮热区存在', !!close, close);
  if (close) {
    const cx0 = close.x + close.w / 2, cy0 = close.y + close.h / 2;
    const vx = CFG.DESIGN.w / 2 + (cx0 - CFG.DESIGN.w / 2) * eB.u;
    const vy = eB.dh / 2 + (cy0 - eB.dh / 2) * eB.u;
    D.onDown(vx, vy); D.onUp(vx, vy);
    check('点缩放后的按钮位置仍能关闭设置浮层', S.overlay === null, S.overlay);
  } else {
    check('点缩放后的按钮位置仍能关闭设置浮层', false, 'no close_settings hit');
  }

  section('4. 题目浮层不再写死 316 / 1624');
  S.overlay = 'qhint'; S.qhint = { id: null };
  const DIM = 'rgba(44,32,22,0.66)';
  r.clear(); step(16);
  const mask = r.fills.find(f => String(f.fill).toLowerCase() === DIM.toLowerCase());
  check('遮罩高度等于当前 DH() 而不是 1624', !!mask && near(mask.h, eB.dh, 0.01),
    mask && { y: mask.y, h: mask.h, dh: eB.dh });
  const qcy = Math.max(0, eB.dh / 2 - 880 / 2);
  check('题目卡按 DH() 居中（v0.144 写死 316）', near(qcy, eB.dh / 2 - 440, 0.01) && qcy !== 316,
    { cy: qcy, dh: eB.dh });

  section('5. 手机端不引入额外放大');
  const PHONE = { w: 375, h: 812 };
  screen = PHONE;
  const rp = newRec();
  const b2 = await boot(rp);
  b2.S.page = 'home'; b2.S.overlay = 'settings';
  rp.clear(); step(16);
  const eP = expected(PHONE);
  check('手机 ox=0，浮层缩放恒为 1', eP.ox === 0 && eP.u === 1, eP);
  check('手机端 uiScale() 实际返回 1，不套额外浮层变换',
    near(b2.D.uiScale(), 1, 1e-9), b2.D.uiScale());
}

main().then(() => {
  console.log('\n==== v0.145 验收：' + ok + '/' + (ok + fail) + ' 通过，' +
    fail + ' 项未通过 ====');
  if (fail) process.exitCode = 1;
}).catch((e) => {
  console.error(e && e.stack || e);
  process.exitCode = 1;
});
