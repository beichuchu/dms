# -*- coding: utf-8 -*-
"""把两套 YOLO 数据集合并成 5 类分心行为数据集。

[留档] 两套原始数据集已于 2026-12-09 删除（合并后不再需要），
本脚本仅作合并流程留档，不可再直接运行。

输出结构：
  数据集_5类/
    images/{train,val,test}
    labels/{train,val,test}
    data.yaml

类别：0 smoking 1 drinking 2 phone 3 hands_off 4 seatbelt
- Reckless:  Cigarette->0  Drinking->1  Phone->2  HandsNotOnWheel->3  Seatbelt->4
             (Eating / HandsOnWheel / Sleepy / microsleep 丢弃)
- Synthetic: drinking->1  calling->2  texting->2  (yawning 丢弃)
划分沿用两套数据自带的划分，不做重划。
训练集里只保留：含 5 类框的正样本 + 抽样 1200 张负样本。
"""
import os
import random
import shutil
from collections import Counter

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RECKLESS = os.path.join(BASE, "Reckless driver detection_yolo_ready", "reckless_driver_detection")
SYNTH = os.path.join(BASE, "anywaylabs-synthetic-driver-monitoring-detection_yolo_ready", "synthetic_driver_monitoring")
OUT = os.path.join(BASE, "数据集", "5类合并")

NAMES = ["smoking", "drinking", "phone", "hands_off", "seatbelt"]
MAP_R = {0: 0, 1: 1, 3: 3, 5: 2, 6: 4}
MAP_S = {0: 1, 2: 2, 3: 2}
IMG_EXT = (".jpg", ".jpeg", ".png", ".bmp")
NEG_QUOTA = 1200          # 训练集负样本上限
SEED = 42

random.seed(SEED)


def read_label(path):
    """返回 [(cls, cx, cy, w, h), ...]"""
    out = []
    if not os.path.exists(path):
        return out
    with open(path, encoding="utf-8", errors="ignore") as fh:
        for line in fh:
            parts = line.split()
            if len(parts) < 5:
                continue
            try:
                c = int(float(parts[0]))
                out.append((c, parts[1], parts[2], parts[3], parts[4]))
            except ValueError:
                continue
    return out


def collect(src_root, split_dirs, mapping, tag):
    """src_root + split 目录 -> [(img_path, label_path, tag, split)]"""
    items = []
    for split, (img_dir, lbl_dir) in split_dirs.items():
        if not os.path.isdir(img_dir):
            continue
        for fn in os.listdir(img_dir):
            if not fn.lower().endswith(IMG_EXT):
                continue
            stem = os.path.splitext(fn)[0]
            lbl = os.path.join(lbl_dir, stem + ".txt")
            items.append((os.path.join(img_dir, fn), lbl, tag, split))
    return items


reckless_splits = {
    "train": (os.path.join(RECKLESS, "train", "images"), os.path.join(RECKLESS, "train", "labels")),
    "val": (os.path.join(RECKLESS, "valid", "images"), os.path.join(RECKLESS, "valid", "labels")),
    "test": (os.path.join(RECKLESS, "test", "images"), os.path.join(RECKLESS, "test", "labels")),
}
synth_splits = {
    "train": (os.path.join(SYNTH, "images", "train"), os.path.join(SYNTH, "labels", "train")),
    "val": (os.path.join(SYNTH, "images", "val"), os.path.join(SYNTH, "labels", "val")),
}

items = collect(RECKLESS, reckless_splits, MAP_R, "r") + \
        collect(SYNTH, synth_splits, MAP_S, "s")

# 分类：正样本 / 负样本
records = []
for img, lbl, tag, split in items:
    boxes = read_label(lbl)
    mapped = []
    for c, *coords in boxes:
        newc = (MAP_R if tag == "r" else MAP_S).get(c)
        if newc is not None:
            mapped.append((newc,) + tuple(coords))
    records.append(dict(img=img, lbl=lbl, tag=tag, split=split,
                        boxes=mapped, empty=len(mapped) == 0))

for s in ("train", "val", "test"):
    for d in ("images", "labels"):
        os.makedirs(os.path.join(OUT, d, s), exist_ok=True)

stats = Counter()
box_stats = {s: Counter() for s in ("train", "val", "test")}


def emit(rec):
    split = rec["split"]
    base = os.path.basename(rec["img"])
    stem, ext = os.path.splitext(base)
    new_img = f"{rec['tag']}_{stem}{ext}"
    new_lbl = f"{rec['tag']}_{stem}.txt"
    shutil.copy2(rec["img"], os.path.join(OUT, "images", split, new_img))
    with open(os.path.join(OUT, "labels", split, new_lbl), "w", encoding="utf-8") as fh:
        for b in rec["boxes"]:
            fh.write("{} {:.6f} {:.6f} {:.6f} {:.6f}\n".format(
                b[0], float(b[1]), float(b[2]), float(b[3]), float(b[4])))
        if not rec["boxes"]:
            fh.write("")
    stats[split] += 1
    for b in rec["boxes"]:
        box_stats[split][NAMES[b[0]]] += 1


# 训练集：正样本全要，负样本按配额随机抽
train_pos = [r for r in records if r["split"] == "train" and not r["empty"]]
train_neg = [r for r in records if r["split"] == "train" and r["empty"]]
random.shuffle(train_neg)
chosen_train = train_pos + train_neg[:NEG_QUOTA]
random.shuffle(chosen_train)

others = [r for r in records if r["split"] in ("val", "test")]

print("训练集: 正样本 {} + 负样本 {} = {}".format(
    len(train_pos), min(NEG_QUOTA, len(train_neg)), len(chosen_train)))
print("验证集 {} / 测试集 {}".format(
    sum(1 for r in others if r["split"] == "val"),
    sum(1 for r in others if r["split"] == "test")))

for rec in chosen_train + others:
    emit(rec)

with open(os.path.join(OUT, "data.yaml"), "w", encoding="utf-8") as fh:
    fh.write("path: {}\n".format(OUT.replace("\\", "/")))
    fh.write("train: images/train\nval: images/val\ntest: images/test\n\n")
    fh.write("nc: {}\n".format(len(NAMES)))
    fh.write("names: [{}]\n".format(", ".join("'{}'".format(n) for n in NAMES)))

print("\n=== 完成 ===")
for s in ("train", "val", "test"):
    print("[{}] 图片 {} 张".format(s, stats[s]))
    print("     ", ", ".join("{}={}".format(k, v) for k, v in box_stats[s].most_common()))
print("输出目录:", OUT)
