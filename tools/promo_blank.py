# -*- coding: utf-8 -*-
"""
方寸巧拼 · 竖版详细推广图（v0.142 白纸版）
规格：720×1280 / JPG / 单张 ≤200KB / 3 张

三张主题（对应用户 12/18 要求：突出「白纸上拼、没有固定框架、锻炼空间想象、真实拼图感」）：
  1 白纸：一张白纸 + 摊开的七块板 + 左上角题目小卡，不画轮廓、不设格子
  2 想象：同一组七块板 → 4 个完全不同的造型
  3 手感：拖、转、翻面，四巧板 4 块起步

所有图案均从关卡数据重绘（非截图），颜色/板件/题目卡均取自游戏内真实元素。
"""
import sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from poster_lib import *
from render_tangram import DATA, make_local, to_world, level_polys, bounds
from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 720, 1280
SS = 2                     # 2× 超采样，最后缩回 720×1280
OUT = "cover/promo"

BG_TOP = (253, 246, 233)
BG_BOT = (251, 239, 219)
PAPER = (255, 253, 248)
PAPER_EDGE = (232, 216, 190)
INK = (122, 75, 34)
INK2 = (168, 122, 78)
GOLD = (206, 168, 112)


# ---------------- 基础绘图 ----------------
def font_s(size, bold=True):
    return ImageFont.truetype(FONT_BD if bold else FONT_RG, int(round(size * SS)))


def text_c(img, cy, txt, size, color=INK, bold=True, tracking=0.0):
    """按设计坐标（720 宽）居中画一行字；img 为 SS 倍画布"""
    d = ImageDraw.Draw(img)
    f = font_s(size, bold)
    widths = [d.textlength(ch, font=f) for ch in txt]
    total = sum(widths) + tracking * SS * max(0, len(txt) - 1)
    x = (img.width - total) / 2
    for ch, w in zip(txt, widths):
        d.text((x, cy * SS), ch, font=f, fill=color)
        x += w + tracking * SS


def text_l(img, x, cy, txt, size, color=INK, bold=True):
    d = ImageDraw.Draw(img)
    d.text((x * SS, cy * SS), txt, font=font_s(size, bold), fill=color)


def make_bg():
    img = Image.new("RGB", (W * SS, H * SS), BG_TOP)
    d = ImageDraw.Draw(img)
    for y in range(H * SS):
        t = (y / (H * SS - 1)) ** 0.85
        c = tuple(int(BG_TOP[i] + (BG_BOT[i] - BG_TOP[i]) * t) for i in range(3))
        d.line([(0, y), (W * SS, y)], fill=c)
    return img.convert("RGBA")


