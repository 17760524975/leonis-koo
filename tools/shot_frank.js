/* 好友榜子域回放截图（调试用，不进包）
 * 用法：node tools/shot_frank.js [输出文件名] [查询串]
 *   例：node tools/shot_frank.js frank_dup "dup=1&me=120"
 * 打开 preview/_frank.html，把开放数据域画出来的那一屏截成 PNG。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PAGE = path.join(ROOT, 'preview', '_frank.html');
const OUT = path.join(ROOT, 'docs', 'shots', 'v0.121');
const name = process.argv[2] || 'frank_raw';
const query = process.argv[3] || '';

function fileUrl(p) { return 'file:///' + p.replace(/\\/g, '/'); }

fs.mkdirSync(OUT, { recursive: true });
const dst = path.join(OUT, name + '.png');
try { if (fs.existsSync(dst)) fs.unlinkSync(dst); } catch (e) {}

const r = spawnSync(EDGE, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-extensions',
  '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=2',
  '--virtual-time-budget=3000',
  '--window-size=566,679',
  '--screenshot=' + dst,
  fileUrl(PAGE) + (query ? '?' + query : '')
], { encoding: 'utf8', timeout: 60000 });

if (!fs.existsSync(dst)) {
  console.error('截图失败', (r.stderr || '').slice(-800));
  process.exit(1);
}
const sz = fs.statSync(dst).size;
console.log('✓', dst, sz + ' bytes');
