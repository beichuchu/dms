# -*- coding: utf-8 -*-
"""挑几类典型样本，画出预测框拼成一张图。"""
import os
import glob
import random

os.environ.setdefault("YOLO_CONFIG_DIR", r"D:\重大\机器学习\Ultralytics")

import cv2
import numpy as np
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager

for f in ("Microsoft YaHei", "SimHei"):
    try:
        font_manager.findfont(f, fallback_to_default=False)
        plt.rcParams["font.sans-serif"] = [f]
        break
    except Exception:
        continue
plt.rcParams["axes.unicode_minus"] = False

from ultralytics import YOLO

BASE = r"D:\重大\机器学习"
DATA = os.path.join(BASE, "数据集", "5类合并")
OUT = os.path.join(BASE, "训练", "results")
os.makedirs(OUT, exist_ok=True)

NAMES = ["smoking", "drinking", "phone", "hands_off", "seatbelt"]
CN = {"smoking": "吸烟", "drinking": "喝水", "phone": "玩手机",
      "hands_off": "双手离盘", "seatbelt": "安全带（已系）"}
COLORS = {"smoking": (60, 60, 235), "drinking": (235, 140, 40), "phone": (40, 170, 240),
          "hands_off": (200, 120, 40), "seatbelt": (140, 80, 200)}


def imread_u(p):
    return cv2.imdecode(np.fromfile(p, dtype=np.uint8), cv2.IMREAD_COLOR)


def imwrite_u(p, img):
    ext = os.path.splitext(p)[1]
    ok, buf = cv2.imencode(ext, img)
    if ok:
        buf.tofile(p)


def label_file(img_path):
    return (img_path.replace(os.sep + "images" + os.sep, os.sep + "labels" + os.sep)
            .rsplit(".", 1)[0] + ".txt")


def classes_of(img_path):
    lf = label_file(img_path)
    out = set()
    if os.path.exists(lf):
        for line in open(lf, encoding="utf-8"):
            line = line.strip()
            if line:
                out.add(int(line.split()[0]))
    return out


def draw(img, boxes, names):
    canvas = img.copy()
    for (c, conf, x1, y1, x2, y2) in boxes:
        col = COLORS.get(names[c], (0, 200, 0))
        cv2.rectangle(canvas, (int(x1), int(y1)), (int(x2), int(y2)), col, 2)
        text = f"{names[c]} {conf:.2f}"
        (tw, th), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 1)
        y0 = max(0, int(y1) - th - 6)
        cv2.rectangle(canvas, (int(x1), y0), (int(x1) + tw + 4, y0 + th + 6), col, -1)
        cv2.putText(canvas, text, (int(x1) + 2, y0 + th + 2),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1, cv2.LINE_AA)
    return canvas


def main():
    model = YOLO(os.path.join(BASE, "runs", "v8s_120", "weights", "best.pt"))
    imgs = sorted(glob.glob(os.path.join(DATA, "images", "val", "*")))
    random.seed(0)

    panels = []
    used = set()
    for ci, name in enumerate(NAMES):
        picked = None
        pool = [p for p in imgs if ci in classes_of(p)]
        if ci == 4:  # 安全带优先挑真实照片（合成图的标注较虚）
            pool = [x for x in pool if "png" not in os.path.basename(x).lower()] or pool
        random.shuffle(pool)
        for p in pool[:40]:
            if p in used:
                continue
            r = model.predict(p, imgsz=640, conf=0.35, device=0, verbose=False)[0]
            boxes = [(int(b.cls), float(b.conf), *b.xyxy[0].tolist()) for b in r.boxes]
            if not any(b[0] == ci and b[1] >= 0.65 for b in boxes):
                continue
            # 丢掉超大框（面积 > 60% 的退化预测）
            h, w = r.orig_shape
            boxes = [b for b in boxes
                     if 0.0008 < (b[4] - b[2]) * (b[5] - b[3]) / (h * w) < 0.35]
            img = imread_u(p)
            vis = draw(img, boxes, r.names)
            picked = (p, vis, boxes, r.names)
            used.add(p)
            break
        if picked:
            panels.append((name, picked))

    # 再来一张多标签的
    for p in imgs:
        if p in used:
            continue
        if len(classes_of(p)) >= 2:
            r = model.predict(p, imgsz=640, conf=0.35, device=0, verbose=False)[0]
            h, w = r.orig_shape
            boxes = [(int(b.cls), float(b.conf), *b.xyxy[0].tolist()) for b in r.boxes]
            boxes = [b for b in boxes if (b[4] - b[2]) * (b[5] - b[3]) / (h * w) < 0.6]
            if len({b[0] for b in boxes}) >= 2:
                img = imread_u(p)
                panels.append(("multi", (p, draw(img, boxes, r.names), boxes, r.names)))
                break

    n = len(panels)
    cols = 3
    rows = (n + cols - 1) // cols
    fig, axes = plt.subplots(rows, cols, figsize=(12, 4.0 * rows))
    axes = np.atleast_1d(axes).ravel()
    for ax in axes:
        ax.axis("off")
    for ax, (key, (path, vis, boxes, names)) in zip(axes, panels):
        ax.imshow(cv2.cvtColor(vis, cv2.COLOR_BGR2RGB))
        if key == "multi":
            title = "多标签同时检出"
        else:
            title = CN.get(key, key)
        ax.set_title(title, fontsize=11)
        imwrite_u(os.path.join(OUT, "demo", f"demo_{key}.jpg"), vis)
    fig.tight_layout()
    fig.savefig(os.path.join(OUT, "demo_grid.png"), dpi=160, facecolor="white",
                bbox_inches="tight")
    print("saved demo_grid.png, panels =", n)
    for key, (path, vis, boxes, names) in panels:
        print(key, os.path.basename(path), [names[b[0]] for b in boxes])


if __name__ == "__main__":
    main()




