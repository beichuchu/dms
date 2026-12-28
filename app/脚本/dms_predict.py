# 使用与Fusion相同的模型和后处理检测图片、视频或本机摄像头
import argparse
import glob
import os
import time
from collections import Counter

import cv2
import numpy as np
from dms_api import DMSDetector
import web_demo as backend

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("YOLO_CONFIG_DIR", os.path.join(BASE, "Ultralytics"))
DEFAULT_W = backend.DEFAULT_WEIGHTS
OUT_DIR = os.path.join(BASE, "runs", "demo")

COLORS = [(56, 56, 255), (151, 157, 255), (31, 112, 255), (29, 178, 255), (49, 210, 207)]


def imread_unicode(path):
    data = np.fromfile(path, dtype=np.uint8)
    return cv2.imdecode(data, cv2.IMREAD_COLOR) if data.size else None


def imwrite_unicode(path, img):
    ok, buf = cv2.imencode(os.path.splitext(path)[1] or ".jpg", img)
    if ok:
        buf.tofile(path)
    return ok


def draw(img, boxes, names, gt=None, show_gt=True):
    canvas = img.copy()
    if show_gt and gt:
        for c, x1, y1, x2, y2 in gt:
            cv2.rectangle(canvas, (int(x1), int(y1)), (int(x2), int(y2)), (0, 200, 0), 1)
            cv2.putText(canvas, "GT:" + names.get(c, str(c)), (int(x1), int(y1) - 4),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 200, 0), 1, cv2.LINE_AA)
    for c, conf, x1, y1, x2, y2 in boxes:
        color = COLORS[c % len(COLORS)]
        cv2.rectangle(canvas, (int(x1), int(y1)), (int(x2), int(y2)), color, 2)
        label = "%s %.2f" % (names.get(c, str(c)), conf)
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 1)
        cv2.rectangle(canvas, (int(x1), int(y1) - th - 6), (int(x1) + tw + 4, int(y1)), color, -1)
        cv2.putText(canvas, label, (int(x1) + 2, int(y1) - 4),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1, cv2.LINE_AA)
    return canvas


def load_gt(lbl_path):
    out = []
    if not os.path.exists(lbl_path):
        return out
    for line in open(lbl_path, encoding="utf-8"):
        p = line.split()
        if len(p) < 5:
            continue
        c, cx, cy, w, h = int(float(p[0])), *map(float, p[1:5])
        out.append((c, cx, cy, w, h))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", default=os.path.join(BASE, "数据集", "5类合并", "images", "test"))
    ap.add_argument("--weights", default=DEFAULT_W)
    ap.add_argument("--imgsz", type=int, default=640)
    ap.add_argument("--conf", type=float, default=0.35)
    ap.add_argument("--limit", type=int, default=12)
    ap.add_argument("--device", default="auto", help="自动选择可用显卡，传cpu可使用处理器")
    ap.add_argument("--iou", type=float, default=0.7)
    ap.add_argument("--no-strict", action="store_true", help="统一使用--conf，不使用各类运行阈值")
    ap.add_argument("--no-filt", action="store_true", help="关闭退化框过滤")
    ap.add_argument("--no-dedup", action="store_true", help="关闭跨类别去重")
    ap.add_argument("--output", default=OUT_DIR, help="标注结果目录")
    ap.add_argument("--no-gt", action="store_true")
    a = ap.parse_args()

    detector = DMSDetector(a.weights, a.conf, a.iou, not a.no_strict, not a.no_filt, not a.no_dedup)
    names = backend.get_model(detector.key).names
    if not isinstance(names, dict):
        names = dict(enumerate(names))
    os.makedirs(a.output, exist_ok=True)
    stats = Counter()
    src = a.source

    # 对BGR输入直接推理，不经过第二次JPEG压缩，保留原命令行的设备和尺寸参数
    def detect_frame(img):
        result = backend.detect(img, detector.key, detector.conf, detector.iou, detector.strict,
                                detector.filt, detector.dedup, a.imgsz, a.device)
        boxes = []
        for b in result["boxes"]:
            stats[b["en"]] += 1
            boxes.append((b["cls"], b["p"], b["x1"], b["y1"], b["x2"], b["y2"]))
        return boxes

    webcam = src.isdigit()
    if webcam or src.lower().endswith((".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v")):
        cap = cv2.VideoCapture(int(src) if webcam else src)
        writer = None
        frames = 0
        try:
            if not cap.isOpened():
                raise OSError(f"无法打开视频源：{src}")
            while True:
                ok, frame = cap.read()
                if not ok:
                    break
                vis = draw(frame, detect_frame(frame), names)
                frames += 1
                if webcam:
                    cv2.imshow("DMS", vis)
                    if cv2.waitKey(1) & 0xFF == ord("q"):
                        break
                else:
                    if writer is None:
                        stem = os.path.splitext(os.path.basename(src))[0]
                        out = os.path.join(a.output, stem + "_pred.mp4")
                        fps = cap.get(cv2.CAP_PROP_FPS)
                        if not np.isfinite(fps) or fps <= 0:
                            raise ValueError("无法确定原视频帧率")
                        writer = cv2.VideoWriter(out, cv2.VideoWriter_fourcc(*"mp4v"), fps, frame.shape[1::-1])
                        if not writer.isOpened():
                            raise OSError(f"无法创建输出视频：{out}")
                    writer.write(vis)
        finally:
            cap.release()
            if writer is not None:
                writer.release()
            if webcam:
                cv2.destroyAllWindows()
        if not frames:
            raise ValueError("没有可读取的视频帧")
        print(f"已检测{frames}帧，检出统计", dict(stats))
        if not webcam:
            print("输出视频", out)
        return

    if os.path.isdir(src):
        files = sorted(glob.glob(os.path.join(src, "*")))
        files = [f for f in files if f.lower().endswith((".jpg", ".jpeg", ".png", ".bmp"))]
    else:
        files = [src]

    for f in files[: a.limit]:
        img = imread_unicode(f)
        if img is None:
            print("跳过（读不出）:", f)
            continue
        t0 = time.time()
        boxes = detect_frame(img)
        dt = (time.time() - t0) * 1000

        stem = os.path.splitext(os.path.basename(f))[0]
        gt = []
        lbl = f.replace(os.sep + "images" + os.sep, os.sep + "labels" + os.sep)
        lbl = os.path.splitext(lbl)[0] + ".txt"
        if not a.no_gt and os.path.exists(lbl):
            h, w = img.shape[:2]
            gt = [(c, (cx - bw / 2) * w, (cy - bh / 2) * h, (cx + bw / 2) * w, (cy + bh / 2) * h)
                  for c, cx, cy, bw, bh in load_gt(lbl)]
        vis = draw(img, boxes, names, gt, show_gt=not a.no_gt)
        out = os.path.join(a.output, stem + "_pred.jpg")
        if not imwrite_unicode(out, vis):
            raise OSError(f"保存结果失败：{out}")
        print("%-46s %6.1f ms  %d 框" % (stem[:46], dt, len(boxes)))

    print("\n检出统计:", dict(stats))
    print("结果目录", a.output)


if __name__ == "__main__":
    main()
