# 烟支、饮水容器专项检测与对照测试

Fusion默认使用`weights/inc_yolov8s.pt`，保留了原来的五类输出、阈值和三份检测权重。新增`weights/behavior_head.pt`只含两类补充检测头的参数，和原模型共享前22层。两者在同一次前向计算中使用相同的特征图。独立YOLO页面默认保持原行为。项目已带训练好的模型，平时运行无需下载数据或执行下列训练命令。

## 识别和告警

- 主模型的烟支、喝水阈值分别保持0.55和0.80。Fusion另取0.28和0.36以上的低置信度候选，专项头下限分别为0.18和0.14。补充信息随`candidates`传入前台，独立于`boxes`。
- 用采集该帧时的中央驾驶员区域和嘴部位置核验。距离按双眼外角间距换算。同时检查物品大小和手机等其他框的重叠。口部附近连续命中才可走快速预警路径。详情见[主说明](../../README.md)和[接口说明](../../接口文档.md)。
- 关键点暂时无法跟踪且没有已知侧座人员时可以请求YuNet补充定位。补充定位不能推算闭眼或具体角度。用于判定深度低头的条件见主说明。烟支端面占用像素太少、手掌挡住杯身、反光、嘴部完全不可见时仍会漏检。拿杯接近口部也可能误报。
- 同一张图有同类候选、框的位置正确、形成持续告警是三种不同的结果。以下“检出”指经过驾驶员归属和候选过滤，暂不要求通过计时。“定位达标”还要求预测框与标注框的交并比不小于0.50。按图计数，负样本中出现同类候选记作一次单帧误检。

- 转杯时，系统另行复核最近1.6秒同一口部附近的容器移动。单人相邻有效命中间隔最多700毫秒，漏检期间不累计时长。只有容器相对嘴部有位移或同一检测头测到明显宽度变化，且多次置信度满足要求，才会补发喝水预警。多人同框时仅限中央驾驶员的完整口部定位，需连续命中、相邻间隔最多360毫秒，且至少一次得到两路检测的共同支持。手机与容器重叠时清除移动记录。补充判断至少需要115毫秒的相邻命中时间。3次置信度达到0.52、跨度至少320毫秒，且包含专项头证据或至少2次主模型强框，可进入移动复核。另一种组合要求至少4次近口命中、跨度至少600毫秒、专项头至少3次、至少2次置信度达到0.30且最高达到0.45。两种组合均须满足移动或宽度变化要求。

## 数据与划分

`样本索引.jsonl`列明文件相对位置、来源、SHA-256、分组、划分和归一化标注框。每个框依次为类别、中心横坐标、中心纵坐标、宽、高。烟支类别为0，饮水容器为1。原图及私人行程不随项目分发。

| 主数据来源 | 训练 | 验证 | 测试 | 类别与分组 |
|---|---:|---:|---:|---|
| habbas11驾驶实拍 | 445 | 100 | 484 | 33个视频组，原标注类别2转为本实验的烟支类别 |
| AnywayLabs模拟数据 | 285 | 58 | 103 | 14个机位组，重新标记220张饮水容器的位置，其余226张为打电话、发短信或打哈欠 |
| 合计 | 730 | 158 | 587 | 47个组，三份划分没有同组交叉 |

实拍从原始train目录中选取，按`_mp4-`前的编号分组。训练时抽帧，测试使用留出组内全部选定帧。模拟图按`camera_view`分组，在256×144预览图中为容器重新画框，避免把覆盖整张脸的行为框当成杯子边界。`bottom`表示可见杯底或瓶底，`tip`表示烟支端面可见且投影较短的人工筛选子集。两者都是图像外观判断，未测量物品与镜头的物理夹角。相邻视频帧有相关性。同一人物可能在不同视频或机位出现，原项目的五类模型是否接触过这些公开图像未确认。

**跨场景实验**另用Open Images实拍。`补充训练索引.jsonl`含152张图，54张有饮水容器、7张有烟支、91张作为负样本。其中8张可见杯底、2张可见烟支端面。训练时追加在主索引的末尾。`实拍开发索引.jsonl`含89张开发图，`实拍测试索引.jsonl`含51张实拍检查图。实拍检查图与前两者按图像编号、来源链接、作者名和解码后像素排重。以上图像以非驾驶场景为主。这里的划分由本次实验定义，`file`中的train、validation、test保留数据源目录名。各行给出来源标题、作者、链接和许可。图片许可按照下载的元数据列出，未逐个核实原图网站此后的变更。

