# 通过真实CPU推理和模拟输入验证双检测头、备用定位、兼容性与全精度回退
import json
import sys
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "脚本"))

import cpu_detector
import web_demo as api


class MonitorTests(unittest.TestCase):
    """检查便携推理入口和原五类接口能否在同一进程中交替使用"""

    # 用隔离端口和模拟画布检查尺寸、返回值、失效回退与灰度图的类别范围
    def test_segment_service(self):
        with api.ThreadingHTTPServer(("127.0.0.1", 0), api.Handler) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()

            # pixels为RGBA原始字节，mime表示传入格式
            def send(pixels, mime="application/octet-stream"):
                conn = HTTPConnection("127.0.0.1", server.server_port, timeout=12)
                try:
                    conn.request("POST", "/api/segment", pixels, {"Content-Type": mime})
                    response = conn.getresponse()
                    return response.status, response.read()
                finally:
                    conn.close()

            try:
                frame = np.full((162, 288, 4), 112, np.uint8)
                frame[:, :, 3] = 255
                raw = frame.tobytes()
                self.assertEqual(send(raw, "image/jpeg")[0], 400)
                self.assertEqual(send(raw[:-1])[0], 400)
                self.assertEqual(send(raw[:95 * 288 * 4])[0], 400)
                with patch.dict(api.os.environ, {"DMS_CPU_BACKEND": "torch"}):
                    self.assertEqual(send(raw)[0], 503)
                with patch.dict(api.os.environ, {"DMS_CPU_BACKEND": ""}):
                    with patch.object(api, "segment", side_effect=RuntimeError("模拟加速器不可用")):
                        self.assertEqual(send(raw)[0], 503)
                    if sys.platform == "win32" and sys.version_info[:2] == (3, 11):
                        status, mask = send(raw)
                        self.assertEqual(status, 200)
                        self.assertEqual(len(mask), 162 * 288)
                        self.assertLess(max(mask), 6)
            finally:
                server.shutdown()
                thread.join()

    # 用不同画幅的模拟黑帧核对补边、输出尺寸、分类阈值和备用人脸定位
    def test_camera_inputs(self):
        for h, w in [(360, 640), (512, 512), (384, 256)]:
            image = np.zeros((h, w, 3), np.uint8)
            enhanced = api.detect(image, supplement=True, locate=True, device="cpu")
            self.assertEqual((enhanced["w"], enhanced["h"]), (w, h))
            self.assertEqual(enhanced["locations"], [])
            self.assertEqual(enhanced["boxes"], [])
            self.assertEqual(enhanced["candidates"], [])
            self.assertTrue(enhanced["supplement"])
            self.assertIn(enhanced["backend"], {"OpenVINO FP32", "PyTorch"})
            self.assertEqual(enhanced["thr"], api.CLASS_THR)

    # 附加模型按需返回结果，与独立页面的原始五类输出隔离
    def test_cover(self):
        image = np.zeros((360, 640, 3), np.uint8)
        result = api.detect(image, supplement=True, cover=True, device="cpu")
        self.assertTrue(result["coverReady"])
        self.assertEqual(result["covers"], [])
        self.assertNotIn("locations", result)
        self.assertNotIn("covers", api.detect(image, supplement=True, device="cpu"))
        with patch.object(api, "_cover", None), patch.object(api, "COVER_DIR", "missing-mask-model"):
            fallback = api.detect(image, supplement=True, locate=True, cover=True, device="cpu")
            self.assertFalse(fallback["coverReady"])
            self.assertEqual(fallback["locations"], [])
            self.assertEqual(fallback["boxes"], result["boxes"])

    # 复用请求时不允许后一次推理更改已经返回的坐标或类别
    def test_buffer_reuse(self):
        image = np.zeros((360, 640, 3), np.uint8)
        engine = api.detect(image, supplement=True, device="cpu")
        if engine["backend"] != "OpenVINO FP32":
            self.skipTest("当前未启用OpenVINO")
        # 仅在这个内存隔离测试中取出低分候选，纯黑帧在正式阈值下应当没有检测框
        first = api._executor.submit(api._cpu.predict, image, 0, 0, .7).result()
        snapshots = [item.boxes.data.clone() for item in first]
        self.assertTrue(any(t.numel() for t in snapshots))
        api._executor.submit(api._cpu.predict, 255 - image, 0, 0, .7).result()
        for result, expected in zip(first, snapshots):
            self.assertTrue(result.boxes.data.equal(expected))

    # 开关补充检测不应污染标准响应，原始类阈值不能随候选下限改变
    def test_switching(self):
        image = np.full((270, 480, 3), 120, np.uint8)
        with patch.object(api, "_cpu", False):
            enhance = api.detect(image, device="cpu", supplement=True)
            strict = api.detect(image, device="cpu")
            custom = api.detect(image, device="cpu", strict=False, supplement=True)
            self.assertTrue(enhance["supplement"])
            self.assertEqual(enhance["backend"], "PyTorch")
            self.assertEqual(enhance["boxes"], strict["boxes"])
            self.assertNotIn("locations", enhance)
            self.assertNotIn("candidates", strict)
            self.assertNotIn("candidates", custom)
            self.assertFalse(api._heads["inc"].enabled)
            self.assertIsNone(api._heads["inc"].prediction)
        for key, threshold in api.HEAD_THR.items():
            self.assertLess(threshold, api.CLASS_THR[key])

    # CPU模型文件指纹与主权重和补充头绑定，校验失败时回退到未转换的权重
    def test_inconsistent_graph(self):
        expected = json.loads(cpu_detector.MANIFEST.read_text(encoding="utf-8"))
        self.assertEqual(cpu_detector.fingerprints(cpu_detector.SOURCES), expected["sha256"])
        self.assertEqual(expected["precision"], "FP32")
        with patch.object(cpu_detector, "fingerprints", return_value={}):
            with self.assertRaisesRegex(ValueError, "已更改"):
                cpu_detector.CpuDetector()
            with patch.object(api, "_cpu", None):
                result = api.detect(np.zeros((180, 320, 3), np.uint8), device="cpu", supplement=True)
                self.assertEqual(result["backend"], "PyTorch")
                self.assertTrue(result["supplement"])
                self.assertIs(api._cpu, False)

    # 独立检测头或补充定位文件出错时仍能使用原五类检测，前台能看到降级标记
    def test_optional_models(self):
        image = np.zeros((360, 640, 3), np.uint8)
        with patch.dict(api._models, clear=True), patch.dict(api._heads, clear=True), patch.object(api, "_cpu", False):
            with patch.object(api, "BehaviorHead", side_effect=ValueError("模拟权重不匹配")):
                with patch.object(api, "_locator", None), patch.object(api, "FACE_MODEL", "missing-simulated.onnx"):
                    result = api.detect(image, supplement=True, locate=True, device="cpu")
                    self.assertFalse(result["supplement"])
                    self.assertEqual(result["locations"], [])
                    self.assertFalse(result["locatorReady"])
                    self.assertIs(api._locator, False)
                    self.assertEqual(api.detect(image, device="cpu")["boxes"], result["boxes"])

    # 含空格的中文路径必须能加载真实模型，输入黑帧时允许没有人脸
    def test_locator_chinese_path(self):
        image = np.zeros((360, 640, 3), np.uint8)
        with tempfile.TemporaryDirectory(prefix="迁移 检查") as folder:
            model = Path(folder) / "人脸 定位.onnx"
            model.write_bytes(Path(api.FACE_MODEL).read_bytes())
            with patch.object(api, "_locator", None), patch.object(api, "FACE_MODEL", str(model)):
                result = api.inspect_face(image, True, False)
                self.assertTrue(result["locatorReady"])
                self.assertEqual(result["locations"], [])

    # YuNet返回的左右嘴角采用原始图像宽高分别归一化，不能将坐标轴或嘴角次序颠倒
    def test_mouth_location(self):
        image = np.zeros((180, 320, 3), np.uint8)
        face = np.array([[110, 35, 100, 100, 130, 60, 190, 60, 160, 90, 140, 112, 180, 118, .88]])
        with patch.object(api, "_locator") as locator:
            locator.detect.return_value = (1, face)
            result = api.face_locations(image)
            locator.setInputSize.assert_called_once_with((320, 180))
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["x"], .5)
        self.assertEqual(result[0]["eyes"], [{"x": 130 / 320, "y": 60 / 180}, {"x": 190 / 320, "y": 60 / 180}])
        self.assertEqual(result[0]["mouth"], {"x": .5, "y": 115 / 180, "size": 70 / 320})
        self.assertFalse(result[0]["down"])

    # 模拟五点检测的几何关系，核对同一路径在偏航、低分和没有鼻尖下移时不触发
    def test_downward_clue(self):
        row = [0, 0, 100, 110, 29, 51, 71, 51, 50, 78, 34, 88, 66, 88, .89]
        self.assertTrue(api.downward_clue(row))
        for field, value in [(9, 66), (8, 76), (5, 20), (7, 20), (14, .77), (2, 40), (3, 150)]:
            altered = row.copy()
            altered[field] = value
            self.assertFalse(api.downward_clue(altered))


if __name__ == "__main__":
    unittest.main()
