/* v0.138 专项验收：电脑端首次登录不误清云端存档 · 宽屏底图裁回设计框
 *
 * 用户 12/17：「同一个微信使用电脑端进入游戏后关卡又清零了，要重新玩。
 * 手机上已通过的关卡为什么没有同步」+「电脑端打开游戏，底图把游戏宽度给撑大了」。
 *
 * 根因一（进度清零）：data epoch 清档逻辑把「本机没有纪元标记」一律当成
 *   「旧版本升级要清档」。电脑端是全新设备，本地存档本来就是空的，于是
 *   wipeEpoch() 返回 true → 登录后调 cloud.reset() → 把手机上刚打好的云端
 *   saves 整份删掉 → cloudPull() 拉回空档，玩家看到关卡归零。
 *   修法：新增 hasLocalProgress()：全新设备（没有关卡/星星/周账本/超额巧币）
 *   只落本机纪元标记，不请求清云端，留给随后的 cloudPull 合并手机进度。
 *   已有本机旧档、或上次云清留下了 pending 标记时，仍按 v0.120 口径清档。
 *
 * 根因二（页面被撑宽）：resize 在高受限宽屏上 scale 由高度定，左右各有一段
 *   ox>0 的 letterbox，frame() 本来会先整屏铺 bgDeep 当侧边底色。但
 *   drawBg / renderBoot 的 cover 图按 max(w,h) 放大到 dw 远大于 750；手机上
 *   超出的部分被画布边界吃掉，电脑端画布更宽就一路铺进侧边，把游戏撑宽。
 *   修法：frame() 在 setTransform 之后、render() 之前，把设计坐标系裁到
 *   [0, DESIGN.w] × [0, DH()]，侧边只剩纯底色。
 *
 * 用法：node tools/verify_v138.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js', 'config.js'));
const ge = require('./vercmp');
const CORE_SRC = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8').replace(/\r\n/g, '\n');

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ')); }
  else { fail++; console.log('  [XX] ' + name + (extra === undefined ? '' : '  ')); }
  if (extra !== undefined && cond === false) console.log('       ' + JSON.stringify(extra));
}
function section(t) { console.log('\n== ' + t + ' =='); }
const near = (a, b, eps) => Math.abs(a - b) <= (eps == null ? 1e-6 : eps);

console.log('v0.138 验收：电脑端进度同步 / 宽屏底图裁剪\n');

/* ================= 1. 配置与源码 ================= */
section('1. 版本、三端同步与实现特征');
{
  /* v0.139 起版本号继续递增；本脚本只要求 ≥ v0.138。
 * v0.144 起侧边不再只填纯底色，而是把同一张底图延伸到 letterbox；
 * 本脚本只保留「render 仍被一层 clip 包住」的历史约束，具体边界交给 v0.144 验收。 */
  check('config.version ≥ v0.138', /v(\d+)\.(\d+)/.test(CFG.version) && (function () {
    const m = /v(\d+)\.(\d+)/.exec(CFG.version); return +m[1] > 0 || +m[2] >= 138;
  })(), CFG.version);
  check('有「本机是否已有真实进度」保护函数',
    /function hasLocalProgress\(\)/.test(CORE_SRC));
  check('全新设备只在满足 !pending && !hasLocalProgress() 时跳过清云端',
    /if \(!pending && !hasLocalProgress\(\)\) \{/.test(CORE_SRC));
  check('跳过时只落本机纪元标记',
    /rawSet\(EPOCH_KEY, String\(D\.epoch\)\);\s*\n\s*return false;/.test(CORE_SRC));
  check('frame() 先按设备像素铺满底色，再切设计坐标系',
    /ctx\.fillRect\(0, 0, cv0\.width, cv0\.height\);[\s\S]{0,200}ctx\.setTransform\(dpr \* view\.scale/.test(CORE_SRC));
  check('render() 之前仍有一层设计坐标裁剪（v0.144 起可向两侧外扩）',
    /ctx\.beginPath\(\);\s*\n\s*ctx\.rect\(-padU, 0, C\.DESIGN\.w \+ 2 \* padU, DH\(\)\);\s*\n\s*ctx\.clip\(\);\s*\n\s*render\(\);\s*\n\s*ctx\.restore\(\);/.test(CORE_SRC));
  check('裁剪只包住 render，不跳过 rafFn(frame)', /ctx\.restore\(\);\s*\n\s*rafFn\(frame\);/.test(CORE_SRC));

  const strip = require('./lib/pack.js').strip;
  const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
  check('config.js 三端一致',
    strip(rd('js/config.js')) === strip(rd('miniprogram/js/config.js')) &&
    strip(rd('js/config.js')) === strip(rd('preview/js/config.js')));
  check('core.js 三端一致',
    strip(CORE_SRC) === strip(rd('miniprogram/js/core.js')) &&
    strip(CORE_SRC) === strip(rd('preview/js/core.js')));
  const desc = JSON.parse(rd('miniprogram/project.config.json')).description;
  check('工程描述带当前版本', desc.indexOf(CFG.version) >= 0, desc.slice(0, 24));
  const sync = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'sync.js'), '--check'],
    { encoding: 'utf8', cwd: ROOT });
  check('sync --check 通过', sync.status === 0,
    (sync.stdout + sync.stderr).trim().slice(-120));
}

