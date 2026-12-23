# -*- coding: utf-8 -*-
"""基于学院模板生成 2 页汇报：模型选型+流程图 / 结果+改进。"""
import os
import re

from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.enum.shapes import MSO_SHAPE
from pptx.oxml.ns import qn
from pptx.opc.packuri import PackURI

SRC = r"D:\重大\机器学习\机器学习小组作业\DMS_总体方案(1).pptx"
OUT = r"D:\重大\机器学习\汇报\DMS_模型选型与结果汇报.pptx"
BASE = r"D:\重大\机器学习"
RES = os.path.join(BASE, "训练", "results")
FIGD = os.path.join(BASE, "汇报", "figures_ppt")

NAVY = RGBColor(0x0E, 0x2C, 0x5E)
GRAY = RGBColor(0x55, 0x60, 0x73)
DARK = RGBColor(0x22, 0x2A, 0x36)
BEIGE = RGBColor(0xF2, 0xEE, 0xE3)
PURPLE = RGBColor(0x70, 0x30, 0xA0)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)
LINE = RGBColor(0xC9, 0xD6, 0xEA)
BLUE = RGBColor(0x2E, 0x55, 0x97)
GREEN = RGBColor(0x1E, 0x7A, 0x46)
RED = RGBColor(0xB4, 0x3A, 0x2E)
FONT = "Microsoft YaHei"


def set_font(run, size, bold=False, color=DARK, name=FONT, italic=False):
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.italic = italic
    run.font.name = name
    run.font.color.rgb = color


def textbox(slide, x, y, w, h, wrap=True, anchor=MSO_ANCHOR.TOP,
            margins=(0.04, 0.02, 0.04, 0.02)):
    tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame
    tf.word_wrap = wrap
    tf.vertical_anchor = anchor
    tf.margin_left = Inches(margins[0])
    tf.margin_right = Inches(margins[2])
    tf.margin_top = Inches(margins[1])
    tf.margin_bottom = Inches(margins[3])
    return tf


def para(tf, text, size, bold=False, color=DARK, first=False, space_after=2,
         align=PP_ALIGN.LEFT, line=None, space_before=0):
    p = tf.paragraphs[0] if first else tf.add_paragraph()
    p.alignment = align
    p.space_after = Pt(space_after)
    p.space_before = Pt(space_before)
    if line:
        p.line_spacing = line
    r = p.add_run()
    r.text = text
    set_font(r, size, bold, color)
    return p


def rect(slide, x, y, w, h, fill, line_color=None, shape=MSO_SHAPE.ROUNDED_RECTANGLE,
         radius=0.10):
    sh = slide.shapes.add_shape(shape, Inches(x), Inches(y), Inches(w), Inches(h))
    sh.fill.solid()
    sh.fill.fore_color.rgb = fill
    if line_color is None:
        sh.line.fill.background()
    else:
        sh.line.color.rgb = line_color
        sh.line.width = Pt(0.9)
    sh.shadow.inherit = False
    if shape == MSO_SHAPE.ROUNDED_RECTANGLE:
        try:
            sh.adjustments[0] = radius
        except Exception:
            pass
    tf = sh.text_frame
    tf.word_wrap = True
    tf.margin_left = Inches(0.08)
    tf.margin_right = Inches(0.08)
    tf.margin_top = Inches(0.03)
    tf.margin_bottom = Inches(0.03)
    return sh


def bar(slide, x, y, w, h, text, size=13):
    sh = rect(slide, x, y, w, h, NAVY, None, MSO_SHAPE.RECTANGLE)
    tf = sh.text_frame
    tf.vertical_anchor = MSO_ANCHOR.MIDDLE
    tf.margin_left = Inches(0.10)
    p = tf.paragraphs[0]
    r = p.add_run()
    r.text = text
    set_font(r, size, True, WHITE)
    return sh


def head(slide, title, subtitle):
    tf = textbox(slide, 0.36, 0.10, 10.6, 0.62)
    para(tf, title, 27, True, NAVY, first=True, space_after=0)
    tf2 = textbox(slide, 0.55, 0.92, 12.2, 0.34)
    para(tf2, subtitle, 13, False, GRAY, first=True, space_after=0)


