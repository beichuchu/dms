# 为Fusion和采集页面提供本机单帧检测、阈值查询和图片采集接口
import json
import math
import os
import re
import sys
import threading
import concurrent.futures
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, urlsplit
from uuid import uuid4

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("YOLO_CONFIG_DIR", os.path.join(BASE, "Ultralytics"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import cv2  # noqa: E402
import numpy as np  # noqa: E402
import torch  # noqa: E402
from ultralytics import YOLO  # noqa: E402
from behavior_head import BehaviorHead, WEIGHTS as HEAD_WEIGHTS
from cpu_detector import CpuDetector, CpuSegmenter, MANIFEST
from gpu_detector import GpuDetector
from cover_detector import CoverDetector

PORT = int(os.environ.get("DMS_PORT", "8000"))
HOST = "127.0.0.1"
WEB_DIR = os.path.join(BASE, "web")

DEFAULT_WEIGHTS = "inc"
WEIGHTS = {
    "baseline": ("基线CIoU", os.path.join(BASE, "weights", "baseline_yolov8s.pt")),
    "wiou": ("WIoU v3", os.path.join(BASE, "weights", "wiou_yolov8s.pt")),
    "inc": ("增量微调", os.path.join(BASE, "weights", "inc_yolov8s.pt"))
}
NAMES_CN = {
    "smoking": "吸烟", "drinking": "喝水", "phone": "玩手机",
    "hands_off": "双手离盘", "seatbelt": "安全带",
}

THRESH_JSON = os.path.join(BASE, "训练", "results", "thresholds.json")
# 保留已有人工选定的运行阈值，旧文件未登记权重，曲线仅供核对原始实验
CLASS_THR = {}
CLASS_F1 = {}
BEST_POINTS = {}
if os.path.exists(THRESH_JSON):
    with open(THRESH_JSON, encoding="utf-8") as file:
        threshold_data = json.load(file)
    for name, item in threshold_data["classes"].items():
        adopted = float(item["best_conf"])
        CLASS_THR[name] = adopted
        # 原曲线不包含的点返回空值，不能把其他阈值下的最优F1当作实测值
        curve = item.get("curve", [])
        CLASS_F1[name] = next((row[3] for row in curve if row[0] == adopted), None)
        if curve:
            best = max(curve, key=lambda row: row[3])
            BEST_POINTS[name] = {"conf": best[0], "p": best[1], "r": best[2], "f1": best[3]}

CAPTURE_DIR = os.path.join(BASE, "数据集", "webcam")

DEVICE = 0 if torch.cuda.is_available() and os.environ.get("DMS_DEVICE") != "cpu" else "cpu"
MAX_AREA = 0.55
MAX_ASPECT = 6.0     # 框的长宽比上限（超出视为背景误激活）
DEDUP_IOU = 0.45     # 跨类别冲突时优先高置信度，手机与喝水的特例见下方
HALF = DEVICE != "cpu"

_lock = threading.Lock()
_models = {}
_heads = {}
_locator = None
_cover = None
_cpu = None
_gpu = None
_cuda_failed = False
_active = {"device": "cpu", "deviceName": "CPU", "backend": "未预热"}
_torch_threads = None
COVER_DIR = os.path.join(BASE, "weights", "aizoo")
FACE_MODEL = os.path.join(BASE, "weights", "face_detection_yunet_2023mar.onnx")
# 下列阈值只产生待复核候选，需由页面结合取图时的驾驶员口部和多帧证据确认
CANDIDATE_THR = {"smoking": 0.28, "drinking": 0.36}
# 专项头仅提供候选，低分端面还须经过前台的口部几何和连续多帧复核
HEAD_THR = {"smoking": 0.18, "drinking": 0.14}
# 固定单线程做推理：ThreadingHTTPServer 每请求一个新线程，会让 ATen/OpenMP 线程池反复重建，实测慢 5 倍
_executor = concurrent.futures.ThreadPoolExecutor(max_workers=1, thread_name_prefix="infer")
# 同一张图的口罩和补充人脸位置检查可与YOLO并行，OpenCV网络各自固定在同一个线程
_view_executor = concurrent.futures.ThreadPoolExecutor(max_workers=1, thread_name_prefix="view")
# 分割输入来自同一台电脑的网页，只在这个线程内创建和复用模型，不写入磁盘
_segment_executor = concurrent.futures.ThreadPoolExecutor(max_workers=1, thread_name_prefix="segment")
_segment = None


# rgba是网页发送的无损画布，如本机不支持加速则交还网页按原方式处理
def segment(rgba):
    global _segment
    if _segment is None:
        _segment = CpuSegmenter()
    return _segment.predict(rgba)


# img为当前解码帧，仅在页面请求时检查locate人脸位置或cover口鼻遮挡
def inspect_face(img, locate, cover):
    global _cover
    results = {}
    if locate:
        try:
            results["locations"] = face_locations(img)
            # 未检测到人脸时也会返回空列表，单独标记本次是否成功执行定位
            results["locatorReady"] = _locator is not False
        except cv2.error:
            results["locations"] = []
            results["locatorReady"] = False
    if cover:
        try:
            if _cover is None:
                _cover = CoverDetector(COVER_DIR)
            results["covers"] = _cover.detect(img) if _cover else []
        except (OSError, cv2.error, ValueError, AttributeError):
            # 口罩模型不可用时仍保留原有分割检查和行为识别
            print("[demo] 口罩复核不可用，请检查AIZOO模型文件和OpenCV", flush=True)
            _cover = False
            results["covers"] = []
        results["coverReady"] = _cover is not False
    return results


# row为YuNet的单张人脸检测结果，检查眼鼻口在脸框中的投影是否一致指向深度低头
def downward_clue(row):
    x, y, width, height = row[:4]
    # 排除小脸、侧倾和不可靠的人脸框，避免将偏航或侧倾直接解释为俯视
    if row[14] < 0.82 or width < 44 or not 0.82 < height / width < 1.29:
        return False
    dx, dy = row[6] - row[4], row[7] - row[5]
    span = math.hypot(dx, dy)
    if span < 12 or abs(math.degrees(math.atan2(dy, dx))) >= 24:
        return False
    eye_x, eye_y = (row[4] + row[6]) / 2, (row[5] + row[7]) / 2
    nose_x, nose_y = row[8] - eye_x, row[9] - eye_y
    mouth_x, mouth_y = (row[10] + row[12]) / 2 - eye_x, (row[11] + row[13]) / 2 - eye_y
    # 沿眼线的法向投影，检查鼻尖横向偏移和眼口距离
    distance = (dx * mouth_y - dy * mouth_x) / span
    if abs(dx * nose_x + dy * nose_y) >= 0.26 * span * span or not 0.60 < distance / span < 1.30:
        return False
    eye = 0.5 + (dx * (eye_y - y - height / 2) - dy * (eye_x - x - width / 2)) / (span * height)
    lips = eye + distance / height
    nose = (dx * nose_y - dy * nose_x) / (span * distance)
    mouth_span = math.hypot(row[10] - row[12], row[11] - row[13]) / span
    # 仅提供辅助线索，不把五个点换算成具体角度，也不推测眼睛开合
    return eye >= 0.425 and nose >= 0.645 and lips >= 0.745 and mouth_span <= 0.845


# 在网页暂时缺少完整关键点时补充脸和口部位置，不计算身份或眼睛开合
def face_locations(img):
    global _locator
    h, w = img.shape[:2]
    if _locator is None:
        try:
            # Windows下OpenCV直接打开中文路径可能失败，交由Python读入模型后用内存接口初始化
            with open(FACE_MODEL, "rb") as file:
                _locator = cv2.FaceDetectorYN.create("onnx", file.read(), b"", (w, h), 0.75, 0.35, 64)
        except (OSError, cv2.error, AttributeError, TypeError):
            # 补充定位失败不能中断主模型；无中央驾驶员位置时交由前台暂停归属
            print("[demo] 补充人脸定位不可用，请检查YuNet文件与OpenCV环境", flush=True)
            _locator = False
    if _locator is False:
        return []
    _locator.setInputSize((w, h))
    _, faces = _locator.detect(img)
    if faces is None:
        return []
    positions = []
    for row in faces.tolist():
        # YuNet按左右嘴角给出坐标，用人脸框宽度估计双眼外角间距
        mouth = {"x": (row[10] + row[12]) / (2 * w), "y": (row[11] + row[13]) / (2 * h),
                 "size": max(row[2] * 0.60, row[3] * 0.70) / w}
        # 眼睛中心用于复核遮挡，深度低头标志需由网页核对中央归属和连续命中
        eyes = [{"x": row[4] / w, "y": row[5] / h}, {"x": row[6] / w, "y": row[7] / h}]
        positions.append({"x": (row[0] + row[2] / 2) / w, "mouth": mouth, "eyes": eyes,
                          "p": row[14], "down": downward_clue(row)})
    return positions


# 根据key加载权重并缓存，禁止无效名称悄悄回退到其他模型
def get_model(key):
    if key not in WEIGHTS:
        raise ValueError("未知权重名称: %s" % key)
    if key not in _models:
        path = WEIGHTS[key][1]
        if not os.path.exists(path):
            raise FileNotFoundError(path)
        m = YOLO(path)
        if key == DEFAULT_WEIGHTS and HEAD_WEIGHTS.is_file():
            try:
                _heads[key] = BehaviorHead(m, path)
            except Exception as error:
                # 主权重更新后，旧检测头的特征不再匹配，继续保留原五类检测能力
                print("[demo] 烟饮补充头不可用，保留原模型", type(error).__name__, flush=True)
        _models[key] = m
    return _models[key]


# boxes为按置信度降序排列的候选框，返回保留列表和被过滤的数量
def deduplicate(boxes):
    kept = []
    for box in boxes:
        conflicts = []
        for other in kept:
            if other["en"] == box["en"]:
                continue
            width = min(box["x2"], other["x2"]) - max(box["x1"], other["x1"])
            height = min(box["y2"], other["y2"]) - max(box["y1"], other["y1"])
            if width <= 0 or height <= 0:
                continue
            inter = width * height
            area = (box["x2"] - box["x1"]) * (box["y2"] - box["y1"])
            other_area = (other["x2"] - other["x1"]) * (other["y2"] - other["y1"])
            if inter / (area + other_area - inter) >= DEDUP_IOU:
                conflicts.append(other)

        # 只有全部冲突框都是喝水时，才允许手机框整体替换，避免提前删除后又与第三类冲突
        if conflicts:
            if box["en"] != "phone" or any(item["en"] != "drinking" for item in conflicts):
                continue
            kept = [item for item in kept if item not in conflicts]
        kept.append(box)
    return kept, len(boxes) - len(kept)


# jpeg可传入编码图像或BGR数组，key选择权重，conf和iou控制置信度和模型内部去重
# strict、filt、dedup依次控制分类阈值、退化框过滤与跨类去重
# device默认自动选择，imgsz为推理边长，locate和cover分别请求补充定位与口罩复核
# supplement仅用于Fusion的增强模式，保留原来的严格检测结果供其他调用方使用
def detect(jpeg, key=DEFAULT_WEIGHTS, conf=0.35, iou=0.7, strict=True, filt=True, dedup=True,
           imgsz=640, device="auto", supplement=False, locate=False, cover=False):
    if key not in WEIGHTS:
        raise ValueError("未知权重名称: %s" % key)
    if not 0 <= conf <= 1 or not 0 <= iou <= 1:
        raise ValueError("conf和iou必须介于0与1之间")
    if isinstance(jpeg, np.ndarray):
        img = jpeg
    else:
        buf = np.frombuffer(jpeg, dtype=np.uint8)
        img = cv2.imdecode(buf, cv2.IMREAD_COLOR) if buf.size else None
    if img is None or not img.size:
        raise ValueError("图像解码失败")

    # 严格模式：先降到最低阈值出候选，再按每类运行阈值逐个过滤
    floor = conf
    if strict and CLASS_THR:
        floor = min([conf] + list(CLASS_THR.values()))
    enhanced = supplement and strict and key == DEFAULT_WEIGHTS
    if enhanced:
        floor = min(floor, min(CANDIDATE_THR.values()))

    # target为PyTorch实际执行设备，保留独立评估时显式传入的设备选项
    def _torch_predict(target):
        model = get_model(key)
        head = _heads.get(key)
        if head:
            head.enabled = enhanced
            head.prediction = None
        try:
            results = model.predict(img, imgsz=imgsz, conf=floor, iou=iou,
                                    verbose=False, device=target, half=HALF and str(target) != "cpu")
            extra = head.decode(results, min(HEAD_THR.values()), iou)[0] if head and enhanced else None
            if str(target) == "cpu":
                return results[0], extra, "PyTorch", "cpu", "CPU"
            index = results[0].boxes.data.device.index
            if results[0].boxes.data.is_cuda:
                return results[0], extra, "PyTorch CUDA", f"cuda:{index}", torch.cuda.get_device_name(index)
            return results[0], extra, "PyTorch", str(results[0].boxes.data.device), str(results[0].boxes.data.device)
        finally:
            if head:
                head.enabled = False
                head.prediction = None

    def _run():
        global _cpu, _gpu, _torch_threads, _cuda_failed
        with _lock:
            automatic = device in (None, "auto")
            # 便携版不依赖CUDA工具包，开发环境原先能用CUDA时仍优先使用原模型
            prefer_gpu = automatic and os.environ.get("DMS_DEVICE") != "cpu" and os.environ.get("DMS_CPU_BACKEND") != "torch"
            if prefer_gpu and DEVICE != "cpu" and not _cuda_failed:
                try:
                    return _torch_predict(DEVICE)
                except Exception as error:
                    _cuda_failed = True
                    _heads.pop(key, None)
                    _models.pop(key, None)
                    print("[demo] CUDA推理失败，改用备用设备", type(error).__name__, flush=True)
            if prefer_gpu and key == DEFAULT_WEIGHTS and imgsz == 640 and _gpu is not False:
                try:
                    if _gpu is None:
                        _gpu = GpuDetector()
                    # GPU计算完成后仅在CPU对少量框去重，避免占用所有处理器线程
                    if _torch_threads is None:
                        _torch_threads = torch.get_num_threads()
                        torch.set_num_threads(1)
                    primary, extra = _gpu.predict(img, floor, min(HEAD_THR.values()), iou)
                    card = _gpu.card
                    return primary, extra, "DirectML FP32", f"dml:{card['index']}", card["name"]
                except Exception as error:
                    _gpu = False
                    print("[demo] DirectML不可用，自动改用CPU", type(error).__name__, flush=True)
            target = "cpu" if automatic else device
            # 仅在Fusion的标准CPU请求上启用加速，不改变基线评估和采集接口
            if enhanced and str(target) == "cpu" and imgsz == 640 and _cpu is not False:
                if _cpu is None and (os.environ.get("DMS_CPU_BACKEND") == "torch" or not MANIFEST.is_file()):
                    _cpu = False
                if _cpu is not False:
                    try:
                        if _cpu is None:
                            _cpu = CpuDetector()
                        # 此路径的PyTorch只处理少量候选框，避免启用额外线程抢占浏览器和CPU推理
                        if _torch_threads is None:
                            _torch_threads = torch.get_num_threads()
                            torch.set_num_threads(1)
                        primary, extra = _cpu.predict(img, floor, min(HEAD_THR.values()), iou)
                    except Exception as error:
                        # 环境不支持或模型已更新时，整次请求重新使用原推理流程
                        print("[demo] CPU加速不可用，改用PyTorch", type(error).__name__, flush=True)
                        _cpu = False
                    else:
                        return primary, extra, "OpenVINO FP32", "cpu", "CPU"
            # 返回原PyTorch模型时恢复其完整推理线程数
            if _torch_threads is not None:
                torch.set_num_threads(_torch_threads)
                _torch_threads = None
            return _torch_predict(target)

    t0 = time.perf_counter()
    # 只读取这次请求的图像，先后完成的两个任务必须共同返回，不能与其他请求交叉
    view = _view_executor.submit(inspect_face, img, locate, cover) if enhanced and (locate or cover) else None
    res, extra, backend, used, name = _executor.submit(_run).result()
    checks = view.result() if view is not None else {}
    ms = (time.perf_counter() - t0) * 1000

    h, w = img.shape[:2]
    thresholds = CLASS_THR if strict else {}
    boxes, dropped = filter_boxes(res, w, h, conf, thresholds, filt, dedup)
    out = {"ms": round(ms, 1), "w": w, "h": h, "boxes": boxes,
           "weights": key, "strict": strict, "thr": CLASS_THR, "dropped": dropped}
    if enhanced:
        status = {"backend": backend, "device": used, "deviceName": name}
        out.update(status)
        if device in (None, "auto"):
            _active.update(status)
        # 弱候选不得改变主模型的分类阈值或挤掉已确认的其他类别
        weak = filter_boxes(res, w, h, conf, {**CLASS_THR, **CANDIDATE_THR}, filt, dedup)[0]
        candidates = []
        for box in weak:
            name = box["en"]
            if name in CANDIDATE_THR and box["p"] < CLASS_THR[name]:
                candidates.append({**box, "source": "inc"})
        if extra is not None:
            for box in filter_boxes(extra, w, h, conf, HEAD_THR, filt, dedup)[0]:
                candidates.append({**box, "source": "head"})
        out["candidates"] = candidates
        out["supplement"] = extra is not None
        out.update(checks)
    return out


# res为推理结果，w和h为原图大小，thresholds指定各类实际阈值，空字典统一使用conf
# 标定与实时检测共用同一套面积、长宽比过滤和跨类别去重规则
def filter_boxes(res, w, h, conf, thresholds, filt=True, dedup=True):
    boxes = []
    dropped = 0
    if res.boxes is not None and len(res.boxes):
        xyxy = res.boxes.xyxy.cpu().numpy()
        cls = res.boxes.cls.cpu().numpy().astype(int)
        cfs = res.boxes.conf.cpu().numpy()
        names = res.names
        for (x1, y1, x2, y2), c, p in zip(xyxy, cls, cfs):
            en = names[int(c)]
            thr = thresholds.get(en, conf)
            if float(p) < thr:
                continue
            bw, bh = float(x2 - x1), float(y2 - y1)
            if filt:
                area_ratio = (bw * bh) / max(w * h, 1)
                ar = bw / max(bh, 1e-6)
                # 退化大框/极端长宽比：实测这类框几乎都是背景误激活
                if area_ratio > MAX_AREA or ar > MAX_ASPECT or ar < 1.0 / MAX_ASPECT:
                    dropped += 1
                    continue
            boxes.append({
                "x1": round(float(x1), 1), "y1": round(float(y1), 1),
                "x2": round(float(x2), 1), "y2": round(float(y2), 1),
                "cls": int(c), "en": en, "cn": NAMES_CN.get(en, en),
                "p": round(float(p), 3), "thr": round(float(thr), 2)
            })
    boxes.sort(key=lambda b: -b["p"])
    if dedup and len(boxes) > 1:
        boxes, removed = deduplicate(boxes)
        dropped += removed
    return boxes, dropped


class Handler(BaseHTTPRequestHandler):
    """仅在本机环回地址响应检测和采集请求"""

    server_version = "dms-demo/1.0"

    def log_message(self, *a):       # 静音，别刷屏
        pass

    def _send(self, code, body, ctype="application/json; charset=utf-8"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/api/thresholds":
            return self._send(200, json.dumps(
                {"thr": CLASS_THR, "f1": CLASS_F1, "curve_best": BEST_POINTS,
                 "curve_weights": None, "runtime_f1": None,
                 "note": "f1仅对应历史曲线中相同阈值的点，原权重未确认，当前运行效果未在该曲线上验证"},
                ensure_ascii=False).encode())
        if path in ("/", "/index.html"):
            fp = os.path.join(WEB_DIR, "index.html")
            if not os.path.exists(fp):
                return self._send(404, b"index.html missing", "text/plain; charset=utf-8")
            with open(fp, "rb") as f:
                return self._send(200, f.read(), "text/html; charset=utf-8")
        if path == "/api/weights":
            data = {k: {"label": v[0], "ok": os.path.exists(v[1])} for k, v in WEIGHTS.items()}
            return self._send(200, json.dumps({"weights": data, **_active, "default": DEFAULT_WEIGHTS}).encode())
        return self._send(404, b"not found", "text/plain; charset=utf-8")

    def _handle_capture(self):
        # 仅在采集页明确发出保存请求时写入数据集，普通推理不保存图片
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if n <= 0 or n > 8 * 1024 * 1024:
                return self._send(400, b'{"error":"invalid body size"}')
            body = self.rfile.read(n)
            if not body.startswith(b"\xff\xd8") or cv2.imdecode(np.frombuffer(body, np.uint8), 1) is None:
                return self._send(400, b'{"error":"invalid JPEG"}')
            q = dict(parse_qsl(urlsplit(self.path).query))
            tag = q.get("tag", "").strip() or "unsorted"
            batch = q.get("batch", "").strip()
            if not batch:
                batch = time.strftime("%Y%m%d_%H%M%S_") + uuid4().hex[:10]
            # 每次采集一个独立文件夹：数据集/webcam/<批次>_<tag>/{images,labels}
            safe = lambda s: re.sub(r"[^\w\u4e00-\u9fa5.-]+", "_", s)[:48] or "x"
            tag, batch = safe(tag), safe(batch)
            task = os.path.join(CAPTURE_DIR, "%s_%s" % (batch, tag))
            d = os.path.join(task, "images")
            os.makedirs(d, exist_ok=True)
            os.makedirs(os.path.join(task, "labels"), exist_ok=True)
            fn = time.strftime("%H%M%S_") + str(time.time_ns()) + "_" + uuid4().hex[:8] + ".jpg"
            with open(os.path.join(d, fn), "xb") as f:
                f.write(body)
            print("采集批次=%s 文件=%s 大小=%d字节" % (os.path.basename(task), fn, len(body)), flush=True)
            return self._send(200, json.dumps({
                "ok": True, "tag": tag, "batch": batch, "file": fn,
                "dir": os.path.relpath(d, BASE).replace("\\", "/"),
            }, ensure_ascii=False).encode())
        except Exception as e:  # noqa: BLE001
            return self._send(500, json.dumps({"error": str(e)}).encode())

    def do_POST(self):
        path = self.path.split("?")[0]
        if path == "/api/identity":
            if self.client_address[0] not in ("127.0.0.1", "::1") or self.headers.get("Origin") or self.headers.get("X-DMS-Local") != "1":
                return self._send(403, b'{"error":"local proxy required"}')
            try:
                from driver_identity import inspect_jpeg
                n=int(self.headers.get("Content-Length","0"))
                if self.headers.get_content_type() != "image/jpeg" or not 2 <= n <= 2*1024*1024:
                    raise ValueError()
                data=self.rfile.read(n)
                if len(data)!=n:
                    raise ValueError()
                result=inspect_jpeg(data)
                return self._send(200,json.dumps(result,allow_nan=False).encode())
            except ValueError:
                return self._send(400,b'{"error":"invalid image"}')
            except Exception:
                return self._send(503,b'{"error":"identity unavailable"}')
        if path == "/api/capture":
            return self._handle_capture()
        if path == "/api/segment":
            length = self.headers.get("Content-Length", "")
            # 固定宽度288，每像素四个字节，限制请求尺寸并阻止误传JPEG
            if self.headers.get_content_type() != "application/octet-stream" or not length.isdecimal():
                return self._send(400, b'{"error":"invalid RGBA request"}')
            size = int(length) if len(length) <= 7 else 0
            rows, remainder = divmod(size, 288 * 4)
            if remainder or not 96 <= rows <= 768:
                return self._send(400, b'{"error":"invalid RGBA size"}')
            pixels = self.rfile.read(size)
            if len(pixels) != size:
                return self._send(400, b'{"error":"incomplete frame"}')
            if os.environ.get("DMS_CPU_BACKEND") == "torch":
                return self._send(503, b'{"error":"use browser"}')
            try:
                classes = _segment_executor.submit(segment, pixels).result()
            except Exception as error:
                print(f"本机分割未能运行，交给浏览器处理（{type(error).__name__}）", flush=True)
                return self._send(503, b'{"error":"use browser"}')
            return self._send(200, classes, "application/octet-stream")
        if path != "/api/detect":
            return self._send(404, b"not found", "text/plain; charset=utf-8")
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if n <= 0 or n > 8 * 1024 * 1024:
                return self._send(400, b'{"error":"invalid body size"}')
            jpeg = self.rfile.read(n)
            q = dict(parse_qsl(urlsplit(self.path).query, keep_blank_values=True))
            for field in ("strict", "filt", "dedup", "supplement", "locate", "cover"):
                if q.get(field, "1") not in ("0", "1"):
                    raise ValueError(field + "只接受0或1")
            out = detect(jpeg, q.get("w", DEFAULT_WEIGHTS),
                         float(q.get("conf", "0.35")), float(q.get("iou", "0.7")),
                         strict=(q.get("strict", "1") == "1"),
                         filt=(q.get("filt", "1") == "1"),
                         dedup=(q.get("dedup", "1") == "1"),
                         supplement=(q.get("supplement", "0") == "1"),
                         locate=(q.get("locate", "0") == "1"), cover=(q.get("cover", "0") == "1"))
            return self._send(200, json.dumps(out).encode())
        except ValueError as error:
            return self._send(400, json.dumps({"error": str(error)}).encode())
        except Exception as e:  # noqa: BLE001
            msg = json.dumps({"error": "%s: %s" % (type(e).__name__, e)}).encode()
            return self._send(500, msg)


def main():
    # 限制OpenCV与主推理线程池的竞争
    cv2.setNumThreads(2)
    print("[demo] 正在检测可用推理设备，按实际推理结果选择", flush=True)
    for k, (label, p) in WEIGHTS.items():
        print("[demo] 权重 %-9s %s  %s" % (k, "OK " if os.path.exists(p) else "缺失", label), flush=True)
    print("[demo] 预热模型 …", flush=True)
    warmup = detect(cv2.imencode(".jpg", np.zeros((360, 640, 3), np.uint8))[1].tobytes(),
                    DEFAULT_WEIGHTS, 0.35, 0.7, supplement=True)
    # DirectML按输入尺寸编译，两种常见摄像头比例都在服务就绪前完成预热
    if warmup["backend"] == "DirectML FP32":
        warmup = detect(cv2.imencode(".jpg", np.zeros((480, 640, 3), np.uint8))[1].tobytes(),
                        DEFAULT_WEIGHTS, 0.35, 0.7, supplement=True)
    print("[demo] 行为推理", warmup["backend"], warmup["deviceName"], flush=True)
    print("[demo] 就绪：http://%s:%d" % (HOST, PORT), flush=True)
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    srv.daemon_threads = True
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n[demo] 退出", flush=True)
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()


