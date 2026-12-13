/* v0.129 专项验收：右上角菜单分享（转发 / 朋友圈）+ 激励视频「审核中」硬错误熔断
 *
 * 用户 12/11 线上版两条反馈：
 *   ① 看广告提示「广告审核中，稍后再试」；
 *   ② 转发给朋友 / 分享到朋友圈置灰不让点。
 *
 * ① 那句文案来自 miniprogram/js/ad.js 的 why(1005)。官方错误码表：
 *   1005 = 广告组件审核中，处理办法是「去 mp.weixin.qq.com 确认审核状态，
 *   且需要针对这种情况做形态上的兼容」。代码侧能做的只有「别让玩家白等」：
 *   硬错误（1001/1002/1005/1006/1007/1008）记 5 分钟，期间点击立刻给原因，
 *   不再走 show → load → show 的三段重试。1004（无合适广告）是常态，不熔断。
 *
 * ② 项目此前**从未**调用 wx.showShareMenu，也没注册 wx.onShareTimeline /
 *   wx.onShareAppMessage ——「分享到朋友圈」这一项根本不出现，菜单里的「发送给朋友」
 *   走微信默认内容（带不出邀请码）。官方限制：menus 里的 shareTimeline 是 Beta，
 *   **暂只在 Android 平台支持**，且开发版/体验版不开放朋友圈。
 *
 * 用法：node tools/verify_v129.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js', 'config.js'));
const GAME = fs.readFileSync(path.join(ROOT, 'miniprogram', 'game.js'), 'utf8');
const ADSRC = fs.readFileSync(path.join(ROOT, 'miniprogram', 'js', 'ad.js'), 'utf8');

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [x]  ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}
const tick = () => new Promise(r => setTimeout(r, 0));

/* ---------- 广告沙箱：假 wx + 可注入失败码的假实例 ---------- */
function makeWx() {
  const box = { insts: [] };
  global.wx = {
    createRewardedVideoAd(opt) {
      const h = { close: [], error: [] };
      const inst = {
        __unit: (opt && opt.adUnitId) || '',
        __load: 0, __show: 0, failCode: 0, __h: h,
        onClose(f) { h.close.push(f); },
        onError(f) { h.error.push(f); },
        load() { inst.__load++; return Promise.resolve(); },
        show() {
          inst.__show++;
          if (inst.failCode) return Promise.reject({ errCode: inst.failCode });
          return Promise.resolve();
        }
      };
      box.insts.push(inst);
      return inst;
    },
    getSystemInfoSync() { return { platform: 'android' }; }
  };
  return box;
}
function freshAd() {
  const a = path.join(ROOT, 'miniprogram', 'js', 'ad.js');
  const c = path.join(ROOT, 'miniprogram', 'js', 'config.js');
  delete require.cache[require.resolve(a)];
  delete require.cache[require.resolve(c)];
  return require(a);
}
/* 点一次广告，等 Promise 链收敛（show 失败会连带 load + 再 show 共两跳） */
function tap(api, kind) {
  return new Promise(res => {
    api.rewarded(kind, (good, msg, code) => res({ good: good, msg: msg, code: code }));
  });
}
function firstUnitOf(box) { return box.insts[0]; }
function unitByUnit(box, unit) { return box.insts.filter(i => i.__unit === unit)[0]; }