prs = Presentation(SRC)
layout_content = prs.slide_layouts[2]

# ---- 只保留内容版式，删掉封面/目录/结尾版式（顺带甩掉大图，压体积）----
master = prs.slide_master
lst = master._element.find(qn("p:sldLayoutIdLst"))
keep_rId = None
for sldLayoutId in list(lst):
    rId = sldLayoutId.get(qn("r:id"))
    if master.part.rels[rId].target_part is layout_content.part:
        keep_rId = rId
for sldLayoutId in list(lst):
    rId = sldLayoutId.get(qn("r:id"))
    if rId != keep_rId:
        lst.remove(sldLayoutId)
        master.part.drop_rel(rId)

# ---- 只留一张内容页做底 ----
sldIdLst = prs.slides._sldIdLst
ids = list(sldIdLst)
for i, sld in enumerate(ids):
    if i != 2:
        rId = sld.get(qn("r:id"))
        prs.part.drop_rel(rId)
        sldIdLst.remove(sld)

base = prs.slides[0]
for sh in list(base.shapes):
    sh._element.getparent().remove(sh._element)
# 清掉不再被形状引用的图片关系
used = set(re.findall(r'r:(?:embed|link|id)="(rId\d+)"', base._element.xml))
for rId, rel in list(base.part.rels.items()):
    if rId not in used and rel.reltype.endswith("/image"):
        base.part.drop_rel(rId)
base.part.partname = PackURI("/ppt/slides/slideKeep.xml")

# ============ 第 1 页：选型 + 数据 + 流程图 ============
s1 = base
head(s1, "技术路线：YOLOv8s + 五类检测",
     "模型怎么选、数据从哪来、推理怎么跑——一条五步流水线")

# 左：模型
bar(s1, 0.55, 1.30, 3.10, 0.32, "模型：为什么用 YOLOv8s", 11.5)
box = rect(s1, 0.55, 1.66, 6.05, 1.60, WHITE, LINE, MSO_SHAPE.RECTANGLE)
tf = box.text_frame
tf.vertical_anchor = MSO_ANCHOR.MIDDLE
tf.margin_left = Inches(0.16)
tf.margin_top = Inches(0.04)
lines_l = [
    ("结构", "CSPDarknet 主干 + PAN-FPN 颈部 + 解耦头，单阶段一次前向出框"),
    ("规模", "3.01 M 参数、8.1 GFLOPs；6 GB 显存下 640 + batch 8 可稳定训练"),
    ("速度", "RTX 3060 单帧 6.9 ms（≈100 FPS）；CPU 端 ONNX 预计 15~25 FPS"),
    ("取舍", "n 更快但精度偏低，m/l 显存吃紧，s 是中间档"),
    ("生态", "Ultralytics 一套接口完成训练/验证/导出，可转 ONNX"),
]
for i, (k, v) in enumerate(lines_l):
    p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
    p.space_after = Pt(2)
    p.line_spacing = 1.08
    r = p.add_run()
    r.text = "· " + k + "："
    set_font(r, 10, True, NAVY)
    r2 = p.add_run()
    r2.text = v
    set_font(r2, 10, False, DARK)

# 右：数据
bar(s1, 6.75, 1.30, 3.10, 0.32, "数据：5 类共 7,219 张", 11.5)
box = rect(s1, 6.75, 1.66, 6.03, 1.60, WHITE, LINE, MSO_SHAPE.RECTANGLE)
tf = box.text_frame
tf.vertical_anchor = MSO_ANCHOR.MIDDLE
tf.margin_left = Inches(0.16)
tf.margin_top = Inches(0.04)
lines_r = [
    ("来源", "Roboflow 上 Reckless（真实车内 9 类，取其中 5 类）+ AnyWayLabs（合成驾驶员状态）"),
    ("划分", "train 5,676（含 1,200 张无目标负样本）/ val 1,050 / test 493"),
    ("类别", "smoking、drinking、phone、hands_off、seatbelt"),
    ("框数", "drinking 2,031 / seatbelt 872 / phone 709 / smoking 682 / hands_off 408"),
    ("处理", "统一成 YOLO 目录结构，沿用官方划分，未按源图重新切分"),
]
for i, (k, v) in enumerate(lines_r):
    p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
    p.space_after = Pt(2)
    p.line_spacing = 1.08
    r = p.add_run()
    r.text = "· " + k + "："
    set_font(r, 10, True, NAVY)
    r2 = p.add_run()
    r2.text = v
    set_font(r2, 10, False, DARK)

