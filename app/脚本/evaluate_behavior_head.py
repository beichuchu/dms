# 用相同JPEG输入对比五类原检测和Fusion补充检测，输出逐图结果供前台归属逻辑复核
import argparse
import hashlib
import json
from pathlib import Path

import cv2
import numpy as np

from web_demo import detect

ROOT = Path(__file__).resolve().parents[1]
POSITIONS = ROOT / "训练" / "专项" / "中央位置.jsonl"


# folder为按样本索引重建的数据集，row提供分组、编号和原图校验值
def jpeg_input(folder, row):
    path = folder / "images" / row["split"] / (row["id"] + Path(row["file"]).suffix)
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != row["sha256"]:
        raise ValueError("输入与原图不一致 " + row["id"])
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    h, w = img.shape[:2]
    # 统一按前台的640像素宽度上限和82的JPEG质量编码，保证两次计算使用同一份字节
    if w > 640:
        img = cv2.resize(img, (640, round(640 * h / w)), interpolation=cv2.INTER_AREA)
    return cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 82])[1].tobytes()


# data为重建目录，split指定验证或测试部分。中央位置固定，消除浏览器或跟踪顺序变动
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--split", choices=["val", "test"], default="test")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    positions = {}
    for line in POSITIONS.read_text(encoding="utf-8").splitlines():
        item = json.loads(line)
        positions[item["id"]] = item["metrics"]
    args.output.parent.mkdir(exist_ok=True, parents=True)
    count = 0
    with args.output.open("x", encoding="utf-8") as out:
        for line in (args.data / "samples.jsonl").read_text(encoding="utf-8").splitlines():
            row = json.loads(line)
            if row["split"] != args.split:
                continue
            metrics = positions[row["id"]]
            jpeg = jpeg_input(args.data, row)
            original = detect(jpeg, device="cpu")
            enhanced = detect(jpeg, device="cpu", supplement=True, locate=metrics["locate"])
            if not enhanced["supplement"]:
                raise ValueError("补充头没有启用，请检查模型文件")
            record = {
                "id": row["id"], "split": args.split, "w": enhanced["w"], "h": enhanced["h"],
                "truth": row["boxes"], "tip": row.get("tip", False), "bottom": row.get("bottom", False),
                "metrics": metrics, "original": original["boxes"], "boxes": enhanced["boxes"],
                "candidates": enhanced["candidates"], "locations": enhanced.get("locations", []),
                "backend": enhanced["backend"]
            }
            out.write(json.dumps(record, ensure_ascii=False) + "\n")
            count += 1
            if count % 50 == 0:
                print("已完成", count, "张", flush=True)
    print("本轮复核总数", count, "结果文件", args.output)


if __name__ == "__main__":
    main()
