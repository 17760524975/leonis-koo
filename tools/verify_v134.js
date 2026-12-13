/* ============================================================
 * v0.134 验收：整幅旋转不能洗白「单块错摆」
 *
 * 用户 12/13 第二次反馈（平行四边形关，图 7544d96a）：
 *   「这关的小梯形，多移动几次还是能通过，没有真正解决到问题。」
 *
 * 根因（v0.133 之后仍然存在的一条通路）：
 *   judge 在判否之后有一条「整幅旋转救场」—— 把**盘面**转 k 度再和题库比。
 *   平行四边形本身 180° 自对称，剪影怎么转都一样，于是：
 *     · 「标准解把一块挪歪 0.15~0.4u」的盘，转 180° 后剪影照样严丝合缝（只差几条细缝，
 *       被 bandCells 容差带吃掉）；
 *     · 而在转过的那个帧里，四块板的朝向**全都**和题库不一致 → shapeBadN=4；
 *     · 「另一解」通路（inBounds）的开门条件正是「超限块数 ≥2」……
 *   于是「单块错摆」被当成「玩家换了另一种拼法」，直接判过。
 *   用户挪几次都一样 —— 只要剪影对得上，这条缝就一直在。
 *
 * 修法：
 *   ① 救援改成「先转回来、再严格判」：rotPolys(nrm, +k) 后跑一次 altOff 的判，
 *      等于问「你这一盘，转回去是不是正好就是标准解」；
 *   ② 双帧坏块数闸门：取「原帧」与「转回来的帧」里坏块数的**较小值**，
 *      ≤ spinBadMax（1）说明怎么转都像「单块错位」→ 不许救场。
 *      （自对称图形上，「整幅转 180°」与「某块原地转 180°」在剪影上分不开，
 *        必须两个帧一起看；真正的「另一解」两帧都是 4 块不同。）
 * ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE;
const SETS = global.TANGRAM_SETS || global.SETS;

let fail = 0, total = 0;
function check(label, ok, detail) {
  total++;
  if (!ok) fail++;
  console.log(`  [${ok ? 'OK' : 'XX'}] ${label}${detail === undefined ? '' : '  ' + detail}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const judgeSrc = fs.readFileSync(path.join(ROOT, 'js/judge.js'), 'utf8');

/* ---------------- 判定器装配：与 core.setupLevel 的注入口径逐项对齐 ---------------- */
function ctxOf(key, lvId) {
  const set = SETS[key], ds = set.dataset, U = ds.unitScale, LOCAL = {};
  Object.keys(ds.pieces).forEach(function (id) {
    LOCAL[id] = G.makeLocal(ds.pieces[id].base).map(function (v) { return [v[0] * U, v[1] * U]; });
  });
  const lv = set.levels.filter(function (l) { return l.id === lvId; })[0];
  return { set: set, ds: ds, U: U, LOCAL: LOCAL, lv: lv, key: key };
}
function mkJudge(c) {
  const f = new J.FreeJudge();
  f.pass = FREE.passDiff; f.near = FREE.nearDiff;
  f.bandCells = FREE.bandU == null ? FREE.bandCells
    : Math.max(1, Math.round(FREE.bandU * c.U / 4));
  f.rawCapDiff = FREE.rawCapDiff; f.rawAltCap = FREE.rawAltCap;
  f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileMinFrac = FREE.tileMinFrac; f.inPlaceTol = FREE.inPlaceTol;
  f.spinBadMax = FREE.spinBadMax; f.inTolAltAbs = FREE.inTolAltAbs;
  f.gridTolDeg = FREE.gridTolDeg; f.driftTol = FREE.slotTolU;
  f.altMinPieces = FREE.altMinPieces;
  f.altTiling = c.ds.pieceOrder.length >= FREE.altMinPieces;
  f.spin45 = (FREE.wholeRot !== 0);
  f.unitPx = c.U;
  f.setPieces(c.lv.solution.map(function (st) { return G.toWorld(c.LOCAL[st.id], st); }));
  f.setPileSlots(c.lv.solution.map(function (st) { return { x: st.x, y: st.y + 3000 }; }));
  return f;
}
/* 生产口径：core.autoJudge 传的就是 relaxR，tryRotate 走默认（开）。 */
function polysOf(c, pose) {
  return pose.map(function (st) { return G.toWorld(c.LOCAL[st.id], st); });
}
function judgePolys(c, polys) {
  return mkJudge(c).judgeFlex(polys, { relaxR: FREE.slotTolU * c.U });
}
function judgePose(c, pose) { return judgePolys(c, polysOf(c, pose)); }
function stdPose(c) {
  return c.lv.solution.map(function (s) {
    return { id: s.id, x: s.x, y: s.y, angle: s.angle, flipped: !!s.flipped };
  });
}
/* 整幅刚体旋转（多边形口径，绕整幅面积质心）—— 玩家把整幅图转一下就是它 */
function rotPolys(ps, deg) {
  const a = deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
  let cx = 0, cy = 0, tot = 0;
  ps.forEach(function (p) {
    const c = G.centroid(p), ar = Math.abs(G.area(p));
    cx += c[0] * ar; cy += c[1] * ar; tot += ar;
  });
  if (tot) { cx /= tot; cy /= tot; }
  return ps.map(function (p) {
    return p.map(function (v) {
      const dx = v[0] - cx, dy = v[1] - cy;
      return [cx + dx * ca - dy * sa, cy + dx * sa + dy * ca];
    });
  });
}
/* 两块多边形「在屏幕上是不是同一块」（翻面/转动等于没动时用来剔除假样本） */
function sameShapeU(p0, p1, U) {
  let w = 0;
  const one = function (A, B) {
    for (let i = 0; i < A.length; i++) {
      let m = 1e9;
      for (let j = 0; j < B.length; j++) m = Math.min(m, Math.hypot(A[i][0] - B[j][0], A[i][1] - B[j][1]));
      if (m > w) w = m;
    }
  };
  one(p0, p1); one(p1, p0);
  return w / U <= 0.01;
}
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1],
  [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071]];

