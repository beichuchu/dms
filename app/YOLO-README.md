# 驾驶员分心行为检测（五类目标检测）

基于 YOLOv8s 的 5 类分心行为检测：吸烟 smoking / 喝水 drinking / 玩手机 phone / 双手离盘 hands_off / 安全带 seatbelt。
包含训练、评估、阈值标定、实时摄像头演示（本地网页）与标注工具，以及域内增量微调流程。

## 在Fusion中使用

运行`node start.mjs`即可启动Fusion与本机行为检测，主入口为[驾驶安全中心](http://127.0.0.1:14711/dms-fusion/)。默认使用`inc`。三份模型在`weights/`，各类运行阈值在`训练/results/thresholds.json`。当前主程序只依赖本项目内的文件。

| 用途 | 入口 |
|---|---|
| 实时面部及行为监测 | `dms-fusion/`，由`server.mjs`托管 |
| 独立单帧推理、对照和采集 | [本机行为检测页](http://127.0.0.1:8000/)，由`脚本/web_demo.py`托管 |
| 导入和标注 | 另行执行`python .\脚本\label_server.py`后访问[标注页](http://127.0.0.1:8010/) |
| 参数与返回格式 | [接口文档](接口文档.md) |
| 本机环境和启动说明 | [项目主页](README.md) |

运行Python命令前请激活安装了依赖的解释器。若已使用一键启动，独立推理页与Fusion共用同一Python服务，无需再运行`web_demo.py`。在采集页切换权重不会更改Fusion显式指定的`inc`。

## 历史数据说明

原项目记载五类合并集包含5676张训练图、1050张验证图和493张测试图。当前交付目录不含原训练集、分组清单和完整训练日志。以下来源、划分与历史统计沿用原项目记录，未经本次独立复现。

两套 Roboflow 数据合并为 5 类（原 9 类 / 4 类中被丢弃的类见下表）：

| 数据 | 类别 | 丢弃类 |
|---|---|---|
| Reckless（真实车内） | Cigarette→smoking, Drinking→drinking, HandsNotOnWheel→hands_off, Phone→phone, Seatbelt→seatbelt | Eating、HandsOnWheel、Sleepy、microsleep |
| AnyWayLabs | drinking→drinking, calling/texting→phone | yawning |

- 被丢弃类别的图片**保留为空标签负样本**（val/test 全部保留，train 抽 1,200 张），因此 val/test 中 60%/51% 是空图（含疲劳、吃东西、双手握盘等原图）。
- 已知数据问题：
  - `hands_off` 98% 来自同一段 video1，train/val/test 按帧随机划分 → **同源泄漏**，val AP 0.984 不代表泛化；
  - `seatbelt` 无视频泄漏（train∩val 基础帧仅 1），但 val 主要是一段视频、test 主要是网络图 → test 召回仅 55.6%；
  - `phone` 域差异大，摄像头贴耳姿态需增量微调后才有稳定检出。

## 权重和历史记录

下表按mAP50与mAP50-95的顺序列出两种来源。基线和WIoU记录不完全一致，具体原因未确认。增量模型原说明中还列有10帧域内留出结果，缺少原样本，无法核实该记录。以下数据均不用于说明新摄像头的实际效果。

| 模型 | 原说明 | 权重内的train_metrics | 内置训练参数轮数 |
|---|---|---|---|
| baseline | 0.872 / 0.615 | 0.87125 / 0.61711 | 120 |
| wiou | 0.857 / 0.608 | 0.85861 / 0.60853 | 120 |
| inc | 0.860 / 0.598 | 0.85998 / 0.59767 | 12 |

原说明记载基线在测试集上的结果为0.826 / 0.556，增量域内留出P为1.00、R为0.989、mAP50为1.00。现有文件不能重现这些结果。历史记录已保留在[权重说明](weights/README.md)。当前Fusion摄像头系统保留`inc_yolov8s.pt`，冻结其特征层，另外微调了烟支、饮水容器两类的补充检测头。原三份权重和独立推理的默认行为保持不变。相关样本、训练过程和对比口径见[专项说明](训练/专项/README.md)。

## 主要脚本

| 脚本 | 用途 |
|---|---|
| `脚本\train_baseline.py` | 基线训练，无参数运行10轮smoke，120轮需要显式指定 |
| `脚本\train_incremental.py` | 从基线继续微调（增量数据，12 轮） |
| `脚本\train_wiou.py` / `脚本\dms_wiou.py` | WIoU v3 消融实验 |
| `脚本\train_phone_ft.py` | 已废弃的 copy-paste 微调（保留记录） |
| `脚本\prepare_incremental.py` | 按采集或导入任务准备增量数据及独立留出集 |
| `脚本\dms_eval.py` | 评估（整体/每类 AP、空图误报、退化框统计） |
| `脚本\dms_predict.py` | 单图/视频推理可视化 |
| `脚本\dms_api.py` | Python 调用接口 `DMSDetector`（推荐接入方式） |
| `脚本\calibrate_thresholds.py` | 检查当前运行点，另存候选曲线，不覆盖部署配置 |
| `脚本\eval_incremental.py` | 增量模型在 val + 域内留出上的评估 |
| `脚本\web_demo.py` + `web\index.html` | 实时演示服务与前端 |
| `脚本\label_server.py` + `标注\index.html` | 标注服务与前端 |
| `脚本\merge_dataset.py` / `_scan_merge.py` | 数据合并留档（原始 9 类数据集已删除，不可直接运行） |
| `脚本\build_phone_aug*.py` | 已废弃的合成数据生成（保留记录） |

## 数据准备与离线评估

`python .\脚本\prepare_incremental.py`只列出有图片的可用任务。标注页中每个已确认的背景样本也要保存空标签。训练与留出任务要来自不同的采集批次，尽量按驾驶员和原始视频分开。以下示例中的任务编号需要替换为实际编号。

```powershell
python .\脚本\prepare_incremental.py --train-tasks "webcam:批次甲_neg" "标注:任务乙" --val-tasks "webcam:批次丙_neg" --output ".\数据集\增量数据_新批次" --repeat 3
python .\脚本\eval_incremental.py --holdout ".\数据集\增量数据_新批次\dataset_val.yaml"
```

准备脚本按原图校验类别、框坐标、可读性、任务重复、同名冲突和跨划分相同文件。仅复制到新目录。输出包括`images/`、`labels/`、记录来源与摘要的`manifest.json`、合并配置`dataset.yaml`和独立留出配置`dataset_val.yaml`。合并训练需要先补齐`数据集/5类合并`，独立留出评估可以单独执行。历史目录`webcam/neg`与`webcam/labels`对应旧任务`webcam`。

有五类标注数据后，可单独检查原始模型指标和部署阈值。评估需要`数据集/5类合并/data.yaml`及相应图片和标签。标定默认读取`images/val`和`labels/val`，输出独立报告。测试集仅用于最终检验，调参应当使用验证集。

```powershell
python .\脚本\dms_eval.py --weights .\weights\inc_yolov8s.pt --split val --fast
python .\脚本\calibrate_thresholds.py val --weights inc --dataset ".\数据集\5类合并" --output ".\训练\results\inc_候选报告.json"
```

`--fast`最多抽取100张。模型评估按实际出现的类别编号读取AP，缺类标注为“无有效样本”。标定将当前运行点与候选曲线分开保存，每次扫描一个类别时其他阈值保持原值，使用相同的退化框过滤和跨类别去重。候选点不能直接覆盖原配置。

## 训练说明

下列训练命令只供以后补齐数据及训练环境时查阅。本机监控、回放和验证均无需执行。基线脚本的默认参数为10轮、任务名`smoke`、批次大小8。运行120轮需显式指定参数。增量脚本保持原有12轮训练设置并接受`--data`，训练脚本默认使用GPU设备0。

```powershell
python .\脚本\train_baseline.py 120 v8s_120 8
python .\脚本\train_incremental.py --data ".\数据集\增量数据_新批次\dataset.yaml"
```

## 版本管理

`.gitignore` 已配置：数据集、训练产物（`训练/runs/`）、虚拟环境、`_archive/`、参考资料不进入仓库；
仓库包含代码、配置、前端、接口文档与 `weights/` 下的三个最终权重。

```powershell
git add .
git commit -m "说明"
git push
```
