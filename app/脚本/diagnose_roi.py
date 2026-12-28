# -*- coding: utf-8 -*-
"""诊断：把整帧和“人脸 ROI 裁剪”两种输入下的检出结果对比一下，
看摄像头场景里的误检到底是被什么放大的（尺度？背景？）"""
import glob
import os

import cv2
import numpy as np

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
W = os.path.join(BASE, "weights", "baseline_yolov8s.pt")
FRAMES = sorted(glob.glob(os.path.join(BASE, "数据集", "webcam", "neg", "*.jpg")))
NAMES = {0: "吸烟", 1: "喝水", 2: "玩手机", 3: "双手离盘", 4: "安全带"}


def imread_u(p):
    return cv2.imdecode(np.fromfile(p, dtype=np.uint8), cv2.IMREAD_COLOR)


def load_yolo():
    os.environ.setdefault("YOLO_CONFIG_DIR", os.path.join(BASE, "Ultralytics"))
    from ultralytics import YOLO
    return YOLO(W)


def face_roi(img, model_path):
    """YuNet 找人脸 -> 外扩 2.6 倍做人 ROI；找不到就返回整图"""
    H, Wd = img.shape[:2]
    try:
        det = cv2.FaceDetectorYN.create(model_path, "", (Wd, H), 0.6, 0.3, 500)
        _, faces = det.detect(img)
    except Exception:
        return 0, 0, Wd, H
    if faces is None or len(faces) == 0:
        return 0, 0, Wd, H
    f = max(faces, key=lambda r: r[2] * r[3])
    x, y, w, h = f[:4]
    cx, cy = x + w / 2, y + h / 2
    s = 2.6
    x1 = int(max(0, cx - w * s / 2)); y1 = int(max(0, cy - h * s / 2))
    x2 = int(min(Wd, cx + w * s / 2)); y2 = int(min(H, cy + h * s / 2))
    if x2 - x1 < 64 or y2 - y1 < 64:
        return 0, 0, Wd, H
    return x1, y1, x2, y2


def summarize(model, frames, roi_model=None, conf=0.25, roi=False):
    giant = 0; per_cls = {k: 0 for k in NAMES}; frames_with_box = 0
    for p in frames:
        img = imread_u(p)
        if img is None:
            continue
        H, Wd = img.shape[:2]
        x1 = y1 = 0; x2 = Wd; y2 = H
        if roi:
            x1, y1, x2, y2 = face_roi(img, roi_model)
        crop = img[y1:y2, x1:x2]
        r = model.predict(crop, conf=conf, iou=0.7, verbose=False, imgsz=640)[0]
        boxes = r.boxes
        if boxes is None or len(boxes) == 0:
            continue
        frames_with_box += 1
        for b in boxes:
            bw = float(b.xywh[0][2]); bh = float(b.xywh[0][3])
            ch, cw = crop.shape[:2]
            if bw * bh > 0.55 * cw * ch:
                giant += 1
            per_cls[int(b.cls[0])] += 1
    n = len(frames)
    print("  输入=%s  conf=%.2f" % ("人脸ROI" if roi else "整帧", conf))
    print("    有检出的帧 %d/%d，超过半屏的大框 %d 个" % (frames_with_box, n, giant))
    print("    各类框数：" + "  ".join("%s %d" % (NAMES[k], v) for k, v in per_cls.items()))
    return per_cls, giant


if __name__ == "__main__":
    model = load_yolo()
    roi_path = os.path.join(BASE, "Ultralytics", "yunet.onnx")
    if not os.path.exists(roi_path):
        cand = glob.glob(os.path.join(BASE, "**", "*yunet*"), recursive=True)
        roi_path = cand[0] if cand else ""
    print("YuNet:", roi_path or "未找到")
    print("样本：%d 帧" % len(FRAMES))
    summarize(model, FRAMES, conf=0.25, roi=False)
    if roi_path:
        summarize(model, FRAMES, roi_model=roi_path, conf=0.25, roi=True)
        summarize(model, FRAMES, roi_model=roi_path, conf=0.40, roi=True)