**不同拍摄距离和机位**。增补索引中有264张训练图。Stanford 40 Actions的官方训练划分提供了68张饮水、38张烟支和90张相似手势图。Open Images另外提供7张饮水、8张烟支和53张相似手势图。按图像摘要、解码像素和镜像低频特征筛查重复图片。没有按人脸识别人物，不能排除同一人出现在不同图中。将三份索引依次合并得到1146张训练原图。常规增强新增726张，机位实验再将人和物体一起缩放平移，新增113张烟支、289张饮水容器和234张相似手势图。增补与增强只应用于训练划分。

**近口实拍**。在机位实验基础上，另从CigDet的训练划分选取296张烟支图，从Smoker Detection的非吸烟训练图选取143张相似动作和35张能看清饮水容器的实拍图。烟支框较长一边不超过对应画幅的40%，框的长短边比不超过3.2，优先保留短投影。带饮水容器的照片单独补框，不把它们当作无目标图片。`近口训练索引.jsonl`列出本次追加的474张原图。`近口复核索引.jsonl`记录另行评估的206张开发图与223张来源测试图。来源测试图不用于训练和调参。开发与训练样本的划分使用图片摘要，追加训练图还必须属于来源训练划分。

**验证边界**。主测试集、Open Images的51张测试图及外部侧面驾驶图均未直接参与梯度更新，但早期模型的检查结果影响了后续增补样本的方向，以下按回归测试解读。另在参数确定后检查Stanford 40 Actions的541张官方测试划分图片和上述223张近口测试图。前者包括156张饮水、141张吸烟、244张相似动作。相似动作取电话、刷牙、吹泡泡、拍照和发短信五类中编号不超过88且属于测试划分的图片。`端面复核索引.jsonl`在推理前为其中39张容器底部与17张烟支端面图补框。未向其余动作分类图补物体框，不统计其定位达标数。部分动作本身没有完整露出物体，非驾驶人像也可能不符合居中条件。

3MDAD只用于公开数据的非商业研究测试，未纳入训练。使用日间RGB2的正常驾驶、整理头发或化妆、右手接电话、右手喝水、左手喝水和吸烟六种动作，分别为AC01、02、07、13、14、16。开发检查选取S01、S16、S31、S46。另按编号从S03起等距抽取10人至S48，锁定60段共8905帧的独立清单，摘要为`52eb76664b121b87e7fcb5283b40cbf97d0c9b86e54f1134d695ed596266e856`。原图、片段及照片证据均不随包分发。

**远距离实验**使用近口实验的训练划分，选用1337张原图作为增强来源。将四个以物体或人物为中心的区域排列到一张图上，保持各自的比例并同步变换标注。新增670张训练图，含934个烟支框、635个饮水容器框。没有加入3MDAD的测试画面。

## 模型选择

训练环境为Windows、RTX 3060、Python3.10.21、PyTorch2.8.0+cu126、Ultralytics8.4.225。使用640输入尺寸、批量6、随机种子1224、AdamW、初始学习率0.0007，固定原模型的共享层，检查共享层参数差值为0。训练器每个实验使用同一验证集选择`best.pt`。增强仅作用于训练图，包含尺寸、压缩、曝光及轻微模糊变化。

| 实验 | 训练图数 | 训练轮数 | 逐轮记录 |
|---|---:|---:|---|
| 原图 | 730 | 16 | `原图训练.csv` |
| 原图及增强图 | 1177 | 14 | `增强训练.csv` |
| 增加跨场景实拍后再增强 | 1431 | 14 | `跨场景训练.csv` |
| 再加跨场景手势和实拍图，常规增强 | 1872 | 14 | `增补训练.csv` |
| 调整机位 | 2508 | 14 | `机位训练.csv` |
| 追加近口实拍 | 2982 | 14 | `近口训练.csv` |
| 追加远距增强 | 3652 | 14 | `远距训练.csv` |

部署的专项头来自**近口实验**。验证指标mAP50–95最高的轮次为第11轮。专项头SHA-256为`282e3e6272f1819f6d01c78b061da3ec4ac8da126ab9e418908956a1118c1a07`。原五类模型SHA-256为`d09515dd874bee1c1d3a690f0affcbd0634fc465e6bf52bff3620009c0c093b4`。

下表按同一组筛选条件对照不同实验。主数据统计烟支和模拟饮水，侧面车内数据统计饮水，Open Images统计实拍容器和底部可见子集。近口集的误检按吸烟与喝水的类别分别列出。所有数值均为图数，尚未经过网页持续时间判定。

