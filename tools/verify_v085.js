/* v0.85 专项验收：图标换成美术贴图（11 类 + 未点亮星）
 * 用法：node tools/verify_v085.js
 *
 * 用户交付 art-src/icons 那 13 张图，指定了 11 个用处：
 *   排行榜 / 在线奖励 / 邀请有礼 / 皮肤设置 / 提示道具 / 巧币 / 五角星 /
 *   体力 / 爱心 / 设置 / 主页选择按钮前面的图标
 * 要求「将游戏中相对应需要用到同类型图标的地方统一做修改」。
 *
 * 源图三个坑（本脚本都要守住）：
 *   ① 所谓透明底是**烘焙进去的灰白棋盘格**（255/242 两色，alpha 全 255）——
 *      不去底就会在奶油卡纸上露出一圈格子；
 *   ② 各图取景不一致（有的圆底留白 8%，有的顶到画布边）——不裁紧就会大小不一；
 *   ③ 五角星要用在「已点亮 / 未点亮」两种状态 —— 未点亮不能直接去饱和，
 *      深棕描边会糊成一团灰影。
 *
 * 分三层验：
 *   A 资产（去底 / 裁紧 / 尺寸 / 三端一致）
 *   B 配置（映射表、矢量兜底没被删）
 *   C 绘制接线（有图走 drawImage，没图走矢量；心掉格压到 32%；星星两态；
 *      主页两枚选择按钮都贴纸箱；连胜奖杯=排行榜奖杯）
 */
const fs = require('fs');
const path = require('path');
const { readPng } = require('./artkit/pngio.js');

const ROOT = path.resolve(__dirname, '..');
const IMG = path.join(ROOT, 'assets', 'img');
const CFG = require(path.join(ROOT, 'js/config.js'));
require(path.join(ROOT, 'js/levels.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ✓ ' + name + (detail ? '  [' + detail + ']' : '')); }
  else { fail++; failures.push(name + (detail ? '  [' + detail + ']' : '')); console.log('  ✗ ' + name + (detail ? '  [' + detail + ']' : '')); }
}
function section(t) { console.log('\n== ' + t + ' =='); }
const delay = (ms) => new Promise(r => setTimeout(r, ms));

