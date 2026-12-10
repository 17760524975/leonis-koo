/* 用录屏拟合出的位姿在真页面里跑一次自动判定，读 title 结论
 * 用法：node tools/pose_judge.js 58 tools/out/vid102/pose_58.json
 */
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PAGE = path.join(ROOT, 'preview', '_shot.html');

const lv = process.argv[2] || '58';
const poseFile = process.argv[3] || 'tools/out/vid102/pose_58.json';
const pose = JSON.parse(fs.readFileSync(path.join(ROOT, poseFile), 'utf8'));
const p = Object.keys(pose).map(id => {
  const s = pose[id];
  return id + ':' + s.x.toFixed(2) + ':' + s.y.toFixed(2) + ':' + s.angle + ':' + (s.flipped ? 1 : 0);
}).join(';');

const url = 'file:///' + PAGE.replace(/\\/g, '/') + '?s=pose&set=tangram7&lv=' + lv + '&p=' + encodeURIComponent(p);
const r = spawnSync(EDGE, ['--headless=new', '--disable-gpu', '--dump-dom',
  '--user-data-dir=' + process.env.TEMP + '\\edge_posejudge',
  '--window-size=776,1717', '--virtual-time-budget=3000', url],
  { encoding: 'utf8', timeout: 120000, maxBuffer: 40 * 1024 * 1024 });
const out = (r.stdout || '');
const m = out.match(/<title>([^<]*)<\/title>/);
console.log('title: ' + (m ? m[1] : '(无)'));
const errs = out.match(/__errs[\s\S]{0,300}/);
if (errs) console.log('errs片段: ' + errs[0].slice(0, 200));
