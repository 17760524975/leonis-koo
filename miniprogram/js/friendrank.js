/* 方寸巧拼 · 好友榜适配层（小程序端专用）
 *
 * 微信的好友关系链只能通过「开放数据域」读取：主域拿不到好友列表，
 * 云开发也拿不到（players 集合里只有全服玩家，没有好友关系）。
 * 这里做两件事，都只在 main context 里：
 *
 *   1. publish(stats)  把自己的成绩写进「微信托管数据」（wx.setUserCloudStorage）。
 *      —— 注意这是微信关系链云存储，不是云开发的数据库，两套东西不互通。
 *      开放数据域里的 wx.getFriendCloudStorage 读的就是这份。
 *   2. show({w,h,k,me}) 向开放数据域发消息，让它把好友榜画到 sharedCanvas 上；
 *      主域每帧把 sharedCanvas 贴进排行榜卡片（见 core.js renderFriendRank）。
 *
 * 失败一律静默降级：拿不到开放数据域时 available() 返回 false，
 * 核心层显示「好友榜要在微信小游戏里看」，不影响主线/连胜榜。
 */
'use strict';

function createFriend() {
  var odc = null, shared = null, ready = false, booted = false;
  /* v0.65：KV 键升到 v2（多带 stars / weekStars）。开放数据域读 v2 为主、兼容旧的
   * 'tangram' —— 老客户端还在写旧键，只读 v2 会让好友榜突然全是 0。 */
  var KV = 'tangram_v2';
  var KV_OLD = 'tangram';
  var lastVal = '', timer = null;
  var rankCbs = [], msgHooked = false;

  /* 开放数据域画完会 postMessage 回主域（type:'friendRank'），主域用 onMessage 收 */
  function hookMsg() {
    if (msgHooked) return;
    msgHooked = true;
    try {
      if (typeof wx === 'undefined' || !wx.onMessage) return;
      wx.onMessage(function (msg) {
        if (!msg || msg.type !== 'friendRank') return;
        for (var i = 0; i < rankCbs.length; i++) {
          try { rankCbs[i](msg); } catch (e) {}
        }
      });
    } catch (e) { /* 静默：拿不到回传时主域显示「好友排名读取中…」 */ }
  }

  function ensure() {
    if (booted) return ready;
    booted = true;
    try {
      if (typeof wx === 'undefined' || !wx.getOpenDataContext) { ready = false; return false; }
      odc = wx.getOpenDataContext();
      shared = (odc && odc.canvas) || null;
      ready = !!(odc && shared);
      if (ready) hookMsg();
    } catch (e) { ready = false; }
    return ready;
  }

  function flush() {
    timer = null;
    if (!lastVal || typeof wx === 'undefined' || !wx.setUserCloudStorage) return;
    try {
      wx.setUserCloudStorage({
        KVDataList: [{ key: KV, value: lastVal }],
        fail: function () { /* 无网络 / 未开通：下次通关再写 */ }
      });
    } catch (e) { /* 静默 */ }
  }

  return {
    /* 这台设备有没有开放数据域（浏览器预览 / 极老基础库返回 false） */
    available: ensure,

    /* 主域用来 drawImage 的离屏画布 */
    image: function () { return ensure() ? shared : null; },

    /* 通知开放数据域：按这个尺寸重画，并带上「我」的资料（好友数据里没有自己） */
    show: function (opt) {
      if (!ensure()) return false;
      opt = opt || {};
      /* 好友榜是子域画布贴进主域画布，中间那一次纹理过滤会把字 / 头像边缘
       * 糊掉，哪怕按 1:1 设备像素贴也一样。让子域按 ss 倍超采样开画布，
       * 主域再高质量缩小回同一块矩形；大画布降档，别把 sharedCanvas 撑爆。 */
      var ss = Math.max(1, Math.min(4, +opt.ss || 1));
      var px = Math.max(Math.round(opt.pw || 0), Math.round(opt.ph || 0));
      if (px > 0) ss = Math.max(1, Math.min(ss, 3000 / px));
      var kk = Math.max(1, Math.min(4, (+opt.k || 2) * ss));
      var pw = Math.max(0, Math.round((opt.pw || 0) * ss));
      var ph = Math.max(0, Math.round((opt.ph || 0) * ss));
      try {
        odc.postMessage({
          type: 'show',
          w: Math.round(opt.w || 566),
          h: Math.round(opt.h || 532),
          /* v0.127：视口下面还有一张「我的名次」卡（含我的名次奖牌）要子域画。
           * 主域拿不到我的名次，只能由子域画 —— 高度一并告诉它。 */
          card: Math.max(0, Math.min(200, Math.round(opt.card || 0))),
          /* k / pw / ph 都是「超采样后」的值：子域按这组数开画布并栅格化，
           * 主域再缩小回原来那块设备像素矩形；kk 保留 1..4 的既有上限。 */
          k: kk,
          pw: pw,
          ph: ph,
          /* v0.121：画布左侧出血（装 1 号奖牌的外沿）。不传时子域按 16 兜底，
           * 两边必须同一个数，否则整个列表会横移。 */
          pad: Math.max(0, Math.min(40, Math.round(opt.pad || 0))),
          /* v0.47：主域当前的配色（开放数据域读不到 config，只能随消息带过去）。
           * 不带时那边用内置的浅色默认值，行为与旧版一致。 */
          pal: opt.pal || null,
          me: opt.me || null,
          /* v0.122：**这条以前漏了** —— core 传了 reload（再点一次已在的页签 = 强制重拉），
           * 这里没往下发，子域收到的永远是 undefined，1.5s 冷却期内的「重试」全是空点。
           * 好友榜读不到时唯一的自救出口就是它，断在这里等于没有出口。 */
          reload: !!opt.reload,
          /* v0.119：打开时从第几行开始（好友榜也要能滑，位置跟着当前页签走） */
          scrollY: Math.max(0, Math.round(opt.scrollY || 0))
        });
        return true;
      } catch (e) { return false; }
    },

    /* v0.119：拖动时只发滚动位置。开放数据域收到 'scroll' 只平移重画，
     * 不重新 getFriendCloudStorage —— 拖一帧发一次请求既会被频控，
     * 也会让列表在「加载中」和「结果」之间闪。 */
    scroll: function (y) {
      if (!ensure()) return false;
      try {
        odc.postMessage({ type: 'scroll', y: Math.max(0, Math.round(y || 0)) });
        return true;
      } catch (e) { return false; }
    },

    /* v0.120：**增量**拖动。官方文档写明「开放数据域不能向主域发消息」，
     * 所以主域永远拿不到「一共几行、能滚多远」—— 夹取和滑块只能留在子域，
     * 主域只把自己这一帧的手指位移转发过去（正的 = 手指往上 / 看下面）。 */
    drag: function (dy) {
      if (!ensure()) return false;
      var d = Math.round(dy || 0);
      if (!d) return true;
      try {
        odc.postMessage({ type: 'ndrag', dy: d });
        return true;
      } catch (e) { return false; }
    },

    /* v0.120：主域右上角那颗 ↻ —— 跳过子域 1.5s 冷却，强制重拉一次 */
    reload: function () {
      if (!ensure()) return false;
      try { odc.postMessage({ type: 'reload' }); return true; } catch (e) { return false; }
    },

    /* 写微信托管数据。合并 1.2s 内的多次调用（通关 + 云端合并常常挨在一起），
     * 只发最后一次的值，避免无意义的重复写入。 */
    publish: function (stats) {
      if (typeof wx === 'undefined' || !wx.setUserCloudStorage) return false;
      var val = JSON.stringify({
        v: 2,
        cleared: Math.max(0, (stats && stats.cleared) | 0),
        stars: Math.max(0, (stats && stats.stars) | 0),
        weekStars: Math.max(0, (stats && stats.weekStars) | 0),
        streak: Math.max(0, (stats && stats.streak) | 0),
        ts: Date.now()
      });
      if (val === lastVal) return true;
      lastVal = val;
      if (!timer) { try { timer = setTimeout(flush, 1200); } catch (e) { flush(); } }
      return true;
    },

    /* v0.65：开放数据域回传名次（主域据此画「我的名次」常驻卡）。
     * 回调式而不是返回值：名次是异步画完才有的，且可能不止一次。 */
    onRank: function (cb) {
      if (typeof cb !== 'function') return;
      rankCbs.push(cb);
      hookMsg();
    },

    /* 设置页/联调用 */
    status: function () {
      return { available: ensure(), key: KV, legacy: KV_OLD, last: lastVal };
    }
  };
}

module.exports = { createFriend: createFriend };
