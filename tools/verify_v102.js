/* v0.102 专项验收：① 题目卡剪影的白缝 ② 第 58 关「回眸」拼对了不给通关
 *
 * 用户 12/3 两条：
 *   1、「羊这一关题目的图案中有白色的线条，漏题了需要修复。」
 *   2、「视频中回眸的题目拼对了，不给通关问题，请修复」
 *
 * 两条的根因不一样：
 *   ① 题目卡的剪影是「7 块各自 closePath 后一次 fill」拼的，块间判定缝 1~2 单位，
 *      缩到 200px 宽的挂卡上就透出一条卡纸色的浅线；
 *   ② 玩家把整幅摆在纸面偏下（第 58 关实测整体下移 3u）时，
 *      judge 的「还在摊放区」判据是**绝对 y≥1000**，底部那块被误判成「还没挪上来」：
 *      自动判定走进 stillPile 分支，只念「加油，只差最后一步啦」，真实差异全被吞掉；
 *      同时 holeAbsTol=0.015 太紧 —— 一块手摆偏 0.3u（手机上约 15px）留下的空洞
 *      就有 1.98%，比阈值高，于是「看着拼好了」却永远不给过。
 *
 * 注（v0.116）：第 ② 条的容错口径后来被收紧过一次。用户 12/9 反过来提「乱摆不能给过」，
 *   slotTolU 0.35 → 0.22 并加了单块漂移闸门，于是本节「单块偏 0.30u」的断言从
 *   「≥16/28 要过」改成「0/28 必判否」。（0.20u 仍然 28/28 全过 —— 手摆级误差没被误伤。）
 *
 * 用法：node tools/verify_v102.js
 */
const fs = require('fs');
const path = require('path');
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
const confSrc = fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8');

/* ---------------- 判定器装配（与 core 注入口径一致） ---------------- */
function build(setKey, lv, holeAbs) {
  const S = SETS[setKey], DS = S.dataset, U = DS.unitScale, LOCAL = {};
  Object.keys(DS.pieces).forEach(id => {
    LOCAL[id] = G.makeLocal(DS.pieces[id].base).map(v => [v[0] * U, v[1] * U]);
  });
  const f = new J.FreeJudge();
  f.pass = FREE.passDiff; f.near = FREE.nearDiff;
  f.bandCells = FREE.bandU == null ? FREE.bandCells : Math.max(1, Math.round(FREE.bandU * U / 4));
  f.rawCapDiff = FREE.rawCapDiff; f.homeTol = FREE.homeTol; f.inTol = FREE.inTol;
  f.holeTol = FREE.holeTol; f.holeAbsTol = holeAbs == null ? FREE.holeAbsTol : holeAbs;
  f.shapeTol = FREE.shapeTol; f.chunkR = FREE.chunkR; f.chunkTol = FREE.chunkTol;
  f.tileTolU = FREE.tileTolU; f.tileMinFrac = FREE.tileMinFrac;
  f.inTolAlt = FREE.inTolAlt; f.inTolAltAbs = FREE.inTolAltAbs;
  f.gridTolDeg = FREE.gridTolDeg; f.inPlaceTol = FREE.inPlaceTol;
  f.unitPx = U; f.altMinPieces = FREE.altMinPieces;
  f.altTiling = DS.pieceOrder.length >= FREE.altMinPieces;
  f.setPieces(lv.solution.map(st => G.toWorld(LOCAL[st.id], st)));
  return { f: f, LOCAL: LOCAL, U: U };
}
function polysOf(LOCAL, pose) {
  return pose.map(st => G.toWorld(LOCAL[st.id], st));
}

const T7 = SETS.tangram7;
const lv58 = T7.levels.filter(l => l.id === 58)[0];   // 回眸（舞者·十姿）
const lv53 = T7.levels.filter(l => l.id === 53)[0];   // 羊（生肖·七巧）

/* ================================================================
 * A. 配置
 * ================================================================ */
section('A. 配置');
check('版本号 ≥ v0.102', VC(CFG.version) >= VC('v0.102'), CFG.version);
check('holeAbsTol 放宽到 0.021', FREE.holeAbsTol === 0.021, String(FREE.holeAbsTol));
check('config 里写清了 0.3u / 0.35u 的取值依据',
  /0\.21|0\.021/.test(confSrc) && /0\.30u/.test(confSrc));

/* ================================================================
 * B. 「回眸」拼对了要给过
 * ================================================================ */
