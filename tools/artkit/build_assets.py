# -*- coding: utf-8 -*-
"""把用户交付的 10 张美术素材压成游戏用资产。
口径：
  · 底板材质 600×600 JPEG（对局页底板 734×842，2x 屏够用）
  · 主页 / 关卡页背景 1080 宽 JPEG（竖屏 cover 绘制，不放大）
  · 木质画框抠白底保留透明通道，PNG（加载页用）
"""
from PIL import Image, ImageFilter
import numpy as np, os, sys

# 源图随仓库走（assets/img/src/，合计 2.1MB，不进包），保证换机器也能重建
SRC = os.path.join(os.path.dirname(__file__), '..', '..', 'assets', 'img', 'src')
SRC = os.path.abspath(SRC)
OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'assets', 'img')
OUT = os.path.abspath(OUT)
MAP = {
    'frame_wood':  'frame_wood.jpg',
    'pad_soft':    'pad_soft.jpg',        # 软垫卡：只作 UI 参考，不出资产
    'board_cork':  'board_cork.jpg',
    'board_clay':  'board_clay.jpg',
    'board_cream': 'board_cream.jpg',
    'board_felt':  'board_felt.jpg',
    'board_wood':  'board_wood.jpg',
    'board_oak':   'board_oak.jpg',
    'home_bg_desk':'home_bg_desk.jpg',
    'level_wall':  'level_wall.jpg',
}

def load(k):
    return Image.open(os.path.join(SRC, MAP[k])).convert('RGB')

def sq(im, size):
    w, h = im.size
    s = min(w, h)
    im = im.crop(((w - s)//2, (h - s)//2, (w + s)//2, (h + s)//2))
    return im.resize((size, size), Image.LANCZOS)

def save_jpg(im, name, q):
    p = os.path.join(OUT, name)
    im.save(p, 'JPEG', quality=q, optimize=True, progressive=True)
    return os.path.getsize(p)

def cut_white(im, inner=None, tol=52):
    """白底转透明。inner=(x0,y0,x1,y1) 时，内框里的近白像素保留（画框里的纸面）。"""
    a = np.asarray(im).astype(np.int16)
    near = (255 - a.min(axis=2)) < tol      # 与纯白距离在容差内
    if inner:
        x0, y0, x1, y1 = inner
        keep = np.zeros_like(near)
        keep[y0:y1, x0:x1] = True
        near = near & (~keep)
    alpha = np.where(near, 0, 255).astype(np.uint8)
    rgba = np.dstack([np.asarray(im).astype(np.uint8), alpha])
    out = Image.fromarray(rgba, 'RGBA')
    # 边缘羽化一档，避免锯齿
    al = out.getchannel('A').filter(ImageFilter.GaussianBlur(0.8))
    out.putalpha(al)
    return out

def inner_rect(im):
    """在画框里找纸面区域：中行/中列上最长的一段低饱和近白像素。"""
    a = np.asarray(im).astype(np.int16)
    paper = (255 - a.min(axis=2)) < 22
    h, w = paper.shape
    def run(vec):
        best = (0, 0, 0); i = 0
        while i < len(vec):
            if vec[i]:
                j = i
                while j < len(vec) and vec[j]: j += 1
                if j - i > best[0]: best = (j - i, i, j)
                i = j
            else: i += 1
        return best
    _, x0, x1 = run(paper[h // 2])
    _, y0, y1 = run(paper[:, w // 2])
    return (x0 + 3, y0 + 3, x1 - 3, y1 - 3)

report = []

# --- 底板材质 ---
for k in ['board_cream', 'board_felt', 'board_cork', 'board_oak', 'board_wood', 'board_clay']:
    im = sq(load(k), 600)
    n = save_jpg(im, k + '.jpg', 84)
    report.append((k + '.jpg', '600x600', n))

# --- 背景 ---
for k, q in [('home_bg_desk', 84), ('level_wall', 82)]:
    im = load(k)
    im = im.resize((1080, int(1080 * im.size[1] / im.size[0])), Image.LANCZOS)
    n = save_jpg(im, k + '.jpg', q)
    report.append((k + '.jpg', '%dx%d' % im.size, n))

# --- 木框：抠白底 ---
fr = load('frame_wood')
a = np.asarray(fr).astype(np.int16)
box = (255 - a.min(axis=2)) > 60          # 非白（含投影）包围盒
ys, xs = np.where(box)
x0, y0, x1, y1 = xs.min(), ys.min(), xs.max() + 1, ys.max() + 1
fr = fr.crop((x0 - 6, y0 - 6, x1 + 6, y1 + 6))
ir = inner_rect(np.asarray(fr.convert('RGB')))
cut = cut_white(fr, inner=ir)
cut = cut.resize((600, int(600 * cut.size[1] / cut.size[0])), Image.LANCZOS)
p = os.path.join(OUT, 'frame_wood.png')
cut.save(p, 'PNG', optimize=True)
report.append(('frame_wood.png', '%dx%d' % cut.size, os.path.getsize(p)))

# 分发到两端（assets/ 是源，preview 与 miniprogram 各一份）
import shutil
for d in ('preview/assets/img', 'miniprogram/assets/img'):
    dst = os.path.abspath(os.path.join(os.path.dirname(OUT), '..', d))
    os.makedirs(dst, exist_ok=True)
    for f in os.listdir(OUT):
        if f.startswith('board_') or f in ('home_bg_desk.jpg', 'level_wall.jpg', 'frame_wood.png'):
            shutil.copy(os.path.join(OUT, f), os.path.join(dst, f))
print('已分发到 preview / miniprogram')

total = 0
for n, s, b in report:
    total += b
    print('%-18s %-10s %6.1f KB' % (n, s, b / 1024))
print('合计 %.0f KB' % (total / 1024))
print('木框纸面内框(裁切后坐标):', ir)
