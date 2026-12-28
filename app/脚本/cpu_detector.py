# 用可选的OpenVINO全精度运行时一次计算两组检测框，沿用原来的预处理和筛选规则
import hashlib
import json
import os
import sys
from pathlib import Path

import cv2
import numpy as np
import torch
from ultralytics.data.augment import LetterBox
from ultralytics.engine.results import Results
from ultralytics.utils import nms, ops

ROOT = Path(__file__).resolve().parents[1] / "weights"
FOLDER = ROOT / "cpu"
GRAPH = FOLDER / "dms.xml"
MANIFEST = FOLDER / "sources.json"
SOURCES = [ROOT / "inc_yolov8s.pt", ROOT / "behavior_head.pt", GRAPH, GRAPH.with_suffix(".bin")]


# paths依次为主权重、增量头、计算图和图内参数，指纹不保存训练电脑的绝对路径
def fingerprints(paths):
    values = {}
    for path in paths:
        with path.open("rb") as file:
            values[path.name] = hashlib.file_digest(file, "sha256").hexdigest()
    return values


# 两种推理使用同一份随附运行库，其他平台使用开发环境安装的OpenVINO
def runtime():
    folder = FOLDER / "runtime"
    if sys.platform == "win32" and sys.version_info[:2] == (3, 11) and folder.is_dir() and str(folder) not in sys.path:
        sys.path.insert(0, str(folder))
    import openvino
    return openvino


class CpuDetector:
    """固定单路CPU请求，支持不同长宽比，模型变更后拒绝复用旧的计算图"""

    # 当前包内运行库对应Windows的64位CPython3.11，其他环境可使用已安装的OpenVINO
    def __init__(self):
        expected = json.loads(MANIFEST.read_text(encoding="utf-8"))
        if fingerprints(SOURCES) != expected["sha256"]:
            raise ValueError("原权重、补充头或CPU模型已更改")
        ov = runtime()

        self.names = [dict(enumerate(names)) for names in expected["classes"]]
        self.letterbox = LetterBox((640, 640), auto=True, stride=32)
        # 输入和权重保持FP32，限制线程数量，给浏览器的人脸和遮挡分析留出计算资源
        threads = min(6, os.cpu_count() or 1)
        settings = {"PERFORMANCE_HINT": "LATENCY", "INFERENCE_PRECISION_HINT": "f32",
                    "INFERENCE_NUM_THREADS": str(threads), "NUM_STREAMS": "1"}
        self.model = ov.Core().compile_model(str(GRAPH), "CPU", settings)
        # 仅有一个串行推理线程，重复使用请求，传入连续的FP32内存
        self.request = self.model.create_infer_request()

    # tensor为已归一化的RGB输入，两种设备共享前处理和双检测头筛选
    def infer(self, tensor):
        return self.request.infer(tensor, share_inputs=True, share_outputs=True)

    # image为摄像头BGR帧，floor和extra为两组候选下限，iou为各组独立去重阈值
    @torch.inference_mode()
    def predict(self, image, floor, extra, iou):
        resized = self.letterbox(image=image)
        # 与Ultralytics一致，等比缩放并补边，BGR转RGB，按通道排列后归一化
        tensor = np.ascontiguousarray(resized.transpose(2, 0, 1)[None, ::-1], dtype=np.float32)
        tensor /= 255.0
        predictions = self.infer(tensor)
        out = []
        for j, confidence in enumerate((floor, extra)):
            names = self.names[j]
            raw = torch.from_numpy(predictions[j])
            selected = nms.non_max_suppression(raw, confidence, iou, nc=len(names), max_det=300 if j == 0 else 40)[0]
            selected[:, :4] = ops.scale_boxes(resized.shape[:2], selected[:, :4], image.shape[:2])
            # 请求的输出缓冲会在下一帧复用，只带出筛选后的小量坐标
            out.append(Results(orig_img=image, path="camera.jpg", names=names, boxes=selected[:, :6].clone()))
        return out


class CpuSegmenter:
    """在本机以FP32执行网页同一份六分类人像分割模型，避免慢速浏览器漏掉连续遮挡"""

    # 模型的输入尺寸和归一化参数来自随附的visibility.tflite元数据
    def __init__(self):
        path = ROOT.parent / "dms-fusion" / "visibility.tflite"
        settings = {"PERFORMANCE_HINT": "LATENCY", "INFERENCE_PRECISION_HINT": "f32",
                    "INFERENCE_NUM_THREADS": str(min(3, os.cpu_count() or 1)), "NUM_STREAMS": "1",
                    "ENABLE_CPU_PINNING": "NO"}
        self.model = runtime().Core().compile_model(str(path), "CPU", settings)
        self.request = self.model.create_infer_request()
        self.height = 0

    # rgba为浏览器已经缩至288像素宽的无损四通道画布，返回每个像素的类别编号
    def predict(self, rgba):
        image = np.frombuffer(rgba, np.uint8).reshape(-1, 288, 4)
        height, width = image.shape[:2]
        tensor = cv2.resize(image[:, :, :3].astype(np.float32), (256, 256), interpolation=cv2.INTER_LINEAR)
        tensor = (tensor - 127.5) / 127.5
        raw = self.request.infer(tensor[None], share_inputs=True, share_outputs=True)[0][0]
        # 按原图两端对齐，先双线性插值六个分量，再选最大值，避免在类别编号上插值
        if height != self.height:
            self.grid = np.meshgrid(np.linspace(0, 255, width, dtype=np.float32),
                                    np.linspace(0, 255, height, dtype=np.float32))
            self.height = height
        scores = cv2.remap(raw, self.grid[0], self.grid[1], cv2.INTER_LINEAR)
        return np.argmax(scores, axis=-1).astype(np.uint8).tobytes()
