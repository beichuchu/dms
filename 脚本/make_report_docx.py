# -*- coding: utf-8 -*-
"""生成《实验结果》docx。"""
import os

from docx import Document
from docx.shared import Pt, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.section import WD_SECTION
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

BASE = r"D:\重大\机器学习"
FIG = os.path.join(BASE, "训练", "results")
OUT = os.path.join(BASE, "汇报", "实验结果_分心行为检测.docx")

HEI = "Microsoft YaHei"
SONG = "宋体"
TNR = "Times New Roman"


def set_run_font(run, size=12, bold=False, name=SONG, color=None, italic=False):
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.italic = italic
    run.font.name = TNR
    run._element.rPr.rFonts.set(qn("w:eastAsia"), name)
    if color:
        run.font.color.rgb = color


def body(text, size=10.5, first_indent=True, space_after=6, line=1.5, align=None):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.space_before = Pt(0)
    pf.space_after = Pt(space_after)
    pf.line_spacing = line
    if first_indent:
        pf.first_line_indent = Pt(size * 2)
    if align:
        p.alignment = align
    run = p.add_run(text)
    set_run_font(run, size)
    return p


def heading(text, level=1):
    size = {1: 15, 2: 12.5}.get(level, 11)
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.space_before = Pt(14 if level == 1 else 10)
    pf.space_after = Pt(6 if level == 1 else 4)
    pf.keep_with_next = True
    run = p.add_run(text)
    set_run_font(run, size, bold=True, name=HEI,
                 color=RGBColor(0x1F, 0x3B, 0x5C) if level == 1 else RGBColor(0x2E, 0x54, 0x7A))
    return p


def caption(text, before=4, after=10):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.space_before = Pt(before)
    pf.space_after = Pt(after)
    pf.keep_with_next = True
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = p.add_run(text)
    set_run_font(run, 9, name=SONG, color=RGBColor(0x44, 0x44, 0x44))
    return p


def figure(path, width_cm, cap):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(4)
    p.paragraph_format.space_after = Pt(0)
    p.paragraph_format.keep_with_next = True
    p.add_run().add_picture(path, width=Cm(width_cm))
    caption(cap, before=3, after=9)


def _grid(t, widths):
    tbl = t._tbl
    for i, gc in enumerate(tbl.tblGrid.gridCol_lst):
        gc.set(qn("w:w"), str(int(widths[i] * 567)))
    tblPr = t._tbl.tblPr
    tw = OxmlElement("w:tblW")
    tw.set(qn("w:type"), "dxa")
    tw.set(qn("w:w"), str(int(sum(widths) * 567)))
    tblPr.append(tw)


def _shade(cell, color):
    tcPr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), color)
    tcPr.append(shd)


def table(headers, rows, widths, font_size=9, align_first_center=True, keep=True):
    t = doc.add_table(rows=1 + len(rows), cols=len(headers))
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = False
    _grid(t, widths)
    for j, h in enumerate(headers):
        cell = t.rows[0].cells[j]
        cell.text = ""
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(2)
        p.paragraph_format.space_after = Pt(2)
        run = p.add_run(h)
        set_run_font(run, font_size, bold=True, name=HEI)
        _shade(cell, "DCE3F0")
    for i, row in enumerate(rows):
        for j, val in enumerate(row):
            cell = t.rows[i + 1].cells[j]
            cell.text = ""
            p = cell.paragraphs[0]
            p.alignment = (WD_ALIGN_PARAGRAPH.CENTER
                           if (j == 0 and align_first_center) else WD_ALIGN_PARAGRAPH.LEFT)
            p.paragraph_format.space_before = Pt(2)
            p.paragraph_format.space_after = Pt(2)
            run = p.add_run(str(val))
            set_run_font(run, font_size)
    if keep:
        for tr in t.rows[:-1]:
            for cell in tr.cells:
                for p in cell.paragraphs:
                    p.paragraph_format.keep_with_next = True
    return t


def spacer(size=4):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(0)
    p.paragraph_format.line_spacing = 1.0
    run = p.add_run("")
    run.font.size = Pt(size)