(async function () {
  /* ================= 1. 分享菜单（源码契约） ================= */
  console.log('\n== 1. 分享菜单：转发 / 朋友圈 ==');
  {
    check('菜单申请了两项菜单，且 v0.132 起带三级降级（两项 → 只转发 → 无 menus）',
      /tries\.push\(\['shareAppMessage\+shareTimeline', \['shareAppMessage', 'shareTimeline'\]\]\)/.test(GAME) &&
      /tries\.push\(\['shareAppMessage', \['shareAppMessage'\]\]\)/.test(GAME) &&
      /tries\.push\(\['', null\]\)/.test(GAME));
    check('注册了 wx.onShareAppMessage（右上角「发送给朋友」才有我们的内容）',
      GAME.indexOf('wx.onShareAppMessage(sharePayload)') >= 0);
    check('注册了 wx.onShareTimeline（不注册，朋友圈项点了也没内容）',
      GAME.indexOf('wx.onShareTimeline(sharePayload)') >= 0);
    check('菜单转发带邀请码（好友点开才会计入邀请）',
      GAME.indexOf("o.query = 'iv=' + encodeURIComponent(shareInvite)") >= 0);
    check('菜单转发用后台图位 CONFIG.SHARE.work，留空时不传（微信自己截图）',
      GAME.indexOf('if (S.work) o.imageUrlId = S.work;') >= 0);
    check('邀请码来自云函数 ivcode 的 r.code，不是本地编的',
      /cloudApi\.inviteCode\(function \(err, r\)/.test(GAME) && /r\.code/.test(GAME));
    check('启动刷新一次 + 回前台再刷一次（首次可能还在登录中）',
      (GAME.match(/refreshShareInvite\(\);/g) || []).length >= 2);
    check('每个 wx.share* 调用都在 try/catch 里（低版本基础库没有这些 API）',
      /try \{ wxapi\.showShareMenu\(opt\); \}/.test(GAME) &&
      /try \{ if \(wx\.onShareAppMessage\)/.test(GAME) &&
      /try \{ if \(wx\.onShareTimeline\)/.test(GAME));
    check('注释写明了 iOS / 开发版限制（后来人别再当 bug 修一遍）',
      /暂只在 Android/.test(GAME) || /只在 Android/.test(GAME));
  }

  /* ================= 2. 激励视频硬错误熔断 ================= */
  console.log('\n== 2. 激励视频：审核中不再白等 ==');
  {
    const box = makeWx();
    const lib = freshAd();
    lib.preload();
    const revive = firstUnitOf(box);
    revive.failCode = 1005;
    const api = lib.createAd();
    const r1 = await tap(api, 'revive');
    check('1005 翻成「广告审核中，稍后再试」', r1.msg === '广告审核中，稍后再试', r1.msg);
    check('同时把 1005 原码透出（core 可埋点 / 客服可定位）', r1.code === 1005, r1.code);
    const showAfterFirst = revive.__show;
    const r2 = await tap(api, 'revive');
    check('5 分钟内再点不再 show → 不会「点一下卡三秒」', revive.__show === showAfterFirst,
      { show: revive.__show, before: showAfterFirst });
    check('第二次仍是同一句提示，玩家不困惑', r2.msg === r1.msg && r2.code === 1005);

    /* 时间旅行：过了熔断窗口要能自愈 —— 审核通过后不必重启游戏 */
    const realNow = Date.now;
    Date.now = () => realNow() + 6 * 60 * 1000;
    const r3 = await tap(api, 'revive');
    Date.now = realNow;
    check('熔断 5 分钟后自动重试（审核通过即可恢复）',
      revive.__show > showAfterFirst && r3.code === 1005, { show: revive.__show });
  }
  {
    /* 一个位审核中，不能牵连另一个位 —— 四个入口是四个 unitId */
    const box = makeWx();
    const lib = freshAd();
    lib.preload();
    firstUnitOf(box).failCode = 1005;
    const api = lib.createAd();
    await tap(api, 'revive');
    /* warm 先建出提示位实例（真机上就是面板打开那一刻），再让它也回 1005 */
    lib.warm('hint');
    const hint = unitByUnit(box, CFG.ADS.rewarded.units.hint);
    hint.failCode = 1005;
    const total = box.insts.length;
    await tap(api, 'hint');
    check('复活位审核中不影响提示位：照样建实例、照样尝试 show',
      total === 2 && hint && hint.__show > 0, { insts: total, show: hint && hint.__show });
  }
  {
    /* 1004 是常态（这次没有合适的广告），不能熔断，否则真填充来了也点不动 */
    const box = makeWx();
    const lib = freshAd();
    lib.preload();
    const inst = firstUnitOf(box);
    inst.failCode = 1004;
    const api = lib.createAd();
    const r = await tap(api, 'revive');
    check('1004 仍翻成「广告还没准备好，稍后再试」', r.msg === '广告还没准备好，稍后再试', r.msg);
    const show1 = inst.__show;
    inst.failCode = 0;                     /* 下一条有填充了：show 会成功，回调走 onClose */
    tap(api, 'revive');                    /* 故意不 await —— 成功路径要等玩家看完广告 */
    await tick();
    check('1004 不熔断：下一次点击仍会真的去 show', inst.__show > show1, { show: inst.__show, before: show1 });
  }
  {
    /* 其余硬错误的文案要能区分，客服才知道该让玩家等还是让开发者改 */
    const cases = [
      [1008, '广告位已关闭'],
      [1006, '广告位不可用'],
      [1007, '广告位不可用'],
      [1002, '广告位配置有误']
    ];
    for (const [code, want] of cases) {
      const box = makeWx();
      const lib = freshAd();
      lib.preload();
      firstUnitOf(box).failCode = code;
      const r = await tap(lib.createAd(), 'revive');
      check(code + ' 翻成「' + want + '」', r.msg === want, r.msg);
    }
  }
  {
    /* onError 与 Promise reject 两条路都要记熔断：真机上 show 失败不一定伴随 onError */
    const box = makeWx();
    const lib = freshAd();
    lib.preload();
    const inst = firstUnitOf(box);
    const api = lib.createAd();
    const pending = tap(api, 'revive');
    await tick();
    inst.__h.error.forEach(f => f({ errCode: 1006 }));   /* 只走 onError，不 reject */
    const r = await pending;
    const show1 = inst.__show;
    const r2 = await tap(api, 'revive');
    check('onError 路径也记熔断（1006 后第二次不再 show）',
      r.msg === '广告位不可用' && inst.__show === show1, { msg: r.msg, show: inst.__show });
    check('onError 之后再点立刻给同一句原因', r2.msg === '广告位不可用');
  }

  /* ================= 3. 版本与三端 ================= */
  console.log('\n== 3. 版本与三端 ==');
  {
    check('config 版本 ≥ v0.129', require('./vercmp')(CFG.version) >= require('./vercmp')('v0.129'), CFG.version);
    const sem = (p) => require('./lib/pack.js').strip(fs.readFileSync(path.join(ROOT, p), 'utf8'));
    check('miniprogram / preview 的 core.js 与源码同语义',
      sem('miniprogram/js/core.js') === sem('js/core.js') &&
      sem('preview/js/core.js') === sem('js/core.js'));
    check('两包 config.js 同语义',
      sem('miniprogram/js/config.js') === sem('js/config.js') &&
      sem('preview/js/config.js') === sem('js/config.js'));
    /* 熔断表只在小游戏包这份 ad.js 里；preview 那份是浏览器模拟，不需要跟 */
    check('小游戏包 ad.js 带硬错误熔断表，preview 那份不受影响',
      /var HARD = \{ 1001: 1, 1002: 1, 1005: 1, 1006: 1, 1007: 1, 1008: 1 \}/.test(ADSRC) &&
      ADSRC.indexOf('hardBlocked(s)') >= 0);
    const desc = JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/project.config.json'), 'utf8')).description;
    check('工程描述带当前版本号', String(desc).indexOf(CFG.version) >= 0, CFG.version);
    check('本版说明文档存在',
      fs.existsSync(path.join(ROOT, 'docs', 'v0.129-分享菜单与朋友圈-广告审核中兼容.md')));
    check('README 有 v0.129 行', /v0\.129（/.test(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')));
  }

  console.log('\n==== v0.129 验收：' + ok + '/' + (ok + fail) + ' 通过，' + fail + ' 项未通过 ====');
  process.exit(fail ? 1 : 0);
})();
