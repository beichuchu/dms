# 共享原YOLO的特征图，独立输出烟支和饮水容器候选框
import copy
import hashlib
from pathlib import Path

import torch
from ultralytics.engine.results import Results
from ultralytics.nn.modules import Conv
from ultralytics.utils import nms, ops

WEIGHTS = Path(__file__).resolve().parents[1] / "weights" / "behavior_head.pt"


class BehaviorHead:
    """在原预测之前读取多尺度特征，原来的五类输出和去重逻辑保持独立"""

    # detector是尚未执行融合的原YOLO模型，base和path分别为主权重与补充头文件
    def __init__(self, detector, base, path=WEIGHTS):
        bundle = torch.load(path, map_location="cpu", weights_only=True)
        with open(base, "rb") as file:
            if hashlib.sha256(file.read()).hexdigest() != bundle["base_sha256"]:
                raise ValueError("补充检测头与主模型权重不匹配")
        self.names = dict(enumerate(bundle["names"]))
        primary = detector.model.model[-1]
        assert list(self.names.values()) == ["smoking", "drinking"]
        assert all(detector.names[i] == name for i, name in self.names.items())
        # 复制检测头而不复制骨干层。仅调整末层类别数，框回归仍采用原来的多尺度结构
        self.head = copy.deepcopy(primary)
        self.head.nc = len(self.names)
        self.head.no = self.head.nc + self.head.reg_max * 4
        for branch in self.head.cv3:
            branch[-1] = torch.nn.Conv2d(branch[-1].in_channels, self.head.nc, 1)
        self.head.load_state_dict(bundle["head"], strict=True)
        self.head.eval().requires_grad_(False)
        # 推理时把卷积和批归一化融合，避免重复读取和写入特征图
        for layer in self.head.modules():
            if isinstance(layer, Conv) and hasattr(layer, "bn"):
                layer.conv = torch.nn.utils.fusion.fuse_conv_bn_eval(layer.conv, layer.bn)
                del layer.bn
                layer.forward = layer.forward_fuse
        self.enabled = False
        self.prediction = None
        self.input_shape = None
        self.device_type = None
        self.stride = int(primary.stride[0].item())
        # Ultralytics启动时会深复制主模型。用函数闭包让副本仍写入同一个检测头实例
        def collect(module, inputs):
            self._read_features(module, inputs)

        self.handle = primary.register_forward_pre_hook(collect)

    # hook收到的inputs是主检测头的输入元组，只在明确请求行为增强时计算补充框
    def _read_features(self, module, inputs):
        if not self.enabled:
            return
        features = inputs[0]
        first = features[0]
        mode = (first.device, first.dtype)
        if mode != self.device_type:
            self.head.to(device=first.device, dtype=first.dtype)
            self.head.stride = module.stride.to(first.device)
            self.head.shape = None
            self.device_type = mode
        self.input_shape = (first.shape[-2] * self.stride, first.shape[-1] * self.stride)
        # 复制列表以兼容会重排输入列表的检测头，底层张量仍由两路共享
        self.prediction = self.head(list(features))[0]

    # results为同一批原模型结果，用服务已有的缩放与NMS实现还原到各自的原图尺寸
    def decode(self, results, conf, iou):
        if self.prediction is None:
            raise RuntimeError("本次推理未获得补充特征")
        pred = self.prediction
        self.prediction = None
        out = []
        with torch.inference_mode():
            boxes = nms.non_max_suppression(pred, conf, iou, nc=self.head.nc, max_det=40)
            for raw, result in zip(boxes, results):
                raw[:, :4] = ops.scale_boxes(self.input_shape, raw[:, :4], result.orig_shape)
                out.append(Results(orig_img=result.orig_img, path=result.path, names=self.names, boxes=raw[:, :6]))
        return out
