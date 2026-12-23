# -*- coding: utf-8 -*-
"""按 Ultralytics 的 6 联图风格重画收敛曲线（actual + smooth）。"""
import csv
import os

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

CSV = r"D:\重大\机器学习\训练\runs\v8s_120\results.csv"
OUT = r"D:\重大\机器学习\训练\results\curves6.png"

plt.rcParams["font.sans-serif"] = ["Microsoft YaHei"]
plt.rcParams["axes.unicode_minus"] = False

rows = list(csv.DictReader(open(CSV, encoding="utf-8")))
cols = {k.strip(): k for k in rows[0].keys()}


def get(name):
    key = cols[name]
    return np.array([float(r[key]) for r in rows])


epochs = get("epoch") - 1  # 与 ultralytics 日志一致，按 0 起算
panels = [
    ("metrics/mAP50(B)", "metrics/mAP50(B)"),
    ("metrics/recall(B)", "metrics/recall(B)"),
    ("val/box_loss", "val/box_loss"),
    ("metrics/mAP50-95(B)", "metrics/mAP50-95(B)"),
    ("metrics/precision(B)", "metrics/precision(B)"),
    ("val/dfl_loss", "val/dfl_loss"),
]


def smooth(y, f=0.10):
    n = len(y)
    nf = int(round(n * f * 2)) // 2 * 2 + 1
    if nf < 3:
        nf = 3
    p = np.ones(nf)
    yp = np.convolve(y, p / p.sum(), mode="same")
    # 两端用原值修正，避免卷积边界塌陷
    k = nf // 2
    yp[:k] = y[:k]
    yp[-k:] = y[-k:]
    return yp


fig, axes = plt.subplots(2, 3, figsize=(9.6, 4.7), dpi=200)
axes = axes.ravel()
for ax, (key, title) in zip(axes, panels):
    y = get(key)
    ax.plot(epochs, y, color="#1f77b4", lw=0.9, alpha=0.45, label="actual")
    ax.plot(epochs, smooth(y), color="#1f77b4", lw=1.8, label="smooth")
    ax.set_title(title, fontsize=14)
    ax.grid(True, ls="--", lw=0.4, color="#cccccc", alpha=0.8)
    ax.tick_params(labelsize=11)
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    if key.startswith("metrics/"):
        ax.set_ylim(bottom=max(0.0, y.min() - 0.05))
    if key == "metrics/mAP50(B)":
        best = 89
        ax.axvline(epochs[best], color="#d62728", ls=":", lw=1.0)
        ax.annotate(f"best.pt @ep{int(epochs[best])}",
                    xy=(epochs[best], y[best]),
                    xytext=(epochs[best] - 62, y[best] - 0.20),
                    fontsize=12, color="#d62728",
                    arrowprops=dict(arrowstyle="->", color="#d62728", lw=0.8))
    ax.legend(fontsize=10.5, loc="upper right" if key.startswith("val/") else "lower right",
              frameon=False)

fig.tight_layout(pad=0.8)
fig.savefig(OUT, facecolor="white")
print("saved", OUT, fig.get_size_inches())




