/* 方寸巧拼 · 广告适配层（小程序端）
 *
 * v0.125：流量主已开通，激励视频接真实广告。
 *   rewarded     激励视频：复活 / 提示 / 结算×5 / 领体力（看完才发奖，isEnded）
 *   interstitial 插屏：每 N 关弹一次（可选，没配就不弹）
 *
 * 设计要点：
 *   1. 一个广告位可以给多个场景共用（复活+奖励加倍位就是这么用的）。
 *      想按场景看分渠道数据，就在 config.ADS.rewarded.units 里给某个场景单独填位 ID，
 *      留空的场景自动落回 unitId。
 *   2. 同一个 unitId **只创建一个实例**（微信要求复用；重复 create 会拿到独立实例，
 *      onClose 串台）。实例按 unitId 缓存在模块级，多次 createAd() 共享。
 *   3. 创建后立刻 load() 一条 —— 首次点「看视频」不用等三秒。
 *   4. onError 把错误码翻成人话（1004 无填充 / 1005 审核中 / 1008 已关闭…），
 *      方便定位「是后台没生效还是网络没通」。
 *   5. 开发者工具里没有真实填充，config 允许时退回模拟播放（simFallback）；
 *      真机恒 false —— 否则没广告也白送奖励。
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

function slotOf(unitId) {
  if (slots[unitId]) return slots[unitId];
  var s = { ad: null, cb: null, loading: false, err: 0 };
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
  if (s.loading) { cb(false, '广告加载中'); return; }
  s.loading = true;
  s.cb = cb;
  s.ad.show().catch(function () {
    /* 首次没缓存：load 之后再 show */
    return s.ad.load().then(function () { return s.ad.show(); });
  }).catch(function (e) {
    s.loading = false;
    var f = s.cb; s.cb = null;
    if (f) f(false, why(e), ((e && (e.errCode || e.code)) | 0));
  });
}

/* 启动预热：把默认位那条广告先拉到本地缓存。 */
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

module.exports = { createAd: createAd, preload: preload };
