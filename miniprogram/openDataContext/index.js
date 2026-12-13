/* 方寸巧拼 · 好友榜（微信开放数据域）
 *
 * 这个文件跑在「开放数据域」里：一个独立的 JS 环境，只能访问关系链相关 API，
 * 拿不到主域的任何变量（也不能 require 主域的 config/core）。
 * 它把好友榜画到 sharedCanvas 上，主域再把这块画布贴进排行榜卡片。
 *
 * 数据流：
 *   主域 wx.setUserCloudStorage({key:'tangram_v2'})  → 微信关系链云存储
 *   本文件 wx.getFriendCloudStorage({keyList:[...]}) → 好友们写的那份
 *   主域 postMessage({type:'show', w, h, k, me}) → 本文件按尺寸重画
 *   本文件 wx.postMessage({type:'friendRank', …})   → 主域画「我的名次」常驻卡
 *
 * v0.65（口径见 docs/v0.63-排行榜重设计规格.md）：
 *   · 排序改成按**星数**（stars ↓ cleared ↓ streak ↓ 昵称），与全服榜同口径；
 *   · KV 读 v2（带 stars/weekStars），兼容旧的 'tangram' 键 30 天；
 *   · 只画前 7 行，**自己不在前 7 时不顶掉第 7 行** —— 我的名次由主域常驻卡负责；
 *   · 画完把名次 postMessage 回主域，主域据此显示「好友里第 N 名 / 再得 X 星」。
 *
 * v0.119：
 *   · 星按星数分四档上色（金/银/铜/空），与主域 C.RANK.starTier[0] 同一组阈值；
 *   · 支持主域发来的 {type:'scroll', y} —— 只在画布内平移 + 裁剪，不重新拉好友数据
 *     （每拖一帧都调 getFriendCloudStorage 会被频控，也会白屏）；
 *   · 回执里带上 nickname 兼容（官方文档写 nickName、真机回 nickname，两个都收）。
 */
'use strict';

var KEY = 'tangram_v2';
var KEY_OLD = 'tangram';
var sc = wx.getSharedCanvas();
var ctx = sc.getContext('2d');

/* v0.123：行版式**不再手抄**。
 * 下面这个块由 tools/gen_odc_layout.js 从 js/config.js 的 RANK.list 生成，
 * 改版式只改 config，然后跑一次生成器；手改这里会被 --check 打回。
 * 用户 12/10 第四次：「三榜的布局、五角星、数字颜色、一二三名奖牌都要统一」——
 * 老做法是两边各维护一份数字，漂移是必然的。 */
/* ==== LAYOUT:BEGIN（由 tools/gen_odc_layout.js 从 js/config.js 生成，勿手改） ==== */
var LAYOUT = {
  "w": 566,
  "h": 608,
  "rowH": 136,
  "step": 152,
  "rows": 4,
  "pad": 16,
  "row": {
    "rankCx": 56,
    "avaCx": 150,
    "nameX": 196,
    "avaR": 34,
    "medalH": 96,
    "nameSize": 26,
    "subSize": 20,
    "valSize": 28,
    "rankSize": 30,
    "nameDy": -18,
    "subDy": 20,
    "starR": 15,
    "starBox": 2.02,
    "vRight": 24,
    "nameMax": 200,
    "radius": 16
  },
  "starTier": [200, 100, 40],
  "starInk": ["#95580B", "#5E6A78", "#96522A", "#77654E"],
  "bar": {
    "x": 6,
    "w": 6,
    "pad": 4
  },
  "mine": {
    "h": 110,
    "row": {
      "badgeCx": 44,
      "badgeDy": -20,
      "badgeR": 24,
      "badgeSize": 22,
      "medalMax": 64,
      "medalH": 58,
      "avaCx": 112,
      "avaR": 30,
      "nameX": 156,
      "nameSize": 24,
      "namePadR": 180,
      "valRight": 24,
      "valSize": 22,
      "starR": 14,
      "hintX": 24,
      "hintDy": 30,
      "hintSize": 18,
      "radius": 20,
      "borderA": 0.35
    }
  },
  "cardHint": "好友榜 · 按总星数排 · 通关的好友才会出现",
  "font": "\"PingFang SC\",\"Heiti SC\",\"Microsoft YaHei\",\"Noto Sans CJK SC\",\"Source Han Sans SC\",\"Hiragino Sans GB\",sans-serif"
};

/* 子域内部沿用的短名（旧代码里到处是 L.xxx / TIER / STAR_BOX） */
var L = { w: LAYOUT.w, h: LAYOUT.h, rowH: LAYOUT.rowH, step: LAYOUT.step, rows: LAYOUT.rows };
var ROWR = LAYOUT.row;
var TIER = LAYOUT.starTier;
var STAR_BOX = LAYOUT.row.starBox;
var MINE = LAYOUT.mine;
/* ==== LAYOUT:END ==== */

/* 与 config.COLORS 对齐的一小份配色（主域每次 show 都会带 pal 过来覆盖，
 * v0.47：这组只剩「兜底」用途 —— 深色皮肤下主域会传深色的一套，
 * 否则好友榜会在深色卡片里贴一张浅色列表） */
var K = {
  text: '#2C3A4B', sub: '#7A8A9C', rowBg: 'rgba(246,243,238,0.95)',
  /* v0.49：行底与行字分开传。旧版昵称直接用 K.text，深色主域下 K.text 变白，
   * 而行底若还是浅米色就整行消失；现在主域传 rowText / rowSub 配对字色。 */
  rowText: '#2C3A4B', rowSub: '#4E5E72',
  me: '#FDE7DF', meText: '#E2624A', gold: '#FFB93D', line: '#E3E9F2',
  /* v0.119：星数数字的四档色 [金,银,铜,低]，与主域 C.RANK.starInk 同值。
   * v0.123：直接取生成块里的 LAYOUT.starInk —— 不再手抄第二份。
   * applyPal 只收字符串，所以这里按 4 个独立字段传，下面再拼成数组。 */
  ink0: LAYOUT.starInk[0], ink1: LAYOUT.starInk[1],
  ink2: LAYOUT.starInk[2], ink3: LAYOUT.starInk[3]
};
var K_DEFAULT = {};
(function () { for (var k in K) K_DEFAULT[k] = K[k]; })();
/* 只认这几个 key，其它字段一律忽略（防止主域改名后把配色带崩） */
function applyPal(pal) {
  for (var k in K_DEFAULT) K[k] = K_DEFAULT[k];
  if (!pal) return;
  for (var j in K_DEFAULT) {
    if (typeof pal[j] === 'string' && pal[j]) K[j] = pal[j];
  }
}
var MEDAL = ['#F5B73D', '#C9D3DD', '#E0A276'];
var FALLBACK = ['#FF8A5B', '#4FA8E0', '#63C88B', '#A87BE8', '#D96A9B', '#FFC53D', '#3FB8B0'];

