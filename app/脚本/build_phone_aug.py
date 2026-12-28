# -*- coding: utf-8 -*-
"""
手机类域适配：把训练集里真实的手机抠图，贴到你这批摄像头背景上，
合成“手机贴脸 / 手机怼镜头”这两种训练集里没有的姿态。

产物：<项目根>/数据集/手机合成/{images,labels}/train + dataset.yaml
用法：python 脚本\build_phone_aug.py [--n 600] [--neg 200]
"""
import argparse
import glob
import os
import random

import cv2
import numpy as np


def imread_u(path):
    """cv2.imread 在 Windows 上读不了中文路径，走 fromfile 兜底"""
    try:
        buf = np.fromfile(path, dtype=np.uint8)
        return cv2.imdecode(buf, cv2.IMREAD_COLOR)
    except Exception:
        return None


def imwrite_u(path, img, quality=92):
    ok, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    if ok:
        buf.tofile(path)
    return ok

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(BASE, "数据集", "5类合并")
BG_DIR = os.path.join(BASE, "数据集", "webcam", "neg")
OUT = os.path.join(BASE, "数据集", "手机合成")
PHONE_CLS = 2
CLEAN_ONLY = True


def load_phone_patches(clean_only=True):
    """优先用手工挑出的高质量手机（用户实拍 + 数据集里清晰的大手机）；
    clean_only=True 时不再用 Otsu 抠图，直接用圆角矩形蒙版，避免贴出“灰块”"""
    patches = []
    manual = [
        # (图片路径, (x1, y1, x2, y2))：用户实拍的银色手机，域内最匹配
        (os.path.join(BG_DIR, "110227_459.jpg"), (378, 183, 566, 352)),
    ]
    for ip, box in manual:
        img = imread_u(ip)
        if img is None:
            continue
        x1, y1, x2, y2 = box
        patch = img[y1:y2, x1:x2]
        h, w = patch.shape[:2]
        r = int(min(h, w) * 0.12)
        mask = np.zeros((h, w), np.float32)
        cv2.rectangle(mask, (r, 0), (w - r, h), 1.0, -1)
        cv2.rectangle(mask, (0, r), (w, h - r), 1.0, -1)
        for cxx, cyy in ((r, r), (w - r, r), (r, h - r), (w - r, h - r)):
            cv2.circle(mask, (cxx, cyy), r, 1.0, -1)
        mask = cv2.GaussianBlur(mask, (5, 5), 0)
        patches.append((patch, mask))
    if clean_only:
        return patches
    for lp in glob.glob(os.path.join(SRC, "labels", "train", "*.txt")):
        stem = os.path.splitext(os.path.basename(lp))[0]
        ip = os.path.join(SRC, "images", "train", stem + ".jpg")
        if not os.path.exists(ip):
            continue
        img = imread_u(ip)
        if img is None:
            continue
        h, w = img.shape[:2]
        for line in open(lp, encoding="utf-8"):
            p = line.split()
            if len(p) < 5 or int(p[0]) != PHONE_CLS:
                continue
            cx, cy, bw, bh = map(float, p[1:5])
            x1 = int((cx - bw / 2) * w)
            y1 = int((cy - bh / 2) * h)
            x2 = int((cx + bw / 2) * w)
            y2 = int((cy + bh / 2) * h)
            pad = int(max(x2 - x1, y2 - y1) * 0.12)
            x1, y1 = max(0, x1 - pad), max(0, y1 - pad)
            x2, y2 = min(w, x2 + pad), min(h, y2 + pad)
            if x2 - x1 < 24 or y2 - y1 < 24:
                continue
            patch = img[y1:y2, x1:x2]
            if patch.size == 0:
                continue
            # 手机是规则多边形：用 Otsu 抠出前景，避免把方向盘/腿一起贴进去
            gray = cv2.cvtColor(patch, cv2.COLOR_BGR2GRAY)
            _, mask = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
            if mask.mean() < 40:  # 前景太少，跳过
                continue
            mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
            mask = cv2.GaussianBlur(mask, (5, 5), 0).astype(np.float32) / 255.0
            patches.append((patch, mask))
    return patches


