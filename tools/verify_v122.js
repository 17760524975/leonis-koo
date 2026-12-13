/* v0.122 专项验收：好友榜「被放大」的根因 + 本周榜空榜可诊断
 *
 * 用户 12/10 真机第二次反馈：
 *   ① 「好友榜里面的排名还是被放大了一样」——奖牌巨大、头像压成宽条、
 *      右侧星数整列消失、昵称在行中间被切断。
 *   ② 「本周榜还是没有出排名」——换了云函数还是没有。
 *
 * ① 的根因：子域**相信** sharedCanvas 就是自己请求的尺寸，按 cfg.k 设变换。
 *    真机上基础库会把这块画布改成别的尺寸（跟着主画布比例走），
 *    于是「按 2 倍画、画布只有 1 倍大」→ 贴回主域后横向拉大、纵向压扁。
 *    本版按**读回的真实尺寸**铺满画布（sx/sy），主域再把整块画布贴进请求矩形，
 *    两个缩放正好抵消 —— 画布多大都不再变形。另外 k 取整，避免小数尺寸每帧重设。
 *
 * ② 的根因有两个，都在「没声音」上：
 *    · friendrank.show() **漏发 reload** —— 「再点一次页签重试」这条唯一自救路径
 *      从来没生效过（子域收到 undefined，1.5s 冷却期内的重试全是空点）；
 *    · 云函数 rankOf 查询失败时 `catch { list = [] }` 静默吞掉 —— 索引缺失 / 字段
 *      类型 / 权限，在界面上和「真的没人上榜」一模一样。
 *    本版把 reload 转发下去，把查询错误经 note 带回界面，并把空榜文案写清
 *    「你本周 N 星 / 周一 00:00 清零」。
 *
 * 云函数部分不再只做源码正则断言 —— tools/lib/wxcloud-mock.js 提供一个内存版
 * wx-server-sdk，把云函数真 require 进来跑完整链路：login → sync → rank(2)。
 *
 * 用法：node tools/verify_v122.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js', 'config.js'));
const CORE = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8');
const SUB = fs.readFileSync(path.join(ROOT, 'miniprogram', 'openDataContext', 'index.js'), 'utf8');
const FRIEND = fs.readFileSync(path.join(ROOT, 'miniprogram', 'js', 'friendrank.js'), 'utf8');
const CLOUDFN = fs.readFileSync(path.join(ROOT, 'miniprogram', 'cloudfunctions', 'player', 'index.js'), 'utf8');
const { create, loadFn } = require('./lib/wxcloud-mock.js');

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [x]  ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}

/* ---------------- 记录型 ctx（带 setTransform 记录） ---------------- */
function makeCtx(rec) {
  const base = {
    canvas: { width: 0, height: 0, style: {} },
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
    textAlign: 'left', textBaseline: 'middle',
    measureText(s) { return { width: String(s).length * 15 }; },
    fillText(s, x, y) { rec.texts.push({ s: String(s), x, y, font: base.font }); },
    fill() {}, stroke() {}, clip() {}, clearRect() {},
    drawImage(img, x, y, w, h) { rec.images.push({ key: img && img.__key, x, y, w, h }); },
    rect(x, y, w, h) { rec.rects.push([x, y, w, h]); },
    setTransform(a, b, c, d, e, f) { rec.trans.push([a, b, c, d, e, f]); },
    arc() {}, moveTo() {}, lineTo() {}, fillRect() {}, strokeRect() {},
    setLineDash() {}, save() {}, restore() {}, beginPath() {}, closePath() {},
    arcTo() {}, bezierCurveTo() {}, quadraticCurveTo() {}, scale() {}, translate() {},
    rotate() {}, ellipse() {}
  };
  return new Proxy(base, {
    get(t, k) { return k in t ? t[k] : () => {}; },
    set(t, k, v) { t[k] = v; return true; }
  });
}