/* ================= 2. 云存档同步 ================= */
require(path.join(ROOT, 'js', 'levels.js'));
require(path.join(ROOT, 'js', 'geom.js'));
require(path.join(ROOT, 'js', 'judge.js'));
const CORE = require(path.join(ROOT, 'js', 'core.js'));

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
    clip() { curClip = pathRect && pathRect.slice(); rec.clips.push(curClip && curClip.slice()); },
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
function makeCloud(cloudSaves, logs) {
  return {
    enabled: () => true,
    init(cb) {
      setTimeout(() => cb(null, {
        openid: 'same-openid', nick: '', avatar: '', src: 'auto', auth: false
      }), 0);
    },
    load(cb) {
      logs.pulls++;
      setTimeout(() => cb(null, {
        sets: JSON.parse(JSON.stringify(cloudSaves)), updatedAt: Date.now()
      }), 0);
    },
    save(p, cb) {
      logs.saves.push(p);
      Object.assign(cloudSaves, p.sets);
      setTimeout(() => cb(null, { me: { rank: 1 }, weekApplied: [] }), 0);
    },
    reset(cb) {
      logs.resets++;
      for (const k in cloudSaves) delete cloudSaves[k];
      setTimeout(() => cb(null, { ok: true }), 0);
    },
    rank(tab, cb) { setTimeout(() => cb(null, { list: [], me: null }), 0); }
  };
}
function makeEnv(o) {
  const rec = o.rec || newRec();
  const env = {
    ctx: rec.ctx, tutorial: false, boot: o.boot === true,
    size: () => (o.size || { w: 375, h: 812 }),
    dpr: () => (o.dpr || 2),
    safeInsets: () => ({ top: 20, bottom: 0 }),
    bindInput() {},
    storage: {
      get: k => (k in o.store ? o.store[k] : null),
      set: (k, v) => { o.store[k] = v; }
    },
    audio: {
      unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {},
      setScene() {}, setSfxStyle() {}
    },
    vibrate() {}, images: o.images || {}, share() {}, onHide() {}, onShow() {},
    cloud: o.cloud,
    friend: { available: () => false },
    privacy: { ensure(cb) { cb(false); } },
    ad: { placeholder: true, banner() {}, rewarded(k, cb) { cb(true, ''); } }
  };
  return { env, rec };
}
function phoneSave() {
  return {
    starOf: { '1': 3, '2': 3, '3': 2, '4': 2, '5': 2 },
    starPaid: {}, bestTime: {}, hintUsed: {}, unlockedMax: 6,
    coin: 100, energy: 16, energyTs: Date.now(), updatedAt: Date.now() - 1000,
    settings: { sfx: true, bgm: true }
  };
}
async function boot(o) {
  pendingFrame = null;
  const p = makeEnv(o), game = CORE(p.env);
  game.init();
  step(16);
  await sleep(50);
  step(16);
  return { game, rec: p.rec, S: game.state };
}