def paste(bg, patch, mask, cx, cy, target_w, angle):
    """把 patch 按目标宽度缩放、旋转后 alpha 贴到 (cx, cy)"""
    h, w = patch.shape[:2]
    s = target_w / float(w)
    nw, nh = max(8, int(w * s)), max(8, int(h * s))
    p = cv2.resize(patch, (nw, nh), interpolation=cv2.INTER_AREA)
    m = cv2.resize(mask, (nw, nh), interpolation=cv2.INTER_AREA)[:, :, None]
    # 旋转
    if abs(angle) > 1:
        M = cv2.getRotationMatrix2D((nw / 2, nh / 2), angle, 1.0)
        cos, sin = abs(M[0, 0]), abs(M[0, 1])
        rw, rh = int(nh * sin + nw * cos), int(nh * cos + nw * sin)
        M[0, 2] += rw / 2 - nw / 2
        M[1, 2] += rh / 2 - nh / 2
        p = cv2.warpAffine(p, M, (rw, rh), borderValue=(0, 0, 0))
        m = cv2.warpAffine(m, M, (rw, rh), borderValue=0)[:, :, None]
        nw, nh = rw, rh
    x1 = int(cx - nw / 2)
    y1 = int(cy - nh / 2)
    x2, y2 = x1 + nw, y1 + nh
    H, W = bg.shape[:2]
    if x1 < 0 or y1 < 0 or x2 > W or y2 > H:
        return None
    roi = bg[y1:y2, x1:x2].astype(np.float32)
    a = m[:, :, 0:1]
    bg[y1:y2, x1:x2] = (p * a + roi * (1 - a)).astype(np.uint8)
    return (x1, y1, x2, y2)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=600, help="合成张数")
    ap.add_argument("--neg", type=int, default=200, help="纯背景负样本张数")
    args = ap.parse_args()
    random.seed(0)
    np.random.seed(0)

    # 排除本身已经拿着手机的背景（110227/110233/110239 那几组），否则会教模型“手机=背景”
    bad = ("110227_459", "110233_", "110239_519")
    bgs = [p for p in sorted(glob.glob(os.path.join(BG_DIR, "*.jpg")))
           if not os.path.basename(p).startswith(bad)]
    patches = load_phone_patches()
    print("背景 %d 张，手机抠图 %d 个" % (len(bgs), len(patches)))
    if not bgs or not patches:
        raise SystemExit("缺背景或手机抠图")

    for sub in ("images", "labels"):
        os.makedirs(os.path.join(OUT, sub), exist_ok=True)

    made = 0
    tries = 0
    while made < args.n and tries < args.n * 6:
        tries += 1
        bg = imread_u(random.choice(bgs))
        if bg is None:
            continue
        H, W = bg.shape[:2]
        # 三种姿态：贴耳打电话(60%)、怼镜头(25%)、手放胸口(15%)
        r = random.random()
        if r < 0.60:
            cx = random.uniform(0.55, 0.70) * W
            cy = random.uniform(0.30, 0.47) * H
            tw = random.uniform(0.045, 0.085) * W
        elif r < 0.85:
            cx = random.uniform(0.55, 0.80) * W
            cy = random.uniform(0.50, 0.70) * H
            tw = random.uniform(0.10, 0.17) * W
        else:
            cx = random.uniform(0.40, 0.62) * W
            cy = random.uniform(0.55, 0.72) * H
            tw = random.uniform(0.07, 0.12) * W
        patch, mask = random.choice(patches)
        # 亮度扰动
        k = random.uniform(0.85, 1.15)
        patch = np.clip(patch.astype(np.float32) * k, 0, 255).astype(np.uint8)
        box = paste(bg, patch, mask, cx, cy, tw, random.uniform(-14, 14))
        if box is None:
            continue
        x1, y1, x2, y2 = box
        cx_n = (x1 + x2) / 2 / W
        cy_n = (y1 + y2) / 2 / H
        bw_n = (x2 - x1) / W
        bh_n = (y2 - y1) / H
        name = "aug_%04d" % made
        imwrite_u(os.path.join(OUT, "images", name + ".jpg"), bg)
        with open(os.path.join(OUT, "labels", name + ".txt"), "w", encoding="utf-8") as f:
            f.write("%d %.6f %.6f %.6f %.6f\n" % (PHONE_CLS, cx_n, cy_n, bw_n, bh_n))
        made += 1

    # 纯背景负样本：直接复用你的摄像头帧（无标签）
    for i, p in enumerate(bgs[: args.neg]):
        img = imread_u(p)
        if img is None:
            continue
        name = "neg_%04d" % i
        imwrite_u(os.path.join(OUT, "images", name + ".jpg"), img)
        open(os.path.join(OUT, "labels", name + ".txt"), "w").close()

    yaml = os.path.join(OUT, "dataset.yaml")
    with open(yaml, "w", encoding="utf-8") as f:
        f.write("path: %s\n" % OUT.replace("\\", "/"))
        f.write("train:\n  - %s\n  - %s\n" % (
            os.path.join(SRC, "images", "train").replace("\\", "/"),
            os.path.join(OUT, "images").replace("\\", "/")))
        f.write("val: %s\n" % os.path.join(SRC, "images", "val").replace("\\", "/"))
        f.write("test: %s\n" % os.path.join(SRC, "images", "test").replace("\\", "/"))
        f.write("nc: 5\n")
        f.write("names: ['smoking', 'drinking', 'phone', 'hands_off', 'seatbelt']\n")
    print("合成 %d 张 + 负样本 %d 张 -> %s" % (made, min(args.neg, len(bgs)), OUT))
    print("yaml:", yaml)


if __name__ == "__main__":
    main()