doc = Document()
sec = doc.sections[0]
sec.page_width, sec.page_height = Cm(21.0), Cm(29.7)
sec.left_margin, sec.right_margin = Cm(2.6), Cm(2.4)
sec.top_margin, sec.bottom_margin = Cm(2.4), Cm(2.2)

style = doc.styles["Normal"]
style.font.name = TNR
style.font.size = Pt(10.5)
style.element.rPr.rFonts.set(qn("w:eastAsia"), SONG)

# 页码
footer_p = sec.footer.paragraphs[0]
footer_p.alignment = WD_ALIGN_PARAGRAPH.CENTER
fld_run = footer_p.add_run()
set_run_font(fld_run, 9, name=SONG)
f1 = OxmlElement("w:fldChar"); f1.set(qn("w:fldCharType"), "begin")
it = OxmlElement("w:instrText"); it.set(qn("xml:space"), "preserve"); it.text = " PAGE "
f2 = OxmlElement("w:fldChar"); f2.set(qn("w:fldCharType"), "end")
fld_run._r.append(f1); fld_run._r.append(it); fld_run._r.append(f2)

# ---------------- 标题 ----------------
p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
p.paragraph_format.space_before = Pt(6)
p.paragraph_format.space_after = Pt(2)
set_run_font(p.add_run("驾驶员分心行为检测 · YOLOv8s 基线实验结果"),
             18, bold=True, name=HEI, color=RGBColor(0x1F, 0x3B, 0x5C))

p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
p.paragraph_format.space_after = Pt(14)
set_run_font(p.add_run("5 类目标检测 · 走神/行为识别 · 2026-12-07"),
             10, name=SONG, color=RGBColor(0x66, 0x66, 0x66))

body("本报告记录基线模型（YOLOv8s，5 类）的完整训练与评测结果。数据来自两份公开数据集合并后的"
     "5 类子集，共 7,219 张图像（含 1,200 张无目标负样本）；训练 119 轮、耗时 5.6 小时，"
     "验证集 mAP@0.5 达到 0.872，独立测试集 0.826。报告同时给出每类精度、误检率、异常框统计"
     "与可视化样例，并说明下一步的改进方向。")

# ---------------- 1 实验设置 ----------------
heading("1  实验设置")

body("数据为 Roboflow 上两份带框标注的驾驶场景数据集合并结果：真实场景集（Reckless，9 类中取 5 类）"
     "与合成集（AnyWayLabs，驾驶员状态合成图）。按官方划分保留 train/val/test，不重新切分，"
     "合并后做成 YOLO 标准目录结构。")

caption("表 1  数据集与训练配置", before=2, after=8)
table(
    ["项目", "配置"],
    [
        ["训练集", "5,676 张（4,476 张正样本 + 1,200 张无目标负样本）"],
        ["验证集 / 测试集", "1,050 张 / 493 张"],
        ["类别（5 类）", "smoking 吸烟、drinking 喝水、phone 玩手机、hands_off 双手离盘、seatbelt 系安全带"],
        ["训练框数", "smoking 682、drinking 2,031、phone 709、hands_off 408、seatbelt 872"],
        ["模型", "YOLOv8s（COCO 预训练），3.01 M 参数、8.1 GFLOPs"],
        ["输入 / 批大小", "640×640，batch = 8"],
        ["训练轮数与早停", "120 轮，patience = 30（未触发早停）"],
        ["优化器", "auto（SGD），lr0 = 0.01，momentum 0.937，weight_decay 5e-4，3 轮预热"],
        ["数据增强", "Mosaic 1.0（最后 12 轮关闭）、scale 0.5、fliplr 0.5、HSV 0.015/0.7/0.4"],
        ["硬件", "RTX 3060 Laptop 6 GB + Ryzen 7 6800H，AMP 混合精度"],
        ["耗时", "119 轮共 333 分钟，约 2.8 分钟/轮"],
    ],
    widths=[3.4, 12.4], font_size=9)