async function main() {
  /* ---------- 2a. 全新电脑端：云端手机存档必须原样拉回来 ---------- */
  section('2. 真跑客户端：电脑端首次登录不再清空手机进度');
  {
    const cloudSaves = { [CFG.SAVE_KEY]: phoneSave() };
    const logs = { resets: 0, pulls: 0, saves: [] };
    const store = {};
    const { S } = await boot({ store, cloud: makeCloud(cloudSaves, logs) });

    check('新设备没有请求云端 reset', logs.resets === 0, logs.resets);
    check('新设备本机纪元标记已落盘',
      String(store['tangram_data_epoch']) === String(CFG.DATA.epoch),
      store['tangram_data_epoch']);
    check('登录后照常拉云端', logs.pulls === 1, logs.pulls);
    check('手机上已解锁的 6 关同步过来了', S.save.unlockedMax === 6, S.save.unlockedMax);
    check('手机上已拿的 5 关星星同步过来了',
      Object.keys(S.save.starOf || {}).length === 5,
      Object.keys(S.save.starOf || {}).length);
    check('云端存档没有被清掉',
      Object.keys((cloudSaves[CFG.SAVE_KEY] || {}).starOf || {}).length === 5,
      Object.keys((cloudSaves[CFG.SAVE_KEY] || {}).starOf || {}).length);
    check('上行成绩仍是手机端的 12 星',
      logs.saves.length > 0 && logs.saves[0].stats.stars === 12,
      logs.saves.length ? logs.saves[0].stats.stars : logs.saves.length);
    check('没有留下待清云端标记', store['tangram_wipe_pending'] !== '1',
      store['tangram_wipe_pending']);
  }

  /* ---------- 2b. 老设备旧档 + epoch 变化：仍要清档（保护 v0.120） ---------- */
  section('3. 历史清档未被误伤：本机有旧档仍按纪元清空');
  {
    const cloudSaves = { [CFG.SAVE_KEY]: phoneSave() };
    const logs = { resets: 0, pulls: 0, saves: [] };
    const store = {
      [CFG.SAVE_KEY]: JSON.stringify({
        starOf: { '1': 3, '2': 2 }, starPaid: {}, bestTime: {}, hintUsed: {},
        unlockedMax: 5, streak: 4, coin: 900, energy: 16,
        settings: { sfx: false, bgm: false }
      })
    };
    const { S } = await boot({ store, cloud: makeCloud(cloudSaves, logs) });

    check('本机旧档触发一次云端 reset', logs.resets === 1, logs.resets);
    check('清空后仍拉一次云端', logs.pulls === 1, logs.pulls);
    check('本机进度已清（解锁回到 1）', S.save.unlockedMax === 1, S.save.unlockedMax);
    check('本机星星已清',
      Object.keys(S.save.starOf || {}).length === 0,
      Object.keys(S.save.starOf || {}).length);
    check('云端旧进度已清（回写的是空档）',
      Object.keys((cloudSaves[CFG.SAVE_KEY] || {}).starOf || {}).length === 0,
      Object.keys((cloudSaves[CFG.SAVE_KEY] || {}).starOf || {}).length);
    check('清档上行成绩为 0',
      logs.saves.length > 0 && logs.saves[0].stats.stars === 0,
      logs.saves.length ? logs.saves[0].stats.stars : logs.saves.length);
    check('清档纪元已落盘',
      String(store['tangram_data_epoch']) === String(CFG.DATA.epoch),
      store['tangram_data_epoch']);
    check('清档待办已清', store['tangram_wipe_pending'] !== '1',
      store['tangram_wipe_pending']);
  }

  /* ---------- 2c. 上次云端没清成功：下次启动仍要补清 ---------- */
  section('4. 未完成的云端清档欠账仍会补清');
  {
    const cloudSaves = { [CFG.SAVE_KEY]: phoneSave() };
    const logs = { resets: 0, pulls: 0, saves: [] };
    const store = { 'tangram_wipe_pending': '1' };
    const { S } = await boot({ store, cloud: makeCloud(cloudSaves, logs) });

    check('pending 标记让新设备也补清云端', logs.resets === 1, logs.resets);
    check('补清后云端旧档不再存在',
      Object.keys((cloudSaves[CFG.SAVE_KEY] || {}).starOf || {}).length === 0,
      Object.keys((cloudSaves[CFG.SAVE_KEY] || {}).starOf || {}).length);
    check('补清后本机仍是空档', S.save.unlockedMax === 1, S.save.unlockedMax);
    check('欠账标记已收敛', store['tangram_wipe_pending'] !== '1',
      store['tangram_wipe_pending']);
  }

  /* ---------- 3. 宽屏 / 电脑端画布裁剪 ---------- */
  section('5. 真跑宽屏帧：cover 底图仍被裁剪包住（v0.144 外扩到侧边）');
  {
    const SCREEN = { w: 584, h: 1081 }, DPR = 2;      // 用户截图尺寸
    const scale = Math.min(SCREEN.w / CFG.DESIGN.w, SCREEN.h / CFG.DESIGN.h);
    const ox = (SCREEN.w - CFG.DESIGN.w * scale) / 2;
    const padU = ox / scale;                 // v0.144：裁剪左右各外扩这么多设计 px
    const dh = Math.max(CFG.DESIGN.h, SCREEN.h / scale);
    check('电脑端宽屏确实产生左右 letterbox（ox>0）', ox > 0, ox.toFixed(2));
    check('高受限屏设计高度仍是 1624', near(dh, CFG.DESIGN.h, 0.001), dh.toFixed(2));

    const bootBg = { width: 1536, height: 2720, __kind: 'boot_bg' };
    const homeBg = { width: 1536, height: 2720, __kind: 'home_bg' };
    const rec = newRec();
    const noCloud = {
      enabled: () => false,
      init(cb) { cb(null, null); }, load(cb) { cb(null, null); },
      save(p, cb) { cb(null, {}); }, reset(cb) { cb(null, {}); },
      rank(tab, cb) { cb(null, { list: [], me: null }); }
    };
    const { game } = await boot({
      store: {}, size: SCREEN, dpr: DPR, rec, boot: true, noCloud,
      images: { boot_bg: bootBg, home_bg: homeBg },
      cloud: noCloud
    });

    check('画布按设备像素 resize',
      rec.ctx.canvas.width === SCREEN.w * DPR && rec.ctx.canvas.height === SCREEN.h * DPR,
      [rec.ctx.canvas.width, rec.ctx.canvas.height]);
    const designTf = rec.transforms.find(m => near(m[0], DPR * scale) && near(m[4], DPR * ox));
    check('设计坐标系被平移到居中留白之后', !!designTf,
      designTf && [designTf[0].toFixed(4), designTf[4].toFixed(2)]);

    const fullFill = rec.fills.find(f => f.x === 0 && f.y === 0 &&
      f.w === SCREEN.w * DPR && f.h === SCREEN.h * DPR && !f.clip);
    check('侧边先由整屏底色铺满（不是页面米白）', !!fullFill,
      fullFill && [fullFill.w, fullFill.h]);

    const bootDraw = rec.draws.find(d => d.img === bootBg && !!d.clip);
    check('启动页 cover 图确实超宽（会越过设计框）',
      !!bootDraw && bootDraw.w > CFG.DESIGN.w,
      bootDraw && [bootDraw.x.toFixed(1), bootDraw.w.toFixed(1)]);
    check('启动页底图被外层裁剪包住（v0.144 起含侧边出血）',
      !!bootDraw && !!bootDraw.clip &&
      near(bootDraw.clip[0], -padU, 0.001) && near(bootDraw.clip[1], 0) &&
      near(bootDraw.clip[2], CFG.DESIGN.w + 2 * padU, 0.001) &&
      near(bootDraw.clip[3], dh, 0.001),
      bootDraw && bootDraw.clip);
    check('一帧里的第一道 clip 正好覆盖设计框 + 两侧 letterbox',
      rec.clips.length > 0 && !!rec.clips[0] &&
      near(rec.clips[0][0], -padU, 0.001) &&
      near(rec.clips[0][2], CFG.DESIGN.w + 2 * padU, 0.001) &&
      near(rec.clips[0][3], dh, 0.001),
      rec.clips[0]);

    /* 主页底图同样走 cover；进主页后再驱动一帧，确认不是只有启动页修了 */
    game.state.page = 'home';
    rec.clear();
    step(16);
    const homeDraw = rec.draws.find(d => d.img === homeBg && !!d.clip);
    check('主页墙面 cover 图确实超宽',
      !!homeDraw && homeDraw.w > CFG.DESIGN.w,
      homeDraw && [homeDraw.x.toFixed(1), homeDraw.w.toFixed(1)]);
    check('主页底图同样被包在设计框 + 侧边出血内',
      !!homeDraw && !!homeDraw.clip &&
      near(homeDraw.clip[0], -padU, 0.001) &&
      near(homeDraw.clip[2], CFG.DESIGN.w + 2 * padU, 0.001),
      homeDraw && homeDraw.clip);
  }
}

main().then(() => {
  console.log('\n==== v0.138 验收：' + ok + '/' + (ok + fail) + ' 通过，' +
    fail + ' 项未通过 ====');
  if (fail) process.exitCode = 1;
}).catch((e) => {
  console.error(e && e.stack || e);
  process.exitCode = 1;
});