/* v0.119：星数分档下限 [金, 银, 铜] —— 改用生成块里的 TIER（= config.RANK.starTier[0]）。
 * v0.123：不再在这里写一份，避免与主域分档阈值漂移。 */
/* 分档 → 星图标（v0.120：恒金星；0 星才是灰星的空状态）。
 * 用户 12/10 第三次说明：「五角星图标颜色不要变，都使用金色的，只是数字变颜色」。 */
function starTierIdx(v) {
  var n = v | 0;
  if (n >= TIER[0]) return 0;
  if (n >= TIER[1]) return 1;
  if (n >= TIER[2]) return 2;
  return 3;
}
function starKey(v) {
  return (v | 0) > 0 ? 'ic_star' : 'ic_star_off';
}
/* 星数数字的四档色（用户 12/10：数字要按由小变大换颜色） */
function starInk(v) {
  return K['ink' + starTierIdx(v)] || K.rowText;
}
/* v0.120：把微信的 errMsg 翻成人话。
 * getFriendCloudStorage 失败十有八九不是代码问题，而是后台配置 / 隐私授权：
 *   · 1025 / 1026「please go to mp to announce your privacy usage」
 *        → 后台《用户隐私保护指引》没有声明任何用户信息（「微信朋友关系」就在表里）
 *   · 112「api scope is not declared in the privacy agreement」
 *        → 声明了别的，但没声明「微信朋友关系」
 *   · 104「privacy permission is not authorized」
 *        → 玩家还没在隐私弹窗里点过同意
 * 这三种后台能修、玩家也能修（重新进一次 / 点同意），把英文原话摆给现场只会被当成 bug。 */
function why(e) {
  var s = String((e && (e.errMsg || e.message)) || '');
  if (/announce your privacy|1025|1026/i.test(s))
    return '后台没声明「微信朋友关系」，去 设置-服务内容声明 补上';
  if (/scope is not declared|112/i.test(s))
    return '后台隐私指引里没勾「微信朋友关系」';
  if (/privacy permission is not authorized|104/i.test(s))
    return '还没同意隐私授权，重新进一次会再问你';
  if (/implement the privacy pop-up/i.test(s))
    return '后台「隐私授权弹窗」没开启（设置-基本设置）';
  if (/frequen|too many|limit/i.test(s))
    return '读太频繁，等一下再点「好友榜」';
  if (/network|timeout|fail to fetch|-1/i.test(s))
    return '网络不稳，再点一次「好友榜」';
  return s.replace(/^[A-Za-z]+:fail\s*/, '').slice(0, 42);
}

/* v0.122：sx / sy = 「设计 px → 画布像素」的真实比例，由 sizeCanvas 按读回的
 * 画布尺寸算出来（不再是固定的 cfg.k）。两者不等时画布内部会变形，
 * 但主域按「整块画布 → 请求矩形」贴图，正好抵消，最终仍然是 1:1。 */
var cfg = { w: L.w, h: L.h, k: 2, pad: 16, sx: 2, sy: 2, me: null, scrollY: 0,
  /* v0.127：视口下面那张「我的名次」卡的高度（主域在 show 里给，0 = 不画）。
   * 画布总高 = h + card；滚动、裁剪、滚动条都仍然只用 h。 */
  card: 0,
  /* v0.135：主域算好的**整数设备像素**宽高（含左侧出血与名次卡）。
   * 有它就直接按它开画布 —— 主域贴回来时是 1:1，文字/头像/星图标零重采样。
   * 没有（老主域）时退回「逻辑尺寸 × k」。 */
  pw: 0, ph: 0 };
var rows = [];            // [{nick, avatar, stars, cleared, streak, weekStars, me}]
var state = 'init';       // init | loading | ready | error
var errMsg = '';
var imgs = {};            // url -> Image（加载完重画）

/* ---------------- 画布尺寸 / 缩放 ---------------- */
/* v0.121：画布比行宽多出左侧 cfg.pad 的「出血」。
 * 前三名的奖牌是按 96 高、按图的长宽比算宽的，1 号奖牌宽约 132，
 * 圆心在行内 56 处 → 左缘落在行外 −10 —— 主域画的时候可以溢出到卡片上，
 * 子域画在画布上就会被画布左边界切掉（用户截图里 1 号奖牌少了一角）。
 * 所以画布左右各留 pad，主域贴图时按 (V.x - pad, V.w + pad) 贴，坐标仍然 1:1。 */
