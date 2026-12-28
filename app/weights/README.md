# weights 目录（最终权重，已入库）

YOLOv8s 五类分心行为检测权重。类别顺序固定为：
`0 smoking`、`1 drinking`、`2 phone`、`3 hands_off`、`4 seatbelt`。
编号必须与 `数据集/5类合并/data.yaml` 的 `names` 保持一致。

> 下表保留原项目说明中的历史数值。原始验证集未随项目提供。权重文件中baseline、wiou、inc记录的mAP50与mAP50-95分别为0.87125 / 0.61711、0.85861 / 0.60853、0.85998 / 0.59767。前两项与旧说明存在差异，原因未确认。参见[核对说明](../YOLO-README.md)。

| 文件 | 来源 | 原说明中的mAP50 / mAP50-95 | 说明 |
|---|---|---|---|
| `baseline_yolov8s.pt` | `训练/runs/v8s_120` | 0.872 / 0.615 | 通用基线（CIoU，120 轮） |
| `inc_yolov8s.pt` | `训练/runs/v8s_inc` | 0.860 / 0.598 | 域内增量微调；域内留出 10 帧 P 1.00 / R 0.989；**摄像头演示默认** |
| `wiou_yolov8s.pt` | `训练/runs/wiou_v3` | 0.857 / 0.608 | WIoU v3 消融对照，不推荐 |

- `baseline` / `inc` / `wiou` 三个 key 在 `脚本/web_demo.py` 的 `WEIGHTS` 中对应本目录文件。
- 权重来自 `训练/runs/<run>/weights/best.pt`，原始训练产物仍不进 git。
- 每类置信度阈值见 `训练/results/thresholds.json`（smoking 0.55 / drinking 0.80 / phone 0.28 / hands_off 0.80 / seatbelt 0.40）。

## Fusion补充模型

- `behavior_head.pt`保存两类检测头与原inc权重校验值，不能直接作为完整YOLO模型使用。专项训练和保留原权重的对照方法见[专项说明](../训练/专项/README.md)。
- `cpu/dms.xml`与`cpu/dms.bin`是原主模型与补充检测头联合导出的全精度模型。`cpu/sources.json`记录模型来源、精度和SHA-256。`cpu/runtime`包含Windows x64、CPython3.11使用的[OpenVINO运行文件](https://pypi.org/project/openvino/2026.5.1/)及许可。
- `gpu/dms.onnx`是使用相同权重和补充检测头导出的FP32模型。`gpu/sources.json`记录两份原始权重和导出图的SHA-256。`gpu/runtime`提供[ONNX Runtime DirectML 1.24.4](https://pypi.org/project/onnxruntime-directml/1.24.4/)的Windows x64、CPython3.11推理组件，许可和第三方声明在`gpu/runtime/onnxruntime`中。使用现有模型时无需重新导出。
- `face_detection_yunet_2023mar.onnx`在人脸关键点暂时不可用时提供中央定位、口部位置和双眼中心，供行为和遮挡复核。使用已有眼鼻口坐标辅助判断深度低头，不能据此得到具体角度或眼睛开合比。[OpenCV的YuNet模型](https://huggingface.co/opencv/face_detection_yunet)及其许可见`LICENSE-YuNet.txt`。
- `aizoo/face_mask_detection.prototxt`和同名的`.caffemodel`用于口罩复核。AIZOOTech. “[FaceMaskDetection](https://github.com/AIZOOTech/FaceMaskDetection).” *GitHub*。访问日期2026年12月24日。按MIT许可随包附`aizoo/LICENSE`。模型文件SHA-256为`3c2e89cffdc9459a69dd5c2e4c1ca263e6488a56a5a37d81ca2ff32344fbf740`。
- `../dms-fusion/visibility.tflite`是[Google AI Edge的多类人像分割模型](https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter)，用于人脸和眼周区域的遮挡复核。见`LICENSE-MediaPipe.txt`。
- `qwen/DMS-Qwen2.5-0.5B-Q8.gguf`是报告解读模型。`qwen/runtime`包含Windows运行程序，`qwen/vulkan`包含同一[llama.cpp b13683发布版](https://github.com/ggml-org/llama.cpp/releases/tag/b13683)的可选Vulkan插件，模型和程序许可分别位于对应目录。[训练记录](../训练/助手/README.md)说明底模、微调、量化和复核方法。
