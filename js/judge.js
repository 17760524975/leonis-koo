/* 四巧板 · 判定（栅格覆盖率 + 逐对重叠粗筛）
 * 纯计算，不依赖渲染/平台 API。坐标系 1000×1000。
 *
 * 实现要点：
 *   - 250×250 格（每格 4 单位），每格内部用 4×4 子采样得到 0~1 的覆盖率（抗锯齿）
 *   - 用扫描线填充，避免 62500 格 × 4 块的点包含测试（比逐格采样快一个量级）
 *   - 同一 buffer 同时累计「覆盖计数」和「覆盖到该格的板 id 位掩码」，
 *     一次遍历即得到覆盖率、溢出面积与重叠对
 */
(function (root, factory) {
  var G = root.TANGRAM_GEOM;
  if (!G && typeof require !== 'undefined') G = require('./geom.js');
  var J = factory(G);
  root.TANGRAM_JUDGE = J;
  if (typeof module !== 'undefined' && module.exports) module.exports = J;
})(typeof window !== 'undefined' ? window : globalThis, function (G) {
  'use strict';

  var BOARD = 1000;      // 逻辑坐标系边长
  var CELLS = 250;       // 栅格数
  var SUB = 4;           // 每格子采样数（每轴）
  var CELL = BOARD / CELLS;      // 4
  var SUBP = BOARD / (CELLS * SUB);  // 1

  /* 扫描线：把多边形栅格化进 cellCnt / cellBits
   * pieceBit 为 0 表示只算目标轮廓（不写位掩码）
   */
  function rasterize(poly, cellCnt, cellBits, pieceBit, mode) {
    var n = poly.length;
    var SUBROWS = CELLS * SUB;      // 1000
    for (var j = 0; j < SUBROWS; j++) {
      var y = (j + 0.5) * SUBP;
      var xs = [];
      for (var i = 0; i < n; i++) {
        var p = poly[i], q = poly[(i + 1) % n];
        if ((p[1] <= y && q[1] > y) || (q[1] <= y && p[1] > y)) {
          var t = (y - p[1]) / (q[1] - p[1]);
          xs.push(p[0] + t * (q[0] - p[0]));
        }
      }
      if (xs.length < 2) continue;
      xs.sort(function (a, b) { return a - b; });
      var cellRow = (j / SUB) | 0;
      for (var k = 0; k + 1 < xs.length; k += 2) {
        var xa = xs[k], xb = xs[k + 1];
        if (xb <= xa) continue;
        var i0 = Math.ceil(xa / SUBP - 0.5);
        var i1 = Math.ceil(xb / SUBP - 0.5) - 1;
        if (i0 < 0) i0 = 0;
        if (i1 > CELLS * SUB - 1) i1 = CELLS * SUB - 1;
        for (var s = i0; s <= i1; s++) {
          var cellCol = (s / SUB) | 0;
          var idx = cellRow * CELLS + cellCol;
          if (mode === 'target') {
            if (cellCnt[idx] < 255) cellCnt[idx]++;
          } else if (mode === 'hole') {
            if (cellCnt[idx] > 0) cellCnt[idx]--;
          } else {
            if (cellCnt[idx] < 250) cellCnt[idx]++;
            if (pieceBit) cellBits[idx] |= pieceBit;
          }
        }
      }
    }
  }

  function Judge() {
    this.cellCnt = new Uint8Array(CELLS * CELLS);
    this.cellBits = new Uint8Array(CELLS * CELLS);
    this.multi = new Uint8Array(CELLS * CELLS);
    this.targetFrac = new Uint8Array(CELLS * CELLS);
    this.targetTotal = 0;
    /* v0.50：单块「越界」度量用的临时缓冲（测一块板有多少面积落在轮廓外） */
    this.one = new Uint8Array(CELLS * CELLS);
  }

  /* 设置目标轮廓（每关一次）。outline 为 1000 坐标系多边形；
   * holes 可选，为该轮廓内部需要挖掉的孔（如字母 A/P 的内孔）。
   */
  Judge.prototype.setTarget = function (outline, holes) {
    var t = new Uint8Array(CELLS * CELLS);
    rasterize(outline, t, null, 0, 'target');
    if (holes && holes.length) {
      for (var hi = 0; hi < holes.length; hi++) rasterize(holes[hi], t, null, 0, 'hole');
    }
    this.targetFrac = t;
    var total = 0;
    for (var i = 0; i < t.length; i++) total += t[i];
    this.targetTotal = total;
  };

  /* v0.50：单块「越界」度量 —— 这块板有多少子采样落在目标轮廓内。
   * 返回 outside 为「露在轮廓外的比例」（0 = 整块都在剪影里）。
   *
   * 为什么需要它：v0.49 之前通关只看整体像素覆盖率（≥99%）。
   * 七巧板的板边都在 45° 网格上，接缝落在子采样中心时天然会漏掉一条细缝，
   * 于是「视觉上明明拼好了」却卡在 98~99%，再也上不去 —— 这是普遍的最后一格问题。
   * 改成逐块度量后，判定口径变成玩家能理解的那句话：
   * 「每一块都完整落在图案里，且互不压叠」= 拼成功。
   */
  Judge.prototype.measure = function (poly) {
    var one = this.one, tf = this.targetFrac;
    one.fill(0);
    rasterize(poly, one, null, 0, 'piece');
    var total = 0, inside = 0;
    for (var c = 0; c < one.length; c++) {
      var n = one[c];
      if (!n) continue;
      if (n > SUB * SUB) n = SUB * SUB;
      total += n;
      if (tf[c]) inside += n * (tf[c] / (SUB * SUB));
    }
    var area = Math.abs(polySignedArea(poly));
    if (!total) return { outside: 1, inside: 0, samples: 0, area: area };
    return {
      outside: 1 - inside / total,
      inside: inside / total,
      samples: total,
      area: area
    };
  };

  function polySignedArea(poly) {
    var a = 0;
    for (var i = 0; i < poly.length; i++) {
      var p = poly[i], q = poly[(i + 1) % poly.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return a * 0.5;
  }

  /* 判定。polys = [[poly, pieceIndex], ...]（只传已放上拼图区的板）
   * 返回 { coverage, overflow, overlapPairs, pieces }
   *   coverage   目标轮廓被覆盖的比例（0~1）
   *   overflow   覆盖值超过 1 的面积 / 目标面积
   *   overlapPairs 有交叠的板序号对
   *   pieces     逐块的 { outside }（与入参同序，v0.50 起作为通关主口径）
   */
  Judge.prototype.judge = function (polys) {
    var cnt = this.cellCnt, bits = this.cellBits, multi = this.multi;
    cnt.fill(0); bits.fill(0); multi.fill(0);
    /* 板数参数化（v0.3 Phase 0）：不再写死 4 块。
     * cellBits 是 Uint8Array，位掩码 1<<pieceIndex 最多到 bit7（1<<7=128），
     * 因此数据集板数 N 不得超过 8（七巧板 7 块 → bit0..6，安全）。
     * N 取本轮实际出现的最大板序号 +1，四巧板全放时仍是 4，逻辑与旧版逐位一致。 */
    var nPieces = 0;
    for (var i = 0; i < polys.length; i++) {
      var pi = polys[i][1];
      if (pi < 0 || pi > 7) throw new Error('judge: pieceIndex 超出 Uint8 位掩码范围 0..7');
      if (pi + 1 > nPieces) nPieces = pi + 1;
      rasterize(polys[i][0], cnt, bits, 1 << pi, 'piece');
    }
    if (nPieces > 8) nPieces = 8;
    var tf = this.targetFrac;
    var coverNum = 0, overNum = 0, total = this.targetTotal;
    var FULL = SUB * SUB;
    for (var c = 0; c < cnt.length; c++) {
      var n = cnt[c];
      if (n === 0) continue;
      if (tf[c] > 0) coverNum += n < FULL ? n : FULL;
      if (n > FULL) overNum += n - FULL;
      var b = bits[c];
      if (b && (b & (b - 1))) multi[c] = 1;
    }
    /* 腐蚀一次再统计「真重叠」：
     * 两块板拼在一起时，接缝恰好压在子采样中心上会出现 1 子格宽的重复计数，
     * 那是量测噪声，不是玩家把两块压在一起了。要求重叠区 4 邻域也都是重叠，
     * 只有成片的重叠才算 —— 玩家真的压在一起时重叠区远大于 1 子格。
     */
    var pairMap = {};
    for (var y = 1; y < CELLS - 1; y++) {
      for (var x = 1; x < CELLS - 1; x++) {
        var idx = y * CELLS + x;
        if (!multi[idx]) continue;
        if (!multi[idx - 1] || !multi[idx + 1] || !multi[idx - CELLS] || !multi[idx + CELLS]) continue;
        var bb = bits[idx];
        for (var a = 0; a < nPieces; a++) {
          if (!(bb & (1 << a))) continue;
          for (var d = a + 1; d < nPieces; d++) {
            if (bb & (1 << d)) pairMap[a + '-' + d] = (pairMap[a + '-' + d] || 0) + 1;
          }
        }
      }
    }
    var pairs = [];
    for (var k in pairMap) pairs.push({ key: k, cells: pairMap[k] });
    pairs.sort(function (p, q) { return q.cells - p.cells; });
    return {
      coverage: total > 0 ? coverNum / total : 0,
      overflow: total > 0 ? overNum / total : 0,
      overlapPairs: pairs
    };
  };

  /* ==================================================================
   * v0.66 自由拼（白纸）判定 —— FreeJudge
   *
   * 与上面 Judge 的根本区别：
   *   1. 目标不是关卡 outline，而是「全部板件的并集」。67 关里舞者章的
   *      outline 比 7 块板总面积大 3.4%~7.5%，拿它当目标，玩家一块不差地
   *      摆出标准解也会有 5% 的缺口，永远判不过。
   *   2. 位置完全自由：双方都先按「面积质心」平移到画布中心再栅格化，
   *      玩家把图形放在纸的任何角落，判定结果都一样。
   *   3. 判定量是一个标量：轮廓对称差面积 / 目标面积。逐块位姿只用来
   *      给失败理由，不参与通过与否 —— 否则会误杀合法的另一种拼法
   *      （实测有两关「两块大三角互换」仍是正确拼法，逐块对位会判错）。
   *   4. 只有 diff 超阈值时才去试整幅 90/180/270 与镜像，用来把
   *      「方向错了」和「拼错了」分开，而不是笼统说「不对」。
   * ================================================================== */

  var FFULL = SUB * SUB;      // 每格满覆盖 = 16 个子采样

  /* 并集栅格化：多块板累加进同一张缓冲，上限 FFULL（区别于 Judge 的 255） */
  function rasterUnion(polys, buf) {
    buf.fill(0);
    var SUBROWS = CELLS * SUB;
    for (var k = 0; k < polys.length; k++) {
      var poly = polys[k];
      if (!poly || poly.length < 3) continue;
      var n = poly.length;
      for (var j = 0; j < SUBROWS; j++) {
        var y = (j + 0.5) * SUBP;
        var xs = [];
        for (var i = 0; i < n; i++) {
          var p = poly[i], q = poly[(i + 1) % n];
          if ((p[1] <= y && q[1] > y) || (q[1] <= y && p[1] > y)) {
            xs.push(p[0] + (y - p[1]) / (q[1] - p[1]) * (q[0] - p[0]));
          }
        }
        if (xs.length < 2) continue;
        xs.sort(function (a, b) { return a - b; });
        var row = (j / SUB) | 0;
        for (var m = 0; m + 1 < xs.length; m += 2) {
          if (xs[m + 1] <= xs[m]) continue;
          var i0 = Math.ceil(xs[m] / SUBP - 0.5);
          var i1 = Math.ceil(xs[m + 1] / SUBP - 0.5) - 1;
          if (i0 < 0) i0 = 0;
          if (i1 > CELLS * SUB - 1) i1 = CELLS * SUB - 1;
          for (var s = i0; s <= i1; s++) {
            var idx = row * CELLS + ((s / SUB) | 0);
            if (buf[idx] < FFULL) buf[idx]++;
          }
        }
      }
    }
    return buf;
  }

  function sumBuf(buf) {
    var t = 0;
    for (var i = 0; i < buf.length; i++) t += buf[i];
    return t;
  }

  /* 面积加权质心（不是 bbox 中心）—— 板件形状不规则时 bbox 中心会偏 */
  function faceCentroid(polys) {
    var A = 0, cx = 0, cy = 0;
    for (var i = 0; i < polys.length; i++) {
      var p = polys[i];
      if (!p || p.length < 3) continue;
      var a = G.area(p);
      if (a <= 0) continue;
      var c = G.centroid(p);
      A += a; cx += c[0] * a; cy += c[1] * a;
    }
    if (A <= 0) return [BOARD / 2, BOARD / 2];
    return [cx / A, cy / A];
  }

  function shiftPolys(polys, dx, dy) {
    var out = new Array(polys.length);
    for (var i = 0; i < polys.length; i++) {
      var p = polys[i], q = new Array(p.length);
      for (var j = 0; j < p.length; j++) q[j] = [p[j][0] + dx, p[j][1] + dy];
      out[i] = q;
    }
    return out;
  }
  function rotPolys(polys, deg) {
    var a = deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    var cx = BOARD / 2, cy = BOARD / 2;
    var out = new Array(polys.length);
    for (var i = 0; i < polys.length; i++) {
      var p = polys[i], q = new Array(p.length);
      for (var j = 0; j < p.length; j++) {
        var x = p[j][0] - cx, y = p[j][1] - cy;
        q[j] = [cx + x * ca - y * sa, cy + x * sa + y * ca];
      }
      out[i] = q;
    }
    return out;
  }
  function mirPolys(polys) {
    var cx = BOARD / 2;
    var out = new Array(polys.length);
    for (var i = 0; i < polys.length; i++) {
      var p = polys[i], q = new Array(p.length);
      for (var j = 0; j < p.length; j++) q[j] = [2 * cx - p[j][0], p[j][1]];
      out[i] = q;
    }
    return out;
  }

  /* 二值掩码的方形膨胀（可分离：先横后纵），r 以格为单位。
   * 用途见 _diff —— 把「差几条边」和「真拼错」分开。 */
  function dilateMask(src, r) {
    var out = new Uint8Array(CELLS * CELLS);
    var tmp = new Uint8Array(CELLS * CELLS);
    var x, y, k, m, x0, x1, y0, y1;
    for (y = 0; y < CELLS; y++) {
      var row = y * CELLS;
      for (x = 0; x < CELLS; x++) {
        m = 0; x0 = x - r; if (x0 < 0) x0 = 0; x1 = x + r; if (x1 > CELLS - 1) x1 = CELLS - 1;
        for (k = x0; k <= x1; k++) if (src[row + k]) { m = 1; break; }
        tmp[row + x] = m;
      }
    }
    for (y = 0; y < CELLS; y++) {
      y0 = y - r; if (y0 < 0) y0 = 0; y1 = y + r; if (y1 > CELLS - 1) y1 = CELLS - 1;
      for (x = 0; x < CELLS; x++) {
        m = 0;
        for (k = y0; k <= y1; k++) if (tmp[k * CELLS + x]) { m = 1; break; }
        out[y * CELLS + x] = m;
      }
    }
    return out;
  }

  function FreeJudge() {
    this.targ = new Uint8Array(CELLS * CELLS);
    this.cand = new Uint8Array(CELLS * CELLS);
    this.one = new Uint8Array(CELLS * CELLS);
    this.mask = new Uint8Array(CELLS * CELLS);
    this.targDil = null;
    this.candDil = new Uint8Array(CELLS * CELLS);
    this.targTotal = 0;
    this.targPolys = [];
    /* v0.74：容差带（格）。见 _diff 注释 —— 手摆误差是「沿边的一条细缝」，
     * 不是「多出来一块」，用带子把它忽略掉，才不会把拼对的判成没拼对。
     * 1 格 = 4 世界单位（config.FREE.bandCells 会覆盖这里）。 */
    this.bandCells = 2;
    /* 原始对称差的上限：带子只管细缝，形状整体不对时必须还判错 */
    this.rawCapDiff = 0.25;
    /* v0.78：逐块「离家距离」上限（单位＝这块板边长的倍数）。
     *
     * 为什么光看并集不够：并集是面积加权的，最小的那块板只占图案 6%。
     * 玩家把一块板搬到别处、再让它压到邻板上，并集形状几乎不变（实测对称差 2.31%，
     * 低于 3% 的通过线），但画面上明明缺了一块、还叠着好几层 —— 用户录屏里就是这种
     * 「根本没拼出图案却直接通关」。面积指标天生看不见单块错误。
     *
     * 这个量对每块板单独算：在目标板里找跟自己重合最多的那块当「家」，
     * 量两者面积质心的距离，除以 sqrt(这块板面积) 归一化 —— 也就是「偏了几个自己」。
     * 实测（103 关）：合法手摆 ±0.10u 最大 0.153、±0.15u 最大 0.229、带 ±4° 最大 0.153；
     * 漏放/错放一块 ≥ 0.75。取 0.40 两侧都有余量。 */
    this.homeTol = 0.40;
    /* v0.84：单块「越出轮廓」的比例上限 —— 另一条通过路径的门槛（见 judge 里的 ok）。
     *
     * 为什么需要第二条路径：v0.78 的「逐块归位」默认一关只有一个标准解，可是
     * 七巧板的长方形、正方形这类剪影本来就有好几种合法分割。玩家用另一种拼法
     * 拼出来，剪影严丝合缝（并集 diff 常常正好是 0），却因为每一块都不在题库解
     * 的位置上被判「这块不在这里走」—— 用户 12 月 2 日的反馈就是第 5 关长方形。
     *
     * 几何上正确的口径是**面积守恒**：target 就是七块摆好后的并集、七块互不重叠，
     * 所以轮廓面积 ≡ 七块面积和。玩家只要
     *   ① 每块都落在轮廓内（越界比例小）
     *   ② 并集覆盖轮廓（diff ≤ pass）
     * 就必然铺满且互不重叠 —— 不管内部怎么分割，都是合法解。
     * 反过来说，三种错法都漏不掉：漏一块 → 覆盖差 1/16；戳出剪影 → ① 不成立；
     * 把一块压在邻块上凑轮廓（v0.78 那盘）→ 那块整体偏出去，① 实测越界 29%。
     *
     * 12% 的取值：标准解 0%，手摆 ±0.15u 最大 5%，v0.78 那盘 29%。 */
    this.inTol = 0.12;
    /* v0.89：逐目标块「空洞」上限 —— 某个目标位置上一条边都没被盖住的比例。
     *
     * 这是 v0.84 那条 inBounds 通路留下的洞：只要每块都在剪影里就放行，
     * 于是「把一块搬到邻块头上、自己的坑空着」也能过 —— 并集确实有一个洞，
     * 但 diff 用的是**带容差带的**对称差，3 格膨胀把小块那个洞整条吃掉了
     *（实测四巧板第 6 关：小三角偏 0.31u，裸对称差 5.4%，带容差后只剩 1.1%）。
     *
     * 为什么按**目标块**归一化、而不是看总 miss：总 miss 除以的是整幅面积，
     * 最大块占 41.7%、最小的只占 8.3%，同一块大小的洞在大块里算 1%、
     * 在小块里算 5% —— 小块缺了永远"看不出来"。逐块归一化后，
     * 缺了哪一块就是 100% 缺。
     *
     * 实测（103 关 × 逐块 613 个样本，膨胀半径 = bandCells = 3 格）：
     *   标准解 0%；手摆 ±0.10u p99 2.5% / max 4.5%；
     *   手摆 ±0.15u p99 9.6% / max 14%；
     *   单块偏 0.25u 中位 0% / p90 6.9%；偏 0.35u 中位 4.6% / p90 17.3%；
     *   偏 0.45u 中位 11% / p90 27.2%。
     * 取 0.20 而不是更严的 0.13：这一条的职责只是「抓整块搬走」（那种情况是 100%），
     * 收太紧会把「只重叠了一部分」也当错，代价是手摆误伤翻倍 ——
     * 实测 0.13 时 ±0.15u 通过率 98.1%、全量审计 95.1%，0.20 时 99.0% / 99%+。
     * 大块缺一口的任务交给下面的 holeAbsTol。 */
    this.holeTol = 0.20;
    /* v0.89：洞的**绝对**上限（占整幅面积）。
     * 只有逐块归一化还不够：大块占 41.7%，13% 的相对洞＝整幅 5.4%，
     * 那是很大一块缺口却照样放过；小块占 8.3%，13% 只等于整幅 1.1%。
     * 人眼看到的是缺口在屏幕上多大，不是它占那块板多少，所以两个口径都要卡，
     * 哪个超了都算错。实测（同批 613 个逐块样本，膨胀 3 格）：
     *   手摆 ±0.15u 绝对洞 p99 1.50% / max 2.42%；
     *   单块偏 0.25u 中位 0.32% / p90 1.35%；偏 0.35u 中位 1.18% / p90 2.68%。
     * 取 1.8%：全量审计里 ±0.15u 通过率 96.8%（关掉这条是 97.3%，只掉 0.5 个点），
     * 而单块偏 0.35u 的拦下率从 14.4% 提到 40.6%、偏 0.45u 从 54.0% 提到 74.2%、
     * 单块原地转 45° 从 38.0% 提到 51.7%。这一条才是主力，上面那条只兜「整块搬走」。 */
    this.holeAbsTol = 0.018;
    this.pass = 0.05;
    this.near = 0.09;
    this.rawDiff = 0;
    this.last = null;
  }

  /* 目标 = 这一关全部板件的并集（不是 lv.outline）。每关设一次。 */
  FreeJudge.prototype.setPieces = function (polys) {
    var good = [], i;
    for (i = 0; i < polys.length; i++) if (polys[i] && polys[i].length >= 3) good.push(polys[i]);
    var c = faceCentroid(good);
    this.targPolys = shiftPolys(good, BOARD / 2 - c[0], BOARD / 2 - c[1]);
    rasterUnion(this.targPolys, this.targ);
    this.targTotal = sumBuf(this.targ);
    this.targDil = null;
    this._tdR = -1;
    this.last = null;
  };

  /* 候选：把玩家拼的图形按质心对齐到同一位置，再比较。
   * opt.pass / opt.near 可覆盖阈值；opt.tryRotate=false 可跳过旋转试探（省 7ms）。 */
  FreeJudge.prototype.judge = function (polys, opt) {
    opt = opt || {};
    var pass = opt.pass == null ? this.pass : opt.pass;
    var near = opt.near == null ? this.near : opt.near;
    var res = {
      ok: false, diff: 1, extra: 1, miss: 1, rot: 0, mirror: false,
      code: null, pieceOutside: [], isolated: [], overlaps: [],
      n: polys.length, candPolys: null,
      homeMax: 0, homeWorst: -1, homeDist: []
    };
    var good = [], i, j;
    for (i = 0; i < polys.length; i++) if (polys[i] && polys[i].length >= 3) good.push(polys[i]);
    if (!good.length) { res.code = 'EMPTY'; return res; }

    /* 全都在盘面底（世界 y=1000）以下 = 还没开始拼。必须用原始坐标判断，
     * 因为下面一步就会把它们整体平移到画布中心，位置信息就没了。 */
    var allBelow = true, pile = [];
    for (i = 0; i < good.length; i++) {
      if (G.bbox([good[i]])[1] < 1000) allBelow = false;
      else pile.push(i);       // 还躺在摊放区没挪上来的那块
    }
    res.allBelow = allBelow;
    res.stillPile = pile;

    var c = faceCentroid(good);
    var nrm = shiftPolys(good, BOARD / 2 - c[0], BOARD / 2 - c[1]);
    res.candPolys = nrm;
    /* 玩家图形相对画布中心的平移量：差异图要跟着玩家的实际位置画，
     * 不能画在归一化后的位置上（那两个位置差着一个质心距离）。 */
    res.shift = [c[0] - BOARD / 2, c[1] - BOARD / 2];

    rasterUnion(nrm, this.cand);
    var d0 = this._diff();
    res.diff = d0.diff;
    res.extra = d0.extra;
    res.miss = d0.miss;
    res.rawDiff = this.rawDiff;
    /* v0.78：先算逐块归位度（并把「跑偏最狠的那块」点出来），再定 ok。
     * 顺序很重要 —— 这个量是硬门槛，必须参与 ok，不能只当诊断。 */
    this._home(res, nrm);
    /* v0.84：逐块越界比例。既给 ok 的第二条通路用，也给后面 _diagnose 点名用，
     * 所以在这里一次算完（原来在 _diagnose 里算，那时 ok 已经定了）。 */
    res.pieceOutside = this._outside(nrm);
    var outMax = 0;
    for (i = 0; i < res.pieceOutside.length; i++) {
      if (res.pieceOutside[i] > outMax) outMax = res.pieceOutside[i];
    }
    res.outMax = outMax;
    var tolHome = this.homeTol == null ? 1 : this.homeTol;
    var inTol = this.inTol == null ? 1 : this.inTol;
    /* v0.84：第二条通路 —— 每块都在剪影里。
     * 面积守恒（轮廓面积 ≡ 七块面积和）保证「都在里面 + 拼满」时块间必然不重叠，
     * 所以这是一个和「逐块归位」等价的合法性证明，只是不挑内部分割方式。
     * 见 inTol 的注释。 */
    var inBounds = outMax <= inTol;
    res.inBounds = inBounds;
    /* 通过只看**原朝向**：题目要的是那个朝向的图案，整体转 90° 拼对了也不算过
     *（否则玩家把人物横着放也能通关）。旋转/镜像只用来把失败理由说准。
     * 三条同时成立才算拼对：
     *   ① 带容差的对称差够小（形状对得上）
     *   ② 裸对称差没超上限（带子兜不住整体形状不对）
     *   ③ 每块板要么在自己家附近，要么整幅都在剪影里（另一解） */
    var cap = this.rawCapDiff == null ? 1 : this.rawCapDiff;
    res.ok = d0.diff <= pass && this.rawDiff <= cap &&
      (res.homeMax == null || res.homeMax <= tolHome || inBounds);

    /* v0.89：只在「本来要判过」时才查空洞 —— 已经判错的没必要再花几毫秒。
     * 理由见构造函数里 holeTol 那段。 */
    res.pieceHole = 0;
    res.pieceHoleAt = -1;
    res.pieceHoleAbs = 0;
    if (res.ok) {
      var hole = this._hole();
      res.pieceHole = hole.max;
      res.pieceHoleAt = hole.at;
      res.pieceHoleAbs = hole.abs;
      res.holeMiss = hole.miss;
      var tolHole = this.holeTol == null ? 1 : this.holeTol;
      var tolAbs = this.holeAbsTol == null ? 1 : this.holeAbsTol;
      if (hole.max > tolHole || hole.abs > tolAbs) res.ok = false;
    }

    if (!res.ok && opt.tryRotate !== false) {
      /* 先只试纯旋转，再试镜像。顺序不能反：图形本身有镜像对称时，
       * 「转 180°」和「转 90°+镜像」在几何上等价，两者 diff 都是 0，
       * 按 diff 最小去挑会随机落到镜像上 —— 而玩家实际干的只是把整幅转了一下。 */
      var rots = [90, 180, 270];
      var hit = null, k2;
      for (k2 = 0; k2 < rots.length; k2++) {
        rasterUnion(rotPolys(nrm, rots[k2]), this.cand);
        if (this._diff().diff <= pass) { hit = { rot: rots[k2], mirror: false }; break; }
      }
      if (!hit) {
        var cands = [
          { rot: 0, mirror: true }, { rot: 90, mirror: true },
          { rot: 180, mirror: true }, { rot: 270, mirror: true }
        ];
        for (k2 = 0; k2 < cands.length; k2++) {
          var pl = mirPolys(nrm);
          if (cands[k2].rot) pl = rotPolys(pl, cands[k2].rot);
          rasterUnion(pl, this.cand);
          if (this._diff().diff <= pass) { hit = { rot: cands[k2].rot, mirror: true }; break; }
        }
      }
      if (hit) { res.rot = hit.rot; res.mirror = hit.mirror; }
      /* 掩码必须回到原朝向，否则差异图和「判否」这个结论对不上 */
      rasterUnion(nrm, this.cand);
    }

    this._diagnose(res, nrm, pass, near);
    this.last = res;
    return res;
  };

  /* v0.74 判定量：**带容差的对称差**
   *
   * 为什么不能直接用对称差（旧版 diff = max(extra, miss)）：
   * 玩家把七块板一块块拖到位，每块与邻块之间总有零点几格到半格的误差。
   * 这种误差在几何上表现为「沿接缝的一条细缝」，面积很小但遍布每条边 ——
   * 实测 103 关标准解每块随机偏 0.1u（≈屏幕 3.5px，肉眼完全看不出），
   * 对称差就有 6.5%，于是 99.8% 的「拼对了」被判成没拼对。
   * 用户反馈的「明明拼出来了却不给过」就是这个。
   *
   * 做法：目标与候选各膨胀 r 格，只有「落在对方膨胀区之外」的面积才算差。
   * 细缝（宽度 < 2r）被整条吃掉；真正的错位（≥ 0.3u）仍然留下大片差异。
   * 再加一道 rawCapDiff：原始对称差超过上限直接判错，
   * 防止带子把「整体形状就不对」也一起放过。
   */
  FreeJudge.prototype._diff = function () {
    var c = this.cand, t = this.targ, tot = this.targTotal;
    if (!tot) { this.rawDiff = 1; return { diff: 1, extra: 1, miss: 1 }; }
    var r = this.bandCells || 0, i;
    /* 原始对称差：只作安全阈值，不给玩家看 */
    var re = 0, rm = 0;
    for (i = 0; i < c.length; i++) {
      var a0 = c[i], b0 = t[i];
      if (a0 > b0) re += a0 - b0; else if (b0 > a0) rm += b0 - a0;
    }
    this.rawDiff = Math.max(re, rm) / tot;
    if (!r) return { diff: this.rawDiff, extra: re / tot, miss: rm / tot };

    if (this._tdR !== r || !this.targDil) {
      this.targDil = dilateMask(t, r);
      this._tdR = r;
    }
    /* 候选的膨胀只算一次，rotate 试探里 cand 每轮都变，所以每次重算 */
    var cd = dilateMask(c, r);
    var e = 0, m = 0;
    for (i = 0; i < c.length; i++) {
      var a = c[i], b = t[i];
      if (a > b) { if (!this.targDil[i]) e += a - b; }
      else if (b > a) { if (!cd[i]) m += b - a; }
    }
    return { diff: Math.max(e, m) / tot, extra: e / tot, miss: m / tot };
  };

  /* 原始对称差（不带容差），差异图与诊断用 */
  FreeJudge.prototype._diffRaw = function () {
    var c = this.cand, t = this.targ, tot = this.targTotal;
    var e = 0, m = 0;
    for (var i = 0; i < c.length; i++) {
      var a = c[i], b = t[i];
      if (a > b) e += a - b;
      else if (b > a) m += b - a;
    }
    if (!tot) return { diff: 1, extra: 1, miss: 1 };
    return { extra: e / tot, miss: m / tot, diff: Math.max(e, m) / tot };
  };

  /* 差异掩码：0 = 一致，1 = 多拼出去（红），2 = 题目有而没盖住（蓝）
   * 阈值 3/16 ≈ 19% 覆盖 —— 低于它的算接缝抗锯齿噪声，不该染红染蓝。 */
  FreeJudge.prototype.diffMask = function () {
    var c = this.cand, t = this.targ, m = this.mask;
    for (var i = 0; i < m.length; i++) {
      var a = c[i], b = t[i];
      if (a > 3 && a > b + 3) m[i] = 1;
      else if (b > 3 && b > a + 3) m[i] = 2;
      else m[i] = 0;
    }
    return m;
  };

  /* v0.78：逐块「离家距离」。
   * 对每块候选板，在目标板里找跟自己重合最多的那块（同形板互换、另一种合法拼法
   * 都能自然匹配上），量面积质心距离，再除以 sqrt(这块板面积)。
   * 结果单位是「这块板自己边长的倍数」，跨关卡、跨数据集可比。
   * 一块都没压上任何目标板 → 记 99（必判错）。 */
  FreeJudge.prototype._home = function (res, polys) {
    var tg = this.targPolys || [], n = polys.length, i, j;
    if (!tg.length) { res.homeMax = 0; res.homeWorst = -1; res.homeDist = []; return; }
    var tC = new Array(tg.length);
    for (j = 0; j < tg.length; j++) tC[j] = G.centroid(tg[j]);
    var dist = new Array(n), worst = 0, wi = -1;
    for (i = 0; i < n; i++) {
      var p = polys[i];
      if (!p || p.length < 3) { dist[i] = 0; continue; }
      var a = G.area(p);
      if (a <= 0) { dist[i] = 0; continue; }
      var c = G.centroid(p), best = -1, bestOv = -1;
      for (j = 0; j < tg.length; j++) {
        var ov = G.overlapArea(p, tg[j]);
        if (ov > bestOv) { bestOv = ov; best = j; }
      }
      if (best < 0 || bestOv <= 0) {
        dist[i] = 99;                       // 完全没落在任何一块目标板上
      } else {
        dist[i] = Math.sqrt(
          (c[0] - tC[best][0]) * (c[0] - tC[best][0]) +
          (c[1] - tC[best][1]) * (c[1] - tC[best][1])
        ) / Math.sqrt(a);
      }
      if (dist[i] > worst) { worst = dist[i]; wi = i; }
    }
    res.homeDist = dist;
    res.homeMax = worst;
    res.homeWorst = wi;
  };

  /* v0.84：逐块越界比例 —— 这块有多大面积落在目标剪影之外。
   * 归一化坐标下算（调用方已经把图形质心对到画布中心）。 */
  FreeJudge.prototype._outside = function (polys) {
    var n = polys.length, out = new Array(n), i, j;
    for (i = 0; i < n; i++) {
      rasterUnion([polys[i]], this.one);
      var tot = 0, o = 0;
      for (j = 0; j < this.one.length; j++) {
        var v = this.one[j];
        if (!v) continue;
        tot += v;
        if (!this.targ[j]) o += v;
      }
      out[i] = tot ? o / tot : 0;
    }
    return out;
  };

  /* v0.89：逐目标块空洞（见构造函数 holeTol）。
   * 候选并集先膨胀 bandCells 格 —— 与 _diff 同一口径，细缝不算洞；
   * 再对每个目标块量「没被膨胀后的候选盖住」的占比。
   * 只读 this.cand / this.targPolys，不改任何状态。 */
  FreeJudge.prototype._hole = function () {
    var tg = this.targPolys || [], r = this.bandCells || 0;
    if (!tg.length) return { max: 0, at: -1, miss: [], abs: 0, absAt: -1 };
    var cd = dilateMask(this.cand, r);
    var buf = this.holeBuf || (this.holeBuf = new Uint8Array(CELLS * CELLS));
    var tt = this.targTotal || 0;
    var miss = [], max = 0, at = -1, abs = 0, absAt = -1, j, i;
    for (j = 0; j < tg.length; j++) {
      rasterUnion([tg[j]], buf);
      var tot = 0, o = 0;
      for (i = 0; i < buf.length; i++) {
        var b = buf[i];
        if (!b) continue;
        tot += b;
        if (!cd[i]) o += b;
      }
      var v = tot ? o / tot : 0;
      miss.push(v);
      if (v > max) { max = v; at = j; }
      var av = tt ? o / tt : 0;
      if (av > abs) { abs = av; absAt = j; }
    }
    return { max: max, at: at, miss: miss, abs: abs, absAt: absAt };
  };

  FreeJudge.prototype._diagnose = function (res, polys, pass, near) {
    var i, j, n = polys.length, self = this;

    /* ① 压叠：几何求交，比栅格准（栅格在接缝处会有 1 子格噪声） */
    var areas = new Array(n);
    for (i = 0; i < n; i++) areas[i] = G.area(polys[i]);
    for (i = 0; i < n; i++) {
      for (j = i + 1; j < n; j++) {
        var ov = G.overlapArea(polys[i], polys[j]);
        var lim = Math.min(areas[i], areas[j]) * 0.004;
        if (ov > lim) res.overlaps.push([i, j, ov / Math.min(areas[i], areas[j])]);
      }
    }

    /* ② 还没挪上来的板：用「是否仍在摊放区」判断，不用「和主体离多远」。
     *    曾经用 bbox 间隙 > 40 判「没拼在一起」，结果只挪偏一格的板
     *    （1 个单位 ≈ 60 世界单位）也被判成「还摊在下面没动」，
     *    提示语直接说错话。位置信息在质心居中时就丢了，所以这里用 judge() 里
     *    预先按原始坐标算好的 stillPile。 */
    res.isolated = res.stillPile ? res.stillPile.slice() : [];

    /* ③ 逐块越界：这块有多少面积落在目标轮廓之外（判「有没有戳出剪影」）
     * v0.84：这一步在 judge() 里已经算过（ok 的第二条通路要用），直接复用。 */
    if (!res.pieceOutside) res.pieceOutside = this._outside(polys);

    /* ③b 逐块错位度：「这块跟最像它的那块目标差多远」（1 - 最大 IoU）。
     * 为什么不能只靠 ③：「板 vs 目标并集」对**内部板**天生失效 —— 一块被内圈
     * 包住的板挪了一格，整块仍然落在邻板的目标区域里，③ 算出来是 0%，
     * 于是「最该修的那块」会指到一个只是被整体平移带偏的无辜板。
     * IoU 是逐块一对一比的：挪歪的那块，一定和它原来那个坑重合得最少。
     * 实测（103 关 × 逐块错位 1u）指块命中率 61% → 88%。 */
    var tg = this.targPolys, tgArea = new Array(tg.length);
    for (j = 0; j < tg.length; j++) tgArea[j] = G.area(tg[j]);
    res.pieceBad = new Array(n);
    for (i = 0; i < n; i++) {
      var ai = areas[i], best = 0;
      for (j = 0; j < tg.length; j++) {
        var it = G.overlapArea(polys[i], tg[j]);
        if (it <= 0) continue;
        var iou = it / (ai + tgArea[j] - it);
        if (iou > best) best = iou;
      }
      res.pieceBad[i] = 1 - best;
    }

    /* 「最该修的那块」= ③b 的 IoU 最差那块。为什么不能只看 ③：
     * ③ 的 outside 是「这块有多大比例戳出目标并集」，在整体质心被带偏时
     * 对所有板都有噪声（小板的周长/面积比大，噪声反而比真正挪歪的板还高），
     * 两个指标取大会把答案压掉。排序只认 IoU。
     * 为什么不能只在 PIECE_OUT 时算：查找提示要指名一块，
     * 落到 NEAR / EXTRA / MISS / MISMATCH 时同样得有个具体对象，
     * 否则提示只能退回「按 solution 顺序给第一块」，指到的往往不是问题所在。 */
    var worst = 0, wi = -1;
    for (i = 0; i < res.pieceBad.length; i++) {
      if (res.pieceBad[i] > worst) { worst = res.pieceBad[i]; wi = i; }
    }

    /* ④ 码 —— 顺序即「先说最根本的问题」 */
    if (res.ok) { res.code = 'OK'; return; }
    /* 板全摊在下面还没动过：这不是「拼错了」，是「还没开始」 */
    if (res.allBelow) { res.code = 'NOT_STARTED'; return; }
    if (res.isolated.length) { res.code = 'SPREAD'; return; }
    /* v0.78：有板跑偏了。放在 OVERLAP 前面 —— 一块跑远的板必然压在别块身上，
     * 但「叠在一起了」会让玩家去找那两块，而实际要做的是把跑远的那块搬回家。
     * 也放在 NEAR 前面：这种局面整体差异往往不大，落 NEAR 会说「很接近了」，
     * 玩家会以为只要动动边界，实际上有一块根本不在自己的位置上。
     * v0.84：加 !inBounds —— 整幅都在剪影里、只是内部分割和题库不同（另一解）
     * 时会有同样大的 homeMax，那种情况不该说「这块不在这里走」，而要按
     * 缝隙/覆盖去说（NEAR / MISS）。 */
    if (!res.inBounds && res.homeMax > (self.homeTol == null ? 1 : self.homeTol)) {
      res.worstPiece = res.homeWorst;
      res.code = 'PIECE_FAR';
      return;
    }
    /* v0.89：某个目标位置空着。必排在 OVERLAP 前 —— 一块被搬到邻块头上时，
     * 它自己的坑是空的、同时压着邻块，两件事同时成立；但对玩家来说要做的
     * 不是「把压着的挪开一点」，而是「把空着那个坑填上」。
     * 也排在 NEAR 前：这种局面总 diff 常常很小（带的容差把洞吃掉了），
     * 落到 NEAR 会说「很接近了」，玩家反而找不到问题。 */
    if (res.pieceHole > (self.holeTol == null ? 1 : self.holeTol) ||
        res.pieceHoleAbs > (self.holeAbsTol == null ? 1 : self.holeAbsTol)) {
      if (wi >= 0) res.worstPiece = wi;
      else if (res.homeWorst != null && res.homeWorst >= 0) res.worstPiece = res.homeWorst;
      res.code = 'PIECE_HOLE';
      return;
    }
    /* 压叠：在压住的那一对里挑更歪的那块点名（原来取 overlaps[0][0]，
     * 那是「先算到哪对就说哪块」，纯随机 —— 说出来的板往往不是玩家该动的那块） */
    if (res.overlaps.length) {
      var p0 = res.overlaps[0][0], p1 = res.overlaps[0][1];
      res.worstPiece = (res.pieceBad[p1] || 0) > (res.pieceBad[p0] || 0) ? p1 : p0;
      res.code = 'OVERLAP';
      return;
    }
    if (res.rot && res.mirror) { res.code = 'MIRRORED_ROT'; return; }
    if (res.rot) { res.code = 'ROTATED'; return; }
    if (res.mirror) { res.code = 'MIRRORED'; return; }
    if (wi >= 0 && worst > 0.12) res.worstPiece = wi;
    if ((wi >= 0 && res.pieceOutside[wi] > 0.35) || worst > 0.55) {
      res.code = 'PIECE_OUT'; return;
    }
    if (res.diff <= near) { res.code = 'NEAR'; return; }
    if (res.extra > res.miss * 1.6) { res.code = 'EXTRA'; return; }
    if (res.miss > res.extra * 1.6) { res.code = 'MISS'; return; }
    res.code = 'MISMATCH';
  };

  return {
    Judge: Judge,
    FreeJudge: FreeJudge,
    CELLS: CELLS, SUB: SUB, CELL: CELL,
    BOARD: BOARD
  };
});