| 检测头 | 主数据烟支 | 主数据饮水 | 侧面饮水 | 图库容器 | 其中底部 | 近口烟支 | 近口误检（烟支、饮水） |
|---|---:|---:|---:|---:|---:|---:|---:|
| 机位 | 60/67 | 19/22 | 11/20 | 15/33 | 6/6 | 20/97 | 1、9 |
| 近口 | 61/67 | 19/22 | 9/20 | 12/33 | 6/6 | 21/97 | 2、4 |
| 远距 | 61/67 | 19/22 | 6/20 | 13/33 | 6/6 | 20/97 | 2、4 |
| 近口与远距等权平均 | 61/67 | 19/22 | 8/20 | 10/33 | 5/6 | 19/97 | 3、4 |

本次优先考虑车内近口动作，同时控制相似手势误检。机位实验在侧面饮水样本中多检出2张，但在近口开发集上增加5张饮水误检。远距实验在6张图库杯底照片中均达到定位要求，近口实验为5张。采用同一套补充定位限制后，远距实验的侧面饮水检出少3张，近口烟支少1张。等权平均在图库底部样本和近口烟支样本上也有损失。权衡这些结果，部署近口实验的检测头。

表中使用原五类模型与专项检测头联合筛选。只有YuNet定位时，独立饮水专项框的最低置信度为0.18。该条件排除了1张贴脸手机和1张其他近口负例，未减少近口实验的图库杯底检出。上述比较均使用开发样本。

## 图像对照结果

主数据留出组用于回归检查。原五类主检测框与原版逐图核对，测试组和验证组均完全相同。新版检出还包括补充候选和临时定位。端面及底部行是相应正样本中的子集，不另算负样本。

| 目标与来源 | 正样本 | 原版检出 | 新版检出 | 原版定位达标 | 新版定位达标 | 负样本误检 |
|---|---:|---:|---:|---:|---:|---|
| 烟支（驾驶实拍） | 292 | 134 | 255 | 133 | 252 | 原版2/295，新版3/295 |
| 其中端面可见（驾驶实拍） | 48 | 14 | 41 | 13 | 38 | 无单独负样本 |
| 饮水容器（模拟数据） | 49 | 22 | 48 | 0 | 41 | 原版0/538，新版0/538 |
| 其中底部可见（模拟数据） | 29 | 16 | 29 | 0 | 25 | 无单独负样本 |

原版大框可能同时覆盖人脸和手臂，因而出现同类检出但未达到饮水容器紧框重叠要求。模拟数据不能直接用来估计真实驾驶的检出率。

下面是两组未据结果调参的实拍扩展对照。Stanford 40 Actions的动作标签不能保证物品清楚可见。CigDet与Smoker Detection有些近口物体与烟支、饮水容器相似。牙刷、浅色听筒、吸入器或握拳贴近嘴部仍可能被误报。

| 扩展集 | 正样本 | 原版检出 | 新版检出 | 负样本 | 原版误检 | 新版误检 |
|---|---:|---:|---:|---:|---:|---:|
| Stanford 40 Actions · 吸烟 | 141 | 13 | 41 | 400 | 5 | 11 |
| Stanford 40 Actions · 其中端面 | 17 | 0 | 4 | — | — | — |
| Stanford 40 Actions · 饮水 | 156 | 7 | 50 | 385 | 1 | 20 |
| Stanford 40 Actions · 其中底部 | 39 | 2 | 20 | — | — | — |
| 近口测试 · 吸烟 | 111 | 8 | 31 | 112 | 0 | 0 |
| 近口测试 · 饮水 | 10 | 0 | 5 | 213 | 0 | 3 |
| 近口测试 · 其中底部 | 2 | 0 | 1 | — | — | — |

## 复核方法

在Fusion项目根目录执行下面的PowerShell命令。平时启动网页可以跳过本节。复现实验需单独准备公开数据和训练环境，使用空的实验目录，不会写入原模型。`$real`指含`train/images/`的压缩包或解压目录，`$sim`指含`images/train/`的目录或按原文件名平铺的图片目录。`$photos`按照索引中的Open Images编号保存照片，支持`train/<编号>.jpg`或平铺文件名。斯坦福、CigDet和Smoker Detection按各自的原压缩包或保留相对路径的解压目录读取。近口实验使用下列来源中的Kaggle镜像文件名。加载原图时会核对摘要。

