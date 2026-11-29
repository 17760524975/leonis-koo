/* tools/lib/hint_compat.js —— 白纸模式提示的测试垫片（v0.66）
 *
 * 背景：v0.66 把「提示」从**画布上一根虚线**改成**题目放大浮层**
 *   —— 白纸模式下画布上没有任何参照物，指个画布位置对玩家没有信息量。
 * 状态也跟着从 state.hint 换成了 state.qhint，overlay 从 null 变成 'qhint'。
 *
 * 但老验收脚本（v0.10 / v0.16 / v0.20 / v0.22 / v0.52 / v1.x）验的是
 * **规则**而不是呈现：发了几次、扣了道具还是扣巧币、星级封不封顶、
 * 指出的是哪一块。这些规则一条没变，不该因为呈现换了就整篇作废。
 *
 * 这个文件只做两件事：
 *   1) install(S)：把 S.hint 读写重定向到 S.qhint（老脚本代码一行不用改）；
 *   2) panelClosed(S) / hintOpen(S)：判断「面板关着 / 提示正在显示」，
 *      两种呈现模式都认。
 *
 * 不放进 js/ 的原因：这是测试适配层，不该进包体。
 */
'use strict';

function install(S) {
  if (!S || S.__hintCompat) return S;
  Object.defineProperty(S, 'hint', {
    configurable: true,
    enumerable: false,
    get: function () { return S.free ? S.qhint : S.hint_; },
    set: function (v) { if (S.free) S.qhint = v; else S.hint_ = v; }
  });
  /* 原始字段要留一个落脚点，否则 set 进去的值没地方存 */
  if (S.hint_ === undefined) S.hint_ = null;
  S.__hintCompat = true;
  return S;
}

/* 没有面板挡着（新模式下提示浮层不算「面板」——它本身就是提示） */
function panelClosed(S) {
  return S.overlay === null || S.overlay === undefined || S.overlay === 'qhint';
}

/* 提示正在显示：老模式看 state.hint，新模式看 qhint.id */
function hintOpen(S) {
  if (S.free) return !!(S.qhint && S.qhint.id);
  return !!S.hint_;
}

/* 已废止的断言：明确打出来，不静默跳过。
 * 老脚本里有一批断言在验「画布上那根虚线 / 『放这里』小牌 / 『用这块』标牌」，
 * 这些是 v0.20 画布提示的视觉实现；v0.66 换成题目浮层后它们没有对应物，
 * 留着「假装通过」会让回归报告骗人，所以统一用 [--] 标出来。 */
function retired(label, why) {
  console.log('  [--] ' + label + '  （已废止：' + (why || 'v0.66 提示改为题目放大浮层') + '）');
}

module.exports = {
  install: install, panelClosed: panelClosed, hintOpen: hintOpen, retired: retired
};