/* ================================================================
 * A. 代码事实
 * ================================================================ */
section('A. 实现与配置');
/* 版本断言放宽成「≥ v0.134」：每出一版都回来改这条会淹掉真回归
 *（v0.135 改了排行榜贴图与缓存，判定器没动，这 15 条必须一直绿）。 */
check('config.version ≥ v0.134', (function () {
  /* 版本号是 v<major>.<minor> 两段（v0.135），不是三段 */
  var m = /v(\d+)\.(\d+)/.exec(CFG.version || '');
  return !!m && (+m[1] > 0 || +m[2] >= 134);
})(), CFG.version);
check('judge 支持 altOff（救援时关掉「另一解」通路）',
  /!opt\.altOff/.test(judgeSrc));
check('救援改成「转回来再严格判」',
  /var back = rotPolys\(nrm, rots\[k2\]\)/.test(judgeSrc) &&
  /tryRotate: false, altOff: true/.test(judgeSrc));
check('整幅旋转被从「坏块数」里扣掉（badMin 取 8 个整幅旋转的最小值）',
  /var badMin = shapeBadN;/.test(judgeSrc) &&
  /altMulti = badMin > spinBadMax;/.test(judgeSrc) &&
  /if \(rb\.badMin <= spinBadMax2\) continue;/.test(judgeSrc));

/* ================================================================
 * B. 用户那一盘：平行四边形关（四巧板第 1 关）· 小梯形 C
 * ================================================================ */
section('B. 平行四边形关：小梯形错摆必须判否');
const C1 = ctxOf('tangram4', 1);
const iC = C1.lv.solution.map(function (s) { return s.id; }).indexOf('C');
check('第 1 关是「平行四边形」，且小梯形是第 4 块', C1.lv.name === '平行四边形' && iC >= 0,
  C1.lv.name + ' / C@' + iC);

