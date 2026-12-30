# weights 目录（最终权重，已入库）

YOLOv8s 五类分心行为检测权重。类别顺序固定为：
`0 smoking`、`1 drinking`、`2 phone`、`3 hands_off`、`4 seatbelt`。
编号必须与 `数据集/5类合并/data.yaml` 的 `names` 保持一致。

| 文件 | 来源 | val mAP@0.5 / @0.5:0.95 | 说明 |
|---|---|---|---|
| `baseline_yolov8s.pt` | `训练/runs/v8s_120` | 0.872 / 0.615 | 通用基线（CIoU，120 轮） |
| `inc_yolov8s.pt` | `训练/runs/v8s_inc` | 0.860 / 0.598 | 域内增量微调；域内留出 10 帧 P 1.00 / R 0.989 |
| `call_yolov8s.pt` | `训练/runs/v8s_call` | 0.856 / 0.600 | 打电话专项（新采集 141 帧）：域内框召回 0.986（留出 8/8）；**摄像头演示默认** |
| `wiou_yolov8s.pt` | `训练/runs/wiou_v3` | 0.857 / 0.608 | WIoU v3 消融对照，不推荐 |

- `baseline` / `inc` / `call` / `wiou` 四个 key 在 `脚本/web_demo.py` 的 `WEIGHTS` 中对应本目录文件。
- 权重来自 `训练/runs/<run>/weights/best.pt`，原始训练产物仍不进 git。
- 每类置信度阈值见 `训练/results/thresholds.json`（smoking 0.55 / drinking 0.80 / phone 0.28 / hands_off 0.80 / seatbelt 0.40）。
