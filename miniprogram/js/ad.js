/* 方寸巧拼 · 广告适配层（小程序端）
 *
 * v0.126：四个入口各自使用后台的一个独立广告位（而不是共用一个位）：
 *   revive  adunit-47753ec92cdf3bf5  失败页「看视频复活」
 *   hint    adunit-f2119517e8d93953  提示面板「看视频换提示」
 *   coin10  adunit-fa3dc5c91fc0e285  结算页「看视频巧币×10」
 *   energy  adunit-e4b59e71a64b2218  体力面板「看视频领体力」
 *   分位的目的：后台能按位看填充率 / eCPM，哪个入口收益差一眼看出，也能单独关掉。
 *
 * 设计要点：
 *   1. 每个 unitId **只创建一个实例**（微信要求复用；重复 create 会拿到独立实例，
 *      onClose 串台）。实例按 unitId 缓存在 slots 里，不同位的实例互不影响。
 *   2. 创建后立刻 load() 一条 —— 首次点「看视频」不用等三秒。
 *   3. 面板打开时调 warm(kind) 预热「这一条」：四条视频同时下载会抢启动带宽，
 *      按需预热既有速度又不拖慢首屏。
 *   4. onError 把错误码翻成人话（1004 无填充 / 1005 审核中 / 1008 已关闭…），
 *      方便定位「是后台没生效还是网络没通」。
 *   5. 开发者工具里没有真实填充，config 允许时退回模拟播放（simFallback）；
 *      真机恒 false —— 否则没广告也白送奖励。
 *   6. 场景没填位时落回 unitId（兜底位），新增入口不用改代码。
 *
 * v0.33：banner 广告位下线 —— 对局页顶部的预留区（LAY.AD）已让给卡纸，
 * wx.createBannerAd 相关代码全部移除。
 */
'use strict';

var CONFIG = require('./config.js');

var slots = {};            // unitId -> { ad, cb, loading, err }

function ADS() { return CONFIG.ADS || {}; }
function RW() { return ADS().rewarded || {}; }

function hasUnit() {
  var r = RW();
  if (r.unitId) return true;
  var m = r.units || {};
  for (var k in m) if (Object.prototype.hasOwnProperty.call(m, k) && m[k]) return true;
  return false;
}
function unitOf(kind) {
  var r = RW(), m = r.units || {};
  return m[kind] || r.unitId || '';
}
/* wx 在个别环境（Node 里跑验收、或极端降级）可能不存在 —— 用 typeof 判，不裸读全局。 */
function supported() {
  try { return typeof wx !== 'undefined' && !!wx.createRewardedVideoAd; } catch (e) { return false; }
}

/* 错误码 → 人话。微信文档：1004 无合适的广告 / 1005 组件审核中 /
 * 1006 组件被驳回 / 1007 组件被封禁 / 1008 广告单元已关闭 / 2001 无网络。 */
function why(e) {
  var c = ((e && (e.errCode || e.code)) | 0);
  if (c === 1004 || c === 2001) return '广告还没准备好，稍后再试';
  if (c === 1005) return '广告审核中，稍后再试';
  if (c === 1006 || c === 1007) return '广告位不可用';
  if (c === 1008) return '广告位已关闭';
  if (c === 1001 || c === 1002) return '广告位配置有误';
  return '广告拉取失败，稍后再试';
}

function isDevtools() {
  try { return wx.getSystemInfoSync().platform === 'devtools'; } catch (e) { return false; }
}

/* ---------- v0.129：硬错误熔断 ----------
 * 官方错误码表把 1005 定义为「广告组件审核中」，给的方案就是
 * 「前往 mp.weixin.qq.com 确认审核状态，且需要针对这种情况做形态上的兼容」。
 * 不熔断的话：玩家点一次 → show 失败 → load 再失败 → 才弹提示（真机 1~3 秒），
 * 表现像按钮卡住；连点还会重复发请求。这里把「这段时间内怎么点都不会有广告」的码
 * 记下来，5 分钟内直接给原因，不再走 show/load。
 * 1004（无合适的广告）是常态 —— 下一条可能就有，**不能**熔断。 */
var HARD = { 1001: 1, 1002: 1, 1005: 1, 1006: 1, 1007: 1, 1008: 1 };
var HARD_TTL = 5 * 60 * 1000;
function hardBlocked(s) {
  return !!(s && s.hardAt && (Date.now() - s.hardAt) < HARD_TTL);
}

