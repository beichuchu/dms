# 对比原图、等比例缩小补边和中心裁剪的行为检测结果
"""诊断：摄像头画面里误检严重，是“尺度/构图不匹配”还是“类别真的分不开”？

读取旧版摄像头目录，对同一组图片分别运行三种输入方式
  A 原样整帧（= 现在演示的做法）
  B 缩小人体、补边到 640×640（模仿训练集里“人占画面 1/4”的构图）
  C 中心裁剪 70% 再送模型（放大，模拟更近距离）
只统计：有检出的帧、覆盖半屏的大框、各类框数。
"""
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


def variant(img, kind):
    H, Wd = img.shape[:2]
    if kind == "A":
        return img
    if kind == "B":          # 人缩小到约 55%，四周灰边补成 640×640
        scale = min(0.55, 640 / max(Wd, H))
        small = cv2.resize(img, (max(1, round(Wd * scale)), max(1, round(H * scale))))
        canvas = np.full((640, 640, 3), 114, np.uint8)
        y0 = (640 - small.shape[0]) // 2
        x0 = (640 - small.shape[1]) // 2
        canvas[y0:y0 + small.shape[0], x0:x0 + small.shape[1]] = small
        return canvas
    if kind == "C":          # 中心裁剪 70%
        cw, ch = int(Wd * 0.70), int(H * 0.70)
        x0, y0 = (Wd - cw) // 2, (H - ch) // 2
        return img[y0:y0 + ch, x0:x0 + cw]
    return img


def run(model, kind, conf=0.25):
    giant = 0
    per_cls = {k: 0 for k in NAMES}
    frames_hit = 0
    for p in FRAMES:
        img = imread_u(p)
        if img is None:
            continue
        inp = variant(img, kind)
        r = model.predict(inp, conf=conf, iou=0.7, verbose=False, imgsz=640)[0]
        b = r.boxes
        if b is None or len(b) == 0:
            continue
        frames_hit += 1
        ch, cw = inp.shape[:2]
        for box in b:
            bw, bh = float(box.xywh[0][2]), float(box.xywh[0][3])
            if bw * bh > 0.55 * cw * ch:
                giant += 1
            per_cls[int(box.cls[0])] += 1
    print("  %s: 有检出 %d/%d 帧 | 半屏大框 %d 个" % (kind, frames_hit, len(FRAMES), giant))
    print("     各类框数: " + "  ".join("%s %d" % (NAMES[k], v) for k, v in per_cls.items()))
    return per_cls, giant, frames_hit


if __name__ == "__main__":
    os.environ.setdefault("YOLO_CONFIG_DIR", os.path.join(BASE, "Ultralytics"))
    from ultralytics import YOLO

    m = YOLO(W)
    print("样本 %d 帧" % len(FRAMES))
    for kind in ("A", "B", "C"):
        run(m, kind)
