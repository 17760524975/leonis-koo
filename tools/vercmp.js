/* 版本号比较工具（v0.100 起使用）。
 * 为什么不能用 parseFloat：v0.100 会被读成 0.1，比 v0.99 还小 ——
 * 于是所有「版本 ≥ v0.xx」的守卫会在升到三位小版本时集体假红。
 * 这里按点分段转成整数（major*1e6 + minor*1e3 + patch），比较大小才正确。
 * 用法：const V = require('./vercmp'); V('v0.100') > V('v0.99') → true */
module.exports = function verNum(v) {
  var s = String(v == null ? '' : v).replace(/^v/i, '');
  var p = s.split('.');
  var a = parseInt(p[0], 10) || 0;
  var b = parseInt(p[1], 10) || 0;
  var c = parseInt(p[2], 10) || 0;
  return a * 1000000 + b * 1000 + c;
};