function slotOf(unitId) {
  if (slots[unitId]) return slots[unitId];
  var s = { ad: null, cb: null, loading: false, err: 0, hardAt: 0 };
  slots[unitId] = s;
  if (!supported()) return s;
  try { s.ad = wx.createRewardedVideoAd({ adUnitId: unitId }); } catch (e) { s.ad = null; }
  if (!s.ad) return s;
  s.ad.onClose(function (res) {
    var cb = s.cb; s.cb = null;
    s.loading = false;
    if (!cb) return;
    var done = !res || res.isEnded !== false;   // 旧版本没有 isEnded，按看完处理
    cb(done, done ? '' : '要看完广告才能领奖励哦');
  });
  s.ad.onError(function (e) {
    s.err = (e && (e.errCode || e.code)) | 0;
    /* 审核中/驳回/封禁/关闭/单元无效：记下时间，鬼点 5 分钟内不再请求 */
    if (HARD[s.err]) s.hardAt = Date.now();
    var cb = s.cb; s.cb = null;
    s.loading = false;
    if (cb) cb(false, why(e), s.err);
  });
  /* 提前拉一条：首次点按钮时直接 show，不用等 load。失败静默（onError 里没人接）。 */
  try { s.ad.load().catch(function () {}); } catch (e2) {}
  return s;
}

/* cb(ok, msg)：ok=true 才发奖。msg 是给玩家看的一句话。 */
function showReward(kind, cb) {
  cb = cb || function () {};
  if (!hasUnit() || !supported()) { cb(false, '暂无广告'); return; }
  var unit = unitOf(kind);
  if (!unit) { cb(false, '暂无广告'); return; }
  var s = slotOf(unit);
  if (!s.ad) { cb(false, '暂无广告'); return; }
  /* 已知这条位「审核中/被驳回/已关闭」：立刻回同一句话，不再 show→load→show 白等 */
  if (hardBlocked(s)) { cb(false, why({ errCode: s.err }), s.err); return; }
  if (s.loading) { cb(false, '广告加载中'); return; }
  s.loading = true;
  s.cb = cb;
  s.ad.show().catch(function () {
    /* 首次没缓存：load 之后再 show */
    return s.ad.load().then(function () { return s.ad.show(); });
  }).catch(function (e) {
    s.loading = false;
    var code = ((e && (e.errCode || e.code)) | 0);
    /* 真机上 show() 失败不一定伴随 onError 回调 —— 两个路径都记一次，
     * 免得「审核中」被反复重试（这正是 v0.129 熔断要挡的场景）。 */
    if (HARD[code]) s.hardAt = Date.now();
    s.err = code || s.err;
    var f = s.cb; s.cb = null;
    if (f) f(false, why(e), code);
  });
}

/* 面板打开时预热「这一条」。
 * 四个入口四个位，启动时全拉会四条视频一起下、抢首屏带宽；
 * 现在只在玩家真正看得见按钮时拉，一次只拉一条。已建过的直接返回（实例里已 load）。 */
function warm(kind) {
  if (!hasUnit() || !supported()) return;
  var unit = unitOf(kind);
  if (unit) slotOf(unit);
}

/* 启动预热：只拉兜底位那一条（= 复活位，失败页最常用的入口）。
 * 其余三个位由 core 在面板打开时 warm()。 */
function preload() {
  if (!hasUnit() || !supported()) return;
  var unit = unitOf('');
  if (unit) slotOf(unit);
}

function showInterstitial() {
  var iv = ADS().interstitial || {};
  if (!iv.unitId || !wx.createInterstitialAd) return;
  if (!slots.__inter) {
    try { slots.__inter = wx.createInterstitialAd({ adUnitId: iv.unitId }); } catch (e) { slots.__inter = null; }
    if (slots.__inter) slots.__inter.onError(function () {});
  }
  if (!slots.__inter) return;
  try { slots.__inter.show().catch(function () {}); } catch (e) {}
}

function createAd() {
  var simFallback = !!(RW().devFallback && isDevtools());
  var api = {
    placeholder: false,       // v0.33：banner 已下线，此字段仅保留兼容（core 不再读取）
    interstitial: showInterstitial,
    preload: preload,
    warm: warm,               // v0.126：面板打开时按场景预热（四个入口四个位）
    /* v0.125：只有开发者工具里才允许「拉不到广告就退回模拟播放」，
     * 真机上是 false —— 没广告就不该发奖。 */
    simFallback: simFallback
  };
  /* rewarded 只在「配了广告位且微信支持」时才暴露：
   * 没配位时 core 检测到 env.ad.rewarded 不存在，会走模拟播放流程。 */
  Object.defineProperty(api, 'rewarded', {
    enumerable: true,
    get: function () { return (hasUnit() && supported()) ? showReward : undefined; }
  });
  return api;
}

module.exports = { createAd: createAd, preload: preload, warm: warm };
