# 演示前端

`index.html` 是单文件前端，由 `脚本/web_demo.py` 托管在 http://127.0.0.1:8000/ 。
打开页面 → 选权重（baseline / wiou / inc）→ 启动摄像头 → 允许权限。
检测每帧通过 `POST /api/detect` 发给后端（默认 `w=inc`，权重来自 `weights/inc_yolov8s.pt`），返回框、类别、置信度。接口参数与返回格式见仓库根目录 `接口文档.md`。
