/* v0.128 专项验收：好友榜「同一人只占一行」+ 本周榜连胜口径统一
 *
 * 用户 12/11 两条真机截图：
 *   ① 好友榜第 2、3 名都是「Leonis · 通关 8 关 · 21 星」，头像一模一样；
 *   ② 本周榜行里写「本周 1 关 · 连胜 7」，下面「我的名次」卡却写「连胜 1」。
 *
 * 对①：两条路径都能造出重复行 —— 关系链接口偶尔把同一个 openid 返回两次；
 *   好友数据里本来就带着自己，而 build() 又无条件追加一条 cfg.me。
 *   现在组装时按身份去重（openid 优先，退「昵称|头像」），自己的那条就地升级成
 *   me 行（数值取较大值），不再另起一行。
 *
 * 对②：云函数 TAB_SPEC[2] 的三键是 周星 / 周关 / 连胜（v / v2 / v3），
 *   而主域兜底那份把连胜塞进 v2、把周关塞进 v3，卡又读 v2 当连胜 ——
 *   于是「有云端数据」与「没云端数据」时同一张卡读出两个数。
 *   现在两处统一读 v3。
 *
 * 用法：node tools/verify_v128.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js', 'config.js'));
const CORESRC = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8');
const SUB = fs.readFileSync(path.join(ROOT, 'miniprogram', 'openDataContext', 'index.js'), 'utf8');

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [x]  ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}

/* ---------- 记录型 ctx / 假环境（与 v0.127 验收同一套） ---------- */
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

let CORE = null;
require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
CORE = require(path.join(ROOT, 'js', 'core.js'));

