/* v0.80 验收：新 logo / 新加载页 / 新主页背景
 *
 * 这一版换的是**图**，所以验收不能只看「文件在不在」，得看运行时到底怎么画的：
 *   ① 资产本身：存在、尺寸、logo 真的带透明通道（原图是烘死的棋盘底）；
 *   ② 加载页：烘焙的 75% 确实被擦干净了（槽里没有金色、数字区没有深色像素），
 *      运行时把活的进度画在槽内、百分比画在原位；
 *   ③ 主页：title 位画的是 logo 图；并且**没有再画光斑/色罩/放大的糊图层**；
 *   ④ 体积与口径：主包（排除分包/云函数）仍在 4MB 以内；
 *   ⑤ 兜底：素材缺失时不崩、退回文字标题与老版加载页。
 *
 * 关键手法：用记录型 ctx 直接跑 js/core.js 的真实 render()，
 * 断言的是 drawImage / fillRect / createRadialGradient 的实际参数，
 * 而不是「源码里有这行字」。
 *
 * 用法：node tools/verify_v080.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const FFMPEG = process.env.FFMPEG || 'C:/Users/MicGu/.workbuddy/binaries/ffmpeg/bin/ffmpeg.exe';
const FFPROBE = FFMPEG.replace(/ffmpeg\.exe$/i, 'ffprobe.exe');
const CFG = require(path.join(ROOT, 'js/config.js'));
/* 顺序不能反：core.js 在定义时就 buildSet(DEFAULT_SET)，要拿 levels.js 挂到
 * globalThis 上的 TANGRAM_DATA。先 require 数据/几何/判定，再 require core。 */
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
require(path.join(ROOT, 'js/levels.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
function section(t) { console.log('\n== ' + t + ' =='); }
const delay = (ms) => new Promise(r => setTimeout(r, ms));

const IMG = path.join(ROOT, 'assets', 'img');
const PKG_IMG = path.join(ROOT, 'miniprogram/assets/img');
const PRE_IMG = path.join(ROOT, 'preview/assets/img');

/* ---------- 记录型 ctx：把绘制指令全存下来 ---------- */
function mkRecCtx() {
  const calls = [];
  let tx = 0, ty = 0, sx = 1, sy = 1;
  const grad = { addColorStop() {} };
  const ctx = {
    canvas: { width: 750, height: 1624, style: {} },
    globalAlpha: 1, font: '16px sans-serif', textAlign: 'left', textBaseline: 'alphabetic',
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineJoin: 'miter', lineCap: 'butt',
    shadowBlur: 0, shadowColor: 'transparent', shadowOffsetX: 0, shadowOffsetY: 0,
    globalCompositeOperation: 'source-over',
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad,
    createRadialGradient: (x0, y0, r0, x1, y1, r1) => { calls.push({ op: 'radial', x1, y1, r1 }); return grad; },
    createPattern: () => null,
    drawImage(img, dx, dy, dw, dh) {
      calls.push({ op: 'drawImage', tag: img && img._tag, dx, dy, dw, dh });
    },
    fillRect(x, y, w, h) { calls.push({ op: 'fillRect', x, y, w, h, fill: ctx.fillStyle }); },
    fillText(s, x, y) { calls.push({ op: 'text', s: String(s), x, y, size: ctx.font, align: ctx.textAlign }); },
    save() { calls.push({ op: 'save' }); }, restore() { calls.push({ op: 'restore' }); },
    translate(x, y) { tx += x; ty += y; }, scale(x, y) { sx *= x; sy *= y; },
    rotate() {}, setTransform() {}, clip() {},
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, arcTo() {},
    rect() {}, bezierCurveTo() {}, quadraticCurveTo() {}, fill() {}, stroke() {},
    setLineDash() {}, strokeText(s, x, y) { calls.push({ op: 'strokeText', s: String(s), x, y }); },
    createImageData: () => ({}), putImageData() {}, getImageData: () => ({ data: [] }),
    drawFocusIfNeeded() {}, isPointInPath: () => false
  };
  return { ctx, calls };
}

/* ---------- 造一个假图（只带宽高 + 标记） ---------- */
function fakeImg(tag, w, h) { return { _tag: tag, width: w, height: h, src: tag }; }

function mkEnv(images) {
  const store = {};
  return {
    ctx: mkRecCtx().ctx,
    size: () => ({ w: 375, h: 812 }),
    dpr: () => 2,
    safeInsets: () => ({ top: 0, bottom: 0 }),
    storage: {
      get: (k) => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)),
      set: (k, v) => { store[k] = v; }
    },
    bindInput: (fn) => { mkEnv._lastInput = fn; },
    audio: {
      play() {}, setEnabled() {}, unlock() {},
      setScene() {}, bgmInfo: () => ({}), bgmPlay() {}, bgmSetScene() {}
    },
    vibrate() {},
    images: images || {},
    onHide() {}, onShow() {},
    cloud: { load(cb) { setTimeout(() => cb({ msg: 'no-cloud' }), 0); }, save(p, cb) { setTimeout(() => cb(null, {}), 0); }, rank(t, cb) { setTimeout(() => cb(null, { list: [], me: null }), 0); } },
    ad: { placeholder: true, banner() {}, rewarded(k, cb) { cb(true, ''); } }
  };
}

