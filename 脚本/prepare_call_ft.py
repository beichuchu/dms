# -*- coding: utf-8 -*-
"""把新标注的「打电话」录制帧并入训练集。

来源：数据集/webcam/20261230_112547_call（141 帧，73 非空标签，全部 class=2 phone）
划分：索引 92-109 留出（8 正 10 空，域内验证，不进训练）；其余 123 帧参与训练，
      正样本重复 3 倍（195 张），空样本各 1 张（58 张），共 253 张。
输出：数据集/打电话数据/{images,labels}/train + dataset.yaml
"""
import os, shutil

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(BASE, "数据集", "webcam", "20261230_112547_call")
DST = os.path.join(BASE, "数据集", "打电话数据")
HOLD = set(range(92, 110))          # 8 正 + 10 空
REPEAT_POS = 3

for sub in ("images/train", "labels/train"):
    d = os.path.join(DST, sub.replace("/", os.sep))
    if os.path.isdir(d):
        shutil.rmtree(d)
    os.makedirs(d, exist_ok=True)

imgs = sorted(f for f in os.listdir(os.path.join(SRC, "images")) if f.lower().endswith(".jpg"))
held = tr_pos = tr_neg = 0
for f in imgs:
    idx = int(os.path.splitext(f)[0])
    lp = os.path.join(SRC, "labels", os.path.splitext(f)[0] + ".txt")
    has = os.path.exists(lp) and os.path.getsize(lp) > 0
    if idx in HOLD:
        held += 1
        continue
    reps = REPEAT_POS if has else 1
    for rep in range(reps):
        name = f if rep == 0 else "%s_rep%d.jpg" % (os.path.splitext(f)[0], rep)
        stem = os.path.splitext(name)[0]
        shutil.copy2(os.path.join(SRC, "images", f), os.path.join(DST, "images", "train", name))
        if has:
            shutil.copy2(lp, os.path.join(DST, "labels", "train", stem + ".txt"))
        else:
            open(os.path.join(DST, "labels", "train", stem + ".txt"), "w").close()
    if has:
        tr_pos += 1
    else:
        tr_neg += 1

print("留出 %d 帧，训练 %d 帧（正 %d ×%d，空 %d）-> 共 %d 张"
      % (held, tr_pos + tr_neg, tr_pos, REPEAT_POS, tr_neg, tr_pos * REPEAT_POS + tr_neg))

yaml = """path: %s
train:
  - 数据集/5类合并/images/train
  - 数据集/增量数据/images/train
  - 数据集/打电话数据/images/train
val: 数据集/5类合并/images/val
test: 数据集/5类合并/images/test
nc: 5
names: ['smoking', 'drinking', 'phone', 'hands_off', 'seatbelt']
""" % BASE.replace("\\", "/")
open(os.path.join(DST, "dataset.yaml"), "w", encoding="utf-8").write(yaml)
print("yaml:", os.path.join(DST, "dataset.yaml"))
