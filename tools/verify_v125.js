/* v0.125 专项验收：激励视频接真实广告（流量主已开通）
 *
 * 用户 12/11：「流量主我已经开通了，请帮我把游戏中需要接入广告的地方，换成真实的看广告」，
 * 给的广告位是 `adunit-47753ec92cdf3bf5`（后台名「复活+奖励加倍广告」）。
 *
 * 这一版不做「点一下就假播放」——四个真实入口全部走 wx.createRewardedVideoAd：
 *   revive  失败页「看视频复活」
 *   hint    提示面板「看视频换提示」
 *   coin10  结算页「看视频巧币×10」
 *   energy  体力面板「看视频领体力」
 * （v0.126 起四个场景各用一个后台位，本脚本已按「四个位四个实例」验收。）
 *
 * 验收点：
 *   ① config 里的位 ID / 场景映射 / devFallback 就位，插屏仍为空（没建位不弹）；
 *   ② ad.js 真跑：同一 unitId 只创建一个实例、kind 走对位、isEnded 才发奖、
 *      错误码翻人话、show 失败自动 load 重试、preload 真的 load；
 *   ③ core：拉不到广告时**只在开发者工具里**退回模拟播放（真机不许白送）；
 *      真广告播放期间压低 BGM；
 *   ④ game.js 启动后预热一次；
 *   ⑤ 三端同步 + 版本号。
 *
 * 用法：node tools/verify_v125.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js', 'config.js'));
const CORE = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8');
const GAME = fs.readFileSync(path.join(ROOT, 'miniprogram', 'game.js'), 'utf8');

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [x]  ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

console.log('v0.125 验收：激励视频接真广告\n');

const UNITS = {
  revive: 'adunit-47753ec92cdf3bf5',
  hint:   'adunit-f2119517e8d93953',
  coin10: 'adunit-fa3dc5c91fc0e285',
  energy: 'adunit-e4b59e71a64b2218'
};

/* ================= 1. 配置 ================= */
console.log('== 1. 广告位配置 ==');
const RWA = CFG.ADS.rewarded;
{
  check('四个入口各用一个后台位（12/11 用户给的四条 ID）',
    Object.keys(UNITS).every(k => RWA.units && RWA.units[k] === UNITS[k]), RWA.units);
  check('四个位互不相同（相同就还是混在一条数据里）',
    new Set(Object.values(RWA.units)).size === 4, Object.values(RWA.units));
  check('unitId 是兜底位（= 复活位，新入口留空时落回它）',
    RWA.unitId === UNITS.revive, RWA.unitId);
  check('devFallback 已开（仅 devtools 生效，见第 3 节）', RWA.devFallback === true);
  check('插屏位仍为空（没建位就不弹）',
    (CFG.ADS.interstitial && CFG.ADS.interstitial.unitId) === '');
  check('复活次数口径没被改动', RWA.reviveOffer === 1, RWA.reviveOffer);
}

