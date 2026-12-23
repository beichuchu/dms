# -*- coding: utf-8 -*-
"""分心行为检测 —— Python 调用接口。

与 web_demo.py 共用同一套推理与后处理逻辑（权重、每类阈值、面积/长宽比过滤、
跨类去重都一致），只是把结果直接返回给调用方，不需要起 HTTP 服务。

用法：
    from dms_api import DMSDetector

    det = DMSDetector(weights="inc")          # inc（默认）/ baseline / wiou，或 .pt 路径
    for b in det.detect("frame.jpg"):         # 也接受 JPEG bytes 或 BGR ndarray
        print(b["en"], b["p"], b["x1"], b["y1"], b["x2"], b["y2"])

返回值说明见 接口文档.md。命令行自测：
    python 脚本/dms_api.py frame.jpg --weights inc
"""
import os
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import numpy as np  # noqa: E402
import cv2  # noqa: E402

import web_demo as _wd  # noqa: E402  （复用其权重表、阈值表、detect 与后处理）


class DMSDetector:
    """单帧检测器。

    参数
    ----
    weights : str
        "inc"（默认，域内增量权重）、"baseline"（通用基线）、"wiou"（消融，不推荐），
        或任意 .pt 文件路径。
    conf : float
        置信度下限，默认 0.35。strict=True 时每类实际阈值取
        `训练/results/thresholds.json` 的 best_conf，此值仅作为候选下限。
    iou : float
        NMS 的 IoU 阈值，默认 0.7。
    strict : bool
        默认 True：按每类标定阈值过滤；False 则统一用 conf。
    filt : bool
        默认 True：过滤面积 > 画面 55% 的退化大框、长宽比 > 6 的框。
    dedup : bool
        默认 True：跨类重叠（IoU ≥ 0.45）只保留高置信度者；
        phone 与 drinking 重叠时优先保留 phone。
    """

    def __init__(self, weights="inc", conf=0.35, iou=0.7,
                 strict=True, filt=True, dedup=True):
        self.key = self._resolve(weights)
        self.conf = float(conf)
        self.iou = float(iou)
        self.strict = bool(strict)
        self.filt = bool(filt)
        self.dedup = bool(dedup)

    @staticmethod
    def _resolve(weights):
        if weights in _wd.WEIGHTS:
            return weights
        if os.path.isfile(weights):
            path = os.path.abspath(weights)
            _wd.WEIGHTS[path] = (os.path.basename(path), path)
            return path
        raise FileNotFoundError(
            "找不到权重 %r；可选：%s，或传入 .pt 文件路径"
            % (weights, ", ".join(_wd.WEIGHTS)))

    @staticmethod
    def _to_jpeg(image):
        if isinstance(image, (bytes, bytearray)):
            return bytes(image)
        if isinstance(image, str):
            data = np.fromfile(image, dtype=np.uint8)
            img = cv2.imdecode(data, cv2.IMREAD_COLOR)
            if img is None:
                raise ValueError("图片读取失败: %s" % image)
        elif isinstance(image, np.ndarray):
            img = image
        else:
            raise TypeError("image 需为 JPEG bytes / 图片路径 / BGR ndarray")
        ok, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
        if not ok:
            raise ValueError("JPEG 编码失败")
        return buf.tobytes()

    def detect(self, image):
        """检测一帧，返回 list[dict]；无检出返回 []。

        每个框：x1,y1,x2,y2（原图像素坐标，左上/右下），cls（0-4），
        en（英文类名），cn（中文类名），p（置信度 0-1），thr（该类阈值）。
        """
        jpeg = self._to_jpeg(image)
        out = _wd.detect(jpeg, self.key, self.conf, self.iou,
                         strict=self.strict, filt=self.filt, dedup=self.dedup)
        return out["boxes"]

    def detect_full(self, image):
        """完整结果 dict：ms / w / h / boxes / weights / strict / thr / dropped。"""
        jpeg = self._to_jpeg(image)
        return _wd.detect(jpeg, self.key, self.conf, self.iou,
                          strict=self.strict, filt=self.filt, dedup=self.dedup)


if __name__ == "__main__":
    import argparse

    ap = argparse.ArgumentParser(description="分心行为检测 Python 接口演示")
    ap.add_argument("image", help="图片路径")
    ap.add_argument("--weights", default="inc",
                    help="inc / baseline / wiou，或 .pt 路径")
    ap.add_argument("--conf", type=float, default=0.35)
    args = ap.parse_args()

    det = DMSDetector(weights=args.weights, conf=args.conf)
    boxes = det.detect(args.image)
    if not boxes:
        print("无检出")
    for b in boxes:
        print("%-10s %.3f  [%d, %d, %d, %d]" % (
            b["en"], b["p"], b["x1"], b["y1"], b["x2"], b["y2"]))
