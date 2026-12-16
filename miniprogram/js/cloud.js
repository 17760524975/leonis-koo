/* 方寸巧拼 · 云开发适配层（小程序端专用，浏览器/Node 端没有这个文件）
 *
 * 只做四件事，全部用回调、绝不抛异常：
 *   enabled()            有没有可用的云能力（配置了 envId + wx.cloud 存在）
 *   init(cb)             wx.cloud.init → 云函数 login（取 openid、建档、发昵称）
 *   load(cb)             拉云端存档 { sets: { saveKey: save } }
 *   save(payload, cb)    上行存档 + 顺手拿回我的名次
 *   rank(tab, cb)        全服榜（主线 = 通关数 / 连胜 = 连胜场次）
 *
 * 设计取舍：
 *   1. 登录用云开发的 openid：云函数里 cloud.getWXContext().OPENID 就是微信登录结果，
 *      等价于「wx.login 拿 code → 服务端 code2Session」，且不用自己管 AppSecret，
 *      客户端也拿不到 openid 的明文控制权（改包也换不出别人的档）。
 *   2. 昵称头像不在这里拿：真实微信资料要用户点授权按钮，交给 wxprofile.js；
 *      这里只负责把 `players` 里存的那一份（云端化名或玩家授权后的资料）传上去。
 *   3. 存档走云函数写库（saves 集合），客户端不直连数据库 —— 免得被改包伪造成绩。
 *   4. 云端失败一律降级：本地存档照玩，界面显示「未开启云同步」。
 */
'use strict';

var CONFIG = require('./config.js');

