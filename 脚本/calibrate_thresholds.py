# -*- coding: utf-8 -*-
"""按类别标定置信度阈值：先一次性跑出所有预测(conf=0.01)，再离线扫阈值求每类 F1 最优点。

用法：
    python 脚本\calibrate_thresholds.py
产物：
    训练\results\thresholds.json   每类最优阈值 + 整体曲线
"""
import os
import sys
import json
import glob
import numpy as np

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("YOLO_CONFIG_DIR", os.path.join(BASE, "Ultralytics"))

import multiprocessing.pool as mpp


class _SerialPool:
    def __init__(self, *a, **k):
        pass

    def imap(self, func, iterable, *a, **k):
        return map(func, iterable)

    def map(self, func, iterable, *a, **k):
        return list(map(func, iterable))

    def imap_unordered(self, func, iterable, *a, **k):
        return map(func, iterable)

    def close(self):
        pass

    def join(self):
        pass

    def terminate(self):
        pass


mpp.ThreadPool = _SerialPool

from ultralytics import YOLO  # noqa: E402

WEIGHTS = os.path.join(BASE, "训练", "runs", "v8s_120", "weights", "best.pt")
SPLIT_DIR = os.path.join(BASE, "数据集", "5类合并")
NAMES = ["smoking", "drinking", "phone", "hands_off", "seatbelt"]
NAMES_CN = {"smoking": "吸烟", "drinking": "喝水", "phone": "玩手机",
            "hands_off": "双手离盘", "seatbelt": "安全带"}
IOU_THR = 0.5
CONF_FLOOR = 0.01
OUT_JSON = os.path.join(BASE, "训练", "results", "thresholds.json")


def load_gt(label_path, w, h):
    """返回 [[cls, x1, y1, x2, y2], ...]（像素坐标）"""
    out = []
    if not os.path.exists(label_path):
        return out
    with open(label_path) as f:
        for line in f:
            p = line.split()
            if len(p) < 5:
                continue
            c = int(p[0])
            cx, cy, bw, bh = map(float, p[1:5])
            out.append([c, (cx - bw / 2) * w, (cy - bh / 2) * h,
                        (cx + bw / 2) * w, (cy + bh / 2) * h])
    return out


def iou_matrix(a, b):
    if len(a) == 0 or len(b) == 0:
        return np.zeros((len(a), len(b)))
    a, b = np.asarray(a), np.asarray(b)
    x1 = np.maximum(a[:, None, 0], b[None, :, 0])
    y1 = np.maximum(a[:, None, 1], b[None, :, 1])
    x2 = np.minimum(a[:, None, 2], b[None, :, 2])
    y2 = np.minimum(a[:, None, 3], b[None, :, 3])
    inter = np.clip(x2 - x1, 0, None) * np.clip(y2 - y1, 0, None)
    aa = (a[:, 2] - a[:, 0]) * (a[:, 3] - a[:, 1])
    bb = (b[:, 2] - b[:, 0]) * (b[:, 3] - b[:, 1])
    return inter / np.maximum(aa[:, None] + bb[None, :] - inter, 1e-9)


