# -*- coding: utf-8 -*-
"""生成竖版推广图预览页（base64 内嵌，单文件自包含）"""
import base64, os

FILES = [
    ("方寸巧拼_推广图1_玩法.jpg", "玩法", "七块板拼成一个造型"),
    ("方寸巧拼_推广图2_题材.jpg", "题材", "四类题材 12 个代表作"),
    ("方寸巧拼_推广图3_入门.jpg", "入门", "四巧板 4 块板起步"),
]
B64 = {}
for fn, label, desc in FILES:
    B64[fn] = base64.b64encode(open("cover/promo/" + fn, "rb").read()).decode()

CARDS = ""
THUMBS = ""
for fn, label, desc in FILES:
    CARDS += f"""
    <div class="col">
      <div class="shot"><img src="data:image/jpeg;base64,{B64[fn]}" alt="{label}"></div>
      <div class="cap"><b>{label}</b><span>{desc}</span></div>
    </div>"""
    THUMBS += f'<img class="thumb" src="data:image/jpeg;base64,{B64[fn]}" alt="{label}">'

HTML = f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>方寸巧拼 · 竖版宣传图</title>
<style>
  *{{box-sizing:border-box;margin:0;padding:0}}
  body{{background:#14161a;color:#e8e8ea;-webkit-font-smoothing:antialiased;
       font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;
       line-height:1.7;padding:40px 20px 80px}}
  .wrap{{max-width:1120px;margin:0 auto}}
  h1{{font-size:26px;font-weight:700;letter-spacing:.5px}}
  .sub{{color:#8b8f98;font-size:14px;margin-top:6px}}
  .badges{{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0 8px}}
  .badge{{background:#1e2a22;color:#6ee7a0;border:1px solid #2c4436;border-radius:6px;
          padding:5px 11px;font-size:12px}}
  .badge.warn{{background:#2a2418;color:#e8b96a;border-color:#4a3c22}}
  h2{{font-size:17px;margin:40px 0 14px;padding-left:11px;border-left:3px solid #07c160}}
  .note{{color:#8b8f98;font-size:13px;margin-bottom:16px}}

  .row{{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}}
  .col{{}}
  .shot{{background:#0c0d10;border:1px solid #2a2e36;border-radius:12px;overflow:hidden}}
  .shot img{{width:100%;display:block}}
  .cap{{padding:10px 2px;font-size:13px;color:#9aa4b2}}
  .cap b{{color:#e8e8ea;margin-right:8px;font-size:14px}}

  .phones{{display:flex;gap:16px;flex-wrap:wrap;justify-content:center;
          background:#1b1e24;border:1px solid #2a2e36;border-radius:16px;padding:22px 18px 18px;margin-top:8px}}
  .thumb{{width:150px;border-radius:7px;display:block;box-shadow:0 6px 18px rgba(0,0,0,.16)}}
  .phonelabel{{text-align:center;color:#8b8f98;font-size:12px;margin-top:12px}}

  table{{width:100%;border-collapse:collapse;margin-top:12px;font-size:13px}}
  th,td{{text-align:left;padding:10px 12px;border-bottom:1px solid #262a31;vertical-align:top}}
  th{{color:#8b8f98;font-weight:500;background:#1a1d23}}
  td{{color:#cfd3da}}
  td.ok{{color:#6ee7a0;white-space:nowrap}}
  code{{background:#23272f;padding:1px 6px;border-radius:4px;font-size:12px;color:#8fd6ff}}
  .warnbox{{background:#1e1a16;border:1px solid #4a3a22;border-radius:10px;padding:16px 18px;margin-top:16px}}
  .warnbox div{{font-size:13.5px;color:#d8c9b4;margin:7px 0;padding-left:20px;position:relative}}
  .warnbox div::before{{content:"·";position:absolute;left:6px;color:#e8a44a;font-weight:700}}
  .warnbox b{{color:#f0b96a}}
  @media(max-width:780px){{.row{{grid-template-columns:1fr}}body{{padding:24px 14px 60px}}}}
</style>
</head>
<body>
<div class="wrap">
  <h1>竖版宣传图（详细推广图）</h1>
  <div class="sub">方寸巧拼 · 运营素材管理 → 素材推广 → 竖版宣传图</div>
  <div class="badges">
    <span class="badge">3 张</span>
    <span class="badge">720 × 1280 px</span>
    <span class="badge">JPG · 单张 ≤ 200KB（实测 168 / 193 / 114）</span>
    <span class="badge warn">本月可改 3 次 · 当前 0/3</span>
  </div>

  <h2>一、三张图</h2>
  <div class="note">分别对应「怎么玩 / 有什么可拼 / 上手有多快」——玩家刷到推荐位时的三个真实疑问。</div>
  <div class="row">{CARDS}</div>

  <h2>二、在推荐位里的实际大小</h2>
  <div class="note">「更多游戏推荐」里竖版卡片只有约 150px 宽。这张是按该尺寸排的，用来确认小图状态下重点还在。</div>
  <div class="phones">{THUMBS}</div>
  <div class="phonelabel">150px 宽 · 接近推荐位实际显示尺寸</div>

  <h2>三、逐条对照后台要求</h2>
  <div class="note">后台对竖版宣传图有五条明确要求，逐条核对如下。</div>
  <table>
    <tr><th style="width:46%">后台要求</th><th style="width:12%">结果</th><th>做法</th></tr>
    <tr>
      <td>通过局部放大、重新组合的方式重点突出玩法</td>
      <td class="ok">符合</td>
      <td>图案不是截图裁切，而是从关卡数据里读出 7 块板的坐标与角度，按任意尺寸重绘后重新构图</td>
    </tr>
    <tr>
      <td>不建议直接使用游戏画面的截图</td>
      <td class="ok">符合</td>
      <td>三张图里没有任何一处是截图；板件颜色取自 <code>dataset.pieces</code>，位置取自 <code>level.solution</code></td>
    </tr>
    <tr>
      <td>画面需包含游戏场景和能体现玩法的关键元素</td>
      <td class="ok">符合</td>
      <td>七块板、待拼散件、拼合造型、四巧/七巧两套板子，全部是游戏内的真实元素</td>
    </tr>
    <tr>
      <td>保持简洁清晰，减少不必要元素干扰</td>
      <td class="ok">符合</td>
      <td>每张只讲一件事，文字最多两行，不叠装饰、不放边框</td>
    </tr>
    <tr>
      <td>图片不允许出现广告</td>
      <td class="ok">符合</td>
      <td>无二维码、无按钮、无「立即玩」类引导、无第三方标识</td>
    </tr>
  </table>

  <h2>四、和横版封面为什么做法不同</h2>
  <div class="note">横版封面（650×250）那张是在真实场景照片上取景；竖版这三张是重新排的版。原因有两个：</div>
  <table>
    <tr><th style="width:30%">差异点</th><th>说明</th></tr>
    <tr><td>素材先天不足</td><td>游戏截图是竖屏弹窗态，直接裁成 720×1280 会带进金币、体力、倒计时、工具栏，属于「直接用截图」，规范不建议</td></tr>
    <tr><td>需要放得更多</td><td>竖版空间大，正好用来讲「103 关、四种题材」这类只靠一张横图讲不清的信息</td></tr>
  </table>

  <h2>五、上传前确认</h2>
  <div class="warnbox">
    <div><b>本月只剩 3 次修改机会</b>（当前 0/3），三张一次备齐再提交，别一张一张试。</div>
    <div>三张图里的数字必须与实际一致：<b>103 关</b>（四巧板 36 + 七巧板 67），七巧板分组为几何 19 / 字母 26 / 生肖 12 / 舞者 10。</div>
    <div>如果后续加了关卡，<b>图 2 的「103 关」和四个分组数字要同步改</b>，否则属于与实际不符。</div>
    <div>图案角度都是 45° 步进，与游戏内旋转机制一致，不存在「摆不出这个造型」的风险。</div>
    <div>每张图都留了顶部和底部安全区，即使被圆角裁切也不会切到文字。</div>
  </div>
</div>
</body>
</html>
"""

out = "cover/promo/推广图预览.html"
open(out, "w", encoding="utf-8").write(HTML)
print("written:", out, round(os.path.getsize(out) / 1024), "KB")
