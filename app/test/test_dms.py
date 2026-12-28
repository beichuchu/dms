# 用临时目录与模拟数据回归检测、标注、增量准备和评估，不训练模型
import json
import multiprocessing.pool
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np
import yaml

POOL = multiprocessing.pool.ThreadPool
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "脚本"))

import calibrate_thresholds as calibration
import capture_webcam
import dms_api
import dms_eval
import label_server as labels
import prepare_incremental as incremental
import web_demo as api
from diagnose_scale import variant


# 用固定坐标和置信度构造模拟候选框，不经过模型推理
def candidate(name, left, p):
    return {"en": name, "x1": left, "x2": left + 50, "y1": 10, "y2": 70, "p": p}


# 生成可由OpenCV读取的纯色模拟图，色值用于区分样本
def encoded(value=0, suffix=".jpg"):
    image = np.full((90, 160, 3), value, np.uint8)
    return cv2.imencode(suffix, image)[1].tobytes()


class InferenceTests(unittest.TestCase):
    """回归运行配置、图像输入和交叉类别处理"""

    # 导入模块不应改变Python标准库的线程池
    def test_thread_pool(self):
        self.assertIs(multiprocessing.pool.ThreadPool, POOL)

    # 无效模型、阈值及损坏图片必须明确失败
    def test_invalid_parameters(self):
        with self.assertRaises(ValueError):
            api.detect(encoded(), "unknown")
        with self.assertRaises(ValueError):
            api.detect(encoded(), conf=float("nan"))
        with self.assertRaises(ValueError):
            api.detect(b"bad image")
        with self.assertRaises(FileNotFoundError):
            dms_api.DMSDetector("unknown")

    # 旧曲线只查询相同运行点，不用最优点代替
    def test_threshold_source(self):
        self.assertEqual(api.DEFAULT_WEIGHTS, "inc")
        self.assertEqual(api.CLASS_THR["phone"], 0.28)
        self.assertIsNone(api.CLASS_F1["phone"])
        self.assertEqual(api.CLASS_F1["drinking"], 0.8996)
        self.assertEqual(api.BEST_POINTS["drinking"]["conf"], 0.75)

    # 三个重叠候选中，手机不能只消除喝水框并留下与吸烟框的冲突
    def test_three_overlapping(self):
        boxes = [candidate("drinking", 10, .96), candidate("smoking", 40, .91), candidate("phone", 25, .50)]
        kept, n = api.deduplicate(boxes)
        self.assertEqual(n, 1)
        self.assertEqual([b["en"] for b in kept], ["drinking", "smoking"])

    # 手机优先规则仅适用于与喝水框的冲突
    def test_phone_priority(self):
        boxes = [candidate("drinking", 10, .96), candidate("phone", 25, .50)]
        kept, n = api.deduplicate(boxes)
        self.assertEqual((kept[0]["en"], n), ("phone", 1))
        # 同类重叠留给模型内部去重，相邻不同类别不应受优先级特例影响
        distinct = [candidate("phone", 10, .96), candidate("phone", 15, .90), candidate("drinking", 70, .85)]
        self.assertEqual(api.deduplicate(distinct), (distinct, 0))

    # 同一图片使用文件、内存字节和解码数组三种入口时应一致
    def test_input_consistency(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "模拟图片.jpg"
            raw = encoded()
            file.write_bytes(raw)
            detector = dms_api.DMSDetector()
            result = detector.detect_full(file)
            self.assertEqual((result["w"], result["h"], result["weights"]), (160, 90, "inc"))
            self.assertEqual(result["boxes"], detector.detect(raw))
            self.assertEqual(result["boxes"], detector.detect(cv2.imdecode(np.frombuffer(raw, np.uint8), 1)))

    # 横屏、竖屏及小尺寸输入均可补边到640像素
    def test_scale(self):
        for h, w in [(720, 1280), (1920, 1080), (1, 1)]:
            image = np.zeros((h, w, 3), np.uint8)
            self.assertEqual(variant(image, "B").shape, (640, 640, 3))


class FileTests(unittest.TestCase):
    """所有模拟输入、采集与导出均限制在测试临时目录"""

    # 使用临时任务，不访问使用者的图片和标签
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.images = self.root / "images"
        self.labels = self.root / "labels"
        self.images.mkdir()
        self.labels.mkdir()
        data = {"img_dir": str(self.images), "lbl_dir": str(self.labels)}
        self.enterContext(patch.object(labels, "get_dataset", return_value=data))
        self.data = data

    # 并发导入同名异扩展名图片，遗留的孤立标签也不能复用
    def test_import_collision(self):
        (self.labels / "frame.txt").write_text("旧标签", encoding="utf-8")
        with ThreadPoolExecutor(max_workers=2) as pool:
            jpg = pool.submit(labels.import_image, self.images, self.labels, "frame.jpg", encoded())
            png = pool.submit(labels.import_image, self.images, self.labels, "frame.png", encoded(0, ".png"))
        names = {jpg.result().stem, png.result().stem}
        self.assertEqual(names, {"frame_1", "frame_2"})
        self.assertEqual((self.labels / "frame.txt").read_text(encoding="utf-8"), "旧标签")

    # 旧目录已经存在冲突时，不允许读取或改写共享标签
    def test_old_collision(self):
        (self.images / "a.jpg").write_bytes(encoded())
        (self.images / "a.png").write_bytes(encoded(0, ".png"))
        label = self.labels / "a.txt"
        label.write_text("2 0.5 0.5 0.2 0.3", encoding="utf-8")
        with self.assertRaises(ValueError):
            labels.write_labels("demo", "a.jpg", [])
        with self.assertRaises(ValueError):
            labels.read_labels("demo", "a.png")
        self.assertTrue(label.read_text(encoding="utf-8").startswith("2 "))

    # 无效输入不应覆盖先前正确标签，明确提交空数组才清空
    def test_label_round_trip(self):
        (self.images / "a.jpg").write_bytes(encoded())
        box = {"cls": 2, "x": .2, "y": .3, "w": .4, "h": .5}
        self.assertEqual(labels.write_labels("demo", "a.jpg", [box]), 1)
        for invalid in [None, [{**box, "cls": 5}], [{**box, "x": .95}], [{**box, "h": 0}]]:
            with self.assertRaises(ValueError):
                labels.write_labels("demo", "a.jpg", invalid)
        saved = labels.read_labels("demo", "a.jpg")[0]
        for key in box:
            self.assertAlmostEqual(saved[key], box[key])
        self.assertEqual(labels.write_labels("demo", "a.jpg", []), 0)
        self.assertEqual(labels.read_labels("demo", "a.jpg"), [])

    # 六位小数宽高除以二时可能多出一位，贴边框反复保存后不应移动或越界
    def test_label_boundaries(self):
        (self.images / "a.jpg").write_bytes(encoded())
        path = self.labels / "a.txt"
        for corner in (0, 1):
            width, height = .909341, .918567
            box = {"cls": 2, "x": corner * (1 - width), "y": corner * (1 - height), "w": width, "h": height}
            labels.write_labels("demo", "a.jpg", [box])
            before = path.read_bytes()
            saved = labels.read_labels("demo", "a.jpg")[0]
            self.assertTrue(0 <= saved["x"] <= 1 - saved["w"])
            self.assertTrue(0 <= saved["y"] <= 1 - saved["h"])
            labels.write_labels("demo", "a.jpg", [saved])
            self.assertEqual(before, path.read_bytes())

    # task表示独立批次，value用于生成可区分的模拟图片
    def batch(self, task, value):
        folder = self.root / task
        images, marks = folder / "images", folder / "labels"
        images.mkdir(parents=True)
        marks.mkdir()
        (images / "相同图片名.jpg").write_bytes(encoded(value))
        (marks / "相同图片名.txt").write_text("" if not value else "1 0.5 0.5 0.4 0.6", encoding="utf-8")
        return {"img_dir": str(images), "lbl_dir": str(marks)}

    # 测试训练批次重复、独立留出、旧输出保护和配置指向
    def test_separate_batches(self):
        tasks = {"webcam:甲": self.batch("甲", 0), "标注:乙": self.batch("乙", 77)}
        dest = self.root / "新数据"
        with patch.object(incremental, "scan_datasets", return_value=tasks):
            incremental.prepare(["webcam:甲"], ["标注:乙"], dest)
            with self.assertRaises(FileExistsError):
                incremental.prepare(["webcam:甲"], ["标注:乙"], dest)
        self.assertEqual(len(list((dest / "images/train").glob("*.jpg"))), 3)
        self.assertEqual(len(list((dest / "labels/val").glob("*.txt"))), 1)
        config = yaml.safe_load((dest / "dataset_val.yaml").read_text(encoding="utf-8"))
        self.assertEqual(Path(config["path"]), dest)
        self.assertEqual(len(json.loads((dest / "manifest.json").read_text(encoding="utf-8"))), 2)

    # 缺标签、同一批次或跨划分重复图片都在写出前终止
    def test_bad_batches(self):
        tasks = {"甲": self.batch("甲", 0), "乙": self.batch("乙", 0)}
        dest = self.root / "无效输出"
        with patch.object(incremental, "scan_datasets", return_value=tasks):
            for train, val in [(["甲"], ["甲"]), (["甲"], ["乙"]), (["不存在"], ["乙"])]:
                with self.assertRaises(ValueError):
                    incremental.prepare(train, val, dest)
            (Path(tasks["乙"]["lbl_dir"]) / "相同图片名.txt").unlink()
            with self.assertRaisesRegex(ValueError, "缺少标签"):
                incremental.prepare(["甲"], ["乙"], dest)
        self.assertFalse(dest.exists())

    # 编码失败不计入已保存数，释放测试摄像头
    def test_capture_failure(self):
        source = self.enterContext(patch.object(cv2, "VideoCapture")).return_value
        source.read.return_value = (True, np.zeros((5, 5, 3), np.uint8))
        self.enterContext(patch.object(cv2, "imencode", return_value=(False, None)))
        self.enterContext(patch.object(capture_webcam, "CAPTURE_DIR", str(self.root)))
        self.enterContext(patch.object(sys, "argv", ["capture_webcam.py", "--n", "1"]))
        self.assertEqual(capture_webcam.main(), 1)
        source.release.assert_called_once()
        self.assertEqual(len(list(self.root.rglob("*.jpg"))), 0)


class EvaluationTests(unittest.TestCase):
    """模拟缺类和空集，验证评估脚本不会错配指标"""

    # 使用当前环境中的真实Metric结构承载模拟AP数据
    def test_class_indices(self):
        from ultralytics.utils.metrics import Metric
        for present in [[0, 1, 2, 3, 4], [1, 2], [2], []]:
            box = Metric()
            box.nc = 5
            box.ap_class_index = np.asarray(present, dtype=int)
            box.all_ap = np.array([[.91 - .1 * c] * 10 for c in present]).reshape(-1, 10)
            result = dms_eval.class_metrics(box, labels.CLASSES)
            for c, key in enumerate(labels.CLASSES):
                if c in present:
                    self.assertAlmostEqual(result[key][1], .91 - .1 * c)
                else:
                    self.assertIsNone(result[key])

    # 无正样本不报告F1，同一真实框不能重复匹配
    def test_one_to_one_matching(self):
        boxes = [{**candidate("phone", 10, .90), "cls": 2}] * 2
        counts = calibration.count_matches(boxes, [[2, 10, 10, 60, 70]], 2)
        self.assertEqual(counts.tolist(), [1, 1, 0])
        self.assertEqual(calibration.metrics([0, 0, 0]), [None, None, None])
        self.assertEqual(calibration.metrics([0, 0, 1]), [0, 0, 0])


if __name__ == "__main__":
    unittest.main()
