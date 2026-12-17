/* 索引规格验收：players 本周榜复合索引必须和 rankOf 的真实查询一致
 *
 * 用法：node tools/verify_index_players.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name); }
  else { fail++; console.log('  [XX] ' + name); if (extra !== undefined) console.log('       ' + JSON.stringify(extra)); }
}

const FN = rd('miniprogram/cloudfunctions/player/index.js').replace(/\r\n/g, '\n');
const DOC = rd('docs/数据库索引清单.md').replace(/\r\n/g, '\n');
const V137 = rd('docs/v0.137-本周榜按周分桶-刷新重试.md').replace(/\r\n/g, '\n');

console.log('players 复合索引规格验收\n');

check('索引文档明确集合 players', /集合[^\n]*`players`/.test(DOC));
check('索引名 idx_players_week_rank', /idx_players_week_rank/.test(DOC));
check('索引类型写清是组合索引', /组合索引（复合索引）/.test(DOC));
check('明确不要勾选唯一', /不要[^\n]*勾选[^\n]*唯一/.test(DOC));

const fieldRows = [...DOC.matchAll(/^\|\s*(\d+)\s*\|\s*`([^`]+)`\s*\|\s*\*{0,2}(升序|降序)\*{0,2}\s*\|/gm)]
  .map(m => ({ order: Number(m[1]), field: m[2], dir: m[3] }));
check('索引字段顺序 weekKey → weekStars → weekCleared',
  fieldRows.length === 3 &&
  fieldRows[0].field === 'weekKey' && fieldRows[1].field === 'weekStars' &&
  fieldRows[2].field === 'weekCleared', fieldRows);
check('方向 weekKey 升序、weekStars 降序、weekCleared 降序',
  fieldRows.length === 3 && fieldRows[0].dir === '升序' &&
  fieldRows[1].dir === '降序' && fieldRows[2].dir === '降序', fieldRows);

check('云函数本周榜字段表 v=weekStars / v2=weekCleared',
  /2:\s*\{\s*v:\s*'weekStars',\s*v2:\s*'weekCleared'/.test(FN));
check('weekWhere 给本周榜带 weekKey',
  /weekWhere\s*=\s*tab\s*===\s*2\s*\?\s*\{\s*weekKey:\s*wk/.test(FN));
check('列表按 weekStars / weekCleared 双降序',
  /\.orderBy\(field,\s*'desc'\)\s*\n\s*\.orderBy\(f2,\s*'desc'\)/.test(FN));
check('名次 count 使用 weekStars 等值 + weekCleared 范围',
  /weekWhere,\s*\{\s*\[field\]:\s*_\.eq\(mv\),\s*\[f2\]:\s*_\.gt\(m2\)\s*\}/.test(FN));
check('上榜人数 count 使用 weekKey + weekStars > 0',
  /weekWhere,\s*\{\s*\[field\]:\s*_\.gt\(0\)\s*\}\s*\)\)\.count\(\)/.test(FN));
check('v0.137 文档把索引指向单一事实来源',
  /docs\/数据库索引清单\.md/.test(V137));

check('没有在云函数里尝试 SDK 不支持的 createIndex',
  !/createIndex\s*\(/.test(FN));

console.log('\n索引验收：' + ok + '/' + (ok + fail) + ' 通过，失败 ' + fail);
process.exit(fail ? 1 : 0);
