# -*- coding: utf-8 -*-
"""在「原 5 类数据 + 新标注 webcam 帧」上做增量微调（从现有 best.pt 继续，不从零训）。"""
import os
BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# 必须在导入 ultralytics 之前打补丁（本机禁止进程间管道，multiprocessing 会 EPERM）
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

model = YOLO(os.path.join(BASE, "weights", "baseline_yolov8s.pt"))
model.train(
    data=os.path.join(BASE, "数据集", "增量数据", "dataset.yaml"),
    epochs=12,
    imgsz=640,
    batch=8,
    lr0=0.001,
    lrf=0.1,
    freeze=10,            # 主干前 10 层冻结，只微调后段
    mosaic=0.5,
    patience=20,
    workers=0,
    project=os.path.join(BASE, "训练", "runs"),
    name="v8s_inc",
    exist_ok=True,
    device=0,
)
