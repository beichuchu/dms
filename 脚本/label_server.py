# -*- coding: utf-8 -*-
"""
重标注前端（本地小工具，只用标准库，不装依赖）
  - 左边列表看数据集里的图片，右边画框、选类别
  - 原始图片只读，标签写进各自的 labels 目录（YOLO txt）
  - 没标过的图，自动跑一遍模型给出"候选框"，点「采用候选」就能在此基础上改

启动：.venv_yolo\Scripts\python.exe 脚本\label_server.py
打开：http://127.0.0.1:8010
"""
import os, sys, json, time, threading, re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("YOLO_CONFIG_DIR", os.path.join(BASE, "Ultralytics"))

CLASSES = ["smoking", "drinking", "phone", "hands_off", "seatbelt"]
CN = {"smoking": "吸烟", "drinking": "喝水", "phone": "玩手机",
      "hands_off": "双手离盘", "seatbelt": "安全带"}
COLORS = {"smoking": "#e4572e", "drinking": "#3b82f6", "phone": "#16a34a",
          "hands_off": "#9333ea", "seatbelt": "#b45309"}

DATASETS = {
    "webcam": {
        "label": "摄像头采集（80 张，待重标注）",
        "img_dir": os.path.join(BASE, "数据集", "webcam", "neg"),
        "lbl_dir": os.path.join(BASE, "数据集", "webcam", "labels"),
    },
    "phone_ear": {
        "label": "手机贴耳验证集（7 张）",
        "img_dir": os.path.join(BASE, "数据集", "webcam", "phone_ear"),
        "lbl_dir": os.path.join(BASE, "数据集", "webcam", "labels_phone_ear"),
    },
}

def scan_datasets():
    """固定数据集 + 自动发现的采集/导入任务目录。"""
    out = dict(DATASETS)
    roots = [
        ("采集", os.path.join(BASE, "数据集", "采集"), "采集任务"),
        ("标注", os.path.join(BASE, "数据集", "标注"), "标注任务"),
        ("webcam", os.path.join(BASE, "数据集", "webcam"), "摄像头采集"),
    ]
    for prefix, root, label in roots:
        if not os.path.isdir(root):
            continue
        for name in sorted(os.listdir(root)):
            task = os.path.join(root, name)
            imgs = os.path.join(task, "images")
            if os.path.isdir(imgs):
                key = "%s:%s" % (prefix, name)
                out[key] = {"label": "%s %s" % (label, name),
                            "img_dir": imgs,
                            "lbl_dir": os.path.join(task, "labels")}
    return out


def get_dataset(ds):
    return scan_datasets().get(ds)


MODEL = None
_model_lock = threading.Lock()
RUNNING = True


def _model():
    global MODEL
    if MODEL is None:
        from ultralytics import YOLO
        MODEL = YOLO(os.path.join(BASE, "weights", "inc_yolov8s.pt"))
    return MODEL


def list_images(ds):
    D = get_dataset(ds)
    if not D:
        return []
    d = D["img_dir"]
    out = []
    if not os.path.isdir(d):
        return out
    for f in sorted(os.listdir(d)):
        if f.lower().endswith((".jpg", ".jpeg", ".png", ".bmp")):
            lp = os.path.join(D["lbl_dir"], os.path.splitext(f)[0] + ".txt")
            has = os.path.exists(lp)
            n = 0
            if has:
                try:
                    n = sum(1 for ln in open(lp, encoding="utf-8") if ln.strip())
                except Exception:
                    n = 0
            out.append({"name": f, "labeled": has, "n": n})
    return out


def read_labels(ds, f):
    D = get_dataset(ds)
    if not D:
        return []
    lp = os.path.join(D["lbl_dir"], os.path.splitext(f)[0] + ".txt")
    boxes = []
    if os.path.exists(lp):
        for ln in open(lp, encoding="utf-8"):
            p = ln.split()
            if len(p) >= 5:
                c = int(float(p[0]))
                cx, cy, w, h = map(float, p[1:5])
                boxes.append({"cls": c, "x": cx - w / 2, "y": cy - h / 2,
                              "w": w, "h": h})
    return boxes


def write_labels(ds, f, boxes):
    D = get_dataset(ds)
    if not D:
        return 0
    ld = D["lbl_dir"]
    os.makedirs(ld, exist_ok=True)
    lines = []
    for b in boxes:
        c = int(b["cls"])
        x, y, w, h = float(b["x"]), float(b["y"]), float(b["w"]), float(b["h"])
        x = min(max(x, 0.0), 1.0); y = min(max(y, 0.0), 1.0)
        w = min(max(w, 1e-4), 1.0 - x); h = min(max(h, 1e-4), 1.0 - y)
        if w <= 0 or h <= 0:
            continue
        lines.append("%d %.6f %.6f %.6f %.6f" % (c, x + w / 2, y + h / 2, w, h))
    lp = os.path.join(ld, os.path.splitext(f)[0] + ".txt")
    tmp = lp + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + ("\n" if lines else ""))
    os.replace(tmp, lp)
    return len(lines)