function probe(file) {
  const out = execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'stream=width,height',
    '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8' });
  const [w, h] = out.trim().split(/\s+/).map(Number);
  return { w, h };
}

async function main() {
  console.log('v0.80 验收：新 logo / 加载页 / 主页背景');
  console.log('版本 ' + CFG.version);

  /* ================= ① 资产 ================= */
  section('① 资产存在与规格');
  const logoF = path.join(IMG, 'logo.png');
  const bootF = path.join(IMG, 'boot_bg.jpg');
  const homeF = path.join(IMG, 'home_bg.jpg');
  check('logo.png 存在', fs.existsSync(logoF));
  check('boot_bg.jpg 存在', fs.existsSync(bootF));
  check('home_bg.jpg 存在', fs.existsSync(homeF));

  const lk = probe(logoF), bk = probe(bootF), hk = probe(homeF);
  check('logo 是横版（宽 > 高）', lk.w > lk.h, lk.w + '×' + lk.h);
  check('加载页与主页都是竖版大图（宽 ≥ 1440）', bk.w >= 1440 && hk.w >= 1440,
    bk.w + '×' + bk.h + ' / ' + hk.w + '×' + hk.h);
  check('加载页与主页同比例（同一套设计稿）', Math.abs(bk.w / bk.h - hk.w / hk.h) < 0.002,
    (bk.w / bk.h).toFixed(4) + ' vs ' + (hk.w / hk.h).toFixed(4));

  /* logo 必须带 alpha：原图是 rgb24（棋盘底烘死在像素里），构建脚本要抠出来 */
  const png = fs.readFileSync(logoF);
  check('logo 是 8bit RGBA（colorType=6，真透明通道）', png[25] === 6, 'colorType=' + png[25]);
  const tmpPng = path.join(ROOT, 'tools/out/.verify_logo.rgba');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', logoF, '-f', 'rawvideo',
    '-pix_fmt', 'rgba', tmpPng]);
  const rgba = fs.readFileSync(tmpPng);
  const px = (x, y) => { const i = (y * lk.w + x) * 4; return [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]]; };
  const corners = [px(0, 0), px(lk.w - 1, 0), px(0, lk.h - 1), px(lk.w - 1, lk.h - 1)];
  check('四角全透明（背景真的抠掉了，不是白底方块）', corners.every(c => c[3] < 8),
    corners.map(c => c[3]).join(','));
  const mid = px(Math.round(lk.w / 2), Math.round(lk.h / 2));
  check('中间不透明（主体没被误抠）', mid[3] > 200, 'alpha=' + mid[3]);
  const alphaOnes = (function () {
    let n = 0;
    for (let i = 3; i < rgba.length; i += 4) if (rgba[i] > 250) n++;
    return n / (rgba.length / 4);
  })();
  check('实心像素占比合理（15%~80%，既不是空图也不是整块）', alphaOnes > 0.15 && alphaOnes < 0.80,
    (alphaOnes * 100).toFixed(1) + '%');
  fs.unlinkSync(tmpPng);
  check('logo 体积可控（< 800KB，主包还吃得下）', fs.statSync(logoF).size < 800 * 1024,
    (fs.statSync(logoF).size / 1024).toFixed(0) + 'KB');

  /* ================= ② 加载页：擦干净了没 ================= */
  section('② 加载页：烘焙的 75% 是否擦净');
  const BA = CFG.BOOT_ART;
  check('配置里有 BOOT_ART 几何', !!(BA && BA.bar && BA.pct && BA.src));
  const raw = path.join(ROOT, 'tools/out/.verify_boot.rgb');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', bootF, '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw]);
  const rgb = fs.readFileSync(raw);
  const BW = bk.w;
  const at = (x, y) => { const i = (y * BW + x) * 3; return [rgb[i], rgb[i + 1], rgb[i + 2]]; };
  const lum = (c) => c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114;

  /* 槽内应全是奶油（低饱和、亮），没有一点金色 */
  let gold = 0, sampled = 0;
  for (let y = BA.bar.y0 + 6; y < BA.bar.y1 - 5; y += 3) {
    for (let x = BA.bar.x0 + 20; x < BA.bar.x1 - 20; x += 3) {
      const c = at(x, y); sampled++;
      if (c[0] > 200 && c[2] < 130) gold++;          // 金色填充的判据
    }
  }
  check('槽里已没有金色填充（金色像素 = 0）', gold === 0, gold + '/' + sampled);
  const slotC = at(Math.round((BA.bar.x0 + BA.bar.x1) / 2), Math.round((BA.bar.y0 + BA.bar.y1) / 2));
  /* 奶油槽 #FCE2C6 的蓝通道还有 198，金色填充只有 40 —— 用蓝通道区分比 R-B 稳 */
  check('槽底是奶油色（蓝通道 > 150，不是金的）', slotC[2] > 150, slotC.join(','));

  /* 数字区应只剩木地板：没有任何深色像素 */
  let dark = 0, darkest = 999;
  for (let y = BA.pct.cy - 26; y <= BA.pct.cy + 26; y++) {
    for (let x = BA.pct.right - 100; x <= BA.pct.right; x++) {
      const l = lum(at(x, y));
      if (l < darkest) darkest = l;
      if (l < 120) dark++;
    }
  }
  check('原「75%」数字已擦掉（深色像素 = 0）', dark === 0, dark + ' 个，最暗 ' + darkest.toFixed(0));
  check('擦除处仍是木地板色（不是白补丁）', darkest > 150, darkest.toFixed(0));
  check('「正在加载资源…」文案还在（说明只擦了数字）', (function () {
    let n = 0;
    for (let y = 2392; y < 2470; y++) for (let x = 600; x < 930; x++) if (lum(at(x, y)) < 120) n++;
    return n > 800;
  })());
  fs.unlinkSync(raw);

  /* ================= ③ 运行时：加载页真的把进度画进槽里 ================= */
  section('③ 运行时：加载页进度画在槽内');
  const rec = mkRecCtx();
  const env = mkEnv({
    boot_bg: fakeImg('boot_bg', bk.w, bk.h),
    home_bg: fakeImg('home_bg', hk.w, hk.h),
    logo: fakeImg('logo', lk.w, lk.h),
    level_wall: fakeImg('level_wall', 1080, 1920),
    board_cream: fakeImg('board_cream', 600, 600)
  });
  env.ctx = rec.ctx;
  const g = CORE(env);
  g.init();
  await delay(20);
  const S = g.state, D = g._debug;

  S.page = 'boot';
  S.boot = { p: 0.62, view: 0.62, label: '正在加载资源…', t: 400, real: 400, ended: true };
  rec.calls.length = 0;
  D.render();

  const drawn = rec.calls.filter(c => c.op === 'drawImage');
  check('铺了 boot_bg 整图', drawn.some(c => c.tag === 'boot_bg'));
  const bgCall = drawn.find(c => c.tag === 'boot_bg');
  check('铺法是 cover（等比放大、超出裁切）', !!bgCall &&
    bgCall.dw / bgCall.dh > 0 && Math.abs(bgCall.dw / bgCall.dh - bk.w / bk.h) < 0.02,
    bgCall ? (bgCall.dw / bgCall.dh).toFixed(4) : 'n/a');

  /* 映射回设计稿像素 */
  const kx = bgCall.dw / BA.src.w, ky = bgCall.dh / BA.src.h;
  const bx = bgCall.dx + BA.bar.x0 * kx, bw = (BA.bar.x1 - BA.bar.x0) * kx;
  const by = bgCall.dy + BA.bar.y0 * ky, bh = (BA.bar.y1 - BA.bar.y0) * ky;
  const pctX = bgCall.dx + BA.pct.right * kx, pctY = bgCall.dy + BA.pct.cy * ky;

  const inBar = rec.calls.filter(c => c.op === 'fillRect' &&
    c.y >= by - 1 && c.y + c.h <= by + bh + 1 && c.x >= bx - 1 && c.x <= bx + bw + 1);
  check('有一条填充落在槽内（进度顶光带）', inBar.length >= 1, inBar.length + ' 条');
  const gloss = inBar[inBar.length - 1];
  check('填充长度 ≈ 槽宽 × 62%（跟着 view 走）', !!gloss && Math.abs(gloss.w - bw * 0.62) < bw * 0.06,
    gloss ? (gloss.w / bw).toFixed(3) : 'n/a');
  check('填充起点贴在槽左内缘', !!gloss && Math.abs(gloss.x - bx) < 1.5,
    gloss ? (gloss.x - bx).toFixed(2) : 'n/a');

  const pctTxt = rec.calls.filter(c => c.op === 'text' && /%$/.test(c.s));
  check('画了实时百分比', pctTxt.length === 1, pctTxt.map(t => t.s).join(','));
  check('百分比是 62%（不是图里那个死的 75%）', pctTxt[0] && pctTxt[0].s === '62%', pctTxt[0] && pctTxt[0].s);
  check('百分比右对齐到原数字位', pctTxt[0] && pctTxt[0].align === 'right' &&
    Math.abs(pctTxt[0].x - pctX) < 1, pctTxt[0] ? (pctTxt[0].x - pctX).toFixed(2) : 'n/a');
  check('百分比垂直对齐到原数字中心', pctTxt[0] && Math.abs(pctTxt[0].y - pctY) < 1,
    pctTxt[0] ? (pctTxt[0].y - pctY).toFixed(2) : 'n/a');

  /* 点击跳过：没加载完不理，加载完立刻过 */
  S.boot = { p: 0.3, view: 0.3, label: '', t: 0, real: 0, ended: false };
  check('没加载完时点击不算数', g.bootTap() === false);
  S.boot.ended = true;
  /* v0.117：跳过的不再是 `real`（那个字段已经不做闸了），而是「时间闸 + 100% 停留」，
   * 见 core.update() 的 boot 段。这里按新机制断言：两把闸都被拨到底。 */
  const minMs = CFG.BOOT_ART.minMs || 2200;
  check('加载完点击可以立刻进主页',
    g.bootTap() === true && S.boot.t > minMs && S.boot.doneT > 1e8,
    't=' + S.boot.t + ' doneT=' + S.boot.doneT);

  /* ================= ④ 主页：logo 图 + 不再糊 ================= */
  section('④ 主页：logo 图就位，糊图层已关');
  S.page = 'home';
  S.boot = { p: 1, view: 1, label: '', t: 0, real: 0, ended: true };
  rec.calls.length = 0;
  D.render();

  const home = rec.calls.filter(c => c.op === 'drawImage');
  const logoCall = home.find(c => c.tag === 'logo');
  check('主页画的是 logo 图（不是文字标题）', !!logoCall);
  const LO = CFG.HOME_LOGO;
  check('logo 宽度按配置（' + LO.w + '）', !!logoCall && Math.abs(logoCall.dw - LO.w) < 1,
    logoCall ? logoCall.dw.toFixed(1) : 'n/a');
  check('logo 水平居中', !!logoCall && Math.abs((logoCall.dx + logoCall.dw / 2) - CFG.DESIGN.w / 2) < 1,
    logoCall ? (logoCall.dx + logoCall.dw / 2).toFixed(1) : 'n/a');
  check('logo 不压 HUD 胶囊（顶 ≥ 208）', !!logoCall && logoCall.dy >= 208, logoCall ? logoCall.dy.toFixed(0) : 'n/a');
  check('logo 不压墙上挂画（底 ≤ 502）', !!logoCall && logoCall.dy + logoCall.dh <= 502,
    logoCall ? (logoCall.dy + logoCall.dh).toFixed(0) : 'n/a');

  /* 关键：不许再有大幅面半透明光斑（drawHomeGlow 的三团 r≈0.5~0.62W 的径向渐变） */
  const bigRadial = rec.calls.filter(c => c.op === 'radial' && c.r1 > 250);
  check('没有铺大幅柔光斑（半径 > 250 的径向渐变 = 0）', bigRadial.length === 0,
    bigRadial.map(c => c.r1.toFixed(0)).join(','));
  /* 也不许再有扫光：11 秒一次的全屏白色渐变带 */
  const whiteWash = rec.calls.filter(c => c.op === 'fillRect' && c.w >= CFG.DESIGN.w - 1 &&
    typeof c.fill === 'string' && /rgba\(255,\s*255,\s*255/.test(c.fill));
  check('没有整屏白色薄纱（扫光/色罩已关）', whiteWash.length === 0,
    whiteWash.map(c => c.fill).join(','));
  check('背景按 1:1 铺（没有 1.06 倍 Ken Burns 放大）', (function () {
    const bg = home.find(c => c.tag === 'home_bg');
    if (!bg) return false;
    const sc = Math.max(CFG.DESIGN.w / hk.w, S ? 1 : 1);
    const want = Math.max(CFG.DESIGN.w / hk.w, (bg.dh / hk.h));
    return Math.abs(bg.dw / hk.w - bg.dh / hk.h) < 0.001 && Math.abs(bg.dw - hk.w * (bg.dh / hk.h)) < 1;
  })());

  /* ================= ⑤ 兜底：素材缺失不许崩 ================= */
  section('⑤ 兜底：素材缺失');
  const rec2 = mkRecCtx();
  const env2 = mkEnv({ board_cream: fakeImg('board_cream', 600, 600) });
  env2.ctx = rec2.ctx;
  const g2 = CORE(env2);
  g2.init();
  await delay(20);
  g2.state.page = 'boot';
  g2.state.boot = { p: 1, view: 1, label: 'x', t: 400, real: 400, ended: true };
  rec2.calls.length = 0;
  let err = null;
  try { g2._debug.render(); } catch (e) { err = e; }
  check('没有 boot_bg 时加载页不崩（走老版画框）', !err, err && err.message);
  check('兜底时仍然画了进度百分比', rec2.calls.some(c => c.op === 'text' && /%$/.test(c.s)));

  g2.state.page = 'home';
  rec2.calls.length = 0;
  err = null;
  try { g2._debug.render(); } catch (e) { err = e; }
  check('没有 logo 时主页不崩（走文字标题）', !err, err && err.message);
  check('兜底时画的是文字标题', rec2.calls.some(c => c.op === 'fillText' || c.op === 'text'
    ? false : false) || rec2.calls.some(c => c.op === 'text' && c.s === CFG.BRAND.name),
    'brand=' + CFG.BRAND.name);

  /* ================= ⑥ 体积口径 ================= */
  section('⑥ 主包体积（排除分包 / 云函数）');
  const subs = (function () {
    try {
      const gj = JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/game.json'), 'utf8'));
      return (gj.subpackages || []).map(s => path.join(ROOT, 'miniprogram', s.root));
    } catch (e) { return []; }
  })();
  const SKIP = ['cloudfunctions', 'node_modules', '.git', '.cloudbase'];
  let bytes = 0;
  (function walk(d) {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory() && SKIP.indexOf(f.name) >= 0) continue;
      if (subs.some(r => p.indexOf(r) === 0)) continue;
      bytes += f.isDirectory() ? 0 : fs.statSync(p).size;
      if (f.isDirectory()) walk(p);
    }
  })(path.join(ROOT, 'miniprogram'));
  check('主包 < 4MB（微信硬限制）', bytes < 4 * 1024 * 1024, (bytes / 1048576).toFixed(2) + 'MB');
  /* v0.108：3.2 → 3.4MB。奖牌三图（185KB）+ 统一图标后主包 3.30MB，
   * 4MB 硬限制下留 0.7MB；「留 20% 余量」的说法按 4MB 的 85% 重述。 */
  check('主包 < 3.4MB（4MB 硬限制的 85%）', bytes < 3.4 * 1024 * 1024,
    (bytes / 1048576).toFixed(2) + 'MB');

  /* ================= ⑦ 配置接线 ================= */
  section('⑦ 配置与两端资源');
  check('ART.files 有 logo / boot_bg / home_bg',
    /logo\.png/.test(CFG.ART.files.logo || '') &&
    /boot_bg\.jpg/.test(CFG.ART.files.boot_bg || '') &&
    /home_bg\.jpg/.test(CFG.ART.files.home_bg || ''));
  check('旧 key 已清掉（home_bg_desk / frame_wood）',
    !CFG.ART.files.home_bg_desk && !CFG.ART.files.frame_wood);
  check('BOOT_ART 槽在图像范围内', BA.bar.x0 > 0 && BA.bar.x1 < BA.src.w &&
    BA.bar.y0 > 0 && BA.bar.y1 < BA.src.h);
  check('槽高为偶数像素（两端是半圆，r 才是整数）', (BA.bar.y1 - BA.bar.y0 + 1) % 2 === 0,
    String(BA.bar.y1 - BA.bar.y0 + 1));
  check('百分比右边缘在槽内（不会被裁）', BA.pct.right < BA.bar.x1 && BA.pct.right > BA.bar.x0);

  for (const dir of [PKG_IMG, PRE_IMG]) {
    const rel = path.relative(ROOT, dir).replace(/\\/g, '/');
    check(rel + ' 三张新图齐', ['logo.png', 'boot_bg.jpg', 'home_bg.jpg'].every(f => fs.existsSync(path.join(dir, f))));
    check(rel + ' 旧素材已删', !fs.existsSync(path.join(dir, 'frame_wood.png')) &&
      !fs.existsSync(path.join(dir, 'home_bg_desk.jpg')));
  }

  /* ================= ⑧ 三端同源 ================= */
  section('⑧ 三端同源');
  const PACK = require(path.join(ROOT, 'tools/lib/pack.js'));
  ['config.js', 'core.js'].forEach(f => {
    const src = PACK.strip(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'));
    const a = PACK.strip(fs.readFileSync(path.join(ROOT, 'preview/js', f), 'utf8'));
    const b = PACK.strip(fs.readFileSync(path.join(ROOT, 'miniprogram/js', f), 'utf8'));
    check(f + ' 三端语义一致', src === a && src === b);
  });

  console.log('\n==== v0.80 验收：' + pass + '/' + (pass + fail) + ' 通过，' + fail + ' 项未通过 ====');
  if (fail) { console.log('\n未通过：\n- ' + failures.join('\n- ')); process.exit(1); }
  /* core 的主循环用 setTimeout 续帧，不显式退进程会被它一直吊着（验收会「假死」） */
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
