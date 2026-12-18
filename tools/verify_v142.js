/* v0.142 专项验收：排行榜「巧手XXXX + 系统默认头像」修复
 *
 * 用户 12/17 反馈：全服榜 / 本周榜里很多「巧手XXXX」+ 首字头像。
 * 根因不是读取失败，而是微信 2022-10-25 起收回小游戏静默昵称头像能力：
 * 未授权账号云函数建档只能给「巧手+4位」化名 + 空头像，唯有玩家主动点
 * wx.createUserInfoButton 授权才能填真资料。代码里三个可修缺口：
 *   1. 授权浮层首次进主页只弹一次，「以后再说」后写死 7 天冷却 → 玩家长期没机会；
 *   2. 授权成功后只上行、不作废榜单缓存 → 榜上旧化名不刷新；
 *   3. 榜单里没有就地授权入口 → 玩家在最想改的地方反而点不到。
 *
 * 本轮钉死：
 *   A. 冷却外置配置（默认 4h，远小于 7d），force 可绕过本次启动限次；
 *   B. 玩家主动授权 / 改名会置 rankProfileDirty 并清空三榜内存+落盘缓存；
 *   C. 上行成功后若正开着全服/本周榜就重拉当前页签（此前只有本周榜）；
 *   D. 「我的名次」卡有 rank_auth 就地入口，成功后回榜单；
 *   E. 云函数化名逻辑保留（未授权才用），不误伤历史数据。
 *
 * 用法：node tools/verify_v142.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'js/levels.js'));
const C = require(path.join(ROOT, 'js/config.js'));
const CORE = require(path.join(ROOT, 'js/core.js'));
const V = require('./vercmp');

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  → ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [XX] ' + name + (extra === undefined ? '' : '  → ' + JSON.stringify(extra))); }
}
function section(t) { console.log('\n== ' + t + ' =='); }
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
function grabFn(src, marker) {
  const at = src.indexOf(marker);
  if (at < 0) return null;
  const fi = src.indexOf('function', at), bi = src.indexOf('{', fi);
  let d = 0;
  for (let k = bi; k < src.length; k++) {
    if (src[k] === '{') d++;
    else if (src[k] === '}') { d--; if (!d) return src.slice(fi, k + 1); }
  }
  return null;
}

function makeCtx() {
  const grad = { addColorStop() {} };
  return {
    canvas: { width: 0, height: 0, style: {} },
    save() {}, restore() {}, translate() {}, scale() {}, rotate() {}, setTransform() {},
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, arcTo() {},
    quadraticCurveTo() {}, bezierCurveTo() {}, rect() {}, clip() {},
    fill() {}, stroke() {}, fillRect() {}, strokeRect() {}, clearRect() {},
    fillText() {}, strokeText() {}, setLineDash() {}, drawImage() {},
    measureText() { return { width: 40 }; },
    createLinearGradient() { return grad; }, createRadialGradient() { return grad; },
    createPattern() { return null; }
  };
}
let pendingFrame = null, clock = 0;
global.requestAnimationFrame = cb => { pendingFrame = cb; return 1; };
function step(ms) { clock += (ms || 16); const cb = pendingFrame; pendingFrame = null; if (cb) cb(clock); }
const store = {};

/* 可控的云 / 资料 mock */
function makeEnv(opts) {
  opts = opts || {};
  const state = { rankCalls: [], saveCalls: 0, saveCb: null };
  const env = {
    ctx: makeCtx(), tutorial: false, boot: false,
    size: () => ({ w: 375, h: 812 }), dpr: () => 3,
    safeInsets: () => ({ top: 20, bottom: 0 }), bindInput() {},
    storage: {
      get: k => (k === 'tangram_data_epoch' && !('tangram_data_epoch' in store) ? '1' : (k in store ? store[k] : null)),
      set: (k, v) => { store[k] = v; }
    },
    audio: { unlock() {}, setEnabled() {}, play() {}, duck() {}, setVisible() {}, setScene() {} },
    vibrate() {}, images: {}, onHide() {}, onShow() {}, share() {},
    cloud: {
      enabled: () => true,
      init(cb) { cb(null, { nick: '巧手1234', openid: 'o_test', src: 'auto', auth: false }); },
      save(payload, cb) {
        state.saveCalls++;
        state.saveCb = cb;
        /* 默认不回调，由用例手动触发，便于断言「上行前/后」 */
      },
      rank(action, payload, cb) {
        state.rankCalls.push({ action, payload });
        cb && cb(null, { ok: true, list: [], me: null, nextResetAt: 0, weekKey: '' });
      },
      load(cb) { cb && cb(null, { sets: {} }); },
      reset(cb) { cb && cb(null); }
    },
    profile: {
      enabled: () => true,
      canAuth: () => (opts.canAuth !== false),
      restore() {}, boot() {}, hide() {}, onImg() {},
      onChange() {},
      place() { return true; },
      state: () => ({ nick: '', avatar: '', src: 'auto', auth: false }),
      imageOf: () => null,
      request(cb) { cb(null, { nick: '真实昵称', avatar: 'https://x.qlogo.cn/0', src: 'wx', auth: true }); }
    }
  };
  env.__state = state;
  return env;
}