# 流水线
bar(s1, 0.55, 3.44, 3.10, 0.32, "推理流水线", 12)
tf = textbox(s1, 3.75, 3.43, 9.0, 0.34)
para(tf, "五步依次执行，每步的输出就是下一步的输入", 10.5, False, GRAY, first=True)

steps = [
    ("1", "输入", "单目图像 / 视频逐帧\n640×640 或任意分辨率"),
    ("2", "预处理", "letterbox 等比缩放\n归一化 + BGR→RGB"),
    ("3", "检测", "YOLOv8s 单阶段\nP3/P4/P5 三尺度输出"),
    ("4", "后处理", "conf 0.35 + NMS IoU 0.7\n面积先验滤退化大框"),
    ("5", "输出", "5 类框 + 置信度\n单帧判定 → 告警等级"),
]
sw, ag, sy = 2.02, 0.42, 3.86
for i, (num, name, desc) in enumerate(steps):
    x = 0.55 + i * (sw + ag + 0.13)
    card = rect(s1, x, sy, sw, 1.32, WHITE, LINE, MSO_SHAPE.ROUNDED_RECTANGLE, 0.12)
    tf = card.text_frame
    tf.margin_left = Inches(0.10)
    tf.margin_top = Inches(0.10)
    p = tf.paragraphs[0]
    p.space_after = Pt(5)
    r = p.add_run()
    r.text = f"{num}  "
    set_font(r, 12, True, PURPLE)
    r2 = p.add_run()
    r2.text = name
    set_font(r2, 13, True, NAVY)
    para(tf, desc, 9.5, False, GRAY, space_after=0, line=1.2)
    if i < len(steps) - 1:
        arr = s1.shapes.add_shape(MSO_SHAPE.RIGHT_ARROW,
                                  Inches(x + sw + 0.02), Inches(sy + 0.54),
                                  Inches(ag + 0.09), Inches(0.22))
        arr.fill.solid()
        arr.fill.fore_color.rgb = BLUE
        arr.line.fill.background()
        arr.shadow.inherit = False

notes = [
    ("训练配置", "120 轮 · batch 8 · lr0 0.01 · 动量和权重衰减取默认 · AMP 混合精度 · patience 30"),
    ("数据增强", "Mosaic 1.0（最后 12 轮关闭）· scale 0.5 · fliplr 0.5 · HSV 0.015/0.7/0.4"),
    ("部署形态", "best.pt → ONNX → 前端叠加框：单帧 6.9 ms，RTX 3060 约 100 FPS；CPU 端 15~25 FPS"),
]
for i, (k, v) in enumerate(notes):
    y = 5.40 + i * 0.50
    chip = rect(s1, 0.55, y, 1.30, 0.40, NAVY, None, MSO_SHAPE.RECTANGLE)
    tfc = chip.text_frame
    tfc.vertical_anchor = MSO_ANCHOR.MIDDLE
    para(tfc, k, 10.5, True, WHITE, first=True, align=PP_ALIGN.CENTER, space_after=0)
    tfn = textbox(s1, 1.95, y + 0.02, 10.7, 0.40, anchor=MSO_ANCHOR.MIDDLE)
    para(tfn, v, 10.5, False, DARK, first=True, space_after=0)
# ============ 第 2 页：网络结构框图 ============
sA = prs.slides.add_slide(layout_content)
head(sA, "网络结构：YOLOv8s",
     "左：按官方 yolov8.yaml 重绘的结构；右：每一层在做什么、改进从哪里进")
