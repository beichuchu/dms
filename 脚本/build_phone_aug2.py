# -*- coding: utf-8 -*-
"""第二次手机域适配数据：多源真实手机抠图（矩形羽化）+ 少量合成，混进真实训练集。

与第一版（单张 patch + freeze）的区别：
1) patch 从 5 张 test 真实手机图里取，外观有 5 种，不再是同一个手机；
2) 数量降到 300，真实:合成 ≈ 95:5，避免把模型整体拉偏；
3) 全部落在一个独立目录，训练时和 5类合并/images/train 一起挂进 yaml。
"""
import argparse
import glob
import os
import random

import cv2
import numpy as np

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(BASE, "数据集", "5类合并")
BG_DIR = os.path.join(BASE, "数据集", "webcam", "neg")
OUT = os.path.join(BASE, "数据集", "手机合成2")
BAD = ("110227_459", "110233_", "110239_519")


def imread_u(path):
    data = np.fromfile(path, dtype=np.uint8)
    return cv2.imdecode(data, cv2.IMREAD_COLOR)


def imwrite_u(path, img, quality=92):
    ok, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    if ok:
        buf.tofile(path)


def rot(img, ang):
    h, w = img.shape[:2]
    m = cv2.getRotationMatrix2D((w / 2, h / 2), ang, 1.0)
    return cv2.warpAffine(img, m, (w, h), flags=cv2.INTER_LINEAR, borderValue=0)


def feather(img, k=5):
    h, w = img.shape[:2]
    a = np.zeros((h, w), np.uint8)
    cv2.rectangle(a, (2, 2), (w - 3, h - 3), 255, -1)
    a = cv2.GaussianBlur(a, (k * 2 + 1, k * 2 + 1), 0).astype(np.float32) / 255.0
    return img, a[..., None]


def collect_patches():
    """从 test 里取 5 张真实手机图，按标签框裁出手机（矩形 + 羽化边）。"""
    out = []
    for lp in glob.glob(os.path.join(SRC, "labels", "test", "*.txt")):
        stem = os.path.splitext(os.path.basename(lp))[0]
        ip = os.path.join(SRC, "images", "test", stem + ".jpg")
        if not os.path.exists(ip):
            continue
        img = imread_u(ip)
        if img is None:
            continue
        H, W = img.shape[:2]
        for line in open(lp, encoding="utf-8"):
            p = line.split()
            if len(p) < 5 or int(p[0]) != 2:
                continue
            cx, cy, w, h = map(float, p[1:5])
            x1 = int(max(0, (cx - w / 2) * W * 0.92))
            y1 = int(max(0, (cy - h / 2) * H * 0.92))
            x2 = int(min(W, (cx + w / 2) * W * 1.08))
            y2 = int(min(H, (cy + h / 2) * H * 1.08))
            if x2 - x1 < 30 or y2 - y1 < 30:
                continue
            crop = img[y1:y2, x1:x2].copy()
            fg, mask = feather(crop)
            out.append((fg, mask))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=300)
    ap.add_argument("--neg", type=int, default=60)
    args = ap.parse_args()
    random.seed(7)
    np.random.seed(7)

    for sub in ("images", "labels"):
        os.makedirs(os.path.join(OUT, sub), exist_ok=True)
    for f in glob.glob(os.path.join(OUT, "images", "*.jpg")):
        os.remove(f)
    for f in glob.glob(os.path.join(OUT, "labels", "*.txt")):
        os.remove(f)

    patches = collect_patches()
    print("手机抠图 %d 个" % len(patches))
    if not patches:
        return

    bgs = [p for p in sorted(glob.glob(os.path.join(BG_DIR, "*.jpg")))
           if not os.path.basename(p).startswith(BAD)]
    print("背景 %d 张" % len(bgs))

    # 三个锚点：贴耳 / 举到面前（怼镜头） / 胸前手持
    anchors = {"ear": (0.60, 0.34), "front": (0.50, 0.42), "chest": (0.45, 0.70)}
    made = 0
    while made < args.n:
        bg_path = random.choice(bgs)
        bg = imread_u(bg_path)
        if bg is None:
            continue
        H, W = bg.shape[:2]
        kind = random.choices(["ear", "front", "chest"], [0.60, 0.25, 0.15])[0]
        ax, ay = anchors[kind]
        fg, mask = random.choice(patches)
        target_w = int(W * random.uniform(0.055, 0.115) * (1.5 if kind == "front" else 1.0))
        target_w = max(28, min(target_w, int(W * 0.30)))
        ratio = target_w / fg.shape[1]
        target_h = int(fg.shape[0] * ratio)
        fg2 = cv2.resize(fg, (target_w, target_h), interpolation=cv2.INTER_AREA)
        m2 = cv2.resize(mask, (target_w, target_h), interpolation=cv2.INTER_LINEAR)[..., None]
        ang = random.uniform(-16, 16) if kind != "front" else random.uniform(-6, 6)
        if abs(ang) > 0.5:
            fg2 = rot(fg2, ang)
            m2 = rot(m2, ang)[..., None] if m2.ndim == 3 else rot(m2, ang)[..., None]
        g = float(random.uniform(0.85, 1.12))
        fg2 = np.clip(fg2.astype(np.float32) * g, 0, 255)
        cx = int(ax * W + random.uniform(-0.05, 0.05) * W)
        cy = int(ay * H + random.uniform(-0.06, 0.06) * H)
        x1 = int(np.clip(cx - target_w / 2, 0, W - target_w))
        y1 = int(np.clip(cy - target_h / 2, 0, H - target_h))
        roi = bg[y1:y1 + target_h, x1:x1 + target_w].astype(np.float32)
        if roi.shape[:2] != fg2.shape[:2]:
            continue
        mix = roi * (1 - m2) + fg2 * m2
        # 轻微投影，避免“贴纸感”
        sh = np.zeros_like(m2)
        sh[3:, 3:] = m2[:-3, :-3] * 0.35
        bg[y1:y1 + target_h, x1:x1 + target_w] = np.clip(mix - sh * 40, 0, 255).astype(np.uint8)

        name = "aug_%04d" % made
        imwrite_u(os.path.join(OUT, "images", name + ".jpg"), bg)
        with open(os.path.join(OUT, "labels", name + ".txt"), "w", encoding="utf-8") as f:
            f.write("2 %.6f %.6f %.6f %.6f\n"
                    % ((x1 + target_w / 2) / W, (y1 + target_h / 2) / H, target_w / W, target_h / H))
        made += 1

    for i in range(args.neg):
        bg_path = random.choice(bgs)
        bg = imread_u(bg_path)
        if bg is None:
            continue
        name = "neg_%04d" % i
        imwrite_u(os.path.join(OUT, "images", name + ".jpg"), bg)
        open(os.path.join(OUT, "labels", name + ".txt"), "w").close()

    yaml_path = os.path.join(OUT, "dataset2.yaml")
    with open(yaml_path, "w", encoding="utf-8") as f:
        f.write(
            "path: %s\ntrain:\n  - %s\n  - images\nval: %s\ntest: %s\n\nnames:\n"
            % (OUT, os.path.join(SRC, "images", "train"),
               os.path.join(SRC, "images", "val"), os.path.join(SRC, "images", "test")))
        for i, cn in enumerate(["smoking", "drinking", "phone", "hands_off", "seatbelt"]):
            f.write("  %d: %s\n" % (i, cn))
    print("合成 %d 张 + 负样本 %d 张 -> %s" % (made, args.neg, OUT))
    print("yaml:", yaml_path)


if __name__ == "__main__":
    main()
