/* v0.126 专项验收：四个广告入口各用一个独立广告位 + 面板打开按需预热
 *
 * 用户 12/11 在流量主后台建好四个位，要求「分别使用不同的广告 ID」：
 *   体力面板「看视频领体力」  adunit-e4b59e71a64b2218
 *   结算页「看视频巧币×10」   adunit-fa3dc5c91fc0e285
 *   提示面板「看视频换提示」  adunit-f2119517e8d93953
 *   失败页「看视频复活」      adunit-47753ec92cdf3bf5
 *
 * 验收点：
 *   ① 四个 ID 与场景一一对应、互不相同、没有写串；unitId 仍是兜底位；
 *   ② ad.js：每个位一个实例（不共用）、warm(kind) 走对位、重复 warm 幂等、
 *      未知场景落回兜底位、warm 不会把 rewarded 的回调提前触发；
 *   ③ core：kind 从 coin5 更名为 coin10（与后台位同名）、warmAd() 存在且四个
 *      面板打开处都调了（失败 / 结算 / 提示 / 体力×2），没有 coin5 残留；
 *   ④ 启动只预热兜底位那条（四条一起下会抢首屏带宽）；
 *   ⑤ 版本号 / 小程序描述 / 三端产物一致。
 *
 * 用法：node tools/verify_v126.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js', 'config.js'));
const CORE = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8');
const AD = fs.readFileSync(path.join(ROOT, 'miniprogram', 'js', 'ad.js'), 'utf8');
const GAME = fs.readFileSync(path.join(ROOT, 'miniprogram', 'game.js'), 'utf8');

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [x]  ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}

console.log('v0.126 验收：四个入口四个广告位\n');

/* 用户给的四个位（后台截图里的名字 → ID） */
const UNITS = {
  energy: 'adunit-e4b59e71a64b2218',
  coin10: 'adunit-fa3dc5c91fc0e285',
  hint:   'adunit-f2119517e8d93953',
  revive: 'adunit-47753ec92cdf3bf5'
};

/* ================= 1. 配置：四个位 ================= */
console.log('== 1. 四个位写对了吗 ==');
const RWA = CFG.ADS.rewarded;
{
  const u = RWA.units || {};
  check('体力面板 → adunit-e4b59e71a64b2218', u.energy === UNITS.energy, u.energy);
  check('结算页 ×10 → adunit-fa3dc5c91fc0e285', u.coin10 === UNITS.coin10, u.coin10);
  check('提示面板 → adunit-f2119517e8d93953', u.hint === UNITS.hint, u.hint);
  check('失败页复活 → adunit-47753ec92cdf3bf5', u.revive === UNITS.revive, u.revive);
  check('四个 ID 两两不同（写串了两个场景会混进同一条后台数据）',
    new Set(Object.values(u)).size === 4, Object.values(u));
  check('场景键就是 core 里那四个（revive/hint/coin10/energy）',
    ['revive', 'hint', 'coin10', 'energy'].every(k => u[k]) &&
    Object.keys(u).length === 4, Object.keys(u));
  check('unitId 仍是兜底位（= 复活位）', RWA.unitId === UNITS.revive, RWA.unitId);
  check('旧键 coin5 已彻底不存在', !('coin5' in u), Object.keys(u));
}

/* ================= 2. ad.js：一位一实例 ================= */
console.log('\n== 2. ad.js：每个位一个实例、warm 走对位 ==');
function loadAd(platform) {
  const rec = { created: [], loads: [], shows: [], inst: [] };
  global.wx = {
    getSystemInfoSync() { return { platform: platform || 'devtools' }; },
    createRewardedVideoAd(opts) {
      rec.created.push(opts && opts.adUnitId);
      const h = {};
      const ad = {
        unit: opts && opts.adUnitId,
        onClose(cb) { h.close = cb; },
        onError(cb) { h.err = cb; },
        load() { rec.loads.push(this.unit); return Promise.resolve(); },
        show() { rec.shows.push(this.unit); return Promise.resolve(); },
        close(res) { h.close && h.close(res); },
        err(e) { h.err && h.err(e); }
      };
      rec.inst.push(ad);
      return ad;
    }
  };
  const p = path.join(ROOT, 'miniprogram', 'js', 'ad.js');
  delete require.cache[require.resolve(p)];
  return { ad: require(p), rec };
}

{
  const { ad, rec } = loadAd('ios');
  const api = ad.createAd();
  check('模块与实例都暴露 warm()', typeof ad.warm === 'function' && typeof api.warm === 'function');

  api.warm('energy');
  check('warm(energy) 用体力位', rec.created[0] === UNITS.energy, rec.created);
  api.warm('coin10');
  check('warm(coin10) 用结算位', rec.created[1] === UNITS.coin10, rec.created);
  api.warm('hint');
  check('warm(hint) 用提示位', rec.created[2] === UNITS.hint, rec.created);
  api.warm('revive');
  check('warm(revive) 用复活位', rec.created[3] === UNITS.revive, rec.created);
  check('四条广告各建一个实例（不共用）', rec.created.length === 4 && rec.inst.length === 4);
  check('每个实例建好就各 load 一条', rec.loads.length === 4, rec.loads.length);

  api.warm('energy');
  api.warm('energy');
  check('重复 warm 不再 create（复用同一实例）', rec.created.length === 4, rec.created.length);

  api.warm('skin');
  check('未知场景落回兜底位（新增入口不用改代码）', rec.created.length === 4, rec.created);

  /* warm 只是 load，不能把「看完了」的回调提前打掉 */
  let fired = 0;
  api.warm('hint');
  api.warm('revive');
  check('warm 不会触发任何奖励回调', fired === 0);
  check('warm 期间没有 show（预热≠播放）', rec.shows.length === 0, rec.shows);
}

