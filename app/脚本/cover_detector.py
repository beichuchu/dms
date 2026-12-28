# 用本地OpenCV核对口鼻是否被口罩覆盖，只输出供当帧中央驾驶员复核的位置
from pathlib import Path

import cv2
import numpy as np


class CoverDetector:
    """AIZOO的260像素口罩检测器，按官方五层锚框顺序解析两类位置"""

    # folder为网络定义和参数的所在目录
    def __init__(self, folder):
        model = Path(folder) / 'face_mask_detection'
        # 以字节加载，兼容含中文的Windows目录
        proto = np.fromfile(model.with_suffix('.prototxt'), np.uint8)
        weights = np.fromfile(model.with_suffix('.caffemodel'), np.uint8)
        self.net = cv2.dnn.readNetFromCaffe(proto, weights)
        self.layers = self.net.getUnconnectedOutLayersNames()
        # 每个网格有两个正方形锚框和两个不同宽高比的矩形锚框
        anchors = []
        for side, scale, bigger in [(33, .04, .056), (17, .08, .11), (9, .16, .22), (5, .32, .45), (3, .64, .72)]:
            axis = (np.arange(side) + .5) / side
            centers = np.stack(np.meshgrid(axis, axis), axis=-1).reshape(-1, 2)
            ratio = np.sqrt([1, 1, .62, .42])
            sizes = np.array([scale, bigger, scale, scale])
            wh = np.stack([sizes * ratio, sizes / ratio], axis=-1)
            anchors.append(np.column_stack([np.repeat(centers, 4, axis=0), np.tile(wh, (side * side, 1))]))
        self.anchors = np.concatenate(anchors).astype(np.float32)

    # image是当前帧的BGR数组，threshold控制每个候选经过去重前的最低置信度
    def detect(self, image, threshold=.50):
        blob = cv2.dnn.blobFromImage(image, 1 / 255, (260, 260), swapRB=True)
        self.net.setInput(blob)
        offsets, scores = self.net.forward(self.layers)
        confidence = scores[0].max(axis=1)
        indices = np.flatnonzero(confidence >= threshold)
        if not len(indices):
            return []
        anchors, raw = self.anchors[indices], offsets[0, indices]
        centers = anchors[:, :2] + raw[:, :2] * anchors[:, 2:] * .1
        sizes = np.exp(raw[:, 2:] * .2) * anchors[:, 2:]
        boxes = np.column_stack([centers - sizes / 2, sizes])
        # 使用像素尺度去重，保留原始未取整坐标供后续多脸位置核对
        keep = cv2.dnn.NMSBoxes((boxes * 1000).tolist(), confidence[indices].tolist(), threshold, .4)
        out = []
        for i in np.asarray(keep).ravel()[:8]:
            k = indices[i]
            x, y = centers[i].tolist()
            w, h = sizes[i].tolist()
            out.append({"x": x, "y": y, "w": w, "h": h, "p": float(confidence[k]),
                        "covered": bool(scores[0, k, 0] > scores[0, k, 1])})
        return out
