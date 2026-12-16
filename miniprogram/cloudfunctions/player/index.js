/* 方寸巧拼 · 云函数 player
 *
 * 一个函数管四件事（客户端按 action 调用）：
 *   login  建档 + 发昵称，返回 openid（客户端不落地 openid，只用于显示）
 *   load   拉我自己的存档（saves 集合，_id = openid）
 *   sync   上行存档 + 刷新榜单数据（players 集合）+ 结算本周星事件
 *   rank   榜单（v0.65：tab 0 全服 / 1 好友 / 2 本周；好友榜走开放数据域，这里只回 note）
 *
 * 集合约定（云开发控制台手动建，见 docs/v0.65-排行榜部署.md）：
 *   players  { _id, openid, nick, avatar, src, auth,
 *              stars, cleared, streak,            ← v0.18 起 streak = 历史最高连胜
 *              weekStars, weekCleared, weekKey,   ← v0.65 本周新增
 *              weekUids,                          ← v0.65 本周已计过的「关卡版本」，给 weekCleared 去重
 *              starsV, streakV, updatedAt }
 *   saves    { _id: openid, sets: { saveKey: save }, updatedAt, nick }
 *   starEvents { _id: openid|uid|rev|day, openid, uid, rev, day, stars, weekKey, ts }
 *                                          ← v0.65 周星去重表（_id 唯一 = 天然幂等）
 *
 * v0.65 排行榜口径（唯一来源 docs/v0.63-排行榜重设计规格.md）：
 *   全服榜 stars ↓ → cleared ↓ → updatedAt ↑
 *   本周榜 weekStars ↓ → streak ↓ → weekCleared ↓ → updatedAt ↑
 *   名次用复合条件 count 算（主值更高，或主值相等但次值更高），不能只按单字段数。
 *
 * 安全：
 *   - 客户端不直连数据库，全部走本函数（管理员权限），改包改不出假成绩；
 *   - openid 由 getWXContext() 取，客户端传什么都不认；
 *   - stars / cleared 有上限夹取；周星事件单条 1~3、单日 ≤60，超出直接拒绝；
 *   - sets 体积上限 200KB，超了拒收，防止有人拿存档当网盘。
 */
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;
const PLAYERS = 'players';
const SAVES = 'saves';
const SEVENTS = 'starEvents';
const INVITES = 'invites';           // v0.111：邀请关系表（_id = 被邀请人 openid）
const MAX_SETS_BYTES = 200 * 1024;
const MAX_NICK = 12;                 // 与 config.js PLAYER.nickMax 一致
/* v0.130：**上限必须跟着题库走**。当前两套题库合计 103 关
 *（tangram7 67 + tangram4 36）→ 满星 309。旧的 300 是按 93 关写的，
 * 会把满星玩家的星数夹掉 9 颗：好友榜 KV 写的是本地真值 309、
 * 全国榜却是夹过的 300 —— 同一个人两榜对不上，用户 12/13 说的
 * 「好友榜拉取的数据都比全国榜多」就是这条（越靠前的玩家越明显）。
 * 现在 330 = 309 + 7 关余量；清关 120 > 103，暂不用动。 */
const MAX_STARS = 330;
const MAX_CLEARED = 120;
const WEEK_DAY_MAX = 60;             // 单日周星增量上限（防刷）
/* v0.123：本地周账本兜底的上限。103 关 × 3 = 309，留余量到 420；
 * 周榜一个人一周不可能超这个数。 */
const WEEK_MAX = 420;
/* v0.130：全服榜返回条数。旧版固定 20 条 —— 玩家人数上来之后「全国榜」
 * 只翻得到 20 个人，好友榜却能把整份好友列表滚完，于是被读成
 * 「全国榜记录数据不全」。现在 100 条（查询取 150 条再在函数内排稳），
 * 客户端 config.RANK.topN 与这里是同一个数（verify_v130 会比对）。 */
const TOP_N = 100;
const TOP_FETCH = 150;
const TZ = 8 * 3600 * 1000;          // 北京时间

function nickOf(openid) {  /* 稳定化名：openid 做个简单的字符串哈希 → 巧手 + 4 位。
   * 这是「没授权微信资料」时的默认身份：稳定、唯一、零权限、不打扰玩家。 */
  let h = 5381;
  for (let i = 0; i < openid.length; i++) h = ((h * 33) ^ openid.charCodeAt(i)) >>> 0;
  return '巧手' + String(h % 10000).padStart(4, '0');
}

