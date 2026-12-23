# -*- coding: utf-8 -*-
"""评估增量模型：原 val 1050 张 + 域内留出 10 张"""
import os, sys
BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
import multiprocessing.pool as mpp
class _S:
    def __init__(self,*a,**k): pass
    def __enter__(self): return self
    def __exit__(self,*a): return False
    def imap(self, func, iterable, chunksize=1, **kw): return map(func, iterable)
    def imap_unordered(self, func, iterable, chunksize=1, **kw): return map(func, iterable)
    def map(self, func, iterable, chunksize=1, **kw): return list(map(func, iterable))
    def close(self): pass
    def join(self): pass
    def terminate(self): pass
mpp.ThreadPool = _S
os.environ.setdefault("YOLO_CONFIG_DIR", os.path.join(BASE, "Ultralytics"))
from ultralytics import YOLO

weights = sys.argv[1] if len(sys.argv) > 1 else os.path.join(BASE, "weights", "inc_yolov8s.pt")
m = YOLO(weights)

# 1) 原 val
r = m.val(data=os.path.join(BASE, "数据集", "5类合并", "data.yaml"), imgsz=640, workers=0, verbose=False)
print("原val mAP50=%.4f mAP50-95=%.4f" % (r.box.map50, r.box.map))
per = {m.names[i]: round(float(r.box.ap50[i]), 4) for i in range(len(r.box.ap50))}
print("原val 每类AP50:", per)

# 2) 域内留出 10 张
vp = os.path.join(BASE, "数据集", "增量数据", "dataset_val.yaml")
yaml = "path: %s\ntrain: 数据集/5类合并/images/train\nval: 数据集/增量数据/images/val\nnc: 5\nnames: ['smoking','drinking','phone','hands_off','seatbelt']\n" % BASE.replace("\\", "/")
open(vp, "w", encoding="utf-8").write(yaml)
r2 = m.val(data=vp, imgsz=640, workers=0, verbose=False)
print("域内holdout mAP50=%.4f phoneAP50=%.4f" % (r2.box.map50, float(r2.box.ap50[2])))