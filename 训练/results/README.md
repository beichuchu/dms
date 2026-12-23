# 训练结果

| 文件 | 内容 |
|---|---|
| `summary.md` | 基线结果摘要 |
| `thresholds.json` | 每类置信度阈值（smoking 0.55 / drinking 0.75 / phone 0.55 / hands_off 0.80 / seatbelt 0.40） |
| `training_curves.png` | 四联训练曲线 |
| `curves6.png` | 六联收敛曲线 |
| `per_class_ap.png` | 每类 AP（val/test） |
| `wiou_compare.png` | WIoU 与基线对照 |
| `demo_grid.png` | 预测样例拼图 |

模型权重在 `训练\runs\<run>\weights\best.pt`，不进 git。
