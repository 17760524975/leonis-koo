/* v0.121 专项验收：好友榜版式与全国榜 / 本周榜统一
 *
 * 用户 12/10 截图：「好友榜获取到了，页面样式不对，统一一下」。
 * 那条截图里能看出四个问题，这份脚本逐条钉住：
 *   ① 前三名没有奖牌（退回数字）→ 子域图片加载要能命中两条候选路径；
 *   ② 右侧星级图标 + 数字整个不见了 → 星图标落点/尺寸改成主域 drawStar 的同一公式，
 *      素材缺失时画**矢量星**（旧版退回文字 '★'，缺字的机型上就是一片空白）；
 *   ③ 自己那一行的高亮边框是红色 → 改成主域的金色 55%，与「我的名次」卡同色；
 *   ④ 1 号奖牌左翼被画布切掉 → 画布左边留 pad 出血，主域贴图时按
 *      (V.x - pad, V.w + pad) 让出同样的宽度，坐标仍然 1:1。
 * 另外补两条数据侧的问题：
 *   ⑤ 老客户端只写 cleared/streak → 好友整列 ★0（配「通关 103 关」），
 *      pick() 按「通关 × 3」近似（上限 201）；
 *   ⑥ 滚动条粗细/位置/透明度与主域 rankScrollBar 对齐。
 *
 * 用法：node tools/verify_v121.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js', 'config.js'));
const CORE = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8');
const SUB = fs.readFileSync(path.join(ROOT, 'miniprogram', 'openDataContext', 'index.js'), 'utf8');
const FRIEND = fs.readFileSync(path.join(ROOT, 'miniprogram', 'js', 'friendrank.js'), 'utf8');

/* v0.123：行版式的唯一来源是 config —— 直接让生成器算一遍，
 * 断言里读的就是「config 应该生成出来的那组数」。 */
const GENV = require('./gen_odc_layout.js');
const LAY = GENV.build().layout;

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [x]  ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}

/* ---------------- 记录型 ctx ---------------- */
const rec = { texts: [], images: [], strokes: [], rects: [], fills: [] };
function makeCtx() {
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
    textAlign: 'left', textBaseline: 'middle',
    measureText(s) { return { width: String(s).length * 15 }; },
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y, color: base.fillStyle, font: base.font, align: base.textAlign }); },
    fill() { rec.fills.push(base.fillStyle); },
    stroke() { rec.strokes.push({ color: base.strokeStyle, w: base.lineWidth }); },
    rect(x, y, w, h) { rec.rects.push([x, y, w, h]); },
    clip() {}, clearRect() {},
    drawImage(img, x, y, w, h) { rec.images.push({ key: img && img.__key, x, y, w, h }); },
    arc() {}, moveTo() {}, lineTo() {}, fillRect() {}, strokeRect() {},
    setLineDash() {}, save() {}, restore() {}, beginPath() {}, closePath() {},
    arcTo() {}, bezierCurveTo() {}, quadraticCurveTo() {}, scale() {}, translate() {},
    rotate() {}, setTransform() {}, ellipse() {}
  };
  return new Proxy(base, {
    get(t, k) { return k in t ? t[k] : () => {}; },
    set(t, k, v) { t[k] = v; return true; }
  });
}

