# -*- coding: utf-8 -*-
"""生成分享卡预览页：模拟微信会话分享卡片 + 分工表 + 文案库 + 代码改动清单"""
import base64, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image, ImageDraw

SHARE = "cover/share"


def b64(path, mime="image/jpeg"):
    return f"data:{mime};base64," + base64.b64encode(open(path, "rb").read()).decode()


# 小游戏图标：圆角方块 + 七巧板图案（后台图标位若空就用这个）
def make_icon():
    import render_tangram as RT
    S = 192
    icon = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(icon)
    d.rounded_rectangle((0, 0, S, S), radius=42, fill=(252, 242, 226, 255))
    polys = RT.level_polys("tangram7", 1)
    from share_cards import fit_polys
    mp, sc = fit_polys(polys, (18, 18, S - 18, S - 18), pad=0.02)
    for poly, color, _ in polys:
        d.polygon([mp(p) for p in poly], fill=color,
                  outline=(255, 255, 255, 235), width=2)
    p = os.path.join(SHARE, "_icon.png")
    icon.save(p)
    return p


CARDS = [
    dict(img="方寸巧拼_分享图1_邀请卡.jpg", file="方寸巧拼_分享图1_邀请卡.jpg",
         title="缺的那块，留给你", use="邀请有礼 · 邀请面板",
         param="imageUrlId", tag="拉新主力"),
    dict(img="方寸巧拼_分享图2_作品卡.jpg", file="方寸巧拼_分享图2_作品卡.jpg",
         title="103 关，关关不同", use="主页分享 · 通关卡兜底",
         param="imageUrlId", tag="兜底/通用"),
    dict(img="方寸巧拼_分享图3_题材卡.jpg", file="方寸巧拼_分享图3_题材卡.jpg",
         title="拼完像一件小作品", use="群分享 · 公众号 / 视频号分发",
         param="imageUrlId", tag="内容种草"),
    dict(img="方寸巧拼_通关卡_设计稿.jpg", file="方寸巧拼_通关卡_设计稿.jpg",
         title="「字母 Q」★★★，这关 40 秒", use="结算页「分享成绩」",
         param="imageUrl（canvas 动态）", tag="即时裂变"),
]


