# -*- coding: utf-8 -*-
"""把新标注的 webcam 帧并进训练集（70 训练×3 重复 + 10 张留作域内验证）"""
import os, shutil, random
BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_IMG = os.path.join(BASE, "数据集", "webcam", "neg")
SRC_LBL = os.path.join(BASE, "数据集", "webcam", "labels")
DST = os.path.join(BASE, "数据集", "增量数据")
for sub in ("images/train", "images/val", "labels/train", "labels/val"):
    d = os.path.join(DST, sub.replace("/", os.sep))
    if os.path.isdir(d): shutil.rmtree(d)
    os.makedirs(d, exist_ok=True)

files = sorted(f for f in os.listdir(SRC_IMG) if f.lower().endswith(".jpg"))
random.seed(42)
neg = [f for f in files if os.path.getsize(os.path.join(SRC_LBL, os.path.splitext(f)[0] + ".txt")) == 0]
pos = [f for f in files if f not in neg]
print("正样本(有框) %d，负样本(空) %d" % (len(pos), len(neg)))
hold = random.sample(pos, 8) + random.sample(neg, 2)   # 留出 10 张：8 有手机 2 空
tr = [f for f in files if f not in hold]

def put(f, sub, rename=None):
    name = rename or f
    stem = os.path.splitext(f)[0]
    dst_stem = os.path.splitext(name)[0]
    shutil.copy2(os.path.join(SRC_IMG, f), os.path.join(DST, "images", sub, name))
    lp = os.path.join(SRC_LBL, stem + ".txt")
    if os.path.exists(lp):
        shutil.copy2(lp, os.path.join(DST, "labels", sub, dst_stem + ".txt"))
    else:
        open(os.path.join(DST, "labels", sub, dst_stem + ".txt"), "w").close()

for f in tr:
    for rep in range(3):
        put(f, "train", f if rep == 0 else os.path.splitext(f)[0] + "_rep%d.jpg" % rep)
for f in hold:
    put(f, "val")
print("训练 %d 张（70×3），域内验证 %d 张" % (len(tr) * 3, len(hold)))

yaml = f"""path: {BASE.replace(chr(92), "/")}
train:
  - 数据集/5类合并/images/train
  - 数据集/增量数据/images/train
val: 数据集/5类合并/images/val
test: 数据集/5类合并/images/test
nc: 5
names: ['smoking', 'drinking', 'phone', 'hands_off', 'seatbelt']
"""
open(os.path.join(DST, "dataset.yaml"), "w", encoding="utf-8").write(yaml)
print("yaml:", os.path.join(DST, "dataset.yaml"))
