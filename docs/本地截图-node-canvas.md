# 本地截图：为什么浏览器截图失败，以及现在怎么出图

> 适用：这台开发机（Windows + Edge 143），v0.73 起。

## 1. 症状

| 尝试 | 结果 |
| --- | --- |
| `msedge.exe --headless=new --screenshot=x.png "file:///…"` | 退出码 0，**不生成文件**，stderr 全空 |
| 同上加 `--enable-logging=stderr --v=1` | 仍然一个字都不输出（连 Chromium 的启动日志都没有） |
| `msedge.exe --version` | 无输出（正常应打印版本号） |
| `msedge.exe --headless=new --dump-dom "data:text/html,<h1>hi</h1>"` | 无输出 |
| `puppeteer-core` + `executablePath: msedge.exe` | `Failed to launch the browser process: Code: 0`，stderr 为空 |
| Chrome | 本机未安装 |

**判读**：进程能被创建但立刻以 0 退出、而且没有任何日志，说明二进制在初始化阶段就被外部拦掉了
（安全软件 / 组策略 `ManagedBy` / 沙箱对子进程的策略），不是"参数写错"。
这类情况自己改命令行参数是修不出来的 —— 只能换渲染路径，或者由你在本机策略里放行。

## 2. 现在的方案：node-canvas 直接渲染（已内置）

跳过浏览器，直接把 `js/core.js` 跑在 Node 里，用 [node-canvas]（Skia 的 Node 绑定）当画布。
输出的是**真 PNG**，字体、渐变、圆角裁剪、阴影、虚线全部按真值渲染。

```bash
cd tools
npm i canvas          # 只需一次；node_modules 已在 .gitignore 里
cd ..
node tools/shot_node.js                 # 全部场景
node tools/shot_node.js levels7 home_clear   # 只出指定场景
```

产物：`tools/out/v73/*.png`（750×1624，DPR=2，和设计稿同尺寸）。

内置场景（`tools/shot_node.js` 里的 `scenes`）：

| 场景 | 内容 |
| --- | --- |
| `home_clear` | 主页 · 全部通关 → 主按钮「已通关」 |
| `home_playing` | 主页 · 打到一半 → 「继续 第 N 关」 |
| `levels4` | 关卡页 · 四巧板解锁 3 关（对比锁定态） |
| `levels7` | 关卡页 · 七巧板只进过第 1 章（胶囊显示「待解锁」） |
| `play` | 对局页 · 工具栏五格（第 5 格是返回） |

### 两个必须知道的坑

1. **字体栈会让 node-canvas 静默退回 10px。**
   core 里 `FONT = '-apple-system, "PingFang SC", "Helvetica Neue", sans-serif'`，
   node-canvas 的解析器遇到 `-apple-system` 会整条 `font` 赋值失败（不报错，直接退回
   `10px sans-serif`），截图里就是「字全挤在按钮中间、小到看不清」。
   `shot_node.js` 用一个 Proxy 拦 `ctx.font` 赋值，把栈换成 `Microsoft YaHei`：

   ```js
   function coerceFont(v) {
     return v.replace(/-apple-system,\s*/g, '')
             .replace(/"PingFang SC"/g, '"Microsoft YaHei"')
             .replace(/"Helvetica Neue"/g, '"Microsoft YaHei"');
   }
   ```
   以后真机上加了新字体也别依赖这一层，改动只发生在截图脚本里，不影响游戏代码。

2. **画布尺寸由 core 自己设。**
   `core` 每帧会按 `env.size() * env.dpr()` 写 `canvas.width/height`（写 width 会清空上下文），
   所以脚本只需要 `createCanvas(w*dpr, h*dpr)` 并把 `env.size / env.dpr` 给对，
   再补一个 `canvas.style = {...}`（node-canvas 的 Canvas 没有 style 属性，core 会读它）。

### 也顺手修掉了 `tools/render.js` 的老毛病

那套自写光栅器只实现了 `fill / fillRect / stroke`，文字是空的 —— 这就是"截图完全不能看"的
另一半原因。现在它只作为兜底存在，肉眼验收一律用 `shot_node.js`。

## 3. 如果一定要真浏览器（可选）

装了 Chrome 之后可以试，脚本在本机已经能跑通「安装 → 调用」这一步（失败点在浏览器启动）：

```bash
npm i puppeteer-core
```

```js
const puppeteer = require('puppeteer-core');
const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--no-first-run', '--user-data-dir=D:\\tmp\\cr']
});
const page = await browser.newPage();
await page.setViewport({ width: 375, height: 812, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.goto('file:///D:/User/wechat_game/leonis-koo-tangram/leonis-koo-tangram/tools/harness.html?screen=levels&w=375&unlocked=3');
await page.screenshot({ path: 'out.png' });
```

排错顺序（前两条是最常见的拦点）：

1. `--user-data-dir` 指到一个**可写**目录（默认目录被占用 / 被安全软件锁住时，浏览器会静默退出）。
2. 确认没有被组策略托管：`chrome://policy` 有 `ManagedBy*` 就是被接管了。
3. 用 `--headless=old` 与 `--headless=new` 各试一次（老内核在部分 Windows 上才带 `--screenshot`）。
4. 拿 `about:blank` 试；连它都不出图就是环境级拦截，别再纠缠参数。
5. 真机 / 模拟器验收：微信开发者工具的模拟器截图，比任何浏览器都准（它是真基础库）。

## 4. 结论

- **日常验收**：`node tools/shot_node.js`，秒级出 PNG，字体和真机一致。
- **历史脚本**：`tools/shot_v71.js` / `shot_v72_soft.js` 走的是 Edge headless 与自写光栅器，
  在本机都不可用，保留仅作参考，不再作为验收依赖。
- **浏览器链路**：等本机策略放开或装 Chrome 之后再启用（脚本见上一节），目前不阻塞任何验收。
