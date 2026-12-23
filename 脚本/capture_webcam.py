# -*- coding: utf-8 -*-
"""服务端抓帧：直接打开本机摄像头存图（浏览器必须先停止占用摄像头）。

用法：
    python 脚本\capture_webcam.py --tag neg --n 30 --interval 0.3
产物：
    数据集\webcam\<tag>\*.jpg
"""
import os
import sys
import time
import argparse

import cv2

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CAPTURE_DIR = os.path.join(BASE, "数据集", "webcam")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tag", default="neg", help="存到哪个子目录，默认 neg（负样本）")
    ap.add_argument("--n", type=int, default=30, help="抓多少帧")
    ap.add_argument("--interval", type=float, default=0.3, help="两帧间隔秒数")
    ap.add_argument("--index", type=int, default=0, help="摄像头序号，默认 0")
    ap.add_argument("--width", type=int, default=1280)
    ap.add_argument("--height", type=int, default=720)
    args = ap.parse_args()

    cap = cv2.VideoCapture(args.index, cv2.CAP_DSHOW)
    if not cap.isOpened():
        print("[capture] 打不开摄像头 %d：多半是浏览器/其它程序还占着，先点网页上的"
              "「停止」再试。" % args.index)
        return 2
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, args.width)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, args.height)

    out_dir = os.path.join(CAPTURE_DIR, args.tag)
    os.makedirs(out_dir, exist_ok=True)

    for _ in range(5):          # 丢弃前几帧，等自动曝光稳定
        cap.read()

    saved = 0
    t0 = time.time()
    for i in range(args.n):
        ok, frame = cap.read()
        if not ok:
            print("[capture] 第 %d 帧读取失败" % i)
            continue
        fn = time.strftime("%H%M%S") + "_%03d.jpg" % i
        cv2.imwrite(os.path.join(out_dir, fn), frame, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
        saved += 1
        time.sleep(args.interval)

    cap.release()
    print("[capture] 已保存 %d 帧到 %s（用时 %.1f s）" % (saved, out_dir, time.time() - t0))
    return 0


if __name__ == "__main__":
    sys.exit(main())
