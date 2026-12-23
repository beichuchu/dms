# -*- coding: utf-8 -*-
"""[留档] 按 7 类方案模拟合并后的数据规模。原始数据集已删除，本脚本仅留档。"""
import glob
import os
from collections import Counter

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RECKLESS = os.path.join(BASE, "Reckless driver detection_yolo_ready", "reckless_driver_detection")
SYNTH = os.path.join(BASE, "anywaylabs-synthetic-driver-monitoring-detection_yolo_ready", "synthetic_driver_monitoring")

# 原类别 -> 新类别（None 表示丢弃）
MAP_R = {0: "smoking", 1: "drinking", 2: "eating", 3: "hands_off",
         4: None, 5: "phone_use", 6: "seatbelt", 7: None, 8: None}
MAP_S = {0: "drinking", 1: None, 2: "phone_call", 3: "phone_use"}

NEW = ["smoking", "drinking", "eating", "phone_use", "phone_call", "hands_off", "seatbelt"]


def scan(img_dir, lbl_dir, mapping):
    imgs = [f for f in os.listdir(img_dir) if f.lower().endswith((".jpg", ".png", ".jpeg"))]
    kept, dropped_only, empty, cnt = 0, 0, 0, Counter()
    for lf in glob.glob(os.path.join(lbl_dir, "*.txt")):
        with open(lf, encoding="utf-8", errors="ignore") as fh:
            rows = [x for x in fh.read().splitlines() if x.strip()]
        if not rows:
            empty += 1
            continue
        hit = 0
        for r in rows:
            try:
                c = int(r.split()[0])
            except (ValueError, IndexError):
                continue
            new = mapping.get(c)
            if new:
                cnt[new] += 1
                hit += 1
        if hit:
            kept += 1
        else:
            dropped_only += 1
    return len(imgs), len(glob.glob(os.path.join(lbl_dir, "*.txt"))), empty, kept, dropped_only, cnt


print("数据集                split  图数  标签  纯背景  保留图  只剩丢弃类")
for name, base, layout, mp in (
        ("Reckless", RECKLESS, "split", MAP_R),
        ("Synthetic", SYNTH, "images", MAP_S)):
    for split in ("train", "valid", "test", "val"):
        if layout == "split":
            img_dir, lbl_dir = os.path.join(base, split, "images"), os.path.join(base, split, "labels")
        else:
            img_dir, lbl_dir = os.path.join(base, "images", split), os.path.join(base, "labels", split)
        if not os.path.isdir(img_dir):
            continue
        n, nl, empty, kept, dropped, cnt = scan(img_dir, lbl_dir, mp)
        print("{:<12} {:>10} {:>5} {:>5} {:>7} {:>6} {:>8}".format(
            name, split, n, nl, empty, kept, dropped))
        print("      ", ", ".join("{}({})".format(k, cnt[k]) for k in NEW if cnt[k]))

print("\n合计（train）:")
total = Counter()
for base, layout, mp in ((RECKLESS, "split", MAP_R), (SYNTH, "images", MAP_S)):
    d = os.path.join(base, "train")
    img_dir = os.path.join(d, "images") if layout == "split" else os.path.join(d, "images")
    lbl_dir = os.path.join(d, "labels")
    _, _, _, kept, _, cnt = scan(img_dir, lbl_dir, mp)
    total.update(cnt)
print("  boxes:", sum(total.values()), dict(total))
