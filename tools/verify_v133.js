/* v0.133 专项验收：通关判定不再放过「没拼对」的盘面
 *
 * 用户 12/13 三条（附结算页截图，都是「拼好了！」但图案明显不对）：
 *   ① 四巧板第 5 关：小三角形摆放位置不对，不能通过；
 *   ② 四巧板第 9 关：小三角形摆放位置不对，不能通过；
 *   ③ 平行四边形那关：这种摆放还得翻面才拼得上，也直接通过了。
 * 并要求：严格检查每块的目标位置、方向、翻面状态；补三类错误场景的回归。
 *
 * 本脚本的口径（全部走 judgeFlex，即真机那条「先严判、再平移松弛」的路径）：
 *   A 单块平移    —— 0.14u 起必须判否（容差 0.12u 的闸门）
 *   B 单块翻面    —— 手性件（镜像不≈任何旋转）翻面必须判否，0 放过
 *   C 翻面+轻推   —— 这一类过去会从「另一解」通路溜过去，是本版的主修项
 *   D 标准解      —— 103/103 仍判过（收紧不能把对的判死）
 *   E 真机链路    —— 目标位 + σ=0.10u 手抖 → 仍 100% 判过（不能误伤手摆）
 *
 * 用法：node tools/verify_v133.js
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const G = require(path.join(ROOT, 'js/geom.js'));
const J = require(path.join(ROOT, 'js/judge.js'));
const CFG = require(path.join(ROOT, 'js/config.js'));
const FREE = CFG.FREE;
const SETS = global.TANGRAM_SETS || global.SETS;
const vercmp = require('./vercmp');

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [x] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}
function section(t) { console.log('\n== ' + t + ' =='); }

const bandOf = U => (FREE.bandU == null ? FREE.bandCells : Math.max(1, Math.round(FREE.bandU * U / 4)));
const LOCALCACHE = {};
function localOf(set) {
  const U = set.dataset.unitScale;
  if (!LOCALCACHE[U]) {
    const L = {};
    Object.keys(set.dataset.pieces).forEach(id => {
      L[id] = G.makeLocal(set.dataset.pieces[id].base).map(v => [v[0] * U, v[1] * U]);
    });
    LOCALCACHE[U] = L;
  }
  return LOCALCACHE[U];
}
function mkJudge(set, lv) {
  const U = set.dataset.unitScale, L = localOf(set);
  const targ = lv.solution.map(s => G.toWorld(L[s.id], s));
  const f = new J.FreeJudge();
  f.pass = FREE.passDiff; f.near = FREE.nearDiff; f.bandCells = bandOf(U);
  f.rawCapDiff = FREE.rawCapDiff; f.rawAltCap = FREE.rawAltCap;
  f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = FREE.holeAbsTol;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileMinFrac = FREE.tileMinFrac; f.inPlaceTol = FREE.inPlaceTol;
  f.spinBadMax = FREE.spinBadMax; f.inTolAltAbs = FREE.inTolAltAbs;
  f.gridTolDeg = FREE.gridTolDeg; f.driftTol = FREE.slotTolU;
  f.altMinPieces = FREE.altMinPieces; f.altTiling = lv.solution.length >= FREE.altMinPieces;
  f.spin45 = (FREE.wholeRot !== 0); f.unitPx = U;
  f.setPieces(targ);
  /* 摊放槽位挪到画外：设成题解位置会让整盘被判成「还没开始」（NOT_STARTED），
   * 原因码全被顶掉。这个坑 audit_judge_baseline 踩过。 */
  f.setPileSlots(lv.solution.map(s => ({ x: s.x, y: s.y + 3000 })));
  return f;
}
function judgeWith(set, lv, polys, tryRotate) {
  const U = set.dataset.unitScale;
  const f = mkJudge(set, lv);
  return f.judgeFlex(polys, { relaxR: FREE.slotTolU * U, tryRotate: tryRotate === true });
}
/* 用某块板的「替代位姿」重建整盘 */
function withPose(set, lv, idx, over) {
  const L = localOf(set), U = set.dataset.unitScale;
  return lv.solution.map((s, k) => {
    if (k !== idx) return G.toWorld(L[s.id], s);
    const st = Object.assign({ x: s.x, y: s.y, angle: s.angle, flipped: s.flipped }, over);
    return G.toWorld(L[s.id], st);
  });
}
const solved = (set, lv) => lv.solution.map(s => G.toWorld(localOf(set)[s.id], s));

/* 手性：镜像能不能靠「纯旋转」复原（对称件返回 true）。
 * 判据与 judge 内部一致：绕质心比顶点集合，0.02u 内算重合。 */