var cvRO = false;          // v0.127：画布是否只读（赋值被平台忽略）—— 只试一次
function sizeCanvas() {
  var W = cfg.w + cfg.pad, H = cfg.h + (cfg.card | 0);
  /* v0.135：优先用主域算好的整数设备像素（pw/ph）——
   * 它 = 主域那块贴图矩形的真实像素宽高，开成一样大就能 1:1 贴，不再重采样。
   * 没有就退回「逻辑尺寸 × k」（老主域 / 调试）。 */
  var wantW = Math.round(cfg.pw > 0 ? cfg.pw : W * cfg.k);
  var wantH = Math.round(cfg.ph > 0 ? cfg.ph : H * cfg.k);
  /* v0.127：**只赋值一次，认不出就认输**。
   * 开发者工具 / 部分基础库的 sharedCanvas 是只读的：赋值被静默忽略，
   * 于是 `sc.width !== wantW` 永远成立 —— 旧版每帧都会再赋一次，
   * 控制台被「Cannot assign to read only canvas」刷屏（每次都带一条
   * RangeError 堆栈），模拟器卡到页签点不动。用户 12/11 的「很卡」里，
   * 这一条在 devtools 上占很大比重。
   * 试一次不生效就记下只读，之后按画布**真实尺寸**铺满（几何仍然 1:1，
   * 只是清晰度只能跟着平台给的尺寸走）。 */
  if (!cvRO && (sc.width !== wantW || sc.height !== wantH)) {
    try { sc.width = wantW; sc.height = wantH; } catch (e) { cvRO = true; }
    if (sc.width !== wantW || sc.height !== wantH) cvRO = true;
  }
  /* v0.122（真机「排名被放大了」的根因）：
   * 原来这里按 cfg.k 设变换 —— 也就是**相信画布一定是我们请求的那个尺寸**。
   * 真机实测不是：有些基础库会把 sharedCanvas 改成别的尺寸（跟着主画布的比例走），
   * 我们按 2 倍画、画布只按 1 倍大，贴回主域就变成「横着拉大、竖着压扁」，
   * 于是奖牌巨大、头像压成宽条、右侧星数被挤出画布。
   * 现在按**读回来的真实尺寸**铺满整块画布：主域把整块画布贴进它请求的那块矩形，
   * 这里的（可能非等比的）缩放正好被贴图抵消，几何永远是 1:1 —— 画布多大都不变形。
   * 代价只是清晰度跟着真实尺寸走（尺寸对时仍然是 cfg.k 倍超采样）。 */
  var aw = sc.width || wantW, ah = sc.height || wantH;
  cfg.sx = aw / W;
  cfg.sy = ah / H;
  ctx.setTransform(cfg.sx, 0, 0, cfg.sy, cfg.sx * cfg.pad, 0);
}

