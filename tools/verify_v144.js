/* v0.144 专项验收：PC 端宽屏三页背景铺满 + 桌面端 2× 高清渲染
 *
 * v0.138 为修「底图撑宽页面」把整帧裁到 [0,750]，电脑端左右两条
 * letterbox 只剩纯底色；本轮在裁剪之前把当前页底图延伸进这两条边，
 * 并把裁剪左右各外扩 ox/scale，设计坐标与命中换算不变。
 * 同时 PC 微信 pixelRatio 常为 1，桌面端强制至少 2× 超采样。
 *
 * 用法：node tools/verify_v144.js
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
  clock += ms;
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
      curClip = (pathRect && pathRect.slice()) || [-1, -1, -1, -1];
      rec.clips.push(curClip.slice());
    },
    fillRect(x, y, w, h) { rec.fills.push({ x, y, w, h, clip: curClip && curClip.slice() }); },
    drawImage(img, x, y, w, h) { rec.draws.push({ img, x, y, w, h, clip: curClip && curClip.slice() }); },
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y }); },
    fill() {}, stroke() {}, strokeRect() {}, clearRect() {},
    arc() {}, moveTo() {}, lineTo() {}, arcTo() {}, bezierCurveTo() {}, quadraticCurveTo() {},
    ellipse() {}, translate() {}, rotate() {}, scale() {}, setLineDash() {}
  };
  rec.clear = function () {
    rec.transforms.length = 0; rec.rects.length = 0; rec.clips.length = 0;
    rec.fills.length = 0; rec.draws.length = 0; rec.texts.length = 0;
  };
  return new Proxy(base, {
    get(t, k) { return k in t ? t[k] : () => {}; },
    set(t, k, v) { t[k] = v; return true; }
  });
}
function newRec() {
  const r = { transforms: [], rects: [], clips: [], fills: [], draws: [], texts: [] };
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
async function boot(o) {
  pendingFrame = null;
  const rec = o.rec || newRec();
  const env = {
    ctx: rec.ctx, tutorial: false, boot: true,
    size: () => o.size, dpr: () => o.dpr,
    safeInsets: () => ({ top: 20, bottom: 0 }),
    bindInput() {},
    storage: { get: () => null, set() {} },
    audio: {
      unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {},
      setScene() {}, setSfxStyle() {}
    },
    vibrate() {}, images: o.images, share() {}, onHide() {}, onShow() {},
    cloud: noCloud(), friend: { available: () => false },
    privacy: { ensure(cb) { cb(false); } },
    ad: { placeholder: true, banner() {}, rewarded(k, cb) { cb(true, ''); } }
  };
  const game = CORE(env);
  game.init();
  step(16);
  await sleep(50);
  step(16);
  return { game, rec, S: game.state };
}

async function main() {
  section('1. 版本、配置与三端实现');
  const mv = /v(\d+)\.(\d+)/.exec(CFG.version);
  check('config.version ≥ v0.144', !!mv && (+mv[1] > 0 || +mv[2] >= 144), CFG.version);
  check('RENDER.pcMinDpr ≥ 2', !!(CFG.RENDER && CFG.RENDER.pcMinDpr >= 2), CFG.RENDER);
  check('core 用整块可视区单次 cover 铺底（v0.146 起替代两段式 letterbox 拉伸）',
    /function viewX0\(\)/.test(CORE_SRC) &&
    /function viewW\(\)/.test(CORE_SRC) &&
    /var sc = Math\.max\(W \/ \(pic\.width \|\| 1\), bgh \/ \(pic\.height \|\| 1\)\) \* kb;/.test(CORE_SRC) &&
    /ctx\.drawImage\(pic, dx, dy, dw, dh\);/.test(CORE_SRC) &&
    !/function drawLetterboxBg\(dpr\)/.test(CORE_SRC) &&
    /ctx\.imageSmoothingQuality = \(C\.RENDER && C\.RENDER\.smoothing\)/.test(CORE_SRC));
  check('core 裁剪向两侧外扩 ox/scale',
    /ctx\.rect\(-padU, 0, C\.DESIGN\.w \+ 2 \* padU, DH\(\)\)/.test(CORE_SRC));
  check('小程序桌面端强制 2× 超采样、不突破档位上限',
    /function isDesktopPlatform\(\)/.test(MINI) &&
    /CONFIG\.RENDER && CONFIG\.RENDER\.pcMinDpr/.test(MINI) &&
    /Math\.min\(cap, Math\.max\(pr, min\)\)/.test(MINI));
  check('网页预览桌面端同样强制 2× 超采样',
    /function isDesktopPlatform\(\)/.test(PRE) &&
    /function displayDpr\(\)/.test(PRE) &&
    /dpr: displayDpr/.test(PRE) &&
    /R\.pcMinDpr \|\| 2/.test(PRE));
  const desc = JSON.parse(rd('miniprogram/project.config.json')).description || '';
  const dm = /v(\d+)\.(\d+)/.exec(desc);
  check('工程描述 ≥ v0.144', !!dm && (+dm[1] > 0 || +dm[2] >= 144), desc.slice(0, 40));
  check('sync --check 通过', (function () {
    const r = require('child_process').spawnSync(process.execPath,
      [path.join(ROOT, 'tools/sync.js'), '--check'], { encoding: 'utf8', cwd: ROOT });
    return r.status === 0;
  })());

  section('2. 真跑 PC 宽屏帧：三页侧边都有底图，不再是纯色空边');
  const SCREEN = { w: 584, h: 1081 }, DPR = 2;
  const IMG = { width: 1536, height: 2720 };
  const images = {
    boot_bg: Object.assign({ __kind: 'boot' }, IMG),
    home_bg: Object.assign({ __kind: 'home' }, IMG),
    level_wall: Object.assign({ __kind: 'levels' }, IMG),
    play_wall: Object.assign({ __kind: 'play' }, IMG)
  };
  const scale = Math.min(SCREEN.w / CFG.DESIGN.w, SCREEN.h / CFG.DESIGN.h);
  const ox = (SCREEN.w - CFG.DESIGN.w * scale) / 2;
  const padU = ox / scale;
  const dh = Math.max(CFG.DESIGN.h, SCREEN.h / scale);
  check('截图尺寸确实产生左右 letterbox', ox > 1, { ox: +ox.toFixed(2), padU: +padU.toFixed(2) });

  const { game, rec } = await boot({ size: SCREEN, dpr: DPR, images });
  check('画布按 2× 超采样分配', rec.ctx.canvas.width === SCREEN.w * DPR &&
    rec.ctx.canvas.height === SCREEN.h * DPR,
    [rec.ctx.canvas.width, rec.ctx.canvas.height]);

  function fullCover(pic) {
    var list = rec.draws.filter(d => d.img === pic && !!d.clip);
    if (!list.length) return null;
    var d = list[0];
    var ok = d.x <= -padU + 0.01 && d.x + d.w >= CFG.DESIGN.w + padU - 0.01 &&
      d.y <= 0.01 && d.y + d.h >= dh - 0.01;
    return ok ? d : null;
  }
  function bgDraws(pic) {
    return rec.draws.filter(d => d.img === pic);
  }
  check('启动页：整张底图一次 cover 铺满完整可视区（含左右侧边）',
    !!fullCover(images.boot_bg), fullCover(images.boot_bg));
  check('启动页：没有裁剪外的两段式叠画（不存在接缝来源）',
    !bgDraws(images.boot_bg).some(d => !d.clip),
    bgDraws(images.boot_bg).filter(d => !d.clip).length);
  check('第一道 clip 正好覆盖设计框 + 两侧 letterbox',
    rec.clips.length > 0 && !!rec.clips[0] &&
    near(rec.clips[0][0], -padU, 0.01) &&
    near(rec.clips[0][2], CFG.DESIGN.w + 2 * padU, 0.01) &&
    near(rec.clips[0][3], dh, 0.01), rec.clips[0]);

  for (const [page, pic, label] of [
    ['home', images.home_bg, '主页'],
    ['levels', images.level_wall, '关卡页'],
    ['play', images.play_wall, '对局页']
  ]) {
    game.state.page = page;
    rec.clear();
    step(16);
    check(label + '：底图一次 cover 铺满整块可视区', !!fullCover(pic), fullCover(pic));
    check(label + '：没有裁剪外的重复叠画且被外层完整裁剪包住',
      !bgDraws(pic).some(d => !d.clip) && !!fullCover(pic) &&
      near(fullCover(pic).clip[0], -padU, 0.01) &&
      near(fullCover(pic).clip[2], CFG.DESIGN.w + 2 * padU, 0.01),
      bgDraws(pic).filter(d => !d.clip).length);
  }

  section('3. 手机窄屏行为不变');
  {
    const PHONE = { w: 375, h: 812 }, r2 = newRec();
    const s2 = Math.min(PHONE.w / CFG.DESIGN.w, PHONE.h / CFG.DESIGN.h);
    const ox2 = (PHONE.w - CFG.DESIGN.w * s2) / 2;
    await boot({ size: PHONE, dpr: DPR, images, rec: r2 });
    check('手机宽度受限，letterbox 为 0', ox2 === 0, ox2);
    check('手机端没有裁剪外的重复底图',
      !r2.draws.some(d => d.img === images.boot_bg && !d.clip),
      r2.draws.filter(d => d.img === images.boot_bg && !d.clip).length);
    check('手机端裁剪仍是标准 750 设计框',
      r2.clips.length > 0 && r2.clips[0][0] === 0 &&
      near(r2.clips[0][2], CFG.DESIGN.w), r2.clips[0]);
  }
}

main().then(() => {
  console.log('\n==== v0.144 验收：' + ok + '/' + (ok + fail) + ' 通过，' +
    fail + ' 项未通过 ====');
  if (fail) process.exitCode = 1;
}).catch((e) => {
  console.error(e && e.stack || e);
  process.exitCode = 1;
});
