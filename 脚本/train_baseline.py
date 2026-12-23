# -*- coding: utf-8 -*-
"""分心行为检测：YOLOv8s 训练脚本。

说明：当前运行环境禁止进程间管道（multiprocessing 会报 WinError 5），
因此在导入 ultralytics 之前把 ThreadPool 换成串行实现，其余逻辑不变。
"""
import os
import sys

# 必须在导入 ultralytics 之前打补丁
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

from ultralytics import YOLO  # noqa: E402

DATA = os.path.join(BASE, "数据集", "5类合并", "data.yaml")
WEIGHT = "yolov8s.pt"
PROJ = os.path.join(BASE, "训练", "runs")

EPOCHS = int(sys.argv[1]) if len(sys.argv) > 1 else 10
NAME = sys.argv[2] if len(sys.argv) > 2 else "smoke"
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
print("DONE")
