/* v0.102 巡检截图：题目卡（白纸模式左上角挂卡）放大看白缝
 * 用法：node tools/shot_qcard.js 53 58
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PAGE = path.join(ROOT, 'preview', '_shot.html');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.102');
const FF = 'D:/UseTool/yingdao/shadowbot-5.25.52/ffmpeg.exe';

const ids = process.argv.slice(2).map(Number);
if (!ids.length) ids.push(53);

fs.mkdirSync(OUT, { recursive: true });
ids.forEach(function (id, i) {
  const url = 'file:///' + PAGE.replace(/\\/g, '/') + '?s=qcard&set=tangram7&lv=' + id;
  const raw = path.join(OUT, '_qcard_' + id + '.png');
  const zoom = path.join(OUT, 'qcard_' + id + '_zoom.png');
  try { if (fs.existsSync(raw)) fs.unlinkSync(raw); } catch (e) {}
  const r = spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--user-data-dir=' + process.env.TEMP + '\\edgeshot_qcard_' + i,
    '--window-size=776,1717', '--virtual-time-budget=2600',
    '--screenshot=' + raw, url], { encoding: 'utf8', timeout: 150000 });
  if (r.error) console.log('  ! ' + r.error.message);
  if (!fs.existsSync(raw)) { console.log('  [XX] ' + id + ' 截图失败'); return; }
  /* 题卡：BOARD 左上 + (16,30)，200×230 设计 px。裁 (10,178)-(246,478) 再放大 4 倍 */
  const z = spawnSync(FF, ['-y', '-i', raw, '-vf', 'crop=236:300:10:178,scale=944:1200:flags=neighbor', zoom],
    { encoding: 'utf8', timeout: 60000 });
  console.log((fs.existsSync(zoom) ? '  [OK] ' : '  [XX] ') + path.basename(zoom));
});
