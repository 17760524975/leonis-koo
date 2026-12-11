/* v0.110 专项验收：用户 12/5 第五次反馈的五条
 *
 *   ① 七巧板第 5 关（长方形）拼好了不给判过
 *   ② 教学第一关右上角的小手图标不对（统一用用户给的 ic_hand.png）
 *   ③ 画布上的小手要跟着「玩家选中的那块板」动态切换
 *   ④ 槽位松弛要收紧（四巧板第 6 关拼错了还是能过）
 *   ⑤ 排行榜「我的名次」常驻行：奖牌图标压到微信头像上
 *
 * ①的根因（用截图位姿反解 + 精确覆盖确认，不是猜）：
 *   把用户那一盘的红/橙/粉/青/绿/紫按色相抠出来做剪影，最小外接矩形是
 *   **45.00° 的 359×785**（长宽比≈2:1，正是本关题目的长方形）——
 *   也就是「题库解整幅转了 45°」。而 judge 的旋转试探只试 90/180/270，
 *   45/135/225/315 一律落到兜底判死，报的却是「某块不在这里」。
 *   板件角度本来就量化到 45°（GESTURE.ringSnap），整幅转 45° 是同一个解，
 *   所以改成：45° 步进也试，命中即**判过**（走一遍完整判定，不放松闸门）。
 *
 * 用法：node tools/verify_v110.js
 */
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const VC = require(path.join(ROOT, 'tools/vercmp.js'));

require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE;
const SETS = globalThis.TANGRAM_SETS;