/* ---------- 记录型 ctx（记 drawImage / globalAlpha） ---------- */
function mkRecCtx() {
  const calls = [];
  const grad = { addColorStop() {} };
  const ctx = {
    canvas: { width: 750, height: 1624 },
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineJoin: 'miter', lineCap: 'butt',
    globalAlpha: 1, font: '', textAlign: 'left', textBaseline: 'alphabetic',
    shadowColor: '', shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0,
    globalCompositeOperation: 'source-over',
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    drawImage(img, a, b, c, d, e, f, g, h) {
      const base = { op: 'drawImage', tag: img && img._tag, alpha: ctx.globalAlpha };
      if (h !== undefined) calls.push(Object.assign(base, { sx: a, sy: b, sw: c, sh: d, dx: e, dy: f, dw: g, dh: h }));
      else calls.push(Object.assign(base, { dx: a, dy: b, dw: c, dh: d }));
    },
    fillRect() {}, strokeRect() {}, fillText() {}, strokeText() {},
    save() {}, restore() {}, translate() {}, scale() {}, rotate() {},
    setTransform() {}, clip() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
    arc() {}, arcTo() {}, rect() {}, bezierCurveTo() {}, quadraticCurveTo() {}, ellipse() {},
    fill() {}, stroke() {}, setLineDash() {},
    measureText: (s) => ({ width: String(s).length * 12 })
  };
  return { ctx, calls };
}
function fakeImg(tag, w, h) { return { _tag: tag, width: w || 112, height: h || 112, src: tag }; }
function mkEnv(images) {
  const store = {};
  return {
    size: () => ({ w: 375, h: 812 }), dpr: () => 2,
    safeInsets: () => ({ top: 0, bottom: 0 }),
    storage: { get: (k) => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
    bindInput: () => {},
    audio: { play() {}, setEnabled() {}, unlock() {}, setScene() {}, bgmInfo: () => ({}), bgmPlay() {}, bgmSetScene() {} },
    vibrate() {}, images: images || {}, onHide() {}, onShow() {},
    cloud: {
      load(cb) { setTimeout(() => cb({ msg: 'no-cloud' }), 0); },
      save(p, cb) { setTimeout(() => cb(null, {}), 0); },
      rank(t, cb) { setTimeout(() => cb(null, { list: [], me: null }), 0); }
    },
    ad: { placeholder: true, banner() {}, rewarded(k, cb) { cb(true, ''); } }
  };
}

const ICON_KEYS = ['ic_rank', 'ic_online', 'ic_invite', 'ic_skin', 'ic_box', 'ic_hint',
  'ic_coin', 'ic_star', 'ic_star_off', 'ic_energy', 'ic_heart', 'ic_gear'];

function mkImgs(withIcons) {
  const o = {
    home_bg: fakeImg('home_bg', 1536, 2720),
    level_wall: fakeImg('level_wall', 920, 1629),
    play_wall: fakeImg('play_wall', 1536, 2720),
    logo: fakeImg('logo', 1000, 589),
    boot_bg: fakeImg('boot_bg', 1536, 2720),
    board_cream: fakeImg('board_cream', 600, 600)
  };
  if (withIcons) ICON_KEYS.forEach(k => { o[k] = fakeImg(k, k === 'ic_heart' || k === 'ic_energy' ? 176 : 112); });
  return o;
}

async function renderPage(images, page, prep) {
  const rec = mkRecCtx();
  const env = mkEnv(images);
  env.ctx = rec.ctx;
  const g = CORE(env);
  g.init();
  await delay(20);
  g.state.save.unlockedMax = 999;
  if (prep) prep(g);
  g.state.page = page;
  rec.calls.length = 0;
  let err = null;
  try { g._debug.render(); } catch (e) { err = e; }
  return { g, rec, err };
}

async function main() {
  console.log('v0.85 验收：图标美术替换');
  console.log('版本 ' + CFG.version);

  /* ================= A. 资产 ================= */
  section('A 资产（去棋盘格底 / 裁紧 / 三端一致）');
  const sizes = {};
  for (const k of ICON_KEYS) {
    const f = path.join(IMG, k + '.png');
    const exists = fs.existsSync(f);
    check(k + ' 生成', exists);
    if (!exists) continue;
    const img = readPng(f);
    sizes[k] = img;
    const n = img.w * img.h;
    let trans = 0, light = 0, opaque = 0, dark = 0;
    let x0 = img.w, y0 = img.h, x1 = -1, y1 = -1;
    for (let y = 0; y < img.h; y++) {
      for (let x = 0; x < img.w; x++) {
        const i = (y * img.w + x) * 4;
        const a = img.px[i + 3];
        const r = img.px[i], g = img.px[i + 1], b = img.px[i + 2];
        if (a === 0) { trans++; continue; }
        opaque++;
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        if (l < 120) dark++;
        if (a > 240) {
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          if (mn > 246 && mx - mn < 6) light++;      // 棋盘格残留（亮且低饱和）
        }
        if (a > 8) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    check(k + ' 透明底有效（≥15% 透明）', trans / n >= 0.15, (100 * trans / n).toFixed(0) + '%');
    /* 去底成不成功，最硬的结构证据是**四角一定全透明**：
     * 圆底图标裁紧后四角是留白，棋盘格只要没去干净，四角就一定有像素。
     * 只取 6×6：体力图的闪电是**戳出圆底**的，取 12×12 会碰到闪电尖端。 */
    let corner = 0;
    for (let cy2 = 0; cy2 < 6; cy2++) {
      for (let cx2 = 0; cx2 < 6; cx2++) {
        const xs = [cx2, img.w - 1 - cx2], ys = [cy2, img.h - 1 - cy2];
        for (const xx of xs) for (const yy of ys) {
          if (img.px[(yy * img.w + xx) * 4 + 3] > 0) corner++;
        }
      }
    }
    check(k + ' 四角全透明（棋盘格去干净了）', corner === 0, corner + ' 个残留像素');
    check(k + ' 四周贴边留 1px 空白', x0 >= 1 && y0 >= 1 && x1 <= img.w - 2 && y1 <= img.h - 2,
      `${x0},${y0}..${x1},${y1}`);
    check(k + ' 内容居中（左右留白差 ≤2）',
      Math.abs(x0 - (img.w - 1 - x1)) <= 2 && Math.abs(y0 - (img.h - 1 - y1)) <= 2);
    /* 空星本来就是"淡"的（描边被柔化成 L≈156），通用描边检查只对原色图标做 */
    if (k !== 'ic_star_off') {
      check(k + ' 有深色描边（L<120 像素 ≥4%）', dark / Math.max(1, opaque) >= 0.04,
        (100 * dark / Math.max(1, opaque)).toFixed(0) + '%');
    }
    void light;
  }
  check('尺寸：11 张 112 / 心+体力 176',
    ICON_KEYS.every(k => sizes[k] && sizes[k].w === sizes[k].h &&
      (sizes[k].w === 112 || sizes[k].w === 176)) &&
    sizes.ic_heart.w === 176 && sizes.ic_energy.w === 176,
    ICON_KEYS.map(k => sizes[k] ? sizes[k].w : '?').join('/'));

  /* 空星：与实星同尺寸，但整体更淡（平均亮度更高），描边仍在 */
  if (sizes.ic_star && sizes.ic_star_off) {
    const avgL = (im) => {
      let s = 0, n = 0;
      for (let i = 0; i < im.w * im.h; i++) {
        if (im.px[i * 4 + 3] < 200) continue;
        s += 0.299 * im.px[i * 4] + 0.587 * im.px[i * 4 + 1] + 0.114 * im.px[i * 4 + 2];
        n++;
      }
      return s / Math.max(1, n);
    };
    const a = avgL(sizes.ic_star), b = avgL(sizes.ic_star_off);
    check('空星同尺寸', sizes.ic_star.w === sizes.ic_star_off.w);
    check('空星更淡（平均亮度至少高 18）', b - a >= 18, `${a.toFixed(0)} → ${b.toFixed(0)}`);
    let darkEdge = 0;
    for (let i = 0; i < sizes.ic_star_off.w * sizes.ic_star_off.h; i++) {
      if (sizes.ic_star_off.px[i * 4 + 3] < 200) continue;
      const l = 0.299 * sizes.ic_star_off.px[i * 4] + 0.587 * sizes.ic_star_off.px[i * 4 + 1] + 0.114 * sizes.ic_star_off.px[i * 4 + 2];
      if (l < 200) darkEdge++;
    }
    check('空星描边还在（L<200 的像素 ≥3%）',
      darkEdge / (sizes.ic_star_off.w * sizes.ic_star_off.h) >= 0.03,
      (100 * darkEdge / (sizes.ic_star_off.w * sizes.ic_star_off.h)).toFixed(0) + '%');
  }

  /* 三端字节一致 */
  const dirs = [path.join(ROOT, 'preview', 'assets', 'img'), path.join(ROOT, 'miniprogram', 'assets', 'img')];
  let same = true, miss = [];
  for (const d of dirs) {
    for (const k of ICON_KEYS) {
      const f = path.join(d, k + '.png');
      if (!fs.existsSync(f)) { same = false; miss.push(path.relative(ROOT, f)); continue; }
      if (!fs.readFileSync(f).equals(fs.readFileSync(path.join(IMG, k + '.png')))) {
        same = false; miss.push(path.relative(ROOT, f));
      }
    }
  }
  check('preview / miniprogram 与 assets/img 逐字节一致', same, miss.slice(0, 3).join(','));

  let total = 0;
  ICON_KEYS.forEach(k => { total += fs.statSync(path.join(IMG, k + '.png')).size; });
  check('12 张合计 ≤ 200KB', total <= 200 * 1024, (total / 1024).toFixed(0) + 'KB');

  /* ================= B. 配置 ================= */
  section('B 配置（映射表 / 矢量兜底）');
  const IA = CFG.ICON_ART;
  check('ICON_ART.enabled', !!(IA && IA.enabled));
  check('版本 ≥ v0.85', parseInt(String(CFG.version).slice(1).split('.')[1], 10) >= 85, CFG.version);
  const MAP = (IA && IA.map) || {};
  const want = {
    rank: 'ic_rank', online: 'ic_online', invite: 'ic_invite', skin: 'ic_skin',
    gear: 'ic_gear', hint: 'ic_hint', coin: 'ic_coin', energy: 'ic_energy',
    heart: 'ic_heart', box: 'ic_box'
  };
  let mapOK = true, bad = [];
  for (const k in want) {
    if (!MAP[k] || MAP[k].key !== want[k]) { mapOK = false; bad.push(k); }
  }
  check('11 个用处都映射到对应用户给的图', mapOK, bad.join(','));
  check('gift 与 online 共用礼盒（旧分支口径）', MAP.gift && MAP.gift.key === 'ic_invite');
  let inFiles = true;
  for (const k in MAP) if (!CFG.ART.files[MAP[k].key]) { inFiles = false; bad.push(MAP[k].key); }
  check('映射引用的 key 都在 ART.files（加载器自动预载）', inFiles, bad.join(','));
  check('12 个 ic_* 都在 ART.files', ICON_KEYS.every(k => CFG.ART.files[k]), '');
  check('星星两态 key 在', IA && IA.star && IA.star.on === 'ic_star' && IA.star.off === 'ic_star_off');
  check('未点亮心压到 32%', IA && Math.abs(IA.offAlpha - 0.32) < 1e-6);

  const coreSrc = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8');
  const branches = ['coin', 'energy', 'hint', 'rank', 'gear', 'heart', 'invite', 'skin'];
  check('矢量分支原样保留（图没到能回落）',
    branches.every(n => coreSrc.indexOf("name === '" + n + "'") >= 0) &&
    coreSrc.indexOf("name === 'online' || name === 'gift'") >= 0);

  /* ================= C. 绘制接线 ================= */
  section('C 绘制接线（有图贴图 / 无图矢量）');
  const withIcons = await renderPage(mkImgs(true), 'home');
  check('主页渲染无异常', !withIcons.err, withIcons.err ? withIcons.err.message : '');
  const dIc = withIcons.rec.calls.filter(c => c.op === 'drawImage' && /^ic_/.test(String(c.tag)));
  check('主页画出了贴图图标', dIc.length > 0, dIc.length + ' 次');
  check('主页两枚选择按钮都贴纸箱图', dIc.filter(c => c.tag === 'ic_box').length === 2,
    dIc.filter(c => c.tag === 'ic_box').length + ' 次');
  check('主页四类入口图标都在（皮肤/邀请/排行榜/在线/设置）',
    ['ic_skin', 'ic_invite', 'ic_rank', 'ic_online', 'ic_gear'].every(t => dIc.some(c => c.tag === t)));
  const coinCalls = dIc.filter(c => c.tag === 'ic_coin');
  check('巧币图标尺寸 = 32×1.45', coinCalls.length > 0 &&
    Math.abs(coinCalls[0].dw - 32 * CFG.LAYOUT.HUD.coinScale) < 0.01,
    coinCalls.length ? coinCalls[0].dw.toFixed(1) : '—');
  /* 入口图标尺寸**读配置**，不抄数字 —— v0.88 把它从 1.6 调到 2.2，
   * 抄死 51.2 的写法当场假红。这条守的是「入口图标用的是 entryIconScale」，
   * 具体调多大属于视觉判断，归 verify_v088 断言区间。 */
  const entryWant = 32 * CFG.LAYOUT.HOME.entryIconScale;
  const entryIcon = dIc.filter(c => c.tag === 'ic_rank');
  check('主页入口图标 = 32×entryIconScale', entryIcon.length === 1 &&
    Math.abs(entryIcon[0].dw - entryWant) < 0.2,
    entryIcon.length ? entryIcon[0].dw.toFixed(1) + ' / 期望 ' + entryWant.toFixed(1) : '—');

  const noIcons = await renderPage(mkImgs(false), 'home');
  const dNo = noIcons.rec.calls.filter(c => c.op === 'drawImage' && /^ic_/.test(String(c.tag)));
  check('没有图时不画贴图（矢量兜底生效）', !noIcons.err && dNo.length === 0, dNo.length + ' 次');

  /* 心掉格 */
  const heartRec = mkRecCtx();
  const heartEnv = mkEnv(mkImgs(true)); heartEnv.ctx = heartRec.ctx;
  const gh = CORE(heartEnv); gh.init(); await delay(20);
  gh.state.save.unlockedMax = 999;
  gh._debug.setupLevel(1);
  gh.state.page = 'play'; gh.state.hearts = 2;
  heartRec.calls.length = 0;
  gh._debug.render();
  const hc = heartRec.calls.filter(c => c.op === 'drawImage' && c.tag === 'ic_heart');
  check('对局页三颗心都贴图', hc.length === 3, hc.length + ' 次');
  check('掉格的心压到 32% 不透明',
    hc.filter(c => Math.abs(c.alpha - 0.32) < 1e-6).length === 1 &&
    hc.filter(c => c.alpha === 1).length === 2,
    hc.map(c => c.alpha.toFixed(2)).join('/'));

  /* 星星两态 */
  const lv = await renderPage(mkImgs(true), 'levels', g => { g.state.save.starOf = {}; });
  const sOn = lv.rec.calls.filter(c => c.op === 'drawImage' && c.tag === 'ic_star');
  const sOff = lv.rec.calls.filter(c => c.op === 'drawImage' && c.tag === 'ic_star_off');
  check('关卡页未点亮星用灰版', sOff.length > 0 && sOn.length === 0, `${sOn.length}/${sOff.length}`);
  check('关卡星边长 = 2.02×17', sOff.length > 0 && Math.abs(sOff[0].dw - 17 * 2.02) < 0.01,
    sOff.length ? sOff[0].dw.toFixed(2) : '—');

  const lv2 = await renderPage(mkImgs(true), 'levels', g => {
    const st = {};
    for (let i = 1; i <= 20; i++) st[String(i)] = 3;
    g.state.save.starOf = st;
  });
  const sOn2 = lv2.rec.calls.filter(c => c.op === 'drawImage' && c.tag === 'ic_star');
  check('满星关卡用实心星', sOn2.length === 60, sOn2.length + ' 次');

  /* 结算页：连胜奖杯 = 排行榜奖杯 */
  const rs = await renderPage(mkImgs(true), 'play', g => {
    g._debug.setupLevel(0);
    g._debug.win();
    g.state.win.t = 1000;
    g.state.overlay = 'result';
    g.state.resT = 2000;
    g.state.starShown = 3;
  });
  check('结算页无异常', !rs.err, rs.err ? rs.err.message : '');
  const rsCalls = rs.rec.calls.filter(c => c.op === 'drawImage' && /^ic_/.test(String(c.tag)));
  check('结算页连胜条用排行榜奖杯', rsCalls.some(c => c.tag === 'ic_rank'));
  check('结算页三颗星都贴图', rsCalls.filter(c => c.tag === 'ic_star').length >= 3,
    rsCalls.filter(c => c.tag === 'ic_star').length + ' 次');

  /* 总计 */
  console.log('\n' + (fail ? '✗ ' : '✓ ') + `通过 ${pass} 项，失败 ${fail} 项`);
  if (fail) { console.log(failures.map(f => '  · ' + f).join('\n')); process.exit(1); }
  process.exit(0);
}

main();