/* ---------------- 小工具 ---------------- */
function rr(x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function text(s, x, y, size, color, align, weight) {
  ctx.save();
  ctx.font = (weight || '400') + ' ' + size + 'px ' + LAYOUT.font;
  ctx.fillStyle = color;
  ctx.textAlign = align || 'left';
  ctx.textBaseline = 'middle';
  /* v0.135：字的位置对齐到**设备像素**再栅格化。
   * 子域的坐标是设计 px，变换里的 sx/sy 通常不是整数（常见 1.25 / 1.31），
   * 于是整数设计坐标落到半个设备像素上，字形边缘被抗锯齿糊掉一层。
   * 这里把落点折到最近的整像素 —— 位移最多半个设备像素（肉眼看不出来），
   * 但每一笔都正好压在像素格上，字会明显更实。 */
  var sx = cfg.sx || 1, sy = cfg.sy || 1;
  ctx.fillText(s, Math.round(x * sx) / sx, Math.round(y * sy) / sy);
  ctx.restore();
}
/* v0.135：贴图也按设备像素取整并铺满整数像素 —— 头像的圆角、奖牌的高光、
 * 星图的尖角都在整像素上采样，缩放时不会出现半像素糊边。
 * w/h 至少一个设备像素，免得极小尺寸被四舍五入成 0 后 drawImage 直接跳过。 */
function dimg(img, x, y, w, h) {
  var sx = cfg.sx || 1, sy = cfg.sy || 1;
  /* 向外取整：目标矩形一定要**盖住**原矩形（向内取整会在圆角裁剪里留一圈发丝缝） */
  var X0 = Math.floor(x * sx), Y0 = Math.floor(y * sy);
  var X1 = Math.ceil((x + w) * sx), Y1 = Math.ceil((y + h) * sy);
  if (X1 <= X0) X1 = X0 + 1;
  if (Y1 <= Y0) Y1 = Y0 + 1;
  try {
    ctx.drawImage(img, X0 / sx, Y0 / sy, (X1 - X0) / sx, (Y1 - Y0) / sy);
  } catch (e) {}
}
function fit(s, max, size, weight) {
  s = String(s == null ? '' : s);
  ctx.save();
  ctx.font = (weight || '400') + ' ' + size + 'px ' + LAYOUT.font;
  if (ctx.measureText(s).width <= max) { ctx.restore(); return s; }
  while (s.length > 1 && ctx.measureText(s + '…').width > max) s = s.slice(0, -1);
  ctx.restore();
  return s + '…';
}

/* v0.121：主域 hexA() 的等价物 —— 金边 / 滚动条都要「同一色不同透明度」。
 * 只处理 #RGB / #RRGGBB 和已经是 rgba() 的串，其它原样返回。 */
function rgba(c, a) {
  c = String(c || '#000');
  if (c.charAt(0) !== '#') return c;
  if (c.length === 4) {
    c = '#' + c.charAt(1) + c.charAt(1) + c.charAt(2) + c.charAt(2) + c.charAt(3) + c.charAt(3);
  }
  if (c.length !== 7) return c;
  var r = parseInt(c.slice(1, 3), 16), g = parseInt(c.slice(3, 5), 16), b = parseInt(c.slice(5, 7), 16);
  return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
}

/* v0.130：图片/文字清晰度。
 * 子域是按 cfg.k 倍超采样画的（k 由主域按屏幕密度向上取整），贴回主域时是**缩小**。
 * 缩小时不开高质量插值，头像的圆角边、奖牌的高光会被最近邻采样拉出锯齿；
 * 字也是同一回事（字由 canvas 自己栅格化，这里只管图片的采样质量）。
 * 单独包一层：部分基础库的 ctx 没有这个属性，赋值会抛错。 */
function smooth() {
  try { ctx.imageSmoothingEnabled = true; } catch (e) {}
  try { ctx.imageSmoothingQuality = 'high'; } catch (e2) {}
}

/* v0.121：星图标的美术图没加载出来时画矢量星（主域 drawStar 的同一条路径）。
 * 旧版这里退回文字 '★' —— 老机型 / 特殊字库里这个字形会缺，画出来是一片空白，
 * 表现就是「星星凭空消失」。矢量星零字体依赖，且 tint 恒金，与主域口径一致。 */
function vstar(cx, cy, r, tint) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  for (var i = 0; i < 10; i++) {
    var a = -Math.PI / 2 + i * Math.PI / 5;
    var rr2 = i % 2 === 0 ? r : r * 0.45;
    var x = Math.cos(a) * rr2, y = Math.sin(a) * rr2;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = tint || K.gold;
  ctx.fill();
  ctx.restore();
}
/* 与 config.ICON_ART.star.box 同值 —— 改读生成块里的 STAR_BOX（=2.02） */

/* v0.107：奖牌 / 五角星美术图标（开放数据域独立加载，路径相对本目录）
 *
 * v0.121：**两条候选路径**都要试。真机上开放数据域解析相对路径的基准点并不统一
 * （有的按开放数据域目录、有的按小游戏根目录），只写 'img/x.png' 一旦解析错，
 * 奖牌就退回数字、星星就退回矢量 —— 用户 12/10 截图里「好友榜全是数字、没有星星」
 * 正是这一条（0 星那几行还额外缺 ic_star_off.png，见 img/）。
 * 现在先试 'img/x.png'，onerror 再试 'openDataContext/img/x.png'，两条都不行才用矢量兜底。 */
var ART = {};
var ART_PATH2 = 'openDataContext/img/';
(function () {
  if (!wx.createImage) return;
  ['ic_medal1', 'ic_medal2', 'ic_medal3', 'ic_star', 'ic_star_off'].forEach(function (n) {
    var im = wx.createImage();
    ART[n] = im;
    im.onload = function () { try { draw(); } catch (e) {} };
    im.onerror = function () {
      if (im.__tried) return;
      im.__tried = true;
      try { im.src = ART_PATH2 + n + '.png'; } catch (e) {}
    };
    try { im.src = 'img/' + n + '.png'; } catch (e) {}
  });
})();

/* 头像：加载完再重画一次；失败就画首字 */
/* v0.135：老账号的微信头像是 http://thirdwx.qlogo.cn/…，小游戏只允许加载 https，
 * 原样喂给 wx.createImage 会 onerror —— 那一行就永远只有首字头像。
 * 统一把协议升到 https（qlogo 两种协议都通），这是「没头像」的一大来源。 */
function avaUrl(u) {
  var s = String(u || '').trim();
  if (/^http:\/\//i.test(s)) s = 'https://' + s.slice(7);
  return s;
}
function drawAvatar(url, cx, cy, r, nick, color) {
  url = avaUrl(url);
  var img = url ? imgs[url] : null;
  /* v0.107：四角有弧边的正方形（与主域 drawAvatar 同口径） */
  if (img && img.__ok) {
    ctx.save();
    rr(cx - r, cy - r, r * 2, r * 2, Math.round(r * 0.44));
    ctx.clip();
    smooth();      // v0.130：头像是缩小贴回来的，高质量采样才不糊边
    dimg(img, cx - r, cy - r, r * 2, r * 2);   // v0.135：按设备像素整数落点
    ctx.restore();
    return;
  }
  ctx.save();
  rr(cx - r, cy - r, r * 2, r * 2, Math.round(r * 0.44));
  ctx.fillStyle = color || K.gold;
  ctx.fill();
  ctx.restore();
  text(String(nick || '玩').slice(0, 1), cx, cy + 1, Math.round(r * 0.95), '#FFFFFF', 'center', '700');
  if (url && !imgs[url] && wx.createImage) {
    var im = wx.createImage();
    imgs[url] = im;
    im.__ok = false;
    im.onload = function () { im.__ok = true; draw(); };
    im.onerror = function () { im.__bad = true; };
    try { im.src = url; } catch (e) {}
  }
}

/* ---------------- 数据 ---------------- */
function num(v) {
  if (typeof v === 'number' && isFinite(v)) return v;
  var n = parseInt(v, 10);
  return isFinite(n) ? n : 0;
}
/* v0.65：一份 KV 记录 → 归一化。v2 带 stars/weekStars；旧键只有 cleared/streak，
 * 兼容期按「通关数 × 3」给个近似星数，等老客户端升级后自然被真实值覆盖。 */
function pick(f) {
  var arr = f.KVDataList || [], i, o = null;
  for (i = 0; i < arr.length; i++) {
    var it = arr[i];
    if (!it) continue;
    if (it.key === KEY) { o = it; break; }
    if (it.key === KEY_OLD && !o) o = it;      // 旧键只作兜底，找到 v2 就不看它
  }
  if (!o) return { stars: 0, cleared: 0, streak: 0, weekStars: 0 };
  try {
    var d = JSON.parse(o.value) || {};
    var cleared = Math.max(0, num(d.cleared));
    var stars = Math.max(0, num(d.stars));
    /* v0.121：v0.65 的注释写了「旧键按通关数 × 3 近似」，但代码一直没做 ——
     * 结果老客户端写下的好友记录（只有 cleared/streak）整列显示 ★0，
     * 用户 12/10 截图里「通关 103 关 · ★ 0」就是这条。
     * 只在**记录里根本没有 stars 字段**时近似；有字段就是真值（哪怕是 0）。 */
    if (!('stars' in d) && cleared > 0) stars = Math.min(cleared * 3, 201);
    return {
      stars: stars,
      cleared: cleared,
      streak: Math.max(0, num(d.streak)),
      weekStars: Math.max(0, num(d.weekStars))
    };
  } catch (e) { return { stars: 0, cleared: 0, streak: 0, weekStars: 0 }; }
}

/* v0.128：**同一个人只占一行**。
 * 用户 12/11 截图：好友榜第 2、3 名都是「Leonis · 通关 8 关 · 21 星」，头像一模一样。
 * 两个来源都能造出这件事：
 *   ① getFriendCloudStorage 偶尔把同一个 openid 返回两条（分页/缓存合并的锅）；
 *   ② 好友数据里**本来就带着自己**（自己也玩过这个游戏），而下面又无条件追加一条 cfg.me。
 * 于是「我」出现两次、名次还各占一位 —— 玩家看到的是"榜坏了"。
 * 去重键：openid 优先；没有 openid 时用「昵称|头像」。头像 URL 微信按人下发、
 * 互相不会撞，所以即使昵称被改过（好友那条是旧昵称、cfg.me 是新昵称），
 * 靠头像也能认出是同一个人。合并时数值取较大值（同一人的两条记录，别取小的）。 */
function idKey(o) {
  var oid = o && (o.openid || o.openId || o.uid);
  if (oid) return 'id:' + String(oid);
  return 'na:' + String((o && o.nick) || '') + '|' + String((o && o.avatar) || '');
}
/* v0.130：头像 URL 的**归一化键**。微信头像同一个人的不同尺寸是两个 URL
 * （末段 /0、/132、/640，有的 CDN 还会带 ?x-oss-process=…），直接拿整串比
 * 会把同一个人认成两个。这里只留「域名 + 路径」，尺寸段和 query 都剥掉。 */
function avaKey(u) {
  var s = String(u || '');
  if (!s) return '';
  s = s.replace(/[?#].*$/, '');
  s = s.replace(/\/\d+$/, '');
  return s;
}
function mergeInto(row, v) {
  /* 星数与周星来自同一条 KV 记录，跟着「星数更高的那条」走；通关/连胜单调，取 max */
  if (v.stars > row.stars) { row.stars = v.stars; row.weekStars = v.weekStars; }
  else if (v.weekStars > row.weekStars) row.weekStars = v.weekStars;
  if (v.cleared > row.cleared) row.cleared = v.cleared;
  if (v.streak > row.streak) row.streak = v.streak;
}

function build(friends) {
  var out = [], seen = {}, avIndex = {};
  function add(o, v, isMe) {
    var key = idKey(o), av = String(o.avatar || ''), avk = avaKey(av);
    var ex = seen[key] || (avk && avIndex[avk]) || null;
    /* v0.130：自己那条的兜底识别。
     * 旧版只在「自己没有头像」时才拿昵称去认 —— 真机上常见的是**头像 URL 变了**
     *（换头像 / 云端存的还是旧尺寸 / 玩家没授权头像而好友那条有），
     * 于是 openid 和头像两个键都对不上，「我」就出现在榜上两次。
     * 现在：先比 openid（主域 v0.130 起会把 openid 带过来），再比归一化头像，
     * 最后才用昵称 —— 但**只有拿不到 openid 时才猜昵称**：有硬键而对不上，
     * 说明列表里本来就没有我，这时候猜昵称只会把一个同名好友误合进来。
     * 昵称兜底还要跳过 '好友' 这个占位名（一串没昵称的好友不能并成一行）。 */
    if (!ex && isMe && !o.openid && o.nick && o.nick !== '好友') {
      for (var j = 0; j < out.length; j++) {
        if (out[j].nick === o.nick) { ex = out[j]; break; }
      }
    }
    if (ex) {
      mergeInto(ex, v);
      if (isMe) {
        ex.me = true;
        /* 自己的昵称/头像以主域带来的为准（那是最新的），旧记录只贡献数值 */
        if (o.nick && o.nick !== '好友') ex.nick = o.nick;
        if (av) ex.avatar = av;
      }
      return ex;
    }
    var row = {
      nick: o.nick || '好友', avatar: av,
      stars: v.stars, cleared: v.cleared, streak: v.streak, weekStars: v.weekStars,
      me: !!isMe
    };
    seen[key] = row;
    if (avk) avIndex[avk] = row;
    out.push(row);
    return row;
  }
  var i, f;
  for (i = 0; i < friends.length; i++) {
    f = friends[i] || {};
    /* 官方文档字段写的是 nickName，真机回的是 nickname —— 两个都收，
     * 少一个就整列变成「好友」，好友榜看起来像"没读到"。 */
    add({ openid: f.openid || f.openId, nick: f.nickname || f.nickName || '好友',
      avatar: f.avatarUrl || '' }, pick(f), false);
  }
  /* 自己：主域带过来（多数情况下好友列表里没有自己；有的话就在上面那条上就地升级） */
  if (cfg.me && cfg.me.nick) {
    add({ openid: cfg.me.openid, nick: cfg.me.nick, avatar: cfg.me.avatar || '' },
      { stars: Math.max(0, num(cfg.me.stars)),
        cleared: Math.max(0, num(cfg.me.cleared)),
        streak: Math.max(0, num(cfg.me.streak)),
        weekStars: Math.max(0, num(cfg.me.weekStars)) }, true);
  }
  /* v0.65：星数优先（与全服榜同口径），再通关数、再连胜、最后昵称；
   * 同分时自己排前面一点点 —— 不是作弊，同分本来就是并列。 */
  out.sort(function (a, b) {
    if (b.stars !== a.stars) return b.stars - a.stars;
    if (b.cleared !== a.cleared) return b.cleared - a.cleared;
    if (b.streak !== a.streak) return b.streak - a.streak;
    if (a.me !== b.me) return a.me ? -1 : 1;
    return String(a.nick) < String(b.nick) ? -1 : 1;
  });
  return out;
}

/* v0.119：可滚动距离。主域用同一组数算，这里也留一份给自检 */
function maxScroll() {
  var n = rows.length;
  if (n <= 0) return 0;
  return Math.max(0, (n - 1) * L.step + L.rowH - cfg.h);
}

/* v0.65：画完把名次回传主域（主域据此画「我的名次」常驻卡） */
function report() {
  var myRank = 0, myStars = 0, total = rows.length;
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].me) { myRank = i + 1; myStars = rows[i].stars; break; }
  }
  var top = rows[0];
  try {
    if (wx.postMessage) {
      wx.postMessage({
        type: 'friendRank', myRank: myRank, myStars: myStars,
        topStars: top ? top.stars : 0, total: total, state: state,
        /* v0.119：主域要拿 total / max 画滚动条；err 让「读不到」有个真原因可显示 */
        max: maxScroll(), err: errMsg || ''
      });
    }
  } catch (e) { /* 老基础库没有 postMessage：主域显示「好友排名读取中…」 */ }
}

var lastLoadAt = 0, tries = 0;

/* v0.120：不再每次 show 都打一次关系链接口。
 * 切页签、回到前台、主域重画都可能连发好几次 show，频控一触发
 * 整屏就变成「暂时读不到」—— 比慢半拍难看得多。 */
function load(force) {
  var now = Date.now();
  if (!force && state === 'ready' && now - lastLoadAt < 1500) { draw(); return; }
  lastLoadAt = now;
  tries = 0;
  request();
}

function request() {
  state = 'loading';
  errMsg = '';
  draw();
  if (!wx.getFriendCloudStorage) {
    state = 'error'; errMsg = '当前基础库不支持好友榜'; draw(); report(); return;
  }
  try {
    wx.getFriendCloudStorage({
      /* v0.65：两个键一起要，v2 优先（老客户端只写了旧键） */
      keyList: [KEY, KEY_OLD],
      success: function (res) {
        rows = build((res && res.data) || []);
        state = 'ready';
        errMsg = '';
        tries = 0;
        draw();
        report();
      },
      fail: function (e) {
        errMsg = (e && (e.errMsg || e.message)) || '读取失败';
        /* v0.120：偶发失败先自己重试两次（600ms / 1400ms）。
         * 隐私 / 权限类错误重试没有意义（不点同意永远失败），直接报原因。 */
        tries++;
        var hard = /privacy|scope|declare|implement|1025|1026|\b104\b|\b112\b/i.test(errMsg);
        if (!hard && tries < 3) {
          state = 'loading';
          draw();
          setTimeout(request, tries === 1 ? 600 : 1400);
          return;
        }
        state = 'error';
        draw();
        report();
      }
    });
  } catch (e) {
    state = 'error';
    errMsg = String((e && e.message) || e);
    draw();
    report();
  }
}

/* ---------------- 绘制 ---------------- */
function draw() {
  sizeCanvas();
  /* v0.121：清屏要按设备像素清整块（带出血的画布），逻辑坐标系已经从 pad 开始 */
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, sc.width, sc.height);
  ctx.restore();

  /* v0.127：「我的名次」卡不受加载态影响 —— 星数 / 昵称来自主域随 show 送来的
   * cfg.me，不依赖好友列表。先画它，读好友数据时下面也不会空着一块；
   * 加载 / 读不到时列表区留白，卡上仍然是「我 + 我的星数」。 */
  drawMineCard();

  if (state === 'init') {
    /* 首帧：什么都还没有，清完屏就返回（不留任何占位文案） */
    return;
  }
  if (state === 'loading' && !rows.length) {
    /* 第一次加载、手上一条缓存都没有 → 留白。
     * 主域在页签下面有一条会动的进度条，所以这里不是「没反馈的空白」。 */
    return;
  }
  if (state === 'error' && !rows.length) {
    /* v0.120：把原因翻成人话（后台隐私声明 / 隐私授权 / 频控 / 网络），
     * 原始 errMsg 缩成一行小字垫在下面 —— 现场既看得懂也留了证据。
     * 另外明确告诉玩家「再点一次页签能重试」：主域拿不到子域的错误状态，
     * 只能给一个总能按的动作（页签），不写一句没人知道。 */
    text('暂时读不到好友数据', cfg.w / 2, cfg.h / 2 - 44, 26, K.text, 'center', '600');
    text(fit(why(errMsg), cfg.w - 48, 19, '500'), cfg.w / 2, cfg.h / 2 + 2, 19, K.sub, 'center');
    if (errMsg) {
      text(fit(errMsg, cfg.w - 80, 15, '400'), cfg.w / 2, cfg.h / 2 + 34, 15, K.sub, 'center');
    }
    text('点上方「好友榜」可以重试', cfg.w / 2, cfg.h / 2 + 68, 17, K.sub, 'center');
    return;
  }
  /* 只有自己、而且一颗星都没有 → 等同于空榜 */
  if (!rows.length || (rows.length === 1 && rows[0].me && !rows[0].stars)) {
    text('还没有好友上榜', cfg.w / 2, cfg.h / 2 - 26, 26, K.text, 'center', '600');
    text('邀请微信好友一起拼，通关就会出现在这里', cfg.w / 2, cfg.h / 2 + 18, 19, K.sub, 'center');
    return;
  }

  /* v0.119：整份列表都能滚到（主域发 scroll），画布只负责视口那一屏。
   * 裁剪是必须的：不裁的话滚出去的行走廊会画到「我的名次」卡上。 */
  var sy = Math.max(0, Math.min(maxScroll(), cfg.scrollY | 0));
  ctx.save();
  ctx.beginPath();
  /* 裁剪范围含左侧出血（-pad），这样 1 号奖牌的外沿不会被切 */
  ctx.rect(-cfg.pad, 0, cfg.w + cfg.pad, cfg.h);
  ctx.clip();

  /* v0.65：只画前 7 行。自己不在前 7 时**不顶掉第 7 行** ——
   * 旧版把第 7 名挤掉换成自己，等于篡改了别人的名次，
   * 而「我第几」本来就该由主域的常驻卡负责。 */
  /* 行号仍按整份列表算（第 9 名就该写 9），只是只画落在视口里的那几行 */
  var i0 = Math.max(0, Math.floor(sy / L.step));
  /* 行 i 的上下沿 = [i*step, i*step+rowH]，只要「上沿 < 视口底」就算露出来一点。
   * 用 ceil((sy+h)/step) - 1 而不是 ceil(...)：后者会多画一整行（画出视口外、
   * 被裁掉，但在 fillText 记录里多一条，验收会数成「一屏 5 行」）。 */
  var i1 = Math.max(i0, Math.ceil((sy + cfg.h) / L.step) - 1);
  if (i1 > rows.length - 1) i1 = rows.length - 1;
  for (var i = i0; i <= i1; i++) {
    var it = rows[i], y = L.rowH / 2 + i * L.step - sy;
    var hl = !!it.me;
    /* v0.123：整行按生成块里的 ROWR 画 —— 与主域 rankRow 同一组数、同一顺序。
     * 老版本这里是手抄的一串魔数（56/150/196/96/34/26/20/15），
     * 主域改一次、这里忘一次，就是用户反复看到的「两榜不一样」。 */
    ctx.save();
    rr(0, y - L.rowH / 2, cfg.w, L.rowH, ROWR.radius);
    ctx.fillStyle = hl ? K.me : K.rowBg;
    ctx.fill();
    if (hl) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = rgba(K.gold, 0.55);
      ctx.stroke();
    }
    ctx.restore();

    var rk = i + 1, rankCx = ROWR.rankCx, avaCx = ROWR.avaCx, nameX = ROWR.nameX;
    /* v0.130：奖牌/星图都是缩小贴回来的，统一开高质量采样 */
    smooth();
    /* v0.108：自己进前三也用奖牌（与主域 rankRow 同步）。 */
    if (i < 3) {
      var mi = ART['ic_medal' + (i + 1)];
      if (mi && mi.width) {
        var mh = ROWR.medalH, mw = mh * (mi.width / mi.height);
        dimg(mi, rankCx - mw / 2, y - mh / 2, mw, mh);   // v0.135：整像素贴，不糊边
      } else {
        text(String(rk), rankCx, y + 1, ROWR.rankSize, '#3A2A12', 'center', '700');
      }
    } else {
      text(String(rk > 99 ? '99+' : rk), rankCx, y + 1,
        rk > 99 ? 22 : ROWR.rankSize,
        hl ? K.meText : K.rowSub, 'center', '700');
    }

    drawAvatar(it.avatar, avaCx, y, ROWR.avaR, it.nick, FALLBACK[i % FALLBACK.length]);
    text(fit(it.nick, cfg.w - ROWR.nameMax - nameX, ROWR.nameSize, hl ? '700' : '500'),
      nameX, y + ROWR.nameDy, ROWR.nameSize, K.rowText, 'left');
    text('通关 ' + it.cleared + ' 关', nameX, y + ROWR.subDy, ROWR.subSize, K.rowSub, 'left');
    /* 星图标 + 数值：与主域 drawStar 的落点同一公式
     *   cx = vRight - 数字宽 - 2.2r - 8，图宽 = 2.02r（STAR_BOX）
     * 旧版这里按「左边 + 2.2r」算，比主域往右多挪了 r/2，且图比主域大 9%。 */
    var vTxt = String(it.stars | 0), vRight = cfg.w - ROWR.vRight, starR = ROWR.starR;
    ctx.save();
    ctx.font = '700 ' + ROWR.valSize + 'px ' + LAYOUT.font;
    var vw = ctx.measureText(vTxt).width;
    ctx.restore();
    var sx0 = vRight - vw - starR * 2.2 - 8, side = starR * STAR_BOX;
    var si = ART[starKey(it.stars)];
    /* v0.121：图标这一段整体兜住 —— 万一某个基础库的 ctx 少一个方法（或者图坏了），
     * 也只是一行没星，不会把后面所有行都带走。 */
    try {
      if (si && si.width) dimg(si, sx0 - side / 2, y - side / 2, side, side);
      else vstar(sx0, y, starR, K.gold);
    } catch (e) {
      try { vstar(sx0, y, starR, K.gold); } catch (e2) {}
    }
    text(vTxt, vRight, y + 1, ROWR.valSize, starInk(it.stars), 'right', '700');
  }
  ctx.restore();
  scrollBar();
  /* v0.135：这次重拉失败、但手上有上次的数据 → 列表照旧摆着，底下补一句轻提示。
   * 旧版直接切到整页失败文案，玩家刚看到的榜瞬间消失。 */
  if (state === 'error') errNote();
}

