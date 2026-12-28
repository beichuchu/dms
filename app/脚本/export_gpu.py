# 复用已训练的主模型与烟饮检测头，导出支持不同画面比例的FP32图供Windows显卡推理
import json

import onnx
import torch

from cpu_detector import ROOT, SOURCES, fingerprints, runtime

# 与原CPU导出脚本共用同一套检测头融合和输出逻辑
runtime()
from export_cpu import ExportModel


# 导出时不改变原权重、输入比例或候选阈值，便携版不需要安装导出工具
def main():
    folder = ROOT / "gpu"
    folder.mkdir(parents=True, exist_ok=True)
    graph = folder / "dms.onnx"
    axes = {"image": {2: "height", 3: "width"}, "primary": {2: "positions"}, "extra": {2: "positions"}}
    torch.set_num_threads(4)
    with torch.inference_mode():
        model = ExportModel()
        sample = torch.zeros(1, 3, 384, 640)
        model(sample)
        # 这里的检测网格依赖实际特征图尺寸，固定批次为一张，保留可变的宽和高
        torch.onnx.export(
            model, sample, str(graph), input_names=["image"], output_names=["primary", "extra"],
            opset_version=17, dynamic_axes=axes, dynamo=False, external_data=False
        )
    onnx.checker.check_model(str(graph))
    files = [*SOURCES[:2], graph]
    metadata = {
        "sha256": fingerprints(files), "precision": "FP32", "opset": 17,
        "classes": [list(model.net.names.values()), list(model.helper.names.values())]
    }
    (folder / "sources.json").write_text(json.dumps(metadata, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print("显卡推理模型已导出，保留原始精度", graph.name)


if __name__ == "__main__":
    main()
