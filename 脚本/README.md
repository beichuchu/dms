# 脚本目录说明

全部脚本，按用途分组。脚本里的 `BASE` 按脚本位置自动推导，换机器无需改路径；权重读 `weights/` 目录。

## 数据
| 脚本 | 作用 |
|---|---|
| `merge_dataset.py` | 两套原始数据 → 5 类 YOLO 数据（原始 9 类集已删，留档不可直接运行） |
| `_scan_datasets.py` / `_scan_merge.py` | 合并前扫描/统计（辅助） |
| `prepare_incremental.py` | 生成增量数据（70 张训练×3 + 10 张留出） |
| `capture_webcam.py` | 采集摄像头帧（备用） |

## 训练
| 脚本 | 作用 |
|---|---|
| `train_baseline.py` | 基线 YOLOv8s，120 轮 |
| `train_incremental.py` | 在基线上做域内增量微调，12 轮 |
| `train_wiou.py` + `dms_wiou.py` | WIoU v3 消融实验（结论：不采用） |
| `train_phone_ft.py` | 已废弃的 copy-paste 微调（留档） |
| `build_phone_aug.py` / `build_phone_aug2.py` | 已废弃的合成数据生成（留档） |

## 评估与阈值
| 脚本 | 作用 |
|---|---|
| `dms_eval.py` | 整体/每类 AP、空图误报、退化框统计 |
| `eval_incremental.py` | 增量模型在 val + 域内留出的评估 |
| `calibrate_thresholds.py` | 每类置信度阈值标定 → `训练/results/thresholds.json` |
| `dms_predict.py` | 单图/视频推理可视化 |
| `dms_api.py` | Python 调用接口（DMSDetector，推荐接入方式） |

## 演示与标注
| 脚本 | 作用 |
|---|---|
| `web_demo.py` | 实时演示后端，端口 8000 |
| `label_server.py` | 标注后端，端口 8010 |

## 诊断（一次性实验）
`diagnose_roi.py`、`diagnose_scale.py` —— ROI 与尺度诊断。