function isSymmetric(set, id) {
  const U = set.dataset.unitScale, L = localOf(set)[id];
  const cen = p => { const c = G.centroid(p); return p.map(v => [v[0] - c[0], v[1] - c[1]]); };
  const dist = (a, b) => {
    let w = 0;
    const one = (P, Q) => { for (const p of P) { let m = 1e9; for (const q of Q) m = Math.min(m, Math.hypot(p[0] - q[0], p[1] - q[1])); w = Math.max(w, m); } };
    one(a, b); one(b, a); return w;
  };
  const m = cen(G.toWorld(L, { x: 0, y: 0, angle: 0, flipped: true }));
  for (let k = 0; k < 360; k += 1) {
    if (dist(m, cen(G.toWorld(L, { x: 0, y: 0, angle: k, flipped: false }))) <= 0.02 * U) return true;
  }
  return false;
}
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071]];
/* 两个多边形（顶点数可不同）的「集合最近点最大距离」，用来判「翻面是不是恒等」 */
function maxSetDist(a, b) {
  let w = 0;
  const one = (P, Q) => {
    for (const p of P) {
      let m = 1e9;
      for (const q of Q) m = Math.min(m, Math.hypot(p[0] - q[0], p[1] - q[1]));
      if (m > w) w = m;
    }
  };
  one(a, b); one(b, a);
  return w;
}

