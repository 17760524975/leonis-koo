/* v0.96 验收（已由 v0.105 推翻，本文件只留「别再装回去」的守门检查）
 * 用法：node tools/verify_v096.js
 *
 * v0.96 当年做的是「全游戏统一成随包开源楷体（霞鹜文楷 GB）」：37 项断言围着
 *   「body/display 同串、栈首项 === FONT.family、字体文件随包且 < 450KB、
 *     singleWeight 打开（禁伪粗）、真跑 18 个页面只出现 1 种字族」。
 *
 * v0.105 用户 12/4 明确要求撤回：
 *   「整个游戏的字体上次改成开源商用字体并不好看，还是把字体改为默认的黑体，
 *     删除下载的开源字体」。
 * 于是字体改成系统黑体栈、随包 ttf 全删、singleWeight 放开。v0.96 的断言里
 * 有 11 条因此**必然为假**（栈首项 == 自定义族名、文件随包、单字重……），
 * 保留它们只会让全量验收常红。
 *
 * 这里换成反向守门：确保「随包字体」这套东西不会被悄悄装回来。
 * 新口径的完整验收在 tools/verify_v105.js（E 组）。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js', 'config.js'));

let total = 0, fail = 0;
function check(name, ok, detail) {
  total++;
  if (!ok) { fail++; console.log('  [XX] ' + name + (detail != null ? '  → ' + detail : '')); }
  else console.log('  [OK] ' + name + (detail != null ? '  → ' + detail : ''));
}
const F = CFG.FONT || {};
const coreSrc = fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8');

console.log('== v0.96 已被 v0.105 推翻：确认没有把随包字体装回来 ==');
check('版本号已越过 v0.96', /^v0\.1\d\d$/.test(CFG.version), CFG.version);
check('FONT.file 为空（不加载随包字体）', F.file === '', JSON.stringify(F.file));
check('FONT.family 为空', F.family === '', JSON.stringify(F.family));
check('singleWeight 已放开（黑体有真字重）', F.singleWeight === false);
check('栈里没有 QiaoKai / 霞鹜文楷 / LXGW',
  !/QiaoKai|霞鹜|LXGW/.test(String(F.story)));
check('仓库里没有 .ttf 字体（三端 assets 都清干净）',
  !['assets/fonts/qiao-kai.ttf', 'preview/assets/fonts/qiao-kai.ttf',
    'miniprogram/assets/fonts/qiao-kai.ttf'].some(p => fs.existsSync(path.join(ROOT, p))));
check('core 的 font() 仍是唯一出口',
  /function font\(size, weight, disp\)/.test(coreSrc) && /C\.FONT\.body \|\| FONT/.test(coreSrc));
check('没有硬编码字体族的 ctx.font（"一处入口"仍然成立）',
  !/ctx\.font\s*=\s*['"][^'"]*px\s+[^'"]*(PingFang|Kaiti|sans-serif|serif)/.test(coreSrc));

console.log('\n==== v0.96 守门检查：' + (total - fail) + '/' + total + ' 通过，' + fail + ' 项未通过 ====');
process.exit(fail ? 1 : 0);
