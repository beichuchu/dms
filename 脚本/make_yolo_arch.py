# -*- coding: utf-8 -*-
"""YOLOv8s 网络结构框图（简化到阶段级，字号适合投屏；含改进插入点）。"""
import math
import os

from PIL import Image, ImageDraw, ImageFont

W, H = 2400, 1270
FONT = "C:/Windows/Fonts/msyh.ttc"
FONT_B = "C:/Windows/Fonts/msyhbd.ttc"

TXT = (32, 44, 60)
NAVY = (14, 44, 94)
GRAY = (90, 102, 120)
BORDER = (200, 210, 225)

C_BACK_E = (46, 85, 151)
C_NECK_E = (94, 61, 160)
C_HEAD_E = (176, 58, 46)
C_IMPR = (255, 249, 231)
C_IMPR_E = (198, 140, 16)
C_WHITE = (255, 255, 255)

img = Image.new("RGB", (W, H), C_WHITE)
d = ImageDraw.Draw(img)


def ft(size, bold=False):
    return ImageFont.truetype(FONT_B if bold else FONT, size)


def text(x, y, s, size=20, color=TXT, bold=False, anchor="lt"):
    d.text((x, y), s, font=ft(size, bold), fill=color, anchor=anchor)


def box(x, y, w, h, fill, edge, title="", subs=(), r=16, lw=4, ts=34, ss=26,
        title_color=None, sub_color=TXT, dashed=False):
    cy = y + h / 2
    n = len(subs)
    line_h = ss + 10
    total = (ts + 14 if title else 0) + n * line_h
    top = cy - total / 2
    if dashed:
        d.rounded_rectangle([x, y, x + w, y + h], radius=r, fill=fill)
        for i in range(int(x) + 12, int(x + w) - 14, 26):
            d.line([(i, y), (i + 14, y)], fill=edge, width=3)
            d.line([(i, y + h), (i + 14, y + h)], fill=edge, width=3)
        for j in range(int(y) + 12, int(y + h) - 14, 26):
            d.line([(x, j), (x, j + 14)], fill=edge, width=3)
            d.line([(x + w, j), (x + w, j + 14)], fill=edge, width=3)
    else:
        d.rounded_rectangle([x, y, x + w, y + h], radius=r, fill=fill,
                            outline=edge, width=lw)
    if title:
        text(x + w / 2, top, title, ts, title_color or NAVY, True, anchor="mt")
        top += ts + 14
    for s in subs:
        text(x + w / 2, top, s, ss, sub_color, False, anchor="mt")
        top += line_h


def arrow(x1, y1, x2, y2, color=NAVY, w=4, head=16, dashed=False):
    if dashed:
        L = math.hypot(x2 - x1, y2 - y1)
        ux, uy = (x2 - x1) / L, (y2 - y1) / L
        t = 0
        while t < L - head - 8:
            e = min(t + 18, L - head - 8)
            d.line([(x1 + ux * t, y1 + uy * t), (x1 + ux * e, y1 + uy * e)],
                   fill=color, width=w)
            t += 30
    else:
        d.line([(x1, y1), (x2, y2)], fill=color, width=w)
    ang = math.atan2(y2 - y1, x2 - x1)
    p2 = (x2 - head * math.cos(ang - 0.45), y2 - head * math.sin(ang - 0.45))
    p3 = (x2 - head * math.cos(ang + 0.45), y2 - head * math.sin(ang + 0.45))
    d.polygon([(x2, y2), p2, p3], fill=color)


def chip(x, y, s, size=26, color=GRAY):
    tw = d.textlength(s, font=ft(size))
    d.rectangle([x - tw / 2 - 10, y - 18, x + tw / 2 + 10, y + 18], fill=C_WHITE)
    text(x, y, s, size, color, anchor="mm")


# ---------------- 主干 ----------------
BW, BGAP = 300, 50
BX0, BY, BH = 44, 88, 250
stages = [
    ("Conv s2", "3 → 32", "320² × 32"),
    ("Conv s2 + C2f×1", "32 → 64", "160² × 64"),
    ("Conv s2 + C2f×2", "64 → 128", "80² × 128"),
    ("Conv s2 + C2f×2", "128 → 256", "40² × 256"),
    ("Conv s2 + C2f×1", "256 → 512", "20² × 512"),
]
d.rounded_rectangle([20, 24, W - 20, BY + BH + 84], radius=22, fill=(240, 246, 253))
text(40, 34, "① 主干 Backbone（CSPDarknet：Conv 下采样 + C2f 残差块）", 28, C_BACK_E, True)

xs = []
x = BX0
for i, (t, s1, s2) in enumerate(stages):
    xs.append(x + BW / 2)
    box(x, BY, BW, BH, C_WHITE, C_BACK_E, t, (s1, s2), ts=30, ss=26)
    arrow(x + BW + 8, BY + BH / 2, x + BW + BGAP - 10, BY + BH / 2, C_BACK_E, 4, 13)
    x += BW + BGAP
# 改进①：SPPF 之前
box(x, BY + 28, 200, BH - 56, C_IMPR, C_IMPR_E, "改进①", ("注意力 /", "重参数化"),
    ts=26, ss=24, dashed=True, title_color=C_IMPR_E)
arrow(x + 200 + 6, BY + BH / 2, x + 200 + BGAP - 10, BY + BH / 2, C_IMPR_E, 4, 13)
x += 200 + BGAP
box(x, BY, 300, BH, C_WHITE, C_BACK_E, "SPPF", ("k5 · 512 → 512", "20² × 512"), ts=30, ss=26)

for idx, name in ((2, "P3/8  小目标"), (3, "P4/16  中目标"), (4, "P5/32  大目标")):
    text(xs[idx], BY + BH + 22, name, 26, C_BACK_E, True, anchor="mt")