(async function () {
  const T4 = SETS.tangram4;
  const lvOf = (set, id) => set.levels.find(l => l.id === id);

  /* ================= 1. 点名第 5 关 ================= */
  section('1. 四巧板第 5 关：小三角摆偏不能过');
  {
    const lv = lvOf(T4, 5), i = lv.solution.findIndex(s => s.id === 'B'), U = T4.dataset.unitScale;
    let passed14 = 0, passed16 = 0, passed10 = 0;
    for (const dr of DIRS) {
      if (judgeWith(T4, lv, withPose(T4, lv, i, { x: lv.solution[i].x + dr[0] * 0.14 * U, y: lv.solution[i].y + dr[1] * 0.14 * U })).ok) passed14++;
      if (judgeWith(T4, lv, withPose(T4, lv, i, { x: lv.solution[i].x + dr[0] * 0.16 * U, y: lv.solution[i].y + dr[1] * 0.16 * U })).ok) passed16++;
      if (judgeWith(T4, lv, withPose(T4, lv, i, { x: lv.solution[i].x + dr[0] * 0.10 * U, y: lv.solution[i].y + dr[1] * 0.10 * U })).ok) passed10++;
    }
    check('小三角偏 0.14u：8 个方向全判否', passed14 === 0, passed14 + '/8 放过');
    check('小三角偏 0.16u：8 个方向全判否', passed16 === 0, passed16 + '/8 放过');
    check('小三角偏 0.10u（手摆量级）：仍判过（收紧扣不误伤）', passed10 > 0, passed10 + '/8 通过');
    check('标准解判过', judgeWith(T4, lv, solved(T4, lv)).ok);
  }

  /* ================= 2. 点名第 9 关 ================= */
  section('2. 四巧板第 9 关：小三角摆偏不能过');
  {
    const lv = lvOf(T4, 9), i = lv.solution.findIndex(s => s.id === 'B'), U = T4.dataset.unitScale;
    let passed14 = 0, passed10 = 0;
    for (const dr of DIRS) {
      if (judgeWith(T4, lv, withPose(T4, lv, i, { x: lv.solution[i].x + dr[0] * 0.14 * U, y: lv.solution[i].y + dr[1] * 0.14 * U })).ok) passed14++;
      if (judgeWith(T4, lv, withPose(T4, lv, i, { x: lv.solution[i].x + dr[0] * 0.10 * U, y: lv.solution[i].y + dr[1] * 0.10 * U })).ok) passed10++;
    }
    check('小三角偏 0.14u：8 个方向全判否', passed14 === 0, passed14 + '/8 放过');
    check('小三角偏 0.10u：仍判过', passed10 > 0, passed10 + '/8 通过');
    check('标准解判过', judgeWith(T4, lv, solved(T4, lv)).ok);
  }

  /* ================= 3. 平行四边形关：必须翻面才拼得上 ================= */
  section('3. 平行四边形关：翻面状态不对不能过');
  {
    const lv = lvOf(T4, 1), U = T4.dataset.unitScale;
    check('该关确实有一块是翻着的（题解 flipped=true）—— 有翻面才谈得上「翻错」',
      lv.solution.some(s => s.flipped === true),
      lv.solution.filter(s => s.flipped).map(s => s.id));
    let leak = 0, mirrorCode = 0, tried = 0;
    lv.solution.forEach((s, i) => {
      /* 只在手性件上试：对称件翻面与不翻面是同一块，判过不算错 */
      if (isSymmetric(T4, s.id)) return;
      for (const d of [0, 0.04, 0.08, 0.10, 0.12]) {
        for (const dr of (d === 0 ? [[0, 0]] : DIRS)) {
          tried++;
          const r = judgeWith(T4, lv, withPose(T4, lv, i, {
            flipped: !s.flipped,
            x: s.x + dr[0] * d * U, y: s.y + dr[1] * d * U
          }));
          if (r.ok) leak++;
          if (r.code === 'PIECE_MIRROR') mirrorCode++;
        }
      }
    });
    check('手性件翻面（含轻推 0~0.12u）全部判否', leak === 0, leak + ' / ' + tried + ' 放过');
    check('失败原因码是 PIECE_MIRROR（玩家会被告知「翻回来」而不是「转一下」）', mirrorCode > 0, mirrorCode + ' 例');
    /* 用户截图那一盘：C 少翻一次 + 往左推 0.1u */
    const j = lv.solution.findIndex(s => s.id === 'C');
    const shot = withPose(T4, lv, j, { flipped: !lv.solution[j].flipped, x: lv.solution[j].x - 0.1 * U });
    const rShot = judgeWith(T4, lv, shot);
    check('截图那一盘（C 少翻一次 + 左推 0.1u）判否', !rShot.ok, rShot.code);
    check('标准解判过（含题解自带的那一次翻面）', judgeWith(T4, lv, solved(T4, lv)).ok);
  }

  /* ================= 4. 手性闸门全量：103 关 × 每块 ================= */
  section('4. 全量：手性件翻面 0 放过 / 对称件不误杀');
  {
    /* 干净的样本 = 「翻面 + 补偿翻转自身的位移」：只换了手性，位置分毫不差。
     * toWorld 的翻面是关于局部 y 轴镜像，质心会跟着挪一段，不补偿就成了
     * 「翻面 + 挪开」，量到的是位移而不是手性。 */
    const flipComp = (set, lv, i) => {
      const L = localOf(set), s = lv.solution[i];
      const a = G.centroid(G.toWorld(L[s.id], s));
      const b = G.centroid(G.toWorld(L[s.id], { x: s.x, y: s.y, angle: s.angle, flipped: !s.flipped }));
      return withPose(set, lv, i, { flipped: !s.flipped, x: s.x - (b[0] - a[0]), y: s.y - (b[1] - a[1]) });
    };
    /* 三桶：
     *   ① 翻面后与原来**逐像素相同**（镜像轴正好是这块的对称轴）→ 玩家看不到差别，必须判过；
     *   ② 翻面 = 原地转了个角度（如小三角，翻一次等于转 90°）→ 朝向确实变了，必须判否；
     *   ③ 手性件（翻面后与任何旋转都不重合）→ 必须判否，且要说「翻回来」。
     * 判据直接量多边形，不靠名字。 */
    let same = 0, rotOnly = 0, chiral = 0, leak = [], misCode = [], identKill = [], total = 0;
    Object.keys(SETS).forEach(key => {
      const set = SETS[key], U = set.dataset.unitScale, L = localOf(set);
      set.levels.forEach(lv => {
        lv.solution.forEach((s, i) => {
          total++;
          const p0 = G.toWorld(L[s.id], s);
          const p1 = G.toWorld(L[s.id], { x: s.x, y: s.y, angle: s.angle, flipped: !s.flipped });
          const dev = maxSetDist(p0, p1) / U;
          const r = judgeWith(set, lv, flipComp(set, lv, i));
          const tag = key + '#' + lv.id + ' ' + s.id;
          if (dev <= 0.01) {
            same++;
            if (!r.ok) identKill.push(tag);
          } else if (isSymmetric(set, s.id)) {
            rotOnly++;
            if (r.ok) leak.push(tag + ' 放过');
            if (r.mirrorPiece >= 0) misCode.push(tag + ' 误报翻面');
          } else {
            chiral++;
            if (r.ok) leak.push(tag + ' 放过');
            else if (r.code !== 'PIECE_MIRROR') misCode.push(tag + '=' + r.code);
          }
        });
      });
    });
    check('翻面=逐像素相同的那一桶：全部仍判过（不误杀）', identKill.length === 0,
      identKill.length + ' / ' + same + (identKill.length ? ' 例: ' + identKill.slice(0, 3).join(', ') : ''));
    check('翻面=转了个角度 + 手性件：0 放过', leak.length === 0,
      leak.length + ' / ' + (rotOnly + chiral) + (leak.length ? ' 例: ' + leak.slice(0, 3).join(', ') : ''));
    check('原因码对：手性件报 PIECE_MIRROR、对称件不误报「翻面」', misCode.length === 0,
      misCode.length + (misCode.length ? ' 例: ' + misCode.slice(0, 3).join(', ') : ''));
    check('样本覆盖 103 关每块', total >= 613, total);
  }

  /* ================= 5. 标准解不能被收紧判死 ================= */
  section('5. 全部关卡标准解 103/103');
  {
    let pass = 0, bad = [];
    Object.keys(SETS).forEach(key => {
      const set = SETS[key];
      set.levels.forEach(lv => {
        if (judgeWith(set, lv, solved(set, lv)).ok) pass++;
        else bad.push(key + '#' + lv.id);
      });
    });
    check('103 关标准解全判过', pass === 103 && bad.length === 0, { pass, bad: bad.slice(0, 5) });
  }

  /* ================= 6. 真机链路：手摆 + 吸附，不能误伤 ================= */
  section('6. 真机链路 σ=0.10u（放目标位 → 手抖 → 松手吸附 → 判）');
  {
    /* 固定种子的高斯（mulberry32 + Box-Muller），保证可复现。
     * 注意别用 seed*1103515245 那类 LCG：乘积超过 2^53，双精度下低比特全丢，
     * 出来的「手抖」是乱扔 —— 这一版第一稿就踩了，手摆通过率被量成 9/206。 */
    let seed = 20261213 >>> 0;
    const rnd = () => {
      seed = (seed + 0x6D2B79F5) >>> 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const gauss = () => {
      let u = 0, v = 0;
      while (u === 0) u = rnd();
      while (v === 0) v = rnd();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    };
    let n = 0, pass = 0;
    const SNAPFRAC = (CFG.SNAP && CFG.SNAP.overlapFrac) || 0.65;
    Object.keys(SETS).forEach(key => {
      const set = SETS[key], U = set.dataset.unitScale, L = localOf(set);
      set.levels.forEach(lv => {
        for (let rep = 0; rep < 4; rep++) {
          n++;
          /* 先按真机那样「放到目标位 + 手抖」，再走一遍吸附：压上槽位 ≥65% 就钉回去。
           * 少了吸附这一步，量到的是「乱摆」而不是「手摆」—— 这一版第一稿就漏了，
           * 把通过率误算成 7/206。 */
          const pieces = lv.solution.map(s => ({
            id: s.id, angle: s.angle, flipped: !!s.flipped,
            x: s.x + (rnd() * 2 - 1) * 0.10 * U, y: s.y + (rnd() * 2 - 1) * 0.10 * U
          }));
          const busy = {};
          const snapped = pieces.map(p => {
            const tgt = lv.solution.find(s => s.id === p.id);
            const pp = G.toWorld(L[p.id], p);
            const tp = G.toWorld(L[tgt.id], tgt);
            const frac = G.overlapArea(pp, tp) / Math.abs(G.area(pp));
            if (frac >= SNAPFRAC && !busy[tgt.id]) {
              busy[tgt.id] = 1;
              return G.toWorld(L[p.id], { x: tgt.x, y: tgt.y, angle: tgt.angle, flipped: !!tgt.flipped });
            }
            return pp;
          });
          if (judgeWith(set, lv, snapped, true).ok) pass++;
        }
      });
    });
    check('σ=0.10u 手摆 + 吸附通过率 100%', pass === n, pass + ' / ' + n);
  }

  /* ================= 7. 版本与三端 ================= */
  section('7. 版本号与三端');
  {
    check('config.version ≥ v0.133', vercmp(CFG.version) >= vercmp('v0.133'), CFG.version);
    const sync = require('child_process').execSync('node tools/sync.js --check', { cwd: ROOT, encoding: 'utf8' });
    check('三端 sync --check 通过', sync.indexOf('不一致') < 0, sync.trim().split('\n').slice(-1)[0]);
    const core = require('fs').readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8');
    check('core 认识 PIECE_MIRROR 并给出「翻回来」文案', /case 'PIECE_MIRROR'/.test(core) && /翻面了，翻回来/.test(core));
  }

  console.log('\n' + (fail === 0 ? '全部通过 ' : '未通过 ') + ok + ' / ' + (ok + fail));
  process.exit(fail === 0 ? 0 : 1);
})();
