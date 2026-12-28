# 分别评估原五类验证集和增量留出集，按真实类别编号读取指标
import argparse
from pathlib import Path

from dms_eval import BASE, DATA, YOLO, class_metrics

DEFAULT_W = Path(BASE) / "weights" / "inc_yolov8s.pt"
HOLDOUT = Path(BASE) / "数据集" / "增量数据" / "dataset_val.yaml"


# model为已加载的模型，config为评估配置，name表示本次评估的数据来源
def evaluate(model, config, name):
    if not config.is_file():
        print(f"跳过{name}，找不到配置文件{config}")
        return False
    result = model.val(data=str(config), imgsz=640, workers=0, verbose=False,
                       project=str(Path(BASE) / "训练" / "runs"), name="eval_inc", exist_ok=False)
    scores = class_metrics(result.box, model.names)
    if len(result.box.ap_class_index):
        print(f"{name} mAP50={result.box.map50:.4f} mAP50-95={result.box.map:.4f}")
    else:
        print(f"{name}没有可用的正样本，无法统计AP")
    for key, pair in scores.items():
        print(key, f"AP50={pair[0]:.4f} AP50-95={pair[1]:.4f}" if pair else "无有效样本")
    return True


# 保留原来的位置参数，同时允许指定新生成的独立留出配置
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("weights", nargs="?", type=Path, default=DEFAULT_W)
    parser.add_argument("--holdout", type=Path, default=HOLDOUT)
    args = parser.parse_args()
    if not args.weights.is_file():
        parser.error("找不到指定权重")
    if not Path(DATA).is_file() and not args.holdout.is_file():
        parser.error("未找到原验证集或独立留出配置")
    model = YOLO(str(args.weights))
    evaluate(model, Path(DATA), "原始验证集")
    evaluate(model, args.holdout, "独立留出集")


if __name__ == "__main__":
    main()