```powershell
$real = 'D:\datasets\habbas11.zip'
$sim = 'D:\datasets\anywaylabs'
$photos = 'D:\datasets\openimages'
$stanford = 'D:\datasets\Stanford40_JPEGImages.zip'
$cigdet = 'D:\datasets\cigdet.zip'
$controls = 'D:\datasets\smoker-detection.zip'
$run = Join-Path (Get-Location).Path 'reproduce'
$s = '.\训练\专项'
New-Item -ItemType Directory -Path $run

# 恢复主验证与测试划分，使用随项目交付的检测头直接评估
python .\脚本\prepare_behavior_samples.py --real $real --sim $sim --output "$run\main"
python .\脚本\evaluate_behavior_head.py --data "$run\main" --split test --output "$run\predictions.jsonl"
node .\脚本\score_behavior_head.mjs "$run\predictions.jsonl"
```

`中央位置.jsonl`保留单图模式下的驾驶员区域、口部位置和定位可用性。对照时两版使用相同的几何输入，图像宽度上限为640像素，JPEG质量为82。`evaluate_behavior_head.py`分别调用原五类路径和当前增强路径，`score_behavior_head.mjs`使用前台位置分配逻辑重新计数。只评估交付权重时不必执行以下命令。

```powershell
# 按相同顺序拼接主数据和两批跨场景图片，近口新增原图在机位变换之后追加
python -c "from pathlib import Path as P; import sys; a=P(sys.argv[1]); P(sys.argv[2]).write_bytes(b''.join((a/n).read_bytes().rstrip()+b'\n' for n in ['样本索引.jsonl','补充训练索引.jsonl','增补索引.jsonl']))" $s "$run\all.jsonl"
python .\脚本\prepare_behavior_samples.py --real $real --sim $sim --photos $photos --stanford $stanford --index "$run\all.jsonl" --output "$run\replaced"
python .\脚本\augment_head.py --src "$run\replaced" --dst "$run\augmented"
python .\脚本\seat_views.py --src "$run\replaced" --aug "$run\augmented" --dst "$run\seat"
python .\脚本\seat_views.py --src "$run\replaced" --aug "$run\augmented" --dst "$run\close" --cigdet $cigdet --controls $controls
python .\脚本\distance_views.py --src "$run\close" --dst "$run\range" --index "$s\样本索引.jsonl" "$s\补充训练索引.jsonl" "$s\增补索引.jsonl" "$s\近口训练索引.jsonl"

# 复核机位、近口和远距离实验。只需要其中一组时可将下面的数组改成对应名称
foreach ($name in 'seat','close','range') {
    python .\脚本\train_behavior_head.py --data "$run\$name\dataset.yaml" --output "$run\fit-$name" --epochs 14
}
# 可选对照，取近口与远距离两组同名参数的等权平均
python .\脚本\average_behavior_heads.py --first "$run\fit-close\behavior_head.pt" --second "$run\fit-range\behavior_head.pt" --output "$run\balanced\behavior_head.pt"
```

本次按上述索引另建目录，逐文件比对相对路径、原图或增强图、标签文件的SHA-256。机位、近口、远距三个目录分别核对5332、6280、7620个图像与标注文件，没有差异。这个检查不包括训练缓存和包含绝对路径的YAML配置。训练权重可能因驱动、硬件和软件环境不同而变化。

如要试用自行训练的结果，请复制一份项目用于实验，在副本中替换`weights/behavior_head.pt`，保留配套的`inc_yolov8s.pt`。使用装有完整OpenVINO的开发环境运行`python .\脚本\export_cpu.py`，重建副本中`weights/cpu/`的计算图、参数和摘要。若图和权重不匹配，Fusion会回到PyTorch路径。

## 数据来源