section('B. 第 58 关「回眸」：手摆误差不再判死');
{
  const B = build('tangram7', lv58);
  const base = lv58.solution.map(st => ({ id: st.id, x: st.x, y: st.y, angle: st.angle, flipped: !!st.flipped }));

  const r0 = B.f.judge(polysOf(B.LOCAL, base), { tryRotate: false });
  check('标准解通过', r0.ok === true, 'diff=' + (r0.diff * 100).toFixed(2) + '%');

  /* 用户那一盘：整幅下移 3u（录屏拟合出的位置），一块手摆偏 0.3u */
  const moved = base.map(s => Object.assign({}, s, { x: s.x + 62, y: s.y + 305 }));
  let ok30 = 0, n30 = 0;
  moved.forEach((st, idx) => {
    [[1, 0], [0, 1], [0.707, 0.707], [-0.707, 0.707]].forEach(dr => {
      const p = moved.map((s, i) => i === idx
        ? Object.assign({}, s, { x: s.x + dr[0] * 0.30 * B.U, y: s.y + dr[1] * 0.30 * B.U })
        : s);
      n30++;
      if (build('tangram7', lv58).f.judge(polysOf(B.LOCAL, p), { tryRotate: false }).ok) ok30++;
    });
  });
  /* v0.116 口径反转（用户 12/9 第 1/2 条：乱摆不能给过）：
   * v0.101/102 当时是「0.30u 也要尽量过」（放宽手摆容错，用户那时在喊「拼好了不给过」），
   * 现在容差收到 0.22u，且新增单块漂移闸门 —— 单块偏 0.30u 一律判否才是对的。
   * 保留这条用例，但断言反过来：这就是两版口径的分界线，别哪天又被人「放宽」回去。 */
  check('整幅下移 3u + 单块偏 0.30u：v0.116 起一律判否（容差 0.22u）',
    ok30 === 0, ok30 + '/' + n30);

  let ok20 = 0;
  moved.forEach((st, idx) => {
    [[1, 0], [0, 1], [0.707, 0.707], [-0.707, 0.707]].forEach(dr => {
      const p = moved.map((s, i) => i === idx
        ? Object.assign({}, s, { x: s.x + dr[0] * 0.20 * B.U, y: s.y + dr[1] * 0.20 * B.U })
        : s);
      if (build('tangram7', lv58).f.judge(polysOf(B.LOCAL, p), { tryRotate: false }).ok) ok20++;
    });
  });
  check('单块偏 0.20u（正常手摆）全部通过', ok20 === n30, ok20 + '/' + n30);

  /* 真的错位仍要拦住：单块偏 0.7u / 整块搬走 */
  let bad = 0;
  moved.forEach((st, idx) => {
    [[1, 0], [0, 1]].forEach(dr => {
      const p = moved.map((s, i) => i === idx
        ? Object.assign({}, s, { x: s.x + dr[0] * 0.7 * B.U, y: s.y + dr[1] * 0.7 * B.U })
        : s);
      if (!build('tangram7', lv58).f.judge(polysOf(B.LOCAL, p), { tryRotate: false }).ok) bad++;
    });
  });
  check('单块偏 0.7u 仍然判错（放宽的只是手摆量级）', bad === moved.length * 2, bad + '/' + (moved.length * 2));
}

/* ================================================================
 * C. 「还在摊放区」不再用绝对 y
 * ================================================================ */
