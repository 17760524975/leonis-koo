/* v0.102 截图：
 *   01/02 复活面板去掉两处说明文字（还有次数 / 次数用尽）
 *   03    第 53 关「羊」题目卡：剪影里不再透出白色细线
 *   04    第 58 关「回眸」：用户那一盘（整幅下移 3u）现在判通关
 * 走 preview/_shot.html（真浏览器、真素材、真字体）。输出 docs/shots/v0.102/
 * 用法：node tools/shot_v102.js [序号]
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.102');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SHOT_PAGE = path.join(ROOT, 'preview', '_shot.html');

/* 用户那一盘（从录屏帧拟合出的位姿，见 tools/_pose58.js） */
const pose = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/out/vid102/pose_58.json'), 'utf8'));
const PSTR = Object.keys(pose).map(id => {
  const s = pose[id];
  return id + ':' + s.x.toFixed(2) + ':' + s.y.toFixed(2) + ':' + s.angle + ':' + (s.flipped ? 1 : 0);
}).join(';');

const SHOTS = [
  { name: 'v102_01_revive_ok', s: 'revive&used=0&coin=1000', wait: 2200,
    note: '复活面板：已去掉标题下说明行与按钮下小字' },
  { name: 'v102_02_revive_used', s: 'revive&used=1&coin=1000', wait: 2200,
    note: '复活面板：次数用尽态（两枚按钮置灰 + 重新挑战）' },
  { name: 'v102_03_qcard53', s: 'qcard&set=tangram7&lv=53', wait: 2400,
    note: '第 53 关「羊」题目卡：剪影内不再透出白色细线' },
  { name: 'v102_04_pose58_win', s: 'pose&set=tangram7&lv=58&p=' + encodeURIComponent(PSTR), wait: 3800,
    note: '第 58 关「回眸」：用户那一盘（整幅下移 3u）现在判通关' }
];

function shoot(url, file, budget, idx) {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
  const r = spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=2', '--user-data-dir=' + process.env.TEMP + '\\edgeshot_v102s_' + idx,
    '--window-size=776,1717', '--virtual-time-budget=' + budget,
    '--screenshot=' + file, url], { encoding: 'utf8', timeout: 150000 });
  if (r.error) console.log('  ! ' + (r.error.message || '').slice(0, 120));
}

if (!fs.existsSync(EDGE)) { console.log('找不到 Edge: ' + EDGE); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

const only = process.argv[2] ? parseInt(process.argv[2], 10) : null;
let bad = 0;
for (let i = 0; i < SHOTS.length; i++) {
  const sh = SHOTS[i];
  if (only != null && only !== i + 1) continue;
  const url = 'file:///' + SHOT_PAGE.replace(/\\/g, '/') + '?s=' + sh.s;
  const f = path.join(OUT, sh.name + '.png');
  shoot(url, f, sh.wait, i);
  const ok = fs.existsSync(f) && fs.statSync(f).size > 20000;
  if (!ok) bad++;
  console.log((ok ? '  [OK] ' : '  [XX] ') + sh.name + '.png  ' + sh.note);
}
console.log(bad ? '\n✗ ' + bad + ' 张失败' : '\n✓ 截图完成 → ' + path.relative(ROOT, OUT));
process.exit(bad ? 1 : 0);