/* ================= 2. ad.js 真跑 ================= */
console.log('\n== 2. ad.js 真跑（假 wx：记录实例 / 触发 onClose / onError） ==');
function loadAd(platform) {
  const rec = { created: [], shows: [], loads: [], inst: [] };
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

(async () => {
  {
    const { ad, rec } = loadAd('devtools');
    const api = ad.createAd();
    check('配了位就暴露 rewarded（core 不再走模拟）', typeof api.rewarded === 'function');
    check('devtools 下 simFallback = true', api.simFallback === true);

    /* 四个入口四个位：各建一个实例（不同位的实例互不干扰） */
    api.warm('revive');
    api.warm('hint');
    api.warm('coin10');
    api.warm('energy');
    check('四个入口四个位 → 各建一个实例', rec.created.length === 4, rec.created);
    check('实例的 adUnitId 与场景一一对应',
      rec.created.join(',') === [UNITS.revive, UNITS.hint, UNITS.coin10, UNITS.energy].join(','),
      rec.created);
    check('每个实例创建时都各预加载一条', rec.loads.length === 4, rec.loads.length);
    api.warm('hint');
    check('同一个场景重复预热不再建实例（复用那一个）',
      rec.created.length === 4, rec.created.length);

    const instOf = (unit) => rec.inst.find(i => i.unit === unit);

    /* 只看一半 → 不发奖（复活位） */
    let got = null;
    api.rewarded('revive', (o, m) => { got = [o, m]; });
    instOf(UNITS.revive).close({ isEnded: false });
    check('isEnded=false → 不发奖，并给出提示',
      got && got[0] === false && /看完/.test(got[1]), got);

    /* 看完 → 发奖 */
    let got2 = null;
    api.rewarded('revive', (o, m) => { got2 = [o, m]; });
    instOf(UNITS.revive).close({ isEnded: true });
    check('isEnded=true → 发奖', got2 && got2[0] === true, got2);

    /* 错误码翻人话（各走自己的位） */
    let got3 = null;
    api.rewarded('hint', (o, m, c) => { got3 = [o, m, c]; });
    instOf(UNITS.hint).err({ errCode: 1004 });
    check('1004（无合适广告）→ 人话 + 错误码带回',
      got3 && got3[0] === false && /稍后再试/.test(got3[1]) && got3[2] === 1004, got3);
    let got4 = null;
    api.rewarded('coin10', (o, m) => { got4 = [o, m]; });
    instOf(UNITS.coin10).err({ errCode: 1005 });
    check('1005（审核中）→ 单独一句话', got4 && /审核/.test(got4[1]), got4);

    /* 分位的实际好处：一位报错不连累另一位 */
    let got5 = null;
    api.rewarded('energy', (o, m) => { got5 = [o, m]; });
    instOf(UNITS.energy).close({ isEnded: true });
    check('体力位照常发奖，与提示位报错互不影响', got5 && got5[0] === true, got5);

    /* show 失败 → load 之后再 show 一次（用户给的那段重试逻辑） */
    const p2 = path.join(ROOT, 'miniprogram', 'js', 'ad.js');
    delete require.cache[require.resolve(p2)];
    const ad2 = require(p2);
    let failFirst = true;
    global.wx.createRewardedVideoAd = (opts) => {
      rec.created.push(opts.adUnitId);
      const h = {};
      return {
        onClose(cb) { h.close = cb; }, onError(cb) { h.err = cb; },
        load() { rec.loads.push('retry'); return Promise.resolve(); },
        show() {
          if (failFirst) { failFirst = false; return Promise.reject({ errCode: 1004 }); }
          rec.shows.push('retry-ok');
          return Promise.resolve();
        }
      };
    };
    const api2 = ad2.createAd();
    let after = 0;
    api2.rewarded('revive', () => { after++; });
    await sleep(10);
    check('show 失败会自动 load 再 show（不留死路）', rec.shows.indexOf('retry-ok') >= 0, rec.shows);
    check('重试成功后不误发奖（等 onClose）', after === 0);

    /* preload 单独调用：实例已建就不再建 */
    const formsBefore = rec.created.length;
    ad.preload();
    check('preload() 幂等（不重复建实例）', rec.created.length === formsBefore, rec.created.length);
  }

  /* 按场景独立位：units 里填了就用它，没填的落回 unitId。
   * 注意 ad.js require 的是 miniprogram/js/config.js（打包产物），
   * 与上面 `js/config.js` 是两个模块对象 —— 必须改它那一份。 */
  {
    const MPCFG = require(path.join(ROOT, 'miniprogram', 'js', 'config.js'));
    const MRW = MPCFG.ADS.rewarded;
    const saved = Object.assign({}, MRW.units);
    MRW.units.hint = 'adunit-hint-999';
    const { ad, rec } = loadAd('devtools');
    const api = ad.createAd();
    api.warm('hint');
    check('场景单独配位时走自己的 ID', rec.created[0] === 'adunit-hint-999', rec.created);
    api.warm('skin');            // 不存在的场景（以后新加入口的形态）
    check('没单独配的场景落回 unitId（兜底位）',
      rec.created[1] === MRW.unitId, rec.created);
    MRW.units = saved;
  }

  /* 真机上不许 simFallback */
  {
    const { ad } = loadAd('ios');
    const api = ad.createAd();
    check('真机（ios）simFallback = false（无广告绝不白送）', api.simFallback === false);
  }

  /* 没配位 → rewarded 不存在（开发/换位时的降级路径）。
   * v0.126：位分散在 units 里，只清 unitId 不够，units 也要一起清空。 */
  {
    const MPCFG = require(path.join(ROOT, 'miniprogram', 'js', 'config.js'));
    const MRW = MPCFG.ADS.rewarded;
    const savedUnit = MRW.unitId, savedUnits = MRW.units;
    MRW.unitId = '';
    MRW.units = {};
    const { ad } = loadAd('devtools');
    const api = ad.createAd();
    check('一个位都没配时 rewarded 不存在（core 自动走模拟）', api.rewarded === undefined);
    MRW.unitId = savedUnit;
    MRW.units = savedUnits;
  }

  /* ================= 3. core 侧 ================= */
  console.log('\n== 3. core：降级与静音 ==');
  {
    check('四个真实入口都在（复活/提示/×10/体力）',
      /adStart\('revive'\)/.test(CORE) && /adStart\('hint'\)/.test(CORE) &&
      /adStart\('coin10'\)/.test(CORE) && /adStart\('energy'\)/.test(CORE));
    check('拉不到广告时只在 devtools 退回模拟播放',
      /if \(env\.ad && env\.ad\.simFallback\) \{ state\.adSim = \{ kind: kind, t: 0 \}; return; \}/.test(CORE));
    check('该降级排在 toast 之前（不然先弹错误再播放）',
      CORE.indexOf('env.ad.simFallback') < CORE.indexOf("toast(msg || '广告暂时不可用"));
    check('真广告播放期间压低 BGM（wantDuck 含 adWait）',
      /var wantDuck = state\.overlay === 'result' \|\| !!state\.adWait;/.test(CORE));
    check('真广告期间锁点击（adWait 不进热区）', /state\.adSim \|\| state\.adWait/.test(CORE));
  }

  /* ================= 4. 启动预热 ================= */
  console.log('\n== 4. 启动预热 ==');
  {
    check('game.js 引了广告模块', /require\('\.\/js\/ad\.js'\)/.test(GAME));
    check('启动后调 preload（延后，不和资源解码抢带宽）',
      /setTimeout\(function \(\) \{[\s\S]{0,160}adLib\.preload/.test(GAME));
  }

  /* ================= 5. 版本与三端 ================= */
  console.log('\n== 5. 版本与三端一致 ==');
  {
    check('config 版本 ≥ v0.125', require('./vercmp')(CFG.version) >= require('./vercmp')('v0.125'), CFG.version);
    const sem = (p) => require('./lib/pack.js').strip(fs.readFileSync(path.join(ROOT, p), 'utf8'));
    check('miniprogram / preview 的 config.js 与源码同语义',
      sem('miniprogram/js/config.js') === sem('js/config.js') &&
      sem('preview/js/config.js') === sem('js/config.js'));
    check('miniprogram / preview 的 core.js 与源码同语义',
      sem('miniprogram/js/core.js') === sem('js/core.js') &&
      sem('preview/js/core.js') === sem('js/core.js'));
    check('小程序描述里写了 v0.125 及以后',
      JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/project.config.json'), 'utf8')).description.indexOf(CFG.version) >= 0);
  }

  console.log('\n==== v0.125 验收：' + ok + '/' + (ok + fail) + ' 通过，' + fail + ' 项未通过 ====');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('运行出错：', e); process.exit(2); });