sA.shapes.add_picture(os.path.join(BASE, "汇报", "figures_ppt", "yolov8s_arch_slide.png"),
                      Inches(0.40), Inches(1.26), width=Inches(8.55))
tf = textbox(sA, 0.40, 5.50, 8.55, 0.26)
para(tf, "结构依据 Ultralytics 官方 yolov8.yaml；通道数按 scales 宽度 0.50 缩放。三处改进都不改整体结构，只做局部替换。",
     8.5, False, GRAY, first=True, space_after=0)

PURPLE_D = RGBColor(0x5E, 0x3D, 0xA0)
GOLD = RGBColor(0xB5, 0x7A, 0x0A)

panels = [
    ("#EDF3FB", BLUE, "① 主干 Backbone（CSPDarknet）", [
        "Conv 下采样 + C2f 残差块，末端 SPPF 池化",
        "输出三级特征：P3 80² / P4 40² / P5 20²",
        "宽度 0.50 → 通道 32 / 64 / 128 / 256 / 512",
    ]),
    ("#F5F0FB", PURPLE_D, "② 颈部 Neck（FPN + PAN）", [
        "FPN 自顶向下把语义传下来，PAN 自底向上把位置传回去",
        "三个尺度各做一次 C2f 融合，最终输出 P3 / P4 / P5",
    ]),
    ("#FDEFED", RED, "③ 头部 Head（解耦头 + DFL）", [
        "分类 5 × sigmoid；回归 4 × 16 的分布，不用锚框",
        "推理：DFL 积分还原坐标 → 合并三尺度 → 阈值 → NMS",
    ]),
    ("#FFF8E6", GOLD, "④ 后续改进的三个落点", [
        "① 主干末端加注意力 / 重参数化（不动结构）",
        "② 加 P2 160² 分支，救烟支这类小目标",
        "③ 损失换 WIoU / NWD，抗低质量标注",
    ]),
]
py_, ph, pg = 1.26, 1.20, 0.10
for i, (fill, accent, title, lines) in enumerate(panels):
    y = py_ + i * (ph + pg)
    card = rect(sA, 9.12, y, 3.78, ph, RGBColor.from_string(fill[1:]),
                None, MSO_SHAPE.ROUNDED_RECTANGLE, 0.06)
    card.text_frame.word_wrap = True
    strip = rect(sA, 9.12, y + 0.10, 0.07, ph - 0.20, accent, None,
                 MSO_SHAPE.RECTANGLE)
    strip.text_frame.word_wrap = False
    tf = textbox(sA, 9.28, y + 0.10, 3.52, 0.24)
    para(tf, title, 10.5, True, accent, first=True, space_after=0)
    tf = textbox(sA, 9.28, y + 0.38, 3.52, ph - 0.46)
    for j, ln in enumerate(lines):
        para(tf, "· " + ln, 9, False, DARK, first=(j == 0), space_after=2, line=1.15)

why = rect(sA, 9.12, 6.42, 3.70, 0.76, BEIGE, None, MSO_SHAPE.RECTANGLE)
tfy = why.text_frame
tfy.word_wrap = True
tfy.vertical_anchor = MSO_ANCHOR.MIDDLE
tfy.margin_left = Inches(0.12)
tfy.margin_right = Inches(0.10)
para(tfy, "选型理由", 9.5, True, NAVY, first=True, space_after=2)
para(tfy, "单阶段 + 无锚框 + DFL 分布回归，对小目标与遮挡更稳；3.01 M 参数在 6 GB 显存上可训可跑，符合三周工期。",
     8.5, False, GRAY, space_after=0, line=1.15)

kpis_a = [("3.01 M", "参数量"), ("8.1 GFLOPs", "计算量"), ("640²", "输入尺寸"),
          ("6.9 ms", "单帧推理"), ("5 类", "输出")]