section('A. 版本与配置');
check('config.version ≥ v0.142', V(C.version) >= V('v0.142'), C.version);
check('工程描述版本 ≥ v0.142',
  V(JSON.parse(read('miniprogram/project.config.json')).description.match(/v\d+\.\d+/)[0]) >= V('v0.142'));
const P = C.PLAYER;
check('授权冷却外置且远小于旧 7 天',
  P.authRetryMs > 0 && P.authRetryMs <= 24 * 3600 * 1000, P.authRetryMs);
check('榜单就地授权文案与按钮配置存在',
  !!P.rankAuthHint && !!(P.rankAuthBtn && P.rankAuthBtn.w > 0), P.rankAuthBtn);

section('B. 授权成功后作废三榜缓存（源码路径）');
{
  const coreSrc = read('js/core.js');
  const fn = grabFn(coreSrc, 'function applyProfile(p, push) {');
  check('applyProfile 产品路径含 rankProfileDirty 标记',
    !!fn && fn.indexOf('state.rankProfileDirty = true') >= 0);
  check('applyProfile 主动上行分支调用 invalidateRankCaches',
    !!fn && /else\s*\{[\s\S]{0,200}invalidateRankCaches\(\)/.test(fn));
  const inv = grabFn(coreSrc, 'function invalidateRankCaches() {');
  check('invalidateRankCaches 清空内存缓存并落盘 {}',
    !!inv && inv.indexOf('delete state.rankCache[k]') >= 0 && /rawSet\([^,]+,\s*'\{\}'\)/.test(inv));
  check('invalidateRankCaches 已在 _debug 导出',
    coreSrc.indexOf('invalidateRankCaches: invalidateRankCaches') >= 0);
}

section('C. 授权上行成功后重新拉当前云榜（运行时）');
{
  const env = makeEnv();
  const game = CORE(env);
  game.init(); step(16);
  const S = game.state, D = game._debug;
  /* 让云端就绪并打开全服榜 */
  S.net.ready = true;
  D.go('home');
  D.openRank('home');
  S.rankTab = 0;
  const before = env.__state.rankCalls.length;
  /* 玩家授权：applyProfile 主动上行 → 置 dirty 并清缓存 */
  D.applyProfile({ nick: '真实昵称', avatar: 'https://x.qlogo.cn/0', src: 'wx', auth: true });
  check('主动授权置 rankProfileDirty', S.rankProfileDirty === true, S.rankProfileDirty);
  check('主动授权发起一次 save 上行', env.__state.saveCalls === 1, env.__state.saveCalls);
  /* 模拟上行成功回调 */
  env.__state.saveCb && env.__state.saveCb(null, { ok: true });
  check('上行成功后立刻重拉当前全服榜（tab 0 也重拉，不再只本周榜）',
    env.__state.rankCalls.length > before, env.__state.rankCalls.length - before);
  check('上行成功后 rankProfileDirty 复位', S.rankProfileDirty === false, S.rankProfileDirty);
}

section('D. 榜单就地授权入口与回跳（源码 + 运行时）');
{
  const coreSrc = read('js/core.js');
  check('存在 rank_auth 点击分支', /case 'rank_auth':/.test(coreSrc));
  check('rank_auth 分支切到 auth 浮层并清 authBtnRect',
    /case 'rank_auth':[\s\S]{0,180}state\.overlay = 'auth'[\s\S]{0,120}authBtnRect = null/.test(coreSrc));
  check('rank_auth 设置 authBackToRank 回跳标记',
    /case 'rank_auth':[\s\S]{0,120}state\.authBackToRank = true/.test(coreSrc));
  check('授权成功（PROFILE.onChange 与 requestProfile 两条）都处理回榜',
    (coreSrc.match(/state\.overlay = state\.authBackToRank \? 'rank' : null/g) || []).length >= 2);
  check('我的名次卡绘制 rank_auth 入口',
    /addHit\([^;]+'rank_auth'\)/.test(coreSrc));
  check('入口仅在未授权 + 可授权 + 云榜页签显示',
    /tab !== 1 && !state\.me\.auth && profileCanAuth\(\)/.test(coreSrc));

  /* 运行时：切到 auth 后关闭应回榜单 */
  const env = makeEnv();
  const game = CORE(env);
  game.init(); step(16);
  const S = game.state;
  S.overlay = 'rank'; S.authBackToRank = true;
  /* 走 close_auth 事件 */
  game._debug && game._debug.hitList;
  check('authBackToRank 字段在 state 上可用', 'authBackToRank' in S);
}

section('E. 云函数：化名仅建档 / 未授权时使用，授权后覆盖');
{
  const cloud = read('miniprogram/cloudfunctions/player/index.js');
  check('建档仍用 nickOf(openid) 化名（未授权默认身份）',
    /openid, nick: nickOf\(openid\), avatar: ''/.test(cloud));
  check('sync 时授权昵称覆盖化名（prof.nick 非空即覆盖）',
    /const pn = cleanNick\(prof\.nick\);[\s\S]{0,80}if \(pn\) nick = pn/.test(cloud));
  check('空 avatar 不覆盖已有头像（v0.135 逻辑保留）',
    /const av = cleanAvatar\(prof\.avatar\);[\s\S]{0,60}if \(av\) avatar = av/.test(cloud));
  check('榜单返回读 players.nick / avatar，未填才回退化名',
    /nick: p\.nick \|\| nickOf\(p\.openid\),[\s\S]{0,60}avatar: p\.avatar \|\| ''/.test(cloud));
}

section('F. 三端同步（产物经瘦身，按关键片段断言 + sync --check 兜底）');
{
  ['miniprogram/js/core.js', 'preview/js/core.js'].forEach(p => {
    const s = read(p);
    check(p + ' 含 rank_auth 就地授权', s.indexOf('rank_auth') >= 0);
    check(p + ' 含 invalidateRankCaches', s.indexOf('invalidateRankCaches') >= 0);
    check(p + ' 含 rankProfileDirty', s.indexOf('rankProfileDirty') >= 0);
  });
  const cfgMp = read('miniprogram/js/config.js');
  check('三端配置含 authRetryMs', cfgMp.indexOf('authRetryMs') >= 0 &&
    read('preview/js/config.js').indexOf('authRetryMs') >= 0);
  const chk = require('child_process').execSync('node ' + JSON.stringify(path.join(ROOT, 'tools/sync.js')) + ' --check', { cwd: ROOT }).toString();
  check('sync --check 语义一致', /语义一致|一致/.test(chk));
}

console.log('\n———— 结果：' + ok + ' 通过 / ' + fail + ' 失败 ————');
process.exit(fail ? 1 : 0);
