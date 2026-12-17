/* v0.137 专项验收：本周榜按周分桶 · 跨周缓存失效 · 榜单刷新自动重试
 *
 * 用户 12/16：「本周榜还有问题，新的一周了，之前的数据还在榜上没有清零；
 * 还有很多时候点进去看榜，更新数据都存在失败的情况。」
 *
 * 根因一（旧分不清）：云函数 rankOf 只筛 weekStars > 0，而 weekStars 只有玩家
 *   自己 sync / 点开本周榜时才 rollWeek 归零。没上线的人上一周的分数留在库里，
 *   新一周仍然会被查出来 —— 用「懒清零」实现「每周清零」本来就不成立。
 *   客户端磁盘缓存又从同一份旧缓存里恢复 rankMeta.weekKey，两边都写着上周，
 *   rankCacheOf 的跨周判断永远不触发。
 * 根因二（更新失败）：榜单是只读请求，云函数冷启动排队 / 弱网抖动 / 并发限流
 *   都让一次 callFunction 失败；旧版一次失败就弹「更新失败，显示上次数据」。
 *
 * 修法：
 *   · 云函数：本周榜的列表与三条 count 全部带 weekKey = 当前 ISO 周；顺手复用 g0 当上榜人数。
 *   · 客户端：缓存周键必须等于本机当前周（weekKeyCN()），跨周直接作废，不闪旧榜。
 *   · cloud.js：rank 只读请求失败自动重试一次；core.js：沉默超时也重发一次。
 *
 * 用法：node tools/verify_v137.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const ge = require('./vercmp');
const CFG = require(path.join(ROOT, 'js', 'config.js'));
const CORE_SRC = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8').replace(/\r\n/g, '\n');
const CLOUD_SRC = fs.readFileSync(path.join(ROOT, 'miniprogram/js/cloud.js'), 'utf8').replace(/\r\n/g, '\n');
const FN_SRC = fs.readFileSync(path.join(ROOT, 'miniprogram/cloudfunctions/player/index.js'), 'utf8').replace(/\r\n/g, '\n');

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [XX] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}
function section(t) { console.log('\n== ' + t + ' =='); }
function weekKeyOf(ts) {
  const TZ = 8 * 3600e3, d = new Date(ts + TZ), day = d.getUTCDay() || 7;
  const thu = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 4 - day));
  const y0 = Date.UTC(thu.getUTCFullYear(), 0, 1);
  return thu.getUTCFullYear() + '-W' + String(Math.ceil(((thu - y0) / 86400000 + 1) / 7)).padStart(2, '0');
}
const CUR = weekKeyOf(Date.now());
const PREV = weekKeyOf(Date.now() - 8 * 86400e3);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('v0.137 验收：本周榜按周分桶 / 跨周缓存 / 刷新重试\n');

/* ================= 1. 配置与实现 ================= */
section('1. 版本、三端同步与实现特征');
{
  check('config.version ≥ v0.137', ge(CFG.version) >= ge('v0.137'), CFG.version);
  check('本周榜列表查询带 weekKey', /weekWhere/.test(FN_SRC) &&
    /Object\.assign\(\{\}, weekWhere, \{ \[field\]: _\.gt\(0\) \}\)/.test(FN_SRC));
  check('三条名次 count 也带 weekKey',
    /where\(Object\.assign\(\{\}, weekWhere, \{ \[field\]: _\.gt\(mv\) \}\)\)\.count\(\)/.test(FN_SRC) &&
    /where\(Object\.assign\(\{\}, weekWhere, \{ \[field\]: _\.eq\(mv\), \[f2\]: _\.gt\(m2\) \}\)\)\.count\(\)/.test(FN_SRC));
  check('没上榜时的上榜人数 count 也带 weekKey',
    /where\(Object\.assign\(\{\}, weekWhere, \{ \[field\]: _\.gt\(0\) \}\)\)\.count\(\)/.test(FN_SRC));
  check('全服榜不带周条件（weekWhere 只给 tab 2）',
    /const weekWhere = tab === 2 \?/.test(FN_SRC));
  check('rank 调用把当前周传进 rankOf', /rankOf\(OPENID, tab, p, false, wk\)/.test(FN_SRC));
  check('客户端周缓存用本机周键判旧', /d\.weekKey !== weekKeyCN\(\)/.test(CORE_SRC));
  check('快照加载时直接丢弃上周缓存', /k === '2' && \(!d\.weekKey \|\| d\.weekKey !== nowWeek\)\)/.test(CORE_SRC));
  check('cloud.js 的 rank 走一次重试', /\}, 1\);/.test(CLOUD_SRC) && /var tries = \(retry \| 0\) \+ 1/.test(CLOUD_SRC));
  check('core.js 沉默超时会重发一次（attempt < 2）', /attempt < 2 && seq === state\.rankSeq/.test(CORE_SRC));
  const strip = require('./lib/pack.js').strip;
  const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
  check('config.js 三端一致', strip(rd('js/config.js')) === strip(rd('miniprogram/js/config.js')) &&
    strip(rd('js/config.js')) === strip(rd('preview/js/config.js')));
  check('core.js 三端一致', strip(CORE_SRC) === strip(rd('miniprogram/js/core.js')) &&
    strip(CORE_SRC) === strip(rd('preview/js/core.js')));
  /* preview 的 cloud.js 本来就是「浏览器没有 wx.cloud」的占位实现，故意不同源 */
  check('预览端云占位未被误改', /enabled: function \(\) \{ return false; \}/.test(rd('preview/js/cloud.js')));
  const desc = JSON.parse(rd('miniprogram/project.config.json')).description;
  check('工程描述带当前版本', desc.indexOf(CFG.version) >= 0, desc.slice(0, 18));
}

