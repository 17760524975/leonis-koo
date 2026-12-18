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
    /* v0.91：逐块「朝向残差」上限 —— 平移不敏感、旋转/翻转敏感。
     *
     * 这是 v0.89 之后仍然漏掉的那一类错法：**把一块原地转个角度**。
     * 用户 12 月 3 日的截图就是四巧板第 6 关，绿色小梯形大约转了 90°，
     * 画面上一眼就不对，判定却放过了。原因很直接：
     *   · _home 只看「这块的质心离家多远」—— 原地转，质心根本没动，量出来是 0；
     *   · _outside 只看「在不在剪影里」—— 转了也还在里面；
     *   · _hole 只看「家里有没有洞」—— 它自己还盖着自己的家一部分；
     *   · _diff 带 3 格容差带，薄楔形转过去留下的缝被带子吃掉了（裸差 4.5% → 0.9%）。
     * 四个量都是**面积**口径，而「转没转」是**朝向**问题，面积天生看不见。
     *
     * 这个量把朝向单独拿出来量：把这块平移到自己家（质心对齐）之后，
     * 再算它和目标块的对称差 / 平均面积。纯平移 → 对齐后完全重合 = 0；
     * 转了角度 → 楔形错开，残差 0.3~0.9。
     * 实测（103 关 × 逐块）：
     *   标准解 0；手摆 ±0.10u / ±0.15u 纯位移仍 **0**（平移不变量）；
     *   手摆 ±0.10u + ±4° 最大 **0.145**（这档角度是理论压力值，真机只走 45° 步进）；
     *   单块原地转 45°/90°/180° 中位 0.65/0.65/0.56。
     * 取 0.22：对 0.145 留 50% 余量，对 0.34 起的错法全部拦下。
     *
     * v0.94：0.22 → **0.12**。用户 12 月 3 日又报了四巧板第 6 关（这次绿块只被
     * 拧了几度）。0.22 等效于「偏转 ≤8° 仍判过」—— 实测绿块转 8° 残差 0.189 放过、
     * 转 10° 残差 0.228 才拦下，而 8° 在屏幕上已经一眼看出歪。
     * 0.22 里那截余量本是留给「±4° 理论压力值」的，可真机的角度是**量化**的
     *（点手柄/按钮 = 45°、环拖松手吸附 GESTURE.ringSnap = 45°、解库角度也全是
     * 45 的倍数），所以正确摆放的朝向误差恒为 0、残差实测就是 0。
     * 收到 0.12 = 只容 ≤4°：对 45° 起的错法（0.56+）仍隔着 4.7 倍。
     * 注意这条只管「朝向」，位移那条仍归 homeTol —— 两者互补，缺一不可。 */
    this.shapeTol = 0.12;
    /* v0.91：粗块差异 —— 大半径下仍然存在的**块状**缺口/多余。
     *
     * v0.74 的容差带（bandCells ≈ 0.08u）是为了吃掉接缝细缝，代价是
     * 「宽度不到两倍带宽」的缺口/多余全被当成噪声。薄楔形转过去正好卡在这个尺度：
     * 裸差 4.5%，带 3 格只剩 0.9%。
     * 这里换一个更粗的半径（chunkR 格 ≈ 0.15u）再量一次同一件事：
     * 手摆本来就顶多 0.15u，细缝在这个半径下彻底消失，还能剩下的就是真的「多一块/缺一块」。
     * 实测（膨胀 5 格 = 20 世界单位）：
     *   标准解 0%；手摆 ±0.10u max 0%；±0.15u max 0.9%；±0.10u+4° max 0.2%；
     *   单块原地转 45° p90 4.7% / 90° p90 5.3% / 180° p90 2.5%；
     *   单块偏 0.35u p90 1.1% / 偏 0.5u p90 3.0%。
     * 取 1.2%：比手摆最差（0.9%）高一点，比错法 p90 低一档。
     * 它同时也兜住了「另一种合法拼法」那条通路 —— 真正铺满的分割块状差异是 0。 */
    this.chunkR = 5;
    this.chunkTol = 0.012;
    /* v0.91：homeTol 的归一化基准 —— 世界单位/u（core 按数据集 unitScale 写进来）。
     * 原来除的是 sqrt(这块面积)，同一份手摆误差在小板上被放大 2.2 倍
     *（四巧板最小块 0.5u² → 0.15u 量出 0.21，最大块量出 0.095），
     * 于是 homeTol 只能往宽里取，取到 0.35 —— 而 0.35u 的错位正好卡在阈值上被放过。
     * 改用 u 之后同一个 0.15u 手摆在哪块板都量出 0.15，阈值可以收到 0.25。 */
    this.unitPx = 0;
    /* v0.94：「另一种合法拼法」这条通路本身的总开关（见 judge 里 inBounds）。
     *
     * 为什么要能关：v0.84 加这条通路是为了七巧板第 5 关（长方形）—— 7 块小板的
     * 剪影本来就有好几种合法分割，只认题库那一份会误杀。但四巧板只有 4 块大板，
     * 剪影小、切法几乎只有一种，玩家「换一种拼法」十有八九是把一块放错了位置；
     * 用户 12/2、12/3 两次反馈的四巧板第 6 关全属这一类。
     * 所以口径按板数分：板数 ≥ altMinPieces（默认 5）才允许走另一解通路，
     * 四巧板（4 块）只认「每块都在自己家、朝向也对」。 */
    this.altTiling = true;
    this.altMinPieces = 5;
    /* v0.91：走「严丝合缝」那条通路时的越界上限。见 judge 里 inBounds 的注释。 */
    this.inTolAlt = 0.18;
    /* v0.101：同一件事换**整幅**口径（占目标面积），这才是「另一解」通路的门槛。
     * 逐块口径（inTolAlt）仍留给诊断点名，但不参与判过 —— 理由见 _outside 的注释。
     * 实测（四巧板 4 关 × 标准解/另一解 × 手摆 ±0.10~0.15u，共 368 样本）：
     *   合法解整幅越界 p50 4.6% / max 11.8%；
     *   而真正的错法（原地转、整块搬走）要么越界 >14%，要么边贴不上（tile 掉到 0.6~0.9）。
     * 取 0.13：比合法最差（11.8%）留一档余量，又不至于把「整块戳出去」放进来。 */
    this.inTolAltAbs = 0.13;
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
    /* v0.91：逐块面积缓存（_shape 的面积配准要用，每关算一次就够） */
    this.targArea = new Array(this.targPolys.length);
    for (i = 0; i < this.targPolys.length; i++) this.targArea[i] = Math.abs(G.area(this.targPolys[i]));
    this.targDil = null;
    this._tdR = -1;
    this.chunkDil = null;
    this._ckR = -1;
    this.last = null;
  };

  /* v0.102：「这块板还摊在下面没挪上来」的判据。
   * 旧版拿**绝对世界 y ≥ 1000** 当摊放区，而白纸模式允许玩家把图案摆在纸面任意位置 ——
   * 玩家把整幅往下挪一点（第 58 关「回眸」实测下移 3u 很常见），图案最下面那块的
   * bbox 就落到 y>1000，被当成「还没挪上来」：
   *   · autoJudge 由此走进 stillPile 分支，只念一句「加油，只差最后一步啦」，
   *     真实差异被吞掉（用户 12/3 录屏里这条提示从头念到尾）；
   *   · _diagnose 又把它翻译成 code=SPREAD，失败原因整个说错。
   * 现在改成「这块的质心还在它自己的初始摊放槽位附近」—— 玩家只要动过就立刻不算摊着，
   * 与图案摆在纸面哪个位置无关。没传槽位时退回旧判据（旧验收脚本不必改）。 */
  FreeJudge.prototype.setPileSlots = function (slots, tol) {
    this.pileSlots = slots || null;
    this.pileTol = tol == null ? 48 : tol;
  };

  /* ---------- v0.104：判定前的「平移松弛」 ----------
   *
   * 用户 12/4：「板材的吸附做的太过头了…吸附取消掉」。吸附一关，误差全靠手摆：
   * 每块整体偏 0.2u（手机上约 7px）很常见。而判定拿**并集**跟剪影比对称差，
   * 七块同时偏一点就顶到 5%，于是「拼好了不给过」。
   *
   * 但「手摆偏了」和「摆错了」在几何上是两件事，可以分开：
   *   · 手摆偏了 —— 每块板的**形状和朝向都对**，只是整体平移了几十个单位；
   *   · 摆错了   —— 形状不对、转了角度、少一块，没有任何一对一配对能让它们落位。
   *
   * 所以判定前先试一次配对：给每块板找一个「只靠平移就能完全重合」的目标槽位，
   * 且平移量 ≤ R、一对一。配齐了就把每块钉到槽位上再判一次（此时并集必然等于
   * 剪影，等于「按玩家想放的位置」判）。配不齐就原样判，走原来的严格通路。
   *
   * **这不是吸附**：不改 state.pieces，不参与拖拽，玩家感觉不到；也不会像吸附那样
   * 隔老远把板拽过去 —— R 只用来兜手摆误差。
   *
   * 「只靠平移重合」= 两块多边形以各自质心为原点、按极角排序后的 (r, θ) 列表逐项相等。
   */
  function polySig(p) {
    var c = G.centroid(p), out = [], i;
    for (i = 0; i < p.length; i++) {
      var dx = p[i][0] - c[0], dy = p[i][1] - c[1];
      out.push({ r: Math.hypot(dx, dy), a: Math.atan2(dy, dx) });
    }
    return out;
  }

  /* a 能不能只靠平移就盖住 b（形状 + 朝向都一致）。
   * 逐顶点做一对一匹配，**不要按极角排序** —— 平行四边形那种有两个顶点极角很接近的，
   * 排序结果会随浮点噪声翻面，r 就对错了（第一版就是这么在 P 上判 null 的）。 */
  function onlyShift(a, b, rtol, atol) {
    if (!a || !b || a.length !== b.length) return false;
    var sa = polySig(a), sb = polySig(b), n = sa.length;
    var used = new Array(n), i;
    for (i = 0; i < n; i++) used[i] = 0;
    function rec(k) {
      if (k === n) return true;
      for (var j = 0; j < n; j++) {
        if (used[j]) continue;
        if (Math.abs(sa[k].r - sb[j].r) > rtol) continue;
        var da = Math.abs(sa[k].a - sb[j].a);
        if (da > Math.PI) da = 2 * Math.PI - da;
        if (da > atol) continue;
        used[j] = 1;
        if (rec(k + 1)) return true;
        used[j] = 0;
      }
      return false;
    }
    return rec(0);
  }

  /* v0.133：a 能不能靠**旋转 + 平移**（保持定向）盖住 b。
   *
   * 与 onlyShift 的唯一区别：这里允许「随便转」，但绝不允许镜像。
   * 判据取「顶点相对质心的 (r, θ)：整块转一个 δ 之后能一一对上」——
   * 镜像会把 θ 取反、且反向遍历，任何一个 δ 都对不上（手性件）；
   * 而真正对称的件（本作的三角形/等腰梯形）镜像后仍与自身旋转重合，这里照样返回
   * true —— 那不是漏判，是它几何上**就是同一块**（见 _hand 的注释）。
   */
  function sameUnderRotate(a, b, rtol, atol) {
    if (!a || !b || a.length !== b.length) return false;
    var sa = polySig(a), sb = polySig(b), n = sa.length;
    /* 半径多重集是必要条件，先便宜地筛掉不同形的块 */
    var ra = [], rb = [], i, j, k;
    for (i = 0; i < n; i++) { ra.push(sa[i].r); rb.push(sb[i].r); }
    ra.sort(function (x, y) { return x - y; });
    rb.sort(function (x, y) { return x - y; });
    for (i = 0; i < n; i++) if (Math.abs(ra[i] - rb[i]) > rtol) return false;
    /* 枚举「顶点 0 对到 b 的哪个顶点」定出旋转量 δ，再逐点匹配（带回溯，
     * 不能用贪心：四巧板的大梯形有两对等半径顶点，贪心会先占掉本该给别人用的那个） */
    for (k = 0; k < n; k++) {
      var d = sb[k].a - sa[0].a;
      var used = new Array(n);
      for (i = 0; i < n; i++) used[i] = 0;
      var rec = function (m) {
        if (m === n) return true;
        for (var jj = 0; jj < n; jj++) {
          if (used[jj]) continue;
          if (Math.abs(sa[m].r - sb[jj].r) > rtol) continue;
          var da = sa[m].a + d - sb[jj].a;
          da = Math.atan2(Math.sin(da), Math.cos(da));   // 折到 (-π, π]
          if (Math.abs(da) > atol) continue;
          used[jj] = 1;
          if (rec(m + 1)) return true;
          used[jj] = 0;
        }
        return false;
      };
      if (rec(0)) return true;
    }
    return false;
  }

  /* 求一对一配对；配得齐返回「每块都钉到槽位上」的位姿，否则 null。
   * 坐标口径：`setPieces` 把目标整幅平移到了画布中心，玩家多边形还是原始坐标，
   * 所以先把两边放进同一个帧里再比距离。
   *
   * v0.109：**公共帧不再用「整幅面积质心」**。旧量法把玩家整幅的质心对到目标
   * 质心，于是一块挪开 d，整幅质心也跟着走 w·d（w = 该块占面积的比例），这块
   * 在归一化坐标里只剩 (1-w)d —— 名义 slotTolU 被放大成 `slotTolU/(1-w)`。
   * 实测（tools/probe_slot_tol.js，四巧板 144 样本）：名义 0.45u，真实可容忍
   * 单块位移中位 0.537u、最大 0.769u —— 也就是一块板整体偏出近 0.8u（约 100px）、
   * 轮廓上明显缺口，仍会判通过。用户反复反馈的「没拼好也给过」里就有这一类。
   *
   * 现在改成两步：① 配对时用宽松半径找候选；② 配对算完各块的平移量，取
   * **使最大残差最小的那个平移**当公共帧（1-中心问题，候选点就是这些平移量
   * 本身，n ≤ 7 枚举得动），再要求**每块相对公共帧的残差 ≤ R**。
   * 整体平移（图形摆在纸面别处）残差恒为 0，照常放行；单块漂移则实打实按 R 计。 */
  /* v0.116：配对这一步抽出来单独成函数 —— 松弛与「漂移闸门」共用同一套配对。
   * 返回 { poly: 每块钉到槽位后的位姿, res: 各块平移量到公共帧的最大残差(世界单位) }；
   * 配不齐（块数不符 / 有块找不到同形同朝向的槽位）返回 null。
   * seed 是配对搜索半径（世界单位）：只找这一步，门在调用方按 res 卡。 */
  FreeJudge.prototype._pairSlots = function (polys, seed) {
    var good = [], i, j;
    for (i = 0; i < polys.length; i++) if (polys[i] && polys[i].length >= 3) good.push(polys[i]);
    if (good.length !== this.targPolys.length) return null;
    var n = good.length, m = this.targPolys.length;
    var cf = faceCentroid(good);
    var nrm = shiftPolys(good, BOARD / 2 - cf[0], BOARD / 2 - cf[1]);
    var cps = [], cts = [];
    for (i = 0; i < n; i++) cps.push(G.centroid(nrm[i]));
    for (i = 0; i < m; i++) cts.push(G.centroid(this.targPolys[i]));
    var cand = [];
    for (i = 0; i < n; i++) {
      cand[i] = [];
      for (j = 0; j < m; j++) {
        if (!onlyShift(nrm[i], this.targPolys[j], 2.0, 0.0175)) continue;   // 2 单位 / 1°
        var dx = cts[j][0] - cps[i][0], dy = cts[j][1] - cps[i][1];
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d > seed) continue;
        cand[i].push({ j: j, dx: dx, dy: dy, d: d });
      }
      if (!cand[i].length) return null;
      cand[i].sort(function (a, b) { return a.d - b.d; });
    }
    var used = [], pick = [];
    for (j = 0; j < m; j++) used.push(0);
    function rec(k) {
      if (k === n) return true;
      for (var t = 0; t < cand[k].length; t++) {
        var cj = cand[k][t].j;
        if (used[cj]) continue;
        used[cj] = 1; pick[k] = cand[k][t];
        if (rec(k + 1)) return true;
        used[cj] = 0;
      }
      return false;
    }
    if (!rec(0)) return null;
    /* 公共帧 = 让「最远的那块」尽量近的那个平移。
     * v0.116：候选帧必须是**某一真实块自己的平移量**（整对 dx/dy），不能把一块的 dx
     * 和另一块的 dy 拼起来 —— 拼出来的那个平移谁也不对应，残差会被凭空压低：
     * 实测「一块沿 45° 偏 0.30u」，拼出来的帧把 (27.6, 27.6) 的位移量成 27.6（=0.21u），
     * 于是漂移闸门在斜方向上整片失效（单块 0.30u 判过率 50% 就是这么来的）。
     * n ≤ 7 时逐个候选帧扫一遍，代价可以忽略。 */
    var bestRes = -1, bi = 0, k1, k2, rx, ry, rr;
    for (k1 = 0; k1 < n; k1++) {
      var worst = 0;
      for (i = 0; i < n; i++) {
        rx = pick[i].dx - pick[k1].dx;
        ry = pick[i].dy - pick[k1].dy;
        rr = Math.sqrt(rx * rx + ry * ry);
        if (rr > worst) worst = rr;
      }
      if (bestRes < 0 || worst < bestRes) { bestRes = worst; bi = k1; }
    }
    this._relaxRes = bestRes;
    var out = [];
    for (i = 0; i < n; i++) out.push(shiftPolys([nrm[i]], pick[i].dx, pick[i].dy)[0]);
    this._relaxFrame = { x: pick[bi].dx, y: pick[bi].dy };
    return { poly: out, res: bestRes };
  };

  /* v0.116：松弛 = 「配对成功 且 残差 ≤ R」才放行。
   * 残差 > R 时返回 null（配上了但摆歪了 —— 这正是「很乱不能过」的那一族）。 */
  FreeJudge.prototype.relaxBySlots = function (polys, R) {
    var pi = this._pairSlots(polys, R * 3);   // 配对半径放宽；真正把门的是下面的残差
    if (!pi) return null;
    if (pi.res > R) return null;
    return pi.poly;
  };

  /* ---------- v0.133：手性闸门（「这块板是不是翻过面」） ----------
   *
   * 用户 12/13 第三条：平行四边形那关「这种摆法没对、还得翻面才能拼上，也通过了」。
   * 量出来的事实是：那块翻面之后 **形状残差 shapeMax = 0.51**（阈值 0.12，超 4 倍），
   * 可**并集差异只有 1.05%**，于是「严丝合缝铺满」那条通路（inBounds）把它放行了 ——
   * 那条通路的职责是容纳「换一种分割的合法解」，只看面积与贴边，不看某一块的翻面。
   *
   * 翻面这件事，面积口径天生看不见：镜像的面积、并集覆盖、贴边比例几乎都不变。
   * 只能换拓扑判——每块板必须能靠**旋转 + 平移**（保持定向）与某个目标槽位重合；
   * 镜像是反定向的，翻过面的手性件对不上任何槽位。这是干净且不会误伤「另一解」的判据
   * （换分割只是把板挪到别处、转个角度，定向不变）。
   *
   * 对称件（本作的三角形、等腰梯形）镜像后与自身某个旋转重合，这里不会拦 ——
   * 不是漏判：那种板翻过来与不翻在屏幕上**逐像素相同**，拦它只会制造「明明拼对不给过」。
   * 真正的翻面错误只可能出在手性件（大梯形 A、燕尾块 D 这类）上，那才是用户截图里
   * 「还得翻面才拼得上」的那一块。
   */
  FreeJudge.prototype._hand = function (nrm) {
    var i, j;
    if (!this.targPolys || !this.targPolys.length) return -1;
    for (i = 0; i < nrm.length; i++) {
      var ai = Math.abs(G.area(nrm[i])), hit = -1;
      for (j = 0; j < this.targPolys.length; j++) {
        var aj = this.targArea ? this.targArea[j] : Math.abs(G.area(this.targPolys[j]));
        if (!(aj > 0)) continue;
        if (Math.abs(ai - aj) > 0.03 * aj) continue;        // 面积差 3% 就不可能是同一块
        if (sameUnderRotate(nrm[i], this.targPolys[j], 2.0, 0.0175)) { hit = j; break; }
      }
      if (hit < 0) return i;                                 // 没有任何槽位能「只转不翻」对上
    }
    return -1;
  };

  /* v0.143：**数一数有几块「只转不翻」对不上任何槽位**。
   * _hand() 找到第一块就返回，只够给玩家指块；放行「翻面互补解」需要知道
   * 是不是**两块一起**翻了：一块翻面是错拼（v0.133），两块互补地翻过去
   * 仍是同一副剪影（四巧第 17 关 A/C 对调），这才是合法另一解。
   * 判据与 _hand 完全一致，只是把「第一个」换成「全部」。 */
  FreeJudge.prototype._handCount = function (nrm, opt) {
    var i, j, count = 0;
    if (!this.targPolys || !this.targPolys.length) return 0;
    var worstShift = 0, U = this.unitPx > 0 ? this.unitPx : 1;
    for (i = 0; i < nrm.length; i++) {
      var ai = Math.abs(G.area(nrm[i])), hit = -1;
      for (j = 0; j < this.targPolys.length; j++) {
        var aj = this.targArea ? this.targArea[j] : Math.abs(G.area(this.targPolys[j]));
        if (!(aj > 0)) continue;
        if (Math.abs(ai - aj) > 0.03 * aj) continue;
        if (sameUnderRotate(nrm[i], this.targPolys[j], 2.0, 0.0175)) { hit = j; break; }
      }
      if (hit < 0) count++;
      else if (opt && opt.checkShift) {
        /* 没翻面的那几块必须就在自己槽位上：翻面互补只解释 A/C 两块，
         * 不能顺手把「另一块挪偏 0.14u」的错拼也放过去。 */
        var pc = G.centroid(nrm[i]), tc = G.centroid(this.targPolys[hit]);
        var dx = pc[0] - tc[0], dy = pc[1] - tc[1];
        var sh = Math.sqrt(dx * dx + dy * dy) / U;
        if (sh > worstShift) worstShift = sh;
      }
    }
    if (opt && opt.checkShift) opt.worstShift = worstShift;
    return count;
  };

  /* v0.116：**单块漂移**（u 单位）—— 「把这盘按题库那副图的摆法，每块还要挪多远」。 */  FreeJudge.prototype._driftU = function (polys) {
    /* 没有 unitPx 就没法把「0.22u」换成世界单位。这时宁可让这条闸门不生效，
     * 也不能拿 0.22 个世界单位（约 0.22px）去卡人 —— 那会把拼对的盘判死，
     * 而「拼好了不给过」是历史上最不能犯的错。（verify_free 就踩过这个坑：
     * 它只设 pass/near，没设 unitPx，于是 2px 的手抖被当成 1.37u 的漂移判否。）
     * 生产路径不受影响：core.setupLevel 一定会设 unitPx 与 driftTol。 */
    if (!(this.unitPx > 0)) return null;
    var U = this.unitPx;
    /* 搜索半径只用来「找得到槽位」，不参与放不放行 —— 真正把门的是下面量的残差。
     * 所以它必须比容差大得多：一块大板偏 0.54u 时，面积质心归一化本身还会把
     * 这块在归一化坐标里推到 0.54 + w·0.54 ≈ 0.77u（w = 这块面积占比），
     * 半径按 3×容差（0.66u）取就会把这块自己滤掉 → 配对失败 → 闸门静默失效
     * （实测第 1 关大板偏 0.54u 因此判过，v109 §4 量到的「上界 0.554u」就是它）。
     * 取 3u：容差 0.22u 之外仍有 13 倍余量，足够覆盖偏移 + 偏斜；
     * 再远的错位主通路早判否了，轮不到这条闸门。 */
    var seed = 3 * U;
    var pi = this._pairSlots(polys, seed);
    if (!pi) return null;
    return pi.res / U;
  };

  /* 先原样判；不过时再按「平移松弛」判一次。对外就用这个入口。 */
  FreeJudge.prototype.judgeFlex = function (polys, opt) {
    opt = opt || {};
    var r = this.judge(polys, opt);
    if (r.ok) return r;
    /* v0.116：默认值与 config.FREE.slotTolU 对齐（0.18u × 130 = 23.4 世界单位）。
     * core 每次都会显式传 relaxR，这里只是没传时的兜底，别让兜底比配置松。 */
    var R = opt.relaxR == null ? 28.6 : opt.relaxR;
    var p2 = this.relaxBySlots(polys, R);
    if (!p2) return r;
    var r2 = this.judge(p2, opt);
    if (r2.ok) { r2.relaxed = true; return r2; }
    /* 两次都没过：重判原样，别让失败反馈（差异图/点名）画在槽位那副上 */
    this.judge(polys, opt);
    return r;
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
      homeMax: 0, homeWorst: -1, homeDist: [], outAbs: 0, gridDev: 0,
      mirrorPiece: -1
    };
    var good = [], i, j;
    for (i = 0; i < polys.length; i++) if (polys[i] && polys[i].length >= 3) good.push(polys[i]);
    if (!good.length) { res.code = 'EMPTY'; return res; }

    /* 全都在盘面底（世界 y=1000）以下 = 还没开始拼。必须用原始坐标判断，
     * 因为下面一步就会把它们整体平移到画布中心，位置信息就没了。
     * v0.102：优先用「离自己的初始摊放槽位还有多远」判断（见 setPileSlots）。 */
    var allBelow = true, pile = [], gi = 0;
    for (i = 0; i < polys.length; i++) {
      if (!polys[i] || polys[i].length < 3) continue;
      var inPile;
      if (this.pileSlots && this.pileSlots[i]) {
        var gc = G.centroid(polys[i]), sl0 = this.pileSlots[i];
        inPile = Math.hypot(gc[0] - sl0.x, gc[1] - sl0.y) <= this.pileTol;
      } else {
        inPile = G.bbox([polys[i]])[1] >= 1000;
      }
      if (inPile) pile.push(gi);       // 还躺在摊放区没挪上来的那块
      else allBelow = false;
      gi++;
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
    /* v0.101：整幅越界量（「另一解」通路的门槛，见 _outside 与 inBounds 的注释） */
    res.outAbs = this.outAbsSum || 0;
    var tolHome = this.homeTol == null ? 1 : this.homeTol;
    var inTol = this.inTol == null ? 1 : this.inTol;
    /* v0.84：第二条通路 —— 每块都在剪影里。
     * 面积守恒（轮廓面积 ≡ 七块面积和）保证「都在里面 + 拼满」时块间必然不重叠，
     * 所以这是一个和「逐块归位」等价的合法性证明，只是不挑内部分割方式。
     * 见 inTol 的注释。 */
    /* v0.84 / v0.91：第二条通路 —— 「严丝合缝地铺满剪影」。
     * v0.84 时这条只看「每块都在剪影里」，那是留了个后门（原地转一块也能过）；
     * v0.91 加上 _tile：每块板的每条边都必须压在轮廓上或贴着邻板的边。
     * 面积守恒保证「都是边界/邻边 + 不戳出剪影」时块间必然不重叠，
     * 于是它等价于「这是一次合法铺满」，但完全不挑内部分割方式 ——
     * 长方形/正方形那类有好几种切法的关卡，玩家换一种切法照样通过。 */
    var tile = this._tile(nrm);
    res.tile = tile;
    res.tileMin = tile.min;
    var tileOk = tile.min >= (this.tileMinFrac == null ? 0.95 : this.tileMinFrac);
    /* v0.91：朝向残差 —— homeTol 只管「搬家了没」，这条管「转身了没」。
     * 两条一起才等于「这块板还在它该在的地方、还是它该有的样子」。
     * 注意它必须排在 inBounds 之前：inBounds 要用它关掉「原地转身」的后门。 */
    res.pieceShape = this._shape(nrm);
    var shapeMax = 0, shapeWorst = -1;
    for (i = 0; i < res.pieceShape.length; i++) {
      if (res.pieceShape[i] > shapeMax) { shapeMax = res.pieceShape[i]; shapeWorst = i; }
    }
    res.shapeMax = shapeMax;
    res.shapeWorst = shapeWorst;
    var tolShape = this.shapeTol == null ? 2 : this.shapeTol;
    var shapeOk = shapeMax <= tolShape;
    /* v0.108：每块到自己被指派槽位的质心距离（u）。
     * 与 _home 的「最大重叠目标」不同：搬去另一处铺满的板，指派仍落在同形那一家，
     * 距离会明显变大，不会被误当成原地转身。 */
    res.ownDist = new Array(nrm.length);
    var assign = this._shapeAssign || [];
    for (i = 0; i < nrm.length; i++) {
      var aj = assign[i];
      if (aj == null || aj < 0 || !this.targPolys[aj]) { res.ownDist[i] = 99; continue; }
      var pc = G.centroid(nrm[i]), tc = G.centroid(this.targPolys[aj]);
      res.ownDist[i] = Math.hypot(pc[0] - tc[0], pc[1] - tc[1]) /
        (this.unitPx > 0 ? this.unitPx : 1);
    }
    /* v0.91：堵「原地转身」从另一解通路溜过去。
     *
     * 绕自己的质心把一块板转 180°，质心一格都不动（homeDist = 0），
     * 但它留在自己家里的那道缝只有 0.17u 宽 —— 带容差（3 格 ≈ 0.083u）
     * 和粗块（5 格 ≈ 0.14u）都会把它整条吃掉，_tile 照样贴得上（实测 96%~100%），
     * 于是 outMax ≤ inTolAlt + tileOk 这条通路照样放行。
     * 面积口径在这一族错法上是**结构性失效**的，只能换一个维度：
     *
     *   「质心没动、朝向却变了」= 原地转身。这是玩家真实动作里唯一会同时满足
     *   这两条的姿势，而「换一种分割」必然把板搬到别处去（实测 40 组手摆变体，
     *   残差 > shapeTol 的板离家最近也有 0.158u）。
     *
     * 阈值 0.12u 落在两者中间：能拦下「转完再轻推 ≤0.12u」的一整片，
     * 又离另一解的下界留着 24% 余量。这条只关 inBounds 通路，
     * 主通路（逐块归位 + 朝向）本来就已经被 shapeOk 挡住了。 */
    var inPlaceTol = this.inPlaceTol == null ? 0.12 : this.inPlaceTol;
    /* v0.108：这条闸门只认「只有一块朝向不对」的情形。
     *
     * 用户 12/4 第一条反馈：四巧板最后一关（T 字型）按另一种拼法拼好不给过。
     * 用精确覆盖把那一关的合法拼法全搜出来（tools/_alt36.js）只有两种：
     * 题库解，和它的**整盘镜像**。T 字型左右对称，所以镜像盘同样是严丝合缝的
     * 合法解 —— 但镜像后大梯形 A 的质心只挪了 0.067u（0.9% 屏宽），朝向却变了，
     * 于是被这条闸门当成「原地转身」判死（实测 rawDiff 0.0013、整幅越界 0，
     * 几何上完全过关，只卡在这一条）。
     *
     * 区别「整盘镜像/另一种分割」与「单块原地转身」的干净信号是**几块朝向不对**：
     *   · 单块转身 → 只有那一块 shape 残差超限，其余各块仍在自家朝向上；
     *   · 整盘镜像 / 换一种分割 → 必然有多块同时不在题库朝向上。
     * 所以只有「超限的块数 ≤ spinBadMax」时才算原地转身；多块同时超限属于合法另一解，
     * 交给 rawDiff / outAbs / tile / grid 四条去管（它们才是面积与贴边的口径）。 */
    var shapeBadN = 0;
    for (i = 0; i < res.pieceShape.length; i++) if (res.pieceShape[i] > tolShape) shapeBadN++;
    res.shapeBadN = shapeBadN;
    var spinBadMax = this.spinBadMax == null ? 1 : this.spinBadMax;
    var inPlaceSpin = -1;
    if (shapeBadN <= spinBadMax) {
      for (i = 0; i < res.ownDist.length; i++) {
        if (res.ownDist[i] <= inPlaceTol && res.pieceShape[i] > tolShape) { inPlaceSpin = i; break; }
      }
    }
    res.inPlaceSpin = inPlaceSpin;
    /* 这条通路的「戳出剪影」上限单独放宽到 inTolAlt：
     * tileOk 已经把「每条边都有归属」卡死了，真正会戳出去的只剩贴边那点手摆误差
     *（实测另一种分割 + ±0.10u 手摆，outMax 到 16%，但每条边都贴得上）。
     * 沿用 inTol=6% 会把这种合法拼法误杀。 */
    /* v0.94：altTiling = false 时这条通路整条关掉（四巧板），
     * 只剩「逐块回家 + 朝向对」那条主通路 —— 细见构造函数里 altTiling 的注释。
     *
     * v0.101：四巧板重新打开这条通路。v0.94 关它是为了堵「绿块被拧着放也算过」，
     * 但真正堵住那类错法的是**同一批**改的 shapeTol 0.22→0.12 与 inPlaceSpin 闸门
     *（实测四巧板 4 块 × 7 个角度全拦，一条不漏）。关掉通路的副作用是：
     * 几何上完全合法的另一种拼法被判死 —— 第 2 关把绿块与蓝三角互换，
     * 轮廓严丝合缝、四块互不重叠，却提示「小三角 不在这里」（用户 12/4 录屏）。
     * 越界门槛同时从「逐块」改成「整幅」，理由见 _outside 的注释。 */
    var inTolAltAbs = this.inTolAltAbs == null ? 0.13 : this.inTolAltAbs;
    /* v0.101：再加一道「网格」闸 —— 所有边必须落在 45° 网格上（见 _gridDev）。
     * 它只关「另一解」通路：主通路本来就有逐块朝向残差（shapeTol）盯着，
     * 而这条通路必须容纳「换了位置的另一解」，没法用逐块朝向判，只能退一步
     * 要求「角度是量化过的、不是随手拧的」。 */
    res.gridDev = this._gridDev(nrm);
    var gridOk = res.gridDev <= (this.gridTolDeg == null ? 1.5 : this.gridTolDeg);
    /* v0.108：另一解通路再加一道裸对称差上限。
     * v0.101 只看带容差的 diff（3%）+ 整幅越界 13%，而 13% 已经大到能装下
     * 「整块搬到别的轮廓里」的错拼：轮廓差 10% 上下、接缝又碰巧贴得上，就放过了。
     * 0.13 是合法另一解 + 手摆 ±0.15u 的实测上限；再粗的错拼直接拦。
     * 第 6 关那张错拼裸差 0.129 虽在线上，但贴边 0.854 与整幅越界 0.110
     * 都过不了 0.92 / 0.08 两道，仍会被判死。 */
    var rawAltCap = this.rawAltCap == null ? 0.13 : this.rawAltCap;
    var rawAltOk = res.rawDiff <= rawAltCap;
    /* v0.133：**只有一块朝向不对 ⇒ 这不是「另一种分割」**。
     * 用户 12/13 第 5 关那盘：小三角转了 90°（= 翻了一次面）再推 0.1u，
     * shapeMax 0.667（超阈值 5 倍）、并集差异只有 1.42% —— 于是被这条通路放行。
     * 原先只有 inPlaceSpin 一关，而它要求「质心离家 ≤0.08u」，这一盘刚好偏 0.1u，
     * 从缝里漏了过去。
     * 「换一种分割」在几何上必然是多块同时换位置/朝向（v0.108 那条注释实测：
     * 整盘镜像、两块互换都是 ≥2 块）；**恰好一块朝向不对**,只能是这一块摆错了。
     * 所以这条路要求超限块数 ≥2。 */
    var altMulti = shapeBadN > spinBadMax;
    /* v0.134：**整幅旋转不算「另一种拼法」**。
     *
     * 用户 12/13 第二次反馈（平行四边形关，图 7544d96a）：「这关的小梯形，多移动
     * 几次还是能通过，没有真正解决到问题。」—— v0.133 的手性闸门只管翻面，
     * 挡不住这条：把盘面整体转 k 度之后，**每块板的朝向都和题库不一致**，
     * 于是 shapeBadN 直接等于板数（4~7），轻松越过「≥2 块」这道门，
     * 而平行四边形 180° 自对称、转完剪影严丝合缝 —— 单块错摆就被当成「另一解」放行。
     *
     * 干净的判据：把「整幅朝向」这个自由度先消掉再数坏块。
     * 对 8 个整幅旋转各量一次 shapeBadN，取最小值 badMin：
     *   · 标准解被整体转过 → 某个 k 上 badMin = 0；
     *   · 单块错摆 → 任何整幅旋转都救不了它，badMin = 1；
     *   · 真的换了分割 / 整盘镜像 → 无论怎么转都是多块不同，badMin ≥ 2。
     * 只有 badMin ≥ 2 才算「另一解」，与 v0.108 的原始意图完全一致，
     * 只是把「整幅朝向」这个无关变量从计数里扣掉了。 */
    var badMin = shapeBadN;
    if (shapeBadN > spinBadMax && this.targPolys && nrm.length) {
      var savedAssign = this._shapeAssign;
      for (var rk = 45; rk < 360; rk += 45) {
        var shs = this._shape(rotPolys(nrm, rk));
        var bn2 = 0;
        for (i = 0; i < shs.length; i++) if (shs[i] > tolShape) bn2++;
        if (bn2 < badMin) badMin = bn2;
        if (badMin <= spinBadMax) break;
      }
      this._shapeAssign = savedAssign;   // _shape 会覆盖指派结果，别污染 ownDist 的调用方
    }
    res.badMin = badMin;
    altMulti = badMin > spinBadMax;
    /* v0.136：**「每块朝向都对、只是换了位置」的另一种合法铺法**。
     *
     * 用户 12/15 七巧板第 8 关（直角梯形）：玩家拼的是另一种铺法 —— T1/T3/T4/P 留在原位，
     * T2、S、T5 三块互换到别的空位，七块严丝合缝铺满同一个剪影（实测并集对称差 0、
     * 两两重叠 0）。但换位之后每块都还在它自己那种「形状 + 朝向」的标准姿态上
     *（T2 angle90、S 正方形、T5 angle90 恰好都与题库里某个同形槽位同向），
     * 于是 shapeBadN = 0、badMin = 0 —— 被 v0.133 那条「另一解必须 ≥2 块朝向不对」
     * 的闸门整条挡死，报了「大三角② 不在这里」。
     *
     * 单块轻微错摆（0.14u）同样是 shapeBadN = 0，区别只在**位移量级**：
     *   · 手摆错位是手抖量级：把全部关卡逐块逐方向扫一遍（tools/_tmp_sweep.js 口径），
     *     能过「越界 / 贴边 / 网格 / 裸差」这组面积闸的单块错位最大只到 0.3u，0.5u 起 0 样本能过；
     *   · 换一种铺法必然把若干块整块搬到另一个空位：本关实测 2.0u / 2.0u / 4.0u。
     * 所以给这一类另一解再开一条口：**0 块朝向不对 + 至少有一块离「所有同形槽位」
     * 都 ≥ relocMinU（0.5u）+ 已经过了 inBounds 的那组面积闸**。
     *
     * 距离取「到最近同形槽位的距离」，不能用 _shapeAssign 的 ownDist：
     * 同形板（两块大三角 / 两块小三角）经质心对齐后与两个槽位的形状残差都是 0，
     * 贪心指派会在「一块挪了 0.25u」时把两块同形板互换成对方槽位 → ownDist 虚高到 3u，
     * 把 v0.134 的「整幅旋转 + 单块错摆」110 例又放过去（实测 71 例漏网）。
     * 最近同形槽位距离对「挪了 0.25u」恒为 0.25，对「真搬走」才是 2~4u，不受指派影响。
     * 它也必须过了 altBaseOk（越界/贴边/网格/裸差）才算 —— 否则单块 0.25u 错位盘
     *（贴边 0.78 本来就不过）会因为 relocMax 虚高而提前把 drift 闸门关掉。 */
    var relocMax = 0;
    var tgT = this.targPolys || [], tgA = this.targArea || [];
    var tgC = new Array(tgT.length), tgi;
    for (tgi = 0; tgi < tgT.length; tgi++) tgC[tgi] = G.centroid(tgT[tgi]);
    var uPx = this.unitPx > 0 ? this.unitPx : 1;
    for (i = 0; i < nrm.length; i++) {
      if (!nrm[i] || nrm[i].length < 3) continue;
      var pc = G.centroid(nrm[i]), ai = Math.abs(G.area(nrm[i])), near = 99;
      for (tgi = 0; tgi < tgT.length; tgi++) {
        if (!tgA[tgi] || Math.abs(tgA[tgi] - ai) / ai > 0.10) continue;
        var ddx = pc[0] - tgC[tgi][0], ddy = pc[1] - tgC[tgi][1];
        var dd = Math.sqrt(ddx * ddx + ddy * ddy) / uPx;
        if (dd < near) near = dd;
      }
      if (near > relocMax) relocMax = near;
    }
    res.relocMax = relocMax;
    var relocMinU = this.relocMinU == null ? 0.5 : this.relocMinU;
    /* v0.139：altReloc 通路的贴边线单独放宽到 tileMinAltFrac（0.75），
     * 主通路（原地转身判定）仍用 tileMinFrac（0.92），两者互不影响。
     * 原因：被搬去「另一解空位」的板压不中题库槽位、拿不到 snapOnOverlap 吸附，
     * 只能靠手放，多块接缝累积后贴边掉到 0.59~0.88；而这盘其余闸门（diff、
     * 越界、网格、形状、relocMax）全过，本就是合法另一解。
     * 0.75 的取值实测：v136「另一解再挪偏 0.3u」的贴边 0.667 仍被这道线拦住，
     * 放到 0.65 才会漏 —— 所以 0.75 只救手摆、不放错拼。见 config.FREE 注释。 */
    var altTileMin = this.tileMinAltFrac == null ? (this.tileMinFrac == null ? 0.95 : this.tileMinFrac) : this.tileMinAltFrac;
    var tileOkAlt = tile.min >= altTileMin;
    var altBaseOk = res.outAbs <= inTolAltAbs && tileOkAlt && gridOk && rawAltOk;
    /* 必须**原朝向**下就已经 0 块不对（shapeBadN===0），不能用 badMin：
     * 整幅转 90/180/270° + 单块错摆 0.25u 的盘，在「转回来」的那个帧里 badMin 也是 0
     *（v0.134 的 110 例），但它原帧 7 块全部朝向不符 —— 那种盘要交给下面的旋转救场
     *（先转正、再严格判 altOff）处理，不能算另一解。 */
    var altReloc = shapeBadN === 0 && altBaseOk && relocMax >= relocMinU;
    res.altReloc = altReloc;
    altMulti = altMulti || altReloc;
    var inBounds = this.altTiling !== false && !opt.altOff &&
      res.outAbs <= inTolAltAbs && tileOk && gridOk && rawAltOk &&
      inPlaceSpin < 0 && altMulti;
    res.inBounds = inBounds;
    /* v0.91：粗块差异 —— 两条通路都要过（另一解那条也受它约束）。 */
    res.chunkDiff = this._chunk(this.chunkR);
    var tolChunk = this.chunkTol == null ? 1 : this.chunkTol;
    var chunkOk = res.chunkDiff <= tolChunk;
    /* 通过只看**原朝向**：题目要的是那个朝向的图案，整体转 90° 拼对了也不算过
     *（否则玩家把人物横着放也能通关）。旋转/镜像只用来把失败理由说准。
     * 四条同时成立才算拼对：
     *   ① 带容差的对称差够小（形状对得上）
     *   ② 裸对称差没超上限（带子兜不住整体形状不对）
     *   ③ 粗块差异够小（没有真缺口/真多余）
     *   ④ 每块板要么在自己家附近**且朝向对**，要么整幅都在剪影里（另一解） */
    var cap = this.rawCapDiff == null ? 1 : this.rawCapDiff;
    var okCore = d0.diff <= pass && this.rawDiff <= cap && chunkOk &&
      ((res.homeMax == null || res.homeMax <= tolHome) && shapeOk || inBounds);
    /* v0.133：手性闸门 —— 放在最后一道，只在「其它条件都过了」时才花那几毫秒：
     * 已经判错的盘面不必再算。翻面件的面积/并集/贴边全都像对的，只有这一条看得见它。
     * 注意它对**两条通路**都生效（主通路与 inBounds），因为翻面不是「另一种分割」。 */
    res.mirrorPiece = -1;
    /* v0.143：**翻面互补的「另一种分割」不握手性闸门**。
     * 四巧板第 17 关有两块梯形的第二种合法拼法：A 不翻面 + 180°、C 翻面 + 0°，
     * 两条斜边互补，四块仍铺满同一剪影 —— 但 A、C 相对题库各是镜像姿态，
     * 被 v0.133 的手性闸门判成 PIECE_MIRROR（「大梯形 翻面了，翻回来」）。
     * 真机手摆必然带缝：截图实测 diff 2.7% / rawDiff 11% / outAbs 10% /
     * tile 0.86，逐像素零差那版永远不会触发（首版就踩了这个坑）。
     *
     * 正确的区分是**几块翻了**：v0.133 拦的是「一块翻面 + 轻推」的错拼
     *（_handCount=1），而互补解是**两块同时翻**、彼此把斜边补上（_handCount≥2）。
     * 所以：只有「≥2 块只转不翻对不上 + 没翻面的块都在自己槽位上 + 全局面积闸全过
     * + 没压叠」才放行；单块翻面照旧判 PIECE_MIRROR。面积闸沿用另一解通路的成熟口径
     *（rawAltCap / inTolAltAbsMirror / tileMinAltFrac / chunkTol），不放宽。
     *
     * 位移闸为什么在这里单量一次：_driftU 靠「只转不翻」配对，镜像盘天然配不齐，
     * 返回 null 后整条漂移闸会静默跳过。于是「A/C 翻面互补 + B 挪偏 0.14u」也能过。
     * _handCount 顺手量出每块未翻面板到自己可配对槽位的质心距离（u），
     * 阈值沿用 driftTol（core 里就是 FREE.slotTolU）。截图位姿实测 0.050u，
     * 单块挪偏 0.14u 那盘 0.165u —— 门放在 0.12u，两边都有余量。 */
    var flipBad = 0, shiftInfo = { checkShift: true, worstShift: 0 };
    if ((okCore || shapeMax > tolShape) && res.homeMax <= tolHome) {
      flipBad = this._handCount(nrm, shiftInfo);
    }
    res.flipBad = flipBad;
    res.mirrorShiftU = shiftInfo.worstShift;
    var mirrorShiftTol = this.driftTol == null ? 0.12 : this.driftTol;
    var mirrorShiftOk = shiftInfo.worstShift <= mirrorShiftTol;
    var mirrorOutTol = this.inTolAltAbsMirror == null ? inTolAltAbs : this.inTolAltAbsMirror;
    var mirrorPair = flipBad >= 2 && mirrorShiftOk && rawAltOk && res.outAbs <= mirrorOutTol &&
      tileOkAlt && gridOk && res.chunkDiff <= tolChunk;
    /* 压叠另算：_diagnose 的最后一步才填 res.overlaps，这里先用几何求交现算一遍
     *（_handCount 触发时最多两块要确认，成本可忽略）。 */
    if (mirrorPair) {
      for (var oi = 0; oi < nrm.length && mirrorPair; oi++) {
        for (var oj = oi + 1; oj < nrm.length; oj++) {
          var oa = Math.abs(G.area(nrm[oi])), ob = Math.abs(G.area(nrm[oj]));
          if (G.overlapArea(nrm[oi], nrm[oj]) > Math.min(oa, ob) * 0.004) { mirrorPair = false; break; }
        }
      }
    }
    /* 跑手性的时机（两个都要求「这块还在自家附近」，否则就不是「翻错」而是「换了一种分割」）：
     *   ① 其它条件都过了 —— 要放行，必须再验手性；
     *   ② 有块的形状残差超限 —— 先把「是谁、是不是翻面」算准，
     *      否则会被 PIECE_SPIN 报成「方向不对」，玩家去转再转也没用，得翻回来。
     *
     * 为什么要卡 homeMax：v0.101 那条「另一解」的合法盘面（四巧板第 2 关绿/蓝互换）
     * 里，绿块 C 恰好是「目标 C 的镜像姿态」—— 它其实只是**换了个区域**（ownDist 0.42u），
     * 不是翻面。拿「镜像能不能对上」当唯一判据会把这盘误杀（实测 v0.101 直接 0/40）。
     * 翻面件的特点是「位置没怎么动、只是反了」，所以先要求它还在家附近。 */
    /* v0.143：mirrorPair 只**解除手性闸门的那张否决票**（mirrorPiece=-1），
     * 其余闸门（inBounds / hole / 压叠）照常走 —— 绝不直接写 res.ok=true。
     * 漂移闸在镜像盘上配不齐（_driftU=null），改由上面的 mirrorShiftU 直接卡住
     * 未翻面块的位移；否则「翻面互补」会变成万能通行证。 */
    if ((okCore || shapeMax > tolShape) && res.homeMax <= tolHome) res.mirrorPiece = mirrorPair ? -1 : this._hand(nrm);
    res.ok = okCore && res.mirrorPiece < 0;

    /* v0.116：**单块漂移闸门** —— 「每块板离它该在的位置有多远」，去掉公共平移之后量。
     *
     * 为什么非加不可（用户 12/9 图一/图二：四巧板第 21、25 关「摆得很乱却给过」）：
     *   judge 把整盘按**面积质心**对到目标上，一块挪开 d 会让质心跟着走 w·d
     *   （w = 该块占面积），于是这块在归一化坐标里只剩 (1-w)d —— 这就是 v0.109
     *   在「槽位松弛」里修掉的同一个毛病，但**主通路 homeTol 这一刀没修**：
     *   实测那一盘（第 21 关，0.42/0.47/0.34u 三块一起往下左挪）homeMax 只量出
     *   0.25，刚好压在 0.25 的线上，于是 diff 1.2% / raw 11% 就判过了 ——
     *   而画面上是三块板整块错开、轮廓断成两截。
     *   换成「配对 + 公共帧残差」量：同一盘 0.244u，仍在 0.25 线下；再收到 0.18
     *   才拦得住（实测那两盘 0.323 / 0.258）。
     *
     * 口径：只有「配得齐」时才量（每块都能找到同形、同朝向、只差平移的槽位）。
     * 配不齐说明这盘不是题库那副图（另一解 / 镜像 / 缺块），交给原来的通路判，
     * 这里不掺和。配对半径 3×容差，量出来的 res 才是真正把门的数。
     * 只在「本来就要判过」时算 —— 已经判错的没必要再花这几毫秒。 */
    res.drift = null;
    res.driftOk = true;
    /* v0.116：**「本来要判过」之外，还有一条路也要先量一遍** —— 下面 `tryRotate`
     * 那条「整幅转 45/90°…也算过」的救场分支会递归 judge 一份**旋转过的**多边形。
     * 而配对（onlyShift）比对的是每块自身顶点相对自己质心的角度，整盘一转全变，
     * 配对必然失败 → 闸门在那条路上**静默失效**。
     * 实测：单块偏 0.24~0.54u 的盘面，主通路被闸门判否，紧接着被「整幅转 45°」
     * 救回来（diff 2.1% ≤ 3% 的粗筛照样过），闸门等于没装。
     * 所以这里把「会不会走旋转救场」也算进来：先量准，量出漂移过大就**不许旋转救场**。 */
    if (this.unitPx > 0 && (res.ok || opt.tryRotate !== false)) {
      var driftU = this._driftU(nrm);
      res.drift = driftU;
      /* v0.136：altReloc 的盘面天然「每块都离家很远」—— 配对若成功量出来的就是
       * 「换了位置的距离」而不是「摆散了」，不能拿 driftTol 当错。放它进 inBounds 的
       * 面积闸去判（那条通路本来就要求越界/贴边/网格/裸差全过）。 */
      if (!res.altReloc && driftU != null && driftU > (this.driftTol == null ? 0.22 : this.driftTol)) {
        res.ok = false; res.driftOk = false;
      }
    }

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
      /* v0.102：整幅差异已经小到 2.2% 以内 —— 两块影子几乎逐像素重合，
       * 此时的「空洞」只可能是一条手摆缝（一块偏 0.3u，手机上约 14px）。
       * 这种缝该放过：玩家看着就是拼好了（用户 12/3 第 58 关「回眸」录屏），
       * 拿面积绝对值把它判死，只会换来「我明明拼对了却不给过」。
       * 相对口径 hole.max 继续生效 —— 整块缺失/整块搬走时它会逼近 1，
       * 而那种错法的整幅差异必然远大于 2.2%，两条判据不会互相放水。 */
      var tightDiff = d0.diff <= 0.022;
      if (hole.max > tolHole || (!tightDiff && hole.abs > tolAbs)) res.ok = false;
    }

    /* v0.116：漂移闸门已经确认「就是这副图，但某块摆散了」时，不许再用整幅旋转救场。
     * 那盘的错不在朝向，而在散 —— 转是怎么也转不好的，救回来只会把乱摆盘判过。 */
    if (!res.ok && opt.tryRotate !== false && res.driftOk !== false) {
      /* 先只试纯旋转，再试镜像。顺序不能反：图形本身有镜像对称时，
       * 「转 180°」和「转 90°+镜像」在几何上等价，两者 diff 都是 0，
       * 按 diff 最小去挑会随机落到镜像上 —— 而玩家实际干的只是把整幅转了一下。
       *
       * v0.110：**45° 步进的整幅旋转也要认**。板件角度本来就量化到 45°
       * （GESTURE.ringSnap=45，解库里的角度全是 45 的倍数），所以玩家能把整幅图
       * 转 45° 拼出来 —— 那是**同一个解**，不是错。旧版只试 90/180/270，
       * 45/135/225/315 一律判死（用户 12/5 图一：七巧板第 5 关长方形整幅转了 45°，
       * 面积/轮廓完全对得上，却报「某块不在这里」）。
       * 命中不再只用来"解释为什么错"，而是**直接判过**：旋转后的位姿同样要过
       * 裸差 / 越界 / 空洞那几关（走一遍完整 judge，所以这里不是放水）。
       * 镜像仍然判错 —— 那是另一幅图。 */
      var rots = [90, 180, 270];
      var spin45 = this.spin45 !== false;
      if (spin45) rots = [45, 90, 135, 180, 225, 270, 315];
      /* v0.134：**先转回来，再判**。
       *
       * 旧写法是把**盘面**转 k 度，拿转过的盘去和「没转的目标」比：
       *   · 转过的盘上，每块板的朝向都和题库不一致 → pieceShape 全部超限；
       *   · 而「另一解」那条通路（inBounds）的开门条件是「超限块数 ≥2」，
       *     于是**任何整幅旋转都被当成了一次合法的另一种分割**。
       * 平行四边形（用户 12/13 那张图）正好 180° 自对称：剪影怎么转都一样，
       * 所以「标准解把一块挪歪」的盘，转 180° 后剪影仍然对得上，四块全被判成
       * 朝向不对 → inBounds 放行 → 结算卡「拼好了」。用户原话：
       * 「这关的小梯形，多移动几次还是能通过」—— 挪几次都是这条缝。
       *
       * 现在改成把**盘面转回目标朝向**（rotPolys(nrm, -k)）再做一次**严格判定**
       * （altOff 关掉另一解通路）。等价于问一句：「你这一盘，转回去之后
       * 是不是正好就是标准解？」—— 整幅真的转过的盘，转回去逐块归位、朝向、漂移
       * 全部为 0，照常判过；而「挪歪一块」的盘转回去还是挪歪的，严格通路判否。
       * 这也是唯一能让「整幅旋转」和「单块错摆」在同一把尺子下量的判法：
       * 旋转是整体性质，必须先消掉它，逐块残差才有意义。 */
      var hit = null, k2;
      var spinBadMax2 = this.spinBadMax == null ? 1 : this.spinBadMax;
      for (k2 = 0; k2 < rots.length; k2++) {
        var back = rotPolys(nrm, rots[k2]);
        rasterUnion(back, this.cand);
        if (this._diff().diff > pass) continue;   // 粗筛：转回来剪影都对不上，不必细判
        /* ① 转回来正好是标准解 —— 这就是「整幅转了一下」，判过。 */
        var rb = this.judge(back, {
          pass: pass, near: near, tryRotate: false, altOff: true
        });
        if (rb.ok) { hit = { rot: rots[k2], mirror: false, res: rb }; break; }
        /* ② 转回来的盘面若只是「单块错位」，不许走另一解通路救场（见上面 badMin 的注释）。 */
        if (rb.badMin <= spinBadMax2) continue;
        /* ③ 整幅转过、且转回来确实换了一种合法分割 —— 按原来的口径再判一次。 */
        var rr = this.judge(back, { pass: pass, near: near, tryRotate: false });
        if (rr.ok) { hit = { rot: rots[k2], mirror: false, res: rr }; break; }
      }
      if (!hit) {
        var cands = [
          { rot: 0, mirror: true }, { rot: 90, mirror: true },
          { rot: 180, mirror: true }, { rot: 270, mirror: true }
        ];
        for (k2 = 0; k2 < cands.length; k2++) {
          var pl2 = mirPolys(nrm);
          if (cands[k2].rot) pl2 = rotPolys(pl2, cands[k2].rot);
          rasterUnion(pl2, this.cand);
          if (this._diff().diff <= pass) { hit = { rot: cands[k2].rot, mirror: true }; break; }
        }
      }
      /* 掩码必须回到原朝向，否则差异图和「判否」这个结论对不上 */
      rasterUnion(nrm, this.cand);
      if (hit && hit.res) {
        /* 整幅转了 45/90/… 但确实是这副图 → 判过。数值沿用旋转后那一次，
         * 差异图 / 点名都对着已经转正的位姿，不会画反。 */
        var out = hit.res;
        out.rot = hit.rot; out.mirror = false; out.wholeRot = hit.rot;
        this.last = out;
        return out;
      }
      if (hit) { res.rot = hit.rot; res.mirror = hit.mirror; }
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
        /* v0.91：归一化基准从「sqrt(这块面积)」换成「1u = unitPx 世界单位」。
         * 手摆误差是绝对量（≤0.15u），不是相对量；除以 sqrt(面积) 会让同一份
         * 误差在小板上被放大（四巧板最小块 0.5u²：0.15u → 0.21；最大块 2.5u²：0.095），
         * 阈值只能迁就最差的那块，于是 0.35u 的真错位也一起放过了。
         * unitPx 没被 core 写进来时（老脚本 / Node 自检）退回旧口径。 */
        var base = this.unitPx > 0 ? this.unitPx : Math.sqrt(a);
        dist[i] = Math.sqrt(
          (c[0] - tC[best][0]) * (c[0] - tC[best][0]) +
          (c[1] - tC[best][1]) * (c[1] - tC[best][1])
        ) / base;
      }
      if (dist[i] > worst) { worst = dist[i]; wi = i; }
    }
    res.homeDist = dist;
    res.homeMax = worst;
    res.homeWorst = wi;
  };

  /* v0.84：逐块越界比例 —— 这块有多大面积落在目标剪影之外。
   * 归一化坐标下算（调用方已经把图形质心对到画布中心）。
   *
   * v0.101：同时累计**整幅**越界量 this.outAbsSum。
   * 逐块比例除以的是这块自己的面积，最小那块只占整幅 8%，同一份手摆误差
   * 在小板上量出来是大板的 2.2 倍 —— 四巧板第 2 关实测：手摆 ±0.10u，
   * 小三角 B 的逐块越界就冲到 23%，而整幅只有 4.6%。
   * 「另一解」通路原来用逐块比例当门槛，于是玩家的合法拼法被小三角拖死
   *（用户 12/4 录屏：绿块与蓝三角互换，轮廓严丝合缝，却提示「小三角 不在这里」）。 */
  FreeJudge.prototype._outside = function (polys) {
    var n = polys.length, out = new Array(n), i, j, absSum = 0;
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
      absSum += o;
    }
    this.outAbsSum = this.targTotal ? absSum / this.targTotal : 0;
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

  /* v0.91：逐块朝向残差（见构造函数 shapeTol）。
   * 先把这块平移到「最像它的那块目标板」上（质心对齐），再量对称差。
   * 平移被对齐消掉，剩下的只有形状/朝向差异 —— 这正是 homeTol 看不见的那一半。
   * 只与面积相同的目标块比（面积差 >2% 不可能是同一块）。
   *
   * 关键是**一块目标板只能认领一块候选板**（贪心指派，成本低的先配）：
   * 七巧板里两块小三角形状完全一样，如果各自「就近投靠」，把 T4 原地转 90° 之后
   * 它会正好落在 T5 的位置上 —— 于是投靠 T5、残差 0，看起来完美，实际上
   * 它自己的位置空着、T5 还被压着。指派把这种「抢别人的家」挡掉了：
   * T5 那块板抢先认领了自己的家，转歪的 T4 只能跟自己的家比，残差立刻变 0.67。
   * 返回逐块 0~2（0 = 完全重合，2 = 毫无关系）。 */
  FreeJudge.prototype._shape = function (polys) {
    var tg = this.targPolys || [], ta = this.targArea || [], n = polys.length;
    var out = new Array(n), i, j, k;
    if (!tg.length) { for (i = 0; i < n; i++) out[i] = 0; return out; }
    var BIG = 99, C = new Array(n);
    for (i = 0; i < n; i++) {
      var p = polys[i], row = new Array(tg.length);
      var a = (p && p.length >= 3) ? Math.abs(G.area(p)) : 0;
      var pc = a > 0 ? G.centroid(p) : null;
      for (j = 0; j < tg.length; j++) {
        var aj = ta[j];
        row[j] = BIG;
        if (!a || !aj) continue;
        /* 面积配准留 10% 余量：验收脚本的「手摆误差」是逐顶点抖动的（会把多边形
         * 轻微拉变形，面积浮动 5% 上下），2% 会把整块板判成「配不上任何目标块」。
         * 而题库里不同尺寸的板面积至少差一倍（1u² vs 2u²），10% 不会串味。 */
        if (Math.abs(aj - a) / a > 0.10) continue;
        /* 质心对齐（只平移，不旋转） */
        var dx = G.centroid(tg[j])[0] - pc[0], dy = G.centroid(tg[j])[1] - pc[1];
        var moved = new Array(p.length);
        for (k = 0; k < p.length; k++) moved[k] = [p[k][0] + dx, p[k][1] + dy];
        var ov = G.overlapArea(moved, tg[j]);
        if (ov < 0) ov = 0;
        var v = (a + aj - 2 * ov) / (0.5 * (a + aj));
        row[j] = v < 0 ? 0 : (v > 2 ? 2 : v);
      }
      C[i] = row;
    }
    /* 贪心指派：每次取全局最小成本的一对，双方都划掉。n ≤ 7，O(n³) 足够。 */
    var usedR = new Array(n), usedC = new Array(tg.length);
    var assign = new Array(n);
    for (i = 0; i < n; i++) { usedR[i] = false; out[i] = 0; assign[i] = -1; }
    for (j = 0; j < tg.length; j++) usedC[j] = false;
    for (var step = 0; step < n; step++) {
      var bi = -1, bj = -1, bv = BIG;
      for (i = 0; i < n; i++) {
        if (usedR[i]) continue;
        for (j = 0; j < tg.length; j++) {
          if (usedC[j]) continue;
          if (C[i][j] < bv) { bv = C[i][j]; bi = i; bj = j; }
        }
      }
      if (bi < 0) break;
      usedR[bi] = true; usedC[bj] = true;
      out[bi] = bv;
      assign[bi] = bj;
    }
    /* v0.108：记下「这块被指派到哪个目标槽位」。
     * 原地转身闸门必须用**自己的家**，不能用 _home 的「最大重叠目标」——
     * 合法的另一种拼法里，一块板被搬到别处，质心恰好落在另一个目标块附近，
     * _home 会把它认成那一家，shape 残差又大，于是被误判成原地转身。
     * 指派结果是按形状/面积配出来的，搬走的板仍然会指到同形的那一家，
     * 距离一下就能拉开。 */
    this._shapeAssign = assign;
    return out;
  };

  /* v0.91：粗块差异（见构造函数 chunkR / chunkTol）。
   * 与 _diff 同一套「膨胀后剩下的才算差」，只是半径换成更粗的 chunkR：
   * 手摆细缝在这个尺度上被彻底吃掉，还能留下来的就是玩家真的多拼/少拼了一块。 */
  FreeJudge.prototype._chunk = function (r) {
    var c = this.cand, t = this.targ, tot = this.targTotal;
    if (!tot) return 1;
    if (!r) return 0;
    if (this._ckR !== r || !this.chunkDil) { this.chunkDil = dilateMask(t, r); this._ckR = r; }
    var cd = dilateMask(c, r);
    var e = 0, m = 0, i;
    for (i = 0; i < c.length; i++) {
      var a = c[i], b = t[i];
      if (a > b) { if (!this.chunkDil[i]) e += a - b; }
      else if (b > a) { if (!cd[i]) m += b - a; }
    }
    return Math.max(e, m) / tot;
  };

  /* v0.91：点→线段距离平方（_tile 用） */
  function segDist2(px, py, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1];
    var L2 = dx * dx + dy * dy;
    var t = L2 > 0 ? ((px - a[0]) * dx + (py - a[1]) * dy) / L2 : 0;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    var qx = a[0] + t * dx - px, qy = a[1] + t * dy - py;
    return qx * qx + qy * qy;
  }

  /* v0.91：这块拼得「严不严」—— 每条边要么压在图案外轮廓上，要么贴着邻板的边。
   *
   * 这是 v0.84 那条「每块都在剪影里」通路的替代品。那条通路是个后门：
   * 只要每块都没戳出剪影就放行，于是**把一块原地转了角度**也照样通过 ——
   * 转过之后的楔形还在剪影里，只是和自己家错开了（实测单块原地转 45°/90°/180°，
   * 放过率 48%/47%/69%）。面积口径全都看不见这件事：转过去的那块盖住了邻板，
   * 并集少掉的只是一圈薄缝，容差带一吃就没了。
   *
   * 边是不会骗人的：一次合法拼法里，任何一条边都只有两种去处 ——
   * 压在轮廓上，或者和邻板的边重合（宽不超过手摆误差）。
   * 转过角度的板，它的边既不在轮廓上，也不和任何边平行贴合，只有端点附近能凑上。
   *
   * 返回逐块的「贴合边占比」与最差的那块。实测（103 关）：
   *   标准解 / 手摆 ±0.15u / 另一种合法分割 都在 0.95 以上；
   *   单块原地转 45°/90°/180° 最差的一块普遍掉到 0.5~0.8。
   */
  FreeJudge.prototype._tile = function (polys) {
    var n = polys.length, i, j, k, s, m;
    var unit = this.unitPx > 0 ? this.unitPx : 100;
    var tol = unit * (this.tileTolU == null ? 0.18 : this.tileTolU);
    var cells = Math.max(1, Math.round(tol / CELL));
    if (this._tileCells !== cells || !this.tileBord) {
      var b = this.tileBuf || (this.tileBuf = new Uint8Array(CELLS * CELLS));
      var t = this.targ, x, y;
      b.fill(0);
      for (y = 0; y < CELLS; y++) {
        for (x = 0; x < CELLS; x++) {
          var id = y * CELLS + x;
          if (!t[id]) continue;
          if (x === 0 || y === 0 || x === CELLS - 1 || y === CELLS - 1 ||
              !t[id - 1] || !t[id + 1] || !t[id - CELLS] || !t[id + CELLS]) b[id] = 1;
        }
      }
      this.tileBord = dilateMask(b, cells);
      this._tileCells = cells;
    }
    var fracs = new Array(n), worst = 1, wi = -1, tol2 = tol * tol;
    for (i = 0; i < n; i++) {
      var p = polys[i];
      if (!p || p.length < 3) { fracs[i] = 1; continue; }
      var tot = 0, hit = 0;
      for (k = 0; k < p.length; k++) {
        var a0 = p[k], b0 = p[(k + 1) % p.length];
        var L = Math.sqrt((b0[0] - a0[0]) * (b0[0] - a0[0]) + (b0[1] - a0[1]) * (b0[1] - a0[1]));
        if (L < 1) continue;
        /* 采样密度：每半个宽容差一个点，最少 3 个、最多 24 个 */
        var K = Math.max(3, Math.min(24, Math.round(L / (tol * 0.5))));
        for (s = 0; s < K; s++) {
          var tt = (s + 0.5) / K;
          var px = a0[0] + (b0[0] - a0[0]) * tt, py = a0[1] + (b0[1] - a0[1]) * tt;
          tot++;
          var gx = Math.floor(px / CELL), gy = Math.floor(py / CELL);
          if (gx >= 0 && gy >= 0 && gx < CELLS && gy < CELLS && this.tileBord[gy * CELLS + gx]) { hit++; continue; }
          var near = false;
          for (j = 0; j < n && !near; j++) {
            if (j === i) continue;
            var q = polys[j];
            if (!q || q.length < 3) continue;
            for (m = 0; m < q.length && !near; m++) {
              if (segDist2(px, py, q[m], q[(m + 1) % q.length]) <= tol2) near = true;
            }
          }
          if (near) hit++;
        }
      }
      fracs[i] = tot ? hit / tot : 1;
      if (fracs[i] < worst) { worst = fracs[i]; wi = i; }
    }
    return { fracs: fracs, min: worst, at: wi };
  };

  /* v0.101：所有边是否都落在 45° 网格上（返回最大偏离角，单位度）。
   *
   * 这套拼图的板件角度是量化到 45° 的（点手柄 = 45°、环拖松手吸附
   * GESTURE.ringSnap = 45°、解库角度全为 45 的倍数），所以「每条边都平行于
   * 0°/45°/90°/135°」是一个与拼法无关的硬不变量 —— 换一种合法拼法也成立。
   *
   * 用途：堵「把一块拧几度再轻推」这一类。它既有大 homeDist（躲过原地转身闸门），
   * 又因为长边仍压在轮廓上而让 _tile 的贴合比例保持在 0.95 以上，
   * 于是从「另一解」通路漏过去（v0.94 用户截图里那块绿梯形就是拧着放的）。
   * 实测：合法解与另一种拼法恒为 0°；拧 6°/8°/10° 分别量出 6/8/10。
   * 取 1.5°：只留浮点误差，拦下 ≥2° 的一切。 */
  FreeJudge.prototype._gridDev = function (polys) {
    var worst = 0, i, k;
    for (i = 0; i < polys.length; i++) {
      var p = polys[i];
      if (!p || p.length < 3) continue;
      for (k = 0; k < p.length; k++) {
        var a = p[k], b = p[(k + 1) % p.length];
        var dx = b[0] - a[0], dy = b[1] - a[1];
        if (dx * dx + dy * dy < 1) continue;
        var ang = Math.atan2(dy, dx) * 180 / Math.PI;
        var m = ((ang % 45) + 45) % 45;
        var d = m < 45 - m ? m : 45 - m;
        if (d > worst) worst = d;
      }
    }
    return worst;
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
    /* v0.133：有块板是「反的」—— 翻过面。必须排在 PIECE_FAR / PIECE_SPIN 之前：
     * 那两条都带 !inBounds，而翻面件往往整幅差异极小、正好走在 inBounds 通路里，
     * 轮不到它们说话（用户 12/13 第三条那一盘就是这样：diff 1.05%、shapeMax 0.51）。 */
    if (res.mirrorPiece >= 0) {
      res.worstPiece = res.mirrorPiece;
      res.code = 'PIECE_MIRROR';
      return;
    }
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
    /* v0.91：位置没跑（或跑得不远），但朝向不对 —— 原地把一块转了角度。
     * 排在 PIECE_HOLE 前：这种局面「洞」和「压叠」都会同时出现一点
     *（转过去的楔形既压着邻块、又在自己家留了缺口），但对玩家来说要做的
     * 只有一件事：把这块转回来。说「有空位」会让他去搬错的板。 */
    if (!res.inBounds && res.shapeMax > (self.shapeTol == null ? 2 : self.shapeTol)) {
      res.worstPiece = res.shapeWorst;
      res.code = 'PIECE_SPIN';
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