def make_sheet(w, h, radius=26, dot_step=34, dot_r=1.45, dot_alpha=30, dots=True):
    """白卡纸：圆角纸面 + 游戏同款淡点阵（只给尺度感，不含答案）"""
    im = Image.new("RGBA", (w * SS, h * SS), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((0, 0, w * SS - 1, h * SS - 1), radius=radius * SS, fill=PAPER + (255,))
    d.rounded_rectangle((1 * SS, 1 * SS, w * SS - 1 - 1 * SS, h * SS - 1 - 1 * SS),
                        radius=(radius - 1) * SS, outline=PAPER_EDGE + (255,), width=2 * SS)
    if dots:
        step = dot_step * SS
        y = step
        while y < h * SS - step * 0.4:
            x = step
            while x < w * SS - step * 0.4:
                d.ellipse((x - dot_r * SS, y - dot_r * SS, x + dot_r * SS, y + dot_r * SS),
                          fill=(96, 64, 32, dot_alpha))
                x += step
            y += step
    return im


def paste_rotated(canvas, obj, cx, cy, angle=0.0, shadow=True, sh_alpha=0.26, sh_dx=4, sh_dy=18, sh_blur=20):
    rot = obj.rotate(angle, expand=True, resample=Image.BICUBIC) if angle else obj
    rw, rh = rot.size
    px = int(round(cx * SS - rw / 2))
    py = int(round(cy * SS - rh / 2))
    if shadow:
        sh = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
        alpha = rot.split()[3].filter(ImageFilter.GaussianBlur(sh_blur * SS))
        tint = Image.new("RGBA", rot.size, (140, 98, 56, 0))
        tint.putalpha(alpha.point(lambda v: int(v * sh_alpha)))
        sh.alpha_composite(tint, (px + sh_dx * SS, py + sh_dy * SS))
        canvas.alpha_composite(sh)
    canvas.alpha_composite(rot, (px, py))


def draw_polys(canvas, polys, ox=0.0, oy=0.0, stroke_w=3.2,
               shadow=True, sh_dx=4, sh_dy=10, sh_blur=8, sh_alpha=46):
    """polys: [(poly_design_xy, '#RRGGBB', pid)]，按设计坐标画在 SS 画布上"""
    if shadow:
        sh = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
        ds = ImageDraw.Draw(sh)
        for item in polys:
            poly = item[0]
            pts = [((x + ox + sh_dx) * SS, (y + oy + sh_dy) * SS) for x, y in poly]
            ds.polygon(pts, fill=(140, 98, 56, sh_alpha))
        sh = sh.filter(ImageFilter.GaussianBlur(sh_blur * SS))
        canvas.alpha_composite(sh)
    d = ImageDraw.Draw(canvas)
    for item in polys:
        poly, color = item[0], item[1]
        pts = [((x + ox) * SS, (y + oy) * SS) for x, y in poly]
        d.polygon(pts, fill=color, outline=(255, 255, 255, 255),
                  width=max(1, int(round(stroke_w * SS))))


def polys_at(set_key, specs, k=1.0):
    """按自定义摆位生成板件多边形。specs: [(pid, x, y, angle, flipped)]，坐标/尺寸均为设计像素"""
    s = DATA[set_key]
    u = s["unitScale"] * k
    out = []
    for pid, x, y, ang, flip in specs:
        loc = [(vx * u, vy * u) for vx, vy in make_local(s["pieces"][pid]["base"])]
        poly = to_world(loc, {"x": x, "y": y, "angle": ang, "flipped": bool(flip)})
        out.append((poly, s["pieces"][pid]["color"], pid))
    return out


def fit_level(set_key, level_id, box_w, box_h, pad=0.08):
    """把整关图案等比缩进 (box_w, box_h) 的局部框里，返回设计坐标多边形"""
    polys = level_polys(set_key, level_id)
    x0, y0, x1, y1 = bounds(polys)
    w, h = max(1e-6, x1 - x0), max(1e-6, y1 - y0)
    sc = min(box_w * (1 - pad * 2) / w, box_h * (1 - pad * 2) / h)
    ox = (box_w - w * sc) / 2 - x0 * sc
    oy = (box_h - h * sc) / 2 - y0 * sc
    return [([(x * sc + ox, y * sc + oy) for x, y in poly], color, pid)
            for poly, color, pid in polys]


def draw_clip(img, cx, top):
    """题目卡顶部的金属卡扣（与游戏 drawClip 同造型）"""
    w, h = 48, 27
    x, y = cx - w / 2, top - 14
    cw, ch = int(w * SS), int(h * SS)
    grad = Image.new("RGBA", (cw, ch))
    gd = ImageDraw.Draw(grad)
    c0, c1, c2 = (243, 220, 176), (185, 140, 74), (138, 95, 40)
    for i in range(ch):
        t = i / max(1, ch - 1)
        if t < 0.52:
            u = t / 0.52
            c = tuple(int(c0[k] + (c1[k] - c0[k]) * u) for k in range(3))
        else:
            u = (t - 0.52) / 0.48
            c = tuple(int(c1[k] + (c2[k] - c1[k]) * u) for k in range(3))
        gd.line([(0, i), (cw, i)], fill=c + (255,))
    mask = Image.new("L", (cw, ch), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, cw - 1, ch - 1), radius=10 * SS, fill=255)
    clip = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    clip.paste(grad, (0, 0), mask)

    sh = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle((x * SS, (y + 3) * SS, (x + w) * SS, (y + h + 3) * SS),
                                         radius=10 * SS, fill=(96, 64, 32, 90))
    sh = sh.filter(ImageFilter.GaussianBlur(4 * SS))
    img.alpha_composite(sh)
    img.alpha_composite(clip, (int(x * SS), int(y * SS)))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle(((x + 3) * SS, (y + 2.5) * SS, (x + w - 3) * SS, (y + h * 0.4) * SS),
                        radius=7 * SS, fill=(255, 255, 255, 56))
    for rx in (x + 11, x + w - 11):
        d.ellipse(((rx - 3.5) * SS, (y + h / 2 - 3.5) * SS,
                   (rx + 3.5) * SS, (y + h / 2 + 3.5) * SS), fill=(233, 239, 247, 255))