kw2, kg2 = (8.55 - 4 * 0.09) / 5, 0.09
for i, (v, k) in enumerate(kpis_a):
    x = 0.40 + i * (kw2 + kg2)
    bx = rect(sA, x, 5.90, kw2, 0.54, BEIGE, None, MSO_SHAPE.RECTANGLE)
    tf = bx.text_frame
    tf.vertical_anchor = MSO_ANCHOR.MIDDLE
    p = tf.paragraphs[0]
    p.alignment = PP_ALIGN.CENTER
    p.space_after = Pt(0)
    r = p.add_run()
    r.text = v + "  "
    set_font(r, 11, True, NAVY)
    r2 = p.add_run()
    r2.text = k
    set_font(r2, 9, False, GRAY)
sA.notes_slide.notes_text_frame.text = (
    "讲这一页时先说三句话：\n"
    "1) 主干是 CSPDarknet，Conv 下采样 + C2f 残差块，末端 SPPF 做多尺度池化；\n"
    "2) 颈部是 FPN 自顶向下 + PAN 自底向上，输出 P3/P4/P5 三个尺度；\n"
    "3) 头部是解耦头 + DFL 无锚框，分类 5 个 sigmoid、回归 4×16 的分布。\n"
    "改进三处：主干末端加注意力或重参数化（不动结构）、加 P2 小目标分支（烟支只有几十像素）、"
    "损失换 WIoU/NWD（应对低质量标注）。三处都可单独开关，方便做消融。")

# ============ 第 3 页：结果 + 改进 ============
s2 = prs.slides.add_slide(layout_content)
head(s2, "实验结果与后续改进",
     "YOLOv8s 基线：119 轮 / 5.6 小时；验证集 mAP@0.5 = 0.872，独立测试集 0.826")

kpis = [
    ("mAP@0.5（val）", "0.872", NAVY),
    ("mAP@0.5:0.95（val）", "0.615", NAVY),
    ("mAP@0.5（test）", "0.826", BLUE),
    ("推理", "6.9 ms · 100 FPS", GREEN),
]
kw, kg = 2.97, 0.13
for i, (k, v, col) in enumerate(kpis):
    x = 0.55 + i * (kw + kg)
    box = rect(s2, x, 1.30, kw, 0.60, BEIGE, None, MSO_SHAPE.RECTANGLE)
    tf = box.text_frame
    tf.vertical_anchor = MSO_ANCHOR.MIDDLE
    p = tf.paragraphs[0]
    p.space_after = Pt(0)
    r = p.add_run()
    r.text = k + "  "
    set_font(r, 9.5, False, GRAY)
    r2 = p.add_run()
    r2.text = v
    set_font(r2, 15, True, col)

mask = ["吸烟 smoking", "喝水 drinking", "玩手机 phone", "双手离盘 hands_off",
        "安全带 seatbelt", "全部 all"]
rows = [
    ("0.725", "0.446", "0.735"),
    ("0.918", "0.695", "0.811"),
    ("0.909", "0.606", "1.000"),
    ("0.984", "0.765", "0.954"),
    ("0.824", "0.561", "0.630"),
    ("0.872", "0.615", "0.826"),
]
tbl_shape = s2.shapes.add_table(len(rows) + 1, 4, Inches(0.55), Inches(2.04),
                                Inches(5.75), Inches(2.55))
table = tbl_shape.table
for i, w in enumerate([2.35, 1.15, 1.20, 1.05]):
    table.columns[i].width = Inches(w)
table.rows[0].height = Inches(0.40)
for i in range(1, len(rows) + 1):
    table.rows[i].height = Inches(0.34)

for j, h in enumerate(["类别", "val AP@0.5", "val .5:.95", "test .5 ＊"]):
    cell = table.cell(0, j)
    cell.text = ""
    cell.fill.solid()
    cell.fill.fore_color.rgb = NAVY
    cell.vertical_anchor = MSO_ANCHOR.MIDDLE
    p = cell.text_frame.paragraphs[0]
    p.alignment = PP_ALIGN.CENTER
    r = p.add_run()
    r.text = h
    set_font(r, 10, True, WHITE)

