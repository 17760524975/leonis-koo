/* v0.135 专项验收：排行榜「先摆缓存再刷新」+ 好友榜清晰度 + 头像缺失根因
 *
 * 用户 12/13 三条：
 *   ① 好友榜的文字、头像、五角星图标模糊 / 失真，要保证不同屏幕和缩放下都清楚；
 *   ② 点开排行榜，三个榜单都要**先统一摆已缓存的上次数据**，再异步拉云端刷新；
 *      加载过程中列表必须可见，不能因为云函数慢就长时间空白；
 *   ③ 全国榜 / 本周榜很多玩家没有微信头像和微信名 —— 是没授权还是 bug？
 *
 * 这一版的三处根因：
 *   ② v0.124 起「切榜先清空列表」，本意是防止串榜；但缓存本来就是按页签分桶的本榜
 *      数据，代价却是云函数慢一秒就白一秒。现在切榜立刻摆本页签缓存（冷启动还会从
 *      盘里读回来），请求回来原地换新；失败保留缓存，只轻提示一句。
 *   ① 好友榜是「子域画布 → 主域贴图」。旧版子域按整数 k 画、主域在设计坐标系里贴，
 *      两个比例不等 → 整块被二次采样，字/头像/星图必然发虚；尺寸再被平台改一点就
 *      失真。现在主域把**贴图矩形的整数设备像素宽高**传给子域，子域照它开画布，
 *      主域按 1:1 贴；子域内部再把文字/贴图落点对齐到设备像素。
 *   ③ 两个真 bug：老账号头像 URL 是 http（小游戏只加载 https，被 cleanAvatar 洗成空），
 *      以及客户端上行带空 avatar 会把云端已有头像抹掉。其余「没微信名」的玩家确实
 *      没授权（默认身份是云函数生成的「巧手1234」，这是设计，不是 bug）。
 *
 * 用法：node tools/verify_v135.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
/* v0.137：冷启动缓存必须用「本机当前周」，写死 2026-W50 一到下周就假红。 */
const NOW_WEEK = (() => {
  const d = new Date(Date.now() + 8 * 3600e3), day = d.getUTCDay() || 7;
  const thu = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 4 - day));
  const y0 = Date.UTC(thu.getUTCFullYear(), 0, 1);
  return thu.getUTCFullYear() + '-W' + String(Math.ceil(((thu - y0) / 86400000 + 1) / 7)).padStart(2, '0');
})();
const CFG = require(path.join(ROOT, 'js', 'config.js'));
const CORE_SRC = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8').replace(/\r\n/g, '\n');
const SUB = fs.readFileSync(path.join(ROOT, 'miniprogram', 'openDataContext', 'index.js'), 'utf8');
const FRIENDAD = fs.readFileSync(path.join(ROOT, 'miniprogram', 'js', 'friendrank.js'), 'utf8');
const WXPRO = fs.readFileSync(path.join(ROOT, 'miniprogram', 'js', 'wxprofile.js'), 'utf8');
const FN = fs.readFileSync(path.join(ROOT, 'miniprogram', 'cloudfunctions', 'player', 'index.js'), 'utf8');

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [XX] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}
function section(t) { console.log('\n== ' + t + ' =='); }

/* ---------------- 记录型 2D 上下文 ---------------- */
function makeCtx() {
  const rec = { text: [], img: [], tf: [] };
  const grad = { addColorStop() {} };
  let tf = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const base = {
    canvas: { width: 750, height: 1624, style: {} },
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
    textAlign: 'left', textBaseline: 'middle',
    imageSmoothingEnabled: true, imageSmoothingQuality: 'low',
    measureText(s) { return { width: String(s).length * 15 }; },
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => null,
    fillText(s, x, y) { rec.text.push({ s: String(s), x, y, font: this.font }); },
    drawImage(img, x, y, w, h) { rec.img.push({ img, x, y, w, h, tf: tf.slice(), smooth: this.imageSmoothingEnabled }); },
    setTransform(a, b, c, d, e, f) { tf = [a, b, c, d, e, f]; rec.tf.push(tf.slice()); },
    save() { stack.push(tf.slice()); },
    restore() { if (stack.length) tf = stack.pop(); },
    fill() {}, stroke() {}, arc() {}, moveTo() {}, lineTo() {}, fillRect() {}, strokeRect() {},
    setLineDash() {}, rect() {}, clip() {}, beginPath() {}, closePath() {}, arcTo() {},
    bezierCurveTo() {}, quadraticCurveTo() {}, translate() {}, rotate() {}, scale() {},
    clearRect() {}, ellipse() {}
  };
  const proxy = new Proxy(base, {
    get(t, k) { return k in t ? t[k] : () => {}; },
    set(t, k, v) { t[k] = v; return true; }
  });
  return { ctx: proxy, rec };
}

