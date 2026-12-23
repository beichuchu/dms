# -*- coding: utf-8 -*-
"""手机类域适配微调：在 base 权重上，用“合成手机贴脸 + 真实背景负样本”再训 10 轮。

不动 训练/runs/v8s_120/weights/best.pt，产物写到 训练/runs/v8s_ft_phone。

用法：python 脚本\train_phone_ft.py [epochs] [name]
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

from ultralytics import YOLO  # noqa: E402

BASE_W = os.path.join(BASE, "weights", "baseline_yolov8s.pt")
DATA = os.path.join(BASE, "数据集", "手机合成", "dataset.yaml")
PROJ = os.path.join(BASE, "训练", "runs")

EPOCHS = int(sys.argv[1]) if len(sys.argv) > 1 else 10
NAME = sys.argv[2] if len(sys.argv) > 2 else "v8s_ft_phone"

model = YOLO(BASE_W)
model.train(
    data=DATA,
    epochs=EPOCHS,
    imgsz=640,
    batch=8,
    device=0,
    workers=0,
    project=PROJ,
    name=NAME,
    exist_ok=True,
    amp=True,
    plots=False,
    seed=0,
    patience=15,
    lr0=0.002,
    lrf=0.05,
    warmup_epochs=0.5,
    mosaic=0.3,
    close_mosaic=2,
    fliplr=0.5,
    scale=0.4,
    hsv_h=0.015,
    hsv_s=0.7,
    hsv_v=0.4,
    freeze=10,
)
print("DONE", flush=True)
