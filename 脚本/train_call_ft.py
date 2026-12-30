# -*- coding: utf-8 -*-
"""在 inc 权重上继续做「打电话」专项微调（原 5 类 + 旧 webcam 增量 + 新录制帧）。"""
import os
BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# 本机禁进程间管道，multiprocessing 会 EPERM，导入 ultralytics 前替换 ThreadPool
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

os.environ.setdefault("YOLO_CONFIG_DIR", os.path.join(BASE, "Ultralytics"))
from ultralytics import YOLO

model = YOLO(os.path.join(BASE, "weights", "inc_yolov8s.pt"))
model.train(
    data=os.path.join(BASE, "数据集", "打电话数据", "dataset.yaml"),
    epochs=10,
    imgsz=640,
    batch=8,
    lr0=0.0008,
    lrf=0.1,
    freeze=10,
    mosaic=0.3,
    close_mosaic=2,
    patience=15,
    workers=0,
    project=os.path.join(BASE, "训练", "runs"),
    name="v8s_call",
    exist_ok=True,
    device=0,
)