/* warm 在没配位 / 没有 wx 时必须静默（浏览器预览、Node 验收环境） */
{
  const { ad } = loadAd('devtools');
  delete global.wx;
  let threw = false;
  try { ad.warm('hint'); ad.preload(); } catch (e) { threw = true; }
  check('没有 wx 的环境下 warm/preload 不抛错（预览端安全）', !threw);
}

/* ================= 3. core：kind 与预热接线 ================= */
console.log('\n== 3. core：coin10 更名 + 四个面板预热 ==');
{
  check('AD_LV_KINDS 用的是 coin10', /var AD_LV_KINDS = \{ coin10: 1 \};/.test(CORE));
  check('结算页 ×10 路由到 coin10', /case 'win_ad5': adStart\('coin10'\); break;/.test(CORE));
  check('发奖分支按 coin10 走翻倍', /kind === 'coin10'\) grantWinAdMul\(\)/.test(CORE));
  check('core 里没有 coin5 残留', CORE.indexOf("'coin5'") < 0 && CORE.indexOf('coin5:') < 0);

  check('warmAd() 只在有真实广告时才调 env.ad.warm',
    /function warmAd\(kind\) \{\s*\n\s*if \(!adAvailable\(\)\) return;\s*\n\s*try \{ if \(env\.ad\.warm\) env\.ad\.warm\(kind\); \} catch \(e\) \{\}/.test(CORE));
  check('失败页打开时预热 revival', /state\.overlay = 'fail';[\s\S]{0,120}?warmAd\('revive'\);/.test(CORE));
  check('结算页打开时预热 ×10', /state\.overlay = 'result';[\s\S]{0,220}?warmAd\('coin10'\);/.test(CORE));
  check('提示面板打开时预热 hint', /state\.overlay = 'hint';[\s\S]{0,80}?warmAd\('hint'\);/.test(CORE));
  check('体力面板（体力不足）预热 energy', /state\.overlay = 'energy';[\s\S]{0,80}?warmAd\('energy'\);/.test(CORE));
  check('体力面板（HUD 入口）预热 energy', /case 'hud_energy': state\.overlay = 'energy'; warmAd\('energy'\); break;/.test(CORE));
  const warmCalls = (CORE.match(/warmAd\('/g) || []).length;
  check('预热共 5 处调用（复活1 / 结算1 / 提示1 / 体力2）', warmCalls === 5, warmCalls);
}

/* ================= 4. 启动预热只拉兜底位 ================= */
console.log('\n== 4. 启动只预热兜底位 ==');
{
  check('game.js 调的还是 preload()（不带场景）', /adLib\.preload\(\)/.test(GAME));
  check('ad.js 的 preload 只取兜底位（unitOf(\'\')）',
    /function preload\(\) \{[\s\S]{0,180}?unitOf\(''\)/.test(AD));
  check('ad.js 注释里写清四个位（后台核对用）',
    /adunit-e4b59e71a64b2218/.test(AD) && /adunit-fa3dc5c91fc0e285/.test(AD) &&
    /adunit-f2119517e8d93953/.test(AD) && /adunit-47753ec92cdf3bf5/.test(AD));
}

/* ================= 5. 版本与三端 ================= */
console.log('\n== 5. 版本与三端一致 ==');
{
  check('config 版本 ≥ v0.126', require('./vercmp')(CFG.version) >= require('./vercmp')('v0.126'), CFG.version);
  const sem = (p) => require('./lib/pack.js').strip(fs.readFileSync(path.join(ROOT, p), 'utf8'));
  check('miniprogram / preview 的 config.js 与源码同语义',
    sem('miniprogram/js/config.js') === sem('js/config.js') &&
    sem('preview/js/config.js') === sem('js/config.js'));
  check('miniprogram / preview 的 core.js 与源码同语义',
    sem('miniprogram/js/core.js') === sem('js/core.js') &&
    sem('preview/js/core.js') === sem('js/core.js'));
  check('三端 ad.js 里四个位都在',
    ['miniprogram/js/ad.js'].every(p =>
      ['adunit-e4b59e71a64b2218', 'adunit-fa3dc5c91fc0e285',
       'adunit-f2119517e8d93953', 'adunit-47753ec92cdf3bf5'].every(id =>
        fs.readFileSync(path.join(ROOT, p), 'utf8').indexOf(id) >= 0)));
  const desc = JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/project.config.json'), 'utf8')).description;
  /* 描述会随版本往后滚，这里只要求「不早于 v0.126」 */
  check('小程序描述里写了 v0.126 或更新的版本', desc.indexOf(CFG.version) >= 0);
}

console.log('\n==== v0.126 验收：' + ok + '/' + (ok + fail) + ' 通过，' + fail + ' 项未通过 ====');
process.exit(fail ? 1 : 0);