/* ---------------- 沙箱跑子域 ---------------- */
/* forceSize：模拟基础库把画布尺寸改成别的值（赋值后立刻改写回来） */
function runSub(opts) {
  opts = opts || {};
  const rec = { texts: [], images: [], rects: [], trans: [] };
  const ctx = makeCtx(rec);
  let call = 0;
  const size = { w: 0, h: 0 };
  const sc = {
    getContext: () => ctx,
    get width() { return size.w; },
    set width(v) { size.w = opts.forceW != null ? opts.forceW : v; },
    get height() { return size.h; },
    set height(v) { size.h = opts.forceH != null ? opts.forceH : v; }
  };
  const cbs = [];
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    Date, Math, JSON, parseInt, isFinite, String, Number, Object, Array,
    setTimeout: (fn) => { try { fn(); } catch (e) {} return 0; },
    wx: {
      getSharedCanvas: () => sc,
      onMessage: (cb) => cbs.push(cb),
      postMessage: () => {},
      createImage() {
        const im = { width: 100, height: 100, __key: null };
        Object.defineProperty(im, 'src', {
          set(v) { im.__key = String(v).replace(/^.*\//, '').replace(/\.png$/, ''); },
          get() { return im.__key; }
        });
        return im;
      },
      getFriendCloudStorage(o) { call++; o.success({ data: opts.friends || [] }); },
      setUserCloudStorage() {}
    }
  };
  sandbox.__call = () => call;
  vm.createContext(sandbox);
  vm.runInContext(SUB, sandbox, { filename: 'openDataContext/index.js' });
  const send = (m) => { for (const cb of cbs) cb(m); };
  const show = (extra) => send(Object.assign({
    type: 'show', w: 566, h: 557, k: 2, scrollY: 0, pad: 16,
    pal: {
      text: '#2C3A4B', sub: '#7A8A9C', rowBg: 'rgba(246,243,238,0.95)',
      rowText: '#2C3A4B', rowSub: '#4E5E72', me: '#FDE7DF', meText: '#E2624A',
      gold: '#FFB93D', line: '#E3E9F2',
      ink0: '#95580B', ink1: '#5E6A78', ink2: '#96522A', ink3: '#77654E'
    },
    me: { nick: 'Leonis', avatar: '', cleared: 12, stars: 0, weekStars: 0, streak: 0 }
  }, extra || {}));
  show();
  return { rec, sc, send, show, calls: () => call, ctx };
}

const KV = (o) => [{ key: 'tangram_v2', value: JSON.stringify(o) }];
const FRIENDS = [
  { nickname: '心平气和', avatarUrl: '', KVDataList: KV({ v: 2, stars: 208, cleared: 103, streak: 12, weekStars: 30 }) },
  { nickname: '有话直说别绕弯', avatarUrl: '', KVDataList: KV({ v: 2, stars: 96, cleared: 55, streak: 4, weekStars: 9 }) },
  { nickname: '小满', avatarUrl: '', KVDataList: KV({ v: 2, stars: 41, cleared: 21, streak: 2, weekStars: 3 }) }
];

console.log('v0.122 验收：好友榜不再被拉大 / 本周榜空榜可诊断\n');

console.log('== 1. 画布尺寸被改写时不再变形 ==');
{
  const W = 566 + 16, H = 557;
  const a = runSub({ friends: FRIENDS });
  const t1 = a.rec.trans[0] || [];
  check('画布 = 请求尺寸时，sx = sy = k（不变形）',
    Math.abs(t1[0] - 2) < 1e-6 && Math.abs(t1[3] - 2) < 1e-6, [+t1[0], +t1[3]]);
  check('铺满：sx × 宽 = 画布宽', Math.abs(t1[0] * W - a.sc.width) < 0.5, [t1[0] * W, a.sc.width]);

  /* 模拟真机：把画布改成 582 × 1281（跟着主画布的比例走，纵向高一倍多） */
  const b = runSub({ friends: FRIENDS, forceW: 582, forceH: 1281 });
  const t2 = b.rec.trans[0] || [];
  check('画布被改宽高后，sx = 582/582 = 1', Math.abs(t2[0] - 1) < 1e-6, +t2[0].toFixed(3));
  check('sy = 1281/557（纵向按真实高度铺满）',
    Math.abs(t2[3] - 1281 / H) < 1e-6, +t2[3].toFixed(3));
  check('横向铺满（sx × W = 画布宽）', Math.abs(t2[0] * W - 582) < 0.5, t2[0] * W);
  check('纵向铺满（sy × H = 画布高）', Math.abs(t2[3] * H - 1281) < 0.5, t2[3] * H);
  /* rr() 走 arcTo/moveTo，rects 里记不到 —— 断言源码里的行底就是设计坐标（566 × 136） */
  check('行底仍按设计坐标画（cfg.w × L.rowH = 566 × 136，不随画布缩放变）',
    /rr\(0, y - L\.rowH \/ 2, cfg\.w, L\.rowH, ROWR\.radius\)/.test(SUB));
  check('子域源码按读回尺寸算 sx / sy', /cfg\.sx = aw \/ W/.test(SUB) && /cfg\.sy = ah \/ H/.test(SUB));
  check('主域把整块画布贴进请求矩形（v0.135：在设备像素里 1:1 贴）',
    /function friendBlit\(\)/.test(CORE) &&
    /ctx\.setTransform\(1, 0, 0, 1, 0, 0\);/.test(CORE) &&
    /drawImage\(img, box\.dx, box\.dy, iw, ih\)/.test(CORE));
  check('画布尺寸由主域按设备像素给定（pw/ph），不再靠 k 取整',
    /pw: box\.dw, ph: box\.dh/.test(CORE) &&
    /cfg\.pw > 0 \? cfg\.pw : W \* cfg\.k/.test(SUB));
}

console.log('\n== 2. reload 真的转发下去了 ==');
{
  const c = runSub({ friends: FRIENDS });
  const n0 = c.calls();
  c.show({ reload: false });      // 1.5s 冷却内、又没要重拉 → 不重复请求
  const n1 = c.calls();
  c.show({ reload: true });       // 强制重拉 → 必须再读一次
  const n2 = c.calls();
  check('冷却期内普通 show 不重复拉', n1 === n0, [n0, n1]);
  check('reload:true 能真的重拉', n2 === n1 + 1, [n1, n2]);
  check('friendrank 把 reload 转发进子域', /reload: !!opt\.reload/.test(FRIEND));
  check('主域 show 时带上了 reload', /reload: !!force/.test(CORE));
  check('子域收到 reload 走 load(true)', /msg\.type !== 'show'|load\(!!msg\.reload\)/.test(SUB) &&
    /load\(!!msg\.reload\)/.test(SUB));
}

console.log('\n== 3. 本周榜云端链路（真跑云函数）==');
const dayCN = (t) => new Date((t || Date.now()) + 8 * 3600e3).toISOString().slice(0, 10);
const DAY = dayCN();
const YDAY = dayCN(Date.now() - 86400e3);
const LASTWEEK = dayCN(Date.now() - 8 * 86400e3);

async function cloudFlow() {
  const { sdk, store } = create();
  const fn = loadFn(path.join(ROOT, 'miniprogram', 'cloudfunctions', 'player', 'index.js'), sdk);
  const ctx = {};
  const who = (id) => sdk.__setOpenid(id);
  const out = {};

  who('openid_a');
  out.login = await fn.main({ action: 'login' }, ctx);
  out.sync1 = await fn.main({
    action: 'sync', sets: { t4: { starOf: { a: 3 } } },
    stats: { stars: 3, cleared: 1, streak: 1, weekEvents: [{ uid: 'u1', rev: 1, stars: 3, day: DAY }] },
    profile: { nick: '甲', avatar: '', src: 'auto', auth: true }
  }, ctx);
  out.rank2_a = await fn.main({ action: 'rank', tab: 2 }, ctx);

  /* 同一条事件再报一次（重玩当天同关同星） */
  out.syncDup = await fn.main({
    action: 'sync', sets: {},
    stats: { stars: 3, cleared: 1, streak: 1, weekEvents: [{ uid: 'u1', rev: 1, stars: 3, day: DAY }] },
    profile: { nick: '甲' }
  }, ctx);

  /* 昨天（同一周内）补报 + 上周的旧事件 */
  out.syncOld = await fn.main({
    action: 'sync', sets: {},
    stats: { stars: 3, cleared: 1, streak: 1, weekEvents: [
      { uid: 'u2', rev: 1, stars: 2, day: YDAY },
      { uid: 'u3', rev: 1, stars: 3, day: LASTWEEK }
    ] },
    profile: { nick: '甲' }
  }, ctx);

  who('openid_b');
  (await fn.main({ action: 'login' }, ctx));
  out.sync2 = await fn.main({
    action: 'sync', sets: { t4: { starOf: { a: 3, b: 3 } } },
    stats: { stars: 6, cleared: 2, streak: 2, weekEvents: [{ uid: 'k1', rev: 1, stars: 3, day: DAY }, { uid: 'k2', rev: 1, stars: 3, day: DAY }] },
    profile: { nick: '乙' }
  }, ctx);
  out.rank2_b = await fn.main({ action: 'rank', tab: 2 }, ctx);

  who('openid_a');
  out.rank2_a2 = await fn.main({ action: 'rank', tab: 2 }, ctx);
  out.reset = await fn.main({ action: 'reset' }, ctx);
  out.rank2_afterReset = await fn.main({ action: 'rank', tab: 2 }, ctx);
  out.rank0 = await fn.main({ action: 'rank', tab: 0 }, ctx);
  out.store = store;
  return out;
}

cloudFlow().then((r) => {
  check('login 正常建档', r.login && r.login.ok === true && !!r.login.openid);
  check('sync 后本周星 = 3', r.sync1.week && r.sync1.week.weekStars === 3, r.sync1.week);
  check('回执把入账事件报回来（客户端据此清队列）',
    Array.isArray(r.sync1.weekApplied) && r.sync1.weekApplied.length === 1, r.sync1.weekApplied);
  check('本周榜能查到人（v = 周星）',
    r.rank2_a.list && r.rank2_a.list.length === 1 && r.rank2_a.list[0].v === 3, r.rank2_a.list);
  check('重复上报同一条事件不加星（幂等）',
    r.syncDup.week.weekStars === 3, r.syncDup.week);
  check('同周内隔天补报仍然计入（+2 → 5）',
    r.syncOld.week.weekStars === 5, r.syncOld.week);
  check('上一周的事件被拒收（不是 8 星）', r.syncOld.week.weekStars !== 8, r.syncOld.week);
  check('第二个人 6 星排在第一', r.rank2_b.list.length === 2 && r.rank2_b.list[0].v === 6, r.rank2_b.list);
  check('本周榜带三键 v3（本周通关数）',
    r.rank2_b.list[0].v3 !== undefined, r.rank2_b.list[0]);
  check('名次是复合条件算出来的（题甲 5 星排第 2）',
    r.rank2_a2.me && r.rank2_a2.me.rank === 2,
    r.rank2_a2.me && { v: r.rank2_a2.me.v, rank: r.rank2_a2.me.rank });
  check('reset 清掉本周成绩', r.reset.ok && r.rank2_afterReset.me.v === 0,
    r.rank2_afterReset.me);
  check('reset 只清自己：榜上只剩别人（甲 0 星不上榜）',
    r.rank2_afterReset.list.length === 1 && r.rank2_afterReset.list[0].nick === '乙',
    r.rank2_afterReset.list.map(x => x.nick + ':' + x.v));
  check('reset 不动别人的成绩（全服榜还有人）',
    r.rank0.list.length === 1 && r.rank0.list[0].nick === '乙', r.rank0.list);
  check('查询正常时 note 为空串', !r.rank2_b.note, r.rank2_b.note);

  console.log('\n== 4. 查询失败不再被静默吞掉 ==');
  return (async () => {
    const { sdk } = create();
    const fn = loadFn(path.join(ROOT, 'miniprogram', 'cloudfunctions', 'player', 'index.js'), sdk);
    const ctx = {};
    sdk.__setOpenid('openid_c');
    await fn.main({ action: 'login' }, ctx);
    /* 让 players 的查询抛错（模拟索引缺失 / 权限问题）。
     * 注意不能替换 sdk.database —— 云函数顶层已经 `const db = cloud.database()` 存住对象了。 */
    /* 只管「带排序的查询」—— 那才是榜单列表那一条；
     * 建档/getPlayer 的查询不能抛，否则整条 rank 就变成 ok:false 了 */
    sdk.__throwOnQuery = (name, st) => name === 'players' && st && st.orders.length > 0;
    const bad = await fn.main({ action: 'rank', tab: 2 }, ctx);
    check('查询抛错时 note 带回原因', /查询失败/.test(bad.note || ''), bad.note);
    check('同时仍然返回了空列表（界面不崩）', Array.isArray(bad.list) && bad.list.length === 0);
    check('云函数源码不再静默吞错（catch 里写 note）', /note = '查询失败：'/.test(CLOUDFN));
  })();
}).then(() => {
  console.log('\n== 5. 客户端把「查询坏了」和「没人上榜」分开 ==');
  check('core 记住云函数回传的 note', /state\.rankNote = data\.note \|\| ''/.test(CORE));
  check('state 里声明了 rankNote', /rankNote: ''/.test(CORE));
  check('空榜 + 有 note → 显示查询失败与原因',
    /d\.empty && state\.rankNote/.test(CORE) && /本周榜查询失败/.test(CORE));
  check('本周榜空榜写出「你本周 N 星」',
    /本周还没有人上榜/.test(CORE) && /var wk = weekStats\(\)/.test(CORE) && /wk\.stars/.test(CORE));
  check('空榜文案带「每周一 00:00 清零重排」', /每周一 00:00 清零重排/.test(CORE));
  check('本周榜自愈：本地有星、云端 0 星 → 补推一次 + 2 秒后重拉',
    /state\.weekHealed/.test(CORE) && /cloudPush\(true\)/.test(CORE) &&
    /wkLocal > 0/.test(CORE) && /setTimeout\(function \(\) \{[\s\S]{0,120}cloudRank\(2\)/.test(CORE));
  check('cloud.js 透传 note', /note: res\.note \|\| ''/.test(
    fs.readFileSync(path.join(ROOT, 'miniprogram', 'js', 'cloud.js'), 'utf8')));

  console.log('\n== 6. 版本 / 三端 ==');
  check('config 版本 ≥ v0.122', require('./vercmp')(CFG.version) >= require('./vercmp')('v0.122'), CFG.version);
  const sem = (p) => require('./lib/pack.js').strip(fs.readFileSync(path.join(ROOT, p), 'utf8'));
  const h = (p) => require('crypto').createHash('md5').update(sem(p)).digest('hex').slice(0, 8);
  check('三端 core.js 同语义',
    h('js/core.js') === h('miniprogram/js/core.js') && h('js/core.js') === h('preview/js/core.js'));
  check('三端 config.js 同语义',
    h('js/config.js') === h('miniprogram/js/config.js') && h('js/config.js') === h('preview/js/config.js'));

  console.log('\n==== v0.122 验收：' + ok + '/' + (ok + fail) + ' 通过，' + fail + ' 项未通过 ====');
  process.exit(fail ? 1 : 0);
}).catch((e) => { console.error('ERR', e); process.exit(1); });
