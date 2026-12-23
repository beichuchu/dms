# 脚本目录说明

全部脚本，按用途分组。脚本里的 `BASE` 是绝对路径 `D:\重大\机器学习`，换机器时改一处即可。

## 数据
| 脚本 | 作用 |
|---|---|
| `merge_dataset.py` | 两套原始数据 → 5 类 YOLO 数据（原始 9 类集已删，留档不可直接运行） |
| `_scan_datasets.py` / `_scan_merge.py` | 合并前扫描/统计（辅助） |
| `audit_phone.py` | phone 类来源与几何统计 |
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

## 演示与标注
| 脚本 | 作用 |
|---|---|
| `web_demo.py` | 实时演示后端，端口 8000 |
| `label_server.py` | 标注后端，端口 8010 |

## 出图与文档
| 脚本 | 作用 |
|---|---|
| `make_results.py` | 训练曲线 + 每类 AP |
| `make_curves6.py` | 六联收敛曲线 |
| `make_montage.py` | 预测样例拼图 |
| `make_yolo_arch.py` | YOLOv8s 结构图（含改进落点） |
| `make_report_docx.py` | 实验报告 docx |
| `build_deck.py` | 汇报 pptx |

## 诊断（一次性实验）
`diagnose_roi.py`、`diagnose_scale.py` —— ROI 与尺度诊断。
