# 冻结原YOLO的特征提取层，只微调烟支和饮水容器的补充检测头
import argparse
import hashlib
from pathlib import Path

import torch
from ultralytics import YOLO
from ultralytics.models.yolo.detect import DetectionTrainer

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "weights" / "inc_yolov8s.pt"
CLASSES = ["smoking", "drinking"]


class BehaviorTrainer(DetectionTrainer):
    """复用原模型前两类的分类参数，保持烟支和饮水容器的类别编号"""

    # cfg和weights由Ultralytics训练器传入，verbose仅控制配置输出
    def get_model(self, cfg=None, weights=None, verbose=True):
        model = super().get_model(cfg, weights, verbose)
        if weights is not None and weights.model[-1].nc == 5:
            source = weights.model[-1].cv3
            # 类别数从五个变为两个时，手动继承原分类卷积的对应输出通道
            with torch.no_grad():
                for old, new in zip(source, model.model[-1].cv3):
                    new[-1].weight.copy_(old[-1].weight[:2])
                    new[-1].bias.copy_(old[-1].bias[:2])
        return model


# base为只读原权重，best为本次验证选中的权重，目标文件只保留检测头和来源校验值
def export_head(base, best, target):
    source = YOLO(str(base)).model
    trained = YOLO(str(best)).model
    assert list(trained.names.values()) == CLASSES
    assert [source.names[j] for j in (0, 1)] == CLASSES
    # 训练期间固定前22层和对应的归一化统计，部署时只执行一次这部分计算
    assert len(source.model) == len(trained.model) == 23
    max_diff = 0.0
    original = source.model[:-1].state_dict()
    for key, value in trained.model[:-1].state_dict().items():
        if value.is_floating_point():
            max_diff = max(max_diff, (original[key] - value).abs().max().item())
    print("共享层最大权重差", max_diff)
    if max_diff != 0:
        raise ValueError("共享层已变化，不能将此检测头加载到原权重上")
    with base.open("rb") as f:
        checksum = hashlib.sha256(f.read()).hexdigest()
    head = trained.model[-1].cpu().half().state_dict()
    torch.save({"names": CLASSES, "base_sha256": checksum, "head": head}, target)
    print("已导出检测头", target.name)


# data指向二类YOLO数据清单，output指定新的实验目录，设备和批量按训练机资源调整
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--base", type=Path, default=BASE)
    parser.add_argument("--device", default="0")
    parser.add_argument("--batch", type=int, default=6)
    parser.add_argument("--epochs", type=int, default=14)
    parser.add_argument("--seed", type=int, default=1224)
    parser.add_argument("--lr", type=float, default=0.0007)
    args = parser.parse_args()
    out = args.output.resolve()
    if out.exists():
        raise FileExistsError("请为新实验指定尚不存在的输出目录")
    if args.device != "cpu":
        torch.cuda.set_per_process_memory_fraction(0.45)
    torch.set_num_threads(3)
    detector = YOLO(str(args.base))
    assert [detector.names[j] for j in (0, 1)] == CLASSES
    # 保持原检测分辨率，允许合理的水平镜像、缩放和曝光变化
    detector.train(
        trainer=BehaviorTrainer, data=str(args.data.resolve()), device=args.device, batch=args.batch, epochs=args.epochs,
        freeze=22, imgsz=640, optimizer="AdamW", lr0=args.lr, lrf=0.10, warmup_epochs=1.0, cos_lr=True,
        workers=0, amp=False, cache=False, plots=False, verbose=False, seed=args.seed, deterministic=True,
        mosaic=0.20, close_mosaic=min(3, args.epochs - 1), scale=0.30, translate=0.08, degrees=4,
        fliplr=0.5, flipud=0, hsv_h=0.01, hsv_s=0.30, hsv_v=0.3, project=str(out.parent), name=out.name
    )
    export_head(args.base, out / "weights" / "best.pt", out / "behavior_head.pt")


if __name__ == "__main__":
    main()