const store = {};
const ctl = { mode: 'ok', calls: [], lists: {} };
const fakeCloud = {
  enabled: () => true,
  init(cb) { setTimeout(() => cb(null, { openid: 'o1', nick: '我' }), 0); },
  load(cb) { setTimeout(() => cb(null, { sets: {} }), 0); },
  save(p, cb) { setTimeout(() => cb(null, { nick: '我' }), 0); },
  rank(tab, cb) {
    ctl.calls.push(tab);
    if (ctl.mode === 'fail') { setTimeout(() => cb({ msg: '网络异常' }), 10); return; }
    const data = ctl.lists[tab] || { list: [], me: null, weekKey: 'W1' };
    setTimeout(() => cb(null, JSON.parse(JSON.stringify(data))), 10);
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
/* 本地存档：bestStreak = 7（榜单口径的连胜），周账本里有 1 关 3 星 */
store[CFG.SAVE_KEY] = JSON.stringify({
  starOf: { 1: 3 }, unlockedMax: 2, streak: 1, bestStreak: 7,
  settings: { sfx: true, bgm: true }, coin: 100, energy: 10
});

/* ---------- 子域沙箱（可读回 rows） ---------- */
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
  /* 子域是顶层 var 脚本，vm 里这些 var 落在 context 全局上 → 能直接读 rows */
  return { ctx, sc, rec, rows: sandbox.rows || [] };
}
const KV = (o) => [{ key: 'tangram_v2', value: JSON.stringify(o) }];
const FRIENDS = [
  { openid: 'oA', nickname: '心平气和', avatarUrl: 'https://x/a.png', KVDataList: KV({ v: 2, stars: 208, cleared: 103, streak: 12 }) },
  { openid: 'oB', nickname: '有话直说', avatarUrl: 'https://x/b.png', KVDataList: KV({ v: 2, stars: 96, cleared: 55, streak: 4 }) },
  { openid: 'oC', nickname: '小满', avatarUrl: 'https://x/c.png', KVDataList: KV({ v: 2, stars: 41, cleared: 21, streak: 2 }) }
];
const ME = { nick: 'Leonis', avatar: 'https://x/me.png', cleared: 88, stars: 21, streak: 7 };

(async () => {
  console.log('v0.128 验收：好友榜去重 + 本周榜连胜口径\n');

  /* ================= 1. 好友榜：同一人只占一行 ================= */
  console.log('== 1. 好友榜同一人只占一行（子域 build 去重） ==');
  {
    const r0 = runSub(FRIENDS, ME, { card: 122 });
    const nick = s => r0.rows.filter(x => x.nick === s).length;
    check('基准：好友 3 条 + 我 1 条 = 4 行', r0.rows.length === 4, r0.rows.map(x => x.nick));
    check('基准：我只有一行且标了 me',
      nick('Leonis') === 1 && r0.rows.filter(x => x.me).length === 1,
      r0.rows.filter(x => x.me).length);
    check('基准：按星数降序（208 → 96 → 41 → 21）',
      r0.rows.map(x => x.stars).join(',') === '208,96,41,21', r0.rows.map(x => x.stars));

    /* ① 好友数据里带着自己（同一 openid） —— 截图里就是这种 */
    const withSelf = FRIENDS.concat([{
      openid: 'oSelf', nickname: 'Leonis', avatarUrl: 'https://x/me.png',
      KVDataList: KV({ v: 2, stars: 21, cleared: 88, streak: 7 })
    }]);
    const r1 = runSub(withSelf, ME, { card: 122 });
    check('好友列表里带着自己：仍然只有一行 Leonis',
      r1.rows.filter(x => x.nick === 'Leonis').length === 1,
      r1.rows.map(x => x.nick));
    check('好友列表里带着自己：总行数 4（不是 5，名次不空占一位）', r1.rows.length === 4, r1.rows.length);
    check('那条就是「我」（me=true，不给同一人发两张牌）',
      r1.rows.filter(x => x.me).length === 1 &&
      r1.rows.filter(x => x.me)[0].nick === 'Leonis');

    /* ② 同一个 openid 被关系链接口返回两次 */
    const twice = FRIENDS.concat([FRIENDS[0]]);
    const r2 = runSub(twice, ME, { card: 122 });
    check('同一 openid 返回两条：仍然只占一行',
      r2.rows.filter(x => x.nick === '心平气和').length === 1 && r2.rows.length === 4,
      r2.rows.map(x => x.nick));

    /* ③ openid 不同，但昵称/头像都与「我」相同（真机重复行就是这个样子） */
    const sameLook = FRIENDS.concat([{
      openid: 'oOther', nickname: 'Leonis', avatarUrl: 'https://x/me.png',
      KVDataList: KV({ v: 2, stars: 21, cleared: 88, streak: 7 })
    }]);
    const r3 = runSub(sameLook, ME, { card: 122 });
    check('openid 不同但昵称+头像相同：按头像认出同一个人，只留一行',
      r3.rows.filter(x => x.avatar === 'https://x/me.png').length === 1,
      r3.rows.map(x => x.nick));

    /* ④ 昵称被改过（好友那条还是旧昵称），靠头像认人 */
    const oldNick = FRIENDS.concat([{
      openid: 'oOld', nickname: 'Leonis(旧)', avatarUrl: 'https://x/me.png',
      KVDataList: KV({ v: 2, stars: 20, cleared: 88, streak: 7 })
    }]);
    const r4 = runSub(oldNick, ME, { card: 122 });
    const mineRow = r4.rows.filter(x => x.me)[0] || {};
    check('旧昵称也认得出来（头像相同），且显示主域带来的新昵称',
      r4.rows.filter(x => x.avatar === 'https://x/me.png').length === 1 &&
      mineRow.nick === 'Leonis', mineRow.nick);

    /* ⑤ 合并取较大值：好友那条 10 星、主域那条 21 星 → 取 21（别取小的） */
    const lowSelf = FRIENDS.concat([{
      openid: 'oLow', nickname: 'Leonis', avatarUrl: 'https://x/me.png',
      KVDataList: KV({ v: 2, stars: 10, cleared: 40, streak: 2 })
    }]);
    const r5 = runSub(lowSelf, ME, { card: 122 });
    check('合并取较大值（星 21 / 通关 88 / 连胜 7，不是旧记录那份小的）',
      mineRowOf(r5).stars === 21 && mineRowOf(r5).cleared === 88 && mineRowOf(r5).streak === 7,
      JSON.stringify(mineRowOf(r5)));

    /* ⑥ 我的名次仍按去重后的行数算：208 → 第 2 名 */
    check('去重后名次正确（我 21 星排第 4，前面 208/96/41）',
      r1.rows.findIndex(x => x.me) === 3, r1.rows.findIndex(x => x.me) + 1);

    /* 源码守卫：去重三件套在，cfg.me 走 add() 而不是 push */
    check('子域有身份键 / 头像索引 / 合并函数',
      /function idKey\(o\)/.test(SUB) && /avIndex/.test(SUB) && /function mergeInto\(row, v\)/.test(SUB));
    check('cfg.me 走 add(..., true) —— 不再无条件 out.push 一条',
      /add\(\{ openid: cfg\.me\.openid, nick: cfg\.me\.nick, avatar: cfg\.me\.avatar \|\| '' \},/.test(SUB) &&
      !/out\.push\(\{\s*\n\s*nick: cfg\.me\.nick/.test(SUB));
  }

  /* ================= 2. 本周榜连胜口径 ================= */
  console.log('\n== 2. 本周榜连胜：行与卡同一个字段 ==');
  {
    check('兜底三键与云函数 TAB_SPEC[2] 一致（v2 周关 / v3 连胜）',
      /v2: wk\.cleared, v3: st\.streak/.test(CORESRC));
    check('mine 兜底读 pv.v3（不再把周关塞进 v3）',
      /v3: \(mc && mc\.v3 !== undefined\) \? num\(mc\.v3\) : pv\.v3,/.test(CORESRC));
    check('「我的名次」卡的本周榜主值读 v3（不再把 v2 当连胜）',
      /var val = tab === 2 \? \('连胜 ' \+ \(d\.mine\.v3 \|\| 0\)\) :/.test(CORESRC));
    check('列表行副标题仍按 周关 → 连胜 念',
      /return '本周 ' \+ \(item\.v2 \|\| 0\) \+ ' 关 · 连胜 ' \+ \(item\.v3 \|\| 0\)/.test(CORESRC));

    const game = CORE(env);
    game.init();
    step(16);
    await sleep(20);
    const S = game.state, D = game._debug;
    const weekText = () => rec.texts.filter(t => /连胜|本周/.test(t));

    /* 云端：本周 3 星 / 周关 1 / 连胜 7（截图里的真实数据） */
    ctl.lists[2] = {
      list: [{ nick: 'Leonis', v: 3, v2: 1, v3: 7, me: true }],
      me: { nick: 'Leonis', v: 3, v2: 1, v3: 7, rank: 1 },
      weekKey: 'W1'
    };
    ctl.lists[0] = { list: [{ nick: 'Leonis', v: 21, v2: 8, me: true }],
      me: { nick: 'Leonis', v: 21, v2: 8, rank: 1 }, weekKey: 'W1' };
    D.openRank('home');
    step(16);
    await sleep(40);
    step(16);
    rec.texts.length = 0;
    D.fireBtn('rank_t2');
    await sleep(40);
    step(16);
    const texts2 = weekText();
    check('行里念「本周 1 关 · 连胜 7」', texts2.some(t => t === '本周 1 关 · 连胜 7'), texts2);
    check('卡上也是「连胜 7」（同一个数，不再出现连胜 1）',
      texts2.some(t => /^3 · 连胜 7$/.test(t)), texts2);
    check('画面上没有任何「连胜 1」', !rec.texts.some(t => t === '连胜 1' || /· 连胜 1$/.test(t)),
      rec.texts.filter(t => /连胜/.test(t)));

    /* 没有云端数据（列表空、me 为 null）→ 兜底用本地 bestStreak 7 */
    ctl.lists[2] = { list: [], me: null, weekKey: 'W1' };
    rec.texts.length = 0;
    delete stateCache(S, 2);
    D.fireBtn('rank_t2', true);
    await sleep(40);
    step(16);
    D.fireBtn('rank_t2');
    await sleep(40);
    step(16);
    const fallback = rec.texts.filter(t => /连胜/.test(t));
    check('无云端数据时兜底也念 bestStreak（连胜 7，不是当前连胜 1）',
      fallback.some(t => /连胜 7/.test(t)) && !fallback.some(t => /连胜 1$/.test(t)), fallback);
  }

  /* ================= 3. 版本与三端 ================= */
  console.log('\n== 3. 版本与三端 ==');
  {
    check('config 版本 ≥ v0.128', /^v0\.12[89]$/.test(CFG.version) || /^v0\.1[3-9]/.test(CFG.version), CFG.version);
    const sem = (p) => require('./lib/pack.js').strip(fs.readFileSync(path.join(ROOT, p), 'utf8'));
    check('miniprogram / preview 的 core.js 与源码同语义',
      sem('miniprogram/js/core.js') === sem('js/core.js') &&
      sem('preview/js/core.js') === sem('js/core.js'));
    check('两包 config.js 同语义',
      sem('miniprogram/js/config.js') === sem('js/config.js') &&
      sem('preview/js/config.js') === sem('js/config.js'));
    const desc = JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/project.config.json'), 'utf8')).description;
    /* 描述里的版本号每版都会累加，不能写死 —— 只要求「不早于 v0.128」 */
    check('工程描述不早于 v0.128', /v0\.12[89]|v0\.1[3-9]/.test(desc), (desc.match(/v0\.\d+/) || [''])[0]);
    check('本版说明文档存在',
      fs.existsSync(path.join(ROOT, 'docs', 'v0.128-好友榜去重-本周榜连胜口径.md')));
    check('README 有 v0.128 行', /v0\.128（/.test(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')));
  }

  console.log('\n==== v0.128 验收：' + ok + '/' + (ok + fail) + ' 通过，' + fail + ' 项未通过 ====');
  process.exit(fail ? 1 : 0);
})();

function mineRowOf(r) { return r.rows.filter(x => x.me)[0] || {}; }
function stateCache(S, tab) {
  /* 缓存键里带周键，这里把本周榜那几桶都清掉，确保走「无云端数据」的兜底 */
  const c = S.rankCache || {};
  for (const k in c) if (String(k).indexOf(String(tab)) === 0) delete c[k];
  S.rankList = null; S.rankListTab = -1;
  if (S.rankMeta) S.rankMeta.weekStars = 0;
}
