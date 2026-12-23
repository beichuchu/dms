# -*- coding: utf-8 -*-
"""汇总训练结果：曲线图、每类 AP 图、可视化拼图、md 摘要。"""
import os
import json
import glob

os.environ.setdefault("YOLO_CONFIG_DIR", r"D:\重大\机器学习\Ultralytics")

import numpy as np
import pandas as pd
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager

for f in ("Microsoft YaHei", "SimHei", "DengXian"):
    try:
        font_manager.findfont(f, fallback_to_default=False)
        plt.rcParams["font.sans-serif"] = [f]
        break
    except Exception:
        continue
plt.rcParams["axes.unicode_minus"] = False

BASE = r"D:\重大\机器学习"
RUN = os.path.join(BASE, "训练", "runs", "v8s_120")
OUT = os.path.join(BASE, "训练", "results")
os.makedirs(OUT, exist_ok=True)

# ---------------- 曲线 ----------------
df = pd.read_csv(os.path.join(RUN, "results.csv"))
df.columns = [c.strip() for c in df.columns]
ep = df["epoch"].values
best_i = int(np.argmax(df["metrics/mAP50-95(B)"].values))
best_ep = int(ep[best_i])

fig, axes = plt.subplots(2, 2, figsize=(11, 7.2))
ax = axes[0, 0]
ax.plot(ep, df["metrics/mAP50(B)"], lw=1.6, label="mAP@0.5")
ax.plot(ep, df["metrics/mAP50-95(B)"], lw=1.6, label="mAP@0.5:0.95")
ax.axvline(best_ep, ls="--", lw=1, color="#888")
ax.annotate(f"best ep{best_ep}\n{df['metrics/mAP50(B)'][best_i]:.3f}",
            xy=(best_ep, df["metrics/mAP50(B)"][best_i]),
            xytext=(best_ep + 6, 0.45), fontsize=8,
            arrowprops=dict(arrowstyle="->", lw=0.8, color="#888"))
ax.set_title("(a) 验证集 mAP", fontsize=10)
ax.set_xlabel("epoch"); ax.legend(fontsize=8); ax.grid(alpha=.3)

ax = axes[0, 1]
ax.plot(ep, df["metrics/precision(B)"], lw=1.5, label="Precision")
ax.plot(ep, df["metrics/recall(B)"], lw=1.5, label="Recall")
ax.set_title("(b) 精度与召回", fontsize=10)
ax.set_xlabel("epoch"); ax.legend(fontsize=8); ax.grid(alpha=.3)

ax = axes[1, 0]
for c, lab in [("train/box_loss", "box"), ("train/cls_loss", "cls"), ("train/dfl_loss", "dfl")]:
    ax.plot(ep, df[c], lw=1.4, label="train " + lab)
for c, lab in [("val/box_loss", "box"), ("val/cls_loss", "cls"), ("val/dfl_loss", "dfl")]:
    ax.plot(ep, df[c], lw=1.1, ls="--", label="val " + lab)
ax.set_title("(c) 训练/验证损失", fontsize=10)
ax.set_xlabel("epoch"); ax.legend(fontsize=7, ncol=2); ax.grid(alpha=.3)

ax = axes[1, 1]
ax.plot(ep, df["lr/pg0"], lw=1.5)
ax.set_title("(d) 学习率（余弦退火）", fontsize=10)
ax.set_xlabel("epoch"); ax.grid(alpha=.3)

fig.tight_layout()
fig.savefig(os.path.join(OUT, "training_curves.png"), dpi=170, facecolor="white")
plt.close(fig)
print("saved training_curves.png")

# ---------------- 每类 AP ----------------
val = {"smoking": (0.725, 0.446), "drinking": (0.918, 0.695), "phone": (0.909, 0.606),
       "hands_off": (0.984, 0.765), "seatbelt": (0.824, 0.561)}
tst = {"smoking": (0.735, 0.437), "drinking": (0.811, 0.511), "phone": (1.000, 0.736),
       "hands_off": (0.954, 0.761), "seatbelt": (0.630, 0.334)}
names_cn = {"smoking": "吸烟", "drinking": "喝水", "phone": "玩手机",
            "hands_off": "双手离盘", "seatbelt": "安全带（已系）"}
order = list(val.keys())
y = np.arange(len(order))
h = 0.38

fig, axes = plt.subplots(1, 2, figsize=(11, 4.2))
for ax, key, title in [(axes[0], 0, "AP@0.5"), (axes[1], 1, "AP@0.5:0.95")]:
    v = [val[k][key] for k in order]
    t = [tst[k][key] for k in order]
    b1 = ax.barh(y - h / 2, v, h, label="val (1050 张)", color="#4C78A8")
    b2 = ax.barh(y + h / 2, t, h, label="test (493 张)", color="#F58518")
    ax.set_yticks(y)
    ax.set_yticklabels([names_cn[k] for k in order])
    ax.invert_yaxis()
    ax.set_xlim(0, 1.05)
    ax.set_title(title, fontsize=10)
    ax.grid(axis="x", alpha=.3)
    for bars in (b1, b2):
        for r in bars:
            ax.text(r.get_width() + .01, r.get_y() + r.get_height() / 2,
                    f"{r.get_width():.2f}", va="center", fontsize=7)

fig.suptitle("每类精度（best.pt，epoch 89）", fontsize=11)
handles, labels = axes[0].get_legend_handles_labels()
fig.legend(handles, labels, loc="lower center", ncol=2, fontsize=8, frameon=False, bbox_to_anchor=(0.5, -0.03))
fig.tight_layout(rect=(0, 0.06, 1, 1))
fig.savefig(os.path.join(OUT, "per_class_ap.png"), dpi=170, facecolor="white", bbox_inches="tight")
plt.close(fig)
print("saved per_class_ap.png")



