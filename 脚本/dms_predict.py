# -*- coding: utf-8 -*-
"""分心行为检测 —— 推理 / 可视化脚本。

用法：
  # 单张图
  .venv_yolo\Scripts\python.exe dms_predict.py --source path\to\img.jpg
  # 整个目录（默认取 test 集 12 张）
  .venv_yolo\Scripts\python.exe dms_predict.py --source 数据集\5类合并\images\test --limit 12
  # 视频
  .venv_yolo\Scripts\python.exe dms_predict.py --source demo.mp4
  # 摄像头（按 q 退出）
  .venv_yolo\Scripts\python.exe dms_predict.py --source 0

输出：训练/runs/demo/ 下带框图片；同时打印每类检出统计。
"""
import argparse
import glob
import os
import time
from collections import Counter

import cv2
import numpy as np
from ultralytics import YOLO

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("YOLO_CONFIG_DIR", os.path.join(BASE, "Ultralytics"))
DATA = os.path.join(BASE, "数据集", "5类合并", "data.yaml")
DEFAULT_W = os.path.join(BASE, "weights", "baseline_yolov8s.pt")
OUT_DIR = os.path.join(BASE, "runs", "demo")

COLORS = [(56, 56, 255), (151, 157, 255), (31, 112, 255), (29, 178, 255), (49, 210, 207)]


def imread_unicode(path):
    return cv2.imdecode(np.fromfile(path, dtype=np.uint8), cv2.IMREAD_COLOR)


def imwrite_unicode(path, img):
    ok, buf = cv2.imencode(os.path.splitext(path)[1] or ".jpg", img)
    if ok:
        buf.tofile(path)
    return ok


def draw(img, boxes, names, gt=None, show_gt=True):
    canvas = img.copy()
    if show_gt and gt:
        for c, x1, y1, x2, y2 in gt:
            cv2.rectangle(canvas, (int(x1), int(y1)), (int(x2), int(y2)), (0, 200, 0), 1)
            cv2.putText(canvas, "GT:" + names.get(c, str(c)), (int(x1), int(y1) - 4),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 200, 0), 1, cv2.LINE_AA)
    for c, conf, x1, y1, x2, y2 in boxes:
        color = COLORS[c % len(COLORS)]
        cv2.rectangle(canvas, (int(x1), int(y1)), (int(x2), int(y2)), color, 2)
        label = "%s %.2f" % (names.get(c, str(c)), conf)
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 1)
        cv2.rectangle(canvas, (int(x1), int(y1) - th - 6), (int(x1) + tw + 4, int(y1)), color, -1)
        cv2.putText(canvas, label, (int(x1) + 2, int(y1) - 4),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1, cv2.LINE_AA)
    return canvas


def load_gt(lbl_path):
    out = []
    if not os.path.exists(lbl_path):
        return out
    for line in open(lbl_path, encoding="utf-8"):
        p = line.split()
        if len(p) < 5:
            continue
        c, cx, cy, w, h = int(float(p[0])), *map(float, p[1:5])
        out.append((c, cx, cy, w, h))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", default=os.path.join(BASE, "数据集", "5类合并", "images", "test"))
    ap.add_argument("--weights", default=DEFAULT_W)
    ap.add_argument("--imgsz", type=int, default=640)
    ap.add_argument("--conf", type=float, default=0.35)
    ap.add_argument("--limit", type=int, default=12)
    ap.add_argument("--device", default="0")
    ap.add_argument("--no-gt", action="store_true")
    a = ap.parse_args()

    model = YOLO(a.weights)
    names = model.names if isinstance(model.names, dict) else dict(enumerate(model.names))
    os.makedirs(OUT_DIR, exist_ok=True)

    stats = Counter()
    src = a.source

    if src.isdigit():                      # 摄像头
        cap = cv2.VideoCapture(int(src))
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            r = model.predict(frame, imgsz=a.imgsz, conf=a.conf, device=a.device, verbose=False)[0]
            boxes = [(int(b.cls), float(b.conf), *map(float, b.xyxy[0])) for b in r.boxes]
            for b in boxes:
                stats[names[b[0]]] += 1
            cv2.imshow("DMS", draw(frame, boxes, names))
            if cv2.waitKey(1) & 0xFF == ord("q"):
                break
        cap.release()
        cv2.destroyAllWindows()
        return

    if os.path.isdir(src):
        files = sorted(glob.glob(os.path.join(src, "*")))
        files = [f for f in files if f.lower().endswith((".jpg", ".jpeg", ".png", ".bmp"))]
    else:
        files = [src]

    for f in files[: a.limit]:
        img = imread_unicode(f)
        if img is None:
            print("跳过（读不出）:", f)
            continue
        t0 = time.time()
        r = model.predict(img, imgsz=a.imgsz, conf=a.conf, device=a.device, verbose=False)[0]
        dt = (time.time() - t0) * 1000
        boxes = [(int(b.cls), float(b.conf), *map(float, b.xyxy[0])) for b in r.boxes]
        for b in boxes:
            stats[names[b[0]]] += 1

        stem = os.path.splitext(os.path.basename(f))[0]
        gt = []
        lbl = f.replace(os.sep + "images" + os.sep, os.sep + "labels" + os.sep)
        lbl = os.path.splitext(lbl)[0] + ".txt"
        if os.path.exists(lbl):
            h, w = img.shape[:2]
            gt = [(c, (cx - bw / 2) * w, (cy - bh / 2) * h, (cx + bw / 2) * w, (cy + bh / 2) * h)
                  for c, cx, cy, bw, bh in load_gt(lbl)]
        vis = draw(img, boxes, names, gt, show_gt=not a.no_gt)
        out = os.path.join(OUT_DIR, stem + "_pred.jpg")
        imwrite_unicode(out, vis)
        print("%-46s %6.1f ms  %d 框" % (stem[:46], dt, len(boxes)))

    print("\n检出统计:", dict(stats))
    print("结果目录:", OUT_DIR)


if __name__ == "__main__":
    main()