def predict(ds, f):
    import cv2
    import numpy as np
    D = get_dataset(ds)
    if not D:
        return []
    p = os.path.join(D["img_dir"], f)
    img = cv2.imdecode(np.fromfile(p, dtype=np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        return []
    with _model_lock:
        r = _model().predict(img, conf=0.15, iou=0.7, verbose=False, imgsz=640)[0]
    H, W = img.shape[:2]
    out = []
    for b in r.boxes:
        x1, y1, x2, y2 = map(float, b.xyxy[0])
        out.append({"cls": int(b.cls[0]), "conf": round(float(b.conf[0]), 3),
                    "x": x1 / W, "y": y1 / H, "w": (x2 - x1) / W, "h": (y2 - y1) / H})
    return out


class Handler(BaseHTTPRequestHandler):
    server_version = "dms-label/1.0"

    def log_message(self, *a):
        pass

    def _send(self, code, body, ctype="application/json; charset=utf-8"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        elif isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        try:
            if u.path == "/":
                html = os.path.join(BASE, "标注", "index.html")
                return self._send(200, open(html, "rb").read(), "text/html; charset=utf-8")
            if u.path == "/api/list":
                ds = q.get("ds", ["webcam"])[0]
                if not get_dataset(ds):
                    return self._send(400, {"error": "bad dataset"})
                imgs = list_images(ds)
                return self._send(200, {"ds": ds, "total": len(imgs),
                                        "labeled": sum(1 for i in imgs if i["labeled"]),
                                        "images": imgs,
                                        "classes": CLASSES, "cn": CN, "colors": COLORS,
                                        "datasets": {k: v["label"] for k, v in scan_datasets().items()}})
            if u.path == "/api/labels":
                ds = q.get("ds", ["webcam"])[0]
                f = q.get("f", [""])[0]
                if not get_dataset(ds) or not f:
                    return self._send(400, {"error": "bad request"})
                return self._send(200, {"boxes": read_labels(ds, f)})
            if u.path == "/api/predict":
                ds = q.get("ds", ["webcam"])[0]
                f = q.get("f", [""])[0]
                if not get_dataset(ds) or not f:
                    return self._send(400, {"error": "bad request"})
                return self._send(200, {"boxes": predict(ds, f)})
            if u.path == "/img":
                ds = q.get("ds", ["webcam"])[0]
                f = q.get("f", [""])[0]
                D = get_dataset(ds)
                p = os.path.join(D["img_dir"], os.path.basename(f)) if D else ""
                if not os.path.isfile(p):
                    return self._send(404, {"error": "not found"})
                ext = os.path.splitext(p)[1].lower()
                ct = "image/jpeg" if ext in (".jpg", ".jpeg") else "image/png"
                return self._send(200, open(p, "rb").read(), ct)
            return self._send(404, {"error": "not found"})
        except Exception as e:
            return self._send(500, {"error": "%s: %s" % (type(e).__name__, e)})

    def _handle_import(self, q, raw):
        """浏览器上传图片 → 数据集/标注/<任务>/{images,labels}。"""
        if not raw:
            return self._send(400, {"error": "empty image"})
        name = (q.get("ds", [""])[0] or "").strip()
        if not name:
            name = "导入_" + time.strftime("%Y%m%d_%H%M%S")
        if not re.fullmatch(r"[\w\u4e00-\u9fa5.\-]{1,60}", name) or ".." in name:
            return self._send(400, {"error": "bad task name"})
        fn = os.path.basename(q.get("f", ["image.jpg"])[0] or "image.jpg")
        if not fn.lower().endswith((".jpg", ".jpeg", ".png", ".bmp")):
            return self._send(400, {"error": "unsupported file type"})
        root = os.path.join(BASE, "数据集", "标注", name)
        img_dir = os.path.join(root, "images")
        lbl_dir = os.path.join(root, "labels")
        os.makedirs(img_dir, exist_ok=True)
        os.makedirs(lbl_dir, exist_ok=True)
        stem, ext = os.path.splitext(fn)
        dst = os.path.join(img_dir, fn)
        i = 1
        while os.path.exists(dst):
            dst = os.path.join(img_dir, "%s_%d%s" % (stem, i, ext))
            i += 1
        with open(dst, "wb") as fh:
            fh.write(raw)
        return self._send(200, {"ok": True, "ds": "标注:" + name,
                                "file": os.path.basename(dst),
                                "dir": os.path.relpath(img_dir, BASE).replace("\\", "/")})

    def do_POST(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        try:
            n = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(n) if n else b""
            if u.path == "/api/import":
                return self._handle_import(q, raw)
            body = json.loads(raw.decode("utf-8")) if raw else {}
            if u.path == "/api/save":
                ds = q.get("ds", ["webcam"])[0]
                f = q.get("f", [body.get("name", "")])[0]
                boxes = body.get("boxes", [])
                if not get_dataset(ds) or not f:
                    return self._send(400, {"error": "bad request"})
                k = write_labels(ds, f, boxes)
                return self._send(200, {"ok": True, "saved": k,
                                        "file": os.path.splitext(f)[0] + ".txt"})
            if u.path == "/api/predict":
                ds = q.get("ds", ["webcam"])[0]
                f = q.get("f", [body.get("name", "")])[0]
                if not get_dataset(ds) or not f:
                    return self._send(400, {"error": "bad request"})
                return self._send(200, {"boxes": predict(ds, f)})
            return self._send(404, {"error": "not found"})
        except Exception as e:
            return self._send(500, {"error": "%s: %s" % (type(e).__name__, e)})


def main():
    port = int(os.environ.get("LABEL_PORT", "8010"))
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    srv.daemon_threads = True
    print("label server: http://127.0.0.1:%d" % port, flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
