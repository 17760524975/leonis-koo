/* v0.124 专项验收：删掉排行榜加载占位 + 切榜不串数据
 *
 * 用户 12/11 两条：
 *   ① 「上传云函数失败了，帮忙解决下」
 *      → ResourceNotFound.Function：环境 `cloud1-d4g6rm6duad5ba0aa` 里没有 `player`
 *        这个函数（部署工具却直接走 UpdateFunctionCode = 改一个不存在的函数）。
 *        代码侧能做的三件事全部落在这里断言：
 *          · 函数目录名 / package.json main / 运行时配置齐全（控制台新建时不用猜）
 *          · node_modules 被忽略（走「云端安装依赖」，不会把 47MB 本地依赖当代码传）
 *          · 云函数仍然只依赖 wx-server-sdk（不会因为缺包在云端安装阶段失败）
 *   ② 「好友榜、本周榜加载时候的预测试页面都删除掉，切换榜单能短暂看到
 *      不属于排行榜的拉取信息」
 *      → 旧版三处占位：主域「正在加载榜单…」、主域「正在读取好友榜…」、子域
 *        「正在读取好友…」；另有一条隐藏路径 —— 真机上子域首帧还没画出来时，
 *        主域会掉进「好友榜要在微信小游戏里看」的浏览器预览兜底文案。
 *        现在加载中一律留白，切榜先把列表清空，只画真实数据。
 *
 * 用法：node tools/verify_v124.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js', 'config.js'));
const CORE = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8');
const SUB = fs.readFileSync(path.join(ROOT, 'miniprogram', 'openDataContext', 'index.js'), 'utf8');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram', 'cloudfunctions', 'player', 'package.json'), 'utf8'));

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [x]  ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}

console.log('v0.124 验收：删掉加载占位 / 切榜不串数据 / 云函数可部署\n');

/* ================= 1. 加载占位彻底删除 ================= */
console.log('== 1. 三个榜单的加载占位都不再画 ==');
{
  check('主域没有「正在加载榜单…」', !/正在加载榜单/.test(CORE));
  check('主域没有「正在读取好友榜…」', !/正在读取好友榜/.test(CORE));
  check('子域没有「正在读取好友…」', !/正在读取好友/.test(SUB));
  check('子域 loading/init 清屏后直接 return（不留字）',
    /if \(state === 'loading' \|\| state === 'init'\) \{[\s\S]{0,400}?\n    return;\n  \}/.test(SUB));
  check('全仓交付物里也没有这两句（preview / miniprogram 同步过了）',
    !/正在加载榜单/.test(fs.readFileSync(path.join(ROOT, 'preview', 'js', 'core.js'), 'utf8')));
}

/* ================= 2. 加载分支还在，且排在「空榜」之前 ================= */
console.log('\n== 2. 加载中既不画字、也不误落「还没有人上榜」 ==');
{
  const body = (CORE.match(/function renderRank\(\)[\s\S]*?\n    \}\n/) || [''])[0];
  const iLoad = body.indexOf('state.rankLoading && !d.top.length');
  const iErr = body.indexOf('state.rankErr && !d.top.length');
  const iEmpty = body.indexOf('d.empty && state.rankTab === 2');
  check('renderRank 里仍有「加载中」这一支（不是把分支删掉）', iLoad > 0, iLoad);
  check('加载中排在失败页之前（不会把加载画成失败）', iLoad > 0 && iErr > iLoad, [iLoad, iErr]);
  check('加载中排在空榜之前（不会把加载画成「还没有人上榜」）',
    iLoad > 0 && iEmpty > iLoad, [iLoad, iEmpty]);
  /* 这一支必须没有 text()，否则占位又回来了 */
  const seg = body.slice(iLoad, iErr);
  check('「加载中」这一支里没有任何 text() 调用', seg.indexOf('text(') < 0, seg.length);
}

/* ================= 3. 好友榜：真机加载中不回退到浏览器预览文案 ================= */
console.log('\n== 3. 好友榜首帧未到时留白，不闪「好友榜要在微信小游戏里看」 ==');
{
  const fr = (CORE.match(/function renderFriendRank[\s\S]*?\n    \}\n/) || [''])[0];
  const iFriendOn = fr.indexOf('if (friendOn()) {');
  const iMock = fr.indexOf('C.RANK.useMock');
  const iPreview = fr.indexOf('好友榜要在微信小游戏里看');
  check('friendOn 的留白分支在 useMock 之前', iFriendOn > 0 && iFriendOn < iMock, [iFriendOn, iMock]);
  check('friendOn 的留白分支在预览文案之前', iFriendOn > 0 && iFriendOn < iPreview, [iFriendOn, iPreview]);
  check('留白分支里直接 return（没有 text）',
    /if \(friendOn\(\)\) \{[\s\S]{0,600}?\n        return;\n      \}/.test(fr));
  /* 浏览器预览（没有 env.friend）仍然要好懂 */
  check('浏览器预览仍保留「好友榜要在微信小游戏里看」', iPreview > 0);
}