/* ---------------- 在沙箱里跑一遍子域 ---------------- */
function runSub(friends, me) {
  rec.texts.length = 0; rec.images.length = 0; rec.strokes.length = 0;
  rec.rects.length = 0; rec.fills.length = 0;
  const ctx = makeCtx();
  const sc = { width: 0, height: 0, getContext: () => ctx };
  const cbs = [];
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    Date, Math, JSON, parseInt, isFinite, String, Number, Object, Array, setTimeout: () => 0,
    wx: {
      getSharedCanvas: () => sc,
      onMessage: cb => cbs.push(cb),
      postMessage: () => {},
      createImage() {
        const im = { width: 100, height: 100, __key: null };
        Object.defineProperty(im, 'src', {
          set(v) { im.__key = String(v).replace(/^.*\//, '').replace(/\.png$/, ''); },
          get() { return im.__key; }
        });
        return im;
      },
      getFriendCloudStorage(o) { o.success({ data: friends }); },
      setUserCloudStorage() {}
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(SUB, sandbox, { filename: 'openDataContext/index.js' });
  const send = m => { for (const cb of cbs) cb(m); };
  send({
    type: 'show', w: 566, h: 557, k: 2, scrollY: 0, pad: 16,
    pal: {
      text: '#2C3A4B', sub: '#7A8A9C', rowBg: 'rgba(246,243,238,0.95)',
      rowText: '#2C3A4B', rowSub: '#4E5E72', me: '#FDE7DF', meText: '#E2624A',
      gold: '#FFB93D', line: '#E3E9F2',
      ink0: '#95580B', ink1: '#5E6A78', ink2: '#96522A', ink3: '#77654E'
    },
    me: me
  });
  return { ctx, sc, rec };
}

const KV = (o) => [{ key: 'tangram_v2', value: JSON.stringify(o) }];
const FRIENDS = [
  { nickname: '心平气和', avatarUrl: '', KVDataList: KV({ v: 2, stars: 208, cleared: 103, streak: 12, weekStars: 30 }) },
  { nickname: '有话直说别绕弯', avatarUrl: '', KVDataList: KV({ v: 2, stars: 96, cleared: 55, streak: 4, weekStars: 9 }) },
  { nickname: '小满', avatarUrl: '', KVDataList: KV({ v: 2, stars: 41, cleared: 21, streak: 2, weekStars: 3 }) }
];
const ME = { nick: 'Leonis', avatar: '', cleared: 12, stars: 0, weekStars: 0, streak: 0 };

console.log('v0.121 验收：好友榜版式统一 / 奖牌出血 / 旧数据星数兜底\n');
console.log('== 1. 画布出血与贴图 ==');
const run1 = runSub(FRIENDS, ME);
check('画布宽度 = 行宽 + pad（566+16）', run1.sc.width === (566 + 16) * 2, run1.sc.width);
check('config 里的 pad 与子域默认值一致',
  (CFG.RANK.friend && CFG.RANK.friend.pad) === 16, CFG.RANK.friend);
check('core 贴图时往左让出 pad、宽度加 pad（v0.135：改在 friendBlit 里算设备像素框）',
  /var V = rankView\(\), PADF = \(C\.RANK\.friend && C\.RANK\.friend\.pad\) \|\| 0;/.test(CORE) &&
  /var w = V\.w \+ PADF, h = V\.h \+ friendCardH\(\);/.test(CORE) &&
  /var a = uiPoint\(V\.x - PADF, V\.y\), b = uiPoint\(V\.x - PADF \+ w, V\.y \+ h\);/.test(CORE) &&
  /dx: Math\.round\(\(view\.ox \+ a\[0\] \* s\) \* dpr\)/.test(CORE));
check('core 的 show 消息带上了 pad（并把设备像素宽高 pw/ph 一起发）',
  /w: L\.w, h: V\.h, card: friendCardH\(\), k: box\.k, scrollY: 0, pad: PAD/.test(CORE) &&
  /pw: box\.dw, ph: box\.dh/.test(CORE));
check('friendrank 把 pad 转发进子域（0..40 夹取）',
  /pad: Math\.max\(0, Math\.min\(40, Math\.round\(opt\.pad \|\| 0\)\)\)/.test(FRIEND));

console.log('\n== 2. 前三名奖牌 ==');
const m1 = run1.rec.images.find(i => i.key === 'ic_medal1');
const m2 = run1.rec.images.find(i => i.key === 'ic_medal2');
const m3 = run1.rec.images.find(i => i.key === 'ic_medal3');
check('三枚奖牌都画出来了', !!m1 && !!m2 && !!m3, [!!m1, !!m2, !!m3]);
check('奖牌高 96（与主域 rankRow 同）', m1 && Math.round(m1.h) === 96, m1 && m1.h);
check('1 号奖牌左翼落在出血区里（x ≥ -16，不再被切）', m1 && m1.x >= -16, m1 && +m1.x.toFixed(1));
check('2/3 号奖牌也在画布内', m2 && m2.x >= -16 && m3 && m3.x >= -16);
check('没有把前三名降级成数字', !run1.rec.texts.some(t => /^[123]$/.test(t.s) && t.font.includes('30')));

console.log('\n== 3. 星图标 + 数字（与主域 drawStar 同公式）==');
const s1 = run1.rec.images.find(i => i.key === 'ic_star' && Math.abs((i.y + i.h / 2) - 68) < 2);
check('第一行画了金星图标', !!s1, s1 && { x: +s1.x.toFixed(1), y: s1.y, w: +s1.w.toFixed(1) });
check('星图边长 = 15 × 2.02（主域 ICON_ART.star.box；v0.135 贴图对齐设备像素，容忍 1px）',
  s1 && Math.abs(s1.w - 15 * 2.02) <= 1, s1 && s1.w);
/* 主域：cx = vRight - vw - starR*2.2 - 8；左缘 = cx - side/2 */
const vw208 = '208'.length * 15;
const cx1 = (566 - 24) - vw208 - 15 * 2.2 - 8;
check('星图左缘 = 主域同一落点（容忍 1px 的整像素对齐）',
  s1 && Math.abs(s1.x - (cx1 - 15 * 2.02 / 2)) <= 1,
  s1 && [+s1.x.toFixed(1), +(cx1 - 15.2).toFixed(1)]);
const n208 = run1.rec.texts.find(t => t.s === '208');
check('星数 208 右对齐在 566-24 处', n208 && Math.abs(n208.x - 542) < 0.01 && n208.align === 'right', n208);
check('208 星是金档数字色', n208 && n208.color === '#95580B', n208 && n208.color);
const s0 = run1.rec.images.find(i => i.key === 'ic_star_off');
check('自己 0 星用空星图（不是空白/文字星）', !!s0, s0 && { x: +s0.x.toFixed(1) });
check('画布里不再有「★」文字兜底', !run1.rec.texts.some(t => t.s === '★'));
check('空星图文件存在（旧版缺这张，0 星行整列没图标）',
  fs.existsSync(path.join(ROOT, 'miniprogram', 'openDataContext', 'img', 'ic_star_off.png')));
check('图片加载有第二条候选路径',
  /ART_PATH2 = 'openDataContext\/img\/'/.test(SUB) && /im\.onerror = function/.test(SUB));
check('素材全缺时画矢量星（vstar 存在且被调用）',
  /function vstar\(/.test(SUB) && /vstar\(sx0, y, starR, K\.gold\)/.test(SUB));

console.log('\n== 4. 行底 / 高亮 / 排版 ==');
check('高亮描边是金色 55%（不是红色 35%）',
  run1.rec.strokes.some(s => /rgba\(255,185,61,0\.55\)/.test(s.color)) &&
  !run1.rec.strokes.some(s => /rgba\(226,98,74/.test(s.color)),
  run1.rec.strokes.map(s => s.color));
/* v0.123：行版式改成「config 单一源 + 生成块」，源码里不再出现魔数 ——
 * 断言改成「生成块里的数 == 主域的数，且绘制用的是生成块」。 */
check('行底宽度 = 566 / 高 136 / 圆角 16（与主域行等宽）',
  LAY.row.radius === 16 && LAY.w === 566 && LAY.rowH === 136 &&
  /rr\(0, y - L\.rowH \/ 2, cfg\.w, L\.rowH, ROWR\.radius\)/.test(SUB));
check('名次 x=56 / 头像 x=150 / 名字 x=196（主域同一组数）',
  LAY.row.rankCx === 56 && LAY.row.avaCx === 150 && LAY.row.nameX === 196 &&
  /var rk = i \+ 1, rankCx = ROWR\.rankCx, avaCx = ROWR\.avaCx, nameX = ROWR\.nameX/.test(SUB));
check('昵称 26px、副标题 20px、名字最大宽 = w-200-nameX',
  LAY.row.nameSize === 26 && LAY.row.subSize === 20 && LAY.row.nameMax === 200 &&
  /fit\(it\.nick, cfg\.w - ROWR\.nameMax - nameX, ROWR\.nameSize/.test(SUB) &&
  /it\.cleared \+ ' 关', nameX, y \+ ROWR\.subDy, ROWR\.subSize/.test(SUB));
check('副标题口径与主域 rankSubText 一致（通关 N 关）',
  /return '通关 ' \+ \(item\.v2 \|\| 0\) \+ ' 关'/.test(CORE) && /'通关 ' \+ it\.cleared \+ ' 关'/.test(SUB));
check('头像半径 34 / 圆角 0.44r（主域同口径）',
  LAY.row.avaR === 34 && /drawAvatar\(it\.avatar, avaCx, y, ROWR\.avaR/.test(SUB) &&
  /Math\.round\(r \* 0\.44\)/.test(SUB));

console.log('\n== 5. 滚动条与主域一致 ==');
check('宽 6 / 右边距 6 / 上下内缩 4',
  LAY.bar.w === 6 && LAY.bar.x === 6 && LAY.bar.pad === 4 &&
  /var tw = B\.w, tx = cfg\.w - B\.x - tw, ty = B\.pad, th = cfg\.h - B\.pad \* 2/.test(SUB));
check('轨道 10% / 滑块 34%（主域 same）',
  /rgba\(K\.rowText, 0\.10\)/.test(SUB) && /rgba\(K\.rowText, 0\.34\)/.test(SUB) &&
  /hexA\(COL\.text \|\| '#2C3A4B', 0\.10\)/.test(CORE) && /hexA\(COL\.text \|\| '#2C3A4B', 0\.34\)/.test(CORE));
check('最短滑块 36', /Math\.max\(36, th \* \(cfg\.h \/ \(m \+ cfg\.h\)\)\)/.test(SUB));

console.log('\n== 6. 老客户端数据：星数兜底 ==');
const legacy = [
  { nickname: '旧数据甲', avatarUrl: '', KVDataList: [{ key: 'tangram', value: JSON.stringify({ cleared: 103, streak: 5 }) }] },
  { nickname: '旧数据乙', avatarUrl: '', KVDataList: [{ key: 'tangram', value: JSON.stringify({ cleared: 0, streak: 0 }) }] }
];
const run2 = runSub(legacy, ME);
check('只有 cleared 的记录按 通关×3 近似（103 → 201 上限）',
  run2.rec.texts.some(t => t.s === '201' && t.align === 'right'),
  run2.rec.texts.filter(t => t.align === 'right').map(t => t.s));
check('0 关的旧记录仍是 0 星（不瞎给星）',
  run2.rec.texts.some(t => t.s === '0' && t.align === 'right'));
const real = [{ nickname: '新数据', avatarUrl: '', KVDataList: KV({ v: 2, stars: 0, cleared: 40, streak: 1 }) }];
const run3 = runSub(real, ME);
check('记录里**有** stars 字段时用真值（0 就是 0）',
  run3.rec.texts.some(t => t.s === '0' && t.align === 'right') &&
  !run3.rec.texts.some(t => t.s === '120' || t.s === '201'));

console.log('\n== 7. 版本 / 三端 ==');
check('config 版本 ≥ v0.121', require('./vercmp')(CFG.version) >= require('./vercmp')('v0.121'), CFG.version);
const semHash = p => require('crypto').createHash('md5')
  .update(require('./lib/pack.js').strip(fs.readFileSync(path.join(ROOT, p), 'utf8'))).digest('hex').slice(0, 8);
check('preview / miniprogram 的 core.js 与源码同语义',
  semHash('js/core.js') === semHash('miniprogram/js/core.js') &&
  semHash('js/core.js') === semHash('preview/js/core.js'));
check('preview / miniprogram 的 config.js 与源码同语义',
  semHash('js/config.js') === semHash('miniprogram/js/config.js') &&
  semHash('js/config.js') === semHash('preview/js/config.js'));

console.log(`\n==== v0.121 验收：${ok}/${ok + fail} 通过，${fail} 项未通过 ====`);
process.exit(fail ? 1 : 0);
