/* v0.146 专项验收：PC 宽屏整屏铺满（无接缝 / 无漏遮罩）+ 多尺寸适配 + PC 交互
 *
 * 背景：v0.144/0.145 的做法是「主画面按 750 设计框 cover 一次 + 侧边再拉伸整张底图」，
 * 且浮层遮罩仍只画 750 设计框（uiScale 放大后仍盖不住两侧），PC 宽屏在弹窗打开时
 * 两侧会露出未压暗/不同比例的条带。v0.146 改为：
 *   1. 页面底图按完整可视区 [x0, x0+vw] 只 cover 画一次；启动页、主页、关卡页、对局页一致；
 *   2. 所有全屏遮罩 / 淡入 / 渐变兜底 / 粒子 / 彩带都铺到完整可视区；
 *   3. 原生授权按钮字号跟随浮层 uiScale；
 *   4. 多尺寸（竖屏 PC / 手机 / 平板 / 横屏）真跑，底图覆盖整屏、遮罩覆盖整屏、点击能命中。
 *
 * 用法：node tools/verify_v146.js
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
    clip() {
      /* 路径裁剪（rr / moveTo+lineTo）也要记为「有裁剪」，避免被误判成裁剪外绘制 */
      curClip = (pathRect && pathRect.slice()) || [-1, -1, -1, -1];
      rec.clips.push(curClip.slice());
    },
    fillRect(x, y, w, h) {
      rec.fills.push({ x, y, w, h, fill: String(base.fillStyle), clip: curClip && curClip.slice() });
    },
    drawImage(img) {
      let x, y, w, h;
      if (arguments.length >= 9) {
        x = arguments[5]; y = arguments[6]; w = arguments[7]; h = arguments[8];
      } else {
        x = arguments[1]; y = arguments[2]; w = arguments[3]; h = arguments[4];
      }
      rec.draws.push({ img, x, y, w, h, clip: curClip && curClip.slice() });
    },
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
  const r = { transforms: [], rects: [], clips: [], fills: [], draws: [], texts: [], scales: [], translates: [] };
  r.ctx = makeCtx(r);
  return r;
}
function noCloud() {
  return {
    enabled: () => false,
    init(cb) { try { cb(null, null); } catch (e) {} },
    load(cb) { try { cb(null, null); } catch (e) {} },
    save(p, cb) { try { cb(null, { me: null, weekApplied: [] }); } catch (e) {} },
    reset(cb) { try { cb(null, { ok: true }); } catch (e) {} },
    rank(tab, cb) { try { cb(null, { list: [], me: null }); } catch (e) {} }
  };
}
const IMG = { width: 1536, height: 2720 };
function makeImages() {
  return {
    boot_bg: Object.assign({ __kind: 'boot' }, IMG),
    home_bg: Object.assign({ __kind: 'home' }, IMG),
    level_wall: Object.assign({ __kind: 'levels' }, IMG),
    play_wall: Object.assign({ __kind: 'play' }, IMG)
  };
}
function expected(s) {
  const scale = Math.min(s.w / CFG.DESIGN.w, s.h / CFG.DESIGN.h);
  const dh = Math.max(CFG.DESIGN.h, s.h / scale);
  const ox = (s.w - CFG.DESIGN.w * scale) / 2;
  const padU = ox / scale;
  const x0 = -padU, vw = CFG.DESIGN.w + 2 * padU;
  const R = CFG.RENDER || {};
  const u = ox > 0 && R.uiScaleOnWide
    ? 1 + Math.min(1, padU / (R.uiScalePad || 120)) * Math.max(0, (R.uiScaleMax || 1.25) - 1)
    : 1;
  return { scale, dh, ox, padU, x0, vw, u };
}
function bgCover(rec, pic, e) {
  const clipped = rec.draws.filter(d => d.img === pic && !!d.clip);
  if (!clipped.length) return null;
  const d = clipped[0];
  const covers = d.x <= e.x0 + 0.01 && d.x + d.w >= e.x0 + e.vw - 0.01 &&
    d.y <= 0.01 && d.y + d.h >= e.dh - 0.01;
  const unclipped = rec.draws.some(x => x.img === pic && !x.clip);
  return covers && !unclipped ? d : null;
}
function maskCovers(rec, e, color) {
  const mask = String(color || CFG.COLORS.mask || '').toLowerCase();
  const fills = rec.fills.filter(f => f.fill.toLowerCase() === mask);
  if (!fills.length) return null;
  const bad = fills.filter(f => !(f.x <= e.x0 + 0.01 && f.x + f.w >= e.x0 + e.vw - 0.01 &&
    f.y <= 0.01 && f.y + f.h >= e.dh - 0.01));
  return bad.length ? null : fills[0];
}