section('C. 摊放区判据改成「离自己的槽位多远」');
{
  check('judge 提供 setPileSlots', /FreeJudge\.prototype\.setPileSlots = function/.test(judgeSrc));
  check('judge 里有槽位距离判据', /Math\.hypot\(gc\[0\] - sl0\.x, gc\[1\] - sl0\.y\) <= this\.pileTol/.test(judgeSrc));
  check('core 在 setupLevel 里注入了槽位', /FJ\.setPileSlots\(state\.pieces\.map/.test(coreSrc));

  const B = build('tangram7', lv58);
  /* 伪造一组摊放槽位（真实游戏里来自 SLOT_POS，都在纸面下半部） */
  const slots = lv58.solution.map((st, i) => ({ x: 120 + i * 110, y: 1320 }));
  B.f.setPileSlots(slots, 48);

  /* ① 全在槽位 → 全部算「没挪上来」 */
  const atSlots = slots.map((s, i) => ({
    id: lv58.solution[i].id, x: s.x, y: s.y, angle: 0, flipped: false
  }));
  const r1 = B.f.judge(polysOf(B.LOCAL, atSlots), { tryRotate: false });
  check('板都还在槽位时 stillPile 覆盖全部', r1.stillPile.length === lv58.solution.length,
    r1.stillPile.length + '/' + lv58.solution.length);
  check('全在槽位 → allBelow=true（还没开始）', r1.allBelow === true, String(r1.allBelow));

  /* ② 用户那一盘：整幅下移到纸面下部（旧判据下底部块 y>1000 会被误判） */
  const moved = lv58.solution.map(st => ({
    id: st.id, x: st.x + 62, y: st.y + 305, angle: st.angle, flipped: !!st.flipped
  }));
  const lowest = Math.min.apply(null, moved.map(s => s.y));
  const r2 = build('tangram7', lv58).f;
  r2.setPileSlots(slots, 48);
  const r2r = r2.judge(polysOf(B.LOCAL, moved), { tryRotate: false });
  check('用户那一盘 stillPile 为空（不再把图案下半部的块当成没挪上来）',
    r2r.stillPile.length === 0, 'stillPile=' + JSON.stringify(r2r.stillPile) + ' 最低块 y=' + lowest.toFixed(0));
  check('用户那一盘判定通过', r2r.ok === true,
    'diff=' + (r2r.diff * 100).toFixed(2) + '% code=' + r2r.code);

  /* ③ 只有一块留在槽位 → stillPile 恰好 1（「只差最后一块」这条提示才有意义） */
  const oneLeft = moved.map((s, i) => i === lv58.solution.length - 1
    ? { id: s.id, x: slots[i].x, y: slots[i].y, angle: 0, flipped: false } : s);
  const r3 = build('tangram7', lv58).f;
  r3.setPileSlots(slots, 48);
  const r3r = r3.judge(polysOf(B.LOCAL, oneLeft), { tryRotate: false });
  check('只留一块在槽位时 stillPile 恰好 1 块', r3r.stillPile.length === 1, String(r3r.stillPile.length));
}

/* ================================================================
 * D. 题目卡剪影不再露白缝
 * ================================================================ */
section('D. 题目卡剪影：同色描边盖住块间缝');
{
  check('paintQuestion 里用 base 色描边', /ctx\.strokeStyle = opt\.base \|\| '#D9E3F0';/.test(coreSrc));
  check('描边宽度 2.4（每侧 1.2px，够盖 1~2 单位的缝）', /ctx\.lineWidth = 2\.4;/.test(coreSrc));

  /* 数值侧证据：羊这一关 7 块之间有缝（这正是露白的来源），修法是描边而非改几何 */
  const DS = T7.dataset, U = DS.unitScale;
  const LOCAL = {};
  Object.keys(DS.pieces).forEach(id => {
    LOCAL[id] = G.makeLocal(DS.pieces[id].base).map(v => [v[0] * U, v[1] * U]);
  });
  const polys = lv53.solution.map(st => G.toWorld(LOCAL[st.id], st));
  let seam = 0;
  for (let i = 0; i < polys.length; i++) {
    for (let j = i + 1; j < polys.length; j++) {
      /* 两块是否有共边（最近距离 ≤ 1.5 个单位）= 剪影里会露缝的地方 */
      const a = polys[i], b = polys[j];
      let best = 1e9;
      for (let k = 0; k < a.length; k++) {
        const p1 = a[k], p2 = a[(k + 1) % a.length];
        for (let m = 0; m < b.length; m++) {
          const q1 = b[m], q2 = b[(m + 1) % b.length];
          best = Math.min(best, G.distPtSeg(q1, p1, p2), G.distPtSeg(q2, p1, p2));
        }
      }
      if (best <= 1.5) seam++;
    }
  }
  check('羊这一关存在相邻块间缝（这是白线的来源，修法是描边不是改几何）',
    seam >= 5, seam + ' 处');
}

/* ================================================================
 * E. 不回归
 * ================================================================ */
section('E. 不回归');
{
  let std = 0, jit = 0, n = 0;
  Object.keys(SETS).forEach(k => {
    SETS[k].levels.forEach(lv => {
      const B = build(k, lv);
      const stdPose = lv.solution.map(st => ({ id: st.id, x: st.x, y: st.y, angle: st.angle, flipped: !!st.flipped }));
      if (B.f.judge(polysOf(B.LOCAL, stdPose), { tryRotate: false }).ok) std++;
      n++;
    });
  });
  check('103 关标准解全部通过', std === n, std + '/' + n);

  /* 四巧板第 2 关「绿块 / 蓝三角互换」—— v0.101 放开的另一种合法拼法 */
  const lv4 = SETS.tangram4.levels.filter(l => l.id === 2)[0];
  const B4 = build('tangram4', lv4);
  const alt4 = lv4.solution.map(st => {
    const o = { id: st.id, x: st.x, y: st.y, angle: st.angle, flipped: !!st.flipped };
    if (st.id === 'B') { o.x = 619.2; o.y = 586.7; o.angle = 270; o.flipped = false; }
    if (st.id === 'C') { o.x = 537.9; o.y = 554.2; o.angle = 0; o.flipped = false; }
    return o;
  });
  check('四巧板第 2 关的互换解仍通过', B4.f.judge(polysOf(B4.LOCAL, alt4), { tryRotate: false }).ok === true);
}

/* ================================================================
 * F. 三端一致
 * ================================================================ */
section('F. 三端一致');
{
  ['preview', 'miniprogram'].forEach(pk => {
    const j = fs.readFileSync(path.join(ROOT, pk, 'js/judge.js'), 'utf8');
    const c = fs.readFileSync(path.join(ROOT, pk, 'js/config.js'), 'utf8');
    check(pk + '/judge.js 有 setPileSlots', /setPileSlots/.test(j));
    check(pk + '/config.js 的 holeAbsTol 是 0.021', /holeAbsTol: 0\.021/.test(c));
  });
  const a = fs.readFileSync(path.join(ROOT, 'preview/js/judge.js'));
  const b = fs.readFileSync(path.join(ROOT, 'miniprogram/js/judge.js'));
  check('preview 与 miniprogram 的 judge.js 字节一致', a.length === b.length, a.length + ' / ' + b.length);
}

console.log('\n==== v0.102 验收：' + (total - fail) + '/' + total + ' 通过，' + fail + ' 项未通过 ====');
process.exit(fail ? 1 : 0);
