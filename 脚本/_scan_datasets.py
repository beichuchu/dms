# -*- coding: utf-8 -*-
"""[留档] 扫描工作区内的 YOLO 数据集（兼容 images/split 与 split/images 两种布局）。
原始数据集已删除，本脚本仅留档。"""
import glob
import os
from collections import Counter

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOTS = [
    os.path.join(BASE, "anywaylabs-synthetic-driver-monitoring-detection_yolo_ready"),
    os.path.join(BASE, "Reckless driver detection_yolo_ready"),
]
IMG_EXT = (".jpg", ".jpeg", ".png", ".bmp", ".webp")


def read_names(yaml_path):
    names = {}
    if not os.path.exists(yaml_path):
        return names
    with open(yaml_path, encoding="utf-8", errors="ignore") as fh:
        lines = fh.read().splitlines()
    in_names = False
    for ln in lines:
        s = ln.strip()
        if s.startswith("names:"):
            rest = s[len("names:"):].strip()
            if rest.startswith("["):
                items = [x.strip().strip("'\"") for x in rest.strip("[]").split(",")]
                return {i: n for i, n in enumerate(items)}
            in_names = True
            continue
        if in_names:
            if s.startswith("-"):
                names[len(names)] = s[1:].strip().strip("'\"")
            elif ":" in s:
                k, v = s.split(":", 1)
                try:
                    names[int(k.strip())] = v.strip().strip("'\"")
                except ValueError:
                    in_names = False
    return names


def count_split(img_dir, lbl_dir):
    imgs = [f for f in os.listdir(img_dir) if f.lower().endswith(IMG_EXT)] \
        if os.path.isdir(img_dir) else []
    lbls = glob.glob(os.path.join(lbl_dir, "*.txt")) if os.path.isdir(lbl_dir) else []
    cnt, empty, boxes = Counter(), 0, 0
    for lf in lbls:
        with open(lf, encoding="utf-8", errors="ignore") as fh:
            rows = [x for x in fh.read().splitlines() if x.strip()]
        if not rows:
            empty += 1
            continue
        for r in rows:
            try:
                cnt[int(r.split()[0])] += 1
                boxes += 1
            except (ValueError, IndexError):
                pass
    return len(imgs), len(lbls), empty, boxes, cnt


for root in ROOTS:
    print("=" * 72)
    print(os.path.basename(root))
    for y in glob.glob(os.path.join(root, "**", "data.yaml"), recursive=True):
        base = os.path.dirname(y)
        names = read_names(y)
        print("classes:", ", ".join("{}:{}".format(k, v) for k, v in sorted(names.items())))
        for split in ("train", "valid", "val", "test"):
            for img_dir, lbl_dir in (
                    (os.path.join(base, "images", split), os.path.join(base, "labels", split)),
                    (os.path.join(base, split, "images"), os.path.join(base, split, "labels"))):
                if not os.path.isdir(img_dir):
                    continue
                n_i, n_l, empty, boxes, cnt = count_split(img_dir, lbl_dir)
                print("  [{}] images={} labels={} empty={} boxes={}".format(
                    split, n_i, n_l, empty, boxes))
                if cnt:
                    print("       " + ", ".join(
                        "{}={}".format(names.get(k, k), v) for k, v in cnt.most_common()))
