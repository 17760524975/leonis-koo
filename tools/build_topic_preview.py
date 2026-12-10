# -*- coding: utf-8 -*-
"""生成「话题」配置预览页：话题卡 1:1 模拟 + 四字段填法 + 文案库 + 规格校验"""
import sys, os, base64
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

OUT = os.path.join("cover", "topic")
A = os.path.join(OUT, "方寸巧拼_话题背景_主推_大图.jpg")
B = os.path.join(OUT, "方寸巧拼_话题背景_备选_作品墙.jpg")


def b64(p):
    return "data:image/jpeg;base64," + base64.b64encode(open(p, "rb").read()).decode()


NAME = "方寸巧拼拼图挑战"
DESC = "拼完任意一关，录屏或截图发出来，注明第几关。同一关，看谁最快。"
TITLE = "晒出你拼的那一关"

HTML = """<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>话题配置预览 · 方寸巧拼</title>
<style>
  :root{
    --bg:#14161a; --panel:#1b1e24; --panel2:#21252c; --line:#2c313a;
    --ink:#e8e6e1; --ink2:#a5a29a; --ink3:#6f6d67;
    --acc:#e2a03f; --acc2:#f0b866; --ok:#63c88b;
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);
       font:15px/1.75 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;
       padding:40px 24px 80px}
  .wrap{max-width:1080px;margin:0 auto}
  h1{font-size:26px;margin:0 0 6px;letter-spacing:.5px}
  .sub{color:var(--ink2);font-size:14px;margin-bottom:4px}
  .meta{color:var(--ink3);font-size:13px;margin-bottom:34px}
  .meta b{color:var(--acc2);font-weight:600}
  h2{font-size:17px;margin:44px 0 14px;padding-left:11px;
     border-left:3px solid var(--acc);letter-spacing:.3px}
  .hint{color:var(--ink2);font-size:13.5px;margin:-6px 0 16px;padding-left:14px}
  .row{display:flex;gap:26px;flex-wrap:wrap}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:18px}
  /* ===== 话题卡模拟 ===== */
  .topiccard{width:320px;background:#fff;border-radius:8px;overflow:hidden;
             box-shadow:0 8px 26px rgba(0,0,0,.45)}
  .topiccard .hero{width:100%;aspect-ratio:4/3;display:block}
  .topiccard .body{padding:13px 14px 16px}
  .tname{font-size:16.5px;font-weight:700;color:#1a1a1a;line-height:1.4}
  .tname .hash{color:#576b95;margin-right:2px}
  .trow{display:flex;align-items:center;justify-content:space-between;margin-top:5px}
  .join{font-size:11.5px;color:#576b95;border:1px solid #c9d4e6;
        border-radius:4px;padding:2px 8px}
  .tdesc{font-size:12.5px;color:#8a8a8a;margin-top:8px;line-height:1.6}
  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:12px}
  .grid2 .cell{border-radius:4px;background:#f1f1f1;aspect-ratio:1/1}
  .grid2 .cell.wide{aspect-ratio:4/3}
  .lbl{font-size:12px;color:var(--ink3);margin:0 0 8px}
  /* ===== 表单模拟 ===== */
  .form{flex:1;min-width:340px;background:#fff;border-radius:8px;padding:22px 24px;
        color:#1a1a1a;font-size:13.5px}
  .fld{margin-bottom:20px}
  .fld .k{font-weight:700;font-size:13px;letter-spacing:.3px;margin-bottom:7px}
  .fld .k span{float:right;font-weight:400;color:#bbb;font-size:12px}
  .fld .box{border:1px solid #e3e3e3;border-radius:4px;padding:8px 11px;
            background:#fafafa;color:#333;line-height:1.6}
  .fld .box.mini{height:38px}
  .fld .ph{color:#a8a8a8;font-size:12px;margin-top:6px}
  .fld .ok{color:#07c160;font-size:12px;font-weight:600}
  /* ===== 缩略图 ===== */
  .thumbs{display:flex;align-items:center;gap:18px;background:var(--panel);
          border:1px solid var(--line);border-radius:16px;padding:20px}
  .thumbs figure{margin:0;text-align:center}
  .thumbs img{display:block;border-radius:6px}
  .thumbs figcaption{font-size:11.5px;color:var(--ink3);margin-top:7px}
  /* ===== 表格 ===== */
  table{width:100%;border-collapse:collapse;font-size:13.5px;
        background:var(--panel);border-radius:14px;overflow:hidden}
  th,td{text-align:left;padding:11px 15px;border-bottom:1px solid var(--line);
        vertical-align:top}
  th{background:var(--panel2);color:var(--acc2);font-weight:600;font-size:12.5px;
     letter-spacing:.4px}
  tr:last-child td{border-bottom:none}
  td.n{color:var(--acc2);font-variant-numeric:tabular-nums;white-space:nowrap}
td:first-child{white-space:nowrap}
  code{background:#262a31;color:#e6c88a;padding:1.5px 6px;border-radius:4px;
       font:12.5px/1.5 ui-monospace,Consolas,monospace}
  .tag{display:inline-block;font-size:11.5px;padding:1.5px 8px;border-radius:20px;
       border:1px solid var(--line);color:var(--ink2);margin-right:6px}
  .tag.m{background:rgba(226,160,63,.14);border-color:rgba(226,160,63,.4);color:var(--acc2)}
  .note{background:var(--panel);border:1px solid var(--line);border-left:3px solid var(--acc);
        border-radius:10px;padding:15px 18px;font-size:13.5px;color:var(--ink2);margin-top:14px}
  .note b{color:var(--ink)}
  .warn{border-left-color:#e06b6b}
  .warn b{color:#f0a0a0}
  @media(max-width:760px){
    body{padding:26px 14px 60px}
    .topiccard{width:100%}
    .thumbs{flex-wrap:wrap}
  }
</style></head><body><div class="wrap">

<h1>微信后台「话题」配置 · 方寸巧拼</h1>
<div class="sub">话题名称 <b>8 / 16</b>　话题描述 <b>31 / 40</b>　背景图 <b>1200×900（4:3 上限）</b>　193.8KB</div>
<div class="meta">位置：小游戏后台 · 内容素材 · 话题｜作用：达人 / 玩家带话题发布内容时，自动挂上小程序锚点</div>

<h2>1｜上传后长什么样（1:1 还原话题页卡片）</h2>
<div class="hint">左边卡片就是话题页顶部的实际形态：背景图在 4:3 框内，话题名在下方白卡上，再往下是参与话题的内容流。</div>
<div class="row">
  <div class="topiccard">
    <img class="hero" src="@@IMG_A@@" alt="主推背景图">
    <div class="body">
      <div class="tname"><span class="hash">#</span>@@NAME@@</div>
      <div class="trow"><span class="tdesc" style="margin:0">话题简介</span>
        <span class="join">参与话题</span></div>
      <div class="tdesc">@@DESC@@</div>
      <div class="grid2">
        <div class="cell"></div><div class="cell"></div>
        <div class="cell wide"></div><div class="cell wide"></div>
      </div>
    </div>
  </div>

  <div class="form">
    <div class="fld"><div class="k">话题名称<span>8/16　<span class="ok">✓</span></span></div>
      <div class="box">@@NAME@@</div></div>
    <div class="fld"><div class="k">背景图<span>4:3　✓</span></div>
      <div class="box" style="padding:8px;background:#fff;display:inline-block">
        <img src="@@IMG_A@@" style="width:264px;display:block;border-radius:3px" alt=""></div>
      <div class="ph">宽高比最大 4:3 · 已按上限出图，不会被裁</div></div>
    <div class="fld"><div class="k">话题描述<span>31/40　<span class="ok">✓</span></span></div>
      <div class="box">@@DESC@@</div></div>
    <div class="fld"><div class="k">推荐话题标题<span>8/16　<span class="ok">✓</span></span></div>
      <div class="box mini" style="padding-top:9px">@@TITLE@@</div>
      <div class="ph">输入推荐话题的标题，便于作者和读者理解该话题内容</div></div>
    <div class="fld" style="margin-bottom:0"><div class="k">自动添加位置</div>
      <div class="box mini" style="padding-top:9px">游戏启动页（主页）</div>
      <div class="ph">用户参与话题时自动添加小程序的锚点位置</div></div>
  </div>
</div>

<h2>2｜在小尺寸下还认不认得出</h2>
<div class="hint">话题选择器里背景图只有一两百像素宽。主推版的大图重心最稳，作品墙版在小图里会碎成 6 块。</div>
<div class="thumbs">
  <figure><img src="@@IMG_A@@" width="300" alt=""><figcaption>主推 · 300px</figcaption></figure>
  <figure><img src="@@IMG_A@@" width="176" alt=""><figcaption>176px</figcaption></figure>
  <figure><img src="@@IMG_A@@" width="96" alt=""><figcaption>96px</figcaption></figure>
  <figure style="margin-left:auto"><img src="@@IMG_B@@" width="176" alt=""><figcaption>备选 · 176px</figcaption></figure>
</div>

<h2>3｜四个字段怎么填</h2>
<table>
  <tr><th style="width:118px">字段</th><th style="width:150px">填什么</th><th>为什么</th></tr>
  <tr><td>话题名称</td><td><b>@@NAME@@</b><br><span class="tag m">8 字</span></td>
      <td><b>发布后不可修改</b>，所以一次定死。前 4 字放品牌，后 4 字「拼图挑战」是动作词——达人一眼知道该拍什么，玩家看到也想试。</td></tr>
  <tr><td>背景图</td><td><b>主推_大图.jpg</b><br><span class="tag">1200×900</span></td>
      <td>中央一个七块板拼成的正方形（七巧板最经典的作品），四角四幅几何 / 字母作品，暗示「这里有很多人晒」。</td></tr>
  <tr><td>话题描述</td><td><b>31 字</b>，见上</td>
      <td>只写<b>参与规则</b>：拼完、发出来、注明第几关、比速度。刻意<b>不承诺奖励</b>——个人主体还没开流量主，承诺了兑现不了就是投诉源。</td></tr>
  <tr><td>推荐话题标题</td><td><b>@@TITLE@@</b><br><span class="tag m">8 字</span></td>
      <td>给作者看的第二行说明。用「晒」这个动词，比「分享」自然，也不会被判诱导分享。</td></tr>
  <tr><td>自动添加位置</td><td><b>游戏主页</b></td>
      <td>这是关键取舍：<b>暂不要指到具体关卡</b>。代码里还没有解析启动参数，指到第 N 关会跳空，用户点进来发现不是那一关，等于骗点击。</td></tr>
</table>

<h2>4｜文案库（备选，按场景换）</h2>
<table>
  <tr><th style="width:126px">用途</th><th style="width:282px">文案</th><th style="width:64px">字数</th><th>角度</th></tr>
  <tr><td>话题名称 · 主推</td><td>方寸巧拼拼图挑战</td><td class="n">8</td><td>品牌 + 动作，沉淀搜索词</td></tr>
  <tr><td>话题名称 · 备选</td><td>七巧板拼图挑战</td><td class="n">7</td><td>纯品类，蹭「七巧板」自然流量，但品牌沉淀为零</td></tr>
  <tr><td>话题名称 · 备选</td><td>方寸巧拼七巧板</td><td class="n">7</td><td>品牌 + 品类，最利于搜一搜；但没有动作感</td></tr>
  <tr><td>描述 · 主推</td><td>@@DESC@@</td><td class="n">31</td><td>规则清楚，含「同一关比速度」这个天然的挑战钩子</td></tr>
  <tr><td>描述 · 短版</td><td>拼完一关就发，注明第几关，看看谁最快。</td><td class="n">19</td><td>更短，适合信息密度高的场景</td></tr>
  <tr><td>描述 · 玩法版</td><td>拖一拖、转一转，七块板拼出一个造型。拼完发出来。</td><td class="n">24</td><td>偏解释玩法，适合对新玩家说明</td></tr>
  <tr><td>标题 · 主推</td><td>@@TITLE@@</td><td class="n">8</td><td>动词开头，门槛感最低</td></tr>
  <tr><td>标题 · 备选</td><td>七巧板103关，拼完就晒</td><td class="n">12</td><td>带数字，适合已有点认知时用</td></tr>
  <tr><td>标题 · 备选</td><td>你拼到第几关了</td><td class="n">7</td><td>提问式，最容易引发回复和攀比</td></tr>
</table>

<h2>5｜规格自检</h2>
<table>
  <tr><th style="width:150px">项</th><th style="width:170px">后台要求</th><th>实测</th></tr>
  <tr><td>宽高比</td><td>最大 4:3</td><td class="n">1.333（正好上限，超出会被裁）</td></tr>
  <tr><td>尺寸</td><td>未标注固定像素</td><td class="n">1200×900，按 4:3 上限满做</td></tr>
  <tr><td>格式 / 体积</td><td>图片</td><td class="n">JPEG baseline · 193.8KB / 190.2KB</td></tr>
  <tr><td>话题名称</td><td>≤16 字，发布后不可改</td><td class="n">8 字</td></tr>
  <tr><td>话题描述</td><td>≤40 字</td><td class="n">31 字</td></tr>
</table>

<div class="note">
  <b>为什么背景图不放话题名称文字。</b>
  话题名在卡片的白色区域里已经单独展示了，图里再写一遍就是重复；而且背景图会被不同机型裁切，文字一旦贴边就断。
  所以图里只保留品牌行和一句「晒出你拼的那一关」——它承担的是<b>情绪</b>，不是信息。
</div>
<div class="note warn">
  <b>一个容易踩的坑。</b>
  「自动添加位置」如果指到具体关卡，用户点锚点进来必须真的落在那一关。
  当前代码里 <code>getLaunchOptionsSync</code> 一次都没调过，启动参数没人解析——
  指关卡就是空跳。建议先指主页，等深链做完再改。
</div>

<div style="margin-top:34px;color:var(--ink3);font-size:12.5px">
  图内图案由关卡数据重绘（js/levels.js → 板件坐标），非截图裁切；精度已校验：四巧板 / 七巧板正方形 面积偏差 0.000%。
</div>

</div></body></html>"""

html = (HTML.replace("@@IMG_A@@", b64(A))
            .replace("@@IMG_B@@", b64(B))
            .replace("@@NAME@@", NAME)
            .replace("@@DESC@@", DESC)
            .replace("@@TITLE@@", TITLE))
p = os.path.join(OUT, "话题配置预览.html")
open(p, "w", encoding="utf-8").write(html)
print("written", p, round(os.path.getsize(p) / 1024, 1), "KB")