def run(split="val"):
    model = YOLO(WEIGHTS)
    img_dir = os.path.join(SPLIT_DIR, "images", split)
    lbl_dir = os.path.join(SPLIT_DIR, "labels", split)
    imgs = sorted(glob.glob(os.path.join(img_dir, "*.jpg")) +
                  glob.glob(os.path.join(img_dir, "*.png")))
    print(f"[calib] {split}: {len(imgs)} 张")

    records = []          # (cls, conf, is_tp)
    n_gt = np.zeros(len(NAMES), dtype=int)
    n_fp_scores = [[] for _ in NAMES]

    for i, p in enumerate(imgs):
        res = model.predict(p, imgsz=640, conf=CONF_FLOOR, iou=0.7, verbose=False,
                            device=0, half=True)[0]
        h, w = res.orig_shape
        gt = load_gt(os.path.join(lbl_dir, os.path.splitext(os.path.basename(p))[0] + ".txt"), w, h)
        for g in gt:
            if 0 <= g[0] < len(NAMES):
                n_gt[g[0]] += 1
        if res.boxes is None or len(res.boxes) == 0:
            continue
        dets = np.concatenate([
            res.boxes.xyxy.cpu().numpy(),
            res.boxes.conf.cpu().numpy()[:, None],
            res.boxes.cls.cpu().numpy()[:, None]], axis=1)
        for c in range(len(NAMES)):
            d = dets[dets[:, 5] == c]
            g = [x[1:] for x in gt if x[0] == c]
            if len(d) == 0:
                continue
            d = d[np.argsort(-d[:, 4])]
            used = set()
            for row in d:
                best, best_i = 0.0, -1
                for j, gg in enumerate(g):
                    if j in used:
                        continue
                    v = iou_matrix([row[:4]], [gg])[0, 0]
                    if v > best:
                        best, best_i = v, j
                tp = best >= IOU_THR
                if tp:
                    used.add(best_i)
                records.append((c, float(row[4]), tp))
        if (i + 1) % 100 == 0:
            print(f"  ... {i+1}/{len(imgs)}")

    records = np.array([(r[0], r[1], 1 if r[2] else 0) for r in records])
    print(f"[calib] 预测总数 {len(records)}，GT 框 {n_gt.sum()}")

    # 扫阈值
    grid = np.round(np.arange(0.05, 0.96, 0.05), 2)
    result = {"split": split, "iou": IOU_THR, "classes": {}}
    total_tp = np.zeros(len(grid))
    total_fp = np.zeros(len(grid))

    for c, name in enumerate(NAMES):
        sel = records[records[:, 0] == c]
        f1_best, conf_best, pr = -1, 0.5, None
        curve = []
        for k, t in enumerate(grid):
            keep = sel[sel[:, 1] >= t]
            tp = int(keep[:, 2].sum())
            fp = len(keep) - tp
            fn = int(n_gt[c]) - tp
            p = tp / max(tp + fp, 1)
            r = tp / max(tp + fn, 1)
            f1 = 2 * p * r / max(p + r, 1e-9)
            curve.append([float(t), round(p, 4), round(r, 4), round(f1, 4)])
            total_tp[k] += tp
            total_fp[k] += fp
            if f1 > f1_best:
                f1_best, conf_best, pr = f1, float(t), (p, r, f1)
        result["classes"][name] = {
            "cn": NAMES_CN[name], "n_gt": int(n_gt[c]),
            "best_conf": conf_best, "best_f1": round(f1_best, 4),
            "p": round(pr[0], 4), "r": round(pr[1], 4),
            "curve": curve,
        }
        print(f"  {name:<10} GT={n_gt[c]:5d}  最优conf={conf_best:.2f}  "
              f"P={pr[0]:.3f} R={pr[1]:.3f} F1={f1_best:.3f}")

    # 整体（固定 0.35 与各类最优的对比由 curve 给出）
    curve_all = []
    for k, t in enumerate(grid):
        tp, fp = total_tp[k], total_fp[k]
        fn = n_gt.sum() - tp
        p = tp / max(tp + fp, 1)
        r = tp / max(tp + fn, 1)
        f1 = 2 * p * r / max(p + r, 1e-9)
        curve_all.append([float(t), round(p, 4), round(r, 4), round(f1, 4)])
    result["overall"] = curve_all

    k035 = int(np.argmin(np.abs(grid - 0.35)))
    print(f"\n整体 @0.35 : P={curve_all[k035][1]:.3f} R={curve_all[k035][2]:.3f} F1={curve_all[k035][3]:.3f}")
    kbest = int(np.argmax([c[3] for c in curve_all]))
    print(f"整体 最优  : conf={grid[kbest]:.2f} P={curve_all[kbest][1]:.3f} "
          f"R={curve_all[kbest][2]:.3f} F1={curve_all[kbest][3]:.3f}")

    os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)
    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
    print("saved", OUT_JSON)


if __name__ == "__main__":
    run(sys.argv[1] if len(sys.argv) > 1 else "val")
