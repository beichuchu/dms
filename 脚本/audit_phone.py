# -*- coding: utf-8 -*-
"""抽查 phone 类的真实内容：分层抽样（视频帧 / 合成图 / 照片）拼成一张审查图。"""
import glob
import os
import random
import re

import cv2
import numpy as np

BASE = r"D:\重大\机器学习"
SRC = os.path.join(BASE, "数据集", "5类合并")
OUT = os.path.join(BASE, "汇报", "figures_ppt", "phone_audit.png")

COLORS = {0: (60, 60, 220), 1: (60, 140, 240), 2: (60, 190, 90),
          3: (200, 120, 40), 4: (200, 60, 200)}


def imread_u(path):
    return cv2.imdecode(np.fromfile(path, dtype=np.uint8), cv2.IMREAD_COLOR)


def src_kind(name):
    n = name.lower()
    if n.startswith("s_"):
        return "合成图"
    if "_mp4" in n:
        return "视频帧"
    if "screen-shot" in n or n.startswith("r_img"):
        return "照片"
    return "照片"


def collect():
    buckets = {"视频帧": [], "合成图": [], "照片": []}
    for split in ("train", "val", "test"):
        for lp in glob.glob(os.path.join(SRC, "labels", split, "*.txt")):
            boxes = []
            for line in open(lp, encoding="utf-8"):
                p = line.split()
                if len(p) >= 5 and int(p[0]) == 2:
                    boxes.append([float(v) for v in p[1:5]])
            if not boxes:
                continue
            stem = os.path.splitext(os.path.basename(lp))[0]
            ip = os.path.join(SRC, "images", split, stem + ".jpg")
            if not os.path.exists(ip):
                ip = os.path.join(SRC, "images", split, stem + ".png")
            if not os.path.exists(ip):
                continue
            buckets[src_kind(stem)].append((ip, boxes, stem))
    return buckets


def draw(path, boxes, tag, size=320):
    img = imread_u(path)
    if img is None:
        return None
    h, w = img.shape[:2]
    for cx, cy, bw, bh in boxes:
        x1 = int((cx - bw / 2) * w); x2 = int((cx + bw / 2) * w)
        y1 = int((cy - bh / 2) * h); y2 = int((cy + bh / 2) * h)
        cv2.rectangle(img, (x1, y1), (x2, y2), (60, 190, 90), 2)
        cv2.putText(img, "phone", (x1, max(12, y1 - 4)), cv2.FONT_HERSHEY_SIMPLEX,
                    0.45, (60, 190, 90), 1, cv2.LINE_AA)
    canvas = np.full((size, size, 3), 255, np.uint8)
    s = size / max(h, w)
    im2 = cv2.resize(img, (int(w * s), int(h * s)))
    y0 = (size - im2.shape[0]) // 2
    x0 = (size - im2.shape[1]) // 2
    canvas[y0:y0 + im2.shape[0], x0:x0 + im2.shape[1]] = im2
    cv2.rectangle(canvas, (0, 0), (size - 1, size - 1), (200, 200, 200), 1)
    cv2.putText(canvas, tag, (6, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (30, 30, 30), 1, cv2.LINE_AA)
    return canvas


if __name__ == "__main__":
    random.seed(11)
    b = collect()
    plan = [("视频帧", 8), ("合成图", 8), ("照片", 8)]
    tiles = []
    for kind, n in plan:
        items = b[kind]
        random.shuffle(items)
        for ip, boxes, stem in items[:n]:
            t = draw(ip, boxes, kind + " " + stem[:18])
            if t is not None:
                tiles.append(t)
    cols = 6
    rows = (len(tiles) + cols - 1) // cols
    sheet = np.full((rows * 320, cols * 320, 3), 240, np.uint8)
    for i, t in enumerate(tiles):
        r, c = divmod(i, cols)
        sheet[r * 320:(r + 1) * 320, c * 320:(c + 1) * 320] = t
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    ok, buf = cv2.imencode(".png", sheet)
    buf.tofile(OUT)
    print("saved", OUT, sheet.shape,
          "| 视频帧 %d / 合成图 %d / 照片 %d" % (len(b["视频帧"]), len(b["合成图"]), len(b["照片"])))
