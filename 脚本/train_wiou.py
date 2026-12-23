# -*- coding: utf-8 -*-
"""改进三：把边界框回归损失从 CIoU 换成 WIoU v3，其余一切与基线保持一致。

用法：
    python train_wiou.py 120 wiou_v3 8
"""
import os
import sys

# 必须在导入 ultralytics 之前打补丁（本机禁止进程间管道）
import multiprocessing.pool as mpp


class _SerialPool:
    def __init__(self, *args, **kwargs):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def imap(self, func, iterable, chunksize=1):
        return map(func, iterable)

    def imap_unordered(self, func, iterable, chunksize=1):
        return map(func, iterable)

    def map(self, func, iterable, chunksize=1):
        return list(map(func, iterable))

    def close(self):
        pass

    def join(self):
        pass

    def terminate(self):
        pass


mpp.ThreadPool = _SerialPool

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("YOLO_CONFIG_DIR", os.path.join(BASE, "Ultralytics"))
os.environ.setdefault("PYTHONIOENCODING", "utf-8")

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import dms_wiou  # noqa: E402
from ultralytics import YOLO  # noqa: E402

if os.environ.get("USE_CIOU") == "1":
    print("[patch] 对照组：使用原生 CIoU", flush=True)
else:
    print("[patch] BboxLoss ->", dms_wiou.install().__name__, flush=True)

DATA = os.path.join(BASE, "数据集", "5类合并", "data.yaml")
WEIGHT = "yolov8s.pt"
PROJ = os.path.join(BASE, "训练", "runs")

EPOCHS = int(sys.argv[1]) if len(sys.argv) > 1 else 120
NAME = sys.argv[2] if len(sys.argv) > 2 else "wiou_v3"
BATCH = int(sys.argv[3]) if len(sys.argv) > 3 else 8

model = YOLO(WEIGHT)
model.train(
    data=DATA,
    epochs=EPOCHS,
    imgsz=640,
    batch=BATCH,
    device=0,
    workers=0,
    project=PROJ,
    name=NAME,
    exist_ok=True,
    amp=True,
    plots=False,
    seed=0,
    patience=30,
    save_period=5,
    lr0=0.01,
    lrf=0.01,
    mosaic=1.0,
    close_mosaic=max(1, EPOCHS // 10),
    fliplr=0.5,
    scale=0.5,
    hsv_h=0.015,
    hsv_s=0.7,
    hsv_v=0.4,
)

mean = dms_wiou.WIoUv3BboxLoss._iou_mean
print("[check] WIoU 是否真的生效：", mean is not None,
      "| 平滑后的 mean(1-IoU) =", None if mean is None else float(mean), flush=True)
print("DONE")

