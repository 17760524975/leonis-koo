/* v0.107 专项验收：用户 12/4 第三次反馈
 *   ① 小手换成用户给的 PNG（手绘仅兜底）
 *   排行榜 ②关闭按钮统一+不重叠 ③全国榜 ④头像圆角方形 ⑤前三名奖牌图
 *           ⑥行高翻倍+星图标 ⑦本周榜数据 ⑧好友榜读取门闩
 * 用法：node tools/verify_v107.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
let total = 0, fail = 0;
function check(name, cond, detail) {
  total++;
  if (!cond) { fail++; console.log('  [XX] ' + name + (detail ? '  → ' + detail : '')); }
  else console.log('  [OK] ' + name + (detail ? '  → ' + detail : ''));
}

const coreSrc = read('js/core.js');
const confSrc = read('js/config.js');
const C = require(path.join(ROOT, 'js/config.js'));
const cloudFn = read('miniprogram/cloudfunctions/player/index.js');
const odcSrc = read('miniprogram/openDataContext/index.js');
const cloudJs = read('miniprogram/js/cloud.js');

console.log('\n== A. 小手换图 ==');
check('ART.files 注册了 ic_hand', /ic_hand:\s*'ic_hand\.png'/.test(confSrc));
['assets','preview/assets','miniprogram/assets'].forEach(d => {
  check(d + '/img/ic_hand.png 存在', fs.existsSync(path.join(ROOT, d, 'img/ic_hand.png')));
});
/* v0.110：顶栏那颗金色矢量小手也换成这张 PNG —— 所以不再有 `!solid` 条件，
 * 只要图在就用图（用户 12/5 图二：右上角的小手是一坨五指朝上的手掌，认不出）。 */
