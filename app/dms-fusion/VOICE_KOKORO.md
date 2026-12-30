# 2026-12-30 声库更新
用户选中第一款 Kokoro zf_001（官方 sid 3，中文女声）。正式默认映射到 alerts-kokoro；原 alerts（Huihui）完整保留，若同名新文件加载失败自动回退原本机录音，然后通用录音。新声库 46 条，24kHz/16bit/单声道，CPU离线生成，生成与归一化脚本在 cache/kokoro-tts/generate_kokoro.py，Kokoro-82M-v1.1-zh Apache 2.0、sherpa-onnx 2.0.4 CPU，模型归档 SHA、每条WAV SHA 和LICENSE随 alerts-kokoro 保存。运行页面只读取录音，无需加载模型；播放增益约+3dB、峰值限制0.94。无需重启。
## 身份确认语音
新增 identity-check-normal.wav，共 47 条。固定短句：请确认当前驾驶员身份。sid 3、24kHz、16bit/mono、2.48s、SHA-256 8c1caf6da9782b2d938a61d95d063d808eb9c38ca9661be402817fd7719ee92c。仅在连续两秒存在清晰单脸、无法可靠确认原锁定驾驶员时提示一次；不是危险驾驶归属，无高风险升级，不保存未确认身份的截图。

## 侧脸观察受限语音
新增 pose-limited-normal/high.wav（Kokoro zf_001，3.085/4.482秒，24kHz，16bit单声道）及 Huihui 本地同句备用。正常为‘侧脸观察受限，请面向前方。’；高危加‘高风险警告’前缀。连续两秒有中央人脸迹象但无可靠头姿可观测，独立监测质量提醒，不等于实际离座、不计个人行为。真实无脸仍使用 face-out；有效头姿仍按转头/仰低头检测。