text(xs[0], BY + BH + 22, "P1/2", 26, GRAY, anchor="mt")
text(xs[1], BY + BH + 22, "P2/4", 26, GRAY, anchor="mt")

# ---------------- 颈部 ----------------
NECK_Y = 470
NH = 130
NX = [xs[2], xs[3], xs[4]]
d.rounded_rectangle([20, 410, W - 20, NECK_Y + NH * 2 + 130], radius=22, fill=(246, 243, 252))
text(40, 420, "② 颈部 Neck（FPN 自顶向下 + PAN 自底向上）", 28, C_NECK_E, True)

for xx in NX:
    arrow(xx, BY + BH + 64, xx, NECK_Y - 8, C_NECK_E, 4, 14)

fpn_y = NECK_Y
for i in (2, 1, 0):
    xx = NX[i]
    subs = ("P5 特征 20²×512", "C2f 降维") if i == 2 else ("上采样 ×2 + 拼接", "C2f 融合")
    box(xx - 150, fpn_y, 300, NH, C_WHITE, C_NECK_E, "FPN", subs, ts=28, ss=23)
for i in (2, 1):
    arrow(NX[i] - 150 - 6, fpn_y + NH / 2, NX[i - 1] + 150 + 8, fpn_y + NH / 2, C_NECK_E, 4, 15)
    chip((NX[i] - 150 + NX[i - 1] + 150) / 2, fpn_y + NH / 2 - 28, "上采样", 22)

pan_y = fpn_y + NH + 78
for i in (0, 1, 2):
    subs = ("Conv s2 + 拼接", "C2f 融合") if i else ("P3 输出", "C2f 融合")
    box(NX[i] - 150, pan_y, 300, NH, C_WHITE, C_NECK_E, "PAN", subs, ts=28, ss=23)
for i in (0, 1):
    arrow(NX[i] + 150 + 6, pan_y + NH / 2, NX[i + 1] - 150 - 8, pan_y + NH / 2, C_NECK_E, 4, 15)
    chip((NX[i] + 150 + NX[i + 1] - 150) / 2, pan_y + NH / 2 - 28, "下采样", 22)

for xx in NX:
    arrow(xx, fpn_y + NH + 4, xx, pan_y - 8, C_NECK_E, 3, 12)

box(40, pan_y - 6, 250, NH + 12, C_IMPR, C_IMPR_E, "改进②", ("P2 小目标分支", "160²×64"),
    ts=26, ss=22, dashed=True, title_color=C_IMPR_E)
arrow(290, pan_y + NH / 2, NX[0] - 150 - 10, pan_y + NH / 2, C_IMPR_E, 3, 14, dashed=True)

# ---------------- 头部 ----------------
HEAD_Y = pan_y + NH + 82
HH = 190
d.rounded_rectangle([20, HEAD_Y - 36, W - 20, HEAD_Y + HH + 92], radius=22, fill=(253, 240, 238))
text(40, HEAD_Y - 30, "③ 头部 Head（解耦头 + DFL，无锚框）", 28, C_HEAD_E, True)
for xx in NX:
    arrow(xx, pan_y + NH + 6, xx, HEAD_Y - 10, C_HEAD_E, 4, 14)

heads = [
    ("P3  80×80", ("分类 5×sigmoid", "回归 4×16 DFL")),
    ("P4  40×40", ("分类 5×sigmoid", "回归 4×16 DFL")),
    ("P5  20×20", ("分类 5×sigmoid", "回归 4×16 DFL")),
]
for xx, (t, subs) in zip(NX, heads):
    box(xx - 150, HEAD_Y, 300, HH, C_WHITE, C_HEAD_E, t, subs, ts=28, ss=23)
    arrow(xx, HEAD_Y + HH + 4, xx, HEAD_Y + HH + 46, C_HEAD_E, 3, 12)

text((NX[0] + NX[2]) / 2, HEAD_Y + HH + 54,
     "DFL 积分还原框坐标 → 三尺度合并 → 置信度阈值 → NMS → 输出 5 类框",
     24, C_HEAD_E, True, anchor="mt")

box(40, HEAD_Y + 14, 250, HH - 28, C_IMPR, C_IMPR_E, "改进③", ("损失函数", "WIoU / NWD"),
    ts=26, ss=22, dashed=True, title_color=C_IMPR_E)
arrow(290, HEAD_Y + HH / 2, NX[0] - 152, HEAD_Y + HH / 2, C_IMPR_E, 3, 14, dashed=True)

# ---------------- 脚注 ----------------
ly = HEAD_Y + HH + 100
d.line([(30, ly), (W - 30, ly)], fill=BORDER, width=2)
text(30, ly + 12,
     "改进① 主干末端加注意力（CBAM/EMA）或重参数化卷积；改进② 增加 P2 160² 小目标分支；"
     "改进③ CIoU 换 WIoU/NWD。三处都不改整体结构，只做局部替换。",
     22, GRAY)
text(30, ly + 46,
     "依据 Ultralytics 官方 yolov8.yaml；通道数按 scales 宽度 0.50 缩放。",
     22, GRAY)

OUT = r"D:\重大\机器学习\汇报\figures_ppt\yolov8s_arch.png"
os.makedirs(os.path.dirname(OUT), exist_ok=True)
img.save(OUT)
print("saved", OUT, img.size, "aspect", round(W / H, 3))

# 投屏版：裁掉底部两行脚注（脚注内容由幻灯片字幕承担）
slide_img = img.crop((0, 0, W, int(ly) + 2))
slide_out = r"D:\重大\机器学习\汇报\figures_ppt\yolov8s_arch_slide.png"
slide_img.save(slide_out)
print("saved", slide_out, slide_img.size, "aspect", round(W / slide_img.size[1], 3))



