/* v0.127 专项验收：切榜卡死 / 好友榜「我的名次」卡与奖牌 / 清晰度
 *
 * 用户 12/11 两条：
 *   ① 「现在多切换几次排行榜，全国榜和本周榜就出不来了，好友榜还能每次点出来，
 *      而且排行榜切换起来响应很久，很卡」；
 *   ② 「好友榜这里也应该用对应的奖牌图标，并且把好友榜的奖牌、文字、图片清晰度调高一点」。
 *
 * 对①：真机上 wx.cloud.callFunction 偶发「success / fail 都不走」，旧版 rankLoading
 *   永远为 true → 列表区一片空白，再点也只是再发一条、继续排队。现在加了两道：
 *   · 看门狗：RANK.fetchTimeout（6s）没结果就当超时，有缓存画缓存、没缓存摆失败+重试；
 *   · 连点同一个页签 800ms 内复用同一条在途请求，不再并发第二条云函数。
 *   另外子域画布在「只读 sharedCanvas」的环境里不再每帧重新赋值（devtools 的
 *   「Cannot assign to read only canvas」刷屏 + RangeError 就是它），改成只试一次。
 *
 * 对②：好友榜那张「我的名次」卡改由开放数据域画 —— 只有子域知道我排第几，
 *   前三名就能用 ic_medal1/2/3（主域画不出来，只能画「我」字圆牌）。
 *   卡内几何与文案仍以 config 为单一源（generate 到子域 LAYOUT.mine / cardHint）。
 *
 * 用法：node tools/verify_v127.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js', 'config.js'));
/* v0.137：本周榜缓存按本机当前周校验，假云的 weekKey 不能再用 'W1' 糊弄。 */
const NOW_WEEK = (() => {
  const d = new Date(Date.now() + 8 * 3600e3), day = d.getUTCDay() || 7;
  const thu = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 4 - day));
  const y0 = Date.UTC(thu.getUTCFullYear(), 0, 1);
  return thu.getUTCFullYear() + '-W' + String(Math.ceil(((thu - y0) / 86400000 + 1) / 7)).padStart(2, '0');
})();
let CORE = null;   // 等 levels/geom/judge 先加载（core 顶层会解析关卡）
const CORESRC = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8');
const SUB = fs.readFileSync(path.join(ROOT, 'miniprogram', 'openDataContext', 'index.js'), 'utf8');
const FRIEND = fs.readFileSync(path.join(ROOT, 'miniprogram', 'js', 'friendrank.js'), 'utf8');
const GEN = require('./gen_odc_layout.js');
const LAY = GEN.build().layout;

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [x]  ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}