async function main() {
/* ================= 2. 云函数端到端 ================= */
section('2. 真跑云函数：上周分数不再占榜、不再算名次');
async function cloudCases() {
  const { create, loadFn } = require('./lib/wxcloud-mock.js');
  const fnPath = path.join(ROOT, 'miniprogram/cloudfunctions/player/index.js');
  const player = (id, nick, stars, weekStars, weekKey, updatedAt) => ({
    _id: id, openid: id, nick, avatar: '', src: 'auto', auth: false,
    stars, cleared: Math.ceil(stars / 3), streak: 1,
    weekStars, weekCleared: Math.ceil(weekStars / 3), weekKey, weekUids: [], updatedAt
  });

  /* 2a. 上周没上线的人还留在库里 */
  {
    const { sdk, store } = create({ players: [
      player('last', '上周冠军', 90, 30, PREV, 1),
      player('cur', '本周玩家', 6, 9, CUR, 2),
      player('me', '我', 3, 3, CUR, 3)
    ] });
    sdk.__setOpenid('me');
    const fn = loadFn(fnPath, sdk);
    const r = await fn.main({ action: 'rank', tab: 2 }, {});
    check('本周榜只回本周的人', r.ok === true && r.list.length === 2, r.list && r.list.map(x => x.nick));
    check('上周冠军的 30 星不再出现在榜上', !r.list.some(x => x.nick === '上周冠军'));
    check('我的名次按本周的人算（2/2，不是 3/3）', r.me.rank === 2 && r.totalPlayers === 2, [r.me.rank, r.totalPlayers]);
    check('回包周键是当前周', r.weekKey === CUR, r.weekKey);
    check('上周文档本身没被误改（没有逐人清库）',
      store.players.get('last').weekStars === 30 && store.players.get('last').weekKey === PREV);
    const r0 = await fn.main({ action: 'rank', tab: 0 }, {});
    check('全服榜不受周过滤影响（上周玩家仍在）',
      r0.list.some(x => x.nick === '上周冠军'), r0.list.map(x => x.nick));
  }

  /* 2b. 自己上周的分数：点开本周榜当场归零，但仍可正常上榜 */
  {
    const { sdk, store } = create({ players: [
      player('me', '我', 6, 30, PREV, 1),
      player('cur', '本周玩家', 3, 6, CUR, 2)
    ] });
    sdk.__setOpenid('me');
    const fn = loadFn(fnPath, sdk);
    const r = await fn.main({ action: 'rank', tab: 2 }, {});
    check('我上周的 30 星已归零', r.me.v === 0 && store.players.get('me').weekStars === 0, [r.me.v, store.players.get('me').weekStars]);
    check('我的周键已滚到本周', store.players.get('me').weekKey === CUR);
    check('没分的人排在上榜者之后', r.me.rank === 2, r.me && r.me.rank);

    const s = await fn.main({
      action: 'sync', sets: {}, stats: { stars: 6, cleared: 2, streak: 1, weekStars: 3, weekCleared: 1 },
      profile: { nick: '我' }
    }, {});
    check('本周新成绩照常入账', s.week.weekStars === 3 && s.week.weekKey === CUR, s.week);
    const r2 = await fn.main({ action: 'rank', tab: 2 }, {});
    check('本周我重新上榜', r2.list.some(x => x.me && x.v === 3), r2.list.map(x => [x.nick, x.v]));
  }
}
await cloudCases();

/* ================= 3. core 沙箱：跨周磁盘缓存 ================== */
section('3. 真跑客户端：上周缓存不闪、新数据正常替换');
{
  require(path.join(ROOT, 'js/levels.js'));
  require(path.join(ROOT, 'js/geom.js'));
  require(path.join(ROOT, 'js/judge.js'));
  const CORE = require(path.join(ROOT, 'js/core.js'));
  const RANK_CACHE_STORE = CFG.RANK.cacheKey;

  function makeCtx() {
    const rec = { text: [] };
    const g = { addColorStop() {} };
    const base = {
      canvas: { width: 750, height: 1624, style: {} }, font: '', fillStyle: '', textAlign: 'left', textBaseline: 'middle',
      measureText(s) { return { width: String(s).length * 15 }; },
      createLinearGradient: () => g, createRadialGradient: () => g, createPattern: () => null,
      fillText(s) { rec.text.push(String(s)); }, drawImage() {}, fill() {}, stroke() {},
      arc() {}, moveTo() {}, lineTo() {}, fillRect() {}, strokeRect() {}, setLineDash() {},
      save() {}, restore() {}, beginPath() {}, closePath() {}, arcTo() {}, bezierCurveTo() {},
      quadraticCurveTo() {}, translate() {}, rotate() {}, scale() {}, setTransform() {}, clearRect() {}, ellipse() {}
    };
    return { ctx: new Proxy(base, { get(t, k) { return k in t ? t[k] : () => {}; }, set(t, k, v) { t[k] = v; return true; } }), rec };
  }
  let pending = null;
  global.requestAnimationFrame = (cb) => { pending = cb; return 1; };
  let clock = 0;
  const step = (ms) => { clock += ms; const cb = pending; pending = null; if (cb) cb(clock); };

  function makeEnv(store, rankHook) {
    const calls = [];
    const cp = makeCtx();
    const env = {
      ctx: cp.ctx, tutorial: false,
      size: () => ({ w: 375, h: 812 }), dpr: () => 2, safeInsets: () => ({ top: 20, bottom: 0 }),
      bindInput() {},
      storage: { get: k => (k in store ? store[k] : null), set: (k, v) => { store[k] = v; } },
      audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
      vibrate() {}, images: {}, share() {}, onHide() {}, onShow() {},
      privacy: { ensure(cb) { cb(); } },
      cloud: {
        enabled: () => true,
        init(cb) { setTimeout(() => cb(null, { openid: 'me' }), 0); },
        load(cb) { setTimeout(() => cb(null, { sets: {} }), 0); },
        save(p, cb) { setTimeout(() => cb(null, {}), 0); },
        rank(tab, cb) { calls.push({ tab, cb }); if (rankHook) rankHook(calls, tab, cb); },
        reset(cb) { if (cb) cb(null); }
      },
      friend: { available: () => false }
    };
    return { env, rec: cp.rec, calls };
  }
  function seed(store) {
    store[CFG.SAVE_KEY] = JSON.stringify({
      starOf: { 1: 3 }, unlockedMax: 2, streak: 0,
      settings: { sfx: false, bgm: false }, coin: 100, energy: 10, updatedAt: 1
    });
  }

  /* 3a. 磁盘里是上周的榜 */
  {
    const store = {}; seed(store);
    store[RANK_CACHE_STORE] = JSON.stringify({
      '2': { list: [{ nick: '上周残留', v: 30, v2: 10 }], me: null, weekKey: PREV, nextResetAt: 0 }
    });
    const p = makeEnv(store), game = CORE(p.env);
    game.init(); step(16); await sleep(30); step(16);
    const S = game.state, D = game._debug;
    check('冷启动不把上周缓存读进内存', !S.rankCache['2'], S.rankCache['2'] && S.rankCache['2'].list);
    check('也不拿上周周键初始化 rankMeta', S.rankMeta.weekKey !== PREV, S.rankMeta.weekKey);
    D.openRank('home'); D.fireBtn('rank_t2'); step(16);
    check('点开本周榜不先闪上周旧分', !S.rankList, S.rankList && S.rankList.list.map(x => x.nick));
    p.rec.text.length = 0; D.render();
    check('画面上也没有「上周残留」', !p.rec.text.some(t => /上周残留/.test(t)));
    p.calls[p.calls.length - 1].cb(null, {
      list: [{ nick: '本周新数据', v: 7, v2: 2 }], me: { nick: '我', v: 7, v2: 2, rank: 1 },
      weekKey: CUR, nextResetAt: Date.now() + 86400e3
    });
    step(16);
    check('新一周数据正常替换', S.rankList.list[0].nick === '本周新数据');
    const disk = JSON.parse(store[RANK_CACHE_STORE] || '{}');
    check('落盘的也是本周缓存', disk['2'] && disk['2'].weekKey === CUR, disk['2'] && disk['2'].weekKey);
  }

  /* 3b. 同一周的缓存照旧先摆，失败保留 */
  {
    const store = {}; seed(store);
    store[RANK_CACHE_STORE] = JSON.stringify({
      '2': { list: [{ nick: '本周缓存', v: 5, v2: 1 }], me: null, weekKey: CUR, nextResetAt: 0 }
    });
    const p = makeEnv(store);
    const game = CORE(p.env); game.init(); step(16); await sleep(30); step(16);
    const S = game.state, D = game._debug;
    D.openRank('home'); D.fireBtn('rank_t2'); step(16);
    check('同周缓存仍然先摆出来', !!S.rankList && S.rankList.list[0].nick === '本周缓存',
      S.rankList && S.rankList.list.map(x => x.nick));
    p.calls[p.calls.length - 1].cb(null, {
      list: [{ nick: '刷新后的新数据', v: 8, v2: 3 }], me: null, weekKey: CUR
    });
    step(16);
    check('云函数回来后原地换新', S.rankList.list[0].nick === '刷新后的新数据', S.rankList.list[0].nick);
  }

  /* 3c. 沉默超时：自动重发一次，两次都沉默才失败 */
  {
    const store = {}; seed(store);
    const p = makeEnv(store);   // rank 回调故意不发
    const savedTO = CFG.RANK.fetchTimeout;
    CFG.RANK.fetchTimeout = 60;
    const game = CORE(p.env); game.init(); step(16); await sleep(30); step(16);
    const S = game.state, D = game._debug;
    D.openRank('home'); step(16);
    await sleep(60 + 60 + 50); step(16);
    check('沉默超时自动重发一次（共两次请求）', p.calls.length === 2, p.calls.map(x => x.tab));
    check('两次都超时才收 loading', S.rankLoading === false);
    check('无缓存时给失败文案（不是死转圈）', !!S.rankErr, S.rankErr);
    CFG.RANK.fetchTimeout = savedTO;
  }
}

/* ================= 4. cloud.js 只读重试 ================= */
section('4. 真跑 cloud.js：云函数失败一次后自动重试');
{
  const cloudPath = path.join(ROOT, 'miniprogram/js/cloud.js');
  delete require.cache[require.resolve(cloudPath)];
  let n = 0;
  global.wx = { cloud: { callFunction(o) {
    n++;
    if (n === 1) o.fail({ errCode: -501001, errMsg: 'callFunction:fail timeout' });
    else o.success({ result: { ok: true, list: [{ nick: '好数据' }], weekKey: CUR } });
  } } };
  const { createCloud } = require(cloudPath);
  const C = createCloud();
  const out = await new Promise((resolve) => C.rank(2, (err, res) => resolve({ err, res })));
  check('第一次失败、第二次成功 → 对外只给成功', !out.err && out.res.list[0].nick === '好数据', out);
  check('确实发了两次 callFunction', n === 2, n);
  delete global.wx;

  /* 两次都失败时仍然给错误（不吞错） */
  delete require.cache[require.resolve(cloudPath)];
  let m = 0;
  global.wx = { cloud: { callFunction(o) { m++; o.fail({ errCode: -1, errMsg: 'network down' }); } } };
  const C2 = require(cloudPath).createCloud();
  const out2 = await new Promise((resolve) => C2.rank(2, (err) => resolve(err)));
  check('两次都失败仍报错误（不假装成功）', !!out2 && /network down/.test(out2.msg), out2 && out2.msg);
  check('失败也只重试一次，不会无限打云函数', m === 2, m);
  delete global.wx;
}

const syncOut = require('child_process').execFileSync(process.execPath, [path.join(ROOT, 'tools/sync.js'), '--check'], { cwd: ROOT, encoding: 'utf8' });
check('sync --check 通过', syncOut.indexOf('不一致') < 0, syncOut.trim().split('\n').slice(-1)[0]);

console.log('\n==== v0.137 验收：' + ok + '/' + (ok + fail) + ' 通过，' + fail + ' 项未通过 ====');
process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
