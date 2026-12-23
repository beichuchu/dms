# -*- coding: utf-8 -*-
"""分心行为检测 —— 评估脚本。

用法（训练结束后）：
  .venv_yolo\Scripts\python.exe dms_eval.py
  .venv_yolo\Scripts\python.exe dms_eval.py --weights weights\baseline_yolov8s.pt --split val
  .venv_yolo\Scripts\python.exe dms_eval.py --fast      # 只取 100 张图快速自检

输出：
  训练/runs/eval_<split>/       PR 曲线、混淆矩阵、val 批次图
  训练/runs/eval_<split>/report.md   每类 AP 汇总 + 背景误检率
"""
import argparse
import os
import random
import sys

import multiprocessing.pool as mpp


class _SerialPool:  # 当前环境禁止进程管道，串行化
    def __init__(self, *a, **k):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    @staticmethod
    def _args(args, kwargs):
        fn = kwargs.get("func", kwargs.get("fn"))
        it = kwargs.get("iterable", kwargs.get("it"))
        if fn is None and args:
            fn = args[0]
        if it is None and len(args) > 1:
            it = args[1]
        return fn, it

    def imap(self, *args, **kwargs):
        fn, it = self._args(args, kwargs)
        return map(fn, it)

    def imap_unordered(self, *args, **kwargs):
        fn, it = self._args(args, kwargs)
        return map(fn, it)

    def map(self, *args, **kwargs):
        fn, it = self._args(args, kwargs)
        return list(map(fn, it))

    def close(self):
        pass

    def join(self):
        pass

    def terminate(self):
        pass


mpp.ThreadPool = _SerialPool

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("YOLO_CONFIG_DIR", os.path.join(BASE, "Ultralytics"))

import cv2  # noqa: E402
import numpy as np  # noqa: E402
from ultralytics import YOLO  # noqa: E402

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(BASE, "数据集", "5类合并", "data.yaml")
DEFAULT_W = os.path.join(BASE, "weights", "baseline_yolov8s.pt")


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--weights", default=DEFAULT_W)
    p.add_argument("--split", default="val", choices=["val", "test"])
    p.add_argument("--imgsz", type=int, default=640)
    p.add_argument("--batch", type=int, default=8)
    p.add_argument("--device", default="0")
    p.add_argument("--conf", type=float, default=0.25, help="背景误检统计用的置信度阈值")
    p.add_argument("--fast", action="store_true", help="只测 100 张，用于自检")
    return p.parse_args()


def imread_unicode(path):
    data = np.fromfile(path, dtype=np.uint8)
    return cv2.imdecode(data, cv2.IMREAD_COLOR)


def imwrite_unicode(path, img):
    ok, buf = cv2.imencode(os.path.splitext(path)[1], img)
    if ok:
        buf.tofile(path)
    return ok


def main():
    a = parse_args()
    if not os.path.exists(a.weights):
        sys.exit("找不到权重: %s" % a.weights)

    model = YOLO(a.weights)
    project = os.path.join(BASE, "runs")
    name = "eval_%s%s" % (a.split, "_fast" if a.fast else "")

    kw = dict(data=DATA, split=a.split, imgsz=a.imgsz, batch=a.batch,
              workers=0, device=a.device, project=project, name=name,
              exist_ok=True, plots=True, verbose=False, conf=0.001, iou=0.6)
    if a.fast:
        kw["fraction"] = 0.02       # 只验证 2% 的图

    m = model.val(**kw)
    box = m.box
    names = m.names if isinstance(m.names, dict) else dict(enumerate(m.names))

    lines = []
    lines.append("# 评估报告（%s）\n" % a.split)
    lines.append("- 权重：`%s`" % a.weights)
    lines.append("- 整体：Precision %.3f  Recall %.3f  mAP50 %.3f  mAP50-95 %.3f\n"
                 % (box.mp, box.mr, box.map50, box.map))
    lines.append("| 类别 | AP50 | AP50-95 |")
    lines.append("|---|---|---|")
    for i, idx in enumerate(box.ap_class_index):
        cname = names.get(int(idx), str(idx))
        lines.append("| %s | %.3f | %.3f |"
                     % (cname, box.ap50[i], box.maps[i]))
    lines.append("")

    # 背景误检：无 GT 的图里出现检测框的比例
    img_dir = os.path.join(BASE, "数据集", "5类合并", "images", a.split)
    lbl_dir = os.path.join(BASE, "数据集", "5类合并", "labels", a.split)
    bg = []
    for fn in os.listdir(img_dir):
        stem, _ = os.path.splitext(fn)
        lp = os.path.join(lbl_dir, stem + ".txt")
        if os.path.exists(lp) and os.path.getsize(lp) == 0:
            bg.append(os.path.join(img_dir, fn))
    random.seed(0)
    random.shuffle(bg)
    bg = bg[:150]
    fp_imgs = 0
    for p in bg:
        im = imread_unicode(p)
        if im is None:
            continue
        r = model.predict(im, imgsz=a.imgsz, conf=a.conf, device=a.device, verbose=False)[0]
        if len(r.boxes) > 0:
            fp_imgs += 1
    rate = fp_imgs / len(bg) if bg else 0.0
    lines.append("- 背景误检：抽 %d 张无目标图，%d 张出现检测框，误报率 **%.1f%%**\n"
                 % (len(bg), fp_imgs, rate * 100))

    out = os.path.join(project, name)
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(out, "report.md"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines))

    print("\n".join(lines))
    print("报告已写入:", os.path.join(out, "report.md"))


if __name__ == "__main__":
    main()

