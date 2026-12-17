/* v0.123 专项验收：三榜版式统一（单一源）+ 每次点开必刷新 + 本周榜真正上榜
 *
 * 用户 12/10 第四次反馈：
 *   ① 「排行榜的布局样式、五角星样式、数字颜色、第一、二、三名的奖牌都保持统一，
 *      好友榜、本周榜都按照全国榜样式统一一样」
 *   ② 「每次点击排行榜数据都要刷最新的数据出来」
 *   ③ 「本周榜现在能记录得到多少星，但是还是没把排名通过列表显示出来」
 *
 * 这三条各自的老根：
 *   ① 好友榜画在开放数据域，读不到 config → 从 v0.65 起在子域**手抄**一份行版式，
 *      每版补一次、下一版又漂。现在 `js/config.js RANK.list.row` 是唯一来源，
 *      子域那块由 tools/gen_odc_layout.js **生成**，手改会被 --check 打回。
 *   ② selectRankTab 虽然每次都会发请求，但缓存先摆上去、force 也没传到底，
 *      看上去「没刷」。现在点开浮层 / 点页签 / 重新加载全是 force，并作废那一桶缓存。
 *   ③ 周星是**逐条事件**入账的：只要有一条丢了（弱网重试、集合未建、跨周边界），
 *      云端就永久比本机少 —— 客户端已按回执把事件清掉，不会重发。
 *      于是「本机记着 N 星，榜上没有我」。现在客户端把**本地周账本绝对值**一起上行，
 *      云函数取 max 当兜底（事件照旧入账、幂等不变、上限钳制）。
 *
 * 云函数部分用 tools/lib/wxcloud-mock.js 真跑（login → sync → rank(2)）。
 * 用法：node tools/verify_v123.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js', 'config.js'));
const CORE = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8');
const SUB = fs.readFileSync(path.join(ROOT, 'miniprogram', 'openDataContext', 'index.js'), 'utf8');
const GEN = require('./gen_odc_layout.js');
const { create, loadFn } = require('./lib/wxcloud-mock.js');

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [x]  ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}

const R = CFG.RANK, ROW = R.list.row;

console.log('v0.123 验收：三榜版式统一 / 点开即刷新 / 本周榜真上榜\n');

/* ================= 1. 行版式单一源 ================= */
console.log('== 1. 行版式只有 config 一处，子域那份是生成的 ==');
{
  const LAY = GEN.build().layout;
  check('生成块里的行几何 == config.RANK.list.row',
    LAY.row.rankCx === ROW.rankCx && LAY.row.avaCx === ROW.avaCx &&
    LAY.row.nameX === ROW.nameX && LAY.row.avaR === ROW.avaR &&
    LAY.row.medalH === ROW.medalH && LAY.row.radius === ROW.radius,
    { gen: [LAY.row.rankCx, LAY.row.avaCx, LAY.row.nameX], cfg: [ROW.rankCx, ROW.avaCx, ROW.nameX] });
  check('字号四档一致（名次/昵称/副标题/星数）',
    LAY.row.rankSize === ROW.rankSize && LAY.row.nameSize === ROW.nameSize &&
    LAY.row.subSize === ROW.subSize && LAY.row.valSize === ROW.valSize,
    [LAY.row.rankSize, LAY.row.nameSize, LAY.row.subSize, LAY.row.valSize]);
  check('星图标半径 / 外框 / 右留白一致',
    LAY.row.starR === ROW.starR && LAY.row.starBox === ROW.starBox &&
    LAY.row.vRight === ROW.vRight, [LAY.row.starR, LAY.row.starBox, LAY.row.vRight]);
  check('分档阈值与数字四色一致',
    JSON.stringify(LAY.starTier) === JSON.stringify(R.starTier[0]) &&
    JSON.stringify(LAY.starInk) === JSON.stringify(R.starInk));
  check('滚动条几何一致', LAY.bar.w === R.bar.w && LAY.bar.x === R.bar.x && LAY.bar.pad === R.bar.pad);
  check('字体族就是主域那一串（C.FONT.body）', LAY.font === CFG.FONT.body);
  check('出血 pad 一致', LAY.pad === (R.friend && R.friend.pad));

  /* 子域源码里的生成块与 config 同步（漂移即失败） */
  check('子域生成块与 config 无漂移（--check 语义）',
    GEN.splice(SUB, GEN.build().block) === SUB);

  /* 绘制侧真的在用生成块，而不是又抄了一遍魔数 */
  check('子域按 ROWR.* 画名次/头像/昵称',
    /rankCx = ROWR\.rankCx, avaCx = ROWR\.avaCx, nameX = ROWR\.nameX/.test(SUB) &&
    /drawAvatar\(it\.avatar, avaCx, y, ROWR\.avaR/.test(SUB) &&
    /ROWR\.medalH/.test(SUB));
  check('子域不再出现写死的行内魔数（56/150/196、+18/20、278 那套）',
    !/rankCx = 56/.test(SUB) && !/y - 18, 26/.test(SUB) && !/cfg\.w - 200 - nameX, 26/.test(SUB));
  check('子域滚动条按 LAYOUT.bar 画',
    /var B = LAYOUT\.bar/.test(SUB) && /cfg\.w - B\.x - tw/.test(SUB));
  check('子域文字用的就是 LAYOUT.font',
    /\+ 'px ' \+ LAYOUT\.font/.test(SUB));
}

/* ================= 2. 主域三个页签共用同一套行 ================= */
console.log('\n== 2. 全国榜 / 好友榜 / 本周榜共用 rankRow ==');
{
  const rankBody = (CORE.match(/function renderRank\(\)[\s\S]*?\n    \}\n/) || [''])[0];
  check('rankRow 读 C.RANK.list.row（不再写死 56/150/196）',
    /var RW = L\.row \|\| \{\}/.test(CORE) &&
    /x0 \+ \(RW\.rankCx \|\| 56\)/.test(CORE) && !/var rankCx = x0 \+ 56/.test(CORE));
  check('本周榜没有自己另画一套行（行绘制函数只有 rankRow 一份）',
    (CORE.match(/function rankRow\(/g) || []).length === 1 &&
    /rankRow\(d\.top\[j\]/.test(CORE));
  check('好友榜不是主域另画（useMock 之外都贴子域画布；v0.135 设备像素 1:1 贴）',
    /drawImage\(img, box\.dx, box\.dy, iw, ih\)/.test(CORE) &&
    /drawImage\(img, box\.dx, box\.dy, box\.dw, box\.dh\)/.test(CORE));
  check('三榜共用分档上色（starTierInk / starTierKey 各只有一份）',
    (CORE.match(/function starTierInk\(/g) || []).length === 1 &&
    (CORE.match(/function starTierKey\(/g) || []).length === 1);
  check('星图标恒金：分档只作用在数字上',
    /function starTierKey\(v, tab\)[\s\S]{0,220}return SA\.on;/.test(CORE) &&
    /function starKey\(v\) \{\s*return \(v \| 0\) > 0 \? 'ic_star' : 'ic_star_off';/.test(SUB));
  check('好友榜副标题与全国榜同口径（通关 N 关）',
    /'通关 ' \+ it\.cleared \+ ' 关'/.test(SUB) &&
    /return '通关 ' \+ \(item\.v2 \|\| 0\) \+ ' 关'/.test(CORE));
  check('rankBody 取到渲染函数（防止正则落空后假通过）', rankBody.length > 200, rankBody.length);
}

/* ================= 3. 沙箱里真跑一遍子域，量一遍坐标 ================= */
console.log('\n== 3. 子域实际绘制坐标 = config（真跑，不只看源码） ==');
function runSub(friends, me) {
  const rec = { texts: [], images: [], trans: [] };
  const ctx = new Proxy({
    canvas: { width: 0, height: 0, style: {} },
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
    textAlign: 'left', textBaseline: 'middle',
    measureText(s) { return { width: String(s).length * 15 }; },
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y, font: this.font, color: this.fillStyle, align: this.textAlign }); },
    fill() {}, stroke() {}, clip() {}, clearRect() {},
    drawImage(img, x, y, w, h) { rec.images.push({ key: img && img.__key, x, y, w, h }); },
    rect() {}, setTransform(a, b, c, d, e, f) { rec.trans.push([a, b, c, d, e, f]); },
    arc() {}, moveTo() {}, lineTo() {}, fillRect() {}, strokeRect() {},
    setLineDash() {}, save() {}, restore() {}, beginPath() {}, closePath() {},
    arcTo() {}, bezierCurveTo() {}, quadraticCurveTo() {}, scale() {}, translate() {},
    rotate() {}, ellipse() {}
  }, { get(t, k) { return k in t ? t[k] : () => {}; }, set(t, k, v) { t[k] = v; return true; } });

  const size = { w: 0, h: 0 };
  const sc = {
    getContext: () => ctx,
    get width() { return size.w; }, set width(v) { size.w = v; },
    get height() { return size.h; }, set height(v) { size.h = v; }
  };
  const cbs = [];
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    Date, Math, JSON, parseInt, isFinite, String, Number, Object, Array,
    setTimeout: (fn) => { try { fn(); } catch (e) {} return 0; },
    wx: {
      getSharedCanvas: () => sc,
      onMessage: (cb) => cbs.push(cb),
      postMessage: () => {},
      createImage() {
        const im = { width: 100, height: 100, __key: null };
        Object.defineProperty(im, 'src', {
          set(v) { im.__key = String(v).replace(/^.*\//, '').replace(/\.png$/, ''); },
          get() { return im.__key; }
        });
        return im;
      },
      getFriendCloudStorage(o) { o.success({ data: friends || [] }); },
      setUserCloudStorage() {}
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(SUB, sandbox, { filename: 'openDataContext/index.js' });
  const send = (m) => { for (const cb of cbs) cb(m); };
  send({
    type: 'show', w: R.list.w, h: R.view.bottom - R.view.top - R.view.pad,
    k: 2, scrollY: 0, pad: R.friend.pad,
    pal: {
      rowBg: '#F6F3EE', rowText: '#2C3A4B', rowSub: '#4E5E72',
      me: '#FDE7DF', meText: '#E2624A', gold: '#FFB93D', line: '#E3E9F2',
      ink0: R.starInk[0], ink1: R.starInk[1], ink2: R.starInk[2], ink3: R.starInk[3]
    },
    me: me || { nick: '我', avatar: '', cleared: 3, stars: 0, weekStars: 0, streak: 0 }
  });
  return { rec };
}
const KV = (o) => [{ key: 'tangram_v2', value: JSON.stringify(o) }];
{
  const friends = [
    { nickname: '甲', avatarUrl: '', KVDataList: KV({ stars: 250, cleared: 99, streak: 5, weekStars: 20 }) },
    { nickname: '乙', avatarUrl: '', KVDataList: KV({ stars: 150, cleared: 70, streak: 3, weekStars: 12 }) },
    { nickname: '丙', avatarUrl: '', KVDataList: KV({ stars: 80, cleared: 40, streak: 2, weekStars: 6 }) }
  ];
  const { rec } = runSub(friends);
  const y0 = R.list.rowH / 2;                 // 第一行中心（画布内坐标）
  const nameX = ROW.nameX, valRight = R.list.w - ROW.vRight;

  /* 注意：头像兜底会先用 FALLBACK 画一个首字「甲」（字号 r×0.95=32px），
   * 这里要挑真的昵称那条（字号 = nameSize） */
  const n1 = rec.texts.find(t => t.s === '甲' && t.font.indexOf(ROW.nameSize + 'px') >= 0);
  check('昵称起点 x = 名字列（TRY nameX）', n1 && n1.x === nameX, n1 && n1.x);
  check('昵称基线 = 行中心 + nameDy', n1 && Math.abs(n1.y - (y0 + ROW.nameDy)) < 0.01, n1 && n1.y);
  check('昵称字号 = nameSize', n1 && n1.font.indexOf(ROW.nameSize + 'px') >= 0, n1 && n1.font);
  check('昵称字体族 = 主域那一串',
    n1 && n1.font.indexOf(CFG.FONT.body) >= 0);

  const sub = rec.texts.find(t => t.s === '通关 99 关');
  check('副标题 y = 行中心 + subDy、字号 subSize',
    sub && Math.abs(sub.y - (y0 + ROW.subDy)) < 0.01 &&
    sub.font.indexOf(ROW.subSize + 'px') >= 0, sub && [sub.y, sub.font]);

  const v1 = rec.texts.find(t => t.s === '250');
  check('星数右边界 = 行右沿 - vRight', v1 && v1.x === valRight, v1 && v1.x);
  check('星数右对齐、字号 valSize',
    v1 && v1.align === 'right' && v1.font.indexOf(ROW.valSize + 'px') >= 0, v1 && v1.font);
  check('250 星用第一档金', v1 && v1.color === R.starInk[0], v1 && v1.color);
  const v3 = rec.texts.find(t => t.s === '80');
  check('80 星用第三档铜', v3 && v3.color === R.starInk[2], v3 && v3.color);
  const v2 = rec.texts.find(t => t.s === '150');
  check('150 星用第二档银', v2 && v2.color === R.starInk[1], v2 && v2.color);

  const si = rec.images.find(i => i.key === 'ic_star' && Math.abs(i.y + i.h / 2 - y0) < 0.5);
  check('星图标是金色那张（ic_star），边长 = starR × starBox（整像素对齐，容忍 1px）',
    si && Math.abs(si.w - ROW.starR * ROW.starBox) <= 1, si && si.w);
  check('星图标中心 = 右边界 - 数字宽 - 2.2r - 8（与主域 drawStar 同公式，容忍 1px）',
    si && Math.abs(si.x + si.w / 2 - (valRight - 45 - ROW.starR * 2.2 - 8)) <= 1,
    si && si.x + si.w / 2);
  const medal = rec.images.find(i => /ic_medal1/.test(i.key || ''));
  check('1 号奖牌高 = medalH、中心在名次列', medal && Math.abs(medal.h - ROW.medalH) < 0.01 &&
    Math.abs(medal.x + medal.w / 2 - ROW.rankCx) < 0.5, medal && [medal.w, medal.h]);
}

/* ================= 4. 每次点开 / 点页签都拉最新 ================= */
console.log('\n== 4. 每次点开都强制刷新 ==');
{
  check('openRank 走 force 分支', /selectRankTab\(state\.rankTab, true\)/.test(CORE));
  check('点全国榜 / 本周榜页签都是 force', /case 'rank_t0': selectRankTab\(0, true\)/.test(CORE) &&
    /case 'rank_t2': selectRankTab\(2, true\)/.test(CORE));
  check('点已在的好友榜 = 强制重拉', /case 'rank_t1': selectRankTab\(1, state\.rankTab === 1\)/.test(CORE));
  check('重新加载按钮也是 force', /case 'rank_retry': cloudRank\(state\.rankTab, true\)/.test(CORE));
  /* v0.124：切页签不再预显旧数据（用户 12/11：「切换榜单能短暂看到不属于排行榜的
   * 拉取信息」）。缓存保留只用于「请求失败时兜底」，列表在切过来的一瞬间被清空。 */
  const selTab = (CORE.match(/function selectRankTab\(tab, force\)[\s\S]*?\n    \}\n/) || [''])[0];
  check('切页签先摆本页签缓存（v0.135：不再清空，避免云函数慢时长时间空白）',
    /state\.rankList = rankCacheOf\(tab\);/.test(selTab), selTab.length);
  check('刷新失败时保留缓存列表（不把整页换成失败页）',
    /if \(err\) \{[\s\S]{0,900}?var cachedErr = rankCacheOf\(tab\);/.test(CORE) &&
    /state\.rankList = cachedErr;/.test(CORE) &&
    !/delete state\.rankCache\[ck\]/.test(CORE));
  check('cloudRank 每次都真发请求（不做时间窗合流）',
    /function cloudRank\(tab, force\)/.test(CORE) &&
    /var seq = \+\+state\.rankSeq, ck = rankCacheKey\(tab\);/.test(CORE) &&
    !/rankFetchAt && now - state\.rankFetchAt < 600\) return;/.test(CORE));
  /* v0.142：这段扩成「全服 / 本周榜都重拉当前页签」，旧字面 cloudRank(2,true)
   * 换成 cloudRank(state.rankTab,true)。两种写法都满足「开着本周榜就立刻重拉」，
   * 断言只钉语义，不钉字面。 */
  check('上行成功后若开着本周榜 → 立刻重拉一次',
    /state\.overlay === 'rank' && state\.rankTab/.test(CORE) &&
    /cloudRank\((?:2|state\.rankTab), true\)/.test(CORE));
}

/* ================= 5. 本周榜：真跑云函数 ================= */
console.log('\n== 5. 本周榜：本地周账本当兜底，能上榜了 ==');
(async () => {
  const { sdk } = create();
  const fn = loadFn(path.join(ROOT, 'miniprogram', 'cloudfunctions', 'player', 'index.js'), sdk);
  const ctx = {};
  const who = (id) => sdk.__setOpenid(id);
  const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

  who('u_a');
  await fn.main({ action: 'login' }, ctx);
  /* 关键场景：**一条事件都没有**，只有本地周账本（模拟上报事件全丢） */
  let r = await fn.main({
    action: 'sync',
    sets: {}, stats: { stars: 40, cleared: 20, streak: 3, weekEvents: [], weekStars: 12, weekCleared: 5 },
    profile: { nick: '甲', avatar: '' }
  }, ctx);
  check('只有本地绝对值也能记进云端（12 星 / 5 关）',
    r.week && r.week.weekStars === 12 && r.week.weekCleared === 5, r.week);

  r = await fn.main({ action: 'rank', tab: 2 }, ctx);
  check('本周榜列表里有我（这是用户第 3 条的病根）',
    r.list.length === 1 && r.list[0].nick === '甲' && r.list[0].v === 12, r.list);
  check('me.v 与列表一致、me.v2 = 周通关',
    r.me.v === 12 && r.me.v2 === 5, r.me);
  check('副标题用的两个数都在（周关 + 连胜）',
    r.me.v2 === 5 && r.me.v3 === 3, r.me);

  /* 再来一条新事件：在 12 的基础上继续加 */
  r = await fn.main({
    action: 'sync',
    sets: {}, stats: { stars: 40, cleared: 20, streak: 3, weekStars: 12, weekCleared: 5,
      weekEvents: [{ uid: 'L7', rev: 1, stars: 3, day }] },
    profile: { nick: '甲', avatar: '' }
  }, ctx);
  check('事件仍然照旧入账（12 + 3 = 15）', r.week && r.week.weekStars === 15, r.week);
  r = await fn.main({ action: 'rank', tab: 2 }, ctx);
  check('入账后列表同步（15 星 / 6 关）',
    r.list[0].v === 15 && r.list[0].v2 === 6, r.list[0]);

  /* 上限钳制：本地吹到 9999 也不能进榜数值 */
  r = await fn.main({
    action: 'sync',
    sets: {}, stats: { stars: 40, cleared: 20, streak: 3, weekEvents: [], weekStars: 9999, weekCleared: 5 },
    profile: { nick: '甲', avatar: '' }
  }, ctx);
  check('本地绝对值有上限（≤ weekCleared × 3，也 ≤ WEEK_MAX）',
    r.week && r.week.weekStars <= 420 && r.week.weekStars <= r.week.weekCleared * 3 && r.week.weekStars > 0,
    r.week);

  /* 排序：周星同分时看周通关，再看连胜。
   * 用一个干净的环境（前面的用例已经堆了成绩，混在一起看不出顺序）。
   * 数值必须自洽：周星 ≤ 周通关 × 3，否则会被上限钳制掉。 */
  const fresh = create();
  const fn2 = loadFn(path.join(ROOT, 'miniprogram', 'cloudfunctions', 'player', 'index.js'), fresh.sdk);
  const seed = async (id, nick, ws, wc, st) => {
    fresh.sdk.__setOpenid(id);
    await fn2.main({ action: 'login' }, ctx);
    await fn2.main({
      action: 'sync', sets: {},
      stats: { stars: ws, cleared: wc, streak: st, weekEvents: [], weekStars: ws, weekCleared: wc },
      profile: { nick, avatar: '' }
    }, ctx);
  };
  await seed('v_a', 'A', 15, 5, 1);     // 15 星 / 5 关 / 连胜 1
  await seed('v_b', 'B', 9, 3, 30);     // 9 星 / 3 关 / 连胜 30
  await seed('v_c', 'C', 9, 3, 4);      // 9 星 / 3 关 / 连胜 4
  fresh.sdk.__setOpenid('v_a');
  r = await fn2.main({ action: 'rank', tab: 2 }, ctx);
  const order = r.list.map(x => x.nick + ':' + x.v + '/' + x.v2 + '/' + x.v3);
  check('排序 = 周星↓ 周通关↓ 连胜↓（A 15星 → B 9星3关30连胜 → C 4连胜）',
    order[0] === 'A:15/5/1' && order[1] === 'B:9/3/30' && order[2] === 'C:9/3/4', order);
  check('名次按复合条件算（A 第 1、B 第 2）',
    r.me.rank === 1 && r.list[1].me === false, r.me);

  /* 文案口径 */
  check('本周榜副标题「本周 N 关 · 连胜 M」',
    /return '本周 ' \+ \(item\.v2 \|\| 0\) \+ ' 关 · 连胜 ' \+ \(item\.v3 \|\| 0\)/.test(CORE));
  check('云函数 TAB_SPEC[2] = 周星 / 周关 / 连胜',
    /2: \{ v: 'weekStars', v2: 'weekCleared', v3: 'streak' \}/.test(
      fs.readFileSync(path.join(ROOT, 'miniprogram', 'cloudfunctions', 'player', 'index.js'), 'utf8')));
  check('空榜把本地与云端两个数都写出来',
    /云端还没收到（本地 ' \+ wk\.stars \+ ' \/ 云端 0）/.test(CORE));
  check('客户端上行带本地周账本（weekStars / weekCleared）',
    /weekStars: \(function \(\) \{ try \{ return weekStats\(\)\.stars; \}/.test(CORE) &&
    /weekCleared: \(function \(\) \{ try \{ return weekStats\(\)\.cleared; \}/.test(CORE));

  /* ================= 6. 版本 / 三端 ================= */
  console.log('\n== 6. 版本与三端一致 ==');
  check('config 版本 ≥ v0.123', require('./vercmp')(CFG.version) >= require('./vercmp')('v0.123'), CFG.version);
  const sem = (p) => require('./lib/pack.js').strip(fs.readFileSync(path.join(ROOT, p), 'utf8'));
  check('miniprogram / preview 的 core.js 与源码同语义',
    sem('miniprogram/js/core.js') === sem('js/core.js') &&
    sem('preview/js/core.js') === sem('js/core.js'));
  check('miniprogram / preview 的 config.js 与源码同语义',
    sem('miniprogram/js/config.js') === sem('js/config.js') &&
    sem('preview/js/config.js') === sem('js/config.js'));
  check('小程序描述里写了当前版本（v0.123 起）',
    JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/project.config.json'), 'utf8')).description.indexOf(CFG.version) >= 0);

  console.log('\n==== v0.123 验收：' + ok + '/' + (ok + fail) + ' 通过，' + fail + ' 项未通过 ====');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('运行出错：', e); process.exit(2); });