/* B1. 翻面 + 挪动（用户截图那一类：需要翻面才拼得上） */
{
  let n = 0, leak = [];
  [0, 0.05, 0.10, 0.15, 0.20, 0.30, 0.40].forEach(function (d) {
    const dirs = d === 0 ? [[0, 0]] : DIRS;
    dirs.forEach(function (dv) {
      const pose = stdPose(C1).map(function (s, i) {
        if (i !== iC) return s;
        return {
          id: s.id, x: s.x + dv[0] * d * C1.U, y: s.y + dv[1] * d * C1.U,
          angle: s.angle, flipped: !s.flipped
        };
      });
      n++;
      if (judgePose(C1, pose).ok) leak.push('d=' + d + ' dir=' + dv.join(','));
    });
  });
  check('小梯形翻面（位移 0~0.40u，8 方向）→ 0 放过', leak.length === 0,
    leak.length ? leak.slice(0, 3).join(' | ') : '样本 ' + n);
}

/* B2. 原地错转（不翻面，只转）—— 形状确实变了就必须判否 */
{
  let n = 0, leak = [];
  [45, 90, 135, 180, 225, 270, 315].forEach(function (da) {
    const pose = stdPose(C1).map(function (s, i) {
      if (i !== iC) return s;
      return { id: s.id, x: s.x, y: s.y, angle: (s.angle + da) % 360, flipped: s.flipped };
    });
    const p0 = G.toWorld(C1.LOCAL.C, stdPose(C1)[iC]);
    const p1 = G.toWorld(C1.LOCAL.C, pose[iC]);
    if (sameShapeU(p0, p1, C1.U)) return;      // 转了等于没转，属恒等
    n++;
    if (judgePose(C1, pose).ok) leak.push('da=' + da);
  });
  check('小梯形原地错转（形状确实变了的那几档）→ 0 放过', leak.length === 0,
    leak.length ? leak.join(',') : '样本 ' + n);
}