def build():
    icon_p = make_icon()
    icon64 = b64(icon_p, "image/png")

    wx_cards = ""
    for c in CARDS:
        src = b64(os.path.join(SHARE, c["file"]))
        wx_cards += f"""
      <div class="wxwrap">
        <div class="wxcard">
          <div class="wc-top"><img class="appicon" src="{icon64}" alt=""><span class="appname">方寸巧拼</span></div>
          <div class="wc-title">{c['title']}</div>
          <div class="wc-img"><img src="{src}" alt=""></div>
          <div class="wc-foot"><svg viewBox="0 0 24 24" width="12" height="12"><path d="M10 14a4 4 0 0 1 0-6l2-2a4 4 0 0 1 6 6l-1 1" fill="none" stroke="#9a9a9a" stroke-width="2" stroke-linecap="round"/><path d="M14 10a4 4 0 0 1 0 6l-2 2a4 4 0 0 1-6-6l1-1" fill="none" stroke="#9a9a9a" stroke-width="2" stroke-linecap="round"/></svg>小程序</div>
        </div>
        <div class="wxmeta"><b>{c['tag']}</b><br>{c['use']}</div>
      </div>"""

    gal = ""
    for c in CARDS[:3]:
        src = b64(os.path.join(SHARE, c["file"]))
        gal += f'<figure><img src="{src}" alt=""><figcaption>{c["img"]}<br><span class="dim">800×640 · 5:4</span></figcaption></figure>'

    rows = "".join(
        f"<tr><td>{c['tag']}</td><td>{c['use']}</td><td><code>{c['param']}</code></td><td>{c['img']}</td></tr>"
        for c in CARDS)

    html = f"""<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>方寸巧拼 · 分享素材与分享链路</title>
<style>
  :root{{--bg:#15171c;--panel:#1b1e24;--line:#2a2e36;--ink:#e8e6e1;--ink2:#9aa0aa;--acc:#e2a35f;--acc2:#7fb7a8}}
  *{{box-sizing:border-box}}
  body{{margin:0;background:var(--bg);color:var(--ink);
       font:15px/1.7 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;
       padding:34px 20px 70px}}
  .wrap{{max-width:1080px;margin:0 auto}}
  h1{{font-size:25px;margin:0 0 6px;letter-spacing:.5px}}
  .sub{{color:var(--ink2);font-size:14px;margin-bottom:26px}}
  h2{{font-size:17px;margin:34px 0 4px;padding-left:11px;border-left:3px solid var(--acc)}}
  .h2note{{color:var(--ink2);font-size:13.5px;margin:6px 0 14px;padding-left:14px}}
  .panel{{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:20px}}
  /* 微信会话卡片模拟 */
  .wxrow{{display:flex;gap:18px;flex-wrap:wrap;justify-content:center;
         background:#ededed;border-radius:14px;padding:26px 16px 14px}}
  .wxwrap{{width:236px}}
  .wxcard{{background:#fff;border-radius:6px;padding:10px 10px 8px;
          box-shadow:0 1px 3px rgba(0,0,0,.10)}}
  .wc-top{{display:flex;align-items:center;gap:5px}}
  .appicon{{width:16px;height:16px;border-radius:3px;display:block}}
  .appname{{font-size:11px;color:#8a8a8a;letter-spacing:.2px}}
  .wc-title{{font-size:14.5px;color:#1a1a1a;margin:7px 0 8px;line-height:1.38;
            font-weight:400;word-break:break-all}}
  .wc-img{{border-radius:3px;overflow:hidden;background:#f2f2f2;line-height:0}}
  .wc-img img{{width:100%;display:block;aspect-ratio:5/4;object-fit:cover}}
  .wc-foot{{display:flex;align-items:center;gap:4px;color:#9a9a9a;font-size:10.5px;margin-top:7px}}
  .wxmeta{{color:#5c6169;font-size:12px;line-height:1.6;margin-top:9px}}
  .wxmeta b{{color:#3c4148;font-size:12.5px}}
  /* 图片陈列 */
  .gal{{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:18px}}
  figure{{margin:0;background:var(--panel);border:1px solid var(--line);
         border-radius:14px;padding:12px}}
  figure img{{width:100%;border-radius:8px;display:block}}
  figcaption{{font-size:12.5px;color:var(--ink);margin-top:10px;line-height:1.55}}
  .dim{{color:var(--ink2);font-size:12px}}
  table{{width:100%;border-collapse:collapse;font-size:13.5px;margin-top:6px}}
  th,td{{text-align:left;padding:9px 10px;border-bottom:1px solid var(--line);vertical-align:top}}
  th{{color:var(--ink2);font-weight:600;font-size:12.5px;letter-spacing:.4px}}
  td:first-child{{white-space:nowrap;color:var(--acc)}}
  code{{background:#242830;color:#dcd6cb;padding:1px 6px;border-radius:5px;
       font:12.5px/1.5 ui-monospace,Consolas,monospace}}
  pre{{background:#12141a;border:1px solid var(--line);border-radius:10px;
      padding:14px 16px;overflow:auto;font:12.5px/1.65 ui-monospace,Consolas,monospace;
      color:#cfc9be;margin:10px 0 0}}
  pre .c{{color:#6f7683}}
  pre .k{{color:#8fb8de}}
  pre .s{{color:#b8cf9b}}
  .grid2{{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:16px}}
  ol{{margin:8px 0 0;padding-left:22px}} li{{margin:6px 0}}
  .tag{{display:inline-block;font-size:11.5px;color:#15171c;background:var(--acc);
       border-radius:4px;padding:1px 7px;margin-right:6px;font-weight:600}}
  .warn{{border-left:3px solid #d9835f;background:#241c1a;border-radius:8px;
        padding:12px 15px;font-size:13.5px;color:#e3cfc6;margin-top:12px}}
  .ok{{border-left:3px solid var(--acc2);background:#182220;border-radius:8px;
      padding:12px 15px;font-size:13.5px;color:#c9ddd6;margin-top:12px}}
  .copygrid{{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:12px}}
  .copybox{{background:#1f232a;border:1px solid var(--line);border-radius:10px;padding:12px 14px}}
  .copybox h4{{margin:0 0 8px;font-size:12.5px;color:var(--acc);font-weight:600;letter-spacing:.4px}}
  .copybox p{{margin:0;font-size:13.5px;line-height:2;color:#dcd8d0}}
  .copybox em{{color:var(--ink2);font-style:normal;font-size:11.5px;margin-left:6px}}
</style></head><body><div class="wrap">

<h1>分享素材与分享链路</h1>
<div class="sub">后台「分享图片」3 个图位 + 通关动态卡 · 规格 5:4（微信分享卡显示比例）· 800×640 · JPEG ≤128KB</div>

<h2>一、在聊天里长这样</h2>
<div class="h2note">下面是按微信会话卡片真实版式还原的预览。卡片显示宽度约 220–260px，图上文字在这个尺寸下必须够大才读得出。</div>
<div class="wxrow">{wx_cards}</div>

<h2>二、三个图位怎么分工</h2>
<div class="h2note">后台只有 3 个图位，所以按「触发场景」分，而不是按「画风」分。</div>
<div class="panel"><table>
  <tr><th>场景</th><th>触发位置</th><th>传参</th><th>文件</th></tr>
  {rows}
</table></div>
<div class="ok"><b>为什么通关卡不占图位</b>：它要显示「你刚拼出的那一幅」，每关都不一样，静态图做不到。所以通关卡继续用 canvas 现画（<code>imageUrl</code>），三个图位留给固定场景（<code>imageUrlId</code>）。官方规则：两者同时存在时 <code>imageUrl</code> 优先，所以互不冲突。</div>

<h2>三、三张静态图</h2>
<div class="h2note">5:4 / 800×640 / baseline JPEG。视觉全部由关卡数据重绘，不含任何截图、UI、按钮。</div>
<div class="gal">{gal}</div>

<h2>四、分享标题文案</h2>
<div class="h2note">官方建议 16 字以内（超出会被截断）。括号里是字数。</div>
<div class="copygrid">
  <div class="copybox"><h4>邀请 · 配图 1</h4>
    <p>缺的那块，留给你 <em>8</em><br>一起拼这幅图 <em>7</em><br>我在拼七巧板，缺一块 <em>10</em><br>来，补上这一块 <em>7</em></p></div>
  <div class="copybox"><h4>通关 · 配图 4（动态）</h4>
    <p>「{{关卡名}}」★★★，这关 40 秒 <em>动态</em><br>第 {{n}} 关，三星过了 <em>9</em><br>这关我拼了 40 秒 <em>9</em><br>「{{关卡名}}」三星，你来 <em>动态</em></p></div>
  <div class="copybox"><h4>通用 · 配图 2 / 3</h4>
    <p>七巧板 103 关，慢慢拼 <em>10</em><br>四块板，三十秒一个 <em>9</em><br>字母也能用七巧板拼 <em>10</em><br>拼完像一件小作品 <em>8</em></p></div>
  <div class="copybox"><h4>排行 / 挑战</h4>
    <p>我的连胜 12，来断 <em>9</em><br>好友榜第一，来抢 <em>8</em><br>这关你几星 <em>5</em></p></div>
</div>

<h2>五、代码侧要改的 3 处</h2>
<div class="h2note">前两条是现存问题，第 3 条是让静态图接上。</div>

<div class="grid2">
<div class="panel">
<p><span class="tag">Bug</span><b>通关卡把「七巧板」写死了</b></p>
<p class="dim" style="color:var(--ink2);font-size:13px;margin:6px 0 0">
<code>paintShareCard</code> 里 <code>txt('第 N 关 · 七巧板')</code> 是硬编码，四巧板 36 关的卡会印成「七巧板」。数据集里已有 <code>dataset.name</code>（值就是「四巧板」「七巧板」），直接取即可。</p>
<pre> <span class="c">// core.js · paintShareCard</span>
- txt('第 ' + (state.levelIdx + 1) + ' 关 · 七巧板', ...)
+ txt(DS.name + ' · 第 ' + (state.levelIdx + 1) + ' 关', ...)</pre>
</div>

<div class="panel">
<p><span class="tag">缺口</span><b>通关分享没带关卡参数</b></p>
<p style="color:var(--ink2);font-size:13px;margin:6px 0 0">
<code>sharePattern</code> 调 <code>env.share({{title, capture:true}})</code>，没有 <code>query</code>。好友点开只会回主页，卡上那句「点开就拼这一关」是空的。</p>
<pre> <span class="c">// core.js · sharePattern</span>
  env.share({{
    title: title,
    capture: true,
+   query: 'lv=' + (state.levelIdx + 1) + '&amp;s=' + state.setKey
  }});
 <span class="c">// game.js · doShare 里合并 invite 与 level</span>
- if (ivq) o.query = ivq;
+ var q = [];
+ if (ivq) q.push(ivq);
+ if (opt.query) q.push(opt.query);
+ if (q.length) o.query = q.join('&amp;');</pre>
</div>

<div class="panel">
<p><span class="tag">接线</span><b>把三个图位接进 config</b></p>
<p style="color:var(--ink2);font-size:13px;margin:6px 0 0">
上传后后台会给每张图一个编号。存进 config，在邀请分享时传 <code>imageUrlId</code>——这样不依赖 canvas，弱机也不会白图。</p>
<pre> <span class="c">// config.js</span>
+ SHARE: {{
+   invite: '',   <span class="c">// 图位 1 编号</span>
+   work:   '',   <span class="c">// 图位 2 编号</span>
+   theme:  '',   <span class="c">// 图位 3 编号</span>
+ }},
 <span class="c">// core.js · doInviteShare</span>
- env.share({{ invite: code || '' }});
+ env.share({{ invite: code || '', imageUrlId: C.SHARE.invite }});
 <span class="c">// game.js · doShare</span>
+ if (opt.imageUrlId) o.imageUrlId = opt.imageUrlId;</pre>
</div>

<div class="panel">
<p><span class="tag">兜底</span><b>邀请分享现在会露出游戏截图</b></p>
<p style="color:var(--ink2);font-size:13px;margin:6px 0 0">
官方规则：<code>imageUrl</code> 与 <code>imageUrlId</code> 都不填时，<b>自动截游戏画面</b>。邀请分享没有 <code>capture</code>，所以现在好友看到的是随机一帧（可能带着金币、体力、倒计时）。填上图位编号或 <code>capture:true</code> 都能解决。</p>
</div>
</div>

<h2>六、上传前检查</h2>
<div class="panel">
<ol>
  <li><b>三张一次备齐再提交</b>，后台素材有修改次数限制，别拿线上当试稿板。</li>
  <li>格式 JPEG / PNG；三张实测 <b>108 / 88 / 118 KB</b>，均低于 128KB（分享封面常见上限）。</li>
  <li>图上不要出现「点击领取」「分享得奖励」等字样——会被判诱导分享，卡片也可能不展示。</li>
  <li>「103 关」与四个分组数字（几何 19 / 字母 26 / 生肖 12 / 舞者 10）加关时必须同步改。</li>
  <li>真机验证：让好友看卡片，确认图没被拉伸（5:4 裁切），标题没被截断。</li>
</ol>
</div>
<div class="warn"><b>一个容易被忽略的点</b>：微信分享卡片的图片是 5:4 显示，但如果素材不是精确 5:4，客户端会裁切而不是留白。所以四张都按 800×640 出，不要用 750×600 之下的非整比尺寸再让客户端缩放。</div>

</div></body></html>"""
    p = os.path.join(SHARE, "分享卡预览.html")
    open(p, "w", encoding="utf-8").write(html)
    print("written", p, len(html), "chars")


if __name__ == "__main__":
    build()
