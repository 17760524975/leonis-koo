/* 四巧板 v0.1 · 核心（页面状态机 + Canvas 渲染 + 输入）
 * 与平台无关：不出现 document / window / localStorage / wx.*。
 * 平台差异全部由 env 适配层提供（见 preview/js/platform_web.js 与 miniprogram/game.js）。
 *
 * env = {
 *   ctx,                      CanvasRenderingContext2D
 *   size() -> {w, h}          画布 CSS 像素尺寸
 *   dpr() -> number
 *   safeInsets() -> {top,bottom}   CSS 像素
 *   bindInput(fn)             fn(type, cssX, cssY)，type: 'down'|'move'|'up'|'cancel'
 *   storage: {get(k), set(k,v)}
 *   audio: {play(name), setEnabled(sfx,bgm), unlock()}
 *   vibrate(ms)
 *   images: {logo, home_bg, boot_bg, level_wall, board_*} | {}
 *   onHide(cb), onShow(cb)
 * }
 */
(function (root, factory) {
  var G = root.TANGRAM_GEOM, J = root.TANGRAM_JUDGE, D = root.TANGRAM_DATA, C = root.TANGRAM_CONFIG;
  if (typeof require !== 'undefined') {
    if (!G) G = require('./geom.js');
    if (!J) J = require('./judge.js');
    if (!D) D = require('./levels.js');
    if (!C) C = require('./config.js');
  }
  root.TANGRAM_CORE = factory(G, J, D, C);
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TANGRAM_CORE;
})(typeof window !== 'undefined' ? window : globalThis, function (G, J, D, C) {
  'use strict';

  var COL = C.COLORS, LAY = C.LAYOUT;
  var WS = LAY.BOARD.size / 1000;              // 世界单位 → 设计像素（与数据集无关）
  /* v0.46：卡纸顶/高会被 resize() 按安全区改写，这里先留一份「设计基准值」，
   * 每次 resize 都从基准重算（而不是在上一帧的结果上累加），转屏/切设备都不会漂。 */
  var BASE_BOARD_Y = LAY.BOARD.y;
  var BASE_BOARD_H = LAY.BOARD.h;
  var BOARD_MAX_NUDGE = 90;                    // 卡纸最多下移 90（再多纸就矮得放不下盘面了）

  /* v0.3 Phase 0：两套数据集并存，四巧板零改动。
   * 四巧板仍走 D.dataset / D.levels（现成工具与 harness 的 fake 关卡照旧）；
   * 七巧板走 TANGRAM_SETS.tangram7。切换时只重算下面这组 var —— 后面所有引用
   * 都是闭包变量，重新赋值即自动生效，不用逐处改成查表。 */
  var SETS = D.sets || (typeof globalThis !== 'undefined' ? globalThis.TANGRAM_SETS : null) || null;
  var DEFAULT_SET = D.defaultSet || 'tangram4';
  var FALLBACK_CHAP = ['启蒙', '熟悉', '转折', '嵌套', '交错', '硬骨头'];

  /* ==================================================================== */
  /* v0.9 托盘「散放打包」
   * 旧版是 2×2 槽位网格：槽宽 = 板宽 + pad，再被 minW/minH 抬高下限，
   * 四块板就要 700×410，加整排浅底框，半个屏都是工具区。
   * 新版把板件按 1:1 随手摊在一条带子里，允许部分重叠，约束三条：
   *   ① 每块可见面积 ≥ PILE.minVisible（保证点得到）；
   *   ② 质心不被别的板压住（点质心必定命中它自己）；
   *   ③ 完整落在 band 内（不压进度条/工具栏）。
   * 做法：按面积从大到小贪心；候选质心在 12px 网格上搜，代价 =
   *   覆盖率×100 + 质心被占×60 + 抖动 + 离带中心的距离（保持成团不贴边）。
   * 纯计算、无随机数（抖动是坐标哈希），同一份数据每次结果一致 —— 这样才能截图对账。
   */
  function pilePack(order, TRAY, LOCAL, TRAY_BB, WS) {
    var PL = C.LAYOUT.PILE;
    var cell = PL.cell || 8, step = PL.step || 12;
    var pad = PL.pad || TRAY.pad || 10;
    var bx0 = LAY.BOARD.x + pad, bx1 = LAY.BOARD.x + LAY.BOARD.size - pad;
    var by0 = TRAY.top, by1 = TRAY.bottom;
    var items = order.map(function (id, i) {
      var poly = LOCAL[id].map(function (v) { return [v[0] * WS, v[1] * WS]; });
      var bb = G.bbox([poly]);
      var ce = G.centroid(poly);
      var cells = [], x, y;
      for (x = bb[0]; x < bb[2]; x += cell) {
        for (y = bb[1]; y < bb[3]; y += cell) {
          var px = x + cell / 2, py = y + cell / 2;
          if (G.pointInPoly([px, py], poly)) cells.push([px - ce[0], py - ce[1]]);
        }
      }
      return {
        id: id, slotIdx: i, poly: poly,
        cx: ce[0], cy: ce[1],
        minX: bb[0] - ce[0], maxX: bb[2] - ce[0],
        minY: bb[1] - ce[1], maxY: bb[3] - ce[1],
        w: bb[2] - bb[0], h: bb[3] - bb[1],
        area: Math.abs(G.area(poly)), cells: cells
      };
    });
    /* 大块先放：小块能钻进大块让出的空隙，整体更紧 */
    var queue = items.slice().sort(function (a, b) { return b.area - a.area; });
    /* 格子用整数键（ix*4096+iy）：字符串拼键在 7 块板的搜索里要花 200ms+，
     * 整数键能把打包从 ~300ms 压到 ~40ms（手机上开机卡顿肉眼可见）。 */
    var occ = {}, near = {}, keys = 0;      // cellKey → [占这个格子的 slotIdx...]
    function cellKey(x, y) { return Math.round(x / cell) * 4096 + Math.round(y / cell); }
    function occAt(x, y) {
      var a = occ[cellKey(x, y)];
      return !!(a && a.length);
    }
    function mark(x, y, slotIdx) {
      var k = cellKey(x, y);
      if (!occ[k]) { occ[k] = []; keys++; }
      occ[k].push(slotIdx);
      /* 八邻域记成"贴边"：只用来算一点间距代价，让相邻两块之间留一条缝，
       * 否则散放的板会连成一整块色斑，看不出有几块。 */
      var ix = Math.round(x / cell), iy = Math.round(y / cell);
      for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) near[(ix + dx) * 4096 + (iy + dy)] = 1;
    }
    var midX = (bx0 + bx1) / 2, midY = (by0 + by1) / 2;
    /* v0.34：居中收窄的候选区（spanW）。板件必须叠着挤进中心一条，
     * 不再摊满整条带子 —— 用户要的是「这块区域占得小一点」。
     * 放不下（某块比 spanW 还宽）时退回整条带子，绝不丢板。 */
    var spanW = PL.spanW || 0;
    var sx0 = spanW ? Math.max(bx0, midX - spanW / 2) : bx0;
    var sx1 = spanW ? Math.min(bx1, midX + spanW / 2) : bx1;
    /* spanH 同理：把板件簇压在带子中线上下 spanH/2 之内，带子本身仍留够手指活动区 */
    var spanH = PL.spanH || 0;
    var sy0 = spanH ? Math.max(by0, midY - spanH / 2) : by0;
    var sy1 = spanH ? Math.min(by1, midY + spanH / 2) : by1;
    for (var qi = 0; qi < queue.length; qi++) {
      var it = queue[qi], best = null;
      for (var pass = 0; pass < 2 && !best; pass++) {
        var rx0 = pass === 0 ? sx0 : bx0, rx1 = pass === 0 ? sx1 : bx1;
        var ry0 = pass === 0 ? sy0 : by0, ry1 = pass === 0 ? sy1 : by1;
        var loX = rx0 - it.minX, hiX = rx1 - it.maxX;
        var loY = ry0 - it.minY, hiY = ry1 - it.maxY;
        if (hiX < loX || hiY < loY) continue;
        for (var gx = loX; gx <= hiX + 0.01; gx += step) {
        for (var gy = loY; gy <= hiY + 0.01; gy += step) {
          var cov = 0, c;
          for (c = 0; c < it.cells.length; c++) {
            if (occAt(gx + it.cells[c][0], gy + it.cells[c][1])) cov++;
          }
          var covR = cov / Math.max(1, it.cells.length);
          var nearHit = 0;
          for (c = 0; c < it.cells.length; c++) {
            if (near[cellKey(gx + it.cells[c][0], gy + it.cells[c][1])]) nearHit++;
          }
          /* 坐标哈希抖动：±1 个 step 的"随手摊开"感，且完全可复现 */
          var h = Math.sin(gx * 12.9898 + gy * 78.233 + qi * 37.719) * 43758.5453;
          var jit = (h - Math.floor(h)) * (PL.jitter || 0);
          var cost = covR * 100
            + nearHit / Math.max(1, it.cells.length) * 34
            + (occAt(gx, gy) ? 60 : 0)
            + jit
            + Math.abs(gx - midX) * 0.012
            + Math.abs(gy - midY) * 0.010;
          if (!best || cost < best.cost) best = { x: gx, y: gy, cost: cost, cov: covR };
        }
        }
      }
      if (!best) best = { x: midX, y: midY, cost: 0, cov: 1 };   // 带子放不下时的兜底
      it.x = best.x; it.y = best.y; it.cov = best.cov;
      for (var m = 0; m < it.cells.length; m++) mark(it.x + it.cells[m][0], it.y + it.cells[m][1], it.slotIdx);
    }
    /* 回收：按 pieceOrder 还原顺序，并把可见率回填（验收脚本要读） */
    var slots = [], minVis = 1, ux0 = 1e9, ux1 = -1e9, uy0 = 1e9, uy1 = -1e9;
    for (var i2 = 0; i2 < items.length; i2++) {
      var a = items[i2];
      var hidden = 0;
      for (var n = 0; n < a.cells.length; n++) {
        var xx = a.x + a.cells[n][0], yy = a.y + a.cells[n][1];
        var k2 = cellKey(xx, yy);
        /* 绘制顺序就是 pieceOrder（slotIdx 大的盖在上面）：
         * 这个格子上若有一块 slotIdx 更大的板，本块的这一格就被压住了。 */
        var arr = occ[k2] || [];
        for (var z = 0; z < arr.length; z++) if (arr[z] > a.slotIdx) { hidden++; break; }
        if (xx < ux0) ux0 = xx; if (xx > ux1) ux1 = xx;
        if (yy < uy0) uy0 = yy; if (yy > uy1) uy1 = yy;
      }
      a.vis = 1 - hidden / Math.max(1, a.cells.length);
      if (a.vis < minVis) minVis = a.vis;
      slots[a.slotIdx] = { x: a.x, y: a.y, w: a.w, h: a.h, vis: a.vis, cover: a.cov };
    }
    return {
      slots: slots,
      fit: { w: ux1 - ux0, h: uy1 - uy0 },
      info: { minVisible: minVis, cells: keys, band: [by0, by1], pad: pad }
    };
  }

  /* v0.72：切数据集不再每次重算。
   * buildSet 里最贵的是 pilePack（散放打包，要遍历候选位置逐格采样），
   * CPU profile 实测单次占 70~160ms 的主线程自耗时 —— 真机上就是点一下「七巧板」
   * 卡半秒。产物（LOCAL / TRAY_BB / SLOT_POS / 章节表）全程只读，
   * 代码里没有一处就地改写，所以按数据集缓存两份，换回原样即可。 */
  var SET_CACHE = {};

  function buildSet(key) {
    if (SET_CACHE[key]) return SET_CACHE[key];
    var meta = (SETS && SETS[key]) || {};
    var ds = (key === DEFAULT_SET) ? D.dataset : meta.dataset;
    var levels = (key === DEFAULT_SET) ? D.levels : meta.levels;
    var UNIT = ds.unitScale;                 // 缩放走数据集字段，不硬编码
    var LOCAL = {}, TRAY_BB = {}, id;
    for (id in ds.pieces) {
      LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(function (v) { return [v[0] * UNIT, v[1] * UNIT]; });
    }
    /* 每块板的 bbox 与质心（设计像素）。1:1 摆放时把「质心」对齐槽位中心：
     * 质心一定落在板内部，玩家点槽位中心必然点到这块（旧版对齐 bbox 中心，
     * 直角三角形的 bbox 中心在斜边外侧，只能靠 44px 圆形热区兜底）。 */
    for (id in LOCAL) {
      var bb = G.bbox([LOCAL[id]]);
      var ce = G.centroid(LOCAL[id]);
      TRAY_BB[id] = {
        cx: (bb[0] + bb[2]) / 2 * WS, cy: (bb[1] + bb[3]) / 2 * WS,
        ccx: ce[0] * WS, ccy: ce[1] * WS,
        w: (bb[2] - bb[0]) * WS, h: (bb[3] - bb[1]) * WS
      };
    }
    /* 托盘：v0.9 起不再是 2×2 槽位网格，改成「散放打包」（允许部分重叠）。
     * 参数在 config.LAYOUT.PILE / TRAY，七巧板带子加高走 TRAY_OVERRIDE。 */
    var TRAY = meta.tray || C.LAYOUT.TRAY;
    var ovr = C.LAYOUT.TRAY_OVERRIDE && C.LAYOUT.TRAY_OVERRIDE[key];
    if (ovr) {
      var merged = {}, tk;
      for (tk in TRAY) merged[tk] = TRAY[tk];
      for (tk in ovr) merged[tk] = ovr[tk];
      TRAY = merged;
    }
    var PACK = pilePack(ds.pieceOrder, TRAY, LOCAL, TRAY_BB, WS);
    var SLOT_POS = PACK.slots;
    var totalW = PACK.fit.w, totalH = PACK.fit.h;
    var band = TRAY.bottom - TRAY.top;
    var out = {
      ds: ds, levels: levels, LOCAL: LOCAL, TRAY_BB: TRAY_BB, SLOT_POS: SLOT_POS,
      chapPer: meta.chapPer || 20, chapNames: meta.chapNames || FALLBACK_CHAP,
      chapTitles: meta.chapTitles || null,
      /* v0.50：数据集自带章节表（from 从 1 计，count 关数）。
       * 有了它，关卡页不再按「每 10 关一章」硬切 —— 字母 26 关能合成一章。 */
      chapters: meta.chapters || null,
      completeTitle: meta.completeTitle || '', completeSub: meta.completeSub || '',
      saveKey: meta.saveKey || C.SAVE_KEY, snapGrid: meta.snapGrid || null,
      fit: { totalW: totalW, totalH: totalH, band: band, pile: PACK.info }
    };
    SET_CACHE[key] = out;
    return out;
  }

  var B0 = buildSet(DEFAULT_SET);
  var DS = B0.ds, LEVELS = B0.levels, LOCAL = B0.LOCAL, TRAY_BB = B0.TRAY_BB;
  var SLOT_POS = B0.SLOT_POS, CHAP_PER = B0.chapPer, CHAP_NAMES = B0.chapNames;
  var CHAP_TITLES = B0.chapTitles, COMPLETE_TITLE = B0.completeTitle, COMPLETE_SUB = B0.completeSub;
  var CHAP_LIST = B0.chapters;
  var SAVE_KEY = B0.saveKey, SNAP_GRID = B0.snapGrid;
  function w2d(x) { return LAY.BOARD.x + x * WS; }
  function h2d(y) { return LAY.BOARD.y + y * WS; }
  function d2w(x) { return (x - LAY.BOARD.x) / WS; }
  function d2wy(y) { return (y - LAY.BOARD.y) / WS; }

  /* 托盘槽位已移入 buildSet()（按数据集重算），这里不再重复计算。 */
  /* 工具按钮（设计坐标中心） */
  var TOOL_X = (function () {
    var n = 5, total = n * LAY.TOOLBAR.w + (n - 1) * LAY.TOOLBAR.gap;
    var x0 = LAY.BOARD.x + (LAY.BOARD.size - total) / 2;
    var arr = [];
    for (var i = 0; i < n; i++) arr.push(x0 + LAY.TOOLBAR.w / 2 + i * (LAY.TOOLBAR.w + LAY.TOOLBAR.gap));
    return arr;
  })();
  var TOOL_Y = LAY.TOOLBAR.y + LAY.TOOLBAR.h / 2;

  /* v0.96：全游戏一套字体 —— 方正清刻本悦宋简体（配置见 config.FONT）。
   * body 与 display 取同一串，所以 disp 这个参数事实上已无分流作用；
   * 保留它是因为 28 处调用点按它分流，将来若要再分档（例如数字换等宽），
   * 改配置就够，不必回头逐个改调用点。 */
  var FONT = C.FONT.body;
  var FONT_DISPLAY = C.FONT.display;
  function font(size, weight, disp) {
    /* 两个族名都要**每次现取**：preview 端字体是 FontFace 异步加载的，
     * font() 头几帧被调时字体往往还没 add 进去；族名快照写死在闭包里就永远等不到那次替换，
     * 页面会一直停在回退栈上（v0.76 只对 display 做了现取，正文其实是旧行为，一并修掉）。 */
    var fam = disp ? (C.FONT.display || FONT_DISPLAY) : (C.FONT.body || FONT);
    /* singleWeight：清刻本悦宋只有 Regular 一个字面。传 700 会让 canvas 做伪粗
     * （synthetic bold：笔画横向撑胖 + 边缘发毛），宋体最忌这个 —— 刀口和粗细对比
     * 全糊掉。所以统一按 400 出栈，层级交给字号（用户已确认字号保持现状）。 */
    var w = (C.FONT && C.FONT.singleWeight) ? '' : (weight ? weight + ' ' : '');
    return w + size + 'px ' + fam;
  }

  /* ==================================================================== */
  return function createGame(env) {
    var ctx = env.ctx;
    var state = {
      /* v0.77：平台层传 env.boot=true 时先停在启动页，等资源加载完再进主页 */
      page: (env && env.boot) ? 'boot' : 'home',
      /* 启动页进度：p=平台回报的真实进度，view=条上显示的平滑值，
       * real=已等待毫秒（够 900ms 才走，避免一闪而过），ended=资源就绪 */
      boot: { p: 0, view: 0, t: 0, real: 0, ended: false, label: '正在准备木盒…' },
      /* v0.118：分享卡直达关卡的待办。启动页还在走时不能直接 go('play')，
       * 先记在这里，等启动页收尾时由 bootLanding() 消费。{ set: 'tangram4', lv: 12 } */
      jump: null,
      setKey: DEFAULT_SET,        // 当前数据集：tangram4 / tangram7
      free: false,                // v0.66：白纸（自由拼）模式，setupLevel 里按 C.FREE.on 设
      qhint: null,                // v0.66：题目浮层（id=高亮的那块；null=只放大）
      qpin: null,                 // v0.69：最近一次确认后钉在题目小图上的那块板（本关有效）
      qpins: [],                  // v0.70：本关查过的所有板件（按提示顺序，含 qpin；小图/大图共用）
      overlay: null,
      levelIdx: 0,
      lvPage: 0,            // 关卡页当前章节（0 基）
      /* v0.71：每个数据集「上一次从哪一章/哪个滚动位置进的关」。
       * 返回关卡页时恢复它，而不是一律跳到最新进度章。 */
      lvMem: {},
      /* v0.50：关卡页网格的滚动（字母章 26 关一屏放不下） */
      lvScroll: 0, lvScrollMax: 0, lvView: null,
      pieces: [],
      selId: null,
      drag: null,
      activePointer: false,
      time: 0,
      elapsed: 0,
      running: false,
      /* v0.131：这一局是否已经「判死」—— 放弃 / 失败后不再写续玩快照。
       * 以前这件事靠 `!state.running` 兼职，可 running 只是「时间在走吗」，
       * 广告 onHide 也会把它按成 false，于是复活后的返回被当成「已结束」，
       * 暂存整份丢掉（用户 12/13 第 5 条）。分开记之后语义才不打架。 */
      ended: false,
      steps: 0,
      hintUsed: false,      // v0.10：本局是否用过提示（只看本局，不再从存档恢复）
      hintLv: 0,            // v0.20：本关买过几次提示（只做计数，不再有档位上限）
      hintPaid: 0,          // v0.20：本关已为提示付过费（广告/巧币）的次数
      hintTier: 2,          // 目标轮廓样式档（只读，取关卡数据 hintTier）
      covFrom: 0, covTo: 0, covT: 1, cov: 0,
      msg: '', msgTag: '', msgT: 0,
      /* v0.93：进过一次「最后冲刺」（只差最后一步）后置真。
       * v0.95：它已经不影响扣时了（拼错一律不扣，见 FREE.failPenaltySec = 0），
       * 只留作「本关进过最后一步」的历史标记，setupLevel 每关重置。 */
      homeRun: false,
      overlapT: 0,
      overlapPairs: [],
      win: null,
      flower: null,        // v0.3.4 A4a：鲜花绽放时钟（与 win.t 同起点，1000ms 后自动置 null）
      lowFps: false,       // v0.3.4 A4a：持续 <40fps 时卫星花 6→3、关自转
      fade: 1,
      pageT: 0,             // 进页面后经过的毫秒（关卡格错峰入场用）
      hint: null,
      judge: null,
      judgeMs: 0,
      press: null,
      pressT: 0,
      lastTap: null,        // v0.4 A1：双击翻转配对 { id, t }（t 取 nowMs()）；跨场景清空
      save: null,
      settingsFx: true,
      settingsBgm: true,
      /* v0.117：震动总开关（用户 12/10 第 2 条「震动可以在设置中关闭」）。
       * 只管触感反馈，不影响吸附本身 —— 关掉震动照样能吸上。 */
      settingsHaptics: true,
      hapticAt: 0,          // 上次震动的时刻，用于限流（同一次拖动里不连震）
      lastSnap: null,
      lastEdge: null,       // v0.3 A4 边吸附防抖目标
      result: null,
      starShown: 0,
      resT: 0,
      /* v0.92：结算页巧币音效只播一次的闸门（resT 越过奖励走字起点时置真） */
      coinSfxDone: false,
      /* v0.99：结算页「10 倍奖励」的翻倍动画时钟（只在看过视频后存在）。
       * { t, from, to } —— from 是这一局原本的进账，to 是翻倍后的总额，
       * 数字按 t/WIN.mulAnimMs 从 from 滚到 to，同时撒一圈小金币。 */
      mulFx: null,
      /* 通关「Yes!」人声只播一次的闸门（win() 起算，见 C.WIN_CHECK.yesAt）。
       * v0.98 红勾关掉后这个闸门照旧 —— 人声还在，只是不再等某一笔落点。 */
      winYesDone: false,
      streakGain: 0,          // v0.8 本次通关拿到的连胜奖励巧币（0=没到里程碑）
      rankTab: 0,             // v0.8 排行榜当前页签
      skinTab: 0,             // 皮肤面板分类页签（v0.86：0背景 1板件 2底图，配色页已删）
      inviteCd: 0,            // 邀请分享冷却（ms 时间戳），防一次点击连发
      /* v0.111：邀请改成真邀请（云端计数）。这几个是「这一局」的临时状态：
       *   inviteCode    服务端发的我的邀请码（分享时带给好友）
       *   inviteBy      我是被谁邀请的（好友昵称，仅展示）
       *   inviteStat    最近一次 stat 快照 {count, pending, at}
       *   inviteErr     云端不可用时的原因（面板上说明用）
       *   inviteBusy    正在拉取，防连点
       *   inviteReported 这一局已经上报过（避免每次通关都打一次云函数） */
      inviteCode: '', inviteBy: '', inviteStat: null, inviteErr: '',
      inviteBusy: false, inviteReported: false, inviteBoundCode: '', inviteCodeToBind: '',
      /* v0.42：邀请面板改成可滑动列表（8 档一屏放不下）
       *   inviteScroll    当前滚动偏移（设计 px）
       *   inviteScrollMax 本帧算出的最大偏移（内容高 - 视口高，<=0 表示不需要滑）
       *   inviteList      本帧列表视口的屏幕矩形，供 onDown 判断「按在列表里」
       *   scrollDrag      滑动中的临时手势状态 {y0, s0, moved} */
      inviteScroll: 0, inviteScrollMax: 0, inviteList: null, scrollDrag: null,
      /* v0.39：待确认购买的皮肤项 {kind:'bgfx'|'pstyle', key, price, name}
       * 点已锁的项先进确认页（巧币不是白来的，100/150 不能一碰就扣）。 */
      buyItem: null,
      fxParts: null,          // v0.27 背景特效粒子缓存（惰性初始化，按当前 bgFx 生成）
      rankBack: null,         // v0.8 打开排行榜前的浮层（结算页 → 'result'，主页 → null）
      rankT: 0,               // v0.8 排行榜入场动画时钟
      /* v0.119：榜单滚动。一份状态三段共用（切页签归零，重开排行榜也归零）。
       * max 由当前列表条数与视口高度算出来，好友榜还要等开放数据域回 total 才准。 */
      rankScroll: 0,
      rankScrollMax: 0,
      /* v0.9 云端：登录态 / 榜单缓存 / 同步状态。没有云环境时全部保持默认，
       * 界面自动降级成「未开启云同步」，不影响本地玩。
       * v0.130：openid 只用来做**身份比对**（好友榜里认出「我」那一行），
       * 不上屏、不进存档；登录成功时由云函数 login 回包填一次。 */
      net: { on: false, ready: false, nick: '', openid: '', syncing: false, ts: 0, err: '' },
      /* v0.14 玩家资料：nick/avatar 是展示用的一份，src 标明来源
       *   auto   云函数按 openid 生成的化名（巧手1234）
       *   wx     微信授权拿到的真实昵称 + 头像
       *   custom 玩家自己起的名字
       * auth 只表示「微信资料已授权」，与 src=wx 不完全等价（授权后改过名仍是 auth=true）。 */
      me: { nick: '', avatar: '', src: 'auto', auth: false, err: '', busy: false },
      /* v0.90：进主页的微信授权浮层 —— authShown 保证本次启动只问一次，
       * authBtnRect 是画布上那枚「使用微信昵称头像」的矩形（原生按钮按它定位）。 */
      authShown: false, authBtnRect: null,
      /* v0.142：从排行榜「我的名次」卡就地拉起授权时，成功后回榜单而不是主页。 */
      authBackToRank: false,
      /* v0.142：玩家刚授权 / 改名 —— 上行成功后据此立刻重拉当前云榜，
       * 让「我」这行从「巧手XXXX + 首字头像」换成真实昵称头像。 */
      rankProfileDirty: false,
      rankList: null,         // null=未拉取；{list,me,nextResetAt,weekKey}=云榜结果（只放「当前页签」那一份）
      rankErr: '',
      rankLoading: false,
      /* v0.65：三个页签各自的最后一次成功结果，按「页签」缓存，本周榜再按 weekKey 分桶
       *（key 形如 '2:2026-W48'）—— 跨周后旧桶自然失效，不会拿上周的星数当本周。
       * 切回某个页签时先显缓存、再后台刷新，网络一抖也不会只剩「加载失败」。 */
      rankCache: {},
      rankListTab: -1,        // rankList 属于哪个页签（乱序响应据此丢弃）
      rankFetchAt: 0,         // v0.123：上一次榜单请求的时刻（600ms 内合流，force 不受限）
      /* v0.122：云函数回传的「查询失败」原因（索引/字段/权限）。空串 = 查询正常。
       * 只用来区分「查询坏了」和「真的没人上榜」，不参与任何计算。 */
      rankNote: '',
      /* v0.122：本周榜「本地有星、云端 0 星」只自愈一次，避免后台没修好时反复补推 */
      weekHealed: false,
      rankSeq: 0,             // 请求序号（只认最后一次发出的请求）
      /* v0.127：当前在途的榜单请求 {tab, seq, at} 与「这条请求什么时候发的」。
       * 连点同一个页签时复用它（不再并发第二条 callFunction），
       * 超时看门狗也靠 at 计时 —— 真机上 callFunction 偶发「success / fail 都不走」，
       * 旧版就会永远停在空白（用户 12/11：「多切换几次全国榜和本周榜就出不来了」）。 */
      rankInflight: null,
      rankWaitFrom: 0,
      /* v0.65：周榜重置时间点（云函数给的毫秒时间戳）与当前周键，
       * 倒计时文案与「跨周自动重拉」都靠它们；拿不到时只是不显示倒计时。 */
      rankMeta: { nextResetAt: 0, weekKey: '', weekStars: 0, weekCleared: 0 },
      /* v0.65：好友榜回传的 {myRank,myStars,top7Stars,total}（开放数据域画完前为空） */
      friendRankInfo: null,
      /* v0.65：榜单页的 60s 倒计时 tick 与重绘节流 */
      rankTickAt: 0,
      rankPaintSig: '',       // 上一次绘制的内容签名（内容没变就不重画，省掉手机上的卡顿）
      /* v0.18：失败（计时归零）会把当前连胜清零，但复活要能恢复 →
       * 断点前停在 state 里，不写盘；玩家强杀进程也不会把旧的连胜留下来。
       * v0.19：连胜的计数单位变成「本段内成功的一局」，所以除了数值，
       * 「这一段已经计过哪些关」也必须一起断点 —— 否则复活后重打刚失败的那关
       * 会被当成新关再计一次，一段连胜就能靠复活刷高。 */
      streakBeforeFail: 0,
      seenBeforeFail: [],     // v0.19：失败瞬间的 streakSeen 快照（复活时接回来）
      friendT: 0,             // 好友榜开放数据域是否已把画布摆好（0=未请求）
      bgmDuck: false,
      /* ---- v0.5：倒计时 / 经济 / 浮层 ---- */
      timeLimit: 0,         // 本关总时限（秒）
      timeLeft: 0,          // 剩余秒数（倒计）
      hearts: 3,            // 由 timeLeft 映射的 3/2/1 心
      reviveUsed: 0,        // 本关已复活次数（视频 / 巧币共用，上限 ECON.reviveMax = 1）
      /* v0.35：本关已看完的激励视频次数（提示 / 结算 ×5，上限见 ECON.adPerLevel）。
       * 换关清零；"重开"不清 —— 重开还是同一局、同一个倒计时，额度不该白送。
       * v0.100：**提示那条单独立账**（state.adHint），见下面的注释。 */
      adLv: 0,
      /* v0.100：本关「查找道具」面板里看视频换提示用掉了几次（上限 ECON.hintAdMax = 1）。
       * 用户 12/4 要求「免费一次也只能用一次」。单独计数而不是并进 adLv，
       * 是为了让"看一次提示"不连带吃掉结算翻倍的额度。 */
      adHint: 0,
      /* v0.21：教学关状态（null = 不在教学）。{ t } —— 指令内容每帧由 tutStep() 算 */
      tut: null,
      toast: null,          // { text, t } 轻提示
      adSim: null,          // { kind, t } 模拟广告进度（无广告位时的兜底演示）
      adWait: null,         // v0.9 正在拉激励视频：存 kind，回调里发奖
      /* v0.15：在线计时锚点（毫秒时间戳，0=停表）与落盘节流计数 */
      onlineMark: 0,
      onlineSaveT: 0
    };

    var hits = [];        // 每帧重建的可点区域
    var view = { scale: 1, ox: 0, oy: 0, w: 0, h: 0, dh: C.DESIGN.h, dpr: 1,
      safeTop: C.SAFE.top, safeBottom: C.SAFE.bottom,
      padU: 0, x0: 0, vw: C.DESIGN.w };

    /* ---------------- v0.31 全局视觉设置 ----------------
     * 四巧板 / 七巧板各自一份存档（SAVE_KEY 不同），皮肤/背景/板件/音效风格
     * 原先混在这两份存档里 → 换个玩法就变回默认，等于「按游戏分别设置」。
     * 用户要求「皮肤相关设置作用于整个游戏」，所以把这一组抽成独立的一个键，
     * 与数据集无关：写的时候两边都写（兼容旧存档），读的时候以全局键为准。 */
    var VIS_KEY = 'tangram_visual_v1';
    var VIS_FIELDS = ['skin', 'bgFx', 'pieceStyle', 'sfxStyle', 'boardBg'];
    function loadVisual() {
      var raw = null;
      try { raw = env.storage.get(VIS_KEY); } catch (e) { raw = null; }
      if (!raw) return null;
      var o = raw;
      if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch (e) { return null; } }
      return (o && typeof o === 'object') ? o : null;
    }
    function saveVisual(src) {
      var s = src || (state && state.save) || {};
      var o = {};
      for (var i = 0; i < VIS_FIELDS.length; i++) o[VIS_FIELDS[i]] = s[VIS_FIELDS[i]];
      try { env.storage.set(VIS_KEY, JSON.stringify(o)); } catch (e) { /* 隐私模式静默降级 */ }
    }
    /* 把全局设置盖到一份存档上；非法值收敛回默认，避免渲染分支落空 */
    function applyVisualTo(s) {
      var v = loadVisual();
      if (!v) return false;
      if (v.skin && C.SKINS && C.SKINS[v.skin]) s.skin = v.skin;
      if (v.bgFx && C.BG_FX && C.BG_FX[v.bgFx]) s.bgFx = v.bgFx;
      if (v.pieceStyle && C.PIECE_STYLES && C.PIECE_STYLES[v.pieceStyle]) s.pieceStyle = v.pieceStyle;
      if (v.sfxStyle && C.SFX_STYLES && C.SFX_STYLES[v.sfxStyle]) s.sfxStyle = v.sfxStyle;
      if (v.boardBg && C.BOARD_BG && C.BOARD_BG[v.boardBg]) s.boardBg = v.boardBg;
      return true;
    }

    /* ---------------- v0.71 全局音频开关 ----------------
     * 音效 / 音乐是「玩家」的偏好，不是「四巧板这套题」的。
     * 之前 toggle 只写进当前数据集的 settings，切到另一套就跟着那份存档的旧值变 ——
     * 设置页看起来像「按玩法分别设置」。这里沿用视觉设置的办法：
     * 独立键优先，读档覆盖、每次落盘同步；两份存档里的 settings 仍保留作云同步镜像。 */
    var AUDIO_KEY = 'tangram_audio_v1';
    function loadAudioPrefs() {
      var raw = null;
      try { raw = env.storage.get(AUDIO_KEY); } catch (e) { raw = null; }
      if (!raw) return null;
      var o = raw;
      if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch (e) { return null; } }
      return (o && typeof o === 'object') ? o : null;
    }
    function saveAudioPrefs(src) {
      var st = src || (state && state.save && state.save.settings) || {};
      try {
        env.storage.set(AUDIO_KEY, JSON.stringify({
          sfx: st.sfx !== false,
          bgm: st.bgm !== false,
          /* v0.117：震动与音效/音乐同一份偏好键 —— 换玩法、换设备登录都不该跟着
           * 「这套题库的存档」变。旧版本没有这个字段，缺省按开（!== false）。 */
          haptics: st.haptics !== false
        }));
      } catch (e) { /* 隐私模式静默降级 */ }
    }
    function applyAudioPrefsTo(s) {
      var a = loadAudioPrefs();
      if (!a) return false;
      s.settings = s.settings || {};
      if (typeof a.sfx === 'boolean') s.settings.sfx = a.sfx;
      if (typeof a.bgm === 'boolean') s.settings.bgm = a.bgm;
      if (typeof a.haptics === 'boolean') s.settings.haptics = a.haptics;
      return true;
    }

    /* ---------------- v0.34 全局钱包 ----------------
     * 巧币 / 体力 / 每日免费体力次数 / 查找道具是「玩家」的资源，不是「四巧板这套题」的。
     * 之前它们各自塞在两套存档里：切到七巧板就像换了个账号，余额各算各的，
     * 在一边看广告领的体力到另一边用不了。用户要求「作用于整个游戏」。
     * 做法沿用 v0.31 视觉设置那套：独立一个键，读档时覆盖、写档时同步。
     * 两份存档里仍保留同名字段（云同步 payload 不变），但本地一律以钱包为准。
     * 首次升级没有钱包键时，用当前读到的这份存档就地播种，不清零任何余额。 */
    var WALLET_KEY = 'tangram_wallet_v1';
    var WALLET_FIELDS = ['coin', 'energy', 'energyMax', 'energyTs',
      'freeEnergyUsed', 'freeEnergyDay', 'hintItems'];
    function loadWallet() {
      var raw = null;
      try { raw = env.storage.get(WALLET_KEY); } catch (e) { raw = null; }
      if (!raw) return null;
      var o = raw;
      if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch (e) { return null; } }
      return (o && typeof o === 'object') ? o : null;
    }
    function writeWallet(src) {
      var s = src || (state && state.save) || {};
      var o = {}, i;
      for (i = 0; i < WALLET_FIELDS.length; i++) o[WALLET_FIELDS[i]] = s[WALLET_FIELDS[i]];
      try { env.storage.set(WALLET_KEY, JSON.stringify(o)); } catch (e) { /* 隐私模式静默降级 */ }
    }
    function applyWalletTo(s) {
      var w = loadWallet();
      if (!w) { writeWallet(s); return false; }   // 首次升级：以当前存档播种
      for (var i = 0; i < WALLET_FIELDS.length; i++) {
        var f = WALLET_FIELDS[i];
        if (w[f] !== undefined && w[f] !== null) s[f] = w[f];
      }
      return true;
    }

    /* ---------------- v0.39 皮肤解锁（巧币买断） ----------------
     * 背景 3 套 ×150、板件 6 套 ×100（价格写在 config 各条目的 price 字段）。
     * 与 v0.31 视觉设置同一套思路：解锁记录抽成全局键 tangram_shop_v1，
     * 四巧板 / 七巧板共用一份 —— 在一边买了，另一边不能再收一次钱。
     * 不含 price 的项（默认组合）永远免费，不写记录也能选。
     *
     * 老玩家升级：把「当前已选中的付费项」就地记为已购。他本来就在用这套，
     * 更新完突然被锁在门外、还要再付一遍巧币，是明显的体验倒退。
     * 不迁移任何未选中的项 —— 没买过的还是没买过。 */
    var SHOP_KEY = 'tangram_shop_v1';
    /* v0.90：底板材质（BOARD_BG）也进商店 —— 用户定「底图默认奶油漆面，其他 200 巧币」。
     * kind 名沿用面板热区前缀（boardbg），与 bgfx / pstyle 并列。 */
    var SHOP_MAP = { bgfx: 'BG_FX', pstyle: 'PIECE_STYLES', boardbg: 'BOARD_BG' };
    function loadShop() {
      var raw = null;
      try { raw = env.storage.get(SHOP_KEY); } catch (e) { raw = null; }
      if (!raw) return null;
      var o = raw;
      if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch (e) { return null; } }
      return (o && typeof o === 'object') ? o : null;
    }
    function writeShop(o) {
      try { env.storage.set(SHOP_KEY, JSON.stringify(o || {})); } catch (e) { /* 隐私模式静默降级 */ }
    }
    function itemPrice(kind, key) {
      var m = C[SHOP_MAP[kind]];
      var it = m && m[key];
      return (it && typeof it.price === 'number') ? it.price : 0;
    }
    function ownsItem(kind, key) {
      var o = loadShop();
      var arr = o && o[kind];
      return Array.isArray(arr) && arr.indexOf(key) >= 0;
    }
    function grantItem(kind, key) {
      var o = loadShop() || {};
      if (!Array.isArray(o[kind])) o[kind] = [];
      if (o[kind].indexOf(key) < 0) o[kind].push(key);
      writeShop(o);
    }
    function itemLocked(kind, key) {
      return itemPrice(kind, key) > 0 && !ownsItem(kind, key);
    }
    /* 升级播种：只补「当前正在用的付费项」，其余一概不送 */
    function seedShop(s) {
      if (!loadShop()) writeShop({});
      if (s.bgFx && itemPrice('bgfx', s.bgFx) > 0) grantItem('bgfx', s.bgFx);
      if (s.pieceStyle && itemPrice('pstyle', s.pieceStyle) > 0) grantItem('pstyle', s.pieceStyle);
      /* v0.90：底图材质开始收费（其余 5 张 200）—— 老玩家正在用的那张记为已购，
       * 否则更新完当场被锁在自己挑了半年的纸上。 */
      if (s.boardBg && itemPrice('boardbg', s.boardBg) > 0) grantItem('boardbg', s.boardBg);
    }

    /* ---------------- v0.36 全局在线状态 ----------------
     * 在线奖励原本和钱包一样，是塞在「四巧 / 七巧各自一份存档」里的
     * （onlineDay / onlineSec / onlineGot）。切一次玩法就等于换了一套计时：
     * 另一边从 0 开始重新累计、6 档又能再领一遍，等于一天领两轮。
     * 用户要求「不区分四巧和七巧，统一只有一个在线时长统计，一天只能领取一次」。
     * 做法沿用 v0.31 视觉设置 / v0.34 全局钱包：抽成独立的一个键，
     * 读档时覆盖、写盘时同步；两套存档里的同名字段只是云同步的镜像。
     * 奖励档位不变（1/5/10/20/40/60 分钟共 6 档），每档每天各一次，
     * 但「今天」的计时与已领记录全游戏只有这一份，切玩法不能重复领。
     *
     * 首次升级没有这个键时，扫描两份老存档把「今天」的状态合并成一份：
     * 时长取较大值（不亏待玩家），已领档位取并集（防止升级后重复领）。
     * 昨天的记录一律不迁 —— 迁过来只会让今天白送一轮。 */
    var ONLINE_KEY = 'tangram_online_v1';
    function loadOnline() {
      var raw = null;
      try { raw = env.storage.get(ONLINE_KEY); } catch (e) { raw = null; }
      if (!raw) return null;
      var o = raw;
      if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch (e) { return null; } }
      return (o && typeof o === 'object') ? o : null;
    }
    function writeOnline(src) {
      var s = src || (state && state.save) || {};
      var o = {
        onlineDay: s.onlineDay || '',
        onlineSec: (typeof s.onlineSec === 'number' && isFinite(s.onlineSec)) ? s.onlineSec : 0,
        onlineGot: (s.onlineGot && typeof s.onlineGot === 'object') ? s.onlineGot : {}
      };
      try { env.storage.set(ONLINE_KEY, JSON.stringify(o)); } catch (e) { /* 隐私模式静默降级 */ }
      return o;
    }
    function mergeOnlineInto(out, o) {
      if (!o || typeof o !== 'object') return;
      if (typeof o.onlineSec === 'number' && isFinite(o.onlineSec) && o.onlineSec > out.onlineSec) {
        out.onlineSec = o.onlineSec;
      }
      var g = o.onlineGot, k;
      if (g && typeof g === 'object') { for (k in g) if (g[k]) out.onlineGot[k] = true; }
    }
    function seedOnline(cur) {
      var d = todayKey(), out = { onlineDay: d, onlineSec: 0, onlineGot: {} }, i;
      var ks = saveKeys();
      for (i = 0; i < ks.length; i++) {
        var o = readSaveByKey(ks[i]);
        if (o && o.onlineDay === d) mergeOnlineInto(out, o);
      }
      /* 当前这份可能还没落盘（比如刚跨天清零），一并纳入 */
      if (cur && cur.onlineDay === d) mergeOnlineInto(out, cur);
      writeOnline(out);
      return out;
    }
    function applyOnlineTo(s) {
      var o = loadOnline();
      if (!o) o = seedOnline(s);
      s.onlineDay = (typeof o.onlineDay === 'string') ? o.onlineDay : '';
      s.onlineSec = (typeof o.onlineSec === 'number' && isFinite(o.onlineSec) && o.onlineSec >= 0)
        ? Math.min(C.ONLINE.maxSec, o.onlineSec) : 0;
      var g = (o.onlineGot && typeof o.onlineGot === 'object') ? o.onlineGot : {};
      var got = {}, k;
      for (k in g) if (g[k]) got[k] = true;   /* 克隆，别和全局对象共用引用 */
      s.onlineGot = got;
      return true;
    }

    /* ---------------- 存档 ---------------- */
    /* ---------- v0.120 数据纪元：上线前清一次档 ----------
     * 用户 12/10：「现在要把当前这个版本发布到线上版本去，现在游戏的基础数据存档
     * 要清空一下」。只清本机是不够的 —— 云端 saves / players 里还留着测试期的进度，
     * 下一次 cloudPull 会原样合并回来。
     * 所以做成「纪元」：本地记 tangram_data_epoch，与 config.DATA.epoch 不一致就
     *   ① 本机进度全清（两套题库 + 钱包 + 在线时长 + 已购皮肤）
     *   ② 记一个待办标记，登录成功后让云函数 action:'reset' 清我这个账号的云端进度
     * 之后再写回纪元，只做一次。以后要再来一次，把 config.DATA.epoch 加一即可。 */
    var EPOCH_KEY = 'tangram_data_epoch';
    var WIPE_PENDING = 'tangram_wipe_pending';

    function rawGet(k) { try { return env.storage.get(k); } catch (e) { return null; } }
    function rawSet(k, v) { try { env.storage.set(k, v); } catch (e) { /* 隐私模式静默降级 */ } }

    /* 本机是否已经有真实进度。全新安装一台设备时本地存档一个字都没有 ——
     * 这种设备绝不能去清云端：那上面很可能正是手机刚打好的档。 */
    function hasLocalProgress() {
      var ks = saveKeys(), i, o, lv;
      for (i = 0; i < ks.length; i++) {
        o = readSaveByKey(ks[i]);
        if (!o) continue;
        if ((o.unlockedMax || 1) > 1) return true;
        for (lv in (o.starOf || {})) if ((o.starOf[lv] || 0) > 0) return true;
        if (o.weekQ && o.weekQ.length) return true;
      }
      var w = loadWallet();
      if (w && (w.coin || 0) > (C.ECON.coinInit || 0)) return true;
      return false;
    }

    /* 返回 true = 需要清云端（本机刚清完，或上次云端没清成功） */
    function wipeEpoch() {
      var D = C.DATA || {};
      if (!D.epoch) return false;
      var okLocal = String(rawGet(EPOCH_KEY)) === String(D.epoch);
      var pending = String(rawGet(WIPE_PENDING)) === '1';
      if (okLocal) return pending;               // 本机已清过 → 只看云端有没有欠账
      /* v0.138：全新设备（本地没有任何进度）不能清云端。
       * 旧版把「没有纪元标记」一律当成「旧版本升级要清档」，电脑端第一次登录
       * 就把手机上已打好的云端存档 reset 掉 —— 用户看到「关卡又清零了，要重新玩」。
       * 新装设备只落本机纪元标记，云端原样留给随后的 cloudPull 合并。 */
      if (!pending && !hasLocalProgress()) {
        rawSet(EPOCH_KEY, String(D.epoch));
        return false;
      }
      /* 音效 / 背景 / 板件样式这类**设备偏好**刻意保留：清档是为了让进度和榜
       * 从零开始，不是把玩家的听感设置也恢复出厂。 */
      var ks = saveKeys(), i, extra = [WALLET_KEY, ONLINE_KEY, SHOP_KEY];
      for (i = 0; i < ks.length; i++) rawSet(ks[i], '');
      for (i = 0; i < extra.length; i++) rawSet(extra[i], '');
      rawSet(EPOCH_KEY, String(D.epoch));
      rawSet(WIPE_PENDING, '1');
      return true;
    }

    function defaultSave() {
      var E = C.ECON;
      return {
        playerId: 'local', starOf: {}, unlockedMax: 1, bestTime: {}, hintUsed: {},
        /* v0.40：每关「已发放的星级奖励累计额」（key = 关卡号）。
         * 结算时按 starReward[新星级-1] - starPaid[k] 补差 —— 没有这笔账，
         * 就无法区分「1★ 首通」和「1★ 升到 2★」，补差价会变成重复发。 */
        starPaid: {},
        settings: { sfx: true, bgm: true },
        /* v0.5 经济 / 体力 / 运营（老存档缺字段由 loadSave 逐项兜底） */
        coin: E.coinInit,
        energy: E.energyInit, energyMax: E.energyMax, energyTs: Date.now(),
        freeEnergyUsed: 0, freeEnergyDay: '',
        /* v0.15：每日在线奖励 —— 当日累计秒数 / 当天已领档位（每日 0 点清空） */
        onlineDay: '', onlineSec: 0, onlineGot: {},
        hintItems: 0,             // v0.16：查找道具（在线奖励 40/60 分钟、邀请有礼给），跨天不清
        /* 邀请有礼（累计制 + 8 档阶梯）
         *   inviteCount 有效邀请人数 —— **v0.111 起只认云端**，本地只是上次拿到的快照
         *   inviteSeen  上次打开面板时看到的人数（红点 = count > seen）
         *   inviteGot   已发放的阶梯档位（tier.n），每档只发一次
         *   inviteV     口径版本：< 2 的老存档（本地模拟时代）人数清零，见 loadSave */
        inviteCount: 0, inviteSeen: 0, inviteGot: [], inviteV: 2,
        skin: 'warm',
        /* v0.27 视觉升级：三类独立风格，缺省为经典组合 */
        /* v0.90：默认背景回到「暖木微光」（用户指定）。几何轻舞原本是 v0.31 定的默认，
         * 现在降为 300 巧币的付费项，新玩家不再从它起步。 */
        bgFx: 'classic',          // 默认「暖木微光」（用户指定），全局生效
        pieceStyle: 'classic',    // 板件样式（见 C.PIECE_STYLES）
        sfxStyle: 'wood',         // 音效风格（v0.77 起不再暴露 UI，恒为木质）
        /* v0.77：对局页底板材质（见 C.BOARD_BG），只换拼图卡纸那张「纸」 */
        boardBg: 'cream',
        bgmIdx: 0,
        streak: 0,
        /* v0.18：历史最高连胜。榜单按它排（当前连胜会因一次失手归零，
         * 拿它上榜等于「一次手滑就前功尽弃」，不是排行榜该有的口径）。 */
        bestStreak: 0,
        /* v0.19：本段连胜里「已经计过关」的关卡号（String(idx+1)）。
         * 计数单位从「首次通关的关」改成「本段内成功完成的一局」，
         * 靠这个集合在段内去重 —— 同一关一段里只计一次，重复刷不掉榜。 */
        streakSeen: [],
        /* v0.21 曾有 tutDone（已看过教学的玩法），v0.25 废弃：
         * 教学是否出现改由"第 1 关通没通关"判断，不再需要一次性标记。
         * v0.26 再改：第 1 关永远是教学形式，连"通没通关"也不看（见 makeTutorial）。 */
        /* v0.26：未通关关卡的中途快照。玩家玩一半返回，下次进来接着走 ——
         * 不重复扣体力，倒计时也从剩余时间continue，不回满。
         * 只保留最近一关（单槽）：玩家真正玩过的关才会写，进关立刻退出不覆盖。 */
        resume: null,
        /* v0.14 玩家资料缓存：断网 / 云端不可用时也能显示自己的昵称头像 */
        profile: null,
        /* v0.90：进主页授权浮层的「以后再说」时间戳（ms）。0 = 从没拒绝过 */
        authSkipAt: 0,
        updatedAt: Date.now()        // v0.9：云端合并按这份时间戳判新旧
      };
    }
    function loadSave() {
      var raw = null;
      try { raw = env.storage.get(SAVE_KEY); } catch (e) { raw = null; }
      var s = defaultSave();
      if (raw) {
        try {
          var o = typeof raw === 'string' ? JSON.parse(raw) : raw;
          if (o && typeof o === 'object') {
            var E = C.ECON;
            s.starOf = o.starOf || {};
            s.starPaid = (o.starPaid && typeof o.starPaid === 'object') ? o.starPaid : {};
            s.unlockedMax = o.unlockedMax || 1;
            s.bestTime = o.bestTime || {};
            s.hintUsed = o.hintUsed || {};
            s.settings = o.settings || { sfx: true, bgm: true };
            /* v0.5：老存档（v0.4 及以前）没有经济字段 → 逐项给默认值，绝不清空星星/进度 */
            s.coin = (typeof o.coin === 'number') ? o.coin : E.coinInit;
            s.energy = (typeof o.energy === 'number') ? o.energy : E.energyInit;
            s.energyMax = (typeof o.energyMax === 'number') ? o.energyMax : E.energyMax;
            s.energyTs = (typeof o.energyTs === 'number') ? o.energyTs : Date.now();
            s.freeEnergyUsed = (typeof o.freeEnergyUsed === 'number') ? o.freeEnergyUsed : 0;
            s.freeEnergyDay = o.freeEnergyDay || '';
            /* v0.15：老存档只有 onlineTs（3 分钟领一次那套），直接丢弃，
             * 从当天 0 秒开始累计 —— 不能把旧的时间戳换算成累计时长，
             * 否则老玩家一进来就能把 6 档全领了。 */
            s.onlineDay = o.onlineDay || '';
            s.onlineSec = (typeof o.onlineSec === 'number') ? o.onlineSec : 0;
            s.onlineGot = (o.onlineGot && typeof o.onlineGot === 'object') ? o.onlineGot : {};
            s.hintItems = (typeof o.hintItems === 'number') ? o.hintItems : 0;
            /* v0.26：中途快照。老存档没有 → null（等于没有续玩状态） */
            s.resume = (o.resume && typeof o.resume === 'object' && typeof o.resume.lv === 'number')
              ? o.resume : null;
            /* v0.16：每日任务已下线，老存档里的 tasksDay/tasksClaimed/taskPlays 直接丢弃 */
            /* v0.41：老存档只有 inviteDay（每日一次那套）+ inviteCount，
             * 直接沿用 inviteCount 当起始人数（老玩家邀请过的朋友不该清零），
             * inviteDay 彻底作废；待确认队列与已发档位缺省为空。
             * v0.111：那个「人数」是本地 60 秒模拟出来的**假数据**（用户 12/8 指出），
             * 口径版本 < 2 的存档一律清零，改由云端 ivstat 回填真人数。
             * 已发过的档位（inviteGot）保留 —— 奖励真到过玩家手里，不能倒扣。 */
            var ivV = (o.inviteV | 0);
            s.inviteV = 2;
            s.inviteCount = ivV >= 2 && (typeof o.inviteCount === 'number')
              ? Math.max(0, o.inviteCount) : 0;
            s.inviteSeen = ivV >= 2 && (typeof o.inviteSeen === 'number')
              ? Math.max(0, o.inviteSeen) : 0;
            s.inviteGot = Array.isArray(o.inviteGot)
              ? o.inviteGot.filter(function (n) { return typeof n === 'number'; }) : [];
            /* v0.14：老存档没有 profile，留 null 让登录后由云端补 */
            s.profile = (o.profile && typeof o.profile === 'object') ? o.profile : null;
            /* v0.90：授权浮层的「以后再说」冷却时间戳。不迁就等于每次启动都重新问 ——
             * 玩家点过的「以后再说」必须记住。 */
            s.authSkipAt = (typeof o.authSkipAt === 'number') ? o.authSkipAt : 0;
            /* v0.86：皮肤面板删掉「配色」页签（用户要求）—— 配色不再是玩家选项，
             * 存档里遗留的 mint / night 一律回落暖木。不回落的话，老玩家会永远停在
             * 薄荷/夜空那层色罩上，而面板里已经没有入口能改回来。 */
            s.skin = 'warm';
            /* v0.27：老存档缺视觉风格字段 → 缺省经典组合；非法值也收敛，避免渲染分支落空 */
            s.bgFx = (C.BG_FX && C.BG_FX[o.bgFx]) ? o.bgFx : 'classic';
            /* v0.90：几何轻舞从「默认项」变成 300 巧币的付费项。老存档里凡是停在它的，
             * 一律迁到新默认「暖木微光」—— 它当初是白送的默认值、没有购买记录，
             * 留着等于「没花钱还在用付费皮肤」，面板上也会显示成已选中的锁项。 */
            if (s.bgFx === 'geometric') s.bgFx = 'classic';
            s.pieceStyle = (C.PIECE_STYLES && C.PIECE_STYLES[o.pieceStyle]) ? o.pieceStyle : 'classic';
            s.sfxStyle = (C.SFX_STYLES && C.SFX_STYLES[o.sfxStyle]) ? o.sfxStyle : 'wood';
            s.boardBg = (C.BOARD_BG && C.BOARD_BG[o.boardBg]) ? o.boardBg : 'cream';
            s.bgmIdx = (typeof o.bgmIdx === 'number') ? o.bgmIdx : 0;
            s.streak = (typeof o.streak === 'number') ? o.streak : 0;
            /* v0.18：老存档没有 bestStreak —— 用当前连胜兜底（宁可少不能凭空多），
             * 之后只在真正刷新纪录时才往上写。 */
            s.bestStreak = (typeof o.bestStreak === 'number')
              ? o.bestStreak : Math.max(0, s.streak);
            /* v0.19：老存档没有 streakSeen —— 一律迁成空数组。
             * 严禁用 starOf 反推「已计过的关」：升级后第一段连胜会被整段判成
             * 「全都计过了」而永不增长，玩家会以为连胜榜又坏了。 */
            s.streakSeen = Array.isArray(o.streakSeen)
              ? o.streakSeen.map(String) : [];
            /* v0.21：已看过的教学数据集（tangram4 / tangram7）。
             * v0.25 起废弃：是否再教改由"这一关通没通关"决定（见 makeTutorial），
             * 老存档里的这个字段直接忽略，不再迁移 —— 它本来就是个一次性开关，
             * 迁过来只会让老玩家继续看不到教学。 */
          }
        } catch (e) { /* 存档损坏 → 用默认值，静默降级 */ }
      }
      /* ---------- v0.50：题库变动（几何章加了新图案）后的关号迁移 ----------
       * 新增的几何关插在第 11~20 位，字母整体后移。存档是按**关号**记星星的，
       * 不迁移的话玩家的字母成绩会整体错位到别的图案上。
       * 用「关卡名序列」当签名：签名一变就按名字把关卡数据搬到新关号，
       * 新关留空、找不到对应名字的旧关丢弃。 */
      try {
        var curSig = LEVELS.map(function (l) { return l.name || ''; });
        if (Array.isArray(s.lvSig) && s.lvSig.length &&
            s.lvSig.join('|') !== curSig.join('|')) {
          var oldSig = s.lvSig;
          var mapOld2New = {};
          for (var ni2 = 0; ni2 < curSig.length; ni2++) {
            var oi2 = oldSig.indexOf(curSig[ni2]);
            if (oi2 >= 0 && mapOld2New[oi2] === undefined) mapOld2New[oi2] = ni2;
          }
          var remapObj = function (src) {
            var out = {};
            for (var k in src) {
              var oi3 = parseInt(k, 10) - 1;
              if (isNaN(oi3) || mapOld2New[oi3] === undefined) continue;
              out[String(mapOld2New[oi3] + 1)] = src[k];
            }
            return out;
          };
          s.starOf = remapObj(s.starOf || {});
          s.starPaid = remapObj(s.starPaid || {});
          s.bestTime = remapObj(s.bestTime || {});
          s.hintUsed = remapObj(s.hintUsed || {});
          var newUnlocked = 1;
          for (var oi4 = 0; oi4 < (s.unlockedMax || 1); oi4++) {
            if (mapOld2New[oi4] === undefined) continue;
            newUnlocked = Math.max(newUnlocked, mapOld2New[oi4] + 2);
          }
          s.unlockedMax = Math.min(curSig.length, newUnlocked);
        }
        s.lvSig = curSig;
      } catch (e2) { /* 迁移失败就当新档，绝不因为存档问题卡住进游戏 */ }
      /* v0.8：四巧板 120 关 → 30 关。老存档的解锁进度与星星按新关卡数收敛，
       * 否则会停在「已解锁 87 关」这种越界状态，关卡列表算出空章节。 */
      var maxLv = LEVELS.length;
      if (s.unlockedMax > maxLv) s.unlockedMax = maxLv;
      if (s.unlockedMax < 1) s.unlockedMax = 1;
      /* v0.40：老存档补一笔「已发奖励」账。
       * 旧口径（v0.23~v0.39）是首通一次性给 1★2 / 2★3 / 3★5，存档只记星级、不记金额。
       * v0.43 起新总额又回到 2/3/5，两边数值一致，所以：
       *   · 记旧值 → 老玩家的账正好对上，现有星级不会被重复发币，也不会被少给；
       *   · 记 0 → 每关都重发一遍，一进游戏凭空多几十巧币。
       * v0.41/v0.42 存档里的 21/22/24 是错误口径留下的脏账，下面统一夹到新总额，
       * 免得 starPaid 长期大于 targetTotal（虽然不发放，但账目对不上）。 */
      var OLD_STAR_COIN = [2, 3, 5];
      var NEW_TOTALS = C.ECON.starReward;
      for (var k in s.starOf) {
        if (!(Number(k) >= 1 && Number(k) <= maxLv)) {
          delete s.starOf[k];
          delete s.starPaid[k];
          continue;
        }
        var pst = s.starOf[k] || 0;
        if (typeof s.starPaid[k] !== 'number') {
          s.starPaid[k] = pst > 0 ? (OLD_STAR_COIN[pst - 1] || 0) : 0;
        }
        var cap0 = pst > 0 ? (NEW_TOTALS[pst - 1] || 0) : 0;
        if (s.starPaid[k] > cap0) s.starPaid[k] = cap0;
      }
      /* v0.19：streakSeen 里的关卡号同样要收敛（数据集关卡数可能变少），
       * 顺便去重并丢掉非数字项，避免脏存档把「段内已计」判错。 */
      var seen = [], seenMap = {};
      for (var si = 0; si < s.streakSeen.length; si++) {
        var sk2 = String(s.streakSeen[si]);
        if (!(Number(sk2) >= 1 && Number(sk2) <= maxLv)) continue;
        if (seenMap[sk2]) continue;
        seenMap[sk2] = 1;
        seen.push(sk2);
      }
      s.streakSeen = seen;
      /* v0.31：全局视觉设置优先于「这套存档自己的」设置 —— 四巧板 / 七巧板共用一份。
       * 没有全局键（首次升级）时保持本档的配色/板件/音效，但背景统一落到新默认「暖木微光」。
       * v0.90：默认背景由几何轻舞改成暖木微光；全局键里遗留的 geometric 也要收敛
       * （它现在是付费项，且当初只是默认值），随后由 init 的 saveVisual() 写回归正。 */
      if (!applyVisualTo(s)) s.bgFx = 'classic';
      if (s.bgFx === 'geometric') s.bgFx = 'classic';
      /* v0.71：音效 / 音乐开关同样全局优先；首次升级用当前存档播种全局键 */
      if (!applyAudioPrefsTo(s)) saveAudioPrefs(s.settings);
      /* v0.34：巧币 / 体力一律以全局钱包为准 —— 切数据集不再换余额 */
      applyWalletTo(s);
      /* v0.36：在线时长 / 已领记录一律以全局键为准 —— 切数据集不再重开一轮 */
      applyOnlineTo(s);
      /* v0.39：付费皮肤解锁记录（全局键）。老存档里正在用的付费项自动视为已购 */
      seedShop(s);
      return s;
    }
    /* keepTs=true：只落盘、不刷新 updatedAt。
     * 在线计时的 15 秒定时写盘必须走这个分支 —— 否则玩家挂在主页没玩，
     * updatedAt 一直在涨，云端合并会误判「本机最新」，把另一台设备刚打的进度顶掉。 */
    function writeLocal(keepTs) {
      if (!keepTs) state.save.updatedAt = Date.now();
      try { env.storage.set(SAVE_KEY, JSON.stringify(state.save)); } catch (e) { /* 隐私模式静默降级 */ }
      /* v0.34：钱包跟着每次落盘同步，两套存档里的同名字段只是云同步的镜像 */
      writeWallet(state.save);
      /* v0.36：在线状态同理 —— 15 秒一次的计时落盘、领取、切后台都走这里 */
      writeOnline(state.save);
      /* v0.71：音效 / 音乐开关也全局同步，切玩法不会各响各的 */
      saveAudioPrefs(state.save.settings);
    }
    function persist() {
      state.dirty = true;            // v0.62：数值变了，静态浮层也要立刻重画
      writeLocal();
      cloudPush(false);
    }

    /* ==================== v0.9 云开发：登录 / 存档 / 排行榜 ====================
     * 平台差异（wx.cloud、云函数名、错误码）全在 env.cloud 里，core 只认这四个方法：
     *   enabled()            有没有可用的云能力
     *   init(cb)             登录（wx.cloud.init + 云函数取 openid）
     *   load(cb)             拉云端存档 → cb(err, {sets:{saveKey:save}})
     *   save(payload, cb)    上行存档 + 顺便拿回我的名次
     *   rank(tab, cb)        拉榜单 → cb(err, {list:[{nick,v,me}], me:{nick,v,rank}})
     * 没有 env.cloud（Node 测试 / 浏览器预览）时这些分支全部不执行，行为与 v0.8 一致。 */
    var CLOUD = env.cloud || null;

    function cloudOn() { return !!(CLOUD && CLOUD.enabled && CLOUD.enabled()); }

    /* ==================== v0.14 玩家资料：微信昵称 / 头像 ====================
     * 平台差异（wx.createUserInfoButton / 隐私弹窗 / 键盘输入）全在 env.profile 里，
     * core 只认这几个方法：
     *   enabled()              这台设备有没有资料能力
     *   canAuth()              能不能走「微信授权」（小游戏里 = 有 createUserInfoButton）
     *   restore(local)         把本地缓存放进来（启动时最先做，头像不会闪一下）
     *   request(cb)            走授权流程 → cb(err, { nick, avatar, src, auth })
     *   rename(nick, cb)       改昵称（小游戏用 wx.showKeyboard，没有输入框组件）
     *   place(rect) / hide()   原生授权按钮的显隐与定位（只认 CSS px，不认画布变换）
     *   imageOf(url)           头像 Image 缓存（拿不到就返回 null，退回「首字头像」）
     *   onChange(fn)           资料变化通知（例如已授权用户静默刷新了头像）
     *
     * 为什么不是「一进游戏就自动拿昵称头像」：
     * 微信 2022-10-25 起把小游戏的静默读取收口了，只有两种情况能拿到真实资料——
     *   ① 玩家此前已在 wx.createUserInfoButton 上点过「允许」；
     *   ② 玩家这次点了授权按钮。
     * 所以默认身份是云函数生成的化名「巧手1234」，玩家愿意才换成微信昵称头像。 */
    var PROFILE = env.profile || null;

    function profileOn() { return !!(PROFILE && (!PROFILE.enabled || PROFILE.enabled())); }
    function profileCanAuth() { return !!(PROFILE && PROFILE.canAuth && PROFILE.canAuth()); }

    /* 展示用昵称：玩家资料 > 云端化名 > 占位 */
    function meNick() {
      return state.me.nick || state.net.nick || (C.PLAYER.defaultName + '玩家');
    }
    function meAvatarUrl() { return state.me.avatar || ''; }

    /* 写入一份到本地存档 + 上行云端。
     *   push  玩家主动动作（授权 / 改名）→ 落本地 + 上行
     *  'local' 云端刚给的值 → 只落本地，不必再上行一次
     *   false  启动时从本地缓存恢复 → 什么都不写（写了会把 updatedAt 刷新，
     *          让 mergeSave 误判「本地比云端新」，新设备首次登录就会用默认币值盖掉云端） */
    function applyProfile(p, push) {
      if (!p) return false;
      var changed = false;
      if (p.nick && p.nick !== state.me.nick) { state.me.nick = p.nick; changed = true; }
      if (p.avatar !== undefined && (p.avatar || '') !== state.me.avatar) {
        state.me.avatar = p.avatar || ''; changed = true;
      }
      if (p.src && p.src !== state.me.src) { state.me.src = p.src; changed = true; }
      if (p.auth !== undefined && !!p.auth !== !!state.me.auth) { state.me.auth = !!p.auth; changed = true; }
      state.net.nick = meNick();
      if (!changed) return false;                       // 值没变就别写盘，免得每帧刷 storage
      state.dirty = true;            // v0.62：昵称/头像变了（异步到达），下一帧必须重画
      state.save.profile = { nick: meNick(), avatar: meAvatarUrl(), src: state.me.src, auth: !!state.me.auth };
      if (push === false) return true;                  // 纯内存
      if (push === 'local') writeLocal();
      else {
        /* v0.142：玩家主动授权 / 改名 —— 榜单里那一行还是旧化名，
         * 先作废三榜缓存，上行成功后 doCloudPush 会重拉当前页签立刻换真名真头像。 */
        state.rankProfileDirty = true;
        invalidateRankCaches();
        persist(); cloudPush(true);                     // 立刻上行，不等 3.5s 节流
      }
      return true;
    }

    /* v0.142：作废内存里三份榜单缓存。
     * 只删内存 + 落盘副本 —— 下次 selectRankTab 会重新拉；不能只删当前页签，
     * 因为玩家授权后可能切到别的榜，那份缓存同样带着旧化名。 */
    function invalidateRankCaches() {
      for (var k in state.rankCache) {
        if (Object.prototype.hasOwnProperty.call(state.rankCache, k)) delete state.rankCache[k];
      }
      try {
        var storeKey = (C.RANK && C.RANK.cacheKey) || 'tangram_rank_cache_v1';
        rawSet(storeKey, '{}');
      } catch (e) {}
    }

    /* 设置页那行小字：只在「有事要说」时才给一句话。
     * v0.89：用户要求清掉解释性小字 —— 「当前环境读不到微信资料」「系统化名，
     * 可以自己改一个」这两句都是在解释一件玩家看得见的事（没头像 / 名字就是化名），
     * 删掉；留下的是真状态（正在读取 / 出错 / 已授权 / 可去授权）。 */
    function profileStateText() {
      if (!profileOn()) return '';
      if (state.me.busy) return '正在读取微信资料…';
      if (state.me.err) return state.me.err;
      if (state.me.auth) return '微信昵称头像已授权';
      if (state.me.src === 'custom') return '自定义昵称 · 未授权微信资料';
      if (profileCanAuth()) return '未授权 · 点下方按钮使用微信资料';
      return '';
    }

    /* 设计坐标 → CSS px（原生按钮只认屏幕像素）。
     * v0.145：授权浮层在宽屏下会整体缩放，原生按钮要按同一变换定位，
     * 否则画布按钮变大了、微信那颗真按钮还留在旧位置。 */
    function cssRect(cx, cy, w, h) {
      var p = uiPoint(cx, cy);
      var u = uiScale();
      return {
        left: view.ox + (p[0] - w * u / 2) * view.scale,
        top: view.oy + (p[1] - h * u / 2) * view.scale,
        width: w * u * view.scale,
        height: h * u * view.scale
      };
    }
    /* 只有「授权浮层开着 + 还没授权 + 平台支持授权」时才需要这个原生按钮。
     * v0.90：从设置页挪到进主页的授权浮层（renderAuth 把按钮矩形写进 state.authBtnRect）。 */
    function syncProfileButton() {
      if (!PROFILE || !PROFILE.place) return;
      var r0 = state.authBtnRect;
      var need = state.overlay === 'auth' && r0 && profileCanAuth() && !state.me.auth;
      if (!need) { hideProfileButton(); return; }
      var P = C.PLAYER;
      var r = cssRect(r0.x, r0.y, r0.w, r0.h);
      r.label = P.authLabel;
      /* v0.146：原生按钮字号跟随浮层 uiScale，与画布按钮实际字高一致 */
      r.fontSize = Math.round(28 * view.scale * uiScale());
      try { PROFILE.place(r); } catch (e) { /* 老基础库没有这个 API，退回纯画布按钮 */ }
    }
    function hideProfileButton() {
      if (PROFILE && PROFILE.hide) { try { PROFILE.hide(); } catch (e) {} }
    }

    /* 点「使用微信昵称头像」 */
    function requestProfile() {
      if (!profileOn()) { toast('当前环境读不到微信资料'); return; }
      if (state.me.busy) return;
      state.me.busy = true;
      state.me.err = '';
      PROFILE.request(function (err, p) {
        state.me.busy = false;
        if (err) {
          state.me.err = (err && err.msg) || '读取失败';
          toast(state.me.err);
          syncProfileButton();
          return;
        }
        applyProfile(p);
        /* v0.90：授权成功了就把浮层收掉，别让玩家还盯着那张卡
         * v0.142：从榜单就地授权入口进来的，成功后回榜单（上行回调会重拉当前榜），
         * 玩家当场就能看到「巧手XXXX」换成真实昵称头像。 */
        if (state.me.auth && state.overlay === 'auth') {
          state.overlay = state.authBackToRank ? 'rank' : null;
          state.authBackToRank = false;
          hideProfileButton();
        }
        syncProfileButton();
      });
    }
    /* 点「改昵称」：小游戏没有输入框组件，走 wx.showKeyboard */
    function renameProfile() {
      if (!PROFILE || !PROFILE.rename) { toast('当前环境不支持改昵称'); return; }
      PROFILE.rename(meNick(), function (err, nick) {
        if (err || !nick) return;
        var n = String(nick).replace(/[\r\n\t]/g, ' ').trim().slice(0, C.PLAYER.nickMax);
        if (!n || n === state.me.nick) return;
        applyProfile({ nick: n, avatar: state.me.avatar, src: 'custom', auth: !!state.me.auth });
        syncProfileButton();
      });
    }

    /* v0.135：贴图采样质量。
     * 排行榜里的头像 / 奖牌 / 星图都是「大图缩到几十像素」，默认的双线性在某些
     * Android 基础库上只做一档插值，圆角边和高光会起锯齿（用户 12/13：
     * 「头像和五角星图标显示模糊、失真」）。这里统一开高质量采样；
     * 个别 ctx 没有这个属性，赋值会抛错，所以逐个 try。 */
    function imgHQ() {
      try { ctx.imageSmoothingEnabled = true; } catch (e) {}
      try { ctx.imageSmoothingQuality = 'high'; } catch (e2) {}
    }

    /* v0.107：头像改成微信头像那个「四角有弧边的正方形」（榜单行 / 我的名次卡 /
     * 设置页资料卡都用这一个函数，口径统一）。有图贴图，没图退回「首字 + 底色」。
     * 圆角取边长的 22%（微信头像视觉上就是轻微倒角，不是圆形也不是直角）。 */
    function drawAvatar(cx, cy, r, nick, url, color) {
      var img = (url && PROFILE && PROFILE.imageOf) ? PROFILE.imageOf(url) : null;
      var side = r * 2, cr = Math.round(side * 0.22);
      if (img) {
        ctx.save();
        rr(cx - r, cy - r, side, side, cr); ctx.clip();
        imgHQ();
        try { ctx.drawImage(img, cx - r, cy - r, side, side); ctx.restore(); return; }
        catch (e) { ctx.restore(); }             // 图坏了就当没有，别让整帧挂掉
      }
      rr(cx - r, cy - r, side, side, cr);
      ctx.fillStyle = color || COL.gold; ctx.fill();
      text((nick || '?').slice(0, 1), cx, cy + 1, Math.round(r * 1.02), '#FFFFFF', 'center', '700');
    }

    function saveKeys() {
      var ks = [C.SAVE_KEY];
      if (SETS && SETS.tangram7 && SETS.tangram7.saveKey && SETS.tangram7.saveKey !== C.SAVE_KEY) {
        ks.push(SETS.tangram7.saveKey);
      }
      return ks;
    }
    function readSaveByKey(k) {
      try {
        var raw = env.storage.get(k);
        if (!raw) return null;
        var o = typeof raw === 'string' ? JSON.parse(raw) : raw;
        return (o && typeof o === 'object') ? o : null;
      } catch (e) { return null; }
    }
    function writeSaveByKey(k, o) {
      try { env.storage.set(k, JSON.stringify(o)); } catch (e) {}
    }
    function starsOfSave(o) {
      var n = 0;
      for (var k in (o.starOf || {})) n += o.starOf[k] || 0;
      return n;
    }

    /* 合并两份存档：进度类取 max（换设备不丢星），会消耗的货币/体力取较新那份 */
    function mergeSave(a, b) {
      if (!a) return b;
      if (!b) return a;
      var newer = ((b.updatedAt || 0) > (a.updatedAt || 0)) ? b : a;
      var out = {}, k;
      for (k in a) out[k] = a[k];
      for (k in b) out[k] = b[k];
      out.coin = newer.coin;
      out.energy = newer.energy;
      out.energyTs = newer.energyTs;
      out.settings = newer.settings || out.settings;
      /* v0.86：配色已不是玩家选项，合并存档时也不再让另一台设备的 mint / night 渗过来 */
      out.skin = 'warm';
      out.starOf = {};
      var lv;
      for (lv in (a.starOf || {})) out.starOf[lv] = a.starOf[lv] || 0;
      for (lv in (b.starOf || {})) out.starOf[lv] = Math.max(out.starOf[lv] || 0, b.starOf[lv] || 0);
      /* v0.40：已发奖励额也要合并，且只能取 max。
       * 两设备各升一次星时若取新的那份，会把另一台已发的账抹掉 → 再升一次又发一遍。
       * 取 max 等于「记录哪台发得更多」，差价只会算少不会算重。 */
      out.starPaid = {};
      for (lv in (a.starPaid || {})) out.starPaid[lv] = a.starPaid[lv] || 0;
      for (lv in (b.starPaid || {})) out.starPaid[lv] = Math.max(out.starPaid[lv] || 0, b.starPaid[lv] || 0);
      out.unlockedMax = Math.max(a.unlockedMax || 1, b.unlockedMax || 1);
      /* v0.18：当前连胜跟「较新的那份」走。旧版取 Math.max 会出大问题：
       * 这一局输了把 streak 清零并上行，下次启动合并云端旧值时又被 max 复活，
       * 玩家会觉得「输了也没断」——连胜榜数字就是这么假的。
       * 历史最高才是单调量，取两者的最大值。 */
      out.streak = (newer.streak || 0);
      /* v0.19：streakSeen 必须与 streak 同步跟「较新的那份」走。
       * 若按 starOf 那套 union 合并，两段连胜的集合会串在一起 ——
       * 合并出来的 streak 与集合对不上，玩家重打已经断开过的关时会被误判成「本段计过」。 */
      out.streakSeen = (newer.streakSeen || []).slice();
      out.bestStreak = Math.max(a.bestStreak || 0, b.bestStreak || 0);
      /* v0.36：在线状态是「这台设备今天待了多久」，不能拿云端那份覆盖本机，
       * 否则换设备一登录就凭空多出几小时、白领一轮奖励。这里先按本地兜底，
       * 末尾再由 applyOnlineTo(out) 用全局键统一覆盖 —— 四巧 / 七巧两份镜像
       * 与云端旧值都不会把「今天已领」冲掉。 */
      out.onlineDay = a.onlineDay || '';
      out.onlineSec = a.onlineSec || 0;
      out.onlineGot = a.onlineGot || {};
      /* v0.16：查找道具是消耗品：谁改得晚听谁的（updatedAt 已经判过新旧） */
      out.hintItems = (newer.hintItems || 0);
      /* v0.26：续玩快照跟「较新的那份」走 —— 它记录的是这段设备上的当前局面，
       * 取 max 或 union 都没有意义（两份快照拼不到一起）。 */
      out.resume = newer.resume || null;
      out.updatedAt = Math.max(a.updatedAt || 0, b.updatedAt || 0);
      /* v0.31：视觉设置是全局的，合并后仍然以全局键为准 —— 否则换设备登录后
       * 会拿云端那份旧配色把本机刚选的皮肤盖掉。 */
      applyVisualTo(out);
      /* v0.71：音效 / 音乐同样以全局键为准，云端旧设置不能把本机开关顶回去 */
      if (!applyAudioPrefsTo(out)) saveAudioPrefs(out.settings);
      /* v0.36：合并结果里的在线字段一律以全局键为准（本机权威、跨玩法共用） */
      applyOnlineTo(out);
      return out;
    }

    function collectCloud() {
      writeLocal();
      var sets = {}, ks = saveKeys(), i, gOn = loadOnline();
      for (i = 0; i < ks.length; i++) {
        var o = readSaveByKey(ks[i]);
        if (!o) continue;
        /* v0.36：在线状态全局唯一。上行前把每份存档里的镜像对齐到全局键，
         * 否则云端会同时存着「四巧 700 秒 / 七巧 0 秒」两份分叉统计。 */
        if (gOn) {
          o.onlineDay = gOn.onlineDay || '';
          o.onlineSec = gOn.onlineSec || 0;
          o.onlineGot = gOn.onlineGot || {};
        }
        sets[ks[i]] = o;
      }
      var stars = 0, cleared = 0, best = state.save.bestStreak || 0, sk, lv;
      for (sk in sets) {
        for (lv in (sets[sk].starOf || {})) {
          var v = sets[sk].starOf[lv] || 0;
          if (v > 0) { cleared++; stars += v; }
        }
        /* v0.18：连胜榜按「两个数据集里最高的历史连胜」排。
         * 旧版直接发当前数据集的 streak，切到七巧板就换了个数，
         * 同一个人在不同时刻上榜值不同 —— 这就是「统计不对」的来源之一。 */
        if ((sets[sk].bestStreak || 0) > best) best = sets[sk].bestStreak || 0;
      }
      /* v0.119：待上报的周星事件取**两套题库的并集**。原来只发 state.save 那一份 ——
       * 在四巧板里通关产生的事件，切到七巧板后永远发不出去（weekQ 存在各自的存档里），
       * 云端自然一条周星都不涨，本周榜就是空的。去重键与云函数一致：uid|rev|day。 */
      var qs = [], qSeen = {}, qs0, qi0, ev0, qk0;
      for (sk in sets) {
        qs0 = sets[sk].weekQ || [];
        for (qi0 = 0; qi0 < qs0.length; qi0++) {
          ev0 = qs0[qi0];
          if (!ev0 || !ev0.uid) continue;
          qk0 = ev0.uid + '|' + (ev0.rev | 0) + '|' + ev0.day;
          if (qSeen[qk0]) continue;
          qSeen[qk0] = 1;
          qs.push(ev0);
        }
      }
      return {
        sets: sets,
        /* v0.65：weekEvents = 待上报的周星事件（云函数按 openid+uid+rev+dayKey 去重，
         * 重复上报是幂等的；这里只发事件、不发"我本周多少星"，总量由服务端算，
         * 客户端改包也刷不出周榜成绩）。 */
        /* v0.123：weekStars / weekCleared 是**本地周账本的绝对值**，作为云端的
         * 下限来用（云函数取 max）。原因：事件按「逐条入账」走，只要有一条在
         * 弱网 / 集合未建 / 跨周边界上被丢掉，云端就永远比本地少，而客户端又按
         * 回执把事件清掉了 —— 玩家看到「本周榜记着我有 N 星，可榜上没我」。
         * 绝对值和事件同时发，云端 max 一下就能自愈；仍然按关卡去重，
         * 不会因为重复上报多算星。 */
        stats: { stars: stars, cleared: cleared, streak: best,
          weekEvents: qs.slice(0, 40),
          weekStars: (function () { try { return weekStats().stars; } catch (e) { return 0; } })(),
          weekCleared: (function () { try { return weekStats().cleared; } catch (e) { return 0; } })() },
        /* v0.14：昵称头像跟着存档一起上行，players 集合里存的就是排行榜展示的那一份 */
        profile: { nick: meNick(), avatar: meAvatarUrl(), src: state.me.src, auth: !!state.me.auth }
      };
    }

    /* v0.18 好友榜：把成绩写进「微信托管数据」（与云开发是两套东西）。
     * 开放数据域只能读 wx.getFriendCloudStorage，读不到 players 集合。 */
    /* v0.65：本周星数的本地账本。
     * 服务端口径（docs/v0.63 §2）：本周内每次通关按**本次星级**累加，
     * 同一关**同一天**只取最高星级计一次 —— 所以满星老玩家重玩 3★ 的关，
     * 每周上限和首通新玩家一样，不存在"老玩家没得比"。
     * 客户端照同一规则记一份，用于 ① 好友榜 KV 的 weekStars ② 云端没回来时的
     * 本周榜兜底；权威值仍以云函数为准（它按 openid+uid+rev+dayKey 去重）。 */
    function pad2(n) { return (n < 10 ? '0' : '') + n; }
    function dayKeyCN(t) {
      var d = new Date((t || Date.now()) + 8 * 3600 * 1000);
      return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
    }
    /* ISO 周（UTC+8），必须与云函数 weekKeyOf 同算法，否则周切换会差一周 */
    function weekKeyCN(t) {
      var d = new Date((t || Date.now()) + 8 * 3600 * 1000);
      var day = d.getUTCDay() || 7;
      var thu = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 4 - day));
      var y0 = Date.UTC(thu.getUTCFullYear(), 0, 1);
      var wk = Math.ceil(((thu - y0) / 86400000 + 1) / 7);
      return thu.getUTCFullYear() + '-W' + pad2(wk);
    }
    /* 关卡稳定标识：v0.65 起每关都有 uid（插队/改名都不变），
     * 旧数据没有就退回关号 —— 周星去重 key 只需要"同一关稳定"，两者都满足。 */
    function lvUid(lv) { return (lv && (lv.uid || String(lv.id || ''))) || ''; }
    function weekLedger() {
      var s = state.save, wk = weekKeyCN();
      if (s.weekWeek !== wk) { s.weekWeek = wk; s.weekSeen = {}; }
      if (!s.weekSeen) s.weekSeen = {};
      return s.weekSeen;
    }
    function weekStats() {
      /* v0.119：原来只读当前数据集那一份 weekSeen —— 四巧板玩出来的周星，
       * 切到七巧板再看「我本周多少星」就归零了。云端是按**全部存档**合计的，
       * 两边口径必须一致，否则好友榜 KV 和本周榜兜底都会少一半。 */
      /* 先让当前数据集的账本对齐本周（跨周时 weekWeek 还是上周，不清会读成 0） */
      weekLedger();
      var ks = saveKeys(), wk = weekKeyCN(), i, dk, u, seen, o;
      var sum = 0, uids = {};
      for (i = 0; i < ks.length; i++) {
        o = (ks[i] === SAVE_KEY) ? state.save : readSaveByKey(ks[i]);
        if (!o || !o.weekSeen || o.weekWeek !== wk) continue;
        seen = o.weekSeen;
        for (dk in seen) for (u in seen[dk]) {
          sum += seen[dk][u] | 0;
          uids[ks[i] + '#' + u] = 1;    // 两套题的关卡 uid 可能撞号，去重键要带数据集
        }
      }
      var n = 0;
      for (u in uids) n++;
      return { stars: sum, cleared: n };
    }
    /* 通关后记一笔本周账 + 待上行事件。返回是否真的产生了新事件 */
    function recordWeekWin(lv, stars) {
      if (!lv || !stars) return false;
      var seen = weekLedger(), dk = dayKeyCN();
      var day = seen[dk] || (seen[dk] = {});
      var u = lvUid(lv);
      if (!u) return false;
      if ((day[u] | 0) >= stars) return false;      // 当天这关已经记过更高星
      day[u] = stars;
      var s = state.save;
      if (!s.weekQ) s.weekQ = [];
      s.weekQ.push({ uid: u, rev: (lv.rev | 0) || 1, stars: stars | 0, day: dk });
      if (s.weekQ.length > 40) s.weekQ = s.weekQ.slice(-40);
      return true;
    }

    function friendStats() {
      var st = myStats(), wk = weekStats();
      return { cleared: st.cleared, streak: st.streak, stars: st.stars, weekStars: wk.stars };
    }
    /* 两套题库合计的「我的成绩」（云函数也是按全部存档合计上报的，口径必须一致） */
    function myStats() {
      var ks = saveKeys(), i, stars = 0, cleared = 0, best = 0, o;
      for (i = 0; i < ks.length; i++) {
        /* v0.65：当前数据集那一份必须用内存里的 state.save —— 它比 storage 新
         *（刚通关那一下还没落盘），否则榜上「我的星数」会比刚拼完的关少一颗星。 */
        o = (ks[i] === SAVE_KEY) ? state.save : readSaveByKey(ks[i]);
        if (!o) continue;
        for (var lv in (o.starOf || {})) {
          var v = o.starOf[lv] || 0;
          if (v > 0) { cleared++; stars += v; }
        }
        if ((o.bestStreak || 0) > best) best = o.bestStreak || 0;
      }
      return { stars: stars, cleared: cleared, streak: best };
    }
    function publishFriend() {
      if (!env.friend || !env.friend.publish) return;
      try { env.friend.publish(friendStats()); } catch (e) { /* 静默：不影响游戏 */ }
    }

    var pushTimer = null, pushing = false, pushAgain = false;
    function cloudPush(immediate) {
      if (!cloudOn() || !state.net.ready) return;
      if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; }
      if (immediate) { doCloudPush(); return; }
      pushTimer = setTimeout(doCloudPush, C.CLOUD.pushDebounceMs || 3500);
    }
    function doCloudPush() {
      if (!cloudOn() || !state.net.ready) return;
      /* v0.19：上行即时化以后，「通关 → 马上失败」这种连着的两次即时上行
       * 会撞上上一次还在途。旧写法直接 return 把它吞掉（防抖定时器又已经被清掉），
       * 这一次的变化就永远发不出去 —— 榜上看不到刚变化的值。改成记一笔、回调里补发。 */
      if (pushing) { pushAgain = true; return; }
      pushing = true;
      state.net.syncing = true;
      /* v0.65：记下这次带出去的周星事件对象，成功后按引用把它们从队列里摘掉
       *（在途期间新产生的事件不能一起清 —— 否则刚通关那次的周星就丢了）。 */
      var payload = collectCloud();
      var sent = payload.stats.weekEvents || [];
      CLOUD.save(payload, function (err, res) {
        pushing = false;
        state.net.syncing = false;
        /* 在途期间又被要求即时上行 → 用它补一次（此时 pushing 已复位，不会递归） */
        if (pushAgain) { pushAgain = false; cloudPush(true); }
        if (err) { state.net.err = String((err && err.msg) || err); return; }
        state.net.err = '';
        state.net.ts = Date.now();
        if (res && res.me) state.rankMe = res.me;
        if (res && res.weekResetAt) state.rankMeta.nextResetAt = res.weekResetAt;
        /* v0.123：刚通行完、云函数已经把这个人的周星记下了 —— 如果此刻正开着
         * 本周榜，直接作废缓存重拉一次，玩家不用退出去再点进来才看到自己上榜。
         * v0.142：授权 / 改名上行成功后（rankProfileDirty），全服榜 / 本周榜都重拉，
         * 让「我」这一行立刻换成真实昵称头像 —— 这正是用户反馈的「榜上还是巧手号」。 */
        if (state.overlay === 'rank' && state.rankTab !== 1 &&
            (state.rankTab === 2 || state.rankProfileDirty)) {
          /* v0.142：授权改资料是一次「必须真拉」的新数据。清掉 800ms 在途标记，
           * 否则紧跟着 openRank 的那条在途请求会把这次重拉合流吞掉 —— 表现就是
           * 授权成功后榜单仍停在旧化名，要退出再点才刷新。 */
          if (state.rankProfileDirty) state.rankInflight = null;
          delete state.rankCache[rankCacheKey(state.rankTab)];
          cloudRank(state.rankTab, true);
        }
        if (state.rankProfileDirty) state.rankProfileDirty = false;
        if (sent.length) {
          /* v0.107：按云函数**回执**清理。原来无脑按引用删掉 sent 里全部事件，
           * 云函数只要有一条没写进去（集合权限 / 跨周拒绝），那条就永久丢了 ——
           * 这正是「本周榜一直没数据」的另一半原因。
           * res.weekApplied = 成功入账的事件 uid|rev|day 列表；老云函数没回执时
           * 退回旧行为（按引用删），保证向后兼容。 */
          /* v0.119：清理也要跨数据集（发出去的是并集）。按事件键在**每一份**存档里
           * 摘掉已入账的那几条；只清当前数据集的话，另一套题的队列会一直重发，
           * 云函数虽然幂等不回星，但每次同步都白带 40 条事件上去。 */
          var done = null;
          if (res && res.weekApplied) {
            done = {};
            for (var ai = 0; ai < res.weekApplied.length; ai++) done[res.weekApplied[ai]] = 1;
          }
          var kq = saveKeys(), cleaned = false, ki, ksave, kq0, kkeep, kj, kev, kkey;
          for (ki = 0; ki < kq.length; ki++) {
            ksave = (kq[ki] === SAVE_KEY) ? state.save : readSaveByKey(kq[ki]);
            if (!ksave || !ksave.weekQ || !ksave.weekQ.length) continue;
            kq0 = ksave.weekQ; kkeep = [];
            for (kj = 0; kj < kq0.length; kj++) {
              kev = kq0[kj];
              kkey = kev.uid + '|' + (kev.rev | 0) + '|' + kev.day;
              if (done ? !done[kkey] : sent.indexOf(kev) < 0) kkeep.push(kev);
            }
            if (kkeep.length !== kq0.length) {
              ksave.weekQ = kkeep;
              cleaned = true;
              if (kq[ki] !== SAVE_KEY) writeSaveByKey(kq[ki], ksave);
            }
          }
          if (cleaned) persist();
        }
      });
    }
    function cloudPull() {
      if (!cloudOn()) return;
      CLOUD.load(function (err, remote) {
        state.net.ready = true;
        if (err || !remote || !remote.sets) return;
        var changed = false, k, bestMerged = null, bestTs = -1;
        for (k in remote.sets) {
          var l = readSaveByKey(k), m = mergeSave(l, remote.sets[k]);
          if (!l || (m.updatedAt || 0) > (l.updatedAt || 0) ||
            (m.unlockedMax || 0) > (l.unlockedMax || 0) ||
            starsOfSave(m) > starsOfSave(l)) {
            writeSaveByKey(k, m);
            changed = true;
          }
          /* v0.34：钱包是全局权威源。云端那份较新时，把合并后的余额一并推进钱包，
           * 否则 loadSave() 会拿本地旧钱包把刚从云端合并来的 999 巧币盖成 50。
           * 两套存档都合并时取 updatedAt 最大的那份，避免第二份旧值把钱包拉回去。 */
          if ((m.updatedAt || 0) > bestTs) { bestTs = m.updatedAt || 0; bestMerged = m; }
        }
        if (bestMerged) writeWallet(bestMerged);
        if (changed) {
          state.save = loadSave();          // 当前数据集重新读盘（星星/进度立刻生效）
          initSkin();
          applyAudio();
        }
        /* 合并结果回写一次云端：首次登录时把本地存档"认领"到账号下，
         * 之后两端不一致也会在这一步收敛（幂等，一次调用）。 */
        publishFriend();     // v0.18：好友榜的数据源是微信托管数据，合并完再写一次
        cloudPush(true);
      });
    }
    /* v0.18：拉某个页签的榜。
     * 旧版两个毛病（用户实测「切好友榜再切回主线榜，直接加载失败」就是它俩）：
     *   ① 好友榜也走 state.rankList，把主线榜那份数据覆盖成空列表；
     *   ② 只有 state.rankErr 一个错误位，且失败时把 rankList 置 null ——
     *      切回去的瞬间没有数据可画，只能显示「加载失败」。
     * 现在：按页签各自缓存 + 请求序号丢弃迟到回调，失败时绝不清掉已有缓存。
     * v0.65：缓存键带上周键（本周榜跨周后旧桶自动失效），并把云函数返回的
     * nextResetAt / weekKey 记进 rankMeta（倒计时与「我本周多少星」都靠它）。 */
    /* v0.135：缓存键**按页签固定**（0 / 2），不再把周键拼进去。
     * 旧键 `2:<weekKey>` 有个时间差问题：请求发出时还不知道云端的周键，
     * 算出来是 '2:na'，等回包带回真周键，缓存已经写进了错的那桶 ——
     * 下次算 '2:2026-W50' 找不到它，等于本周榜永远没有缓存可先摆。
     * 现在周键跟着数据一起存（d.weekKey），跨周有效性由 rankCacheOf() 判断。 */
    function rankCacheKey(tab) {
      return String(tab);
    }
    /* 取某页签可用的缓存：本周榜跨周后旧桶不算数。
     * v0.137：**本地周键也是裁判** —— 旧版只比 d.weekKey 与 state.rankMeta.weekKey，
     * 而 rankMeta.weekKey 恰好是从同一份旧缓存里恢复的（见 rankCacheLoad），
     * 两边都写着上周 → 跨周后旧榜照样命中，玩家看到的就是「新的一周旧分没清」。
     * 现在只要缓存周键 != 本机当前周键（或干脆没带周键）就直接作废。 */
    function rankCacheOf(tab) {
      var d = state.rankCache[rankCacheKey(tab)];
      if (!d) return null;
      if (tab === 2) {
        if (!d.weekKey || d.weekKey !== weekKeyCN()) return null;
        if (state.rankMeta.weekKey && d.weekKey !== state.rankMeta.weekKey) return null;
      }
      return d;
    }
    /* ---------------- v0.135 榜单缓存落盘 ----------------
     * 用户 12/13 第六条：「点击排行榜后，三个榜单都要先统一展示已缓存的上一次数据，
     * 再异步拉取云数据库最新数据并刷新；加载过程中保持列表可见，避免云数据库返回慢
     * 时出现长时间空白页面。」
     *
     * 只放内存是不够的 —— 杀进程再进游戏，内存里一份都没有，第一次点开还是空白。
     * 所以每次成功拉到榜单就按页签键落一份盘（本周榜的键自带周键，跨周自动失效），
     * 启动时再读回来。缓存只存渲染要用的四个字段，不把云函数回包整份塞进去。
     *
     * 落盘内容不做「新鲜度」判断：它的全部职责是「让上一屏立刻有东西看」，
     * 真实数据下一次请求就会把它覆盖；本周榜即使跨周也只会闪一下旧名次，
     * 比空白好，且 6 秒看门狗保证最终一定有结果。 */
    var RANK_CACHE_STORE = (C.RANK && C.RANK.cacheKey) || 'tangram_rank_cache_v1';
    function rankCacheTrim(d) {
      if (!d || !d.list) return null;
      var rows = d.list.slice(0, (C.RANK && C.RANK.topN) || 100);
      return {
        list: rows, me: d.me || null,
        nextResetAt: d.nextResetAt || 0, weekKey: d.weekKey || '',
        totalPlayers: d.totalPlayers || 0
      };
    }
    function rankCacheLoad() {
      if (!cloudOn()) return;
      var raw = rawGet(RANK_CACHE_STORE), o = null;
      if (!raw) return;
      try { o = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return; }
      if (!o || typeof o !== 'object') return;
      var nowWeek = weekKeyCN();
      for (var k in o) {
        var d = rankCacheTrim(o[k]);
        if (!d || !d.list.length) continue;
        /* v0.137：跨周的上周榜单**根本不读回内存**。
         * 旧版不但把它摆上屏，还拿它的 weekKey 去初始化 rankMeta.weekKey ——
         * 于是跨周判断的双方都是上周，旧榜永远有效，云函数失败时更会一直留在屏上。
         * 没带周键的老缓存同样不认（无法证明属于哪一周）。 */
        if (k === '2' && (!d.weekKey || d.weekKey !== nowWeek)) continue;
        state.rankCache[k] = d;
        /* 本周榜缓存带着「写它那一周」的周键：恢复周键，跨周判断（rankCacheOf）才有依据。
         * 新数据回来时会用云端周键覆盖它。 */
        if (k === '2' && d.weekKey && !state.rankMeta.weekKey) {
          state.rankMeta.weekKey = d.weekKey;
          state.rankMeta.nextResetAt = d.nextResetAt || 0;
        }
      }
    }
    function rankCacheSave() {
      if (!cloudOn()) return;
      var out = {}, n = 0, k, d;
      for (k in state.rankCache) {
        d = rankCacheTrim(state.rankCache[k]);
        if (!d || !d.list.length) continue;
        out[k] = d;
        if (++n >= 4) break;                 // 三个页签，留一格余量
      }
      try { rawSet(RANK_CACHE_STORE, JSON.stringify(out)); } catch (e) { /* 配额满：下次再说 */ }
    }
    function cloudRank(tab, force) {
      if (!cloudOn()) { state.rankLoading = false; return; }
      /* v0.123：每次点开 / 点页签都必须是一次新请求（用户要求「点开就是最新数据」）。
       * 不做时间窗合流 —— 实测多打一次云函数的代价，远小于「点了没反应」的体感，
       * 而且迟到的响应本来就靠 rankSeq 丢弃。force 只影响好友榜那边要不要跳过
       * 1.5s 频控（子域自己管）。 */
      var now = Date.now(), f = state.rankInflight;
      /* v0.127：**连点同一个页签**（800ms 内）不再打第二条云函数。
       * 旧版每次点击都发一条：云函数冷启动 + 每轮 DB 查询，连点 5 下就是 5 条并发，
       * 排队越排越久，玩家看到的就是「点一下卡半天」；更糟的是个别回调真机上
       * 永远不回来，界面直接停在空白（用户 12/11 反馈）。复用同一条在途请求既
       * 保持「这次点击一定有一次刷新」，又把并发压回 1。 */
      if (f && f.tab === tab && now - f.at < 800) {
        state.rankLoading = true;
        state.rankWaitFrom = f.at;
        if (state.rankTab === tab) state.rankErr = '';
        return;
      }
      state.rankFetchAt = now;
      var seq = ++state.rankSeq, ck = rankCacheKey(tab);
      state.rankLoading = true;
      state.rankWaitFrom = now;
      if (state.rankTab === tab) state.rankErr = '';
      state.rankInflight = { tab: tab, seq: seq, at: now };

      var done = false;
      function settle(err, res) {
        if (done) return;                 // 超时与回调同时到：只认第一条
        done = true;
        if (seq !== state.rankSeq) {
          /* 用户已经切走：结果只补缓存（且只补空白页签，不覆盖更新的那份），
           * 下次切回这个页签就能直接看到，不用再等一次网络。
           * 在途标记不在这里清 —— 那是更新那条请求的事。 */
          if (!err && res && !state.rankCache[ck]) state.rankCache[ck] = res;
          return;
        }
        state.rankInflight = null;
        state.rankLoading = false;
        if (err) {
          /* v0.135：有上次数据就**继续摆着**，只轻提示一句；一份都没有才走失败页。
           * 旧逻辑（v0.124 起）虽然也拿缓存兜底，但只在列表已被清空的场景下生效，
           * 而当时切榜是清空列表的 —— 玩家看到的就是「先空白，失败再补」。
           * 现在列表从切换那一刻就摆着缓存，这里绝不能把它换成失败页。 */
          if (state.rankTab === tab) {
            var cachedErr = rankCacheOf(tab);
            if (cachedErr && cachedErr.list && cachedErr.list.length) {
              state.rankList = cachedErr;
              state.rankListTab = tab;
              state.rankErr = '';              // 有数据就不摆失败页
              toast('更新失败，显示上次数据');
            } else {
              state.rankErr = (err && err.msg) || '网络异常';
              state.rankList = null;
              state.rankListTab = tab;
            }
            state.dirty = true;
          }
          return;
        }
        var data = res || { list: [], me: null };
        state.rankCache[ck] = data;
        /* v0.122：云函数把查询错误（索引缺失 / 字段类型 / 权限）带回来了，
         * 留一份给渲染用 —— 「查询失败」和「真的没人上榜」必须长得不一样。 */
        state.rankNote = data.note || '';
        if (data.nextResetAt) state.rankMeta.nextResetAt = data.nextResetAt;
        if (data.weekKey) state.rankMeta.weekKey = data.weekKey;
        if (data.me && tab === 2) {
          state.rankMeta.weekStars = data.me.v || 0;
          state.rankMeta.weekCleared = data.me.v2 || 0;
          /* v0.122 本周榜自愈：本地账本明明记着星，云端 me.v 却是 0 ——
           * 只有一种解释：通关了但上行走丢（弱网 / 清档后首开 / 云函数换了版本）。
           * 原来这种情况界面只会永远空着，玩家没有任何自救动作。现在补推一次，
           * 2 秒后重拉一次。只补一次（weekHealed），不然后台没修好会一直打转。 */
          if (!(data.me.v | 0) && !state.weekHealed) {
            var wkLocal = 0;
            try { wkLocal = weekStats().stars; } catch (e) { wkLocal = 0; }
            if (wkLocal > 0) {
              state.weekHealed = true;
              cloudPush(true);
              try {
                setTimeout(function () {
                  if (state.rankTab === 2) cloudRank(2);
                  else delete state.rankCache[rankCacheKey(2)];
                }, 2000);
              } catch (e2) { /* 没有 setTimeout 的环境（沙箱）忽略 */ }
            }
          }
        }
        state.dirty = true;          // v0.62：榜单异步到达 → 立刻重画
        if (state.rankTab === tab) { state.rankList = data; state.rankListTab = tab; }
        /* v0.135：成功的这一份落盘，下次冷启动点开排行榜就有东西先摆着 */
        rankCacheSave();
      }

      /* v0.127 看门狗 + v0.137 自动重试：callFunction 既不走 success 也不走 fail 时
       *（弱网 / 云函数冷启动排队 / 并发被限流），旧版会永远 rankLoading=true →
       * 列表区一片空白，6 秒后也只有一次「更新失败」。现在沉默超时先重发一次
       * 只读请求；两次都超时才按失败结算（有缓存画缓存，没缓存摆「重新加载」）。
       * cloud.js 那一层还会对明确的 fail / ok:false 重试一次，两者都是幂等读。 */
      var attempt = 0, fired = false, wd = null;
      function clearWatch() { if (wd) { clearTimeout(wd); wd = null; } }
      function attemptCall() {
        if (done) return;
        attempt++;
        fired = false;
        clearWatch();
        if (state.rankInflight && state.rankInflight.seq === seq) state.rankInflight.at = Date.now();
        CLOUD.rank(tab, function (err, res) {
          if (done || fired) return;
          fired = true;
          clearWatch();
          settle(err, res);
        });
        try {
          wd = setTimeout(function () {
            if (done || fired) return;
            fired = true;
            if (attempt < 2 && seq === state.rankSeq) {
              attemptCall();
            } else {
              settle({ msg: '请求超时，点「重新加载」再试' });
            }
          }, (C.RANK && C.RANK.fetchTimeout) || 6000);
          /* Node 验收环境：定时器不挡住进程退出（小程序里没有 unref，按需判断） */
          if (wd && wd.unref) wd.unref();
        } catch (e3) { /* 沙箱没有 setTimeout：退回旧行为 */ }
      }
      attemptCall();
    }

    /* 切页签：先把缓存摆上去，再后台刷新。好友榜不走云开发（走开放数据域）。
     * v0.65 页签序号变了：0 全服 / 1 好友 / 2 本周（连胜榜已并入本周榜的次排序键）。 */
    /* v0.120：force = 「再点一次已在的页签」= 主动刷新。
     * 好友榜读不到时唯一的出口就是它 —— 主域拿不到子域的错误状态，
     * 只能给一个「总能按」的动作（页签本身就是 188×80 的热区，不用另画按钮）。 */
    function selectRankTab(tab, force) {
      state.rankTab = tab;
      state.rankErr = '';
      state.rankLoading = false;
      state.rankPaintSig = '';      // 换页签 → 内容一定变了，允许重画
      /* v0.119：换页签回到顶部。三榜共用一份 scroll，不归零的话从第 10 名的全国榜
       * 切到只有 3 条的好友榜，会直接落在空白处（夹取后是贴底，但那不是玩家想看的）。 */
      state.rankScroll = 0;
      state.rankScrollMax = 0;
      /* 好友榜不动 rankList（那是云榜的缓存），但要把"当前页签"记下来 ——
       * 迟到的全服榜响应靠 rankListTab 判断该不该改界面。 */
      if (tab === 1) {
        state.rankListTab = 1;
        /* v0.120：好友榜的可滚距离只有子域知道（子域不能回话），主域不再猜一个
         * 假的 max —— 拖动由子域自己夹取，滚动条也画在子域里。 */
        state.rankScrollMax = 0;
        openFriendRankGated(force);
        state.dirty = true;
        return;
      }
      /* v0.135：**先摆上次数据，再异步刷新**（用户 12/13 第六条）。
       * v0.124 曾经反过来：切榜先把列表清空，只画「空白 → 本榜数据」两种状态 ——
       * 当时是为了解决「切榜能看到别的榜的行」。但那批缓存本来就是按页签分桶的
       * *本榜*数据，不存在串榜；代价却是云函数慢一秒就空白一秒，弱网下整页空着。
       *
       * 现在：切换那一刻就把本页签的缓存摆上去（含冷启动从盘里读回来的那份），
       * rankLoading 同步置位，云函数回来再原地换新。失败也不清屏 ——
       * 有缓存就继续显示缓存 + 一句轻提示，一份都没有才落失败页。
       * 串榜仍然不可能：缓存键按页签（本周榜还带周键），下面 cloudRank 的
       * settle 只把结果写进当前页签。 */
      state.rankList = rankCacheOf(tab);
      state.rankListTab = tab;
      state.dirty = true;
      cloudRank(tab, force);
    }

    /* v0.18 好友榜：开放数据域整块画好，主域只负责把 sharedCanvas 贴进卡片。
     * 平台差异（getOpenDataContext / 尺寸）在 env.friend 里，core 不碰 wx.*。 */
    function friendOn() {
      return !!(env.friend && env.friend.available && env.friend.available());
    }
    function openFriendRank(force) {
      if (!friendOn()) return;
      var L = C.RANK.list, V = rankView();
      /* v0.135：**按设备像素开画布，贴回来 1:1**（用户 12/13：好友榜文字 /
       * 头像 / 星图标模糊、失真）。
       * 旧版把 k 取整（ceil）后让子域按整数倍画，主域再在设计坐标系里贴 ——
       * 两种比例（子域 k、屏幕 dpr*scale）往往不等，贴图必然被二次采样。
       * 现在把「屏幕上一个设计 px 到底占几个设备像素」这个**小数**直接交给子域，
       * 并把目标矩形的整数像素宽高一并传过去（pw/ph）。子域按这两个数开画布，
       * 主域读回真实尺寸后按 1:1 贴 —— 尺寸完全一致时零重采样。
       * 若平台把 sharedCanvas 尺寸改了（个别基础库只读），主域按真实尺寸
       * 缩放贴到同一块矩形，几何仍然 1:1，只是清晰度跟着平台给的尺寸走。 */
      var box = friendBlit();
      state.friendT = Date.now();
      /* v0.120：回执字段留着只为兼容（子域根本没有向主域发消息的能力），
       * 界面不再依赖它 —— 名次 / 条数 / 错误原因全部由子域自己画。 */
      state.friendRankInfo = null;
      var fs = friendStats();
      /* v0.121：画布左边留一段出血给前三名奖牌（子域贴图按同样宽度往左让）。 */
      var PAD = (C.RANK.friend && C.RANK.friend.pad) || 0;
      try {
        env.friend.show({
          /* v0.119：画布高度 = 视口高度（不再是写死的 608）。多出来的 45px 原来
           * 一直被「我的名次」卡盖着 —— 那一截行永远是半截的，现在裁剪在视口里。
           * v0.127：card 额外告诉子域「视口下面还有一张卡要你画」（我的名次 + 奖牌） */
          w: L.w, h: V.h, card: friendCardH(), k: box.k, scrollY: 0, pad: PAD,
          /* v0.135：目标矩形的整数设备像素宽高。子域可再按 ss 超采样开更大的画布，
           * 主域仍贴回同一块矩形（见 renderFriendRank 的缩小分支）。 */
          pw: box.dw, ph: box.dh,
          /* 好友榜是一次 canvas→canvas 合成，1:1 也逃不掉纹理过滤；
           * 子域超采样后由主域高质量缩小，文字 / 头像才和另两榜一样实。 */
          ss: (C.RANK.friend && C.RANK.friend.ss) || 1,
          /* v0.120：force = 右上角 ↻，要求子域跳过 1.5s 冷却重拉 */
          reload: !!force,
          /* v0.47：把当前皮肤的一小组配色一起送进开放数据域。
           * 那边是独立 JS 环境，读不到 config，配色只能抄一份写死；
           * 深色皮肤下不传的话，好友榜会在深色卡片里贴一张浅色列表。 */
          pal: {
            text: COL.text, sub: COL.textSub, rowBg: COL.surface,
            /* v0.49：给开放数据域也带上「面—字」配对，避免主域已换深色、
             * 好友榜那边仍用白字压浅米行底。 */
            rowText: COL.textOnSurface || COL.text,
            rowSub: COL.textOnChip || COL.textSub,
            me: COL.surfaceHi, meText: COL.accentText,
            gold: COL.gold, line: COL.line,
            /* v0.119：星数数字的四档色一起送过去，好友榜和全国榜数字同色 */
            ink0: (C.RANK.starInk && C.RANK.starInk[0]) || '#B2731A',
            ink1: (C.RANK.starInk && C.RANK.starInk[1]) || '#6C7B8A',
            ink2: (C.RANK.starInk && C.RANK.starInk[2]) || '#96522A',
            ink3: (C.RANK.starInk && C.RANK.starInk[3]) || '#8C7A63'
          },
          /* v0.65：好友榜也按星数排 —— 把 stars / weekStars 一起带过去。
           * v0.130：带上 openid —— 子域用 idKey 认「我」那一行（好友数据里
           * 偶尔会带着自己），这才是身份去重的硬键；昵称/头像只作兜底。 */
          me: { openid: state.net.openid || '', nick: meNick(), avatar: meAvatarUrl(),
            cleared: fs.cleared, stars: fs.stars, weekStars: fs.weekStars, streak: fs.streak }
        });
      } catch (e) { /* 开放数据域不可用 → 界面走降级文案 */ }
    }
    /* v0.120：关系链是隐私接口，用户没点过同意时子域那边直接失败
     *（errno 104 / 1025 / 1026）。子域没有 requirePrivacyAuthorize，
     * 只能主域在拉起好友榜之前先申请一次 —— 后台开启「隐私授权弹窗」组件后，
     * 这一步会弹官方弹窗，同意完再进好友榜就正常了。
     * 无论如何都放行：真被拒了，子域会把原因画在榜上（比空白好）。 */
    function openFriendRankGated(force) {
      var P = env.privacy;
      if (!P || !P.ensure) { openFriendRank(force); return; }
      try {
        P.ensure(function () { openFriendRank(force); });
      } catch (e) { openFriendRank(force); }
    }
    /* v0.65：开放数据域画完后回传「我在好友里第几」，主域用它填常驻卡
     *（好友榜的列表由离屏画布画，但「我的名次」永远由主域绘制，三页签统一）。
     * v0.120：这条回执通道在官方实现里不存在（子域不能 postMessage 到主域），
     * 函数保留只为了让「万一以后有了通道」不至于报错。 */
    function applyFriendRankInfo(info) {
      if (!info || state.rankTab !== 1) return;
      state.friendRankInfo = info;
      state.rankPaintSig = '';
      state.dirty = true;
    }

    /* 云同步状态一句话。v0.90：设置页那行「云端存档：已同步」已按用户要求删除，
     * 这个函数只剩调试入口（_debug.netText）与将来可能的云端提示在用。 */
    function netText() {
      /* 已登录优先：云端临时抖动时不要显示成"未开启"，那会让玩家以为存档丢了 */
      if (state.net.ready && (state.net.nick || state.me.nick)) {
        return state.net.syncing ? '同步中…' : ('已同步 · ' + meNick());
      }
      if (!cloudOn()) return '未开启（纯本地）';
      if (state.net.err) return '同步失败：' + state.net.err;
      return state.net.ready ? '已登录' : '正在登录…';
    }

    /* ================= v0.5 经济 / 体力 / 倒计时 ================= */
    function todayKey() {
      var d = new Date();
      return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
    }
    function clampN(n, a, b) { return Math.max(a, Math.min(b, n)); }
    function totalStars() {
      var n = 0;
      for (var k in state.save.starOf) n += state.save.starOf[k] || 0;
      return n;
    }

    /* 体力按时间戳恢复：每 energyRecoverSec 秒 +1，封顶 energyMax。
     * 只把「整点数」对应的时间推进 energyTs，余数留到下次，避免吞进度。 */
    function syncEnergy(silent) {
      var E = C.ECON, s = state.save;
      if (!s) return;
      var now = Date.now();
      if ((s.energy || 0) < s.energyMax) {
        var el = (now - (s.energyTs || now)) / 1000;
        var n = Math.floor(el / E.energyRecoverSec);
        if (n > 0) {
          var gained = Math.min(n, s.energyMax - s.energy);
          s.energy += gained;
          s.energyTs = s.energyTs + gained * E.energyRecoverSec * 1000;
          if (s.energy >= s.energyMax) s.energyTs = now;
          persist();
        }
      } else {
        s.energyTs = now;   // 满体力时把恢复起点滚到当前，避免溢出后一次爆补
      }
    }

    function toast(t) { state.toast = { text: t, t: 0 }; }

    function addCoin(n, why) {
      var s = state.save; if (!s) return;
      s.coin = Math.max(0, (s.coin || 0) + n);
      persist();
    }
    /* overflow=true：允许超过上限（看视频 / 在线奖励这类"白给的"）。
     * v0.31：看视频一次 +20，而上限只有 16 —— 若照旧封顶，4 点会被吞掉，
     * 玩家只会看到"我看了 30 秒广告，体力只涨到 16"。与在线奖励同一口径。 */
    function addEnergy(n, why, overflow) {
      var s = state.save; if (!s) return;
      var was = s.energy || 0;
      s.energy = overflow ? (was + n) : Math.min(s.energyMax, was + n);
      if (was >= s.energyMax) s.energyTs = Date.now();
      persist();
      var got = s.energy - was;
    }
    /* 进关扣 energyCostLevel 点体力（v0.7 起为 2）；不足返回 false（由调用方弹「体力不足」） */
    function spendEnergy() {
      var E = C.ECON, s = state.save;
      syncEnergy(true);
      if ((s.energy || 0) < E.energyCostLevel) return false;
      var wasFull = s.energy >= s.energyMax;
      s.energy -= E.energyCostLevel;
      if (wasFull) s.energyTs = Date.now();   // 从满体力掉下来，恢复计时从此刻起
      persist();
      return true;
    }

    /* 每关时限：v0.31 起全关统一 fixedSec（v0.69：4 分钟；v0.93：3 分钟，用户要求）。
     * 旧口径「parTime×parFactor 夹在 [90,240]」退化为 fixedSec=0 时的兜底；
     * parTime 现在只用于星级判定，不再决定时限。 */
    function timeLimitOf(lv) {
      var T = C.TIMER;
      if (T.fixedSec > 0) return T.fixedSec;
      if (lv && typeof lv.timeLimit === 'number' && lv.timeLimit > 0) {
        return clampN(lv.timeLimit, T.minSec, T.maxSec);
      }
      var pt = (lv && lv.parTime) || 60;
      return clampN(Math.round(pt * T.parFactor), T.minSec, T.maxSec);
    }
    function heartsOf(left, limit) {
      if (left <= 0) return 0;
      var r = left / (limit || 1);
      return r > 2 / 3 ? 3 : (r > 1 / 3 ? 2 : 1);
    }

    /* ---- 每日免费体力（分享 / 看广告） ---- */
    function freeEnergyUsedToday() {
      var s = state.save, d = todayKey();
      if (s.freeEnergyDay !== d) { s.freeEnergyDay = d; s.freeEnergyUsed = 0; persist(); }
      return s.freeEnergyUsed || 0;
    }
    function freeEnergyLeft() {
      return Math.max(0, C.ECON.freeEnergyPerDay - freeEnergyUsedToday());
    }
    function grantFreeEnergy(byAd) {
      var E = C.ECON, s = state.save;
      if (freeEnergyLeft() <= 0) { toast('今日次数已用完'); return false; }
      s.freeEnergyUsed = (s.freeEnergyUsed || 0) + 1;
      var n = byAd ? E.freeEnergyShare * E.freeEnergyAdMul : E.freeEnergyShare;
      addEnergy(n, byAd ? '看广告' : '分享获得', !!byAd);
      return true;
    }

    /* ==================== v0.15 每日在线奖励 ====================
     * 旧版（v0.5）：每 3 分钟点一次 +10 巧币，没有页面、没有上限、也没有「今天待了多久」的概念。
     * 新版：按今日累计在线时长解锁 6 档，点主页入口进页面领，每日 0 点清零。
     *
     * 计时口径：
     *   只算前台。state.onlineMark 记「上一次结算的时刻」，update 每帧把差值累进 onlineSec；
     *   切后台时 flush 一次并把 mark 置 0（停表），回前台再置为当前时刻。
     *   这样即使杀掉进程，最多只丢 15 秒（persistSec 落盘间隔）。
     *
     * 落盘：onlineSec 用 writeLocal（只写本地、不走云端上行），每 15 秒一次；
     *       领取 / 切后台 / 关面板才 persist()。避免每帧刷 storage，也避免云端被刷。
     *
     * 日界：与每日任务同一个 todayKey()（本地时区），进入页面/领取/每帧都会先 onlineRoll()，
     *       0 点整在游戏里也会自动清零，不需要重启。 */

    /* 跨天就把今天的时长与已领记录清空；返回是否发生了清零 */
    function onlineRoll() {
      var s = state.save; if (!s) return false;
      var d = todayKey();
      if (s.onlineDay === d) return false;
      s.onlineDay = d;
      s.onlineSec = 0;
      s.onlineGot = {};
      return true;
    }

    /* 把「上次结算到现在」的时间累进 today 的 onlineSec。可在任何地方安全重复调用 */
    function onlineSync() {
      var s = state.save; if (!s) return false;
      var rolled = onlineRoll();
      if (!state.onlineMark) return rolled;
      var now = Date.now();
      var el = (now - state.onlineMark) / 1000;
      state.onlineMark = now;
      /* 单次最多记 5 分钟：时钟被手动改过 / 主线程长卡顿 / 从挂起里"诈尸"时，
       * 不加这个上限会一次性灌进几小时，玩家一进来就能领满 6 档 */
      if (el > 300) el = 300;
      if (el > 0) s.onlineSec = Math.min(C.ONLINE.maxSec, (s.onlineSec || 0) + el);
      return rolled;
    }

    /* 当前今日累计秒数（读之前先结算，保证界面数字与判定一致） */
    function onlineSecNow() {
      onlineSync();
      return Math.max(0, Math.floor(state.save.onlineSec || 0));
    }

    function onlineClock(sec) {
      sec = Math.max(0, Math.floor(sec));
      var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), ss = sec % 60;
      function p2(n) { return (n < 10 ? '0' : '') + n; }
      return h > 0 ? (h + ':' + p2(m) + ':' + p2(ss)) : (p2(m) + ':' + p2(ss));
    }

    /* 六档的实时状态：got=已领、ready=到点可领、left=还差多少秒 */
    function onlineTierList() {
      var sec = onlineSecNow(), got = state.save.onlineGot || {}, out = [];
      var T = C.ONLINE.tiers;
      for (var i = 0; i < T.length; i++) {
        var t = T[i];
        out.push({
          id: t.id, at: t.at, label: t.label,
          energy: t.energy || 0, coin: t.coin || 0, hint: t.hint || 0,
          got: !!got[t.id],
          ready: !got[t.id] && sec >= t.at,
          left: Math.max(0, t.at - sec)
        });
      }
      return out;
    }
    function onlineClaimCount() {
      var arr = onlineTierList(), n = 0;
      for (var i = 0; i < arr.length; i++) if (arr[i].ready) n++;
      return n;
    }

    /* 领一档。体力允许溢出上限 —— 在线奖励被 16 点上限吃掉会让玩家觉得白等一小时 */
    function onlineClaim(id) {
      var arr = onlineTierList(), t = null;
      for (var i = 0; i < arr.length; i++) if (arr[i].id === id) t = arr[i];
      if (!t) return false;
      if (t.got) { toast('这一档已经领过了'); return false; }
      if (!t.ready) { toast('还差 ' + onlineClock(t.left) + ' 才能领'); return false; }
      var s = state.save;
      var got = s.onlineGot || (s.onlineGot = {});
      got[id] = true;
      if (t.coin) s.coin = (s.coin || 0) + t.coin;
      if (t.energy) s.energy = (s.energy || 0) + t.energy;
      if (t.hint) s.hintItems = (s.hintItems || 0) + t.hint;
      persist();
      /* v0.105：用户 12/4「点击领取按钮得到金币，要换成之前看视频得到金币一样的音效」。
       * 原来响的是 sfx_snap —— 那是板件落位的木质"咔"，和"钱进账"完全不是一回事。
       * 看视频拿金币走的是结算页的 ×5（grantWinAdMul），响的就是 sfx_mul（C6→E6→G6→C7
       * 的木琴上行，620ms）。这里复用同一颗，玩家听到的就是熟悉的那一下"变多了"。 */
      env.audio.play('sfx_mul');
      /* v0.106：用户 12/4「点击领取以后，底部的文字提示需要删除掉」。
       * 原来这里会 toast 一条「在线奖励 +30 巧币 …」从屏幕底部弹出来，
       * 挡着下面的按钮、又把已经写在行里的奖励内容重复念一遍。
       * 领到的反馈现在只有两处，都在原地：按钮变成「已领取」、HUD 数字当场加。
       * 注意失败分支（已领过 / 还差多久）的 toast 保留 —— 那是玩家点了没反应时的解释。 */
      return true;
    }

    /* v0.16：付费前先验一次「这一档真的能发」——否则会出现「扣了道具/巧币，
     * 但 pickHintPiece() 返回 null（板已经全放对）→ 提示没发」的吞费。
     * 旧版扣费在 useHint 之前，属于隐性缺陷；取消免费档后道具变稀缺，必须先守住。
     * v0.20：不再有档位上限（每关可反复买），只保留"能不能发"这一层校验。 */
    function canTakeHint() {
      if (state.page !== 'play' || state.win) return false;
      /* v0.21：教学关已经免费在指了 —— 这时候买提示纯属白花钱，直接拦住不扣费
       * v0.66：白纸模式的教学**不指任何一块板**（指了就等于给答案），
       * 所以这条拦截必须放开 —— 查找道具在这里反而是最该被教会用的东西。 */
      if (state.tut && !state.free) { toast('教学关不用买提示，照着屏幕上的指令做就行'); return false; }
      /* v0.20：上一条提示还亮着（那一块还没放上去）就不要再扣一次费 ——
       * 玩家连点两下面板会买到同一个提示，白花一个道具/40 巧币。 */
      if (state.hint) {
        var hst0 = null, lv0 = LEVELS[state.levelIdx];
        for (var c0 = 0; c0 < lv0.solution.length; c0++) {
          if (lv0.solution[c0].id === state.hint.id) hst0 = lv0.solution[c0];
        }
        /* v0.51：这里同样改成「目标槽位有没有被填上」，而不是「那块板有没有落位」。 */
        if (hst0 && !slotCovered(hst0)) {
          return false;
        }
      }
      /* v0.70：白纸模式的「下一步」由 pickFreeHintPiece 选（跳过已查过的板），
       * 不能继续走托盘模式的 pickHintPiece —— 后者每次都指同一块没放上的槽。 */
      if (!(state.free ? pickFreeHintPiece() : pickHintPiece())) return false;
      return true;
    }

    /* v0.16：查找道具 = 提示的唯一"免费"支付方式（不花巧币、不看广告）。
     * 每关不再白送一次，所以这里是玩家最常用的那条路。 */
    function useHintItem() {
      var s = state.save;
      if ((s.hintItems || 0) <= 0) { toast(C.HINT.itemName + '不足'); return; }
      if (!canTakeHint()) return;
      s.hintItems -= 1;
      persist();
      useHint();
    }

    /* 每帧记账（由 update 调用）：累计 + 每 persistSec 落一次本地盘 */
    function onlineTick(dt) {
      var s = state.save; if (!s) return;
      if (!state.onlineMark) { state.onlineMark = Date.now(); return; }
      if (onlineRoll()) { state.onlineSaveT = 0; writeLocal(true); }
      onlineSync();
      state.onlineSaveT += dt;
      if (state.onlineSaveT >= (C.ONLINE.persistSec || 15) * 1000) {
        state.onlineSaveT = 0;
        writeLocal(true);
      }
    }

    /* ---- 皮肤（只覆盖配色，动态改 COL 字段以让闭包引用同步生效） ---- */
    /* v0.38：先留一份「浅色基准」快照。COL 就是 C.COLORS 本体、被反复改写，
     * 所以每次刷新都从基准重建，否则从深色皮肤 / 深色背景切回浅色时，
     * cardEdge / board / targetFill / mask 这些只出现在深色板里的字段会残留深色。 */
    var BASE_COL = {};
    for (var _bk in C.COLORS) BASE_COL[_bk] = C.COLORS[_bk];
      /* v0.28 refreshPalette：皮肤 → 深色打底 → 深色背景特效，顺序固定。
       * v0.67：深色皮肤（夜间护眼）与深色背景特效都已下线，「深色皮肤 / 深色特效」
       * 两个标记恒为 false，后面的 DARK_PAL 铺底与 darkUi 分支都不会走。
       * 机制留着（见 config.js DARK_PAL 的说明），代码路径不变，
       * 将来加回深色模式只需要给皮肤/特效带上 dark:true。
       * v0.68：背景特效删了四套，老存档里存着被删的 key 时必须**就地回落**，
       * 否则面板里一个格子都不高亮、画面上也不再有背景（fx 查不到 → 直接 return）。 */
    function refreshPalette() {
      var k, sk;
      for (k in BASE_COL) COL[k] = BASE_COL[k];
      var key = state.save.skin || 'warm';
      sk = C.SKINS[key];
      /* 老存档里的 sunset / ocean（v0.38 下线）、dusk（v0.67 下线）都静默回落暖木，
       * 否则面板里一个都不高亮、COL 也会停在上一套颜色上。 */
      if (!sk) { key = 'warm'; state.save.skin = key; sk = C.SKINS.warm; }
      state.darkSkin = !!sk.dark;
      if (state.darkSkin && C.DARK_PAL) { for (k in C.DARK_PAL) COL[k] = C.DARK_PAL[k]; }
      for (k in sk) { if (k !== 'name' && k !== 'dark') COL[k] = sk[k]; }
      /* v0.68：被删掉的四套背景（aurora / stars / rain / nebula）如果还留在存档里，
       * 就地回落成默认的「暖木微光」—— 与 readSave 的校验一致，这里是第二道。
       * v0.90：回落目标由几何轻舞改成暖木微光；几何轻舞本身仍可用（现在要花巧币买）。 */
      var fxKey = state.save.bgFx;
      if (!C.BG_FX || !C.BG_FX[fxKey]) { fxKey = 'classic'; state.save.bgFx = fxKey; }
      var fx = C.BG_FX && C.BG_FX[fxKey];
      state.darkFx = !!(fx && fx.dark);
      if (state.darkFx && C.DARK_PAL) {
        for (k in C.DARK_PAL) COL[k] = C.DARK_PAL[k];
      }
      /* v0.49：深色皮肤与「深色背景特效」都会把 COL 换成深色一套，
       * 但很多组件原来只判 state.darkSkin，选了星夜/萤火/星云时仍在画浅色糖按钮、
       * 浅色纸纹和浅色小样。统一成一个「深色 UI」口径，避免只修了排行榜、
       * 其他弹层还残留浅底浅字。 */
      state.darkUi = !!(state.darkSkin || state.darkFx);
      clearGrads();                 // v0.62：配色变了，渐变缓存全部作废
      clearTextW();
    }
    function applySkin(key) {
      var sk = C.SKINS[key];
      if (!sk) return;
      state.save.skin = key;
      refreshPalette();
      saveVisual();          // v0.31：同步到全局键，另一套玩法立即一致
      persist();
      /* v0.89：切换后不再弹 toast —— 用户要求「点了就换，不要底部那行字」。
       * 反馈交给画面本身：整页配色/材质立即变了，比一行提示更直接。 */
    }
    /* ---------------- v0.62 渲染性能分级 ----------------
     * 官方《运行性能》的要求：按设备能力适配（getSystemInfoSync.benchmarkLevel）、
     * 控制计算频率、减少每帧临时对象、及时释放。这里把「画质」收敛成一个 state.quality：
     *   tier 2 高端：全特效、dpr ≤ 2.5
     *   tier 1 中端：阴影 55%、粒子 70%、dpr ≤ 2
     *   tier 0 低端：无阴影、粒子 45%、dpr ≤ 1.75、30fps
     * 数值刻意保守：七巧板是纯矢量玩法，dpr 2 与 3 的肉眼差别很小，
     * 而全屏填充率差 (3/2)² = 2.25 倍 —— 这是 Canvas 2D 最贵的一项开销。 */
    var QUALITY = [
      { shadow: 0, particles: 0.45, fps: 30 },
      { shadow: 0.55, particles: 0.7, fps: 0 },
      { shadow: 1, particles: 1, fps: 0 }
    ];
    state.quality = { tier: 2, shadow: 1, particles: 1, fps: 0 };

    function initQuality() {
      var d = (env.device && env.device()) || {};
      var t = d.tier;
      if (typeof t !== 'number') {
        var bl = d.benchmarkLevel;
        t = (typeof bl === 'number' && bl > 0) ? (bl < 10 ? 0 : bl < 20 ? 1 : 2) : 2;
      }
      t = Math.max(0, Math.min(2, t | 0));
      var q = QUALITY[t];
      state.quality = { tier: t, shadow: q.shadow, particles: q.particles, fps: q.fps };
      if (q.fps && env.setFps) { try { env.setFps(q.fps); } catch (e) {} }
    }
    /* 阴影开关：低端机直接关（shadowBlur 在 Canvas2D 上是 CPU 高斯模糊，最贵的特效） */
    function qShadow(v) { return v * (state.quality ? state.quality.shadow : 1); }
    function qParticles(n) { return Math.max(1, Math.round(n * (state.quality ? state.quality.particles : 1))); }

    /* 渐变对象缓存：CanvasGradient 建一次可反复用（坐标随每次填充的 CTM 变换）。
     * 旧代码 drawButton 每帧给每颗按钮建 1~2 个渐变，一屏十几颗 = 每帧二十多个临时对象。 */
    var GRADS = {}, GRAD_N = 0;
    function grad(key, build) {
      var g = GRADS[key];
      if (!g) {
        if (GRAD_N > 300) { GRADS = {}; GRAD_N = 0; }
        g = GRADS[key] = build();
        GRAD_N++;
      }
      return g;
    }
    function clearGrads() { GRADS = {}; GRAD_N = 0; }

    /* 测宽缓存：key = 当前字体 + 文字。旧代码一屏 HUD / 胶囊 / 昵称每帧要 measureText
     * 十几次，而同一串的结果永远一样 —— 这是纯浪费（iOS 没有 JIT，更明显）。 */
    var TWM = {}, TWM_N = 0;
    function meas(str) {
      var s = String(str === undefined || str === null ? '' : str);
      var k = (ctx.font || '') + '|' + s;
      var v = TWM[k];
      if (v === undefined) {
        if (TWM_N > 400) { TWM = {}; TWM_N = 0; }
        v = TWM[k] = ctx.measureText ? ctx.measureText(s).width : 0;
        TWM_N++;
      }
      return v;
    }
    function clearTextW() { TWM = {}; TWM_N = 0; }

    /* v0.62：官方《垃圾回收》建议「每局开始 / 结束触发一次 wx.triggerGC()」——
     * 小游戏里每个 Canvas/Image 都对应客户端纹理，JS 侧不回收纹理就不释放。
     * 这里只发一次提示，真正调用由平台层决定（网页端没有这个 API）。 */
    function gcHint() { try { if (env.gc) env.gc(); } catch (e) {} }

    /* 内存告警时的软释放：缓存全部丢掉，粒子层下次重建；贴图与存档不动，
     * 否则首页会闪一下白图、进度还可能丢。 */
    function trimMemory() {
      clearGrads();
      clearTextW();
      state.fxParts = null;
      state.dirty = true;
    }

    /* v0.90：v0.62 那份「静态浮层白名单」（rank / skin / buy / energy / online / invite）
     * 已删除 —— 跳帧会让弹窗底下的背景动画停住再跳步，见 frame() 里的说明。
     * state.dirty 保留：输入、异步数据到达时仍会置位（现在只作语义标记，不再决定是否重画）。 */

    function initSkin() {
      /* v0.27：视觉风格三件套随存档恢复。板件样式/背景特效是纯绘制状态，
       * 音效风格需要通知音频层（两端 game.js 实现了 setSfxStyle）。 */
      refreshPalette();
      state.fxParts = null;
      /* v0.77：音效只保留一套木质音（用户要求「统一一种就行」），
       * 老存档里选过的 bell / retro 等不再生效，统一收敛到 wood —— 否则
       * 换过音色的老玩家会听到与全新音效包不一致的合成音。 */
      state.save.sfxStyle = 'wood';
      if (env.audio && env.audio.setSfxStyle) env.audio.setSfxStyle('wood');
    }

    /* ---- v0.27：三类视觉风格的切换 ---- */
    function applyBgFx(key) {
      if (!C.BG_FX || !C.BG_FX[key]) return;
      state.save.bgFx = key;
      state.fxParts = null;          // 换了特效 → 下一帧重新生成粒子
      refreshPalette();              // v0.28：深/浅特效切换时同步换字色 / 卡色
      saveVisual();                  // v0.31：全局生效
      persist();
      /* v0.89：见 applySkin —— 切换类操作一律不弹 toast。 */
    }
    function applyPieceStyle(key) {
      if (!C.PIECE_STYLES || !C.PIECE_STYLES[key]) return;
      state.save.pieceStyle = key;
      saveVisual();                  // v0.31：全局生效
      persist();
      /* v0.89：见 applySkin —— 切换类操作一律不弹 toast。 */
    }
    /* v0.77：对局页底板材质。只影响画在拼图卡纸上的那张「纸」，
     * 不碰判定、几何、热区，所以不需要像换特效那样重建粒子。 */
    function applyBoardBg(key) {
      if (!C.BOARD_BG || !C.BOARD_BG[key]) return;
      state.save.boardBg = key;
      saveVisual();                  // 全局生效：四巧 / 七巧共用一份
      persist();
      env.audio.play('sfx_tap');
      /* v0.89：见 applySkin —— 切换类操作一律不弹 toast。 */
    }
    function applySfxStyle(key) {
      if (!C.SFX_STYLES || !C.SFX_STYLES[key]) return;
      state.save.sfxStyle = key;
      if (env.audio && env.audio.setSfxStyle) env.audio.setSfxStyle(key);
      saveVisual();                  // v0.31：全局生效
      persist();
      env.audio.play('sfx_pick');    // 立即试听，切换手感可感知
      /* v0.89：见 applySkin —— 切换类操作一律不弹 toast。 */
    }

    /* ---- v0.39：付费皮肤 选 / 买 ----
     * 点卡片分两种：
     *   · 没锁（免费或已买过）→ 直接应用，和以前一样；
     *   · 已锁 → 进确认页（state.overlay='buy'），绝不一点就扣巧币。
     * 购买成功后 key 进全局解锁表，之后两边（四巧/七巧）都是已购状态。 */
    function pickSkinItem(kind, key) {
      if (!itemLocked(kind, key)) {
        applySkinKind(kind, key);
        return;
      }
      var m = C[SHOP_MAP[kind]], it = m && m[key];
      if (!it) return;
      env.audio.play('sfx_tap');
      state.buyItem = { kind: kind, key: key, price: it.price || 0, name: it.name, desc: it.desc };
      state.overlay = 'buy';
    }
    /* v0.90：三类皮肤项统一应用入口（底图也走这里，别再各写一支分支） */
    function applySkinKind(kind, key) {
      if (kind === 'bgfx') applyBgFx(key);
      else if (kind === 'boardbg') applyBoardBg(key);
      else applyPieceStyle(key);
    }
    function buySkinItem() {
      var it = state.buyItem, s = state.save;
      if (!it) { state.overlay = 'skin'; return; }
      if ((s.coin || 0) < it.price) { toast('巧币不足，还需 ' + (it.price - (s.coin || 0)) + ' 巧币'); return; }
      s.coin -= it.price;
      persist();                     // 扣币立刻落盘（writeLocal 会同步全局钱包）
      grantItem(it.kind, it.key);
      applySkinKind(it.kind, it.key);
      state.buyItem = null;
      state.overlay = 'skin';
      env.audio.play('sfx_win');
      toast('已解锁：' + it.name);
    }

    /* ---- 模拟广告（个人主体无流量主：adSimMs 进度条后发奖） ---- */
    /* v0.35：本关看视频额度（提示 / 结算 ×N，合计上限 ECON.adPerLevel=3）。
     * 体力面板的看视频**不占额度** —— 那是全局钱包，跟哪一关无关。
     * v0.99：**复活从这张表里摘出去了**。用户要求「三次视频机会用完就巧币也不能复活」，
     * 也就是说复活的额度是独立的三次，不能被"我先用了两次提示"提前吃掉；
     * 反过来，复活也不该占掉提示/翻倍的额度（那是另一件事）。
     * 复活的计数与上限见 reviveLeft() / reviveMax()。 */
    var AD_LV_KINDS = { coin10: 1 };
    function adLvLimit() { return C.ECON.adPerLevel || 3; }
    function adLvLeft() { return Math.max(0, adLvLimit() - (state.adLv || 0)); }
    /* v0.100：提示面板的「免费一次」独立 1 次（用户 12/4：「用完不能再用」）。 */
    function hintAdMax() { return C.ECON.hintAdMax || 1; }
    function hintAdLeft() { return Math.max(0, hintAdMax() - (state.adHint || 0)); }
    /* v0.100：本关还剩几次复活（视频 / 巧币共用 1 次，见 ECON.reviveMax）。 */
    function reviveMax() { return C.ECON.reviveMax || 1; }
    function reviveLeft() { return Math.max(0, reviveMax() - (state.reviveUsed || 0)); }
    /* 激励视频：有真实广告位就走 wx 的激励视频（看完才发奖），
     * 没有（预览端 / 未开流量主 / 广告拉取失败）再退回原来的模拟播放。
     * 注意：真广告「没看完」不发奖，这是流量主结算的前提，不能作弊友好。 */
    function adStart(kind) {
      if (state.adSim || state.adWait) return;
      /* v0.99：复活走自己的额度（3 次），提示 / 翻倍仍走 adPerLevel。
       * 两条闸分开之后，"看两次提示导致不能复活"这种误伤就不存在了。 */
      if (kind === 'revive' && reviveLeft() <= 0) {
        toast('本关复活次数已用完（每关最多 ' + reviveMax() + ' 次）');
        return;
      }
      /* v0.100：提示面板的「免费一次」也只有 1 次 —— 用完按钮就置灰，
       * 这里再拦一道，防止旧热区/连点绕过 UI。 */
      if (kind === 'hint' && hintAdLeft() <= 0) {
        return;
      }
      if (AD_LV_KINDS[kind] && adLvLeft() <= 0) {
        return;
      }
      env.audio.play('sfx_tap');
      if (adAvailable()) {
        state.adWait = kind;
        env.ad.rewarded(kind, function (ok, msg) {
          state.adWait = null;
          if (ok) { adFinishKind(kind); return; }
          /* v0.125：开发者工具里没有真实广告填充（微信只回 1004 或模拟广告），
           * 允许退回旧的模拟播放 —— 否则本地调试时复活 / 提示 / 翻倍 / 体力
           * 四个入口全都点不动，根本没法验收交互。
           * 真机不会走到这里：env.ad.simFallback 在 devtools 之外恒为 false。 */
          if (env.ad && env.ad.simFallback) { state.adSim = { kind: kind, t: 0 }; return; }
          toast(msg || '广告暂时不可用，试试用巧币复活');
        });
        return;
      }
      state.adSim = { kind: kind, t: 0 };
    }
    function adFinish() {
      var kind = state.adSim && state.adSim.kind;
      state.adSim = null;
      adFinishKind(kind);
    }
    function adFinishKind(kind) {
      /* 只在这条"真发奖"的路径上计数：拉不到广告 / 用户中途退出都不扣额度 */
      if (AD_LV_KINDS[kind]) state.adLv = (state.adLv || 0) + 1;
      if (kind === 'hint') state.adHint = (state.adHint || 0) + 1;
      if (kind === 'energy') grantFreeEnergy(true);
      else if (kind === 'revive') doRevive(true);
      else if (kind === 'invite') doInviteShare();
      else if (kind === 'hint') useHint();          // v0.10：看完广告才给下一档提示
      else if (kind === 'coin10') grantWinAdMul();   // v0.23：结算页 ×10（v0.126 起 kind 与后台位同名）
    }

    /* ---------------- v0.9 广告位（v0.33：banner 下线） ----------------
     * 原生 banner 预留区（LAY.AD）已随卡纸放大一并移除，adRect/syncBanner 删除。
     * 激励视频 / 插屏仍走 env.ad.rewarded / env.ad.interstitial，不受影响。 */
    function adAvailable() {
      return !!(env.ad && env.ad.rewarded);
    }
    /* v0.126：面板一露头就预热「这个入口那一条」广告。
     * 四个入口在后台是四个独立位，启动时全拉会四条视频一起下、和首屏抢带宽；
     * 玩家点「看视频」之前通常有 1 秒以上（结算面板要等星级动画），足够 load 完。
     * 老环境（浏览器预览 / 没实现 warm 的适配层）静默跳过。 */
    function warmAd(kind) {
      if (!adAvailable()) return;
      try { if (env.ad.warm) env.ad.warm(kind); } catch (e) {}
    }

    /* ---- 失败 / 复活 ---- */
    function failLevel() {
      if (state.overlay === 'fail') return;
      var s = state.save;
      state.running = false;
      state.ended = true;     // v0.131：时间耗尽 = 这局判死（复活会复位）
      clearResume();          // v0.26：时间耗尽 = 这局结束，不再有"续玩"
      state.overlay = 'fail';
      state.failT = 0;
      state.selId = null;
      warmAd('revive');       // v0.126：失败页一出现就拉「复活」那一条
      /* v0.18：计时归零 = 本局失败，当前连胜当场中断并落盘。
       * 旧版只在「忍痛放弃」里清零：玩家直接在失败页杀掉进程，
       * 下次进来连胜还在 —— 这是连胜榜虚高的第二个来源。
       * 断点前的值只放内存，复活时恢复（面板上「复活可以保持连胜」仍然算数）。
       * v0.19：断点除了连胜数值，还要带上「本段已计关集合」（state.seenBeforeFail），
       * 否则复活后重打刚失败的那关会被当成新关再计一次。 */
      state.streakBeforeFail = s.streak || 0;
      state.seenBeforeFail = (s.streakSeen || []).slice();
      if (state.streakBeforeFail > 0 || state.seenBeforeFail.length) {
        s.streak = 0;
        s.streakSeen = [];
        persist();
        /* v0.19：连胜是榜上的数，失败必须立刻上行（3.5s 防抖会让玩家以为没算），
         * 也不留一次「被杀进程前还没发出去」的空档。 */
        cloudPush(true);
        publishFriend();
      }
      /* v0.48：超时失败不再弹「点击」音 —— 先让关卡曲安静下来，再走一段
       * A 小调下行的失败乐句（sfx_timeup，约 1.55s）。停背景用 halt() 而不是
       * setScene('home')：后者会把主页曲放起来，比关卡曲还吵。bgmScene 不变，
       * 复活 / 放弃时各自走 setLevelScene() / go() 恢复。 */
      if (env.audio.halt) env.audio.halt();
      env.audio.play('sfx_timeup');
      /* v0.49：一次重震动，配合红闪/裂心；不支持震动的环境静默跳过。
       * v0.117：改走 haptic(24, true) —— 玩家在设置里关掉震动时这里也跟着不震。 */
      haptic(24, true);
    }
    function doRevive(byAd) {
      var E = C.ECON, s = state.save;
      /* v0.100：每关只能复活 1 次（视频与巧币共用）。用完之后面板上两枚按钮都置灰，
       * 这里再兜一道 —— 深链 / 连点 / 广告回调晚到都能被拦住，
       * 不会出现"按钮灰着但又被复活了"的画面。
       * v0.23：广告复活不再给巧币（旧版 +90 比付费复活 -100 还划算，
       * 最优策略变成"故意失败看广告"）；付费复活 100 → 80。 */
      if (reviveLeft() <= 0) {
        toast('本关复活次数已用完，重新挑战吧');
        return;
      }
      if (byAd) {
        /* 广告复活只给心，不给巧币 */
      } else {
        if ((s.coin || 0) < E.coinRevive) { toast('巧币不足'); return; }
        s.coin -= E.coinRevive;
      }
      state.reviveUsed++;
      /* v0.18：复活把失败时中断的连胜接回来（这就是「复活可以保持连胜」）
       * v0.19：数值与「本段已计关集合」一起接回来，两处断点同时清掉。
       * 没有断点（本局失败前连胜本来就是 0 / 集合为空）时不要动现有值 ——
       * 否则「无断点的复活」会把连胜抹成 0。 */
      var hadBp = (state.streakBeforeFail > 0) || ((state.seenBeforeFail || []).length > 0);
      if (hadBp) {
        s.streak = state.streakBeforeFail || 0;
        s.streakSeen = (state.seenBeforeFail || []).slice();
      }
      state.streakBeforeFail = 0;
      state.seenBeforeFail = [];
      /* v0.69：复活固定补 2 分钟，不再按「时限 / 三颗心」算（240/3=80 秒不够）。
       * 配置缺失时退回旧口径，老版本存档/脚本仍能跑。 */
      var add = (C.TIMER.reviveSec > 0 ? C.TIMER.reviveSec : state.timeLimit / C.TIMER.hearts);
      state.timeLeft = Math.min(state.timeLimit, state.timeLeft + add);
      state.hearts = heartsOf(state.timeLeft, state.timeLimit);
      persist();
      if (hadBp) { cloudPush(true); publishFriend(); }
      state.overlay = null;
      state.running = true;
      state.ended = false;    // v0.131：复活 = 这一局接着打，续玩快照照常写
      env.audio.play('sfx_snap');
      setLevelScene();
    }
    /* v0.23：结算页「看视频 ×5」—— 只作用于**本次**通关奖励。
     * 不做「本关永久翻倍」，也不做「下一关自动带着」：
     * 每一关想翻倍都得自己点一次，否则一次观看会被记成一个长期倍率，
     * 奖励结构又回到"看一次广告吃一整局"的老问题。
     * r.gain 是本次已经落账的金额（首通 / 升星补差都算），这里补发 (倍率-1) 倍的差额。 */
    function grantWinAdMul() {
      var r = state.result;
      /* v0.40：判定从 r.first 放宽到 r.gain —— 升星补差也能翻倍，
       * 用户的说法是「看视频对获得的巧币数量进行翻 5 倍」，翻的是这次拿到的钱。 */
      if (!r || r.adUsed || !r.gain) { toast('本关没有可翻倍的奖励'); return; }
      var mul = (C.ECON.coinWinAdMul || 5);
      var extra = r.gain * (mul - 1);
      state.save.coin = Math.max(0, (state.save.coin || 0) + extra);
      r.adUsed = true;
      r.extra = extra;
      persist();
      /* v0.99：用户要求「看完视频以后要加一个金币翻倍得到的音效和金币增加的动画」。
       *   音效：sfx_mul —— C6→E6→G6→C7 的木琴上行（620ms），一听就知道"变多了"，
       *         和 sfx_coin（进账那一声）分工不同，不会听起来是同一颗；
       *   动画：mulFx 让奖励数字从「原本的钱」滚到「翻倍后的钱」，同时撒一圈小金币。
       *         不走 resT 那套走字 —— 那是"从 0 数上来"，翻倍要的是"从 N 涨到 10N"。 */
      state.mulFx = { t: 0, from: r.gain, to: r.gain * mul };
      env.audio.play('sfx_mul');
    }
    function giveUp() {
      state.overlay = null;
      state.running = false;
      state.ended = true;     // v0.131：主动放弃 = 这局判死，别再写续玩快照
      clearResume();                           // v0.26：主动放弃 = 这局不要了
      state.save.streak = 0;                   // 放弃 → 连胜清零
      state.save.streakSeen = [];              // v0.19：本段集合同时清空
      state.streakBeforeFail = 0;
      state.seenBeforeFail = [];               // v0.19：两处断点一起清
      persist();
      cloudPush(true);                         // v0.19：榜上的数立即上行
      publishFriend();
      go('levels');
    }

    /* ==================== 邀请有礼（累计制 + 8 档阶梯） ====================
     * v0.41~v0.110 是**本地模拟**：点分享往队列里塞一个时间戳，60 秒后自动算 1 位。
     * v0.111 用户 12/8：「邀请有礼现在做的是假的邀请…需要改成真的」。真口径：
     *   · 分享带 ?iv=<我的邀请码>；码是云端按 openid 派生并落库的 6 位串（不含 openid）
     *   · 好友打开 → 云端建「谁邀请了谁」的关系（一人只能被绑一次、不能自邀）
     *   · 好友通关 ≥ needCleared(4) 关 → 好友端上报，云端**幂等**计入邀请者
     *   · 邀请者打开面板 → 云端拉真实人数，本地只缓存一个展示值
     * 本地不再伪造任何人数：没有云环境时人数恒为 0，面板上写明原因。
     * 云端契约见 cloudfunctions/player/index.js 的 ivcode / ivbind / ivreport / ivstat。 */

    /* 宿主侧邀请能力（小游戏 = 云开发；预览页恒为空 → 整块降级） */
    var INVITE = env.invite || null;
    function inviteOn() { return !!(INVITE && INVITE.stat); }

    /* 人数只认云端；本地存的是「上次拿到的那个数」，断网时照旧显示。 */
    function inviteApplyCount(n, pending) {
      var s = state.save;
      if (!s) return [];
      if (typeof n === 'number' && n > (s.inviteCount || 0)) {
        s.inviteCount = n;
        state.dirty = true;
      }
      return inviteGrant();
    }

    /* 发一档奖励。体力走 addEnergy(…, overflow=true)：
     * 邀请奖励和看视频一样允许溢出上限，否则满体力时给的 20 点会被吞掉。 */
    function grantInviteTier(t) {
      var s = state.save;
      if (!t) return;
      if (t.coin) s.coin = (s.coin || 0) + t.coin;
      if (t.energy) addEnergy(t.energy, null, true);
      if (t.hint) s.hintItems = (s.hintItems || 0) + t.hint;
      if (t.pstyle) grantItem('pstyle', t.pstyle);   // 走全局解锁表，四巧/七巧通用
      if (t.bgfx) grantItem('bgfx', t.bgfx);
    }

    /* 按当前人数把「已达标的未发档位」补齐。返回本次新发的档位数组。 */
    function inviteGrant() {
      var s = state.save, T = (C.INVITE && C.INVITE.tiers) || [], out = [];
      if (!s) return out;
      if (!Array.isArray(s.inviteGot)) s.inviteGot = [];
      for (var i = 0; i < T.length; i++) {
        var t = T[i];
        if ((s.inviteCount || 0) < t.n) break;          // 后面的档位人数只会更高
        if (s.inviteGot.indexOf(t.n) >= 0) continue;
        grantInviteTier(t);
        s.inviteGot.push(t.n);
        out.push(t);
      }
      return out;
    }

    /* 拉云端真实人数（打开面板 / 启动登录后 / 上报成功后各调一次）。
     * 回调统一 cb(err, stat)；没有云端能力时直接 cb(null, null)，不伪造数据。 */
    function inviteSync(cb) {
      cb = cb || function () {};
      if (!inviteOn()) { cb(null, null); return; }
      if (state.inviteBusy) { cb(null, state.inviteStat); return; }
      state.inviteBusy = true;
      INVITE.stat(function (err, r) {
        state.inviteBusy = false;
        if (err) { state.inviteErr = (err && err.msg) || '云端不可用'; cb(err, null); return; }
        state.inviteErr = '';
        var cnt = (r && r.count) | 0, pend = (r && r.pending) | 0;
        state.inviteStat = { count: cnt, pending: pend, at: Date.now() };
        var tiers = inviteApplyCount(cnt, pend);
        if (tiers.length) toast('邀请奖励到账 ' + tiers.length + ' 档');
        persist();
        state.dirty = true;
        cb(null, state.inviteStat);
      });
    }

    /* 好友打开分享链接时由平台层调进来（?iv=<码>）。云端建关系，失败就提示。 */
    function bindInvite(code) {
      /* 归一化到和云端同一口径（去脏字符 + 大写）：链接里被转义/小写化过也能认 */
      code = String(code || '').replace(/[^0-9a-zA-Z]/g, '').toUpperCase().slice(0, 12);
      if (!code) return;
      /* 平台层在启动那一刻就拿到了码，但云登录是异步的 —— 先记下来，
       * 等 CLOUD.init 回调里再调一次（见 init 的登录成功分支）。 */
      state.inviteCodeToBind = code;
      if (!INVITE || !INVITE.bind) return;
      /* 云端登录是异步的：只有「确实要走云」时才等它，否则（浏览器预览 / 测试桩）
       * 直接绑 —— 不然这条链路在没有 CLOUD 的宿主上永远跑不起来。 */
      if (cloudOn() && !state.net.ready) return;
      if (state.inviteBoundCode === code) return;      // 同一条链接重复进入只绑一次
      state.inviteBoundCode = code;
      INVITE.bind(code, function (err, r) {
        if (err) { toast('邀请链接无效：' + ((err && err.msg) || '未知原因')); return; }
        state.inviteBy = (r && r.inviter) || '';
        state.dirty = true;
        maybeReportInvite();
      });
    }

    /* 我是「被邀请的人」：通关到 needCleared 关后上报一次。
     * 幂等由云端保证（invites 文档 _id = 我的 openid，counted 只能 0→1）；
     * 这里只保证同一端不重复打请求，失败会解锁等下次再试。 */
    function maybeReportInvite() {
      var s = state.save;
      if (!s || !INVITE || !INVITE.report) return;
      if (state.inviteReported) return;
      /* 判定用 myStats().cleared —— 和云函数上报的口径一致（两套题库合计），
       * save 里没有 cleared 字段，写 s.cleared 会永远 undefined → 永远不上报。 */
      if (myStats().cleared < (C.INVITE.needCleared || 4)) return;
      state.inviteReported = true;
      INVITE.report(function (err, r) {
        /* 失败 / 「关卡数还没到 4」都不锁 —— 云端的 cleared 是 sync 上来的，
         * 可能比本地晚一拍，下一局再报一次就能计入。 */
        if (err || !r || !r.counted) { state.inviteReported = false; return; }
      });
    }

    /* 主页入口红点：云端人数比「上次看过的人数」多 → 有新档位到账 */
    function inviteHasNews() {
      var s = state.save;
      if (!s) return false;
      return (s.inviteCount || 0) > (s.inviteSeen || 0);
    }
    /* 下一个还没达成的档位（面板上写进度用），已满 8 档返回 null */
    function inviteNextTier() {
      var s = state.save, T = (C.INVITE && C.INVITE.tiers) || [];
      for (var i = 0; i < T.length; i++) if ((s.inviteCount || 0) < T[i].n) return T[i];
      return null;
    }

    /* v0.42：邀请列表滚动 —— 夹在 [0, inviteScrollMax] 之间，越界只会贴边不会弹飞 */
    function setInviteScroll(v) {
      var m = state.inviteScrollMax || 0;
      state.inviteScroll = Math.max(0, Math.min(m, v));
      state.dirty = true;            // v0.62：滑动要立刻跟手（静态浮层在跳帧）
    }
    /* v0.50：关卡网格滚动（同样的夹取规则） */
    function setLvScroll(v) {
      var m = state.lvScrollMax || 0;
      state.lvScroll = Math.max(0, Math.min(m, v));
    }

    /* 分享 = 发出一条带邀请码的链接。当场不发奖、不限次数（冷却只防连点）。 */
    function doInviteShare() {
      var s = state.save, V = C.INVITE, now = Date.now();
      if (!s) return;
      if (state.inviteCd && now < state.inviteCd) return;      // 冷却中，忽略连点
      state.inviteCd = now + (V.shareCdMs || 1200);
      var send = function (code) {
        /* v0.118：分享卡图位接上（改造文档第 3 条）。
         * v0.140：邀请卡改为包内图（imageUrl），仍不传 capture —— 平台层不再
         * 走整屏截图；旧版两处都空时微信才截游戏画面，那正是金币/倒计时露出的根因。
         * 标题也给一句：原来只传 invite，微信就用默认的「一起来拼图」，
         * 和卡面「缺的那块，留给你」是两套语气。 */
        if (env.share) {
          try {
            env.share({
              title: '缺的那块，留给你',
              invite: code || '',
              kind: 'invite',
              /* v0.140：包内图优先。官方规则 imageUrl 与 imageUrlId 同传时
               * imageUrl 生效，后台图位保留作运营覆盖入口（留空不影响）。 */
              imageUrl: (C.SHARE_IMG && C.SHARE_IMG.invite) || '',
              imageUrlId: (C.SHARE && C.SHARE.invite) || ''
            });
          } catch (e) {}
        }
      };
      /* 先拿到「我的码」再分享 —— 没有码的分享链接对方绑不上，等于白发 */
      if (INVITE && INVITE.code) {
        INVITE.code(function (err, r) {
          if (err || !r || !r.code) {
            toast('云服务未连接，邀请码暂时取不到');
            return;
          }
          state.inviteCode = r.code;
          send(r.code);
        });
        return;
      }
      send('');
    }

    /* ---------------- 数据集切换（v0.3 Phase 0）----------------
     * 四巧板 / 七巧板各自独立存档，切换时重算数据集相关闭包变量并重载存档。
     * 不重建 game 实例 → 不会重复 bindInput / 重复启动 rAF 主循环。 */
    function useSet(key) {
      if (!SETS || !SETS[key] || key === state.setKey) return;
      /* v0.36：在线状态是全局的。切玩法前先把这一刻的累计秒数结算并落盘，
       * 否则 loadSave() 会拿 15 秒前那次落盘的旧值把刚待的这段时间抹掉，
       * 玩家会看到「切一次玩法，今日在线倒退」。 */
      if (state.save) { onlineSync(); writeLocal(true); }
      var b = buildSet(key);
      DS = b.ds; LEVELS = b.levels; LOCAL = b.LOCAL; TRAY_BB = b.TRAY_BB;
      SLOT_POS = b.SLOT_POS; CHAP_PER = b.chapPer; CHAP_NAMES = b.chapNames;
      CHAP_TITLES = b.chapTitles; CHAP_LIST = b.chapters;
      COMPLETE_TITLE = b.completeTitle; COMPLETE_SUB = b.completeSub;
      SAVE_KEY = b.saveKey; SNAP_GRID = b.snapGrid;
      state.setKey = key;
      state.save = loadSave();
      /* v0.36：把全局在线状态回写进刚载入的这份存档，两套镜像不分叉
       * （玩家看不到镜像，但云端上行会读它；见 collectCloud） */
      writeLocal(true);
      state.settingsFx = state.save.settings.sfx !== false;
      state.settingsBgm = state.save.settings.bgm !== false;
      state.settingsHaptics = state.save.settings.haptics !== false;   // v0.117 震动开关
      applyAudio();
      state.levelIdx = 0; state.pieces = []; state.selId = null;
      state.drag = null; state.win = null; state.result = null; state.overlay = null;
      /* v0.19：两个数据集各存一份 save，切数据集时内存里的断点必须清干净 ——
       * 否则四巧板失败后切到七巧板再复活，会把另一套数据集的连胜接回来。 */
      state.streakBeforeFail = 0;
      state.seenBeforeFail = [];
      state.flower = null;   // 切数据集时清掉未播完的花瓣
      state.winFx = null;
      state.petalScene = null;
      state.lastTap = null;  // v0.4 A1：切数据集不残留双击配对
      /* v0.65：白纸模式的判定器持有上一套数据集的栅格缓冲（250×250×2 个数字），
       * 切数据集不释放会让两套同时驻留。下一次 setupLevel 会重建，这里只管清。 */
      state.fjudge = null;
      state.fres = null;
      state.diffRects = null;
      state.diffT = 0;
      state.autoT = 0;
      state.lastJudgeAt = 0;
      state.failN = 0;
      state.lastReport = null;
      state.qhint = null;
      state.qpin = null;
      state.qpins = [];
      state.free = false;
      /* v0.72：切玩法不再走「页面切换」。
       * 原来这里无条件 go('home')，而 go() 会把 state.fade 归零 —— 下一帧渲染末尾
       * 那层「铺满全屏的底色 * (1 - fade)」就是不透明的，再用 C.ANIM.pageFade(200ms)
       * 淡出，玩家看到的就是「点一下切换，整个页面白一下」。
       * 已经站在主页时只重画一帧：主页的选中态、星数、「继续/开始」文案都是每帧从
       * state 现读的，不需要重放 fade / pageT，也就不存在白屏。 */
      if (state.page === 'home') {
        state.dirty = true;
      } else {
        go('home');
      }
    }

    /* ---------------- v0.11 BGM 选曲 ----------------
     * 4 首关卡曲按「关卡序号 / 每首关数」取模，四巧板与七巧板各自从第 1 关起算：
     *   1~5 → lv1、6~10 → lv2、11~15 → lv3、16~20 → lv4、21~25 → lv1 …
     * 一关之内永不换曲；换曲只发生在"进入下一关"，结算页沿用本关那首。 */
    function bgmSceneKey() {
      var B = C.BGM || {}, arr = B.scenes || [];
      if (!arr.length) return 'home';
      var per = B.levelsPerTrack || 5;
      return arr[Math.floor(state.levelIdx / per) % arr.length];
    }
    function setLevelScene() {
      if (env.audio && env.audio.setScene) env.audio.setScene(bgmSceneKey());
    }

    /* ---------------- v0.77 启动页 ---------------- */
    function setBoot(p, label) {
      var bt = state.boot;
      if (!bt) return;
      if (typeof p === 'number' && p > bt.p) bt.p = Math.min(1, p);
      if (label) bt.label = label;
      state.dirty = true;
    }
    function bootDone() {
      var bt = state.boot;
      if (!bt || bt.ended) return;
      bt.p = 1;
      bt.ended = true;
      state.dirty = true;
    }
    /* v0.80：点击跳过停留（资源没好就什么也不做）。
     * 只是把「时间闸」和「100% 停留」拨到底，真正的 go('home') 仍由 update() 统一触发 ——
     * 保证「切页」只有一条出口，不会出现两处同时 go 把淡入淡出打乱。
     * v0.117：这里只跳**闸**不跳**加载**（bt.ended 为真才受理）——
     * 资源真没到齐的时候点屏幕不会有任何反应，进度条该怎么走还怎么走。 */
    function bootTap() {
      var bt = state.boot;
      if (!bt || !bt.ended) return false;
      var BA = C.BOOT_ART || {};
      bt.t = Math.max(bt.t, (BA.minMs || 2200) + 1);
      bt.doneT = 1e9;
      state.dirty = true;
      return true;
    }

    /* ---------------- 页面切换 ---------------- */
    function go(page) {
      /* v0.26：离开对局页且这局还没结束 → 先记一份续玩快照。
       * 必须放在 state.page = page 之前，否则读到的已经是新页面。 */
      if (state.page === 'play' && page !== 'play') saveResume();
      state.page = page;
      state.fade = 0;
      state.pageT = 0;
      /* v0.6：主页与关卡列表都放温馨曲（列表页原本会残留上一关的曲子）；
       * 对局放当前关卡曲；通关后由 win() 切到欢庆曲，进下一关再切回来。 */
      if (env.audio && env.audio.setScene) {
        if (page === 'home' || page === 'levels') env.audio.setScene('home');
        else if (page === 'play') env.audio.setScene(bgmSceneKey());
      }
      if (page !== 'play') { state.running = false; }
      /* v0.14：切页就撤掉盖在画布上的原生授权按钮，别让它留在别的页面上
       * v0.90：授权按钮跟着授权浮层走（设置页不再有它） */
      if (state.overlay !== 'auth') hideProfileButton();
      /* v0.6：离开对局页就收掉通关鲜花/结算态，避免下次进来还在飘 */
      if (page !== 'play') { state.win = null; state.flower = null; state.winFx = null; state.petalScene = null; }
      // 进关卡页：优先回到「上次从这一章进的关」，没有记录才跳到当前进度章
      if (page === 'levels') {
        var mem = state.lvMem && state.lvMem[state.setKey];
        if (mem && typeof mem.page === 'number' && mem.page >= 0 && mem.page < chapterCount()) {
          state.lvPage = mem.page;
          state.lvScroll = Math.max(0, mem.scroll || 0);
        } else {
          var um = Math.max(1, Math.min(state.save.unlockedMax || 1, LEVELS.length));
          state.lvPage = chapterOf(um - 1);
          state.lvScroll = 0;
        }
      }
      /* v0.90：进主页就弹微信授权（用户要求从设置页挪出来） */
      if (page === 'home') askAuthOnHome();
    }

    /* ---------------- v0.26 中途续玩 ----------------
     * 旧版有三种"退出即刷新"的漏洞，都会把倒计时变成摆设：
     *   ① 玩到只剩 10 秒，返回列表再进来 → 时间回满，等于用"退出"续命；
     *   ② 同一关每进去一次就扣一次体力，拼不上的人越试越穷；
     *   ③ 拼了一半的板子全回托盘，之前的操作白做。
     * 现在：离开未通关的关卡时留一份快照（剩余时间 / 用时 / 步数 / 复活次数 /
     * 已在板上的块），下次从列表点同一关整份恢复，并且不再扣体力。
     * 只在"真正动过手"时才写（步数 > 0 或有块在板上），所以点错关立刻退出
     * 不会把上一关的快照冲掉。 */
    function isTutLevel(idx) {
      var T = C.TUTORIAL;
      return !!(T && T.on && idx < (T.levels || 1));
    }
    function saveResume() {
      var s = state.save, i = state.levelIdx;
      if (state.page !== 'play') return;
      /* v0.131：真正表示「这局已结束」的是下面三条：已通关、教学关、已判死。
       * running 不再参与 —— 它只说明「时间在走」，广告 onHide 期间为 false，
       * 而那恰恰是最需要保住快照的时刻（用户 12/13 第 5 条：复活后返回再进，
       * 拼了一半的盘面全没了）。 */
      if (state.win || state.tut || state.ended) return;
      if (isTutLevel(i)) return;                        // 教学关每次重来，不留档
      if ((s.starOf[String(i + 1)] || 0) > 0) return;   // 已通关的重玩不需要续
      if (!(state.timeLeft > 0)) return;                // 时间耗尽 = 这局已结束
      var pc = [], k;
      for (k = 0; k < state.pieces.length; k++) {
        var p = state.pieces[k];
        if (p.onBoard) {
          pc.push([p.id, Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10,
            Math.round(p.angle), p.flipped ? 1 : 0]);
        }
      }
      /* 没动过手 → 别冲掉上一关的快照。
       * v0.66：白纸模式下 7 块板一开始就都摊在纸面下方，pc 永远非空 ——
       * 沿用旧判据的话，「点错关立刻退出」也会把上一关的快照冲掉（实测踩到）。
       * 白纸模式改看步数：一步都没走就说明这关根本没开始。 */
      if (state.free ? !state.steps : (!pc.length && !state.steps)) return;
      s.resume = {
        lv: i, tl: state.timeLimit, left: Math.round(state.timeLeft * 100) / 100,
        el: Math.round(state.elapsed || 0), st: state.steps || 0,
        rv: state.reviveUsed || 0, pc: pc, at: Date.now()
      };
      persist();
    }
    function clearResume() {
      if (!state.save.resume) return;
      state.save.resume = null;
      persist();
    }
    /* 能续玩吗：关卡号对上、还没通关、也不是教学关 */
    function takeResume(idx) {
      var r = state.save.resume;
      if (!r || r.lv !== idx) return null;
      if ((state.save.starOf[String(idx + 1)] || 0) > 0) return null;
      if (isTutLevel(idx)) return null;
      return r;
    }
    /* v0.71：主页「继续」要回到上次没拼完的那一关，而不是永远跳最新解锁关。
     * 快照本身就是「上次离开对局时暂存」的那一局，这里只做合法性校验。 */
    function resumeIdx() {
      var r = state.save && state.save.resume;
      if (!r || typeof r.lv !== 'number') return -1;
      if (r.lv < 0 || r.lv >= LEVELS.length) return -1;
      if ((state.save.starOf[String(r.lv + 1)] || 0) > 0) return -1;
      if (isTutLevel(r.lv)) return -1;
      return r.lv;
    }
    /* v0.73：当前选中的拼图是不是「全关都通关过」（不要求满星）。
     * 用来把主页主按钮从「继续 第 N 关」换成「已通关」——
     * 全通了还写「继续 第 36 关」会让人以为还有下一关。 */
    function clearedAll() {
      if (!LEVELS.length) return false;
      var so = (state.save && state.save.starOf) || {};
      for (var i = 0; i < LEVELS.length; i++) {
        if (!((so[String(i + 1)] || 0) > 0)) return false;
      }
      return true;
    }
    /* 某章是否已进入（该章第一关已解锁）。没进入的章在关卡页只显示「待解锁」 */
    function chapterOpen(c) {
      var ci = chapterInfo(c);
      if (!ci || ci.count <= 0) return false;
      return (state.save.unlockedMax || 1) > ci.from;
    }
    /* v0.71：从关卡页点进某一关时，记住当时的章节与滚动位置。
     * 只记「从关卡页进的」这一种 —— 主页继续 / 结算下一关不覆盖它，
     * 否则从主页直接继续一关，会把玩家刚浏览的位置冲成 0。 */
    function rememberLevelView() {
      if (state.page !== 'levels') return;
      if (!state.lvMem) state.lvMem = {};
      state.lvMem[state.setKey] = {
        page: state.lvPage || 0,
        scroll: state.lvScroll || 0
      };
    }

    /* v0.26：所有"进关"入口统一走这里 —— 三件事必须一起判，不能两处各写一份：
     *   ① 有快照 → 续玩（不扣体力、不回满时间）
     *   ② 教学关 → 不扣体力（练习场，本就没有通关奖励，再收体力纯亏）
     *   ③ 已通关 → 不扣体力（v0.23 口径：重复通关无奖励，再收就是罚）
     * 只有"未通关 + 没快照 + 非教学关"才真正扣。 */
    /* v0.92：结算页「下一关」要标出这一下扣多少体力（用户要求 ②）。
     * 扣体力的唯一死扣点在 openLevel → spendEnergy，这里必须跟它逐条对齐：
     *   ① 有续玩快照 → 不扣（takeResume 命中，接着上次的进度继续）
     *   ② 该关已通关（重玩）→ 不扣（v0.23：不给奖励就不收门票）
     *   ③ 教学关 → 不扣
     * 其余才是 energyCostLevel。写错这一处，按钮就会显示 -2 却一分没扣，
     * 比不标数字更糟。takeResume 是纯查询（不消费快照），可以安全预演。 */
    function nextEnergyCost(idx) {
      var n = idx + 1;
      if (n >= LEVELS.length) return 0;
      var s = state.save;
      if (!s) return 0;
      if ((s.starOf[String(n + 1)] || 0) > 0) return 0;
      if (takeResume(n)) return 0;
      if (isTutLevel(n)) return 0;
      return C.ECON.energyCostLevel || 0;
    }

    function openLevel(idx) {
      var s = state.save;
      var r = takeResume(idx);
      rememberLevelView();
      var cleared = (s.starOf[String(idx + 1)] || 0) > 0;
      if (!r && !cleared && !isTutLevel(idx) && !spendEnergy()) {
        state.overlay = 'energy';     // 体力不足 → 免费体力弹窗
        warmAd('energy');             // v0.126：面板里就有「看视频领体力」
        return false;
      }
      setupLevel(idx, r ? { resume: r } : null);
      go('play');
      return true;
    }

    /* ==================== v0.118 分享卡直达关卡 ====================
     * 好友点开「第 N 关」的分享卡，落地就该是这一关 —— 否则卡上那句
     * 「点开就拼这一关」是空话（旧版落回主页，得自己在 36/103 格里翻）。
     *
     * 参数来自平台层解析的启动参数（query: lv=N&s=tangram4|tangram7）。
     * 三条约束写下来，免得以后有人「顺手优化」掉：
     *   ① 两个数据集的 LEVELS 长度不同（36 / 103），lv 必须**先切数据集再夹取**，
     *      否则七巧板的第 90 关在四巧板里会被夹成第 36 关。
     *   ② 启动页还没走完时不能直接 go('play')：启动页的出口是 update() 里那条
     *      唯一的 go('home')，插一脚会两处同时切页，淡入淡出会打架。先记 state.jump。
     *   ③ 不走 openLevel()：那条路要收体力，也不该把「别人的分享卡」当成
     *      我自己的续玩断点（takeResume 读的是我的存档）。拉新入口不设门票。
     */
    function openSharedLevel(setKey, lv) {
      var n = parseInt(lv, 10);
      if (!(n > 0)) return false;
      /* 启动页期间只登记，交棒给 bootLanding() */
      if (state.page === 'boot') { state.jump = { set: setKey || null, lv: n }; return true; }
      return jumpTo(setKey, n);
    }
    function jumpTo(setKey, n) {
      if (setKey && SETS && SETS[setKey] && setKey !== state.setKey) useSet(setKey);
      var idx = Math.min(LEVELS.length, n) - 1;
      if (idx < 0) return false;
      /* 已经在这一关（热启动重复点同一张卡）→ 不重开，别把人家半局掀了 */
      if (state.page === 'play' && state.levelIdx === idx && !state.win && !state.overlay) return true;
      /* 热启动可能是「后台切回来点卡片」，这一刻屏幕上可能压着结算面板 / 复活弹窗，
       * 手里可能还捏着一块板。进新关之前先把手松开、把浮层关掉 —— setupLevel 只清
       * win/result，不清 overlay，留着就会出现「新关的盘面 + 上一关的结算卡」。 */
      state.overlay = null;
      state.drag = null;
      state.selId = null;
      setupLevel(idx, null);
      go('play');
      /* 从卡片来的多半是第一次碰这套题：给一句「这是第几关」，
       * 否则界面上除了关卡名没有别的锚点，玩家会以为自己还在上一局。 */
      toast('好友分享的第 ' + (idx + 1) + ' 关 · ' + (LEVELS[idx].name || ''));
      return true;
    }
    /* 启动页收尾：有待办的直达就先开那一关，没有才回主页 */
    function bootLanding() {
      var jp = state.jump;
      state.jump = null;
      if (jp && jumpTo(jp.set, jp.lv)) return true;
      go('home');
      return false;
    }

    /* ---------------- 关卡初始化 ---------------- */
    function setupLevel(idx, opts) {
      opts = opts || {};
      gcHint();                      // v0.62：上一局的临时对象 / 纹理在这里回收
      state.levelIdx = idx;
      var lv = LEVELS[idx];
      /* v0.66：白纸模式没有托盘 —— 7 块板开场就摊在纸面下半部。
       * 摊放槽位复用托盘那套「散放打包」（SLOT_POS，按质心对齐、保证每块可见 ≥58%），
       * 只是坐标从设计 px 换回世界单位，板件一落纸就是它该在的尺寸（1:1）。
       * 于是「从托盘拖到棋盘」这一步消失了，玩家从第一秒起就在拼。 */
      var FREE = !!(C.FREE && C.FREE.on);
      state.free = FREE;
      state.pieces = DS.pieceOrder.map(function (id, i) {
        var pc = {
          id: id, slot: i,
          x: 0, y: 0, angle: 0, flipped: false,
          onBoard: false,
          dAngle: 0, dFlipped: false,
          rot: null, flip: null,
          pulse: 0, ring: 0, breathe: 0,
          grabT: 0,
          /* v0.50：叠放层次。按「放上棋盘的先后」递增，先放的在下面。
           * 旧版按 DS.pieceOrder 画，于是小三角放上去会被后画的大三角盖住。 */
          z: 0,
          /* v0.50：这块现在是否完整落在剪影里（绘制「已就位」描边用） */
          fit: false
        };
        if (FREE) {
          var sp0 = SLOT_POS[i];
          if (sp0) {
            pc.onBoard = true;
            pc.x = (sp0.x - LAY.BOARD.x) / WS;
            pc.y = (sp0.y - LAY.BOARD.y) / WS;
          }
        }
        return pc;
      });
      state.zSeq = 0;
      /* 摊放时按 pieceOrder 叠，先摆的在下面（与绘制顺序一致） */
      if (FREE) {
        for (var zi = 0; zi < state.pieces.length; zi++) state.pieces[zi].z = ++state.zSeq;
      }
      state.selId = null;
      state.drag = null;
      /* v0.21：重开不清用时/步数 —— 计时没重置，这两个也必须跟着连续，
       * 否则重开一次就等于把"用时"清空，星级又能刷回三星。 */
      if (!opts.keepTimer) { state.elapsed = 0; state.steps = 0; }
      /* v0.10：提示改为「每关独立的三档阶梯」。
       * 不再从存档 hintUsed 恢复：旧版一旦用过提示，该关永久封顶 ★★（重玩也拿不到三星），
       * 玩家反馈"这关废了"。存档字段只留作历史标记，不参与星级计算。 */
      state.hintUsed = false;
      state.hintLv = 0;
      state.hintPaid = 0;
      state.hintTier = LEVELS[idx].hintTier ||
        ((LEVELS[idx].splitLines && LEVELS[idx].splitLines.length) ? 2 : 1);
      state.cov = 0; state.covFrom = 0; state.covTo = 0; state.covT = 1;
      state.msg = ''; state.msgTag = ''; state.msgT = 0;
      state.overlapT = 0; state.overlapPairs = [];
      state.win = null; state.result = null; state.resT = 0; state.starShown = 0;
      state.coinSfxDone = false;
      state.flower = null;   // 重开关卡不残留上一局花瓣
      state.winFx = null;
      state.petalScene = null;
      state.lastTap = null;  // v0.4 A1：重开关卡不残留双击配对
      state.hint = null;
      state.qhint = null;
      state.qpin = null;     // v0.69：换关/重开时收起上一关钉在题目卡上的提示
      state.qpins = [];      // v0.70：连同整组已查板件一起清，不把上一关的进度带过来
      state.judge = new J.Judge();
      /* v0.32：支持内孔（字母 A/P 这类轮廓中间必须挖空）
       * lv.holes 可选，缺省时行为与旧版完全一致。 */
      state.judge.setTarget(lv.outline, lv.holes);
      /* v0.66：白纸模式的判定目标是「全部板件的并集」，不是 lv.outline ——
       * 舞者章的 outline 比 7 块板总面积大 3.4%~7.5%，拿它当目标，
       * 玩家一块不差地摆出标准解也会有 5% 的缺口，永远判不过。 */
      if (FREE) {
        var FJ = new J.FreeJudge();
        /* v0.78：口径可以按关卡分类（chapter）覆盖。
         * config.FREE.profiles[lv.chapter] 里写了的项优先生效，没写的用全局值。 */
        var fp = (C.FREE.profiles && C.FREE.profiles[lv.chapter]) || {};
        var pick = function (k, dft) {
          var v = fp[k];
          if (v == null) v = C.FREE[k];
          return v == null ? dft : v;
        };
        FJ.pass = pick('passDiff', 0.03);
        FJ.near = pick('nearDiff', 0.06);
        /* v0.78：容差带按「世界单位」给（bandU），再按当前数据集的 unitScale 折算格数。
         * 两个数据集的 unitScale 不同（四巧板 130 / 七巧板 96），
         * 直接写死格数会让四巧板的容差被暗中收紧 26%。 */
        var bandU = pick('bandU', null);
        var unit = (DS && DS.unitScale) ? DS.unitScale : 96;
        if (bandU != null) {
          var cells = Math.round(bandU * unit / 4);
          FJ.bandCells = Math.max(1, cells);
        } else {
          FJ.bandCells = pick('bandCells', 2);
        }
        FJ.rawCapDiff = pick('rawCapDiff', 0.25);
        /* v0.108：另一解通路的裸差上限（见 config.FREE.rawAltCap）。 */
        FJ.rawAltCap = pick('rawAltCap', 0.13);
        FJ.homeTol = pick('homeTol', 0.25);
        /* v0.84：另一条通过路径 —— 每块都在剪影里就够了（允许另一种合法拼法）。
         * 详见 judge.js 里 inTol 与 ok 的注释。 */
        FJ.inTol = pick('inTol', 0.06);
        /* v0.89：空洞检查 —— 某个目标位置空着就不算拼好（治「搬到邻块头上也通关」）。
         * 两个阈值缺一不可：相对值管整块搬走，绝对值管大块缺一口。
         * 算法与实测依据见 judge.js 里 holeTol / holeAbsTol 的注释。 */
        FJ.holeTol = pick('holeTol', 0.20);
        FJ.holeAbsTol = pick('holeAbsTol', 0.018);
        /* v0.91：朝向残差 + 粗块差异 —— 治「原地把一块转了角度也判过」。
         * 前者平移不敏感，后者换更粗的半径再量一次「有没有真缺口」。
         * 算法与实测依据见 judge.js 里 shapeTol / chunkR 的注释。 */
        FJ.shapeTol = pick('shapeTol', 0.12);
        FJ.chunkR = pick('chunkR', 5);
        FJ.chunkTol = pick('chunkTol', 0.012);
        FJ.tileTolU = pick('tileTolU', 0.18);
        FJ.tileMinFrac = pick('tileMinFrac', 0.95);
        /* v0.139：altReloc 专属贴边线（被搬去另一解的板吸附不到题库槽位、接缝更大）。
         * 只放宽另一解通路，主通路原地转身仍用 tileMinFrac。见 config.FREE 注释。 */
        FJ.tileMinAltFrac = pick('tileMinAltFrac', 0.75);
        /* v0.116：单块漂移闸门（见 judge.js 里 drift 那段注释）。
         * 与判定侧的平移松弛共用同一个半径 —— 两条路的容错必须是同一个数，
         * 否则「松弛能过的主通路拦」会互相打架。 */
        FJ.driftTol = pick('slotTolU', 0.22);
        FJ.inTolAlt = pick('inTolAlt', 0.18);
        /* v0.101：「另一解」通路的越界门槛改用整幅口径（见 judge.js 里 _outside 的注释）。 */
        FJ.inTolAltAbs = pick('inTolAltAbs', 0.08);
        /* v0.143：翻面互补解专用越界线（两块梯形对调翻面，接缝手放留缝更大）。 */
        FJ.inTolAltAbsMirror = pick('inTolAltAbsMirror', 0.12);
        /* v0.101：网格闸 —— 另一解通路只接受 45° 量化过的角度（见 judge.js 里 _gridDev）。 */
        FJ.gridTolDeg = pick('gridTolDeg', 1.5);
        /* v0.91：「原地转身」闸门 —— 关掉「严丝合缝」通路对原地转的放行。 */
        FJ.inPlaceTol = pick('inPlaceTol', 0.12);
        /* v0.108：原地转身闸门只对「单块朝向不对」生效；整盘镜像属于合法另一解。 */
        FJ.spinBadMax = pick('spinBadMax', 1);
        /* v0.136：另一解「离家距离」门槛 —— 每块朝向都对、只换位置的合法铺法（见 judge.js altReloc）。 */
        FJ.relocMinU = pick('relocMinU', 0.5);
        /* v0.110：整幅旋转不再只是"解释为什么错"，而是判过 —— 45° 步进也试。
         * 关掉就退回「只认 90/180/270 且一律判错」的旧口径（config 里留了开关）。 */
        FJ.spin45 = pick('wholeRot', 1) !== 0;
        /* v0.94：「另一种合法拼法」按板数分开关（见 config.FREE.altMinPieces）。
         * 四巧板（4 块）只认「每块都在自己家、朝向也对」——
         * 用户两次反馈的「换一种拼法也判过」都在那一套里。 */
        FJ.altMinPieces = C.FREE.altMinPieces == null ? 5 : C.FREE.altMinPieces;
        FJ.altTiling = DS.pieceOrder.length >= FJ.altMinPieces;
        /* v0.91：homeTol 的归一化基准改成 1u，同一份手摆误差在哪块板都量出同一个数，
         * 阈值才能收到 0.25（原来 0.35 正好把 0.35u 的真错位放过）。 */
        FJ.unitPx = unit;
        FJ.setPieces(lv.solution.map(function (st) {
          return G.toWorld(LOCAL[st.id], st);
        }));
        /* v0.102：「还在摊放区」改用槽位距离判断 —— 传每块的初始摊放坐标。
         * 旧版判绝对 y>1000，玩家把图案整体往下摆就会被误判成「没挪上来」，
         * 于是只念「加油，只差最后一步啦」、真实差异全被吞（见 judge.setPileSlots）。 */
        FJ.setPileSlots(state.pieces.map(function (p) { return { x: p.x, y: p.y }; }));
        state.fjudge = FJ;
        state.fres = null;
        state.diffRects = null;
        state.diffT = 0;
        state.autoT = 0;
        state.lastJudgeAt = 0;
        state.failN = 0;
        state.lastReport = null;   // v0.66.1：「上次报到的是哪个结论」也是本关状态
        state.homeRun = false;      // v0.93：最后冲刺的免扣时标记，逐关重置
      }
      state.running = true;
      state.ended = false;    // v0.131：新的一局（含续玩 / 重开）不再是判死态
      state.lastSnap = null;
      state.lastEdge = null;
      /* v0.5：每关重置倒计时 / 生命值 / 复活次数
       * v0.21：重开（工具栏那个刷新按钮）**不再重置倒计时**。
       * 旧版 restart 也走这里，等于按一下就把时间充满 —— 玩家发现后
       * 只要在最后 10 秒狂点刷新，就能无限拖时间，"倒计时"形同虚设。
       * 现在只有「换关 / 结算后重玩」才重置；重开保留 timeLeft、生命值、
       * 已用复活次数与 elapsed，相当于「这一局还在继续，只是把板子放回托盘」。 */
      var tl = timeLimitOf(lv);
      if (opts.resume) {
        /* v0.26：续玩 —— 时间、用时、步数、复活次数、已在板上的块全部照搬。
         * 这里绝不能回满：否则"快没时间就返回再进"就是免费续命。 */
        var r0 = opts.resume;
        /* v0.31：时限口径改成 2 分钟后，旧快照里可能是 240 秒 —— 夹到当前时限，
         * 否则「老存档续玩」会白拿 2 分钟。剩余时间同理不能超过时限。 */
        state.timeLimit = Math.min(r0.tl || tl, tl);
        state.timeLeft = Math.max(0, Math.min(r0.left || 0, state.timeLimit));
        state.hearts = heartsOf(state.timeLeft, state.timeLimit);
        state.reviveUsed = r0.rv || 0;
        state.elapsed = Math.max(0, r0.el || 0);
        state.steps = Math.max(0, r0.st || 0);
        if (r0.pc && r0.pc.length) {
          for (var qi = 0; qi < r0.pc.length; qi++) {
            var it = r0.pc[qi];
            for (var pi = 0; pi < state.pieces.length; pi++) {
              var pp = state.pieces[pi];
              if (pp.id !== it[0]) continue;
              pp.onBoard = true;
              pp.x = it[1]; pp.y = it[2];
              pp.angle = it[3]; pp.dAngle = it[3];
              pp.flipped = !!it[4]; pp.dFlipped = !!it[4];
              raisePiece(pp);      // v0.50：续玩恢复叠放层次
              break;
            }
          }
        }
      } else if (opts.keepTimer) {
        state.timeLimit = state.timeLimit || tl;
        state.timeLeft = Math.max(0, state.timeLeft);
        state.hearts = heartsOf(state.timeLeft, state.timeLimit || 1);
      } else {
        state.timeLimit = tl;
        state.timeLeft = tl;
        state.hearts = C.TIMER.hearts;
        state.reviveUsed = 0;
        /* v0.35：新的一关 → 看视频额度重新给满 3 次（keepTimer 的"重开"不清，
         * 那是同一局接着打，额度不该因为点了一下刷新就回满）。
         * v0.100：提示那条的 1 次同理，换关一起重置。 */
        state.adLv = 0;
        state.adHint = 0;
      }
      /* v0.21：每类游戏的第 1 关是教学关 */
      state.tut = makeTutorial(idx, opts);
    }

    /* ---------------- v0.21 新手教学 ----------------
     * 依据参考视频的做法：教学关不在弹窗里念规则，而是
     *   ① 把标准解按彩色淡显铺在轮廓里（玩家有"照着摆"的参照）
     *   ② 卡纸顶部一行指令，说清下一步手上该做什么动作
     *   ③ 倒计时冻结，不拿时间逼新手
     * v0.100 追加第 ④ 条：画布中央摆一张「拼法示意」卡（drawTutStage），
     * 先把成品分块着色画出来，再用白色小手把其中一块拖进去、转正、翻面 ——
     * 因为用户反馈"只有一句话 + 一个飘着的手指，根本不知道在干嘛"。
     * 指令不是写死的脚本，而是每帧按「下一块还差什么」算出来的：
     * 还没上板 → 教拖；上板了角度不对 → 教转；角度对了但要翻面 → 教翻。
     * 这样第 1 关需要哪种手势就教哪种，不会出现"教了翻转但本关不用翻"。 */
    function makeTutorial(idx, opts) {
      var T = C.TUTORIAL;
      if (!T || !T.on) return null;
      /* 验收/截图脚本可以显式关掉教学（env.tutorial === false）：
       * 它们要测的是提示、计时、榜单这些横向系统，第 1 关被教学接管会互相干扰。 */
      if (env.tutorial === false) return null;
      if (idx >= (T.levels || 1)) return null;   // 只有每类第 1 关教
      /* v0.26：第 1 关永远是教学形式，不再看"通没通关"。
       * 用户原话：「不管是否通关都是教学的形式」。第 1 关就是练习场：
       * 指令 + 冻结计时一直都在，通关后想再学一遍直接点进来即可，
       * 不需要任何入口，也不会因为"教过"就消失。
       * （noTut 一并去掉：它当初只为"重开时别再教"，而教学关重开本就该重新教。）
       *
       * v0.66：白纸模式把教学"教什么"换了一套，但机制不变：
       * · 旧教学教的是「把板拖到同色虚影上」「靠近会自动吸住」—— 虚影与吸附
       *   正是这次要删掉的东西，那些指令现在是彻头彻尾的错话，所以逐条重写
       *   （见 tutStep 的 free 分支），而不是关掉教学让新手自己摸索。
       * · 虚影不画了（白纸就是没有参照物），但「题目在左上角」「停手两秒
       *   自动帮你判」这两件事必须在第一关讲清楚，否则新玩法等于没说明。
       * · 冻结计时保留：入门这一关不该拿时间逼人。 */
      return { t: 0, done: false };
    }
    /* 教学关的下一条指令。返回 null 表示"教完了"，教学自动收起。
     * 同一套机制两种口径：白纸模式（free）与旧的照虚影模式。 */
    function tutStep() {
      if (state.free) return freeTutStep();
      var lv = LEVELS[state.levelIdx], i;
      for (i = 0; i < lv.solution.length; i++) {
        var st = lv.solution[i], p = pieceOf(st.id);
        if (!p) continue;
        if (!p.onBoard) {
          return { kind: 'drag', id: st.id, demo: 'drag', stage: 2, total: 3,
            text: '按住亮起来的这块，拖到同色虚影上' };
        }
        if (pieceSolved(p, st)) continue;
        if (!!p.flipped !== !!st.flipped) {
          return { kind: 'flip', id: st.id, demo: 'flip', stage: 3, total: 3,
            text: '要翻面：双击板子，或点下方翻面按钮' };
        }
        if (Math.abs(p.x - st.x) > 1 || Math.abs(p.y - st.y) > 1) {
          return { kind: 'drag', id: st.id, demo: 'drag', stage: 2, total: 3,
            text: '按住板子，拖到同色虚影上' };
        }
        return { kind: 'rot', id: st.id, demo: 'rot', stage: 3, total: 3,
          text: '拖住小圆点，把板子转正' };
      }
      return null;
    }

    /* v0.66 白纸模式的第一关指令。
     * 与旧教学最大的区别：**不点名任何一块板，也不给落点**。白纸模式的乐趣
     * 就在"自己想怎么拼"，指令一旦指到某块板该放哪，这一关就白拆了。
     * 所以这里只讲三件与答案无关的事，讲完就退场：
     *   ① 题目在左上角那张卡上（玩家第一眼容易只看到白纸）
     *   ② 板可以直接拖，两块的角靠近会自动粘住（不用对得很准）
     *   ③ 停手两秒自动判，不用找确认按钮（这是新玩法最反直觉的一条）
     * 讲完的判据是"第一次真正的判定发生过" —— 那一刻玩家已经把整个循环
     * 走过一遍（拼 → 松手 → 看结果），教学没有继续占屏的理由。
     * 注意：NOT_STARTED（板还全摊在下面）不算，那时玩家还没动手。 */
    /* v0.106：三步的固定文案。圆点被点中时按这个念（不再随进度跳）。
     * demo 字段顺带决定顶栏图标：look=眼睛 / hand=小手 / tap=时钟。 */
    var TUT_STEPS = [
      { demo: 'look', text: '① 看中间的拼法，题目在左上角' },
      { demo: 'hand', text: '② 按住板子，拖到纸上' },
      { demo: 'tap', text: '③ 停手两秒自动判' }
    ];

    function freeTutStep() {
      var r = state.fres, T = state.tut;
      /* v0.106：圆点被点过 → 停在玩家选的那一步（再点一次同一颗回自动）。
       * 用户 12/4：「文字下方有三个圆点，应该是让玩家可以自主的切换」。
       * 这一条必须排在最前面，否则进度一变文案就被自动逻辑抢回去了。 */
      if (T && T.sel) {
        var sel = TUT_STEPS[T.sel - 1];
        if (sel) {
          return { kind: sel.demo === 'hand' ? 'drag' : 'tap', demo: sel.demo,
            text: sel.text, stage: T.sel, total: 3, picked: true };
        }
      }
      /* v0.106：**不再 return null**。旧版在这里「一旦报到过一次失败就收教学」，
       * 玩家看到的就是「拼法示意拼着拼着没了」——用户 12/4：
       * 「拼法示意不能消失掉，需要玩家按照拼法示意拼接通关才消失，或者点击跳过教学」。
       * 所以这里改成：始终给一条指令，收场只由通关或「跳过教学」触发。 */
      /* 文案一律压到 10 个字上下：指令条要挤在题目卡右边的空当里
       * （drawTutTip 在 free 模式下把可用宽度收窄到卡片右边），
       * 长句会被压到 18px 还不一定放得下，30px 高的白底药丸也会盖住卡片。 */
      /* v0.100：文案跟着"中央演示卡"改写 —— 卡里已经把拼法、拖、转、翻演了一遍，
       * 顶栏这句话只负责把玩家的视线引到卡上，以及提醒"可以直接上手"。 */
      if (r && (r.code === 'NOT_STARTED' || r.code === 'SPREAD')) {
        return { kind: 'drag', text: TUT_STEPS[0].text, demo: 'look', stage: 1, total: 3 };
      }
      if (state.failN > 0) {
        return { kind: 'tap', text: '③ 红=多出来 蓝=缺的', demo: 'tap', stage: 3, total: 3 };
      }
      /* 摆上几块还没判定时，把第 3 步"不用找按钮"提前讲清 ——
       * 否则一路顺风的玩家永远看不到第 3 步，三步体系就只剩两步。 */
      if (state.steps >= 3) {
        return { kind: 'tap', text: TUT_STEPS[2].text, demo: 'tap', stage: 3, total: 3 };
      }
      if (state.steps >= 1) {
        return { kind: 'drag', text: TUT_STEPS[1].text, demo: 'hand', stage: 2, total: 3 };
      }
      return { kind: 'drag', text: TUT_STEPS[0].text, demo: 'look', stage: 1, total: 3 };
    }

    /* v0.106：点圆点切步骤。再点同一颗 = 回到「按进度自动」。 */
    function tutDotPick(n) {
      if (!state.tut) return;
      state.tut.sel = state.tut.sel === n ? 0 : n;
      env.audio.play('sfx_tap');
      state.dirty = true;
    }
    /* v0.25：跳过只关掉"这一次"，不再落档。
     * 落档会让"点过一次跳过 = 以后永远没有教学"，也正是新玩家看不到教程的主要来源。
     * 只关本次的话：当关继续玩不受影响；退出重进（仍未通关）还会教一次，这不算打扰。 */
    function tutSkip() {
      state.tut = null;
    }

    function piecePoly(p) {
      return G.toWorld(LOCAL[p.id], {
        x: p.x, y: p.y,
        angle: p.dAngle, flipped: p.dFlipped
      });
    }
    function piecePolyDesign(p) {
      return piecePoly(p).map(function (v) { return [w2d(v[0]), h2d(v[1])]; });
    }
    /* 托盘 1:1：s 恒为 1，只做平移，把「质心」对到散放落点。
     * 旧实现 s = min((slot-2*pad)/w, (slot-2*pad)/h)，每块板各自缩放，
     * 于是 A(2.5u²) 和 B(0.5u²) 在托盘里看起来差不多大 —— 这就是「空间误差」。
     * v0.9：对齐点从 bbox 中心改成质心，重叠加叠时点落点也不会点空。 */
    function trayTransform(p) {
      var bb = TRAY_BB[p.id];
      var sp = SLOT_POS[p.slot];
      return {
        cx: sp.x,
        cy: sp.y,
        s: 1,
        lcx: bb.ccx !== undefined ? bb.ccx : bb.cx,
        lcy: bb.ccy !== undefined ? bb.ccy : bb.cy
      };
    }
    function trayPoly(p) {
      var t = trayTransform(p);
      return LOCAL[p.id].map(function (v) {
        return [t.cx + (v[0] * WS - t.lcx) * t.s, t.cy + (v[1] * WS - t.lcy) * t.s];
      });
    }

    function boardPieces() {
      return state.pieces.filter(function (p) { return p.onBoard; });
    }
    /* v0.50：把一块板提到最上层（后放的在上面）。 */
    function raisePiece(p) {
      state.zSeq = (state.zSeq || 0) + 1;
      p.z = state.zSeq;
    }
    /* 棋盘板件按叠放层次从小到大（先画在下）。z 相同的按 DS.pieceOrder 兜底。 */
    function boardByZ() {
      return boardPieces().sort(function (a, b) {
        var za = a.z || 0, zb = b.z || 0;
        if (za !== zb) return za - zb;
        return DS.pieceOrder.indexOf(a.id) - DS.pieceOrder.indexOf(b.id);
      });
    }

    /* ---------------- v0.50：整块落位判定 ----------------
     * 一块板算「放好了」= 它整块都落在剪影里，且没和别的板压在一起。
     * 判断是纯几何的（顶点在轮廓内 / 边不穿轮廓 / 不进内孔 + 凸多边形交叠面积），
     * 不做像素统计，所以「拼得对」永远得 100%，不会再被接缝上的细缝卡住。
     * 只有已上板的板参与比较；拖动中用同一套函数实时给高亮。 */
    /* v0.55：把「放不下」的原因也测出来 —— 玩家要看到的是红/绿两种明确状态，
     * 不能只有「绿 or 没有」。overlap 与 outside 分别对应两种错误动作：
     *   overlap = 压到别的板了（最常见）
     *   outside = 出了剪影（转错角度 / 探出边）
     * 返回值：null = 放得下；'overlap' / 'outside' = 放不下。 */
    function pieceIssue(p, tolOverride) {
      var lv = LEVELS[state.levelIdx];
      var tol = tolOverride > 0 ? tolOverride : (C.JUDGE.fitTol || 3);
      var poly = piecePoly(p);
      var mine = G.area(poly);
      var lim = mine * (C.JUDGE.pairOverlapTol || 0.004);
      var others = boardPieces();
      for (var i = 0; i < others.length; i++) {
        var o = others[i];
        if (o === p) continue;
        if (G.overlapArea(poly, piecePoly(o)) > lim) return 'overlap';
      }
      /* v0.66：白纸模式没有虚影可对，「出界」这个判据不存在（整块板就摊在纸上，
       * 谈不上「在不在轮廓里」）。只保留压叠 —— 那是唯一与位置无关的真错误。 */
      if (!state.free && !G.pieceInside(poly, lv.outline, lv.holes, tol)) return 'outside';
      return null;
    }
    function pieceFit(p, tolOverride) {
      return !pieceIssue(p, tolOverride);
    }

    function judgeNow() {
      var lv = LEVELS[state.levelIdx];
      var list = boardPieces();
      var arr = list.map(function (p) {
        return [piecePoly(p), DS.pieceOrder.indexOf(p.id)];
      });
      var t0 = nowMs();
      var r = state.judge.judge(arr);
      state.judgeMs = nowMs() - t0;
      // 逐对重叠阈值
      var areas = arr.map(function (a) { return G.area(a[0]); });
      var bad = [];
      for (var i = 0; i < r.overlapPairs.length; i++) {
        var k = r.overlapPairs[i].key.split('-');
        var a = +k[0], b = +k[1];
        var ov = r.overlapPairs[i].cells * J.CELL * J.CELL;
        var lim = C.JUDGE.pairTol * Math.min(areas[arr.findIndex(function (x) { return x[1] === a; })],
          areas[arr.findIndex(function (x) { return x[1] === b; })]);
        if (ov > lim) bad.push(r.overlapPairs[i]);
      }
      /* 逐块「是否就位」：既用于通关判定，也用于画「已就位」描边与提示选块 */
      var fits = list.map(function (p) { return pieceFit(p); });
      return { coverage: r.coverage, overflow: r.overflow, overlaps: bad, fits: fits, list: list };
    }

    /* ---------------- 判定与结算 ---------------- */
    function runJudge(isDrop) {
      /* v0.66：白纸模式的判定完全换了口径（整体轮廓对称差，见 autoJudge），
       * 旧的「逐块在剪影内 + 不压叠」在这里没有意义，直接让路。 */
      if (state.free) return;
      var lv = LEVELS[state.levelIdx];
      var r = judgeNow();
      state.overlapPairs = r.overlaps;
      /* v0.50：进度条改成「已就位块数 / 总块数」。
       * 旧版显示栅格覆盖率，45° 接缝上永远差最后一格，于是玩家看到
       * 「图都拼好了却停在 99%」——那正是用户反馈的问题①。
       * 现在只要每块都整块落在剪影里就算就位，七块就位 = 100% = 过关，
       * 进度条和判定用的是同一把尺子，不会再自相矛盾。 */
      var fitN = 0;
      for (var fq = 0; fq < r.fits.length; fq++) if (r.fits[fq]) fitN++;
      state.fitN = fitN;
      var progTo = DS.pieceOrder.length ? fitN / DS.pieceOrder.length : 0;
      state.covFrom = state.cov;
      state.covTo = progTo;
      state.covT = 0;
      /* 把「已就位」写回板件（绘制用）。拖动中的那块不写，它由 onMove 实时给。 */
      var dragId = state.drag ? state.drag.id : null;
      for (var fi = 0; fi < r.list.length; fi++) {
        if (r.list[fi].id === dragId) continue;
        r.list[fi].fit = !!r.fits[fi];
        /* v0.55：逐块记录「为什么没就位」，绘制时据此给红框 */
        r.list[fi].issue = r.fits[fi] ? null : pieceIssue(r.list[fi]);
      }
      if (r.overlaps.length) {
        state.overlapT = 400;
        flashMsg('有两块压在一起了');
        /* v0.29.2：用户要求补「拼接失败」音效。只在真实重叠时响，
         * 不绑「没吸附上」——那可能只是靠近一点点的正常微调，会太吵。 */
        env.audio.play('sfx_fail');
        return;
      }
      /* v0.54 通关口径：只看「七块都整块落在剪影里、且互不压叠」，不再看像素覆盖率。
       *
       * 为什么去掉覆盖率兜底：七块板面积和恒等于 16u²，剪影面积也是 16u²，
       * 所以「七块都在剪影里 + 两两不重叠」在数学上**只能**是严丝合缝的那一种拼法
       * —— 覆盖率在这里是冗余指标，而且它是栅格统计量，45° 接缝上永远差最后一格
       * （用户两张截图都卡在 98~99%，正是这个原因）。去掉它之后，
       * 「拼对了」= 100%，不可能出现「摆好了却不给过」。
       * 进度条也改成「已拼 N/7」，和判定同一把尺子。 */
      var allPlaced = boardPieces().length === DS.pieceOrder.length;
      var allFit = r.fits.length === DS.pieceOrder.length && r.fits.every(function (x) { return x; });
      if (allPlaced && allFit) {
        win();
        return;
      }
    }

    /* ================= v0.66 白纸模式：停手自动判定 =================
     * 没有「确认拼图」按钮。理由：
     *   ① 按钮亮不亮本身就是提示（"够了，别再动了"）；
     *   ② 按不动的时候玩家会去猜"是不是还有板没放"，而不是"是不是拼错了"；
     *   ③ 每按一次就送一张差异图 = 免费提示机。
     * 改为松手 600ms 后自己判，通过直接结算，不通过才弹差异图 + 理由。 */
    function scheduleAutoJudge() {
      /* v0.131：同上 —— 排期只看「在不在对局里」，不看计时是否在走。 */
      if (!state.free || state.win || state.page !== 'play') return;
      state.autoT = C.FREE.autoDelay;
    }

    /* v0.74：**旋转/翻转结束也要重新吸附 + 重新判定**。
     * 用户反馈「明明拼好了却不判通关」，探针查出来的场景是：
     *   最后一步不是拖动，而是按 ↺ / ↻ / 翻转 按钮（或双击翻转）。
     * 这三条路径以前只改角度、连 snapPiece 都不调，于是
     *   ① 板子停在离正确位置差半格的地方（按钮旋转不会吸到邻板上）；
     *   ② 没有任何地方排期判定 —— 上一次判定还是「不对」，之后永远不再判。
     * 表现就是玩家看着图案已经对了，游戏一声不吭。
     * 现在统一在这里收口：动画结束（角度/翻面真正落定）→ 吸附 → 排期判定。 */
    function afterTransform(p) {
      if (!state.free || state.win || state.page !== 'play' || !p || !p.onBoard) return;
      state.lastSnap = null;
      var sn = snapPiece(p, false);
      if (sn) {
        p.pulse = 1; p.ring = 1;
        env.audio.play('sfx_snap');
        haptic(C.SNAP.vibrateMs);
      }
      scheduleAutoJudge();
    }

    /* 失败理由：一句话说清「下一步该干什么」，不笼统说「不对」 */
    function failText(r) {
      var order = DS.pieceOrder;
      switch (r.code) {
        /* 用户点名删掉这两句：板还在摊放区本来就没什么可判的，静默即可 */
        case 'NOT_STARTED':
        case 'SPREAD':
          return '';
        case 'OVERLAP':
          return '有两块叠在一起了';
        case 'ROTATED':
          return r.rot === 180 ? '整幅上下颠倒了' : '整幅转了 ' + r.rot + '°，转回来试试';
        case 'MIRRORED':
          return '这幅图是反的，板要翻个面';
        case 'MIRRORED_ROT':
          return '方向不对，又转了又反了';
        case 'PIECE_OUT':
          var wid = order[r.worstPiece] || '';
          var nm = (DS.pieces[wid] && DS.pieces[wid].name) || '有一块';
          return nm + ' 放错位置了';
        /* v0.78：有块板离它该在的地方很远（不在原位，还压着别的板）。
         * 不能说「很接近了」—— 玩家会以为只要动动边界，实际上是整块搬错。
         * v0.97：句子砍掉后半截「，搬到它该在的位置」。用户 12/3 指着提示条说
         * 「把最后一句…这句话去掉，只保留『XXXX 不在这里』」——
         * 前半句已经说清了是哪一块、错在哪，后半句是句正确的废话，
         * 而且它把提示条撑得比题目卡右侧那条净空还宽（实测 472 > 466），
         * 逼得 toast 只能右对齐贴纸边。砍掉后短了一截，居中放得下。 */
        case 'PIECE_FAR':
          var fid = order[r.homeWorst] || '';
          var fnm = (DS.pieces[fid] && DS.pieces[fid].name) || '有一块';
          return fnm + ' 不在这里';
        /* v0.133：这块板是「反的」—— 翻过面了。不能沿用「方向不对，转一下」：
         * 手性件转多少度都回不来，玩家会一直转。 */
        case 'PIECE_MIRROR':
          var mid = order[r.mirrorPiece] || '';
          var mnm = (DS.pieces[mid] && DS.pieces[mid].name) || '有一块';
          return mnm + ' 翻面了，翻回来';
        /* v0.91：位置没问题，是朝向不对 —— 原地把这块转了个角度。
         * 不能沿用「放错位置了」，玩家会去搬它，其实只要转一下。 */
        case 'PIECE_SPIN':
          var sid = order[r.shapeWorst] || '';
          var snm = (DS.pieces[sid] && DS.pieces[sid].name) || '有一块';
          return snm + ' 的方向不对，转一下试试';
        /* v0.89：有个位置空着 —— 有块被搬到别的地方了（往往正压在邻块身上）。
         * 不能说「叠在一起了」，那样玩家只会把两块拨开，空着那个坑还空着。 */
        case 'PIECE_HOLE':
          var hid = order[r.worstPiece] || '';
          var hnm = (DS.pieces[hid] && DS.pieces[hid].name) || '';
          return hnm ? (hnm + ' 的位置还空着，搬回去') : '有一块的位置空着，搬回去';
        case 'NEAR':
          return '已经很接近了，再挪一点点';
        case 'EXTRA':
          return '有 ' + Math.round(r.extra * 100) + '% 拼到图案外面了';
        case 'MISS':
          return '还有 ' + Math.round(r.miss * 100) + '% 没盖住';
        default:
          return '还不太对，再看看题目';
      }
    }

    /* 差异掩码 → 屏幕矩形。行内把同值的连续格合成一条，62500 格通常只剩几百条 */
    function buildDiffRects(mask, shift) {
      var out = [], N = J.CELLS, CELL = 1000 / N;
      var sx = shift ? shift[0] : 0, sy = shift ? shift[1] : 0;
      for (var y = 0; y < N; y++) {
        var x = 0;
        while (x < N) {
          var v = mask[y * N + x];
          if (!v) { x++; continue; }
          var x0 = x;
          while (x < N && mask[y * N + x] === v) x++;
          out.push({
            k: v,
            x: w2d(x0 * CELL + sx), y: h2d(y * CELL + sy),
            w: (x - x0) * CELL * WS, h: CELL * WS
          });
        }
      }
      return out;
    }

    function autoJudge(force) {
      /* v0.131：判定的守卫从「running / 任意浮层」收到「真的不该判的两件事」。
       * 旧条件 `!state.running || state.overlay` 让两个真实场景彻底静默：
       *   · 广告回来 running 没恢复（见 init 里 onShow 的注释）→ 拼对了也不判；
       *   · 玩家从提示浮层里回到盘面那一下（overlay 刚清、排期已过期）→ 不补判。
       * 结算/失败两个浮层仍然要挡：那时盘面已经封盘，再判一次只会覆盖已有结果。 */
      if (!state.free || state.win || state.page !== 'play') return;
      if (state.overlay === 'result' || state.overlay === 'fail') return;
      /* v0.66.1：**拖拽中绝不判**。旧版只在"松手"时排期，却没拦住"排期还没到就又按下去了"
       * 这种情形 —— 玩家拖住一块慢慢挪，600ms 一到就在拖动中途判了一次：
       * 差异图按"拖到一半"的位置画，文字也冒出来，看起来就像每动一下都有东西弹。
       * 这里直接丢弃这次排期（松手时 scheduleAutoJudge 会重排）。 */
      if (state.drag) { state.autoT = 0; return; }
      /* v0.94：**旋转/翻面动画没停就绝不判**。
       * 判的是 piecePoly(p)，读的是 p.dAngle（显示角度）；p.rot 在跑的时候
       * 它只是一个中间值 —— 比如从 0° 转到 45° 走到 1/3 处就是 15°。
       * 拿这一帧结案，判定可能放过「歪 15°」的姿态，而 win 之后输入已经锁死
       * （onDown 见 state.win 直接 return），动画继续走到终点，画面就停在
       * 一块明显歪着的板上、结算却说拼好了 —— 玩家看到的正是这个。
       * 排到动画结束之后再判（afterTransform 本来就会重排一次）。 */
      for (var ai = 0; ai < state.pieces.length; ai++) {
        var ap = state.pieces[ai];
        if (ap.rot || ap.flip) { state.autoT = (C.ANIM.rotate || 180); return; }
      }
      var now = nowMs();
      /* 冷却：两次判定之间至少隔 cooldown，否则「微调一下 → 判一次 → 看差异图」
       * 就变成可以反复榨取的免费提示。force = 验收脚本用，跳过冷却。 */
      var gap = C.FREE.cooldown || 0;
      if (!force && state.lastJudgeAt && now - state.lastJudgeAt < gap) {
        state.autoT = gap - (now - state.lastJudgeAt);
        return;
      }
      var fj = state.fjudge;
      if (!fj) return;
      var polys = state.pieces.map(function (p) { return piecePoly(p); });
      /* v0.104：走 judgeFlex —— 原样判不过时，先按「平移松弛」再判一次
       *（每块允许整体平移 ≤ slotTolU 去找一个同形同朝向的槽位，见 judge.js）。
       * 取消吸附之后手摆误差全靠这一步兜，判定阈值本身一个没放宽。 */
      var r = fj.judgeFlex
        ? fj.judgeFlex(polys, { relaxR: (C.FREE.slotTolU == null ? 0.55 : C.FREE.slotTolU) * unitPx() })
        : fj.judge(polys);
      state.fres = r;
      if (r.ok) { state.lastJudgeAt = now; win(); return; }
      /* v0.66.1：**还有板摊在下面 = 这一局根本还没成形**，什么都不给。
       * 旧版把 NOT_STARTED / SPREAD 当成一次失败去报到，于是玩家一块一块往上搬的
       * 过程中，每松一次手就弹一句「还有 N 块没动」+ 一张差异图 ——
       * 用户实测截图的原话是「每次挪动板件都会出现文字提醒和图形阴影」。
       * 这不是反馈而是噪声：板还在下沿摊着，本来就没什么可判的。
       * 现在这两类彻底静默：不弹文字、不画差异图、不扣时间，也不占冷却
       * （lastJudgeAt 不动，否则玩家刚把最后一块搬上来会被上一轮的冷却挡掉）。 */
      if (r.stillPile && r.stillPile.length) {
        state.diffT = 0;
        state.diffRects = null;
        /* v0.108：**「只差最后一步」整条提示取消**。
         * 用户 12/4 第 2 关截图：四块板散在纸面上，一块都没拼进去，
         * 却因为 stillPile 恰好剩 1 块、或整幅差异被容差带吃掉，
         * 顶部念「加油，只差最后一步啦」。这个判断只要错一次就比不说更糟，
         * 而它又不是通关必需的信息 —— 直接不报。
         * 板还在摊放区时保持静默（不画差异图、不扣时），与 v0.66 一致。 */
        if (isLastStep(r)) state.homeRun = true;
        return;
      }
      state.lastJudgeAt = now;
      /* v0.66.1：失败反馈只报「有进展」的那一次。
       * 判据 = 换了结论，或差异至少收窄 4 个百分点。
       * 玩家摆错之后一拖一放，如果每次都被告知同一句"还是错的"，那不是反馈，
       * 是每 2 秒念一句 —— 同结论、无进展的重复判定直接静默。 */
      var prevRep = state.lastReport;
      var worthTelling = !prevRep || prevRep.code !== r.code || r.diff < prevRep.diff - 0.04;
      state.lastReport = { code: r.code, diff: r.diff };
      if (!worthTelling) {
        state.diffT = 0;
        state.diffRects = null;
        return;
      }
      state.failN = (state.failN || 0) + 1;
      /* v0.97：差异图默认不画（FREE.diffOverlay = false，见 config 注释）。
       * 关掉时连 mask 都不算 —— diffMask() 要逐格比对 62500 格，白算一遍没必要。 */
      if (C.FREE.diffOverlay === false) {
        state.diffRects = null;
        state.diffT = 0;
      } else {
        state.diffRects = buildDiffRects(fj.diffMask(), r.shift);
        state.diffT = C.FREE.diffHold;
      }
      /* 扣时只扣「真的拼错」（位置错 / 压叠 / 方向错 / 有多有少）。
       * 「还没拼完」「已经很接近」不扣 —— 否则玩家慢慢拼会被一路扣到失败，
       * 那不是难度，是逼人乱按。 */
      var hard = r.code === 'PIECE_OUT' || r.code === 'PIECE_FAR' || r.code === 'PIECE_HOLE' ||
        r.code === 'PIECE_SPIN' || r.code === 'PIECE_MIRROR' ||
        r.code === 'OVERLAP' ||
        r.code === 'ROTATED' || r.code === 'MIRRORED' || r.code === 'MIRRORED_ROT' ||
        r.code === 'EXTRA' || r.code === 'MISS' || r.code === 'MISMATCH';
      /* v0.95：**拼错一律不扣时**。用户原话是「我就是要程序在玩家拼错的情况下
       * 都不用减 3 秒」—— 要的是行为，不是文案：所以惩罚在配置层就归零
       * （FREE.failPenaltySec = 0），这里不再有 homeRun 那个例外条件。
       * 保留 `hard` 这道判断：它是「这一下算不算真拼错」的口径（位置错 / 压叠 /
       * 方向错 / 有多有少），配置哪天改回非 0，分级扣时立刻恢复，不用再改代码。 */
      if (isLastStep(r)) state.homeRun = true;
      var pen = hard ? (C.FREE.failPenaltySec || 0) : 0;
      if (pen > 0) {
        state.timeLeft = Math.max(0, state.timeLeft - pen);
        state.hearts = heartsOf(state.timeLeft, state.timeLimit || 1);
      }
      /* v0.108：「只差最后一步」不再覆盖真实失败原因。玩家拼错时看到的是
       * 具体哪块不对/还差多少，而不是一句可能与画面不符的鼓励。 */
      var failWord = failText(r);
      if (failWord) flashMsg(failWord + (pen > 0 ? '  -' + pen + 's' : ''));
      else { state.msg = ''; state.msgT = 0; }
      env.audio.play('sfx_fail');
      if (state.timeLeft <= 0) failLevel();
    }

    /* v0.108：只保留「本关进过最后一步」的历史标记，不再驱动任何文案。
     * 用户 12/4 反馈：板还没拼好就念「只差最后一步」比不念更糟。
     * 判据保留，是因为存档/统计还可能读它；提示本身已整条取消。 */
    function isLastStep(r) {
      if (!r || r.ok) return false;
      if (r.stillPile && r.stillPile.length === 1) return true;
      if (r.stillPile && r.stillPile.length) return false;
      return r.diff <= (C.FREE.lastStepDiff || 0.10);
    }

    function flashMsg(t, tag) { state.msg = t; state.msgTag = tag || ''; state.msgT = 1500; }

    function win() {
      var lv = LEVELS[state.levelIdx];
      state.running = false;
      clearResume();          // v0.26：通关后这关的续玩快照作废
      /* v0.131：判定一旦通过，压在盘面上的提示浮层必须让路。
       * 结算卡只在 `!state.overlay` 时才进场（见 update 里 win.t 那段），
       * 若这一局刚好是「开着提示面板时排期到点判过」，旧代码就会卡在
       * 「已经赢了但结算面板永远不出来」—— 用户看到的就是「拼好了没反应」。
       * qhint / hint 之外不会有别的浮层能在对局中存活，这里一并清干净。 */
      state.overlay = null;
      state.qhint = null;
      state.hint = null;
      state.win = { t: 0 };
      /* 「Yes!」人声只触发一次（时序见 C.WIN_CHECK.yesAt）。
       * 标志放在 win() 里复位而不是 render 里 —— render 会被跳帧/重绘多次调用，
       * 靠「这一帧是不是第一次越过阈值」去判断在掉帧时会漏播。
       * v0.98：红勾的视觉已关，这个闸门留着保证人声仍然只响一次。 */
      state.winYesDone = false;
      /* v0.99：新的一局结算，翻倍动画与"已翻倍"标记一起清 —— 否则上一局撒出去的金币
       * 会以 t 已经很大的样子直接画在新结算页上（一帧闪一堆静止的币）。 */
      state.mulFx = null;
      /* v0.21：通关即结束教学 —— 否则虚影和指令会透过结算面板继续飘 */
      if (state.tut) state.tut = null;
      state.flower = { t: 0 };   // v0.3.4 A4a：鲜花与音乐共用这一时刻起算
      /* v0.55：通关特效（光爆 + 双扩散环 + 彩带雨）。在 render 的最上层绘制，
       * 会从结算面板之上飞过 —— 参考视频里就是这种「彩带盖住 UI」的冲击力。 */
      state.winFx = makeWinFx(lv);
      state.petalScene = makePetalScene(lv);
      env.audio.play('sfx_win');
      /* 星级沿用策划 5.7 原规则（三星=时限+步数；二星=时限内），v0.60 把三星
       * 的时限从 parTime 收到 parTime×0.8（见下方 t3）。
       * v0.3 A3 变更点：用提示（hint_used）从「只给 1 星」放宽为「封顶 ★★☆」。
       * v0.20：取消这条封顶 —— 提示从「三档作弊（含看全图）」收窄成「指一步」，
       * 而且是唯一档、每次都要付费（查找道具/40 巧币/看视频）。
       * 保留封顶等于「花钱买提示还降星」，玩家会觉得被罚；
       * 面板上那行「用提示本关最高 ★★」也随本次需求一并删掉了，
       * 规则和文案必须一致，所以这里把封顶一起去掉。
       * 经济上不会刷币：三星多给 10 巧币，而一次提示 40 巧币。 */
      var stars = 1;
      if (state.elapsed <= lv.parTime * C.STAR.twoStarTimeFactor) stars = 2;
      /* v0.60：三星加一档时间门槛（parTime × threeStarTimeFactor = 0.8）。
       * 三星要作为排行榜指标，就必须是「又快又省步」的发挥，而不是拼完就给 ——
       * 旧口径 elapsed ≤ parTime 配上 150 秒时限，正常拼完基本都落在三星。
       * 步数门槛不动（parSteps 已是紧口径），见 config.STAR 注释。 */
      var t3 = C.STAR.threeStarTimeFactor == null ? 1 : C.STAR.threeStarTimeFactor;
      if (state.elapsed <= lv.parTime * t3 && state.steps <= lv.parSteps) stars = 3;
      var k = String(state.levelIdx + 1);
      var s = state.save;
      /* ---------- v0.40 星级奖励：总额制 + 补差价（v0.43 数值回正） ----------
       * 口径（用户定义）：1★ 2 / 2★ 3 / 3★ 5，不看视频时每关累计最多 5 巧币。
       * 已通过的关重玩、星级提高时，补「该星级总额 − 这关已拿过的」差额，
       * 这笔补差同样能看视频 ×5。
       *
       * 于是奖励不再按「本局几星」取，而是按**该关历史最高星级**取总额：
       *     本局应得 = starReward[bestStars-1] - starPaid[k]
       *   · 首通 1★ → 2 - 0 = 2
       *   · 1★ 升 2★ → 3 - 2 = 1
       *   · 2★ 升 3★ → 5 - 3 = 2
       *   · 1★ 直接打回 3★ → 5 - 2 = 3（跨级 = 1+2）
       *   · 已 3★ 再打（哪怕这局只有 1★）→ 5 - 5 = 0
       * 每关总额恒定封顶 5，重复刷同星级一分不多，所以没有刷币漏洞。
       *
       * prevStars 必须在 starOf 更新**之前**取，否则永远"已通过、无提升"。 */
      var SR = C.ECON.starReward;
      var prevStars = s.starOf[k] || 0;
      var bestStars = Math.max(prevStars, stars);
      var firstClear = prevStars === 0;
      var targetTotal = SR[bestStars - 1] || 0;
      /* 没通关的关不该有账（容错：手改存档 / 删星重来时不认残留值） */
      var paidTotal = prevStars > 0
        ? (typeof s.starPaid[k] === 'number' ? s.starPaid[k] : (SR[prevStars - 1] || 0))
        : 0;
      var gain = Math.max(0, targetTotal - paidTotal);
      /* v0.94：把「这一局玩家实际摆出来的样子」拍个快照，结算页那张成品图
       * 按它画（drawSolved）。必须在下面任何重置动作之前取 —— 而且此刻
       * 旋转/翻面动画一定已经停了（autoJudge 里有闸门），angle 就是 dAngle。 */
      var poseSnap = state.pieces.map(function (pp) {
        return { id: pp.id, x: pp.x, y: pp.y, angle: pp.dAngle, flipped: !!pp.dFlipped };
      });
      state.result = { stars: stars, time: state.elapsed, steps: state.steps,
        pose: poseSnap,
        prevStars: prevStars, bestStars: bestStars,
        first: firstClear, up: bestStars > prevStars,
        gain: gain, target: targetTotal, adUsed: false };
      s.starOf[k] = bestStars;
      /* v0.65：本周星事件。按**本次星级**记一笔，同一关同一天只取最高一次；
       * 真正的去重与累加在云函数（openid+uid+rev+dayKey），客户端只负责如实上报。
       * 必须放在 persist() 之前 —— weekQ 要跟着存档一起落盘，下次启动补发。 */
      recordWeekWin(lv, stars);
      if (gain > 0) {
        s.coin = Math.max(0, (s.coin || 0) + gain);
        s.starPaid[k] = targetTotal;
      }
      if (!s.bestTime[k] || state.elapsed < s.bestTime[k]) s.bestTime[k] = +state.elapsed.toFixed(1);
      if (state.levelIdx + 1 === s.unlockedMax && s.unlockedMax < LEVELS.length) s.unlockedMax = state.levelIdx + 2;
      if (s.unlockedMax > LEVELS.length) s.unlockedMax = LEVELS.length;
      /* v0.5：通关奖励巧币 + 连胜 +1 + 下一关换 BGM 场景（每通一关切下一首）
       * v0.23：重复通关不再扣体力（见 fireBtn 的 start / lvl_ 分支）——
       * v0.40 起重玩有「升星补差」可拿，这条「不给奖励还收门票」的问题更站不住。 */
      var E2 = C.ECON;
      state.streakGain = 0;
      state.streakBeforeFail = 0;      // 通关 → 本段继续/结束，没有断点
      state.seenBeforeFail = [];       // v0.19：两个断点一起清
      /* v0.19 口径：计数单位是「本段内成功完成的一局」，不再是「首次通关的关」。
       * 旧判定 wasCleared = starOf[k] > 0 把「同一关的第二次通过」一律当成重玩 ——
       * 玩家在本关制造失败再复活通关（最常见的复现路径）就被判成重玩，连胜不涨，
       * 体感就是「用道具/复活后通过没算」。现在只按「本段是否已经计过这关」去重：
       *   · 失败后重打同一关 → 新段、集合为空 → 计入（修复用户报的问题）
       *   · 复活后通关 → 段没断、集合保留 → 没计过就计入
       *   · 同一关反复刷 → 第二次起不计（集合里有）→ 榜刷不动
       *   · 段内换关通关 → 计入 → 一段最高仍是「已解锁关数」
       *
       * v0.97：**再加一道「首通」闸门**（用户 12/3 反馈）。
       * 上面那套「只按本段集合去重」有个漏洞：一段连胜断了（失败 → streak 与集合
       * 一起清零）之后，把以前通过的关按顺序再刷一遍，连胜照样一关一关涨回去，
       * 每满 STREAK.step 还发 60 巧币 —— 断一次刷一轮，巧币可以无限刷。
       * 现在只认 firstClear（本关 starOf 从 0 变正的那一次，见上面 prevStars 的取法）：
       *   · 重打已通关的关：不涨、也不清空，纯练习（用户要的就是这个）
       *   · 首通 + 复活通关：firstClear 仍为 true → 照计（v0.19 修的 bug 不回归）
       * 集合去重保留：它保证「同一关在一段里只计一次」这条性质与 streak 值始终自洽
       * （复活快照 / 云端合并都按这一对值走），多一道与首通无关的保险。 */
      if (!s.streakSeen) s.streakSeen = [];        // 迁移兜底（正常路径 loadSave 已给数组）
      if (firstClear && s.streakSeen.indexOf(k) < 0) {
        s.streak = (s.streak || 0) + 1;
        s.streakSeen.push(k);
        s.bestStreak = Math.max(s.bestStreak || 0, s.streak);
        /* v0.8 连胜里程碑：每满 STREAK.step 关额外给巧币，结算页进度条走满即发。
         * v0.19：跟着「段内去重」走 —— 同一关在段内重复通关不会再发一次。 */
        if (s.streak % C.STREAK.step === 0) {
          s.coin += C.STREAK.coin;
          state.streakGain = C.STREAK.coin;
        }
      }
      persist();
      /* v0.19：连胜是榜上的数，通关后必须立刻上行 —— 旧版只走 3.5s 防抖，
       * 玩家通关后马上去看榜，拿到的是旧值，体感同样是「统计没算」。 */
      cloudPush(true);
      publishFriend();          // v0.18：好友榜读的是微信托管数据，通关就更新一次
      /* v0.111：如果我是「被邀请的人」，这局之后若已通关 ≥4 关就上报一次。
       * 幂等由云端保（counted 只能 0→1），这里每局调一次不会有副作用。 */
      maybeReportInvite();
      /* v0.11：通关不换曲——一关只播一首，换曲只发生在"进入下一关"。
       * 结算页继续放本关那首（音效 sting 已经给了庆祝感），
       * 这样第 5 关结束时不会在结算面板上突然换歌。 */
      /* v0.9 插屏：每攒够 N 关弹一次（N 在 config.ADS.interstitial）。
       * 放在拿到结算之后，不打断拼图；没配广告位时 ad.js 里直接 no-op。 */
      var iv = (C.ADS && C.ADS.interstitial) || null;
      if (iv && iv.unitId && env.ad && env.ad.interstitial) {
        var clearedAll = 0, sk;
        for (sk in state.save.starOf) if (state.save.starOf[sk] > 0) clearedAll++;
        if (clearedAll > 0 && clearedAll % (iv.everyLevels || 3) === 0) env.ad.interstitial();
      }
    }

    function nextLevel() {
      if (state.levelIdx + 1 >= LEVELS.length) {
        state.overlay = null;
        go('levels');
        return;
      }
      /* v0.34：必须走 openLevel 这个「所有进关入口」的统一口径。
       * 旧版直接 setupLevel + state.overlay=null，绕过了 spendEnergy ——
       * 于是从列表点关扣 2 点体力、结算页点「下一关」却白嫖一关。
       * openLevel 已处理续玩快照 / 教学关 / 重复通关不扣，这里只管切场景。
       * 体力不足时 openLevel 会自己弹 energy 面板，本次不切关，结算态保留，
       * 玩家补完体力关掉面板还能再点一次「下一关」。 */
      if (!openLevel(state.levelIdx + 1)) return;
      state.overlay = null;
      state.win = null; state.result = null; state.flower = null; state.winFx = null; state.petalScene = null;
      state.adSim = null; state.adWait = null;
      /* v0.6：离开结算页 → 从欢庆曲切回本关关卡曲 */
      setLevelScene();
    }

    /* ---------------- 吸附（v0.50 四层：标准解 > 顶点 > 边 > 网格） ---------------- */

    /* 翻转对称：翻转前后形状完全一样（S / T1 / T2 / T3 / 两个小三角都是），
     * 只有平行四边形 P 是手性块 —— 对称块不必要求翻转态与标准解一致。
     * 不缓存：LOCAL 会随数据集切换整体替换（四巧/七巧板板的形状不同）。 */
    function flipSymmetric(id) {
      var poly = LOCAL[id];
      if (!poly) return false;
      var used = [], i, j;
      for (i = 0; i < poly.length; i++) {
        var hit = -1;
        for (j = 0; j < poly.length; j++) {
          if (used[j]) continue;
          if (Math.abs(poly[i][0] + poly[j][0]) < 1e-6 &&
              Math.abs(poly[i][1] - poly[j][1]) < 1e-6) { hit = j; break; }
        }
        if (hit < 0) return false;
        used[hit] = 1;
      }
      return true;
    }

    /* v0.103：两块板「形状一样」= 任意旋转/翻面后能完全重合（边长序列一致）。
     * 七巧板里 T1/T2 是两块同样的大三角，四巧板里也有同形块：
     * 它们彼此是可替换的，玩家把 T2 放进 T1 的槽位，拼出来的并集一模一样。 */
    function sameShape(a, b) {
      if (a === b) return true;
      var pa = LOCAL[a], pb = LOCAL[b], i;
      if (!pa || !pb || pa.length !== pb.length) return false;
      var ea = [], eb = [];
      for (i = 0; i < pa.length; i++) {
        ea.push(Math.round(Math.hypot(pa[(i + 1) % pa.length][0] - pa[i][0],
          pa[(i + 1) % pa.length][1] - pa[i][1]) * 10));
        eb.push(Math.round(Math.hypot(pb[(i + 1) % pb.length][0] - pb[i][0],
          pb[(i + 1) % pb.length][1] - pb[i][1]) * 10));
      }
      ea.sort(function (x, y) { return x - y; });
      eb.sort(function (x, y) { return x - y; });
      for (i = 0; i < ea.length; i++) if (Math.abs(ea[i] - eb[i]) > 2) return false;
      return true;
    }

    /* v0.106：当前数据集的 unitScale。
     * 1u 在两个数据集里不是同一个世界单位（四巧板 130 / 七巧板 96），
     * 所以凡是「按 u 算容差」的地方都必须走这里 —— 写死 130 会让七巧板的
     * 容差凭空放大 35%（v0.104 的 relaxR 就是这么来的）。
     * 注意不能用 `UNIT`：那只是 buildSet 里的局部变量，模块作用域根本没有它
     *（slotBusy 里写 UNIT 一直是个隐藏的 ReferenceError，只是平时走不到）。 */
    function unitPx() { return (DS && DS.unitScale) ? DS.unitScale : 96; }

    /* 该槽位是不是已经被别的板占住了（防止两块都吸进同一个槽）。 */
    function slotBusy(s, self) {
      var uu = unitPx(), lim = 0.3 * uu;
      var list = boardPieces();
      for (var i = 0; i < list.length; i++) {
        var q = list[i];
        if (q === self || !q.onBoard) continue;
        var dx = q.x - s.x, dy = q.y - s.y;
        if (dx * dx + dy * dy > lim * lim) continue;
        var da = ((q.dAngle - s.angle) % 360 + 540) % 360 - 180;
        if (Math.abs(da) <= 8) return true;
      }
      return false;
    }

    /* 对准标准解：距离 + 角度 + 翻转态 三项都对得上就吸死到标准解。
     * v0.103：不再要求「必须是同一块板自己的槽位」——同形板件之间可以互换。
     * 用户 12/4 第 57 关就是这样：把蓝大三角放进橙大三角的槽位，两块同形，
     * 拼出来和剪影完全一致；旧逻辑吸不上，只能手摆，几度角和一条缝就判错。
     * 返回值 true 表示本次吸附已处理（与其它层互斥）。 */
    function snapToSolution(p) {
      var lv = LEVELS[state.levelIdx];
      if (!lv || !lv.solution) return false;
      var sd = C.SNAP.solDist || 120, sa = C.SNAP.solAngle || 14;
      var best = null, bestD = Infinity, i;
      for (i = 0; i < lv.solution.length; i++) {
        var s = lv.solution[i];
        if (!sameShape(s.id, p.id)) continue;
        var dx = s.x - p.x, dy = s.y - p.y, d2 = dx * dx + dy * dy;
        if (d2 > sd * sd) continue;
        var da = ((p.dAngle - s.angle) % 360 + 540) % 360 - 180;
        if (Math.abs(da) > sa) continue;
        if (!flipSymmetric(p.id) && (!!p.dFlipped !== !!s.flipped)) continue;
        if (slotBusy(s, p)) continue;
        if (d2 < bestD) { bestD = d2; best = s; }
      }
      if (!best) return false;
      p.x = best.x; p.y = best.y;
      p.dAngle = best.angle;
      if (flipSymmetric(p.id)) p.dFlipped = !!best.flipped;
      state.lastSnap = null;
      state.lastEdge = null;
      return true;
    }

    /* v0.106：白纸模式的**重叠吸附**。用户 12/4 第二轮原话：
     * 「板子靠近吸附这个功能可以去掉，但是板子放在重叠在一起了需要自动吸附」。
     *
     * v0.104 把吸附整个关掉是对的（顶点 60 / 边 30 / 网格 65 那三层会在离目标
     * 一整个板宽的地方就开始拽，七个顶点互相抢），但连带把「摆上去就严丝合缝」
     * 也弄丢了：玩家松手时板与板之间留着半格缝、角度差一两度，判定只能靠 relax 去猜。
     *
     * 这里只保留**一件事**：松手时，如果这块板已经有 ≥ overlapFrac 的面积
     * 压在一个同形、同朝向的目标槽位上，就把它对齐到那个槽位。
     *   · 判据是「重叠」不是「距离」—— 隔老远不吸，压上去了才吸（实测偏 0.3u 时
     *     平均重叠 78%、0.4u 时 72%、0.5u 时 66%，所以 0.65 ≈ 只兜最后 0.4u 的手摆）；
     *   · 同形块互换照样吸（sameShape），不同形的块永远吸不进别人的槽；
     *   · 槽位已被占（slotBusy）就不吸，两块不会挤进同一个坑；
     *   · 角度差 > solAngle 不吸 —— 斜着摆的板不该被"转正"，玩家按 ↻ 自己转。
     */
    function snapOnOverlap(p) {
      var lv = LEVELS[state.levelIdx];
      if (!lv || !lv.solution) return false;
      var need = C.SNAP.overlapFrac == null ? 0.65 : C.SNAP.overlapFrac;
      var sa = C.SNAP.solAngle || 14;
      var mine = piecePoly(p), myArea = Math.abs(G.area(mine));
      if (!myArea) return false;
      var best = null, bestF = 0, i;
      for (i = 0; i < lv.solution.length; i++) {
        var s = lv.solution[i];
        if (!sameShape(s.id, p.id)) continue;
        var da = ((p.dAngle - s.angle) % 360 + 540) % 360 - 180;
        if (Math.abs(da) > sa) continue;
        if (!flipSymmetric(p.id) && (!!p.dFlipped !== !!s.flipped)) continue;
        if (slotBusy(s, p)) continue;
        var f = G.overlapArea(mine, G.toWorld(LOCAL[s.id], s)) / myArea;
        if (f > bestF) { bestF = f; best = s; }
      }
      if (!best || bestF < need) return false;
      p.x = best.x; p.y = best.y;
      p.dAngle = best.angle;
      if (flipSymmetric(p.id)) p.dFlipped = !!best.flipped;
      state.lastSnap = null;
      state.lastEdge = null;
      return true;
    }

    /* v0.117：白纸模式的「近距离贴合」（用户 12/10 第 2 条）--------------
     * 要的是「吸附回来，但只有两块板隔得很近时才吸」。所以这一层和 v0.104 关掉的
     * 三层（顶点 60 / 边 30 / 网格 65）不是同一件事：
     *   · 半径 22 世界单位（≈8 CSS px），是旧边吸附 30 的七成、顶点吸附 60 的三分之一；
     *   · 只和其它**已经上板**的板件比 —— 不碰轮廓、不碰标准解（那两个才是答案提示）；
     *   · 己方压在对方身上 >18% 面积就跳过：叠放不是拼接，这正是「上下都有板子、
     *     挪几次都挪不好」的来源；
     *   · 边贴优先，角贴只在两板已经贴住时做（沿着边把角吸齐），否则反把板推歪。
     */
    function scanEdgeNear(mine, op) {
      var near = C.SNAP.freeNear == null ? 22 : C.SNAP.freeNear;
      var angTol = C.SNAP.freeNearAngle == null ? 12 : C.SNAP.freeNearAngle;
      var ovMin = C.SNAP.freeNearOverlap == null ? 0.28 : C.SNAP.freeNearOverlap;
      var best = null, i, j;
      for (i = 0; i < mine.length; i++) {
        var a = mine[i], b = mine[(i + 1) % mine.length];
        var ex = b[0] - a[0], ey = b[1] - a[1];
        var el = Math.sqrt(ex * ex + ey * ey);
        if (el < 1e-6) continue;
        var mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        for (j = 0; j < op.length; j++) {
          var e0 = op[j], e1 = op[(j + 1) % op.length];
          var dx = e1[0] - e0[0], dy = e1[1] - e0[1];
          var L = Math.sqrt(dx * dx + dy * dy);
          if (L < 1e-6) continue;
          var ang = Math.abs(Math.atan2(ex * dy - ey * dx, ex * dx + ey * dy)) * 180 / Math.PI;
          if (ang > 90) ang = 180 - ang;
          if (ang > angTol) continue;
          var nx = -dy / L, ny = dx / L;
          var s = (mx - e0[0]) * nx + (my - e0[1]) * ny;
          var dist = Math.abs(s);
          if (dist > near || dist < 0.8) continue;   // 0.8 以下算「已经贴上」，不再反复推
          var proj = (mx - e0[0]) * (dx / L) + (my - e0[1]) * (dy / L);
          var ov = Math.min(proj + el / 2, L) - Math.max(proj - el / 2, 0);
          if (ov < ovMin * Math.min(el, L)) continue;
          if (!best || dist < best.dist) best = { dist: dist, s: s, nx: nx, ny: ny };
        }
      }
      return best;
    }
    function snapNearFree(p) {
      if (!(C.SNAP.freeNear > 0)) return false;
      var mine = piecePoly(p), myArea = Math.abs(G.area(mine));
      var nearV = C.SNAP.freeNearV == null ? 14 : C.SNAP.freeNearV;
      var touch = C.SNAP.freeNearTouch == null ? 4 : C.SNAP.freeNearTouch;
      var skipOv = C.SNAP.overlapSkip == null ? 0.18 : C.SNAP.overlapSkip;
      var others = boardPieces();
      var bestE = null, bestV = null, i, j, k;
      var ma = G.bbox([mine]);
      for (i = 0; i < others.length; i++) {
        var q = others[i];
        if (q === p || !q.onBoard) continue;
        var op = piecePoly(q), oArea = Math.abs(G.area(op));
        /* 便宜的先做：包围盒相距超过阈值，两条边根本贴不上，也不必去算
         * overlapArea 的三角剖分（那是 pointermove 每帧都会走到的热路径）。 */
        var mb = G.bbox([op]);
        var pad = Math.max(C.SNAP.freeNear == null ? 22 : C.SNAP.freeNear, nearV);
        if (mb[0] > ma[2] + pad || mb[2] < ma[0] - pad ||
          mb[1] > ma[3] + pad || mb[3] < ma[1] - pad) continue;
        if (myArea > 1e-6 && oArea > 1e-6) {
          if (G.overlapArea(mine, op) / Math.min(myArea, oArea) > skipOv) continue;
        }
        var c = scanEdgeNear(mine, op);
        if (c && (!bestE || c.dist < bestE.dist)) bestE = c;
        /* 角贴：先看两板是不是已经贴住了（最小顶点到边距离） */
        var gap = Infinity;
        for (k = 0; k < mine.length; k++) gap = Math.min(gap, G.distPtPolyEdge(mine[k], op));
        if (gap > touch) for (k = 0; k < op.length; k++) gap = Math.min(gap, G.distPtPolyEdge(op[k], mine));
        if (gap > touch) continue;
        for (j = 0; j < mine.length; j++) {
          for (k = 0; k < op.length; k++) {
            var dvx = op[k][0] - mine[j][0], dvy = op[k][1] - mine[j][1];
            var d = Math.sqrt(dvx * dvx + dvy * dvy);
            if (d < 0.8 || d > nearV) continue;
            if (!bestV || d < bestV.d) bestV = { d: d, dx: dvx, dy: dvy };
          }
        }
      }
      if (bestE) {
        p.x += -bestE.s * bestE.nx;
        p.y += -bestE.s * bestE.ny;
        return true;
      }
      if (bestV) { p.x += bestV.dx; p.y += bestV.dy; return true; }
      return false;
    }

    function snapPiece(p, live) {
      var lv = LEVELS[state.levelIdx];
      /* v0.104：白纸模式**彻底不吸**。
       * 用户 12/4：「板材的吸附做的太过头了，只要有板子隔老远就往上吸，
       * 有些上下都有板子，挪几次都挪不好，吸附取消掉」。
       * 注意：`snapToSolution` 从 v0.66 起就被下面那行 `!state.free` 关掉了，
       * 真正在吸的是**顶点(60) / 边(30) / 网格(65+14)** 三层 —— 60 世界单位
       * 换算到手机上差不多 20px，一块板周围十几个顶点都在拽它，上下都有板时
       * 目标来回跳，这就是「挪几次都挪不好」的来源。
       * 一行开关把三层一起关：板件就停在手指松开的地方，怎么摆由玩家决定，
       * 判定改成按「整幅覆盖 + 每块角度」容忍手摆误差（见 config.FREE 的阈值注释）。 */
      if (state.free && C.SNAP.freeOff) {
        /* v0.117：白纸模式恢复吸附，但只恢复「近场」这一层（见 snapNearFree）。
         * 松手先试「吸回正确槽位」—— 那是 v0.106「压上去就齐」的判定保障，
         * 不能被近场贴合抢在前面；拖动中反过来，先让手感跟上（贴合），再兜槽位。 */
        if (!live) {
          if (snapOnOverlap(p)) return true;
          return snapNearFree(p);
        }
        if (snapNearFree(p)) { state.lastSnap = null; state.lastEdge = null; return true; }
        return snapOnOverlap(p);
      }
      /* v0.50 第 0 层：对准标准解（最高优先级）。
       * 后面几层（顶点/边/网格）都只能保证「贴着」，贴多准取决于玩家手抖多少；
       * 这一层直接把板吸到该关标准解给它的那一档，七块都吸上就必然严丝合缝。 */
      /* v0.66：白纸模式必须删掉「对准标准解」（120 单位内直接钉到题库解）——
       * 那一条就是「依葫芦画瓢」的本体：玩家只是把板拖到答案附近。 */
      if (!state.free && snapToSolution(p)) return true;
      var targets = [];
      var i;
      /* 白纸模式下轮廓顶点也是「隐形答案」：吸上去就等于告诉玩家该放哪 */
      if (!state.free) for (i = 0; i < lv.outline.length; i++) targets.push(lv.outline[i]);
      var others = boardPieces();
      for (i = 0; i < others.length; i++) {
        if (others[i] === p) continue;
        var op = piecePoly(others[i]);
        for (var j = 0; j < op.length; j++) targets.push(op[j]);
      }
      var mine = piecePoly(p);
      var best = null;
      for (i = 0; i < mine.length; i++) {
        for (var k = 0; k < targets.length; k++) {
          var dx = targets[k][0] - mine[i][0], dy = targets[k][1] - mine[i][1];
          var d = Math.sqrt(dx * dx + dy * dy);
          if (!best || d < best.d) best = { d: d, dx: dx, dy: dy, tx: targets[k][0], ty: targets[k][1], mi: i };
        }
      }
      // 防抖：上一帧命中的目标若仍可用且不比最优差太多，保持不切换
      if (live && state.lastSnap && best) {
        var lx = state.lastSnap.tx - mine[state.lastSnap.mi][0];
        var ly = state.lastSnap.ty - mine[state.lastSnap.mi][1];
        var ld = Math.sqrt(lx * lx + ly * ly);
        if (ld <= C.SNAP.vertex && ld - best.d < C.SNAP.switchHyst) {
          best = { d: ld, dx: lx, dy: ly, tx: state.lastSnap.tx, ty: state.lastSnap.ty, mi: state.lastSnap.mi };
        }
      }
      if (best && best.d <= C.SNAP.vertex) {
        p.x += best.dx; p.y += best.dy;
        state.lastSnap = { tx: best.tx, ty: best.ty, mi: best.mi };
        state.lastEdge = null;      // 顶点命中时跳过边吸附（优先级：顶点 > 边）
        return true;
      }
      state.lastSnap = null;
      // v0.3 A4 第三层：边吸附（方案文档 §3.5——夹角 <6° 且线距 < 阈值 → 沿法线贴靠）
      if (edgeSnap(p, mine, live)) return true;
      // 第三层兜底：0.5u 网格（修正量很小时才生效，避免把已对准的板推开）
      var grid = SNAP_GRID || C.SNAP.grid;      // 0.5u，随数据集 unitScale 走
      var gx = Math.round(p.x / grid) * grid;
      var gy = Math.round(p.y / grid) * grid;
      if (Math.sqrt((gx - p.x) * (gx - p.x) + (gy - p.y) * (gy - p.y)) <= C.SNAP.gridMax) {
        p.x = gx; p.y = gy;
      }
      return false;
    }

    /* 边吸附：被拖板件的边 vs 轮廓/已放置板件的边。
     * 本引擎里所有边都锁定在 45° 网格上，夹角 <6° 即已精确平行，
     * 「角度吸附到平行/垂直」为空操作，实际生效的是沿法线平移贴靠。 */
    function collectTargetEdges(p) {
      var lv = LEVELS[state.levelIdx];
      var edges = [];
      var i, j;
      /* v0.66：白纸模式只吸「其它板件的边」—— 这就是板对板硬缝合。
       * 轮廓边不能吸，否则一拖就被吸到正确答案的位置上。 */
      if (!state.free) {
        for (i = 0; i < lv.outline.length; i++) {
          edges.push([lv.outline[i], lv.outline[(i + 1) % lv.outline.length], 'o' + i]);
        }
      }
      var others = boardPieces();
      for (i = 0; i < others.length; i++) {
        if (others[i] === p) continue;      // 不吸自己的边
        var op = piecePoly(others[i]);
        for (j = 0; j < op.length; j++) {
          edges.push([op[j], op[(j + 1) % op.length], 'p' + i + '_' + j]);
        }
      }
      return edges;
    }
    function scanEdge(mine, edges) {
      var best = null;
      for (var i = 0; i < mine.length; i++) {
        var a = mine[i], b = mine[(i + 1) % mine.length];
        var ex = b[0] - a[0], ey = b[1] - a[1];
        var el = Math.hypot(ex, ey);
        if (el < 1e-6) continue;
        var mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        for (var j = 0; j < edges.length; j++) {
          var e = edges[j];
          var dx = e[1][0] - e[0][0], dy = e[1][1] - e[0][1];
          var L = Math.hypot(dx, dy);
          if (L < 1e-6) continue;
          var ang = Math.abs(Math.atan2(ex * dy - ey * dx, ex * dx + ey * dy)) * 180 / Math.PI;
          if (ang > 90) ang = 180 - ang;
          if (ang > C.SNAP.edgeAngle) continue;
          var nx = -dy / L, ny = dx / L;
          var s = (mx - e[0][0]) * nx + (my - e[0][1]) * ny;   // 有向线距
          var dist = Math.abs(s);
          if (dist > C.SNAP.edge || dist < 1e-6) continue;     // 已贴紧的不再推
          var proj = (mx - e[0][0]) * (dx / L) + (my - e[0][1]) * (dy / L);
          var ov = Math.min(proj + el / 2, L) - Math.max(proj - el / 2, 0);
          if (ov < C.SNAP.edgeMinOverlap * Math.min(el, L)) continue;
          if (!best || dist < best.dist) {
            best = { dist: dist, s: s, nx: nx, ny: ny, tkey: e[2], mi: i };
          }
        }
      }
      return best;
    }
    function edgeDistOf(tkey, mi, mine, edges) {
      for (var j = 0; j < edges.length; j++) {
        if (edges[j][2] !== tkey) continue;
        var e = edges[j];
        var a = mine[mi], b = mine[(mi + 1) % mine.length];
        var ex = b[0] - a[0], ey = b[1] - a[1];
        var dx = e[1][0] - e[0][0], dy = e[1][1] - e[0][1];
        var L = Math.hypot(dx, dy);
        if (L < 1e-6) return null;
        var ang = Math.abs(Math.atan2(ex * dy - ey * dx, ex * dx + ey * dy)) * 180 / Math.PI;
        if (ang > 90) ang = 180 - ang;
        if (ang > C.SNAP.edgeAngle) return null;
        var nx = -dy / L, ny = dx / L;
        var s = ((a[0] + b[0]) / 2 - e[0][0]) * nx + ((a[1] + b[1]) / 2 - e[0][1]) * ny;
        var dist = Math.abs(s);
        if (dist > C.SNAP.edge || dist < 1e-6) return null;
        return { dist: dist, s: s, nx: nx, ny: ny, tkey: tkey, mi: mi };
      }
      return null;
    }
    function edgeSnap(p, mine, live) {
      var edges = collectTargetEdges(p);
      var best = scanEdge(mine, edges);
      // 防抖（沿用顶点层的 <2px 规则）：目标来回切换时保持上帧目标
      if (live && state.lastEdge && best) {
        if (state.lastEdge.tkey !== best.tkey || state.lastEdge.mi !== best.mi) {
          var prev = edgeDistOf(state.lastEdge.tkey, state.lastEdge.mi, mine, edges);
          if (prev && best.dist - prev.dist < C.SNAP.switchHyst) best = prev;
        }
      }
      if (best) {
        p.x += -best.s * best.nx;
        p.y += -best.s * best.ny;
        state.lastEdge = { tkey: best.tkey, mi: best.mi };
        return true;
      }
      state.lastEdge = null;
      return false;
    }

    function clampToBoard(p) {
      var pad = 30;
      if (p.x < pad) p.x = pad;
      if (p.x > 1000 - pad) p.x = 1000 - pad;
      if (p.y < pad) p.y = pad;
      /* v0.66：白纸高 734×1132，板件可以一直摊到纸底；
       * 上限从纸的实际高度换算成世界坐标，换纸高不用改这里。 */
      var yMax = 1000 - pad;
      /* 白纸模式的纸底就是可拼区域，只留 8px 内缩（摊放槽位按质心算，
       * 板本身还会往外延伸，留太多会把最下面一排板挤上来）。 */
      if (state.free) yMax = ((LAY.BOARD.h || LAY.BOARD.size) - 8) / WS;
      if (p.y > yMax) p.y = yMax;
    }

    /* ---------------- 输入 ---------------- */
    function hitTest(x, y, kind) {
      for (var i = hits.length - 1; i >= 0; i--) {
        var h = hits[i];
        if (kind && h.kind !== kind) continue;
        if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return h;
      }
      return null;
    }
    function addHit(cx, cy, w, h, id, kind) {
      // (cx, cy) 是元素中心；热区至少 88×88，且必须仍以该中心为中心
      var hw = Math.max(w, LAY.MIN_HIT), hh = Math.max(h, LAY.MIN_HIT);
      hits.push({ x: cx - hw / 2, y: cy - hh / 2, w: hw, h: hh, id: id, kind: kind || 'btn' });
    }

    function onDown(x, y) {
      env.audio.unlock();
      state.activePointer = true;
      /* v0.80：加载页整屏可点 —— 图里那个「进入游戏」按钮是烘焙死的，点它跟点别处
       * 一个效果。资源没加载完就忽略（别让玩家以为点坏了），加载完了立刻进主页，
       * 不用等 holdMs。同时这一下触摸顺带完成了音频解锁，进主页就真有声。 */
      if (state.page === 'boot') { bootTap(); return; }
      if (state.overlay) {
        /* v0.145：浮层绘制套了 uiScale，命中要反算回未缩放的设计坐标 */
        var q0 = fromUiPoint(x, y);
        handleOverlayDown(q0[0], q0[1]);
        return;
      }
      if (state.page === 'home' || state.page === 'levels') { handlePageDown(x, y); return; }
      if (state.page === 'play') handlePlayDown(x, y);
    }
    function onMove(x, y) {
      if (!state.activePointer) return;
      if (state.overlay) {
        var qm = fromUiPoint(x, y);
        x = qm[0]; y = qm[1];
      }
      /* v0.42：列表滑动（邀请面板）。位移超过 10px 才认作「滑」，之前仍算点击，
       * 这样手指略抖也不会把按钮点丢。滑动一旦成立，立刻取消待触发的按钮。 */
      if (state.scrollDrag) {
        var sdy = y - state.scrollDrag.y0;
        if (!state.scrollDrag.moved && Math.abs(sdy) > 10) {
          state.scrollDrag.moved = true;
          state.press = null;
        }
        if (state.scrollDrag.moved) {
          /* v0.119：排行榜（三榜共用）。drag 里存的是「按下时的 scroll 值」，
           * 手指往上滑 = 看下面的行 = scroll 变大，所以是 s0 - sdy。 */
          if (state.scrollDrag.kind === 'levels') setLvScroll(state.scrollDrag.s0 - sdy);
          else if (state.scrollDrag.kind === 'rank') setRankScroll(state.scrollDrag.s0 - sdy);
          else if (state.scrollDrag.kind === 'frank') {
            /* v0.120：好友榜把位移交给子域自己夹取（主域不知道有多少行）。
             * 用增量而不是绝对位置 —— 子域滚到底之后继续往上拖，主域的
             * lastY 只跟着手指走，回拖时不会出现「先空滑一段才动」。 */
            var fdy = state.scrollDrag.lastY - y;
            if (Math.abs(fdy) >= 1) {
              state.scrollDrag.lastY = y;
              if (env.friend && env.friend.drag) {
                try { env.friend.drag(fdy); } catch (e) {}
              }
            }
          }
          else setInviteScroll(state.scrollDrag.s0 - sdy);
        }
        return;
      }
      if (state.drag) {
        var p = pieceOf(state.drag.id);
        if (!p) return;
        if (state.drag.mode === 'rotate') {
          // v0.3 A5 环形旋转：15° 实时跟随，旋转中暂停吸附（方案 §9.2）
          var rwx = d2w(x), rwy = d2wy(y);
          var a = Math.atan2(rwy - p.y, rwx - p.x);
          var d = a - state.drag.lastA;
          while (d > Math.PI) d -= 2 * Math.PI;
          while (d < -Math.PI) d += 2 * Math.PI;
          state.drag.acc += d * 180 / Math.PI;
          state.drag.lastA = a;
          var q = Math.round(state.drag.acc / C.GESTURE.ringStep) * C.GESTURE.ringStep;
          p.dAngle = state.drag.baseAngle + q;
          p.ring = 0; p.breathe = 0;
          return;
        }
        /* v0.117：先判「这一下到底算不算拖动」再决定动不动板。
         * 旧版这里无条件 state.drag.moved = true，于是真机上一次「点一下」
         * （面板必然吐 1~3 个 1~3px 的 touchmove）就被当成拖动：
         *   · 板件被挪了几个 px，玩家想点它结果它在动；
         *   · 松手走拖动分支，lastTap 清空 —— 双击翻面整条链路被打断。
         * 现在离开按下点超过 tapSlop（8 设计 px ≈ 4 CSS px）才认，并且过了这个
         * 门才开始跟手 —— 顺带消掉「手指一碰板就先滑一下」的黏手感。 */
        var slop = C.GESTURE.tapSlop == null ? 8 : C.GESTURE.tapSlop;
        if (!state.drag.moved) {
          var ddx = x - (state.drag.downX == null ? x : state.drag.downX);
          var ddy = y - (state.drag.downY == null ? y : state.drag.downY);
          if (ddx * ddx + ddy * ddy > slop * slop) state.drag.moved = true;
        }
        if (!state.drag.moved) return;
        var wx = d2w(x) - state.drag.offX;
        var wy = d2wy(y) - state.drag.offY;
        p.x = wx; p.y = wy;
        if (!p.onBoard) { p.onBoard = true; raisePiece(p); }
        clampToBoard(p);
        /* v0.55 软吸附：旧版 snapPiece 会直接把板瞬移到吸附点（最远 120 单位），
         * 手感像「拽一下就粘住」。现在先算出吸附修正量，再按距离做 smoothstep
         * 混合 —— 离得远时几乎不动（跟手），离得近时平滑滑入，落点仍然精确。 */
        var bx0 = p.x, by0 = p.y;
        var hit = snapPiece(p, true);
        /* v0.117：吸附「刚吸上」的那一下震一次（用户 12/10 第 2 条要的就是这个手感）。
         * 只在 0→1 的上升沿触发，拖动中一直吸着不会震成一片；haptic 自己还有 90ms 限流，
         * 而且设置里关掉震动后这里什么都不做。 */
        if (hit && !state.drag.hitPrev) haptic(C.SNAP.hapticMs);
        state.drag.hitPrev = !!hit;
        var sdx = p.x - bx0, sdy = p.y - by0;
        var sd = Math.sqrt(sdx * sdx + sdy * sdy);
        if (sd > 0.01) {
          /* 三次方：修正量越大、拉力越弱（离得远时几乎跟手），
           * 只在靠近目标时才明显吸过去，且 d→0 时一阶导为 0，不会「啪」地一下。 */
          var kk = Math.pow(Math.max(0, 1 - sd / 150), 3);
          p.x = bx0 + sdx * kk;
          p.y = by0 + sdy * kk;
        }
        p.ring = hit ? 1 : 0;
        p.breathe = hit ? (p.breathe || 0.001) : 0;
        /* v0.50：整块落位实时判定 —— 拖到「整块都在剪影里、又不压别的板」时
         * 整块亮起来（不是只在吸附点闪一下），玩家一眼知道这一块可以松手了。 */
        /* v0.66：白纸模式不实时判「这块放对没有」——拖动中变红/变绿等于
         * 把答案实时告诉玩家。压叠也不实时报，等松手后统一给理由。 */
        if (!state.free) {
          var iss = pieceIssue(p);
          p.issue = iss;
          p.fit = !iss;
          /* v0.55：压到别的板时给一点「顿一下」的反馈（只是视觉抖动，不改坐标） */
          p.shake = iss === 'overlap' ? 240 : 0;
        } else {
          p.issue = null; p.fit = false; p.shake = 0;
        }
      }
    }
    function onUp(x, y) {
      if (!state.activePointer) return;
      if (state.overlay) {
        var qu = fromUiPoint(x, y);
        x = qu[0]; y = qu[1];
      }
      state.activePointer = false;
      /* v0.42：滑动松手 —— 拖动过就不算点击（press 已在 move 阶段清掉） */
      var scr0 = state.scrollDrag;
      state.scrollDrag = null;
      if (scr0 && scr0.moved) state.press = null;
      var btn = state.press;
      state.press = null;
      if (btn) {
        var h = hitTest(x, y);
        if (h && h.id === btn) fireBtn(btn);
        state.lastTap = null;   // v0.4 A1：按钮点击不参与双击配对
      }
      /* v0.3 A5：环形旋转松手 → 吸附最近 45°，恢复吸附并判定
       * v0.3.1 A3：手柄「点击」(位移<10px) → 顺时针 45°；「拖动」→ 沿用吸附最近 45° */
      if (state.drag && state.drag.mode === 'rotate') {
        state.lastTap = null;   // v0.4 A1：旋转手势不参与双击配对（含点手柄转 45°）
        var rp = pieceOf(state.drag.id);
        var fh = !!state.drag.fromHandle;
        var tapMove = fh ? Math.hypot(x - state.drag.startX, y - state.drag.startY) : 1e9;
        if (fh && tapMove < C.GESTURE.handleTapMove) {
          // 点击手柄：转 45°，与底部 ↻ 按钮同一 rot 动画（含连点追赶）
          // v0.4 A1：翻转 = 双击板件本体 或 底部翻转按钮；手柄点击只旋转，不翻转
          if (rp) {
            var hb = rp.rot ? rp.rot.to : rp.dAngle;
            var hto = hb + 45;
            var hdev = hto - rp.dAngle;
            if (Math.abs(hdev) > 90) { rp.dAngle = hto - (hdev > 0 ? 90 : -90); hdev = hto - rp.dAngle; }
            var hdur = Math.min(C.ANIM.rotate, Math.max(60, Math.abs(hdev) / 45 * C.ANIM.rotate));
            rp.rot = { from: rp.dAngle, to: hto, t: 0, dur: hdur };
            rp.angle = ((rp.angle + 45) % 360 + 360) % 360;
            state.steps++;
          }
          state.drag = null;
          return;
        }
        var to = state.drag.baseAngle + Math.round(state.drag.acc / C.GESTURE.ringSnap) * C.GESTURE.ringSnap;
        state.drag = null;
        if (rp) {
          rp.angle = ((to % 360) + 360) % 360;
          if (Math.abs(rp.dAngle - to) > 0.01) {
            rp.rot = { from: rp.dAngle, to: to, t: 0, dur: C.ANIM.rotate };
          } else {
            rp.dAngle = to;
          }
          state.steps++;
          if (rp.onBoard) {
            state.lastSnap = null;      // 旋转结束重新吸附
            var rsnap = snapPiece(rp, false);
            if (rsnap) {
              rp.pulse = 1; rp.ring = 1;
              env.audio.play('sfx_snap');
              haptic(C.SNAP.vibrateMs);
            }
            if (state.free) scheduleAutoJudge(); else runJudge(true);
          }
        }
        return;
      }
      if (state.drag) {
        var p = pieceOf(state.drag.id);
        var moved = state.drag.moved;
        var fromTray = state.drag.fromTray;
        var downX = state.drag.downX, downY = state.drag.downY;
        state.drag = null;
        if (p) {
          p.breathe = 0;
          if (!moved) {
            // 只是点了一下：托盘里的板退回槽位，棋盘上的板变为选中
            if (fromTray) p.onBoard = false;
            state.selId = p.id;
            /* v0.4 A1：双击翻转——仅「已上板板件本体」的干净短 tap 参与配对。
             * 判定在 pointerup 之后，不占用按住时段；拖动(moved)、手柄旋转、托盘拿起、
             * 按钮点击都不写 lastTap，故绝不干扰拖动。参数见 config.GESTURE。 */
            var tapDist = (downX == null) ? 0 : Math.hypot(x - downX, y - downY);
            var cleanTap = !fromTray && p.onBoard && tapDist < C.GESTURE.doubleTapMove;
            var tapNow = nowMs();
            if (cleanTap && state.lastTap && state.lastTap.id === p.id &&
                (tapNow - state.lastTap.t) < C.GESTURE.doubleTapMs) {
              if (!p.flip) {           // 与底部 flip 按钮同一动画/音效，动画中不重复触发
                p.flip = { t: 0 };
                state.steps++;
                env.audio.play('sfx_tap');
              }
              state.lastTap = null;   // 消费配对，避免三连击连续翻
            } else {
              state.lastTap = cleanTap ? { id: p.id, t: tapNow } : null;
            }
          } else {
            state.lastTap = null;   // 拖动手势不参与配对
            clampToBoard(p);
            var preX = p.x, preY = p.y;
            var snapped = snapPiece(p, false);
            state.steps++;
            /* v0.55：松手吸附不要瞬移 —— 逻辑坐标立即到位（判定用），
             * 视觉上让板子用 90ms 滑过去（drawOff 只是画的时候加偏移）。
             * 不能反过来：先把坐标留在原处再补间，runJudge 会读到半路坐标。 */
            if (Math.hypot(p.x - preX, p.y - preY) > 3) {
              p.drawOff = { x: (preX - p.x) * WS, y: (preY - p.y) * WS, t: 0, dur: 90 };
            }
            if (snapped) {
              p.pulse = 1; p.ring = 1;
              env.audio.play('sfx_snap');
              haptic(C.SNAP.vibrateMs);
            }
            if (state.free) scheduleAutoJudge(); else runJudge(true);
          }
        }
      }
    }

    function pieceOf(id) {
      for (var i = 0; i < state.pieces.length; i++) if (state.pieces[i].id === id) return state.pieces[i];
      return null;
    }

    /* v0.70：小图和大图共用同一组「已经查过的位置」。
     * qpin 仍保留为最近一块（v0.69 的语义/调用方不变），qpins 记本关全部，
     * 否则第二次查提示时，大图只会亮新的一块，先前查过的就"消失"了。 */
    function rememberPin(id) {
      if (!id) return;
      state.qpin = id;
      if (!state.qpins) state.qpins = [];
      if (state.qpins.indexOf(id) < 0) state.qpins.push(id);
    }
    function pinnedIds() {
      var src = (state.qpins && state.qpins.length) ? state.qpins : (state.qpin ? [state.qpin] : []);
      var out = [], i;
      for (i = 0; i < src.length; i++) if (src[i] && out.indexOf(src[i]) < 0) out.push(src[i]);
      return out;
    }

    function fireBtn(id) {
      env.audio.play('sfx_tap');
      var lv = LEVELS[state.levelIdx];
      switch (id) {
        case 'back_home': go('home'); break;
        case 'back_levels': go('levels'); break;
        case 'start': {
          /* v0.73：全部通关时主按钮是「已通关」，点它去关卡页挑关重玩；
           * 否则维持 v0.71 的口径：有未完成快照就继续那一关，没有才去最新解锁关 */
          if (clearedAll() && resumeIdx() < 0) { go('levels'); break; }
          /* v0.71：有未完成快照就继续那一关；没有才去最新解锁关 */
          var ridx = resumeIdx();
          var idx = ridx >= 0 ? ridx : Math.min((state.save.unlockedMax || 1) - 1, LEVELS.length - 1);
          if (idx < 0) idx = 0;
          openLevel(idx); break;
        }
        case 'to_levels': go('levels'); break;
        /* v0.71：主页切换拼图只做「选中」，不再直接跳关卡页；
         * 统一由下面的「继续 / 开始」按钮进关。 */
        case 'set_t4':
        case 'set_t7': {
          var nk = id === 'set_t4' ? 'tangram4' : 'tangram7';
          /* v0.72：切换只改选中态，不再弹「已切换到四巧板/七巧板」——
           * 卡片自身有金边 + 勾选的选中反馈，再补一句 toast 反而是噪音；
           * 且 toast 会强制整帧重画（renderToast），与「切换别闪」的目标相冲。 */
          if (nk !== state.setKey) useSet(nk);
          break;
        }
        case 'settings': state.overlay = 'settings'; break;
        case 'close_settings': state.overlay = null; hideProfileButton(); break;
        /* v0.90 进主页的微信授权浮层（原「设置页资料按钮」已下线） */
        case 'auth_ok': state.authBackToRank = false; requestProfile(); break;
        /* v0.142：排行榜「我的名次」卡上的就地授权 —— 玩家在榜上看到自己是化名，
         * 就地拉起同一个授权浮层（原生按钮只有 overlay='auth' 才会显示），成功后回榜单。 */
        case 'rank_auth':
          state.authBackToRank = true;
          state.overlay = 'auth';
          state.authBtnRect = null;     // 等 renderAuth 重算矩形后再放原生按钮
          state.dirty = true;
          requestProfile();
          break;
        case 'auth_skip': closeAuthPrompt(true); break;
        case 'toggle_sfx':
          state.settingsFx = !state.settingsFx;
          state.save.settings.sfx = state.settingsFx;
          saveAudioPrefs(state.save.settings);       // v0.71：两套玩法共用
          persist(); applyAudio(); break;
        case 'toggle_bgm':
          state.settingsBgm = !state.settingsBgm;
          state.save.settings.bgm = state.settingsBgm;
          saveAudioPrefs(state.save.settings);       // v0.71：两套玩法共用
          persist(); applyAudio(); break;
        /* v0.117：震动总开关（用户 12/10 第 2 条）。只管触感，吸附照旧 ——
         * 打开时立刻给一次短震当「已开启」的回执，关掉时静默。 */
        case 'toggle_haptics':
          state.settingsHaptics = !state.settingsHaptics;
          state.save.settings.haptics = state.settingsHaptics;
          saveAudioPrefs(state.save.settings);
          persist();
          if (state.settingsHaptics) haptic(C.SNAP.vibrateMs, true);
          break;
        case 'close_settings': state.overlay = null; hideProfileButton(); break;
        case 'rot_ccw':
        case 'rot_cw': {
          var p = pieceOf(state.selId);
          if (!p) break;                                  // 只判空，不再吞连点
          var delta = id === 'rot_cw' ? 45 : -45;
          var base = p.rot ? p.rot.to : p.dAngle;         // 连点时从已定的目标累加
          var to = base + delta;
          var dev = to - p.dAngle;
          // 安全网：视觉落后超过 90° 就把起点往前挪，正常连点不会触发
          if (Math.abs(dev) > 90) { p.dAngle = to - (dev > 0 ? 90 : -90); dev = to - p.dAngle; }
          // 追赶时长：偏差越大越快，45°→120ms，90°→60ms
          var dur = Math.min(C.ANIM.rotate, Math.max(60, Math.abs(dev) / 45 * C.ANIM.rotate));
          p.rot = { from: p.dAngle, to: to, t: 0, dur: dur };
          p.angle = ((p.angle + delta) % 360 + 360) % 360;
          state.steps++;
          break;
        }
        case 'flip': {
          var q = pieceOf(state.selId);
          if (!q || q.flip) break;
          q.flip = { t: 0 };
          state.steps++;
          break;
        }
        case 'hint': {
          /* v0.16：每关不再白送一次，第一次点也要付一次。
           * v0.20：取消档位上限，面板里随时可以再买一次（每次都指下一步）。
           * v0.22：手里有查找道具就**一步用完**，不弹面板 —— 道具是已经付过费的，
           * 再让玩家在面板里点第二下纯属多此一举（用户要求）。
           * 面板只留给「没道具」的情形：花巧币买一次 / 看视频免费一次。
           * 有道具但此刻不能发（上一步还亮着 / 教学关 / 已拼完），
           * useHintItem() → canTakeHint() 会拦下并 toast，道具不会白扣。 */
          if (state.tut && !state.free) { toast('教学关不用买提示，照着屏幕上的指令做就行'); break; }
          if ((state.save.hintItems || 0) > 0) { useHintItem(); break; }
          state.overlay = 'hint';
          warmAd('hint');                 // v0.126：提示面板「换提示」那一条
          env.audio.play('sfx_tap');
          break;
        }
        case 'hint_ad': adStart('hint'); break;
        case 'hint_coin': useHintCoin(); break;
        case 'hint_item': useHintItem(); break;
        case 'restart':
          /* v0.26：重开只把板子放回托盘，时间不动；教学关会重新起一遍教学
           * （noTut 已删）。快照同步刷成"空盘 + 当前剩余时间"，
           * 免得下次续玩又摆回重开前那个盘面。 */
          setupLevel(state.levelIdx, { keepTimer: true });
          saveResume();
          /* v0.21：说一句，免得玩家以为按钮坏了（旧版这里是"时间回满"） */
          toast('已重排，倒计时继续');
          break;
        case 'qcard':
          if (state.page === 'play' && state.free) {
            state.qhint = { id: null };
            state.overlay = 'qhint';
            env.audio.play('sfx_tap');
          }
          break;
        case 'qhint_ok':
          /* 关浮层要把 qhint 一起清掉：留着一个「高亮 A」的残值，
           * 下次打开「只放大看题目」（id=null）会莫名其妙又把 A 染上色。
           * v0.69：但**花过道具查的那一块**要留下 —— 玩家确认后回到盘面，
           * 小图得一直标着它盖住图案的哪一片，否则一关掉就忘。
           * 只放大看题目（id=null）不会覆盖已有的钉住项。 */
          if (state.qhint && state.qhint.id) rememberPin(state.qhint.id);
          state.overlay = null;
          state.qhint = null;
          env.audio.play('sfx_tap');
          break;
        case 'tut_skip': tutSkip(); break;
        /* v0.106：三个步骤圆点 */
        case 'tut_dot_1': tutDotPick(1); break;
        case 'tut_dot_2': tutDotPick(2); break;
        case 'tut_dot_3': tutDotPick(3); break;
        case 'next': nextLevel(); break;
        /* v0.23：结算页看视频 ×5（只作用当次通关奖励） */
        case 'win_ad5': adStart('coin10'); break;
        case 'replay': setupLevel(state.levelIdx); state.overlay = null;
          setLevelScene();
          break;
        case 'to_list': state.overlay = null; gcHint(); go('levels'); break;
        case 'to_home_from_result': state.overlay = null; gcHint(); go('home'); break;
        /* v0.5：HUD / 主页入口 / 弹窗按钮 */
        case 'hud_energy': state.overlay = 'energy'; warmAd('energy'); break;
        /* v0.28：entry_desktop「添加桌面」已按用户要求下线 */
        case 'entry_skin': state.overlay = 'skin'; break;
        /* v0.111：打开面板就去云端拉真实人数（v0.41 的本地结算队列已删）。
         * 拉到的数比上次看过的多，就补发阶梯奖并提示；红点在这里清掉。 */
        case 'entry_invite':
          state.inviteScroll = 0;          // v0.42：每次打开都从第 1 档看起
          state.overlay = 'invite';
          inviteSync(function () {
            if (!state.save) return;
            state.save.inviteSeen = state.save.inviteCount || 0;
            persist();
            state.dirty = true;
          });
          break;
        /* v0.16：主页「任务」入口下线（用户要求，不再有每日任务） */
        case 'entry_rank': openRank(null); break;
        /* v0.8：结算页分享成品 / 查看榜单 / 切页签 */
        case 'share_pattern': sharePattern(); break;
        case 'open_rank': openRank('result'); break;
        /* v0.123：**每次点页签都是一次新请求**（用户 12/10 第四次：
         * 「每次点击排行榜数据都要刷最新的数据出来」）。
         * 点的是当前页签时 force = true（好友榜据此跳过 1.5s 冷却重拉）。 */
        case 'rank_t0': selectRankTab(0, true); break;
        case 'rank_t1': selectRankTab(1, state.rankTab === 1); break;
        case 'rank_t2': selectRankTab(2, true); break;
        case 'rank_retry': cloudRank(state.rankTab, true); break;
        case 'close_rank':
          /* 从结算页进来的退回结算页，从主页进来的直接关掉（不能读 state.result：
           * 通关后 result 一直留着，从主页进榜单会被误判成结算页） */
          state.overlay = state.rankBack || null;
          break;
        /* v0.15：在线奖励从「点一下直接领」改成「进页面按档领」 */
        case 'online_claim': state.overlay = 'online'; break;
        /* v0.31：分享入口已下线（体力只走看视频），这里保留分支只为兼容旧热区/脚本 */
        case 'free_share': grantFreeEnergy(false); break;
        case 'free_ad': adStart('energy'); break;
        case 'ad_revive': adStart('revive'); break;
        case 'coin_revive': doRevive(false); break;
        case 'give_up': giveUp(); break;
        /* v0.86：配色页签已删（用户要求），面板不再产出 skin_warm / skin_mint /
         * skin_night 三个热区，对应分支一并移除；applySkin 保留为内部调色板入口
         * （refreshPalette 仍按 C.SKINS 铺色，只是玩家侧恒为暖木）。 */
        /* v0.39：皮肤购买确认页 */
        case 'buy_confirm': buySkinItem(); break;
        case 'buy_cancel': state.buyItem = null; state.overlay = 'skin'; break;
        /* v0.41：分享是「发邀请」，不是看视频 —— 直接发，不再走广告流程 */
        case 'invite_share': doInviteShare(); break;
        case 'close_sheet':
        case 'close_energy':
        case 'close_hint':
        case 'close_fail':
          if (!state.adSim) state.overlay = null;
          break;
        case 'lvl': break;
        default:
          /* v0.42：邀请阶梯的「领取」按钮（正常流程打开面板就自动发了，
           * 这里只兜底：v0.111 起改为重新拉一次云端人数 —— 玩家在别处等到了新好友，
           * 点一下就能把新档位收进来，不必关面板重进）。 */
          if (id.indexOf('invite_claim') === 0) {
            inviteSync(function (err, st) {
              if (st && (st.count || 0) === 0 && state.inviteErr) toast(state.inviteErr);
            });
            break;
          }
          /* v0.27：皮肤面板页签 + 三类风格项（前缀统一分发） */
          if (id.indexOf('skin_tab_') === 0) { state.skinTab = +id.slice(9) || 0; break; }
          /* v0.77：底图页签的 6 张材质（不带前缀的老写法 sfx_ 一并作废）
           * v0.90：底图也开始收费 —— 和背景 / 板件一样先查解锁状态，
           * 已锁的进购买确认页，不再一点就换纸。 */
          if (id.indexOf('boardbg_') === 0) { pickSkinItem('boardbg', id.slice(8)); break; }
          /* v0.39：付费项先查解锁状态 —— 已锁的进确认页，没锁的直接应用 */
          if (id.indexOf('bgfx_') === 0) { pickSkinItem('bgfx', id.slice(5)); break; }
          if (id.indexOf('pstyle_') === 0) { pickSkinItem('pstyle', id.slice(7)); break; }
          /* v0.15：在线奖励 6 档统一走前缀，别在 switch 里铺 6 个 case */
          if (id.indexOf('online_o') === 0) { onlineClaim(id.slice(7)); break; }
          if (id.indexOf('lvpage_') === 0) {
            state.lvPage = +id.slice(7);
            state.lvScroll = 0;
            state.pageT = 0;          // 重置入场错峰，让新一章重新入场
            break;
          }
          if (id.indexOf('lvl_') === 0) {
            var n = +id.slice(4);
            if (n <= state.save.unlockedMax) openLevel(n - 1);
            else toast('通关前一关后解锁');
          }
      }
    }

    /* ---------------- v0.20 提示：只有一档，常驻到那块放对 ----------------
     * 旧版是 3 档阶梯（指位置 / 指板件 / 看全图），每档 3.5 秒后自己消失。
     * 玩家实际用起来：想同时知道"哪块"和"放哪"得买两档，而且一闪就没。
     * 现在一次购买 = 一步指引，内容是固定的三件事：
     *   ① 目标位置脉冲高亮（棋盘上）
     *   ② 把要用的那块圈出来（托盘里，或棋盘上摆歪的那块）
     *   ③ 一条虚线从那一块连到落点
     * 亮到那块被放对为止（没有 until，不会再定时消失）。
     * 每次仍要付费：用查找道具 / 花巧币 / 看视频，本关不限次数。
     * 返回 true 表示真的给了提示（广告回调/扣币分支据此决定要不要提示失败）。 */
    function useHint() {
      if (state.page !== 'play' || state.win) return false;
      var pid = state.free ? pickFreeHintPiece() : pickHintPiece();
      if (!pid) return false;
      state.hintLv++;                  // 只做计数（统计/日志），不再限制次数
      state.hintPaid++;
      if (!state.hintUsed) {
        state.hintUsed = true;
        /* 只写历史标记：本关"用过提示"这件事记在存档里（云端/老版本可读），
         * 但星级判定只看本局，重玩不用提示仍能拿三星。 */
        state.save.hintUsed[String(state.levelIdx + 1)] = true;
        persist();
      }
      if (state.free) {
        /* v0.66：白纸模式下「指画布位置」没有意义 —— 画布上没有任何参照物。
         * 提示改为「把题目放大，标出这块占图案的哪一块区域」：
         * 玩家拿到的信息是「这块该去哪一片」，剩下的旋转、和谁贴，仍要自己想。 */
        state.qhint = { id: pid, t: 0 };
        state.overlay = 'qhint';
        env.audio.play('sfx_snap');
        toast('这块板占题目里的这一块');
        return true;
      }
      state.hint = { id: pid, t: 0 };  // 没有 until：常驻到这一块放对
      state.overlay = null;
      env.audio.play('sfx_snap');
      toast('已标出下一块的位置，照着摆就行');
      return true;
    }

    /* 白纸模式选「提示哪一块」：v0.70 改成**逐步推进**。
     * 旧版只看上一次判定，fres.worstPiece 一直不变 → 连点两次提示指的还是同一块，
     * 玩家看到的是「又提示了一遍」而不是「下一步该放哪块」。
     * 新口径：① 优先指还没查过、目标槽位还空着的板（槽位按几何覆盖判断，
     *           同形状互换也算占住）；② 每块都查过一轮后，允许再查未填的槽，
     *           但挑当前错位最厉害的那块；③ 槽位都填上就不再发提示 ——
     *           和托盘模式 pickHintPiece() 的「没空槽 → null」口径一致，
     *           canTakeHint() 据此拦下付费，老脚本的「放对不吞道具」也保住。 */
    function pickFreeHintPiece() {
      var lv = LEVELS[state.levelIdx], order = DS.pieceOrder || [];
      var seen = pinnedIds(), i, id;
      var bad = {};
      if (state.fres && state.fres.pieceBad) {
        for (i = 0; i < order.length; i++) bad[order[i]] = state.fres.pieceBad[i] || 0;
      }
      var pending = [], unseenPending = [];
      for (i = 0; i < lv.solution.length; i++) {
        id = lv.solution[i].id;
        if (slotCovered(lv.solution[i])) continue;
        pending.push(id);
        if (seen.indexOf(id) < 0 && unseenPending.indexOf(id) < 0) unseenPending.push(id);
      }
      if (!pending.length) return null;            // 没有空槽：不发提示，也不吞查找道具
      function worst(list) {
        if (!list.length) return null;
        var top = list[0], k;
        for (k = 1; k < list.length; k++) if ((bad[list[k]] || 0) > (bad[top] || 0)) top = list[k];
        return top;
      }
      return worst(unseenPending) || worst(pending);
    }
    /* 巧币直接买一次提示：钱够就扣，不够给一句"看视频也行"，不弹失败页 */
    function useHintCoin() {
      var H = C.HINT, s = state.save;
      if ((s.coin || 0) < H.coinCost) { toast('巧币不足，看视频也能拿提示'); return; }
      if (!canTakeHint()) return;
      s.coin -= H.coinCost;
      persist();
      useHint();
    }

    /* 一块板是否已经"放对"（位置/角度/翻面都对）。提示选块与档3淡显都用它。 */
    function pieceSolved(p, st) {
      return !!p && p.onBoard &&
        Math.abs(p.x - st.x) <= 1 && Math.abs(p.y - st.y) <= 1 &&
        Math.abs(((p.angle - st.angle) % 360 + 540) % 360 - 180) <= 1 &&
        !!p.flipped === !!st.flipped;
    }
    /* v0.51：某个标准解槽位是否已经被「某块板」几何重合地占住了。
     * 不能按 id 判断 —— 七巧板里 T1/T2（大三角）、T4/T5（小三角）形状完全相同，
     * 玩家拿 T2 那块去填 T1 的位置，几何上完全正确、也算拼对；
     * 旧实现按 id 找「哪块还没上板」，就会提示玩家把另一块同样的板
     * 放到一个已经被占满的位置（用户截图里反馈的正是这个）。 */
    function slotCovered(st) {
      var slotPoly = G.toWorld(LOCAL[st.id], st);
      var a = Math.abs(G.area(slotPoly));
      if (!(a > 0)) return false;
      for (var i = 0; i < state.pieces.length; i++) {
        var q = state.pieces[i];
        if (!q || !q.onBoard) continue;
        if (G.overlapArea(piecePoly(q), slotPoly) > a * 0.98) return true;
      }
      return false;
    }
    /* 提示选块顺序（每一步都只考虑「还没被占住的槽位」）：
     *   ① 槽位空着、对应那块还在托盘 → 圈托盘那块，虚线连到落点；
     *   ② 槽位空着、对应那块已上板但没落位（摆歪了）→ 圈它，指向该槽；
     *   ③ 槽位空着、对应那块已经落在别的槽上（同形状互换）→ 圈它，指向空槽。
     * v0.50 之前用 solution[0] 兜底，v0.50 改整块落位口径后，同形状互换会让
     * 「哪块」和「哪块该去哪」脱钩，所以这里必须按槽位而不是按 id 来判。 */
    function pickHintPiece() {
      var lv = LEVELS[state.levelIdx], i, st, p, covered = [];
      for (i = 0; i < lv.solution.length; i++) covered[i] = slotCovered(lv.solution[i]);
      for (i = 0; i < lv.solution.length; i++) {
        if (covered[i]) continue;
        st = lv.solution[i]; p = pieceOf(st.id);
        if (!p || !p.onBoard) return st.id;
      }
      for (i = 0; i < lv.solution.length; i++) {
        if (covered[i]) continue;
        st = lv.solution[i]; p = pieceOf(st.id);
        if (!p || !pieceFit(p)) return st.id;
      }
      for (i = 0; i < lv.solution.length; i++) {
        if (covered[i]) continue;
        return lv.solution[i].id;
      }
      return null;                      // 所有槽位都被占满（理论上已判定通关）
    }

    function handleOverlayDown(x, y) {
      var h = hitTest(x, y);
      if (h && h.id) { state.press = h.id; }
      else if (state.overlay === 'qhint') {
        /* v0.70：点遮罩关掉也算"付过钱查过这一块"，别让钉住项跟着浮层一起没了 */
        if (state.qhint && state.qhint.id) rememberPin(state.qhint.id);
        state.overlay = null; state.qhint = null;
      }
      else if (state.overlay === 'settings') { /* 点遮罩不关闭，避免误触 */ }
      /* v0.42：按在邀请列表视口里 → 起一个拖动会话。按在行内按钮上也起，
       * 但移动超过阈值就会 turn 成滑动（见 onMove），不会既滑又点。 */
      if (state.overlay === 'invite') {
        var L0 = state.inviteList;
        if (L0 && x >= L0.x && x <= L0.x + L0.w && y >= L0.y && y <= L0.y + L0.h) {
          state.scrollDrag = { y0: y, s0: state.inviteScroll || 0, moved: false };
        }
      }
      /* v0.119：按在榜单列表视口里 → 起滑动会话。只认列表区，别的地方（页签、
       * 常驻卡、关闭按钮）照旧走点击，否则「想点页签却先触发了一次滚动」。
       * v0.120：好友榜也走这条 —— 但它的行数 / 夹取 / 滚动条都在子域里，
       * 主域只转发手指位移（kind:'frank'）。 */
      if (state.overlay === 'rank') {
        var V = rankView();
        var inView = x >= V.x && x <= V.x + V.w && y >= V.y && y <= V.y + V.h;
        if (state.rankTab === 1 && inView) {
          state.scrollDrag = { kind: 'frank', y0: y, lastY: y, moved: false };
        } else if (state.rankScrollMax > 0 && inView) {
          state.scrollDrag = { kind: 'rank', y0: y, s0: state.rankScroll || 0, moved: false };
        }
      }
    }
    function handlePageDown(x, y) {
      var h = hitTest(x, y);
      if (h && h.id) state.press = h.id;
      /* v0.50：按在关卡网格视口里 → 起一个纵向滑动会话。
       * 手指移动超过 10px 就转成滚动，并取消这次点击（见 onMove）。 */
      if (state.page === 'levels') {
        var V = state.lvView;
        if (V && x >= V.x && x <= V.x + V.w && y >= V.y && y <= V.y + V.h) {
          state.scrollDrag = { kind: 'levels', y0: y, s0: state.lvScroll || 0, moved: false };
        }
      }
    }
    /* 板件的内切圆半径 / 外接圆半径（世界单位）。
     * (p.x,p.y) 就是质心（LOCAL 以质心为原点），直接量质心到边/顶点的距离。 */
    function pieceRadii(p) {
      var poly = piecePoly(p);
      var inr = Infinity, circ = 0;
      for (var i = 0; i < poly.length; i++) {
        var a = poly[i], b = poly[(i + 1) % poly.length];
        var d = G.distPtSeg([p.x, p.y], a, b);
        if (d < inr) inr = d;
        var dv = Math.hypot(a[0] - p.x, a[1] - p.y);
        if (dv > circ) circ = dv;
      }
      return { inr: inr, circ: circ };
    }
    /* v0.3.2 B1 旋转手柄锚点：取局部多边形离质心最远的顶点，沿质心→该顶点方向
     * 外移 handleOut（设计 px）。锚点定义在局部坐标上，再走与板件相同的
     * R(dAngle)·F(dFlipped) 变换 —— 旋转/翻转时手柄自然跟着走；
     * 外移量保证热区内缘落在质心拖拽区之外，质心归还拖拽。 */
    function handleLocal(p) {
      var L = LOCAL[p.id], v = L[0], bd = -1, i, d;
      for (i = 0; i < L.length; i++) {
        d = L[i][0] * L[i][0] + L[i][1] * L[i][1];
        if (d > bd) { bd = d; v = L[i]; }
      }
      var len = Math.sqrt(bd) || 1;
      var out = C.GESTURE.handleOut / WS;   // 设计 px → 世界单位
      return [v[0] + v[0] / len * out, v[1] + v[1] / len * out];
    }
    function handleWorld(p) {
      return G.toWorld([handleLocal(p)], {
        x: p.x, y: p.y, angle: p.dAngle, flipped: p.dFlipped
      })[0];
    }
    function handleDesign(p) {
      var w = handleWorld(p);
      return [w2d(w[0]), h2d(w[1])];
    }

    function handlePlayDown(x, y) {
      var h = hitTest(x, y);
      if (h && h.kind === 'btn') { state.press = h.id; return; }
      if (state.win) return;
      var wx = d2w(x), wy = d2wy(y);
      /* v0.3.2 B1：手柄命中优先于「最近板件」—— 已选中+已上板的板件先独立判
       * 角上手柄热区，命中即进 rotate。即使手柄压在邻板上也能点中。
       *
       * v0.117：**点在板身里就以板身为准**，不再被手柄抢走。
       * 用户 12/10 第 3 条「快速双击板子还是没触发翻面」有两个原因，这是第二个：
       * 手柄热区半径 44 设计 px，而手柄圆心只沿顶点外移 22 —— 圆的内半边整个压在
       * 板身上。双击时两下只要落在板子靠角的区域，第一下被当成「点手柄」进了旋转，
       * lastTap 当场清空（旧注释写的是「手柄旋转不参与双击配对」），翻面自然不触发。
       * 现在只认「圆心那一圈露在板身外的地方」点手柄；板身内的点一律按板件处理。
       * 想转 45° 还有底部 ↻ 按钮和绕圈手势，不会因此转不了。 */
      if (state.selId) {
        var hp = pieceOf(state.selId);
        if (hp && hp.onBoard) {
          var hd = handleDesign(hp);
          var inBody = G.pointInPoly([x, y], piecePolyDesign(hp));
          if (!inBody && Math.hypot(x - hd[0], y - hd[1]) <= C.GESTURE.handleRadius) {
            hp.grabT = 1; hp.rot = null; state.selId = hp.id;
            state.drag = { id: hp.id, mode: 'rotate', fromHandle: true,
              baseAngle: hp.angle, acc: 0,
              lastA: Math.atan2(wy - hp.y, wx - hp.x),
              startX: x, startY: y };
            state.lastTap = null;   // v0.4 A1：进入手柄旋转，清空双击配对
            env.audio.play('sfx_pick');
            return;
          }
        }
      }
      /* 找板 v0.9：托盘改成散放后板件会互相压住，命中规则必须与绘制顺序一致 ——
       * 循环顺序 = 绘制顺序 = 后画在上层，所以「最后一个命中的」就是玩家看见的那块。
       * 旧版取「质心最近」，重叠时会选中被压住的下层板，是这次改动引入的新坑。 */
      var best = null, bestBoard = null;
      for (var i = 0; i < state.pieces.length; i++) {
        var p = state.pieces[i];
        var poly = p.onBoard ? piecePolyDesign(p) : trayPoly(p);
        if (!G.pointInPoly([x, y], poly)) continue;
        var sp0 = p.onBoard ? null : SLOT_POS[p.slot];
        var cx0 = p.onBoard ? w2d(p.x) : sp0.x;
        var cy0 = p.onBoard ? h2d(p.y) : sp0.y;
        var hit0 = { p: p, d: 0, sp: sp0, cx: cx0, cy: cy0 };
        /* v0.50：棋盘上的板按叠放层次取最上面那块；托盘板仍按绘制顺序取最后一块。 */
        if (p.onBoard) {
          if (!bestBoard || (p.z || 0) >= (bestBoard.p.z || 0)) bestBoard = hit0;
        } else {
          best = hit0;
        }
      }
      if (bestBoard) best = bestBoard;
      if (!best) {
        /* 兜底：细长/尖角块纯多边形命中太窄（小三角只有 91px 宽），
         * 托盘再给「质心 44px 内」一层圆形热区；已上板的板不参与（避免误选远处板）。 */
        for (var i2 = 0; i2 < state.pieces.length; i2++) {
          var p2 = state.pieces[i2];
          if (p2.onBoard) continue;
          var sp2 = SLOT_POS[p2.slot];
          var d2 = Math.hypot(x - sp2.x, y - sp2.y);
          if (d2 <= C.LAYOUT.MIN_HIT / 2 && (!best || d2 < best.d)) {
            best = { p: p2, d: d2, sp: sp2, cx: sp2.x, cy: sp2.y };
          }
        }
      }
      if (!best) { state.selId = null; return; }
      var pc = best.p;
      state.selId = pc.id;
      pc.grabT = 1;
      pc.rot = null;
      /* v0.50：一碰就提到最上层 —— 后放的在上面，正在操作的永远看得见。
       * 旧版按 DS.pieceOrder 固定层级，小三角放到大三角上会被直接盖没。 */
      raisePiece(pc);
      // v0.3.2 B1：手柄判定已前置到 best 循环之前；这里只留原始拖拽/环形手势。
      if (!pc.onBoard) {
        // 从托盘拿起：托盘与棋盘同尺度，按抓取点偏移落到棋盘，板不会跳位置
        pc.onBoard = true;
        pc.x = wx - (x - best.cx) / WS;
        pc.y = wy - (y - best.cy) / WS;
        clampToBoard(pc);
        state.drag = { id: pc.id, offX: (x - best.cx) / WS, offY: (y - best.cy) / WS, moved: false, fromTray: true, mode: 'drag', downX: x, downY: y };
      } else {
        /* v0.3 A5 环形手势：抓取起点在质心外围环形区（半径 > 内切圆）→ 绕圈旋转；
         * 板内起点仍是拖拽，互不干扰。
         * 环内界取 max(内切圆, 0.55×外接圆)：对细长块（平行四边形）只用内切圆
         * 会让整块几乎都是旋转区、拖不了，故取两者较大值，仍满足「>内切圆」。 */
        var rr = pieceRadii(pc);
        var dC = Math.hypot(wx - pc.x, wy - pc.y);
        var ringInner = Math.max(rr.inr, rr.circ * 0.55);
        if (dC > ringInner) {
          state.drag = { id: pc.id, mode: 'rotate', baseAngle: pc.angle, acc: 0,
            lastA: Math.atan2(wy - pc.y, wx - pc.x) };
        } else {
          state.drag = { id: pc.id, offX: wx - pc.x, offY: wy - pc.y, moved: false, fromTray: false, mode: 'drag', downX: x, downY: y };
        }
      }
      env.audio.play('sfx_pick');
    }

    /* ---------------- v0.117 触感 ----------------
     * 用户 12/10 第 2 条：「震动可以在设置中关闭，新增关闭震动的功能」。
     * 所有震动（吸附/旋转吸附/失败重震）统一走这里：
     *   · 设置里关掉就**一次都不震**（吸附本身不受影响）；
     *   · 顺带限流 90ms —— 拖动时一块板会连续跨过几个候选，不加限流会震成一串；
     *   · force 只给「失败」这种必须给出的重震用，绕开限流。
     * 平台实现见 game.js：小游戏 wx.vibrateShort，网页 navigator.vibrate。 */
    function haptic(ms, force) {
      if (!state.settingsHaptics) return false;
      var t = nowMs();
      if (!force && t - (state.hapticAt || 0) < 90) return false;
      state.hapticAt = t;
      if (env.vibrate) { try { env.vibrate(ms); } catch (e) {} }
      return true;
    }

    /* ---------------- 音频 ---------------- */
    function applyAudio() {
      env.audio.setEnabled(state.settingsFx, state.settingsBgm);
    }

    /* ---------------- 每帧更新 ---------------- */
    function nowMs() { return Date.now(); }

    function update(dt) {
      state.time += dt;
      state.dt = dt;                // v0.27：供背景粒子层按真实帧间隔推进
      /* v0.77 启动页：显示值平滑追赶真实进度。
       * v0.117（用户 12/10 第 1 条「加载页很快就过了，很不真实」）：
       *   显示值 = min(真实进度, 已过时间 / minMs)。
       *   · 真实进度 bt.p 由平台层按阶段逐块回报（game.js loadArt），
       *     **显示值永远不超过它** —— 没加载完的格子一格都不会先亮；
       *   · 时间闸只管「不许太快」：资源 200ms 就全到齐时，条按 2.2 秒走完，
       *     这就把「一瞬到底 + 干等 1.4s」变成「一直在动、动完就进」。
       *   到 100% 后再停 tailMs，让 100% 这一帧能被看见。 */
      if (state.page === 'boot') {
        var bt = state.boot;
        var BA = C.BOOT_ART || {};
        var minMs = BA.minMs || 2200, tailMs = BA.tailMs || 320;
        bt.t += dt;
        bt.real += dt;
        var gate = Math.min(1, bt.t / minMs);
        var want = Math.min(1, bt.p, gate);
        bt.view += (want - bt.view) * Math.min(1, dt / 90);
        if (bt.view < 0.0004) bt.view = 0;
        if (bt.ended && bt.t >= minMs) {
          bt.doneT = (bt.doneT || 0) + dt;
          /* v0.118：出口交给 bootLanding() —— 带分享卡参数进来时它直接开那一关，
           * 否则照旧 go('home')。切页仍然只有这一个触发点。 */
          if (bt.doneT >= tailMs) { bt.view = 1; bootLanding(); }
        }
      }
      /* v0.48：失败动画的本地时钟，只在复活弹层打开时走。
       * 关掉弹窗就停；下次失败由 failLevel() 重新归零。 */
      if (state.overlay === 'fail') state.failT = (state.failT || 0) + dt;
      /* v0.15：在线时长记账（只在前台；切后台由 init 里的 onHide 停表） */
      onlineTick(dt);
      if (state.page === 'play' && state.running && !state.overlay && !state.win) {
        state.elapsed += dt / 1000;
        /* v0.5 A：倒计时递减 → 映射生命值；归零即失败
         * v0.21：教学关冻结倒计时（freezeTimer）。新手第一关还要边学边拼，
         * 拿 90 秒逼他，只会让人在第一关就失败退游；这也是参考视频的做法。 */
        var tutFreeze = !!(state.tut && C.TUTORIAL.freezeTimer);
        if (state.timeLeft > 0 && !tutFreeze) {
          state.timeLeft = Math.max(0, state.timeLeft - dt / 1000);
          state.hearts = heartsOf(state.timeLeft, state.timeLimit || 1);
          if (state.timeLeft <= 0) failLevel();
        }
        /* v0.21 教学：每帧看"下一块还差什么"，全部放对就自动收尾 */
        if (state.tut) {
          state.tut.t += dt;
          var tstep = tutStep();
          /* 教"转"的时候先把那块选中 —— 旋转手柄只有选中才出现，
           * 不替玩家选上，他看到的就只是一句"拖住小圆点"，而小圆点根本不在。 */
          if (tstep && tstep.kind === 'rot' && state.selId !== tstep.id && !state.drag) {
            state.selId = tstep.id;
          }
          /* v0.24.1：只有"棋盘已经建好"时才允许判定教学完成。
           * tutStep() 在 solution 里的块一块都匹配不上时也会返回 null（找不到就 continue），
           * 若不卡这一道，教学会在第一帧被当作"全部放对"，静默收尾 —— 玩家看到的就是
           * "第 1 关教学莫名其妙没有了"。
           * v0.25：收尾只关本次教学，不落档；下次是否再教由"第 1 关通没通关"决定。 */
          var tutReady = state.pieces && state.pieces.length === DS.pieceOrder.length;
          /* v0.106：白纸模式的教学**不自动收尾** —— 示意卡要一直挂到通关或点跳过。
           * 托盘模式（旧教学）仍按「三步做完就收」，它的指令是逐块指路的，指完自然结束。 */
          if (!tstep && tutReady && !state.free) {
            state.tut = null;
          }
        }
      }
      if (state.toast) { state.toast.t += dt; if (state.toast.t > 1600) state.toast = null; }
      if (state.adSim) {
        state.adSim.t += dt;
        if (state.adSim.t >= C.ECON.adSimMs) adFinish();
      }
      if (state.fade < 1) state.fade = Math.min(1, state.fade + dt / C.ANIM.pageFade);
      state.pageT += dt;
      // BGM 压低：结算面板出现时 0.30→0.18，让 sfx_win 露出来；关闭后回 0.30
      /* v0.125：真激励视频播放期间也压低 —— 广告是原生全屏，游戏音乐继续响会很吵
       * （微信不会替我们暂停背景音乐）。state.adWait 只在「等广告回调」期间非空。 */
      var wantDuck = state.overlay === 'result' || !!state.adWait;
      if (wantDuck !== state.bgmDuck) {
        state.bgmDuck = wantDuck;
        if (env.audio.duck) env.audio.duck(wantDuck);
      }
      /* v0.66：白纸模式的自动判定时钟与差异图停留。
       * v0.131：去掉 `state.running` —— 只要人还在这一页、盘面没封，排期就该走完。
       * 浮层打开期间仍然不推进（玩家此刻碰不到板子，判了也只是白弹一句）。 */
      if (state.free && state.page === 'play' && !state.win && !state.overlay) {
        if (state.autoT > 0) {
          state.autoT -= dt;
          if (state.autoT <= 0) { state.autoT = 0; autoJudge(); }
        }
      }
      if (state.diffT > 0) state.diffT = Math.max(0, state.diffT - dt);
      if (state.msgT > 0) state.msgT -= dt;
      if (state.overlapT > 0) state.overlapT -= dt;
      if (state.covT < 1) {
        state.covT = Math.min(1, state.covT + dt / C.ANIM.progressTween);
        var e = G.easeOutCubic(state.covT);
        state.cov = state.covFrom + (state.covTo - state.covFrom) * e;
      }
      for (var i = 0; i < state.pieces.length; i++) {
        var p = state.pieces[i];
        if (p.rot) {
          p.rot.t = Math.min(1, p.rot.t + dt / (p.rot.dur || C.ANIM.rotate));
          var e2 = G.easeOutQuint(p.rot.t);
          p.dAngle = p.rot.from + (p.rot.to - p.rot.from) * e2;
          if (p.rot.t >= 1) { p.dAngle = p.rot.to; p.rot = null; afterTransform(p); }
        }
        if (p.flip) {
          p.flip.t = Math.min(1, p.flip.t + dt / C.ANIM.flip);
          if (p.flip.t >= 0.5 && p.flipped === p.dFlipped) p.dFlipped = !p.dFlipped;
          if (p.flip.t >= 1) { p.flipped = p.dFlipped; p.flip = null; afterTransform(p); }
        }
        if (p.pulse > 0) p.pulse = Math.max(0, p.pulse - dt / C.SNAP.pulseMs);
        if (p.ring > 0) p.ring = Math.max(0, p.ring - dt / C.SNAP.ringMs);
        if (p.grabT > 0) p.grabT = Math.max(0, p.grabT - dt / C.ANIM.grab);
        if (p.breathe > 0) p.breathe = (p.breathe + dt / C.SNAP.breatheMs) % 1;
        if (p.shake > 0) p.shake = Math.max(0, p.shake - dt);
        if (p.drawOff) {
          p.drawOff.t += dt;
          if (p.drawOff.t >= p.drawOff.dur) p.drawOff = null;
        }
      }
      /* v0.92：state.flower 现在只是花瓣/蝴蝶的**计时器**（花流绘制本体已删）。
       * 到点必须把 petalScene 一起扔掉 —— 旧版只清计时器，场景对象会一直挂着，
       * 虽然绘制入口 gate 在 state.flower 上看不见，但 _debug.petalCount() 永远非 0，
       * 下一局进场前也白占着 30 多个对象。 */
      if (state.flower) {
        state.flower.t += dt;
        if (state.flower.t > C.WIN_FX.petalTotal) {
          state.flower = null;
          state.petalScene = null;
        }
      }
      if (state.winFx) {
        state.winFx.t += dt;
        if (state.winFx.t > C.WIN_FX.life) state.winFx = null;
      }
      if (state.win) {
        state.win.t += dt;
        /* 通关后响一声人声。
         * v0.97 这个点是「红勾第二笔落点」；v0.98 勾去掉了，但 430ms 仍是好位置 ——
         * 0.44s 的 Yes! 正好在 900ms 结算面板压上来之前说完。
         * v0.111（用户 12/8）：按星级分开 —— 三星给「Perfect!」，两星及以下仍是「Yes!」。
         * v0.112（用户 12/8）：Perfect! 换成 Emma 音色（更欢快），时长 633 → 455ms，
         *   起播点从 260 回到 430 —— 430 + 455 = 885ms，仍在面板 900ms 之前。
         * 只认 state.result.stars（结算前已经算好）；拿不到星级就退回 Yes!。
         * 在这里判、不在 render 里：update 每帧只走一次，跳帧也只在越线那一帧播。 */
        var vStars = state.result ? (state.result.stars | 0) : 0;
        var vPerfect = vStars >= 3 && (C.WIN_CHECK && C.WIN_CHECK.perfectAt != null);
        var vAt = vPerfect ? C.WIN_CHECK.perfectAt
          : ((C.WIN_CHECK && C.WIN_CHECK.yesAt) || 0);
        if (!state.winYesDone && state.win.t >= vAt) {
          state.winYesDone = true;
          env.audio.play(vPerfect ? 'sfx_perfect' : 'sfx_yes');
        }
        if (state.win.t > C.ANIM.winShrink + C.ANIM.winDelay && !state.overlay) {
          state.overlay = 'result';
          state.resT = 0;
          state.starShown = 0;
          state.coinSfxDone = false;   // v0.92：新的一盘结算，巧币音重新允许播一次
          warmAd('coin10');            // v0.126：结算页「×10」那一条先拉
        }
      }
      if (state.overlay === 'result') {
        state.resT += dt;
        if (state.mulFx) state.mulFx.t += dt;
        var n = Math.min(3, Math.floor(state.resT / C.ANIM.starStep));
        state.starShown = state.result ? Math.min(state.result.stars, n) : 0;
        /* v0.92：奖励数字开始走字的同时补一声巧币音（用户要求 ③ 的「音效」）。
         * 放在这里而不是 render 里：render 会因为跳帧/重绘被多次调用，
         * 而这一步每帧只走一次，用 resT 越过起点来判定就天然只播一次。 */
        var cAt0 = C.WIN.rewardAnimAt == null ? 260 : C.WIN.rewardAnimAt;
        if (!state.coinSfxDone && state.resT >= cAt0) {
          state.coinSfxDone = true;
          if (state.result && state.result.gain > 0) env.audio.play('sfx_coin');
        }
      }
      if (state.overlay === 'rank') {
        state.rankT += dt;
        /* v0.65：排行榜是静态页，不做入场动画 → 平时一帧都不重绘（交给跳帧）。
         * 只有本周榜的倒计时每分钟要跟着走，才置一次 dirty。 */
        if (Date.now() - state.rankTickAt > 60000) {
          state.rankTickAt = Date.now();
          state.dirty = true;
          if (state.rankTab === 2 && state.rankMeta.nextResetAt &&
              Date.now() > state.rankMeta.nextResetAt) cloudRank(2);
        }
      }
      /* v0.66：白纸模式不走这条 —— free 模式的提示是「题目浮层」（state.qhint），
       * 由玩家自己点「知道了」关闭。这里那套「目标槽被填上就自动收起」的判据
       * （slotCovered）在自由拼里没有意义；加守卫也防止将来有人往 free 模式
       * 塞 state.hint 时被这套旧逻辑悄悄清掉。 */
      if (!state.free && state.hint) {
        /* v0.20：没有计时器了 —— 提示一直亮着，直到被指的那个位置真的被填上。
         * 放对就收工（不自动改指下一块：一次购买只换一步指引，
         * 否则买一次就能一路看完整关解法）。
         * v0.50：判定从「和标准解逐位对齐」改成「整块落位」。
         * v0.51：结束条件从「被圈的那块落位」改成「目标槽位被填上」——
         * 同形状的板可以互换（T1↔T2、T4↔T5），被圈的那块可能早就落在别的槽上，
         * 按旧口径买了提示会瞬间消失、什么也看不到。 */
        var hsH = null, lvH = LEVELS[state.levelIdx];
        for (var qh = 0; qh < lvH.solution.length; qh++) {
          if (lvH.solution[qh].id === state.hint.id) hsH = lvH.solution[qh];
        }
        if (!hsH) state.hint = null;
        else if (slotCovered(hsH)) state.hint = null;
      }
      if (state.press) state.pressT += dt;
      /* v0.4 A2：长按翻转已彻底移除——翻转改为 pointerup 后判定的「双击」，
       * 不再在按住时段触发，根除「想拖动却被翻面」的真机问题（见规格 §1 根因）。 */
    }

    /* ---------------- 绘制基础 ---------------- */
    function rr(x, y, w, h, r) {
      r = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.arcTo(x + w, y, x + w, y + r, r);
      ctx.lineTo(x + w, y + h - r);
      ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
      ctx.lineTo(x + r, y + h);
      ctx.arcTo(x, y + h, x, y + h - r, r);
      ctx.lineTo(x, y + r);
      ctx.arcTo(x, y, x + r, y, r);
      ctx.closePath();
    }
    /* v0.106：圆角矩形**追加**到当前路径（不 beginPath）。
     * rr 每次都会 beginPath，画不出「一条路径里好几个圆角块」——
     * 而白色小手要靠「几块合成一条路径一次 fill」才不会有块缝（见 drawHandPointer）。 */
    function carr(x, y, w, h, r) {
      r = Math.min(r, w / 2, h / 2);
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.arcTo(x + w, y, x + w, y + r, r);
      ctx.lineTo(x + w, y + h - r);
      ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
      ctx.lineTo(x + r, y + h);
      ctx.arcTo(x, y + h, x, y + h - r, r);
      ctx.lineTo(x, y + r);
      ctx.arcTo(x, y, x + r, y, r);
      ctx.closePath();
    }
    function shadow(blur, dy, color) {
      /* v0.62：低端机关阴影（Canvas2D 的 shadowBlur 是 CPU 高斯模糊），中端减半 */
      ctx.shadowBlur = qShadow(blur); ctx.shadowColor = color; ctx.shadowOffsetY = dy;
    }
    function noShadow() { ctx.shadowBlur = qShadow(0); ctx.shadowColor = 'transparent'; ctx.shadowOffsetY = 0; }

    /* ---------------- v0.49：内容面配对字色 ----------------
     * 排行榜行、页签、设置页资料卡都有一层「内容面」：面是主题给的，
     * 字如果还直接拿 COL.text，就会在浅面 + 白字的组合下消失。
     * 这里按实际叠色后的 luminance 选对比度更高的一支，既能跟随主题，
     * 也能在旧包/异常皮肤把面渲染成浅色时自动落回深墨字。 */
    function rgbOf(c) {
      if (!c) return null;
      c = String(c).trim();
      var m;
      if (c.charAt(0) === '#') {
        var h = c.slice(1);
        if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
        if (h.length !== 6) return null;
        return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 };
      }
      m = c.match(/^rgba?\(([^)]+)\)$/i);
      if (!m) return null;
      var p = m[1].split(',');
      if (p.length < 3) return null;
      return { r: +p[0], g: +p[1], b: +p[2], a: p.length > 3 ? +p[3] : 1 };
    }
    function overRgb(fg, bg) {
      if (!fg) return bg;
      if (!bg) return fg;
      var a = Math.max(0, Math.min(1, fg.a == null ? 1 : fg.a));
      return {
        r: fg.r * a + bg.r * (1 - a),
        g: fg.g * a + bg.g * (1 - a),
        b: fg.b * a + bg.b * (1 - a),
        a: 1
      };
    }
    function relLum(c) {
      function ch(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
      return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
    }
    function contrastOf(a, b) {
      var la = relLum(a), lb = relLum(b);
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    }
    /* bg 叠在 base 上的实际颜色；再把候选字色逐个比对比度，取最高的一支。
     * 任何解析失败都退回第一个候选，绝不返回 undefined 让 canvas 吞掉文字。 */
    function bestInk(bg, base, inks) {
      var b = rgbOf(base) || { r: 255, g: 255, b: 255, a: 1 };
      var layer = overRgb(rgbOf(bg), b);
      var best = (inks && inks[0]) || COL.text, bestC = -1;
      for (var i = 0; inks && i < inks.length; i++) {
        var ink = inks[i];
        if (!ink) continue;
        var c = contrastOf(layer, rgbOf(ink) || b);
        if (c > bestC) { bestC = c; best = ink; }
      }
      return best;
    }
    /* 内容面（surface / surfaceHi）与卡片的组合。sub=true 用次级字色候选。 */
    function inkOnSurface(highlight, sub) {
      var page = rgbOf(COL.bg || '#000000') || { r: 0, g: 0, b: 0, a: 1 };
      var card = overRgb(rgbOf(COL.card || '#FFFFFF'), page);
      var face = highlight ? COL.surfaceHi : COL.surface;
      var main = sub ? (COL.textOnSurface || COL.textSub) : (COL.textOnSurface || COL.text);
      return bestInk(face, 'rgb(' + Math.round(card.r) + ',' + Math.round(card.g) + ',' + Math.round(card.b) + ')',
        [main, sub ? COL.textSub : COL.text, COL.inkOnLight || '#202A36']);
    }

    function text(str, x, y, size, color, align, weight, disp) {
      ctx.font = font(size, weight, disp);
      ctx.fillStyle = color;
      ctx.textAlign = align || 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(str, x, y);
    }
    /* v0.76：带描边的展示字（木牌标题 / 大号关卡名）。
     * 先描一圈深色再填字，压在木纹或暖色底上都能立住 —— 参考图的标题就是这种「印上去」的质感。 */
    function textOutlined(str, x, y, size, color, outline, lw, align, weight) {
      ctx.font = font(size, weight || '700', true);
      ctx.textAlign = align || 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      if (outline && lw) {
        ctx.lineWidth = lw;
        ctx.strokeStyle = outline;
        ctx.strokeText(str, x, y);
      }
      ctx.fillStyle = color;
      ctx.fillText(str, x, y);
    }
    /* v0.14：按最大宽度截断（昵称最长 12 字，长名字不能压到右边的「改昵称」） */
    function textFit(str, x, y, size, color, align, weight, maxW) {
      var s = String(str === undefined || str === null ? '' : str);
      if (maxW && ctx.measureText) {
        ctx.font = font(size, weight);
        if (meas(s) > maxW) {
          while (s.length > 1 && meas(s + '…') > maxW) s = s.slice(0, -1);
          s += '…';
        }
      }
      text(s, x, y, size, color, align, weight);
    }

    /* ---------------- v0.58 玫瑰花瓣 + 蝴蝶（替换原「鲜花绽放」） ----------------
     * 用户要求：彩带放慢、由少变多、更逼真；原来的程序化鲜花换成真实感的玫瑰花瓣 + 蝴蝶。
     *
     * 花瓣：玫瑰花瓣特有的「顶端小凹口 + 内卷暗面 + 边缘高光」三层画法，
     *       飘落时做 3D 翻面（水平缩放 = cos(flip)）、缓慢自转、左右轻摆。
     * 蝴蝶：前翅 + 后翅 + 身体 + 触角，翅面带翅斑与深色翅缘；翅膀开合用 scaleX 模拟，
     *       沿正弦轨迹游荡（不是直线平移），翅频 6~10Hz。
     * 只依赖 t，不写 hits，不参与判定。 */
    function fShade(hex, pct) {
      var n = parseInt(hex.slice(1), 16);
      var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
      r = Math.max(0, Math.min(255, Math.round(r * (1 + pct / 100))));
      g = Math.max(0, Math.min(255, Math.round(g * (1 + pct / 100))));
      b = Math.max(0, Math.min(255, Math.round(b * (1 + pct / 100))));
      return 'rgb(' + r + ',' + g + ',' + b + ')';
    }

    /* 单片玫瑰花瓣：局部坐标里花瓣朝 -Y，底端收在原点 */
    function drawRosePetal(c, x, y, size, rot, flip, alpha, hex) {
      if (alpha <= 0.01 || size <= 1) return;
      var fx = flip;
      /* 侧立时保留 12% 宽度：取 0 会让花瓣整帧消失（闪一下） */
      if (fx > -0.12 && fx < 0.12) fx = fx < 0 ? -0.12 : 0.12;
      var L = size, W = size * 0.80;
      /* 越接近侧立越透明 —— 真实的薄花瓣侧过来时本来就看不太见，
       * 不这样处理它会变成一道红色划痕，反而像渲染 bug。 */
      alpha *= 0.74 + 0.26 * Math.abs(fx);
      var lit = 0.70 + 0.30 * Math.abs(fx);          // 越侧立受光越少
      if (fx < 0) lit *= 0.88;                       // 背面暗一档
      c.save();
      c.translate(x, y);
      c.rotate(rot);
      c.scale(fx, 1);
      c.globalAlpha = alpha;
      /* ① 花瓣主体：两侧鼓起、顶端中间一个小凹口（玫瑰花瓣的关键特征） */
      c.beginPath();
      c.moveTo(0, 0);
      c.bezierCurveTo(-W * 0.74, -L * 0.20, -W * 0.94, -L * 0.62, -W * 0.42, -L * 0.94);
      c.quadraticCurveTo(-W * 0.24, -L * 0.83, -W * 0.11, -L * 0.97);   // 左波峰
      c.quadraticCurveTo(0, -L * 0.85, W * 0.11, -L * 0.97);            // 中间凹口
      c.quadraticCurveTo(W * 0.24, -L * 0.83, W * 0.42, -L * 0.94);     // 右波峰
      c.bezierCurveTo(W * 0.94, -L * 0.62, W * 0.74, -L * 0.20, 0, 0);
      c.closePath();
      c.fillStyle = fShade(hex, (lit - 1) * 100);
      c.fill();
      /* ② 内卷暗面：贴着左侧的一道月牙（不是从中间劈开 —— 那是"叶脉"不是卷边） */
      c.beginPath();
      c.moveTo(-W * 0.04, -L * 0.06);
      c.bezierCurveTo(-W * 0.50, -L * 0.26, -W * 0.66, -L * 0.62, -W * 0.38, -L * 0.90);
      c.bezierCurveTo(-W * 0.28, -L * 0.66, -W * 0.26, -L * 0.36, -W * 0.02, -L * 0.12);
      c.closePath();
      c.fillStyle = fShade(hex, (lit - 1) * 100 - 26);
      c.fill();
      /* ③ 边缘高光：顶端一条细弧，绒面质感 */
      c.beginPath();
      c.moveTo(-W * 0.30, -L * 0.92);
      c.quadraticCurveTo(0, -L * 0.80, W * 0.30, -L * 0.92);
      c.strokeStyle = fShade(hex, 26);
      c.lineWidth = Math.max(0.8, size * 0.05);
      c.stroke();
      c.restore();
    }

    /* 蝴蝶：flap ∈ [0,1]，1 = 翅膀完全展开，0 = 几乎合拢（侧看） */
    function drawButterfly(c, x, y, size, rot, flap, alpha, pal) {
      if (alpha <= 0.01) return;
      var open = 0.24 + 0.76 * flap;
      c.save();
      c.translate(x, y);
      c.rotate(rot);
      c.globalAlpha = alpha;
      for (var s = -1; s <= 1; s += 2) {
        c.save();
        c.scale(s * open, 1);
        /* 前翅 */
        c.beginPath();
        c.moveTo(size * 0.04, -size * 0.06);
        c.bezierCurveTo(size * 0.52, -size * 0.86, size * 1.06, -size * 0.66, size * 0.94, -size * 0.14);
        c.bezierCurveTo(size * 0.86, size * 0.10, size * 0.34, size * 0.12, size * 0.04, size * 0.02);
        c.closePath();
        c.fillStyle = pal.w1; c.fill();
        c.strokeStyle = pal.e; c.lineWidth = Math.max(0.9, size * 0.06); c.stroke();
        /* 后翅 */
        c.beginPath();
        c.moveTo(size * 0.03, size * 0.05);
        c.bezierCurveTo(size * 0.56, size * 0.16, size * 0.74, size * 0.56, size * 0.40, size * 0.88);
        c.bezierCurveTo(size * 0.14, size * 1.00, -size * 0.04, size * 0.62, -size * 0.02, size * 0.26);
        c.closePath();
        c.fillStyle = pal.w2; c.fill(); c.stroke();
        /* 翅斑 */
        c.beginPath();
        c.arc(size * 0.52, -size * 0.36, size * 0.15, 0, Math.PI * 2);
        c.fillStyle = pal.s; c.fill();
        c.restore();
      }
      /* 身体 + 触角 */
      c.beginPath();
      if (c.ellipse) c.ellipse(0, size * 0.10, size * 0.075, size * 0.46, 0, 0, Math.PI * 2);
      else c.arc(0, size * 0.10, size * 0.12, 0, Math.PI * 2);
      c.fillStyle = '#3A2A1E'; c.fill();
      c.beginPath();
      c.moveTo(0, -size * 0.32);
      c.quadraticCurveTo(-size * 0.30, -size * 0.70, -size * 0.46, -size * 0.88);
      c.moveTo(0, -size * 0.32);
      c.quadraticCurveTo(size * 0.30, -size * 0.70, size * 0.46, -size * 0.88);
      c.strokeStyle = '#3A2A1E';
      c.lineWidth = Math.max(0.7, size * 0.045);
      c.stroke();
      c.restore();
    }

    /* 通关瞬间的花瓣 / 蝴蝶剧本（v0.92：与彩带同样从屏幕顶部散落）
     * 旧版是「以图案中心为圆心向外炸开」：玩家看到的是画面正中突然冒出一团花瓣，
     * 正是用户 12 月 3 日反馈要改掉的那种「凭空出现」。现在起点全部在屏幕上方，
     * 只给一个很小的向下初速，让它们自己落进来。 */
    function makePetalScene(lv) {
      var Wd = C.DESIGN.w;
      var low = !!state.lowFps;
      var petals = [], i, n = low ? 16 : 28;
      for (i = 0; i < n; i++) {
        petals.push({
          x0: 20 + Math.random() * (Wd - 40),
          y0: -30 - Math.random() * 210,
          vx: (Math.random() - 0.5) * 70,
          size: 17 + Math.random() * 13,
          rot0: Math.random() * Math.PI * 2, spin: (Math.random() - 0.5) * 1.8,
          flip0: Math.random() * Math.PI * 2, flipV: 1.0 + Math.random() * 2.0,
          sway: Math.random() * Math.PI * 2, swayA: 10 + Math.random() * 18,
          swayF: 0.8 + Math.random() * 0.9,
          ci: (Math.random() * C.WIN_FX.petalColors.length) | 0,
          delay: Math.random() * 900
        });
      }
      /* 蝴蝶也从顶上放：横向大幅游荡 + 缓慢下沉，比花瓣慢、比花瓣少。 */
      var bfs = [], nb = low ? 3 : 5;
      for (i = 0; i < nb; i++) {
        bfs.push({
          delay: 120 + i * 260,
          x0: 70 + Math.random() * (Wd - 140),
          y0: -40 - Math.random() * 120,
          ax: 50 + Math.random() * 70, ay: 18 + Math.random() * 26,
          fx: 0.5 + Math.random() * 0.5, fy: 0.85 + Math.random() * 0.7,
          ph: Math.random() * Math.PI * 2,
          drop: 55 + Math.random() * 40,
          size: 18 + Math.random() * 8,
          rot0: (Math.random() - 0.5) * 0.5,
          flapHz: 6.2 + Math.random() * 3.4,
          pal: C.WIN_FX.butterfly[i % C.WIN_FX.butterfly.length]
        });
      }
      return { cx: Wd / 2, cy: 0, petals: petals, butterflies: bfs };
    }

    function drawPetalScene(t, low) {
      var sc = state.petalScene;
      if (!sc) return;
      var life = C.WIN_FX.petalTotal;
      var i, tt, a;
      for (i = 0; i < sc.petals.length; i++) {
        var p = sc.petals[i];
        tt = (t - p.delay) / 1000;
        if (tt <= 0) continue;
        /* 空气阻力模型：初速很快被吃掉，之后近匀速飘落（不是抛物线的石头）。
         * v0.92：终端落速 78 → 168 —— 起点在屏幕外，按 78px/s 要十几秒才飘出画面，
         * 等它走完用户早关了面板；168px/s 配 petalTotal 5.2s 正好"落完即消失"。 */
        var k = 1.6, vt = 168;
        var ek = 1 - Math.exp(-k * tt);
        var x = p.x0 + p.vx * ek / k + Math.sin(tt * p.swayF * 6.283 + p.sway) * p.swayA * Math.min(1, tt / 0.6);
        var y = p.y0 + (40 - vt) * ek / k + vt * tt;
        a = Math.min(1, tt / 0.12);
        if (t > life - 450) a *= Math.max(0, (life - t) / 450);
        if (a <= 0.01) continue;
        drawRosePetal(ctx, x, y, p.size, p.rot0 + p.spin * tt,
          Math.cos(p.flip0 + p.flipV * tt), a, C.WIN_FX.petalColors[p.ci]);
      }
      for (i = 0; i < sc.butterflies.length; i++) {
        var b = sc.butterflies[i];
        tt = (t - b.delay) / 1000;
        if (tt <= 0) continue;
        /* v0.92：蝴蝶改成「横向大幅游荡 + 缓慢下沉」，不再是原地往上飞 */
        var bx = b.x0 + Math.sin(tt * b.fx + b.ph) * b.ax + tt * 22;
        var by = b.y0 + b.drop * tt + Math.sin(tt * b.fy + b.ph * 1.7) * b.ay;
        a = Math.min(1, tt / 0.3);
        if (t > life - 450) a *= Math.max(0, (life - t) / 450);
        if (a <= 0.01) continue;
        drawButterfly(ctx, bx, by, b.size, b.rot0 + Math.sin(tt * 1.4 + b.ph) * 0.24,
          0.5 + 0.5 * Math.sin(tt * 6.283 * b.flapHz), a, b.pal);
      }
    }

    /* 主按钮 / 次按钮 / 工具按钮 */
    /* v0.76 高光胶囊：投影 → 竖向渐变主体 → 底部厚边 → 顶部椭圆高光 → 内侧奶油描边。
     * 五层都是纯 Canvas，不带图；按下时整体 dy=2，厚边跟着缩，手感仍然是「按下去一档」。 */
    /* ================= v0.92 通关特效：从屏幕顶部散落 =================
     * v0.55~v0.91 的彩带是「从图案中心向外炸开」：中心白光 + 两道扩散环 +
     * 四波扇形喷射。用户 12 月 3 日的原话是「不要给人感觉就是在屏幕中突然冒出来的，
     * 而是在屏幕顶部自然落下」。
     *
     * 改法：粒子起点全部放到屏幕上方（y = -40 ~ -220），只给一个小的向下初速，
     * 之后交给同一套「空气阻力 + 终端速度」模型 —— 它们从顶边落进来、穿过整个屏幕。
     * 中心白光与扩散圆环整段删除（那是"爆炸"的语言，正是用户要去掉的东西）。
     *
     * 波次仍保留（14→30→48→64 片，由少变多），但语义从「喷射强度」变成
     * 「下落的先后」：靠 delay 与起点高度一起拉开入画时刻，不会整排齐射。
     * 落完即止：WIN_FX.life 到点后 state.winFx 置空，没有循环、不再补发。 */
    function makeWinFx(lv) {
      var pal = [];
      DS.pieceOrder.forEach(function (id) { if (DS.pieces[id]) pal.push(DS.pieces[id].color); });
      pal = pal.concat(['#FFD93D', '#FF6B6B', '#4D96FF', '#6BCB77', '#B983FF', '#FF9F1C', '#FFFFFF']);
      var CF = C.WIN_FX, Wd = viewW(), X0 = viewX0();
      var parts = [], wv, i;
      for (wv = 0; wv < CF.waves.length; wv++) {
        var w = CF.waves[wv];
        /* v0.62：低帧率再减半，并按设备档位缩放（低端机 45%） */
        var n = qParticles(w.n * (state.lowFps ? 0.55 : 1));
        for (i = 0; i < n; i++) {
          parts.push({
            delay: w.at + Math.random() * (wv === 0 ? 120 : 420),
            x: X0 + 18 + Math.random() * (Wd - 36),
            y: -40 - Math.random() * (60 + wv * 46),
            vx: (Math.random() - 0.5) * 46,
            vy: 40 + Math.random() * 90,
            w: 7 + Math.random() * 6,
            h: 5 + Math.random() * 4,
            rot0: Math.random() * Math.PI * 2,
            spin: (Math.random() - 0.5) * 3.4,
            flip0: Math.random() * Math.PI * 2,
            flipV: 3.4 + Math.random() * 5.0,
            sway: Math.random() * Math.PI * 2,
            swayA: 11 + Math.random() * 20,
            swayF: 0.7 + Math.random() * 1.1,
            color: pal[(Math.random() * pal.length) | 0]
          });
        }
      }
      return { t: 0, parts: parts };
    }

    function drawWinFx() {
      var fx = state.winFx;
      if (!fx || state.reduceMotion) return;
      var t = fx.t / 1000;                 // 秒
      var CF = C.WIN_FX;
      var fadeAll = t > CF.fadeStart ? Math.max(0, 1 - (t - CF.fadeStart) / CF.fadeDur) : 1;
      if (fadeAll <= 0) return;
      var k = CF.drag, vt = CF.terminal;
      var H = DH() + 80;
      for (var i = 0; i < fx.parts.length; i++) {
        var p = fx.parts[i];
        var tt = t - p.delay / 1000;
        if (tt <= 0) continue;
        /* 空气阻力模型：初速很快被吃掉，之后近匀速飘落（不是抛物线的石头） */
        var ek = 1 - Math.exp(-k * tt);
        var x = p.x + p.vx * ek / k + Math.sin(tt * p.swayF * 6.283 + p.sway) * p.swayA * Math.min(1, tt / 0.7);
        var y = p.y + (p.vy - vt) * ek / k + vt * tt;
        if (y > H) continue;
        var rot = p.rot0 + p.spin * tt;
        var flip = p.flip0 + p.flipV * tt;
        var cf = Math.cos(flip);
        var acf = Math.abs(cf);
        var hh = p.h * Math.max(0.07, acf);
        /* 受光：正面 = 1，背面 = 0.86，侧立时整体压暗一档 */
        var lit = (0.70 + 0.30 * acf) * (cf < 0 ? 0.86 : 1);
        ctx.save();
        ctx.globalAlpha = fadeAll * (tt < 0.14 ? tt / 0.14 : 1) * 0.95;
        ctx.translate(x, y);
        ctx.rotate(rot);
        ctx.fillStyle = fShade(p.color, (lit - 1) * 100);
        ctx.fillRect(-p.w / 2, -hh / 2, p.w, hh);
        /* 折痕亮面：沿一侧长边压一条更亮的带 */
        ctx.fillStyle = fShade(p.color, (lit - 1) * 100 + 16);
        ctx.fillRect(-p.w / 2, -hh / 2, p.w, Math.max(0.6, hh * 0.38));
        /* 侧立时补纸边高光，避免"片状物凭空消失" */
        if (acf < 0.30) {
          ctx.strokeStyle = 'rgba(255,255,255,' + (0.55 * (1 - acf / 0.30)).toFixed(3) + ')';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(-p.w / 2, hh / 2);
          ctx.lineTo(p.w / 2, hh / 2);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    function glossBtn(x, y, w, h, tone, pressed, disabled) {
      var rad = h / 2, rim = C.BTN.rimW | 0, eh = C.BTN.edgeH | 0;
      var A = disabled ? '#F1E6D2' : tone.a,
        B = disabled ? '#E6D8BE' : tone.b,
        E = disabled ? '#D6C4A6' : tone.edge;
      ctx.save();
      if (!disabled) shadow(C.BTN.shadowBlur, C.BTN.shadowDy + (pressed ? -3 : 0), 'rgba(96,64,32,0.26)');
      rr(x, y, w, h, rad);
      ctx.fillStyle = B; ctx.fill();
      noShadow();
      ctx.save(); rr(x, y, w, h, rad); ctx.clip();
      ctx.fillStyle = grad('gb|' + Math.round(y) + '|' + Math.round(h) + '|' + A + B, function () {
        var g = ctx.createLinearGradient(0, y, 0, y + h);
        g.addColorStop(0, A); g.addColorStop(1, B);
        return g;
      });
      ctx.fillRect(x, y, w, h);
      /* 底部厚边：也是按下去的视觉锚 */
      ctx.fillStyle = E;
      ctx.fillRect(x, y + h - eh, w, eh + 2);
      /* 顶部玻璃光：竖向渐变，边缘自然消散（硬边椭圆放大后像贴了一块灰片） */
      ctx.fillStyle = grad('gl|' + Math.round(y) + '|' + Math.round(h) + A, function () {
        var g2 = ctx.createLinearGradient(0, y, 0, y + h * 0.66);
        g2.addColorStop(0, 'rgba(255,255,255,' + (C.BTN.glossA + 0.30) + ')');
        g2.addColorStop(0.52, 'rgba(255,255,255,' + (C.BTN.glossA * 0.42) + ')');
        g2.addColorStop(1, 'rgba(255,255,255,0)');
        return g2;
      });
      ctx.fillRect(x, y, w, h * 0.66);
      ctx.restore();
      /* 内侧奶油描边 */
      ctx.lineWidth = rim;
      ctx.strokeStyle = disabled ? 'rgba(255,255,255,0.5)' : tone.rim;
      rr(x + rim / 2, y + rim / 2, w - rim, h - rim, Math.max(2, rad - rim / 2));
      ctx.stroke();
      ctx.restore();
    }
    /* 按钮字：展示字体 + 深色字给一圈极淡亮边（像压印），浅色字给一圈深边（贴纸） */
    function btnText(str, x, y, size, ink, align, dark) {
      if (dark) {
        text(str, x, y, size, ink, align, '700', true);
      } else {
        textOutlined(str, x, y, size, ink, 'rgba(48,26,10,0.42)', 3, align, '700');
      }
    }
    function drawButton(b) {
      var pressed = state.press === b.id;
      var dy = pressed ? 2 : 0;
      var x = b.x - b.w / 2, y = b.y - b.h / 2 + dy;
      ctx.save();
      if (b.variant === 'primary' || b.variant === 'danger' || b.variant === 'ok' || b.variant === 'info') {
        var isDanger = b.variant === 'danger';
        var toneKey = b.variant === 'primary' ? 'primary' : b.variant;
        var tn = (C.BTN.tones && C.BTN.tones[toneKey]) || C.BTN.tones.primary;
        glossBtn(x, y, b.w, b.h, tn, pressed, !!b.disabled);
        var fg = b.disabled ? 'rgba(122,96,60,0.55)' : tn.ink;
        var darkInk = b.variant === 'primary' || b.variant === 'secondary';
        /* v0.59：b.iconInline —— 图标与文字测宽后**整体居中**。
         * 结算页 / 提示面板的「看视频」按钮宽 265~480，旧的「图标钉在左边 56px、
         * 文字居中」会在中间拉出一条空档，像两个不相干的东西。 */
        /* v0.92：b.cost —— 主按钮右侧标体力消耗：体力图标 + 「-N」。
         * 文字 + 图标 + 数字测宽后整体居中（和 iconInline 同一套算法），
         * 否则「下一关」三个字会被图标挤得偏左。cost=0 时照样画「-0」——
         * 重玩 / 教学关本来就不收体力，写 0 比不写更清楚。 */
        if (b.cost != null) {
          var csz = 28, cg1 = 11, cg2 = 5;
          ctx.save();
          ctx.font = font(b.size || 32, '700', true);
          var twc = ctx.measureText ? meas(String(b.label)) : 0;
          ctx.font = font(22, '700', true);
          var ctxt = '-' + b.cost, tcw = ctx.measureText ? meas(ctxt) : 24;
          ctx.restore();
          var totW = twc + cg1 + csz + cg2 + tcw;
          var cx0 = b.x - totW / 2;
          btnText(b.label, cx0, b.y + dy, b.size || 32, fg, 'left', darkInk);
          drawIcon('energy', cx0 + twc + cg1 + csz / 2, b.y + dy + 1, fg, 0.76);
          text(ctxt, cx0 + twc + cg1 + csz + cg2, b.y + dy + 1, 22, fg, 'left', '700');
        } else if (b.icon && b.iconInline) {
          var isz = 34, igap = 9;
          ctx.save(); ctx.font = font(b.size || 32, '700', true);
          var tw = ctx.measureText ? meas(String(b.label)) : 0;
          ctx.restore();
          var x0 = b.x - (isz + igap + tw) / 2;
          drawIcon(b.icon, x0 + isz / 2, b.y + dy, fg, b.iconScale || 0.95);
          btnText(b.label, x0 + isz + igap, b.y + dy, b.size || 32, fg, 'left', darkInk);
        } else if (b.icon) {
          drawIcon(b.icon, b.x - b.w / 2 + 56, b.y + dy, fg, 0.95);
          btnText(b.label, b.x + 18, b.y + dy, b.size || 32, fg, 'center', darkInk);
        } else {
          btnText(b.label, b.x, b.y + dy, b.size || 32, fg, 'center', darkInk);
        }
      } else if (b.variant === 'tool') {
        var dis = !!b.disabled;
        /* v0.35：对局页工具栏换成「糖果按钮」——五枚各自带柔光底色 + 6px 厚底边，
         * 按下去整体下移 2px，像捏了一颗软糖。图标用同色系深一档的墨色，
         * 只有提示（灯泡）按用户要求固定是黄色。
         * b.tone 为空时仍走原来的白卡样式（主页入口、返回按钮都是白卡，
         * 那里不能变 —— 它们是"导航"，不是"操作玩具"）。 */
        if (b.tone) {
          var tn = b.tone;
          /* v0.38：夜间护眼 —— 奶油糖果底色在深色页面里是全屏最亮的一块，
           * 护眼模式下换成同色系的深色糖（图标仍保留亮色 accent，语义不变）。 */
          var dkT = !!state.darkUi;
          var cx0 = b.x - b.w / 2, cy0 = b.y - b.h / 2 + dy;
          ctx.save();
          if (!dis) shadow(0, 7, dkT ? 'rgba(0,0,0,0.34)' : 'rgba(122,98,66,0.16)');
          rr(cx0, cy0, b.w, b.h, 30);
          ctx.fillStyle = grad('tone|' + Math.round(cy0) + '|' + Math.round(b.h) + '|' +
            (dis ? 'x' : 'n') + (dkT ? 'd' : 'l') + tn.bg1 + tn.bg2, function () {
            var tg = ctx.createLinearGradient(0, cy0, 0, cy0 + b.h);
            tg.addColorStop(0, dis ? (dkT ? '#2A313D' : '#F3E8D4') : tn.bg1);
            tg.addColorStop(1, dis ? (dkT ? '#232A35' : '#E8DAC2') : tn.bg2);
            return tg;
          });
          ctx.fill();
          noShadow();
          ctx.save(); rr(cx0, cy0, b.w, b.h, 30); ctx.clip();
          /* 底部厚边：糖果的"厚度"，也是按下的视觉锚 */
          ctx.fillStyle = dis ? (dkT ? '#1C222C' : '#DCCCAD') : tn.edge;
          ctx.fillRect(cx0, cy0 + b.h - 6, b.w, 9);
          /* 左上柔光 */
          if (ctx.ellipse) {
            ctx.beginPath();
            ctx.ellipse(b.x - b.w * 0.06, cy0 + 15, b.w * 0.30, 9, 0, 0, Math.PI * 2);
            ctx.fillStyle = dkT ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.6)'; ctx.fill();
          }
          ctx.restore();
          /* v0.76：糖果外套一圈深棕细描边 + 内侧奶油高光，和贴纸图标同一套语言 */
          ctx.lineWidth = 2.2;
          ctx.strokeStyle = dis ? 'rgba(150,128,98,0.30)' : 'rgba(104,72,40,0.30)';
          rr(cx0, cy0, b.w, b.h, 30); ctx.stroke();
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = dkT ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.55)';
          rr(cx0 + 3.5, cy0 + 3.5, b.w - 7, b.h - 7, 26.5); ctx.stroke();
          /* v0.85：提示按钮换成灯泡贴图后，1.16（=37px）在 120×100 的糖果里偏小，
           * 单独放大到 1.5（=48px）。其余工具图标仍是矢量，维持原尺寸。 */
          var artIc = C.ICON_ART && C.ICON_ART.enabled && C.ICON_ART.map[b.icon];
          drawIcon(b.icon, b.x, b.y + dy - 3,
            dis ? COL.disabledIcon : tn.ink, b.iconScale || (artIc ? 1.5 : 1.16));
          ctx.restore();
        } else {
          /* 导航类白卡（主页入口 / 返回）：奶油纸面 + 暖棕描边，与卡片同一套材质 */
          rr(x, y, b.w, b.h, 26);
          ctx.fillStyle = dis ? COL.disabledBg : COL.rim;
          ctx.fill();
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = dis ? COL.disabledBg : COL.cardEdge;
          ctx.stroke();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = 'rgba(255,255,255,0.7)';
          rr(x + 3.5, y + 3.5, b.w - 7, b.h - 7, 23);
          ctx.stroke();
          noShadow();
          // v0.4 A3：翻转按钮 tip 汉字已删除，图标恢复满尺寸居中（v0.3.2 布局）
          drawIcon(b.icon, b.x, b.y + dy,
            dis ? COL.disabledIcon : COL.text, b.iconScale || 1);
        }
        if (b.badge) {
          /* v0.3 A3 角标（右上角小圆 + 数字）。
           * v0.22：数字从"档号"变成"道具个数"，可能是两位数（囤了 12 个），
           * 圆会放不下 → 改成右上角胶囊，宽度跟着文字走，>99 收敛成 99+。
           * 描一圈白边，压在卡片色上也能分清边界。 */
          var bt = String(b.badge);
          if (b.badge > 99) bt = '99+';
          ctx.save();
          ctx.font = font(17, '700', true);
          var tw = ctx.measureText ? meas(bt) : 20;
          var bw2 = Math.max(32, tw + 16), bh2 = 32;
          var bcy = b.y - b.h / 2 + 6 + bh2 / 2 + (pressed ? 2 : 0);
          var bcx = b.x + b.w / 2 - 6 - bw2 / 2;
          /* v0.76：红盘 + 奶油外环 —— 参考图的角标都是这个做法，压在暖棕底上也不糊 */
          rr(bcx - bw2 / 2 - 2.5, bcy - bh2 / 2 - 2.5, bw2 + 5, bh2 + 5, (bh2 + 5) / 2);
          ctx.fillStyle = COL.rim;
          ctx.fill();
          rr(bcx - bw2 / 2, bcy - bh2 / 2, bw2, bh2, bh2 / 2);
          ctx.fillStyle = COL.danger || '#D2553C';
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = COL.dangerEdge || '#8C2A1B';
          ctx.stroke();
          ctx.restore();
          textOutlined(bt, bcx, bcy + 1, 17, '#FFF6E4', 'rgba(120,32,18,0.55)', 3, 'center', '700');
        }
      } else if (b.variant === 'ghost') {
        /* v0.8：结算页第三排「重玩 / 回列表」用的无底文字按钮，只保留点击热区 */
        text(b.label, b.x, b.y + dy, b.size || 22, pressed ? COL.text : COL.textSub, 'center', '500');
      } else {
        // secondary
        /* v0.65：b.pill —— 与主按钮同款胶囊半径（h/2）。
         * 复活弹窗的「巧币复活」要和上面的橙红「看视频复活」并排成一对，
         * 半径 20 的方胶囊 + h/2 的圆胶囊摆在一起，高度一样也像两种控件。 */
        var srad = b.h / 2;
        var secTone = (C.BTN.tones && C.BTN.tones.secondary) || C.BTN.tones.primary;
        glossBtn(x, y, b.w, b.h, secTone, pressed, !!b.disabled);
        // v0.8：secondary 也支持左侧图标（分享 / 排行榜），文字随之右移，避免压图标
        // v0.59：iconInline 与主按钮同口径 —— 图标 + 文字整体居中（提示面板的巧币按钮）
        var sfg = b.disabled ? COL.disabledIcon : secTone.ink;
        if (b.icon && b.iconInline) {
          var isz2 = 34, igap2 = 9;
          ctx.save(); ctx.font = font(b.size || 30, '700', true);
          var tw2 = ctx.measureText ? meas(String(b.label)) : 0;
          ctx.restore();
          var x2 = b.x - (isz2 + igap2 + tw2) / 2;
          drawIcon(b.icon, x2 + isz2 / 2, b.y + dy, sfg, b.iconScale || 0.95);
          btnText(b.label, x2 + isz2 + igap2, b.y + dy, b.size || 30, sfg, 'left', true);
        } else {
          if (b.icon) drawIcon(b.icon, x + 46, b.y + dy, sfg, 0.86);
          btnText(b.label, b.x + (b.icon ? 20 : 0), b.y + dy, b.size || 30,
            sfg, 'center', '500');
        }
      }
      ctx.restore();
    }

    /* v0.28 图标重设计：货币 / 道具 / 入口图标改成「彩色徽章」质感（渐变 + 高光 + 暗描边），
     * 工具图标（返回/旋转/翻转/关闭等）维持线性风格不动，避免破坏操作语义。
     * 所有图标只依赖传入 color，不写死皮肤色，换肤自然跟随。 */
    function badgeDisc(rad, c1, c2, edge) {
      /* v0.62：徽章在 translate/scale 后的局部坐标里画，渐变的坐标是常量 → 直接缓存 */
      var g = grad('bd|' + rad + '|' + c1 + c2 + (edge || ''), function () {
        var gg = ctx.createLinearGradient(-rad * 0.6, -rad, rad * 0.5, rad);
        gg.addColorStop(0, c1); gg.addColorStop(1, c2);
        return gg;
      });
      ctx.beginPath(); ctx.arc(0, 0, rad, 0, Math.PI * 2);
      ctx.fillStyle = g; ctx.fill();
      ctx.lineWidth = 2.4; ctx.strokeStyle = edge || 'rgba(0,0,0,0.18)'; ctx.stroke();
      ctx.beginPath(); ctx.arc(-rad * 0.28, -rad * 0.32, rad * 0.34, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.42)'; ctx.fill();
    }
    /* v0.76 贴纸描边：每个图标先画一遍「深棕描边层」，再画一遍「上色层」。
     * 22 个分支的形状一行都没改 —— 靠临时接管 ctx 的 stroke/fill：
     *   描边层：stroke 加宽后涂深棕；fill 改成「沿路径描一圈粗边」再涂深棕
     *   上色层：原样
     * 个别宿主不允许改写 ctx 方法时（赋值静默失败），stickerOK=false，
     * 直接退化成单遍上色 —— 只是没有描边，绝不会画错或画空。 */
    var iconPhase = 0;
    var stickerOK = null;
    function stickerPatch() {
      if (stickerOK !== null) return stickerOK;
      var oStroke = ctx.stroke, oFill = ctx.fill;
      var ST_OUT = (C.ICON && C.ICON.out) || 2.8;
      var ST_COLOR = (C.ICON && C.ICON.color) || 'rgba(74,46,26,0.92)';
      var pStroke = function () {
        if (iconPhase === 1) {
          var lw = ctx.lineWidth, ss = ctx.strokeStyle;
          ctx.lineWidth = (lw || 3) + ST_OUT * 2;
          ctx.strokeStyle = ST_COLOR;
          oStroke.call(ctx);
          ctx.lineWidth = lw; ctx.strokeStyle = ss;
          return;
        }
        oStroke.call(ctx);
      };
      var pFill = function () {
        if (iconPhase === 1) {
          var lw = ctx.lineWidth, ss = ctx.strokeStyle;
          ctx.lineWidth = ST_OUT * 2;
          ctx.strokeStyle = ST_COLOR;
          oStroke.call(ctx);
          ctx.lineWidth = lw; ctx.strokeStyle = ss;
          return;
        }
        oFill.call(ctx);
      };
      try {
        ctx.stroke = pStroke;
        ctx.fill = pFill;
        stickerOK = (ctx.stroke === pStroke && ctx.fill === pFill);
      } catch (e) { stickerOK = false; }
      return stickerOK;
    }
    function drawIcon(name, cx, cy, color, s, variant) {
      s = s || 1;
      /* v0.85：有美术图就直接贴图。矢量分支**一行没删**，图没加载到（或某天把
       * ICON_ART.enabled 关掉）就自动落回矢量，不会画空。
       * 贴图自带奶油圆底和深棕描边，所以跳过 sticker 双遍描边 —— 再描一圈会糊成黑边。
       * variant='off' 用于「未点亮」态（生命值掉格）：同一张图压到 32% 不透明，
       * 比换一张灰图更像"这颗心暗掉了"，也省一份资产。 */
      var IA = C.ICON_ART;
      var rec = IA && IA.enabled && IA.map[name];
      var art = rec && env.images && env.images[rec.key];
      if (art) {
        var side = (rec.size || 32) * s;
        ctx.save();
        if (variant === 'off') ctx.globalAlpha = ctx.globalAlpha * (IA.offAlpha || 0.32);
        ctx.drawImage(art, cx - side / 2, cy - side / 2 + (rec.dy || 0) * s, side, side);
        ctx.restore();
        return;
      }
      /* 低端机（quality.tier=0）不跑描边层：双遍绘制会把 stroke/fill 的调用数翻一倍，
       * 对填充率吃紧的机型不划算，宁可少一层描边也要稳帧。 */
      var stickerOn = !!(C.ICON && C.ICON.sticker) && !(state.quality && state.quality.tier === 0);
      var useSticker = stickerOn && stickerPatch();
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(s, s);
      for (var pass = useSticker ? 1 : 2; pass <= 2; pass++) {
        iconPhase = pass;
        ctx.strokeStyle = color; ctx.fillStyle = color;
        ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      /* v0.37：旧 back 分支用的 r=22 已随细 chevron 一起删掉，这里不再留无用局部量。 */

      /* ---------- 彩色徽章系：巧币 / 体力 / 查找 / 排行榜 / 在线奖励 / 礼物 ---------- */
      if (name === 'coin') {
        /* 金币：三层同心 + 星形压印 + 高光，比原来的「圆+竖纹」更像收藏币 */
        badgeDisc(15.5, '#FFE07A', '#F5A623', 'rgba(150,90,10,0.55)');
        ctx.strokeStyle = 'rgba(150,90,10,0.42)'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#B86E12';
        ctx.beginPath();
        for (var ci = 0; ci < 10; ci++) {
          var ca = -Math.PI / 2 + ci * Math.PI / 5, cr = ci % 2 === 0 ? 6.6 : 2.9;
          var cxx = Math.cos(ca) * cr, cyy = Math.sin(ca) * cr;
          if (ci === 0) ctx.moveTo(cxx, cyy); else ctx.lineTo(cxx, cyy);
        }
        ctx.closePath(); ctx.fill();
      } else if (name === 'energy') {
        /* 体力：蓝色能量珠 + 白色闪电，闪电带深色描边更立体 */
        badgeDisc(15.5, '#8FE3FF', '#22A9E8', 'rgba(12,78,128,0.5)');
        ctx.beginPath();
        ctx.moveTo(3, -11); ctx.lineTo(-8, 1.5); ctx.lineTo(-1.5, 1.5);
        ctx.lineTo(-4, 11); ctx.lineTo(8.5, -2.5); ctx.lineTo(1.5, -2.5);
        ctx.closePath();
        ctx.lineWidth = 2.4; ctx.strokeStyle = '#0E6FA8'; ctx.stroke();
        ctx.fillStyle = '#FFFFFF'; ctx.fill();
      } else if (name === 'hint') {
        /* 查找道具（v0.35）：用户要求把放大镜换成**黄色灯泡**。
         * 结构从下往上：两道螺纹底座 → 玻璃球（黄渐变 + 深黄描边）→ 外圈光晕 → 左侧高光。
         * 光晕用径向渐变而不是描边，缩到 46px 也还是一颗"亮着的灯泡"。 */
        var by0 = -3.6;
        var glow = grad('ic|' + name + '|' + color + '|' + s + '|glow', function () {
          var gg = ctx.createRadialGradient(0, by0, 3, 0, by0, 21);
          gg.addColorStop(0, 'rgba(255,214,92,0.60)');
          gg.addColorStop(1, 'rgba(255,214,92,0)');
          return gg;
        });
        ctx.beginPath(); ctx.arc(0, by0, 21, 0, Math.PI * 2);
        ctx.fillStyle = glow; ctx.fill();
        /* 玻璃球：上 3/4 圆 + 收口到颈部 */
        ctx.beginPath();
        ctx.arc(0, by0, 10.6, Math.PI * 0.80, Math.PI * 2.20);
        ctx.quadraticCurveTo(8.2, by0 + 11, 4.6, 10.4);
        ctx.lineTo(-4.6, 10.4);
        ctx.quadraticCurveTo(-8.2, by0 + 11, -8.4, by0 + 9.6);
        ctx.closePath();
        var bg2 = grad('ic|' + name + '|' + color + '|' + s + '|body', function () {
          var gg = ctx.createLinearGradient(-9, -12, 7, 12);
          gg.addColorStop(0, '#FFE888'); gg.addColorStop(0.55, '#FFCC4D'); gg.addColorStop(1, '#F5A623');
          return gg;
        });
        ctx.fillStyle = bg2; ctx.fill();
        ctx.lineWidth = 2.2; ctx.strokeStyle = '#D9861A'; ctx.stroke();
        /* 螺纹底座 */
        ctx.lineWidth = 2.4; ctx.strokeStyle = '#C57C16';
        ctx.beginPath(); ctx.moveTo(-4.8, 14.2); ctx.lineTo(4.8, 14.2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-4.0, 18.0); ctx.lineTo(4.0, 18.0); ctx.stroke();
        /* 高光 */
        ctx.beginPath(); ctx.arc(-3.6, by0 - 3.4, 3.1, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fill();
      } else if (name === 'rank') {
        /* 排行榜：奖杯（杯身 + 双耳 + 底座），替换原三根柱子 */
        ctx.lineWidth = 3; ctx.strokeStyle = shadeHex(color, -0.18);
        ctx.beginPath(); ctx.moveTo(-9, -11); ctx.lineTo(9, -11);
        ctx.lineTo(6, -1); ctx.quadraticCurveTo(0, 5, -6, -1); ctx.closePath();
        ctx.fillStyle = hexA(color, 0.42); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.arc(-11, -7, 4, Math.PI * 0.5, Math.PI * 1.5); ctx.stroke();
        ctx.beginPath(); ctx.arc(11, -7, 4, Math.PI * 0.5, Math.PI * 1.5); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, 4); ctx.lineTo(0, 10); ctx.stroke();
        ctx.lineWidth = 3.6; ctx.beginPath(); ctx.moveTo(-9, 12); ctx.lineTo(9, 12); ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath(); ctx.arc(0, -6, 2.4, 0, Math.PI * 2); ctx.fill();
      } else if (name === 'online' || name === 'gift') {
        /* 在线奖励/礼物：礼盒 + 丝带蝴蝶结 + 点点闪光 */
        ctx.fillStyle = hexA(color, 0.30);
        ctx.strokeStyle = shadeHex(color, -0.2); ctx.lineWidth = 2.6;
        rr(-13, -6, 26, 17, 3); ctx.fill(); ctx.stroke();
        ctx.fillStyle = hexA(color, 0.46);
        rr(-15, -10, 30, 6, 2); ctx.fill(); ctx.stroke();
        ctx.lineWidth = 2.6; ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(0, 11); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, -10); ctx.quadraticCurveTo(-12, -20, -7, -11); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, -10); ctx.quadraticCurveTo(12, -20, 7, -11); ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath(); ctx.arc(9, 1, 2, 0, Math.PI * 2); ctx.fill();
      } else if (name === 'gear') {
        /* 设置：真齿轮 + 中心孔，加一圈浅色高光环 */
        ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2);
        ctx.strokeStyle = shadeHex(color, -0.12); ctx.lineWidth = 3.4; ctx.stroke();
        ctx.fillStyle = color;
        for (var gi = 0; gi < 8; gi++) {
          ctx.save(); ctx.rotate(gi * Math.PI / 4);
          rr(-3.4, -16.5, 6.8, 7, 2); ctx.fill();
          ctx.restore();
        }
        ctx.beginPath(); ctx.arc(0, 0, 3.8, 0, Math.PI * 2);
        ctx.fillStyle = hexA(color, 0.35); ctx.fill();
        ctx.strokeStyle = shadeHex(color, -0.2); ctx.lineWidth = 2.4; ctx.stroke();
      } else if (name === 'heart') {
        /* 生命心：渐变 + 高光点 */
        var hg = grad('ic|' + name + '|' + color + '|' + s + '|heart', function () {
          var gg = ctx.createLinearGradient(0, -12, 0, 12);
          gg.addColorStop(0, shadeHex(color, 0.28)); gg.addColorStop(1, color);
          return gg;
        });
        ctx.beginPath();
        ctx.moveTo(0, 14);
        ctx.bezierCurveTo(-21, -2, -14, -17, 0, -7);
        ctx.bezierCurveTo(14, -17, 21, -2, 0, 14);
        ctx.closePath(); ctx.fillStyle = hg; ctx.fill();
        ctx.beginPath(); ctx.arc(-5, -5, 2.6, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.62)'; ctx.fill();
      } else if (name === 'invite') {
        /* 邀请有礼：两个人形 + 中间心 */
        ctx.lineWidth = 3; ctx.strokeStyle = shadeHex(color, -0.15);
        ctx.beginPath(); ctx.arc(-8, -7, 5, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(8, -7, 5, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(-8, 15, 10, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
        ctx.beginPath(); ctx.arc(8, 15, 10, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
        ctx.fillStyle = '#FF6B8A';
        ctx.beginPath(); ctx.moveTo(0, 2);
        ctx.bezierCurveTo(-7, -4, -4, -9, 0, -5);
        ctx.bezierCurveTo(4, -9, 7, -4, 0, 2); ctx.closePath(); ctx.fill();
      } else if (name === 'skin') {
        /* 皮肤：调色盘 + 三色颜料点 */
        ctx.lineWidth = 3; ctx.strokeStyle = shadeHex(color, -0.15);
        if (ctx.ellipse) { ctx.beginPath(); ctx.ellipse(0, 0, 17, 13, 0, 0, Math.PI * 2); ctx.stroke(); }
        else { ctx.beginPath(); ctx.arc(0, 0, 15, 0, Math.PI * 2); ctx.stroke(); }
        var dots = ['#FF6B6B', '#4FA8E0', '#63C88B'];
        for (var di = 0; di < 3; di++) {
          ctx.beginPath(); ctx.arc(-7 + di * 8, -3 + (di === 1 ? -4 : 0), 3, 0, Math.PI * 2);
          ctx.fillStyle = dots[di]; ctx.fill();
        }
      } else if (name === 'back') {
        /* v0.37：可爱风圆滚滚的「←」——粗描边、圆头圆角、带一条短尾巴，
         * 配糖果底返回按钮；与工具栏的 rotL/rotR/flip/restart 一眼可分。
         * 坐标是固定小尺寸（±12），由 drawIcon 的 s 与按钮的 iconScale 一起缩放。 */
        ctx.lineWidth = 5.2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(6.5, -12); ctx.lineTo(-8, 0); ctx.lineTo(6.5, 12);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-6.5, 0); ctx.lineTo(9, 0);
        ctx.stroke();
      } else if (name === 'rotL' || name === 'rotR') {
        /* v0.35：圆环箭头重画（可爱版）—— 粗描边 + 圆头 + 实心胖箭头。
         * 两枚的箭头都落在**正上方**（这样并排时一眼能比方向）：
         *   顺时针箭头朝右（↻）、逆时针箭头朝左（↺）；
         *   缺口 70° 分别镜像到右上 / 左上。
         * 踩过的坑：逆时针若照顺时针那组角度反扫，扫过的是整圈 360°，
         * 环会闭合、缺口和箭头一起消失。 */
        var cw = name === 'rotR';
        var R2 = 12.4, TH = -Math.PI * 0.5;
        ctx.lineWidth = 5.2; ctx.lineCap = 'round';
        ctx.beginPath();
        if (cw) ctx.arc(0, 0, R2, TH + Math.PI * 0.39, TH + Math.PI * 2, false);
        else ctx.arc(0, 0, R2, TH - Math.PI * 0.39, TH - Math.PI * 2, true);
        ctx.stroke();
        ctx.save();
        ctx.translate(0, -R2);
        if (!cw) ctx.rotate(Math.PI);
        ctx.beginPath();
        ctx.moveTo(7.6, 0); ctx.lineTo(-5.6, -6.4); ctx.lineTo(-2.2, 0); ctx.lineTo(-5.6, 6.4);
        ctx.closePath(); ctx.fill();
        ctx.restore();
      } else if (name === 'flip') {
        /* v0.35：左右翻转（可爱版）—— 上下两支粗圆头箭头反向指，
         * 笔画加粗、箭头放大。原来的中间虚线轴在 46px 下会压住箭头，
         * 反而读成"两条虚线"，已去掉。 */
        ctx.lineWidth = 5; ctx.lineCap = 'round';
        /* 上排向右 */
        ctx.beginPath(); ctx.moveTo(-13, -7.5); ctx.lineTo(10, -7.5); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(14, -7.5); ctx.lineTo(5.4, -12.6); ctx.lineTo(5.4, -2.4);
        ctx.closePath(); ctx.fill();
        /* 下排向左 */
        ctx.beginPath(); ctx.moveTo(13, 7.5); ctx.lineTo(-10, 7.5); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-14, 7.5); ctx.lineTo(-5.4, 2.4); ctx.lineTo(-5.4, 12.6);
        ctx.closePath(); ctx.fill();
      } else if (name === 'restart') {
        /* v0.35：刷新（可爱版）—— 双箭头圆环（⟳），两个头都朝顺时针。
         * 不能再画成单箭头圆环：那和两枚旋转按钮长得几乎一样，玩家分不清
         * "转 90°" 和 "整盘重来"。 */
        var R3 = 12.4;
        ctx.lineWidth = 5; ctx.lineCap = 'round';
        var arcs = [[Math.PI * 0.55, Math.PI * 1.45], [Math.PI * 1.55, Math.PI * 2.45]];
        for (var ai = 0; ai < 2; ai++) {
          ctx.beginPath();
          ctx.arc(0, 0, R3, arcs[ai][0], arcs[ai][1], false);
          ctx.stroke();
          var hEnd = arcs[ai][1];
          ctx.save();
          ctx.translate(Math.cos(hEnd) * R3, Math.sin(hEnd) * R3);
          ctx.rotate(Math.atan2(Math.cos(hEnd), -Math.sin(hEnd)));
          ctx.beginPath();
          ctx.moveTo(7.2, 0); ctx.lineTo(-5.4, -6.0); ctx.lineTo(-2.1, 0); ctx.lineTo(-5.4, 6.0);
          ctx.closePath(); ctx.fill();
          ctx.restore();
        }
      } else if (name === 'lock') {
        ctx.lineWidth = 3.5;
        rr(-11, -2, 22, 18, 4); ctx.fill();
        ctx.beginPath();
        ctx.arc(0, -3, 7, Math.PI, 0);
        ctx.stroke();
      } else if (name === 'desktop') {
        ctx.lineWidth = 3;
        rr(-10, -17, 17, 34, 4); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-6, 12); ctx.lineTo(-1, 12); ctx.stroke();
        ctx.lineWidth = 2.6;
        rr(9, -6, 7, 7, 1.6); ctx.stroke();
        rr(9, 3, 7, 7, 1.6); ctx.stroke();
        rr(9, 12, 7, 7, 1.6); ctx.stroke();
      } else if (name === 'close') {
        ctx.lineWidth = 4.2;
        ctx.beginPath(); ctx.moveTo(-10, -10); ctx.lineTo(10, 10); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(10, -10); ctx.lineTo(-10, 10); ctx.stroke();
      } else if (name === 'share') {
        ctx.beginPath(); ctx.arc(-11, 0, 4.6, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(10, -9, 4.6, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(10, 9, 4.6, 0, Math.PI * 2); ctx.fill();
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(-7, -2); ctx.lineTo(6, -8); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-7, 2); ctx.lineTo(6, 8); ctx.stroke();
      } else if (name === 'video') {
        /* v0.59：可爱风「看视频」图标 —— 用户要求把「看视频」三个字换成图标。
         * 结构：兔耳天线（两条外撇短线 + 圆头）→ 圆角小电视（半透明屏）
         *       → 屏幕中间一枚播放三角 → 右上角一颗四角星光。
         * 只用前景色 + 白透明度，压在橙红按钮上照样分得清。 */
        ctx.save();
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.strokeStyle = color; ctx.fillStyle = color;
        ctx.lineWidth = 3;
        /* 兔耳天线 */
        ctx.beginPath(); ctx.moveTo(-5.2, -8.4); ctx.lineTo(-8.6, -15.2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(5.2, -8.4); ctx.lineTo(8.6, -15.2); ctx.stroke();
        ctx.beginPath(); ctx.arc(-8.9, -16.1, 2.0, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(8.9, -16.1, 2.0, 0, Math.PI * 2); ctx.fill();
        /* 机身 */
        rr(-14, -8.6, 28, 21, 6.5);
        ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fill();
        ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.stroke();
        /* 播放三角（略偏左，给右上角闪光留位） */
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(-3.8, -2.4); ctx.lineTo(5.0, 1.9); ctx.lineTo(-3.8, 6.2);
        ctx.closePath(); ctx.fill();
        /* 四角星光（放在右耳外上方，别和天线头叠在一起） */
        ctx.beginPath();
        ctx.moveTo(15.6, -16.9); ctx.lineTo(16.5, -14.6); ctx.lineTo(18.8, -13.7);
        ctx.lineTo(16.5, -12.8); ctx.lineTo(15.6, -10.5); ctx.lineTo(14.7, -12.8);
        ctx.lineTo(12.4, -13.7); ctx.lineTo(14.7, -14.6);
        ctx.closePath(); ctx.fill();
        ctx.restore();
      } else if (name === 'check') {
        ctx.lineWidth = 4.6;
        ctx.beginPath(); ctx.moveTo(-9, 0); ctx.lineTo(-2, 8); ctx.lineTo(10, -8); ctx.stroke();
      } else if (name === 'plus') {
        ctx.lineWidth = 4.6;
        ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(0, 9); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-9, 0); ctx.lineTo(9, 0); ctx.stroke();
      }
      }
      iconPhase = 0;
      ctx.restore();
    }

    /* v0.119：星数 → 档位（0 金 / 1 银 / 2 铜 / 3 低）。
     * 阈值在 C.RANK.starTier（每个页签一套：全国榜按两套题库合计，本周榜体量小得多）。
     * v0.120：分档**只管数字**，星图标恒为金星（见 starTierKey）。 */
    function starTierIdx(v, tab) {
      var T = (C.RANK && C.RANK.starTier && (C.RANK.starTier[tab] || C.RANK.starTier[0]));
      var n = v | 0;
      if (!T) return 0;
      if (n >= T[0]) return 0;
      if (n >= T[1]) return 1;
      if (n >= T[2]) return 2;
      return 3;
    }
    /* v0.120：图标**恒用金星**，分档只作用在数字上。
     * 用户 12/10 第三次说明：「五角星图标颜色不要变，都使用金色的，只是数字变颜色」。
     * 参数 v / tab 保留 —— 调用点（榜单行 / 常驻卡）都是同一个签名，删了要改四处，
     * 而语义上「图标与星数无关」本来就该由这个函数表达。 */
    function starTierKey(v, tab) {
      var SA = C.ICON_ART && C.ICON_ART.enabled ? C.ICON_ART.star : null;
      if (!SA) return null;
      return SA.on;
    }
    /* 数字色。星图标关掉（美术资源缺失）时数字照样分档，不能让四档都变一个色。 */
    function starTierInk(v, tab) {
      var A = (C.RANK && C.RANK.starInk) || [];
      var i = starTierIdx(v, tab);
      return A[i] || (i === 0 ? COL.starOn : COL.starOff);
    }

    function drawStar(cx, cy, r, filled, scale, vectorOnly, imgKey, tint) {
      /* v0.85：星级换成美术星（实心 / 灰版两张）。r 仍是旧矢量的外接圆半径，
       * 所以调用点的 r=17/21 一个都不用改。vectorOnly 给结算页那四颗"星芒"用：
       * 那是光效碎点，用五角星贴图会变成四颗小星，反而不像发光。
       * v0.119：imgKey 指定具体那一档的图（榜单按星数分色）；不传时沿用 filled/off。 */
      var SA = C.ICON_ART && C.ICON_ART.enabled && !vectorOnly ? C.ICON_ART.star : null;
      var key = imgKey || (SA ? (filled ? SA.on : SA.off) : '');
      var simg = key && env.images && env.images[key];
      if (simg) {
        var side = r * (SA.box || 2.02) * (scale || 1);
        imgHQ();     // v0.135：星图是缩放贴的，开高质量采样才不毛边
        ctx.drawImage(simg, cx - side / 2, cy - side / 2, side, side);
        return;
      }
      ctx.save();
      ctx.translate(cx, cy);
      if (scale && scale !== 1) ctx.scale(scale, scale);
      ctx.beginPath();
      for (var i = 0; i < 10; i++) {
        var a = -Math.PI / 2 + i * Math.PI / 5;
        var rr2 = i % 2 === 0 ? r : r * 0.45;
        var x = Math.cos(a) * rr2, y = Math.sin(a) * rr2;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = tint || (filled ? COL.starOn : COL.starOff);
      ctx.fill();
      ctx.restore();
    }

    /* 背景：浅木 + 柔光；主界面若美术图到位则用图 */
    /* v0.6：主页底纹光斑（3 个暖色径向渐变，不同相位慢速漂移）。
     * 纯 Canvas，零素材、零热区；低帧率时减到 2 个。 */
    function drawHomeGlow(t, low) {
      var spots = [
        [0.20, 0.30, 0.62, 0.00],
        [0.80, 0.60, 0.55, 1.90],
        [0.46, 0.86, 0.50, 3.40]
      ];
      var W = viewW(), X0 = viewX0(), H = DH();
      var n = low ? 2 : 3;
      for (var i = 0; i < n; i++) {
        var s = spots[i];
        var px = X0 + W * s[0] + Math.sin(t * (0.42 + i * 0.10) + s[3]) * 136;
        var py = H * s[1] + Math.cos(t * (0.33 + i * 0.08) + s[3]) * 104;
        var r = W * s[2] * (1 + 0.07 * Math.sin(t * 0.55 + i));
        var gr = ctx.createRadialGradient(px, py, r * 0.10, px, py, r);
        /* v0.38：夜间护眼是深底，原亮度会把屏幕照出一块暖白，护眼失去意义 —— 整体减半 */
        var ga = state.darkUi ? 0.5 : 1;
        gr.addColorStop(0, 'rgba(255,244,214,' + (0.34 * ga).toFixed(3) + ')');
        gr.addColorStop(0.55, 'rgba(255,232,190,' + (0.12 * ga).toFixed(3) + ')');
        gr.addColorStop(1, 'rgba(255,232,190,0)');
        ctx.fillStyle = gr;
        ctx.fillRect(X0, 0, W, H);
      }
      drawHomeSweep(t);
    }

    /* v0.6：11 秒一次的柔光扫过（斜向白色渐变带，峰值不透明度仅 0.09）。
     * 光斑负责「呼吸」，这一道负责「看得见的流动」——手机上静止图与动画一眼能分。 */
    function drawHomeSweep(t) {
      var ph = (t / 11) % 1;
      var W = viewW();
      var sx = viewX0() + (-0.45 + ph * 1.9) * W;
      ctx.save();
      ctx.translate(sx, 0);
      ctx.rotate(-0.16);
      var lg = ctx.createLinearGradient(-260, 0, 260, 0);
      lg.addColorStop(0, 'rgba(255,255,255,0)');
      /* v0.38：夜间护眼深底上白光带会显眼，压到 0.05 只留一丝流动感 */
      lg.addColorStop(0.5, 'rgba(255,255,255,' + (state.darkUi ? '0.05' : '0.12') + ')');
      lg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = lg;
      ctx.fillRect(-260, -C.DESIGN.h, 520, C.DESIGN.h * 3);
      ctx.restore();
    }

    /* ================= v0.27 主页动态背景特效系统（纯 Canvas，零素材） =================
     * 设计目标：让主页「一眼看出是活的」——粒子持续运动 + 主题化视觉。
     * 工程约束：
     *   ① 粒子惰性初始化并按当前皮肤主色着色，换肤/换特效时重建（fxParts=null）；
     *   ② 低帧率（lowFps）减半粒子、关闭逐帧渐变开销；reduceMotion 全停；
     *   ③ 只用设计坐标 (750×1624)，不写 hits、不吞点击；
     *   ④ 六套特效共用一份粒子缓存结构，靠 eff 分支绘制，避免为每套存一份状态。 */

    function fxRnd(seed) {                       // 确定性伪随机（粒子生成用，避免 Math.random 抖动）
      var x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
      return x - Math.floor(x);
    }

    function buildFxParts(key) {
      var P = (C.BG_FX_PARTS && C.BG_FX_PARTS[key]) || {};
      var mode = C.BG_FX[key] ? C.BG_FX[key].mode : 'glow';
      var pal = ['#FF8A5B', '#4FA8E0', '#63C88B', '#A87BE8', '#D96A9B', '#FFC53D', '#3FB8B0'];
      var out = { mode: mode, items: [], t: 0 };
      var i, r1, r2, r3;
      /* v0.68：aurora / stars / rain / nebula 四套已删除，粒子形态只剩下面这一支。
       * 五套共用同一份结构（x/y/size/sp/ph/sway/color/spin/rot/shape），
       * 靠 drawFxLayer 里的 mode 分支决定怎么画。 */
      if (mode === 'bubbles' || mode === 'petals' || mode === 'geometric' ||
                 mode === 'snow' || mode === 'firefly') {
        var cnt = qParticles(P.count || 22);
        for (i = 0; i < cnt; i++) {
          r1 = fxRnd(i * 4 + 1); r2 = fxRnd(i * 4 + 2); r3 = fxRnd(i * 4 + 3);
          var r4 = fxRnd(i * 4 + 4);
          out.items.push({
            x: viewX0() + r1 * viewW(), y: r2 * DH(),
            size: mode === 'bubbles' ? (10 + r3 * 34)
                : mode === 'firefly' ? (2 + r3 * 4.5)
                : mode === 'snow' ? (4.5 + r3 * 9) : (10 + r3 * 16),
            sp: mode === 'firefly' ? (10 + r4 * 24)
              : mode === 'snow' ? (28 + r4 * 46) : (18 + r4 * 42),
            ph: r1 * 6.28, sway: mode === 'snow' ? (20 + r3 * 34) : (12 + r3 * 26),
            /* v0.67：原来是深底上的荧光黄绿（#C8FF7A / #FFE98A），浅底上等于隐形。
             * 换成林间的深草绿 + 琥珀，配合下面的「柔光 + 白芯」画法。 */
            color: mode === 'firefly' ? (r3 > 0.5 ? '#7FA83A' : '#C9812A')
                 : mode === 'snow' ? '#FFFFFF' : pal[i % pal.length],
            spin: (r2 - 0.5) * 2.2,
            rot: r3 * 6.28,
            shape: i % 3
          });
        }
      }
      return out;
    }

    /* intensity：主页 1、关卡 / 对局 0.55（局内收敛，不抢拼图注意力）。
     * v0.67：用户要求「背景不要黑的」，深色特效去掉 dark 后不再铺底 ——
     *        粒子直接叠在皮肤配色上，配色从「深底上的亮色」改成「浅底上的深色 + 金色」。
     * v0.68：aurora（流光溢彩）/ stars（星夜流萤）/ rain（烟雨绵绵）/ nebula（星云流转）
     *        四套直接删除，绘制分支一并去掉，只剩 bubbles / petals / geometric /
     *        snow / firefly 五支，全部是「浅底上看得见」的悬浮粒子。
     *        def.dark 的判断保留（当前恒为 false），将来加回深色模式不用改这里。 */
    function drawFxLayer(tSec, dtMs, intensity) {
      var key = state.save.bgFx || 'classic';
      var def = C.BG_FX && C.BG_FX[key];
      if (!def || def.mode === 'glow') return;    // classic 沿用原 drawHomeGlow，不叠加粒子
      var inten = (intensity === undefined ? 1 : intensity);
      if (state.reduceMotion) {
        /* 减少动效：深色背景仍要铺（否则配色错乱），但不画任何粒子 */
        if (def.dark) drawFxDarkBase(def.mode);
        return;
      }
      if (!state.fxParts || state.fxParts.mode !== def.mode) state.fxParts = buildFxParts(key);
      var F = state.fxParts;
      var low = !!state.lowFps;
      var n = F.items.length;
      var W = viewW(), H = DH();          // v0.31：粒子按真实可用高度分布，细长屏也铺满；v0.146：宽屏也铺满左右
      var dt = Math.min(0.05, dtMs / 1000);
      F.t += dt;

      ctx.save();
      if (def.dark) drawFxDarkBase(def.mode);
      if (def.mode === 'bubbles' || def.mode === 'petals' || def.mode === 'geometric' ||
                 def.mode === 'snow' || def.mode === 'firefly') {
        var step = low ? 2 : 1;
        for (var i = 0; i < n; i += step) {
          var it = F.items[i];
          var yy, xx;
          if (def.mode === 'bubbles') {
            yy = ((it.y - F.t * it.sp) % (H + 120) + (H + 120)) % (H + 120) - 60;
            xx = it.x + Math.sin(F.t * 0.8 + it.ph) * it.sway;
            ctx.globalAlpha = 0.46 * inten;
            ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(xx, yy, it.size, 0, Math.PI * 2); ctx.stroke();
            var bg = ctx.createRadialGradient(xx - it.size * 0.3, yy - it.size * 0.3, 1, xx, yy, it.size);
            bg.addColorStop(0, 'rgba(255,255,255,0.55)');
            bg.addColorStop(0.7, hexA(it.color, 0.16));
            bg.addColorStop(1, hexA(it.color, 0.34));
            ctx.fillStyle = bg;
            ctx.beginPath(); ctx.arc(xx, yy, it.size - 1, 0, Math.PI * 2); ctx.fill();
            ctx.globalAlpha = 0.72 * inten; ctx.fillStyle = '#FFFFFF';
            ctx.beginPath(); ctx.arc(xx - it.size * 0.32, yy - it.size * 0.32, Math.max(1.5, it.size * 0.14), 0, Math.PI * 2); ctx.fill();
          } else if (def.mode === 'petals') {
            yy = ((it.y + F.t * it.sp * 0.6) % (H + 100) + (H + 100)) % (H + 100) - 50;
            xx = it.x + Math.sin(F.t * 0.9 + it.ph) * it.sway;
            ctx.globalAlpha = 0.72 * inten;
            ctx.save(); ctx.translate(xx, yy); ctx.rotate(it.rot + F.t * it.spin);
            ctx.fillStyle = hexA(it.color, 0.92);
            petalPath(ctx, it.size * 1.2); ctx.fill();
            ctx.restore();
          } else if (def.mode === 'snow') {
            yy = ((it.y + F.t * it.sp) % (H + 100) + (H + 100)) % (H + 100) - 50;
            xx = it.x + Math.sin(F.t * 1.1 + it.ph) * it.sway;
            ctx.globalAlpha = 0.92 * inten; ctx.fillStyle = '#FFFFFF';
            ctx.shadowColor = 'rgba(120,165,215,0.85)'; ctx.shadowBlur = qShadow(8);
            ctx.beginPath(); ctx.arc(xx, yy, it.size * 0.5, 0, Math.PI * 2); ctx.fill();
            ctx.shadowBlur = qShadow(0);
            /* 冷色细描边：浅色背景上白点也有轮廓，雪才看得清 */
            ctx.strokeStyle = 'rgba(140,175,215,0.5)'; ctx.lineWidth = 1.2; ctx.stroke();
            if (it.size > 8) {
              ctx.globalAlpha = 0.5 * inten; ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 1;
              ctx.beginPath(); ctx.moveTo(xx - it.size, yy); ctx.lineTo(xx + it.size, yy);
              ctx.moveTo(xx, yy - it.size); ctx.lineTo(xx, yy + it.size); ctx.stroke();
            }
          } else if (def.mode === 'firefly') {
            yy = it.y + Math.sin(F.t * 0.5 + it.ph) * 40;
            xx = it.x + Math.sin(F.t * 0.8 + it.ph * 1.6) * it.sway;
            var fg = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(F.t * 2.2 + it.ph * 3));
            /* v0.67：原来靠 shadowBlur 在深底上「晕开发光」，浅底上那点光会糊成白斑。
             * 改成三层实心圆：同色淡光晕 → 深色实体 → 一粒暖白芯。
             * 深底读的是"亮球"，浅底读的是"深色小虫背着一粒灯"，都成立，
             * 而且省掉每颗一次的 shadowBlur（低端机这笔开销不小）。 */
            ctx.globalAlpha = fg * 0.26 * inten;
            ctx.fillStyle = it.color;
            ctx.beginPath(); ctx.arc(xx, yy, it.size * 2.3, 0, Math.PI * 2); ctx.fill();
            ctx.globalAlpha = fg * inten;
            ctx.beginPath(); ctx.arc(xx, yy, it.size, 0, Math.PI * 2); ctx.fill();
            ctx.globalAlpha = fg * 0.9 * inten;
            ctx.fillStyle = '#FFFCF0';
            ctx.beginPath(); ctx.arc(xx - it.size * 0.22, yy - it.size * 0.22, it.size * 0.40, 0, Math.PI * 2); ctx.fill();
          } else { // geometric
            yy = ((it.y - F.t * it.sp * 0.5) % (H + 120) + (H + 120)) % (H + 120) - 60;
            xx = it.x + Math.sin(F.t * 0.7 + it.ph) * it.sway;
            ctx.globalAlpha = 0.42 * inten;
            ctx.save(); ctx.translate(xx, yy); ctx.rotate(it.rot + F.t * it.spin * 0.5);
            ctx.fillStyle = hexA(it.color, 0.95);
            var sz = it.size * 1.15;
            ctx.beginPath();
            if (it.shape === 0) { ctx.moveTo(-sz, sz * 0.6); ctx.lineTo(sz, sz * 0.6); ctx.lineTo(0, -sz); }
            else if (it.shape === 1) { ctx.rect(-sz * 0.7, -sz * 0.7, sz * 1.4, sz * 1.4); }
            else { ctx.moveTo(-sz, sz * 0.5); ctx.lineTo(sz * 0.6, sz * 0.5); ctx.lineTo(sz, -sz * 0.5); ctx.lineTo(-sz * 0.6, -sz * 0.5); }
            ctx.closePath(); ctx.fill();
            ctx.lineWidth = 1.6; ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.stroke();
            ctx.restore();
          }
        }
        ctx.globalAlpha = 1; ctx.shadowBlur = qShadow(0);
      }
      ctx.restore();
    }

    /* 深色夜空底：深蓝 / 深紫渐变 + 顶部微光，铺在粒子之下、卡片之下。
     * v0.68：当前**没有调用者** —— BG_FX 里已无任何 def.dark，drawFxLayer 的
     * 两处调用都走不到。保留是为了将来加回深色模式时配色一次到位。 */
    function drawFxDarkBase(mode) {
      var W = viewW(), X0 = viewX0(), H = DH();
      var g = ctx.createLinearGradient(0, 0, W * 0.3, H);
      if (mode === 'firefly') {
        g.addColorStop(0, '#0C2230'); g.addColorStop(0.55, '#091C26'); g.addColorStop(1, '#05121A');
      } else {
        g.addColorStop(0, '#16234A'); g.addColorStop(0.55, '#0E1732'); g.addColorStop(1, '#070B1C');
      }
      ctx.fillStyle = g; ctx.fillRect(X0, 0, W, H);
      var rg = ctx.createRadialGradient(375, H * 0.12, 20, 375, H * 0.12, Math.max(W, H) * 0.62);
      rg.addColorStop(0, 'rgba(150,180,255,0.14)'); rg.addColorStop(1, 'rgba(150,180,255,0)');
      ctx.fillStyle = rg; ctx.fillRect(X0, 0, W, H);
    }

    function petalPath(c, s) {
      c.beginPath();
      c.moveTo(0, -s);
      c.bezierCurveTo(s * 0.9, -s * 0.5, s * 0.9, s * 0.6, 0, s);
      c.bezierCurveTo(-s * 0.9, s * 0.6, -s * 0.9, -s * 0.5, 0, -s);
      c.closePath();
    }

    /* #RRGGBB + alpha → rgba()，供粒子层复用（避免每处手写颜色字符串） */
    function hexA(hex, a) {
      var h = hex.replace('#', '');
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      var v = parseInt(h, 16);
      return 'rgba(' + ((v >> 16) & 255) + ',' + ((v >> 8) & 255) + ',' + (v & 255) + ',' + a + ')';
    }

    /* v0.77：mode 取代原来的布尔入参 —— 'home' | 'levels' | 'play'（false 等价旧行为）。
     * v0.81：关卡页换成空画框墙，对局页也铺同一面墙上的「作品陈列墙」（play_wall），
     * 两页从渐变底改成照片底；只有深色皮肤（夜间护眼）与素材缺失时才回落渐变。 */
    function drawBg(mode) {
      var withArt = (mode === true || mode === 'home');
      /* v0.6 底纹动效（纯 Canvas，零素材），两条背景路径共用：
       * 1) 有底图时做 Ken Burns——1.035 倍 + ±10px 极缓平移，静止底图有呼吸感；
       * 2) 光斑层 drawHomeGlow 单独叠在最后，素材缺失走渐变兜底时同样有流动的光。
       * reduceMotion 全停，与鲜花动效同一开关；drawBg(false)（关卡页）不加光效。 */
      var fx = withArt && !state.reduceMotion;
      var t = state.time / 1000;
      /* v0.38：夜间护眼（深色皮肤）**不再铺米色桌面底图** —— 一张浅色照片靠色罩压暗
       * 只会得到灰蒙蒙的脏色，护眼也做不到。深色皮肤直接走渐变分支，用皮肤自己的
       * bgTop/bg/bgDeep 三层铺夜景，纹理交给背景特效粒子层。 */
      var bgh = DH();        // v0.31：底图/渐变铺到真实可用高度，细长屏不留边
      var W = viewW(), X0 = viewX0();   // v0.146：含左右侧边的完整可视区
      state.bgGeom = null;   // v0.81：只有墙面图路径才回填（见下方 drawImage 之后）
      state.bgPic = null;    // v0.83：卡纸顶部渐隐要重画底图，得留着图与 cover 几何
      var img = withArt && !state.darkUi && env.images && env.images.home_bg;
      /* v0.81：墙面（关卡页 / 对局页）。两张图是同一面墙的「没拼」与「拼好了」两种状态，
       * 换页时背景刚好连续，像在同一间屋子里从选题走到动手。 */
      var wall = null;
      if (!state.darkUi && env.images) {
        if (mode === 'levels') wall = env.images.level_wall;
        else if (mode === 'play') wall = env.images.play_wall;
      }
      /* v0.80：有照片背景时整套「气氛层」全关（色罩 / Ken Burns / 光斑 / 扫光）。
       * 之前这几层是给渐变底加流动感的，铺到一张真实房间照片上只会把细节糊掉：
       * 34% 的暖白光斑盖住桌面、1.06 倍放大再做一次插值、色罩把木色压灰。
       * 用户明确要求「不要在图片上面再压一层糊的」，所以照片路径走干净版；
       * 素材缺失的渐变兜底、以及夜间护眼（本来就不铺照片）保持原样。
       * v0.81：墙面同理 —— 用户对这两张的原话是「背景图要清晰不需要虚化」。 */
      var crisp = !!((img || wall) && (!C.HOME_VFX || C.HOME_VFX.photoCrisp !== false));
      if (img || wall) {
        var pic = img || wall;
        var kb = (img && fx && !crisp) ? 1.06 : 1;
        /* v0.146：按完整可视宽度做一次 cover（只 drawImage 一次）——
         * 宽屏侧边与中间是同一张图、同一比例，天然连续无接缝。 */
        var sc = Math.max(W / (pic.width || 1), bgh / (pic.height || 1)) * kb;
        var dw = (pic.width || 1) * sc, dh = (pic.height || 1) * sc;
        var dx = X0 + (W - dw) / 2 + (img && fx && !crisp ? Math.sin(t * 0.26) * 22 : 0);
        var dy = (bgh - dh) / 2 + (img && fx && !crisp ? Math.cos(t * 0.19) * 18 : 0);
        ctx.drawImage(pic, dx, dy, dw, dh);
        /* v0.81：把这一帧的 cover 几何留给页面逻辑 —— 关卡页要算「画框底在屏幕哪一行」
         * 才能把网格排在画框下面。存 sc/dy 而不是算好的 y：同一个值在转屏、
         * 深浅皮肤切换后要跟着变，存几何比存结果稳。
         * v0.146：dx 一并存下，卡纸顶部渐隐按真实 cover 原点取源像素。 */
        state.bgGeom = (wall && !img) ? { sc: sc, dy: dy, dx: dx, ih: pic.height || 0 } : null;
        state.bgPic = wall || null;
        /* v0.5：皮肤色罩——主界面用固定背景图，不叠罩则换肤几乎看不出。
         * v0.80：照片背景不再叠罩（crisp），护眼深色模式本来就不走这条路。 */
        if (COL.tint && !crisp) { ctx.fillStyle = COL.tint; ctx.fillRect(X0, 0, W, bgh); }
        /* v0.81：原来这里在关卡页压一层 26% 奶油薄纱 + 底部渐隐到 55%，
         * 目的是压平旧白墙照片的对比、并让滚到底的关卡格不和护墙板打架。
         * 新墙本身就是低对比的奶油调，再压就只剩一片奶白（用户的原话是
         * 「背景图要清晰不需要虚化」），所以整套拿掉，可读性交给关卡卡纸自己。 */
      } else {
        /* v0.62：三段渐变每帧重建太浪费（深色皮肤 3 条主路径都走这里），
         * 按「皮肤 + 高度」缓存 —— 只有换肤 / 转屏才会失效。 */
        ctx.fillStyle = grad('bg|' + (state.save.skin || '') + '|' + Math.round(bgh), function () {
          var g = ctx.createLinearGradient(0, 0, 0, bgh);
          g.addColorStop(0, COL.bgTop || COL.card || '#FBF3E6');   // v0.5：随皮肤变化
          g.addColorStop(0.45, COL.bg);
          g.addColorStop(1, COL.bgDeep);
          return g;
        });
        ctx.fillRect(X0, 0, W, bgh);
        // 左上柔光（v0.38：夜间护眼是深底，0.85 白会糊出一大块亮斑，压到 0.10）
        var la = state.darkUi ? 0.10 : 0.85;
        ctx.fillStyle = grad('bgglow|' + (state.darkUi ? 'd' : 'l'), function () {
          var rg = ctx.createRadialGradient(180, 180, 20, 180, 180, 620);
          rg.addColorStop(0, 'rgba(255,255,255,' + la + ')');
          rg.addColorStop(0.55, 'rgba(255,255,255,' + (la * 0.26).toFixed(3) + ')');
          rg.addColorStop(1, 'rgba(255,255,255,0)');
          return rg;
        });
        ctx.fillRect(X0, 0, W, bgh);
        /* v0.3.1 A1：删除原「极淡木纹」9 条横向贝塞尔线——
         * 关卡页 drawBg(false) 走渐变分支，这些线在米色底上形成贯穿横条，
         * 用户反馈「布局错乱」。保留渐变 + 左上柔光即可。 */
      }
      if (fx && !crisp) drawHomeGlow(t, !!state.lowFps);
    }

    /* ---------------- 主界面 ---------------- */
    /* v0.31 主页竖向布局：底部三件套（继续 / 两套入口 / 星数）锚在安全区上方。
     * 抽成函数是为了让 verify_v06 / verify_tangram7 直接取运行时坐标 ——
     * 以前它们抄 CFG.LAYOUT.HOME 的固定值，布局一自适应就会点空。 */
    function homeLayout() {
      var HL = C.LAYOUT.HOME;
      var bottom = Math.max(140, (view.safeBottom || 0) + 40);
      var starY = DH() - bottom;
      /* v0.38：用户要求「把开始游戏的按钮放到关卡下面去」——
       * 竖向顺序由 继续 → 四巧板 → 七巧板 改成 四巧板 → 七巧板 → 开始 → 星数。
       * 间距：七巧板→开始 126（按钮半高 54 + 净空）、四巧板→七巧板 118（卡片高 100 + 净空）。 */
      var startY = starY - 86;
      var set7Y = startY - (HL.startGap || 126);
      var set4Y = set7Y - (HL.setGap || 118);
      return { starY: starY, set7Y: set7Y, set4Y: set4Y, startY: startY,
        shift: Math.max(0, startY - HL.startY) };
    }

    /* ---------------- v0.80 启动加载页 ----------------
     * 版式：整张设计图铺满（logo / 标题 / 房间 / 「进入游戏」按钮都在图里）→
     * 按 C.BOOT_ART 的几何把「活」的进度填进那条槽 → 底部版本号。
     *
     * 为什么进度是画上去的：设计稿里的进度条和「… 75%」是烘焙死的像素，不会动。
     * 素材构建（tools/artkit/make_v08_assets.js）把金色填充和那个数字擦掉了，
     * 槽体内阴影、外圈奶油高光、按钮落在木地板上的投影全部原样保留 ——
     * 运行时只往擦干净的那段槽里填金色、把百分比画回原位，静态美术一点也不重画。
     *
     * 两个坑（改图时容易踩）：
     *   1) 坐标写的是设计稿图像像素（1536×2720），不是 750 设计坐标。
     *      这里按 cover 的缩放比折算到画布，所以换机型、换出图分辨率都不会错位。
     *   2) 填充宽度小于一个圆头直径（2r）时画不出胶囊，会被裁成方块 —— 取 max(bh, ·)。 */
    function renderBoot() {
      var w = C.DESIGN.w, h = DH(), bt = state.boot;
      var pic = env.images && env.images.boot_bg;
      var BA = C.BOOT_ART;
      if (!pic || !BA || !BA.src) { renderBootClassic(); return; }

      /* cover 铺满完整可视区（宽屏侧边与中间是同一张图的一次绘制），
       * 与 drawBg 同一口径（等比放大取大者，居中裁切）。v0.146 */
      var W = viewW(), X0 = viewX0();
      var sc = Math.max(W / (pic.width || 1), h / (pic.height || 1));
      var dw = (pic.width || 1) * sc, dh = (pic.height || 1) * sc;
      var dx = X0 + (W - dw) / 2, dy = (h - dh) / 2;
      ctx.drawImage(pic, dx, dy, dw, dh);

      var kx = dw / BA.src.w, ky = dh / BA.src.h;

      /* ---------- v0.82：顶部品牌 logo ----------
       * 设计图原来把旧品牌（七巧板 / 拼图游戏 / 口号）烘死在墙面上，换名字以后
       * 那坨像素就是死的。构建期已从墙面抹掉（eraseBrandBlock），logo 只从 logo.png 来：
       * 一处素材、主页与加载页共用，改名只改图，不用再动设计稿。
       * 坐标与进度槽同一套换算（BA.src 的图像像素 × cover 比例），换机型不会错位。
       * 超宽屏（iPad 4:3 这类）cover 会从上下裁掉一大截，把 logo 顶夹回可见区 ——
       * 底下只有墙，挪几像素看不出来，被裁掉半个字才是事故。 */
      var lg = env.images && env.images.logo;
      var LO = BA.logo;
      if (lg && LO && LO.w) {
        var lw = LO.w * kx;
        var lh = lw * (lg.height || 1) / (lg.width || 1);
        var lcx = dx + (BA.src.w / 2) * kx;
        var lcy = dy + LO.cy * ky;
        if (lcy - lh / 2 < 6) lcy = 6 + lh / 2;
        ctx.save();
        /* 与主页标题同一口径的极淡暖棕投影：墙是暖色，logo 的奶油边不落一点影会「贴不住」 */
        ctx.shadowColor = 'rgba(120,78,40,0.16)';
        ctx.shadowBlur = qShadow(12);
        ctx.shadowOffsetY = 6;
        ctx.drawImage(lg, lcx - lw / 2, lcy - lh / 2, lw, lh);
        ctx.restore();
      }

      var B = BA.bar;
      var bx = dx + B.x0 * kx, by = dy + B.y0 * ky;
      var bw = (B.x1 - B.x0) * kx, bh = (B.y1 - B.y0) * ky;
      /* v0.146：极宽横屏下 cover 会上下裁很多，烘焙进底图的进度槽可能被裁出屏幕；
       * 这时把进度条（连同百分比）夹回可视区底部，至少加载反馈始终看得见。 */
      var barDy = 0;
      if (by + bh > h - 28) barDy = (h - 28) - (by + bh);
      if (by + barDy < 8) barDy = 8 - by;
      by += barDy;
      var rad = bh / 2;
      var pv = Math.max(0, Math.min(1, bt.view || 0));

      if (pv > 0.004) {
        ctx.save();
        rr(bx, by, bw, bh, rad);            // 裁到槽内：超出槽体的圆弧被切齐
        ctx.clip();
        var fw = Math.max(bh, bw * pv);
        ctx.fillStyle = grad('bootfill|' + Math.round(by) + '|' + Math.round(bh), function () {
          var g = ctx.createLinearGradient(0, by, 0, by + bh);
          g.addColorStop(0, BA.fillTop); g.addColorStop(0.45, BA.fillMid);
          g.addColorStop(0.82, BA.fillLow); g.addColorStop(1, BA.fillEnd);
          return g;
        });
        rr(bx, by, fw, bh, rad); ctx.fill();
        /* 顶面亮带：原图填充是「上亮下深」的起鼓金，不补这条亮带，新填的会显得比设计稿平 */
        ctx.fillStyle = 'rgba(255,255,255,0.30)';
        ctx.fillRect(bx, by + bh * 0.12, fw, bh * 0.20);
        ctx.restore();
      }

      /* 百分比：右对齐到原「75%」的右边缘，垂直对齐到数字中心（text() 用 middle 基线） */
      var pc = BA.pct;
      var pcY = dy + pc.cy * ky + barDy;
      if (pcY < 24) pcY = 24;
      if (pcY > h - 24) pcY = h - 24;
      text(Math.round(pv * 100) + '%',
        dx + pc.right * kx, pcY,
        pc.size * ky, BA.pctColor, 'right', '700');

      /* 底部版本号：验收与反馈都要能一眼看到跑的哪一版 */
      text(C.version + ' · ' + (C.BRAND && C.BRAND.name ? C.BRAND.name : ''),
        w / 2, h - 44, 16, 'rgba(122,74,38,0.50)', 'center', '500');
    }

    /* v0.77 老版启动页 —— 只在 boot_bg 素材缺失时兜底（离线包 / 图丢了都不至于白屏）。
     * 版式：奶油漆面铺底 → 木质画框居中 → 框内「方寸巧拼」+ 进度条 → 底部版本号。 */
    function renderBootClassic() {
      var w = C.DESIGN.w, h = DH(), bt = state.boot;
      var W = viewW(), X0 = viewX0();
      var bg = env.images && env.images.board_cream;
      if (bg) {
        var bs = Math.max(W / (bg.width || 1), h / (bg.height || 1));
        ctx.drawImage(bg, X0 + (W - bg.width * bs) / 2, (h - bg.height * bs) / 2,
          bg.width * bs, bg.height * bs);
        ctx.fillStyle = 'rgba(255,250,240,0.34)';
        ctx.fillRect(X0, 0, W, h);
      } else {
        ctx.fillStyle = grad('boot|' + Math.round(h), function () {
          var g = ctx.createLinearGradient(0, 0, 0, h);
          g.addColorStop(0, '#FDF6E8'); g.addColorStop(1, '#EFDDC2');
          return g;
        });
        ctx.fillRect(X0, 0, W, h);
      }
      /* 左上柔光：与主页同一个光源方向，切换时位置不跳 */
      ctx.fillStyle = grad('bootlight|' + Math.round(h), function () {
        var rg = ctx.createRadialGradient(X0 + W * 0.20, h * 0.14, 20, X0 + W * 0.20, h * 0.14, Math.max(W, h) * 0.95);
        rg.addColorStop(0, 'rgba(255,255,255,0.58)');
        rg.addColorStop(0.55, 'rgba(255,255,255,0.14)');
        rg.addColorStop(1, 'rgba(255,255,255,0)');
        return rg;
      });
      ctx.fillRect(X0, 0, W, h);

      /* 画框 420 宽（纸面 335×459），整块从小放大 4% 淡入 */
      var e = G.easeOutCubic(Math.min(1, bt.t / 420));
      var fw = 468, fh = fw * 777 / 600;
      var fcx = w / 2, fcy = Math.max(fh / 2 + 70, h * 0.445);
      /* v0.80：frame_wood 素材已随新加载页下线（ART.files 里没有这个 key 了），
       * 所以这条兜底路径现在恒走「程序化画框」分支。留着 fr 判断是为了将来
       * 若有人把木框图放回来，不用改代码就能生效。 */
      var fr = env.images && env.images.frame_wood;
      ctx.save();
      ctx.globalAlpha = e;
      ctx.translate(fcx, fcy);
      ctx.scale(0.96 + 0.04 * e, 0.96 + 0.04 * e);
      ctx.translate(-fcx, -fcy);
      if (fr) {
        ctx.drawImage(fr, fcx - fw / 2, fcy - fh / 2, fw, fh);
      } else {
        shadow(18, 8, 'rgba(96,64,32,0.22)');
        rr(fcx - fw / 2, fcy - fh / 2, fw, fh, 24);
        ctx.fillStyle = COL.card; ctx.fill();
        noShadow();
        ctx.lineWidth = 3; ctx.strokeStyle = COL.cardEdge;
        rr(fcx - fw / 2, fcy - fh / 2, fw, fh, 24); ctx.stroke();
      }
      /* 画框纸面：600×777 的图里纸面是 x 64..543 / y 64..720 */
      var pw = fw * 479 / 600, ph = fh * 656 / 777;
      var pcy = fcy - fh / 2 + fh * (64 + 656 / 2) / 777;
      var lx = fcx;
      textOutlined('方寸巧拼', lx, pcy - ph * 0.20, 52, COL.text, 'rgba(255,250,238,0.9)', 3.5, 'center', '700');
      /* 黄铜细线 + 副标 */
      ctx.save();
      rr(lx - 44, pcy - ph * 0.075, 88, 2.5, 1.2);
      ctx.fillStyle = hexA(COL.brass || '#E8C88F', 0.95); ctx.fill();
      ctx.restore();
      text('四巧 · 七巧 · 慢慢拼', lx, pcy - ph * 0.005, 18, COL.textSub, 'center', '500');

      /* 进度：百分比 + 奶油槽 + 蜜色条 */
      var pw2 = 236, ph2 = 12;
      var pct = Math.round(bt.view * 100);
      text(pct + '%', lx, pcy + ph * 0.20, 20, COL.goldDeep, 'center', '700');
      var bx = lx - pw2 / 2, byy = pcy + ph * 0.255;
      ctx.save();
      rr(bx, byy, pw2, ph2, ph2 / 2);
      ctx.fillStyle = 'rgba(150,110,66,0.16)'; ctx.fill();
      ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(150,110,66,0.22)';
      rr(bx, byy, pw2, ph2, ph2 / 2); ctx.stroke();
      if (bt.view > 0.01) {
        ctx.save();
        rr(bx, byy, Math.max(ph2, pw2 * bt.view), ph2, ph2 / 2);
        ctx.clip();
        ctx.fillStyle = grad('bootbar', function () {
          var g = ctx.createLinearGradient(bx, 0, bx + pw2, 0);
          g.addColorStop(0, '#F6C15A'); g.addColorStop(1, COL.goldDeep || '#E29320');
          return g;
        });
        ctx.fillRect(bx, byy, pw2, ph2);
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        ctx.fillRect(bx, byy + 1, pw2, 4);
        ctx.restore();
      }
      ctx.restore();
      /* v0.89：进度条下面那行状态字删掉 —— 百分比 + 进度条已经说清了。
       * bt.label 仍保留在 state 里（平台层回报进度时带文案，日志能看）。 */
      ctx.restore();

      /* 底部版本号：验收与反馈都要能一眼看到跑的哪一版 */
      text(C.version + ' · ' + (C.BRAND && C.BRAND.name ? C.BRAND.name : ''),
        w / 2, h - 46, 16, hexA(COL.textSub, 0.75), 'center', '500');
    }

    function renderHome() {
      drawBg(true);
      /* v0.27：背景特效粒子层——画在底图之上、标题/装饰之下，不写热区不吞点击。
       * 位置刻意放在 drawBg 之后，让粒子浮在木纹/色罩之上但不遮 UI（后续 UI 更高层）。 */
      drawFxLayer(state.time / 1000, state.dt || 16);
      var t = state.time / 1000;
      var float = Math.sin(t * 1.4) * 3;

      /* v0.31 底部锚定（vivo X200s 2.222:1 等细长屏）：
       * 设计稿 1624 高、星数行固定在 1360，本身就留了 264 的底部空白；
       * 再加上全面屏多出的高度（本机 42.7），合成截图里就是一大片空地。
       * 现在把「继续 / 四巧板 / 七巧板 / 星数」整组锚在安全区上方，
       * 多出来的高度由这组按钮吃掉；装饰帆船按位移的 45% 跟着下移，
       * 让上半屏与按钮之间的气口保持不变，不会上头挤、下头空。
       * 坐标由 homeLayout() 统一算 —— 验收脚本读同一个函数，不再抄死数字。 */
      var HL = homeLayout();
      var starY = HL.starY, set7Y = HL.set7Y, set4Y = HL.set4Y, startY = HL.startY;
      var homeShift = HL.shift;

      /* v0.6：标题 / 副标题 / 装饰恒定，不随数据集联动。
       * 旧版标题写死「四巧 · 七巧」、装饰取当前数据集头 4 块，
       * 在下面点「七巧板」后上面 logo 跟着变，用户误以为点错了按钮。 */
      var V = C.HOME_VFX || {};
      /* v0.80：用设计好的 logo 图当标题（原图是浅灰棋盘底，构建脚本已抠成透明）。
       * 尺寸/位置见 C.HOME_LOGO —— 上不能压 HUD 胶囊（底 ≈208），下不能压墙上挂画（顶 ≈502）。
       * 素材缺失时退回 v0.76 的「展示字体 + 奶油字 + 深棕描边」文字标题。 */
      var logo = env.images && env.images.logo;
      var logoH = 0;
      if (logo) {
        var LO = C.HOME_LOGO || {};
        var lw = LO.w || 500;
        logoH = lw * (logo.height || 1) / (logo.width || 1);
        var lcy = (LO.cy || 360) + float * 0.5;
        var bob = state.reduceMotion ? 0 : Math.sin(t * 1.2) * 1.6;
        ctx.save();
        /* 极淡的暖棕投影：房间墙本身是暖色，logo 的奶油边不落一点影会「贴不住」，
         * 但不能重 —— 重了就成黑边，跟新图的柔光完全两套。 */
        ctx.shadowColor = 'rgba(120,78,40,0.18)';
        ctx.shadowBlur = qShadow(10);
        ctx.shadowOffsetY = 5;
        ctx.drawImage(logo, (C.DESIGN.w - lw) / 2, lcy - logoH / 2 + bob, lw, logoH);
        ctx.restore();
        /* 副标不再画：logo 底部（≈500）和墙上挂画顶（≈502）只隔 2px，
         * 「四巧 · 七巧 · 慢慢拼」压上去就盖住画框了。logo 本身已经把品名说清，
         * 玩法入口卡片上也写着「四巧板 / 七巧板」，这句副标在这里是多余的一行。 */
      } else {
      ctx.save();
      var titleScale = 1 + 0.012 * Math.sin(t * 1.6);
      ctx.translate(C.DESIGN.w / 2, 412 + float);
      ctx.scale(titleScale, titleScale);
      if (V.titleGlow !== false) {
        ctx.shadowColor = V.titleGlowColor || 'rgba(255,255,255,0.55)';
        ctx.shadowBlur = qShadow(22);
      }
      /* v0.76：品牌名跟着「奶油木盒」走 —— 展示字体（站酷快乐体子集）+ 奶油字 + 深棕描边，
       * 像一块刻在木牌上的字，不再用华文彩云的镂空花体（与温馨木盒完全两套气质）。 */
      ctx.font = V.titleFontFamily ? ('700 78px ' + V.titleFontFamily) : font(78, '700', true);
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.lineJoin = 'round';
      if (V.titleStroke) {
        ctx.lineWidth = V.titleStroke;
        ctx.strokeStyle = V.titleStrokeColor || COL.woodDark || '#6B4223';
        ctx.strokeText(C.BRAND.name, 0, 0);
      }
      /* 落影：新背景是一张真实房间照片，奶油字压在亮窗上会「浮不起来」，
       * 给一层极淡的暖棕投影把字和背景分开（不是黑投影，别出脏边）。 */
      ctx.shadowColor = 'rgba(96,64,32,0.28)';
      ctx.shadowBlur = qShadow(12);
      ctx.shadowOffsetY = 4;
      ctx.fillStyle = V.titleFill || COL.cream || '#FFF4D8';
      ctx.fillText(C.BRAND.name, 0, 0);
      ctx.restore();
      /* 副标同样带一圈奶油描边：照片背景一直在变，纯色细字总有某处压不住 */
      textOutlined(C.BRAND.slogan, C.DESIGN.w / 2, 480 + float, 26,
        COL.text, 'rgba(255,250,238,0.88)', 4.5, 'center', '500');
      }

      /* 固定装饰：坐标见 config.HOME_DECO，四巧/七巧怎么切都不动一个像素。
       * v0.80：有 logo 图时默认不画 —— 新背景本身就是「书桌 + 拼图」的场景，
       * 再在桌上飘一条帆船就重复了（HOME_VFX.decoWithLogo 可开回来）。 */
      var deco = C.HOME_DECO;
      if (!logo || V.decoWithLogo) {
      var decoX = C.DESIGN.w / 2 + deco.cxOff, decoY = deco.cy + float + homeShift * 0.45;
      /* v0.27：帆船底座柔光晕 + 环绕星点，让主视觉「浮起来」并随呼吸变化 */
      if (V.decoHalo !== false && !state.reduceMotion) {
        ctx.save();
        var halo = ctx.createRadialGradient(decoX, decoY + 20, 20, decoX, decoY + 20, 300);
        halo.addColorStop(0, hexA(COL.gold || '#FFB93D', 0.16));
        halo.addColorStop(1, hexA(COL.gold || '#FFB93D', 0));
        ctx.fillStyle = halo;
        ctx.fillRect(decoX - 320, decoY - 300, 640, 640);
        var sn = V.decoSparkN || 10;
        for (var q = 0; q < sn; q++) {
          var qa = (q / sn) * Math.PI * 2 + t * 0.35;
          var qr = 210 + Math.sin(t * 1.2 + q) * 22;
          var qx = decoX + Math.cos(qa) * qr * 1.05;
          var qy = decoY + Math.sin(qa) * qr * 0.52 + 20;
          var qa2 = 0.35 + 0.5 * (0.5 + 0.5 * Math.sin(t * 2 + q * 1.7));
          ctx.globalAlpha = qa2;
          ctx.fillStyle = q % 2 ? '#FFFFFF' : (COL.gold || '#FFB93D');
          var qs = q % 3 === 0 ? 4 : 2.4;
          ctx.beginPath(); ctx.arc(qx, qy, qs, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      }
      for (var i = 0; i < deco.pieces.length; i++) {
        var d = deco.pieces[i];
        var bob = Math.sin(t * 1.1 + i * 0.9) * 3;
        ctx.save();
        ctx.translate(C.DESIGN.w / 2 + deco.cxOff, decoY + bob);
        ctx.beginPath();
        for (var k = 0; k < d.pts.length; k++) {
          if (k === 0) ctx.moveTo(d.pts[k][0], d.pts[k][1]);
          else ctx.lineTo(d.pts[k][0], d.pts[k][1]);
        }
        ctx.closePath();
        shadow(12, 4, 'rgba(96,64,32,0.13)');
        ctx.fillStyle = d.c;
        ctx.fill();
        noShadow();
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(255,255,255,0.6)';
        ctx.stroke();
        ctx.restore();
      }
      }

      /* ================= HUD：巧币 + 体力（左上，v0.7 胶囊底框） =================
       * 对齐用户参考图：图标压在胶囊左端外侧、数字统一 30px/700 白字、
       * 胶囊半透明深底 + 亮描边。整体比 v0.6 上移 20px（贴近安全区顶部）。
       * 几何全部取自 config.LAYOUT.HUD，验收脚本读同一组数据。 */
      var HU = C.LAYOUT.HUD;
      var hy = view.safeTop + HU.y0;
      var ey = hy + HU.rowGap;
      /* v0.7.1：两行胶囊等长。旧版按各自文字宽度自适应，巧币「120」比体力
       * 「16/16」短一截（用户反馈「一长一短」）。改为先量两行所需宽度取最大值、
       * 两条胶囊统一用这个宽度，左端起齐 + 右端对齐，数字仍从 padL 处左对齐。 */
      var coinLabel = String(state.save.coin || 0);
      var energyLabel = (state.save.energy || 0) + '/' + state.save.energyMax;
      ctx.font = font(HU.fontSize, HU.fontWeight);
      var pwCoin = HU.padL + meas(coinLabel) + HU.padR;
      var pwEnergy = HU.padL + meas(energyLabel) + HU.plusPad;
      var pillW = Math.max(pwCoin, pwEnergy, HU.pillMinW);
      /* v0.29.1：回到左上角默认左锚定（iconX）；rightAnchor 仅保留为可选开关。 */
      var hudIconX = HU.rightAnchor
        ? (C.DESIGN.w - HU.rightPad - HU.pillDx - pillW)
        : HU.iconX;
      function hudPill(iconName, iconColor, iconScale, label, rowY) {
        var px = hudIconX + HU.pillDx;
        var pw = pillW;
        var ph = HU.pillH;
        ctx.save();
        shadow(10, 4, 'rgba(96,64,32,0.24)');
        rr(px, rowY - ph / 2, pw, ph, ph / 2);
        /* v0.38：夜间护眼（深底）下用半透明白底，深底深胶囊会糊在一起 */
        ctx.fillStyle = (state.darkUi && HU.pillFillDark) ? HU.pillFillDark : HU.pillFill;
        ctx.fill();
        noShadow();
        ctx.lineWidth = HU.border;
        ctx.strokeStyle = HU.pillStroke;
        ctx.stroke();
        ctx.restore();
        drawIcon(iconName, hudIconX, rowY, iconColor, iconScale);
        text(label, px + HU.padL, rowY + 1, HU.fontSize, HU.textColor, 'left', HU.fontWeight);
        return px + pw;
      }
      hudPill('coin', COL.gold, HU.coinScale, coinLabel, hy);
      /* 体力行：等长胶囊，右侧留 HU.plusPad 给「+」圆钮，避免压住分母 */
      var energyRight = hudPill('energy', '#3DBEF0', HU.energyScale, energyLabel, ey);

      /* 体力「+」：骑在胶囊右端（参考图同位置），点开免费体力面板 */
      var pcx = energyRight - HU.plusInset, pcy = ey, pr = HU.plusR;
      ctx.save();
      shadow(8, 3, 'rgba(38,150,86,0.38)');
      ctx.beginPath(); ctx.arc(pcx, pcy, pr, 0, Math.PI * 2);
      ctx.fillStyle = HU.plusFill;
      ctx.fill();
      noShadow();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.stroke();
      ctx.restore();
      drawIcon('plus', pcx, pcy, '#FFFFFF', 0.5);
      addHit(pcx, pcy, HU.plusHit, HU.plusHit, 'hud_energy');

      /* 主页入口：图标 + 下方小字。
       * v0.6 修「图标与标签重叠」：图标 96→88、标签偏移 76→68、行距 130→142，
       * 标签底(中心+78) 与下一图标顶(中心+98) 之间留 20px。 */
      var H = C.LAYOUT.HOME;
      function homeEntry(id, icon, label, ex, eyy, badge) {
        /* v0.27：入口呼吸光晕——各入口按 y 位置错相，形成自上而下流动的点亮波，
         * 让玩家一眼看到「这些按钮是活的」。低帧率/减少动效时跳过。 */
        if (V.ringPulseMs && !state.reduceMotion) {
          var ph2 = (state.time % V.ringPulseMs) / V.ringPulseMs;
          var wave = 0.5 + 0.5 * Math.sin(ph2 * Math.PI * 2 - eyy / 90);
          ctx.save();
          ctx.shadowColor = hexA(COL.gold || '#FFB93D', 0.35 + wave * 0.3);
          ctx.shadowBlur = qShadow(8 + wave * 14);
          rr(ex - H.entryW / 2, eyy - H.entryW / 2, H.entryW, H.entryW, 24);
          ctx.fillStyle = COL.card; ctx.fill();
          ctx.restore();
        }
        var eb = { id: id, x: ex, y: eyy, w: H.entryW, h: H.entryW, variant: 'tool', icon: icon };
        /* v0.85：换成彩色贴图后，37px 在 88 的白卡里显得空。
         * v0.88：用户再提「圆形图标太小、留白太大」—— 贴图自带奶油圆底，圆底与卡片近乎
         * 同色，1.6 时能看见的"实心"只有中间那颗图案，四周空一圈白。放大到 2.2（70.4px，
         * 卡宽 80%），圆底边缘离卡边 8.8px，正好留一道白框当贴纸边。
         * 放大**只对真有贴图的图标生效**：图还没加载到时会落回矢量分支，若也按 2.2 画，
         * 一颗 70px 的深棕矢量奖杯会把整张卡糊满（截图里撞见过一次）。
         * 所以这里连 env.images 一起判，图没到就维持矢量原尺寸 1。 */
        var icRec = C.ICON_ART && C.ICON_ART.enabled && C.ICON_ART.map[icon];
        if (icRec && env.images && env.images[icRec.key]) {
          eb.iconScale = H.entryIconScale || 2.2;
        }
        addHit(ex, eyy, H.entryW, H.entryW, id);
        drawButton(eb);
        /* 入口名压在照片上：奶油描边一圈，任何背景都读得出来 */
        textOutlined(label, ex, eyy + H.labelDy, H.labelSize,
          COL.text, 'rgba(255,250,238,0.85)', 3.5, 'center', '500');
        if (badge) {
          ctx.beginPath(); ctx.arc(ex + 36, eyy - 36, 8, 0, Math.PI * 2);
          ctx.fillStyle = '#FF5A5A'; ctx.fill();
        }
      }
      var lx = H.entryX, rx = C.DESIGN.w - H.entryX, e0 = H.entryY0, eg = H.entryGap;
      /* v0.28：用户要求去掉「添加桌面」入口，左列整体上移一格填补空位。 */
      homeEntry('entry_skin', 'skin', '皮肤', lx, e0);
      /* v0.41：红点表示「有好友已完成 4 关、还没去看」—— 不再是「今天没邀请过」 */
      homeEntry('entry_invite', 'invite', '邀请有礼', lx, e0 + eg, inviteHasNews());
      /* v0.16：左列第 4 格「任务」已下线（用户要求）。 */

      /* 在线奖励：图标 + 上方气泡。
       * v0.15：气泡从「3 分钟倒计时」改成「今日累计时长」，有可领档位时变红显示「可领 N」。
       * 不再叠图标红点 —— 红气泡本身已经把「有事可做」说清楚了，双红点反而吵。 */
      homeEntry('entry_rank', 'rank', '排行榜', rx, e0);   // v0.8：右列顶部空位
      var oReady = onlineClaimCount();
      homeEntry('online_claim', 'online', '在线奖励', rx, e0 + eg * 1.5);
      var otxt = oReady > 0 ? ('可领 ' + oReady) : onlineClock(onlineSecNow());
      var bbx = rx, bby = e0 + eg * 1.5 - 70, bw2 = 92, bh2 = 36;
      ctx.save();
      rr(bbx - bw2 / 2, bby - bh2 / 2, bw2, bh2, bh2 / 2);
      ctx.fillStyle = oReady > 0 ? '#FF5A5A' : 'rgba(255,255,255,0.95)';
      ctx.fill();
      noShadow();
      ctx.restore();
      text(otxt, bbx, bby, 19, oReady > 0 ? '#FFFFFF' : COL.goldDeep, 'center', '700');

      /* v0.71：优先显示「继续上次那一关」，让玩家知道返回后不会从头开始 */
      /* v0.73：整套拼图都通关了就别再写「继续 第 N 关」（会被读成还有下一关），
       * 主按钮改成「已通关」，点进去落到关卡页挑关重玩。 */
      var allDone = clearedAll();
      var ri = resumeIdx();
      var startLabel = allDone
        ? '已通关'
        : (ri >= 0
          ? '继续 第 ' + (ri + 1) + ' 关'
          : (state.save.unlockedMax > 1
            ? '继续 第 ' + Math.min(state.save.unlockedMax, LEVELS.length) + ' 关'
            : '开始'));
      var b1 = { id: 'start', x: C.DESIGN.w / 2, y: startY, w: 420, h: 108, label: startLabel, variant: 'primary', size: 32 };
      addHit(b1.x, b1.y, b1.w, b1.h, 'start');
      drawButton(b1);
      /* v0.27：主按钮周期流光——一道窄高光沿按钮内从左扫到右，
       * Clip 在圆角内、不影响文字可读性；reduceMotion 时静止。 */
      if (V.btnShineMs && !state.reduceMotion) {
        var shinePh = (state.time % V.btnShineMs) / V.btnShineMs;
        var sx0 = b1.x - b1.w / 2 - 90 + shinePh * (b1.w + 180);
        ctx.save();
        rr(b1.x - b1.w / 2, b1.y - b1.h / 2, b1.w, b1.h, b1.h / 2); ctx.clip();
        var sg = ctx.createLinearGradient(sx0 - 60, 0, sx0 + 60, 0);
        sg.addColorStop(0, 'rgba(255,255,255,0)');
        sg.addColorStop(0.5, 'rgba(255,255,255,0.42)');
        sg.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = sg;
        ctx.save(); ctx.rotate(-0.14);
        ctx.fillRect(sx0 - 80, b1.y - b1.h, 160, b1.h * 3);
        ctx.restore();
        ctx.restore();
      }

      /* ================= v0.29.2 两套拼图入口：一个图案 + 华文彩云汉字 =================
       * 用户反馈纯拼片图案「太丑」。改回「一个拼片徽章 + 四巧板 / 七巧板」，
       * 文字用主页标题同款华文彩云（titleFontFamily）；卡片保留玻璃质感与选中金边，
       * 不再显示关数。位置仍固定：四巧板在上(set4Y)、七巧板在下(set7Y)，热区 id 不变。 */
      var SET_PIECE_COLORS = ['#4FA8E0', '#63C88B', '#FF8A5B', '#A87BE8', '#F5C84D', '#EE7FA8', '#59C7C0'];
      function setFacet(pts, color) {
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.closePath();
        ctx.fillStyle = color; ctx.fill();
        ctx.lineWidth = 1.6; ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.stroke();
      }
      /* 一个完整徽章：四巧板是四色菱形，七巧板是 7 面方形拼图，
       * 不再是散落的小碎片，远看就是一个整块图案。 */
      function setBadge(kind, cx, cy, s) {
        var r = s / 2;
        ctx.save(); ctx.translate(cx, cy);
        ctx.beginPath(); rr(-r - 8, -r - 8, s + 16, s + 16, 14);
        ctx.fillStyle = 'rgba(255,255,255,0.82)'; ctx.fill();
        ctx.lineWidth = 1.6; ctx.strokeStyle = 'rgba(150,168,205,0.45)'; ctx.stroke();
        /* v0.85：用户要求「主页选择按钮前面的图标统一用纸箱」——
         * 四巧 / 七巧两张卡前面原来各画一套彩色拼片，现在都贴 ic_box。
         * 白卡保留：它是两枚入口共用的"图标托盘"，去掉后纸箱会直接坐在
         * 卡片渐变上，和右侧文字的分量不平衡。 */
        if (C.ICON_ART && C.ICON_ART.enabled && env.images && env.images.ic_box) {
          ctx.drawImage(env.images.ic_box, -s / 2, -s / 2, s, s);
          ctx.restore();
          return;
        }
        if (kind === 't4') {
          setFacet([[0, -r], [r, 0], [0, 0]], SET_PIECE_COLORS[0]);
          setFacet([[0, -r], [-r, 0], [0, 0]], SET_PIECE_COLORS[1]);
          setFacet([[-r, 0], [0, r], [0, 0]], SET_PIECE_COLORS[2]);
          setFacet([[r, 0], [0, r], [0, 0]], SET_PIECE_COLORS[3]);
        } else {
          setFacet([[-r, -r], [0, -r], [-r, 0]], SET_PIECE_COLORS[0]);
          setFacet([[0, -r], [0, 0], [-r, 0]], SET_PIECE_COLORS[1]);
          setFacet([[0, -r], [r, -r], [r, 0]], SET_PIECE_COLORS[2]);
          setFacet([[0, -r], [r, 0], [0, 0]], SET_PIECE_COLORS[3]);
          setFacet([[-r, 0], [0, 0], [-r, r]], SET_PIECE_COLORS[4]);
          setFacet([[0, 0], [0, r], [-r, r]], SET_PIECE_COLORS[5]);
          setFacet([[0, 0], [r, 0], [r, r], [0, r]], SET_PIECE_COLORS[6]);
        }
        ctx.restore();
      }
      function setEntryLabel(label, x, y, sel, size) {
        var dark = state.darkUi || state.darkFx;
        ctx.save();
        ctx.font = V.titleFontFamily ? ('700 ' + (size || 38) + 'px ' + V.titleFontFamily) : font(size || 38, '700', true);
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 3; ctx.lineJoin = 'round';
        ctx.strokeStyle = dark ? 'rgba(18,24,34,0.55)' : 'rgba(255,250,238,0.9)';
        ctx.strokeText(label, x, y);
        /* 夜间护眼是深卡片：选中用暖金、未选中用浅墨，否则深底深字看不见 */
        ctx.fillStyle = dark ? (sel ? '#F3C87E' : '#DCE6F5') : (sel ? '#7A4A00' : '#4A3220');
        ctx.fillText(label, x, y);
        ctx.restore();
      }
      function setEntry(id, key, kind, yy) {
        var sel = state.setKey === key;
        var dark = state.darkUi || state.darkFx;
        /* v0.38：用户要求「关卡的按钮缩小一点点」，440×112 → 408×100（尺寸在 config 里） */
        var w = H.setW || 408, h = H.setH || 100, x = C.DESIGN.w / 2;
        addHit(x, yy, w, h, id);
        ctx.save();
        /* 底部投影 + 选中态外发光 */
        ctx.shadowColor = sel ? hexA(COL.gold || '#FFB93D', dark ? 0.34 : 0.5) : (dark ? 'rgba(0,0,0,0.34)' : 'rgba(96,64,32,0.22)');
        ctx.shadowBlur = qShadow(sel ? 26 : 14); ctx.shadowOffsetY = 5;
        var g = ctx.createLinearGradient(x - w / 2, yy - h / 2, x + w / 2, yy + h / 2);
        if (dark) {
          if (sel) { g.addColorStop(0, '#4A4334'); g.addColorStop(1, '#3A3427'); }
          else { g.addColorStop(0, '#323B4A'); g.addColorStop(1, '#28303D'); }
        } else if (sel) { g.addColorStop(0, '#FFFDF6'); g.addColorStop(1, '#FFE4B8'); }
        /* v0.76：未选中也要是纸，不能是白+淡蓝（整页暖色里唯一的冷块） */
        else { g.addColorStop(0, '#FFFCF2'); g.addColorStop(1, '#F6E7CD'); }
        rr(x - w / 2, yy - h / 2, w, h, 24); ctx.fillStyle = g; ctx.fill();
        ctx.shadowBlur = qShadow(0); ctx.shadowOffsetY = 0;
        /* 顶部高光条：玻璃质感（深色皮肤上压到很淡，避免整块发白） */
        ctx.save(); rr(x - w / 2 + 3, yy - h / 2 + 3, w - 6, h - 6, 21); ctx.clip();
        var hl = ctx.createLinearGradient(0, yy - h / 2, 0, yy + h / 2);
        if (dark) {
          hl.addColorStop(0, 'rgba(255,255,255,0.10)'); hl.addColorStop(0.45, 'rgba(255,255,255,0.02)');
          hl.addColorStop(1, 'rgba(0,0,0,0.10)');
        } else {
          hl.addColorStop(0, 'rgba(255,255,255,0.85)'); hl.addColorStop(0.45, 'rgba(255,255,255,0.05)');
          hl.addColorStop(1, 'rgba(0,0,0,0.04)');
        }
        ctx.fillStyle = hl; ctx.fillRect(x - w / 2, yy - h / 2, w, h);
        ctx.restore();
        /* 描边：选中金色，未选中浅蓝灰（深色皮肤改半透明浅线） */
        rr(x - w / 2, yy - h / 2, w, h, 24);
        ctx.lineWidth = sel ? 4 : 2;
        ctx.strokeStyle = sel ? (COL.goldEdge || '#E5962D')
          : (dark ? 'rgba(160,178,205,0.42)' : 'rgba(201,168,118,0.9)');
        ctx.stroke();
        ctx.restore();
        /* 徽章 + 华文彩云汉字：卡片缩小后整体左收、字号降一档，右侧给勾选灯留位 */
        setBadge(kind, x - 134, yy, 58);
        setEntryLabel(kind === 't4' ? '四巧板' : '七巧板', x - 76, yy + 1, sel, 38);
        if (sel) {
          /* 右侧「进行中」小灯，纯图形不写字 */
          var px = x + w / 2 - 52;
          ctx.save();
          ctx.beginPath(); ctx.arc(px, yy, 13, 0, Math.PI * 2);
          ctx.fillStyle = hexA(COL.gold || '#FFB93D', 0.22); ctx.fill();
          drawIcon('check', px, yy, COL.goldEdge || '#E5962D', 0.52);
          ctx.restore();
        }
      }
      setEntry('set_t4', 'tangram4', 't4', set4Y);
      setEntry('set_t7', 'tangram7', 't7', set7Y);

      /* v0.7：设置从右上角挪到右列底部，样式与其它入口统一成「图标 + 下方小字」。
       * v0.16：左列「任务」下线后，右列仍保持 3 个入口（排行榜 / 在线奖励 / 设置）。 */
      homeEntry('settings', 'gear', '设置', rx, e0 + eg * 3);

      text('已获得 ' + totalStars() + '/' + (LEVELS.length * 3) + ' 星', C.DESIGN.w / 2, starY, 24, COL.textSub, 'center');
    }

    /* ---------------- 关卡选择（v0.2：按章分页） ----------------
     * 一屏塞不下全部关卡，改成「章节胶囊 + 4×5 格」（v0.8 四巧板 30 关 = 3 章）。
     * 每章 20 关 = 4 列 × 5 行，正好一屏，不需要滚动（小游戏里滚动列表
     * 会跟拖拽手势打架，能不分页滚动就不滚）。 */
    /* v0.3 A1：CHAP_PER / CHAP_NAMES 全部从数据集读取（buildSet/useSet 已赋值），
     * 四巧板 6×20、七巧板 6×10 由同一套代码自适应。 */
    /* ---------------- v0.50：章节 ----------------
     * 数据集可以自带章节表（CHAP_LIST = [{name, title, from, count}]，from 从 1 计），
     * 没带就退回旧规则「每 CHAP_PER 关一章」。字母关卡原来是 A-J/K-T/U-Z 三章，
     * 每章只有 6~10 关、还要来回点页签；现在合成一章「字母」26 关，列表可上下滚。 */
    function chapterInfo(c) {
      if (CHAP_LIST && CHAP_LIST[c]) {
        var it = CHAP_LIST[c];
        var from0 = Math.max(0, (it.from || 1) - 1);
        var cnt = it.count || (LEVELS.length - from0);
        return {
          from: from0, count: Math.min(cnt, LEVELS.length - from0),
          name: it.name || CHAP_NAMES[c] || ('第 ' + (c + 1) + ' 章'),
          title: it.title || null
        };
      }
      var f = c * CHAP_PER;
      return {
        from: f, count: Math.max(0, Math.min(CHAP_PER, LEVELS.length - f)),
        name: CHAP_NAMES[c] || ('第 ' + (c + 1) + ' 章'),
        title: (CHAP_TITLES && CHAP_TITLES[c]) || null
      };
    }
    function chapterCount() {
      if (CHAP_LIST && CHAP_LIST.length) return CHAP_LIST.length;
      return Math.max(1, Math.ceil(LEVELS.length / CHAP_PER));
    }
    /* 某一关（0 基）属于第几章 */
    function chapterOf(idx) {
      var n = chapterCount();
      for (var c = 0; c < n; c++) {
        var ci = chapterInfo(c);
        if (idx >= ci.from && idx < ci.from + ci.count) return c;
      }
      return 0;
    }
    function chapterName(c) {
      return chapterInfo(c).name;
    }

    /* 选关页目标图案缩略图：outline 是 1000×1000 归一化坐标，
     * 取 bbox 后等比缩放居中画进图形区（不拉伸）。
     * 配色沿用对局页目标轮廓：targetFill 填充 + targetEdge 描边；
     * 未解锁关走 disabled 系（灰化），一眼区分「能玩 / 还没开」。 */
    function drawLevelThumb(outline, cx, cy, maxW, maxH, fill, edge, holes) {
      if (!outline || outline.length < 3) return;
      var bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
      for (var i = 0; i < outline.length; i++) {
        var v = outline[i];
        if (v[0] < bx0) bx0 = v[0];
        if (v[0] > bx1) bx1 = v[0];
        if (v[1] < by0) by0 = v[1];
        if (v[1] > by1) by1 = v[1];
      }
      var bw = bx1 - bx0, bh = by1 - by0;
      if (!(bw > 0) || !(bh > 0)) return;
      var s = Math.min(maxW / bw, maxH / bh);
      var ox = cx - bw * s / 2, oy = cy - bh * s / 2;
      ctx.save();
      ctx.beginPath();
      for (var j = 0; j < outline.length; j++) {
        var px = ox + (outline[j][0] - bx0) * s;
        var py = oy + (outline[j][1] - by0) * s;
        if (j === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      /* v0.32：带内孔的剪影（字母 A/P 等）用奇偶填充，避免缩略图画成实心块 */
      var hs = holes || [];
      for (var m2 = 0; m2 < hs.length; m2++) {
        var hr2 = hs[m2];
        if (!hr2 || hr2.length < 3) continue;
        ctx.moveTo(ox + (hr2[0][0] - bx0) * s, oy + (hr2[0][1] - by0) * s);
        for (var n2 = 1; n2 < hr2.length; n2++) {
          ctx.lineTo(ox + (hr2[n2][0] - bx0) * s, oy + (hr2[n2][1] - by0) * s);
        }
        ctx.closePath();
      }
      ctx.fillStyle = fill;
      if (hs.length) ctx.fill('evenodd'); else ctx.fill();
      ctx.lineWidth = 2.5; ctx.lineJoin = 'round';
      ctx.strokeStyle = edge; ctx.stroke();
      ctx.restore();
    }

    function renderLevels() {
      drawBg('levels');
      /* v0.28：背景特效在关卡页同样生效，强度收敛到 0.55 不抢关卡格注意力 */
      drawFxLayer(state.time / 1000, state.dt || 16, 0.55);
      var by = view.safeTop + 40;
      var bb = { id: 'back_home', x: 70, y: by + 8, w: 76, h: 76, variant: 'tool', icon: 'back' };
      addHit(bb.x, bb.y, bb.w, bb.h, 'back_home');
      drawButton(bb);
      /* v0.76：关卡页顶栏也用同一块木牌（原来是浮在背景上的一行字） */
      titlePlate('关卡', C.DESIGN.w / 2, by + 8, 206, 76, 40);

      var nCh = chapterCount();
      var page = Math.max(0, Math.min(state.lvPage || 0, nCh - 1));
      state.lvPage = page;
      var CH = chapterInfo(page);

      /* 章节胶囊 */
      /* v0.30：章节数从 6 增到 9，固定 96px 胶囊会超出 750 设计宽
       * （9×96 + 8×10 = 944）。改为按可用宽度自适应：先取理想值 96，
       * 放不下就等比收窄并压缩间隙，字号保持不变（2 个汉字 48px 仍放得下）。 */
      var ph = 64;
      var pgap = nCh > 7 ? 6 : 10;
      var avail = C.DESIGN.w - 32;
      var pw = Math.min(nCh <= 3 ? 148 : 96, Math.floor((avail - (nCh - 1) * pgap) / nCh));
      var ptotal = nCh * pw + (nCh - 1) * pgap;
      var px0 = (C.DESIGN.w - ptotal) / 2 + pw / 2;
      var py = view.safeTop + 96 + ph / 2;
      for (var c = 0; c < nCh; c++) {
        var pcx = px0 + c * (pw + pgap);
        var on = c === page;
        var pressed = state.press === 'lvpage_' + c;
        ctx.save();
        rr(pcx - pw / 2, py - ph / 2 + (pressed ? 2 : 0), pw, ph, ph / 2);
        ctx.fillStyle = on ? COL.gold : COL.card;
        ctx.fill();
        if (!on) { ctx.lineWidth = 2; ctx.strokeStyle = COL.line; ctx.stroke(); }
        ctx.restore();
        // 选中章用深棕字（橙底白字对比度只有 2:1）
        var ci = chapterInfo(c);
        /* v0.73：还没进入的章不显示章名，统一写「待解锁」。
         * 章名（生肖 / 舞者 / 字母…）本身就把后面要拼什么提前说了，
         * 而玩家点进去也只能看到一屏锁；先藏起来，进到这一章才揭晓。 */
        var lbl = chapterOpen(c) ? (ci.title || ci.name) : '待解锁';
        var fSize = lbl.length > 3 ? 20 : 24;
        /* 章数多时胶囊只有 ~70 宽（9 章），长文案按可用宽度再收一档字号 */
        if (lbl.length * fSize > pw - 14) {
          fSize = Math.max(14, Math.floor((pw - 14) / lbl.length));
        }
        text(lbl, pcx, py, fSize, on ? COL.btnText : COL.textSub, 'center', '600');
        addHit(pcx, py, pw, ph, 'lvpage_' + c, 'btn');
      }
      /* v0.73：「第 1 章 · 启蒙 1-20 关」这行说明文字下线。
       * 胶囊本身已经表明是哪一章，下面再写一遍属于重复信息，
       * 还占掉一行高度、把 4×5 的网格往下压。 */

      /* 4 列网格
       * v0.83：卡片高 196→185。新关卡页背景是**纯墙**（用户把顶部相框去掉了），
       * 20 关按 5 行排：5×185 + 4×16 = 989，从顶栏下方的 274 起到 1263；
       * 木墙裙的顶沿在设计坐标 1279（实测 1310/1648 图高 × 1624）—— 留 16px 呼吸。
       * 原来 196 会压过墙裙 40px，缝隙里露出木色横条，跟 v0.81
       * 「画框从卡片缝里钻出来」是同一个毛病。
       * 卡片内部的东西跟着上收 6~8px，底边留白才不会被压到 5px。 */
      var cols = 4, cw = 160, chh = 185, gx = 16, gy2 = 16;
      var n = CH.count;
      var totalW = cols * cw + (cols - 1) * gx;
      var x0 = (C.DESIGN.w - totalW) / 2 + cw / 2;
      /* v0.50：字母章 26 关排 7 行，一屏放不下 → 网格区可上下拖动。
       * 视口从章名下方开始，到底部安全区为止；内容高超出就出滚动。
       * v0.83：v0.81 那段「从画框下沿开始」已删除 —— 新图里没有画框了。 */
      var viewTop = py + ph / 2 + 26;
      var viewBot = C.DESIGN.h - (view.safeBottom || 0) - 24;
      var viewH = Math.max(120, viewBot - viewTop);
      var rows = Math.ceil(n / cols);
      var contentH = rows * chh + Math.max(0, rows - 1) * gy2;
      var canScroll = contentH > viewH + 1;
      state.lvScrollMax = canScroll ? (contentH - viewH) : 0;
      if (!(state.lvScroll > 0)) state.lvScroll = 0;
      if (state.lvScroll > state.lvScrollMax) state.lvScroll = state.lvScrollMax;
      /* 记住视口，供按下时判断「这一下是滑动还是点卡片」 */
      state.lvView = canScroll ? { x: 0, y: viewTop, w: C.DESIGN.w, h: viewH } : null;
      var sc = state.lvScroll || 0;

      ctx.save();
      if (canScroll) {
        ctx.beginPath();
        ctx.rect(0, viewTop, C.DESIGN.w, viewH);
        ctx.clip();
      }
      for (var i = 0; i < n; i++) {
        var idx = CH.from + i;
        var cx = x0 + (i % cols) * (cw + gx);
        var cy = viewTop - sc + chh / 2 + Math.floor(i / cols) * (chh + gy2);
        if (canScroll && (cy + chh / 2 < viewTop - 8 || cy - chh / 2 > viewBot + 8)) continue;
        var locked = (idx + 1) > state.save.unlockedMax;
        var press = state.press === 'lvl_' + (idx + 1);
        // 入场：opacity 0→1 / translateY +12→0，240ms，错峰 i×24ms
        var tk = Math.max(0, Math.min(1, (state.pageT - i * 24) / 240));
        tk = 1 - (1 - tk) * (1 - tk);
        var cellY = cy + (1 - tk) * 12;
        ctx.save();
        ctx.globalAlpha = tk;
        cardBox(cx - cw / 2, cellY - chh / 2 + (press ? 2 : 0), cw, chh, C.CARD.radius,
          { fill: locked ? COL.disabledBg : COL.card });

        // 原关号大字 → 该关目标图案缩略图
        var lv = LEVELS[idx];
        if (locked) {
          /* v0.71：未解锁不再画「灰化剪影」—— 灰化仍然把答案形状暴露给玩家。
           * 图案位置只留一枚锁 + 「待解锁」，通关后才画真正的轮廓。 */
          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, cellY - 30, 43, 0, Math.PI * 2);
          ctx.setLineDash([7, 7]);
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = hexA(COL.disabledIcon || '#C3CDD9', 0.62);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
          drawIcon('lock', cx, cellY - 32, COL.textSub, 1.5);
          text('待解锁', cx, cellY + 44, 18, COL.textSub, 'center', '600');
        } else {
          drawLevelThumb(lv.outline, cx, cellY - 30, 116, 104,
            COL.targetFill, COL.targetEdge, lv.holes);
          var stars = state.save.starOf[String(idx + 1)] || 0;
          for (var s = 0; s < 3; s++) {
            drawStar(cx - 40 + s * 40, cellY + 42, 17, s < stars);
          }
          /* v0.40：已通关但还没满 3 星 → 关号右边标出「升下一星还能补多少」。
           * 不标出来，玩家根本不知道重玩老关有进账 —— 那这次改动就白做了。
           * 标签压在整卡热区里，点它和点卡片同效，不需要单独 addHit。 */
          if (stars > 0 && stars < 3) {
            var SRt = C.ECON.starReward;
            var sp = state.save.starPaid || {};
            var paidN = (typeof sp[String(idx + 1)] === 'number')
              ? sp[String(idx + 1)] : (SRt[stars - 1] || 0);
            var rest = Math.max(0, (SRt[stars] || 0) - paidN);
            if (rest > 0) drawStarGainTag(cx + 46, cellY + 74, rest);
          }
        }
        /* v0.87：星星行下方的「小字关号」整颗删掉（用户要求「关卡下面的计数删掉」）。
         * 关卡的身份已经是那颗目标图案（字母 / 生肖 / 舞者…），关号重复一遍只是噪音；
         * 真要看关号，对局页卡纸顶部一直有「第 N 关 · 兔」。
         * 右上角那枚「↑N」补星标签保留 —— 它是有用的账，不是计数。 */
        ctx.restore();
        /* 滚出视口的卡片不加热区（否则会点到底下看不见的关） */
        if (canScroll && (cellY + chh / 2 < viewTop + 4 || cellY - chh / 2 > viewBot - 4)) continue;
        addHit(cx, cellY, cw, chh, 'lvl_' + (idx + 1), 'btn');
      }
      ctx.restore();

      /* 滚动条：只有需要滚时才画，给一个「下面还有」的信号 */
      if (canScroll) {
        var trackX = C.DESIGN.w - 14, trackY = viewTop + 8, trackH = viewH - 16;
        var th = Math.max(48, trackH * viewH / contentH);
        var ty = trackY + (trackH - th) * (sc / (contentH - viewH || 1));
        ctx.save();
        rr(trackX - 3, trackY, 6, trackH, 3);
        ctx.fillStyle = state.darkUi ? 'rgba(255,255,255,0.10)' : 'rgba(96,64,32,0.06)';
        ctx.fill();
        rr(trackX - 3, ty, 6, th, 3);
        ctx.fillStyle = state.darkUi ? 'rgba(255,255,255,0.34)' : 'rgba(96,64,32,0.22)';
        ctx.fill();
        ctx.restore();
      }
    }

    /* ---------------- 对局页 HUD（v0.17） ----------------
     * 局内会因「买提示 / 巧币复活」扣钱，玩家不能等到退回主页才知道余量，
     * 所以顶栏常驻一对胶囊（巧币在上、体力在下，与主页同序）。
     * 放在**左侧**：真机右上角是微信原生胶囊按钮（系统层盖在画布之上），
     * 画在右边会被压掉一半，而网页预览里完全看不出来。
     * 几何全取自 config.LAYOUT.HUD_MIN，验收脚本读同一组数，避免两边抄魔数。 */
    /* v0.40：关卡卡片的「升星还能补多少」小标签（金色胶囊 + ↑N）
     * 尺寸按文字宽度自适应，最长是「↑21」这种 3 字符，胶囊最宽 ~44 < 卡片右边距。 */
    function drawStarGainTag(x, y, n) {
      var t = '↑' + n, h = 20;
      ctx.font = font(15, '700');
      var w = Math.max(32, meas(t) + 14);
      ctx.save();
      rr(x - w / 2, y - h / 2, w, h, h / 2);
      ctx.fillStyle = 'rgba(233,177,106,0.18)';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(233,177,106,0.55)';
      ctx.stroke();
      ctx.restore();
      /* 深色皮肤下 goldDeep 压不住深灰卡片，改用亮金（浅色仍用深金，白底才看得清） */
      text(t, x, y + 1, 16, state.darkUi ? COL.gold : COL.goldDeep, 'center', '700');
    }

    /* v0.40：结算页「升到 ★★」用的星符串。
     * 不用 String.prototype.repeat —— 小游戏基础库版本参差，手拼最稳。 */
    function starTag(r) {
      var n = Math.max(1, Math.min(3, (r && (r.bestStars || r.stars)) || 1));
      var t = '';
      for (var i = 0; i < n; i++) t += '★';
      return t;
    }

    /* 位数兜底：巧币真攒到一万以上时，`10000` 这种 5 位数即使用 18px 也塞不进
     * 127 宽的胶囊（会顶到倒计时胶囊上）。折算成「1.2万 / 10亿」后最宽 4 个字符，
     * 宽度问题从根上消失，也不比一串数字更难读。 */
    function shortNum(n) {
      n = Math.max(0, Math.floor(n || 0));
      if (n < 10000) return String(n);
      if (n < 100000000) {
        return (n / 10000).toFixed(n < 100000 ? 1 : 0).replace(/\.0$/, '') + '万';
      }
      return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '亿';
    }

    function playHud(cy) {
      var M = C.LAYOUT.HUD_MIN, s = state.save;
      var rows = [
        { icon: 'coin', color: COL.gold, scale: M.coinScale, num: shortNum(s.coin), sub: '' },
        { icon: 'energy', color: '#3DBEF0', scale: M.energyScale,
          num: shortNum(s.energy), sub: '/' + s.energyMax }
      ];
      var ratio = M.subFontSize / M.fontSize;
      /* 两行等长（沿用主页 v0.7.1 的规矩：一长一短斜着难看），
       * 先量各自文字取最大值；超过 maxW 就按 2px 递减字号，宁可变小也不许撑出屏幕。 */
      var fsz = M.fontSize, wEach = 0, guard = 0;
      while (guard++ < 20) {
        wEach = 0;
        for (var i = 0; i < rows.length; i++) {
          ctx.font = font(fsz, M.fontWeight);
          var w = M.padL + meas(rows[i].num) + M.padR;
          if (rows[i].sub) {
            ctx.font = font(Math.max(12, Math.round(fsz * ratio)), M.fontWeight);
            w += meas(rows[i].sub);
          }
          if (w > wEach) wEach = w;
        }
        if (wEach <= M.maxW || fsz <= M.minFontSize) break;
        fsz -= 2;
      }
      /* v0.29.1：回到左上角（返回按钮 108 与倒计时 255 之间）；topShift 让两枚胶囊再上移一点。 */
      var x = M.rightAnchor ? (C.DESIGN.w - M.rightPad - wEach) : M.left;
      var ph = M.pillH;
      var subFs = Math.max(12, Math.round(fsz * ratio));
      for (var k = 0; k < rows.length; k++) {
        var r = rows[k], rowY = cy - (M.topShift || 0) + (k - 0.5) * M.rowGap;
        ctx.save();
        shadow(8, 3, 'rgba(96,64,32,0.20)');
        rr(x, rowY - ph / 2, wEach, ph, ph / 2);
        /* v0.38：与主页 HUD 一致 —— 夜间护眼深底改用半透明白胶囊 */
        ctx.fillStyle = (state.darkUi && M.pillFillDark) ? M.pillFillDark : M.pillFill;
        ctx.fill();
        noShadow();
        ctx.lineWidth = M.border;
        ctx.strokeStyle = M.pillStroke;
        ctx.stroke();
        ctx.restore();
        drawIcon(r.icon, x + M.iconInset, rowY, r.color, r.scale);
        text(r.num, x + M.padL, rowY + 1, fsz, M.textColor, 'left', M.fontWeight);
        if (r.sub) {
          ctx.save();
          ctx.font = font(fsz, M.fontWeight);
          var nw = meas(r.num);
          ctx.restore();
          /* 分母压暗一点：一眼看到「现在还剩多少」，上限是次要信息。
           * v0.87：原来是 rgba(255,255,255,0.72) —— 白字是 v0.38 深色胶囊时代留下的，
           * 现在胶囊恒为奶油白（pillFill 0.95），白字压在奶油上等于没写，
           * 真机上「/16」直接消失（用户截图反馈「体力后面的数字看不见了」）。
           * 改成正文墨色 72%：仍是次要信息，对奶油底的对比度约 4.9:1，读得清。 */
          text(r.sub, x + M.padL + nw + 1, rowY + 2, subFs,
            hexA(M.textColor, 0.72), 'left', M.fontWeight);
        }
      }
    }

    /* ================= v0.21 教学绘制 =================
     * 分三层：
     *   ① drawTutGhost —— 画在轮廓之后、板件之前：把还没放对的标准解淡显成彩色虚影
     *   ② drawTutStage —— v0.100：画布中央的「拼法示意」卡（分块着色 + 白手演拖/转/翻）
     *   ③ drawTutTip   —— 画在板件/托盘之后：顶部一行指令 + 手势图标 + 跳过（右下角）
     * 分开画的理由和提示层一样：虚影要在玩家自己的板下面（不然糊住真实板件），
     * 文字与示意卡要在最上面（不然被板压住）。
     */
    var TUT_ICON = { drag: '拖', rot: '转', flip: '翻' };

    function drawTutGhost(lv) {
      /* v0.66：白纸模式不画虚影 —— 虚影正是这次要去掉的东西。
       * 教学改成纯文字指令（tutStep 的 free 分支），画面上不给任何落点。 */
      if (state.free) return;
      var T = C.TUTORIAL, step = tutStep(), i;
      /* 目标：当前这一块的落点脉冲得更亮，其余虚影保持低透明度 */
      for (i = 0; i < lv.solution.length; i++) {
        var st = lv.solution[i], p = pieceOf(st.id);
        if (pieceSolved(p, st)) continue;      // 已放对的不再盖虚影（会糊掉真板）
        var gp = G.toWorld(LOCAL[st.id], st).map(function (v) { return [w2d(v[0]), h2d(v[1])]; });
        var isCur = !!(step && step.id === st.id && step.kind === 'drag');
        var ga = isCur
          ? (T.ghostAlpha + 0.10 + 0.06 * Math.sin(state.time / 220))
          : T.ghostAlpha;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(gp[0][0], gp[0][1]);
        for (var gi = 1; gi < gp.length; gi++) ctx.lineTo(gp[gi][0], gp[gi][1]);
        ctx.closePath();
        ctx.globalAlpha = ga;
        ctx.fillStyle = DS.pieces[st.id].color;
        ctx.fill();
        ctx.globalAlpha = isCur ? 0.95 : 0.55;
        ctx.lineWidth = isCur ? 3 : 2;
        ctx.setLineDash([8, 6]);
        ctx.strokeStyle = isCur ? COL.goldDeep : COL.gold;
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    }

    /* 手势图标：用最少的笔画讲清"手指怎么动"，尺寸按 T.iconR 缩放 */
    function drawTutIcon(kind, cx, cy, r) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = COL.goldDeep;
      ctx.fillStyle = COL.goldDeep;
      ctx.lineWidth = Math.max(2.4, r * 0.16);
      /* v0.106：图标按「这一步到底要干什么」选，不再一律画"方块→虚框"。
       * 用户 12/4：「文字提示开头用到的图标是什么意思，用法不贴合实际需要换掉」——
       * 那句「① 看中间的拼法，题目在左上角」配一个"把方块拖进虚线框"的图标，
       * 说的是第二步的事，读起来对不上。现在 look=眼睛 / drag=小手 / tap=时钟。 */
      if (kind === 'look') {
        /* 眼睛：眼白 + 深金瞳孔 + 一点高光 —— "看这里" */
        ctx.beginPath();
        ctx.moveTo(-r * 0.82, 0);
        ctx.quadraticCurveTo(0, -r * 0.90, r * 0.82, 0);
        ctx.quadraticCurveTo(0, r * 0.66, -r * 0.82, 0);
        ctx.closePath();
        ctx.fillStyle = 'rgba(255,252,244,0.95)';
        ctx.fill();
        ctx.lineWidth = Math.max(2.2, r * 0.14);
        ctx.strokeStyle = COL.goldDeep;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, -r * 0.02, r * 0.27, 0, Math.PI * 2);
        ctx.fillStyle = COL.goldDeep;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(-r * 0.10, -r * 0.12, r * 0.08, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.95)';
        ctx.fill();
      } else if (kind === 'hand' || kind === 'drag' || kind === 'snap') {
        /* 拖：直接用用户给的那只卡通手（ic_hand.png），不再画纯色矢量剪影。
         * v0.110：用户 12/5 图二「右上角文字提示使用的小手有问题，统一用我之前
         * 发给你的图标」—— 旧版这条走了 drawHandPointer 的 solid 分支（纯金剪影），
         * 画出来是一坨五指朝上的手掌，和画布上那只手完全不是一只。
         * 锚点是食指指尖，按 r 把整手缩到约 1.6r、摆进图标圈中间。 */
        ctx.restore();
        var hk = r / 30;
        drawHandPointer(cx - 10 * hk, cy - 21 * hk, r * 0.95, 1);
        return;
      } else if (kind === 'tap' || kind === 'wait') {
        /* 停手等判定：小时钟（表盘 + 两根指针 + 顶部小钮） */
        ctx.beginPath();
        ctx.arc(0, r * 0.06, r * 0.74, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,252,244,0.95)';
        ctx.fill();
        ctx.lineWidth = Math.max(2.2, r * 0.14);
        ctx.strokeStyle = COL.goldDeep;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, r * 0.06); ctx.lineTo(0, -r * 0.42);
        ctx.moveTo(0, r * 0.06); ctx.lineTo(r * 0.36, r * 0.24);
        ctx.lineWidth = Math.max(2.4, r * 0.15);
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-r * 0.16, -r * 0.82);
        ctx.lineTo(r * 0.16, -r * 0.82);
        ctx.stroke();
      } else if (kind === 'rot') {
        /* 圆弧 + 箭头：转 */
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.78, -0.5, 4.3);
        ctx.stroke();
        var ax = Math.cos(-0.5) * r * 0.78, ay = Math.sin(-0.5) * r * 0.78;
        ctx.beginPath();
        ctx.moveTo(ax - r * 0.34, ay - r * 0.06);
        ctx.lineTo(ax + r * 0.18, ay + r * 0.24);
        ctx.lineTo(ax + r * 0.06, ay - r * 0.36);
        ctx.closePath();
        ctx.fill();
      } else if (kind === 'flip') {
        /* 双向箭头：翻 */
        ctx.beginPath();
        ctx.moveTo(-r * 0.62, -r * 0.26); ctx.lineTo(r * 0.58, -r * 0.26);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(r * 0.62, r * 0.26); ctx.lineTo(-r * 0.58, r * 0.26);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(r * 0.62, -r * 0.26); ctx.lineTo(r * 0.24, -r * 0.56);
        ctx.lineTo(r * 0.24, r * 0.04);
        ctx.closePath(); ctx.fill();
        ctx.beginPath();
        ctx.moveTo(-r * 0.62, r * 0.26); ctx.lineTo(-r * 0.24, r * 0.56);
        ctx.lineTo(-r * 0.24, -r * 0.04);
        ctx.closePath(); ctx.fill();
      } else {
        /* v0.106：其余情形一律用小手兜底 —— 旧的"方框拖进虚框"已经没人用，
         * 留着只会再出现"图标在讲别的事"。v0.110 起与上面同一只 PNG 手。 */
        ctx.restore();
        drawHandPointer(cx - 10 * (r / 30), cy - 21 * (r / 30), r * 0.95, 1);
        return;
      }
      ctx.restore();
    }

    /* 小手该按在哪：多边形里最靠「右下」的那个顶点，朝质心收 38%。
     * 指尖必须落在块**里面**（否则看着像指着隔壁那块），手身又要挂在块**外面**
     * （否则整只手把这块盖住）；顶点朝质心收 38% 两头都满足。 */
    function handAnchorOnPoly(pts) {
      if (!pts || pts.length < 3) return [0, 0];
      var i, vi = 0, best = -1e9;
      for (i = 0; i < pts.length; i++) {
        var sc = pts[i][0] + pts[i][1];        // 屏幕坐标 y 朝下：x+y 最大 = 最右下
        if (sc > best) { best = sc; vi = i; }
      }
      var c = G.centroid(pts), k = 0.38;
      return [pts[vi][0] + (c[0] - pts[vi][0]) * k, pts[vi][1] + (c[1] - pts[vi][1]) * k];
    }

    /* 把"这一步要用哪块"圈出来：托盘里圈板件、已经在台上就圈台上那块。
     * 窗口文字写的是「亮起来的这块」，所以必须真有一块在亮 —— 否则玩家会盯着
     * 一动不动的一句话找半天。箭头压在包围盒上方（太靠上会顶到指令行，那就翻到下方）。 */
    function drawTutFocus() {
      var step = tutStep();
      if (!step) return;
      var p = pieceOf(step.id);
      /* v0.106：白纸教学也要有一只手指在**真实的那块板**上。
       * 用户 12/4：「小手示意玩家拖动的是底下的实际用到的板子」——
       * 示意卡里那只手演的是"拖/转/翻"的动作，画布上这只才是"要你拖这块"。
       * 指哪一块：和示意卡同一块（tutDemoIdx）；它已经放对了就顺延到第一块没放对的。
       * 白纸模式的 tutStep 不带 id（它不点名），所以这里自己从 solution 里挑。 */
      if (!p && state.free && state.tut) {
        var lvF = LEVELS[state.levelIdx];
        if (lvF && lvF.solution) {
          var diF = state.tut.demoIdx;
          if (diF == null) { diF = tutDemoIdx(lvF); state.tut.demoIdx = diF; }
          var stF = lvF.solution[diF], candF = null;
          if (stF) candF = pieceOf(stF.id);
          if (candF && pieceSolved(candF, stF)) {
            candF = null;
            for (var fi = 0; fi < lvF.solution.length; fi++) {
              var pf = pieceOf(lvF.solution[fi].id);
              if (pf && !pieceSolved(pf, lvF.solution[fi])) { candF = pf; break; }
            }
          }
          p = candF;
        }
      }
      if (!p) return;
      var pts = p.onBoard ? piecePolyDesign(p) : trayPoly(p);
      if (!pts || !pts.length) return;
      var a = 0.55 + 0.30 * Math.sin(state.time / 180);
      var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, i;
      for (i = 0; i < pts.length; i++) {
        if (pts[i][0] < minX) minX = pts[i][0];
        if (pts[i][0] > maxX) maxX = pts[i][0];
        if (pts[i][1] < minY) minY = pts[i][1];
        if (pts[i][1] > maxY) maxY = pts[i][1];
      }
      ctx.save();
      ctx.beginPath();
      for (i = 0; i < pts.length; i++) {
        if (i === 0) ctx.moveTo(pts[i][0], pts[i][1]); else ctx.lineTo(pts[i][0], pts[i][1]);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,185,61,0.14)';
      ctx.fill();
      /* 白描边打底 + 金色虚线环：板件本身就是暖色（橙/黄）时，
       * 单靠一圈金线看不出"被选中"，垫一层白边才在任何底色上都跳出来。 */
      ctx.lineWidth = 9;
      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.stroke();
      ctx.lineWidth = 4.5;
      ctx.strokeStyle = 'rgba(255,159,28,' + a.toFixed(2) + ')';
      ctx.stroke();

      /* v0.106：白纸教学在真实板件上按一只卡通小手（托盘里的 / 已在纸上的）。
       * v0.110：两手改动 ——
       *  ① 手跟着**玩家当前选中的那块板**走（用户 12/5 图三：亮着的是上面那块
       *     绿三角，小手却压在下面那块橙板上，看着像指错了块）；
       *  ② 指尖落在**块内部**靠外沿处（顶点朝质心收 38%），手身挂在块外 ——
       *     旧版把指尖钉在包围盒右下角，正好是两块的交界，整只手就盖到隔壁那块上。 */
      if (state.free) {
        var hp = p, hpts = pts;
        var sp = state.selId ? pieceOf(state.selId) : null;
        if (sp && sp.id !== p.id) {
          var lvS = LEVELS[state.levelIdx], stS = null, si;
          if (lvS && lvS.solution) {
            for (si = 0; si < lvS.solution.length; si++) {
              if (lvS.solution[si].id === sp.id) { stS = lvS.solution[si]; break; }
            }
          }
          /* 只跟「还没放对」的那块：已经拼好的块不需要再指 */
          if (!stS || !pieceSolved(sp, stS)) {
            var spts = sp.onBoard ? piecePolyDesign(sp) : trayPoly(sp);
            if (spts && spts.length >= 3) { hp = sp; hpts = spts; }
          }
        }
        var an = handAnchorOnPoly(hpts);
        var hx = an[0], hy = an[1];
        var canvasB = LAY.BOARD;
        if (hy > canvasB.y + (canvasB.h || canvasB.size) - 30) hy = canvasB.y + (canvasB.h || canvasB.size) - 30;
        drawHandPointer(hx, hy - Math.abs(Math.sin(state.time / 320)) * 6,
          C.TUTORIAL.handSize || 40, 0.95);
        ctx.restore();
        return;
      }
      /* 箭头只在"还在托盘里"时画：台上那块已经有白+金双圈，
       * 再压一个箭头反而挡住板件本身。 */
      if (p.onBoard) { ctx.restore(); return; }
      /* 箭头：默认在包围盒上方往下指；离指令行太近就翻到下方往上指 */
      var T = C.TUTORIAL, B = LAY.BOARD;
      var cx = (minX + maxX) / 2;
      var up = (minY - 34) > (B.y + T.textY + 34);
      var ay = up ? (minY - 30) : (maxY + 30);
      var bob = Math.sin(state.time / 200) * 4;
      ctx.beginPath();
      if (up) {
        ctx.moveTo(cx, ay + 18 + bob);
        ctx.lineTo(cx - 16, ay - 8 + bob);
        ctx.lineTo(cx + 16, ay - 8 + bob);
      } else {
        ctx.moveTo(cx, ay - 18 + bob);
        ctx.lineTo(cx - 16, ay + 8 + bob);
        ctx.lineTo(cx + 16, ay + 8 + bob);
      }
      ctx.closePath();
      ctx.fillStyle = COL.goldDeep;
      ctx.fill();
      ctx.restore();
    }

    /* ================= v0.100 教学演示卡 =================
     * 用户反馈（12/4）：「现在的教学根本不知道在干嘛。应该在画布中央区域把图形
     * 怎么拼的图案画出来，然后用一个白色的小手放在板件上，示意玩家把板件拖到
     * 对应的位置并旋转、翻面；需要翻面时要提示双击板子或点翻面按钮。」
     *
     * 所以这一版不再是"顶上一句话 + 一个飘在半空的手指"，改成在画布中央摆一张卡：
     *   · 卡里是这一关**标准解的分块着色图** —— 一眼看懂"这几块这样拼成这个形"；
     *   · 留一块先不摆，白色小手把它从旁边拖到位（0~30%）、转正（30~52%）、
     *     需要翻面时双击翻面（52~70%），最后停住亮一圈（70~100%），循环播放；
     *   · 玩家摆到第 3 块（T.stageOnUntil）就收起；正在拖动时整张卡降透明让路。
     * 全部画在 canvas 上：不挂热区、不改判定、不影响星级与计时。
     */
    function tutStageGeo(lv) {
      var T = C.TUTORIAL, B = LAY.BOARD, i, j;
      if (!lv || !lv.solution || !lv.solution.length) return null;
      var w = T.stageW || 404, h = T.stageH || 336;
      /* 卡片放在拼图区中偏右：左边要给白纸模式的题目卡（x ≤ 224）让位。 */
      var R = {
        x: B.x + B.size * 0.62 - w / 2,
        y: B.y + B.size * 0.5 - h / 2,
        w: w, h: h
      };
      var padX = 32, padT = 56, padB = 50;
      var bx = 1e9, by = 1e9, bx2 = -1e9, by2 = -1e9;
      for (i = 0; i < lv.solution.length; i++) {
        var poly = G.toWorld(LOCAL[lv.solution[i].id], lv.solution[i]);
        for (j = 0; j < poly.length; j++) {
          if (poly[j][0] < bx) bx = poly[j][0];
          if (poly[j][0] > bx2) bx2 = poly[j][0];
          if (poly[j][1] < by) by = poly[j][1];
          if (poly[j][1] > by2) by2 = poly[j][1];
        }
      }
      if (!(bx2 > bx) || !(by2 > by)) return null;
      var iw = w - padX * 2, ih = h - padT - padB;
      var k = Math.min(iw / (bx2 - bx), ih / (by2 - by));
      R.k = k;
      R.ox = R.x + padX + (iw - (bx2 - bx) * k) / 2 - bx * k;
      R.oy = R.y + padT + (ih - (by2 - by) * k) / 2 - by * k;
      return R;
    }

    /* 演示哪一块：优先"需要翻面"的那块（四巧板第 1 关是 C），
     * 其次"要转角度"的那块（七巧板第 1 关是 T2），都没有就演示第一块。
     * 这样第 1 关需要哪种手势，演示里就一定会演到那种手势。 */
    function tutDemoIdx(lv) {
      var sol = (lv && lv.solution) || [], i;
      for (i = 0; i < sol.length; i++) if (sol[i].flipped) return i;
      for (i = 0; i < sol.length; i++) if (Math.abs(((sol[i].angle || 0) % 360)) > 5) return i;
      return 0;
    }

    /* 白色卡通小手 —— v0.106.1 按用户给的参考图重画。
     *
     * 参考图（竖食指的卡通手）的识别点，逐条落到路径上：
     *   · 食指细长、斜向右下伸，比其余三指高出一截 —— 一眼是"指"；
     *   · 右侧三个**独立圆顶 + 深 V 指缝** = 蜷起的中指/无名指/小指。
     *     上一版只有三个很浅的波浪、指缝没有凹下去，所以远看像"一团"而不是手；
     *   · 左侧拇指张开、尖朝左上，和食指根之间有一个明确的 V 形凹口；
     *   · 手掌宽、掌根圆，重心落在右下；
     *   · 白→浅灰渐变填充 + 近黑色粗描边（上一版是棕色细边，在浅色卡纸上糊掉）。
     *
     * 一条闭合路径一次 fill、一次 stroke，内部不会出现"拼块裂缝"。
     * 指尖落在 (0,0)，手背朝右下。col 给定时画纯色剪影（教学顶栏金色小图标用）。 */
    function drawHandPointer(x, y, u, alpha, col) {
      var a = alpha == null ? 1 : alpha;
      if (a <= 0.01) return;
      var k = (u || 40) / 40;          // 以 40px 为基准等比缩放
      var solid = !!col;
      /* v0.107：用户 12/4 第三次反馈给了这张卡通点击手的 PNG（ic_hand.png），
       * 明确要「把你自己画出来的小手换掉」—— 图片优先，下面的手绘路径只作兜底：
       * 资源没加载完 / 顶栏那颗纯色金色小图标（col 给定）仍走矢量。
       *
       * 锚点：图里食指指尖（含虚线外框）落在 (100,10) / 309×242，
       * 手背朝右下 —— 和旧矢量口径一致，所以调用方（卡内 + 画布上）一个坐标都不用改。
       * u=40 时整手高度取 66px（旧矢量约 64px），视觉大小几乎不变。
       *
       * v0.110：**不再有纯色剪影分支** —— 顶栏那颗小图标以前传 col 走矢量，
       * 画出来是一坨五指朝上的手掌（用户 12/5 图二），和画布上这只不是一只。
       * 现在只要图在就一律用这张 PNG，col 只留给资源没加载完时的兜底。 */
      var handImg = env.images && env.images.ic_hand;
      if (handImg) {
        var hh = 66 * k, sc = hh / (handImg.height || 242), hw = handImg.width * sc;
        ctx.save();
        ctx.globalAlpha *= a;
        try { ctx.drawImage(handImg, x - 100 * sc, y - 10 * sc, hw, hh); } catch (e) {}
        ctx.restore();
        return;
      }
      ctx.save();
      ctx.globalAlpha *= a;
      ctx.translate(x, y);
      ctx.rotate(-0.07);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      function path() {
        ctx.beginPath();
        ctx.moveTo(0, 0);                                                     // 指尖
        ctx.bezierCurveTo(4.2 * k, 0.5 * k, 6.4 * k, 4 * k, 7 * k, 10 * k);    // 指尖圆头
        ctx.lineTo(11 * k, 29 * k);                                           // 食指右壁（斜向右下）
        ctx.quadraticCurveTo(12 * k, 33 * k, 14.5 * k, 27.5 * k);             // 食指根的 V 谷
        ctx.quadraticCurveTo(16 * k, 17 * k, 20.5 * k, 17 * k);               // 中指圆顶
        ctx.quadraticCurveTo(25 * k, 17 * k, 25 * k, 25 * k);
        ctx.quadraticCurveTo(25 * k, 29 * k, 27.5 * k, 26 * k);               // 中/无名指 V 谷
        ctx.quadraticCurveTo(29 * k, 16 * k, 33 * k, 16 * k);                 // 无名指圆顶
        ctx.quadraticCurveTo(37.5 * k, 16 * k, 37.5 * k, 24 * k);
        ctx.quadraticCurveTo(37.5 * k, 28 * k, 40 * k, 25 * k);               // 无名/小指 V 谷
        ctx.quadraticCurveTo(41.5 * k, 19 * k, 44.5 * k, 19.5 * k);           // 小指圆顶
        ctx.quadraticCurveTo(48 * k, 20.5 * k, 47.5 * k, 30 * k);
        ctx.quadraticCurveTo(49.5 * k, 44 * k, 45 * k, 54 * k);               // 手掌右缘
        ctx.quadraticCurveTo(41 * k, 61 * k, 32 * k, 62 * k);                 // 掌根圆角
        ctx.quadraticCurveTo(20 * k, 64 * k, 12 * k, 58.5 * k);               // 掌根底
        ctx.lineTo(8 * k, 47 * k);                                            // 手掌左壁
        ctx.quadraticCurveTo(-1 * k, 46 * k, -5 * k, 41 * k);                 // 拇指下缘
        ctx.quadraticCurveTo(-13 * k, 37 * k, -13.5 * k, 32 * k);             // 拇指尖（朝左上）
        ctx.quadraticCurveTo(-14 * k, 27 * k, -6 * k, 26 * k);                // 拇指上缘
        ctx.quadraticCurveTo(1 * k, 25.5 * k, 0 * k, 29.5 * k);               // 食指/拇指 V 凹口
        ctx.quadraticCurveTo(-1 * k, 26 * k, -3.5 * k, 24 * k);               // 回到食指左壁
        ctx.lineTo(-4.5 * k, 11 * k);
        ctx.bezierCurveTo(-5.2 * k, 4 * k, -4 * k, 0, 0, 0);                  // 指尖圆头（左）
        ctx.closePath();
      }

      if (solid) {
        path();
        ctx.fillStyle = col;
        ctx.fill();
      } else {
        ctx.save();
        ctx.shadowColor = 'rgba(40,32,20,0.26)';
        ctx.shadowBlur = 7 * k;
        ctx.shadowOffsetY = 3 * k;
        path();
        var grd = ctx.createLinearGradient(-12 * k, 0, 40 * k, 62 * k);
        grd.addColorStop(0, '#ECEEF0');
        grd.addColorStop(0.45, '#F7F8F9');
        grd.addColorStop(1, '#FFFFFF');
        ctx.fillStyle = grd;
        ctx.fill();
        ctx.restore();
        path();
        ctx.lineWidth = Math.max(2, 2.8 * k);
        ctx.strokeStyle = 'rgba(38,38,40,0.94)';
        ctx.stroke();
      }
      ctx.restore();
    }

    function drawTutStage(lv) {
      if (!state.tut || !lv) return;
      var T = C.TUTORIAL;
      /* v0.106：不再按「摆了几块」收起 —— 用户 12/4：
       * 「拼法示意不能消失掉，需要玩家按照拼法示意拼接通关才消失，或者点击跳过教学」。
       * 收场只剩两条路：通关（state.tut 随之清掉）或点「跳过教学」（tutSkip）。
       * 遮挡问题用透明度解决：动手后 0.62、拖动中 0.42。 */
      var R = state.tut.geo;
      if (R === undefined) { R = tutStageGeo(lv); state.tut.geo = R; }
      if (!R || !lv.solution || !lv.solution.length) return;
      var sol = lv.solution, i, j;
      var di = state.tut.demoIdx;
      if (di == null) { di = tutDemoIdx(lv); state.tut.demoIdx = di; }
      var demo = sol[di];
      if (!demo) return;

      /* 玩家开始动手后整张卡退到半透明；按下拖动时再退一档，别挡住手上的反馈 */
      var cardA = state.steps >= 3 ? 0.5 : (state.steps >= 1 ? 0.66 : 1);
      if (state.drag) cardA *= 0.55;
      if (cardA <= 0.03) return;

      var per = T.demoMs || 4200;
      var ph = (state.time % per) / per;
      var ease = G.easeOutCubic;
      var pDrag = ease(Math.min(1, ph / 0.30));
      var pRot = Math.min(1, Math.max(0, (ph - 0.30) / 0.22));
      var pFlip = Math.min(1, Math.max(0, (ph - 0.52) / 0.18));
      var done = ph >= 0.70;

      ctx.save();
      ctx.globalAlpha *= cardA;
      /* v0.106：玩家摆起来以后卡片让路 —— 缩一档并靠到拼图区右上角。
       * 用户要求示意卡「不能消失」，但原尺寸挂在画布正中会一直压着拼图区，
       * 所以用「缩小 + 靠边」而不是「收起」：摆第 1 块后缩到 82%，第 3 块后 66%。 */
      if (state.steps >= 2) {
        var scCard = state.steps >= 3 ? 0.66 : 0.82;
        var BC = LAY.BOARD;
        var ccx0 = R.x + R.w * 0.5, ccy0 = R.y + R.h * 0.5;
        var ttx = BC.x + BC.size - R.w * scCard * 0.5 - 14;
        var tty = R.y + R.h * scCard * 0.5 + (state.steps >= 3 ? 8 : 0);
        ctx.translate(ttx, tty);
        ctx.scale(scCard, scCard);
        ctx.translate(-ccx0, -ccy0);
      }

      /* ---- 卡片底 ---- */
      ctx.save();
      ctx.shadowColor = 'rgba(74,50,20,0.18)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;
      rr(R.x, R.y, R.w, R.h, 26);
      ctx.fillStyle = state.darkUi ? 'rgba(24,30,40,0.94)' : 'rgba(255,252,244,0.96)';
      ctx.fill();
      ctx.restore();
      rr(R.x, R.y, R.w, R.h, 26);
      ctx.setLineDash([9, 7]);
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = 'rgba(214,164,68,0.60)';
      ctx.stroke();
      ctx.setLineDash([]);

      /* 标题：左边写"拼法示意"，右边挂一个小提示 */
      text('拼法示意', R.x + 26, R.y + 32, 22, COL.textSub, 'left', '600');
      text('照着摆', R.x + R.w - 26, R.y + 32, 20, 'rgba(150,124,78,0.9)', 'right', '500');

      /* ---- 落点虚线（演示块该去的地方） ---- */
      var slotPoly = G.toWorld(LOCAL[demo.id], demo);
      ctx.beginPath();
      for (j = 0; j < slotPoly.length; j++) {
        var sx = R.ox + slotPoly[j][0] * R.k, sy = R.oy + slotPoly[j][1] * R.k;
        if (j === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
      }
      ctx.closePath();
      ctx.setLineDash([8, 7]);
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = 'rgba(255,159,28,0.55)';
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,196,92,0.10)';
      ctx.fill();

      /* ---- 已经摆好的块（除演示块以外，全部按标准解就位） ---- */
      for (i = 0; i < sol.length; i++) {
        if (i === di) continue;
        var poly = G.toWorld(LOCAL[sol[i].id], sol[i]);
        ctx.beginPath();
        for (j = 0; j < poly.length; j++) {
          var px = R.ox + poly[j][0] * R.k, py = R.oy + poly[j][1] * R.k;
          if (j === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = DS.pieces[sol[i].id].color;
        ctx.globalAlpha = cardA * 0.92;
        ctx.fill();
        ctx.globalAlpha = cardA;
        /* 用自身颜色再描 2.6 的边：标准解各块之间本来留着 1~2 单位的判定缝，
         * 缩到 340 宽的卡里就是一道白线，看起来像"没拼严"。同色描边把缝吃掉，
         * 整张图先读成"一个完整图形"，块与块的界线交给色差去分。 */
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = DS.pieces[sol[i].id].color;
        ctx.stroke();
      }

      /* ---- 演示块：拖动 → 转正 → 翻面 ---- */
      var ang = (demo.angle || 0) - 46 * (1 - pRot);
      var flipOn = !!demo.flipped && pFlip >= 0.5;
      var fx = 1;
      if (demo.flipped && ph > 0.52) fx = Math.abs(pFlip * 2 - 1);
      var dpts = G.toWorld(LOCAL[demo.id], {
        x: demo.x, y: demo.y, angle: ang, flipped: flipOn
      });
      var cx = 0, cy = 0;
      for (j = 0; j < dpts.length; j++) {
        dpts[j][0] = R.ox + dpts[j][0] * R.k;
        dpts[j][1] = R.oy + dpts[j][1] * R.k;
        cx += dpts[j][0]; cy += dpts[j][1];
      }
      cx /= dpts.length; cy /= dpts.length;
      var offX = -128 * (1 - pDrag), offY = 104 * (1 - pDrag);
      var bMinX = 1e9, bMaxX = -1e9, bMaxY = -1e9;
      ctx.beginPath();
      for (j = 0; j < dpts.length; j++) {
        var qx = cx + (dpts[j][0] - cx) * fx + offX;
        var qy = dpts[j][1] + offY;
        if (qx < bMinX) bMinX = qx;
        if (qx > bMaxX) bMaxX = qx;
        if (qy > bMaxY) bMaxY = qy;
        if (j === 0) ctx.moveTo(qx, qy); else ctx.lineTo(qx, qy);
      }
      ctx.closePath();
      ctx.fillStyle = DS.pieces[demo.id].color;
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.stroke();

      /* 旋转提示：拖动结束后在块外面画一圈箭头 */
      if (ph >= 0.30 && ph < 0.54) {
        var rr2 = Math.max(46, R.k * 60);
        ctx.beginPath();
        ctx.arc(cx + offX, cy + offY, rr2, -0.6, 4.3);
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(214,150,44,0.9)';
        ctx.stroke();
        var ax = cx + offX + Math.cos(-0.6) * rr2, ay = cy + offY + Math.sin(-0.6) * rr2;
        ctx.beginPath();
        ctx.moveTo(ax - 11, ay - 2);
        ctx.lineTo(ax + 5, ay + 7);
        ctx.lineTo(ax + 1, ay - 11);
        ctx.closePath();
        ctx.fillStyle = 'rgba(214,150,44,0.95)';
        ctx.fill();
      }

      /* 翻面提示：两圈扩散涟漪 + 双向箭头，读作"双击" */
      if (demo.flipped && ph >= 0.52 && ph < 0.72) {
        for (var kk = 0; kk < 2; kk++) {
          var q2 = (pFlip * 2 + kk * 0.5) % 1;
          ctx.save();
          ctx.globalAlpha = cardA * (1 - q2) * 0.7;
          ctx.beginPath();
          ctx.arc(cx + offX, cy + offY, 22 + q2 * 44, 0, Math.PI * 2);
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(255,159,28,0.95)';
          ctx.stroke();
          ctx.restore();
        }
        ctx.save();
        ctx.strokeStyle = 'rgba(120,96,56,0.75)';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(cx + offX - 34, cy + offY - 30); ctx.lineTo(cx + offX + 34, cy + offY - 30);
        ctx.moveTo(cx + offX + 34, cy + offY + 30); ctx.lineTo(cx + offX - 34, cy + offY + 30);
        ctx.stroke();
        ctx.restore();
      }

      /* 完成：块外面亮一圈金光，说明"摆到这样就对了" */
      if (done) {
        var pulse = 0.55 + 0.45 * Math.sin((ph - 0.70) / 0.30 * Math.PI * 2);
        ctx.save();
        ctx.globalAlpha = cardA * (0.35 + 0.45 * pulse);
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(30, R.k * 52), 0, Math.PI * 2);
        ctx.lineWidth = 3.4;
        ctx.strokeStyle = 'rgba(214,164,68,0.95)';
        ctx.stroke();
        ctx.restore();
      }

      /* ---- 白色小手 ---- */
      /* v0.106：指尖压在**演示块的右下檐**，手背朝右下伸到块外。
       * 旧版是「块质心 + (20,22)」，块大的时候手正好落在块中央，
       * 把演示块整个盖住 —— 玩家看不到"这块长什么样"，也不像在拖。 */
      /* 别让手压到底部那条说明药丸（它在卡底 46px 处），也别伸出卡外 */
      var hx = Math.max(R.x + 30, Math.min(bMaxX - 6, R.x + R.w - 30));
      var hy = Math.min(bMaxY + 4, R.y + R.h - 116);
      var handA = 1;
      if (ph < 0.04) handA = ph / 0.04;
      if (ph > 0.96) handA = Math.max(0, (1 - ph) / 0.04);
      if (ph < 0.72) drawHandPointer(hx, hy, T.handSize || 27, handA);

      /* ---- 说明文字：跟着演示进度换，一句话讲清当前这一步 ---- */
      var capL1 = '按住板子，拖到虚线处';
      var capL2 = '拖住小圆点，把板子转正';
      var capL3 = demo.flipped ? '要翻面：双击板子，或点下方翻面按钮' : '位置和角度对上就吸住';
      var capL4 = '这一关就是这样拼';
      var cap = ph < 0.30 ? capL1 : ph < 0.52 ? capL2 : ph < 0.70 ? capL3 : capL4;
      var capW = R.w - 40;
      var fs = 22;
      ctx.font = font(fs, '600');
      var cw = meas(cap);
      while (cw > capW && fs > 16) {
        fs -= 1;
        ctx.font = font(fs, '600');
        cw = meas(cap);
      }
      ctx.save();
      rr(R.x + 18, R.y + R.h - 46, R.w - 36, 34, 17);
      ctx.fillStyle = state.darkUi ? 'rgba(46,54,66,0.85)' : 'rgba(255,246,228,0.95)';
      ctx.fill();
      ctx.restore();
      text(cap, R.x + R.w / 2, R.y + R.h - 29, fs, state.darkUi ? '#F6E7C8' : '#7A5A22', 'center', '600');

      ctx.restore();
    }

    function drawTutTip(lv) {
      var T = C.TUTORIAL, B = LAY.BOARD;
      var step = tutStep();
      var txt = step ? step.text : '拼好了，点「下一关」继续';
      /* v0.106：图标看 step.demo（look/hand/tap/rot/flip），不再一律按 kind。 */
      var kind = step ? (step.demo || step.kind) : 'hand';

      /* 指令一行：图标 + 文字整体居中，文字过长时降字号兜底。
       * v0.66：白纸模式的左上角挂着题目卡（200×230），指令条不能再按整幅居中 ——
       * 那样药丸会压在卡片上（实测起飞位置 x≈58，卡片占 16~216）。
       * 这里把可用宽度收窄到「卡片右边 → 纸右边」，再在剩余空当里居中。 */
      var size = T.textSize, iconW = T.iconR * 2 + 14;
      ctx.font = font(size, '600');
      var tw = ctx.measureText ? meas(txt) : 300;
      var maxW = B.size - 120;
      if (state.free) {
        var Q = C.FREE.qcard || { dx: 16, w: 200 };
        var laneL = B.x + Q.dx + Q.w + 14;
        /* 右端要让开纸质返回键（宽 76，左沿在「纸右边 - 78」） */
        var laneR = B.x + B.size - 90;
        maxW = laneR - laneL - 32;      // 再让出药丸自己的左右内边距
      }
      while (tw + iconW > maxW && size > 18) {
        size -= 2;
        ctx.font = font(size, '600');
        tw = ctx.measureText ? meas(txt) : tw;
      }
      var groupW = iconW + tw;
      var gx;
      if (state.free) {
        var Q2 = C.FREE.qcard || { dx: 16, w: 200 };
        var l0 = B.x + Q2.dx + Q2.w + 14, r0 = B.x + B.size - 90;
        gx = l0 + (r0 - l0 - groupW) / 2;
        if (gx < l0) gx = l0;
      } else {
        gx = C.DESIGN.w / 2 - groupW / 2;
      }
      var gy = B.y + T.textY;
      /* 背部一层极淡底，避免虚影透上来压低文字对比度。
       * v0.38：夜间护眼的纸面是深色，白底会把浅墨字吞掉 → 改深底。 */
      ctx.save();
      rr(gx - 16, gy - 26, groupW + 32, 52, 26);
      ctx.fillStyle = state.darkUi ? 'rgba(12,18,28,0.72)' : 'rgba(255,255,255,0.82)';
      ctx.fill();
      ctx.restore();
      var bob = Math.sin(state.time / 260) * 3;
      drawTutIcon(kind, gx + T.iconR, gy + bob, T.iconR);
      /* v0.28：教学文字压在固定浅色提示条上，深色特效下也要用深色墨，避免白字白底 */
      text(txt, gx + iconW, gy, size, inkOnCard(false), 'left', '600');

      /* 跳过：用户 12/4 明确要求「跳过教学的文字放到画布右下角」。
       * 之前两种模式各挂各的（白纸模式挂在指令条下一行），位置飘忽、还压在题目卡边上。
       * 现在统一钉在**卡纸右下角**（进度条下方那条空白带），离拼图区和散放带都远，
       * 底下垫一层半透明纸色药丸，板件滑过去也读得清。 */
      var sx = B.x + B.size - T.skipW / 2 - 26;
      var sy = B.bottom - 40;
      ctx.save();
      rr(sx - T.skipW / 2 - 8, sy - 24, T.skipW + 16, 48, 24);
      ctx.fillStyle = state.darkUi ? 'rgba(12,18,28,0.42)' : 'rgba(255,255,255,0.55)';
      ctx.fill();
      ctx.restore();
      text(T.skipText, sx, sy, 22, inkOnCard(true), 'center', '500');
      ctx.save();
      ctx.strokeStyle = 'rgba(122,138,156,0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(sx - 44, sy + 15); ctx.lineTo(sx + 44, sy + 15);
      ctx.stroke();
      ctx.restore();
      addHit(sx, sy, T.skipW, 72, 'tut_skip');

      /* v0.99 第一版：三步进度圆点。让"这是一套有顺序的玩法"看得见，
       * 而不是一句会突变的话。画在指令条正下方，跳过在右端，互不遮挡。 */
      if (step && step.total && step.stage) {
        var n = step.total, gap = T.dotGap || 30, rdot = T.dotR || 7;
        var dx0 = gx + groupW / 2 - (n - 1) * gap / 2;
        var dy0 = gy + 33;
        for (var di = 0; di < n; di++) {
          var cur = (di + 1) === step.stage;
          ctx.save();
          ctx.beginPath();
          ctx.arc(dx0 + di * gap, dy0, cur ? rdot + 1 : rdot, 0, Math.PI * 2);
          ctx.fillStyle = cur ? COL.goldDeep : 'rgba(122,138,156,0.30)';
          ctx.fill();
          ctx.restore();
          /* v0.106：圆点可点 —— 玩家自己切到想看的那一步。
           * 热区不能走 addHit：它有 88×88 的下限，三个点间距才 30，
           * 三块热区会互相覆盖，点左边那颗实际打在最右那颗上（这就是"切换不到"）。
           * 这里按间距直接开三条窄热区，宽 = 间距 - 2。 */
          hits.push({ x: dx0 + di * gap - gap / 2 + 1, y: dy0 - 21, w: gap - 2, h: 42,
            id: 'tut_dot_' + (di + 1), kind: 'btn' });
        }
      }
    }

    /* ---------------- 对局页 ---------------- */
    /* ================= v0.66 白纸模式的绘制件 ================= */

    /* 纸面淡点阵：48 世界单位一格。平移不变判定下它不提供任何答案，
     * 只是帮玩家建立「我拼多大、拼在哪」的尺度感 —— 没有它，白纸会让人找不到比例。 */
    function drawDotGrid() {
      var B = LAY.BOARD, F = C.FREE;
      var step = (F.dotGrid || 48) * WS;
      var bottom = B.y + (B.h || B.size);
      var r = 1.2;
      ctx.save();
      ctx.fillStyle = 'rgba(96,64,32,' + (F.dotAlpha || 0.1) + ')';
      /* 360 多个点如果每个都 fillRect，就是每帧 360 次绘制调用（稳态帧总调用数会翻倍）。
       * 合成一条路径再 fill 一次：机器上看是 1 次绘制，人眼看完全一样。 */
      ctx.beginPath();
      for (var y = B.y + step; y < bottom - step * 0.5; y += step) {
        for (var x = B.x + step; x < B.x + B.size - step * 0.5; x += step) {
          ctx.rect(x - r, y - r, r * 2, r * 2);
        }
      }
      ctx.fill();
      ctx.restore();
    }

    /* v0.70：题目剪影只走这一条绘制路径 —— 小图和大图共用同一组已查板件。
     * 旧版大图只认 state.qhint.id，点题目卡放大时 id=null，刚钉住的板就"消失"了。
     * opt.highlight = 本次浮层新查的板（脉冲圈只给它）；opt.pulse = 是否画脉冲。 */
    /* ---- v0.106：剪影块间的缝宽 ---- */
    /* 点到线段距离（世界坐标），只给 seamGapWorld 用 */
    function ptSegDist(px, py, ax, ay, bx, by) {
      var vx = bx - ax, vy = by - ay, wx = px - ax, wy = py - ay;
      var L = vx * vx + vy * vy;
      var t = L ? (wx * vx + wy * vy) / L : 0;
      t = t < 0 ? 0 : (t > 1 ? 1 : t);
      var dx = px - (ax + vx * t), dy = py - (ay + vy * t);
      return Math.sqrt(dx * dx + dy * dy);
    }
    /* 标准解里「贴在一起的两块」之间最宽的那道缝（世界单位）。
     *
     * 为什么要量它：剪影是「7 块各自 closePath 后一次 fill」拼出来的，
     * 题库里同一关相邻两块的坐标本来就差 4~6 个单位（不是严格共边），
     * 缩到 200px 的挂卡上是一道 0.1~0.5px 的浅线，几乎看不见；
     * 但题目放大浮层把图案放到 470px 宽（sc≈0.7），同一道缝就有 3.2px ——
     * 用户 12/4 第 60 关「托盘」截图里的白线就是它。
     * 所以同色描边的宽度不能写死 2.4px，要按「缝在屏幕上的实际像素」给。 */
    function seamGapWorld(ps) {
      var n = ps.length, i, j, k, m, best = 0;
      var near = 0.15 * unitPx();          // 只有贴在一起的两块才算缝
      for (i = 0; i < n; i++) {
        if (!ps[i] || ps[i].length < 3) continue;
        for (j = i + 1; j < n; j++) {
          if (!ps[j] || ps[j].length < 3) continue;
          var A = ps[i], B = ps[j], dmin = 1e9;
          for (k = 0; k < A.length; k++) {
            var a0 = A[k], a1 = A[(k + 1) % A.length];
            for (m = 0; m < B.length; m++) {
              var b0 = B[m], b1 = B[(m + 1) % B.length];
              var d1 = ptSegDist(a0[0], a0[1], b0[0], b0[1], b1[0], b1[1]);
              var d2 = ptSegDist(b0[0], b0[1], a0[0], a0[1], a1[0], a1[1]);
              if (d1 < dmin) dmin = d1;
              if (d2 < dmin) dmin = d2;
            }
          }
          if (dmin < near && dmin > best) best = dmin;
        }
      }
      return best;
    }

    function paintQuestion(lv, ps, ccx, ccy, sc, mcx, mcy, opt) {
      opt = opt || {};
      var pins = pinnedIds(), hi = opt.highlight || null;
      var marked = pins.slice();
      if (hi && marked.indexOf(hi) < 0) marked.push(hi);
      var i, j, p, qx, qy;

      /* 单色打底：已查过的先留空，下面用自己的颜色盖回去 */
      ctx.save();
      ctx.beginPath();
      for (i = 0; i < ps.length; i++) {
        if (marked.indexOf(lv.solution[i].id) >= 0) continue;
        p = ps[i];
        for (j = 0; j < p.length; j++) {
          qx = ccx + (p[j][0] - mcx) * sc;
          qy = ccy + (p[j][1] - mcy) * sc;
          if (j === 0) ctx.moveTo(qx, qy); else ctx.lineTo(qx, qy);
        }
        ctx.closePath();
      }
      ctx.fillStyle = opt.base || '#D9E3F0';
      ctx.fill();
      /* v0.102：同色描边把块缝盖掉。
       * 剪影是「7 块各自 closePath 后一次 fill」拼出来的，块与块之间只要差 1~2 个单位，
       * 卡纸色就会从那道缝里透出来 —— 缩到 200px 宽的挂卡上就是一条浅色细线
       *（用户 12/3：「羊这一关题目的图案中有白色的线条，漏题了」）。
       * 与其去逐关修 7 块之间的几何缝（103 关都可能有），不如用同一支笔沿每块边描一圈，
       * 缝两侧各盖 1.2px，任何关都不会再露底；外沿也只胖 1.2px，肉眼无感。
       *
       * v0.106：宽度改成**按缝的屏幕像素**自适应。用户 12/4 第 60 关「托盘」：
       * 放大浮层 sc≈0.72，那一关相邻块差 4.5 个单位 → 缝在屏幕上有 3.2px，
       * 而这里写死 2.4px（两侧各 1.2px），中间还剩 0.8px 露底色 —— 就是截图里那道白线。
       * 现在 lineWidth = 缝宽(px) + 1.6 的余量，并夹在 [2.4, 9]：
       *   · 挂卡 sc≈0.25 → 缝 0.1~1.1px，仍走 2.4 的下限，观感与之前完全一样；
       *   · 放大浮层 sc≈0.7 → 3.2px 的缝给 4.8px 描边，两侧各盖 2.4px，缝彻底消失。
       * 外沿会跟着胖 2px 左右，同色、又在浅底上，看不出来（用户要的是「别露缝」）。 */
      var gapPx = seamGapWorld(ps) * sc;
      ctx.strokeStyle = opt.base || '#D9E3F0';
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(2.4, Math.min(9, gapPx + 1.6));
      ctx.stroke();
      ctx.restore();

      function drawMarked(id, pulse) {
        var def = DS.pieces[id] || {}, k, minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
        for (k = 0; k < ps.length; k++) {
          if (lv.solution[k].id !== id) continue;
          p = ps[k];
          ctx.save();
          ctx.beginPath();
          for (j = 0; j < p.length; j++) {
            qx = ccx + (p[j][0] - mcx) * sc;
            qy = ccy + (p[j][1] - mcy) * sc;
            if (j === 0) ctx.moveTo(qx, qy); else ctx.lineTo(qx, qy);
            if (qx < minX) minX = qx;
            if (qy < minY) minY = qy;
            if (qx > maxX) maxX = qx;
            if (qy > maxY) maxY = qy;
          }
          ctx.closePath();
          ctx.fillStyle = def.color || '#FFCB5C';
          ctx.fill();
          ctx.lineWidth = opt.strokeW || 2.5;
          ctx.strokeStyle = def.stroke || '#E08A00';
          ctx.stroke();
          ctx.restore();

          if (pulse && maxX > minX && maxY > minY) {
            var rad = Math.max(maxX - minX, maxY - minY) * 0.60;
            var grow = 1 + Math.sin(state.time * 0.005) * 0.055;
            ctx.save();
            ctx.beginPath();
            ctx.arc((minX + maxX) / 2, (minY + maxY) / 2, rad * grow, 0, Math.PI * 2);
            ctx.setLineDash([10, 9]);
            ctx.lineWidth = 3.5;
            ctx.strokeStyle = def.stroke || '#E08A00';
            ctx.globalAlpha = 0.8;
            ctx.stroke();
            ctx.restore();
          }
          break;
        }
      }
      /* 已确认的按提示顺序铺上去；本次新查的再盖一层（带脉冲），不互相抹掉 */
      for (i = 0; i < pins.length; i++) drawMarked(pins[i], false);
      if (hi) drawMarked(hi, !!opt.pulse);
    }

    /* 挂式题目卡：纸内左上角，顶部一枚金属卡扣把它「扣」在纸上。
     * 不用胶带是因为胶带读起来像「贴在桌面上」，卡扣才读得出「挂在纸上」这层关系。 */
    function drawQCard(lv) {
      var B = LAY.BOARD, Q = C.FREE.qcard || { dx: 16, dy: 30, w: 200, h: 230 };
      var x = B.x + Q.dx, y = B.y + Q.dy, w = Q.w, h = Q.h;

      ctx.save();
      shadow(14, 5, 'rgba(96,64,32,0.22)');
      rr(x, y, w, h, 20);
      ctx.fillStyle = COL.rim;
      ctx.fill();
      noShadow();
      ctx.restore();

      ctx.save();
      rr(x, y, w, h, 20);
      ctx.lineWidth = 2;
      ctx.strokeStyle = COL.cardEdge;
      ctx.stroke();
      ctx.restore();

      /* 剪影：整组共用一次变换（每块各自归一化会拼成爆炸星）。
       * v0.70：小图里画的是本关查过的**全部**板件，不是只剩最后一块。 */
      var ps = lv.solution.map(function (st) { return G.toWorld(LOCAL[st.id], st); });
      if (ps.length) {
        var b = G.bbox(ps);
        var bw = b[2] - b[0], bh = b[3] - b[1];
        var padX = 14, topPad = 26, botPad = 44;
        var tw = w - padX * 2, th = h - topPad - botPad;
        var sc = Math.min(tw / bw, th / bh);
        var ccx = x + w / 2, ccy = y + topPad + th / 2;
        var mcx = (b[0] + b[2]) / 2, mcy = (b[1] + b[3]) / 2;
        paintQuestion(lv, ps, ccx, ccy, sc, mcx, mcy, { base: '#E3CFAE', strokeW: 2.5 });
      }

      /* 关名（截断兜底）：右下角让位给放大镜角标 */
      var nm = '第 ' + (state.levelIdx + 1) + ' 关' + (lv.name ? ' · ' + lv.name : '');
      ctx.save();
      ctx.font = font(16, '500');
      var maxW = w - 88;
      if (ctx.measureText && meas(nm) > maxW) {
        while (nm.length > 1 && meas(nm + '…') > maxW) nm = nm.slice(0, -1);
        nm += '…';
      }
      ctx.restore();
      text(nm, x + w / 2, y + h - 22, 16, COL.textSub, 'center', '500');

      /* 放大镜角标：提示「点这里看大图」。
       * v0.69：从卡片右上挪到底部关名行的右端 —— 原位置正压在剪影的右上块上
       * （用户截图里第 21 关就是这样），底部 44px 本来就是留给关名的空白带。 */
      var zx = x + w - 26, zy = y + h - 22;
      ctx.save();
      ctx.beginPath(); ctx.arc(zx, zy, 13, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,252,242,0.96)'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = '#FFF6E4'; ctx.stroke();
      ctx.beginPath(); ctx.arc(zx - 1.5, zy - 1.5, 4.5, 0, Math.PI * 2);
      ctx.lineWidth = 2; ctx.strokeStyle = COL.textSub; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(zx + 2, zy + 2); ctx.lineTo(zx + 6, zy + 6);
      ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.stroke();
      ctx.restore();

      drawClip(x + w / 2, y);
    }

    /* 卡扣：56×32 的金属夹扣 + 两颗铆钉，一半露在卡片外（top -17），
     * 所以读起来是「卡片被扣住」，不是「卡片上贴了个东西」。 */
    function drawClip(cx, top) {
      var w = 56, h = 32, x = cx - w / 2, y = top - 17;
      /* 金属渐变每帧新建会拖慢稳态帧（验收里有「稳定帧不新建渐变」的门槛），
       * 卡扣位置一关之内是定的，按取整坐标缓存一份就够 */
      var ck = Math.round(x) + '_' + Math.round(y);
      if (!drawClip._g || drawClip._k !== ck) {
        var ng = ctx.createLinearGradient(0, y, 0, y + h);
        ng.addColorStop(0, '#F3DCB0');
        ng.addColorStop(0.52, '#B98C4A');
        ng.addColorStop(1, '#8A5F28');
        drawClip._g = ng; drawClip._k = ck;
      }
      var g = drawClip._g;
      ctx.save();
      shadow(8, 4, 'rgba(96,64,32,0.32)');
      rr(x, y, w, h, 12);
      ctx.fillStyle = g;
      ctx.fill();
      noShadow();
      ctx.restore();

      ctx.save();
      rr(x + 3, y + 2.5, w - 6, h * 0.40, 8);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.fillStyle = '#E9EFF7';
      ctx.beginPath(); ctx.arc(x + 13, y + h / 2, 4, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(x + w - 13, y + h / 2, 4, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    /* 差异图：红 = 你多拼出去的，蓝 = 题目有而你没盖住的。
     * 一张图胜过全部文案 —— 文字永远说不清「哪里不对」。
     * v0.97：默认关掉（FREE.diffOverlay = false）。用户 12/3 圈着拼图正中间那片淡蓝说
     * 「画布中间也不要出现这种图案的印子，很影响拼图」—— 它铺在玩家正要摆的位子上，
     * 比文案更碍事。函数与 buildDiffRects 都留着，开关拨回 true 即恢复。 */
    function drawFreeDiff() {
      if (C.FREE.diffOverlay === false) return;
      if (!state.free || state.diffT <= 0 || !state.diffRects || !state.diffRects.length) return;
      var a = Math.min(1, state.diffT / 320);
      ctx.save();
      ctx.globalAlpha = a;
      var i, r;
      ctx.fillStyle = 'rgba(226,75,74,0.52)';
      for (i = 0; i < state.diffRects.length; i++) {
        r = state.diffRects[i];
        if (r.k !== 1) continue;
        ctx.fillRect(r.x, r.y, Math.max(r.w, 0.9), Math.max(r.h, 0.9));
      }
      ctx.fillStyle = 'rgba(52,132,214,0.40)';
      for (i = 0; i < state.diffRects.length; i++) {
        r = state.diffRects[i];
        if (r.k !== 2) continue;
        ctx.fillRect(r.x, r.y, Math.max(r.w, 0.9), Math.max(r.h, 0.9));
      }
      ctx.restore();
    }

    /* ---------- v0.97 通关红勾（v0.98 默认关闭，代码整套保留） ----------
     * 来由：用户 12/3 要「先在画布上打一个红勾勾配上 yes 的音效再弹窗」，
     * 同一天又改口「通关红勾去掉吧，保留音效就好了」。
     * 所以这里是 `WIN_CHECK.on === false` 时**一进门就 return**，只关视觉不删逻辑；
     * 把 on 拨回 true，下面这一整套（位置 / 一笔画 / 白打底）与 v0.97 逐帧一致。
     *
     * 拨回 true 时的三个决定（留着备忘）：
     *   ① **一笔画**，不是两段各自淡入 —— 按两段折线总长推进取当前终点，
     *      看起来才是「有只手在纸上打勾」。缓动用 easeOutCubic：起笔慢、收笔利落。
     *   ② **白色打底**再压红线。作品是红/橙/紫的时候纯红勾会糊进色块里；
     *      白描边把勾从作品上「抠」出来，剪纸感也更像作业本上的那支红笔。
     *   ③ 位置取**已上板件的并集包围盒中心**，再夹回卡纸内。
     *      写死画布中心的话，作品偏上时勾会飘在下面一片空白处，像盖错了章。
     */
    function drawWinCheck() {
      var W = C.WIN_CHECK || {};
      if (W.on === false || !state.win || !state.pieces) return;
      var t = state.win.t - (W.delay || 0);
      if (t <= 0) return;
      var u = Math.min(1, t / (W.stroke || 340));
      var eu = G.easeOutCubic(u);

      /* 作品包围盒（设计坐标）→ 中心 → 夹回卡纸 */
      var bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity, any = false;
      for (var i = 0; i < state.pieces.length; i++) {
        var pc = state.pieces[i];
        if (!pc.onBoard) continue;
        var dp = piecePolyDesign(pc);
        for (var q = 0; q < dp.length; q++) {
          if (dp[q][0] < bx0) bx0 = dp[q][0];
          if (dp[q][0] > bx1) bx1 = dp[q][0];
          if (dp[q][1] < by0) by0 = dp[q][1];
          if (dp[q][1] > by1) by1 = dp[q][1];
          any = true;
        }
      }
      if (!any) return;
      var S = W.size || 210;
      var cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;
      var B = LAY.BOARD, pad = S * 0.62;
      cx = Math.max(B.x + pad, Math.min(B.x + B.size - pad, cx));
      cy = Math.max(B.y + pad, Math.min(B.y + B.h - pad, cy));

      /* 勾的三个点（相对中心，宽 = S、高 ≈ 0.72S） */
      var ax = -0.50 * S, ay = 0.06 * S;
      var bx = -0.14 * S, by = 0.40 * S;
      var ex = 0.50 * S, ey = -0.36 * S;
      var L1 = Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay));
      var L2 = Math.sqrt((ex - bx) * (ex - bx) + (ey - by) * (ey - by));
      var d = eu * (L1 + L2);
      var px, py;
      if (d <= L1) {
        var f1 = L1 > 0 ? d / L1 : 1;
        px = ax + (bx - ax) * f1; py = ay + (by - ay) * f1;
      } else {
        var f2 = L2 > 0 ? (d - L1) / L2 : 1;
        px = bx + (ex - bx) * f2; py = by + (ey - by) * f2;
      }

      /* 落笔瞬间轻微「弹」一下：0.92 → 1.02 → 1，幅度小到不晃眼，但有手感 */
      var pop = u < 1 ? 1 + 0.05 * Math.sin(u * Math.PI) : 1;

      /* 结算面板压上来之后，勾在 220ms 内淡掉 —— 它是「打在作品上的章」，
       * 面板盖住作品之后还留着，会在卡片下方露出一截红线，看着像没擦干净。
       * 面板本身不透明遮挡大半，这 220ms 的收尾肉眼基本看不到跳变。 */
      var fadeOut = 1;
      if (state.overlay === 'result') {
        fadeOut = Math.max(0, 1 - (state.resT || 0) / 220);
        if (fadeOut <= 0) return;
      }

      ctx.save();
      ctx.globalAlpha = Math.min(1, t / 90) * fadeOut;
      ctx.translate(cx, cy);
      ctx.rotate(-0.05);
      ctx.scale(pop, pop);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      function strokePath() {
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        if (d > L1) ctx.lineTo(bx, by);
        ctx.lineTo(px, py);
        ctx.stroke();
      }

      /* ① 纸白打底（带一点投影，像笔压进纸里） */
      shadow(16, 5, 'rgba(90,40,24,0.26)');
      ctx.strokeStyle = W.halo || 'rgba(255,255,255,0.94)';
      ctx.lineWidth = W.haloW || 38;
      strokePath();
      noShadow();

      /* ② 红笔本体：上浅下深一点点，避免一整条死红 */
      ctx.strokeStyle = W.color || '#E23B2E';
      ctx.lineWidth = W.lineW || 24;
      strokePath();
      ctx.restore();
    }

    /* ---------- v0.83 卡纸顶部渐隐 ----------
     * 对局页底图顶部有三幅挂画（设计坐标 y 80..304），拼图卡纸从 216 起 ——
     * 卡纸那条 3px 的圆角直边正好横切过画框下半部，硬得像贴纸（用户：「过度很硬」）。
     *
     * 做法：卡纸画好之后，把底图**按行 alpha 重画一遍**，越靠顶越透，到 h 处完全不透。
     * 卡纸顶边于是没有确切位置，画框从"上一半露一半"变成"从纸里透出来"。
     *
     * 为什么不用 destination-out 擦：同一张 canvas 上擦除会把底下的墙也一起擦掉，
     * 擦出来的是画布底色（黑/透明），越擦越脏。分段重画底图则天然只影响纸面区域，
     * 外层再 clip 一个「顶部圆角 + 底部直角」的形状，和卡纸圆角严格重合。
     *
     * 为什么 14 条：每条约 8.6px，相邻 alpha 差 0.06；墙色(233,206,189)到卡纸色
     * (253,247,235)只差 ~20 级，0.06×20 ≈ 1.2 级，看不出横纹。8 条（11px 一条）
     * 就会出可见的色阶。再往上加条数换不到观感，只是白烧 drawImage。
     *
     * 深色皮肤、素材缺失（bgGeom 为 null）时直接跳过，保持原来的实心卡纸。 */
    function cardTopFade(B, h) {
      var g = state.bgGeom, pic = state.bgPic;
      if (!g || !pic || state.darkUi || !(h > 0)) return;
      var sc = g.sc || 1, iw = pic.width || 1, ih = g.ih || (pic.height || 1);
      /* v0.146：宽屏 cover 的原点 dx 随可视宽度变化，必须用 drawBg 存下的真实 dx */
      var dx = (typeof g.dx === 'number') ? g.dx : ((C.DESIGN.w - iw * sc) / 2), dy = g.dy || 0;
      var N = 14, r = 28, a0 = 0.94;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(B.x, B.y + h);
      ctx.lineTo(B.x, B.y + r);
      ctx.arc(B.x + r, B.y + r, r, Math.PI, Math.PI * 1.5);
      ctx.lineTo(B.x + B.size - r, B.y);
      ctx.arc(B.x + B.size - r, B.y + r, r, Math.PI * 1.5, Math.PI * 2);
      ctx.lineTo(B.x + B.size, B.y + h);
      ctx.closePath();
      ctx.clip();
      for (var i = 0; i < N; i++) {
        var sy = B.y + h * i / N, sh = h / N;
        var t = (i + 0.5) / N;
        var a = a0 * Math.pow(1 - t, 1.35);
        if (a < 0.02) continue;
        /* 把目标条带换算回底图坐标，并夹进图片边界内（宽屏时 cover 会左右裁很多） */
        var sx = (B.x - dx) / sc, sw = B.size / sc;
        var sy0 = (sy - dy) / sc, sh0 = (sh + 0.6) / sc;
        var cx0 = Math.max(0, sx), cw0 = Math.min(iw, sx + sw) - cx0;
        var cy0 = Math.max(0, sy0), ch0 = Math.min(ih, sy0 + sh0) - cy0;
        if (cw0 <= 0 || ch0 <= 0) continue;
        ctx.globalAlpha = a;
        ctx.drawImage(pic, cx0, cy0, cw0, ch0,
          B.x + (cx0 - sx) * sc, sy + (cy0 - sy0) * sc, cw0 * sc, ch0 * sc);
      }
      ctx.globalAlpha = 1;
      ctx.restore();
    }

    function renderPlay() {
      var lv = LEVELS[state.levelIdx];
      /* v0.81：对局页铺「作品陈列墙」—— 同一面墙的已完成状态，抬头就能看见
       * 挂画，暗示「这块板拼完也会挂上去」。素材缺失时自动回落渐变。 */
      drawBg('play');
      /* v0.28：背景特效进入对局页，强度更低（0.45）避免干扰拼图辨识；
       * 画在底图之上、卡纸/板件之下，不写热区不吞点击。 */
      drawFxLayer(state.time / 1000, state.dt || 16, 0.45);

      /* 顶栏 v0.9：关号靠左（关名放第二行），倒计时胶囊**居中**。
       * 旧版倒计时贴在右上角，和返回/关号同一水平线，玩家专注拼图时根本注意不到
       * （用户反馈「很容易忽略」）。居中后它成了这一行唯一的视觉重心。
       * v0.46：锚点抽成 hudAnchorY()，与两枚余量胶囊共用一条中心线 ——
       * 以前这里写死 safeTop+40，胶囊却用 topShift 自己往上顶，两条线本来就不一致，
       * 放大胶囊后更容易看出高低不齐。 */
      var by = hudAnchorY();
      /* 计时胶囊几何先算出来：关名截断要用它算可用宽度（写成 var 会因提升拿到 undefined） */
      var capW = 240, capH = 56, capCx = C.DESIGN.w / 2, capL = capCx - capW / 2;
      /* v0.71：对局页不再单独挂返回键 —— 用户要求「去掉刷新，把返回放到刷新位」，
       * 返回键现在由工具栏最后一格绘制（见下方 tools 数组）。 */
      /* v0.17：关号从顶栏让位到卡纸内左上角（见下方「关卡标题」）。
       * 原因：真机右上角是微信原生胶囊按钮，巧币/体力必须占住返回按钮右侧那一段，
       * 顶栏一行塞不下「返回 + 关号 + 居中的倒计时 + 双胶囊」四组东西。 */

      /* 生命值（3 心，随剩余时间递减）+ 倒计时胶囊，整条胶囊对齐屏幕中线。
       * 倒计时 ≤warnSec 时数字转红并轻微脉冲，给紧迫感。 */
      var leftS = Math.max(0, Math.ceil(state.timeLeft));
      var mm = Math.floor(leftS / 60), ss = leftS % 60;
      var timeTxt = (mm < 10 ? '0' : '') + mm + ':' + (ss < 10 ? '0' : '') + ss;
      var warn = leftS <= C.TIMER.warnSec;
      ctx.save();
      rr(capL, by - capH / 2, capW, capH, capH / 2);
      /* v0.47：胶囊底与字色走 pillBg / pillInk —— 旧版写死 0.86 白底 + COL.btnText，
       * 深色皮肤下 btnText 变 #2A1D00（给金色按钮用的近黑），压在白色胶囊上虽然能读，
       * 但这枚胶囊会是深色页面里最亮的一块，和左边两枚深色余量胶囊明显不是一套。 */
      ctx.fillStyle = COL.pillBg || 'rgba(255,255,255,0.86)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = warn ? hexA(COL.dangerText || '#E5484D', 0.55) : COL.cardEdge;
      ctx.stroke();
      ctx.restore();
      var hcnt = C.TIMER.hearts;
      for (var hi = 0; hi < hcnt; hi++) {
        var hx = capL + 26 + hi * 26;
        /* v0.47：空心的颜色跟着皮肤走 —— 原来写死 rgba(150,162,180,0.42)，
         * 深色胶囊上基本看不见，玩家会以为"只有 1 颗心" */
        drawIcon('heart', hx, by, hi < state.hearts ? '#FF5A5A' : (COL.disabledIcon || 'rgba(150,162,180,0.42)'), 0.62,
          hi < state.hearts ? 'on' : 'off');
      }
      /* 数字按实测宽度定位，脉冲以数字中心为原点缩放（否则会左右抖） */
      ctx.save();
      ctx.font = font(34, '700');
      var timeW = ctx.measureText ? meas(timeTxt) : 90;
      ctx.restore();
      var timeCx = capL + capW - 22 - timeW / 2;
      var pl = warn ? (1 + Math.sin(state.time * 0.012) * 0.07) : 1;
      ctx.save();
      ctx.translate(timeCx, by);
      ctx.scale(pl, pl);
      text(timeTxt, 0, 0, 34, warn ? (COL.dangerText || '#E5484D') : (COL.pillInk || COL.btnText), 'center', '700');
      ctx.restore();

      /* v0.17：顶栏右侧常驻巧币 / 体力余量（局内买提示、复活都要扣巧币）。
       * 与倒计时胶囊同一条水平线（v0.29.1 起回到左上角，见 HUD_MIN），不挂热区 ——
       * 局内点开面板会打断拼图，展示就够了。
       * 复活 / 结算弹层会在自己的遮罩之上再画一遍（否则会被压暗），这里别重复画：
       * 半透明深底叠两次会比正常页面明显更黑。 */
      if (state.overlay !== 'fail' && state.overlay !== 'result') playHud(by);

      /* v0.33：原 v0.9 顶部广告位（LAY.AD）已移除，这块位置直接让给拼图卡纸。 */

      /* 拼图卡纸
       * v0.35：纸面是 734×842 的竖长方形，盘面（1000×1000 世界映射）仍是顶对齐的 734 正方形。
       * 多出来的 108px 是纸的页脚，进度条搬进去了 —— 纸面加高但没有一片空白区。 */
      var B = LAY.BOARD;
      var BH = B.h || B.size;
      ctx.save();
      shadow(16, 4, COL.shadow);
      rr(B.x, B.y, B.size, BH, 28);
      ctx.fillStyle = COL.card; ctx.fill();
      noShadow();
      ctx.restore();
      /* 底板材质（v0.77）
       * 用户在皮肤面板第 4 页签选的「纸」，6 张材质图 cover 裁切铺满卡纸
       * （比例不匹配时左右/上下对称裁掉，不拉伸），再压一层 config 里配好的
       * 奶油薄纱 veil —— 材质越深越粗，纱越厚，22px 关号才不会糊进纹理里。
       * 图缺失或深色皮肤下退回程序化纸纹，与旧版逻辑一致。 */
      var bbKey = (C.BOARD_BG && C.BOARD_BG[state.save.boardBg]) ? state.save.boardBg : 'cream';
      var bmat = env.images && env.images['board_' + bbKey];
      ctx.save(); rr(B.x, B.y, B.size, BH, 28); ctx.clip();
      if (bmat && !state.darkUi) {
        var mw = bmat.width || 1, mh = bmat.height || 1;
        var ms = Math.max(B.size / mw, BH / mh);
        ctx.drawImage(bmat, B.x + (B.size - mw * ms) / 2, B.y + (BH - mh * ms) / 2,
          mw * ms, mh * ms);
        ctx.fillStyle = (C.BOARD_BG[bbKey] || {}).veil || 'rgba(255,250,240,0.10)';
        ctx.fillRect(B.x, B.y, B.size, BH);
      } else {
        var dkPaper = !!state.darkUi;
        if (dkPaper) { ctx.fillStyle = COL.board; ctx.fillRect(B.x, B.y, B.size, BH); }
        ctx.strokeStyle = dkPaper ? 'rgba(255,255,255,0.035)' : 'rgba(96,64,32,0.022)'; ctx.lineWidth = 1;
        var rows = Math.round(BH / 27);
        for (var i = 0; i < rows; i++) {
          var yy = B.y + 20 + i * 27;
          ctx.beginPath(); ctx.moveTo(B.x, yy); ctx.lineTo(B.x + B.size, yy + 6); ctx.stroke();
        }
      }
      ctx.restore();
      /* 材质边缘压一道极淡暖棕内线：图片是方的，压在圆角卡纸上会有「贴纸感」，
       * 这道线把它重新收进卡纸的边里。 */
      ctx.save();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(120,86,52,0.14)';
      rr(B.x + 1, B.y + 1, B.size - 2, BH - 2, 27);
      ctx.stroke();
      ctx.restore();

      /* v0.83：卡纸顶部渐隐（见 cardTopFade 顶部注释）。
       * 必须画在「纸面 + 材质 + 内线」之后、「内容」之前 —— 纸底透出去，
       * 纸上的关号/图案/胶带印章仍然实心，看起来就是一张"贴着墙的纸"。 */
      cardTopFade(B, (C.CARD_FADE && C.CARD_FADE.h) || 0);

      /* v0.66：白纸模式 —— 纸面先铺一层淡点阵（只给尺度感，不含答案），
       * 返回键因为纸是后画的，必须在这里补画。 */
      if (state.free) drawDotGrid();

      /* 关卡标题（v0.17）：从顶栏挪进卡纸左上角，单行「第 N 关 · 关名」。
       * 只放一行是有依据的：所有关卡轮廓的最高点在屏幕上不低于 352
       * （七巧板第 2 关最靠上，而卡纸从 302 起），两行就会压上去。
       * 40..686 的宽度足够 20 多个字，仍按卡纸内宽兜底截断。 */
      var headTxt = '第 ' + (state.levelIdx + 1) + ' 关' + (lv.name ? ' · ' + lv.name : '');
      var headMax = B.size - 52;
      ctx.save();
      ctx.font = font(22, '600');
      if (ctx.measureText && meas(headTxt) > headMax) {
        var hm = headTxt;
        while (hm.length > 1 && meas(hm + '…') > headMax) hm = hm.slice(0, -1);
        headTxt = hm + '…';
      }
      ctx.restore();
      /* v0.28：关号画在浅色卡纸上，固定深色墨（深色特效下 COL.textSub 会变浅） */
      if (!state.free) text(headTxt, B.x + 26, B.y + 32, 22, inkOnCard(true), 'left', '600');

      /* 目标轮廓（v0.3.1 A2 样式，v0.10 起固定不变）
       * 档1 虚线轮廓(3px,[8,6])+淡填充 / 档2 细实线轮廓(1.5px)+淡填充 / 档3 纯剪影无描边。
       * v0.10：这三档是「关卡自带的显示难度」，不再由提示按钮改动
       * （旧版按提示会把轮廓越按越淡，等于提示越用越难，语义是反的）。 */
      /* v0.66：白纸模式整段不画轮廓 —— 画面上任何形状的参照都是答案。
       * 题目只存在于左上角那张挂着的剪影小卡里。 */
      if (!state.free) {
      var hasTiersLv = !!(lv.splitLines && lv.splitLines.length);
      var drawTier = hasTiersLv ? (state.hintTier || 2) : 1;
      var outline = lv.outline.map(function (v) { return [w2d(v[0]), h2d(v[1])]; });
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(outline[0][0], outline[0][1]);
      for (var o = 1; o < outline.length; o++) ctx.lineTo(outline[o][0], outline[o][1]);
      ctx.closePath();
      /* v0.32：内孔用奇偶填充挖空（字母 A/P 等轮廓本身就带洞） */
      var holes = lv.holes || [];
      for (var hh = 0; hh < holes.length; hh++) {
        var hr = holes[hh];
        if (!hr || hr.length < 3) continue;
        ctx.moveTo(w2d(hr[0][0]), h2d(hr[0][1]));
        for (var hk = 1; hk < hr.length; hk++) ctx.lineTo(w2d(hr[hk][0]), h2d(hr[hk][1]));
        ctx.closePath();
      }
      ctx.fillStyle = drawTier === 3 ? COL.targetSilhouette : COL.targetFill;
      if (holes.length) ctx.fill('evenodd'); else ctx.fill();
      if (drawTier === 1) {
        ctx.lineWidth = 3;
        ctx.strokeStyle = COL.targetEdge;
        ctx.setLineDash([8, 6]);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (drawTier === 2) {
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = COL.targetEdge;
        ctx.stroke();
      }
      ctx.restore();

      }
      /* v0.21 教学关：标准解彩色虚影（画在轮廓之上、板件之下） */
      if (!state.free && state.tut) drawTutGhost(lv);

      /* 已上板的板件（先画，被拖的那块最后画）。
       * v0.50：按叠放层次升序 —— 先放上去的在下面，后放的在上面（像叠图层）。 */
      var dragging = state.drag ? state.drag.id : null;
      var boardList = boardByZ();
      for (var m = 0; m < boardList.length; m++) {
        var p = boardList[m];
        if (p.id === dragging) continue;
        drawBoardPiece(p);
      }
      /* v0.50 字母关「内部裂缝」补块：G/H/K/Y 四关的标准解在字母内部留了 17~56 世界单位
       * 的细长裂缝（20 单位 ≈ 6.6pt，肉眼就是一条白线）。这几关的裂缝位置由
       * tools/make_gap_patches.js 事先算好写在 levels.gapFill 里，这里只在「裂缝所属的
       * 那块板已就位」时按那块板的颜色填上 —— 没就位就不画，免得凭空多出一块悬空色块。 */
      var lvGap = LEVELS[state.levelIdx];
      if (lvGap && lvGap.gapFill && lvGap.gapFill.length) {
        for (var gi = 0; gi < lvGap.gapFill.length; gi++) {
          var gp = lvGap.gapFill[gi];
          var gpiece = pieceOf(gp.a);
          if (!gpiece || !gpiece.onBoard) continue;
          if (!(gpiece.fit || pieceFit(gpiece))) continue;
          var gdef = DS.pieces[gp.a];
          if (!gdef || !gp.pts || gp.pts.length < 3) continue;
          ctx.save();
          ctx.beginPath();
          for (var gj = 0; gj < gp.pts.length; gj++) {
            var gv = gp.pts[gj];
            if (gj === 0) ctx.moveTo(w2d(gv[0]), h2d(gv[1]));
            else ctx.lineTo(w2d(gv[0]), h2d(gv[1]));
          }
          ctx.closePath();
          ctx.fillStyle = gdef.color;
          ctx.fill();
          ctx.restore();
        }
      }

      /* v0.66：自动判定失败后叠加差异图（红=多拼，蓝=没盖住） */
      drawFreeDiff();

      /* 提示引导必须画在「已上板件」之上（v0.11 修复）：
       * 旧版画在板件之前，玩家一旦先摆了几块，落点高亮就被板压住——
       * 截图里只剩一句「提示 2/3」，棋盘上什么都看不见。 */
      if (!state.free && state.hint) drawHintGuide(lv);

      /* 托盘 v0.9：不再画整块槽位底框（那是「工具区太大」的主因）。
       * 板件按散放落点直接摆，互相压一点；绘制顺序 = pieceOrder，
       * 后画在上层，命中判定也按这个顺序取最上层（见 playHit）。 */
      for (var t = 0; t < state.pieces.length; t++) {
        if (!state.pieces[t].onBoard) drawTrayPiece(state.pieces[t]);
      }
      /* v0.10 档2：把「托盘里的哪一块」标出来（画在托盘之上，压住叠放关系） */
      if (!state.free && state.hint) drawHintTray();
      /* v0.21 教学：把「这一步要用的是哪一块」圈出来（窗口里说"亮起来的这块"必须真有亮） */
      if (state.tut) drawTutFocus();

      /* 拖动中的板最后画（在最上层） */
      if (dragging) {
        var dp = pieceOf(dragging);
        if (dp) drawBoardPiece(dp);
      }

      /* v0.3.2 B1：已选中且已上板的板件，在角上手柄锚点画旋转手柄（最上层，成局后隐藏）。
       * 与 handlePlayDown 共用 handleDesign()，视觉与热区始终同心；质心不再被手柄占用。 */
      if (!state.win && state.selId) {
        var selp = pieceOf(state.selId);
        if (selp && selp.onBoard) {
          var hpos = handleDesign(selp);
          drawRotateHandle(hpos[0], hpos[1]);
        }
      }

      /* 覆盖率进度条
       * v0.35：从「卡纸外独立一行」搬进卡纸页脚。页脚顶画一条极淡分隔线，
       * 让下半截读起来像卡片的"信息栏"，而不是一片没画完的白。 */
      /* v0.66：白纸模式没有进度条 —— 板本来就都在纸上，「放了几块」既无意义，
       * 又等于在提示「够了」。 */
      if (!state.free) {
      var P = LAY.PROGRESS;
      ctx.save();
      ctx.strokeStyle = 'rgba(96,64,32,0.065)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(B.x + 26, B.y + B.size + 24);
      ctx.lineTo(B.x + B.size - 26, B.y + B.size + 24);
      ctx.stroke();
      ctx.restore();
      /* v0.50：文案从「覆盖」改成「已拼」—— 进度条现在数的是「已经就位的块数」，
       * 七块就位 = 100%，和过关条件同一把尺子。 */
      text('已拼', P.x, P.y + P.h / 2, 26, COL.textSub, 'left');
      var px = P.x + 74, pw = P.w - 144;   // v0.9：右侧留 70 给百分比，绿条走满不再穿字
      rr(px, P.y, pw, P.h, P.h / 2);
      ctx.fillStyle = COL.track; ctx.fill();
      var pct = Math.max(0, Math.min(1, state.cov));
      if (pct > 0.001) {
        ctx.save();
        rr(px, P.y, pw, P.h, P.h / 2); ctx.clip();
        ctx.fillStyle = grad('prog|' + Math.round(px) + '|' + Math.round(pw) + '|' +
          COL.progressA + COL.progressB, function () {
          var pg = ctx.createLinearGradient(px, 0, px + pw, 0);
          pg.addColorStop(0, COL.progressA); pg.addColorStop(1, COL.progressB);
          return pg;
        });
        ctx.fillRect(px, P.y, Math.max(P.h, pw * pct), P.h);
        ctx.restore();
      }
      /* v0.54：右侧数字从「百分比」改成「已就位块数 / 总块数」。
       * 百分比会让人以为还差 1% 没拼好；块数是离散的，7/7 就是拼完。 */
      text((state.fitN || 0) + '/' + DS.pieceOrder.length, C.DESIGN.w - 60, P.y + P.h / 2, 26, COL.text, 'right', '600');
      }

      /* 提示文字（v0.9）：原来画在进度条下方，托盘上移后那里没位置了，
       * 改成轻量 toast（深底白字），1.5s 自己消失。
       * v0.95：位置从「棋盘下沿（890）」提到「盘面上部（LAY.MSG.y = 520）」——
       * 用户截图指着它说「提示挪到上面去」：它原来正好压在拼图作品的下方，
       * 读起来像在给作品做注脚，而且挡住了作品下沿。520 是题目卡底 476 与
       * 拼图区顶之间的空白带，既压不到题目卡，也离作品有距离。
       * v0.93：toast 右边可以挂一条 tips（state.msgTag）—— 当时用来放
       * 「拼错不用减3秒」；v0.95 扣时全局取消，那条小尾巴已置空，
       * 绘制分支保留（以后挂别的小条直接填 FREE.lastStepTag 之类即可）。
       * 两条一起居中：主条不是单独居中、tip 也不是绝对定位，这样文案长短变化时
       * 整组不跑偏；tip 竖向比主条矮 16px、整体居中，读起来像主条拖出来的一个小尾巴。 */
      if (state.msgT > 0) {
        var alpha = Math.min(1, state.msgT / 400);
        ctx.save();
        ctx.globalAlpha = alpha;
        var my = (LAY.MSG && LAY.MSG.y != null) ? LAY.MSG.y
          : (LAY.BOARD.y + LAY.BOARD.size - 60);
        ctx.font = font(26, '500');
        var mw = (ctx.measureText ? meas(state.msg) : 200) + 52;
        var tag = state.msgTag || '';
        var tw = 0, tw2 = 0, tagGap = 10, tagH = 38;
        if (tag) {
          ctx.font = font(19, '600');
          tw2 = (ctx.measureText ? meas(tag) : 120);
          tw = tw2 + 30;
        }
        var groupW = mw + (tag ? tagGap + tw : 0);
        var gx = (C.DESIGN.w - groupW) / 2;
        /* v0.95：提示条上移后与「挂式题目卡」同高（卡 246~476、提示 333~387），
         * 硬居中会被卡右边缘切掉一角。纵向相交时就改在「卡右侧 → 纸右边」
         * 这段里居中；文案太长、这段放不下（rx−lx < groupW）就退回居中，
         * 宁可压一角也不能把字挤出屏幕。 */
        if (state.free) {
          var QH2 = C.FREE.qcard;
          if (QH2) {
            var qR = LAY.BOARD.x + QH2.dx + QH2.w;
            var qT = LAY.BOARD.y + QH2.dy, qB = qT + QH2.h;
            if (my + 27 > qT && my - 27 < qB && gx < qR + 36) {
              /* 36 不是 12：题目卡带边框和投影，视觉占位比 qcard.w 宽一截；
               * 而且卡片是在 toast 之后画的（它「挂在纸上」），压上来会切掉提示条左端
               * 一两个字 —— 七巧板那种长文案实测就是这个效果，所以净空给足。
               *
               * 两个分支都要：
               *   · 放得下（短文案）→ 在卡右侧这段里居中，视觉最自然；
               *   · 放不下（v0.95 那版「三角形 不在这里，搬到它该在的位置」实测 472 > 466，
               *     净空只有 466）→ **右对齐**，宁可右沿贴到纸边，
               *     也不能让它退回硬居中被卡片切掉半个字（v0.95 第一版就栽在这）。
               *     v0.97 文案砍半后这类超长句基本不会再来，但兜底分支留着：
               *     以后再加新文案（比如带块名 + 方向的组合句）仍然受保护。 */
              var lx0 = qR + 36, rx0 = C.DESIGN.w - 24;
              gx = (groupW <= rx0 - lx0) ? lx0 + (rx0 - lx0 - groupW) / 2
                : Math.max(lx0 - 20, rx0 - groupW);
            }
          }
        }
        rr(gx, my - 27, mw, 54, 27);
        ctx.fillStyle = 'rgba(96,64,32,0.82)';
        ctx.fill();
        text(state.msg, gx + mw / 2, my, 26, '#FFFFFF', 'center', '500');
        if (tag) {
          /* tip：暖金底 + 深棕字（与木牌/巧币同一族），描边压住底下的作品 */
          var tx = gx + mw + tagGap;
          rr(tx, my - tagH / 2, tw, tagH, tagH / 2);
          ctx.fillStyle = 'rgba(255,213,120,0.96)';
          ctx.fill();
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = 'rgba(176,111,12,0.55)';
          ctx.stroke();
          text(tag, tx + tw / 2, my + 1, 19, '#6B3D0B', 'center', '600');
        }
        ctx.restore();
      }

      /* v0.100 教学演示卡：画在板件之上、指令条之下 —— 不吞热区，
       * 只把「这几块怎么拼」连同白手拖、转、翻的动作用一张卡演清楚。 */
      if (state.tut) drawTutStage(lv);
      if (state.tut) drawTutTip(lv);

      /* v0.66：挂式题目卡画在最上层 —— 它物理上「挂在纸上」，
       * 被板件压住反而不合直觉（原型就是这么定的）。
       * 整张卡可点：不消耗道具，只放大看（消耗道具的是工具栏那颗灯泡）。 */
      if (state.free) {
        drawQCard(lv);
        var QH = C.FREE.qcard || { dx: 16, dy: 30, w: 200, h: 230 };
        addHit(LAY.BOARD.x + QH.dx + QH.w / 2, LAY.BOARD.y + QH.dy + QH.h / 2, QH.w, QH.h, 'qcard');
      }

      /* 工具栏 */
      /* 工具栏（v0.35：五枚糖果按钮的配色表）
       * 底色两档渐变 + 一支深色"厚度边"，图标取同色系深一档；
       * 提示按钮固定黄色（用户指定：黄色灯泡）。 */
      var TOOL_TONE = {
        /* v0.76：五枚全部改成「同一张奶油卡 + 各自一支 accent 图标色」。
         * 原来那套冷蓝 / 薄荷 / 淡紫在白卡上像糖果，压在奶油纸上就是三种不同的塑料；
         * 参考图的做法也是这样：卡片只有一种材质，颜色全部交给图标。 */
        rot_ccw: { bg1: '#FFFCF3', bg2: '#F8EAD2', edge: '#E2C79B', ink: '#3E8E86' },
        rot_cw:  { bg1: '#FFFCF3', bg2: '#F8EAD2', edge: '#E2C79B', ink: '#5C8F35' },
        flip:    { bg1: '#FFFCF3', bg2: '#F8EAD2', edge: '#E2C79B', ink: '#A2662F' },
        hint:    { bg1: '#FFF7DE', bg2: '#FFE7AE', edge: '#E5C687', ink: '#C2840F' },
        /* v0.71：刷新按钮下线，原位置改为返回（沿用 v0.37 的奶白糖果底） */
        back_levels: { bg1: '#FFFCF3', bg2: '#F8EAD2', edge: '#E2C79B', ink: '#B25C34' }
      };
      /* v0.38 夜间护眼：同色系的深色糖，图标 accent 提亮保持可辨（奶白底在深色页里最刺眼） */
      var TOOL_TONE_DARK = {
        rot_ccw: { bg1: '#2B3949', bg2: '#233040', edge: '#1B2532', ink: '#6FC0F0' },
        rot_cw:  { bg1: '#26382F', bg2: '#1F2E27', edge: '#172420', ink: '#5FD3A6' },
        flip:    { bg1: '#302B40', bg2: '#272238', edge: '#1E1A2C', ink: '#A98BF0' },
        hint:    { bg1: '#3A3222', bg2: '#2F291C', edge: '#241F14', ink: '#FFC96B' },
        back_levels: { bg1: '#3A3229', bg2: '#2F2921', edge: '#241F19', ink: '#F0A76A' }
      };
      var sel = pieceOf(state.selId);
      var tools = [
        { id: 'rot_ccw', icon: 'rotL', disabled: !sel },
        { id: 'rot_cw', icon: 'rotR', disabled: !sel },
        /* v0.4 A1/A3：翻转 = 双击板件本体 或 本按钮；长按已移除、tip 汉字已删除 */
        { id: 'flip', icon: 'flip', disabled: !sel },
        /* v0.10：角标 = 本关还剩几档提示（3/2/1）。
         * v0.16：角标同时提示「还有几档」，任何一档点按钮都先弹付费面板
         * （查找道具 / 巧币 / 看视频），不再有免费直给的那一次。
         * v0.20：没有档位上限了 —— 去掉角标和置灰，按钮永远可点。
         * v0.22：角标改成**查找道具余量**（用户要求）：有几个就直接显示几个，
         * 没有就不画。配合「点一下直接用」，玩家一眼知道还能免费用几次。 */
        { id: 'hint', icon: 'hint', badge: (state.save.hintItems || 0) },
        /* v0.71：原来这里是刷新（restart），用户要求删掉刷新、把返回放过来。
         * 返回仍走 go('levels')，离开对局时 saveResume() 会把这一局暂存。 */
        { id: 'back_levels', icon: 'back', disabled: false }
      ];
      for (var i2 = 0; i2 < tools.length; i2++) {
        var tb = {
          id: tools[i2].id, x: TOOL_X[i2], y: TOOL_Y,
          w: LAY.TOOLBAR.w, h: LAY.TOOLBAR.h,
          variant: 'tool', icon: tools[i2].icon, disabled: tools[i2].disabled,
          tone: (state.darkUi ? TOOL_TONE_DARK : TOOL_TONE)[tools[i2].id],
          badge: tools[i2].badge        // v0.10：剩余档位角标（之前漏传，角标根本没画出来）
        };
        addHit(tb.x, tb.y, tb.w, tb.h, tb.id);
        drawButton(tb);
      }

      /* v0.58：玫瑰花瓣 + 蝴蝶画在对局页最后一层、结算面板之前
       *（不写 hits，不吞按钮）。reduceMotion 时不画（音乐照常）；
       * 低帧率时花瓣 28→16、蝴蝶 5→3。 */
      if (state.flower && !state.reduceMotion) {
        drawPetalScene(state.flower.t, !!state.lowFps);
      }

      /* 通关红勾（v0.98 默认关闭，见 C.WIN_CHECK.on）。
       * 留在最后一层（花瓣之后、结算面板之前）是为了「拨回 true 就恢复原样」：
       * 面板由 render 在 renderPlay 之后才画，顺序天然是「先看到勾、再被面板压住」。 */
      drawWinCheck();
    }

    function drawPolyPiece(pts, def, opts) {
      opts = opts || {};
      var scale = opts.scale === undefined ? 1 : opts.scale;
      var sx = opts.sx === undefined ? 1 : opts.sx;
      var cx = opts.cx, cy = opts.cy;
      var placed = cx !== undefined;
      var alpha = opts.alpha === undefined ? 1 : opts.alpha;

      // 局部→画布：围绕 (cx,cy) 做脉冲缩放；只有托盘需要整体 scale
      function mapX(x) { return placed ? cx + (x - cx) * scale * sx : x * scale; }
      function mapY(y) { return placed ? cy + (y - cy) * scale : y * scale; }

      function path() {
        ctx.beginPath();
        for (var i = 0; i < pts.length; i++) {
          var x = mapX(pts[i][0]), y = mapY(pts[i][1]);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath();
      }

      var bb = G.bbox([pts]);
      var px0 = placed ? mapX(bb[0]) : bb[0] * scale;
      var px1 = placed ? mapX(bb[2]) : bb[2] * scale;
      var py0 = placed ? mapY(bb[1]) : bb[1] * scale;
      var py1 = placed ? mapY(bb[3]) : bb[3] * scale;
      var pstyle = (state.save && state.save.pieceStyle) || 'classic';

      ctx.save();
      ctx.globalAlpha = alpha;
      // 投影 + 填充（v0.27：随板件样式切换填充质感）
      if (pstyle === 'neon') {
        // 霓虹：深色底 + 同色外发光
        ctx.shadowColor = def.color; ctx.shadowBlur = qShadow(18);
        path(); ctx.fillStyle = shadeHex(def.color, -0.55); ctx.fill();
        ctx.shadowBlur = qShadow(0);
      } else if (pstyle === 'glow') {
        // v0.28 荧光：亮色底 + 同色柔光（比 neon 亮、不压暗）
        ctx.shadowColor = def.color; ctx.shadowBlur = qShadow(13);
        path(); ctx.fillStyle = def.color; ctx.fill();
        ctx.shadowBlur = qShadow(0);
      } else {
        shadow(C.PIECE.shadowBlur, C.PIECE.shadowDy, COL.shadowPiece);
        path(); ctx.fillStyle = def.color; ctx.fill();
        noShadow();
      }
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = alpha;
      // 样式化表面纹理（裁剪在板内）
      ctx.save();
      path(); ctx.clip();
      /* v0.62：板件纹理渐变按「样式 + 量化 bbox」缓存 ——
       * 静置时 7 块板的 key 完全不变（每帧省 14 个渐变对象），
       * 拖动时只有正在动的那块每帧新增 2 个 key。坐标取整到 1px，肉眼无差。 */
      var GK = 'pc|' + pstyle + '|' + Math.round(px0) + '|' + Math.round(py0) + '|' +
        Math.round(px1) + '|' + Math.round(py1);
      /* v0.90：糖果 / 马卡龙 / 金属三套板件已按用户要求删除（看不出区别），
       * 对应的纹理分支一并移除，不是隐藏。 */
      if (pstyle === 'wood') {
        // 原木：沿 y 方向的细密木纹条 + 顶部受光
        ctx.fillStyle = grad(GK + '|w', function () {
          var wg = ctx.createLinearGradient(px0, py0, px1, py0);
          wg.addColorStop(0, 'rgba(120,72,32,0.16)');
          wg.addColorStop(0.3, 'rgba(255,225,180,0.10)');
          wg.addColorStop(0.6, 'rgba(120,72,32,0.10)');
          wg.addColorStop(1, 'rgba(120,72,32,0.20)');
          return wg;
        });
        ctx.fillRect(px0, py0, px1 - px0, py1 - py0);
        ctx.strokeStyle = 'rgba(90,52,20,0.10)'; ctx.lineWidth = 1;
        for (var wy = py0 + 6; wy < py1; wy += 9) {
          ctx.beginPath(); ctx.moveTo(px0, wy); ctx.lineTo(px1, wy); ctx.stroke();
        }
      } else if (pstyle === 'crystal') {
        // v0.28 水晶：斜向高光带 + 棱面折线，玻璃通透感
        ctx.fillStyle = grad(GK + '|r', function () {
          var crg = ctx.createLinearGradient(px0, py0, px1, py1);
          crg.addColorStop(0, 'rgba(255,255,255,0.72)');
          crg.addColorStop(0.28, 'rgba(255,255,255,0.06)');
          crg.addColorStop(0.55, 'rgba(255,255,255,0.30)');
          crg.addColorStop(1, 'rgba(0,40,90,0.20)');
          return crg;
        });
        ctx.fillRect(px0, py0, px1 - px0, py1 - py0);
        ctx.strokeStyle = 'rgba(255,255,255,0.42)'; ctx.lineWidth = 2;
        var cmx = (px0 + px1) / 2, cmy = (py0 + py1) / 2;
        ctx.beginPath(); ctx.moveTo(px0, cmy); ctx.lineTo(cmx, py0); ctx.lineTo(px1, cmy);
        ctx.moveTo(cmx, py0); ctx.lineTo(cmx, py1); ctx.stroke();
      } else if (pstyle === 'jade') {
        // v0.28 玉石：柔和云纹 + 边缘内阴影，温润感
        ctx.fillStyle = grad(GK + '|j', function () {
          var jg = ctx.createRadialGradient(px0 + (px1 - px0) * 0.35, py0 + (py1 - py0) * 0.3, 4,
            (px0 + px1) / 2, (py0 + py1) / 2, Math.max(px1 - px0, py1 - py0));
          jg.addColorStop(0, 'rgba(255,255,255,0.42)');
          jg.addColorStop(0.6, 'rgba(255,255,255,0)');
          jg.addColorStop(1, 'rgba(10,70,50,0.22)');
          return jg;
        });
        ctx.fillRect(px0, py0, px1 - px0, py1 - py0);
        ctx.strokeStyle = 'rgba(255,255,255,0.24)'; ctx.lineWidth = 2.2;
        for (var jj = 0; jj < 3; jj++) {
          var jy = py0 + (py1 - py0) * (0.3 + jj * 0.22);
          ctx.beginPath(); ctx.moveTo(px0, jy);
          ctx.bezierCurveTo(px0 + (px1 - px0) * 0.3, jy - 12,
            px0 + (px1 - px0) * 0.6, jy + 12, px1, jy);
          ctx.stroke();
        }
      }
      // 通用顶部内高光（所有样式共用，保留原木块受光质感）
      ctx.fillStyle = grad(GK + '|h|' + Math.round(scale * 10), function () {
        var g = ctx.createLinearGradient(0, py0, 0, Math.min(py1, py0 + 14 * Math.max(scale, 0.5)));
        g.addColorStop(0, C.PIECE.highlight);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        return g;
      });
      ctx.fillRect(px0, py0, px1 - px0, Math.max(4, py1 - py0));
      ctx.restore();

      // 描边（霓虹/荧光用亮色描边加深发光感，水晶用半透明白）
      /* v0.50「无白缝」：已就位的板先沿自身轮廓描一圈同色、加宽的边，
       * 相当于把板向外「胖」1.2 设计 px，正好盖住两块板之间那条约 0.2 世界单位的细线。
       * 为免外向的脂肪把剪影边撑出彩色毛边，这一段裁在剪影轮廓内（含内孔 evenodd）。 */
      if (opts.fitted && C.PIECE.seamBleed > 0) {
        var lvB = LEVELS[state.levelIdx];
        ctx.save();
        if (lvB && lvB.outline && lvB.outline.length >= 3) {
          ctx.beginPath();
          ctx.moveTo(w2d(lvB.outline[0][0]), h2d(lvB.outline[0][1]));
          for (var ob = 1; ob < lvB.outline.length; ob++) ctx.lineTo(w2d(lvB.outline[ob][0]), h2d(lvB.outline[ob][1]));
          ctx.closePath();
          var holB = lvB.holes || [];
          for (var hb = 0; hb < holB.length; hb++) {
            var hrB = holB[hb];
            if (!hrB || hrB.length < 3) continue;
            ctx.moveTo(w2d(hrB[0][0]), h2d(hrB[0][1]));
            for (var hc = 1; hc < hrB.length; hc++) ctx.lineTo(w2d(hrB[hc][0]), h2d(hrB[hc][1]));
            ctx.closePath();
          }
          if (ctx.clip) { try { ctx.clip('evenodd'); } catch (eB) { ctx.clip(); } }
        }
        path();
        ctx.lineWidth = C.PIECE.strokeW + C.PIECE.seamBleed * 2;
        ctx.strokeStyle = def.color;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.restore();
      }

      path();
      var glowing = pstyle === 'neon' || pstyle === 'glow';
      ctx.lineWidth = glowing ? C.PIECE.strokeW + 0.6 : C.PIECE.strokeW;
      ctx.strokeStyle = glowing ? def.color
        : pstyle === 'crystal' ? 'rgba(255,255,255,0.85)'
        : (def.stroke || '#000000');
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
    }

    /* 卡纸上的墨色（教学提示 / 跳过 / 关号抬头都走这里）。
     * v0.28 固定深墨是为了修「深色特效下浅卡纸出现白字白底」—— 那时纸面仍是
     *   board_paper 浅色图，所以深色特效也算「浅卡纸」。
     * v0.38 夜间护眼不再铺浅色纸质图、改用深色纸面，深墨会反过来糊住，
     *   因此只有**深色皮肤**才切浅墨。
     * v0.49：纸面（上面的 paper 分支）和这里的墨色统一改判 state.darkUi ——
     *   星夜/萤火/星云这类深色背景特效现在也铺深色纸面，纸面与墨色必须同进同退，
     *   否则又会出现「浅纸配浅墨」或「深纸配深墨」。 */
    function inkOnCard(sub) {
      if (state.darkUi) return sub ? (COL.textSub || '#B9C6E6') : (COL.text || '#E4EBF8');
      return sub ? '#5A687C' : COL.text;
    }

    /* 颜色明暗调整：pct>0 提亮、pct<0 压暗（板件霓虹样式用） */
    function shadeHex(hex, pct) {
      if (!hex || hex.charAt(0) !== '#') return hex || '#000000';
      var h = hex.slice(1);
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      var v = parseInt(h, 16), isNaNV = isNaN(v);
      if (isNaNV) return hex;
      var r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
      function adj(c) { return Math.max(0, Math.min(255, Math.round(c + (pct > 0 ? (255 - c) * pct : c * pct)))); }
      return 'rgb(' + adj(r) + ',' + adj(g) + ',' + adj(b) + ')';
    }

    /* v0.3.2 B1：选中板件角上的旋转手柄——半透明圆底 + ↻ 弧形箭头。
     * 视觉直径 C.GESTURE.handleVisual(68)，热区半径 handleRadius=44，与视觉同心。
     * 圆心由 handleDesign() 给出，随板件旋转/翻转一起移动。 */
    function drawRotateHandle(cx, cy) {
      var R = C.GESTURE.handleVisual / 2;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,185,61,0.30)';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = 'rgba(224,138,0,0.92)';
      ctx.stroke();
      // ↻ 弧形箭头：画一段圆弧 + 末端切向三角
      var ar = R * 0.56;
      var a0 = -Math.PI * 0.70, a1 = Math.PI * 0.55;
      ctx.beginPath();
      ctx.arc(cx, cy, ar, a0, a1);
      ctx.lineWidth = Math.max(4, R * 0.16);
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#7A4A00';
      ctx.stroke();
      var ex = cx + ar * Math.cos(a1), ey = cy + ar * Math.sin(a1);
      var tx = -Math.sin(a1), ty = Math.cos(a1);   // 切向（增角方向）
      var nx = Math.cos(a1), ny = Math.sin(a1);   // 径向
      var ah = R * 0.30;
      ctx.beginPath();
      ctx.moveTo(ex + tx * ah, ey + ty * ah);
      ctx.lineTo(ex - tx * ah * 0.5 + nx * ah * 0.72, ey - ty * ah * 0.5 + ny * ah * 0.72);
      ctx.lineTo(ex - tx * ah * 0.5 - nx * ah * 0.72, ey - ty * ah * 0.5 - ny * ah * 0.72);
      ctx.closePath();
      ctx.fillStyle = '#7A4A00';
      ctx.fill();
      ctx.restore();
    }

    function drawBoardPiece(p) {
      var pts = piecePolyDesign(p);
      /* v0.55：两种纯视觉偏移合在一起做：
       *   shake   —— 压到别的板时左右轻抖
       *   drawOff —— 松手吸附的 90ms 滑动补间（逻辑坐标已经到位了） */
      var offX = 0, offY = 0;
      if (p.shake > 0) offX += Math.sin(state.time / 22) * 3.2 * Math.min(1, p.shake / 160);
      if (p.drawOff) {
        var ok2 = 1 - p.drawOff.t / p.drawOff.dur;
        offX += p.drawOff.x * ok2;
        offY += p.drawOff.y * ok2;
      }
      var shakeRestore = false;
      if (offX || offY) {
        ctx.save();
        ctx.translate(offX, offY);
        shakeRestore = true;
      }
      var def = DS.pieces[p.id];
      var pulse = p.pulse > 0 ? 1 + 0.06 * Math.sin(p.pulse * Math.PI) : 1;
      var grab = p.grabT > 0 ? 1 + 0.04 * p.grabT : 1;
      var sx = 1;
      if (p.flip) sx = Math.abs(Math.cos(p.flip.t * Math.PI));
      var cyc = h2d(p.y);
      var cxc = w2d(p.x);
      // 呼吸高亮环
      if (p.breathe > 0) {
        ctx.save();
        var al = 0.25 + 0.25 * Math.sin(p.breathe * Math.PI * 2);
        ctx.beginPath();
        for (var i = 0; i < pts.length; i++) { if (i === 0) ctx.moveTo(pts[i][0], pts[i][1]); else ctx.lineTo(pts[i][0], pts[i][1]); }
        ctx.closePath();
        ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(255,255,255,' + al.toFixed(2) + ')';
        ctx.stroke();
        ctx.restore();
      }
      // 吸附成功：白色外高亮环等距外扩 0→4px、宽 4→3、α 0.95→0（180ms）
      // 环下垫一层同色柔光，否则纯白环在 #FFFFFF 卡纸上完全看不见
      if (p.ring > 0) {
        var k = 1 - p.ring;
        var off = C.SNAP.ringOffset * k;
        var rw = C.SNAP.ringW + (C.SNAP.ringWEnd - C.SNAP.ringW) * k;
        var ra = C.SNAP.ringAlpha * p.ring;
        // 只画板外侧：用「大矩形 + 板路径」even-odd 裁掉板内，避免白边糊住板面
        ctx.save();
        ctx.beginPath();
        ctx.rect(cxc - 260, cyc - 260, 520, 520);
        for (var q0 = 0; q0 < pts.length; q0++) {
          if (q0 === 0) ctx.moveTo(pts[q0][0], pts[q0][1]); else ctx.lineTo(pts[q0][0], pts[q0][1]);
        }
        ctx.closePath();
        if (ctx.clip) ctx.clip('evenodd');
        // 柔光层：同色、更宽、模糊，给白环做边界
        ctx.lineJoin = 'round';
        ctx.shadowBlur = qShadow(C.SNAP.ringGlowBlur);
        ctx.shadowColor = def.color;
        ctx.strokeStyle = def.color;
        ctx.globalAlpha = ra * C.SNAP.ringGlowAlpha;
        ctx.lineWidth = 2 * off + rw + 7;
        ctx.beginPath();
        for (var q1 = 0; q1 < pts.length; q1++) {
          if (q1 === 0) ctx.moveTo(pts[q1][0], pts[q1][1]); else ctx.lineTo(pts[q1][0], pts[q1][1]);
        }
        ctx.closePath(); ctx.stroke();
        // 白主环
        ctx.shadowBlur = qShadow(0);
        ctx.strokeStyle = COL.snapRing;
        ctx.globalAlpha = ra;
        ctx.lineWidth = 2 * off + rw;
        ctx.beginPath();
        for (var q2 = 0; q2 < pts.length; q2++) {
          if (q2 === 0) ctx.moveTo(pts[q2][0], pts[q2][1]); else ctx.lineTo(pts[q2][0], pts[q2][1]);
        }
        ctx.closePath(); ctx.stroke();
        ctx.restore();
      }
      // 成局收缩动画
      var winScale = 1;
      if (state.win) {
        var wt = Math.min(1, state.win.t / C.ANIM.winShrink);
        winScale = 1 - 0.02 * Math.sin(wt * Math.PI);
      }
      drawPolyPiece(pts, def, { cx: cxc, cy: cyc, scale: pulse * grab * winScale, sx: sx,
        fitted: !!p.fit });
      /* v0.3.2 B2：选中高亮增强——半透明金色填充 + 5px 金边，拖动中也保持。
       * 叠加在板件之上（底色/形状仍可辨），成局动画/结算时隐藏。 */
      if (state.selId === p.id && !state.win) {
        ctx.save();
        ctx.beginPath();
        for (var s2 = 0; s2 < pts.length; s2++) { if (s2 === 0) ctx.moveTo(pts[s2][0], pts[s2][1]); else ctx.lineTo(pts[s2][0], pts[s2][1]); }
        ctx.closePath();
        ctx.fillStyle = 'rgba(255,185,61,0.15)';
        ctx.fill();
        ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(255,185,61,0.92)';
        ctx.stroke();
        ctx.restore();
      }
      /* v0.55：落位反馈改成「一眼就懂」的两态强提示。
       *   放得下 → 亮绿：饱和绿描边 6px + 内发光 + 向外扩散的脉冲环（拖动中更快更亮）
       *   放不下 → 亮红：饱和红描边 6px + 红色内发光 + 左右轻抖（压到别的板时）
       * 旧的「淡绿 0.12 填充 + 3px 半透明边」在深色皮肤上几乎看不见，玩家读不出含义。 */
      var moving2 = !!(state.drag && state.drag.id === p.id);
      var issue = p.issue || null;
      if ((p.fit || issue) && !state.win) {
        var isBad = !!issue;
        var cMain = isBad ? '255,38,38' : '34,197,94';
        var t = state.time;
        var pulse = moving2 ? (0.72 + 0.28 * Math.sin(t / 110)) : 0.92;
        ctx.save();
        ctx.beginPath();
        for (var s3 = 0; s3 < pts.length; s3++) {
          if (s3 === 0) ctx.moveTo(pts[s3][0], pts[s3][1]); else ctx.lineTo(pts[s3][0], pts[s3][1]);
        }
        ctx.closePath();
        /* ① 整块底色：让「这块已经被系统认了/否了」一眼可见 */
        ctx.fillStyle = 'rgba(' + cMain + ',' + (isBad ? 0.34 : (moving2 ? 0.26 : 0.18)) + ')';
        ctx.fill();
        /* ② 内发光：沿板边描一圈同色宽边，边缘有一层光晕 */
        ctx.lineJoin = 'round';
        ctx.shadowBlur = qShadow(moving2 ? 26 : 18);
        ctx.shadowColor = 'rgba(' + cMain + ',0.95)';
        ctx.lineWidth = moving2 ? 7.5 : (isBad ? 6.5 : 5.5);
        ctx.strokeStyle = 'rgba(' + cMain + ',' + pulse.toFixed(2) + ')';
        ctx.stroke();
        /* ③ 白芯线：深色皮肤下也能看出边界在哪 */
        ctx.shadowBlur = qShadow(0);
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(255,255,255,' + (isBad ? 0.72 : 0.85) + ')';
        ctx.stroke();
        /* ④ 向外扩散的提示环：拖动中每 620ms 一圈，明确「可以松手了」 */
        if (moving2 && !isBad) {
          var ph = (t % 620) / 620;
          var grow = 4 + ph * 22;
          ctx.globalAlpha = (1 - ph) * 0.55;
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(34,197,94,0.9)';
          ctx.beginPath();
          for (var s4 = 0; s4 < pts.length; s4++) {
            var vx = pts[s4][0], vy = pts[s4][1];
            var cx0 = cxc, cy0 = cyc;
            var dxv = vx - cx0, dyv = vy - cy0, dl = Math.sqrt(dxv * dxv + dyv * dyv) || 1;
            var px2 = vx + dxv / dl * grow, py2 = vy + dyv / dl * grow;
            if (s4 === 0) ctx.moveTo(px2, py2); else ctx.lineTo(px2, py2);
          }
          ctx.closePath();
          ctx.stroke();
        }
        ctx.restore();
      }
      if (shakeRestore) ctx.restore();
    }

    /* ================= v0.20 提示绘制（单档，画在已上板件之上） =================
     * 一次提示 = 三件事一起给：目标位置（脉冲+金虚线）、要用哪一块（托盘圈或棋盘圈）、
     * 一条从那一块连到落点的虚线。没有档位、没有倒计时，亮到那块放对为止。
     * 关键：这一层在 board pieces 之后绘制——玩家先摆了几块也一定看得见提示。 */
    function drawHintGuide(lv) {
      var H = C.HINT, hh = state.hint;
      var hs = null;
      for (var q = 0; q < lv.solution.length; q++) if (lv.solution[q].id === hh.id) hs = lv.solution[q];
      if (!hs) return;
      var pz = pieceOf(hh.id);
      var onBoard = !!(pz && pz.onBoard);

      /* 这一块的落点脉冲 */
      var hp = G.toWorld(LOCAL[hs.id], hs).map(function (v) { return [w2d(v[0]), h2d(v[1])]; });
      var a = 0.30 + 0.22 * Math.sin(state.time / 180);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(hp[0][0], hp[0][1]);
      for (var h2 = 1; h2 < hp.length; h2++) ctx.lineTo(hp[h2][0], hp[h2][1]);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,185,61,' + a.toFixed(2) + ')';
      ctx.fill();
      /* 白色打底 + 金色虚线：浅卡纸上白描边是边界，深色板件上金线是主体 */
      ctx.lineJoin = 'round';
      ctx.lineWidth = 7;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.stroke();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = COL.gold;
      ctx.setLineDash([10, 7]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      /* 那块已经上了板但没放对（位置/角度/翻面不对）：
       * 托盘里没有可标的块，就在棋盘上把它圈出来，再拉一条线指向正确落点。
       * 这是旧版最容易卡住的场景——玩家摆错了 3 块，按提示却毫无反应。 */
      if (onBoard) {
        var bp = piecePolyDesign(pz);
        ctx.save();
        ctx.beginPath();
        for (var b2 = 0; b2 < bp.length; b2++) {
          if (b2 === 0) ctx.moveTo(bp[b2][0], bp[b2][1]); else ctx.lineTo(bp[b2][0], bp[b2][1]);
        }
        ctx.closePath();
        ctx.fillStyle = 'rgba(255,185,61,0.10)';
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.setLineDash([6, 5]);
        ctx.strokeStyle = 'rgba(255,159,28,0.95)';
        ctx.stroke();
        ctx.setLineDash([]);
        /* 从这块的质心指向目标落点：箭头落在落点边缘，不盖住落点本身 */
        var x0 = w2d(pz.x), y0 = h2d(pz.y), x1 = w2d(hs.x), y1 = h2d(hs.y);
        var dx = x1 - x0, dy = y1 - y0, dd = Math.hypot(dx, dy);
        if (dd > 40) {
          var ux = dx / dd, uy = dy / dd, ex = x1 - ux * 26, ey = y1 - uy * 26;
          ctx.beginPath();
          ctx.moveTo(x0 + ux * 18, y0 + uy * 18);
          ctx.lineTo(ex, ey);
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(255,159,28,0.75)';
          ctx.setLineDash([9, 7]);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(ex, ey);
          ctx.lineTo(ex - ux * 14 - uy * 8, ey - uy * 14 + ux * 8);
          ctx.lineTo(ex - ux * 14 + uy * 8, ey - uy * 14 - ux * 8);
          ctx.closePath();
          ctx.fillStyle = 'rgba(255,159,28,0.95)';
          ctx.fill();
        }
        ctx.restore();
      }

      /* 小牌：
       *   · 那块还在托盘里 → 牌子放在落点形心「放这里」；
       *   · 那块已上板但摆歪 → 牌子挂在那块上方「移到虚线处」。
       * 后者的牌子不能放落点：玩家常常正好把歪的那块压在落点上，牌子会像
       * "写给这块板"的注释，反而误导（v0.11 第一版就是这么翻车的）。 */
      var label, lw, lh = 40, ly;
      if (onBoard) {
        var pTop = 1e9, pBot = -1e9;
        var pbp = piecePolyDesign(pz);
        for (var b3 = 0; b3 < pbp.length; b3++) {
          if (pbp[b3][1] < pTop) pTop = pbp[b3][1];
          if (pbp[b3][1] > pBot) pBot = pbp[b3][1];
        }
        label = H.labels.move; lw = 138;
        ly = pTop - 28;
        if (ly < LAY.BOARD.y + 30) ly = pBot + 28;
      } else {
        /* v0.20：落点小牌挪到目标轮廓的上/下方，不再压在轮廓正中 ——
         * 压在正中会把刚高亮出来的形状盖掉一半，玩家反而看不清要放什么形状。 */
        var cx = 0, cy = 0, hpTop = 1e9, hpBot = -1e9;
        for (var c2 = 0; c2 < hp.length; c2++) {
          cx += hp[c2][0]; cy += hp[c2][1];
          if (hp[c2][1] < hpTop) hpTop = hp[c2][1];
          if (hp[c2][1] > hpBot) hpBot = hp[c2][1];
        }
        label = H.labels.place; lw = 96;
        cx /= hp.length; cy /= hp.length;
        ly = hpTop - 26;
        if (ly < LAY.BOARD.y + 30) ly = hpBot + 26;
      }
      var bTop = LAY.BOARD.y + 26, bBot = LAY.BOARD.y + LAY.BOARD.size - 26;
      var bL = LAY.BOARD.x + lw / 2 + 8, bR = LAY.BOARD.x + LAY.BOARD.size - lw / 2 - 8;
      var lx = onBoard ? w2d(pz.x) : cx;
      lx = Math.max(bL, Math.min(bR, lx));
      ly = Math.max(bTop, Math.min(bBot, ly));
      rr(lx - lw / 2, ly - lh / 2, lw, lh, lh / 2);
      ctx.fillStyle = 'rgba(96,64,32,0.86)';
      ctx.fill();
      text(label, lx, ly + 1, 20, '#FFFFFF', 'center', '600');

      /* 从托盘那块拉一条引导虚线，省掉"眼睛在棋盘和托盘之间来回找" */
      if (!onBoard) {
        var sp0 = SLOT_POS[pz.slot];
        ctx.save();
        ctx.setLineDash([10, 10]);
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(255,159,28,0.55)';
        ctx.beginPath();
        ctx.moveTo(sp0.x, sp0.y);
        ctx.lineTo(w2d(hs.x), h2d(hs.y));
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    }

    /* v0.20：托盘上那一块的描边 + 「用这块」小牌（每次都标，不再分档） */
    function drawHintTray() {
      var hh = state.hint;
      if (!hh) return;
      var p = pieceOf(hh.id);
      if (!p || p.onBoard) return;                 // 已经拿到棋盘上了就不再标托盘
      var pts = trayPoly(p);
      var a = 0.6 + 0.35 * Math.sin(state.time / 200);
      ctx.save();
      ctx.beginPath();
      for (var i = 0; i < pts.length; i++) {
        if (i === 0) ctx.moveTo(pts[i][0], pts[i][1]); else ctx.lineTo(pts[i][0], pts[i][1]);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,185,61,0.16)';
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(255,159,28,' + a.toFixed(2) + ')';
      ctx.stroke();

      /* 小牌：放在这块板的正上方；若太高会顶到进度条就压到下方 */
      var sp = SLOT_POS[p.slot];
      var minY = Math.min.apply(null, pts.map(function (v) { return v[1]; }));
      var maxY = Math.max.apply(null, pts.map(function (v) { return v[1]; }));
      var py = minY - 34;
      if (py < C.LAYOUT.PROGRESS.y + 40) py = maxY + 34;
      var pw = 132, ph = 46;
      rr(sp.x - pw / 2, py - ph / 2, pw, ph, ph / 2);
      ctx.fillStyle = 'rgba(96,64,32,0.88)';
      ctx.fill();
      text(C.HINT.labels.use, sp.x, py + 1, 24, '#FFFFFF', 'center', '600');
      ctx.restore();
    }

    function drawTrayPiece(p) {
      var pts = trayPoly(p);
      var def = DS.pieces[p.id];
      drawPolyPiece(pts, def);
      if (state.selId === p.id && !state.win) {
        ctx.save();
        ctx.beginPath();
        for (var i = 0; i < pts.length; i++) { if (i === 0) ctx.moveTo(pts[i][0], pts[i][1]); else ctx.lineTo(pts[i][0], pts[i][1]); }
        ctx.closePath();
        ctx.fillStyle = 'rgba(255,185,61,0.15)';
        ctx.fill();
        ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(255,185,61,0.92)';
        ctx.stroke();
        ctx.restore();
      }
    }

    /* 白卡纸盒：底 #FFFFFF + 1px 边 + 顶部暖色渐变 + 外投影
     * 策划 6.5.1；零图片（原 panel_card.png 已取消），结算/设置/关卡格复用 */
    /* v0.76 奶油纸卡：外圈奶油亮边 + 内层纸面 + 双描边 + 投影。
     * 参考图的卡片不是一个「白圆角块」，而是四层：
     *   ① 外投影（大、散、暖棕）
     *   ② 外圈：比纸面更亮的奶油色，宽 rimW，形成"卡纸卷边"
     *   ③ 内纸面：略深一档的奶油，四角半径收一圈
     *   ④ 两圈细线：外圈暖棕描边（3px）+ 内圈极淡棕线（1.5px）
     * 调用签名不变（x,y,w,h,r,opts），opts.fill 改的是内纸面颜色。 */
    function cardBox(x, y, w, h, r, opts) {
      opts = opts || {};
      var rimW = opts.rimW == null ? (C.CARD.rimW || 7) : opts.rimW;
      var rad = Math.min(r, w / 2, h / 2);

      /* ①+② 外投影 + 外圈 */
      ctx.save();
      shadow(C.CARD.shadowBlur, C.CARD.shadowDy, opts.shadow || C.CARD.shadow);
      rr(x, y, w, h, rad);
      ctx.fillStyle = opts.rim || COL.rim || '#FFFAEE';
      ctx.fill();
      noShadow();
      ctx.restore();

      /* ③ 内纸面 */
      var ix = x + rimW, iy = y + rimW, iw = w - rimW * 2, ih = h - rimW * 2;
      var irad = Math.max(2, rad - rimW * 0.8);
      rr(ix, iy, iw, ih, irad);
      ctx.fillStyle = opts.fill || COL.face || COL.card;
      ctx.fill();

      /* 内纸面顶部一道柔光，让它不是一块死平色 */
      ctx.save();
      rr(ix, iy, iw, ih, irad);
      ctx.clip();
      var gh = ih * (C.CARD.topGlowH || 0.22);
      var g = grad('card|glow|' + Math.round(y) + '|' + Math.round(h), function () {
        var gg = ctx.createLinearGradient(0, iy, 0, iy + gh);
        gg.addColorStop(0, C.CARD.topGlow);
        gg.addColorStop(1, 'rgba(255,255,255,0)');
        return gg;
      });
      ctx.fillStyle = g;
      ctx.fillRect(ix, iy, iw, gh);
      ctx.restore();

      /* ④ 双描边 */
      ctx.save();
      ctx.lineWidth = C.CARD.edgeW;
      ctx.strokeStyle = opts.edge || C.CARD.edge;
      rr(x + C.CARD.edgeW / 2, y + C.CARD.edgeW / 2, w - C.CARD.edgeW, h - C.CARD.edgeW, rad - 1);
      ctx.stroke();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(201,168,118,0.55)';
      rr(ix, iy, iw, ih, irad);
      ctx.stroke();
      ctx.restore();
    }

    /* v0.76 木牌标题：深木渐变 + 顶部一条木纹高光 + 两端黄铜铆钉。
     * 弹窗标题原来是一枚白胶囊，压在奶油卡上几乎看不见；
     * 换成木牌后与木盒主题咬合，也是参考图里最显眼的那一件。 */
    function woodPlaque(cx, cy, w, h) {
      var x = cx - w / 2, y = cy - h / 2, rad = Math.min(h / 2, 26);
      ctx.save();
      shadow(12, 5, 'rgba(76,48,24,0.28)');
      rr(x, y, w, h, rad);
      ctx.fillStyle = grad('wood|' + Math.round(w) + '|' + Math.round(h), function () {
        var gg = ctx.createLinearGradient(0, y, 0, y + h);
        gg.addColorStop(0, '#A97A49');
        gg.addColorStop(0.42, '#8A5A33');
        gg.addColorStop(1, '#6B4223');
        return gg;
      });
      ctx.fill();
      noShadow();
      /* 顶部木纹高光 */
      ctx.save();
      rr(x, y, w, h, rad); ctx.clip();
      ctx.fillStyle = 'rgba(255,236,200,0.20)';
      ctx.fillRect(x, y + 3, w, h * 0.26);
      ctx.restore();
      /* 外描边 */
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#553317';
      rr(x, y, w, h, rad);
      ctx.stroke();
      /* 内侧亮边 */
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255,226,180,0.28)';
      rr(x + 5, y + 5, w - 10, h - 10, Math.max(2, rad - 5));
      ctx.stroke();
      /* 两端铆钉 */
      if (w > 150) {
        rivet(x + 26, cy); rivet(x + w - 26, cy);
      }
      ctx.restore();
    }
    function rivet(cx, cy) {
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, 5.4, 0, Math.PI * 2);
      ctx.fillStyle = '#E8C88F'; ctx.fill();
      ctx.lineWidth = 1.4; ctx.strokeStyle = 'rgba(92,58,26,0.65)'; ctx.stroke();
      ctx.beginPath(); ctx.arc(cx - 1.4, cy - 1.6, 2.1, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,248,226,0.9)'; ctx.fill();
      ctx.restore();
    }

    /* ---------------- 浮层 ---------------- */
    function drawCard(cx, cy, w, h, r) {
      cardBox(cx - w / 2, cy - h / 2, w, h, r);
    }

    /* v0.8：把成品画成彩色图案（等比缩放进 maxSide 方框）。
     * v0.94：**画玩家自己拼的那一副**，不再画解库里的标准解。
     *
     * 用户 12 月 3 日：图都拼完了，弹窗里的成品图「和我拼的也不一样」——
     * 像是游戏自己拿官方解填上去的。原来的实现确实读的是 lv.solution，
     * 一旦判定放过了「同剪影、不同切分」的合法另一种拼法（v0.84 允许），
     * 弹窗就会画出另一副样子，玩家读成「你在糊弄我」。
     * 现在由 win() 当场快照每块板的 id/x/y/角度/翻面（state.result.pose），
     * 结算图按快照重画 —— 玩家拼成什么样，结算就长什么样。
     * 快照缺失（老存档 / 异常路径）才退回解库。 */
    function drawSolved(lv, cx, cy, maxSide, k, pose) {
      var src = (pose && pose.length) ? pose : lv.solution;
      var polys = [], i, j, minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
      for (i = 0; i < src.length; i++) {
        var st = src[i];
        if (!st || !LOCAL[st.id]) continue;
        var wp = G.toWorld(LOCAL[st.id], st);
        polys.push({ id: st.id, pts: wp });
        for (j = 0; j < wp.length; j++) {
          if (wp[j][0] < minX) minX = wp[j][0];
          if (wp[j][0] > maxX) maxX = wp[j][0];
          if (wp[j][1] < minY) minY = wp[j][1];
          if (wp[j][1] > maxY) maxY = wp[j][1];
        }
      }
      var bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
      var s = maxSide / Math.max(bw, bh) * (k || 1);
      var ox = cx - bw * s / 2 - minX * s, oy = cy - bh * s / 2 - minY * s;
      for (i = 0; i < polys.length; i++) {
        var pc = (DS.pieces && DS.pieces[polys[i].id]) || {};
        ctx.beginPath();
        for (j = 0; j < polys[i].pts.length; j++) {
          var qx = ox + polys[i].pts[j][0] * s, qy = oy + polys[i].pts[j][1] * s;
          if (j === 0) ctx.moveTo(qx, qy); else ctx.lineTo(qx, qy);
        }
        ctx.closePath();
        ctx.fillStyle = pc.color || COL.gold;
        ctx.fill();
        /* v0.108：不再逐块打 10px 投影 + 2.5px 白描边。
         * 用户 12/4 第 6 关截图：四块本来铺满，白缝和投影把整体切成了
         * 「拼法和题目图案不对应」的另一副形状。改成 1px 深色细边，
         * 只交代块与块的分界，不改变外轮廓；整体投影由卡片本身承担。 */
        ctx.lineWidth = 1;
        ctx.strokeStyle = pc.stroke || 'rgba(80,52,24,0.28)';
        ctx.stroke();
      }
      return { s: s, w: bw * s, h: bh * s };
    }

    /* 连胜条上的小图标：皇冠（v0.93）
     * v0.85 曾复用排行榜那枚奖杯贴图，用户明确要求「换一个，不要用排行榜的图标」——
     * 同一个奖杯出现在两处，玩家读不出「这是连胜、那是排行」。
     * 现在改成矢量皇冠：三峰 + 鼓腹底带 + 三颗宝石，走的是和星级/巧币同一族金色，
     * 压在连胜条左端不会被误认成排行榜入口。
     * 为什么不做成贴纸（ic_* 那套手绘 PNG）：一套 13 枚是美术交付的整包，
     * 单独生成一枚风格对不齐反而更脏；矢量在 28~32px 这个尺寸足够读。
     * 将来美术给了皇冠图，只要把这里换成 drawIcon('streak', ...) 即可（见 ICON_ART.map）。 */
    function drawStreakCrown(cx, cy, k) {
      ctx.save();
      ctx.translate(cx, cy); ctx.scale(k || 1, k || 1);
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      var g = grad('crown|' + Math.round(cx) + '|' + Math.round(cy), function () {
        var lg = ctx.createLinearGradient(0, -14, 0, 12);
        lg.addColorStop(0, '#FFE593');
        lg.addColorStop(0.55, '#FFC945');
        lg.addColorStop(1, '#EEA11C');
        return lg;
      });
      /* 冠体：左肩 → 左峰 → 左谷 → 中峰 → 右谷 → 右峰 → 右肩 */
      ctx.beginPath();
      ctx.moveTo(-13.6, 8.6);
      ctx.lineTo(-15.4, -8.2);
      ctx.lineTo(-7.4, -1.4);
      ctx.lineTo(0, -12.2);
      ctx.lineTo(7.4, -1.4);
      ctx.lineTo(15.4, -8.2);
      ctx.lineTo(13.6, 8.6);
      ctx.closePath();
      ctx.fillStyle = g; ctx.fill();
      ctx.lineWidth = 2.6; ctx.strokeStyle = '#8C5510'; ctx.stroke();
      /* 底带：把三峰和「戴在头上」的那圈分开，缩到 28px 也不会糊成一个三角 */
      ctx.beginPath();
      rr(-13.2, 2.4, 26.4, 6.2, 3.1);
      ctx.fillStyle = '#F2A82B'; ctx.fill();
      ctx.lineWidth = 2.2; ctx.strokeStyle = '#8C5510'; ctx.stroke();
      /* 三颗宝石：中峰一颗大的，两肩各一颗小的 */
      var jewels = [[0, -12.2, 2.9], [-15.4, -8.2, 2.3], [15.4, -8.2, 2.3]];
      for (var i = 0; i < jewels.length; i++) {
        ctx.beginPath();
        ctx.arc(jewels[i][0], jewels[i][1], jewels[i][2], 0, Math.PI * 2);
        ctx.fillStyle = '#FFF6D2'; ctx.fill();
        ctx.lineWidth = 1.6; ctx.strokeStyle = '#8C5510'; ctx.stroke();
      }
      /* 底带高光：一道短弧，和糖果按钮/圆盘用同一条「奶油高光」语言 */
      ctx.beginPath();
      ctx.arc(-4.6, 5.4, 3.4, Math.PI * 1.05, Math.PI * 1.75);
      ctx.lineWidth = 1.8; ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.stroke();
      ctx.restore();
    }
    /* v0.92：drawChest 已删 —— 连胜条末尾的礼物箱换成了巧币图标
     *（发的是巧币，画箱子会让人以为是随机道具）。
     * v0.92 起 starTag 也不再被结算页用（奖励行只留图标+数字），
     * 但排行榜 / 分享文案还在读它，保留。 */
    /* 连胜进度：本轮第 n/step 关，进度条走满即开箱 */
    /* v0.92：卡片左右两侧的悬浮圆钮（分享 / 排行榜）。
     * 奶油圆盘 + 金色细描边 + 一层柔和投影 —— 它压在 40% 的暗遮罩上，
     * 没有描边会糊进背景，看不出是能点的东西。
     * 图标本体按 WIN.sideIconScale（v0.93 起 1.65：rank 贴图 32×1.65 ≈ 53px，
     * share 线描外接 ≈ 50px）放大，卡宽只剩两侧 65px 的
     * gutter，圆钮直径 64 正好嵌进去，与卡边各留 1px，读起来像卡侧的搭扣。
     * 热区交给 addHit：它会把 88×88 的最小热区补齐（圆钮只有 64）。 */
    function drawSideIcon(id, cx, cy, icon, color) {
      var W = C.WIN, r = (W.sideIconS || 64) / 2;
      ctx.save();
      shadow(14, 5, 'rgba(58,38,18,0.30)');
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,249,238,0.97)';
      ctx.fill();
      noShadow();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = 'rgba(198,142,66,0.9)';
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      /* 内侧高光：和糖果按钮同一条「奶油边」语言 */
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath(); ctx.arc(cx, cy, r - 3.4, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
      drawIcon(icon, cx, cy, color || COL.text, W.sideIconScale || 1.35);
      addHit(cx, cy, r * 2, r * 2, id);
    }

    function drawStreakBar(y, streak) {
      var W = C.WIN, ST = C.STREAK;
      var n = ((streak - 1) % ST.step) + 1;
      /* v0.92：槽往右挪了 14px（154→168、588→596）。原来奖杯贴着左卡边、
       * 宝箱贴着右卡边，两头都顶死了；现在两端各留 51/39px，
       * 条也稍微宽一点点，数字居中位置基本没动。 */
      var x0 = 168, x1 = 596, bh = 38, by = y - bh / 2;
      // 皇冠（v0.93：不再是排行榜那枚奖杯）+ 文字
      drawStreakCrown(W.streakX0, y - 8, 1.15);
      text('连胜', W.streakX0, y + 26, 17, '#B4690E', 'center', '700');
      // 槽
      rr(x0, by, x1 - x0, bh, bh / 2);
      ctx.fillStyle = 'rgba(214,205,192,0.55)'; ctx.fill();
      // 进度
      var pw = (x1 - x0) * n / ST.step;
      if (pw > bh) {
        ctx.save();
        rr(x0, by, pw, bh, bh / 2);
        ctx.clip();
        var g = ctx.createLinearGradient(x0, 0, x1, 0);
        g.addColorStop(0, '#FFD24A');
        g.addColorStop(1, '#FFB01F');
        ctx.fillStyle = g;
        ctx.fillRect(x0, by, pw, bh);
        ctx.restore();
      }
      // 数值（本轮进度居中；刚到里程碑时在条内右端补一条 +60，不往卡片边缘外挤）
      text(n + '/' + ST.step, (x0 + x1) / 2, y + 1, 22, '#8A5A1A', 'center', '700');
      if (state.streakGain > 0) {
        text('+' + state.streakGain, x1 - 26, y + 1, 20, '#8A5A1A', 'right', '700');
      }
      /* v0.92：礼物箱换成巧币图标（用户要求 ⑤）——箱子的语义是「攒满开箱」，
       * 但这里发的就是巧币，画箱子会让人以为是随机道具。
       * 走满时图标轻轻放大 + 金色光晕，替代原来「箱子点亮」的反馈。 */
      var full = n >= ST.step;
      if (full) {
        ctx.save();
        var cg = ctx.createRadialGradient(W.streakX1, y, 4, W.streakX1, y, 30);
        cg.addColorStop(0, 'rgba(255,196,64,0.42)');
        cg.addColorStop(1, 'rgba(255,196,64,0)');
        ctx.fillStyle = cg;
        ctx.beginPath(); ctx.arc(W.streakX1, y, 30, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      drawIcon('coin', W.streakX1, y, '#B86E12', full ? 1.42 : 1.28);
    }

    /* v0.99：结算页翻倍时撒出去的一圈小金币。
     * 9 枚沿向上的扇形抛出（中间那枚飞得最远），后半程受"重力"往下落，
     * 同时整体淡出 —— p = 0..1，由 WIN.mulBurstMs 归一化。
     * 纯装饰：不加 hit、不改任何状态，跳帧时最多看到它一格一格地走。 */
    function drawCoinBurst(cx, cy, p) {
      if (!(p < 1)) return;
      var n = 9, i;
      ctx.save();
      for (i = 0; i < n; i++) {
        var k = (i - (n - 1) / 2) / ((n - 1) / 2);          // -1 .. 1
        /* v0.99 第一版截图反馈：0.80 的扇形太窄，9 枚金币中途挤成一串"项链"。
         * 放宽到 1.05 并拉开距离，让它们真的像从图标里撒出去。 */
        var ang = -Math.PI / 2 + k * 1.05;                   // 向上扇形
        /* 中间那枚飞最远，边上的近一些；起点压在图标上，终点越过数字 */
        var d = 24 + (56 + 30 * (1 - Math.abs(k))) * G.easeOutCubic(p);
        var x = cx + Math.cos(ang) * d;
        var y = cy + Math.sin(ang) * d + 34 * p * p;         // 后半程往下落
        var r = 12 * (1 - 0.18 * p);
        /* 金币翻面：横向半轴随进度收窄再张开，像真金币在空中转了一圈 */
        var sq = Math.abs(Math.cos(p * Math.PI * 1.7 + i * 0.5));
        var rx = Math.max(1.2, r * (0.34 + 0.66 * sq));
        ctx.globalAlpha = Math.max(0, 1 - p * 0.9);
        /* 三层：深金描边 → 饱和金饼 → 亮金内盘。
         * 米色卡上单靠一个黄圆读不出"金币"，而中间留一块白高光又会变成珠子
         * （前两版都栽在这），所以用"内盘比外圈亮一档"来表达币面。 */
        ctx.beginPath();
        ctx.ellipse(x, y, rx, r, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#F2A93B';
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#C9761A';
        ctx.stroke();
        if (rx > r * 0.55) {
          ctx.beginPath();
          ctx.ellipse(x, y - r * 0.06, rx * 0.60, r * 0.60, 0, 0, Math.PI * 2);
          ctx.fillStyle = '#FFD98A';
          ctx.fill();
        }
      }
      ctx.restore();
    }

    function renderResult() {
      var W = C.WIN;
      ctx.fillStyle = COL.mask;
      ctx.fillRect(viewX0(), 0, viewW(), DH());
      /* v0.17：结算会现场加巧币/体力，余额就摆在屏幕顶部（与对局页同位置），
       * 不用等玩家退回主页才发现数字变了。 */
      playHud(hudAnchorY());
      var appear = Math.min(1, state.resT / C.ANIM.panelFade);
      var e = G.easeOutCubic(appear);
      ctx.save();
      ctx.globalAlpha = e;
      var cy = W.cy + (1 - e) * 24;
      var dy = cy - W.cy;
      drawCard(C.DESIGN.w / 2, cy, W.cardW, W.cardH, 34);
      var lv = LEVELS[state.levelIdx];
      var last = state.levelIdx === LEVELS.length - 1;

      /* ---- 顶部：连胜进度（参考用户截图：奖杯 + 进度条 + 宝箱） ---- */
      drawStreakBar(W.streakY + dy, state.save.streak || 0);

      /* ---- v0.77 标题搬到卡外：与设置 / 排行榜 / 皮肤用同一块木牌，
       * 压在卡片顶边上。卡里省下的那行位置给了连胜条与关名，不再和图案抢空间。 ---- */
      titlePlate(last ? (COMPLETE_TITLE || '四巧板全部完成') : '拼好了！',
        C.DESIGN.w / 2, cy - W.cardH / 2, 0, 84, 40);
      /* 有关名才画副标题：四巧板 30 关里 28 关无名称，占位文案会顶到图案框 */
      var subTxt = last ? (COMPLETE_SUB || '七巧板即将开启') : lv.name;
      if (subTxt) text(subTxt, C.DESIGN.w / 2, W.nameY + dy, W.nameSize, COL.textSub, 'center');

      /* ---- 成品图案：白底框 + 四块板原色，进场缩放弹出 ---- */
      var boxW = W.shapeBox, boxH = W.shapeBox, bx = C.DESIGN.w / 2, byc = W.shapeY + dy;
      ctx.save();
      shadow(16, 6, 'rgba(96,64,32,0.10)');
      rr(bx - boxW / 2, byc - boxH / 2, boxW, boxH, 26);
      ctx.fillStyle = 'rgba(255,255,255,0.94)'; ctx.fill();
      noShadow(); ctx.restore();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255,185,61,0.55)';
      rr(bx - boxW / 2, byc - boxH / 2, boxW, boxH, 26);
      ctx.stroke();

      /* v0.92：图案上的「呼吸发光」整段删掉（用户要求 ④：图案上的发光动画去掉）。
       * 原来这里是三层金描边 + 横向椭圆辉光 + 四角星芒，周期 1.9s 一直闪；
       * 用户的感受是「屏幕里突然冒出来的光」，而庆祝感现在由顶部落下的
       * 彩带/花瓣承担（见 drawWinFx / drawPetalScene），图案本体保持干净。 */
      var pop = G.easeOutBack(Math.min(1, Math.max(0, (state.resT - 140) / 460)));
      /* v0.94：末位传 state.result.pose —— 快照是玩家那副，不是解库那副 */
      drawSolved(lv, bx, byc, W.shapeMax, 0.84 + 0.16 * pop,
        state.result && state.result.pose);

      /* ---- 星级（位置让给图案，半径 40→24） ---- */
      for (var i = 0; i < 3; i++) {
        var on = state.result && i < state.result.stars;
        var shown = state.starShown > i;
        var sc = 1;
        if (shown) {
          var st = Math.min(1, (state.resT - i * C.ANIM.starStep) / 160);
          sc = 0.6 + 0.55 * G.easeOutBack(st);
          if (st >= 1) sc = 1;
        }
        drawStar(C.DESIGN.w / 2 - W.starGap + i * W.starGap, W.starY + dy, W.starR, on && shown, on ? sc : 1);
      }

      // 数据
      var sec = Math.floor(state.result ? state.result.time : 0);
      var mm = Math.floor(sec / 60), ss = sec % 60;
      text('用时', C.DESIGN.w / 2 - 120, W.statLabelY + dy, 22, COL.textSub, 'center');
      text((mm < 10 ? '0' : '') + mm + ':' + (ss < 10 ? '0' : '') + ss,
        C.DESIGN.w / 2 - 120, W.statValueY + dy, 30, COL.text, 'center', '600');
      text('步数', C.DESIGN.w / 2 + 120, W.statLabelY + dy, 22, COL.textSub, 'center');
      text(String(state.result ? state.result.steps : 0),
        C.DESIGN.w / 2 + 120, W.statValueY + dy, 30, COL.text, 'center', '600');

      /* ---- v0.23：奖励条（首通 / 升星补差都发巧币，可当场看视频 ×5） ----
       * 放在数据行与主按钮之间，是一条"横向说明条"而不是第四个主按钮：
       * 左侧写这一局到底给了什么，右侧才是 ×5 入口，避免整条误触播广告。 */
      var rw = W.rewardW, rh = W.rewardH, ry = W.rewardY + dy;
      var res = state.result || { first: false, gain: 0, adUsed: false };
      var mul = C.ECON.coinWinAdMul || 5;
      var adLeft = adLvLeft();       // v0.99：本关还剩几次看视频（提示/×5；复活已独立计数）
      /* v0.40：条底色的判据从 first 改成「这一局到底有没有进账」——
       * 升星补差同样是真的拿到钱，用灰条会让人以为白打了一局。 */
      var hasGain = (res.gain || 0) > 0;
      var bigGain = hasGain ? (res.adUsed ? res.gain * mul : res.gain) : 0;
      var cAt = W.rewardAnimAt == null ? 260 : W.rewardAnimAt;
      var cDur = W.rewardAnimMs || 620;
      var cProg = Math.min(1, Math.max(0, (state.resT - cAt) / cDur));
      /* v0.99：看过 10 倍视频之后，数字不再是"从 0 数上来"，而是"从 N 涨到 10N"。
       * 两套计时别混：mulFx 是点击那一刻才起的，resT 是面板出现就起的。 */
      var mx = state.mulFx;
      var mulMs = W.mulAnimMs || 520;
      var mulP = mx ? Math.min(1, Math.max(0, mx.t / mulMs)) : 0;
      var shownGain = mx
        ? Math.round(mx.from + (mx.to - mx.from) * G.easeOutCubic(mulP))
        : Math.round(bigGain * G.easeOutCubic(cProg));
      var numTxt = '+' + shownGain;
      var coinS = 34, coinGap = 9, numSize = 27;
      ctx.save();
      ctx.font = font(numSize, '700', true);
      var numW = meas(numTxt);
      var chipTxt = '×' + mul, chipW = 0;
      if (res.adUsed) {
        ctx.font = font(19, '700', true);
        chipW = meas(chipTxt) + 17;
      }
      ctx.restore();
      var rowW2 = coinS + coinGap + numW + (res.adUsed ? coinGap + chipW : 0);
      /* v0.92：条宽跟着内容走 —— 只剩「图标+数字」之后，500px 的长条中间戳一个小数字
       * 像一条空胶囊；收到 max(200, 内容宽+90) 反而像一枚奖励筹码。 */
      var pillW = Math.max(200, rowW2 + 90);
      ctx.save();
      rr(C.DESIGN.w / 2 - pillW / 2, ry - rh / 2, pillW, rh, rh / 2);
      ctx.fillStyle = hasGain ? 'rgba(255,185,61,0.14)' : 'rgba(120,130,146,0.10)';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = hasGain ? 'rgba(255,159,28,0.55)' : 'rgba(120,130,146,0.20)';
      ctx.stroke();
      ctx.restore();

      /* v0.92：奖励行不再写汉字，只留「巧币图标 + 数字」（用户要求 ③）。
       *   有进账 → 图标 + 「+N」，N 从 0 走字到最终值（620ms 缓出）+ sfx_coin；
       *   看视频翻倍后 → 数字换成翻倍总额，右侧挂一枚 ×10 角标（倍率读配置，不写死）；
       *   没进账 → 同一位置画一颗压暗的巧币 + 「+0」：信息还在（这局没给钱），
       *            但一个汉字都不出现。
       * 走字用 state.resT 驱动而不是另起时钟：面板淡入、星级依次亮起本来就在 resT 上，
       * 再挂一个定时器会在切后台回来时和 resT 脱节。 */
      var rx0 = C.DESIGN.w / 2 - rowW2 / 2;
      /* v0.99：翻倍那一下，巧币图标跟着数字一起"涨"—— 0.9 倍起、1.28 倍顶、回 1.02。
       * 只有 mulFx 存在时才有这一下，所以平时（没看视频）结算页和以前一模一样。 */
      var coinPulse = mx ? (1.02 + 0.26 * Math.sin(Math.PI * mulP) * (1 - mulP * 0.35)) : 1.02;
      drawIcon('coin', rx0 + coinS / 2, ry, hasGain ? COL.goldDeep : COL.textSub,
        hasGain ? coinPulse : 0.88, hasGain ? undefined : 'off');
      /* 一圈小金币从图标位置向上撒开（重力回落 + 淡出），700ms 收干净。
       * 画在数字之前：金币飞出时不会盖住"+N"这串数字。 */
      if (mx) drawCoinBurst(rx0 + coinS / 2, ry, Math.min(1, mx.t / (W.mulBurstMs || 700)));
      text(numTxt, rx0 + coinS + coinGap, ry + 1, numSize,
        hasGain ? COL.text : COL.textSub, 'left', '700');
      if (res.adUsed) {
        var chx = rx0 + coinS + coinGap + numW + coinGap + chipW / 2;
        /* v0.99：角标从 0.55 倍弹到 1.06 再落回 1（easeOutBack），跟数字一起"翻上去"。 */
        var cs = mx ? G.easeOutBack(Math.min(1, mulP * 1.6)) : 1;
        if (cs < 0.55) cs = 0.55;
        ctx.save();
        ctx.translate(chx, ry);
        ctx.scale(cs, cs);
        rr(-chipW / 2, -14, chipW, 28, 14);
        ctx.fillStyle = 'rgba(255,159,28,0.92)';
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = 'rgba(196,108,10,0.55)';
        ctx.stroke();
        text(chipTxt, 0, 1, 19, '#FFF6E4', 'center', '700');
        ctx.restore();
      }

      /* ---- 主操作排（v0.24）：[看视频 ×5] [下一关 / 返回] 并排 ----
       * 原来 ×5 缩在奖励条末端（宽 160、高 42），既小又和"这局给了什么"
       * 挤在同一行，主次不清。现在奖励条独占一行讲结果，动作统一收到这一排：
       * 有 ×5 可领时两枚并排（排宽 552 居中），否则主按钮单独 360 居中。 */
      /* v0.35：本关看视频额度用完时，×5 按钮**留在原位但置灰**——
       * 直接消失会让「下一关」突然占满整排，玩家以为是界面错乱。 */
      /* v0.40：有进账（首通或升星补差）就给 ×5 入口，判定同上 */
      var showMul = hasGain && !res.adUsed;
      var canAd = showMul && adLeft > 0;
      /* v0.34：两枚主按钮同宽同高（W.primaryW === W.adMulW、共用 W.primaryH），
       * 单独一枚时也不再放大到 360，避免「有广告时小、没广告时大」来回跳。 */
      var nextW = W.primaryW, nextX = C.DESIGN.w / 2, adX = 0;
      if (showMul) {
        var rowW = W.adMulW + W.btnGap + W.primaryW;
        var rowX0 = C.DESIGN.w / 2 - rowW / 2;
        adX = rowX0 + W.adMulW / 2;
        nextX = rowX0 + W.adMulW + W.btnGap + W.primaryW / 2;
        nextW = W.primaryW;
      }

      if (showMul) {
        /* 用 danger 而不是 primary：全 App 的「看视频」都是橙红（提示面板、
         * 复活弹窗），保持"红=看广告"的一致语义；也和金色的「下一关」区分开。
         * v0.59：用户要求「看视频不用汉字，改成可爱图标 + 10倍奖励」——
         * 文案只剩「10倍奖励」，倍率仍从 ECON.coinWinAdMul 取，不写死。 */
        var bMul = { id: 'win_ad5', x: adX, y: W.primaryY + dy, w: W.adMulW, h: W.primaryH,
          label: canAd ? (mul + '倍奖励') : '本关已看完',
          variant: 'danger', size: canAd ? 24 : 20, disabled: !!state.adSim || !canAd,
          icon: 'video', iconInline: true, iconScale: 1.05 };
        if (canAd && !state.adSim) addHit(bMul.x, bMul.y, bMul.w, bMul.h, 'win_ad5');
        drawButton(bMul);
      }

      var b1 = { id: last ? 'to_list' : 'next', x: nextX, y: W.primaryY + dy,
        w: nextW, h: W.primaryH, label: last ? '返回' : '下一关', variant: 'primary', size: 30,
        /* v0.92：把「这一下要扣多少体力」标在按钮里（用户要求 ②）。
         * 口径与 openLevel 的死扣点逐条对齐，见 nextEnergyCost。 */
        cost: last ? null : nextEnergyCost(state.levelIdx) };
      addHit(b1.x, b1.y, b1.w, b1.h, b1.id);
      drawButton(b1);

      /* v0.92：分享 / 排行榜从卡内第二排搬到卡片左右两侧的悬浮圆钮
       *（用户要求 ①：去掉按钮、改成悬浮图标、图标放大一点）。
       * 卡内空出一整排 → 第三排上提到 1040，卡高 840→780。 */
      /* v0.93：分享图标换暖色（原来的 COL.text 压成 48px 就是一团黑）+ 两枚一起放大到
       * sideIconScale 1.65。颜色读配置，不在这里写死色值。 */
      drawSideIcon('share_pattern', W.sideIconL, W.sideIconY + dy, 'share',
        W.shareIconColor || '#C17A2E');
      drawSideIcon('open_rank', W.sideIconR, W.sideIconY + dy, 'rank', '#D98A00');

      // 第三排：重玩 / 返回（小号文字按钮）
      var b4 = { id: 'replay', x: last ? C.DESIGN.w / 2 : C.DESIGN.w / 2 - 108,
        y: W.row3Y + dy, w: 200, h: W.row3H, label: '重玩', variant: 'ghost', size: 22 };
      addHit(b4.x, b4.y, b4.w, b4.h, 'replay');
      drawButton(b4);
      if (!last) {
        var b5 = { id: 'to_list', x: C.DESIGN.w / 2 + 108, y: W.row3Y + dy,
          w: 200, h: W.row3H, label: '返回', variant: 'ghost', size: 22 };
        addHit(b5.x, b5.y, b5.w, b5.h, 'to_list');
        drawButton(b5);
      }
      ctx.restore();
      /* v0.23：结算页现在也能播激励视频（×5），模拟广告的进度条必须画在这一层 */
      adLayer();
      /* 真广告走 state.adWait（没有进度层），这几秒里也不许点穿到「下一关 / 重玩」，
       * 否则玩家可能在看广告期间离开结算页，回调回来时 state.result 已经是 null。 */
      if (state.adSim || state.adWait) hits = [];
    }

    /* ---------------- v0.65 排行榜（全服 / 好友 / 本周） ----------------
     * 口径唯一来源：docs/v0.63-排行榜重设计规格.md
     *   0 全服榜  stars ↓ → cleared ↓        1 好友榜（同口径，走开放数据域）
     *   2 本周榜  weekStars ↓ → streak ↓
     * 三榜主值都是星星；连胜不再单独成榜，退成本周榜的次排序键 + 行内副信息。
     *
     * v0.65 性能（用户反馈「手机上点开排行榜卡顿」），三处主因都改在这里：
     *   ① 每行都 shadow(10,4)：Canvas2D 的 shadowBlur 是 CPU 高斯模糊，
     *      8 行 = 8 次大半径模糊，点开那一下直接掉帧 → 改成 1px 描边。
     *   ② 入场动画期间没有任何地方置 dirty，v0.62 的「静态浮层跳帧」把动画吃掉，
     *      卡片在 1 秒后「啪」地跳到位 → 现在 rankT < 240ms 期间逐帧重绘。
     *   ③ 头像图加载完不通知重绘，只能等 1s 保底重画时集体补 → 现在图到了立刻置 dirty。
     */
    var RANK_COLORS = ['#FF8A5B', '#4FA8E0', '#63C88B', '#A87BE8', '#D96A9B', '#FFC53D', '#3FB8B0'];

    function num(v) {
      if (typeof v === 'number' && isFinite(v)) return v;
      var n = parseInt(v, 10);
      return isFinite(n) ? n : 0;
    }
    /* 我这一行的主值 / 次值（云端没回来、或好友榜没回传时的兜底） */
    function myRankPair(tab) {
      var st = myStats();
      if (tab === 2) {
        var wk = weekStats();
        /* v0.128：三键口径必须和云函数 TAB_SPEC[2] 一字不差（v 周星 / v2 周关 / v3 连胜）。
         * 旧版这里把连胜塞进 v2、周关塞进 v3 —— 云端回包是反过来的（v2 周关、v3 连胜），
         * 于是「有云端数据」和「没云端数据」时同一张卡会读出两个数（用户 12/11 截图：
         * 行里「本周 1 关 · 连胜 7」、卡上「连胜 1」）。 */
        return { v: Math.max(wk.stars, state.rankMeta.weekStars || 0),
          v2: wk.cleared, v3: st.streak };
      }
      return { v: st.stars, v2: st.cleared, v3: 0 };
    }
    function rankSubText(tab, item) {
      /* v0.123：与云函数 TAB_SPEC[2] 的排序键一致（周星↓ 周通关↓ 连胜↓），
       * 副标题也按这个顺序念：先说本周通了几个关，再说连胜。
       * 旧文案「连胜 X · 本周 N 关」把跟本周无关的连胜摆在前面，
       * 同周星的人为什么排在前排，看不出来。 */
      if (tab === 2) return '本周 ' + (item.v2 || 0) + ' 关 · 连胜 ' + (item.v3 || 0);
      return '通关 ' + (item.v2 || 0) + ' 关';
    }
    /* v0.65：榜单数据只认云端（好友榜认开放数据域）。useMock 只在本地调试时给示例，
     * 云端没数据时返回空榜，界面显示「还没有人上榜」而不是编造名次。 */
    function rankData() {
      var tab = state.rankTab, raw = [], i;
      if (C.RANK.useMock) raw = (C.RANK.mock[tab] || []).slice();
      /* 好友榜绝不读 state.rankList —— 那份缓存是云榜的，
       * 旧版就是被好友榜这次请求覆盖成空列表，切回来才变成「加载失败」。 */
      else if (tab !== 1 && state.rankList && state.rankList.list) raw = state.rankList.list;

      var list = [];
      for (i = 0; i < raw.length; i++) {
        var r = raw[i];
        list.push({
          n: r.n || r.nick || '玩家',
          v: num(r.v !== undefined ? r.v : r.value),
          v2: num(r.v2), v3: num(r.v3),
          c: r.c || r.color || RANK_COLORS[i % RANK_COLORS.length],
          a: r.a || r.avatar || '',
          me: !!r.me
        });
      }
      var rows = C.RANK.list.rows || 4;
      /* v0.119：不再只留前 rows 行 —— 云端回了几条就整份进列表，靠拖动看。
       * rows 只剩「一屏能摆几行」这一个用途（算「再得几星进前 N」）。 */
      var top = list;
      var mine = null, rank = 0;
      for (i = 0; i < list.length; i++) if (list[i].me) { mine = list[i]; rank = i + 1; }
      var mc = (tab !== 1 && state.rankList) ? state.rankList.me : null;
      if (!mine && tab === 1) {
        /* 好友榜：好友列表里本来不含自己，名次也只有子域知道 ——
         * 而子域不能向主域发消息（v0.120 修正），所以这里不编名次（rank=0），
         * 常驻卡画「我」而不是「第 1 名」。星数仍是自己的真实值。 */
        var fv = myRankPair(1);
        mine = { n: meNick(), v: fv.v, v2: fv.v2, v3: 0,
          c: COL.gold, a: meAvatarUrl(), me: true };
        rank = 0;
      } else if (!mine) {
        var pv = myRankPair(tab);
        mine = {
          n: (mc && mc.nick) || meNick(),
          v: (mc && mc.v !== undefined) ? num(mc.v) : pv.v,
          v2: (mc && mc.v2 !== undefined) ? num(mc.v2) : pv.v2,
          v3: (mc && mc.v3 !== undefined) ? num(mc.v3) : pv.v3,
          c: COL.gold, a: meAvatarUrl(), me: true
        };
        rank = (mc && mc.rank) || (list.length + 1);
      }
      var inTop = false;
      for (i = 0; i < top.length; i++) if (top[i].me) inTop = true;
      /* 离前 7 还差多少星（第 7 名主值 − 我的主值 + 1，至少 1） */
      var need = 0;
      if (!inTop && top.length >= rows) need = Math.max(1, top[rows - 1].v - mine.v + 1);
      return { top: top, mine: mine, rank: rank, inTop: inTop,
        empty: list.length === 0, need: need, rows: rows };
    }

    function rankRow(item, y, idx, highlight) {
      var L = C.RANK.list, x0 = L.x, w = L.w, h = L.rowH, tab = state.rankTab;
      /* v0.123：行内几何全部走 C.RANK.list.row —— 开放数据域那份是
       * tools/gen_odc_layout.js 从同一处生成的，三榜（全国 / 好友 / 本周）
       * 与主域/子域不再各抄一份。旧版这些数字散在代码里（56/150/196/96/34/26/20/15），
       * 改一处忘另一处就是「好友榜和全国榜不一样」的老根。 */
      var RW = L.row || {};
      var rowBg = highlight ? COL.surfaceHi : COL.surface;
      /* v0.49：面与字必须成对。深色皮肤把 COL.text 变白后，如果行底仍是浅米色
       * （旧包/异常皮肤/中间帧），昵称会整行消失。inkOnSurface() 按实际叠色算对比度。 */
      var rowInk = inkOnSurface(highlight, false);
      var rowSub = inkOnSurface(false, true);
      var valInk = highlight ? bestInk(rowBg, COL.card, [COL.accentText, COL.textOnSurfaceHi, rowInk]) : rowInk;
      ctx.save();
      rr(x0, y - h / 2, w, h, RW.radius || 16);
      ctx.fillStyle = rowBg;
      ctx.fill();
      /* v0.65：这里原来是 shadow(10,4)。8 行 = 8 次 CPU 高斯模糊，
       * 手机上点开排行榜那一下的掉帧主要来自它，改用 1px 描边交代边界。 */
      if (highlight) {
        ctx.lineWidth = 2;
        ctx.strokeStyle = hexA(COL.gold || '#FFB93D', 0.55);
        ctx.stroke();
      }
      ctx.restore();
      /* v0.107：行高翻倍（68→136）→ 名次/头像/文字/主值全部按新行高重排。
       * 用户 12/4 第三次反馈：前三名不要数字、换成给的奖牌图；五角星换成统一图标；
       * 头像改圆角方形。名次图加载失败时退回原来的数字，绝不摆一排空位。 */
      var rankCx = x0 + (RW.rankCx || 56), avaCx = x0 + (RW.avaCx || 150),
        nameX = x0 + (RW.nameX || 196);
      var rankSize = RW.rankSize || 30, nameSize = RW.nameSize || 26,
        subSize = RW.subSize || 20, valSize = RW.valSize || 28;
      /* v0.108：自己进前三也要奖牌，不能因为高亮就退回数字。
       * 旧条件 `idx < 3 && !highlight` 让「我」那一行永远显示 2/3，
       * 与上下行的奖牌不一致（用户 12/4 截图圈出的第 2 名）。 */
      if (idx < 3) {
        var mi = env.images && env.images['ic_medal' + (idx + 1)];
        if (mi) {
          var mh = RW.medalH || 96, mw = mh * (mi.width / mi.height);
          imgHQ();     // v0.135：奖牌是缩放贴的，高质量采样
          ctx.drawImage(mi, rankCx - mw / 2, y - mh / 2, mw, mh);
        } else {
          text(String(idx + 1), rankCx, y + 1, rankSize, '#3A2A12', 'center', '700');
        }
      } else {
        var rk = idx + 1;
        text(String(rk > 99 ? '99+' : rk), rankCx, y + 1, rk > 99 ? 22 : rankSize,
          highlight ? valInk : rowSub, 'center', '700');
      }
      /* 头像：圆角方形（drawAvatar 已统一口径） */
      drawAvatar(avaCx, y, RW.avaR || 34, item.n, item.a, item.c || COL.gold);
      /* 名字 / 副信息：两行拉开一点，配新行高 */
      textFit(item.n, nameX, y + (RW.nameDy === undefined ? -18 : RW.nameDy), nameSize,
        rowInk, 'left', highlight ? '700' : '500',
        x0 + w - (RW.nameMax || 200) - nameX);
      text(rankSubText(tab, item), nameX, y + (RW.subDy === undefined ? 20 : RW.subDy),
        subSize, rowSub, 'left');
      /* 主值：五角星美术图标 + 数字（不再用文字 ★，全站统一成同一张星）
       * v0.119：数字按星数分四档上色（金/银/铜/低），一眼看出高低。
       * v0.120：**图标恒金星**，四档色只落在数字上（用户 12/10 第三次说明）。
       * drawStar 的 tint 只在美术图缺失、退回矢量画星时用到 —— 那里也必须是金色，
       * 否则素材缺失的极端情况下又会出现「银星配铜数字」。 */
      var vTxt = String(item.v), starR = RW.starR || 15;
      var vRight = x0 + w - (RW.vRight || 24);
      ctx.font = font(valSize, '700');
      var vw = ctx.measureText ? ctx.measureText(vTxt).width : (vTxt.length * 17);
      var vInk = starTierInk(item.v, tab);
      drawStar(vRight - vw - starR * 2.2 - 8, y, starR, true, 1, false,
        starTierKey(item.v, tab), COL.starOn);
      text(vTxt, vRight, y + 1, valSize, vInk || valInk, 'right', '700');
    }

    /* v0.18：好友榜。真机走开放数据域（离屏画布整块贴进来）；
     * 浏览器预览没有关系链 —— 调试时用 useMock 画同一套行，正式包不会走到。
     *
     * v0.120 修正了一条**一直不成立**的前提：v0.65~v0.119 都假设「子域画完会
     * postMessage 回执，主域 wx.onMessage 收」。官方文档写得很清楚：
     * 「开放数据域不能向主域发消息」，只有主域 → 子域这**一个方向**。
     * 所以回执永远不来，跟着它写的三件事全是坏的：
     *   ① 「重新读取」按钮永远不出现（要等回执里的 state='error'）；
     *   ② 常驻卡永远停在「好友排名读取中…」；
     *   ③ 好友榜的滚动条 / 可滚距离永远是 0（主域不知道有几行）。
     * 现在全部下放给子域：它自己有 scrollY、自己夹取、自己画滚动条，
     * 主域只做三件事 —— 贴画布、转发手指位移、画一枚 ↻ 强制重拉。 */
    /* v0.127：好友榜子域画布里「我的名次」卡占的高度（没开就跟列表视口等高）。
     * = 视口底 → 卡顶之间那段空隙 + 卡高；贴图高度、子域画布高度、
     * 主域是否重复画卡，三处都读它。空出来的 gap 必须算进去，否则这张卡会
     * 整体上移 12px，和另外两个榜的卡不在同一条线上。 */
    function friendCardH() {
      var F = C.RANK.friend || {}, M = C.RANK.mine || {};
      if (!F.card || C.RANK.useMock) return 0;
      var V = rankView();
      var top = (M.y || 0) - (M.h || 0) / 2;
      var gap = Math.max(0, Math.round(top - (V.y + V.h)));
      return gap + (M.h | 0);
    }
    /* v0.135：好友榜贴图的**设备像素矩形**。
     * 用户 12/13：「好友榜的文字、头像和五角星图标模糊、失真」。
     *
     * 旧做法是在设计坐标系里 drawImage(画布, V.x-pad, V.y, w, h)：
     * 主画布的变换是 dpr*scale（常见 1.25~1.31），贴图落点和小数尺寸都会让
     * 整块离屏画布被**再采样一次** —— 子域已经按 k 倍画好的字，被 1.31 这种
     * 非整数比例二次插值，边界发虚；子域画布实际尺寸与预期不完全一致时还会被
     * 拉伸，于是「失真」。
     *
     * 现在把落点算成**整数设备像素**，并让子域按同一组像素开画布（show 里传
     * pw/ph）。两边完全相等时按 1:1 原样贴 —— 一个画布像素对一个屏幕像素，
     * 不做任何重采样，字 / 头像 / 星图标就是子域栅格化出来的那一个像素。
     * 尺寸对不上（个别基础库的 sharedCanvas 只读）才退回按设备像素缩放贴，
     * 仍然比在设计坐标系里贴更准。 */
    function friendBlit() {
      var V = rankView(), PADF = (C.RANK.friend && C.RANK.friend.pad) || 0;
      var dpr = view.dpr || 1, s = view.scale || 1;
      /* v0.145：宽屏下排行榜浮层整体放大，贴图框必须用同一变换；
       * 子域按新的整数设备像素开画布，主域仍按 1:1 贴回，不会二次采样。 */
      var u = uiScale(), k = dpr * s * u;
      var w = V.w + PADF, h = V.h + friendCardH();
      var a = uiPoint(V.x - PADF, V.y), b = uiPoint(V.x - PADF + w, V.y + h);
      return {
        dx: Math.round((view.ox + a[0] * s) * dpr),
        dy: Math.round((view.oy + a[1] * s) * dpr),
        dw: Math.round((b[0] - a[0]) * s * dpr),
        dh: Math.round((b[1] - a[1]) * s * dpr),
        w: w * u, h: h * u, k: k
      };
    }
    function renderFriendRank(d, ry) {
      var L = C.RANK.list, V = rankView(), img = null;   // L 给 useMock 分支画行用
      /* 贴图不等回执了，只等子域把第一帧画出来（80ms 够跑完 sizeCanvas + 首帧）。
       * 之前贴的是「上一帧/空白」是因为子域那时还没收到 show 消息。 */
      var waited = state.friendT ? (Date.now() - state.friendT) : 0;
      if (friendOn() && state.friendT && waited > 80) {
        try { img = env.friend.image(); } catch (e) { img = null; }
      }
      if (img) {
        var box = friendBlit();
        var iw = img.width | 0, ih = img.height | 0;
        ctx.save();
        /* 贴图一律在设备像素坐标系里做（frame() 设的是设计坐标变换） */
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        if (iw > 0 && ih > 0 && Math.abs(iw - box.dw) <= 1 && Math.abs(ih - box.dh) <= 1) {
          /* 画布就是目标尺寸：原样贴，不再多一次采样。平台拒绝改画布尺寸时走这条。 */
          try { ctx.imageSmoothingEnabled = false; } catch (e1) {}
          try { ctx.drawImage(img, box.dx, box.dy, iw, ih); } catch (e2) {}
        } else {
          /* 正常路径：子域按 RANK.friend.ss 超采样开画布，这里高质量缩小回
           * 同一块设备像素矩形。多出来的采样点正好抵消 canvas→canvas 那次过滤，
           * 是好友榜文字 / 头像和另两榜一样清晰的关键。 */
          try { ctx.imageSmoothingEnabled = true; } catch (e3) {}
          try { ctx.imageSmoothingQuality = 'high'; } catch (e4) {}
          try { ctx.drawImage(img, box.dx, box.dy, box.dw, box.dh); } catch (e5) {}
        }
        ctx.restore();
        return;
      }
      if (friendOn()) {
        /* v0.124：真机上一律留白等子域的第一帧 —— 绝不回退到下面「浏览器预览」那套文案。
         * 旧版只在 !state.friendT 时拦一道，friendT 已经置了但子域还没画完（<80ms）
         * 就会掉进兜底分支，主域短暂画出「好友榜要在微信小游戏里看」——
         * 这正是用户说的「切换榜单能短暂看到不属于排行榜的拉取信息」。
         * 加载中的占位文案也一并删掉：列表区只画真实数据，没有数据就是空的。 */
        return;
      }
      if (C.RANK.useMock) {
        /* v0.65：自己不在前 7 也不再「顶掉第 7 行」—— 我的名次由下面的常驻卡显示 */
        for (var i = 0; i < d.top.length; i++) {
          rankRow(d.top[i], ry + i * L.step, i, !!d.top[i].me);
        }
        return;
      }
      text('好友榜要在微信小游戏里看', C.DESIGN.w / 2, ry + 100, 26, COL.text, 'center', '600');
      text('浏览器预览拿不到微信好友关系链', C.DESIGN.w / 2, ry + 144, 19, COL.textSub, 'center');
      text('真机上会自动读取已授权好友的通关星数', C.DESIGN.w / 2, ry + 176, 19, COL.textSub, 'center');
    }

    /* v0.65：倒计时四档文案（规格 §4.1）
     *   ≥1天「距重置 2天 13小时」 / <1天「距重置 13小时 42分」
     *   <1小时「距重置 42分 18秒」 / <1分钟「即将重置」 */
    function rankCountdown(nextAt) {
      if (!nextAt) return '';
      var left = nextAt - Date.now();
      if (left <= 0) return '即将重置';
      var min = Math.floor(left / 60000);
      if (min < 1) return '即将重置';
      var dd = Math.floor(min / 1440), hh = Math.floor((min % 1440) / 60), mm = min % 60;
      if (dd >= 1) return '距重置 ' + dd + '天 ' + hh + '小时';
      if (hh >= 1) return '距重置 ' + hh + '小时 ' + mm + '分';
      var ss = Math.floor(left / 1000) % 60;
      return '距重置 ' + mm + '分 ' + ss + '秒';
    }

    /* v0.65：「我的名次」常驻卡。三页签都画，位置固定在列表下方 ——
     * 旧版只有「我不在前 7」时才补一行，自己在榜内就看不到名次，也没有"离前 7 差多少"。 */
    function renderMyRankCard(d) {
      var M = C.RANK.mine, x0 = M.x, w = M.w, h = M.h, cy = M.y, tab = state.rankTab;
      /* v0.127：卡内几何也走 C.RANK.mine.row（子域那份由 gen_odc_layout 生成）——
       * 好友榜这张卡现在由开放数据域画，两边必须同一组数。 */
      var MR = M.row || {};
      var bg = COL.surfaceHi;
      var ink = inkOnSurface(true, false);
      var sub = inkOnSurface(true, true);
      var valInk = bestInk(bg, COL.card, [COL.accentText, ink]);
      rr(x0, cy - h / 2, w, h, MR.radius || 20);
      ctx.fillStyle = bg; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = hexA(COL.gold || '#FFB93D', MR.borderA == null ? 0.35 : MR.borderA); ctx.stroke();

      /* 名次徽标：>99 收敛成 99+；v0.108 前三名改用与榜单同一枚奖牌图，
       * 不再出现「上面是奖牌、底下自己的卡是数字」的割裂。
       *
       * v0.110：徽标不能按固定高度取宽 —— 三枚奖牌的长宽比差得远
       * （medal1 1.38、medal2 1.33、medal3 0.95），固定高 64 时 1/2 号会算出
       * 88px 宽、右缘压到头像（圆心 x0+100、半径 30 → 左缘 x0+70），
       * 用户 12/5 截图里「排名图标和微信头像叠在一起」就是这条。
       * 现在按**宽度**封顶 64（正好给头像留 6px 空隙）、高度封顶 58，
       * 头像顺带右移到 x0+112，三枚奖牌视觉体量一致且都不碰头像。 */
      var rk = d.rank || 0;
      /* v0.120：好友榜的名次过去靠开放数据域回传（wx.postMessage + 主域 wx.onMessage）。
       * 官方文档写明「开放数据域不能向主域发消息」，那条回执通道从来没通过 ——
       * 所以好友榜的名次是拿不到的，这里改画「我」，不做假名次。
       * v0.127：这条限制的解法不是编一个名次，而是**把这张卡交给子域画** ——
       * 子域手里有整份好友列表，我第几名它知道，前三名就能用对应奖牌。
       * 所以 tab=1 时本函数不再被调用（见 renderRank 的守卫）。 */
      var medal = (rk >= 1 && rk <= 3) ? (env.images && env.images['ic_medal' + rk]) : null;
      var bCx = x0 + (MR.badgeCx == null ? 44 : MR.badgeCx);
      var bCy = cy + (MR.badgeDy == null ? -20 : MR.badgeDy);
      if (medal) {
        var mratio = medal.width / medal.height;
        var maxW = MR.medalMax || 64, maxH = MR.medalH || 58;
        var mw = Math.min(maxH * mratio, maxW), mh = mw / mratio;
        imgHQ();     // v0.135：奖牌缩放贴，高质量采样
        ctx.drawImage(medal, bCx - mw / 2, bCy - mh / 2, mw, mh);
      } else {
        ctx.beginPath(); ctx.arc(bCx, bCy, MR.badgeR || 24, 0, Math.PI * 2);
        ctx.fillStyle = COL.gold; ctx.fill();
        var badge = rk > 99 ? '99+' : (rk ? String(rk) : (tab === 1 ? '我' : '—'));
        text(badge, bCx, bCy + 1, rk > 99 ? 16 : (MR.badgeSize || 22), COL.btnText, 'center', '700');
      }
      /* 头像 + 昵称（v0.110：头像 x0+100 → x0+112，给左边奖牌让出 6px 空隙） */
      drawAvatar(x0 + (MR.avaCx == null ? 112 : MR.avaCx), bCy, MR.avaR || 30,
        d.mine.n, d.mine.a, COL.gold);
      var nX = x0 + (MR.nameX == null ? 156 : MR.nameX);
      textFit(d.mine.n, nX, bCy, MR.nameSize || 24, ink, 'left', '700',
        w - (MR.nameX == null ? 156 : MR.nameX) - (MR.namePadR || 180));
      /* 右侧主值：v0.107 五角星换统一美术图标（和榜单行同一颗）
       * v0.128：本周榜这里的连胜必须读 **v3**（与列表行 rankSubText 同一个字段）。
       * 旧版读 v2 —— 云端回包里 v2 是「本周通关数」，所以行里写着「连胜 7」、
       * 卡上写着「连胜 1」，同一个数被贴了两个标签（用户 12/11 截图第二条）。 */
      var val = tab === 2 ? ('连胜 ' + (d.mine.v3 || 0)) : ((d.mine.v2 || 0) + ' 关');
      var vTxt = d.mine.v + ' · ' + val, vRight = x0 + w - (MR.valRight || 24);
      var starR = MR.starR || 14, vSize = MR.valSize || 22;
      ctx.font = font(vSize, '700');
      var vw = ctx.measureText ? ctx.measureText(vTxt).width : vTxt.length * 13;
      /* v0.119：常驻卡也按星数分档（分档只看星数，不看名次 ——
       * 自己第 2 名是金星、上面第 3 名是铜星时才不会显得矛盾）。
       * v0.120：只有数字分档，星图标恒金星。 */
      var mInk = starTierInk(d.mine.v, tab);
      drawStar(vRight - vw - starR * 2.2 - 6, bCy + 1, starR, true, 1, false,
        starTierKey(d.mine.v, tab), COL.starOn);
      text(vTxt, vRight, bCy + 1, vSize, mInk || valInk, 'right', '700');
      /* 第二行：名次说明 */
      text(rankCardHint(d, tab), x0 + (MR.hintX == null ? 24 : MR.hintX),
        cy + (MR.hintDy == null ? 30 : MR.hintDy), MR.hintSize || 18, sub, 'left');

      /* v0.142：未授权就位显示「用微信头像昵称上榜」入口。
       * 用户 12/17 反馈榜上一片「巧手XXXX + 首字头像」—— 根因是微信 2022 起不让
       * 静默读头像昵称，唯有玩家主动点原生按钮授权。玩家正是在榜上看到自己化名时
       * 最有动机授权，所以把入口放到这张常驻卡的空位（榜单右侧被星数占，这里放不下
       * 大按钮，做成一行带下划线的金色文字 + 热区，点它拉起授权浮层）。 */
      if (tab !== 1 && !state.me.auth && profileCanAuth() && C.PLAYER.rankAuthHint) {
        var ah = C.PLAYER.rankAuthBtn || {}, aw = ah.w || 250, abh = ah.h || 56;
        var ax = x0 + w - (MR.valRight || 24) - aw, ay = cy + (MR.hintDy == null ? 30 : MR.hintDy);
        text(C.PLAYER.rankAuthHint, ax + aw, ay, MR.hintSize || 18, COL.gold, 'right', '700');
        /* 下划线交代「可点」，避免被读成又一句说明 */
        ctx.save();
        ctx.fillStyle = hexA(COL.gold || '#FFB93D', 0.55);
        ctx.fillRect(ax + aw - 190, ay + 13, 190, 1.5);
        ctx.restore();
        addHit(ax + aw - abh, ay - abh / 2, abh + 20, abh, 'rank_auth');
      }
    }
    function rankCardHint(d, tab) {
      var rows = (C.RANK.list && C.RANK.list.rows) || 4;
      if (tab === 1 && !C.RANK.useMock) {
        if (!friendOn()) return '邀请微信好友一起拼 · 真机上才能读关系链';
        /* v0.120：子域回执通道根本不存在，主域拿不到「我第几 / 一共几人 / 为什么读不到」。
         * 与其写「好友排名读取中…」一直转，不如把这一榜的规则说清楚 ——
         * 规则是确定的，名次不是。读不到的原因由子域自己画在榜上（含 ↻ 指引）。
         * v0.127：这句话两端都要用（子域画的那张卡也写它），挪进 config。 */
        return (C.RANK.friend && C.RANK.friend.cardHint) ||
          '好友榜 · 按总星数排 · 通关的好友才会出现';
      }
      if (tab === 2) {
        /* v0.120（用户 12/10 第 3 条）：本周榜到底怎么上榜，过去只写在规格文档里，
         * 界面上一个字都没有 —— 重玩老关看不到变化，很容易以为榜坏了。 */
        if (d.empty) return '本周通关即可上榜 · 按星数累计 · 周一 00:00 重置';
        if (d.inTop && d.rank) return '已在榜上 · 第 ' + d.rank + ' 名 · 周一 00:00 重置';
        if (d.need) return '再得 ' + d.need + ' 星进入前 ' + rows + ' · 周一 00:00 重置';
        return '本周已得 ' + (d.mine.v || 0) + ' 星 · 周一 00:00 重置';
      }
      if (d.empty) return '通关一关即可上榜';
      if (d.inTop) return '已在榜上 · 第 ' + d.rank + ' 名';
      /* v0.119：这里原来写死「前 7」，而一屏只有 4 行 —— 玩家按 7 名去追，永远差 3 名 */
      if (d.need) return '再得 ' + d.need + ' 星进入前 ' + rows;
      return '我的名次 · 第 ' + d.rank + ' 名';
    }

    /* ---------------- v0.119 榜单滚动 ----------------
     * 用户 12/10：「全国榜排名需要做滑动，人多了看不完全」，随后补充「好友榜和本周榜
     * 也需要滑动」。三榜都走这一套状态，区别只在数据源（云榜 vs 开放数据域画布）。
     *
     * 视口取 C.RANK.view（第一行上沿 → 「我的名次」卡上沿再让 6px）。列表按 scroll
     * 平移后**必须裁剪**，否则滚出去的行会画到页签和常驻卡上（它们是后画的，
     * 但行底是圆角矩形 + 阴影描边，压上去一眼就看出是错的）。
     */
    function rankView() {
      var L = C.RANK.list, V = C.RANK.view || {};
      var y0 = (V.top != null) ? V.top : (L.top - L.rowH / 2);
      var y1 = (V.bottom != null) ? V.bottom : (L.top + L.step * (L.rows - 1) + L.rowH / 2);
      return { x: L.x, y: y0, w: L.w, h: Math.max(80, y1 - y0 - (V.pad || 0)) };
    }
    /* n 行内容在视口里要滚多远 */
    function rankMaxScroll(n) {
      var L = C.RANK.list, V = rankView();
      if (!(n > 0)) return 0;
      var content = (n - 1) * L.step + L.rowH;
      return Math.max(0, content - V.h);
    }
    function setRankScroll(v, silent) {
      var m = state.rankScrollMax || 0;
      var nv = Math.max(0, Math.min(m, v));
      if (Math.abs(nv - state.rankScroll) < 0.5) return false;
      state.rankScroll = nv;
      state.dirty = true;                    // 静态浮层跳帧：滑动必须自己置脏
      /* 好友榜的列表在开放数据域那张画布上，只能把位置发过去让它重画那一屏 */
      if (state.rankTab === 1 && !silent && env.friend && env.friend.scroll) {
        try { env.friend.scroll(nv); } catch (e) {}
      }
      return true;
    }
    /* 列表右侧的滚动条：有得滚才画，长度按「视口 / 内容」给，最短 36 免得看不见 */
    function rankLoadingBar(x, tabsY, w) {
      var y = tabsY + 34, h = 4, ph = 0;
      /* 相位取自请求发出时刻，切榜 / 刷新都会重新起跑；没有 setTimeout 的环境
       * （Node 验收）也能跑 —— 只是停在第一相位。 */
      try {
        ph = ((Date.now() - (state.rankWaitFrom || Date.now())) % 1100) / 1100;
      } catch (e) { ph = 0; }
      ctx.save();
      rr(x, y, w, h, h / 2);
      ctx.fillStyle = hexA(COL.text || '#2C3A4B', 0.08);
      ctx.fill();
      ctx.save();
      rr(x, y, w, h, h / 2);
      ctx.clip();
      var bw = Math.max(48, w * 0.30), bx = x + (w + bw) * ph - bw;
      rr(bx, y, bw, h, h / 2);
      ctx.fillStyle = hexA(COL.gold || '#FFB93D', 0.80);
      ctx.fill();
      ctx.restore();
      ctx.restore();
    }

    function rankScrollBar() {
      if (!(state.rankScrollMax > 0)) return;
      var V = rankView(), B = C.RANK.bar || { x: 6, w: 6, pad: 4 };
      var tx = V.x + V.w - B.w - B.x, ty = V.y + B.pad, th = V.h - B.pad * 2;
      var n = state.rankScrollMax + V.h;      // 近似内容总高（max + 视口）
      var bh = Math.max(36, th * (V.h / n));
      var by = ty + (th - bh) * (state.rankScrollMax ? state.rankScroll / state.rankScrollMax : 0);
      ctx.save();
      rr(tx, ty, B.w, th, B.w / 2);
      ctx.fillStyle = hexA(COL.text || '#2C3A4B', 0.10);
      ctx.fill();
      rr(tx, by, B.w, bh, B.w / 2);
      ctx.fillStyle = hexA(COL.text || '#2C3A4B', 0.34);
      ctx.fill();
      ctx.restore();
    }

    function renderRank() {
      var R = C.RANK;
      var W = R.card.w, H = R.card.h, cy = R.card.cy;
      ctx.fillStyle = COL.mask;
      ctx.fillRect(viewX0(), 0, viewW(), DH());
      /* v0.65：**取消入场动画**。旧版卡片从 0 透明度 + 下移 20px 用 180ms 滑入，
       * 而 v0.62 的静态浮层跳帧不给动画置 dirty —— 结果只画了第一帧就冻住，
       * 1 秒后保底重画才「啪」跳到终点，玩家看到的就是"点开卡一下"。
       * 与其给动画补 dirty（每帧重绘一整张榜，正是卡顿的来源），不如直接一帧定版：
       * 排行榜是静态页，没有任何信息要靠滑入表达。 */
      var dy = 0;
      drawCard(C.DESIGN.w / 2, cy + dy, W, H, 34);
      /* v0.76：标题改木牌，压在卡片顶边 */
      titlePlate('排行榜', C.DESIGN.w / 2, cy - H / 2 + dy, 236, 84, 40);

      /* 页签：3×176，gap 10，y=495（v0.65 只改文案与单位，位置不动） */
      var tw = 176, gap = 10, tx0 = C.DESIGN.w / 2 - (tw * 3 + gap * 2) / 2;
      for (var i = 0; i < 3; i++) {
        var tx = tx0 + i * (tw + gap) + tw / 2, ty = R.tabsY + dy;
        var tabOn = state.rankTab === i;
        var tabBg = tabOn ? COL.gold : COL.chipOff;
        rr(tx - tw / 2, ty - 27, tw, 54, 27);
        ctx.fillStyle = tabBg;
        ctx.fill();
        /* v0.49：与排行行同一套配对逻辑 —— 选中浅金底用深棕字，
         * 未选中按 chipOff 的实际明度在 textOnChip / textSub 里取更清楚的一支。 */
        var tabInk = tabOn
          ? bestInk(tabBg, COL.card, [COL.btnText, '#2A1D00', COL.inkOnLight || '#202A36'])
          : bestInk(tabBg, COL.card, [COL.textOnChip, COL.textSub, COL.inkOnLight || '#202A36']);
        text(R.tabs[i], tx, ty + 1, 24, tabInk, 'center', '700');
        addHit(tx, ty, tw + 12, 80, 'rank_t' + i);
      }
      /* v0.135：刷新中的细进度条 —— 只有一条会动的 4px 条，没有一个字。
       * 用户 12/11 要求删掉加载占位文案，12/13 又要求「加载过程中保持列表可见」，
       * 两者并不冲突：列表照常摆缓存，进度只用在页签下面交代「正在换新数据」。
       * 好友榜那条由子域自己画（主域拿不到它的加载状态）。 */
      if (state.rankLoading && state.rankTab !== 1) rankLoadingBar(tx0, R.tabsY + dy, tw * 3 + gap * 2);

      /* v0.89：页签下面那条胶囊信息（「全服累计 · 星星越多排名越高 · 永不重置」）
       * 整条删掉 —— 属于解释性小字，用户要求清掉。列表跟着上移，不留一大块空。 */
      var L = R.list;
      var d = rankData();
      /* v0.119：可滚距离按「当前实际条数」每帧校正。云榜条数 = 返回的列表长度；
       * 好友榜条数只有子域知道（回执里的 total），子域没回时按 0 处理（不显示滚动条）。
       * 放在这里而不是回调里，是因为云榜的条数会随刷新变（别人刚上榜）。 */
      /* v0.120：好友榜的可滚距离归子域管（主域拿不到行数），这里恒为 0，
       * 主域的滚动条与发丝线也就不用画了 —— 子域里有它自己的一条。 */
      var rn = (state.rankTab === 1) ? 0 : d.top.length;
      state.rankScrollMax = rankMaxScroll(rn);
      if (state.rankScroll > state.rankScrollMax) setRankScroll(state.rankScrollMax, true);
      var ry = L.top + dy - 42, step = L.step;   // v0.89：信息条删了，列表上移补位
      /* v0.119：视口几何只算一次，云榜（自己画行）和好友榜（贴子域画布）共用 */
      var V0 = rankView();
      if (state.rankTab === 1) {
        renderFriendRank(d, ry);
      } else if (state.rankLoading && !d.top.length) {
        /* v0.124：加载中**什么都不画**（用户要求删掉「预测试页面」）。
         * 这一支必须留着占位 —— 删掉的话加载中会落到下面的 d.empty 分支，
         * 一闪「还没有人上榜」，比原来的加载文案更误导。
         * 切榜时列表已被清空（见 selectRankTab），所以这里是干净的空白，
         * 不会残留上一个榜的行、也不会出现任何系统提示语。 */
      } else if (state.rankErr && !d.top.length) {
        /* 错误优先于「未开启云同步」—— 能报出具体原因的，就不该用一句笼统的降级文案盖过去 */
        text('榜单加载失败', C.DESIGN.w / 2, ry + 96, 26, COL.text, 'center', '600');
        text(state.rankErr, C.DESIGN.w / 2, ry + 140, 19, COL.textSub, 'center');
        var bR = { id: 'rank_retry', x: C.DESIGN.w / 2, y: ry + 224, w: 260, h: 76,
          label: '重新加载', variant: 'primary', size: 26 };
        addHit(bR.x, bR.y, bR.w, bR.h, 'rank_retry');
        drawButton(bR);
      } else if (!cloudOn() && !C.RANK.useMock && !state.rankList) {
        text('未开启云同步', C.DESIGN.w / 2, ry + 96, 26, COL.text, 'center', '600');
        text('当前进度只保存在这台手机上', C.DESIGN.w / 2, ry + 148, 19, COL.textSub, 'center');
      } else if (d.empty && state.rankNote) {
        /* v0.122：云函数自己报了查询失败（索引/字段/权限）。以前这种和「没人上榜」
         * 长得一模一样 —— 本周榜空了三版都说不清是哪一种。现在直接把原因摆出来。 */
        text('本周榜查询失败', C.DESIGN.w / 2, ry + 96, 26, COL.text, 'center', '600');
        text(state.rankNote, C.DESIGN.w / 2, ry + 140, 18, COL.textSub, 'center');
      } else if (d.empty && state.rankTab === 2) {
        /* v0.122：本周榜空榜要把「你本周多少星」写出来 ——
         * 玩家凭这个就能分清「我还没打出星」和「打出了但没进榜」。
         * v0.123：本地和云端两个数都写。这一行是整个「本周榜空了四版」里
         * 唯一能一眼定位问题的信息：
         *   本地 N / 云端 0  → 上行走丢了，正在补推（或云函数没重传）
         *   本地 N / 云端 N  → 数据在云端，是查询/排序那一段的问题
         *   本地 0           → 本周确实没通关，拼一关就上榜 */
        var wk = weekStats(), wkSrv = state.rankMeta.weekStars || 0;
        text('本周还没有人上榜', C.DESIGN.w / 2, ry + 96, 26, COL.text, 'center', '600');
        text('你本周 ' + wk.stars + ' 星 · 拼完一关就会上榜',
          C.DESIGN.w / 2, ry + 140, 19, COL.textSub, 'center');
        text(wk.stars > 0 && !wkSrv
          ? '云端还没收到（本地 ' + wk.stars + ' / 云端 0）· 正在补推一次'
          : '每周一 00:00 清零重排',
          C.DESIGN.w / 2, ry + 172, 18, COL.textSub, 'center');
      } else if (d.empty) {
        text('还没有人上榜', C.DESIGN.w / 2, ry + 96, 26, COL.text, 'center', '600');
        text('拼完一关就会出现在这里', C.DESIGN.w / 2, ry + 140, 19, COL.textSub, 'center');
      } else {
        /* v0.119：整份列表按 scroll 平移，视口外的一律裁掉。
         * 自己进榜就高亮（旧版只高亮榜尾那条，自己排第 4 会被当成路人）。
         * v0.130：**只画落进视口的那几行**。topN 20 → 100 之后，无脑整份画
         * 等于每帧 100 行文本 + 100 张头像/奖牌，打开排行榜会明显迟滞；
         * 裁掉视口外的行，绘制量恒等于「一屏 4~5 行」，与列表长度无关。
         * 行 j 的中心 = ry + j*step - scroll，行高 rowH：
         *   可见 ⇔ 行下沿 > 视口顶 且 行上沿 < 视口底
         * 边界各让 rowH/2，滚到一半时上下那两行半截也照常画（它们确实露出来了）。 */
        ctx.save();
        ctx.beginPath();
        ctx.rect(V0.x, V0.y, V0.w, V0.h);
        ctx.clip();
        var j0 = Math.floor((state.rankScroll + (V0.y - ry) - L.rowH / 2) / step) + 1;
        if (!(j0 > 0)) j0 = 0;
        var j1 = Math.ceil((state.rankScroll + (V0.y + V0.h - ry) + L.rowH / 2) / step) - 1;
        if (j1 > d.top.length - 1) j1 = d.top.length - 1;
        for (var j = j0; j <= j1; j++) {
          rankRow(d.top[j], ry + j * step - state.rankScroll, j, !!d.top[j].me);
        }
        ctx.restore();
      }
      /* v0.119：滑到一半时，视口顶/底那一行是被**硬裁**的 —— 没有边界线会看成
       * 「行被页签 / 常驻卡咬掉一块」。上下各补一条发丝线交代「这里还能滚」。
       * 只在该方向确实还有内容时才画（滚到顶/底就不画，否则像一道多余的框）。 */
      if (state.rankScroll > 0) {
        ctx.save();
        ctx.fillStyle = hexA(COL.text || '#4A3220', 0.30);
        ctx.fillRect(V0.x, V0.y, V0.w, 1.5);
        ctx.restore();
      }
      if (state.rankScroll < state.rankScrollMax) {
        ctx.save();
        ctx.fillStyle = hexA(COL.text || '#4A3220', 0.30);
        ctx.fillRect(V0.x, V0.y + V0.h - 1.5, V0.w, 1.5);
        ctx.restore();
      }
      /* 滚动条画在裁剪之外（它在视口右缘内侧，压着行边也不算越界） */
      if (state.rankTab !== 1) rankScrollBar();

      /* 常驻「我的名次」卡。
       * v0.127：好友榜那张由开放数据域一起画（子域知道我的真实名次，前三名能用
       * 对应奖牌；主域拿不到名次，画不出奖牌）。条件写成「真的让子域画了」才跳过 ——
       * 隐私授权没过、frienT 还没置的时候仍然由主域画，避免整块空着。 */
      if (!(state.rankTab === 1 && friendOn() && state.friendT && friendCardH() > 0)) {
        renderMyRankCard(d);
      }

      /* v0.89：底部那行数据来源说明属于解释性小字，用户要求全站清掉。
       * 顶部信息条已经带了「本周一重置」这类真正有用的信息，这里删掉不损失什么。 */

      /* v0.107：关闭按钮统一成和其他浮层（在线奖励 / 邀请 / 复活…）同一枚
       * sheetClose —— 红盘白叉。旧版排行榜是一枚白圆 + 墨色叉，既和别处不一致，
       * 又挂在卡片外正好压住结算页的「已通关」按钮（用户圈出来的重叠）。
       * 现在 y 挪进卡片底边内侧（1260 < 卡片底 1312），一处绘制、一个热区。 */
      sheetClose(C.RANK.close.y, 'close_rank');
      ctx.restore();
    }

    /* 打开排行榜：记住来源，关闭时原路返回 */
    function openRank(from) {
      state.rankBack = from || null;
      state.overlay = 'rank';
      state.rankT = 0;
      state.rankScroll = 0;         // v0.119：重开一份榜从顶上开始
      state.rankScrollMax = 0;
      /* v0.119：好友榜读的是「微信托管数据」，只有写过的账号才会出现在别人的好友榜里。
       * 原来只在通关和云同步合并后写，玩了很久没通关 / 刚装就来看榜的账号可能是空的。
       * 打开榜单顺手写一次（1.2s 合并 + 值没变就不重发，几乎零成本）。 */
      publishFriend();
      state.rankTickAt = Date.now();
      state.rankPaintSig = '';
      /* v0.18：每次打开都刷新当前页签。有缓存就先显缓存，
       * 不再像旧版那样「有 rankList 就不拉了」——那样榜单永远是上次的。
       * v0.123：显式 force —— 用户 12/10 第四次：「每次点击排行榜都要刷最新数据」。
       * force 会作废当前页签那桶缓存并跳过 600ms 合流，保证这一次点开一定是一次新请求。 */
      selectRankTab(state.rankTab, true);
    }

    /* ---------------- v0.8 分享成品图案 ----------------
     * v0.118：文案与落地一起改（用户 12/10 分享链路改造第 2 条）。
     *   文案：旧版「我在方寸巧拼拼出了「X」，来挑战一下？」—— 好友读完不知道
     *   点进去会看到什么，落地又是主页，得自己在 36/103 关里翻回这一关。
     *   现在标题直接说「点开就拼」，同时把 lv / s 带进 query，
     *   平台层解析后由 openSharedLevel() 直接开这一关（见「分享卡直达关卡」段）。
     *   `s` 带数据集：四巧板 36 关、七巧板 103 关，同一个 lv 在两边是不同的题。 */
    function sharePattern() {
      var lv = LEVELS[state.levelIdx];
      var name = lv.name || ('第 ' + (state.levelIdx + 1) + ' 关');
      var stars = state.result ? state.result.stars : 0;
      var starTxt = stars ? ' ' + new Array(stars + 1).join('★') : '';
      var title = '「' + name + '」' + starTxt + (starTxt ? '，' : '') + '点开就拼';
      if (env.share) {
        try {
          env.share({
            title: title, text: title, capture: true,
            /* v0.140：平台层据此走设计作品卡（中间图案换成当前关），
             * 不再用 v0.105 那张程序化卡，也不是整屏截图。 */
            kind: 'work',
            shareBg: env.images && env.images.share_work,
            shareLayout: C.SHARE_IMG && C.SHARE_IMG.workLayout,
            /* v0.141：底部那行「一关四十秒」换成这一局的真实用时与星数。 */
            shareStats: {
              time: Math.max(0, Math.round((state.result && state.result.time) || 0)),
              stars: Math.max(0, stars | 0)
            },
            query: 'lv=' + (state.levelIdx + 1) + '&s=' + state.setKey
          });
        } catch (err) { /* 静默 */ }
      }
    }

    /* ==================== v0.140 分享图案：任意画布 / 任意画框 ====================
     * v0.105 的版本把「取哪几块」和「画在哪」写死在 paintShareCard 里，
     * v0.140 作品卡要拿用户给的底图、只换中间那块图案，所以把两步拆开：
     *   ① sharePuzzlePolys() 取玩家盘面上的真实块（不足三块才退回标准解）；
     *   ② drawSharePuzzleAt() 把这一组多边形等比塞进任意 cx/cy/w/h 的画框。
     * 老作品卡仍用同一组函数，参数与旧版逐像素一致（verify_v105 守着）。 */
    function sharePuzzlePolys() {
      var lv = LEVELS[state.levelIdx] || { solution: [] };
      var polys = [], i, p;
      var src = boardPieces();
      for (i = 0; i < src.length; i++) {
        p = src[i];
        if (!DS.pieces[p.id]) continue;
        polys.push({ id: p.id, pts: piecePoly(p) });
      }
      if (polys.length < 3) {                     // 异常态兜底：用标准解
        polys = [];
        for (i = 0; i < (lv.solution || []).length; i++) {
          var st = lv.solution[i];
          if (!DS.pieces[st.id]) continue;
          polys.push({ id: st.id, pts: G.toWorld(LOCAL[st.id], st) });
        }
      }
      return polys;
    }

    function drawSharePuzzleAt(g, cx, cy, availW, availH, lineW) {
      var polys = sharePuzzlePolys(), i, j;
      if (!polys.length || !g) return false;
      var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (i = 0; i < polys.length; i++) {
        for (j = 0; j < polys[i].pts.length; j++) {
          var v = polys[i].pts[j];
          if (v[0] < x0) x0 = v[0];
          if (v[0] > x1) x1 = v[0];
          if (v[1] < y0) y0 = v[1];
          if (v[1] > y1) y1 = v[1];
        }
      }
      var spanW = Math.max(1, x1 - x0), spanH = Math.max(1, y1 - y0);
      var sc = Math.min(Math.max(1, availW) / spanW, Math.max(1, availH) / spanH);
      var ox = cx - ((x0 + x1) / 2) * sc;
      var oy = cy - ((y0 + y1) / 2) * sc;
      for (i = 0; i < polys.length; i++) {
        var q = polys[i], col = DS.pieces[q.id].color || '#C9A227';
        g.beginPath();
        for (j = 0; j < q.pts.length; j++) {
          var px = ox + q.pts[j][0] * sc, py = oy + q.pts[j][1] * sc;
          if (j === 0) g.moveTo(px, py); else g.lineTo(px, py);
        }
        g.closePath();
        g.fillStyle = col;
        g.fill();
        /* 同色再描一道：题库各块之间留着 1~2 单位的判定缝，缩到卡片里
         * 就是一条条白线（读成"没拼严"）。同色描边把缝吃掉，
         * 块与块的界线交给色差 —— 和题目卡、结算缩略图是同一套做法。 */
        g.lineWidth = Math.max(0.5, lineW || 2);
        g.strokeStyle = col;
        g.stroke();
      }
      return true;
    }

    /* 平台层画作品卡底图时用：只负责图案，不碰底图与文案。 */
    function paintSharePuzzle(g, cx, cy, availW, availH, lineW) {
      return drawSharePuzzleAt(g, cx, cy, availW, availH, lineW);
    }

    /* v0.141：底图那行「一 关 四 十 秒」换成这一局的真实数据。
     * 用户要求：用时 XXX / 获得五角星数量；下一行「103 关，关关不同」保留原图。
     * 这里只画第一行：先用白色吃掉旧字（底图卡纸本身是白的），再写新文案。
     * 字号/颜色走 C.SHARE_IMG.workLayout.footer，避免两端各写一套。 */
    function paintShareFooter(g, footer, stats, k) {
      if (!g || !footer || !footer.clear || !footer.line1) return false;
      k = k || 1;
      try {
        g.fillStyle = '#FFFFFF';
        g.fillRect(footer.clear.x * k, footer.clear.y * k,
          footer.clear.w * k, footer.clear.h * k);
        var sec = Math.max(0, Math.round((stats && stats.time) || 0));
        var stars = Math.max(0, (stats && stats.stars) | 0);
        var text = '用时 ' + sec + ' 秒  ·  获得 ' + stars + ' 星';
        var line = footer.line1;
        g.fillStyle = line.color || '#A6764A';
        g.font = 'bold ' + Math.round((line.size || 17) * k) + 'px sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(text, (line.cx || 250) * k, (line.y || 313) * k);
        return true;
      } catch (e) { return false; }
    }

    /* ==================== v0.105 分享图：单独画一张「作品卡」 ====================
     * 用户 12/4：「分享拼好了图案给好友，看到的图片上没有把想展示的展示在中间」。
     *
     * 根因不是排版歪了 —— 旧实现里 capture:true 是把**整个上屏画布**（结算页）截下来
     * 当分享图：顶上是 HUD、中间一大块是「拼好了！」面板盖着棋盘，玩家真正想秀的那副
     * 图案被压在卡片下沿、还只露出一半。分享图的主角应该是"我拼出来的东西"，
     * 不是"我的界面"。
     *
     * 所以给分享单独画一张 5:4 的卡（微信好友卡片的推荐比例，500×400 出图）：
     *   米色纸底 + 一圈内描金边
     *   → 白色圆角卡纸托着**居中、放大**的图案（占卡片 8 成高度）
     *   → 关卡名 + 星星
     *   → 一行「点开就拼这一关」（v0.118：配合 query 直达，给好友明确预期）
     * 图案取盘面上玩家**真正摆出来的**那七块（boardPieces）；不足三块（异常态）
     * 才退回标准解 —— 是"我拼的"，不是"题库里的"。
     *
     * 参数 g 是任意 2D 上下文（小程序传的是 wx.createCanvas() 的离屏画布），
     * W/H 是它的像素尺寸：内部只按比例算，1 倍 / 2 倍图都是同一版式。
     * 刻意不碰模块里的全局 ctx，也不读 state.design 缩放 —— 离屏画布没有那套变换。 */
    function paintShareCard(g, W, H) {
      W = Math.max(200, Math.round(W || 500));
      H = Math.max(160, Math.round(H || 400));
      var lv = LEVELS[state.levelIdx] || { solution: [] };
      var stars = (state.result && state.result.stars) || 0;
      var name = lv.name || ('第 ' + (state.levelIdx + 1) + ' 关');
      var k = W / 500;                     // 版式按 500 宽设计，其余尺寸都乘它

      /* 圆角矩形：不许借全局的 rr()，那是画在上屏 ctx 上的 */
      function box(x, y, w, h, r) {
        r = Math.min(r, w / 2, h / 2);
        g.beginPath();
        g.moveTo(x + r, y);
        g.lineTo(x + w - r, y); g.arcTo(x + w, y, x + w, y + r, r);
        g.lineTo(x + w, y + h - r); g.arcTo(x + w, y + h, x + w - r, y + h, r);
        g.lineTo(x + r, y + h); g.arcTo(x, y + h, x, y + h - r, r);
        g.lineTo(x, y + r); g.arcTo(x, y, x + r, y, r);
        g.closePath();
      }
      function txt(str, x, y, size, color, align, weight) {
        g.font = font(Math.round(size * k), weight || '400');
        g.fillStyle = color;
        g.textAlign = align || 'center';
        g.textBaseline = 'middle';
        g.fillText(str, x * k, y * k);
      }
      /* v0.118：带字距的一行（底部 CTA 设计稿是疏排）。
       * 小游戏基础库没有 ctx.letterSpacing，所以逐字量宽再排 —— 只对一行 7 个字用，
       * 不影响别处。track 按 500 宽设计单位给。 */
      function txtTrack(str, cx, y, size, color, track, weight) {
        g.font = font(Math.round(size * k), weight || '400');
        var tr = track * k, wsum = 0, i, ws = [];
        for (i = 0; i < str.length; i++) { ws.push(g.measureText(str.charAt(i)).width); wsum += ws[i]; }
        wsum += tr * (str.length - 1);
        var x = cx * k - wsum / 2;
        g.fillStyle = color;
        g.textAlign = 'left';
        g.textBaseline = 'middle';
        for (i = 0; i < str.length; i++) { g.fillText(str.charAt(i), x, y * k); x += ws[i] + tr; }
      }


      /* ---------- 纸底 ---------- */
      var bg = g.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#FFF9ED');
      bg.addColorStop(1, '#F5E1C0');
      g.fillStyle = bg;
      g.fillRect(0, 0, W, H);
      g.lineWidth = 2 * k;
      g.strokeStyle = 'rgba(198,150,86,0.38)';
      box(10 * k, 10 * k, 480 * k, 380 * k, 16 * k); g.stroke();

      /* ---------- 顶部：品名 + 第几关 ---------- */
      /* 字号都取现有档位（24 / 17 / 30 / 19），不新造一次性字号 —— verify_v089 会拦 15/21/23/25 */
      txt('方寸巧拼', 44, 45, 24, '#8A5A2B', 'left', '700');
      /* v0.118：这里原来写死「七巧板」，四巧板 36 关分享出去也印「第 12 关 · 七巧板」。
       * DS.name 就是数据集里的「四巧板 / 七巧板」，直接取，两套题各自正确。
       * 「四巧板 · 第 36 关」@17 号字实测 129px，左边界 327 —— 与品名（结束在 140）不撞。 */
      txt((DS.name || '七巧板') + ' · 第 ' + (state.levelIdx + 1) + ' 关', 456, 45, 17,
        'rgba(138,90,43,0.68)', 'right');


      /* ---------- 白色卡纸（图案的舞台）---------- */
      g.save();
      g.shadowColor = 'rgba(150,110,60,0.22)';
      g.shadowBlur = 18 * k;
      g.shadowOffsetY = 5 * k;
      g.fillStyle = 'rgba(255,255,255,0.96)';
      box(40 * k, 72 * k, 420 * k, 218 * k, 22 * k); g.fill();
      g.restore();
      g.lineWidth = 1.6 * k;
      g.strokeStyle = 'rgba(214,178,124,0.55)';
      box(40 * k, 72 * k, 420 * k, 218 * k, 22 * k); g.stroke();

      /* ---------- 图案：玩家盘面上的七块，按包围盒等比塞进卡纸 ---------- */
      /* v0.140：抽成公共绘制，作品卡底图也用它换中间图案；参数口径与旧版逐像素一致。 */
      drawSharePuzzleAt(g, 250 * k, 181 * k, (420 - 24) * k, (218 - 24) * k, 2.4 * k);

      /* ---------- 关卡名 + 星星 ---------- */
      var size = 30, starTxt = stars ? (new Array(stars + 1).join('★')) : '';
      g.font = font(Math.round(size * k), '700');
      var nameW = g.measureText ? g.measureText(name).width : 60 * k;
      g.font = font(Math.round((size - 4) * k), '400');
      var starW = starTxt ? (g.measureText ? g.measureText(starTxt).width : 40 * k) : 0;
      var gap = starTxt ? 10 * k : 0;
      var totalW = nameW + gap + starW;
      var nx = 250 * k - totalW / 2;
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.font = font(Math.round(size * k), '700');
      g.fillStyle = '#6B4423';
      g.fillText(name, nx, 322 * k);
      if (starTxt) {
        g.font = font(Math.round((size - 4) * k), '400');
        g.fillStyle = '#F0A22E';
        g.fillText(starTxt, nx + nameW + gap, 322 * k + 1 * k);
      }

      /* ---------- 底部一行 ----------
       * v0.118：文案从「来挑战一下」改成「点开就拼这一关」—— 配合 query 直达，
       * 给好友一个明确预期（点开落到这一关，不是主页）。疏排按设计稿，字距 6。
       * 句子里没有一个字涉及领取/奖励，过审口径不变。 */
      txtTrack('点开就拼这一关', 250, 367, 19, 'rgba(138,90,43,0.80)', 6, '500');
      return true;
    }


    /* v0.90 设置页改版（用户三条要求一次落地）：
     *   ① 关闭按钮换成和其他弹窗一致的红色圆叉（sheetClose），不再是底部金色大按钮；
     *   ② 去掉「云端存档：已同步」那行小字 —— 解释性文案统一清掉；
     *   ③ 授权与改昵称都不在这里做了：微信授权改到「进主页就弹」（见 renderAuth），
     *      改昵称功能按用户要求删除。设置页只剩「我是谁 + 两个开关」。
     * 卡片高度随内容收缩（812 → 600），不再留一大截空白。 */
    function renderSettings() {
      var P = C.PLAYER;
      /* 授权浮层的原生按钮绝不能留在设置页上（两个浮层都在画布之上，原生层不会被遮罩盖住） */
      hideProfileButton();
      /* v0.117：多了一行「震动」，卡片随之高 100（600 → 700）。
       * 三行间距仍是 110，第三行底边 204+44=248 距底部圆叉 296-44=252，不打架。 */
      var CH = 700, cxs = C.DESIGN.w / 2;
      var cy = sheetBg(588, CH);
      /* v0.76：标题是压住卡顶边的木牌 */
      titlePlate('设置', cxs, cy - CH / 2, 214, 84, 40);

      /* ---- 玩家资料卡：头像 + 昵称（只读，没有改名入口） ---- */
      var cw = P.card.w, ch = 160, ccy = cy - 166;
      rr(cxs - cw / 2, ccy - ch / 2, cw, ch, 24);
      /* v0.47：底走 COL.surface —— 深色皮肤下才有正确的对比度 */
      ctx.fillStyle = COL.surface; ctx.fill();
      var ax = cxs - cw / 2 + 34 + P.card.avatarR;
      drawAvatar(ax, ccy, P.card.avatarR, meNick(), meAvatarUrl(), COL.gold);
      var nx = ax + P.card.avatarR + P.card.gap;
      /* v0.49：资料卡与排行榜同属「内容面」，字色必须跟着面走 */
      textFit(meNick(), nx, ccy + 1, 32, inkOnSurface(false, false), 'left', '700',
        cxs + cw / 2 - 24 - nx);

      /* v0.26：设置页不提供「重置进度」（不可逆操作，误触一次等于从头再来） */
      /* v0.117：第三行「震动」（用户 12/10 第 2 条）。放在音效/音乐之后 ——
       * 前两个已经在这个位置三年，玩家闭着眼睛都点得准，不挪。 */
      var rows = [
        { label: '音效', id: 'toggle_sfx', on: state.settingsFx },
        { label: '音乐', id: 'toggle_bgm', on: state.settingsBgm },
        { label: '震动', id: 'toggle_haptics', on: state.settingsHaptics }
      ];
      for (var i = 0; i < rows.length; i++) {
        var y = cy - 16 + i * 110;
        text(rows[i].label, 190, y, 32, COL.text, 'left');
        // 开关
        var sw = 108, sh = 56, sx = 480;
        rr(sx, y - sh / 2, sw, sh, sh / 2);
        ctx.fillStyle = rows[i].on ? COL.progressA : COL.lineDeep;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(rows[i].on ? sx + sw - sh / 2 : sx + sh / 2, y, sh / 2 - 5, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF'; ctx.fill();
        addHit(sx + sw / 2, y, sw + 40, 88, rows[i].id);
      }
      /* 底部红色圆叉：与排行榜 / 皮肤 / 邀请等所有弹窗同一套关闭件 */
      sheetClose(cy + CH / 2 - 56, 'close_settings');
    }

    /* ==================== v0.90 进主页的微信授权 ====================
     * 用户要求「获取微信用户登录授权改为进入游戏主页就调用，不要在设置里授权」。
     *
     * 平台限制（写下来免得以后有人以为可以更「自动」）：小游戏从 2022-10-25 起
     * 拿不到静默资料，唯一入口是 wx.createUserInfoButton —— 必须玩家亲手点那枚
     * 原生按钮才会弹授权，画布手势、启动代码都不算。所以这里的做法是：
     * 进主页 → 弹一张极简卡片，把原生授权按钮摆在卡片中间当作主操作。
     * 玩家点了就拿到昵称头像，点「以后再说」则过一段时间才会再问一次
     * （authSkipAt 存进存档，避免每次启动都堵在脸上）。
     *
     * v0.142：冷却从写死的 7 天改成配置值（默认 4 小时）。旧版 7 天太长 ——
     * 玩家随手点一次「以后再说」，接下来一整周都顶着「巧手XXXX + 首字头像」
     * 出现在全服榜 / 本周榜上，这正是用户 12/17 说的「很多系统默认头像昵称」。
     * 另外榜单「我的名次」卡上新增就地授权入口（force 参数绕过本次启动限次）。 */
    var AUTH_RETRY_MS = (C.PLAYER && C.PLAYER.authRetryMs) || 4 * 3600 * 1000;

    function wantAuthPrompt(force) {
      if (!profileCanAuth() || state.me.auth) return false;
      if (state.authShown && !force) return false;     // 本次启动只问一次（榜单就地入口可绕过）
      var skipAt = state.save.authSkipAt || 0;
      return !(skipAt && (Date.now() - skipAt) < AUTH_RETRY_MS);
    }
    function askAuthOnHome() {
      if (!wantAuthPrompt()) return;
      state.authShown = true;
      state.overlay = 'auth';
    }
    function closeAuthPrompt(skipDays) {
      if (skipDays) { state.save.authSkipAt = Date.now(); persist(); }
      if (state.overlay === 'auth') {
        state.overlay = state.authBackToRank ? 'rank' : null;
        state.authBackToRank = false;
      }
      hideProfileButton();
    }

    function renderAuth() {
      var cxs = C.DESIGN.w / 2, CH = 500, cy = sheetBg(600, CH);
      titlePlate('微信登录', cxs, cy - CH / 2, 220, 84, 40);
      drawAvatar(cxs, cy - 142, 54, meNick(), meAvatarUrl(), COL.gold);
      textFit(meNick(), cxs, cy - 54, 30, COL.text, 'center', '700', 420);
      text('用微信头像昵称，和朋友一起上榜', cxs, cy - 14, 22, COL.textSub, 'center');

      /* 主操作：画布按钮只是「底」，真正接收点击的是盖在上面的原生按钮 */
      var P0 = C.PLAYER, bx = cxs, by = cy + 60;
      var bw = P0.authBtn.w || 420, bh = P0.authBtn.h || 96;
      drawButton({ id: 'auth_ok', x: bx, y: by, w: bw, h: bh,
        label: C.PLAYER.authLabel, variant: 'secondary', size: 26 });
      addHit(bx, by, bw, bh, 'auth_ok');
      state.authBtnRect = { x: bx, y: by, w: bw, h: bh };
      syncProfileButton();

      /* 放弃入口做成一行文字：两个一模一样的胶囊按钮会让「以后再说」看起来
       * 和主操作同等重要，反而把玩家劝退。 */
      text('以后再说', cxs, cy + 158, 26, COL.textSub, 'center', '600');
      addHit(cxs, cy + 158, 220, 72, 'auth_skip');
    }

    /* ==================== v0.5 弹窗 ==================== */
    /* 弹窗外壳：遮罩 + 白卡 + 返回卡片中心 y */
    function sheetBg(w, h) {
      ctx.fillStyle = COL.mask;
      ctx.fillRect(viewX0(), 0, viewW(), DH());
      var cy = DH() / 2;
      drawCard(C.DESIGN.w / 2, cy, w, h, 32);
      return cy;
    }
    /* v0.76 木牌标题：不再是白胶囊，改成压住卡片顶边的木牌（见 woodPlaque） */
    function titlePlate(txt, cx, cy, w, h, size) {
      ctx.save();
      ctx.font = font(size || 40, '700', true);
      var need = (ctx.measureText ? meas(txt) : 0) + 96;
      ctx.restore();
      woodPlaque(cx, cy, Math.max(w || 0, need), h || 84);
      textOutlined(txt, cx, cy + 1, size || 40, COL.cream, 'rgba(58,34,14,0.55)', 5, 'center', '700');
    }
    function sheetTitle(txt, cy, cardH) {
      titlePlate(txt, C.DESIGN.w / 2, cy - cardH / 2, 220, 88, 40);
    }
    /* 圆形关闭按钮（卡片底部）：奶油外圈 + 红盘 + 白叉，压在木牌同一套语言里 */
    function sheetClose(vy, id) {
      var cx = C.DESIGN.w / 2;
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, vy, 40, 0, Math.PI * 2);
      ctx.fillStyle = COL.rim; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(201,168,118,0.75)'; ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, vy, 33, 0, Math.PI * 2);
      ctx.fillStyle = grad('close|' + Math.round(vy), function () {
        var g = ctx.createLinearGradient(0, vy - 33, 0, vy + 33);
        g.addColorStop(0, '#E4705A'); g.addColorStop(1, '#C3402B');
        return g;
      });
      ctx.fill();
      ctx.lineWidth = 2.5; ctx.strokeStyle = '#8C2A1B'; ctx.stroke();
      ctx.restore();
      drawIcon('close', cx, vy, '#FFF6E4', 1.15);
      addHit(cx, vy, 100, 100, id || 'close_sheet');
    }
    /* 模拟广告进度层（挡住弹窗按钮，结束后自动发奖） */
    function adLayer() {
      if (!state.adSim) return;
      var p = Math.min(1, state.adSim.t / C.ECON.adSimMs);
      ctx.fillStyle = 'rgba(20,24,36,0.55)';
      ctx.fillRect(viewX0(), 0, viewW(), DH());
      var cy = DH() / 2;
      drawCard(C.DESIGN.w / 2, cy, 460, 240, 26);
      text('广告播放中…', C.DESIGN.w / 2, cy - 46, 32, COL.text, 'center', '600');
      ctx.save();
      rr(C.DESIGN.w / 2 - 170, cy + 10, 340, 20, 10);
      ctx.fillStyle = COL.track; ctx.fill();
      rr(C.DESIGN.w / 2 - 170, cy + 10, 340 * p, 20, 10);
      ctx.fillStyle = COL.gold; ctx.fill();
      ctx.restore();
      text(Math.round(p * 100) + '%', C.DESIGN.w / 2, cy + 70, 26, COL.textSub, 'center');
      hits = [];   // 广告期间吞掉所有点击
    }

    /* v0.10 提示面板 —— v0.16 改版：每关不再送免费档，所以任何一档点开都是这里。
     * 三选一的付费方式按「对玩家最划算」从上到下排：
     *   ① 用查找道具（在线奖励 / 邀请有礼得的，囤着不花巧币）
     *   ② 花巧币直接买一次（不必先囤道具）
     *   ③ 看视频（最后的兜底）
     * 绝不静默自动播广告，也不把"广告"和"提示"两个概念混在一个按钮里。 */
    /* v0.20 提示面板：单档，只讲一件事「下一步是哪块、放到哪」。
     * 旧版这里是 3 个档位圆点 + 档名 + 档描述 + 底部两行小字（来源/余量/星级封顶），
     * 玩家反馈那两行字既占位置又要读半天，已按 v0.20 需求删除。 */
    /* v0.22 提示面板：只在「没有查找道具」时才出现。
     * 有道具时点工具栏是**直接使用**（core 的 'hint' 路由），不进这里；
     * 所以这一页的常态是两行按钮：花巧币买一次 / 看视频免费一次。
     * 道具按钮保留但只作为兜底（若被别处以编程方式打开且身上有道具）。 */
    /* ================= v0.66 题目放大浮层 =================
     * qhint.id 有值 = 花了查找道具，高亮「这块板盖图案的哪一块」；
     * 为 null = 只是点题目卡放大看一眼（不消耗道具）。
     * v0.70：两种情形都画 qpins 里已确认的位置，大图不再丢掉提示。
     * 为什么提示要作用在题目上：白纸模式下画布上没有任何参照物，
     * 「指个画布位置」对玩家毫无意义，只有「这块属于图案的哪一片」才有信息量。 */
    function renderQHint() {
      var lv = LEVELS[state.levelIdx];
      var q = state.qhint || {};
      var fres = state.fres;
      var CW = 600, CH = 880;
      /* v0.145：旧值 316 是按 1624 高写死的，细长屏一变高卡片就偏上。
       * 现在和其他弹层一样按当前 DH() 居中，窄屏/桌面都不再顶偏。 */
      var cx = (C.DESIGN.w - CW) / 2, cy = Math.max(0, DH() / 2 - CH / 2);

      ctx.save();
      ctx.fillStyle = 'rgba(44,32,22,0.66)';
      ctx.fillRect(viewX0(), 0, viewW(), DH());
      ctx.restore();

      ctx.save();
      shadow(30, 12, 'rgba(0,0,0,0.34)');
      rr(cx, cy, CW, CH, 40);
      ctx.fillStyle = COL.card || '#FFFFFF';
      ctx.fill();
      noShadow();
      ctx.restore();

      var head = '第 ' + (state.levelIdx + 1) + ' 关' + (lv.name ? ' · ' + lv.name : '');
      text(head, C.DESIGN.w / 2, cy + 56, 30, inkOnCard(true), 'center', '600');
      /* 副题不只是「这块盖哪里」—— 如果上一次判定已经知道整幅方向错了，
       * 只指着某一块看会把人带偏（玩家会以为只有那一块不对）。
       * 这里按上一次的判定结论改口，把「整幅的问题」先说出来。 */
      var pinN = pinnedIds().length;
      var sub = q.id ? '这块板要盖住图案的这里'
        : (pinN ? '题目原大一览 · 已标出查过的 ' + pinN + ' 块' : '题目原大一览');
      if (q.id && fres) {
        if (fres.code === 'ROTATED') sub = '整幅方向转了 ' + fres.rot + '° · 校正后这块在这';
        else if (fres.code === 'MIRRORED') sub = '整幅是反的 · 这块翻回来应该在这';
        else if (fres.code === 'MIRRORED_ROT') sub = '整幅转了又翻面了 · 这块在这';
        else if (fres.code === 'SPREAD' && fres.isolated && fres.isolated.length) {
          sub = '有 ' + fres.isolated.length + ' 块还没拼进来 · 这块在图案的这里';
        } else if (fres.code === 'OVERLAP') sub = '有两块压在一起了 · 这块在这';
      }
      text(sub, C.DESIGN.w / 2, cy + 98, 19, COL.textSub, 'center');

      var ps = lv.solution.map(function (st) { return G.toWorld(LOCAL[st.id], st); });
      if (ps.length) {
        var b = G.bbox(ps), bw = b[2] - b[0], bh = b[3] - b[1];
        var boxW = 470, boxH = 420;
        var ccx = C.DESIGN.w / 2, ccy = cy + 330;
        var sc = Math.min(boxW / bw, boxH / bh);
        var mcx = (b[0] + b[2]) / 2, mcy = (b[1] + b[3]) / 2;
        /* v0.70：大图和小图走同一条绘制路径。q.id=null（点题目卡放大）时
         * 已查过的板照样画出来；q.id 有值时先铺已查过的，再把新查的那块
         * 带脉冲盖在最上层。 */
        paintQuestion(lv, ps, ccx, ccy, sc, mcx, mcy, {
          base: '#E6EDF7', strokeW: 3.5, highlight: q.id, pulse: true
        });
      }

      var BW = 300, BH = 76;
      var bx = (C.DESIGN.w - BW) / 2, byy = cy + CH - 152;
      ctx.save();
      shadow(8, 5, 'rgba(224,138,0,0.28)');
      rr(bx, byy, BW, BH, BH / 2);
      var bg = ctx.createLinearGradient(0, byy, 0, byy + BH);
      bg.addColorStop(0, '#FFCB5C');
      bg.addColorStop(1, '#FFB93D');
      ctx.fillStyle = bg;
      ctx.fill();
      noShadow();
      ctx.restore();
      text('知道了', C.DESIGN.w / 2, byy + BH / 2, 28, '#7A4A00', 'center', '700');
      addHit(C.DESIGN.w / 2, byy + BH / 2, BW, BH, 'qhint_ok');

      /* v0.89：底部那行操作说明删掉（用户要求清掉解释性小字）。
       * 灯泡按钮本身带图标，点一下就看到高亮块，不需要再解释。 */
    }

    function renderHint() {
      var H = C.HINT, s = state.save;
      var busy = !!state.adSim || !!state.adWait;
      var items = s.hintItems || 0;
      var hasItem = items > 0 && !busy;
      /* 多一行道具按钮时面板要高一截，否则底部 × 会被裁掉 */
      var ch = hasItem ? 720 : 616;
      var cy = sheetBg(640, ch);
      sheetTitle('提示', cy, ch);
      var top = cy - ch / 2;
      var y = top + 330;

      text('帮你看下一步', C.DESIGN.w / 2, top + 168, 38, COL.text, 'center', '700');
      text('用后会直接在题板上标出下一块的位置，照着摆就行', C.DESIGN.w / 2, top + 224, 24, COL.textSub, 'center');

      /* 主按钮跟着「现在真能用的那条路」走：有道具就高亮道具，
       * 没道具但巧币够就高亮巧币；两样都没有时只留视频按钮发光。 */
      if (hasItem) {
        var bItem = { id: 'hint_item', x: C.DESIGN.w / 2, y: y, w: 480, h: 92,
          label: '用' + H.itemName + ' · 剩 ' + items, variant: 'primary', size: 28 };
        addHit(bItem.x, bItem.y, bItem.w, bItem.h, 'hint_item');
        drawButton(bItem);
        y += 104;
      }

      var canCoin = (s.coin || 0) >= H.coinCost && !busy;
      /* v0.59：用户要求「『花 30 巧币』和『看视频』的汉字都改成相对应的图标」——
       * 巧币按钮左边挂金币徽章、文案只留「30 · 买 1 次」；
       * 不足时仍要能读出差多少，所以那一种保留「巧币不足 N/30」的文字。 */
      /* v0.60：两枚按钮尺寸必须**完全一致**。旧值巧币 440×84 / 视频 480×92，
       * 上下叠放时巧币明显小一圈，读起来像「次要入口」，玩家会以为只有看视频那条路。
       * 三行（道具 / 巧币 / 视频）统一 480×92、字号 28，间距 104 不变。 */
      var bCoin = { id: 'hint_coin', x: C.DESIGN.w / 2, y: y, w: 480, h: 92,
        label: (s.coin || 0) >= H.coinCost ? (H.coinCost + ' · 买 1 次') : ('巧币不足 ' + (s.coin || 0) + '/' + H.coinCost),
        variant: (!hasItem && canCoin) ? 'primary' : 'secondary', size: 28, disabled: !canCoin,
        icon: 'coin', iconInline: true, iconScale: 1.06 };
      if (canCoin) addHit(bCoin.x, bCoin.y, bCoin.w, bCoin.h, 'hint_coin');
      drawButton(bCoin);
      y += 104;

      /* v0.100：这一格是「看视频免费换一次提示」，用户 12/4 要求它**只能用一次**。
       * 旧版跟着 adPerLevel 走（面板上写着"免费一次"，却还能再点两次），
       * 现在独立计数：用掉就把按钮置灰并写清原因，不让玩家反复试。 */
      var adLvOk = hintAdLeft() > 0;
      var bAd = { id: 'hint_ad', x: C.DESIGN.w / 2, y: y, w: 480, h: 92,
        label: adLvOk ? '免费一次' : '本关免费机会已用完',
        variant: 'danger', size: adLvOk ? 28 : 24, icon: 'video', iconInline: true, iconScale: 1.05,
        disabled: busy || !adLvOk };
      if (!busy && adLvOk) addHit(bAd.x, bAd.y, bAd.w, bAd.h, 'hint_ad');
      drawButton(bAd);
      if (adLvOk) {
        text('每关只能看 1 次视频换提示', C.DESIGN.w / 2, y + 74, 20, COL.textSub, 'center');
        sheetClose(y + 130, 'close_hint');
      } else {
        sheetClose(y + 104, 'close_hint');
      }
      adLayer();
    }

    /* 复活弹窗（参考图 1）
     * v0.48：超时失败加进场动画 —— 全屏红闪 → 卡片下滑 + 轻微缩放 →
     * 大红心弹性放大（带裂纹）→ 「时间到！」横幅从上方砸下再淡出。
     *
     * 两条硬约束：
     *  ① 所有变换包在 ctx.save/restore 里，动画结束后版面与静态版逐像素相同；
     *  ② 动画期间不注册热区，避免卡片还在缩小时点到错位按钮。
     * reduceMotion 为真直接走静态版（低配机与「减少动态效果」设置）。 */
    function renderFail() {
      var t = state.failT || 0, A = C.FAIL_ANIM || {};
      var flashMs = A.flashMs || 360, enterMs = A.enterMs || 440;
      var heartMs = A.heartMs || 700, bannerMs = A.bannerMs || 1700;
      var cardDelay = A.cardDelay || 460, shardMs = A.shardMs || 900;
      var anim = !state.reduceMotion;
      var enter = anim ? Math.max(0, Math.min(1, (t - cardDelay) / enterMs)) : 1;
      var e = G.easeOutCubic(enter);
      var cardOn = !anim || enter > 0;
      var hitOK = !anim || enter >= 1;   // 卡片完全落位前不收点击
      /* 桌面/按钮等内容晚于心 0.35 个进场单位出现：红心从屏幕中心飞向卡顶时，
       * 不会穿过「已经连胜 N 关」和按钮文案。 */
      var contentA = anim ? Math.max(0, Math.min(1, (enter - 0.55) / 0.35)) : 1;
      var cy = DH() / 2, top = cy - 410;
      var cx = C.DESIGN.w / 2;

      /* 1) 遮罩 + 红色暗角 + 全屏红闪。
       * v0.49：相比 v0.48 只在 0ms 铺一层纯红，这一版把「边缘压暗、中心透红」
       * 的暗角也加上，失败瞬间更像画面被击中，而不是整个屏幕变粉。 */
      ctx.fillStyle = COL.mask;
      ctx.fillRect(viewX0(), 0, viewW(), DH());
      if (anim && t < flashMs) {
        var fa = 1 - t / flashMs;
        if (ctx.createRadialGradient) {
          var vg = ctx.createRadialGradient(cx, cy, DH() * 0.04, cx, cy, DH() * 0.72);
          vg.addColorStop(0, 'rgba(229,72,77,' + (0.05 * fa).toFixed(3) + ')');
          vg.addColorStop(0.52, 'rgba(190,30,40,' + (0.18 * fa).toFixed(3) + ')');
          vg.addColorStop(1, 'rgba(96,10,18,' + (0.58 * fa).toFixed(3) + ')');
          ctx.fillStyle = vg;
          ctx.fillRect(viewX0(), 0, viewW(), DH());
        }
        /* 保留一块纯色红闪：低配/测试桩没有 radial gradient 时也有强反馈 */
        ctx.fillStyle = 'rgba(229,72,77,' + (0.34 * fa).toFixed(3) + ')';
        ctx.fillRect(viewX0(), 0, viewW(), DH());
      }

      /* 2) 心碎碎片：从中心向外飞散。画在卡片之下，卡片进场时自然遮住。 */
      if (anim && t < shardMs) {
        var sp = Math.max(0, Math.min(1, t / shardMs));
        var sr = 44 + 190 * G.easeOutCubic(sp);
        for (var si = 0; si < 14; si++) {
          var sa = -Math.PI / 2 + si * 2 * Math.PI / 14 + si * 0.11;
          var ss = 9 + (si % 4) * 4;
          ctx.save();
          ctx.globalAlpha = (1 - sp) * 0.88;
          ctx.translate(cx + Math.cos(sa) * sr, cy + Math.sin(sa) * sr);
          ctx.rotate(sa + sp * 1.6);
          ctx.beginPath();
          ctx.moveTo(0, -ss);
          ctx.lineTo(ss * 0.82, ss * 0.72);
          ctx.lineTo(-ss * 0.62, ss * 0.42);
          ctx.closePath();
          ctx.fillStyle = si % 3 === 0 ? '#FFD7A6' : (si % 3 === 1 ? '#E5484D' : '#FF8A78');
          ctx.fill();
          ctx.restore();
        }
      }

      /* 3)「时间到！」横幅：砸下时带一点屏幕震动；580ms 起淡出，820ms 前退干净
       * —— 卡片 900ms 落位，横幅必须先走，否则会压住「游戏失败」标题，
       *    关卡里的教学提示文字也会从半透明的横幅里透出来。 */
      var shake = anim && t < 300 ? Math.sin(t / 22) * 7 * (1 - t / 300) : 0;
      if (anim && t < bannerMs) {
        var bp = Math.min(1, t / 420);
        var byy = (cy - 520) - (1 - G.easeOutBack(bp)) * 90 + shake;
        var ba = t > 580 ? Math.max(0, 1 - (t - 580) / (bannerMs - 580)) : 1;
        ctx.save();
        ctx.globalAlpha = ba;
        ctx.translate(cx + shake, byy);
        ctx.rotate(-0.05 * (1 - bp));
        rr(-165, -34, 330, 68, 34);
        ctx.fillStyle = 'rgba(214,58,62,0.96)'; ctx.fill();
        text('时间到！', 0, 1, 38, '#FFFFFF', 'center', '700');
        ctx.restore();
      }

      /* 4) 卡片进场前先给「挑战失败」一个定格；卡片一动就立刻退场，
       * 不能像旧版那样按 enter 淡出 —— 半透明卡片会让这行字透到按钮上。
       * v0.49：这四字直接压在关卡的「覆盖率」行上，加一块深色胶囊托底，
       * 免得两个字号相近的文本叠在一起像重影。 */
      if (anim && t < cardDelay) {
        var iy = cy + 150;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - t / cardDelay);
        rr(cx - 118, iy - 36, 236, 72, 36);
        ctx.fillStyle = 'rgba(74,14,18,0.55)'; ctx.fill();
        text('挑战失败', cx, iy, 34, '#FFE3E3', 'center', '700');
        ctx.restore();
      }

      /* 5) 复活卡片：延迟 460ms 再下滑进场，落位后恢复静态版版面。 */
      if (cardOn) {
        ctx.save();
        if (anim && enter < 1) {
          ctx.translate(cx, cy);
          ctx.scale(0.94 + 0.06 * e, 0.94 + 0.06 * e);
          ctx.translate(-cx, -cy + (1 - e) * 48 + shake * 0.5);
        }
        /* 卡片不透明渐变：旧版 0.35→1 的半透明期会把关卡画面和「挑战失败」
         * 透到按钮上，看起来像两层 UI 叠在一起。进场只靠位移 + 缩放表达。 */
        ctx.globalAlpha = 1;
        /* 失败卡是整屏焦点，先铺一层「COL.card 与底色合成后的实色」，
         * 避免 0.96 半透明卡纸把关卡虚线透出来（动效期间尤其明显）。 */
        var solid = overRgb(rgbOf(COL.card || '#FFFFFF'), rgbOf(COL.bg || '#000000'));
        if (solid) {
          ctx.fillStyle = 'rgb(' + Math.round(solid.r) + ',' + Math.round(solid.g) + ',' + Math.round(solid.b) + ')';
          rr(cx - 300, cy - 410, 600, 820, 32);
          ctx.fill();
        }
        drawCard(cx, cy, 600, 820, 32);
        sheetTitle('游戏失败', cy, 820);
        var s = state.save;
        /* v0.102：用户要求去掉标题下的解释行「倒计时归零 · 复活可继续本关」，
         * 面板只留标题 + 大红心 + 连胜两句，说明文字一律不写。 */

        if (contentA > 0) {
        ctx.save();
        ctx.globalAlpha *= contentA;
        /* v0.18：失败瞬间 streak 已经清零落盘了，这里要显示「断点前的值」，
         * 否则复活面板会写「本轮挑战结束」——而复活明明还能把连胜接回来。 */
        /* v0.100：复活只有 1 次（视频 / 巧币共用）。用掉之后两枚按钮一起置灰，
         * 只留「重新挑战」——用户 12/4 的口径：
         * 「看视频复活或者巧币复活都只有一次机会，用完不能再复活」。
         * 注意：rvOk 必须先于下面的副标题算出——var 虽提升，但此时值是 undefined，
         * 若放到按钮前才赋值，就算还能复活也会错显示成「连胜已经清零」。 */
        var rvLeft = reviveLeft();
        var rvOk = rvLeft > 0;
        var showStreak = Math.max(s.streak || 0, state.streakBeforeFail || 0);
        text(showStreak > 0 ? ('已经连胜 ' + showStreak + ' 关了') : '本轮挑战结束',
          cx, top + 305, 32, COL.text, 'center', '600');
        text(rvOk ? (showStreak > 0 ? '复活可以保持连胜' : '下次再来，连胜从 1 重新算')
          : '连胜已经清零，重新挑战从头开始',
          cx, top + 355, 26, COL.textSub, 'center');

        var canAd = !state.adSim && rvOk;
        var adLvOk = rvOk;               // 面板里只关心"还能不能复活"，名字留着少改几处
        /* v0.65：用户要求两枚复活按钮**同尺寸同风格**，且「看视频」图标与
         * 提示面板（查找道具）那枚统一。
         *   旧版：看广告 440×108 橙红实心 + 线性小电视图标；巧币 380×84 白底
         *         半径 20 的直角胶囊 + 「花 80 巧币复活」整句文字 ——
         *         两者宽度差 60、高度差 24、圆角半径差 34，读起来像两种控件。
         *   现在：都 480×96、都走 h/2 胶囊（secondary 加 pill）、字号 32/30 一致，
         *         巧币只用「币图标 + 80 · 复活」，与提示面板的「币图标 + 30 · 买 1 次」同构。 */
        var bAd = { id: 'ad_revive', x: cx, y: top + 465, w: 480, h: 96,
          label: adLvOk ? '看视频复活' : '本关复活次数已用完',
          variant: 'danger', size: adLvOk ? 32 : 24, disabled: !adLvOk,
          icon: 'video', iconInline: true, iconScale: 1.05 };
        if (canAd && hitOK) addHit(bAd.x, bAd.y, bAd.w, bAd.h, 'ad_revive');
        drawButton(bAd);
        /* v0.102：删掉按钮下方的说明行（「+1 心 · 继续本关 · 每关仅此 1 次」/
         * 「复活机会已用完 · 只能重新挑战」）。额度信息已由按钮自身文案承载：
         * 还有次数时是「看视频复活」，用完后直接变「本关复活次数已用完」并置灰。 */

        // 巧币复活（与上面那枚同宽同高同圆角，只换配色与图标）
        /* 巧币复活同样吃那 3 次额度：次数没用完才轮到"币够不够"。
         * 顺序很关键 —— 币不足时要说「巧币不足」，次数用完时要说「次数已用完」，
         * 否则玩家会以为攒够币就能复活。 */
        var coinOk = (s.coin || 0) >= C.ECON.coinRevive;
        var canCoin = rvOk && coinOk && !state.adSim;
        var bCoin = { id: 'coin_revive', x: cx, y: top + 612, w: 480, h: 96,
          label: !rvOk ? '复活次数已用完'
            : (coinOk ? (C.ECON.coinRevive + ' · 复活')
              : ('巧币不足 ' + (s.coin || 0) + '/' + C.ECON.coinRevive)),
          variant: 'secondary', size: 30, disabled: !canCoin,
          icon: 'coin', iconInline: true, iconScale: 1.06, pill: true };
        if (canCoin && hitOK) addHit(bCoin.x, bCoin.y, bCoin.w, bCoin.h, 'coin_revive');
        drawButton(bCoin);

        /* 退出本局：还能复活时叫「忍痛放弃」（还有选择，语气是可惜）；
         * 3 次都用完了就只剩这一条路，改叫「重新挑战」（语气是干脆）。
         * 同一个 hit id，行为都是 giveUp()：离开本关、连胜清零、回到选关。 */
        var gy = top + 740;
        text(rvOk ? '忍痛放弃' : '重新挑战', cx, gy, 30, COL.textSub, 'center', '500');
        if (hitOK) addHit(cx, gy, 240, 86, 'give_up');
        ctx.restore();
        }
        ctx.restore();
      }

      /* 6) 大红心：从屏幕中央弹到卡片顶部；裂纹在 0.28~1.1s 出现。
       * 心形画在卡片之后，所以卡片进场时心仍然压在最上层，不会被卡纸吃掉。 */
      /* 0ms 心不能是 0 尺寸：先给一个 72% 的「定格心」，再弹性长到满尺寸。
       * 旧版 easeOutBack(0)=0，失败第一帧只剩一圈碎片，心要 200ms 后才出现。 */
      var hp = anim ? (0.72 + 0.28 * G.easeOutBack(Math.min(1, t / heartMs))) : 1;
      var beat = anim ? 1 + 0.055 * Math.sin(t / 90) * Math.max(0, 1 - t / 760) : 1;
      var heartY = anim ? (cy + (top + 175 - cy) * e) : (top + 175);
      var hs = (anim ? (3.55 - 0.35 * e) : 3.2) * hp * beat;
      drawIcon('heart', cx, heartY, COL.dangerText || '#FF5A5A', hs);
      if (anim && t > 280 && t < 1150) {
        var ca = Math.min(1, (t - 280) / 180) * Math.max(0, 1 - (t - 700) / 450);
        var k = hs / 3.2;
        ctx.save();
        ctx.globalAlpha = ca * 0.60;
        ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 3 * k;
        ctx.beginPath();
        ctx.moveTo(cx - 16 * k, heartY - 27 * k);
        ctx.lineTo(cx - 2 * k, heartY + 3 * k);
        ctx.lineTo(cx - 14 * k, heartY + 23 * k);
        ctx.moveTo(cx + 14 * k, heartY - 23 * k);
        ctx.lineTo(cx + 3 * k, heartY + 3 * k);
        ctx.lineTo(cx + 16 * k, heartY + 21 * k);
        ctx.stroke();
        ctx.restore();
      }

      /* v0.17：常驻 HUD 压在遮罩之上（位置与对局页完全相同），
       * 放在变换外 —— 它是底色层而不是卡片内容，不该跟着卡片一起弹。 */
      playHud(hudAnchorY());

      adLayer();
    }

    /* 免费体力弹窗（参考图 2）
     * v0.31：用户要求「体力获取只保留看视频」—— 去掉「分享获得」，只留一枚通栏按钮。
     * v0.35：倍率 10 → 5（用户要求），单次 2×5 = 10 点。 */
    function renderEnergy() {
      var cy = sheetBg(600, 660);
      sheetTitle('免费体力', cy, 660);
      var top = cy - 660 / 2;
      var per = C.ECON.freeEnergyShare * C.ECON.freeEnergyAdMul;
      /* 图标 + 数字作为一组居中：旧版图标压在正中、数字挂在右边，视觉重心偏右 */
      drawIcon('energy', C.DESIGN.w / 2 - 62, top + 200, '#3DBEF0', 3.2);
      text('+' + per, C.DESIGN.w / 2 + 56, top + 200, 40, COL.text, 'center', '700');

      var used = freeEnergyUsedToday(), total = C.ECON.freeEnergyPerDay;
      var leftN = Math.max(0, total - used);
      var can = leftN > 0 && !state.adSim;
      var bAd = { id: 'free_ad', x: C.DESIGN.w / 2, y: top + 400, w: 460, h: 96,
        label: C.ECON.freeEnergyAdMul + ' 倍获得', variant: 'danger', size: 30, disabled: !can,
        /* v0.65：图标与提示面板（查找道具）统一 —— 旧版这里是线性小电视 'tv'，
         * 和「看视频」按钮那枚兔耳小电视不是一套，同屏出现像两个来源的素材。 */
        icon: 'video', iconInline: true, iconScale: 1.05 };
      addHit(bAd.x, bAd.y, bAd.w, bAd.h, 'free_ad');
      drawButton(bAd);
      text('单次 ' + C.ECON.freeEnergyShare + ' 点 × ' + C.ECON.freeEnergyAdMul + ' 倍 · 每日 ' + total + ' 次',
        C.DESIGN.w / 2, top + 470, 20, COL.textSub, 'center');
      text('使用次数 ' + used + '/' + total, C.DESIGN.w / 2, top + 510, 24, COL.textSub, 'center');
      sheetClose(top + 700, 'close_energy');
      adLayer();
    }

    /* 在线奖励（v0.15）：今日累计时长 + 6 档奖励
     * 版式：顶部大号累计时长 + 到下一档的进度条，下面 6 行档位，
     * 每行左边「在线 N 分钟 + 奖励内容」，右边 领取/已领取/还差 mm:ss。
     * 卡片 1180 高，上下各留 222，关闭按钮压在中轴，不压安全区。 */
    function renderOnline() {
      /* v0.105：底部那行「灯泡 ×N」是按用户 12/4 要求删掉的（「页面底部的查找道具
       * 总数统计去掉」）—— 在线奖励面板只讲这一局的六档奖励，余额在提示面板里能看到。
       * 少一行就把卡片收 50：行区最底 top+984，关闭纽落到 top+CH-60 = top+1070，
       * 离最后一行 46，既不拖一块空白卡纸，也不让红叉贴着卡底。 */
      var CH = 1130;
      var cy = sheetBg(680, CH), top = cy - CH / 2;
      sheetTitle('在线奖励', cy, CH);
      var sec = onlineSecNow(), arr = onlineTierList();
      var i;

      /* v0.36：明确告诉玩家这是「全游戏共用一份」的计时，切玩法不会重新开一轮 */
      /* v0.89：原来这里写「今日累计在线 · 四巧 / 七巧共用」—— 标题已经说了这是
       * 在线奖励，二十几个字的解释性小字用户要求清掉。 */
      /* v0.89：上方那行说明删了，大数字整组上移 26，不把卡片顶空着 */
      text(onlineClock(sec), C.DESIGN.w / 2, top + 148, 54, COL.goldDeep, 'center', '700');

      /* 进度条：到「下一个还没领的档」的完成度。全领完就满格 */
      var next = null;
      for (i = 0; i < arr.length; i++) { if (!arr[i].got) { next = arr[i]; break; } }
      var p = next ? Math.min(1, sec / next.at) : 1;
      var bx = C.DESIGN.w / 2 - 260, bw = 520, by = top + 196;
      ctx.save();
      rr(bx, by, bw, 12, 6); ctx.fillStyle = COL.track; ctx.fill();
      if (p > 0) { rr(bx, by, Math.max(12, bw * p), 12, 6); ctx.fillStyle = COL.gold; ctx.fill(); }
      ctx.restore();
      var readyN = onlineClaimCount();
      var note = readyN > 0 ? ('有 ' + readyN + ' 档奖励可领')
        : (!next ? '今天的奖励已全部领完'
          : ('距「' + next.label + '」还差 ' + onlineClock(next.left)));
      text(note, C.DESIGN.w / 2, top + 232, 20, COL.textSub, 'center');

      for (i = 0; i < arr.length; i++) {
        var t = arr[i], y = top + 318 + i * 122;
        ctx.save();
        rr(55, y - 56, 640, 112, 20);
        ctx.fillStyle = t.ready ? 'rgba(255,185,61,0.13)' : 'rgba(74,51,39,0.05)';
        ctx.fill();
        if (t.ready) { ctx.lineWidth = 2; ctx.strokeStyle = COL.gold; ctx.stroke(); }
        ctx.restore();

        text('在线 ' + t.label, 86, y - 18, 27, COL.text, 'left', '600');
        /* v0.39：奖励行按用户要求去掉「体力 / 巧币 / 查找道具」这些汉字，
         * 换成游戏内对应的图标 + 数字 —— 图标在 HUD 和工具栏里已经出现过，
         * 玩家一眼认得出；顺带省下宽度，三档奖励也不会挤到「领取」按钮上。 */
        var rw = [];
        if (t.energy) rw.push({ icon: 'energy', n: t.energy });
        if (t.coin) rw.push({ icon: 'coin', n: t.coin });
        if (t.hint) rw.push({ icon: 'hint', n: t.hint });
        drawRewardRow(rw, 86, y + 22, !!t.got);

        var label = t.got ? '已领取' : (t.ready ? '领取' : ('差 ' + onlineClock(t.left)));
        var b = {
          id: 'online_' + t.id, x: 596, y: y, w: 150, h: 70,
          label: label, variant: t.ready ? 'primary' : 'secondary',
          size: t.ready || t.got ? 24 : 20,
          disabled: t.got || !t.ready
        };
        addHit(b.x, b.y, b.w, b.h, b.id);
        drawButton(b);
      }

      /* v0.105：这里的「灯泡 ×N」余额整行删除（用户 12/4 要求）。
       * 在线奖励是「领完就走」的面板，底部再挂一个跟六档奖励无关的道具统计，
       * 既抢视线又让人以为下面还有内容 —— 提示道具的余额在提示面板里有。 */
      sheetClose(top + CH - 60, 'close_sheet');
      adLayer();
    }

    /* v0.39：一行「图标 + 数字」的奖励标签（在线奖励逐档用）。
     * 图标自带彩色徽章底（体力蓝珠 / 金币 / 灯泡），所以 color 参数只在
     * 少数线条图标上起作用，这里传金色让线条与数字同色。
     * v0.105：用户 12/4「获得道具的图标放大，太小了」—— 图标 0.78 → 1.18
     * （32px 基准 → 38px），数字 22 → 24，组间距跟着放宽。行高 112 装得下
     * （图标上沿 y+3、下沿 y+41，离行底还有 15）。 */
    function drawRewardRow(items, x, y, dim) {
      var cx = x;
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        drawIcon(it.icon, cx + 19, y, COL.goldDeep, 1.18);
        var txt = '+' + it.n;
        ctx.font = font(24, '600');
        var tw = ctx.measureText ? meas(txt) : 28;
        text(txt, cx + 42, y + 1, 24, dim ? COL.textSub : COL.goldDeep, 'left', '600');
        cx += 42 + tw + 22;
      }
    }

    /* ==================== v0.42 邀请有礼 · 图标化 + 进度条 + 可滑动 ====================
     * 用户反馈（附对标图）：
     *   ① 奖励写成「30 巧币 + 1 查找道具」这种文字，扫一眼根本不知道给什么 → 全换图标 + ×数量；
     *   ② 每行中间要一条进度条，直接看到「已邀请 2 / 需要 3」的进度；
     *   ③ 8 档一屏放不下时要能上下滑动，而不是把卡片撑到看不见底。
     *
     * 每档一行（行高 118 = 金色行标 32 + 内容 86，行距 12）：
     *   ┌ 累计邀请 N 人进入游戏 ─────────────────┐
     *   │ [图标×N][图标×N]    ▓▓▓▓░░ 2/3   [邀请] │
     *   └────────────────────────────────────────┘
     * 8 档共 1028px，视口约 868px → 一定超出，所以滑动是主交互，不是兜底。 */
    var INV_ROW_H = 118, INV_HEAD_H = 32, INV_PITCH = 130;

    /* 一档奖励 → 图标序列（顺序固定：巧币 → 体力 → 查找道具 → 板件 → 背景） */
    function tierRewards(t) {
      var out = [];
      if (t.coin) out.push({ kind: 'coin', n: t.coin });
      if (t.energy) out.push({ kind: 'energy', n: t.energy });
      if (t.hint) out.push({ kind: 'hint', n: t.hint });
      if (t.pstyle) out.push({ kind: 'pstyle', key: t.pstyle, n: 1 });
      if (t.bgfx) out.push({ kind: 'bgfx', key: t.bgfx, n: 1 });
      return out;
    }
    /* 板件图标的预览色：与皮肤面板同一套固定色板，霓虹 / 水晶才一眼可辨 */
    var PS_ICON_COL = {
      classic: '#4FA8E0', wood: '#C08850', neon: '#8A6BF0',
      crystal: '#3E9BD6', jade: '#3FAF7C', glow: '#57D48C'
    };
    /* 单个奖励图标：巧币 / 体力 / 查找道具直接用游戏里那套徽章图标；
     * 板件 / 背景没有现成图标，这里画「能认出是什么」的小样 ——
     * 板件 = 该质感的小三角；背景 = 该特效的底色 + 招牌粒子。
     * （把皮肤面板 120px 的预览缩到 42px 会糊成一团，所以这里单独画。） */
    function drawRewardIcon(kind, key, x, y, box) {
      if (kind === 'coin' || kind === 'energy' || kind === 'hint') {
        drawIcon(kind, x, y, COL.text, box / 44);
        return;
      }
      var r = box / 2;
      ctx.save();
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = state.darkUi ? 'rgba(255,255,255,0.10)' : 'rgba(96,64,32,0.05)';
      ctx.fill();
      ctx.lineWidth = 1.6; ctx.strokeStyle = hexA(COL.gold, 0.55); ctx.stroke();
      ctx.clip();
      if (kind === 'pstyle') {
        /* 三角占满圆底（0.66 倍时质感基本看不出来） */
        drawPreviewPiece(x, y + r * 0.06, r * 0.80, PS_ICON_COL[key] || '#4FA8E0', key);
      } else {
        drawBgSwatch(key, x, y, r);
      }
      ctx.restore();
    }

    /* 背景特效小样：底色 + 该特效的招牌粒子（泡泡 / 花瓣各画各的，其余用主题色点）
     * v0.68：aurora / stars / rain / nebula 四套已删除，这里不再有对应的底色与点色。 */
    function drawBgSwatch(key, x, y, r) {
      var fx = C.BG_FX[key] || {}, mode = fx.mode || 'glow', i;
      var bgCol = state.darkUi ? 'rgba(255,255,255,0.12)'      // 深色皮肤：小样也别留一块亮底
          : (mode === 'snow' ? '#DCEBF5'
            : mode === 'bubbles' ? '#E4F2FB' : '#FFF6E2');
      ctx.fillStyle = bgCol;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
      if (mode === 'bubbles') {
        var bc = ['#78C4F0', '#F7A8C0', '#F7C873'];
        for (i = 0; i < 4; i++) {
          var bx = x - 7 + (i % 2) * 12, by = y - 7 + Math.floor(i / 2) * 13;
          var br = i % 3 === 0 ? 5 : 3.8;
          ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2);
          ctx.fillStyle = hexA(bc[i % 3], 0.30); ctx.fill();
          ctx.lineWidth = 1.3; ctx.strokeStyle = bc[i % 3]; ctx.stroke();
        }
      } else if (mode === 'petals') {
        var pc = ['#F7A0BE', '#EF7F9E', '#FFC0CE'];
        for (i = 0; i < 4; i++) {
          var px2 = x - 6 + (i % 2) * 12, py2 = y - 7 + Math.floor(i / 2) * 13;
          ctx.save(); ctx.translate(px2, py2); ctx.rotate(-0.6 + i * 0.45);
          ctx.beginPath(); ctx.ellipse(0, 0, 5, 2.5, 0, 0, Math.PI * 2);
          ctx.fillStyle = pc[i % 3]; ctx.fill();
          ctx.restore();
        }
      } else {
        /* v0.67：萤火的小样点跟着主图一起换成浅底可读的深色系 */
        var dots = mode === 'snow' ? '#FFFFFF'
          : mode === 'firefly' ? '#7FA83A'
          : '#F5B93D';
        for (i = 0; i < 6; i++) {
          var dx = x - 10 + (i % 3) * 10, dy = y - 8 + Math.floor(i / 3) * 13;
          ctx.beginPath(); ctx.arc(dx, dy, i % 2 ? 2.2 : 1.5, 0, Math.PI * 2);
          ctx.fillStyle = dots; ctx.fill();
        }
      }
    }

    /* 列表内热区：只登记真正露在视口里的那一段，
     * 否则滑到边上时会出现「点空白也触发」的幽灵按钮。 */
    function addListHit(x, y, w, h, id, L) {
      var y0 = Math.max(y - h / 2, L.y), y1 = Math.min(y + h / 2, L.y + L.h);
      if (y1 - y0 < 24) return;
      hits.push({ x: x - w / 2, y: y0, w: w, h: y1 - y0, id: id, kind: 'btn' });
    }

    /* 画一档阶梯。返回右侧按钮 id：'邀请' / '领取' / null（已领取，不可点） */
    function drawInviteRow(t, rx, ry, w, cnt, got) {
      var done = got.indexOf(t.n) >= 0;
      var can = cnt >= t.n;
      /* --- 行底 + 金色行标 --- */
      ctx.save();
      rr(rx, ry, w, INV_ROW_H, 16);
      ctx.fillStyle = done ? hexA(COL.gold, state.darkUi ? 0.13 : 0.10) : COL.card;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = done ? hexA(COL.gold, 0.5) : COL.line;
      ctx.stroke();
      ctx.restore();
      /* 深色皮肤下的行标不能再用「实心亮金 + 深字」—— 8 条金带叠在黑卡上太刺眼，
       * 改成半透明金 + 亮金文字，护眼模式下也还是一个"金色标签"。 */
      var dk = !!state.darkUi;
      ctx.save();
      rr(rx + 1, ry + 1, w - 2, INV_HEAD_H, 14);
      var hg = ctx.createLinearGradient(0, ry, 0, ry + INV_HEAD_H);
      if (dk) {
        hg.addColorStop(0, hexA(COL.gold, 0.34)); hg.addColorStop(1, hexA(COL.gold, 0.20));
      } else {
        hg.addColorStop(0, shadeHex(COL.gold, 0.20)); hg.addColorStop(1, COL.gold);
      }
      ctx.fillStyle = hg; ctx.fill();
      ctx.fillRect(rx + 1, ry + INV_HEAD_H - 10, w - 2, 10);   // 下沿抹平，接上白底
      ctx.restore();
      text('累计邀请 ' + t.n + ' 人进入游戏', rx + w / 2, ry + INV_HEAD_H / 2 + 1,
        20, dk ? COL.gold : COL.btnText, 'center', '700');

      var cy = ry + INV_HEAD_H + (INV_ROW_H - INV_HEAD_H) / 2;   // 内容区中线

      /* --- 奖励图标（最多两个，图标下写 ×数量）--- */
      /* v0.105：用户 12/4「邀请有礼弹窗里面的图标也放大，太小了」——
       * 42 → 54（+29%），间距 78 → 98，数量字 17 → 19。行内容区 86 高，
       * 图标占 54、数量字 20，加起来 74，仍在一行里，不用加行高（8 档列表照样一屏滑）。
       * 后面的进度条整体右移 16 把位置让出来，条长同步收 14，右侧按钮不动。 */
      var rw = tierRewards(t);
      for (var i = 0; i < rw.length; i++) {
        var ix = rx + 58 + i * 98;
        drawRewardIcon(rw[i].kind, rw[i].key, ix, cy - 8, 54);
        text('×' + rw[i].n, ix, cy + 29, 19, done ? COL.goldDeep : COL.textSub, 'center', '700');
      }

      /* --- 进度条（行中间）：填充比例 = 已邀请 / 需要，条形上写「已/需」--- */
      var barX = rx + 206, barW = 176, barH = 30;
      var pr = t.n > 0 ? Math.min(1, cnt / t.n) : 0;
      ctx.save();
      rr(barX, cy - barH / 2, barW, barH, barH / 2);
      ctx.fillStyle = COL.track; ctx.fill();
      if (pr > 0) {
        rr(barX, cy - barH / 2, Math.max(barH, barW * pr), barH, barH / 2);
        var pg = ctx.createLinearGradient(0, cy - barH / 2, 0, cy + barH / 2);
        pg.addColorStop(0, shadeHex(COL.gold, 0.16)); pg.addColorStop(1, COL.gold);
        ctx.fillStyle = pg; ctx.fill();
      }
      ctx.restore();
      /* v0.49：轨道色在深色皮肤下是**浅半透明**（rgba(180,196,236,0.22)），
       * 旧代码固定用 COL.textSub 写数字 —— 深色下那是浅灰字压浅轨道，对比度 1.02，
       * 截图里「0/1」几乎看不见。这里按轨道实际叠色挑字：未过半走配对字色，
       * 过半（金渐变上）仍用深棕 btnText。 */
      var barInk = pr >= 0.55 ? COL.btnText
        : bestInk(COL.track, COL.card, [COL.textOnChip, COL.textSub, COL.inkOnLight || '#202A36']);
      text(Math.min(cnt, t.n) + '/' + t.n, barX + barW / 2, cy + 1, 18, barInk, 'center', '700');

      /* --- 右侧按钮：已领取（灰）/ 领取（金，兜底）/ 邀请（蓝，带分享图标）--- */
      var bw = 148, bh = 60, bx = rx + w - 16 - bw / 2;
      if (done) {
        ctx.save();
        rr(bx - bw / 2, cy - bh / 2, bw, bh, bh / 2);
        ctx.fillStyle = state.darkUi ? 'rgba(255,255,255,0.07)' : 'rgba(120,130,146,0.11)';
        ctx.fill();
        ctx.restore();
        text('已领取', bx, cy + 1, 22, COL.textSub, 'center', '600');
        return null;
      }
      if (can) {
        ctx.save(); shadow(8, 3, COL.shadow);
        rr(bx - bw / 2, cy - bh / 2, bw, bh, bh / 2);
        var cg = ctx.createLinearGradient(0, cy - bh / 2, 0, cy + bh / 2);
        cg.addColorStop(0, COL.gold); cg.addColorStop(1, COL.goldDeep);
        ctx.fillStyle = cg; ctx.fill(); noShadow(); ctx.restore();
        text('领取', bx, cy + 1, 24, COL.btnText, 'center', '700');
        return 'invite_claim_' + t.n;
      }
      ctx.save(); shadow(8, 3, 'rgba(30,120,160,0.26)');
      rr(bx - bw / 2, cy - bh / 2, bw, bh, bh / 2);
      var ig = ctx.createLinearGradient(0, cy - bh / 2, 0, cy + bh / 2);
      ig.addColorStop(0, '#5AD0F0'); ig.addColorStop(1, '#27A9D8');
      ctx.fillStyle = ig; ctx.fill(); noShadow(); ctx.restore();
      drawIcon('share', bx - 38, cy, '#FFFFFF', 0.72);
      text('邀请', bx + 16, cy + 1, 22, '#FFFFFF', 'center', '700');
      return 'invite_share';
    }

    /* 邀请有礼主面板 */
    function renderInvite() {
      var V = C.INVITE, T = V.tiers, s = state.save;
      /* 卡片高度跟屏幕走：DH()-140，上限 1180、下限 860。
       * 列表视口 = 卡片高 - 顶部 162 - 底部 150 —— 8 档 1028px 必然溢出，所以要能滑。 */
      var CH = Math.max(860, Math.min(1180, DH() - 140));
      var cy = sheetBg(660, CH);
      sheetTitle('邀请有礼', cy, CH);
      var top = cy - CH / 2, cx = C.DESIGN.w / 2;
      var cnt = s.inviteCount || 0;
      var got = s.inviteGot || [];
      /* v0.111：pendN 改读云端快照 —— 本地已经不再有「待确认队列」 */
      var pendN = state.inviteStat ? (state.inviteStat.pending | 0) : 0;

      /* 顶部：规则说明（奖励才用图标，规则仍要文字讲清楚）+ 总进度 */
      /* v0.111：多了一行「云服务 / 我被谁邀请」的状态，三行必须不挤：
       * 规则 92 / 汇总 124 / 状态 148，列表视口仍从 162 起 —— 行盒底 154.5，留 7.5px。 */
      text('邀请的好友需完成任意 ' + V.needCleared + ' 关才计入',
        cx, top + 92, 20, COL.textSub, 'center');
      var sum = '已邀请 ' + cnt + ' 人 · 已完成 ' + got.length + '/' + T.length + ' 档';
      if (pendN) sum += ' · ' + pendN + ' 位在闯关中';
      text(sum, cx, top + 124, 22, COL.goldDeep, 'center', '700');
      /* v0.111：人数只认云端，所以「连不上」必须说出来 —— 否则玩家会以为
       * 邀请没人通过，其实是这条链路根本没跑起来。 */
      var subIv = '';
      if (!inviteOn()) subIv = '云服务未连接 · 邀请暂不可用';
      else if (state.inviteErr) subIv = '云服务连接失败：' + state.inviteErr;
      else if (state.inviteBy) subIv = '你已接受 ' + state.inviteBy + ' 的邀请 · 通关 ' + V.needCleared + ' 关后计入';
      /* 字号只能用既有档位（v0.89 已清掉 15/21/23/25 这四个一次性值）→ 用 16 */
      if (subIv) text(subIv, cx, top + 148, 16, COL.textSub, 'center');

      /* ---- 滚动视口 ---- */
      var L = { x: cx - 290, y: top + 162, w: 580, h: CH - 162 - 128 };
      state.inviteList = L;
      var contentH = T.length * INV_PITCH - (INV_PITCH - INV_ROW_H);
      state.inviteScrollMax = Math.max(0, contentH - L.h);
      if (state.inviteScroll > state.inviteScrollMax) state.inviteScroll = state.inviteScrollMax;
      if (!(state.inviteScroll > 0)) state.inviteScroll = 0;
      var sc = state.inviteScroll;

      ctx.save();
      rr(L.x, L.y, L.w, L.h, 16);
      ctx.clip();
      var rowX = L.x + 10, rowW = L.w - 20;
      for (var i = 0; i < T.length; i++) {
        var ry = L.y + i * INV_PITCH - sc;
        /* 完全在视口外的行不画也不登记热区（省绘制，也避免幽灵按钮） */
        if (ry + INV_ROW_H < L.y - 2 || ry > L.y + L.h + 2) continue;
        var rid = drawInviteRow(T[i], rowX, ry, rowW, cnt, got);
        if (rid) addListHit(rowX + rowW - 16 - 74, ry + INV_HEAD_H + (INV_ROW_H - INV_HEAD_H) / 2,
          148, 60, rid, L);
      }
      ctx.restore();

      /* 滚动条：装不下才出现，拇指位置反映当前进度（也给「这里能滑」一个暗示） */
      if (state.inviteScrollMax > 0) {
        var trH = L.h - 16, thH = Math.max(64, trH * (L.h / contentH));
        var thY = L.y + 8 + (trH - thH) * (sc / state.inviteScrollMax);
        ctx.save();
        rr(L.x + L.w - 7, L.y + 8, 5, trH, 3);
        ctx.fillStyle = hexA(COL.textSub, 0.14); ctx.fill();
        rr(L.x + L.w - 7, thY, 5, thH, 3);
        ctx.fillStyle = hexA(COL.gold, 0.75); ctx.fill();
        ctx.restore();
      }

      sheetClose(top + CH - 56, 'close_sheet');
      adLayer();
    }

    /* v0.28：renderDesktop「添加到桌面」面板已按用户要求删除 */

    /* 皮肤 */
    /* v0.27 皮肤面板重构：分类页签（配色 / 背景 / 板件 / 音效）。
     * v0.86：按用户要求删掉「配色」页签 —— 配色不再是玩家选项，
     * 只剩背景 / 板件 / 底图三类风格，彼此独立、任选组合，全部程序化预览，零图片。 */
    function renderSkin() {
      /* v0.28：背景 10 套 / 板件 9 套 / 音效 8 套，3 列布局最多 4 行。
       * 按当前页签的选项数动态定卡片高度：2 行→720、3 行→860、4 行→1000，
       * 避免最后一行掉出卡片，也避免少行页签下方空一大截。 */
      var tab0 = state.skinTab || 0;
      if (tab0 > 2) tab0 = 0;              // v0.86：页签只剩 3 个，越界回第一页
      var cnt0 = tab0 === 0 ? Object.keys(C.BG_FX).length
        : tab0 === 1 ? Object.keys(C.PIECE_STYLES).length
        : Object.keys(C.BOARD_BG).length;
      var rows0 = Math.ceil(cnt0 / 3);
      /* v0.67：配色只剩 3 套（夜间护眼下线）→ 只有一行。原来 rows≤2 一律 720，
       * 一行时下方会空出小半张卡，补一个 1 行的档位。 */
      var CH = rows0 <= 1 ? 540 : (rows0 === 2 ? 720 : (rows0 === 3 ? 860 : 1000));
      /* v0.89：底图页底部那行功能说明删掉后，2 行网格下面空出一大截 —— 面板跟着矮 40，
       * 关闭按钮也一起上移。板件页那句价格说明保留着，所以只有底图页收。 */
      if (tab0 === 2 && rows0 === 2) CH -= 40;
      var cy = sheetBg(660, CH);
      sheetTitle('皮肤', cy, CH);
      var top = cy - CH / 2;
      var tab = tab0;
      /* v0.86：按用户要求删掉「配色」页签 —— 配色不再是玩家可选项，
       * 面板只留背景 / 板件 / 底图三档。三枚页签加宽补上原来的横向占位。 */
      var TABS = [
        { k: 'bg',    label: '背景' },
        { k: 'piece', label: '板件' },
        { k: 'board', label: '底图' }
      ];

      /* --- 页签 --- */
      var tabW = 172, tabGap = 16, tabY = top + 96;
      var totalW = TABS.length * tabW + (TABS.length - 1) * tabGap;
      var tabX0 = C.DESIGN.w / 2 - totalW / 2;
      for (var ti = 0; ti < TABS.length; ti++) {
        var tx = tabX0 + ti * (tabW + tabGap);
        var active = ti === tab;
        ctx.save();
        rr(tx, tabY - 34, tabW, 68, 20);
        ctx.fillStyle = active ? COL.gold : COL.disabledBg;
        if (active) shadow(8, 3, hexA(COL.goldDeep || '#FF9F1C', 0.35));
        ctx.fill(); noShadow(); ctx.restore();
        /* v0.38：用户反馈「分类文字靠下、上下不均匀」。胶囊纵向范围是
         * tabY±34、中线正好在 tabY，而 text() 用 textBaseline='middle'，
         * 原来 +9 的偏移把 4 个页签整体压低了 9px —— 改为 +1 只留一点光学补偿。 */
        text(TABS[ti].label, tx + tabW / 2, tabY + 1, 27,
          active ? COL.btnText : COL.textSub, 'center', active ? '700' : '500');
        addHit(tx + tabW / 2, tabY, tabW, 68, 'skin_tab_' + ti);
      }

      /* --- 内容区 --- */
      var gridTop = top + 190;
      if (tab === 0) {
        var curFx = state.save.bgFx || 'classic';
        var fxKeys = Object.keys(C.BG_FX);
        drawSkinGrid(fxKeys, gridTop, curFx, function (k, x, y, sel) {
          var mode = C.BG_FX[k].mode;
          rr(x - 54, y - 44, 108, 78, 12);
          /* v0.40：泡泡改用淡蓝底 —— 白色气泡描边画在纯白卡片上等于没画 */
          ctx.fillStyle = C.BG_FX[k].dark ? '#141C36'
            : (mode === 'snow' ? '#DCEBF5'
              : mode === 'bubbles' ? '#E4F2FB' : COL.card);
          ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = COL.line; ctx.stroke();
          ctx.save(); rr(x - 54, y - 44, 108, 78, 12); ctx.clip();
          drawFxPreview(mode, x, y);
          ctx.restore();
          if (sel) skinCheck(x, y, 170, 160);
          text(C.BG_FX[k].name, x, y + 46, 22, COL.text, 'center', '600');
          text(C.BG_FX[k].desc, x, y + 68, 17, COL.textSub, 'center');
        }, 'bgfx_');

      } else if (tab === 1) {
        var curPs = state.save.pieceStyle || 'classic';
        var psKeys = Object.keys(C.PIECE_STYLES);
        drawSkinGrid(psKeys, gridTop, curPs, function (k, x, y, sel) {
          rr(x - 54, y - 44, 108, 78, 12); ctx.fillStyle = COL.card; ctx.fill();
          ctx.lineWidth = 1; ctx.strokeStyle = COL.line; ctx.stroke();
          // 用是否选中无关的预览色（固定色板，展示质感差异）
          var demo = ['#4FA8E0', '#63C88B', '#FF8A5B'];
          for (var pi = 0; pi < 3; pi++) {
            var vx = x - 34 + pi * 34;
            drawPreviewPiece(vx, y - 5, 26, demo[pi], k);
          }
          if (sel) skinCheck(x, y, 170, 160);
          text(C.PIECE_STYLES[k].name, x, y + 46, 22, COL.text, 'center', '600');
          text(C.PIECE_STYLES[k].desc, x, y + 68, 17, COL.textSub, 'center');
        }, 'pstyle_');
        /* v0.39：第 2 行起带价签 —— 说清「要花钱」和「只花一次」
         * v0.90：板件只剩 2 行（6 套），原来写死的 top+CH-92 会贴到关闭圆叉上，
         * 改成按网格底边定位：网格最后一行底 + 44。 */
        text('带价签的要花巧币解锁 · 买一次四巧 / 七巧都能用',
          C.DESIGN.w / 2, gridTop + (rows0 - 1) * 182 + 168 + 44, 20, COL.textSub, 'center');

      } else {
        /* v0.77：音效页 → 底图页。音效只保留一套（见 config.AUDIO），不再让玩家挑音色；
         * 这里换成玩家真正看得见差别的东西：对局页那张拼图卡纸的材质。
         * 预览直接用贴图本身（cover 裁进圆角块），所见即所得。 */
        var curBb = state.save.boardBg || 'cream';
        var bbKeys = Object.keys(C.BOARD_BG);
        drawSkinGrid(bbKeys, gridTop, curBb, function (k, x, y, sel) {
          rr(x - 54, y - 44, 108, 78, 12); ctx.fillStyle = COL.board; ctx.fill();
          var bimg = env.images && env.images['board_' + k];
          if (bimg) {
            ctx.save();
            rr(x - 54, y - 44, 108, 78, 12); ctx.clip();
            /* 放大 1.9 倍取样：600² 的材质缩到 108×78 只剩一片糊色，
             * 放大后颗粒/木纹才看得出来，玩家才知道自己在选什么。 */
            var bw = bimg.width || 1, bh = bimg.height || 1;
            var bs = Math.max(108 / bw, 78 / bh) * 1.9;
            ctx.drawImage(bimg, x - bw * bs / 2, y - 9 - bh * bs / 2, bw * bs, bh * bs);
            /* 薄纱减半：缩略图要看清材质，真实底板才需要那层压暗的纱 */
            ctx.globalAlpha = 0.45;
            ctx.fillStyle = (C.BOARD_BG[k] || {}).veil || 'rgba(255,250,240,0.1)';
            ctx.fillRect(x - 54, y - 44, 108, 78);
            ctx.restore();
          }
          ctx.lineWidth = 1; ctx.strokeStyle = COL.line;
          rr(x - 54, y - 44, 108, 78, 12); ctx.stroke();
          if (sel) skinCheck(x, y, 170, 160);
          text(C.BOARD_BG[k].name, x, y + 46, 22, COL.text, 'center', '600');
          text(C.BOARD_BG[k].desc, x, y + 68, 17, COL.textSub, 'center');
        }, 'boardbg_');
        /* v0.89：底图页底部那行功能说明删掉 —— 解释性小字。 */
      }
      sheetClose(top + CH - 34, 'close_sheet');
    }

    /* v0.39：皮肤购买确认页
     * 从皮肤面板点「带价签」的项进来。为什么要有这一步：
     * 巧币只有 100~150 的量级，一次误触就花掉两三天的在线奖励，体验很差。
     * 这里把「长什么样 / 多少钱 / 现在有多少」摆在一起，玩家点头才扣币。 */
    function renderBuy() {
      var it = state.buyItem;
      if (!it) { state.overlay = 'skin'; return; }
      /* 版式：卡片 600×600，从「预览 → 名称 → 描述 → 一句话说明 → 价格 → 余额 → 两个按钮」
       * 一路往下排，间距 14~28px。底部不再放 X（「再想想」就是退出），
       * 省下的 90px 让内容能撑开、不挤成一坨。 */
      var CH = 600, cy = sheetBg(600, CH);
      sheetTitle('解锁皮肤', cy, CH);
      var top = cy - CH / 2, s = state.save;
      var cx = C.DESIGN.w / 2;
      var px = cx, py = top + 170;

      /* 预览：和面板里同一套绘制，只是放大摆中间 */
      if (it.kind === 'bgfx') {
        var mode = (C.BG_FX[it.key] || {}).mode || 'glow';
        rr(px - 90, py - 60, 180, 120, 16);
        ctx.fillStyle = C.BG_FX[it.key] && C.BG_FX[it.key].dark ? '#141C36'
          : (mode === 'snow' ? '#DCEBF5' : COL.card);
        ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = COL.line; ctx.stroke();
        ctx.save(); rr(px - 90, py - 60, 180, 120, 16); ctx.clip();
        drawFxPreview(mode, px, py);
        ctx.restore();
      } else if (it.kind === 'boardbg') {
        /* v0.90：底图材质直接铺贴图（与面板缩略图同一套 cover 取样），所见即所得 */
        rr(px - 90, py - 60, 180, 120, 16);
        ctx.fillStyle = COL.board; ctx.fill();
        var bbimg = env.images && env.images['board_' + it.key];
        if (bbimg) {
          ctx.save(); rr(px - 90, py - 60, 180, 120, 16); ctx.clip();
          var bW = bbimg.width || 1, bH = bbimg.height || 1;
          var bS = Math.max(180 / bW, 120 / bH) * 1.6;
          ctx.drawImage(bbimg, px - bW * bS / 2, py - bH * bS / 2, bW * bS, bH * bS);
          ctx.globalAlpha = 0.5;
          ctx.fillStyle = (C.BOARD_BG[it.key] || {}).veil || 'rgba(255,250,240,0.1)';
          ctx.fillRect(px - 90, py - 60, 180, 120);
          ctx.restore();
        }
        ctx.lineWidth = 1.5; ctx.strokeStyle = COL.line;
        rr(px - 90, py - 60, 180, 120, 16); ctx.stroke();
      } else {
        rr(px - 90, py - 60, 180, 120, 16);
        ctx.fillStyle = COL.card; ctx.fill();
        ctx.lineWidth = 1.5; ctx.strokeStyle = COL.line; ctx.stroke();
        var demo = ['#4FA8E0', '#63C88B', '#FF8A5B'];
        for (var pi = 0; pi < 3; pi++) drawPreviewPiece(px - 44 + pi * 44, py + 4, 34, demo[pi], it.key);
      }

      text(it.name, cx, top + 276, 36, COL.text, 'center', '700');
      text(it.desc || '', cx, top + 312, 22, COL.textSub, 'center');
      text('买一次 · 四巧 / 七巧都能用', cx, top + 350, 19, COL.textSub, 'center');

      /* 价格 / 余额 */
      var priceTxt = it.price + ' 巧币';
      ctx.font = font(34, '700');
      var pw = (ctx.measureText ? meas(priceTxt) : 120);
      var gx0 = cx - (pw + 34) / 2;
      drawIcon('coin', gx0 + 14, top + 400, COL.gold, 0.85);
      text(priceTxt, gx0 + 34, top + 400, 34, COL.goldDeep, 'left', '700');
      var poor = (s.coin || 0) < it.price;
      text(poor ? ('巧币不足 · 当前 ' + (s.coin || 0)) : ('当前巧币 ' + (s.coin || 0)),
        cx, top + 442, 22, poor ? '#E4654F' : COL.textSub, 'center');

      /* v0.39：按钮宽 224、左右各留 62 —— 卡片内距 75，绝不能骑到圆角外面 */
      var bw = 224;
      drawButton({ id: 'buy_cancel', x: cx - 126, y: top + 518, w: bw, h: 92,
        label: '再想想', variant: 'secondary', size: 30 });
      addHit(cx - 126, top + 518, bw, 92, 'buy_cancel');
      drawButton({ id: 'buy_confirm', x: cx + 126, y: top + 518, w: bw, h: 92,
        label: poor ? '巧币不足' : '立即解锁', variant: 'primary', size: 30, disabled: poor });
      addHit(cx + 126, top + 518, bw, 92, 'buy_confirm');
    }

    /* 皮肤面板通用网格（每行 3 列，自动多行）
     * v0.39：带 price 且未解锁的项在卡片右上角挂一枚巧币价签；
     * 解锁后价签消失，选中时该位置换回对勾（两者不会同时出现）。 */
    function drawSkinGrid(keys, gridTop, curKey, drawCell, idPrefix) {
      var kind = idPrefix === 'bgfx_' ? 'bgfx'
        : idPrefix === 'pstyle_' ? 'pstyle'
        : idPrefix === 'boardbg_' ? 'boardbg' : null;
      var cols = 3, cw = 178, ch = 168, gx = 14, gy = 14;
      var startX = C.DESIGN.w / 2 - (cols * cw + (cols - 1) * gx) / 2 + cw / 2;
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var col = i % cols, row = Math.floor(i / cols);
        var x = startX + col * (cw + gx);
        var y = gridTop + row * (ch + gy) + ch / 2;
        skinOptionBox(x, y, cw - 8, ch - 8, curKey === k);
        drawCell(k, x, y, curKey === k);
        if (kind) {
          var pr = itemPrice(kind, k);
          if (pr > 0 && !ownsItem(kind, k)) drawPriceTag(x, y, pr);
        }
        addHit(x, y, cw, ch, idPrefix + k);
      }
    }

    /* 巧币价签：金底胶囊 + 小金币 + 数字，压在卡片右上角（不挡预览与名称） */
    function drawPriceTag(x, y, price) {
      var w = 76, h = 32;
      /* 右缩进 10、上缩进 4：避开卡片 18px 圆角，底边正好落在预览块上沿 */
      var px = x + 85 - 10 - w, py = y - 80 + 4;
      ctx.save();
      rr(px, py, w, h, h / 2);
      ctx.fillStyle = COL.gold; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = hexA(COL.goldEdge || '#E08A00', 0.75); ctx.stroke();
      ctx.restore();
      drawIcon('coin', px + 19, py + h / 2, COL.btnText, 0.5);
      text(String(price), px + 34, py + h / 2 + 1, 20, COL.btnText, 'left', '700');
    }

    function skinOptionBox(x, y, w, h, sel) {
      ctx.save();
      rr(x - w / 2, y - h / 2, w, h, 18);
      ctx.fillStyle = COL.card; ctx.fill();
      ctx.lineWidth = sel ? 5 : 1.5;
      ctx.strokeStyle = sel ? COL.goldEdge : COL.line;
      if (sel) shadow(8, 3, hexA(COL.goldDeep || '#FF9F1C', 0.3));
      ctx.stroke(); noShadow();
      ctx.restore();
    }
    function skinCheck(x, y, boxW, boxH) {
      /* 选中对勾固定在卡片右上角内侧，避免压住名称/描述文字 */
      var cx = x + (boxW || 170) / 2 - 22;
      var cy = y - (boxH || 168) / 2 + 20;
      ctx.save();
      shadow(4, 2, 'rgba(96,64,32,0.25)');
      ctx.beginPath(); ctx.arc(cx, cy, 16, 0, Math.PI * 2);
      ctx.fillStyle = COL.gold; ctx.fill();
      noShadow();
      ctx.restore();
      drawIcon('check', cx, cy, COL.btnText, 0.7);
    }

    /* 背景特效的静态预览缩略图（用几笔静态图形示意，不跑粒子动画）
     * v0.68：aurora / stars / rain / nebula 四套已删除，对应分支一并去掉。 */
    function drawFxPreview(mode, x, y) {
      if (mode === 'glow') {
        var g = ctx.createRadialGradient(x, y, 4, x, y, 62);
        g.addColorStop(0, 'rgba(255,224,160,0.95)'); g.addColorStop(1, 'rgba(255,224,160,0)');
        ctx.fillStyle = g; ctx.fillRect(x - 60, y - 55, 120, 110);
      } else if (mode === 'bubbles') {
        /* v0.40：原来清一色白色描边，在浅色卡片 / 淡蓝预览块上几乎看不见 ——
         * 改成三色描边 + 淡填充 + 左上高光点，缩略图里能一眼认出是气泡。 */
        var bTone = ['rgba(96,175,240,', 'rgba(255,150,180,', 'rgba(250,196,105,'];
        for (var b = 0; b < 6; b++) {
          var bx = x - 42 + fxRnd(b * 5) * 84, by = y - 38 + fxRnd(b * 5 + 2) * 74;
          var br = 5 + fxRnd(b * 5 + 3) * 9, bt = bTone[b % 3];
          ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2);
          ctx.fillStyle = bt + '0.18)'; ctx.fill();
          ctx.strokeStyle = bt + '0.85)'; ctx.lineWidth = 1.3; ctx.stroke();
          ctx.beginPath(); ctx.arc(bx - br * 0.34, by - br * 0.34, br * 0.2, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255,255,255,0.95)'; ctx.fill();
        }
      } else if (mode === 'petals') {
        for (var p = 0; p < 5; p++) {
          ctx.save(); ctx.translate(x - 38 + fxRnd(p * 7) * 76, y - 34 + fxRnd(p * 7 + 1) * 68);
          ctx.rotate(fxRnd(p * 7 + 2) * 6); ctx.fillStyle = hexA('#FF9BB0', 0.85);
          petalPath(ctx, 7); ctx.fill(); ctx.restore();
        }
      } else if (mode === 'geometric') {
        var pc = ['#4FA8E0', '#FF8A5B', '#63C88B', '#A87BE8'];
        for (var gi = 0; gi < 4; gi++) {
          ctx.save(); ctx.translate(x - 36 + fxRnd(gi * 9) * 72, y - 32 + fxRnd(gi * 9 + 1) * 64);
          ctx.rotate(fxRnd(gi * 9 + 2) * 6); ctx.fillStyle = hexA(pc[gi], 0.7);
          ctx.beginPath(); ctx.moveTo(-11, 7); ctx.lineTo(11, 7); ctx.lineTo(0, -11); ctx.closePath(); ctx.fill();
          ctx.restore();
        }
      } else if (mode === 'snow') {
        for (var si = 0; si < 12; si++) {
          var sxx = x - 48 + fxRnd(si * 5 + 1) * 96, syy = y - 42 + fxRnd(si * 5 + 2) * 84;
          ctx.globalAlpha = 0.55 + fxRnd(si * 5 + 3) * 0.45; ctx.fillStyle = '#FFFFFF';
          ctx.beginPath(); ctx.arc(sxx, syy, 1.6 + fxRnd(si * 5 + 4) * 2.6, 0, Math.PI * 2); ctx.fill();
        }
        ctx.globalAlpha = 1;
      } else if (mode === 'firefly') {
        /* v0.68：预览小样原来还写着深底时代的荧光黄绿（#C8FF7A / #FFE98A）
         * 并给每颗加 shadowBlur —— 浅底上既看不见又糊成白斑。跟着主图改成
         * 深草绿 + 琥珀实心点（不再用 shadow）。 */
        for (var fi = 0; fi < 11; fi++) {
          var fxx = x - 46 + fxRnd(fi * 6 + 1) * 92, fyy = y - 40 + fxRnd(fi * 6 + 2) * 80;
          ctx.fillStyle = fi % 2 ? '#7FA83A' : '#C9812A';
          ctx.beginPath(); ctx.arc(fxx, fyy, 2 + fxRnd(fi * 6 + 3) * 2, 0, Math.PI * 2); ctx.fill();
        }
      }
    }

    /* 板件样式预览：画一个三角块，套用对应质感（与 drawPolyPiece 视觉一致） */
    function drawPreviewPiece(x, y, r, color, style) {
      ctx.save();
      ctx.translate(x, y);
      ctx.beginPath(); ctx.moveTo(0, -r); ctx.lineTo(r, r * 0.8); ctx.lineTo(-r, r * 0.8); ctx.closePath();
      if (style === 'neon') {
        ctx.shadowColor = color; ctx.shadowBlur = qShadow(10); ctx.fillStyle = shadeHex(color, -0.5);
      } else if (style === 'glow') {
        ctx.shadowColor = color; ctx.shadowBlur = qShadow(9); ctx.fillStyle = color;
      } else ctx.fillStyle = color;
      ctx.fill(); ctx.shadowBlur = qShadow(0);
      ctx.save(); ctx.clip();
      if (style === 'wood') {
        ctx.strokeStyle = 'rgba(90,52,20,0.18)'; ctx.lineWidth = 1;
        for (var yy = -r; yy < r; yy += 5) { ctx.beginPath(); ctx.moveTo(-r, yy); ctx.lineTo(r, yy); ctx.stroke(); }
      } else if (style === 'crystal') {
        var cg = ctx.createLinearGradient(-r, -r, r, r);
        cg.addColorStop(0, 'rgba(255,255,255,0.7)'); cg.addColorStop(0.5, 'rgba(255,255,255,0.05)');
        cg.addColorStop(1, 'rgba(0,40,90,0.2)'); ctx.fillStyle = cg; ctx.fillRect(-r, -r, r * 2, r * 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(-r, 0); ctx.lineTo(0, -r); ctx.lineTo(r, 0);
        ctx.moveTo(0, -r); ctx.lineTo(0, r); ctx.stroke();
      } else if (style === 'jade') {
        var jg = ctx.createRadialGradient(-r * 0.3, -r * 0.3, 1, 0, 0, r * 2);
        jg.addColorStop(0, 'rgba(255,255,255,0.45)'); jg.addColorStop(1, 'rgba(10,70,50,0.24)');
        ctx.fillStyle = jg; ctx.fillRect(-r, -r, r * 2, r * 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(-r, 0); ctx.bezierCurveTo(-r * 0.3, -8, r * 0.3, 8, r, 0); ctx.stroke();
      }
      ctx.restore();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = (style === 'neon' || style === 'glow') ? color
        : style === 'crystal' ? 'rgba(255,255,255,0.9)' : 'rgba(0,0,0,0.25)';
      ctx.stroke(); ctx.restore();
    }

    /* 轻提示（所有页面最上层） */
    function renderToast() {
      if (!state.toast) return;
      var a = Math.min(1, state.toast.t / 120);
      if (state.toast.t > 1300) a = Math.max(0, 1 - (state.toast.t - 1300) / 300);
      ctx.save();
      ctx.globalAlpha = a;
      var tw = Math.min(560, 40 + state.toast.text.length * 26);
      rr(C.DESIGN.w / 2 - tw / 2, DH() - 300, tw, 68, 34);
      ctx.fillStyle = 'rgba(96,64,32,0.90)'; ctx.fill();
      text(state.toast.text, C.DESIGN.w / 2, DH() - 266, 26, '#FFFFFF', 'center', '600');
      ctx.restore();
    }

    /* v0.146：不再需要「先在侧边拉伸整张底图、再由主画面 cover 盖住中间」的两段式。
     * 两套裁切口径不同（整图拉伸 vs cover 裁切）正是宽屏左右接缝的根因；
     * 现在 drawBg / renderBoot 直接按完整可视区 [x0, x0+vw] 做一次 cover 绘制。 */

    /* ---------------- 渲染 ---------------- */
    function render() {
      var w = view.w, h = view.h, dpr = view.dpr || 1;
      /* v0.62：底色由 frame() 一次性按**设备像素**铺满（含 letterbox 区），
       * 这里不再重复 fillRect —— 旧版每帧把整块屏幕填两遍，
       * dpr=3 的机器上是 2 × 10.9M 像素/帧，纯浪费填充率。 */

      // 注意：设计坐标到屏幕的 translate/scale 已在 frame() 里设好，
      // 这里**不能**再 translate/scale 一次（会变成 scale²，手机上版面缩成 1/4）。
      ctx.save();

      hits = [];
      if (state.page === 'boot') renderBoot();
      else if (state.page === 'home') renderHome();
      else if (state.page === 'levels') renderLevels();
      else if (state.page === 'play') renderPlay();

      // 浮层打开时清空页面热区，避免点穿到下层
      if (state.overlay) hits = [];
      /* v0.145：弹窗 / 按钮 / 字号 / 图标统一在这一层放大。页面层不套，
       * 拼图几何与判定坐标仍走原来的 750 设计系，手机端完全没有这笔开销。 */
      var uiOn = uiBegin();
      if (state.overlay === 'result') renderResult();
      else if (state.overlay === 'rank') renderRank();
      else if (state.overlay === 'settings') renderSettings();
      else if (state.overlay === 'auth') renderAuth();
      else if (state.overlay === 'fail') renderFail();
      else if (state.overlay === 'hint') renderHint();
      else if (state.overlay === 'qhint') renderQHint();
      else if (state.overlay === 'energy') renderEnergy();
      else if (state.overlay === 'online') renderOnline();
      else if (state.overlay === 'invite') renderInvite();
      /* v0.28：desktop 浮层已删除 */
      else if (state.overlay === 'skin') renderSkin();
      else if (state.overlay === 'buy') renderBuy();
      uiEnd(uiOn);
      /* v0.92：结算期的「持续小花流」整块删除（用户要求 ④：掉落完就消失，
       * 不要在屏幕里不断弹出）。现在只有 win() 那一刻的一轮剧本，放完即止。 */
      /* v0.55：通关彩带画在最后一层（结算面板之上），冲击力最强 */
      if (state.winFx) drawWinFx();
      uiOn = uiBegin();
      renderToast();
      uiEnd(uiOn);

      if (state.fade < 1) {
        ctx.save();
        ctx.globalAlpha = 1 - state.fade;
        ctx.fillStyle = COL.bg;
        ctx.fillRect(viewX0(), 0, viewW(), DH());
        ctx.restore();
      }
      ctx.restore();
    }

    /* ---------------- 尺寸 ---------------- */
    /* v0.31 全面屏兼容：设计稿是 750×1624（2.165:1），而 vivo X200s 这类机器是
     * 1260×2800（2.222:1）、部分机型更极端。旧版 scale 取 min(w/750, h/1624) 后
     * 把设计框垂直居中 —— 多出来的高度变成上下两条米色空白（实测 X200s 各 37 物理 px），
     * 用户截图反馈「主页顶部和尾部有空白」就是它。
     * 现在：宽度照旧决定 scale（保证排版宽度一致），竖向不再留边，
     * 用 view.dh 记录「当前屏在设计坐标系里的真实可用高度」，页面把多出来的高度吃掉。 */
    function DH() { return view.dh || C.DESIGN.h; }

    /* v0.146：宽屏可视区的设计坐标范围。
     * 竖版设计基准仍是 750×1624，但高受限的宽屏（PC / 平板）左右会多出
     * padU = ox/scale 的可见区。以前这里是「主画面按 750 cover + 侧边单独拉伸
     * 整张底图」，两套裁切对不上就在 x=0 / x=750 留下接缝。现在所有整屏图层
     * （底图 / 渐变 / 遮罩 / 过场淡入）都统一铺满 [x0, x0+vw]×[0, DH()]，
     * 底图只画一次，侧边是同一张 cover 图的自然延续，不再有接缝或漏画。 */
    function viewX0() { return view.x0 || 0; }
    function viewW() { return view.vw || C.DESIGN.w; }
    function fillViewport(color) {
      if (color !== undefined) ctx.fillStyle = color;
      ctx.fillRect(viewX0(), 0, viewW(), DH());
    }

    /* v0.145：宽屏浮层自适应。
     * v0.144 把整帧裁成 750 设计框 + 两侧 letterbox，并把底图铺进侧边，但
     * 弹窗 / 按钮 / 字号 / 图标仍固定在这 750 框里，PC 上显得缩在中间。
     * 这里只在 ox>0（高受限宽屏）时给浮层这一层一个整体缩放：绘制时统一
     * 套 uiBegin/uiEnd，命中检测用 fromUiPoint 反算回未缩放的设计坐标。
     * 手机 ox=0 → uiScale() 恒为 1，三端行为逐像素不变；uiScaleOnWide=false
     * 可一键回退到 v0.144 口径。 */
    function uiScale() {
      var R = C.RENDER || {};
      if (!R.uiScaleOnWide || !(view.ox > 0) || !(view.scale > 0)) return 1;
      var padU = view.ox / view.scale;
      var max = Math.max(1, R.uiScaleMax || 1.25);
      var pad = Math.max(1, R.uiScalePad || 120);
      return 1 + Math.min(1, padU / pad) * (max - 1);
    }
    function uiPoint(x, y) {
      var u = uiScale();
      if (u === 1) return [x, y];
      var cx = C.DESIGN.w / 2, cy = DH() / 2;
      return [cx + (x - cx) * u, cy + (y - cy) * u];
    }
    function fromUiPoint(x, y) {
      var u = uiScale();
      if (u === 1) return [x, y];
      var cx = C.DESIGN.w / 2, cy = DH() / 2;
      return [cx + (x - cx) / u, cy + (y - cy) / u];
    }
    function uiBegin() {
      var u = uiScale();
      if (u === 1) return false;
      ctx.save();
      ctx.translate(C.DESIGN.w / 2, DH() / 2);
      ctx.scale(u, u);
      ctx.translate(-C.DESIGN.w / 2, -DH() / 2);
      return true;
    }
    function uiEnd(on) { if (on) ctx.restore(); }

    /* ---------------- v0.46 顶部栈（对局页） ----------------
     * 「顶部栈」= 左上两枚余量胶囊（竖排）+ 屏幕中线的倒计时胶囊。
     * 三者的中心线都锚在同一个 y（hudAnchorY），差别只在各自的高度：
     *   · 胶囊栈：顶沿 = safeTop + topPad，总高 = topPad + rowGap + pillH
     *   · 倒计时：capH 56，居中后上下各溢出 7，仍落在胶囊栈的范围里
     * 卡纸顶（BOARD.y）必须在栈底之下留出 gapToCard，否则就是用户截图里那种
     * 「胶囊被卡纸盖掉一截」—— 而且卡纸是在 playHud 之后画的，直接压上去。 */
    function hudStackH() {
      var M = LAY.HUD_MIN;
      return (M.topPad || 0) + M.rowGap + M.pillH;
    }
    function hudAnchorY() {
      var M = LAY.HUD_MIN;
      return view.safeTop + (M.topPad || 0) + M.pillH / 2 + M.rowGap / 2;
    }

    function resize() {
      var s = env.size();
      if (!s || !(s.w > 0) || !(s.h > 0)) return;
      var dpr = env.dpr ? env.dpr() : 1;
      view.w = s.w; view.h = s.h; view.dpr = dpr;
      view.scale = Math.min(s.w / C.DESIGN.w, s.h / C.DESIGN.h);
      /* dh 只会 ≥ 设计高：宽受限（细长屏）时伸展，高受限（方屏/横屏）时保持 1624。
       * oy 恒为 0 —— 竖向从设计原点起排，不再上下留白。 */
      view.dh = Math.max(C.DESIGN.h, s.h / view.scale);
      view.ox = (s.w - C.DESIGN.w * view.scale) / 2;
      view.oy = 0;
      view.padU = view.scale > 0 ? view.ox / view.scale : 0;
      view.x0 = -view.padU;
      view.vw = C.DESIGN.w + 2 * view.padU;
      var si = env.safeInsets ? env.safeInsets() : { top: 0, bottom: 0 };
      view.safeTop = Math.max(C.SAFE.top, (si.top || 0) / view.scale);
      view.safeBottom = Math.max(C.SAFE.bottom, (si.bottom || 0) / view.scale);
      /* v0.46：卡纸顶按安全区自适应下移，**底部钉住不动**（纸只是变矮，盘面原点下移）。
       * 设计基准 208 是按 safeTop=88 定的；灵动岛机型 safeTop≈116 时再下移十几像素，
       * 保证「第二枚胶囊底 + 12」压不到卡纸顶。底部不动 → 进度条/托盘/工具栏一个都不动，
       * 而托盘里板件的散放位置是 buildSet 时按 TRAY 一次算好的，本来也动不了。 */
      var needTop = view.safeTop + hudStackH() + (LAY.HUD_MIN.gapToCard || 0);
      var nudge = Math.max(0, Math.min(BOARD_MAX_NUDGE, needTop - BASE_BOARD_Y));
      LAY.BOARD.y = BASE_BOARD_Y + nudge;
      LAY.BOARD.h = BASE_BOARD_H - nudge;
      view.boardNudge = nudge;
      /* v0.14：原生授权按钮同理，重算一次位置（不然转屏后会错位）
       * v0.90：按钮现在挂在进主页的授权浮层上 */
      if (state.overlay === 'auth') syncProfileButton();
      /* v0.145：好友榜的画布尺寸由主域按当前 view 算出；窗口一变就要让
       * 开放数据域按新 pw/ph 重开画布并重画，否则窗口变化后仍是旧尺寸，
       * 贴图会错位 / 糊掉。仅当前正停在好友榜时重发，不影响其他页。 */
      if (state.overlay === 'rank' && state.rankTab === 1 && friendOn()) {
        try { openFriendRank(true); } catch (e) { /* 子域不可用则保留旧画面 */ }
      }
      clearGrads();                  // v0.62：尺寸变了（转屏 / 分屏），按尺寸缓存的渐变作废
      clearTextW();
      state.fxParts = null;          // v0.146：宽屏拉伸后粒子按新可视区重新分布
      var cv = ctx.canvas;
      if (cv) {
        cv.width = Math.round(s.w * dpr);
        cv.height = Math.round(s.h * dpr);
        if (cv.style) { cv.style.width = s.w + 'px'; cv.style.height = s.h + 'px'; }
      }
      /* v0.144：canvas.width/height 一改，2D 上下文状态会被重置；
       * 在这里补回高质量缩放，PC 放大/缩小时照片与图标不会走低档插值。 */
      ctx.imageSmoothingEnabled = true;
      if ('imageSmoothingQuality' in ctx) {
        ctx.imageSmoothingQuality = (C.RENDER && C.RENDER.smoothing) || 'high';
      }
    }

    /* ---------------- 启动 ---------------- */
    var lastT = 0;
    var fpsAvg = 0;
    /* v0.90：低帧率判定的滞回计数器（见 frame() 里的注释） */
    var lowStreak = 0, highStreak = 0;
    /* v0.66：改用 globalThis —— 旧写法里的 root 在 factory 作用域内并不存在，
     * 只因为浏览器/微信一定有 requestAnimationFrame 短路掉它才没暴露；
     * 在任何没有 rAF 的宿主（Node 自检脚本）里会直接 ReferenceError。 */
    var rafHost = (typeof globalThis !== 'undefined' && globalThis) || null;
    var rafFn = (typeof requestAnimationFrame !== 'undefined' && requestAnimationFrame) ||
      (rafHost && rafHost.requestAnimationFrame && rafHost.requestAnimationFrame.bind(rafHost)) ||
      function (cb) { return setTimeout(function () { cb(nowMs()); }, 16); };

    function frame(ts) {
      if (!lastT) lastT = ts;
      var dt = ts - lastT;
      // 时钟回拨 / 切后台回来 / 虚拟时间跳变时 dt 可能是负数或极大值，
      // 不夹住会让计时器与动画瞬间冲爆（负数时长会算出 "-29916534:0-3"）
      if (!(dt > 0)) dt = 0;
      if (dt > 64) dt = 64;
      lastT = ts;
      /* v0.3.4 A4a 降级：平滑帧间隔 >25ms（<40fps）→ 卫星花 6→3、关自转。
       * v0.90 修「弹窗一开背景就一卡一卡」：旧版是单阈值 + 0.1 的 EMA，
       * fps 只要在 40 上下抖，lowFps 就会逐帧翻转 —— 每翻一次，
       * 粒子数就在「全量 / 减半」之间跳一次（drawFxLayer 的 step、drawHomeGlow 的 n），
       * 视觉上正是「一卡一卡」。改成带滞回的两档：
       *   连续 15 帧都慢于 26ms 才降档，连续 40 帧都快于 20ms 才升档，
       *   中间带（20~26ms）不动 —— 档位切换最多一秒一次，不会再抖。 */
      fpsAvg = fpsAvg ? fpsAvg * 0.9 + dt * 0.1 : dt;
      if (fpsAvg > 26) { lowStreak++; highStreak = 0; }
      else if (fpsAvg < 20) { highStreak++; lowStreak = 0; }
      else { lowStreak = 0; highStreak = 0; }
      if (!state.lowFps && lowStreak >= 15) { state.lowFps = true; lowStreak = 0; }
      else if (state.lowFps && highStreak >= 40) { state.lowFps = false; highStreak = 0; }
      update(dt);
      var dpr = view.dpr || 1;

      /* v0.90：撤掉 v0.62 的「静态浮层跳帧」。
       * 跳帧的代价是背景动画彻底停住 —— 粒子时钟跟着绘制走（drawFxLayer 里 F.t += dt），
       * 不画就不推进，于是 1s 心跳补画一帧时粒子跳一大步，看着就是「一卡一卡」。
       * 弹窗底下本来就是会动的主页背景（光晕呼吸 + 11s 一次的柔光扫过 + 粒子），
       * 只要弹窗做半透明遮罩，背景就必须每帧重画；省掉的那点填充率不值这个手感。 */
      state.dirty = false;
      /* v0.31：先把整块画布铺成当前皮肤的深底色，再上设计坐标系。
       * 细长屏（宽受限）时 oy=0 不会留边；方屏 / 平板（高受限）左右会有 ox>0 的边，
       * 这一层保证那些边也是游戏底色，而不是页面默认的米白色。 */
      var cv0 = ctx.canvas;
      if (cv0 && cv0.width && cv0.height) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = COL.bgDeep || COL.bg || '#0B1020';
        ctx.fillRect(0, 0, cv0.width, cv0.height);
      }
      ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * view.ox, dpr * view.oy);
      /* v0.144 保留裁剪这层保险（浮层/贴图仍不会越出可视区），边界就是完整
       * 可视区（设计框 + 两侧 padU）。v0.146 把页底图 / 遮罩 / 淡入都统一铺到这个
       * 范围里，不再有渲染在侧边之外的内容。 */
      var padU = view.padU || 0;
      ctx.save();
      ctx.beginPath();
      ctx.rect(-padU, 0, C.DESIGN.w + 2 * padU, DH());
      ctx.clip();
      render();
      ctx.restore();
      rafFn(frame);
    }

    function toDesign(cssX, cssY) {
      return [(cssX - view.ox) / view.scale, (cssY - view.oy) / view.scale];
    }

    function init() {
      /* v0.120：上线前清档必须在 loadSave 之前 —— 顺序反了，旧档已经被读进
       * state.save，后面再怎么清本地存储都晚了（内存里那份会再写回去）。 */
      state.wipeCloud = wipeEpoch();
      state.save = loadSave();
      /* v0.135：把上次榜单读回内存 —— 点开排行榜那一刻就能先摆数据，
       * 不用等云函数（冷启动后这一步尤其关键，否则第一次点开一定是空白）。 */
      rankCacheLoad();
      state.settingsFx = state.save.settings.sfx !== false;
      state.settingsBgm = state.save.settings.bgm !== false;
      state.settingsHaptics = state.save.settings.haptics !== false;   // v0.117 震动开关
      initSkin();                    // v0.5：载入存档里的皮肤配色（必须在首次渲染前）
      initQuality();                 // v0.62：按设备能力定画质档（阴影/粒子/dpr/帧率）
      /* v0.31：首次升级时把当前设置落成全局键（此后两套玩法共用一份）。
       * 放在 initSkin 之后：确保默认「几何轻舞」已经被 loadSave 写进 state.save。 */
      saveVisual();
      applyAudio();
      /* v0.14：先用本地缓存的昵称头像起步（不闪、断网也有名字），再等云端覆盖 */
      if (state.save.profile) applyProfile(state.save.profile, false);
      if (profileOn() && PROFILE.restore) {
        try { PROFILE.restore(state.save.profile || null); } catch (e) {}
      }
      if (profileOn() && PROFILE.onChange) {
        /* 平台层异步变化（已授权用户静默刷新到头像、或授权成功后回调）
         * v0.90：原生授权按钮点成功后也走这条路 —— 授权到手就把授权浮层收掉。 */
        PROFILE.onChange(function (p) {
          applyProfile(p);
          /* v0.142：原生授权按钮点成功后走这条 —— 从榜单进来就回榜单，否则回主页 */
          if (state.me.auth && state.overlay === 'auth') {
            state.overlay = state.authBackToRank ? 'rank' : null;
            state.authBackToRank = false;
            hideProfileButton();
          }
          syncProfileButton();
        });
      }
      /* v0.65：头像图加载完成要立刻重绘。榜单有 7~8 个远端头像，
       * 旧版只能等 1s 保底重画时集体补上 —— 打开榜单头一秒全是"首字头像"，
       * 然后整块闪一下全变真头像，体感又是一次卡顿。 */
      if (profileOn() && PROFILE.onImg) {
        try { PROFILE.onImg(function () { state.dirty = true; }); } catch (e) {}
      }
      /* v0.65：好友榜开放数据域画完会回传名次（主域据此填「我的名次」常驻卡） */
      if (env.friend && env.friend.onRank) {
        try { env.friend.onRank(function (info) { applyFriendRankInfo(info); }); } catch (e) {}
      }
      /* 此前授权过的人：启动时静默刷新一次昵称头像（换头像能跟上），没授权的不打扰 */
      if (profileOn() && PROFILE.boot) { try { PROFILE.boot(); } catch (e) {} }
      resize();
      env.bindInput(function (type, cssX, cssY) {
        state.dirty = true;            // v0.62：有输入就立刻重画（静态浮层可能正处于跳帧状态）
        var d = toDesign(cssX, cssY);
        if (type === 'down') onDown(d[0], d[1]);
        else if (type === 'move') onMove(d[0], d[1]);
        else if (type === 'up') onUp(d[0], d[1]);
        else { state.activePointer = false; state.drag = null; state.press = null; state.lastTap = null; }
      });
      /* v0.9：云登录（拿 openid / 建档）→ 拉云端存档做合并。
       * 任何一步失败只影响「跨设备同步 + 排行榜」，本地存档照常玩。 */
      if (cloudOn()) {
        state.net.on = true;
        CLOUD.init(function (err, info) {
          if (err) {
            state.net.err = (err && err.msg) || String(err);
            state.net.ready = false;
            return;
          }
          state.net.nick = (info && info.nick) || '';
          /* v0.130：好友榜的身份键。开放数据域里「好友那条」带 openid，
           * 「我」这条是主域发过去的 —— 不带 openid 时只能靠昵称/头像猜，
           * 玩家改过昵称或换过头像就认不出自己，于是「我」在榜上出现两次。
           * 这里只用于比对，不参与展示、不落盘。 */
          state.net.openid = (info && info.openid) || '';
          state.net.ready = true;
          /* v0.14：云端的资料优先（换设备也认这个名），但有个例外——
           * 云端还是系统化名（src=auto），本地却已经是玩家自己起的名，就别把人家改回去。 */
          if (info && (info.nick || info.avatar)) {
            var remote = {
              nick: info.nick || '', avatar: info.avatar || '',
              src: info.src || 'auto', auth: !!info.auth
            };
            var keepLocal = (state.me.src === 'custom' || state.me.src === 'wx') && remote.src === 'auto';
            if (!keepLocal) applyProfile(remote, 'local');
          }
          /* v0.120：清档要**先清云端、再拉云端** —— 顺序反了，cloudPull 一合并
           * 就把刚抹掉的旧档又搬回本地，白清一遍。 */
          var afterLogin = function (allowPull) {
            if (allowPull && C.CLOUD.pullOnBoot) cloudPull();
            /* v0.111：登录成功就把真实邀请人数拉下来（顺带补发达标档位），
             * 并把「我已通关 ≥4 关」这件事上报一次 —— 被邀请的人换设备后也能补上报。 */
            inviteSync();
            maybeReportInvite();
            if (state.inviteCodeToBind) bindInvite(state.inviteCodeToBind);
          };
          if (state.wipeCloud && CLOUD.reset) {
            CLOUD.reset(function (err) {
              if (!err) {
                state.wipeCloud = false;
                rawSet(WIPE_PENDING, '');
              }
              /* 云端没清成功就别拉（拉了等于把旧档搬回来），标记留着下次启动再补 */
              afterLogin(!err);
            });
          } else {
            if (state.wipeCloud) { state.wipeCloud = false; rawSet(WIPE_PENDING, ''); }
            afterLogin(true);
          }
        });
      }
      if (env.onHide) env.onHide(function () {
        /* v0.26：切后台/切小程序前先落一份续玩快照 —— 被系统回收也不丢进度。
         * 必须在 running=false 之前，否则 saveResume() 会以为这局已经结束。 */
        saveResume();
        state.running = false;
        /* v0.15：切后台停表 + 落一次盘（onlineSec 不 persist 到云端，只写本地） */
        onlineSync();
        state.onlineMark = 0;
        state.onlineSaveT = 0;
        writeLocal(true);            // 只记时长，不动 updatedAt
      });
      if (env.onShow) env.onShow(function () {
        /* v0.131：**恢复条件不能再带 `!state.overlay`**。
         * 用户 12/13 第 4/5/6 条报的是同一件事，复现路径只有三步：
         *   ① 对局中点提示 → 面板（overlay='hint'）→「看视频换提示」；
         *   ② 激励视频是真原生广告，播放期间 onHide 触发（running=false）；
         *   ③ 广告结束 onShow —— 此刻 overlay 还是 'hint'，旧条件把它挡在门外，
         *      running 永远停在 false。
         * 后果是三连：倒计时不再走（界面停在 03:00 不动）、松手不再判定
         * （拼对了也一声不吭）、返回时 saveResume 被 `!running` 拒绝（暂存丢失）。
         * running 的语义只是「这一局的时间在走」，本来就不该由浮层决定 ——
         * 「浮层打开时不计时」由 update 里那行 `!state.overlay` 负责。 */
        if (state.page === 'play' && !state.win && state.timeLeft > 0) state.running = true;
        /* v0.15：回前台重新起表（第一次进游戏时 mark 由 init 末尾设置） */
        state.onlineMark = Date.now();
        lastT = 0;
      });
      /* v0.15：起表。老存档没有 onlineDay，这里会顺手清零并从 0 开始累计 */
      onlineRoll();
      /* v0.36：把「今天的全局在线状态」立刻落一次盘（含首次播种 / 跨天清零），
       * 之后每 15 秒由 onlineTick 续写；不动 updatedAt，避免误判云端新旧。 */
      writeLocal(true);
      publishFriend();          // v0.18：启动先写一次好友榜数据（未授权也能写，只是没资料）
      state.onlineMark = Date.now();
      lastT = 0;
      frame(nowMs());
    }

    return {
      init: init,
      /* v0.77：启动页 —— 平台层边加载边回报进度，全部就绪后调 bootDone() */
      setBoot: setBoot, bootDone: bootDone, bootTap: bootTap,
      resize: resize,
      state: state,
      /* v0.62：平台层在 wx.onMemoryWarning 时调用；quality 供验收读档位 */
      trimMemory: trimMemory,
      /* v0.105：分享图版式由 core 画（平台层只给一块离屏画布 + 导出临时文件）。
       * 放在顶层而不是 _debug 里 —— 这是产品路径（分享），不是验收钩子。 */
      paintShareCard: paintShareCard,
      /* v0.140：作品卡底图上的动态图案也由 core 画，平台层只管合成和导出。 */
      paintSharePuzzle: paintSharePuzzle,
      /* v0.141：作品卡底部「用时 / 星数」也由 core 画，平台层只管合成和导出。 */
      paintShareFooter: paintShareFooter,
      /* v0.111：平台层把分享链接里的 ?iv= 码交进来（启动 / onShow 各一次），
       * core 负责和云端建关系。放在顶层而不是 _debug 里 —— 这是产品路径。 */
      bindInvite: bindInvite,
      /* v0.118：分享卡直达关卡。平台层把启动参数 lv / s 交进来，
       * core 负责切数据集 + 开这一关。同样是产品路径，不是验收钩子。 */
      openSharedLevel: openSharedLevel,
      _debug: { judgeNow: judgeNow, setupLevel: setupLevel, useSet: useSet, win: win,
        /* v0.55：拖动链路（软吸附 / 落位反馈）验收要直接驱动指针事件 */
        onDown: onDown, onMove: onMove, onUp: onUp,
        w2d: w2d, h2d: h2d, runJudge: runJudge,
        /* v0.80：验收要按**当前页**主动画一帧，然后检查画了哪些图/哪些矩形。
         * frame() 里的 translate/scale 由平台层负责，这里直接调 render() 拿到的是
         * 750 设计坐标下的绘制指令 —— 正好用来断言「进度条画进槽里」「光斑没画」。 */
        render: render,
        /* v0.66：白纸模式的自动判定走 Date.now 冷却 + 600ms 静置，
         * 无头验收没法真等，直接把这步暴露出来让脚本同步驱动（force=true 跳过冷却）。 */
        autoJudge: function () { autoJudge(true); },
        /* v0.52：提示选块 / 槽位占用判断（同形状板互换的验收要直接驱动这两个） */
        pickHint: pickHintPiece, slotCovered: slotCovered, useHint: useHint,
        /* v0.66：白纸模式的选块逻辑（按上次判定的 worstPiece / 摊着的板），
         * 老的 pickHint 是「按空槽位挑」，自由拼里没有槽位 */
        pickFreeHint: pickFreeHintPiece,
        handleAt: handleDesign,   // v0.3.2 B1：测试用，返回手柄圆心的设计坐标
        /* v0.5：经济/体力/倒计时/皮肤的工具函数，供 verify_v05 直接驱动 */
        fireBtn: fireBtn, syncEnergy: syncEnergy, onlineClaim: onlineClaim,
        applySkin: applySkin, grantFreeEnergy: grantFreeEnergy,
        doRevive: doRevive,
        /* v0.99：结算页「10 倍奖励」的直接入口（验收 / 截图要给翻倍动画定格） */
        grantWinAdMul: grantWinAdMul,
        /* v0.105：分享图由 core 自己画（5:4 作品卡）—— 平台层只提供一块离屏画布，
         * 版式与配色都留在这里，免得两端各画一版走形。 */
        paintShareCard: paintShareCard, paintSharePuzzle: paintSharePuzzle,
        paintShareFooter: paintShareFooter, sharePattern: sharePattern,
        reviveLeft: reviveLeft, reviveMax: reviveMax,
        /* v0.100：提示面板「免费一次」的额度（每关 1 次） */
        hintAdLeft: hintAdLeft, hintAdMax: hintAdMax,
        /* v0.100：教学演示卡的几何（验收要确认卡片落在画布中央、且不压题目卡） */
        tutStageGeo: tutStageGeo, tutDemoIdx: tutDemoIdx,
        /* v0.35：本关看视频额度（提示/结算翻倍 合计 3 次；v0.99 起复活不占此额度） */
        adLvLeft: adLvLeft, adLvLimit: adLvLimit, adStart: adStart, adFinish: adFinish,
        /* v0.27：三类视觉风格切换，供截图/验收直接驱动 */
        applyBgFx: applyBgFx, applyPieceStyle: applyPieceStyle, applySfxStyle: applySfxStyle,
        /* v0.62：画质档位（验收要按设备档位验证阴影/粒子/dpr 降级） */
        initQuality: initQuality, qualityTiers: QUALITY,
        /* v0.41：邀请有礼（累计人数 / 8 档阶梯）—— 供 verify_v041 直接驱动 */
        doInviteShare: doInviteShare, inviteGrant: inviteGrant,
        inviteHasNews: inviteHasNews, inviteNextTier: inviteNextTier,
        inviteSync: inviteSync, bindInvite: bindInvite, maybeReportInvite: maybeReportInvite,
        /* v0.118：分享卡直达关卡的验收钩子（启动页待办 / 收尾落点都要能驱动） */
        openSharedLevel: openSharedLevel, bootLanding: bootLanding,
        inviteApplyCount: inviteApplyCount, inviteTiers: C.INVITE.tiers,
        /* v0.42：邀请面板的滑动手势 —— 验收脚本用它模拟「按住 → 拖动 → 松手」 */
        setInviteScroll: setInviteScroll,
        onDown: onDown, onMove: onMove, onUp: onUp,
        /* v0.50：磁吸/判定验收用 —— 直接驱动一次吸附，绕开「手指命中哪块板」的干扰 */
        snapPiece: snapPiece, piecePoly: piecePoly,
        /* v0.117：近场贴合与重叠吸附分开暴露 —— 验收要分别断言
         * 「22 单位内会吸」「22 单位外只有重叠吸附能动手」。 */
        snapNearFree: snapNearFree, snapOnOverlap: snapOnOverlap,
        tierRewards: tierRewards,
        /* v0.39：皮肤解锁（巧币买断）—— 供 verify_v039 直接驱动与断言 */
        pickSkinItem: pickSkinItem, buySkinItem: buySkinItem,
        itemPrice: itemPrice, ownsItem: ownsItem, itemLocked: itemLocked,
        grantItem: grantItem, loadShop: loadShop, seedShop: seedShop, shopKey: SHOP_KEY,
        /* v0.15：在线奖励（6 档 / 每日 0 点清零）与查找道具 */
        onlineSecNow: onlineSecNow, onlineTierList: onlineTierList,
        onlineClaimCount: onlineClaimCount, onlineClock: onlineClock,
        onlineSync: onlineSync, useHintItem: useHintItem, onlineTick: onlineTick,
        /* v0.36：全局在线状态（跨数据集共用），供 verify_v036 直接驱动 */
        onlineKey: ONLINE_KEY, loadOnline: loadOnline, writeOnline: writeOnline,
        applyOnlineTo: applyOnlineTo,
        timeLimitOf: timeLimitOf, heartsOf: heartsOf, totalStars: totalStars,
        /* v0.31：主页自适应布局（细长屏底部锚定）—— 验收脚本据此取点击坐标 */
        homeLayout: homeLayout, designH: DH,
        /* v0.145：宽屏浮层缩放系数也交给验收脚本，避免用 ctx.scale 记录
         * 反推（图标本身就会 scale）。 */
        uiScale: uiScale, uiPoint: uiPoint, fromUiPoint: fromUiPoint,
        /* v0.9：云同步 / 榜单，供 verify_v09 直接驱动
         * （v0.33：banner 相关的 adRect/syncBanner 已随广告位移除） */
        cloudPush: cloudPush, cloudPull: cloudPull, cloudRank: cloudRank,
        openRank: openRank, netText: netText, go: go,
        /* v0.18：页签缓存 / 好友榜 / 连胜口径，供 verify_v18 直接驱动 */
        selectRankTab: selectRankTab, rankData: rankData, myStats: myStats,
        weekStats: weekStats, recordWeekWin: recordWeekWin,
        /* v0.135：缓存桶键固定成页签号，跨周作废改由 rankCacheOf 判 d.weekKey（验收脚本要驱动） */
        rankCacheKey: rankCacheKey, rankCacheOf: rankCacheOf,
        /* v0.119：榜单滚动与星数分档的验收钩子 */
        rankView: rankView, rankMaxScroll: rankMaxScroll, setRankScroll: setRankScroll,
        starTierIdx: starTierIdx, starTierInk: starTierInk, starTierKey: starTierKey,
        weekKeyCN: weekKeyCN, dayKeyCN: dayKeyCN,
        applyFriendRankInfo: applyFriendRankInfo, rankCountdown: rankCountdown,
        friendStats: friendStats, publishFriend: publishFriend, friendOn: friendOn,
        openFriendRank: openFriendRank, failLevel: failLevel,
        /* v0.135：好友榜贴图框（设备像素矩形）也交给验收脚本 —— 定位「双比例二次采样」那条回归 */
        friendBlit: friendBlit,
        /* v0.19：连胜口径（段内去重）直接驱动 —— 放弃 / 复活 / 通关 三条路径 */
        giveUp: giveUp,
        /* v0.24：把当前帧的点击热区表交出去，供 verify_v24 校验"按钮是否同一排 / 是否重叠" */
        hitList: function () { return hits.slice(); },
        /* v0.21：教学步骤 / 跳过，供 verify_v21 直接断言 */
        tutStep: tutStep, tutSkip: tutSkip,
        /* v0.26：中途续玩 —— 快照的存 / 取 / 清，供 verify_v26 直接驱动 */
        saveResume: saveResume, takeResume: takeResume, clearResume: clearResume,
        openLevel: openLevel, isTutLevel: isTutLevel,
        /* v0.26：直接跑一次判定 —— verify_v26 要用它触发"真的通关" */
        runJudge: runJudge,
        mergeSave: mergeSave, collectCloud: collectCloud,
        /* v0.14：玩家资料 —— 供 verify_v14 直接驱动（授权 / 改名 / 云端覆盖） */
        meNick: meNick, applyProfile: applyProfile, profileStateText: profileStateText,
        /* v0.142：缓存作废函数直接给验收脚本，断言「授权后三榜缓存清空」 */
        invalidateRankCaches: invalidateRankCaches,
        requestProfile: requestProfile, renameProfile: renameProfile,
        syncProfileButton: syncProfileButton, hideProfileButton: hideProfileButton,
        profileCanAuth: profileCanAuth, drawAvatar: drawAvatar,
        get LEVELS() { return LEVELS; }, get slots() { return SLOT_POS; },
        get dataset() { return DS; }, get setKey() { return state.setKey; },
        get COLORS() { return COL; },
        /* v0.49：配色对比度工具 —— verify_v049 用它直接算「字色 vs 内容面」的
         * WCAG 对比度，而不是靠截图肉眼判断深浅。 */
        rgbOf: rgbOf, relLum: relLum, contrastOf: contrastOf, bestInk: bestInk,
        inkOnSurface: inkOnSurface,
        get saveKey() { return SAVE_KEY; }, buildSet: buildSet,
        /* v0.6：品牌 / 主页版式 / 持续小花流，供 verify_v06 直接断言 */
        get BRAND() { return C.BRAND; },
        /* v0.31：homeLayout 由「设计基准对象」改成「运行时坐标函数」——
         * 底部锚定后位置随屏高变化，旧的固定值会点到空气（见上方 homeLayout）。 */
        /* v0.92：flowerStream / drawWinStreamAt 已随「持续花流」一起删除 */
        petalCount: function () { return state.petalScene ? state.petalScene.petals.length : 0; },
        /* v0.105：分享图版式由 core 画（平台层只给一块离屏画布）。
         * 放在顶层而不是 _debug 里 —— 这是产品路径（分享），不是验收钩子。 */
        paintShareCard: paintShareCard, paintSharePuzzle: paintSharePuzzle,
        paintShareFooter: paintShareFooter, sharePattern: sharePattern }
    };
  };
});
