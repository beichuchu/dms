# -*- coding: utf-8 -*-
"""本地实时检测 demo（零 Web 第三方依赖）。

浏览器 getUserMedia 取摄像头 → 每帧压成 JPEG → POST /api/detect
→ 本机 GPU 跑 YOLOv8s → 只回坐标 → 前端 Canvas 叠加。

用法：
    .venv_yolo\\Scripts\\python.exe 脚本\\web_demo.py
    浏览器打开 http://127.0.0.1:8000

为什么不用 FastAPI/WebSocket：本机 pip 被沙箱禁止写临时目录（EACCES），
装不上 fastapi/uvicorn，因此用 http.server + 单帧 POST 实现，环回延迟可忽略。
"""
import json
import os
import re
import sys
import threading
import concurrent.futures
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("YOLO_CONFIG_DIR", os.path.join(BASE, "Ultralytics"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import multiprocessing.pool as mpp


class _SerialPool:  # 本机禁止进程间管道，串行化（仅数据集缓存用得到）
    def __init__(self, *a, **k):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def imap(self, func, iterable, *a, **k):
        return map(lambda x: func(x, *a, **k), iterable)

    def imap_unordered(self, func, iterable, *a, **k):
        return map(lambda x: func(x, *a, **k), iterable)

    def map(self, func, iterable, *a, **k):
        return list(map(lambda x: func(x, *a, **k), iterable))

    def close(self):
        pass

    def join(self):
        pass

    def terminate(self):
        pass


mpp.ThreadPool = _SerialPool

import cv2  # noqa: E402
import numpy as np  # noqa: E402
import torch  # noqa: E402
from ultralytics import YOLO  # noqa: E402

PORT = int(os.environ.get("DMS_PORT", "8000"))
HOST = "127.0.0.1"
WEB_DIR = os.path.join(BASE, "web")

WEIGHTS = {
    "baseline": ("基线 CIoU（0.872）", os.path.join(BASE, "weights", "baseline_yolov8s.pt")),
    "wiou": ("改进三 WIoU v3（0.857）", os.path.join(BASE, "weights", "wiou_yolov8s.pt")),
    "inc": ("增量微调（域内 0.860）", os.path.join(BASE, "weights", "inc_yolov8s.pt")),
    "call": ("打电话专项（域内 0.986）", os.path.join(BASE, "weights", "call_yolov8s.pt")),
}
NAMES_CN = {
    "smoking": "吸烟", "drinking": "喝水", "phone": "玩手机",
    "hands_off": "双手离盘", "seatbelt": "安全带",
}

THRESH_JSON = os.path.join(BASE, "训练", "results", "thresholds.json")
CLASS_THR = {}
CLASS_F1 = {}
if os.path.exists(THRESH_JSON):
    try:
        _t = json.load(open(THRESH_JSON, encoding="utf-8"))
        for _k, _v in _t.get("classes", {}).items():
            CLASS_THR[_k] = float(_v["best_conf"])
            CLASS_F1[_k] = float(_v["best_f1"])
    except Exception as _e:  # noqa: BLE001
        print("[demo] 阈值文件读取失败:", _e, flush=True)

CAPTURE_DIR = os.path.join(BASE, "数据集", "webcam")

DEVICE = 0 if torch.cuda.is_available() else "cpu"
MAX_AREA = 0.55
# phone 子类：手机贴近头部/耳朵 -> 接打电话；否则 -> 看手机
MAX_ASPECT = 6.0     # 框的长宽比上限（超出视为背景误激活）
DEDUP_IOU = 0.45     # 跨类别去重：两个不同类别框重叠超过此值只留置信度高的
HALF = torch.cuda.is_available()

_lock = threading.Lock()
_models = {}
# 固定单线程做推理：ThreadingHTTPServer 每请求一个新线程，会让 ATen/OpenMP 线程池反复重建，实测慢 5 倍
_executor = concurrent.futures.ThreadPoolExecutor(max_workers=1, thread_name_prefix="infer")


def get_model(key: str):
    key = key if key in WEIGHTS else "baseline"
    if key not in _models:
        path = WEIGHTS[key][1]
        if not os.path.exists(path):
            raise FileNotFoundError(path)
        m = YOLO(path)
        _models[key] = m
    return _models[key]


def detect(jpeg: bytes, key: str, conf: float, iou: float, strict: bool = True,
           filt: bool = True, dedup: bool = True):
    buf = np.frombuffer(jpeg, dtype=np.uint8)
    img = cv2.imdecode(buf, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("JPEG 解码失败")

    # 严格模式：先降到最低阈值出候选，再按每类标定阈值逐个过滤
    floor = conf
    if strict and CLASS_THR:
        floor = min([conf] + list(CLASS_THR.values()))

    def _run():
        with _lock:                  # 单卡串行，避免多线程抢显存
            model = get_model(key)
            return model.predict(img, imgsz=640, conf=floor, iou=iou,
                                 verbose=False, device=DEVICE, half=HALF)[0]

    t0 = time.perf_counter()
    res = _executor.submit(_run).result()
    ms = (time.perf_counter() - t0) * 1000

    h, w = img.shape[:2]
    boxes = []
    dropped = 0
    if res.boxes is not None and len(res.boxes):
        xyxy = res.boxes.xyxy.cpu().numpy()
        cls = res.boxes.cls.cpu().numpy().astype(int)
        cfs = res.boxes.conf.cpu().numpy()
        names = res.names
        for (x1, y1, x2, y2), c, p in zip(xyxy, cls, cfs):
            en = names[int(c)]
            thr = CLASS_THR.get(en, conf) if strict else conf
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
                "p": round(float(p), 3), "thr": round(float(thr), 2),
            })
    boxes.sort(key=lambda b: -b["p"])
    if dedup and len(boxes) > 1:
        kept = []
        for b in boxes:
            dup = False
            for idx, k in enumerate(kept):
                if k["en"] == b["en"]:
                    continue
                ix1, iy1 = max(b["x1"], k["x1"]), max(b["y1"], k["y1"])
                ix2, iy2 = min(b["x2"], k["x2"]), min(b["y2"], k["y2"])
                inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
                if inter <= 0:
                    continue
                ab = (b["x2"] - b["x1"]) * (b["y2"] - b["y1"])
                ak = (k["x2"] - k["x1"]) * (k["y2"] - k["y1"])
                if inter / max(ab + ak - inter, 1e-6) < DEDUP_IOU:
                    continue
                # 手机/喝水语义互斥：同一只手同时被判成两者时，按风险优先保留“玩手机”
                pair = {k["en"], b["en"]}
                if pair == {"phone", "drinking"}:
                    if b["en"] == "phone":
                        dropped += 1
                        del kept[idx]
                        dup = False
                        break
                    dup = True
                    dropped += 1
                    break
                dup = True
                dropped += 1
                break
            if not dup:
                kept.append(b)
        boxes = kept

    return {"ms": round(ms, 1), "w": w, "h": h, "boxes": boxes,
            "weights": key, "strict": strict, "thr": CLASS_THR,
            "dropped": dropped}


class Handler(BaseHTTPRequestHandler):
    server_version = "dms-demo/1.0"

    def log_message(self, *a):       # 静音，别刷屏
        pass

    def _send(self, code, body: bytes, ctype="application/json; charset=utf-8"):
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
                {"thr": CLASS_THR, "f1": CLASS_F1}, ensure_ascii=False).encode())
        if path in ("/", "/index.html"):
            fp = os.path.join(WEB_DIR, "index.html")
            if not os.path.exists(fp):
                return self._send(404, b"index.html missing", "text/plain; charset=utf-8")
            with open(fp, "rb") as f:
                return self._send(200, f.read(), "text/html; charset=utf-8")
        if path == "/api/weights":
            data = {k: {"label": v[0], "ok": os.path.exists(v[1])} for k, v in WEIGHTS.items()}
            return self._send(200, json.dumps({"weights": data, "device": str(DEVICE)}).encode())
        return self._send(404, b"not found", "text/plain; charset=utf-8")

    def _handle_capture(self):
        """把前端截到的帧存盘，供后续做域适配微调（负样本 / 真实正样本）。"""
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if n <= 0:
                return self._send(400, b'{"error":"empty body"}')
            body = self.rfile.read(n)
            q = {}
            if "?" in self.path:
                for kv in self.path.split("?")[1].split("&"):
                    if "=" in kv:
                        k, v = kv.split("=", 1)
                        q[k] = v
            tag = unquote(q.get("tag", "")).strip() or "unsorted"
            batch = unquote(q.get("batch", "")).strip()
            if not batch:
                batch = time.strftime("%Y%m%d_%H%M%S")
            seq = unquote(q.get("seq", "")).strip()
            # 每次采集一个独立文件夹：数据集/webcam/<批次>_<tag>/{images,labels}
            safe = lambda s: re.sub(r"[^\w\u4e00-\u9fa5.-]+", "_", s)[:48] or "x"
            tag, batch = safe(tag), safe(batch)
            task = os.path.join(CAPTURE_DIR, "%s_%s" % (batch, tag))
            d = os.path.join(task, "images")
            os.makedirs(d, exist_ok=True)
            os.makedirs(os.path.join(task, "labels"), exist_ok=True)
            if seq.isdigit():
                # 连续录制按序号命名，保证帧顺序固定
                fn = "%05d.jpg" % int(seq)
            else:
                fn = time.strftime("%H%M%S") + "_%03d.jpg" % (int(time.time() * 1000) % 1000)
            with open(os.path.join(d, fn), "wb") as f:
                f.write(body)
            print("[capture] dir=%s file=%s %d bytes" % (os.path.basename(task), fn, len(body)), flush=True)
            return self._send(200, json.dumps({
                "ok": True, "tag": tag, "batch": batch, "file": fn,
                "dir": os.path.relpath(d, BASE).replace("\\", "/"),
            }, ensure_ascii=False).encode())
        except Exception as e:  # noqa: BLE001
            return self._send(500, json.dumps({"error": str(e)}).encode())

    def do_POST(self):
        path = self.path.split("?")[0]
        if path == "/api/capture":
            return self._handle_capture()
        if path != "/api/detect":
            return self._send(404, b"not found", "text/plain; charset=utf-8")
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if n <= 0:
                return self._send(400, b'{"error":"empty body"}')
            jpeg = self.rfile.read(n)
            q = {}
            for kv in (self.path.split("?")[1].split("&") if "?" in self.path else []):
                if "=" in kv:
                    k, v = kv.split("=", 1)
                    q[k] = v
            out = detect(jpeg, q.get("w", "baseline"),
                         float(q.get("conf", "0.35")), float(q.get("iou", "0.7")),
                         strict=(q.get("strict", "1") == "1"),
                         filt=(q.get("filt", "1") == "1"),
                         dedup=(q.get("dedup", "1") == "1"))
            return self._send(200, json.dumps(out).encode())
        except Exception as e:  # noqa: BLE001
            msg = json.dumps({"error": "%s: %s" % (type(e).__name__, e)}).encode()
            return self._send(500, msg)


def main():
    print("[demo] torch", torch.__version__, "| cuda", torch.cuda.is_available(),
          "| device", DEVICE, "| half", HALF, flush=True)
    for k, (label, p) in WEIGHTS.items():
        print("[demo] 权重 %-9s %s  %s" % (k, "OK " if os.path.exists(p) else "缺失", label), flush=True)
    print("[demo] 预热模型 …", flush=True)
    get_model("baseline")
    detect(cv2.imencode(".jpg", np.zeros((360, 640, 3), np.uint8))[1].tobytes(), "baseline", 0.35, 0.7)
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


