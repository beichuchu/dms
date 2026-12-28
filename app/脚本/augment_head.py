# 只在训练划分追加压缩、逆光和远距离样本，不改动相互独立的验证和测试画面
import argparse
import json
import random
import shutil
from collections import Counter
from pathlib import Path

import cv2
import numpy as np


# 原始输入统一从样本索引定位，人物和物品一起变化，避免单独改变烟头或杯沿的外形
def augment(src, dst, rows):
    rng = random.Random(1312)
    totals = Counter()
    for row in rows:
        part, stem = row["split"], row["id"]
        if part == "test":
            continue
        name = stem + Path(row["file"]).suffix
        file = src / "images" / part / name
        label = src / "labels" / part / (stem + ".txt")
        for path in (file, label):
            target = dst / path.relative_to(src)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, target)
        if part != "train":
            continue
        tag = "negative" if not row["boxes"] else ["smoking", "drinking"][row["boxes"][0][0]]
        if rng.random() > {"smoking": 0.56, "negative": 0.50, "drinking": 1.0}[tag]:
            continue
        # 模拟不同长宽比、曝光和视频压缩。归一化标注坐标在整幅缩放时保持不变
        img = cv2.imdecode(np.fromfile(file, np.uint8), cv2.IMREAD_COLOR)
        ratio = rng.choice([1.0, 1.15, 1.4, 1.6, img.shape[1] / img.shape[0]])
        width = rng.choice([384, 448, 512, 576])
        img = cv2.resize(img, (width, round(width / ratio)), interpolation=cv2.INTER_AREA)
        gain = rng.uniform(0.70, 1.48)
        lift = rng.uniform(-12, 34)
        if rng.random() < 0.32:
            img = cv2.GaussianBlur(img, (3, 3), rng.uniform(0.48, 0.95))
        img = np.clip(img.astype(np.float32) * gain + lift, 0, 255).astype(np.uint8)
        quality = rng.randint(55, 84)
        out = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, quality])[1]
        target = stem + "-small"
        (dst / "images" / part / (target + ".jpg")).write_bytes(out.tobytes())
        shutil.copyfile(label, dst / "labels" / part / (target + ".txt"))
        totals[tag] += 1
    return totals


# src为原始训练集，dst为独立输出目录，旧实验可随时重新比较
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--src", type=Path, required=True)
    parser.add_argument("--dst", type=Path, required=True)
    args = parser.parse_args()
    src, dst = args.src.resolve(), args.dst.resolve()
    dst.mkdir(exist_ok=False, parents=True)
    rows = [json.loads(line) for line in (src / "samples.jsonl").read_text(encoding="utf-8").splitlines()]
    totals = augment(src, dst, rows)
    (dst / "dataset.yaml").write_text("path: " + dst.as_posix() + "\ntrain: images/train\nval: images/val\nnames: [smoking, drinking]\n", encoding="utf-8")
    print("训练集新增增强样本", dict(totals))


if __name__ == "__main__":
    main()
