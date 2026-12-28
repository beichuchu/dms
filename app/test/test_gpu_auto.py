# 用模拟显卡故障和实际CPU推理检查多设备选择及同帧回退
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "脚本"))

import gpu_detector
import web_demo as api


class AutoDeviceTests(unittest.TestCase):
    """测试不依赖特定品牌显卡，真实设备另由便携版自检验证"""

    # 显卡计算图和两份原始权重必须对应同一版本
    def test_sources(self):
        meta = json.loads(gpu_detector.MANIFEST.read_text(encoding="utf-8"))
        sources = [*gpu_detector.SOURCES[:2], gpu_detector.GRAPH]
        self.assertEqual(gpu_detector.fingerprints(sources), meta["sha256"])
        self.assertEqual(meta["precision"], "FP32")

    # 首选卡驱动出错、另一块卡输出异常时，仍用原始图像在下一块卡重试
    def test_next_card(self):
        engine = gpu_detector.GpuDetector.__new__(gpu_detector.GpuDetector)
        engine.cards = [{"index": i, "name": f"模拟显卡{i}"} for i in (2, 0, 1)]
        engine.card = engine.cards[0]
        engine.sessions = {}
        device = Mock()
        engine.session = Mock(return_value=device)
        image = np.zeros((1, 3, 32, 32), np.float32)
        valid = [np.ones((1, 9, 21)), np.ones((1, 6, 21))]
        device.run.side_effect = [RuntimeError("模拟显卡丢失"), [np.array([np.nan]), valid[1]], valid]
        self.assertIs(engine.infer(image), valid)
        self.assertEqual(engine.card["index"], 1)
        self.assertEqual([c.args[0] for c in engine.session.call_args_list], [2, 0, 1])
        self.assertTrue(all(c.args[1]["image"] is image for c in device.run.call_args_list))

    # 无可用显卡时，同一帧切回CPU并更新状态，后续帧不重复初始化失败的设备
    def test_cpu_fallback(self):
        image = np.zeros((360, 640, 3), np.uint8)
        with patch.dict(api.os.environ, {"DMS_DEVICE": "auto", "DMS_CPU_BACKEND": ""}), \
                patch.object(api, "DEVICE", "cpu"), patch.object(api, "_gpu", None), \
                patch.object(api, "_active", {}), patch.object(gpu_detector, "adapters", return_value=[]) as cards:
            first = api.detect(image, supplement=True)
            self.assertEqual(first["device"], "cpu")
            self.assertEqual(api._active["deviceName"], "CPU")
            self.assertTrue(first["supplement"])
            self.assertEqual(api.detect(image, supplement=True)["boxes"], first["boxes"])
            cards.assert_called_once()

    # 模拟监控过程中显卡运行失败，CPU继续处理本帧并保留补充检测头
    def test_running_failure(self):
        image = np.zeros((360, 640, 3), np.uint8)
        card = Mock()
        card.predict.side_effect = RuntimeError("模拟驱动重置")
        with patch.dict(api.os.environ, {"DMS_DEVICE": "auto", "DMS_CPU_BACKEND": ""}), \
                patch.object(api, "DEVICE", "cpu"), patch.object(api, "_gpu", card), \
                patch.object(api, "_active", {"device": "dml:0"}):
            result = api.detect(image, supplement=True)
            self.assertTrue(result["supplement"])
            self.assertEqual(api._active["device"], "cpu")
            self.assertIs(api._gpu, False)
            self.assertIs(card.predict.call_args.args[0], image)


if __name__ == "__main__":
    unittest.main()
