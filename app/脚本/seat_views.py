# 在训练划分内改变实拍人像在画面中的位置和大小，保持人物与物品的相对比例
import argparse
import json
import random
import shutil
import zipfile
from contextlib import ExitStack
from pathlib import Path

import cv2
import numpy as np

from prepare_behavior_samples import INDEX, read_image, save_sample


# cigdet和controls为两个原始实拍压缩包或解压目录，只追加已排重的训练图
def add_close_views(cigdet, controls, dst):
    records = INDEX.with_name("近口训练索引.jsonl").read_text(encoding="utf-8").splitlines()
    with ExitStack() as stack:
        sources = {"CigDet": cigdet, "SmokerDetection": controls}
        for key, file in sources.items():
            if file.is_file():
                sources[key] = stack.enter_context(zipfile.ZipFile(file))
        for line in records:
            row = json.loads(line)
            if row["split"] != "train":
                raise ValueError("近口训练索引中含有非训练样本 " + row["id"])
            # 以索引中的摘要核对原图，非吸烟类别中标有容器的照片需要保留正样本框
            content = read_image(sources[row["source"]], row["file"])
            save_sample(row, content, dst)
    print("新增近口实拍与相似动作对照图", len(records))


# src是原图和标注目录，aug为基础增强目录，dst用来保存本次的独立实验
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--src", type=Path, required=True)
    parser.add_argument("--aug", type=Path, required=True)
    parser.add_argument("--dst", type=Path, required=True)
    parser.add_argument("--cigdet", type=Path, help="CigDet实拍烟支压缩包或解压目录")
    parser.add_argument("--controls", type=Path, help="SmokerDetection实拍对照压缩包或解压目录")
    args = parser.parse_args()
    if bool(args.cigdet) != bool(args.controls):
        parser.error("近口实验需同时提供--cigdet和--controls")
    src, dst = args.src, args.dst.resolve()
    rng = random.Random(216)
    dst.mkdir(parents=True, exist_ok=False)
    for part in ["images", "labels"]:
        shutil.copytree(args.aug / part, dst / part, ignore=shutil.ignore_patterns("*.cache"))
    counts = [0, 0, 0]
    for line in (src / "samples.jsonl").read_text(encoding="utf-8").splitlines():
        row = json.loads(line)
        if row["split"] != "train" or row["source"] not in ["Stanford40", "OpenImages"]:
            continue
        stem, boxes = row["id"], row["boxes"]
        file = src / "images" / "train" / (stem + Path(row["file"]).suffix)
        img = cv2.imdecode(np.fromfile(file, np.uint8), cv2.IMREAD_COLOR)
        h, w = img.shape[:2]
        # 保留相似手势作为负样本，端面和短投影增加一份不同尺度的副本
        views = 1
        if boxes:
            code, x, y, a, b = boxes[0]
            views = 2 + int(bool(row.get("bottom") or row.get("tip")))
        else:
            code, x, y = 2, .5, .5
        for index in range(views):
            width, height = 640, rng.choice([360, 384, 416, 480])
            scale = min(width / w, height / h)
            if boxes:
                # 按物体长边调整取景，但限制上采样幅度，不裁掉主体
                target = rng.uniform(45, 110) if code == 1 else rng.uniform(15, 41)
                if index == 1:
                    target *= 1.42
                scale = min(1.8 * scale, max(.76 * scale, target / max(a * w, b * h)))
            else:
                scale *= rng.uniform(.9, 1.6)
            left = rng.uniform(.38, .62) * width - x * w * scale
            top = rng.uniform(.38, .62) * height - y * h * scale
            matrix = np.array([[scale, 0, left], [0, scale, top]], np.float32)
            canvas = cv2.warpAffine(img, matrix, (width, height), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
            # 只保留所有已标注物体都在取景区内的画面，避免图像中残留未标注物体
            labels = []
            for cls, cx, cy, bw, bh in boxes:
                u, v = (cx * w * scale + left) / width, (cy * h * scale + top) / height
                rw, rh = bw * w * scale / width, bh * h * scale / height
                if min(u, 1 - u) < rw / 2 or min(v, 1 - v) < rh / 2:
                    break
                labels.append(f"{cls} {u:.7f} {v:.7f} {rw:.7f} {rh:.7f}")
            if len(labels) != len(boxes):
                continue
            if index == 2 or rng.random() < .15:
                canvas = cv2.cvtColor(canvas, cv2.COLOR_BGR2GRAY)
            # 改变亮度与压缩程度，不拉伸容器端面或改变烟支的倾斜角
            gamma = rng.uniform(.78, 1.35)
            table = np.clip((np.arange(256) / 255) ** gamma * rng.uniform(190, 278) + rng.uniform(0, 22), 0, 255)
            image = cv2.LUT(canvas, table.astype(np.uint8))
            data = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, rng.randint(68, 94)])[1]
            name = stem + "-seat" + str(index)
            (dst / "images" / "train" / (name + ".jpg")).write_bytes(data.tobytes())
            (dst / "labels" / "train" / (name + ".txt")).write_text("\n".join(labels), encoding="utf-8")
            counts[code] += 1
    if args.cigdet:
        add_close_views(args.cigdet, args.controls, dst)
    files = "path: " + dst.as_posix() + "\ntrain: images/train\nval: images/val\nnames: [smoking, drinking]\n"
    (dst / "dataset.yaml").write_text(files, encoding="utf-8")
    print("本轮新增烟支、饮水容器与负样本", counts)


if __name__ == "__main__":
    main()
