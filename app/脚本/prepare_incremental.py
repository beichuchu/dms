# 按完整采集或导入任务准备增量训练与留出数据，保留原图片、标签和已有输出
import argparse
import hashlib
import json
import shutil
import tempfile
from pathlib import Path

import cv2
import numpy as np
import yaml

from label_server import BASE, CLASSES, IMAGE_SUFFIXES, scan_datasets

ROOT = Path(BASE) / "数据集"
DST = ROOT / "增量数据"


# label是图片对应的YOLO标签文件，空文件表示人工确认的负样本
def validate_label(label):
    if not label.is_file():
        raise ValueError(f"缺少标签，请先在标注页保存，包括无目标的图片：{label}")
    lines = label.read_text(encoding="utf-8-sig").splitlines()
    for i, line in enumerate(lines, 1):
        if not line.strip():
            continue
        fields = line.split()
        if len(fields) != 5 or not fields[0].isdigit() or int(fields[0]) not in range(len(CLASSES)):
            raise ValueError(f"类别或字段数错误：{label} 第{i}行")
        cx, cy, w, h = map(float, fields[1:])
        if not (0 < w <= 1 and 0 < h <= 1 and w / 2 - 1e-6 <= cx <= 1 - w / 2 + 1e-6
                and h / 2 - 1e-6 <= cy <= 1 - h / 2 + 1e-6):
            raise ValueError(f"坐标或宽高越界：{label} 第{i}行")


# tasks为标注页任务编号，datasets由标注服务扫描获得，seen记录各划分的原图摘要
def collect(tasks, datasets, seen, split):
    rows = []
    for task in tasks:
        if task not in datasets:
            raise ValueError(f"找不到任务：{task}")
        data = datasets[task]
        folder = Path(data["img_dir"])
        images = sorted(p for p in folder.glob("*") if p.is_file() and p.suffix.lower() in IMAGE_SUFFIXES)
        if not images:
            raise ValueError(f"任务没有图片：{task}")
        stems = set()
        for image in images:
            stem = image.stem.casefold()
            if stem in stems:
                raise ValueError(f"同名图片存在标签冲突：{image}")
            stems.add(stem)
            label = Path(data["lbl_dir"]) / (image.stem + ".txt")
            validate_label(label)
            raw = image.read_bytes()
            if not raw or cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR) is None:
                raise ValueError(f"图片不可读：{image}")
            digest = hashlib.sha256(raw).hexdigest()
            if digest in seen and seen[digest] != split:
                raise ValueError(f"训练集和留出集中出现相同图片：{image}")
            seen[digest] = split
            rows.append((task, image, label, digest))
    return rows


# train_tasks和val_tasks分别指明训练批次与独立留出批次，repeat仅影响训练集
def prepare(train_tasks, val_tasks, output=DST, repeat=3):
    output = Path(output).resolve()
    if output.exists():
        raise FileExistsError(f"保留已有目录，请通过--output指定新目录：{output}")
    tasks = train_tasks + val_tasks
    if not train_tasks or not val_tasks or len(tasks) != len(set(tasks)) or repeat < 1:
        raise ValueError("请分别指定不重复的训练任务和留出任务，重复倍数至少为1")
    datasets = scan_datasets()
    seen = {}
    groups = {"train": collect(train_tasks, datasets, seen, "train"), "val": collect(val_tasks, datasets, seen, "val")}

    # 全部输入通过校验再创建临时目录，成功后一次性改名，任何旧目录都不清空
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent, prefix="增量准备_") as tmp:
        staging = Path(tmp) / "ready"
        manifest = []
        for split, rows in groups.items():
            imgs = staging / "images" / split
            labels = staging / "labels" / split
            imgs.mkdir(parents=True)
            labels.mkdir(parents=True)
            copies = repeat if split == "train" else 1
            for i, (task, image, label, digest) in enumerate(rows):
                for n in range(copies):
                    # 数字前缀防止不同任务下同名图片或原有_rep后缀互相覆盖
                    stem = f"{i:07d}_{n}_{image.stem}"
                    shutil.copy2(image, imgs / (stem + image.suffix))
                    shutil.copy2(label, labels / (stem + ".txt"))
                manifest.append({"task": task, "file": image.name, "sha256": digest, "split": split,
                                 "index": i, "copies": copies})

        base = ROOT / "5类合并" / "images"
        common = {"path": output.as_posix(), "nc": len(CLASSES), "names": CLASSES}
        # 原始五类验证集仍用于通用评估，独立的域内留出集只供第二份配置评估
        merged = {**common, "train": [(base / "train").as_posix(), "images/train"],
                  "val": (base / "val").as_posix(), "test": (base / "test").as_posix()}
        holdout = {**common, "train": "images/train", "val": "images/val"}
        for name, config in [("dataset.yaml", merged), ("dataset_val.yaml", holdout)]:
            (staging / name).write_text(yaml.safe_dump(config, allow_unicode=True, sort_keys=False), encoding="utf-8")
        (staging / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        staging.rename(output)
    print(f"训练原图{len(groups['train'])}张，重复后{len(groups['train']) * repeat}张，独立留出{len(groups['val'])}张")
    print("输出目录", output)
    if not (base / "train").is_dir() or not (base / "val").is_dir():
        print("未找到原始五类训练或验证目录，合并训练前需补齐原数据。独立留出配置可单独评估")
    return output


# 未指定任务时只显示可选任务，不自动把相邻帧随机拆分到训练集和留出集
def main():
    parser = argparse.ArgumentParser(description="按任务生成增量数据，默认只列出已有任务")
    parser.add_argument("--train-tasks", nargs="+", help="用于训练的任务编号")
    parser.add_argument("--val-tasks", nargs="+", help="仅供域内验证的任务编号")
    parser.add_argument("--output", type=Path, default=DST, help="必须是新目录")
    parser.add_argument("--repeat", type=int, default=3, help="训练图片重复倍数")
    args = parser.parse_args()
    if not args.train_tasks and not args.val_tasks:
        print("可用任务（图片数）")
        for task, data in scan_datasets().items():
            count = sum(p.suffix.lower() in IMAGE_SUFFIXES for p in Path(data["img_dir"]).glob("*"))
            if count:
                print(task, count)
        return
    try:
        prepare(args.train_tasks or [], args.val_tasks or [], args.output, args.repeat)
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
