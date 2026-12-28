# 仅在明确运行脚本时从基线权重启动增量训练，允许选择独立准备的数据配置
import argparse
import os
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]
DATA = BASE / "数据集" / "增量数据" / "dataset.yaml"


# 使用原有训练参数，指定--data可直接读取准备脚本在新目录生成的配置
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, default=DATA, help="增量合并训练配置")
    args = parser.parse_args()
    if not args.data.is_file():
        parser.error(f"没有找到训练配置：{args.data}")
    os.environ.setdefault("YOLO_CONFIG_DIR", str(BASE / "Ultralytics"))
    from ultralytics import YOLO

    model = YOLO(str(BASE / "weights" / "baseline_yolov8s.pt"))
    model.train(
        data=str(args.data), epochs=12, imgsz=640, batch=8, lr0=0.001, lrf=0.1,
        freeze=10, mosaic=0.5, patience=20, workers=0,
        project=str(BASE / "训练" / "runs"), name="v8s_inc", exist_ok=False, device=0
    )


if __name__ == "__main__":
    main()