habbas11. “[DMS - Driver Monitoring System](https://www.kaggle.com/datasets/habbas11/dms-driver-monitoring-system).” *Kaggle*, 版本1。访问日期2026年12月24日。平台元数据列为Apache 2.0，所用压缩包未见单独的许可文件。

AnywayLabs. “[Synthetic Driver Monitoring Detection](https://huggingface.co/datasets/anywaylabs/synthetic-driver-monitoring-detection).” *Hugging Face*, 修订号`758e3e013e1c46f8decb4757730040c7eb84b805`。访问日期2026年12月24日。[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，使用模拟数据并重画饮水容器框。

Google. “[Open Images V7](https://storage.googleapis.com/openimages/web/download_v7.html).” *Open Images*. 访问日期2026年12月24日。按[来源说明](https://storage.googleapis.com/openimages/web/factsfigures_v7.html)选取候选图，补充人工标注。来源标注采用CC BY 4.0，本次所选照片的元数据为[CC BY 2.0](https://creativecommons.org/licenses/by/2.0/)。单图署名见实拍和增补索引。

Essam, Mohamed. “[Driver Monitoring](https://www.kaggle.com/datasets/moh3we5/driver-monitoring).” *Kaggle*, 版本1。访问日期2026年12月24日。平台元数据列为CC BY-SA 4.0，压缩包说明列为CC BY 4.0，二者不一致。只用于外部诊断，未纳入训练或随包分发。

Stanford Vision Lab. “[Stanford 40 Actions](https://vision.stanford.edu/Datasets/40actions.html).” *Stanford University*. 访问日期2026年12月24日。按原训练与测试清单划分，在选中的图上新增框和端面属性。未确认独立的图片再分发许可，只提供索引和本次标注。

Yao, Bangpeng, et al. “[Human Action Recognition by Learning Bases of Action Attributes and Parts](https://ai.stanford.edu/~bangpeng/document/iccv11_0744.pdf).” *2011 International Conference on Computer Vision*, IEEE, 2011.

Khan, Ali. “[CigDet (Cigarette Detection) Dataset](https://data.mendeley.com/datasets/6hyrr8typ7/1).” *Mendeley Data*, version 1, 28 Mar. 2024. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Khan, Ali. “[Smoker Detection Dataset](https://data.mendeley.com/datasets/j45dj8bgfc/1).” *Mendeley Data*, version 1, 15 Aug. 2022. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Nada, Ahmed. “[CigDet (Cigarette Detection) Dataset](https://www.kaggle.com/datasets/ahmednad/cigdet-cigarette-detection-dataset).” *Kaggle*, version 1. 访问日期2026年12月24日。下载文件SHA-256为`9acd88e99c5895524f207007f3afc93e8592a1905cb9cd547bcbef7189dc2955`。

Kapadnis, Sujay. “[Smoker Detection \[Image\] Classification Dataset](https://www.kaggle.com/datasets/sujaykapadnis/smoking).” *Kaggle*, version 5. 访问日期2026年12月24日。下载文件SHA-256为`4236a132b0350eec8a7418c8693be0d0246425c9f2c8315ccd83aa1c659adee8`。

近口样本取自上述Kaggle副本。CigDet副本元数据标为CC0，原作者页面标为CC BY 4.0，标注不一致。本次保留原作者及来源署名，按CC BY 4.0说明使用。Smoker Detection只取非吸烟类并新增饮水框。两份下载文件均未与Mendeley原压缩包完成逐字节比对，具体图片按索引中的摘要复核。按[作者说明](https://github.com/drAK2k/Smoker-Detection)列出相关研究。

Khan, Ali, et al. “[CNN-Based Smoker Classification and Detection in Smart City Application](https://doi.org/10.3390/s22030892).” *Sensors*, vol. 22, no. 3, 2022, article 892.

Khan, Ali, et al. “[SmokerViT: A Transformer-Based Method for Smoker Recognition](https://doi.org/10.32604/cmc.2023.040251).” *Computers, Materials & Continua*, vol. 77, no. 1, 2023, pp. 403–24.

Khan, Ali, et al. “[Deep Learning-Based Smoker Classification and Detection: An Overview and Evaluation](https://doi.org/10.1016/j.eswa.2024.126208).” *Expert Systems with Applications*, vol. 267, 2025, article 126208.

Ben Khalifa, Anouar. “[3MDAD](https://www.kaggle.com/datasets/anouarbenkhalifa/3mdad-multimodal-driver-action-distraction).” *Kaggle*, version 1. 访问日期2026年12月24日。参照[作者发布页](https://sites.google.com/view/ihsen-alouani/datasets)与[CC BY-NC-ND 4.0](https://creativecommons.org/licenses/by-nc-nd/4.0/)。数据集说明与论文记录给出的文章编号分别为115966和115960，下列引用以论文DOI定位。

Jegham, Imen, et al. “[A Novel Public Dataset for Multimodal Multiview and Multispectral Driver Distraction Analysis: 3MDAD](https://doi.org/10.1016/j.image.2020.115960).” *Signal Processing: Image Communication*, vol. 88, 2020.

Jegham, Imen, et al. “[MDAD: A Multimodal and Multiview in-Vehicle Driver Action Dataset](https://doi.org/10.1007/978-3-030-29888-3_42).” *Computer Analysis of Images and Patterns*, edited by Mario Vento and Gennaro Percannella, Springer, 2019, pp. 518–29.
