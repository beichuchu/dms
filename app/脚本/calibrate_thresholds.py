# 使用与Fusion相同的后处理核对运行阈值，并将候选曲线写入独立文件
import argparse
import hashlib
import json
from pathlib import Path

import cv2
import numpy as np

import web_demo as backend
from dms_api import DMSDetector
from label_server import CLASSES, IMAGE_SUFFIXES
from prepare_incremental import validate_label

BASE = Path(backend.BASE)
SPLIT_DIR = BASE / "数据集" / "5类合并"
NAMES = CLASSES
IOU_THR = 0.5
CONF_FLOOR = 0.01


# label_path对应YOLO归一化标注，w和h为输入图片的原始宽高
def load_gt(label_path, w, h):
    path = Path(label_path)
    validate_label(path)
    out = []
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        if not line.strip():
            continue
        c, *coords = line.split()
        cx, cy, bw, bh = map(float, coords)
        out.append([int(c), (cx - bw / 2) * w, (cy - bh / 2) * h,
                    (cx + bw / 2) * w, (cy + bh / 2) * h])
    return out


# a和b为两组像素坐标框，顺序为左上角和右下角
def iou_matrix(a, b):
    if len(a) == 0 or len(b) == 0:
        return np.zeros((len(a), len(b)))
    a, b = np.asarray(a), np.asarray(b)
    x1 = np.maximum(a[:, None, 0], b[None, :, 0])
    y1 = np.maximum(a[:, None, 1], b[None, :, 1])
    x2 = np.minimum(a[:, None, 2], b[None, :, 2])
    y2 = np.minimum(a[:, None, 3], b[None, :, 3])
    inter = np.clip(x2 - x1, 0, None) * np.clip(y2 - y1, 0, None)
    aa = (a[:, 2] - a[:, 0]) * (a[:, 3] - a[:, 1])
    bb = (b[:, 2] - b[:, 0]) * (b[:, 3] - b[:, 1])
    return inter / np.maximum(aa[:, None] + bb[None, :] - inter, 1e-9)


# 候选框已按置信度降序排列，每个真实框最多匹配一次
def count_matches(boxes, gt, c):
    predicted = []
    for b in boxes:
        if b["cls"] == c:
            predicted.append([b["x1"], b["y1"], b["x2"], b["y2"]])
    actual = [row[1:] for row in gt if row[0] == c]
    matched = 0
    if actual and predicted:
        matrix = iou_matrix(predicted, actual)
        for row in matrix:
            j = int(np.argmax(row))
            if row[j] >= IOU_THR:
                matched += 1
                matrix[:, j] = 0
    return np.array([matched, len(predicted) - matched, len(actual) - matched], dtype=int)


# counts依次为真阳性、假阳性和假阴性，没有标注的类别不报告召回率或F1
def metrics(counts):
    tp, fp, fn = map(int, counts)
    p = tp / (tp + fp) if tp + fp else 0.0
    if not tp + fn:
        return [None, None, None]
    r = tp / (tp + fn)
    f1 = 2 * tp / (2 * tp + fp + fn)
    return [round(p, 4), round(r, 4), round(f1, 4)]