async function boot(opts) {
  pendingFrame = null;
  const rec = opts.rec || newRec();
  const placed = { last: null };
  const sizeRef = opts.sizeRef || { sz: opts.size };
  const env = {
    ctx: rec.ctx, tutorial: false, boot: true,
    size: () => sizeRef.sz, dpr: () => (opts.dpr || 2),
    safeInsets: () => ({ top: 20, bottom: 0 }),
    bindInput() {},
    storage: { get: () => null, set() {} },
    audio: {
      unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {},
      setScene() {}, setSfxStyle() {}
    },
    vibrate() {}, images: opts.images || makeImages(), share() {}, onHide() {}, onShow() {},
    cloud: noCloud(), friend: { available: () => false },
    privacy: { ensure(cb) { cb(false); } },
    profile: opts.profile || undefined,
    ad: { placeholder: true, banner() {}, rewarded(k, cb) { cb(true, ''); } }
  };
  const game = CORE(env);
  game.init();
  step(16);
  await sleep(50);
  step(16);
  return { game, S: game.state, D: game._debug, rec, placed };
}

async function main() {
  section('1. 版本、配置与三端实现');
  const mv = /v(\d+)\.(\d+)/.exec(CFG.version || '');
  check('config.version ≥ v0.146', !!mv && (+mv[1] > 0 || +mv[2] >= 146), CFG.version);
  check('可视区几何字段已加入 view',
    /padU: 0, x0: 0, vw: C\.DESIGN\.w/.test(CORE_SRC) &&
    /view\.padU = view\.scale > 0 \? view\.ox \/ view\.scale : 0;/.test(CORE_SRC) &&
    /view\.vw = C\.DESIGN\.w \+ 2 \* view\.padU;/.test(CORE_SRC));
  check('页面底图按完整可视区单次 cover（不再两段式拉伸）',
    /function viewX0\(\)/.test(CORE_SRC) && /function viewW\(\)/.test(CORE_SRC) &&
    /var sc = Math\.max\(W \/ \(pic\.width \|\| 1\), bgh \/ \(pic\.height \|\| 1\)\) \* kb;/.test(CORE_SRC) &&
    /var dx = X0 \+ \(W - dw\) \/ 2/.test(CORE_SRC) &&
    !/function drawLetterboxBg/.test(CORE_SRC) &&
    !/fillRect\(0, 0, C\.DESIGN\.w, DH\(\)\)/.test(CORE_SRC));
  const maskUse = (CORE_SRC.match(/ctx\.fillRect\(viewX0\(\), 0, viewW\(\), DH\(\)\);/g) || []).length;
  check('全屏遮罩 / 淡入统一铺满完整可视区', maskUse >= 8, maskUse);
  check('启动页 cover 也按完整可视区',
    /var W = viewW\(\), X0 = viewX0\(\);[\s\S]{0,200}var sc = Math\.max\(W \/ \(pic\.width \|\| 1\), h \/ \(pic\.height \|\| 1\)\);/.test(CORE_SRC));
  check('原生授权按钮字号跟随浮层缩放',
    /r\.fontSize = Math\.round\(28 \* view\.scale \* uiScale\(\)\);/.test(CORE_SRC));
  check('窗口变化 / 回前台重排仍保留',
    /wx\.onWindowResize/.test(MINI) && /function resizeIfChanged\(\)/.test(MINI) &&
    /setInterval\(resizeIfChanged, 500\)/.test(MINI) && /addEventListener\('resize', onResize\)/.test(PRE));
  check('工程描述 ≥ v0.146', (function () {
    const d = /v(\d+)\.(\d+)/.exec(JSON.parse(rd('miniprogram/project.config.json')).description || '');
    return !!d && (+d[1] > 0 || +d[2] >= 146);
  })());
  check('sync --check 通过', (function () {
    const r = require('child_process').spawnSync(process.execPath,
      [path.join(ROOT, 'tools/sync.js'), '--check'], { encoding: 'utf8', cwd: ROOT });
    return r.status === 0;
  })());

  section('2. 多尺寸真跑：底图铺满整屏、只画一次、无裁剪外叠画');
  const SIZES = [
    { w: 584, h: 1081, label: 'PC 竖屏（用户截图）' },
    { w: 375, h: 812, label: '手机基准' },
    { w: 700, h: 1000, label: 'PC 较宽竖屏' },
    { w: 900, h: 700, label: 'PC 横屏' },
    { w: 1400, h: 760, label: 'PC 超宽横屏' },
    { w: 360, h: 900, label: '细长屏' }
  ];
  for (const sz of SIZES) {
    const e = expected(sz);
    const rec = newRec();
    const { game, S } = await boot({ size: sz, rec });
    // 启动页
    check(sz.label + '：clip 覆盖完整可视区',
      rec.clips.length > 0 && near(rec.clips[0][0], e.x0, 0.01) &&
      near(rec.clips[0][2], e.vw, 0.01) && near(rec.clips[0][3], e.dh, 0.01), rec.clips[0]);
    const bootPic = rec.draws.find(d => d.img && d.img.__kind === 'boot');
    check(sz.label + '：启动页底图一次 cover 铺满整屏', !!bgCover(rec, bootPic && bootPic.img, e));
    // 三个页面
    for (const [page, kind, label] of [
      ['home', 'home', '主页'], ['levels', 'levels', '关卡页'], ['play', 'play', '对局页']
    ]) {
      S.page = page;
      rec.clear();
      step(16);
      const pic = rec.draws.find(d => d.img && d.img.__kind === kind);
      check(sz.label + ' · ' + label + '：底图铺满整屏且无额外叠画', !!bgCover(rec, pic && pic.img, e));
    }
  }

  section('3. 浮层遮罩铺满整屏（PC 两侧不再漏出未压暗条带）');
  {
    const SZ = { w: 584, h: 1081 };
    const e = expected(SZ);
    const rec = newRec();
    const { game, S } = await boot({ size: SZ, rec });
    S.page = 'home';
    const overlays = ['settings', 'auth', 'energy', 'online', 'invite', 'skin'];
    for (const ov of overlays) {
      S.page = 'home';
      S.overlay = ov;
      if (ov === 'auth') { S.authBackToRank = false; }
      rec.clear();
      try { step(16); } catch (err) { check(ov + ' 浮层可渲染', false, String(err && err.message || err)); continue; }
      check('浮层 ' + ov + ' 的遮罩铺满完整可视区', !!maskCovers(rec, e), maskCovers(rec, e));
    }
    S.overlay = 'qhint'; S.qhint = { id: null };
    S.page = 'home';
    rec.clear(); step(16);
    check('浮层 qhint 的遮罩铺满完整可视区',
      !!maskCovers(rec, e, 'rgba(44,32,22,0.66)'), maskCovers(rec, e, 'rgba(44,32,22,0.66)'));
    S.overlay = null;
  }

  section('4. 窗口尺寸变化实时重排：画布 / 浮层 / 命中 / 原生按钮');
  {
    const A = { w: 584, h: 1081 }, B = { w: 900, h: 700 }, C = { w: 375, h: 812 };
    const szRef = { sz: A };
    const rec = newRec();
    const { game, S, D, placed } = await boot({
      sizeRef: szRef, rec,
      profile: {
        enabled: () => true, canAuth: () => true,
        place(r) { placed.last = r; return true; },
        hide() {}, restore() {}, boot() {}, onChange() {}, onImg() {}
      }
    });
    game.setBoot && game.setBoot(1, '');
    game.bootDone && game.bootDone();
    await sleep(30); step(16);
    for (const sz of [A, B, C]) {
      const e = expected(sz);
      szRef.sz = sz;
      game.resize();
      S.page = 'home'; S.overlay = 'settings';
      rec.clear(); step(16);
      check(sz.w + 'x' + sz.h + '：画布像素随窗口重算',
        rec.ctx.canvas.width === sz.w * 2 && rec.ctx.canvas.height === sz.h * 2,
        [rec.ctx.canvas.width, rec.ctx.canvas.height]);
      check(sz.w + 'x' + sz.h + '：设置浮层遮罩铺满整屏', !!maskCovers(rec, e));
      const close = D.hitList().find(h => h.id === 'close_settings');
      let closed = false;
      if (close) {
        const cx0 = close.x + close.w / 2, cy0 = close.y + close.h / 2;
        const vx = CFG.DESIGN.w / 2 + (cx0 - CFG.DESIGN.w / 2) * e.u;
        const vy = e.dh / 2 + (cy0 - e.dh / 2) * e.u;
        D.onDown(vx, vy); D.onUp(vx, vy);
        closed = S.overlay === null;
      }
      check(sz.w + 'x' + sz.h + '：点缩放后的关闭按钮仍能命中', closed, e.u);
      // 授权浮层原生按钮
      S.overlay = 'auth'; S.authBackToRank = false;
      rec.clear(); step(16);
      check(sz.w + 'x' + sz.h + '：授权遮罩铺满整屏', !!maskCovers(rec, e));
      const pr = placed.last;
      const okRect = !!pr && pr.width > 0 && pr.height > 0 &&
        pr.left >= -0.5 && pr.top >= -0.5 &&
        pr.left + pr.width <= sz.w + 0.5 && pr.top + pr.height <= sz.h + 0.5;
      check(sz.w + 'x' + sz.h + '：原生授权按钮在窗口内且字号随 uiScale',
        okRect && Math.abs(pr.fontSize - Math.round(28 * e.scale * e.u)) <= 1,
        pr && { left: +pr.left.toFixed(1), top: +pr.top.toFixed(1), w: +pr.width.toFixed(1), h: +pr.height.toFixed(1), fontSize: pr.fontSize });
    }
  }
}

main().then(() => {
  console.log('\n==== v0.146 验收：' + ok + '/' + (ok + fail) + ' 通过，' +
    fail + ' 项未通过 ====');
  if (fail) process.exitCode = 1;
}).catch((e) => {
  console.error(e && e.stack || e);
  process.exitCode = 1;
});