/* ---------- core 跑起来用的记录型 ctx / 假环境 ---------- */
const rec = { texts: [], images: [] };
function makeCtx() {
  const grad = { addColorStop() {} };
  const base = {
    canvas: { width: 750, height: 1624, style: {} },
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
    textAlign: 'left', textBaseline: 'middle',
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.texts.push(String(s)); },
    fill() {}, stroke() {}, arc() {}, moveTo() {}, lineTo() {},
    fillRect() {}, strokeRect() {}, setLineDash() {}, rect() {}, clip() {},
    drawImage(img, x, y, w, h) { rec.images.push({ key: img && img.__key, img, x, y, w, h }); },
    save() {}, restore() {}, beginPath() {}, closePath() {}, arcTo() {},
    bezierCurveTo() {}, quadraticCurveTo() {}, translate() {}, rotate() {}, scale() {},
    setTransform() {}, clearRect() {}, ellipse() {}
  };
  return new Proxy(base, { get(t, k) { return k in t ? t[k] : () => {}; }, set(t, k, v) { t[k] = v; return true; } });
}
let pendingFrame = null;
global.requestAnimationFrame = cb => { pendingFrame = cb; return 1; };
let clock = 0;
function step(ms) { clock += ms; const cb = pendingFrame; pendingFrame = null; if (cb) cb(clock); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
CORE = require(path.join(ROOT, 'js', 'core.js'));

const store = {};
const ctl = { mode: 'ok', calls: [], drop: [] };
const LISTS = {
  0: { list: [{ nick: '巧手01', v: 26 }, { nick: '我', v: 12, me: true }], me: { nick: '我', v: 12, rank: 2 }, weekKey: 'W1' },
  2: { list: [{ nick: '连击王', v: 9 }, { nick: '我', v: 3, me: true }], me: { nick: '我', v: 3, rank: 2 }, weekKey: NOW_WEEK }
};
const fakeCloud = {
  enabled: () => true,
  init(cb) { setTimeout(() => cb(null, { openid: 'o1', nick: '我' }), 0); },
  load(cb) { setTimeout(() => cb(null, { sets: {} }), 0); },
  save(p, cb) { setTimeout(() => cb(null, { nick: '我' }), 0); },
  rank(tab, cb) {
    ctl.calls.push(tab);
    if (ctl.mode === 'drop') { ctl.drop.push({ tab, cb }); return; }   // 永不回调
    if (ctl.mode === 'fail') { setTimeout(() => cb({ msg: '网络异常' }), 10); return; }
    setTimeout(() => cb(null, JSON.parse(JSON.stringify(LISTS[tab]))), 10);
  }
};
const fakeFriend = {
  available: () => true, image: () => null,
  show(o) { fakeFriend.last = o; return true; }, publish() { return true; }
};
const env = {
  ctx: makeCtx(), tutorial: false,
  size: () => ({ w: 375, h: 812 }), dpr: () => 3, safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { env._in = fn; },
  storage: { get: k => (k === 'tangram_data_epoch' ? '1' : (k in store ? store[k] : null)), set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
  vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {},
  privacy: { ensure(cb) { cb(); } },
  cloud: fakeCloud, friend: fakeFriend,
  ad: { rewarded(k, cb) { cb(true, ''); } }
};
store[CFG.SAVE_KEY] = JSON.stringify({
  starOf: { 1: 3 }, unlockedMax: 2, streak: 1,
  settings: { sfx: true, bgm: true }, coin: 100, energy: 10
});

/* ---------- 子域沙箱 ---------- */
function runSub(friends, me, msg) {
  rec.texts.length = 0; rec.images.length = 0;
  const ctx = makeCtx();
  const sc = { width: 0, height: 0, getContext: () => ctx };
  const cbs = [];
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    Date, Math, JSON, parseInt, isFinite, String, Number, Object, Array, setTimeout: () => 0,
    wx: {
      getSharedCanvas: () => sc, onMessage: cb => cbs.push(cb), postMessage: () => {},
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
  send(Object.assign({
    type: 'show', w: 566, h: 557, k: 2, scrollY: 0, pad: 16,
    pal: { text: '#2C3A4B', sub: '#7A8A9C', rowBg: 'rgba(246,243,238,0.95)',
      rowText: '#2C3A4B', rowSub: '#4E5E72', me: '#FDE7DF', meText: '#E2624A',
      gold: '#FFB93D', line: '#E3E9F2',
      ink0: '#95580B', ink1: '#5E6A78', ink2: '#96522A', ink3: '#77654E' },
    me: me
  }, msg || {}));
  return { ctx, sc, rec };
}
const KV = (o) => [{ key: 'tangram_v2', value: JSON.stringify(o) }];
const FRIENDS = [
  { nickname: '心平气和', avatarUrl: '', KVDataList: KV({ v: 2, stars: 208, cleared: 103 }) },
  { nickname: '有话直说', avatarUrl: '', KVDataList: KV({ v: 2, stars: 96, cleared: 55 }) },
  { nickname: '小满', avatarUrl: '', KVDataList: KV({ v: 2, stars: 41, cleared: 21 }) }
];

(async () => {
  console.log('v0.127 验收：切榜不卡死 + 好友榜我的名次卡\n');

  /* ================= 1. 配置单一源 ================= */
  console.log('== 1. 配置与生成块 ==');
  {
    check('config 有请求看门狗 fetchTimeout（≥4s）',
      CFG.RANK.fetchTimeout >= 4000, CFG.RANK.fetchTimeout);
    const MR = (CFG.RANK.mine && CFG.RANK.mine.row) || {};
    check('「我的名次」卡几何在 config 里（badgeCx/avaCx/nameX/valRight…）',
      ['badgeCx', 'badgeR', 'avaCx', 'avaR', 'nameX', 'nameSize', 'valRight', 'valSize',
        'starR', 'hintX', 'hintDy', 'hintSize', 'radius'].every(k => typeof MR[k] === 'number'),
      Object.keys(MR));
    check('好友榜开子域画卡（friend.card）', CFG.RANK.friend.card === true);
    check('子域生成块里有同一组数', LAY.mine && LAY.mine.h === CFG.RANK.mine.h &&
      LAY.mine.row.badgeCx === MR.badgeCx && LAY.mine.row.hintDy === MR.hintDy,
      LAY.mine && LAY.mine.h);
    check('卡底下的说明文案也生成过去了', LAY.cardHint === CFG.RANK.friend.cardHint, LAY.cardHint);
  }

  /* ================= 2. 子域画卡 + 奖牌 ================= */
  console.log('\n== 2. 好友榜「我的名次」卡 ==');
  {
    /* 我 120 星 → 第 2 名 → 卡上应该是 2 号奖牌 */
    const r2 = runSub(FRIENDS, { nick: 'Leonis', avatar: '', cleared: 88, stars: 120 }, { card: 122 });
    check('画布高度 = 视口 + gap + 卡高（557+122=679 → ×2=1358）',
      r2.sc.height === (557 + 122) * 2, r2.sc.height);
    const medals = r2.rec.images.filter(i => /^ic_medal[123]$/.test(i.key));
    const inCard = medals.filter(i => i.y > 557);
    check('卡上按名次用了对应奖牌（第 2 名 → ic_medal2）',
      inCard.length === 1 && inCard[0].key === 'ic_medal2', inCard.map(i => i.key));
    /* 卡中心 557+12+55=624，徽标中心再上移 badgeDy(-20) → 604 */
    check('卡上奖牌落在卡内（中心 ≈ 624-20）',
      inCard[0] && Math.abs(inCard[0].y + inCard[0].h / 2 - (557 + 12 + 55 - 20)) < 2,
      inCard[0] && [inCard[0].y, inCard[0].h]);
    check('卡上写出「星数 · 通关数」', r2.rec.texts.some(t => t === '120 · 88 关'),
      r2.rec.texts.filter(t => /·/.test(t)).join('|'));
    check('卡上写出规则说明（来自 config）',
      r2.rec.texts.some(t => t === CFG.RANK.friend.cardHint));
    check('不再画「我」字圆牌（名次已知就直接给奖牌）',
      !r2.rec.texts.some(t => t === '我'));

    /* 我 0 星 → 第 4 名 → 没有奖牌，退回数字 4 */
    const r4 = runSub(FRIENDS, { nick: 'Leonis', avatar: '', cleared: 88, stars: 0 }, { card: 122 });
    const card4 = r4.rec.images.filter(i => i.y > 557 && /^ic_medal/.test(i.key));
    check('第 4 名不摆奖牌', card4.length === 0, card4.map(i => i.key));
    check('第 4 名写数字 4', r4.rec.texts.some(t => t === '4'));

    /* 没有 card 字段（老主域） → 不画卡，画布高度回到视口 */
    const r0 = runSub(FRIENDS, { nick: 'Leonis', avatar: '', cleared: 88, stars: 120 }, {});
    check('老主域不传 card 时画布仍是纯视口高度（向后兼容）',
      r0.sc.height === 557 * 2, r0.sc.height);
    check('老主域不传 card 时不画卡', !r0.rec.texts.some(t => t === CFG.RANK.friend.cardHint));
  }

  /* ================= 3. 只读画布不再每帧赋值 ================= */
  console.log('\n== 3. 只读 sharedCanvas：只试一次 ==');
  {
    /* 造一块「赋值被忽略」的画布（devtools 就是这样） */
    let sets = 0;
    const ctx = makeCtx();
    const ro = { __w: 375, __h: 1200, getContext: () => ctx };
    Object.defineProperty(ro, 'width', {
      get() { return ro.__w; },
      set() { sets++; }                 // 赋值被吞掉
    });
    Object.defineProperty(ro, 'height', {
      get() { return ro.__h; },
      set() { sets++; }
    });
    const cbs = [];
    const sandbox = {
      console: { log() {}, warn() {}, error() {} },
      Date, Math, JSON, parseInt, isFinite, String, Number, Object, Array, setTimeout: () => 0,
      wx: {
        getSharedCanvas: () => ro, onMessage: cb => cbs.push(cb), postMessage: () => {},
        createImage() { return { width: 10, height: 10, src: '' }; },
        getFriendCloudStorage(o) { o.success({ data: FRIENDS }); },
        setUserCloudStorage() {}
      }
    };
    vm.createContext(sandbox);
    vm.runInContext(SUB, sandbox, { filename: 'openDataContext/index.js' });
    const send = m => { for (const cb of cbs) cb(m); };
    send({ type: 'show', w: 566, h: 557, card: 122, k: 2, pad: 16, me: { nick: 'L', stars: 1 } });
    const after1 = sets;
    send({ type: 'scroll', y: 40 });      // 再触发两次重画
    send({ type: 'scroll', y: 80 });
    check('第一次画：试过赋值（最多 2 次 width+height）', after1 > 0 && after1 <= 2, after1);
    check('之后的每帧不再重复赋值（不再刷「read only canvas」）',
      sets === after1, 'sets=' + sets + ' after1=' + after1);
  }

  /* ================= 4. 主域：卡交给子域 / 贴图高度 ================= */
  console.log('\n== 4. 主域与子域的契约 ==');
  {
    check('friendCardH() = 视口底到卡顶的 gap + 卡高',
      /function friendCardH\(\)[\s\S]{0,420}?return gap \+ \(M\.h \| 0\);/.test(CORESRC));
    check('show 消息把 card 一起发给子域（v0.135：k 改小数，并带设备像素 pw/ph）',
      /w: L\.w, h: V\.h, card: friendCardH\(\), k: box\.k, scrollY: 0, pad: PAD/.test(CORESRC) &&
      /pw: box\.dw, ph: box\.dh/.test(CORESRC));
    check('friendrank 把 card 转发进开放数据域（0..200 夹取）',
      /card: Math\.max\(0, Math\.min\(200, Math\.round\(opt\.card \|\| 0\)\)\)/.test(FRIEND));
    check('贴图高度加上卡（否则卡片少一截；v0.135 在 friendBlit 里算进设备像素框）',
      /var w = V\.w \+ PADF, h = V\.h \+ friendCardH\(\);/.test(CORESRC) &&
      /dh: Math\.round\(\(b\[1\] - a\[1\]\) \* s \* dpr\)/.test(CORESRC));
    check('好友榜不再由主域重复画卡（条件含 friendT，隐私没过时仍回退主域画）',
      /if \(!\(state\.rankTab === 1 && friendOn\(\) && state\.friendT && friendCardH\(\) > 0\)\) \{[\s\S]{0,80}?renderMyRankCard\(d\);/.test(CORESRC));
    check('主域与子域共用同一组装奖牌公式（medalMax/medalH）',
      /var maxW = MR\.medalMax \|\| 64, maxH = MR\.medalH \|\| 58/.test(CORESRC) &&
      /Math\.min\(M\.medalH \* ratio, M\.medalMax\)/.test(SUB));
    const MR = CFG.RANK.mine.row;
    check('config 里 medalMax/medalH 与实际取值一致', MR.medalMax === 64 && MR.medalH === 58);
  }

  /* ================= 5. 切榜卡死：复用 + 看门狗 ================= */
  console.log('\n== 5. 切榜：在途复用 / 超时 / 缓存兜底 ==');
  {
    const game = CORE(env);
    game.init();
    step(16);
    await sleep(20);
    const S = game.state, D = game._debug;

    D.openRank('home');
    step(16);
    await sleep(40);
    step(16);
    check('打开排行榜：全国榜有数据', (S.rankList && S.rankList.list.length) === 2,
      S.rankList && S.rankList.list.length);

    /* 连点同一个页签：只发一条云函数 */
    ctl.calls.length = 0;
    D.fireBtn('rank_t2');
    D.fireBtn('rank_t2');
    step(16);
    check('800ms 内连点同一个页签：只发一条请求（复用在途那条）',
      ctl.calls.join(',') === '2', ctl.calls);

    await sleep(40);
    step(16);
    check('复用的那条照样能落数据（本周榜有行）',
      (S.rankList && S.rankList.list.length) === 2 && S.rankErr === '',
      S.rankList && S.rankList.list.length);

    /* 丢回调：看门狗接管（把超时临时压到 80ms） */
    const savedTO = CFG.RANK.fetchTimeout;
    CFG.RANK.fetchTimeout = 80;
    ctl.mode = 'drop';
    ctl.calls.length = 0;
    D.fireBtn('rank_t0');
    step(16);
    check('请求发出、且先把本页签缓存摆上（v0.135：不再清空）',
      ctl.calls.join(',') === '0' && !!S.rankList && S.rankList.list.length === 2,
      JSON.stringify({ calls: ctl.calls, n: S.rankList && S.rankList.list.length }));
    /* v0.137：沉默超时会先自动重发一次（只读请求），所以要等两轮看门狗 */
    await sleep(2 * 80 + 60);
    step(16);
    check('回调一直不来 → 两次看门狗后把 loading 收掉', S.rankLoading === false);
    check('有缓存时不摆失败页，只留一句轻提示', S.rankErr === '' &&
      !!S.toast && /上次数据|超时/.test(S.toast.text), { err: S.rankErr, toast: S.toast && S.toast.text });
    /* 这个页签早就成功过一次（打开排行榜时）→ 超时后用缓存兜底，画面仍有行 */
    check('超时但有缓存：回填缓存，列表不空（不是一片空白）',
      S.rankList && S.rankList.list.length === 2, S.rankList && S.rankList.list.length);

    /* 没有任何缓存的页签超时 → 必须摆出「加载失败 + 重新加载」，不能空白 */
    delete S.rankCache['2'];        // v0.135：缓存键固定为页签号
    D.fireBtn('rank_t2');
    step(16);
    await sleep(2 * 80 + 60);
    step(16);
    check('超时且无缓存：列出「榜单加载失败」', rec.texts.some(t => /榜单加载失败/.test(t)));
    check('同时给出「重新加载」按钮（玩家有自救动作）',
      rec.texts.some(t => /重新加载/.test(t)));

    /* 失败但有缓存：回填缓存，画面仍有行 */
    ctl.mode = 'ok';
    CFG.RANK.fetchTimeout = savedTO;
    D.fireBtn('rank_t2');
    await sleep(40);
    step(16);
    const cached = S.rankList && S.rankList.list.length;
    ctl.mode = 'fail';
    D.fireBtn('rank_t2');
    await sleep(40);
    step(16);
    check('请求失败但本页签有缓存：列表保持原样、只给轻提示', cached === 2 &&
      S.rankList && S.rankList.list.length === 2 && S.rankErr === '' &&
      !!S.toast && /上次数据/.test(S.toast.text),
      JSON.stringify({ list: S.rankList && S.rankList.list.length, err: S.rankErr, toast: S.toast && S.toast.text }));
    check('失败兜底只读本页签那一桶（不会串出全国榜的行）',
      S.rankList && S.rankList.list.some(r => r.nick === '连击王'));

    /* 再点同一页签：不因为上一次失败而卡住 */
    ctl.mode = 'ok';
    D.fireBtn('rank_t2');
    await sleep(40);
    step(16);
    check('失败后仍能重新拉到最新数据', S.rankErr === '' && S.rankLoading === false,
      JSON.stringify({ err: S.rankErr, loading: S.rankLoading }));
  }

  /* ================= 6. 版本与三端 ================= */
  console.log('\n== 6. 版本与三端 ==');
  {
    check('config 版本 ≥ v0.127', require('./vercmp')(CFG.version) >= require('./vercmp')('v0.127'), CFG.version);
    const sem = (p) => require('./lib/pack.js').strip(fs.readFileSync(path.join(ROOT, p), 'utf8'));
    check('miniprogram / preview 的 core.js 与源码同语义',
      sem('miniprogram/js/core.js') === sem('js/core.js') &&
      sem('preview/js/core.js') === sem('js/core.js'));
    check('miniprogram / preview 的 config.js 与源码同语义',
      sem('miniprogram/js/config.js') === sem('js/config.js') &&
      sem('preview/js/config.js') === sem('js/config.js'));
    check('子域与 config 的版式仍然一致（gen --check 语义）',
      GEN.splice(SUB, GEN.build().block) === SUB);
  }

  console.log('\n==== v0.127 验收：' + ok + '/' + (ok + fail) + ' 通过，' + fail + ' 项未通过 ====');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('运行出错：', e); process.exit(2); });