for i, (name, vals) in enumerate(zip(mask, rows), start=1):
    is_total = (i == len(mask))
    for j, v in enumerate([name] + list(vals)):
        cell = table.cell(i, j)
        cell.text = ""
        cell.fill.solid()
        cell.fill.fore_color.rgb = BEIGE if is_total else (WHITE if i % 2 else RGBColor(0xF7, 0xF9, 0xFC))
        cell.vertical_anchor = MSO_ANCHOR.MIDDLE
        p = cell.text_frame.paragraphs[0]
        p.alignment = PP_ALIGN.CENTER if j else PP_ALIGN.LEFT
        r = p.add_run()
        r.text = v
        set_font(r, 9.5, is_total or j == 0, NAVY if (j == 0 or is_total) else DARK)

box = rect(s2, 0.55, 4.50, 5.75, 0.80, BEIGE, None, MSO_SHAPE.RECTANGLE)
tf = box.text_frame
tf.margin_left = Inches(0.12)
tf.margin_top = Inches(0.07)
para(tf, "空图误报 12.7%（val）/ 14.0%（test）；4.2% 的预测是“覆盖半屏”的退化大框（smoking 12/14）",
     9, False, DARK, first=True, space_after=1, line=1.1)
para(tf, "＊ test 中 phone 只有 5 个框，1.000 不具统计意义；评估以 val 为准",
     9, True, RED, space_after=1, line=1.1)
para(tf, "→ 加面积先验 + 每类阈值标定即可把误报压下去，不需要重训", 9, False, DARK, space_after=0, line=1.1)

s2.shapes.add_picture(os.path.join(RES, "curves6.png"),
                      Inches(6.42), Inches(1.96), width=Inches(6.44))
tf = textbox(s2, 6.42, 5.02, 6.44, 0.26)
para(tf, "基线模型收敛曲线：119 轮，权重取第 89 轮（fitness 最高）；此后所有改进都在这条曲线上继续", 9, False, GRAY, first=True, align=PP_ALIGN.CENTER)

bar(s2, 0.55, 5.38, 4.10, 0.32, "后续改进（都在这个基线模型上做）", 12)
tf = textbox(s2, 4.80, 5.40, 8.05, 0.28)
para(tf, "数据是单帧图像，没有连续帧，因此不做时序建模；上面三条都在单帧上完成", 9, False, GRAY, first=True, align=PP_ALIGN.RIGHT)
plans = [
    ("① 补吸烟样本", "人工补 300~500 张真实吸烟图，缓解小目标 + 少样本", "AP@0.5  0.72 → 0.82", GREEN),
    ("② 安全带二分类", "拆“系 / 未系”，或对合成图重标肩带区域", "test AP  0.63 → 0.78", GREEN),
    ("③ 单帧后处理", "面积 + 长宽比先验滤大框；每类阈值按验证集重新标定", "空图误报 12.7% → 5%", BLUE),
]
pw, pg = 4.02, 0.14
for i, (t, d, goal, col) in enumerate(plans):
    x = 0.55 + i * (pw + pg)
    card = rect(s2, x, 5.76, pw, 1.18, WHITE, LINE, MSO_SHAPE.ROUNDED_RECTANGLE, 0.10)
    tf = card.text_frame
    tf.margin_left = Inches(0.10)
    tf.margin_top = Inches(0.06)
    para(tf, t, 11, True, NAVY, first=True, space_after=2)
    para(tf, d, 9, False, GRAY, space_after=3, line=1.1)
    p = tf.add_paragraph()
    p.space_after = Pt(0)
    r = p.add_run()
    r.text = "预期  " + goal
    set_font(r, 9.5, True, col)

tf = textbox(s2, 0.55, 7.04, 11.9, 0.26)
para(tf, "权重 训练/runs/v8s_120/weights/best.pt（epoch 89）· 数据 7,219 张 · 训练 5.6 h · 可复现（dms_eval.py / dms_predict.py）",
     9, False, GRAY, first=True)

prs.save(OUT)
print("saved", OUT, os.path.getsize(OUT) / 1024 / 1024, "MB")















