/* v0.132 专项验收：右上角菜单「转发 / 分享到朋友圈」置灰
 *
 * 用户 12/13 真机截图：点右上角三个点 → 「转发」「分享到朋友圈」两项都是灰的，
 * 文案「当前页面不可转发 / 当前页面不可分享」。
 *
 * 根因不是"没调 showShareMenu"（v0.129 就调了），是**调用姿势**：一次把
 * ['shareAppMessage','shareTimeline'] 塞进 menus，只要客户端拒绝这个组合
 * （iOS 未开放 shareTimeline / 基础库 < 2.11.3 / 账号暂无朋友圈能力 / 开发版），
 * 整条调用就 fail，菜单退回「转发默认不可点击」的初始态 → 两个一起灰。
 *
 * 所以本脚本不只看源码里有没有那行字，而是把 game.js 里的 applyShareMenu
 * **原样抠出来**，用假 wx 跑三级降级，验证：
 *   · 两项被拒 → 自动退到「只转发」并且真的成功（这是本条 bug 的验收点）
 *   · 三级全拒 → 不抛异常、不把菜单搞坏、记录 dropped 供真机排查
 *   · 老基础库（canIUse 无 menus）→ 直接只要转发
 *   · showShareMenu 同步抛错 → 照常降级
 * 用法：node tools/verify_v132.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'js', 'config.js'));
const GAME = fs.readFileSync(path.join(ROOT, 'miniprogram', 'game.js'), 'utf8');
const vercmp = require('./vercmp');

let ok = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { ok++; console.log('  [OK] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
  else { fail++; console.log('  [x] ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}
function section(t) { console.log('\n== ' + t + ' =='); }
const tick = () => new Promise(r => setTimeout(r, 0));

/* ---------- 把 applyShareMenu 从 game.js 里抠出来 ---------- */
function extractApply() {
  const head = 'var applyShareMenu = function (wxapi, st) {';
  const i0 = GAME.indexOf(head);
  if (i0 < 0) return null;
  const i1 = GAME.indexOf('\n  };', i0);
  if (i1 < 0) return null;
  const src = GAME.slice(i0, i1 + '\n  };'.length);
  try {
    return { src, fn: new Function(src + '; return applyShareMenu;')() };
  } catch (e) {
    console.log('  ! 抠出来的源码无法解析：' + e.message);
    return null;
  }
}

/* ---------- 假 wx：可编排每一级 showShareMenu 的成败 ---------- */
function makeWx(plan) {
  const calls = [];
  const api = {
    calls,
    canIUse(q) { return plan.canMenus === false ? false : true; },
    showShareMenu(opt) {
      const idx = calls.length;
      calls.push({ menus: opt.menus ? opt.menus.slice() : null, withShareTicket: !!opt.withShareTicket });
      const step = plan.steps[idx] || { ok: true };
      if (step.throw) throw new Error('simulated throw');
      setTimeout(() => {
        if (step.ok) opt.success && opt.success({ errMsg: 'showShareMenu:ok' });
        else opt.fail && opt.fail({ errMsg: step.errMsg || 'showShareMenu:fail' });
      }, 0);
    }
  };
  return api;
}