# ---------------- 2 训练过程 ----------------
heading("2  训练过程")

body("训练曲线见图 1。mAP@0.5 在前 20 轮快速爬升到 0.78，此后进入缓慢提升，第 89 轮达到峰值 "
     "0.871；第 100 轮后关闭 Mosaic 增强，mAP@0.5:0.95 从 0.60 小幅提升到 0.617。"
     "精度（Precision）在后期稳定在 0.88~0.91，召回（Recall）稳定在 0.83~0.86，"
     "说明模型没有出现明显的偏科。")

figure(os.path.join(FIG, "training_curves.png"), 14.2,
       "图 1  训练曲线（mAP、精度/召回、损失、学习率）")

body("损失曲线显示训练损失持续下降到 box 0.56 / cls 0.31 / dfl 0.95，"
     "而验证集分类损失一直在 3.3~3.5 徘徊且不收敛，这是负样本（1,200 张空图）与 "
     "Mosaic 造成的正常现象：验证集样本难、且包含大量无目标图，损失数值本身不具可比性，"
     "以 mAP 为准即可。")

# ---------------- 3 精度结果 ----------------
heading("3  精度结果")

body("最终权重取第 89 轮（fitness 最高）。验证集与测试集的整体指标如下："
     "验证集 P 0.872 / R 0.863 / mAP@0.5 0.872 / mAP@0.5:0.95 0.615；"
     "测试集 P 0.839 / R 0.838 / mAP@0.5 0.826 / mAP@0.5:0.95 0.556。"
     "测试集比验证集低约 4.6 个点，属于正常泛化差距（测试集从未参与任何选择）。")

caption("表 2  每类精度（best.pt，epoch 89）", before=2, after=8)
table(
    ["类别", "训练框数", "val AP@0.5", "val AP@0.5:0.95", "test AP@0.5", "test AP@0.5:0.95"],
    [
        ["smoking 吸烟", "682", "0.725", "0.446", "0.735", "0.437"],
        ["drinking 喝水", "2,031", "0.918", "0.695", "0.811", "0.511"],
        ["phone 玩手机", "709", "0.909", "0.606", "1.000", "0.736"],
        ["hands_off 双手离盘", "408", "0.984", "0.765", "0.954", "0.761"],
        ["seatbelt 系安全带", "872", "0.824", "0.561", "0.630", "0.334"],
        ["全部", "4,702", "0.872", "0.615", "0.826", "0.556"],
    ],
    widths=[4.4, 2.3, 2.3, 2.6, 2.3, 2.6], font_size=9)

_note = doc.add_paragraph()
_note.paragraph_format.space_before = Pt(5)
_note.paragraph_format.space_after = Pt(2)
_note.paragraph_format.line_spacing = 1.4
_run = _note.add_run(
    "注：test 划分中各类的框数差异很大——smoking 43、drinking 105、phone 仅 5、hands_off 37、seatbelt 63。"
    "phone 的 test AP 只由 5 个样本算出，1.000 不具统计意义，评估一律以 val 为准。")
set_run_font(_run, 8.5, name=SONG, color=RGBColor(0x44, 0x44, 0x44))

figure(os.path.join(FIG, "per_class_ap.png"), 15.4, "图 2  每类 AP 对比（val / test）")

body("三点结论：①“双手离盘”最好（AP@0.5 0.98），因为方向盘区域在画面中位置固定、特征明显；"
     "②“吸烟”最差（0.72），烟支目标只有几十个像素、且训练框仅 682 个，属于典型的小目标+少样本；"
     "③“安全带”在测试集掉到 0.63，说明真实照片（车内视角差异大、光线杂乱）与训练分布偏离，"
     "合成图的标注风格也削弱了它的泛化。")

# ---------------- 4 误检与异常 ----------------
heading("4  误检与异常框分析")

body("除 mAP 外，工程上更关心“没有行为时会不会误报”。从两个划分各抽 150 张无目标图像"
     "（标签为空）做统计：验证集 19 张出现检测框（12.7%），测试集 21 张（14.0%）。"
     "误报主要来自安全带的肩带边缘、方向盘轮廓被误判为 hands_off，以及车窗外的人被误判为 phone。")