function errNote() {
  var msg = '更新失败 · 显示上次数据';
  ctx.save();
  var tw = Math.min(cfg.w - 32, 24 + msg.length * 15);
  rr((cfg.w - tw) / 2, cfg.h - 46, tw, 34, 17);
  ctx.fillStyle = rgba(K.rowText, 0.08);
  ctx.fill();
  ctx.restore();
  text(msg, cfg.w / 2, cfg.h - 29, 16, K.sub, 'center', '500');
}

/* v0.120：好友榜的滚动条画在子域里。
 * 主域拿不到行数（子域不能向主域发消息），只有这里知道 maxScroll ——
 * 画在子域内还顺带解决了「主域算出的滑块长度和真实内容对不上」的问题。 */
function scrollBar() {
  var m = maxScroll();
  if (!(m > 0)) return;
  var sy = Math.max(0, Math.min(m, cfg.scrollY | 0));
  /* v0.123：滚动条几何也走生成块（宽 6、右边距 6、上下内缩 4），
   * 与主域 rankScrollBar 同一组数 —— 两个榜的滑块粗细和位置才不会打架。 */
  var B = LAYOUT.bar || { x: 6, w: 6, pad: 4 };
  var tw = B.w, tx = cfg.w - B.x - tw, ty = B.pad, th = cfg.h - B.pad * 2;
  var bh = Math.max(36, th * (cfg.h / (m + cfg.h)));
  var by = ty + (th - bh) * (sy / m);
  ctx.save();
  ctx.fillStyle = rgba(K.rowText, 0.10);
  rr(tx, ty, tw, th, tw / 2); ctx.fill();
  ctx.fillStyle = rgba(K.rowText, 0.34);
  rr(tx, by, tw, bh, tw / 2); ctx.fill();
  ctx.restore();
}

