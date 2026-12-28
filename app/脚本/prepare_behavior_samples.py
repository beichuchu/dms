# 按随附索引重建烟支与饮水容器训练集，保留原视频和相机视角分组
import argparse
import hashlib
import json
import shutil
import zipfile
from contextlib import ExitStack
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
INDEX = ROOT / "训练" / "专项" / "样本索引.jsonl"


# source可以是公开数据的原始压缩包、解压目录或按原文件名保存的图片目录
def read_image(source, relative):
    if isinstance(source, zipfile.ZipFile):
        return source.read(relative)
    image = source / relative
    if not image.is_file():
        image = source / Path(relative).name
    return image.read_bytes()


# 将归一化的框保存为YOLO格式，空标注保留为负样本
def save_sample(row, content, output):
    part, name = row["split"], row["id"]
    if hashlib.sha256(content).hexdigest() != row["sha256"]:
        raise ValueError("图片与样本索引不一致 " + name)
    image = output / "images" / part / (name + Path(row["file"]).suffix)
    label = output / "labels" / part / (name + ".txt")
    image.parent.mkdir(parents=True, exist_ok=True)
    label.parent.mkdir(parents=True, exist_ok=True)
    image.write_bytes(content)
    lines = []
    for cls, x, y, w, h in row["boxes"]:
        lines.append(f"{cls} {x:.7f} {y:.7f} {w:.7f} {h:.7f}")
    label.write_text("\n".join(lines), encoding="utf-8")


# real为实拍驾驶数据，sim为模拟驾驶图片，photos与stanford分别用于两个跨场景图库
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--real", type=Path, required=True, help="Habbas11压缩包或解压后的数据根目录")
    parser.add_argument("--sim", type=Path, required=True, help="AnywayLabs图片目录")
    parser.add_argument("--photos", type=Path, help="按图像编号保存的Open Images照片目录")
    parser.add_argument("--stanford", type=Path, help="Stanford40_JPEGImages.zip或解压后的JPEGImages目录")
    parser.add_argument("--index", type=Path, default=INDEX, help="带分组和原图摘要的样本索引")
    parser.add_argument("--output", type=Path, required=True, help="新建的数据集目录")
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(exist_ok=False, parents=True)
    count = {"train": 0, "val": 0, "test": 0}
    groups = {}
    with ExitStack() as stack:
        sources = {"Habbas11": args.real, "AnywayLabs": args.sim, "OpenImages": args.photos,
                   "Stanford40": args.stanford}
        for key, file in sources.items():
            if file and file.is_file():
                sources[key] = stack.enter_context(zipfile.ZipFile(file))
        for line in args.index.read_text(encoding="utf-8").splitlines():
            row = json.loads(line)
            name = row["source"]
            # 相同来源的同一组只允许出现在一种划分中，避免相邻帧跨集合
            group = (name, row["group"])
            if groups.setdefault(group, row["split"]) != row["split"]:
                raise ValueError("样本分组跨集合 " + row["group"])
            if sources[name] is None:
                raise ValueError("未指定图像目录 " + name)
            content = read_image(sources[name], row["file"])
            save_sample(row, content, output)
            count[row["split"]] += 1
    shutil.copyfile(args.index, output / "samples.jsonl")
    manifest = "path: " + output.as_posix() + "\ntrain: images/train\nval: images/val\ntest: images/test\n"
    (output / "dataset.yaml").write_text(manifest + "names: [smoking, drinking]\n", encoding="utf-8")
    print("已按索引重建数据集", count, "分组数", len(groups))


if __name__ == "__main__":
    main()