function createCloud() {
  var C = CONFIG.CLOUD || {};
  var FN = C.fn || 'player';
  var nick = '', openid = '', avatar = '', pSrc = 'auto', pAuth = false, lastErr = '';

  function hasCloud() {
    return typeof wx !== 'undefined' && !!wx.cloud && !!wx.cloud.callFunction;
  }
  function enabled() {
    return !!(C.enabled && C.envId && hasCloud());
  }
  /* v0.135：**先把 msg 截短，再跑正则**。
   * 旧写法是「跑完正则、最后才 slice(0,40)」—— e.errMsg 有时候是整段 HTML 错误页
   * 或几十 KB 的堆栈文本，几条 /a.*b|c.*d/i 在上面回溯，慢的时候会一路吃到
   * 「Maximum call stack size exceeded」；而工具的上报器再去序列化这个超长错误，
   * 又自己爆一次栈，最后控制台只剩「Stack overflow」，真正的报错内容全被吞掉。 */
  function errText(e) {
    var code = e && (e.errCode || e.errcode);
    var msg = String((e && (e.errMsg || e.message)) || '网络异常').slice(0, 300);
    if (code === -501000 || /env.*not.*exist|invalid env/i.test(msg)) return '云环境 ID 不对';
    if (/cloudfunction|FunctionName/i.test(msg)) return '云函数未部署';
    if (/collection.*not.*exist|DATABASE_COLLECTION_NOT_EXIST|Db or Table not exist/i.test(msg)) return '数据库集合未创建';
    if (/permission|PERMISSION_DENIED|权限/i.test(msg)) return '集合权限不放行';
    if (/timeout/i.test(msg)) return '网络超时';
    return String(msg).slice(0, 40);
  }
  /* v0.137：call 增加可选的「瞬态重试次数」。
   * 榜单是只读请求，失败多为云函数冷启动排队 / 弱网抖动 / 并发限流，
   * 重试一次就能拿到数据；旧版一次失败就弹「更新失败，显示上次数据」，
   * 用户体感是「点进去经常更新失败」。其他 action（尤其 save）默认不重试，
   * 避免重复写库。 */
  function call(action, payload, cb, retry) {
    cb = cb || function () {};
    if (!hasCloud()) { cb({ msg: '当前环境不支持云开发' }); return; }
    var data = { action: action }, k;
    for (k in (payload || {})) data[k] = payload[k];
    var tries = (retry | 0) + 1, used = 0, finished = false;
    function finish(err, res) {
      if (finished) return;
      finished = true;
      cb(err, res);
    }
    function later(fn) {
      if (typeof setTimeout === 'function') setTimeout(fn, 400);
      else fn();
    }
    function once() {
      used++;
      var fired = false;
      try {
        wx.cloud.callFunction({
          name: FN,
          data: data,
          success: function (res) {
            if (fired || finished) return;
            fired = true;
            var r = res && res.result;
            if (!r || r.ok === false) {
              var msg = (r && r.msg) || '云函数返回异常';
              if (used < tries) { later(once); return; }
              lastErr = msg;
              finish({ msg: msg });
              return;
            }
            finish(null, r);
          },
          fail: function (e) {
            if (fired || finished) return;
            fired = true;
            lastErr = errText(e);
            if (used < tries) { later(once); return; }
            /* v0.135：**不要把底层失败对象整个挂到 err 上**。
             * 旧写法 `raw: e` 让 wx 的回包（里面常带 request / context / 内部对象图，
             * 甚至是循环引用）跟着错误对象一路传进核心层；平时没人读它，但只要
             * 开发者工具/上报器对它做一次深序列化，就会「Maximum call stack size
             * exceeded」，把真正的报错信息盖掉（用户 12/13 的截图就是这一层）。
             * 只留两个标量，够排查、也一定能序列化。 */
            finish({ msg: lastErr, raw: { errCode: (e && (e.errCode || e.errcode)) || 0,
              errMsg: String((e && (e.errMsg || e.message)) || '').slice(0, 120) } });
          }
        });
      } catch (e) {
        if (fired) return;
        fired = true;
        if (used < tries) { later(once); return; }
        finish({ msg: String((e && e.message) || e) });
      }
    }
    once();
  }

  return {
    enabled: enabled,

    /* 登录 / 建档：返回 { openid, nick } */
    init: function (cb) {
      cb = cb || function () {};
      if (!enabled()) { cb({ msg: '未配置云环境' }); return; }
      try {
        wx.cloud.init({ env: C.envId, traceUser: true });
      } catch (e) {
        cb({ msg: 'wx.cloud.init 失败' });
        return;
      }
      call('login', {}, function (err, res) {
        if (err) { cb(err); return; }
        openid = res.openid || '';
        nick = res.nick || '';
        avatar = res.avatar || '';
        pSrc = res.src || 'auto';
        pAuth = !!res.auth;
        cb(null, { openid: openid, nick: nick, avatar: avatar, src: pSrc, auth: pAuth });
      });
    },

    /* 拉云端存档 */
    load: function (cb) {
      cb = cb || function () {};
      call('load', {}, function (err, res) {
        if (err) { cb(err); return; }
        cb(null, { sets: res.sets || {}, updatedAt: res.updatedAt || 0 });
      });
    },

    /* 上行存档（云端存档 + 名次数据一起写） */
    save: function (payload, cb) {
      cb = cb || function () {};
      call('sync', payload, function (err, res) {
        if (err) { cb(err); return; }
        if (res.nick) nick = res.nick;
        if (res.avatar !== undefined) avatar = res.avatar || '';
        if (res.src) pSrc = res.src;
        if (res.auth !== undefined) pAuth = !!res.auth;
        cb(null, { nick: nick, avatar: avatar, src: pSrc, auth: pAuth,
          me: res.me || null, nextResetAt: res.nextResetAt || 0,
          weekApplied: res.weekApplied || [] });
      });
    },

    /* 榜单（v0.65 页签序号变了）：
     *   0 全服榜（stars 为主，cleared 为次）  1 好友榜（走开放数据域，这里只回 note）
     *   2 本周榜（weekStars 为主）
     * nextResetAt / weekKey 原样透传给核心层：倒计时与「本周榜缓存分桶」都要用。 */
    /* v0.120：上线前清一次本账号的云端进度（config.DATA.epoch 变化时由 core 调）。
     * 失败不阻断启动 —— core 会把待办标记留着，下次启动再补。 */
    reset: function (cb) {
      cb = cb || function () {};
      if (!enabled()) { cb(null); return; }      // 没有云能力 = 本来就没有云端档
      call('reset', {}, function (err, res) {
        if (err) { cb({ msg: (err && err.msg) || '清档失败' }); return; }
        cb(null, res || {});
      });
    },

    rank: function (tab, cb) {
      cb = cb || function () {};
      if (tab === 1) {
        cb(null, { list: [], me: null, note: 'friend' });
        return;
      }
      /* v0.137：只读榜单失败自动重试一次（冷启动 / 弱网 / 并发限流大多是瞬态） */
      call('rank', { tab: tab }, function (err, res) {
        if (err) { cb(err); return; }
        cb(null, {
          list: res.list || [], me: res.me || null, note: res.note || '',
          nextResetAt: res.nextResetAt || 0, weekKey: res.weekKey || '',
          totalPlayers: res.totalPlayers || 0
        });
      }, 1);
    },

    /* ---------------- v0.111 邀请有礼（真邀请） ----------------
     * 四个薄封装，只做「云函数 action ↔ 回调」的翻译：
     *   inviteCode(cb)      我的邀请码 → cb(err, {code, count})
     *   inviteBind(code,cb) 我被好友邀请 → cb(err, {already, inviter, counted})
     *   inviteReport(cb)    我通关够了 → cb(err, {counted, need, have})
     *   inviteStat(cb)      我的战果     → cb(err, {count, pending, need})
     * 全部走 call()，失败只是 err —— core 那边据此显示「云服务未连接」而不是崩。 */
    inviteCode: function (cb) {
      call('ivcode', {}, function (err, res) {
        if (err) { cb && cb(err); return; }
        cb && cb(null, { code: res.code || '', count: res.count | 0 });
      });
    },
    inviteBind: function (code, cb) {
      call('ivbind', { code: code }, function (err, res) {
        if (err) { cb && cb(err); return; }
        cb && cb(null, { already: !!res.already, inviter: res.inviter || '',
          counted: !!res.counted, need: res.need | 0 });
      });
    },
    inviteReport: function (cb) {
      call('ivreport', {}, function (err, res) {
        if (err) { cb && cb(err); return; }
        cb && cb(null, { counted: !!res.counted, need: res.need | 0, have: res.have | 0 });
      });
    },
    inviteStat: function (cb) {
      call('ivstat', {}, function (err, res) {
        if (err) { cb && cb(err); return; }
        cb && cb(null, { count: res.count | 0, pending: res.pending | 0, need: res.need | 0 });
      });
    },

    /* 供设置页显示 */
    status: function () {
      return { nick: nick, openid: openid, avatar: avatar, src: pSrc, auth: pAuth, err: lastErr };
    }
  };
}

module.exports = { createCloud: createCloud };