# split指数据划分，weights可用模型名或文件路径，dataset包含images与labels，output仅用于新建报告
def run(split="val", weights="inc", dataset=SPLIT_DIR, output=None):
    dataset = Path(dataset)
    images = sorted(p for p in (dataset / "images" / split).glob("*") if p.suffix.lower() in IMAGE_SUFFIXES)
    if not images:
        raise ValueError(f"未找到{split}图片：{dataset}")
    detector = DMSDetector(weights)
    weight = Path(backend.WEIGHTS[detector.key][1])
    target = Path(output) if output else BASE / "训练" / "results" / f"calibration_{weight.stem}_{split}.json"
    if target.exists() or target.resolve() == Path(backend.THRESH_JSON).resolve():
        raise FileExistsError(f"保留原配置和报告，请指定新的--output文件：{target}")
    if set(backend.CLASS_THR) != set(NAMES):
        raise ValueError("运行阈值不完整，请核对thresholds.json")
    model = backend.get_model(detector.key)
    if [model.names[i] for i in range(len(model.names))] != NAMES:
        raise ValueError("权重中的类别顺序与五类标注不一致")

    # 对各类别逐一更改阈值，其他类别保持运行配置，避免遗漏跨类去重对结果的影响
    grid = sorted(set([k / 100 for k in range(5, 100, 5)] + list(backend.CLASS_THR.values())))
    counts = np.zeros((len(NAMES), len(grid), 3), dtype=int)
    runtime = np.zeros((len(NAMES), 3), dtype=int)
    digest = hashlib.sha256()
    for i, path in enumerate(images, 1):
        raw = path.read_bytes()
        image = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR) if raw else None
        if image is None:
            raise ValueError(f"图片无法解码：{path}")
        h, w = image.shape[:2]
        label = dataset / "labels" / split / (path.stem + ".txt")
        gt = load_gt(label, w, h)
        digest.update(path.name.encode())
        digest.update(hashlib.sha256(raw).digest())
        digest.update(hashlib.sha256(label.read_bytes()).digest())
        # 运行点独立走一次原检测入口，扫描点使用较低候选阈值，并共同复用后处理
        deployed = detector.detect(image)
        result = model.predict(image, imgsz=640, conf=CONF_FLOOR, iou=detector.iou,
                               verbose=False, device=backend.DEVICE, half=backend.HALF)[0].cpu()
        for c, name in enumerate(NAMES):
            runtime[c] += count_matches(deployed, gt, c)
            for j, threshold in enumerate(grid):
                thresholds = {**backend.CLASS_THR, name: threshold}
                boxes, _ = backend.filter_boxes(result, w, h, detector.conf, thresholds)
                counts[c, j] += count_matches(boxes, gt, c)
        if i % 100 == 0:
            print(f"已核对{i}/{len(images)}张图片")

    report = {
        "split": split, "images": len(images), "input_sha256": digest.hexdigest(),
        "weights": weight.name, "weights_sha256": hashlib.sha256(weight.read_bytes()).hexdigest(),
        "iou": IOU_THR, "nms_iou": detector.iou, "candidate_floor": CONF_FLOOR,
        "postprocess": {"max_area": backend.MAX_AREA, "max_aspect": backend.MAX_ASPECT,
                        "dedup_iou": backend.DEDUP_IOU, "phone_over_drinking": True,
                        "script_sha256": hashlib.sha256(Path(backend.__file__).read_bytes()).hexdigest()},
        "classes": {}
    }
    for c, name in enumerate(NAMES):
        tp, fp, fn = map(int, runtime[c])
        curve = [[t, *metrics(counts[c, k])] for k, t in enumerate(grid)]
        best = max(curve, key=lambda row: row[3]) if tp + fn else [None] * 4
        report["classes"][name] = {
            "cn": backend.NAMES_CN[name], "n_gt": tp + fn, "runtime_conf": backend.CLASS_THR[name],
            "runtime": {"tp": tp, "fp": fp, "fn": fn, "p_r_f1": metrics(runtime[c])},
            "best_conf": best[0], "best_f1": best[3], "p": best[1], "r": best[2], "curve": curve
        }
        print(backend.NAMES_CN[name], "标注框数", tp + fn, "运行点P、R、F1", metrics(runtime[c]))
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("x", encoding="utf-8") as file:
        json.dump(report, file, ensure_ascii=False, indent=2)
    print("已写入独立标定报告", target)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="核对实际运行点和候选阈值，不覆盖当前配置")
    parser.add_argument("split", nargs="?", choices=["val", "test"], default="val")
    parser.add_argument("--weights", default="inc")
    parser.add_argument("--dataset", type=Path, default=SPLIT_DIR)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    try:
        run(args.split, args.weights, args.dataset, args.output)
    except (OSError, ValueError) as error:
        parser.error(str(error))
