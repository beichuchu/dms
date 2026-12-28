# 将现有主权重和烟饮增量头一起导出成动态尺寸的全精度CPU模型
import json

import openvino as ov
import torch
from ultralytics import YOLO

from behavior_head import BehaviorHead
from cpu_detector import FOLDER, GRAPH, MANIFEST, SOURCES, fingerprints


class ExportModel(torch.nn.Module):
    """让转换器追踪共享特征和两个独立输出，保持主模型五分类不变"""

    # 按部署时相同的方式融合卷积层，启用随输入大小重新生成的检测网格
    def __init__(self):
        super().__init__()
        model = YOLO(str(SOURCES[0]))
        self.helper = BehaviorHead(model, SOURCES[0], SOURCES[1])
        self.helper.enabled = True
        model.model.fuse(verbose=False)
        self.net = model.model
        self.head = self.helper.head
        self.net.model[-1].dynamic = True
        self.head.dynamic = True
        self.eval()

    # image为归一化RGB张量，两组输出均在筛选和坐标还原之前返回
    def forward(self, image):
        primary = self.net(image)[0]
        return primary, self.helper.prediction


# 在单独的导出环境中安装完整版OpenVINO，离线运行无需执行此脚本
def main():
    FOLDER.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(4)
    with torch.inference_mode():
        model = ExportModel()
        example = torch.zeros(1, 3, 384, 640)
        model(example)
        graph = ov.convert_model(model, example_input=example, input=[1, 3, -1, -1])
        ov.save_model(graph, GRAPH, compress_to_fp16=False)
    metadata = {"sha256": fingerprints(SOURCES), "openvino": ov.__version__, "precision": "FP32",
                "classes": [list(model.net.names.values()), list(model.helper.names.values())]}
    MANIFEST.write_text(json.dumps(metadata, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print("CPU模型已导出，未量化原检测权重")


if __name__ == "__main__":
    main()
