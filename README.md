# 驾驶员分心行为检测（五类目标检测）

基于 YOLOv8s 的 5 类分心行为检测：吸烟 smoking / 喝水 drinking / 玩手机 phone / 双手离盘 hands_off / 安全带 seatbelt。
包含训练、评估、阈值标定、实时摄像头演示（本地网页）与标注工具，以及增量微调（域适配）流程。

## 目录结构

```
.
├─ 脚本/              全部 Python 脚本（训练、评估、演示、出图、文档生成）
├─ web/               实时演示前端  index.html（摄像头 + 检测结果）
├─ 标注/              标注工具前端  index.html
├─ 汇报/              实验报告 docx、汇报 pptx、答辩口径 md、图表 figures_ppt/
├─ 训练/
│   ├─ results/       评估图、阈值 thresholds.json、summary.md
│   └─ runs/          训练产物（每个 run 一个目录）           [不进 git]
├─ 数据集/                                       [不进 git]
│   ├─ 5类合并/       主数据集（train 5,676 / val 1,050 / test 493）
│   ├─ webcam/        自采摄像头帧 80 张 + 重标标签（phone_ear 单独留出）
│   └─ 增量数据/      增量训练用（70 张训练×3 + 10 张留出）
├─ .venv_yolo/        Python 3.11 环境（torch 2.7.1+cu118, ultralytics 8.4.228） [不进 git]
├─ runs/              评估输出（eval_val / eval_test / wiou 对照）   [不进 git]
├─ Ultralytics/       框架缓存/配置                                 [不进 git]
├─ _archive/          已归档的废弃 run、日志、废弃数据集、旧版汇报  [不进 git]
└─ 机器学习小组作业/  上一组参考资料                                 [不进 git]
```

> 脚本里的路径都是绝对路径 `BASE = D:\重大\机器学习`，换机器时全局替换这一行即可。

## 快速开始

```powershell
cd D:\重大\机器学习

# 实时演示（权重默认：增量微调 inc）
.venv_yolo\Scripts\python.exe 脚本\web_demo.py      # http://127.0.0.1:8000

# 标注工具（给 数据集\webcam 的图补框/改标签）
.venv_yolo\Scripts\python.exe 脚本\label_server.py  # http://127.0.0.1:8010
```

浏览器打开后点「启动摄像头」，允许权限即可。权重下拉框可选：
`baseline`（0.872）/ `wiou`（0.857）/ `inc`（域内 0.860，默认）。

文档与 PPT 生成脚本需要 `python-docx`、`python-pptx`（没有装在 `.venv_yolo` 里，可用系统 Python 或另装）。

## 数据

两套 Roboflow 数据合并为 5 类（原 9 类 / 4 类中被丢弃的类见下表）：

| 数据 | 类别 | 丢弃类 |
|---|---|---|
| Reckless（真实车内） | Cigarette→smoking, Drinking→drinking, HandsNotOnWheel→hands_off, Phone→phone, Seatbelt→seatbelt | Eating、HandsOnWheel、Sleepy、microsleep |
| AnyWayLabs | drinking→drinking, calling/texting→phone | yawning |

- 被丢弃类别的图片**保留为空标签负样本**（val/test 全部保留，train 抽 1,200 张），因此 val/test 中 60%/51% 是空图（含疲劳、吃东西、双手握盘等原图）。
- 关键已知问题（写在 `汇报\答辩口径_手机类局限.md`）：
  - `hands_off` 98% 来自同一段 video1，train/val/test 按帧随机划分 → **同源泄漏**，val AP 0.984 不代表泛化；
  - `seatbelt` 无视频泄漏（train∩val 基础帧仅 1），但 val 主要是一段视频、test 主要是网络图 → test 召回仅 55.6%；
  - `phone` 域差异大，摄像头贴耳姿态需增量微调后才有稳定检出。

## 结果

| 模型 | 权重目录 | val mAP@0.5 / @0.5:0.95 | 备注 |
|---|---|---|---|
| 基线 YOLOv8s | 训练\runs\v8s_120\weights\best.pt | 0.872 / 0.615 | test 0.826 / 0.556 |
| WIoU v3 对照 | 训练\runs\wiou_v3\weights\best.pt | 0.857 / 0.608 | 空图误报 12.7%→10.0%，**不采用** |
| 增量微调 | 训练\runs\v8s_inc\weights\best.pt | 0.860 / 0.598 | 域内留出 10 帧：P 1.00 / R 0.989 / mAP50 1.00 |

训练：120 轮 / 5.6 小时（RTX 3060 Laptop 6GB），batch 8、640 输入、AMP。
模型权重与训练曲线不进 git（`*.pt`、`训练/runs/` 已忽略），需要时从原机获取或另存网盘。

## 主要脚本

| 脚本 | 用途 |
|---|---|
| `脚本\train_baseline.py` | 训练基线 YOLOv8s（120 轮） |
| `脚本\train_incremental.py` | 从基线继续微调（增量数据，12 轮） |
| `脚本\train_wiou.py` / `脚本\dms_wiou.py` | WIoU v3 消融实验 |
| `脚本\train_phone_ft.py` | 已废弃的 copy-paste 微调（保留记录） |
| `脚本\prepare_incremental.py` | 生成增量数据集与 10 张域内留出 |
| `脚本\dms_eval.py` | 评估（整体/每类 AP、空图误报、退化框统计） |
| `脚本\dms_predict.py` | 单图/视频推理可视化 |
| `脚本\calibrate_thresholds.py` | 按类阈值标定 → `训练\results\thresholds.json` |
| `脚本\eval_incremental.py` | 增量模型在 val + 域内留出上的评估 |
| `脚本\web_demo.py` + `web\index.html` | 实时演示服务与前端 |
| `脚本\label_server.py` + `标注\index.html` | 标注服务与前端 |
| `脚本\make_results.py` / `make_curves6.py` / `make_yolo_arch.py` | 出图（曲线、每类 AP、网络结构图） |
| `脚本\make_report_docx.py` / `build_deck.py` | 生成实验报告 docx / 汇报 pptx |
| `脚本\merge_dataset.py` / `_scan_merge.py` | 数据合并留档（原始 9 类数据集已删除，不可直接运行） |

## 复现顺序（从头）

```powershell
# 1) 环境（见 requirements.txt）
# 2) 确认 数据集\5类合并\data.yaml
.venv_yolo\Scripts\python.exe 脚本\train_baseline.py
.venv_yolo\Scripts\python.exe 脚本\dms_eval.py
.venv_yolo\Scripts\python.exe 脚本\calibrate_thresholds.py
.venv_yolo\Scripts\python.exe 脚本\web_demo.py
```

## 版本管理

已配置 `.gitignore`：数据、训练产物、权重、虚拟环境、`_archive/`、参考资料均不进入仓库，
仓库只保留代码、文档、PPT、结果图。首次提交可在本目录执行：

```powershell
git init
git add .
git commit -m "DMS 5-class behavior detection: baseline + incremental fine-tune + demo"
git branch -M main
git remote add origin <你的仓库地址>
git push -u origin main
```