/* ---- 玩家资料的清洗（客户端给的字符串一律不可信） ---- */
function cleanNick(s) {
  return String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_NICK);
}
function cleanAvatar(s) {
  let v = String(s == null ? '' : s).trim().slice(0, 300);
  /* v0.135：**老账号的微信头像 URL 是 http://thirdwx.qlogo.cn/…**。
   * 旧版只收 https，于是这些玩家授权过的头像在第一次上行时就被洗成 ''，
   * 全国榜 / 本周榜上他们永远是首字头像 —— 用户 12/13「很多玩家没有微信头像」
   * 的一大来源，不是玩家没授权。
   * qlogo 两种协议都通，这里统一升级成 https 再存（小游戏也只允许 https 加载）。 */
  if (/^http:\/\//i.test(v)) v = 'https://' + v.slice(7);
  return /^https:\/\/[^\s]+$/i.test(v) ? v : '';
}
function cleanSrc(s) {
  return ['wx', 'custom', 'auto'].indexOf(s) >= 0 ? s : 'auto';
}

/* ---------------- v0.111 邀请有礼（真邀请） ----------------
 * 之前的「好友通关 4 关」是客户端本地 60 秒模拟（用户 12/8 指出是假的）。
 * 真口径的三条不变量：
 *   ① 一人只能被绑一次（invites._id = 被邀请人 openid，天然唯一）；
 *   ② 计数只能 0→1（条件更新 counted:0 → 1，更新到 0 条就不加人数）；
 *   ③ 判定用**服务端**的进程内成绩（players.cleared），不信客户端传的值。
 * 码是 openid 派生的 6 位串，不含 openid 本身；撞码就加盐重派生。 */
const NEED_CLEARED = 4;
const IV_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // 去掉 I/O/0/1 这些易混字符

function ivCodeOf(seed) {
  let h1 = 5381, h2 = 52711;
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i);
    h1 = ((h1 * 33) ^ c) >>> 0;
    h2 = ((h2 * 31) + c * 7) >>> 0;
  }
  let out = '';
  let x = (h1 ^ (h2 << 1)) >>> 0;
  for (let i = 0; i < 6; i++) {
    out += IV_ALPHABET[x % IV_ALPHABET.length];
    x = Math.floor(x / IV_ALPHABET.length) ^ ((h2 >>> (i * 3)) & 0xff);
  }
  return out;
}

/* 取（没有就生成）我的邀请码。撞码最多重试 4 次，每次加盐。 */
async function ensureIvCode(p) {
  if (p.ivCode) return p.ivCode;
  let code = '';
  for (let i = 0; i < 5; i++) {
    const c = ivCodeOf(p.openid + (i ? '#' + i : ''));
    const dup = await db.collection(PLAYERS).where({ ivCode: c }).limit(1).get();
    if (!dup.data.length) { code = c; break; }
  }
  if (!code) code = ivCodeOf(p.openid + '#x');
  await db.collection(PLAYERS).doc(p._id).update({ data: { ivCode: code } });
  return code;
}


/* ---------------- v0.65 周口径 ---------------- */
/* ISO 周（UTC+8）。必须与客户端 core.weekKeyCN 同算法，否则跨周判定会差一周。 */
function weekKeyOf(ts) {
  const d = new Date(ts + TZ);
  const day = d.getUTCDay() || 7;
  const thu = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 4 - day));
  const y0 = Date.UTC(thu.getUTCFullYear(), 0, 1);
  const wk = Math.ceil(((thu - y0) / 86400000 + 1) / 7);
  return thu.getUTCFullYear() + '-W' + String(wk).padStart(2, '0');
}
/* 北京时间「下周一 00:00」的毫秒值（客户端拿它做倒计时） */
function nextResetAt(ts) {
  const d = new Date(ts + TZ);
  const day = d.getUTCDay() || 7;
  const mondayShift = 8 - day;                       // 周一(1) → +7，周日(7) → +1
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + mondayShift) - TZ;
}
function dayKeyCN(ts) {
  const d = new Date(ts + TZ);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') +
    '-' + String(d.getUTCDate()).padStart(2, '0');
}

async function getPlayer(openid) {
  const r = await db.collection(PLAYERS).where({ openid }).limit(1).get();
  return r.data.length ? r.data[0] : null;
}

