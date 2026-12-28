# 离线中文驾驶报告助手

在Fusion中打开一份报告，点「让助手分析」，回答方式选「本地Qwen（离线）」。无需启动其他服务。`weights/qwen/`中的GGUF文件和CPU程序已可直接运行，LoRA目录仅用于训练复核。模型按需启动，在本机CPU上解读选中的报告，不把历史录像、用户档案或问题上传到第三方。

## 使用报告里的实际数值

浏览器按当前行程和同来源上一条记录计算有效时长、风险时长占比、类别计数、告警等级和事件证据。`dms-fusion/report-assistant.js`和`report-models.mjs`共用提问范围。模型接收对应的数值摘要和问题，输出中文解释和复核要点。页面独立显示原始统计和截图入口，保留“预警”与“高风险”的区别。缺少历史记录、没有有效画面、证据不足和光照异常不能推断为驾驶员过失。

离线推理使用4个CPU线程、1024个上下文位置、最多生成110个词元，GPU层数为0，温度为0。程序核对事件名、等级、来源、无记录状态及变化方向。生成失败或检查未通过时退回本地统计。检查仅覆盖可以自动判定的条件，仍应对照报告证据复核。

## 训练与评测记录

- 底模为Qwen2.5-0.5B-Instruct，修订号`7ae557604adf67be50417f59c2c2f167def9a775`。底模权重从ModelScope获取，已与Hugging Face对应文件的SHA-256核对。`model.safetensors`的摘要为`fdf756fa7fcbe7404d5c60e26bff1a0c8b8aa1f72ced49e7dd0210fe288fb7fe`。
- 三份JSONL均为**模拟数据**。训练1360条、留出136条、测试272条，分别含105、35、41种不同问题原文。各组完整问法不重叠，但共享构造规则、任务和回答风格。字段`数据类型`标记的是样本来源。记录中的“本机摄像头”也属于模拟场景，用于训练模型区分实际应用中的监控来源。未使用用户的历史行程或照片。
- 训练使用RTX 3060、Python3.10.21、PyTorch2.8.0+cu126、Transformers4.55.4、PEFT0.17.1和Accelerate1.10.1。用BF16计算，LoRA的秩为12，缩放参数为24，丢弃率为0.05。作用于注意力q、k、v、o和前馈网络的up、down、gate投影层，可训练参数共6598656。损失只在回答部分计算。
- 用AdamW训练3轮，学习率0.00015，单批3条，累积4次更新，种子24601。总更新342步，留出损失从4.4880降至0.0359。`训练记录.json`保留各轮记录。`LoRA/`是第3轮适配器。已将其与底模合并并转换为Q8_0格式。交付模型SHA-256为`90bb82f9fc6246c00d77a1da12a2e463c1abc7631befaff8490ff29675706c30`。

同一台Windows电脑上，使用相同的llama.cpp程序分别运行未微调底模和微调后的Q8模型。自动检查包括回答是否完整、有无额外数字、模拟来源标记、事件、等级、时长解释、历史缺失与比较方向。逐项统计见`测试汇总.json`，逐条回答见`模拟问答-复核结果.jsonl`。

| 测试任务（模拟数据） | 数量 | 原底模通过 | 微调后通过 | 通过网页事实校验 |
|---|---:|---:|---:|---:|
| 行程概况 | 68 | 8 | 68 | 68 |
| 重点事件复核 | 68 | 2 | 68 | 68 |
| 指定行为或遮挡 | 68 | 12 | 68 | 68 |
| 行程对比 | 34 | 18 | 34 | 34 |
| 时长解释 | 34 | 0 | 34 | 34 |
| 合计 | 272 | 40 | 272 | 272 |

微调后逐次独立启动CPU进程，耗时中位数3.45秒，第95百分位5.23秒。自动检查成绩仅反映这套模拟题和约束，不能直接换算为新问题的理解准确率。真实报告中同时出现多项事件、缺少截图或使用口语提问时，仍可能答非所问。

## 复现方法

下面的PowerShell命令在项目根目录运行。训练、转换与产品运行分开。重做训练需要相应GPU、底模和训练依赖，便携包只提供推理环境。

```powershell
# 在独立目录重建模拟训练集和训练权重
python .\脚本\prepare_report_qa.py --output .\experiment\qa
python .\脚本\train_report_qwen.py --base .\Qwen2.5-0.5B-Instruct --data .\experiment\qa --output .\experiment\fit

# 使用下列来源中b6000版本的转换脚本，本次转换环境使用gguf 0.18.0
$env:NO_LOCAL_GGUF='1'
python .\llama.cpp\convert_hf_to_gguf.py --outtype q8_0 --outfile .\experiment\candidate.gguf .\experiment\fit\merged

# 逐条重新测试已交付模型，如需评估新模型可追加--model参数
python .\脚本\evaluate_report_qwen.py --output .\experiment\answers.jsonl
```

完成运行不要求下载上述底模、转换脚本或任何训练包。重新训练时如需减少显存占用，可降低`--batch`并相应增大`--accum`。不同的批量、硬件或库版本可能产生不同结果。

## 来源

Qwen. “[Qwen2.5-0.5B-Instruct](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct/tree/7ae557604adf67be50417f59c2c2f167def9a775).” *Hugging Face*. 访问日期2026年12月24日。Apache 2.0许可随模型提供。

Qwen. “[Qwen2.5-0.5B-Instruct](https://www.modelscope.cn/models/Qwen/Qwen2.5-0.5B-Instruct).” *ModelScope*. 访问日期2026年12月24日。

ggml-org. “[convert_hf_to_gguf.py](https://github.com/ggml-org/llama.cpp/blob/b6000/convert_hf_to_gguf.py).” *llama.cpp*, b6000, GitHub. 访问日期2026年12月24日。

ggml-org. “[Release b13683](https://github.com/ggml-org/llama.cpp/releases/tag/b13683).” *llama.cpp*, GitHub. 访问日期2026年12月24日。Windows x64 CPU运行文件和许可位于`weights/qwen/runtime/`。