/* B3. 「多移动几次」：连续 40 次随机挪动 + 随机翻面，逐个判定 */
{
  let seed = 20261213;
  const rnd = function () { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  let leak = 0, n = 0;
  const sC = stdPose(C1)[iC];
  const pC = G.toWorld(C1.LOCAL.C, sC);
  for (let k = 0; k < 40; k++) {
    const d = 0.10 + rnd() * 0.30;
    const ang = rnd() * Math.PI * 2;
    /* 样本必须是**真的错了**：翻面换成题解的反面，再随机转一档 ——
     * 否则会造出「正确姿态 + 0.08u 手抖」这种本来就该判过的盘，把自己测红。 */
    const q = {
      id: sC.id,
      x: sC.x + Math.cos(ang) * d * C1.U, y: sC.y + Math.sin(ang) * d * C1.U,
      angle: (sC.angle + (rnd() < 0.5 ? 90 : 180)) % 360,
      flipped: !sC.flipped
    };
    if (sameShapeU(pC, G.toWorld(C1.LOCAL.C, q), C1.U)) continue;   // 这片板对称，转/翻等于没动
    const pose = stdPose(C1).map(function (s, i) { return i === iC ? q : s; });
    n++;
    if (judgePose(C1, pose).ok) leak++;
  }
  check('连续 40 次「挪来挪去」→ 0 放过', leak === 0, leak + ' / ' + n);
}

/* B4. 对照：标准解照常判过（用户也要能正常通关） */
{
  const r = judgePose(C1, stdPose(C1));
  check('标准解仍然判过', r.ok === true, 'diff=' + (r.diff * 100).toFixed(2) + '%');
}

/* ================================================================
 * C. 整幅旋转不能洗白：自对称图形 × 单块错摆
 * ================================================================ */
section('C. 全库：整幅旋转 × 单块错摆 → 0 放过');
{
  let levels = 0, cases = 0, leak = [];
  const ROTS = [90, 180, 270];
  Object.keys(SETS).forEach(function (key) {
    const set = SETS[key];
    set.levels.forEach(function (lv) {
      const c = ctxOf(key, lv.id);
      const std = stdPose(c);
      const stdPolys = std.map(function (s) { return G.toWorld(c.LOCAL[s.id], s); });
      /* 先找出「这一关的图在这个角度上自对称」的那几个 k：
       * 判据 = 标准解整幅转 k 之后仍然判过（这就是 rescue 会救的几何条件）。 */
      const symK = [];
      ROTS.forEach(function (k) {
        const r = judgePose(c, std);            // 先确认标准解本身没问题
        if (judgePolys(c, rotPolys(stdPolys, k)).ok) symK.push(k);
      });
      if (!symK.length) return;
      levels++;
      std.forEach(function (s, i) {
        /* 三种单块错摆：翻面 / 转 90° / 平移 0.25u */
        const variants = [
          { tag: '翻面', patch: { flipped: !s.flipped } },
          { tag: '转90', patch: { angle: (s.angle + 90) % 360 } },
          { tag: '挪0.25u', patch: { x: s.x + 0.25 * c.U, y: s.y } }
        ];
        variants.forEach(function (v) {
          const pose = std.map(function (o, j) {
            if (j !== i) return o;
            const q = { id: o.id, x: o.x, y: o.y, angle: o.angle, flipped: !!o.flipped };
            Object.keys(v.patch).forEach(function (kk) { q[kk] = v.patch[kk]; });
            return q;
          });
          /* 恒等样本剔除（翻面/转动在屏幕上没变的板件） */
          const p0 = G.toWorld(c.LOCAL[s.id], s), p1 = G.toWorld(c.LOCAL[s.id], pose[i]);
          if (sameShapeU(p0, p1, c.U)) return;
          symK.forEach(function (k) {
            cases++;
            const r = judgePolys(c, rotPolys(polysOf(c, pose), k));
            if (r.ok) leak.push(key + '#' + lv.id + ' ' + s.id + v.tag + ' +整幅转' + k);
          });
        });
      });
    });
  });
  check('单块错摆 + 整幅旋转 → 0 放过', leak.length === 0,
    leak.length ? leak.length + ' 例: ' + leak.slice(0, 4).join(' | ') : '自对称关 ' + levels + ' 关 / ' + cases + ' 例');
}
/* 整幅转 k 度：判定只看多边形，直接转多边形即可 */

/* ================================================================
 * D. 整幅旋转本身仍然放行（用户 12/5 的合法场景）
 * ================================================================ */
section('D. 标准解整幅旋转仍判过');
{
  let n = 0, ok = 0, miss = [];
  Object.keys(SETS).forEach(function (key) {
    SETS[key].levels.forEach(function (lv) {
      const c = ctxOf(key, lv.id);
      const std = stdPose(c);
      if (!judgePose(c, std).ok) { miss.push(key + '#' + lv.id + ' 标准解!'); return; }
      [45, 90, 135, 180, 225, 270, 315].forEach(function (k) {
        n++;
        if (judgePolys(c, rotPolys(polysOf(c, std), k)).ok) ok++; else miss.push(key + '#' + lv.id + '@' + k);
      });
    });
  });
  check('103 关 × 7 个角度：整幅旋转全部判过', ok === n,
    ok + '/' + n + (miss.length ? '（' + miss.slice(0, 5).join(' ') + '）' : ''));
}

/* ================================================================
 * E. 「另一解」不能被这次收紧误杀
 * ================================================================ */
section('E. 合法「另一解」仍放行');
{
  /* E1. v0.101：四巧板第 2 关，绿块 C 与蓝三角 B 左右互换 */
  const C2 = ctxOf('tangram4', 2);
  const alt2 = stdPose(C2).map(function (s) {
    if (s.id === 'B') return { id: 'B', x: 619.2, y: 586.7, angle: 270, flipped: false };
    if (s.id === 'C') return { id: 'C', x: 537.9, y: 554.2, angle: 0, flipped: false };
    return s;
  });
  const r2 = judgePose(C2, alt2);
  check('四巧板第 2 关 绿/蓝互换仍判过', r2.ok === true,
    'code=' + r2.code + ' inBounds=' + r2.inBounds);

  /* E2. v0.108：四巧板第 36 关（T 字型）的整盘镜像拼法 */
  const C36 = ctxOf('tangram4', 36);
  const ALT36 = [
    { id: 'A', x: 504.33, y: 595.33, angle: 90, flipped: false },
    { id: 'B', x: 651.67, y: 326.67, angle: 270, flipped: false },
    { id: 'C', x: 375.42, y: 294.17, angle: 0, flipped: false },
    { id: 'D', x: 518.96, y: 332.08, angle: 180, flipped: true }
  ];
  const r36 = judgePose(C36, ALT36);
  check('四巧板第 36 关 整盘镜像拼法仍判过', r36.ok === true,
    'code=' + r36.code + ' inBounds=' + r36.inBounds);
  const r36r = judgePolys(C36, rotPolys(polysOf(C36, ALT36), 90));
  check('该镜像拼法再整幅转 90° 仍判过', r36r.ok === true,
    'code=' + r36r.code + ' rot=' + r36r.wholeRot);
}

/* ================================================================
 * F. 顺带守住 v0.133 的三类：偏 0.14u 判死 / 手摆不误伤
 * ================================================================ */
section('F. 位置容差没被这轮改动带松');
{
  let leak = 0, n = 0;
  [5, 9].forEach(function (lid) {
    const c = ctxOf('tangram4', lid);
    const iB = c.lv.solution.map(function (s) { return s.id; }).indexOf('B');
    [0.14, 0.16].forEach(function (d) {
      DIRS.forEach(function (dv) {
        const pose = stdPose(c).map(function (s, i) {
          if (i !== iB) return s;
          return { id: s.id, x: s.x + dv[0] * d * c.U, y: s.y + dv[1] * d * c.U, angle: s.angle, flipped: !!s.flipped };
        });
        n++;
        if (judgePose(c, pose).ok) leak++;
      });
    });
  });
  check('第 5 / 9 关小三角偏 0.14 / 0.16u（8 方向）→ 0 放过', leak === 0, leak + ' / ' + n);
}
{
  /* 手摆噪声：每块独立抖 ±0.12u（真机链路含吸附，见 audit_judge_baseline 的 C 组） */
  let seed = 771, n = 0, pass = 0;
  const rnd = function () { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  Object.keys(SETS).forEach(function (key) {
    SETS[key].levels.forEach(function (lv) {
      const c = ctxOf(key, lv.id);
      const busy = {};
      const polys = c.lv.solution.map(function (st) {
        const p = { x: st.x + (rnd() * 2 - 1) * 0.10 * c.U, y: st.y + (rnd() * 2 - 1) * 0.10 * c.U,
          angle: st.angle, flipped: !!st.flipped };
        const pp = G.toWorld(c.LOCAL[st.id], p);
        const tp = G.toWorld(c.LOCAL[st.id], st);
        const frac = G.overlapArea(pp, tp) / Math.abs(G.area(pp));
        if (frac >= (CFG.SNAP.overlapFrac || 0.65) && !busy[st.id]) {
          busy[st.id] = 1;
          return tp;
        }
        return pp;
      });
      n++;
      if (judgePolys(c, polys).ok) pass++;
    });
  });
  check('真机链路（±0.10u 手抖 → 松手吸附 → 判）仍判过', pass === n, pass + '/' + n);
}

console.log('\n==== v0.134 验收：' + (total - fail) + '/' + total + ' 通过，' + fail + ' 项未通过 ====');
process.exit(fail ? 1 : 0);