async function ensurePlayer(openid) {
  const p = await getPlayer(openid);
  if (p) return p;
  const now = Date.now();
  const doc = {
    openid, nick: nickOf(openid), avatar: '', src: 'auto', auth: false,
    stars: 0, cleared: 0, streak: 0,
    invites: 0, ivCode: '',          // v0.111：有效邀请人数 / 我的邀请码（首取时生成）
    weekStars: 0, weekCleared: 0, weekKey: weekKeyOf(now), weekUids: [],
    starsV: 1, streakV: 2, updatedAt: now
  };
  const add = await db.collection(PLAYERS).add({ data: doc });
  doc._id = add._id;
  return doc;
}

/* 周切换：weekKey 不一致 → 先把周字段归零落库（主榜字段一律不动）。
 * 返回归一化后的 player（调用方拿去算名次）。 */
async function rollWeek(p, now) {
  const wk = weekKeyOf(now);
  if (p.weekKey === wk) return p;
  const data = { weekStars: 0, weekCleared: 0, weekKey: wk, weekUids: [] };
  try { await db.collection(PLAYERS).doc(p._id).update({ data }); } catch (e) { /* 下个人再试 */ }
  return Object.assign({}, p, data);
}

/* v0.65：结算一条周星事件。
 * 去重键 openid|uid|rev|day —— 同一关（同版本）同一天只记最高星级一次。
 * 返回 { delta, fresh, known }：
 *   delta = 本次新增的星数
 *   fresh = 这一关版本本周第一次计
 *   known = 这条事件**已经入账**（本次新写 or 之前就有同分/更高分的记录）
 *          —— v0.120 加。客户端拿它按回执清上报队列：之前只有 delta>0 才算
 *          「可清」，于是「重复上报 / 当天同星再打一次」的事件永远清不掉，
 *          每次同步都白带 40 条上去。 */
