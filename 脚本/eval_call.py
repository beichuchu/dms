# -*- coding: utf-8 -*-
"""在「打电话」新标注帧上评估手机类（class 2）检出情况。

用法: python eval_call.py [weights.pt] [conf]
默认 weights/inc_yolov8s.pt，conf=0.25。
打印：全部 141 帧、域内留出 92-109、旧 phone_ear 7 帧 的检出统计。
"""
import os, glob, sys
import numpy as np
import cv2

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("YOLO_CONFIG_DIR", os.path.join(BASE, "Ultralytics"))
from ultralytics import YOLO


def imread_u(p):
    return cv2.imdecode(np.fromfile(p, dtype=np.uint8), cv2.IMREAD_COLOR)


def iou(a, b):
    ax1, ay1, ax2, ay2 = a
    bx1, by1, bx2, by2 = b
    x1, y1 = max(ax1, bx1), max(ay1, by1)
    x2, y2 = min(ax2, bx2), min(ay2, by2)
    inter = max(0, x2 - x1) * max(0, y2 - y1)
    ua = (ax2 - ax1) * (ay2 - ay1) + (bx2 - bx1) * (by2 - by1) - inter
    return inter / ua if ua > 0 else 0


def gt_boxes(lbl_path, W, H):
    out = []
    if not os.path.exists(lbl_path):
        return out
    for line in open(lbl_path, encoding="utf-8"):
        p = line.split()
        if len(p) >= 5 and int(float(p[0])) == 2:
            cx, cy, w, h = map(float, p[1:5])
            out.append(((cx - w / 2) * W, (cy - h / 2) * H,
                        (cx + w / 2) * W, (cy + h / 2) * H))
    return out


def evaluate(m, img_dir, lbl_dir, files, conf):
    total_gt = matched = pos_frames = hit_frames = neg_frames = fp_frames = 0
    for f in files:
        stem = os.path.splitext(os.path.basename(f))[0]
        lp = os.path.join(lbl_dir, stem + ".txt")
        img = imread_u(f)
        H, W = img.shape[:2]
        gts = gt_boxes(lp, W, H)
        r = m.predict(img, conf=conf, verbose=False, imgsz=640)[0]
        preds = []
        if r.boxes is not None:
            for b in r.boxes:
                if int(b.cls[0]) != 2:
                    continue
                preds.append(tuple(map(float, b.xyxy[0])))
        if gts:
            pos_frames += 1
            hits = sum(1 for g in gts if any(iou(g, p) >= 0.5 for p in preds))
            matched += hits
            total_gt += len(gts)
            if hits == len(gts):
                hit_frames += 1
        else:
            neg_frames += 1
            if preds:
                fp_frames += 1
    return dict(total_gt=total_gt, matched=matched,
                box_rec=round(matched / max(total_gt, 1), 3),
                pos_frames=pos_frames, hit_frames=hit_frames,
                frame_rec=round(hit_frames / max(pos_frames, 1), 3),
                neg_frames=neg_frames, fp_frames=fp_frames,
                frame_fpr=round(fp_frames / max(neg_frames, 1), 3))


def main():
    w = sys.argv[1] if len(sys.argv) > 1 else os.path.join(BASE, "weights", "inc_yolov8s.pt")
    conf = float(sys.argv[2]) if len(sys.argv) > 2 else 0.25
    m = YOLO(w)
    new = os.path.join(BASE, "数据集", "webcam", "20261230_112547_call")
    imgs = sorted(glob.glob(os.path.join(new, "images", "*.jpg")))
    print("权重:", os.path.basename(w), " conf:", conf)
    print("全部 141 帧:", evaluate(m, os.path.join(new, "images"), os.path.join(new, "labels"), imgs, conf))
    hold = [i for i in list(range(92, 100)) + list(range(100, 110)) if i < len(imgs)]
    print("留出 92-109:", evaluate(m, os.path.join(new, "images"), os.path.join(new, "labels"),
                                   [imgs[i] for i in hold], conf))
    pe = sorted(glob.glob(os.path.join(BASE, "数据集", "webcam", "phone_ear", "*.jpg")))
    hit = 0
    det = []
    for f in pe:
        img = imread_u(f)
        r = m.predict(img, conf=conf, verbose=False, imgsz=640)[0]
        n = 0 if r.boxes is None else sum(1 for b in r.boxes if int(b.cls[0]) == 2)
        if n:
            hit += 1
        det.append(n)
    print("旧 phone_ear 7 帧: 出框帧 %d/%d  每帧框数 %s" % (hit, len(pe), det))


if __name__ == "__main__":
    main()
