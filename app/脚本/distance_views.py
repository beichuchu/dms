# 用训练划分中已有的四张照片生成小目标增强图，模拟较远的机位和车内明暗差异
import argparse
import json
import random
import shutil
from collections import Counter
from pathlib import Path

import cv2
import numpy as np


# rng固定种子，row与photo分别是原图索引和图像，width与height为四分之一画面的尺寸
def resize_view(rng, row, photo, width, height):
    h, w = photo.shape[:2]
    boxes = row["boxes"]
    scale = min(width / w, height / h)
    x = y = 0.5
    if boxes:
        kind, x, y, bw, bh = boxes[0]
        # 弱化物体绝对大小和来源的关联，避免给细小烟头添加大幅度的额外模糊
        target = rng.uniform(9, 27) if kind == 0 else rng.uniform(30, 73)
        factor = target / max(w * bw, h * bh)
        scale = min(1.65 * scale, max(0.47 * scale, factor))
    else:
        scale *= rng.uniform(0.62, 1.5)
    rw, rh = max(1, round(w * scale)), max(1, round(h * scale))
    # 把四幅图的目标放在不同位置，同时保留全部已标注物品
    left = round(rng.uniform(0.29, 0.71) * width - x * rw)
    top = round(rng.uniform(0.28, 0.72) * height - y * rh)
    x0 = min([x - a / 2 for _, x, _, a, _ in boxes], default=0.50)
    x1 = max([x + a / 2 for _, x, _, a, _ in boxes], default=0.50)
    y0 = min([y - b / 2 for _, _, y, _, b in boxes], default=0.50)
    y1 = max([y + b / 2 for _, _, y, _, b in boxes], default=0.50)
    if (x1 - x0) * rw > width - 4 or (y1 - y0) * rh > height - 4:
        factor = min((width - 4) / rw, (height - 4) / rh)
        rw, rh = round(rw * factor), round(rh * factor)
    left = max(round(1 - x0 * rw), min(left, round(width - 1 - x1 * rw)))
    top = max(round(1 - y0 * rh), min(top, round(height - 1 - y1 * rh)))
    # 避免留白，四周补边只影响取景区以外的区域
    view = cv2.resize(photo, (rw, rh), interpolation=cv2.INTER_AREA)
    view = cv2.copyMakeBorder(view, max(0, top), max(0, height - rh - top),
                              max(0, left), max(0, width - rw - left), cv2.BORDER_REPLICATE)
    j, i = max(0, -top), max(0, -left)
    view = view[j:j + height, i:i + width]
    # 分别改变各块的局部曝光，保留过暗背景下的正负例
    gamma = rng.uniform(0.70, 1.58)
    peak = rng.uniform(128, 275)
    lut = 255 * (np.arange(256) / 255) ** gamma * (peak / 255) + rng.uniform(-8, 20)
    view = cv2.LUT(view, np.clip(lut, 0, 255).astype(np.uint8))
    labels = []
    for kind, cx, cy, bw, bh in boxes:
        # 少量原始框靠近画面边缘，裁剪前核对可见范围
        x1, x2 = max(0, cx - bw / 2), min(1, cx + bw / 2)
        y1, y2 = max(0, cy - bh / 2), min(1, cy + bh / 2)
        labels.append([kind, left + (x1 + x2) * rw / 2, top + (y1 + y2) * rh / 2, (x2 - x1) * rw, (y2 - y1) * rh])
    return view, labels


# src为近口训练目录，dst为独立实验目录，index按主样本、补充、增补和近口的顺序指定
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--src", type=Path, required=True)
    parser.add_argument("--dst", type=Path, required=True)
    parser.add_argument("--index", type=Path, nargs="+", required=True)
    args = parser.parse_args()
    src, dst = args.src, args.dst.resolve()
    rng = random.Random(524)
    cv2.setNumThreads(2)
    dst.mkdir(parents=True, exist_ok=False)
    for part in ["images", "labels"]:
        shutil.copytree(src / part, dst / part, ignore=shutil.ignore_patterns("*.npy", "*.cache"))
    rows = []
    for path in args.index:
        for line in path.read_text(encoding="utf-8").splitlines():
            row = json.loads(line)
            if row["split"] != "train":
                continue
            if row["source"] == "Habbas11" and rng.random() >= 0.34:
                continue
            rows.append(row)
    # 每轮随机重组，每幅原图出现两次，尾组复用本轮开头的图片补齐
    count = 0
    stats = Counter()
    for _ in range(2):
        rng.shuffle(rows)
        for pos in range(0, len(rows), 4):
            height = rng.choice([192, 208, 224, 240, 256])
            width = 320
            grid = np.zeros((height * 2, width * 2, 3), dtype=np.uint8)
            labels = []
            for index in range(4):
                sample = rows[(pos + index) % len(rows)]
                name = sample["id"] + Path(sample["file"]).suffix
                file = src / "images" / "train" / name
                photo = cv2.imdecode(np.fromfile(file, dtype=np.uint8), cv2.IMREAD_COLOR)
                tile, marks = resize_view(rng, sample, photo, width, height)
                u, v = (index % 2) * width, (index // 2) * height
                grid[v:v + height, u:u + width] = tile
                if not marks:
                    stats["无目标"] += 1
                for cls, x, y, bw, bh in marks:
                    stats["烟支" if cls == 0 else "容器"] += 1
                    x, y = (x + u) / (2 * width), (y + v) / (2 * height)
                    bw, bh = bw / (2 * width), bh / (2 * height)
                    assert min(x, 1 - x) >= bw / 2 and min(y, 1 - y) >= bh / 2
                    labels.append(f"{cls} {x:.7f} {y:.7f} {bw:.7f} {bh:.7f}")
            stem = f"range-{count:04d}"
            encoded = cv2.imencode(".jpg", grid, [cv2.IMWRITE_JPEG_QUALITY, rng.randint(76, 95)])[1]
            (dst / "images" / "train" / (stem + ".jpg")).write_bytes(encoded.tobytes())
            (dst / "labels" / "train" / (stem + ".txt")).write_text("\n".join(labels), encoding="utf-8")
            count += 1
    config = "path: " + dst.as_posix() + "\ntrain: images/train\nval: images/val\nnames: [smoking, drinking]\n"
    (dst / "dataset.yaml").write_text(config, encoding="utf-8")
    print("用于增强的训练图", len(rows), "新增图像", count, "各类标注", dict(stats))


if __name__ == "__main__":
    main()