(async function () {
  /* ================= 1. 结构：这段逻辑还在、可被测试 ================= */
  section('1. 源码结构');
  const ex = extractApply();
  check('applyShareMenu 存在且可独立求值（自包含，不引用外部变量）', !!ex);
  if (!ex) { console.log('\n未通过 ' + ok + ' / ' + (ok + fail)); process.exit(1); }

  /* ================= 2. 核心回归：朋友圈没能力，不能连累转发 ================= */
  section('2. 两项被拒 → 自动退到「只转发」并成功');
  {
    const wx1 = makeWx({ steps: [{ ok: false, errMsg: 'showShareMenu:fail menus not supported' }, { ok: true }] });
    const st = { level: 0, err: '', dropped: '' };
    ex.fn(wx1, st);
    await tick(); await tick(); await tick();
    check('第一级确实申请了两项', JSON.stringify(wx1.calls[0] && wx1.calls[0].menus) === '["shareAppMessage","shareTimeline"]', wx1.calls[0]);
    check('被拒后自动重试，第二级只要「转发」', JSON.stringify(wx1.calls[1] && wx1.calls[1].menus) === '["shareAppMessage"]', wx1.calls[1]);
    check('第二级成功后停止，不再往下试（共 2 次调用）', wx1.calls.length === 2, wx1.calls.length);
    check('level=2 且 applied=\'shareAppMessage\'（只转发态）',
      st.level === 2 && st.applied === 'shareAppMessage', { level: st.level, applied: st.applied });
    check('err 被清空（成功即无错）', st.err === '', st.err);
    check('dropped 记下了被丢掉的那一级，便于真机排查',
      st.dropped === 'shareAppMessage+shareTimeline', st.dropped);
    check('withShareTicket 一路都带（群分享要靠它）', wx1.calls.every(c => c.withShareTicket === true));
  }

  /* ================= 3. 三级全拒：不能抛、不能更糟 ================= */
  section('3. 三级全拒（账号/平台完全不支持）');
  {
    const wx2 = makeWx({ steps: [{ ok: false }, { ok: false }, { ok: false }] });
    const st = { level: 0, err: '', dropped: '' };
    let threw = null;
    try { ex.fn(wx2, st); } catch (e) { threw = e; }
    await tick(); await tick(); await tick();
    check('不抛异常（菜单坏了也不能把启动搞崩）', !threw, threw && threw.message);
    check('试满三级：两项 → 只转发 → 无 menus', wx2.calls.length === 3, wx2.calls.length);
    check('最后一级不传 menus（走官方默认值）', wx2.calls[2] && wx2.calls[2].menus === null, wx2.calls[2]);
    check('level 保持 0（如实反映没开成）', st.level === 0, st.level);
    check('err 保留最后一次失败原因，供 __shareDiag 读', /fail/.test(st.err), st.err);
    check('最后一级的档位记成 default（不传 menus）', st.dropped === 'default', st.dropped);
  }

  /* ================= 4. 老基础库：canIUse 说不支持 menus ================= */
  section('4. 基础库不支持 menus 参数');
  {
    const wx3 = makeWx({ canMenus: false, steps: [{ ok: true }] });
    const st = { level: 0, err: '', dropped: '' };
    ex.fn(wx3, st);
    await tick(); await tick();
    check('不拿客户端不认识的 menus 参数去撞（一次到位，直接走默认）',
      wx3.calls[0] && wx3.calls[0].menus === null, wx3.calls[0]);
    check('一次成功，applied=default', st.level === 1 && st.applied === 'default' && wx3.calls.length === 1,
      { level: st.level, applied: st.applied, n: wx3.calls.length });
  }

  /* ================= 5. 同步抛错也要降级 ================= */
  section('5. showShareMenu 同步 throw');
  {
    const wx4 = makeWx({ steps: [{ throw: true }, { ok: true }] });
    const st = { level: 0, err: '', dropped: '' };
    let threw = null;
    try { ex.fn(wx4, st); } catch (e) { threw = e; }
    await tick(); await tick();
    check('try/catch 兜住，函数本身不抛', !threw, threw && threw.message);
    check('继续降级并成功（level=2）', st.level === 2, st.level);
  }

  /* ================= 6. 装配顺序与时机 ================= */
  section('6. 装配顺序 / 时机 / 诊断口');
  {
    const iReg = GAME.indexOf("wx.onShareAppMessage(sharePayload)");
    const iCall = GAME.indexOf('applyShareMenu(wx, shareState)');
    check('先注册 onShareAppMessage，再开菜单（否则转发出去是默认卡片）',
      iReg > 0 && iCall > iReg, { iReg, iCall });
    check('onShareTimeline 也注册了（朋友圈项点了才有内容）',
      GAME.indexOf("wx.onShareTimeline(sharePayload)") > 0);
    check('首帧后 setTimeout 再补一次（启动同步调用可能早于菜单初始化）',
      /setTimeout\(function \(\) \{ applyShareMenu\(wx, shareState\); \}, 0\)/.test(GAME));
    check('onShow 里补一次（回前台菜单状态会被客户端重置）',
      /wx\.onShow\(function \(\) \{\s*\n\s*refreshShareInvite\(\);\s*\n\s*applyShareMenu\(wx, shareState\);/.test(GAME));
    check('记录了 SDKVersion / platform，真机能判断是哪种环境', /SDKVersion/.test(GAME) && /platform/.test(GAME));
    check('暴露 __shareDiag()：level/err/dropped/sdk/platform',
      /globalThis\.__shareDiag = function \(\)/.test(GAME) &&
      /level: shareState\.level/.test(GAME) && /dropped: shareState\.dropped/.test(GAME));
    check('全程没有 hideShareMenu（别自己把菜单关掉）', GAME.indexOf('hideShareMenu') < 0);
    check('注释写明了官方两条硬规则与 v0.132 的改法（后来人别再改回去）',
      /默认不可点击/.test(GAME) && /整条调用就 fail/.test(GAME));
    check('菜单转发载荷仍带邀请码 + 后台图位（行为不退化）',
      GAME.indexOf("o.query = 'iv=' + encodeURIComponent(shareInvite)") >= 0 &&
      GAME.indexOf('if (S.work) o.imageUrlId = S.work;') >= 0);
  }

  /* ================= 7. 版本与三端 ================= */
  section('7. 版本号与三端');
  {
    check('config.version ≥ v0.132', vercmp(CFG.version) >= vercmp('v0.132'), CFG.version);
    const cfgTxt = fs.readFileSync(path.join(ROOT, 'miniprogram', 'project.config.json'), 'utf8');
    check('project.config.json 描述写着当前版本（v0.132 及以后）',
      cfgTxt.indexOf(CFG.version) >= 0, CFG.version);
    const sync = require('child_process').execSync('node tools/sync.js --check', { cwd: ROOT, encoding: 'utf8' });
    check('三端 sync --check 通过', sync.indexOf('不一致') < 0, sync.trim().split('\n').slice(-1)[0]);
  }

  console.log('\n' + (fail === 0 ? '全部通过 ' : '未通过 ') + ok + ' / ' + (ok + fail));
  process.exit(fail === 0 ? 0 : 1);
})();