/* ---------------- v0.127「我的名次」卡 ----------------
 * 用户 12/11：「好友榜这里也应该用对应的奖牌图标」——圈的是列表下面那张卡上的「我」。
 *
 * 这张卡以前由主域画，主域只知道自己的星数、**不知道自己在好友里第几**
 *（子域不能向主域发消息，这条限制 v0.120 已经确认过），所以前三名也只能画一个
 * 「我」字圆牌。现在整张卡交给子域：它手里有完整好友列表 + 自己，名次算得出来，
 * 第 1/2/3 名就能用 ic_medal1..3，和上面三行是同一套奖牌、同一组几何
 *（卡内尺寸由 tools/gen_odc_layout.js 从 config.RANK.mine.row 生成）。
 *
 * 画在列表视口下方（y = cfg.h 起），不参与滚动；主域贴图时高度会加上 card。 */
function drawMineCard() {
  var M = MINE && MINE.row;
  if (!M || !(cfg.card > 0)) return;
  /* 卡从视口底再往下让出 gap（主域 RANK.view 底与卡顶之间那 12px 空隙）——
   * 画布高度 = 视口 + gap + 卡高，主域按同一高度贴图，三榜的卡就在同一条线上。 */
  var gap = Math.max(0, (cfg.card | 0) - (MINE.h | 0));
  var y0 = cfg.h + gap, ch = MINE.h, w = cfg.w, cy = y0 + ch / 2;
  /* 卡底 + 金边（与主域 renderMyRankCard 同一组数） */
  ctx.save();
  rr(0, y0, w, ch, M.radius);
  ctx.fillStyle = K.me;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = rgba(K.gold, M.borderA);
  ctx.stroke();
  ctx.restore();

  /* 我在好友里第几：rows 已经按星数排过，me 那一条的下标 +1 */
  var myRank = 0, me = null;
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].me) { myRank = i + 1; me = rows[i]; break; }
  }
  var stars = me ? me.stars : (cfg.me ? num(cfg.me.stars) : 0);
  var cleared = me ? me.cleared : (cfg.me ? num(cfg.me.cleared) : 0);
  var nick = (me && me.nick) || (cfg.me && cfg.me.nick) || '我';
  var ava = (me && me.avatar) || (cfg.me && cfg.me.avatar) || '';

  /* 名次徽标：前三名用对应奖牌（这就是用户要的「对应的奖牌图标」） */
  var bx = M.badgeCx, by = cy + M.badgeDy;
  var mi = (myRank >= 1 && myRank <= 3) ? ART['ic_medal' + myRank] : null;
  smooth();     // v0.130：奖牌/星图缩小贴回，高质量采样
  if (mi && mi.width) {
    var ratio = mi.width / mi.height;
    var mw = Math.min(M.medalH * ratio, M.medalMax), mh = mw / ratio;
    ctx.save();
    try { ctx.imageSmoothingQuality = 'high'; } catch (e0) {}
    dimg(mi, bx - mw / 2, by - mh / 2, mw, mh);
    ctx.restore();
  } else if (myRank > 0) {
    ctx.beginPath();
    ctx.arc(bx, by, M.badgeR, 0, Math.PI * 2);
    ctx.fillStyle = K.gold;
    ctx.fill();
    text(myRank > 99 ? '99+' : String(myRank), bx, by + 1, myRank > 99 ? 16 : M.badgeSize,
      '#FFFFFF', 'center', '700');
  }
  /* 名次还没算出来（好友数据还没回来 / 读不到）→ **什么都不画**。
   * 旧版这里画一个「我」字圆牌，等数据回来再换成奖牌 —— 每打开一次都要闪一下，
   * 而且那枚圆牌本身就在误导（玩家以为「我」就是名次）。空着比画错好。 */

  drawAvatar(ava, M.avaCx, by, M.avaR, nick, K.gold);
  text(fit(nick, w - M.nameX - M.namePadR, M.nameSize, '700'),
    M.nameX, by, M.nameSize, K.meText, 'left');

  /* 右侧：星图标 + 「星数 · 通关数」（与主域同一公式） */
  var vTxt = stars + ' · ' + cleared + ' 关', vRight = w - M.valRight;
  ctx.save();
  ctx.font = '700 ' + M.valSize + 'px ' + LAYOUT.font;
  var vw = ctx.measureText(vTxt).width;
  ctx.restore();
  var side = M.starR * STAR_BOX, sx0 = vRight - vw - M.starR * 2.2 - 6;
  var si = ART[starKey(stars)];
  try {
    if (si && si.width) dimg(si, sx0 - side / 2, by - side / 2, side, side);
    else vstar(sx0, by, M.starR, K.gold);
  } catch (e2) {}
  text(vTxt, vRight, by + 1, M.valSize, starInk(stars), 'right', '700');

  /* 底下一行规则说明（与主域 rankCardHint 同一句，从 config 生成过来） */
  text(fit(LAYOUT.cardHint, w - M.hintX * 2, M.hintSize, '400'),
    M.hintX, cy + M.hintDy, M.hintSize, K.sub, 'left');
}

