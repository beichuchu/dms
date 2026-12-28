# 对原模型的两个输出使用DirectML自动选卡，显卡异常时在同一帧重试备用设备
import json
import sys
from collections import OrderedDict

import numpy as np
from ultralytics.data.augment import LetterBox

from cpu_detector import ROOT, SOURCES, CpuDetector, fingerprints
from gpu_devices import adapters

FOLDER = ROOT / "gpu"
GRAPH = FOLDER / "dms.onnx"
MANIFEST = FOLDER / "sources.json"


# 便携版随附Windows x64运行库，开发环境也可使用已安装的DirectML执行程序
def runtime():
    folder = FOLDER / "runtime"
    if sys.platform == "win32" and sys.version_info[:2] == (3, 11) and folder.is_dir() and str(folder) not in sys.path:
        sys.path.insert(0, str(folder))
    import onnxruntime as ort
    if "DmlExecutionProvider" not in ort.get_available_providers():
        raise RuntimeError("DirectML运行库不可用")
    return ort


class GpuDetector(CpuDetector):
    """输入、缩放、去重、阈值均沿用原有FP32处理，仅将计算图执行移到实际可用的显卡"""

    # 顺序由独立显存确定，只有成功完成一次有效推理后才向页面报告GPU
    def __init__(self):
        self.cards = adapters()
        if not self.cards:
            raise RuntimeError("未检测到硬件显卡")
        config = json.loads(MANIFEST.read_text(encoding="utf-8"))
        if fingerprints([*SOURCES[:2], GRAPH]) != config["sha256"]:
            raise ValueError("GPU计算图与原权重不匹配")
        self.ort = runtime()
        self.names = [dict(enumerate(names)) for names in config["classes"]]
        self.letterbox = LetterBox((640, 640), auto=True, stride=32)
        self.sessions = OrderedDict()
        self.card = None

    # index为DXGI设备编号，height和width为等比缩放补边后的实际高宽
    def session(self, index, height, width):
        key = (index, height, width)
        if key in self.sessions:
            self.sessions.move_to_end(key)
            return self.sessions[key]
        # 监控使用固定画面比例，仅缓存最近两种比例，避免切换视频源时持续占用显存
        if len(self.sessions) >= 2:
            self.sessions.popitem(last=False)
        options = self.ort.SessionOptions()
        options.enable_mem_pattern = False
        options.execution_mode = self.ort.ExecutionMode.ORT_SEQUENTIAL
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        options.log_severity_level = 3
        options.add_free_dimension_override_by_name("height", height)
        options.add_free_dimension_override_by_name("width", width)
        # 禁止运行时静默回到CPU，设备失败时由Fusion明确切换，页面才不会误报GPU
        options.add_session_config_entry("session.disable_cpu_ep_fallback", "1")
        providers = [("DmlExecutionProvider", {"device_id": str(index)})]
        session = self.ort.InferenceSession(str(GRAPH), sess_options=options, providers=providers)
        session.disable_fallback()
        if session.get_providers()[0] != "DmlExecutionProvider":
            raise RuntimeError("显卡未被实际启用")
        self.sessions[key] = session
        return session

    # tensor为本次摄像头输入，由检测服务已有的单线程队列串行调用
    def infer(self, tensor):
        height, width = tensor.shape[-2:]
        while self.cards:
            card = self.cards[0]
            try:
                session = self.session(card["index"], height, width)
                output = session.run(None, {"image": tensor})
                # 空列表和非有限值不能作为成功的显卡探测结果
                if len(output) != 2 or any(not a.size or not np.isfinite(a).all() for a in output):
                    raise RuntimeError("显卡输出无效")
                if self.card != card:
                    print("[demo] 已启用DirectML显卡", card["name"], flush=True)
                self.card = card
                return output
            except Exception as error:
                self.sessions.clear()
                self.cards.pop(0)
                self.card = None
                print("[demo] 显卡推理不可用，尝试下一设备", card["name"], type(error).__name__, flush=True)
        raise RuntimeError("没有能够完成推理的显卡")