check('drawHandPointer 图片优先（env.images.ic_hand，无 solid 例外）',
  /var handImg = env\.images && env\.images\.ic_hand;/.test(coreSrc) &&
  /if \(handImg\) \{/.test(coreSrc) && !/if \(handImg && !solid\)/.test(coreSrc));
check('图片走 drawImage、手绘路径保留兜底',
  /ctx\.drawImage\(handImg, x - 100 \* sc, y - 10 \* sc, hw, hh\)/.test(coreSrc) &&
  /function path\(\)/.test(coreSrc));
check('三端 core 都有图片优先分支',
  ['preview/js/core.js','miniprogram/js/core.js'].every(p =>
    /env\.images\.ic_hand/.test(read(p))));

console.log('\n== B. 关闭按钮统一 / 不重叠 ==');
check('排行榜改用 sheetClose',
  /sheetClose\(C\.RANK\.close\.y, 'close_rank'\)/.test(coreSrc));
check('旧的「白圆 + 墨叉」关闭实现已删',
  !/ctx\.fillStyle = COL\.disc; ctx\.fill\(\);[\s\S]{0,120}drawIcon\('close', C\.DESIGN\.w \/ 2, cby/.test(coreSrc));
check('关闭按钮在卡片底边内侧（不与结算页按钮重叠）',
  C.RANK.close.y < C.RANK.card.cy + C.RANK.card.h / 2 &&
  C.RANK.close.y > C.RANK.mine.y + C.RANK.mine.h / 2,
  'close=' + C.RANK.close.y + ' cardBottom=' + (C.RANK.card.cy + C.RANK.card.h/2));

console.log('\n== C. 榜名 / 行高 / 头像 ==');
check('config 页签 0 改为「全国榜」', C.RANK.tabs[0] === '全国榜', C.RANK.tabs.join('/'));
check('旧「全服榜」字样已从 config 删除', !/'全服榜'/.test(confSrc));
check('行高翻倍 68→136', C.RANK.list.rowH === 136, String(C.RANK.list.rowH));
check('行距同步 76→152', C.RANK.list.step === 152, String(C.RANK.list.step));
check('开放数据域版式与主域一致',
  /* v0.123：生成块 + config 同源，比对改成「生成结果 == 源码里的那一块」 */
  require('./gen_odc_layout.js').splice(odcSrc, require('./gen_odc_layout.js').build().block) === odcSrc &&
  /"rowH": 136/.test(odcSrc) && /"step": 152/.test(odcSrc));
check('头像改圆角方形（rr + clip，不再 arc）',
  /rr\(cx - r, cy - r, side, side, cr\); ctx\.clip\(\)/.test(coreSrc));
check('开放数据域头像也是圆角方形',
  /rr\(cx - r, cy - r, r \* 2, r \* 2, Math\.round\(r \* 0\.44\)\);\s*\n\s*ctx\.clip\(\)/.test(odcSrc));

console.log('\n== D. 前三名奖牌 / 星图标 ==');
['ic_medal1','ic_medal2','ic_medal3'].forEach((n) => {
  const dirs = ['assets/img','preview/assets/img','miniprogram/assets/img','miniprogram/openDataContext/img'];
  check('奖牌图 ' + n + ' 四处就位',
    dirs.every(d => fs.existsSync(path.join(ROOT, d, n + '.png'))));
});
check('主域 rankRow 用奖牌图、数字已降级为兜底',
  /env\.images\['ic_medal' \+ \(idx \+ 1\)\]/.test(coreSrc) &&
  /ctx\.drawImage\(mi, rankCx - mw \/ 2, y - mh \/ 2, mw, mh\)/.test(coreSrc));
check('开放数据域也用奖牌图', /ART\['ic_medal' \+ \(i \+ 1\)\]/.test(odcSrc));
check('榜单行不再用文字 ★ 作主值',
  !/text\('★' \+ item\.v/.test(coreSrc) && /drawStar\(vRight - vw/.test(coreSrc));
check('我的名次卡星也换图标', /drawStar\(vRight - vw - starR \* 2\.2 - 6, bCy \+ 1/.test(coreSrc));
/* v0.120：图标 key 改成 starKey()（恒金星，0 星才灰），文字 ★ 仍只作兜底 */
check('开放数据域星也换图标（文字 ★ 仅作加载失败兜底）',
  /var si = ART\[starKey\(it\.stars\)\]/.test(odcSrc) &&
  /* v0.121：落点挪到 sx0（= vRight - vw - 2.2r - 8，与主域 drawStar 同一公式），图宽 2.02r */
  /var sx0 = vRight - vw - starR \* 2\.2 - 8, side = starR \* STAR_BOX/.test(odcSrc) &&
  /* v0.135：子域贴图统一走 dimg()（目标矩形向外取整到设备像素），星图也不例外。 */
  /(?:ctx\.drawImage|dimg)\(si, sx0 - side \/ 2/.test(odcSrc));

console.log('\n== E. 本周榜数据修复 ==');
const cloudCode = cloudFn.split('\n').filter(l => !/^\s*(\/\*|\*|\/\/)/.test(l)).join('\n');
check('云函数不再只认当天事件（改判 ISO 周）',
  !/day !== dayKeyCN\(Date\.now\(\)\)/.test(cloudCode) &&
  cloudCode.indexOf("weekKeyOf(Date.parse(day + 'T12:00:00+08:00')) !== wk") >= 0);
/* v0.119：发出去的不再是「当前数据集那一份」。
 * 周星队列存在各自的存档里（weekQ per save），旧写法只取 state.save 那一份 ——
 * 在四巧板里通关产生的事件，切到七巧板后就永远发不出去，云端一条周星都不涨。
 * 现在按 uid|rev|day 去重后取两套题库的并集，再截 40 条上限。 */
check('客户端发送两套题库的并集（上限 40）',
  /weekEvents: qs\.slice\(0, 40\)/.test(coreSrc) &&
  /qk0 = ev0\.uid \+ '\|' \+ \(ev0\.rev \| 0\) \+ '\|' \+ ev0\.day/.test(coreSrc));
check('云函数回传 weekApplied 回执', /weekApplied/.test(cloudFn) && /weekApplied.push/.test(cloudFn));
/* v0.119：清理也跨数据集（发出去的是并集），按事件键在每份存档里摘 —— 断言从
 * 「只在 state.save.weekQ 里过滤」改成「逐份存档按 done 键过滤」。 */
check('客户端按回执清理队列（失败不误删，且跨数据集）',
  /if \(res && res\.weekApplied\)/.test(coreSrc) &&
  /done \? !done\[kkey\] : sent\.indexOf\(kev\) < 0/.test(coreSrc));
check('小程序 cloud.js 透传 weekApplied',
  /weekApplied: res\.weekApplied \|\| \[\]/.test(cloudJs));

console.log('\n== F. 好友榜读取门闩 ==');
/* v0.120：v0.107 那个「等回执」的前提被证伪了 —— 官方文档写明
 * 「开放数据域不能向主域发消息」，回执永远不来。现在改成：
 * 子域收到 show 画出首帧（80ms）就贴图，界面三态（读取中/读不到/列表）全由子域自己画。
 * 断言改成「贴图不再依赖 friendRankInfo」，并且不再有 drawn 门闩。 */
check('贴图不再等回执（画完首帧就贴，80ms 门闩）',
  !/var drawn = fi &&/.test(coreSrc) &&
  /state\.friendT && waited > 80/.test(coreSrc) &&
  /* v0.135：贴图改到单位变换下按设备像素 1:1 贴（原来在设计坐标系里缩 k 倍 = 二次采样发虚）。
   * 出血宽度仍由 RANK.friend.pad 决定，落点/尺寸统一由 friendBlit() 算。 */
  /function friendBlit\(\)/.test(coreSrc) &&
  /ctx\.setTransform\(1, 0, 0, 1, 0, 0\)/.test(coreSrc) &&
  /ctx\.drawImage\(img, box\.dx, box\.dy/.test(coreSrc));
/* v0.124：用户要求删掉好友榜/本周榜的加载占位页 —— 真机上「子域还没画出首帧」
 * 这一小段不再写任何字，主域也不会掉进浏览器预览的兜底文案。 */
check('加载中不再画占位（无「正在读取好友榜」）',
  !/正在读取好友榜/.test(coreSrc) &&
  /if \(friendOn\(\)\) \{/.test(coreSrc));

console.log('\n== G. 三端一致 ==');
['preview/js/core.js','miniprogram/js/core.js'].forEach(p => {
  const s = read(p);
  check(p + ' 使用 sheetClose', /sheetClose\(C\.RANK\.close\.y, 'close_rank'\)/.test(s));
  check(p + ' 有读取门闩', /waited > 80/.test(s) && !/var drawn = fi &&/.test(s));
  check(p + ' 回执式清理', /res && res\.weekApplied/.test(s));
});
const a = fs.readFileSync(path.join(ROOT,'preview/js/core.js'));
const b = fs.readFileSync(path.join(ROOT,'miniprogram/js/core.js'));
check('两个包 core.js 字节一致', a.equals(b), a.length + ' vs ' + b.length);

console.log('\n==== v0.107 验收：' + (total - fail) + '/' + total + ' 通过，' + fail + ' 项未通过 ====');
process.exit(fail ? 1 : 0);