def draw_qcard(img, x, y, w, h, set_key, level_id, label):
    """挂式题目卡：卡纸 + 剪影 + 关名 + 卡扣（与游戏 drawQCard 同款元素）"""
    sh = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle(((x) * SS, (y + 5) * SS, (x + w) * SS, (y + h + 5) * SS),
                                         radius=18 * SS, fill=(96, 64, 32, 58))
    sh = sh.filter(ImageFilter.GaussianBlur(7 * SS))
    img.alpha_composite(sh)

    d = ImageDraw.Draw(img)
    d.rounded_rectangle((x * SS, y * SS, (x + w) * SS, (y + h) * SS), radius=18 * SS,
                        fill=(255, 250, 238, 255))
    d.rounded_rectangle((x * SS, y * SS, (x + w) * SS, (y + h) * SS), radius=18 * SS,
                        outline=(217, 185, 138, 255), width=2 * SS)

    polys = level_polys(set_key, level_id)
    x0, y0, x1, y1 = bounds(polys)
    padX, topPad, botPad = 13, 22, 40
    tw, th = w - padX * 2, h - topPad - botPad
    sc = min(tw / max(1e-6, x1 - x0), th / max(1e-6, y1 - y0))
    ccx, ccy = x + w / 2, y + topPad + th / 2
    mcx, mcy = (x0 + x1) / 2, (y0 + y1) / 2
    sil = (227, 207, 174, 255)
    for poly, _c, _pid in polys:
        pts = [((ccx + (px - mcx) * sc) * SS, (ccy + (py - mcy) * sc) * SS) for px, py in poly]
        d.polygon(pts, fill=sil, outline=sil, width=max(1, int(2.4 * SS)))

    # 关名（居中，底部留白带）
    d2 = ImageDraw.Draw(img)
    f = font_s(14.5, False)
    tw2 = d2.textlength(label, font=f)
    d2.text(((x + w / 2) * SS - tw2 / 2, (y + h - 31) * SS), label, font=f, fill=(138, 112, 80))
    draw_clip(img, x + w / 2, y)


def finish(canvas, path):
    img = canvas.convert("RGB").resize((W, H), Image.LANCZOS)
    q, kb = save_jpg(img, path, target_kb=198)
    print(f"{os.path.basename(path)}  {img.size}  q={q}  {kb:.1f}KB")
    return img


# ================================================================
# 图 1：白纸无框
# ================================================================
def build1():
    canvas = make_bg()

    # 顶部标题
    text_c(canvas, 54, "给你一张白纸，不画框", 42, INK, True)
    text_c(canvas, 122, "不画轮廓、不设格子，摆哪儿、怎么摆，自己定", 22.5, INK2, False, tracking=0.6)

    # 白卡纸
    sw, sh = 640, 900
    sheet = make_sheet(sw, sh, radius=26, dot_step=34, dot_r=1.45, dot_alpha=32)

    # 左上角题目小卡（剪影 + 关名 + 卡扣）
    draw_qcard(sheet, 26, 34, 172, 198, "tangram7", 52, "第 52 关 · 马")

    # 七块板：散在纸面上，没有任何轮廓/格子可对
    k = 0.86
    scatter = [
        ("T1", 190, 330, 0, False),
        ("T2", 510, 360, 90, False),
        ("T3", 150, 505, 90, False),
        ("S", 318, 566, 45, False),
        ("T4", 500, 612, 315, False),
        ("T5", 512, 760, 0, False),
        ("P", 232, 792, 0, False),
    ]
    draw_polys(sheet, polys_at("tangram7", scatter, k), stroke_w=3.2,
               shadow=True, sh_dx=3, sh_dy=8, sh_blur=6, sh_alpha=44)

    # 整张纸轻微倾斜（像随手放在桌上）
    paste_rotated(canvas, sheet, W / 2, 186 + sh / 2, angle=-1.3, shadow=True,
                  sh_alpha=0.24, sh_dx=3, sh_dy=16, sh_blur=18)

    text_c(canvas, 1128, "每一关，都从一张白纸开始", 26, INK2, True, tracking=2)
    return finish(canvas, f"{OUT}/方寸巧拼_推广图1_玩法.jpg")