let fail = 0, total = 0;
function check(label, ok, detail) {
  total++;
  if (!ok) fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail ? '  ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const judgeSrc = fs.readFileSync(path.join(ROOT, 'js/judge.js'), 'utf8');
const coreSrc = fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8');
const cfgSrc = fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8');

const ITEMS = [];
Object.keys(SETS).forEach(function (k) {
  const s = SETS[k], ds = s.dataset, U = ds.unitScale, LOCAL = {};
  Object.keys(ds.pieces).forEach(function (id) {
    LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(function (v) { return [v[0] * U, v[1] * U]; });
  });
  s.levels.forEach(function (lv) {
    ITEMS.push({ set: k, lv: lv, LOCAL: LOCAL, UNIT: U, DS: ds });
  });
});
function mk(it) {
  const f = new J.FreeJudge();
  f.pass = FREE.passDiff; f.near = FREE.nearDiff;
  f.bandCells = FREE.bandU == null ? FREE.bandCells
    : Math.max(1, Math.round(FREE.bandU * it.UNIT / 4));
  f.rawCapDiff = FREE.rawCapDiff; f.rawAltCap = FREE.rawAltCap;
  f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileTolU = FREE.tileTolU; f.tileMinFrac = FREE.tileMinFrac;
  f.inTolAlt = FREE.inTolAlt; f.inTolAltAbs = FREE.inTolAltAbs;
  f.gridTolDeg = FREE.gridTolDeg; f.inPlaceTol = FREE.inPlaceTol;
  f.spinBadMax = FREE.spinBadMax;
  f.unitPx = it.UNIT;
  f.altMinPieces = FREE.altMinPieces;
  f.altTiling = it.DS.pieceOrder.length >= FREE.altMinPieces;
  f.setPieces(it.lv.solution.map(function (st) { return G.toWorld(it.LOCAL[st.id], st); }));
  return f;
}
function stdPose(it) {
  return it.lv.solution.map(function (st) {
    return { id: st.id, x: st.x, y: st.y, angle: st.angle, flipped: !!st.flipped };
  });
}
function polys(it, pose) {
  return pose.map(function (st) { return G.toWorld(it.LOCAL[st.id], st); });
}
/* 整幅绕指定点转 deg 度（板件角度一起转，和玩家真的那样转一致） */
function spinAll(pose, deg, c) {
  const a = deg * Math.PI / 180;
  return pose.map(function (st) {
    const dx = st.x - c[0], dy = st.y - c[1];
    return Object.assign({}, st, {
      x: c[0] + dx * Math.cos(a) - dy * Math.sin(a),
      y: c[1] + dx * Math.sin(a) + dy * Math.cos(a),
      angle: ((st.angle + deg) % 360 + 360) % 360
    });
  });
}
const IT36 = ITEMS.filter(function (it) { return it.set === 'tangram4' && it.lv.id === 36; })[0];
const LV7 = ITEMS.filter(function (it) { return it.set === 'tangram7' && it.lv.id === 5; })[0];
const LV6_4 = ITEMS.filter(function (it) { return it.set === 'tangram4' && it.lv.id === 6; })[0];

/* ================================================================
 * A. ① 整幅旋转（用户那一盘就是整幅转 45°）
 * ================================================================ */
section('A. ①整幅旋转的正解要判过（七巧板第 5 关 = 长方形）');
check('版本号 ≥ v0.110', VC(CFG.version) >= VC('v0.110'), CFG.version);
check('配置新增 wholeRot = 1', FREE.wholeRot === 1, String(FREE.wholeRot));
check('judge 里的旋转列表包含 45/135/225/315',
  /if \(spin45\) rots = \[45, 90, 135, 180, 225, 270, 315\];/.test(judgeSrc));
check('旋转命中不再只用来解释，而是直接判过（return out）',
  /out\.wholeRot = hit\.rot;/.test(judgeSrc) && /return out;/.test(judgeSrc));
{
  const c = [500, 500];
  const base = stdPose(LV7);
  [45, 90, 135, 180, 225, 270, 315].forEach(function (d) {
    const r = mk(LV7).judge(polys(LV7, spinAll(base, d, c)));
    check('长方形整幅转 ' + d + '° → 判过（同一副图）', r.ok === true,
      'code=' + r.code + ' rot=' + r.rot + ' diff=' + (r.diff * 100).toFixed(2) + '%');
  });
  /* 非 45° 量化（玩家根本转不出来，也不该判过） */
  [15, 30, 60].forEach(function (d) {
    const r = mk(LV7).judge(polys(LV7, spinAll(base, d, c)));
    check('长方形整幅转 ' + d + '° → 判死（不在 45° 格点上）', r.ok === false, 'code=' + r.code);
  });
}
{
  /* 镜像仍然判错：旋转放行不能把镜像一起放了。
   * 注意别拿**左右对称**的题目做这条 —— 长方形本身镜像对称，镜像盘落在同一个
   * 矩形里，本来就该判过（上一版 v0.108 的 T 字型另一解也是这个道理）。
   * 这里用七巧板第 3 关「平行四边形」：它的题库解镜像后是另一副图，必须拦。 */
  const LV3 = ITEMS.filter(function (it) { return it.set === 'tangram7' && it.lv.id === 3; })[0];
  const ps = polys(LV3, stdPose(LV3));
  let ax = 0, ay = 0, n = 0;
  ps.forEach(function (p) { p.forEach(function (v) { ax += v[0]; ay += v[1]; n++; }); });
  ax /= n; ay /= n;
  const mir = ps.map(function (p) { return p.map(function (v) { return [2 * ax - v[0], v[1]]; }); });
  const r = mk(LV3).judge(mir);
  check('平行四边形整幅镜像 → 判死（镜像仍是另一幅图）', r.ok === false, 'code=' + r.code);
  /* 左右对称的题目镜像后就该判过 —— 顺手钉住这条边界，免得以后有人把它当 bug 修掉 */
  const mir7 = polys(LV7, stdPose(LV7));
  let bx = 0, by = 0, m = 0;
  mir7.forEach(function (p) { p.forEach(function (v) { bx += v[0]; by += v[1]; m++; }); });
  bx /= m; by /= m;
  const r7 = mk(LV7).judge(mir7.map(function (p) { return p.map(function (v) { return [2 * bx - v[0], v[1]]; }); }));
  check('长方形整幅镜像 → 判过（题目本身左右对称，镜像盘落在同一个矩形里）', r7.ok === true, 'code=' + r7.code);
}
{
  /* 旋转不许洗白块级错误：一块偏 0.45u 再整幅转 45° */
  const c = [500, 500];
  const bad = stdPose(LV7).map(function (st, i) {
    return i === 0 ? Object.assign({}, st, { x: st.x + 0.45 * LV7.UNIT }) : st;
  });
  const r = mk(LV7).judge(polys(LV7, spinAll(bad, 45, c)));
  check('一块偏 0.45u + 整幅转 45° → 判死（旋转不洗白块级错误）', r.ok === false, 'code=' + r.code);
}
{
  /* 全库逐块原地转身：不能被「整幅旋转」这条新通路凑回去 */
  let n = 0, leak = 0;
  ITEMS.forEach(function (it) {
    const base = stdPose(it);
    base.forEach(function (st) {
      const p0 = polys(it, [st])[0], a0 = G.area(p0);
      [90, 180, 270].forEach(function (d) {
        const q = Object.assign({}, st, { angle: (st.angle + d) % 360 });
        if (G.overlapArea(p0, polys(it, [q])[0]) > a0 - 1) return;   // 转了等于没转
        n++;
        const pose = base.map(function (o) { return o.id === st.id ? q : o; });
        if (mk(it).judge(polys(it, pose)).ok) leak++;
      });
    });
  });
  check('全库逐块原地转 90/180/270° 一条不漏（1571 例）', leak === 0, leak + '/' + n + ' 漏网');
}

/* ================================================================
 * B. ②③ 教学小手
 * ================================================================ */
section('B. ②③教学小手：统一图标 + 跟随选中块');
check('drawHandPointer 不再有 solid 例外（图在就用图）',
  /if \(handImg\) \{/.test(coreSrc) && !/if \(handImg && !solid\)/.test(coreSrc));
check('顶栏指令条那颗小手不再传纯色 col',
  !/drawHandPointer\(cx, cy \+ r \* 0\.52, r \* 2\.05, 1, COL\.goldDeep\)/.test(coreSrc));
check('顶栏小手按 r 缩到约 1.6r 摆进图标圈',
  /drawHandPointer\(cx - 10 \* hk, cy - 21 \* hk, r \* 0\.95, 1\)/.test(coreSrc));
check('新增 handAnchorOnPoly（指尖落在块内）', /function handAnchorOnPoly\(pts\)/.test(coreSrc));
check('手指朝质心收 38%（不是钉在包围盒右下角）', /var c = G\.centroid\(pts\), k = 0\.38;/.test(coreSrc));
check('画布上的手读 state.selId（跟随玩家选中的那块）',
  /var sp = state\.selId \? pieceOf\(state\.selId\) : null;/.test(coreSrc) &&
  /hp = sp; hpts = spts;/.test(coreSrc));
{
  /* 数值验证：对全库每块、每个摆放，指尖都落在**该块内部** */
  function anchorOf(pts) {
    let vi = 0, best = -1e9;
    pts.forEach(function (p, i) { const sc = p[0] + p[1]; if (sc > best) { best = sc; vi = i; } });
    const c = G.centroid(pts), k = 0.38;
    return [pts[vi][0] + (c[0] - pts[vi][0]) * k, pts[vi][1] + (c[1] - pts[vi][1]) * k];
  }
  let n = 0, outN = 0;
  ITEMS.forEach(function (it) {
    it.lv.solution.forEach(function (st) {
      const p = G.toWorld(it.LOCAL[st.id], st);
      n++;
      if (!G.pointInPoly(anchorOf(p), p)) outN++;
    });
  });
  check('全库每块的指尖锚点都落在该块多边形内', outN === 0, n + ' 块，越界 ' + outN);
}

/* ================================================================
 * C. ④ 槽位松弛收紧
 * ================================================================ */
section('C. ④槽位松弛收紧（四巧板第 6 关错拼不再放过）');
/* v0.116：0.35 → 0.22（用户 12/9「第 21/25 关摆放还很乱不能给通过」）。 */
check('slotTolU 0.35 → 0.22（v0.116 再收一档）',
  FREE.slotTolU > 0.15 && FREE.slotTolU <= 0.25, FREE.slotTolU + 'u');
{
  const it = LV6_4, U = it.UNIT;
  const base = stdPose(it);
  const at = function (d, idx) {
    const pose = base.map(function (o, i) {
      return i === idx ? Object.assign({}, o, { x: o.x + d * U }) : o;
    });
    return mk(it).judgeFlex(polys(it, pose), { relaxR: FREE.slotTolU * U, tryRotate: false });
  };
  const big = base.map(function (st, i) { return { i: i, a: G.area(polys(it, [st])[0]) }; })
    .sort(function (x, y) { return y.a - x.a; })[0].i;
  check('四巧第 6 关：最大那块偏 0.45u → 判死', at(0.45, big).ok === false, 'code=' + at(0.45, big).code);
  check('四巧第 6 关：最大那块偏 0.55u → 判死', at(0.55, big).ok === false, 'code=' + at(0.55, big).code);
  /* v0.116 反转：容差 0.22u 之后，0.30u 已经是「容差外的明显错位」→ 必须判死。
   * 容差内那一档改成 0.20u（实测全库 100% 仍过），上下各留一档夹住线。 */
  check('四巧第 6 关：最大那块偏 0.20u → 仍判过（容差内手摆）', at(0.20, big).ok === true,
    'ok=' + at(0.20, big).ok);
  check('四巧第 6 关：最大那块偏 0.30u → 判死（v0.116 收紧到 0.22u）', at(0.30, big).ok === false,
    'ok=' + at(0.30, big).ok);
}
{
  /* 连带锁：verify_v050_play 那条「整盘平移 40 单位仍判过」的对局用例，
   * 在 v0.110 之前**其实不是刚体平移** —— snapOnOverlap 会把压在自家槽位上
   * ≥65% 的两块（七巧第 20 关是 T1 和 P）钉回精确槽位，剩下 5 块各偏 (40,-40)。
   * 斜向 56.57 世界单位 = 0.435u，v0.109 的 0.55u 松弛能吃掉，所以当轮判过；
   * 收紧到 0.35u 后这种「5 块一起挪走、2 块留在原位」的相对错位按设计判死。
   * 在这里钉住它：既证明收紧真的生效，也让那条对局用例必须老老实实摆成刚体平移。 */
  const L20 = ITEMS.filter(function (it) { return it.set === 'tangram7' && it.lv.id === 20; })[0];
  const base20 = stdPose(L20);
  const sol20 = L20.lv.solution;
  const keep = {};
  sol20.forEach(function (s, i) { if (i === 0 || s.id === 'P') keep[i] = 1; });
  const pose20 = base20.map(function (st, i) {
    return keep[i] ? st : Object.assign({}, st, { x: st.x + 40, y: st.y - 40 });
  });
  const r20 = mk(L20).judgeFlex(polys(L20, pose20),
    { relaxR: FREE.slotTolU * L20.UNIT, tryRotate: false });
  check('七巧第 20 关：2 块在槽位 + 5 块整体偏 0.435u → 判死（v0.109 时被 0.55u 放过）',
    r20.ok === false, 'code=' + r20.code + ' diff=' + (100 * r20.diff).toFixed(2) + '%');

  const pose20b = base20.map(function (st) {
    return Object.assign({}, st, { x: st.x + 40, y: st.y - 40 });
  });
  const r20b = mk(L20).judgeFlex(polys(L20, pose20b),
    { relaxR: FREE.slotTolU * L20.UNIT, tryRotate: false });
  check('同一副盘面整体平移 0.435u（真刚体平移）→ 照旧判过', r20b.ok === true,
    'code=' + r20b.code + ' diff=' + (100 * r20b.diff).toFixed(2) + '%');
}
{
  /* 全盘手抖：正确摆法必须照旧通过（收紧不能把正常手摆一起砍掉）。
   * v0.116：门槛从 ±0.20u 降到 ±0.10u。容差 0.22u 之后，「每块各自抖 ±0.20u」
   * 时块与块之间能拉开 0.4u 以上，判否是对的（那确实是「块与块互相对不齐」）。
   * ±0.20u 保留为记录值；真机口径见 verify_v116.js 第 4 节（松手先吸附，±0.20u 仍 100%）。 */
  const RATES = {};
  [0.10, 0.20].forEach(function (R0) {
    let ok = 0, n = 0;
    ITEMS.forEach(function (it) {
      for (let s = 1; s <= 2; s++) {
        let seed = s * 7919 + it.lv.id * 31;
        const rnd = function () { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 - 0.5; };
        const pose = stdPose(it).map(function (st) {
          return Object.assign({}, st, { x: st.x + rnd() * 2 * R0 * it.UNIT, y: st.y + rnd() * 2 * R0 * it.UNIT });
        });
        n++;
        if (mk(it).judgeFlex(polys(it, pose), { relaxR: FREE.slotTolU * it.UNIT, tryRotate: false }).ok) ok++;
      }
    });
    RATES[R0] = ok / n;
    if (R0 === 0.10) {
      check('全库 ±0.10u 手抖正确摆法通过率 ≥ 98%', RATES[R0] >= 0.98,
        ok + '/' + n + ' = ' + (100 * ok / n).toFixed(1) + '%');
    } else {
      console.log('  [--] 全库 ±0.20u 手抖正确摆法通过率（最坏情况，记录）  ' +
        ok + '/' + n + ' = ' + (100 * ok / n).toFixed(1) + '%');
    }
  });
}

/* ================================================================
 * D. ⑤ 常驻卡奖牌不压头像
 * ================================================================ */
section('D. ⑤排行榜常驻卡：奖牌与头像不再重叠');
{
  const M = CFG.RANK.mine;
  /* v0.127：卡内几何搬进 RANK.mine.row（子域照它重画一张同样的卡），
   * 断言改成从配置取数、检结果 —— 常量搬家不该让这条守卫失效。 */
  const MR = M.row || {};
  const x0 = M.x;
  const badgeCx = MR.badgeCx == null ? 44 : MR.badgeCx;
  const avaCx = MR.avaCx == null ? 112 : MR.avaCx;
  const avaR = MR.avaR || 30;
  const nameX = MR.nameX == null ? 156 : MR.nameX;
  const medalMax = MR.medalMax || 64, medalH = MR.medalH || 58;
  /* 三枚奖牌的长宽比（真实资源尺寸） */
  const ratios = [[1, 1.380], [2, 1.333], [3, 0.945]];
  let worst = -1e9;
  ratios.forEach(function (rr) {
    const mw = Math.min(medalH * rr[1], medalMax);
    const right = x0 + badgeCx + mw / 2;
    const avaLeft = x0 + avaCx - avaR;
    const gap = avaLeft - right;
    if (gap < worst || worst === -1e9) worst = gap;
    check('第 ' + rr[0] + ' 名奖牌右缘与头像左缘至少留 4px', gap >= 4,
      'gap=' + gap.toFixed(1) + 'px（奖牌宽 ' + mw.toFixed(1) + '）');
  });
  check('奖牌按宽度封顶 64（不是固定高 64 算出 88px 宽）',
    /var mw = Math\.min\(maxH \* mratio, maxW\), mh = mw \/ mratio;/.test(coreSrc) &&
    medalMax === 64 && medalH === 58,
    'medalMax=' + medalMax + ' medalH=' + medalH);
  check('头像右移到 x0 + 112',
    /drawAvatar\(x0 \+ \(MR\.avaCx == null \? 112 : MR\.avaCx\), bCy, MR\.avaR \|\| 30,/.test(coreSrc) &&
    avaCx === 112);
  check('昵称跟着右移到 x0 + 156',
    /textFit\(d\.mine\.n, nX, bCy,/.test(coreSrc) &&
    /var nX = x0 \+ \(MR\.nameX == null \? 156 : MR\.nameX\);/.test(coreSrc) &&
    nameX === 156);
}

/* ================================================================
 * E. 三端一致
 * ================================================================ */
section('E. 三端产物一致');
{
  let bad = [];
  ['js/judge.js', 'js/config.js', 'js/core.js'].forEach(function (rel) {
    const a = fs.readFileSync(path.join(ROOT, 'preview', rel), 'utf8');
    const b = fs.readFileSync(path.join(ROOT, 'miniprogram', rel), 'utf8');
    if (a !== b) bad.push(rel + ' ' + a.length + ' vs ' + b.length);
  });
  check('两包产物字节一致（preview ↔ miniprogram）', bad.length === 0, bad.join(' '));
  check('preview/js/judge.js 也带 spin45 与 wholeRot',
    /spin45/.test(fs.readFileSync(path.join(ROOT, 'preview/js/judge.js'), 'utf8')));
  check('config 注释里写清了 0.55 → 0.35 的理由', /v0\.110：0\.55 → 0\.35/.test(cfgSrc));
}

console.log('\n==== v0.110 验收：' + (total - fail) + '/' + total + ' 通过，' + fail + ' 项未通过 ====');
process.exit(fail ? 1 : 0);