async function applyWeekEvent(openid, ev, wk) {
  const uid = String(ev.uid == null ? '' : ev.uid).slice(0, 40);
  const rev = Math.max(0, Math.min(999, ev.rev | 0));
  const day = String(ev.day == null ? '' : ev.day).slice(0, 10);
  const stars = ev.stars | 0;
  if (!uid || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return { delta: 0, fresh: false, known: false };
  if (stars < 1 || stars > 3) return { delta: 0, fresh: false, known: false };
  /* v0.107：原写法 `day !== dayKeyCN(Date.now())` 只认**当天**事件。
   * 玩家通关后云同步有 3.5s 节流 + 弱网重试，事件经常隔天才到；
   * 一到第二天，weekQ 里所有旧事件全被这里丢弃 → weekStars 永远 0
   * → 本周榜 `where({weekStars:_.gt(0)})` 一条都查不到（用户说的「数据一直出不来」）。
   * 改成「事件日期必须落在这同一个 ISO 周内」：
   *   · 本周内任意一天补报都算（跨天/弱网/重试都能上榜）；
   *   · 上周的事件仍一律拒绝（weekKey 由事件日期算，和当前 wk 比对）；
   *   · 去重键仍是 openid|uid|rev|day，重复上报幂等，刷不出额外星。 */
  if (weekKeyOf(Date.parse(day + 'T12:00:00+08:00')) !== wk) return { delta: 0, fresh: false, known: false };

  const _id = openid + '|' + uid + '|' + rev + '|' + day;
  const row = { _id, openid, uid, rev, day, stars, weekKey: wk, ts: Date.now() };
  let prev = 0;
  try {
    const cur = await db.collection(SEVENTS).doc(_id).get();
    /* v0.119 真 bug：这里原来是「get 没抛错就当文档存在」。
     * 服务端 SDK 查不存在的记录不抛错，返回 data 为 null —— 于是 existed=true，
     * 下面走 update，而 update 一条不存在的记录必然失败，又被 catch 吞成 delta 0。
     * 结果每条周星事件的第一次写入都失败，weekStars 永远是 0，
     * 本周榜 `where({ weekStars: _.gt(0) })` 一条都查不到
     *（用户 12/10：「本周榜刷过了一直没有人上榜」）。这就是根因 ——
     * 与跨周无关，与去重无关，与客户端上报也无关。 */
    prev = (cur && cur.data && cur.data.stars) || 0;
  } catch (e) { prev = 0; }
  /* 这一条已经有同分或更高分的记录了 —— 对客户端来说是「已入账」，可以清队列 */
  if (stars <= prev) return { delta: 0, fresh: false, known: prev > 0 };
  const delta = stars - prev;

  /* doc().set() 就是 upsert：有则覆盖、无则创建。一条语句替掉 add/update 两个分支，
   * 不存在的记录再也不会掉进 update。 */
  try {
    await db.collection(SEVENTS).doc(_id).set({ data: row });
  } catch (e) {
    /* 集合没建过（云开发的集合要在控制台建，SDK 不会自动建）：
     * 建一次再写，别让整周的周星全部丢掉。建失败就当这次没写成，
     * 客户端按回执把事件留着，下次上行再补（幂等）。 */
    try {
      await db.createCollection(SEVENTS);
      await db.collection(SEVENTS).doc(_id).set({ data: row });
    } catch (e2) {
      return { delta: 0, fresh: false, known: false };   // 写不进去就不加星（宁可少算，不能多算）
    }
  }
  return { delta, fresh: prev === 0, known: true };
}

/* ---------------- 榜单 ---------------- */
const TAB_SPEC = {
  /* [主键, 次键, 三键] —— 排序与复合名次都按这张表走 */
  0: { v: 'stars', v2: 'cleared', v3: null },
  /* v0.123：本周榜原来是「周星↓ 连胜↓ 周关」，次键用连胜很奇怪 ——
   * 连胜是历史值，和本周无关，同周星的人被一个跟本周无关的数排开。
   * 改成「周星↓ 周通关↓ 连胜↓」：先看本周拿了几颗星，再
   * 看本周通了几个关（同星数时关多的在前面），最后才用连胜兜底。 */
  2: { v: 'weekStars', v2: 'weekCleared', v3: 'streak' }
};

/* v0.130：brief=true 时**不取列表**，只算「我第几名」。
 * `sync` 每次通关都要拿 me.rank，而它不需要那 100 条 —— 榜单条数从 20 提到 100 后，
 * 每次上行都白读 150 条文档（按流量/耗时都亏）。brief 只走两条 count。
 *
 * v0.137：本周榜的所有查询都带上 `weekKey = 当前周`。
 * 旧版只筛 `weekStars > 0`，而 weekStars 只有玩家自己 sync / 点开本周榜时才归零；
 * 新的一周里那些没上线的人，上一周的分数还留在库里 → 榜上依旧是上周排名。
 * 「谁该清零」不该靠逐人登录：排行榜本身就是按周分桶读的。 */
async function rankOf(openid, tab, player, brief, wk) {
  const spec = TAB_SPEC[tab] || TAB_SPEC[0];
  const field = spec.v, f2 = spec.v2;
  const weekWhere = tab === 2 ? { weekKey: wk || weekKeyOf(Date.now()) } : {};
  let list = [];
  /* v0.122：查询失败原来是**静默吞掉**（catch 里 list = []）。
   * 于是「索引没建 / 字段类型不对 / 权限」在界面上长得和「真的没人上榜」一模一样，
   * 本周榜空了三版都说不清是哪一种。现在把 errMsg 带回给客户端显示。 */
  let note = '';
  if (!brief) try {
    /* 云数据库的多字段 orderBy 逐级生效，但同分时仍可能乱序 →
     * 取回 TOP_FETCH 条在函数内再排一次，保证展示顺序与名次算法完全一致。 */
    const r = await db.collection(PLAYERS)
      .where(Object.assign({}, weekWhere, { [field]: _.gt(0) }))
      .orderBy(field, 'desc')
      .orderBy(f2, 'desc')
      .limit(TOP_FETCH)
      .get();
    const rows = r.data.sort((a, b) => {
      if ((b[field] | 0) !== (a[field] | 0)) return (b[field] | 0) - (a[field] | 0);
      if ((b[f2] | 0) !== (a[f2] | 0)) return (b[f2] | 0) - (a[f2] | 0);
      if (spec.v3 && (b[spec.v3] | 0) !== (a[spec.v3] | 0)) return (b[spec.v3] | 0) - (a[spec.v3] | 0);
      return (a.updatedAt | 0) - (b.updatedAt | 0);      // 同分早到者靠前
    });
    list = rows.slice(0, TOP_N).map(p => {
      const item = {
        nick: p.nick || nickOf(p.openid),
        avatar: p.avatar || '',
        v: p[field] | 0,
        v2: p[f2] | 0,
        me: p.openid === openid
      };
      if (spec.v3) item.v3 = p[spec.v3] | 0;
      return item;
    });
  } catch (e) {
    list = [];
    note = '查询失败：' + String((e && e.message) || e).slice(0, 60);
  }

  /* 名次 = 主值更高的人数 + 主值相等但次值更高的人数 + 1（复合条件，不能只数主值） */
  const mv = player[field] | 0, m2 = player[f2] | 0;
  let rank = 1, above = 0;
  try {
    if (mv > 0) {
      const g1 = await db.collection(PLAYERS)
        .where(Object.assign({}, weekWhere, { [field]: _.gt(mv) })).count();
      rank = g1.total + 1;
      above = g1.total;
      if (m2 > 0) {
        const g2 = await db.collection(PLAYERS)
          .where(Object.assign({}, weekWhere, { [field]: _.eq(mv), [f2]: _.gt(m2) })).count();
        rank += g2.total;
        above += g2.total;
      }
    } else {
      /* 还没上榜：排在所有上榜者之后 */
      const g0 = await db.collection(PLAYERS)
        .where(Object.assign({}, weekWhere, { [field]: _.gt(0) })).count();
      rank = g0.total + 1;
      above = g0.total;
    }
  } catch (e) { rank = brief ? 0 : list.length + 1; }

  let totalPlayers = 0;
  if (!brief) {
    try {
      /* v0.137：没上榜时 g0 就是「本周上榜人数」，直接复用，少一次 count：
       * 榜单打开每次少一轮数据库往返，弱网下少一个超时点。 */
      totalPlayers = mv > 0
        ? (await db.collection(PLAYERS)
            .where(Object.assign({}, weekWhere, { [field]: _.gt(0) })).count()).total
        : above;
    } catch (e) { totalPlayers = list.length; }
  }

  const me = {
    nick: player.nick, avatar: player.avatar || '',
    v: mv, v2: m2, rank
  };
  if (spec.v3) me.v3 = player[spec.v3] | 0;
  return { list, me, totalPlayers, note };
}

/* v0.124：**一键补齐集合**。
 * 云环境被回收重建 / 首次部署到新环境时，players、saves、invites 可能根本不存在，
 * 而旧版只在 starEvents 里临场建过一次 —— 结果就是「函数部署成功，一调就报错」，
 * 客户端只会显示「未开启云同步」，玩家完全看不出是表没建。
 * 现在每个实例第一次调用时把四个集合并行补一遍：已存在的会报 -501001，静默忽略；
 * 只跑一次（进程级），之后的调用零开销。 */
let COLL_DONE = false;
async function ensureCollections() {
  if (COLL_DONE) return;
  COLL_DONE = true;
  await Promise.all([PLAYERS, SAVES, SEVENTS, INVITES].map(async (n) => {
    try { await db.createCollection(n); } catch (e) { /* 已存在 / 无权限：忽略 */ }
  }));
}

exports.main = async (event, context) => {
  const { OPENID, APPID } = cloud.getWXContext();
  if (!OPENID) return { ok: false, msg: '拿不到 openid（请在微信客户端内打开）' };
  const action = event.action || 'login';
  const now = Date.now();

  try {
    await ensureCollections();
    if (action === 'login') {
      const p = await ensurePlayer(OPENID);
      return {
        ok: true, openid: OPENID, appid: APPID,
        nick: p.nick, avatar: p.avatar || '', src: p.src || 'auto', auth: !!p.auth
      };
    }

    if (action === 'profile') {
      /* 授权成功 / 改完昵称：只更新 players 里的资料，不碰存档（轻量、幂等）。
       * 前端平时走 sync 一起带，这个分支留给「只想改名」的场景与联调。 */
      const p = await ensurePlayer(OPENID);
      const data = {};
      const nk = cleanNick(event.nick);
      if (nk) data.nick = nk;
      /* v0.135：同上 —— 空 avatar 不清空已有值（清空只能由重新授权覆盖） */
      if (event.avatar !== undefined) {
        const av = cleanAvatar(event.avatar);
        if (av) data.avatar = av;
      }
      if (event.src) data.src = cleanSrc(event.src);
      if (event.auth !== undefined) data.auth = !!event.auth;
      data.updatedAt = now;
      await db.collection(PLAYERS).doc(p._id).update({ data });
      const fresh = await getPlayer(OPENID);
      return {
        ok: true, nick: fresh.nick, avatar: fresh.avatar || '',
        src: fresh.src || 'auto', auth: !!fresh.auth
      };
    }

    if (action === 'load') {
      try {
        const r = await db.collection(SAVES).doc(OPENID).get();
        return { ok: true, sets: (r.data && r.data.sets) || {}, updatedAt: (r.data && r.data.updatedAt) || 0 };
      } catch (e) {
        return { ok: true, sets: {}, updatedAt: 0 };   // 首次进入没有档，正常
      }
    }

    /* ---------------- v0.120 上线前清档（只清自己这一侧） ----------------
     * 客户端在新数据纪元第一次启动时调它（config.DATA.epoch）。
     * 清的是：saves（存档）/ starEvents（周星去重表）/ invites（邀请关系）
     *        + players 里的进度字段归零（榜单立刻不再显示测试期的成绩）。
     * 幂等：重复调用没有副作用（删不存在的文档不报错，字段本来就是 0）。
     * 只清本账号 —— 全库清空是运营动作，在云开发控制台点一下更快，
     * 也避免一个客户端就能抹掉所有人的档案。 */
    if (action === 'reset') {
      const p = await ensurePlayer(OPENID);
      let cleaned = 0;
      try { await db.collection(SAVES).doc(OPENID).remove(); cleaned++; } catch (e) { /* 没有档 */ }
      try { await db.collection(SEVENTS).where({ openid: OPENID }).remove(); cleaned++; } catch (e) { /* 没有事件 / 集合没建 */ }
      try { await db.collection(INVITES).doc(OPENID).remove(); cleaned++; } catch (e) { /* 没有邀请关系 */ }
      try {
        await db.collection(PLAYERS).doc(p._id).update({
          data: {
            stars: 0, cleared: 0, streak: 0, starsV: 1, streakV: 2,
            weekStars: 0, weekCleared: 0, weekKey: weekKeyOf(now), weekUids: [],
            invites: 0, ivBy: '', ivBoundAt: 0, updatedAt: now
          }
        });
      } catch (e) {
        return { ok: false, msg: String((e && e.message) || e).slice(0, 80) };
      }
      return { ok: true, cleaned };
    }

    if (action === 'sync') {
      const sets = event.sets || {};
      const stats = event.stats || {};
      if (JSON.stringify(sets).length > MAX_SETS_BYTES) return { ok: false, msg: '存档过大' };

      let p = await ensurePlayer(OPENID);
      p = await rollWeek(p, now);

      /* v0.18：三项都是「只增不减」的进度量，取 max 而不是直接覆盖。
       * 换设备登录、旧版本客户端晚到的上行，都不会把成绩改小。
       * streak 语义 = 历史最高连胜（榜单口径），失败不影响它。
       * v0.130：上限改为跟随题库（103 关 → 309 星；MAX_STARS 留到 330）。 */
      const stars = Math.max(p.stars | 0,
        Math.max(0, Math.min(MAX_STARS, stats.stars | 0)));
      const cleared = Math.max(p.cleared | 0,
        Math.max(0, Math.min(MAX_CLEARED, stats.cleared | 0)));
      /* 口径迁移：老数据的 streak 是「当前连胜」，还被重玩刷过，数值不可信。
       * streakV 为 0 的行第一次上行时直接按新口径覆盖一次，之后才走 max。 */
      const sent = Math.max(0, Math.min(9999, stats.streak | 0));
      const streak = (p.streakV | 0) >= 2 ? Math.max(p.streak | 0, sent) : sent;

      /* ---------- v0.65 周星事件 ---------- */
      const wk = weekKeyOf(now);
      let weekStars = p.weekStars | 0;
      let weekCleared = p.weekCleared | 0;
      const weekUids = Array.isArray(p.weekUids) ? p.weekUids.slice(0, 200) : [];
      let dayGain = 0;
      const weekApplied = [];                       // v0.107：回执给客户端，按实际入账清队列
      const evs = Array.isArray(stats.weekEvents) ? stats.weekEvents.slice(0, 40) : [];
      for (let i = 0; i < evs.length; i++) {
        const ev = evs[i] || {};
        const r = await applyWeekEvent(OPENID, ev, wk);
        /* v0.120：known 也算入账 —— 回执要覆盖「这次新写」和「早就写过」两种，
         * 否则重复上报的事件永远清不掉（客户端每次同步都白带 40 条）。 */
        if (r.known) weekApplied.push(String(ev.uid) + '|' + (ev.rev | 0) + '|' + String(ev.day));
        if (r.delta > 0) {
          weekStars += r.delta;
          dayGain += r.delta;
          if (r.fresh) {
            const tag = String(ev.uid) + '#' + (ev.rev | 0);
            if (weekUids.indexOf(tag) < 0) {
              weekUids.push(tag);
              weekCleared += 1;
            }
          }
        }
      }
      /* 防刷：单日周星增量上限 60（一整周 93 关 × 3 的日分布远小于它） */
      if (dayGain > WEEK_DAY_MAX) {
        weekStars = Math.max(p.weekStars | 0, weekStars - (dayGain - WEEK_DAY_MAX));
      }

      /* ---------- v0.123 本地周账本兜底 ----------
       * 事件是「逐条入账」的：只要有一条在弱网重试、集合未建、跨周边界上被丢掉，
       * 云端就会永久比本地少（客户端已按回执把那条事件清了，不会重发）。
       * 玩家看到的就是「本周榜记着我有 N 星，可榜上没有我」—— 用户 12/10 第四次反馈。
       * 客户端这次把**本地账本绝对值**一起发上来，这里取 max 当兜底：
       *   · 事件仍然照旧入账（去重、幂等、跨周拒收都不变）；
       *   · 绝对值只做**下限**，永远不会把已有成绩改小；
       *   · 上限 WEEK_MAX（103 + 36 关 × 3），星数不超过周通关数 × 3。
       * 客户端本来就能改存档刷星（榜单历来认客户端成绩），所以这不降低防刷强度。 */
      const wkAbs = Math.max(0, Math.min(WEEK_MAX, stats.weekStars | 0));
      const wcAbs = Math.max(0, Math.min(MAX_CLEARED, stats.weekCleared | 0));
      if (wcAbs > weekCleared) weekCleared = wcAbs;
      if (wkAbs > weekStars) weekStars = wkAbs;
      if (weekCleared > 0 && weekStars > weekCleared * 3) weekStars = weekCleared * 3;

      if (weekUids.length > 200) weekUids.length = 200;

      /* v0.14：昵称头像跟着存档一起上行（一次往返，不额外加请求） */
      const prof = event.profile || {};
      let nick = p.nick || nickOf(OPENID);
      let avatar = p.avatar || '';
      let src = p.src || 'auto';
      let auth = !!p.auth;
      const pn = cleanNick(prof.nick);
      if (pn) nick = pn;
      /* v0.135：**空头像不许覆盖已有头像**。
       * 旧写是 `if (prof.avatar !== undefined) avatar = cleanAvatar(prof.avatar)`，
       * 而客户端每次上行都会带 `avatar: meAvatarUrl()`——玩家这台设备一时读不到
       * 微信资料（未授权 / 静默接口被收口 / 换设备还没 restore）时它就是个空串，
       * 一次上行就把云端存着的好头像抹成 ''。头像一旦被抹，除非重新授权，
       * 否则榜单上永远是首字 —— 这也是「很多人没头像」的另一半原因。 */
      if (prof.avatar !== undefined) {
        const av = cleanAvatar(prof.avatar);
        if (av) avatar = av;
      }
      if (prof.src) src = cleanSrc(prof.src);
      if (prof.auth !== undefined) auth = !!prof.auth;

      const upd = {
        stars, cleared, streak, streakV: 2, starsV: 1,
        weekStars, weekCleared, weekKey: wk, weekUids,
        nick, avatar, src, auth, updatedAt: now
      };
      await db.collection(PLAYERS).doc(p._id).update({ data: upd });
      try {
        await db.collection(SAVES).doc(OPENID).set({
          data: { openid: OPENID, nick, sets, updatedAt: now }
        });
      } catch (e) {
        /* saves 文档可能不存在导致 set 失败：补一次 add */
        try {
          await db.collection(SAVES).add({ data: { _id: OPENID, openid: OPENID, nick, sets, updatedAt: now } });
        } catch (e2) { /* 忽略：下次再来 */ }
      }
      const merged = Object.assign({}, p, upd);
      /* v0.130：只要名次，不取列表（每次通关上行都省下 150 条文档的读取） */
      const rk = await rankOf(OPENID, 0, merged, true, wk);
      return {
        ok: true, nick, avatar, src, auth,
        me: { nick, avatar, v: stars, v2: cleared, rank: rk.me.rank },
        week: { weekStars, weekCleared, weekKey: wk, nextResetAt: nextResetAt(now) },
        weekResetAt: nextResetAt(now), weekApplied
      };
    }

    if (action === 'rank') {
      const tab = event.tab | 0;
      if (tab === 1) {
        /* 好友榜要开放数据域（wx.getFriendCloudStorage），云开发拿不到好友关系，
         * 返回 note 让前端显示正确文案。 */
        return { ok: true, list: [], me: null, note: 'friend',
          nextResetAt: nextResetAt(now), weekKey: weekKeyOf(now) };
      }
      let p = await ensurePlayer(OPENID);
      const wk = weekKeyOf(now);
      if (tab === 2) p = await rollWeek(p, now);      // 周榜先做周切换再排
      const rk = await rankOf(OPENID, tab, p, false, wk);
      return {
        ok: true, list: rk.list, me: rk.me,
        /* v0.122：把查询错误（索引/字段/权限）带回界面，别和「真的没人上榜」混在一起 */
        note: rk.note || '',
        totalPlayers: rk.totalPlayers,
        nextResetAt: nextResetAt(now), weekKey: weekKeyOf(now)
      };
    }

    /* ---------------- v0.111 邀请有礼（四个 action） ---------------- */

    /* 我的邀请码 + 我邀请到的人数（分享前要先拿到码） */
    if (action === 'ivcode') {
      const p = await ensurePlayer(OPENID);
      const code = await ensureIvCode(p);
      return { ok: true, code, count: p.invites | 0 };
    }

    /* 我被邀请了：用好友的码建关系。幂等、防自邀、不许重复绑到别人名下。 */
    if (action === 'ivbind') {
      const code = String(event.code || '').trim().toUpperCase().slice(0, 12);
      if (!/^[0-9A-Z]{4,12}$/.test(code)) return { ok: false, msg: '邀请码格式不对' };
      const me = await ensurePlayer(OPENID);
      /* 已绑过就原样返回（不允许换绑 —— 否则可以反复刷别人的邀请） */
      try {
        const old = await db.collection(INVITES).doc(OPENID).get();
        if (old && old.data) {
          return { ok: true, already: true, counted: !!old.data.counted };
        }
      } catch (e) { /* 不存在，继续 */ }
      if (me.ivCode === code) return { ok: false, msg: '不能邀请自己' };
      const q = await db.collection(PLAYERS).where({ ivCode: code }).limit(1).get();
      if (!q.data.length) return { ok: false, msg: '邀请码已失效' };
      const inviter = q.data[0];
      if (inviter.openid === OPENID) return { ok: false, msg: '不能邀请自己' };
      try {
        await db.collection(INVITES).add({
          data: { _id: OPENID, inviter: inviter.openid, code, ts: now, counted: 0 }
        });
      } catch (e) {
        /* 并发两次绑定：_id 冲突 = 已经有关系了，按成功返回即可 */
        return { ok: true, already: true };
      }
      await db.collection(PLAYERS).doc(me._id).update({
        data: { ivBy: inviter.openid, ivBoundAt: now, updatedAt: now }
      });
      return { ok: true, inviter: inviter.nick || '', need: NEED_CLEARED };
    }

    /* 我（被邀请人）通关够了：把自己的这一票计入邀请者。幂等。 */
    if (action === 'ivreport') {
      const me = await ensurePlayer(OPENID);
      let inv = null;
      try { inv = (await db.collection(INVITES).doc(OPENID).get()).data; } catch (e) { inv = null; }
      if (!inv) return { ok: true, counted: 0, msg: '没有邀请关系' };
      if (inv.counted) return { ok: true, counted: 1, msg: '已计入' };
      /* 判定用服务端的 cleared（sync 时 max 上来的那个值），客户端说什么都不算 */
      if ((me.cleared | 0) < NEED_CLEARED) {
        return { ok: true, counted: 0, need: NEED_CLEARED, have: me.cleared | 0 };
      }
      /* 条件更新：只有 counted 还是 0 才置 1 —— 并发两次只有一次能拿到 updated=1 */
      const up = await db.collection(INVITES)
        .where({ _id: OPENID, counted: 0 })
        .update({ data: { counted: 1, countedAt: now } });
      const hit = (up && up.stats && up.stats.updated) | 0;
      if (!hit) return { ok: true, counted: 1, msg: '已计入' };
      await db.collection(PLAYERS).where({ openid: inv.inviter }).update({
        data: { invites: _.inc(1), updatedAt: now }
      });
      return { ok: true, counted: 1 };
    }

    /* 我的邀请战果：真实人数 + 还在闯关的人数 */
    if (action === 'ivstat') {
      const p = await ensurePlayer(OPENID);
      let pending = 0;
      try {
        pending = (await db.collection(INVITES)
          .where({ inviter: OPENID, counted: 0 }).count()).total | 0;
      } catch (e) { pending = 0; }
      return { ok: true, count: p.invites | 0, pending, need: NEED_CLEARED };
    }

    return { ok: false, msg: '未知 action: ' + action };
  } catch (e) {
    return { ok: false, msg: String((e && e.message) || e).slice(0, 120) };
  }
};
