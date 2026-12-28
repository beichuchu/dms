# 使用本机摄像头采集一个独立标注批次并按实际保存结果计数
from uuid import uuid4
import os
import sys
import time
import argparse

import cv2

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CAPTURE_DIR = os.path.join(BASE, "数据集", "webcam")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tag", default="neg", help="采集批次后缀，仅作标记，需在标注页面确认")
    ap.add_argument("--n", type=int, default=30, help="抓多少帧")
    ap.add_argument("--interval", type=float, default=0.3, help="两帧间隔秒数")
    ap.add_argument("--index", type=int, default=0, help="摄像头序号，默认 0")
    ap.add_argument("--width", type=int, default=1280)
    ap.add_argument("--height", type=int, default=720)
    args = ap.parse_args()

    if not args.tag or os.path.basename(args.tag) != args.tag or ":" in args.tag:
        ap.error("采集标签不能含路径")
    cap = cv2.VideoCapture(args.index, cv2.CAP_DSHOW)
    if not cap.isOpened():
        print("[capture] 打不开摄像头 %d：多半是浏览器/其它程序还占着，先点网页上的"
              "「停止」再试。" % args.index)
        return 2
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, args.width)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, args.height)

    batch = time.strftime("%Y%m%d_%H%M%S_") + uuid4().hex[:8] + "_" + args.tag
    task = os.path.join(CAPTURE_DIR, batch)
    out_dir = os.path.join(task, "images")
    saved = 0
    t0 = time.time()
    try:
        os.makedirs(out_dir)
        os.makedirs(os.path.join(task, "labels"))
        for _ in range(5):
            cap.read()
        for i in range(args.n):
            ok, frame = cap.read()
            if not ok:
                print("第%d帧读取失败" % (i + 1))
                continue
            # 在内存中编码，再通过Python文件接口写入中文路径
            ok, data = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
            if not ok:
                print("第%d帧编码失败" % (i + 1))
                continue
            fn = time.strftime("%H%M%S") + "_%03d.jpg" % i
            with open(os.path.join(out_dir, fn), "xb") as file:
                file.write(data.tobytes())
            saved += 1
            time.sleep(args.interval)
    finally:
        cap.release()
        print("已保存%d帧到%s，用时%.1f秒" % (saved, out_dir, time.time() - t0))
    return 0 if saved == args.n else 1


if __name__ == "__main__":
    sys.exit(main())
