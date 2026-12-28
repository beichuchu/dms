# 脚本目录说明

全部脚本，按用途分组。脚本里的 `BASE` 按脚本位置自动推导，换机器无需改路径；权重读 `weights/` 目录。

## 数据
| 脚本 | 作用 |
|---|---|
| `merge_dataset.py` | 两套原始数据 → 5 类 YOLO 数据（原始 9 类集已删，留档不可直接运行） |
| `_scan_datasets.py` / `_scan_merge.py` | 合并前扫描/统计（辅助） |
| `prepare_incremental.py` | 按完整任务划分训练集与留出集，无参数仅列出任务，默认只重复训练图片3次 |
| `capture_webcam.py` | 采集摄像头帧（备用） |

## 训练
| 脚本 | 作用 |
|---|---|
| `train_baseline.py` | 基线YOLOv8s，默认10轮smoke，120轮需显式传入参数 |
| `train_incremental.py` | 在基线上做域内增量微调，12 轮 |
| `train_wiou.py` + `dms_wiou.py` | WIoU v3 消融实验（结论：不采用） |
| `train_phone_ft.py` | 已废弃的 copy-paste 微调（留档） |
| `build_phone_aug.py` / `build_phone_aug2.py` | 已废弃的合成数据生成（留档） |

## 评估与阈值
| 脚本 | 作用 |
|---|---|
| `dms_eval.py` | 模型整体与各类AP、可读空标签图片的误检率，--fast最多100张 |
| `eval_incremental.py` | 增量模型在 val + 域内留出的评估 |
| `calibrate_thresholds.py` | 单独输出当前阈值的实测结果和候选曲线，保留原阈值文件 |
| `dms_predict.py` | 单图/视频推理可视化 |
| `dms_api.py` | Python 调用接口（DMSDetector，推荐接入方式） |

## 演示与标注
| 脚本 | 作用 |
|---|---|
| `web_demo.py` | 实时演示后端，端口 8000 |
| `label_server.py` | 标注后端，端口 8010 |

## Fusion实时监控与报告助手

下列训练和导出程序用于复核实验。运行便携版只需解压后双击启动，无需运行这些脚本。

| 脚本 | 用途 |
|---|---|
| `behavior_head.py`、`cpu_detector.py` | 共享五类检测网络的特征并执行两类补充检测，支持全精度CPU推理 |
| `gpu_devices.py`、`gpu_detector.py`、`export_gpu.py` | 枚举显卡，使用DirectML完成FP32推理。仅在权重更新时需要用含ONNX和OpenVINO的导出环境重新生成GPU模型 |
| `prepare_behavior_samples.py`、`augment_head.py` | 核对样本索引并仅扩充训练划分 |
| `train_behavior_head.py`、`average_behavior_heads.py`、`export_cpu.py` | 冻结共享层、训练补充头、按参数平均并导出CPU模型 |
| `evaluate_behavior_head.py`、`score_behavior_head.mjs` | 同帧比较主模型与补充检测结果，按前台规则统计。见[专项说明](../训练/专项/README.md) |
| `prepare_report_qa.py`、`train_report_qwen.py`、`evaluate_report_qwen.py` | 生成标有模拟数据的问答，执行LoRA微调和离线复测。见[助手说明](../训练/助手/README.md) |

## 诊断（一次性实验）
`diagnose_roi.py`和`diagnose_scale.py`用于ROI与尺度诊断。准备、标定与验证命令见[行为模块说明](../YOLO-README.md)。