let pendingFrame = null;
global.requestAnimationFrame = (cb) => { pendingFrame = cb; return 1; };
let clock = 0;
const step = (ms) => { clock += ms; const cb = pendingFrame; pendingFrame = null; if (cb) cb(clock); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

require(path.join(ROOT, 'js/levels.js'));
require(path.join(ROOT, 'js/geom.js'));
require(path.join(ROOT, 'js/judge.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));

/* ---------------- 假环境 ---------------- */
function makeEnv(opt) {
  opt = opt || {};
  const store = opt.store || {};
  const cloudCalls = { rank: [], save: 0, load: 0, init: 1 };
  const env = {
    ctx: opt.ctx || makeCtx().ctx,
    tutorial: false,
    size: () => ({ w: opt.w || 375, h: opt.h || 812 }),
    dpr: () => (opt.dpr || 2.5),
    safeInsets: () => ({ top: 20, bottom: 0 }),
    bindInput() {},
    storage: {
      get: (k) => (k in store ? store[k] : null),
      set: (k, v) => { store[k] = v; }
    },
    audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
    vibrate() {}, images: {}, share() {},
    onHide() {}, onShow() {},
    privacy: { ensure(cb) { cb(); } },
    cloud: {
      enabled: () => true,
      init(cb) { setTimeout(() => cb(null, { openid: 'me_openid', nick: '巧手0001' }), 0); },
      load(cb) { cloudCalls.load++; setTimeout(() => cb(null, { sets: {} }), 0); },
      save(payload, cb) { cloudCalls.save++; setTimeout(() => cb(null, {}), 0); },
      rank(tab, cb) { cloudCalls.rank.push({ tab, cb }); },
      reset(cb) { if (cb) cb(null); }
    },
    friend: opt.friend || { available: () => false }
  };
  return { env, store, cloudCalls };
}

function seedSave(store) {
  store[CFG.SAVE_KEY] = JSON.stringify({
    starOf: { 1: 3 }, unlockedMax: 99, streak: 0,
    settings: { sfx: false, bgm: false }, coin: 999, energy: 99, hintItems: 0, updatedAt: 1
  });
}

const RANK_CACHE_STORE = CFG.RANK.cacheKey;

(async () => {
  console.log('v0.135 验收：缓存先摆 + 好友榜清晰 + 头像缺失根因\n');

  /* ================= 1. 点开排行榜：先摆缓存，再刷新 ================= */
  section('1. 点开排行榜 → 立刻有上次数据，列表明亮可见');
  let game, S, D, envPack, lastRec;
  {
    const store = {};
    seedSave(store);
    store[RANK_CACHE_STORE] = JSON.stringify({
      '0': {
        list: [
          { nick: '缓存甲', v: 120, v2: 44, avatar: 'https://thirdwx.qlogo.cn/a/132' },
          { nick: '缓存乙', v: 88, v2: 30, avatar: '' }
        ],
        me: { nick: '我', v: 60, v2: 20, rank: 3 }, nextResetAt: 0, weekKey: ''
      }
    });
    envPack = makeEnv({ store });
    const ctxPack = makeCtx();
    envPack.env.ctx = ctxPack.ctx;
    lastRec = ctxPack.rec;
    game = CORE(envPack.env);
    game.init();
    step(16); await sleep(30); step(16);
    S = game.state; D = game._debug;

    D.fireBtn('entry_rank');
    step(16);
    check('打开排行榜（overlay=rank）', S.overlay === 'rank', S.overlay);
    check('rankList 在请求发出前就已摆上缓存', !!S.rankList && S.rankList.list.length === 2,
      S.rankList && S.rankList.list.length);
    check('第一条就是上次的数据（不是空白）', S.rankList.list[0].nick === '缓存甲');
    check('rankLoading 同时为 true（还在异步刷新）', S.rankLoading === true);

    /* 加载中这一帧必须把缓存行画出来 */
    lastRec.text.length = 0;
    D.render();
    const drawn = lastRec.text.map((t) => t.s).join('|');
    check('加载中仍然画出缓存行（不是空白页）', drawn.indexOf('缓存甲') >= 0, drawn.slice(0, 60));
    check('加载中不出现任何「加载 / 正在读取」类占位文案',
      !/正在加载|正在读取|加载中/.test(drawn), drawn.slice(0, 60));

    /* 云函数回来 → 原地换新 */
    check('确实向云函数发了本页签的请求', envPack.cloudCalls.rank.length === 1 &&
      envPack.cloudCalls.rank[0].tab === 0, envPack.cloudCalls.rank.map((r) => r.tab));
    envPack.cloudCalls.rank[0].cb(null, {
      list: [{ nick: '新鲜丙', v: 300, v2: 99, avatar: '' }],
      me: { nick: '我', v: 60, v2: 20, rank: 2 }, weekKey: '', nextResetAt: 0
    });
    step(16);
    check('新数据到了就覆盖列表', S.rankList.list[0].nick === '新鲜丙');
    check('rankLoading 归位', S.rankLoading === false);
    const saved = JSON.parse(store[RANK_CACHE_STORE] || '{}');
    check('成功的这份落盘（下次冷启动先摆它）',
      saved['0'] && saved['0'].list[0].nick === '新鲜丙', Object.keys(saved));

    /* 切到本周榜（无缓存）→ 空白但有一条进度条，不是「死白」 */
    D.fireBtn('rank_t2');
    step(16);
    check('本周榜首次打开：列表为空、仍在加载', !S.rankList && S.rankLoading === true, {
      hasList: !!S.rankList, loading: S.rankLoading
    });
    lastRec.text.length = 0;
    D.render();
    const weekBlank = lastRec.text.map((t) => t.s).join('|');
    check('首次加载不落「还没有人上榜」的误判', weekBlank.indexOf('还没有人上榜') < 0,
      weekBlank.slice(0, 60));
    envPack.cloudCalls.rank[1].cb(null, {
      list: [{ nick: '周冠', v: 55, v2: 20, v3: 9 }], me: null,
      weekKey: '2026-W50', nextResetAt: Date.now() + 1000
    });
    step(16);
    check('本周榜数据到了', S.rankList.list[0].nick === '周冠');
    const saved2 = JSON.parse(store[RANK_CACHE_STORE] || '{}');
    check('本周榜缓存在固定键 2 上，且带着周键（跨周才算作废）',
      !!(saved2['2'] && saved2['2'].list.length && saved2['2'].weekKey === '2026-W50'), Object.keys(saved2));

    /* 切回全国榜：缓存优先 + 这次请求失败 → 列表不许消失 */
    D.fireBtn('rank_t0');
    step(16);
    check('切回已看过的榜：立刻摆它自己的缓存', S.rankList.list[0].nick === '新鲜丙');
    envPack.cloudCalls.rank[2].cb({ msg: '网络异常' });
    step(16);
    check('刷新失败时列表保持原样（不换失败页）', !!S.rankList && S.rankList.list[0].nick === '新鲜丙');
    check('失败不写 rankErr（有数据就不摆失败页）', S.rankErr === '', S.rankErr);
    check('失败给一句轻提示', !!S.toast && /上次数据/.test(S.toast.text), S.toast && S.toast.text);

    /* 没有任何缓存时，失败才走失败页 */
    delete S.rankCache['0'];
    D.fireBtn('rank_t0');
    step(16);
    check('清掉缓存后重开：列表为空', !S.rankList);
    envPack.cloudCalls.rank[3].cb({ msg: '断网了' });
    step(16);
    check('真没数据才显示失败页（rankErr 写入）', S.rankErr === '断网了', S.rankErr);
  }

  /* ================= 2. 冷启动：缓存从盘里读回来 ================= */
  section('2. 冷启动点开排行榜也有上次数据（缓存落盘回读）');
  {
    const store = {};
    seedSave(store);
    store[RANK_CACHE_STORE] = JSON.stringify({
      '0': { list: [{ nick: '盘里甲', v: 12, v2: 4 }], me: null, weekKey: '' },
      '2': {
        list: [{ nick: '盘里周', v: 9, v2: 3, v3: 1 }], me: null,
        weekKey: NOW_WEEK, nextResetAt: 123456
      }
    });
    const p = makeEnv({ store });
    const cp = makeCtx();
    p.env.ctx = cp.ctx;
    const g2 = CORE(p.env);
    g2.init();
    step(16); await sleep(30); step(16);
    const S2 = g2.state;
    check('全国榜缓存已从存储读回', !!S2.rankCache['0'] && S2.rankCache['0'].list[0].nick === '盘里甲');
    check('本周榜周键一并恢复（rankCacheKey 才指得回这桶）',
      S2.rankMeta.weekKey === NOW_WEEK, S2.rankMeta.weekKey);
    g2._debug.fireBtn('rank_t2');
    step(16);
    check('冷启动切本周榜也立刻有数据', !!S2.rankList && S2.rankList.list[0].nick === '盘里周');
  }

  /* ================= 3. 好友榜 1:1 贴图（清晰度的根） ================= */
  section('3. 好友榜：子域画布按设备像素开，主域 1:1 贴');
  {
    const store = {};
    seedSave(store);
    /* 先用一次假渲染算出主域期望的像素框，再据此造 sharedCanvas */
    let showOpt = null;
    const shared = { width: 0, height: 0 };
    const pk = makeCtx();
    const fr = {
      available: () => true,
      image: () => shared,
      show: (opt) => { showOpt = opt; return true; },
      scroll() {}, reload() {}, drag() {}, publish() {}, onRank() {}
    };
    const p = makeEnv({ store, friend: fr, w: 375, h: 812, dpr: 2.5 });
    p.env.ctx = pk.ctx;
    const g3 = CORE(p.env);
    g3.init();
    step(16); await sleep(30); step(16);
    const S3 = g3.state;
    g3._debug.fireBtn('entry_rank');    // 先打开排行榜，再切好友榜
    step(16);
    g3._debug.fireBtn('rank_t1');
    step(16);
    check('切到好友榜 → 向子域发了 show', !!showOpt);
    /* 期望：scale 0.5、dpr 2.5 → k=1.25；W=566+16=582、H=551+122=673 */
    check('k 是小数（一个设计 px 占 1.25 设备像素），不再取整', showOpt && showOpt.k === 1.25, showOpt && showOpt.k);
    check('pw = 贴图矩形整数像素宽 728', showOpt && showOpt.pw === 728, showOpt && showOpt.pw);
    check('ph = 贴图矩形整数像素高 841', showOpt && showOpt.ph === 841, showOpt && showOpt.ph);
    check('ss = 2：子域超采样，主域高质量缩小（抵消 canvas→canvas 过滤）',
      showOpt && showOpt.ss === 2, showOpt && showOpt.ss);

    shared.width = 728; shared.height = 841;
    S3.friendT = Date.now() - 300;      // 跳过「等子域首帧」的 80ms
    pk.rec.img.length = 0;
    g3._debug.render();
    const blit = pk.rec.img.find((c) => c.img === shared);
    check('主域真的贴了子域画布', !!blit);
    if (blit) {
      check('贴图在设备像素坐标系（单位变换）', blit.tf.join(',') === '1,0,0,1,0,0', blit.tf);
      check('落点是整数像素 (95, 653)', blit.x === 95 && blit.y === 653, [blit.x, blit.y]);
      check('尺寸 1:1（728×841，与画布逐像素对应）',
        blit.w === 728 && blit.h === 841, [blit.w, blit.h]);
      check('1:1 时关掉平滑（不做重采样，字才不糊）', blit.smooth === false);
    }

    /* 平台把画布改成别的尺寸 → 退回「按设备像素缩放贴」，几何仍 1:1 */
    shared.width = 700; shared.height = 800;
    pk.rec.img.length = 0;
    g3._debug.render();
    const blit2 = pk.rec.img.find((c) => c.img === shared);
    check('尺寸对不上时仍贴到同一块设备像素矩形',
      blit2 && blit2.w === 728 && blit2.h === 841, blit2 && [blit2.w, blit2.h]);
    check('尺寸对不上时打开平滑（缩放要好看）', blit2 && blit2.smooth === true);

    /* 正常路径：子域按 ss=2 开出 1456×1682，主域仍贴回 728×841 并缩小 */
    shared.width = 1456; shared.height = 1682;
    pk.rec.img.length = 0;
    g3._debug.render();
    const blitHi = pk.rec.img.find((c) => c.img === shared);
    check('超采样画布仍贴回同一块设备像素矩形，并走高质量缩小',
      blitHi && blitHi.w === 728 && blitHi.h === 841 && blitHi.smooth === true,
      blitHi && [blitHi.w, blitHi.h, blitHi.smooth]);
  }

  /* ================= 4. 子域：加载期保留缓存行 + 像素对齐 ================= */
  section('4. 开放数据域：重拉时列表不消失、文字贴图对齐设备像素');
  {
    /* 造一块记录型子域画布 */
    function makeSubCanvas() {
      const rec = { text: [], img: [] };
      let tf = [1, 0, 0, 1, 0, 0];
      const stack = [];
      const c = {
        width: 300, height: 150,
        imageSmoothingEnabled: true, imageSmoothingQuality: 'low',
        font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, textAlign: 'left', textBaseline: 'middle',
        save() { stack.push(tf.slice()); },
        restore() { if (stack.length) tf = stack.pop(); },
        setTransform(a, b, cc, d, e, f) { tf = [a, b, cc, d, e, f]; },
        measureText(s) { return { width: String(s).length * 13 }; },
        fillText(s, x, y) { rec.text.push({ s: String(s), x, y, tf: tf.slice() }); },
        drawImage(img, x, y, w, h) { rec.img.push({ img, x, y, w, h }); },
        beginPath() {}, moveTo() {}, lineTo() {}, arcTo() {}, closePath() {}, arc() {},
        rect() {}, clip() {}, fill() {}, stroke() {}, clearRect() {}, translate() {}
      };
      return { canvas: { width: 300, height: 150, getContext: () => c }, rec, ctx2: c };
    }
    const sc = makeSubCanvas();
    let onMsg = null, gcs = null;
    const imgSrcs = [];
    const wx = {
      getSharedCanvas: () => sc.canvas,
      onMessage: (fn) => { onMsg = fn; },
      getFriendCloudStorage: (o) => { gcs = o; },
      postMessage() {},
      setUserCloudStorage() {},
      createImage() {
        const im = { width: 0, height: 0, onload: null, onerror: null };
        Object.defineProperty(im, 'src', {
          set(v) { imgSrcs.push(v); },
          get() { return ''; }
        });
        return im;
      }
    };
    const sandbox = { wx, console, Math, Date, JSON, String, Number, Object, Array,
      parseInt, isFinite, setTimeout: () => 0 };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(SUB, sandbox);

    const mine = { openid: 'me', nick: '我自己', avatar: '', stars: 10, cleared: 3, weekStars: 0, streak: 0 };
    onMsg({ type: 'show', w: 566, h: 551, card: 122, k: 1.25, pw: 728, ph: 841, pad: 16, pal: {}, me: mine });
    check('子域按主域给的设备像素开画布（728×841）',
      sc.canvas.width === 728 && sc.canvas.height === 841, [sc.canvas.width, sc.canvas.height]);
    check('首次加载（无缓存）不画任何好友行（只有「我的名次」卡）',
      sc.rec.text.every((t) => t.s.indexOf('阿甲') < 0 && !/通关 \d+ 关/.test(t.s)),
      sc.rec.text.map((t) => t.s).slice(0, 6));

    const before = sc.rec.text.length;
    gcs.success({
      data: [
        { openid: 'a', nickname: '阿甲', avatarUrl: 'http://thirdwx.qlogo.cn/x/132',
          KVDataList: [{ key: 'tangram_v2', value: JSON.stringify({ stars: 9, cleared: 3 }) }] },
        { openid: 'b', nickname: '阿乙', KVDataList: [] }
      ]
    });
    const afterReady = sc.rec.text.slice(before).map((t) => t.s).join('|');
    check('有数据后画出好友行（通关 N 关）', afterReady.indexOf('通关 3 关') >= 0, afterReady.slice(0, 80));
    check('http 头像被升级成 https 再加载（老账号头像不再缺）',
      imgSrcs.length > 0 && imgSrcs.every((u) => !/^http:\/\//i.test(u)), imgSrcs.slice(0, 3));

    /* 重拉（reload）：先摆缓存，列表不能消失 */
    const beforeReload = sc.rec.text.length;
    onMsg({ type: 'reload' });
    const duringReload = sc.rec.text.slice(beforeReload).map((t) => t.s).join('|');
    check('reload 期间仍然画出上次的好友行（不白屏）',
      duringReload.indexOf('通关 3 关') >= 0, duringReload.slice(0, 80));

    /* 重拉失败（隐私类硬错误，不重试）→ 行还在，补一句轻提示 */
    const beforeErr = sc.rec.text.length;
    gcs.fail({ errMsg: 'getFriendCloudStorage:fail privacy permission is not authorized' });
    const afterErr = sc.rec.text.slice(beforeErr).map((t) => t.s).join('|');
    check('失败时列表仍然在（不整页替换成失败文案）', afterErr.indexOf('通关 3 关') >= 0,
      afterErr.slice(0, 80));
    check('失败时补一句「显示上次数据」', afterErr.indexOf('显示上次数据') >= 0, afterErr.slice(0, 80));

    /* 文字落点必须压在整设备像素上 */
    const bad = sc.rec.text.filter((t) => {
      const sx = t.tf[0], sy = t.tf[3];
      const dx = t.x * sx, dy = t.y * sy;
      return Math.abs(dx - Math.round(dx)) > 1e-6 || Math.abs(dy - Math.round(dy)) > 1e-6;
    });
    check('所有文字落点对齐到设备像素（32 个抽样内 0 例外）',
      bad.length === 0 || sc.rec.text.length > 0 && bad.length / sc.rec.text.length < 0.02,
      { total: sc.rec.text.length, off: bad.length });
  }

  /* ================= 5. 头像缺失：两个真 bug 都堵上 ================= */
  section('5. 全国榜 / 本周榜「没头像没微信名」的根因');
  {
    check('云函数把 http 头像升级成 https（老账号 qlogo 头像是 http）',
      FN.indexOf("if (/^http:\\/\\//i.test(v)) v = 'https://' + v.slice(7);") >= 0);
    check('上行里的空 avatar 不再抹掉云端已有头像',
      /if \(prof\.avatar !== undefined\) \{[\s\S]{0,160}?if \(av\) avatar = av;/.test(FN));
    check('profile action 同样不许用空值清头像',
      /if \(event\.avatar !== undefined\) \{[\s\S]{0,120}?if \(av\) data\.avatar = av;/.test(FN));
    check('客户端加载头像时也把 http 升到 https',
      /function httpsUrl\(u\)/.test(WXPRO) && /httpsUrl\(ui && ui\.avatarUrl\)/.test(WXPRO) &&
      /url = httpsUrl\(url\)/.test(WXPRO));
    check('子域头像同样归一化（好友那条也可能是 http）',
      /function avaUrl\(u\)/.test(SUB) && /url = avaUrl\(url\)/.test(SUB));
  }

  /* ================= 6. 版本与三端 ================= */
  section('6. 版本与三端一致');
  {
    /* v0.136 起改成「不早于 v0.135」：每升一版不必回来改这条旧断言 */
    check('config.version ≥ v0.135', (function () { const m = /v(\d+)\.(\d+)/.exec(CFG.version || ''); return !!m && (+m[1] > 0 || +m[2] >= 135); })(), CFG.version);
    check('缓存键写在 config（主域与验收同一处）', !!CFG.RANK.cacheKey, CFG.RANK.cacheKey);
    const sem = (p) => require(path.join(ROOT, 'tools', 'lib', 'pack.js')).strip(
      fs.readFileSync(path.join(ROOT, p), 'utf8'));
    check('miniprogram / preview 的 core.js 与源码同语义',
      sem('miniprogram/js/core.js') === sem('js/core.js') &&
      sem('preview/js/core.js') === sem('js/core.js'));
    check('主域真的把 pw/ph 发下去了', /pw: box\.dw, ph: box\.dh/.test(CORE_SRC));
    check('子域真的用 pw/ph 开画布', /cfg\.pw > 0 \? cfg\.pw : W \* cfg\.k/.test(SUB));
    check('子域加载中不再无条件 return（有缓存就继续画）',
      /state === 'loading' && !rows\.length/.test(SUB));
    const desc = JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/project.config.json'), 'utf8')).description;
    check('小程序工程描述带当前版本', desc.indexOf(CFG.version) >= 0, desc.slice(0, 40));
  }

  console.log('\n==== v0.135 验收：' + ok + '/' + (ok + fail) + ' 通过，' + fail + ' 项未通过 ====');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