# ================================================================
# 图 2：同一组板 → 不同造型
# ================================================================
def build2():
    canvas = make_bg()

    text_c(canvas, 52, "同一组板，67 种造型", 42, INK, True)
    text_c(canvas, 118, "没有标准拼法，拼的是空间想象", 22.5, INK2, False, tracking=1)

    sw, sh = 640, 944
    sheet = make_sheet(sw, sh, radius=26, dot_step=34, dot_r=1.45, dot_alpha=26)

    # 顶部：摊开的那一组七块板（标出「同一组」）
    k = 0.42
    loose = [
        ("T1", 128, 78, 0, False),
        ("T2", 322, 66, 180, False),
        ("T3", 470, 74, 90, False),
        ("S", 566, 96, 45, False),
        ("T4", 252, 132, 0, False),
        ("T5", 404, 136, 0, False),
        ("P", 120, 144, 0, False),
    ]
    draw_polys(sheet, polys_at("tangram7", loose, k), stroke_w=2.4,
               shadow=True, sh_dx=2, sh_dy=5, sh_blur=4, sh_alpha=40)

    # 向下箭头（示意「同一组板 → 摆出不同造型」）
    d = ImageDraw.Draw(sheet)
    ax = sw / 2
    d.line([(ax * SS, 168 * SS), (ax * SS, 196 * SS)], fill=GOLD + (255,), width=int(4 * SS))
    d.polygon([((ax - 12) * SS, 190 * SS), ((ax + 12) * SS, 190 * SS), (ax * SS, 208 * SS)],
              fill=GOLD + (255,))

    # 2×2 造型卡
    shapes = [
        ("tangram7", 1, "正方形"),
        ("tangram7", 20, "字母 A"),
        ("tangram7", 52, "生肖 · 马"),
        ("tangram7", 60, "舞者 · 托盘"),
    ]
    pad_x, gap, cw, chh = 14, 16, 294, 318
    top = 228
    for i, (sk, lid, label) in enumerate(shapes):
        col, row = i % 2, i // 2
        x = pad_x + col * (cw + gap)
        y = top + row * (chh + 18)
        # 卡片阴影 + 白卡
        shd = Image.new("RGBA", sheet.size, (0, 0, 0, 0))
        ImageDraw.Draw(shd).rounded_rectangle(((x) * SS, (y + 5) * SS, (x + cw) * SS, (y + chh + 5) * SS),
                                              radius=22 * SS, fill=(150, 105, 60, 40))
        shd = shd.filter(ImageFilter.GaussianBlur(9 * SS))
        sheet.alpha_composite(shd)
        dd = ImageDraw.Draw(sheet)
        dd.rounded_rectangle((x * SS, y * SS, (x + cw) * SS, (y + chh) * SS), radius=22 * SS,
                             fill=(255, 254, 250, 255), outline=(240, 226, 203, 255), width=2 * SS)
        # 图案
        pat = fit_level(sk, lid, cw - 28, chh - 68, pad=0.06)
        draw_polys(sheet, pat, ox=x + 14, oy=y + 10, stroke_w=3.0,
                   shadow=False)
        # 名称
        f = font_s(19, True)
        tw = ImageDraw.Draw(sheet).textlength(label, font=f)
        ImageDraw.Draw(sheet).text(((x + cw / 2) * SS - tw / 2, (y + chh - 40) * SS),
                                   label, font=f, fill=(138, 112, 80))

    paste_rotated(canvas, sheet, W / 2, 168 + sh / 2, angle=-0.9, shadow=True,
                  sh_alpha=0.24, sh_dx=3, sh_dy=16, sh_blur=18)

    text_c(canvas, 1140, "七巧板 67 关 · 四巧板 36 关", 25, INK2, True, tracking=1.5)
    return finish(canvas, f"{OUT}/方寸巧拼_推广图2_题材.jpg")