/* ================= 4. 切榜不预显旧数据，失败才兜底 ================= */
console.log('\n== 4. 切换页签只剩「空白 → 本榜数据」两种状态 ==');
{
  const sel = (CORE.match(/function selectRankTab\(tab, force\)[\s\S]*?\n    \}\n/) || [''])[0];
  check('selectRankTab 把列表清空（不再预显缓存）',
    /state\.rankList = null;/.test(sel) &&
    !/state\.rankList = state\.rankCache\[ck\] \|\| null;/.test(sel));
  check('切榜仍会发新请求（force 传到底）', /cloudRank\(tab, force\);/.test(sel));
  check('切榜仍回到顶部', /state\.rankScroll = 0;/.test(sel));
  check('清空后立刻重画（不会把上一榜停在屏幕上）', /state\.dirty = true;/.test(sel));

  const cl = (CORE.match(/function cloudRank\(tab, force\)[\s\S]*?\n    \}\n/) || [''])[0];
  const errSeg = cl.slice(cl.indexOf('if (err) {'), cl.indexOf('var data = res'));
  check('请求失败时才用本页签自己的缓存兜底',
    /state\.rankList = state\.rankCache\[ck\] \|\| null;/.test(errSeg), errSeg.length);
  check('兜底用的缓存键是按页签算的（不会串榜）',
    /var seq = \+\+state\.rankSeq, ck = rankCacheKey\(tab\);/.test(cl));
  check('成功回调只在当前页签时改界面', /if \(state\.rankTab === tab\) \{ state\.rankList = data;/.test(cl));
  check('迟到响应只补空白缓存，不覆盖更新的那份',
    /if \(!err && res && !state\.rankCache\[ck\]\) state\.rankCache\[ck\] = res;/.test(cl));
}

/* ================= 5. 每次点开仍是新请求 ================= */
console.log('\n== 5. 「点开就是最新」没有被这次改动弄丢 ==');
{
  check('openRank 仍 force', /selectRankTab\(state\.rankTab, true\)/.test(CORE));
  check('三个页签点击仍 force', /case 'rank_t0': selectRankTab\(0, true\)/.test(CORE) &&
    /case 'rank_t1': selectRankTab\(1, state\.rankTab === 1\)/.test(CORE) &&
    /case 'rank_t2': selectRankTab\(2, true\)/.test(CORE));
  check('重新加载按钮仍 force', /case 'rank_retry': cloudRank\(state\.rankTab, true\)/.test(CORE));
  check('没有加回时间窗合流', !/rankFetchAt && now - state\.rankFetchAt < 600/.test(CORE));
}

/* ================= 6. 云函数 side：部署前该有的东西都在 ================= */
console.log('\n== 6. 云函数 player 的部署条件 ==');
{
  const dir = path.join(ROOT, 'miniprogram', 'cloudfunctions', 'player');
  check('函数目录名就是云端函数名 player', fs.existsSync(dir));
  check('package.json main 指向 index.js', PKG.main === 'index.js', PKG.main);
  check('运行时只依赖 wx-server-sdk', JSON.stringify(Object.keys(PKG.dependencies)) === '["wx-server-sdk"]',
    PKG.dependencies);
  check('index.js 用 DYNAMIC_CURRENT_ENV（换环境不用改代码）',
    /cloud\.init\(\{ env: cloud\.DYNAMIC_CURRENT_ENV \}\)/.test(fs.readFileSync(path.join(dir, 'index.js'), 'utf8')));
  const cfgPath = path.join(dir, 'config.json');
  check('有 config.json（超时 / 内存，控制台新建时不用猜）', fs.existsSync(cfgPath));
  if (fs.existsSync(cfgPath)) {
    const fc = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    check('超时 ≥ 10s（冷启动 + 首次建集合）', (fc.timeout || 0) >= 10, fc.timeout);
    check('内存 ≥ 256MB', (fc.memorySize || 0) >= 256, fc.memorySize);
  }
  check('node_modules 已被忽略（走云端安装依赖，不传 47MB）',
    /node_modules\//.test(fs.readFileSync(path.join(ROOT, 'miniprogram', '.gitignore'), 'utf8')));
  check('客户端 envId 与报错里的 namespace 一致',
    CFG.CLOUD.envId === 'cloud1-d4g6rm6duad5ba0aa', CFG.CLOUD.envId);
  /* 环境被回收重建后集合也一起没了 —— 旧版只临场建 starEvents，
   * 于是「函数传上去了，一调就报错」，界面只剩「未开启云同步」。 */
  const fnSrc = fs.readFileSync(path.join(dir, 'index.js'), 'utf8');
  check('冷启动自动补齐四个集合（players/saves/starEvents/invites）',
    /async function ensureCollections\(\)/.test(fnSrc) &&
    /\[PLAYERS, SAVES, SEVENTS, INVITES\]/.test(fnSrc) &&
    /await ensureCollections\(\);/.test(fnSrc));
  check('补集合在 action 分发之前（控制台直接测 rank 也不会扑空）',
    fnSrc.indexOf('await ensureCollections();') < fnSrc.indexOf("if (action === 'login')"));
}

/* ================= 7. 版本与三端 ================= */
console.log('\n== 7. 版本与三端一致 ==');
{
  check('config 版本 ≥ v0.124', require('./vercmp')(CFG.version) >= require('./vercmp')('v0.124'), CFG.version);
  const sem = (p) => require('./lib/pack.js').strip(fs.readFileSync(path.join(ROOT, p), 'utf8'));
  check('miniprogram / preview 的 core.js 与源码同语义',
    sem('miniprogram/js/core.js') === sem('js/core.js') &&
    sem('preview/js/core.js') === sem('js/core.js'));
  check('小程序描述里写了当前版本（v0.124 起）',
    JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/project.config.json'), 'utf8')).description.indexOf(CFG.version) >= 0);
}

console.log('\n==== v0.124 验收：' + ok + '/' + (ok + fail) + ' 通过，' + fail + ' 项未通过 ====');
process.exit(fail ? 1 : 0);