/* ---------------- 消息 ---------------- */
wx.onMessage(function (msg) {
  if (!msg) return;
  /* v0.120：拖动改成**增量**由子域自己维护 scrollY。
   * 官方文档写明「开放数据域不能向主域发消息」，所以主域永远不知道
   * 一共几行、能滚多远 —— 由子域自己夹取、自己画滑块，主域只转发手指位移。
   * 旧消息 {type:'scroll', y} 保留：老版本主域还在发它，收到就照绝对位置画。 */
  if (msg.type === 'ndrag') {
    var d = msg.dy | 0;
    if (!d) return;
    var sy0 = Math.max(0, Math.min(maxScroll(), (cfg.scrollY | 0) + d));
    if (sy0 === (cfg.scrollY | 0)) return;
    cfg.scrollY = sy0;
    draw();
    return;
  }
  if (msg.type === 'scroll') {
    cfg.scrollY = Math.max(0, Math.min(maxScroll(), msg.y | 0));
    draw();
    return;
  }
  /* v0.120：主域右上角那颗 ↻ → 强制重拉一次（跳过冷却与重试计数） */
  if (msg.type === 'reload') { load(true); return; }
  if (msg.type !== 'show') return;
  cfg.w = Math.max(200, Math.round(msg.w || L.w));
  cfg.h = Math.max(200, Math.round(msg.h || L.h));
  /* v0.127：视口下面那张「我的名次」卡的高度（主域 = config.RANK.mine.h） */
  cfg.card = Math.max(0, Math.min(200, Math.round(msg.card || 0)));
  /* v0.135：主域给的**整数设备像素**宽高。有它时 sizeCanvas 直接按它开画布，
   * 主域贴回来就是 1:1（零重采样）—— 这是「文字 / 头像 / 星图标不糊」的根。
   * k 只留作兜底（老主域不带 pw/ph，或平台把画布改成别的尺寸）。
   * 注意 k 不再取整：它就是「一个设计 px 占几个设备像素」（常见 1.25/1.31）。 */
  cfg.k = Math.max(1, Math.min(4, +msg.k || 2));
  cfg.pw = Math.max(0, Math.round(msg.pw || 0));
  cfg.ph = Math.max(0, Math.round(msg.ph || 0));
  /* v0.121：左侧出血（装 1 号奖牌的外沿），主域贴图时也会往左让出同样的宽度 */
  cfg.pad = Math.max(0, Math.min(40, Math.round(msg.pad == null ? 16 : msg.pad)));
  cfg.scrollY = Math.max(0, msg.scrollY | 0);   // 主域打开时的起点（一般 0）
  applyPal(msg.pal);        // v0.47：主域把当前皮肤的配色一起送过来
  cfg.me = msg.me || null;
  /* 每次切到好友榜都重新拉一次（好友进度可能刚变）；1.5s 内重复 show 只重画 */
  load(!!msg.reload);
});