# ================================================================
# 图 3：拖 / 转 / 翻，真实手感
# ================================================================
def build3():
    canvas = make_bg()

    text_c(canvas, 54, "拖一拖，转一转，翻个面", 42, INK, True)
    text_c(canvas, 122, "四巧板 4 块起步，30 秒拼出第一个造型", 22.5, INK2, False, tracking=0.8)

    sw, sh = 640, 860
    sheet = make_sheet(sw, sh, radius=26, dot_step=34, dot_r=1.45, dot_alpha=32)

    # 四巧板第 36 关「T 字型」：A/B/D 已就位，C 块被拿起来转着找角度
    polys = level_polys("tangram4", 36)
    x0, y0, x1, y1 = bounds(polys)
    w, h = x1 - x0, y1 - y0
    sc = 650.0 / h
    ox = (sw - w * sc) / 2 - x0 * sc - 14
    oy = 86 - y0 * sc

    def xf(poly):
        return [(p[0] * sc + ox, p[1] * sc + oy) for p in poly]

    placed, flying = [], []
    for poly, color, pid in polys:
        if pid == "C":
            base = xf(poly)
            cx = sum(p[0] for p in base) / len(base)
            cy = sum(p[1] for p in base) / len(base)
            a = math.radians(24)
            ca, sa = math.cos(a), math.sin(a)
            npoly = [((p[0] - cx) * ca - (p[1] - cy) * sa + cx + 50,
                      (p[1] - cy) * ca + (p[0] - cx) * sa + cy + 4) for p in base]
            flying.append((npoly, color, pid))
        else:
            placed.append((xf(poly), color, pid))

    # 旋转弧线箭头：先画在底层，再压上板件 —— 只露出画外那半圈，读起来就是「绕着这块转」
    d = ImageDraw.Draw(sheet)
    fcx = sum(p[0] for p in flying[0][0]) / len(flying[0][0])
    fcy = sum(p[1] for p in flying[0][0]) / len(flying[0][0])
    R = 122
    bbox = ((fcx - R) * SS, (fcy - R) * SS, (fcx + R) * SS, (fcy + R) * SS)
    d.arc(bbox, start=-152, end=-40, fill=(176, 128, 85, 255), width=int(5 * SS))
    ea = math.radians(-40)
    ex, ey = fcx + R * math.cos(ea), fcy + R * math.sin(ea)
    tx, ty = -math.sin(ea), math.cos(ea)      # 切线（顺时针）
    nx, ny = math.cos(ea), math.sin(ea)
    L, Wd = 15, 8
    d.polygon([((ex + tx * L) * SS, (ey + ty * L) * SS),
               ((ex + nx * Wd) * SS, (ey + ny * Wd) * SS),
               ((ex - nx * Wd) * SS, (ey - ny * Wd) * SS)], fill=(176, 128, 85, 255))

    # 已就位的三块
    draw_polys(sheet, placed, stroke_w=3.4,
               shadow=True, sh_dx=4, sh_dy=10, sh_blur=8, sh_alpha=44)
    # 手里那块：抬得更高，影子更远更散（离纸面更远）
    draw_polys(sheet, flying, stroke_w=3.4,
               shadow=True, sh_dx=10, sh_dy=24, sh_blur=13, sh_alpha=58)

    d = ImageDraw.Draw(sheet)

    # 翻转提示：紫色燕尾块右侧的小徽章（两枚镜像三角 + 虚线轴 + 文字）
    fx, fy = 566, 372
    rr_ = 34
    d.ellipse(((fx - rr_) * SS, (fy - rr_) * SS, (fx + rr_) * SS, (fy + rr_) * SS),
              fill=(255, 250, 238, 255), outline=(228, 204, 166, 255), width=int(2 * SS))
    d.line([(fx * SS, (fy - 18) * SS), (fx * SS, (fy + 18) * SS)],
           fill=(196, 166, 128, 255), width=int(2.2 * SS))
    d.polygon([((fx - 4) * SS, fy * SS), ((fx - 22) * SS, (fy - 11) * SS), ((fx - 22) * SS, (fy + 11) * SS)],
              fill=(168, 123, 232, 255))
    d.polygon([((fx + 4) * SS, fy * SS), ((fx + 22) * SS, (fy - 11) * SS), ((fx + 22) * SS, (fy + 11) * SS)],
              outline=(168, 123, 232, 255), width=int(2.6 * SS))
    f = font_s(15, True)
    tw = d.textlength("翻转", font=f)
    d.text((fx * SS - tw / 2, (fy + 42) * SS), "翻转", font=f, fill=(138, 112, 80))

    paste_rotated(canvas, sheet, W / 2, 182 + sh / 2, angle=1.2, shadow=True,
                  sh_alpha=0.24, sh_dx=3, sh_dy=16, sh_blur=18)

    text_c(canvas, 1112, "拼顺了，还有七巧板 67 关", 26, INK2, True, tracking=2)
    return finish(canvas, f"{OUT}/方寸巧拼_推广图3_入门.jpg")


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    which = sys.argv[1:] or ["1", "2", "3"]
    if "1" in which:
        build1()
    if "2" in which:
        build2()
    if "3" in which:
        build3()
