# 训练目录

- `results/`：每类置信度阈值（进 git）
- `runs/`：各次训练的权重、日志、曲线（体积大，**不进 git**）
- 最终权重已复制到仓库根目录 `weights/`（baseline / inc / wiou，进 git）：

| run | 说明 |
|---|---|
| `v8s_120` | 基线 YOLOv8s，120 轮，val mAP50 0.872 |
| `v8s_inc` | 域内增量微调，12 轮，val 0.860，域内留出召回 0.989 |
| `wiou_v3` | WIoU v3 消融，val 0.857（不采用） |
| `eval_val` / `eval_test` | 基线评估输出 |
