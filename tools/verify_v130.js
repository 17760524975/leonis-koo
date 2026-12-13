/* v0.130 专项验收：全国榜记录补全 + 好友榜「我」不重复 + 画布清晰度
 *
 * 用户 12/13 两条真机反馈：
 *   ①「全国榜记录数据不全，好友榜拉取的数据都比全国榜多」
 *   ②「好友榜自己会出现两次，还有字体和图片都有点失真」
 *
 * ① 有两个独立原因，都能让全国榜看起来「比好友榜少」：
 *   a. 云函数把星数夹在 300 —— 而两套题库合计 103 关、满星 309。
 *      好友榜 KV 写的是本地真值（309），全国榜却是 300，同一个人两榜对不上；
 *      满星玩家还会全部并列 300，名次也算不出来。
 *   b. 全服榜只返回 20 条（`limit(60).slice(0,20)`）。好友榜能把整份好友列表滚完，
 *      玩家人数一多，全国榜翻两屏就到底了 —— 「记录数据不全」。
 *   现在：MAX_STARS 330（309 + 余量）、榜单 100 条（config.RANK.topN 与云函数
 *   TOP_N 同源），主域按视口裁剪绘制（长榜不增加每帧绘制量）。
 *
 * ② 重复与发虚也是两件事：
 *   a. 身份去重缺了最硬的键：主域给子域的 `me` 里从来没带 openid，
 *      而好友数据里那条「自己」是带 openid 的。昵称改过 / 头像换过就认不出，
 *      于是「我」以「好友那条 + cfg.me 那条」出现两次。
 *      现在主域把登录拿到的 openid 一起带过去，并归一化头像 URL（/132 与 /640 同一人）。
 *   b. 画布倍率用了 round：dpr 被压到 2/2.5 的机器上 1.25 → 1，
 *      画布按 1 倍画、屏幕按 1.25 倍贴，整块放大 25% —— 字和头像就是「有点失真」。
 *      现在 ceil：1.25 → 2，贴图只会缩不会放。
 *
 * 用法：node tools/verify_v130.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js', 'config.js'));
const CORESRC = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8').replace(/\r\n/g, '\n');
const SUBSRC = fs.readFileSync(path.join(ROOT, 'miniprogram', 'openDataContext', 'index.js'), 'utf8')
  .replace(/\r\n/g, '\n');
const CFNSRC = fs.readFileSync(path.join(ROOT, 'miniprogram', 'cloudfunctions', 'player', 'index.js'), 'utf8')
  .replace(/\r\n/g, '\n');

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [XX] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}
function section(t) { console.log('\n== ' + t + ' =='); }

/* ---------- 记录型 ctx（与 v0.127/v0.128 同一套） ---------- */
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
  return new Proxy(base, {
    get(t, k) { return k in t ? t[k] : () => {}; },
    set(t, k, v) { t[k] = v; return true; }
  });
}
let pendingFrame = null;
global.requestAnimationFrame = cb => { pendingFrame = cb; return 1; };
let clock = 0;
function step(ms) { clock += ms; const cb = pendingFrame; pendingFrame = null; if (cb) cb(clock); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
const CORE = require(path.join(ROOT, 'js', 'core.js'));

/* ---------- 主域假环境 ---------- */
const store = {};
const ctl = { calls: [] };
const fakeCloud = {
  enabled: () => true,
  init(cb) { setTimeout(() => cb(null, { openid: 'o_me', nick: '我' }), 0); },
  load(cb) { setTimeout(() => cb(null, { sets: {} }), 0); },
  save(p, cb) { setTimeout(() => cb(null, { nick: '我' }), 0); },
  rank(tab, cb) {
    ctl.calls.push(tab);
    setTimeout(() => cb(null, { list: [], me: null, weekKey: 'W1' }), 5);
  }
};
const friendLog = { shows: [] };
const fakeFriend = {
  available: () => true, image: () => null,
  show(o) { friendLog.shows.push(o); return true; },
  publish() { return true; }
};
const env = {
  ctx: makeCtx(), tutorial: false,
  /* 375×812 → scale 0.5；dpr 2.5（高端机被压过的值）→ 1.25 */
  size: () => ({ w: 375, h: 812 }), dpr: () => 2.5, safeInsets: () => ({ top: 20, bottom: 0 }),
  bindInput(fn) { env._in = fn; },
  storage: { get: k => (k === 'tangram_data_epoch' ? '1' : (k in store ? store[k] : null)),
    set: (k, v) => { store[k] = v; } },
  audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
  vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {},
  privacy: { ensure(cb) { cb(); } },
  cloud: fakeCloud, friend: fakeFriend,
  ad: { rewarded(k, cb) { cb(true, ''); } }
};
store[CFG.SAVE_KEY] = JSON.stringify({
  starOf: { 1: 3, 2: 3 }, unlockedMax: 3, streak: 1, bestStreak: 7,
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
  vm.runInContext(SUBSRC, sandbox, { filename: 'openDataContext/index.js' });
  const send = m => { for (const cb of cbs) cb(m); };
  send(Object.assign({
    type: 'show', w: 566, h: 557, k: 2, scrollY: 0, pad: 16,
    pal: { text: '#2C3A4B', sub: '#7A8A9C', rowBg: 'rgba(246,243,238,0.95)',
      rowText: '#2C3A4B', rowSub: '#4E5E72', me: '#FDE7DF', meText: '#E2624A',
      gold: '#FFB93D', line: '#E3E9F2',
      ink0: '#95580B', ink1: '#5E6A78', ink2: '#96522A', ink3: '#77654E' },
    me: me
  }, msg || {}));
  return { ctx, sc, rec, rows: sandbox.rows || [] };
}
const KV = (o) => [{ key: 'tangram_v2', value: JSON.stringify(o) }];

(async () => {
  console.log('v0.130 验收：全国榜补全 + 好友榜去重带 openid + 画布清晰度\n');

  /* ================= 1. 云函数：上限与条数 ================= */
  section('1. 云函数：星数上限跟随题库 / 全服榜 100 条');
  {
    const { create, loadFn } = require('./lib/wxcloud-mock.js');
    const { sdk } = create();
    const fn = loadFn(path.join(ROOT, 'miniprogram', 'cloudfunctions', 'player', 'index.js'), sdk);
    const ctx = {};

    /* 满星 309（103 关 × 3）必须原样存下来 —— 旧版会被夹成 300 */
    sdk.__setOpenid('o_full');
    const full = await fn.main({
      action: 'sync', sets: {},
      stats: { stars: 309, cleared: 103, streak: 0 }, profile: { nick: '满星' }
    }, ctx);
    check('满星 309 不再被夹成 300', full.ok && full.me && full.me.v === 309,
      full.me && full.me.v);
    check('满关 103 原样保留', full.me && full.me.v2 === 103, full.me && full.me.v2);

    /* 超过上限才夹（330） */
    sdk.__setOpenid('o_over');
    const over = await fn.main({
      action: 'sync', sets: {},
      stats: { stars: 400, cleared: 200, streak: 0 }, profile: { nick: '超标' }
    }, ctx);
    check('超过上限仍夹在 330（防刷没放松）', over.me && over.me.v === 330, over.me && over.me.v);

    /* 120 个玩家：全服榜要能返回 100 条，不是旧的 20 条 */
    for (let i = 1; i <= 120; i++) {
      sdk.__setOpenid('o_p' + i);
      await fn.main({
        action: 'sync', sets: {},
        stats: { stars: i, cleared: 1, streak: 0 }, profile: { nick: 'P' + i }
      }, ctx);
    }
    sdk.__setOpenid('o_p1');
    const rk = await fn.main({ action: 'rank', tab: 0 }, ctx);
    check('全服榜返回 100 条（旧版 20 条）', rk.ok && rk.list.length === 100,
      rk.list && rk.list.length);
    check('按星数降序（330 超标档在前、309 满星其次）',
      rk.list[0] && rk.list[0].v === 330 && rk.list[1] && rk.list[1].v === 309,
      rk.list.slice(0, 3).map(x => x.v));
    check('整份列表单调不增（排序稳定）',
      rk.list.every((x, i) => i === 0 || rk.list[i - 1].v >= x.v),
      rk.list.slice(95, 100).map(x => x.v));
    check('第 100 条 = 第 100 名（23 星）', rk.list[99] && rk.list[99].v === 23,
      rk.list[99] && rk.list[99].v);
    check('上榜总人数照实回（totalPlayers = 122）', rk.totalPlayers === 122, rk.totalPlayers);
    check('我自己不在前 100 时名次仍然算得出来（1 星 = 第 122）',
      rk.me && rk.me.v === 1 && rk.me.rank >= 121, rk.me);

    /* 源码/配置同源守卫 */
    check('云函数 TOP_N 与 config.RANK.topN 是同一个数',
      /const TOP_N = (\d+);/.test(CFNSRC) &&
      +CFNSRC.match(/const TOP_N = (\d+);/)[1] === CFG.RANK.topN,
      CFG.RANK.topN);
    check('查询取 TOP_FETCH 条、再切 TOP_N 条',
      /\.limit\(TOP_FETCH\)/.test(CFNSRC) && /rows\.slice\(0, TOP_N\)/.test(CFNSRC));
  }

  /* ================= 2. 好友榜：身份去重 ================= */
  section('2. 好友榜：「我」只占一行（openid / 头像归一化 / 昵称兜底）');
  {
    const FRIENDS = [
      { openid: 'oA', nickname: '心平气和', avatarUrl: 'https://x/a.png',
        KVDataList: KV({ v: 2, stars: 208, cleared: 103 }) },
      { openid: 'oB', nickname: '有话直说', avatarUrl: 'https://x/b.png',
        KVDataList: KV({ v: 2, stars: 96, cleared: 55 }) }
    ];
    const ME = { openid: 'oMe', nick: 'Leonis', avatar: 'https://x/me.png/640',
      cleared: 88, stars: 21, streak: 7 };

    /* ① 好友数据里带着自己：openid 相同，昵称是旧的、头像尺寸也不同 */
    const r1 = runSub(FRIENDS.concat([{
      openid: 'oMe', nickname: 'Leonis(旧)', avatarUrl: 'https://x/me.png/132',
      KVDataList: KV({ v: 2, stars: 20, cleared: 88, streak: 7 })
    }]), ME, { card: 122 });
    check('openid 相同 → 只留一行（昵称/头像都变了也认得出）',
      r1.rows.filter(x => x.me).length === 1 && r1.rows.length === 3,
      r1.rows.map(x => x.nick));
    check('显示主域带来的新昵称', (r1.rows.filter(x => x.me)[0] || {}).nick === 'Leonis',
      (r1.rows.filter(x => x.me)[0] || {}).nick);
    check('数值合并取较大值（21 星 / 88 关 / 连胜 7）',
      (() => { const m = r1.rows.filter(x => x.me)[0] || {};
        return m.stars === 21 && m.cleared === 88 && m.streak === 7; })(),
      r1.rows.filter(x => x.me)[0]);

    /* ② 没有 openid 时，靠归一化头像认出「不同尺寸的同一个头像」 */
    const r2 = runSub(FRIENDS.concat([{
      nickname: 'Leonis', avatarUrl: 'https://x/me.png/132',
      KVDataList: KV({ v: 2, stars: 21, cleared: 88 })
    }]), { nick: 'Leonis', avatar: 'https://x/me.png/640', cleared: 88, stars: 21, streak: 7 },
    { card: 122 });
    check('头像 URL 只差尺寸段 → 同一人，只留一行',
      r2.rows.filter(x => x.nick === 'Leonis').length === 1, r2.rows.map(x => x.nick));

    /* ③ 头像完全不同（换过头像），昵称相同 → 昵称兜底 */
    const r3 = runSub(FRIENDS.concat([{
      nickname: 'Leonis', avatarUrl: 'https://x/old.png',
      KVDataList: KV({ v: 2, stars: 19, cleared: 80 })
    }]), { nick: 'Leonis', avatar: 'https://x/new.png', cleared: 88, stars: 21, streak: 7 },
    { card: 122 });
    check('没有 openid、头像也不同 → 昵称兜底仍只留一行',
      r3.rows.filter(x => x.nick === 'Leonis').length === 1, r3.rows.map(x => x.nick));

    /* ④ 两个好友同名但 openid / 头像都不同 → 是两个人，不能合掉 */
    const r4 = runSub(FRIENDS.concat([
      { openid: 'oX', nickname: '同一个名', avatarUrl: 'https://x/x.png',
        KVDataList: KV({ v: 2, stars: 30, cleared: 20 }) },
      { openid: 'oY', nickname: '同一个名', avatarUrl: 'https://x/y.png',
        KVDataList: KV({ v: 2, stars: 10, cleared: 5 }) }
    ]), ME, { card: 122 });
    check('不同 openid 的同名好友仍是两个人（不误合）',
      r4.rows.filter(x => x.nick === '同一个名').length === 2,
      r4.rows.map(x => x.nick + '/' + (x.openid || '')));

    /* ⑤ 同一 openid 被关系链接口返回两次 */
    const r5 = runSub(FRIENDS.concat([FRIENDS[0]]), ME, { card: 122 });
    check('同一 openid 返回两条 → 仍只占一行',
      r5.rows.filter(x => x.nick === '心平气和').length === 1, r5.rows.map(x => x.nick));

    check('子域有头像归一化键 avaKey()', /function avaKey\(u\)/.test(SUBSRC));
    check('cfg.me 的身份键带 openid（主域传下来）',
      /openid: cfg\.me\.openid, nick: cfg\.me\.nick/.test(SUBSRC));
  }

  /* ================= 3. 主域：openid 与画布倍率 ================= */
  section('3. 主域：me 带 openid / 画布倍率向上取整');
  {
    const game = CORE(env);
    game.init();
    step(16);
    await sleep(30);
    const S = game.state, D = game._debug;
    check('登录后主域记住了 openid（只用于比对）', S.net.openid === 'o_me', S.net.openid);

    friendLog.shows.length = 0;
    D.openRank('home');
    D.selectRankTab(1, true);
    const show = friendLog.shows[0] || {};
    check('好友榜 show 里带上了 openid',
      show.me && show.me.openid === 'o_me', show.me && show.me.openid);
    /* v0.135：不再取整 —— 直接把 1.25（一个设计 px 占 1.25 设备像素）交给子域，
     * 子域按主域给的整数像素宽高开画布，主域 1:1 贴（零重采样）。 */
    check('画布倍率是真实设备像素比（1.25，不取整）', show.k === 1.25, show.k);
    check('主域把整数像素宽高 pw/ph 一起下发',
      /pw: box\.dw, ph: box\.dh/.test(CORESRC) && show.pw > 0 && show.ph > 0,
      { pw: show.pw, ph: show.ph });
    check('子域不再对 k 取整（保留小数，供无 pw/ph 时兜底）',
      /\+msg\.k/.test(SUBSRC) && !/Math\.round\(msg\.k/.test(SUBSRC));

    /* 按视口裁剪：100 条也只画落在视口里的行 */
    check('全服榜绘制按视口算行区间（不是 for 0..length）',
      /var j0 = Math\.floor\(\(state\.rankScroll \+ \(V0\.y - ry\) - L\.rowH \/ 2\) \/ step\) \+ 1;/.test(CORESRC) &&
      /var j1 = Math\.ceil\(\(state\.rankScroll \+ \(V0\.y \+ V0\.h - ry\) \+ L\.rowH \/ 2\) \/ step\) - 1;/.test(CORESRC));
    check('行区间兜底夹在 [0, 条数-1]', /if \(j1 > d\.top\.length - 1\) j1 = d\.top\.length - 1;/.test(CORESRC));
  }

  /* ================= 4. 版本 / 三端 / 文档 ================= */
  section('4. 版本与三端');
  {
    const V = require('./vercmp');
    check('config 版本 ≥ v0.130', V(CFG.version) >= V('v0.130'), CFG.version);
    const sem = (p) => require('./lib/pack.js').strip(fs.readFileSync(path.join(ROOT, p), 'utf8'));
    check('miniprogram / preview 的 core.js 与源码同语义',
      sem('miniprogram/js/core.js') === sem('js/core.js') &&
      sem('preview/js/core.js') === sem('js/core.js'));
    check('两包 config.js 同语义（topN 已同步）',
      sem('miniprogram/js/config.js') === sem('js/config.js') &&
      sem('preview/js/config.js') === sem('js/config.js'));
    const desc = JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/project.config.json'), 'utf8')).description;
    check('工程描述带当前版本号', desc.indexOf(CFG.version) >= 0, (desc.match(/v0\.\d+/) || [''])[0]);
    check('本版说明文档存在',
      fs.existsSync(path.join(ROOT, 'docs', 'v0.130-全国榜补齐-好友榜去重-清晰度.md')));
    check('README 有 v0.130 行', /v0\.130（/.test(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')));
  }

  console.log('\n==== v0.130 验收：' + ok + '/' + (ok + fail) + ' 通过，' + fail + ' 项未通过 ====');
  process.exit(fail ? 1 : 0);
})();