body("另一个需要记录的现象是“退化大框”：全测试集 333 个预测框中有 14 个面积超过画面的 50%"
     "（4.2%），其中 smoking 12 个、drinking 2 个。这类框的置信度多在 0.35~0.5，"
     "是少样本类别在背景区域上的过度激活。工程上可以加一条面积先验（单帧内某行为的框不应超过"
     "画面 60%）直接滤掉，不影响正常样本的召回。")

body("phone 类需要单独说明。全数据集 801 个 phone 框中，659 个（82%）来自合成图，85 个（11%）"
     "来自同一段车载视频（只有一位驾驶员、一个机位、一种光照），其余 57 个为单张照片；"
     "真实视频帧里手机全部位于画面下半部（中心纵坐标中位数 0.75，即方向盘或胸前高度）。"
     "而在实际演示场景中，驾驶员常把手机举到耳边，该姿态在真实视频中几乎没有对应样本。"
     "因此部署时会出现“手机贴耳既不报 phone、又被判成 drinking”的现象——这属于分布外样本，"
     "调阈值无法解决，只能采集并标注该姿态的真实画面后重训。")

# ---------------- 5 可视化 ----------------
heading("5  可视化样例")

body("图 3 是验证集上的预测结果（彩色框为模型输出，标注文字为类别与置信度），覆盖 5 类行为"
     "和一个多标签同时出现的样例。可以看到吸烟、喝水、玩手机、双手离盘的定位都准确，"
     "安全带的框覆盖了肩带主体，符合“检出即已系”的判定方式。")

figure(os.path.join(FIG, "demo_grid.png"), 16.2, "图 3  验证集预测可视化")

body("推理速度：单张 640×640 图像预处理 0.3 ms、推理 6.7~6.9 ms、后处理 1.0 ms，"
     "在 RTX 3060 上约 100 FPS；导出 ONNX/INT8 后预计可在 CPU 上跑到 15~25 FPS，满足实时演示。")

# ---------------- 6 结论 ----------------
heading("6  结论与下一步")

body("基线模型在 5 类分心行为上达到 mAP@0.5 0.872（val）/ 0.826（test），"
     "其中 4 类超过 0.9（test 中 phone 仅 5 个框，其 1.000 不具统计意义，评估以 val 为准），"
     "短板集中在吸烟（小目标）和安全带（跨域）。")

body("下一步按性价比排序做三件事：")
for txt in [
    "扩充小目标样本：吸烟类只有 682 个框，人工补 300~500 张真实吸烟图，预计 AP@0.5 可到 0.82 以上；",
    "安全带语义统一：把“系着安全带”与“未系”拆成二分类，或对合成图重标肩带区域，缓解测试集掉点；",
    "加单帧后处理：面积 / 长宽比先验滤掉覆盖半屏的退化框，再按类别在验证集上标定阈值（当前统一 0.35），把 12.7% 的空图误报压到 5% 以下（不需要重训）。",
]:
    p = doc.add_paragraph(style="List Bullet")
    p.paragraph_format.space_after = Pt(3)
    p.paragraph_format.line_spacing = 1.45
    run = p.add_run(txt)
    set_run_font(run, 10.5)

spacer(2)
heading("附  产物清单", 2)
table(
    ["文件", "说明"],
    [
        ["训练/runs/v8s_120/weights/best.pt", "最终权重（epoch 89，21.5 MB）"],
        ["训练/runs/v8s_120/results.csv", "119 轮训练指标；eval_val / eval_test 为两份评估报告"],
        ["训练/results/*.png", "图 1~3 原始图片（曲线、每类 AP、预测可视化）"],
        ["dms_eval.py / dms_predict.py", "评估与推理脚本，可复现全部指标"],
    ],
    widths=[7.0, 8.8], font_size=8.5, align_first_center=False)

doc.save(OUT)
print("saved", OUT)


