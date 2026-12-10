/* v0.88 专项验收：主页入口图标放大
 * 用法：node tools/verify_v088.js
 *
 * 用户反馈：「主页左右两侧的图标中心圆形图标太小了，显得留白的区域太大，可以把圆形图标放大一点」。
 *
 * 根因：v0.85 把入口图标从 37 放大到 51（32×1.6），但贴图**自带一圈奶油圆底**，
 * 圆底和 88 的白卡几乎同色 —— 肉眼能看见的"实心"只有圆底中间那颗图案（约 30px），
 * 四周空一大圈白。所以按"圆底直径"而不是"图案直径"来定尺寸。
 *
 * 分三层验：
 *   A 配置（2.2 / 70.4px / 卡宽 80% / 四周留白 8.8px）
 *   B 绘制（五枚入口都按这个尺寸画、且都居中在卡片里）
 *   C 兜底（图没加载到时不放大矢量 —— 否则一颗 70px 的深棕矢量奖杯糊满整张卡）
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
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

/* ---------- 记录型 ctx：记 drawImage / scale ---------- */
function mkRecCtx() {
  const calls = [];
  const scales = [];
  let m = [1, 0, 0, 1, 0, 0];           // 简化变换栈：只需知道当前累计缩放
  const stack = [];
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
      if (h !== undefined) calls.push(Object.assign(base, { dx: e, dy: f, dw: g, dh: h }));
      else calls.push(Object.assign(base, { dx: a, dy: b, dw: c, dh: d }));
    },
    fillRect() {}, strokeRect() {}, fillText() {}, strokeText() {},
    save() { stack.push(m.slice()); }, restore() { if (stack.length) m = stack.pop(); },
    translate() {}, rotate() {},
    scale(x, y) { m = [m[0] * x, 0, 0, m[3] * (y == null ? x : y), 0, 0]; scales.push(Math.abs(m[0])); },
    setTransform() {}, clip() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
    arc() {}, arcTo() {}, rect() {}, bezierCurveTo() {}, quadraticCurveTo() {}, ellipse() {},
    fill() {}, stroke() {}, setLineDash() {},
    measureText: (s) => ({ width: String(s).length * 12 })
  };
  return { ctx, calls, scales };
}
function fakeImg(tag, w, h) { return { _tag: tag, width: w || 112, height: h || 112, src: tag }; }
function mkEnv(images, rec) {
  const store = {};
  return {
    ctx: rec.ctx,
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
  if (withIcons) ICON_KEYS.forEach(k => { o[k] = fakeImg(k, 112, 112); });
  return o;
}
async function renderHome(images) {
  const rec = mkRecCtx();
  const env = mkEnv(images, rec);
  const g = CORE(env);
  g.init();
  await delay(20);
  g.state.save.unlockedMax = 999;
  g.state.page = 'home';
  rec.calls.length = 0; rec.scales.length = 0;
  let err = null;
  try { g._debug.render(); } catch (e) { err = e; }
  return { g, rec, err };
}

async function main() {
  console.log('v0.88 验收：主页入口图标放大');
  console.log('版本 ' + CFG.version);

  const H = CFG.LAYOUT.HOME;
  const scale = H.entryIconScale;
  const side = 32 * scale;
  const margin = (H.entryW - side) / 2;

  /* ================= A. 配置 ================= */
  section('A 配置：圆底直径 / 卡宽占比 / 四周留白');
  check('entryIconScale 已从 1.6 抬到 2.2', Math.abs(scale - 2.2) < 1e-9, String(scale));
  check('入口图标边长 = 32×scale = 70.4', Math.abs(side - 70.4) < 0.01, side.toFixed(1) + 'px');
  check('圆底直径占卡宽 ≥ 75%（v0.85 只有 58%）', side / H.entryW >= 0.75,
    (100 * side / H.entryW).toFixed(0) + '%');
  check('四周仍留一道白框（≥ 6px，不压住卡片描边）', margin >= 6 && margin <= 14,
    margin.toFixed(1) + 'px');
  check('卡片尺寸没动（88 / 圆角 26 的口径不变）', H.entryW === 88, H.entryW + 'px');
  check('标签没被图标压到（卡底到文字 ≥ 12px）', H.labelDy - H.entryW / 2 >= 12,
    (H.labelDy - H.entryW / 2).toFixed(0) + 'px');

  /* ================= B. 绘制 ================= */
  section('B 绘制：五枚入口都按新尺寸画且居中');
  const w = await renderHome(mkImgs(true));
  check('主页渲染无异常', !w.err, w.err ? w.err.message : '');
  const icons = w.rec.calls.filter(c => c.op === 'drawImage' && /^ic_/.test(String(c.tag)));
  const ENTRY = ['ic_skin', 'ic_invite', 'ic_rank', 'ic_online', 'ic_gear'];
  const ent = icons.filter(c => ENTRY.indexOf(c.tag) >= 0);
  check('五枚入口图标都画出来了', ENTRY.every(t => ent.some(c => c.tag === t)),
    ent.map(c => c.tag).join(','));
  check('入口图标边长全部 = 70.4', ent.length === 5 && ent.every(c => Math.abs(c.dw - side) < 0.01),
    ent.map(c => c.dw.toFixed(1)).join('/'));
  check('入口图标是正方形（dw = dh）', ent.every(c => Math.abs(c.dw - c.dh) < 0.01));
  /* 居中：卡片热区中心 == 图标中心。热区存的是左上角，故比 x + w/2。 */
  const hits = w.g._debug.hitList();
  const pair = [['entry_skin', 'ic_skin'], ['entry_invite', 'ic_invite'],
    ['entry_rank', 'ic_rank'], ['online_claim', 'ic_online']];
  const offs = pair.map(([hid, tag]) => {
    const h = hits.find(x => x.id === hid);
    const c = icons.find(x => x.tag === tag);
    if (!h || !c) return 999;
    return (c.dx + c.dw / 2) - (h.x + h.w / 2);
  });
  check('图标在卡片里水平居中（偏差 ≤ 0.5px）', offs.every(v => Math.abs(v) <= 0.5),
    offs.map(v => v.toFixed(1)).join(','));
  /* 竖向：卡片中心 == 图标中心（drawButton 里 dy 只受按下态影响，这里没按） */
  const vOffs = pair.map(([hid, tag]) => {
    const h = hits.find(x => x.id === hid);
    const c = icons.find(x => x.tag === tag);
    if (!h || !c) return 999;
    return (c.dy + c.dh / 2) - (h.y + h.h / 2);
  });
  check('图标在卡片里垂直居中（偏差 ≤ 0.5px）', vOffs.every(v => Math.abs(v) <= 0.5),
    vOffs.map(v => v.toFixed(1)).join(','));

  /* ================= C. 兜底 ================= */
  section('C 兜底：图没到时不放大矢量');
  const n = await renderHome(mkImgs(false));
  const dNo = n.rec.calls.filter(c => c.op === 'drawImage' && /^ic_/.test(String(c.tag)));
  check('没有贴图时不画 drawImage（矢量兜底生效）', !n.err && dNo.length === 0, dNo.length + ' 次');
  /* 矢量分支走 ctx.scale(s, s)。若入口把 2.2 直接传给矢量，会有一条 ≈2.2 的 scale。
   * 允许 1.0（默认）与工具按钮那几档，只要不出现"放大到 2.2"的矢量就行。 */
  const big = n.rec.scales.filter(v => v > 2.0);
  check('矢量兜底没有被放大到 2.2（不糊满整张卡）', big.length === 0,
    big.length ? big.map(v => v.toFixed(2)).join(',') : '无 >2.0 的矢量缩放');
  const cs = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8');
  check('源码里放大前先判了贴图在位（env.images[icRec.key]）',
    /if \(icRec && env\.images && env\.images\[icRec\.key\]\)/.test(cs));

  /* ================= D. 三端一致 ================= */
  section('D 三端一致');
  /* 不能拿整份文本比对：sync 会把注释/缩进 strip 掉，preview 与 miniprogram 本来就
   * 和源不同字。这里只比对**语义要点**，全量一致性由 `node tools/sync.js --check` 守。 */
  const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
  const THREE = ['js/', 'preview/js/', 'miniprogram/js/'];
  const hasAll = (file, needles) => THREE.every(p => {
    const s = rd(p + file);
    return needles.every(n => s.indexOf(n) >= 0);
  });
  check('config 三份都有 entryIconScale: 2.2',
    hasAll('config.js', ['entryIconScale: 2.2']));
  check('core 三份都有「先判贴图在位再放大」这段',
    hasAll('core.js', ['entryIconScale', 'env.images[icRec.key]']));

  console.log('\n' + (fail ? '✗ 失败 ' + fail + ' 项：\n  ' + failures.join('\n  ') : '✓ 全部通过') +
    '\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
