# 使用标注集中实际出现的类别编号评估检测模型，并单独统计空标签图片的误检
from pathlib import Path
from tempfile import TemporaryDirectory
import yaml
import argparse
import os
import random
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("YOLO_CONFIG_DIR", os.path.join(BASE, "Ultralytics"))

import cv2  # noqa: E402
import numpy as np  # noqa: E402
from ultralytics import YOLO  # noqa: E402
import torch
DATA = os.path.join(BASE, "数据集", "5类合并", "data.yaml")
DEFAULT_W = os.path.join(BASE, "weights", "baseline_yolov8s.pt")


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--weights", default=DEFAULT_W)
    p.add_argument("--split", default="val", choices=["val", "test"])
    p.add_argument("--imgsz", type=int, default=640)
    p.add_argument("--batch", type=int, default=8)
    p.add_argument("--device", default="0" if torch.cuda.is_available() else "cpu")
    p.add_argument("--conf", type=float, default=0.25, help="背景误检统计用的置信度阈值")
    p.add_argument("--fast", action="store_true", help="固定随机种子，最多抽取100张图片自检")
    return p.parse_args()


def imread_unicode(path):
    data = np.fromfile(path, dtype=np.uint8)
    return cv2.imdecode(data, cv2.IMREAD_COLOR) if data.size else None


# box是Ultralytics的检测指标，names按模型原始类别编号索引
def class_metrics(box, names):
    full = names if isinstance(names, dict) else dict(enumerate(names))
    result = {name: None for name in full.values()}
    # ap和ap50只含有标注的类别，二者均按ap_class_index的行序读取
    for row, index in enumerate(box.ap_class_index):
        result[full[int(index)]] = (float(box.ap50[row]), float(box.ap[row]))
    return result


# 将抽样清单写入临时配置，确保实际验证集与报告使用同一组图片
def sample_config(folder, split, images):
    config = yaml.safe_load(Path(DATA).read_text(encoding="utf-8"))
    listing = Path(folder) / "images.txt"
    listing.write_text("\n".join(p.as_posix() for p in images) + "\n", encoding="utf-8")
    config["path"] = Path(DATA).parent.as_posix()
    config[split] = listing.as_posix()
    config.pop("download", None)
    target = Path(folder) / "sample.yaml"
    target.write_text(yaml.safe_dump(config, allow_unicode=True), encoding="utf-8")
    return str(target)


def main():
    a = parse_args()
    if not os.path.exists(a.weights):
        sys.exit("找不到权重: %s" % a.weights)

    image_dir = Path(DATA).parent / "images" / a.split
    files = sorted(p for p in image_dir.glob("*") if p.suffix.lower() in (".jpg", ".jpeg", ".png", ".bmp"))
    if not files or not Path(DATA).is_file():
        sys.exit(f"缺少数据配置或验证图片：{image_dir}")
    if a.fast and len(files) > 100:
        files = random.Random(0).sample(files, 100)
    model = YOLO(a.weights)
    project = os.path.join(BASE, "训练", "runs")
    name = "eval_%s%s" % (a.split, "_fast" if a.fast else "")

    kw = dict(data=DATA, split=a.split, imgsz=a.imgsz, batch=a.batch,
              workers=0, device=a.device, project=project, name=name,
              exist_ok=False, plots=True, verbose=False, conf=0.001, iou=0.6)
    with TemporaryDirectory() as tmp:
        if a.fast:
            kw["data"] = sample_config(tmp, a.split, files)
        m = model.val(**kw)
    box = m.box
    names = m.names if isinstance(m.names, dict) else dict(enumerate(m.names))

    lines = []
    lines.append("# 评估报告（%s）\n" % a.split)
    lines.append("- 权重：`%s`" % a.weights)
    scope = "抽样自检" if a.fast else "完整划分"
    lines.append(f"- {scope}清单共{len(files)}张图片，按模型原始框计算，未应用线上分类阈值及几何过滤")
    if len(box.ap_class_index):
        lines.append("- 有标注类别的整体指标为Precision %.3f  Recall %.3f  mAP50 %.3f  mAP50-95 %.3f\n"
                     % (box.mp, box.mr, box.map50, box.map))
    else:
        lines.append("- 没有可用的正样本，无法统计AP\n")
    lines.append("| 类别 | AP50 | AP50-95 |")
    lines.append("|---|---|---|")
    for name_cn, scores in class_metrics(box, names).items():
        if scores is None:
            lines.append(f"| {name_cn} | 无有效样本 | — |")
        else:
            lines.append("| %s | %.3f | %.3f |" % (name_cn, *scores))
    lines.append("")

    # 背景误检：无 GT 的图里出现检测框的比例
    lbl_dir = Path(DATA).parent / "labels" / a.split
    bg = []
    for image in files:
        label = lbl_dir / (image.stem + ".txt")
        if label.is_file() and not label.read_text(encoding="utf-8-sig").strip():
            bg.append(image)
    random.Random(0).shuffle(bg)
    bg = bg[:150]
    fp_imgs = 0
    readable = 0
    for p in bg:
        im = imread_unicode(p)
        if im is None:
            continue
        readable += 1
        r = model.predict(im, imgsz=a.imgsz, conf=a.conf, device=a.device, verbose=False)[0]
        if len(r.boxes) > 0:
            fp_imgs += 1
    if readable:
        rate = 100 * fp_imgs / readable
        lines.append(f"- 背景误检按模型原始框统计，置信度阈值为{a.conf}，可读空标签图{readable}张，"
                     f"其中{fp_imgs}张出现检测框，误报率为{rate:.1f}%")
    else:
        lines.append("- 没有可读的空标签图片，背景误检率未计算")

    out = m.save_dir
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(out, "report.md"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines))

    print("\n".join(lines))
    print("报告已写入:", os.path.join(out, "report.md"))


if __name__ == "__main__":
    main()

