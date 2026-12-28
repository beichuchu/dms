# 对使用同一原模型的两个专项检测头做等权参数平均，部署时不增加推理次数
import argparse
from pathlib import Path

import torch


# first和second分别指向原图实验与增强实验导出的补充头，output为独立的新文件
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--first", type=Path, required=True)
    parser.add_argument("--second", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    first = torch.load(args.first, map_location="cpu", weights_only=True)
    second = torch.load(args.second, map_location="cpu", weights_only=True)
    if first["base_sha256"] != second["base_sha256"] or first["names"] != second["names"]:
        raise ValueError("两个检测头的原权重或类别不一致")
    # 浮点参数转换成单精度再平均，整数计数器沿用原图实验的记录
    for key, item in first["head"].items():
        if item.is_floating_point():
            mean = (item.float() + second["head"][key].float()) / 2
            first["head"][key] = mean.to(item.dtype)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    if args.output.exists():
        raise FileExistsError("请另选新的输出文件")
    torch.save(first, args.output)
    print("已保存平均检测头", args.output)


if __name__ == "__main__":
    main()
