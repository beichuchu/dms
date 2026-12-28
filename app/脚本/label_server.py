# 提供本机图片导入、任务发现、标注读写和候选框预测
import os
import sys
import json
import time
import threading
import re
from pathlib import Path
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
        "label": "摄像头采集（旧目录）",
        "img_dir": os.path.join(BASE, "数据集", "webcam", "neg"),
        "lbl_dir": os.path.join(BASE, "数据集", "webcam", "labels"),
    },
    "phone_ear": {
        "label": "手机贴耳验证集（旧目录）",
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
_file_lock = threading.Lock()
IMAGE_SUFFIXES = (".jpg", ".jpeg", ".png", ".bmp")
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
        if f.lower().endswith(IMAGE_SUFFIXES):
            lp = os.path.join(D["lbl_dir"], os.path.splitext(f)[0] + ".txt")
            has = os.path.exists(lp)
            n = 0
            if has:
                try:
                    with open(lp, encoding="utf-8-sig") as file:
                        n = sum(1 for ln in file if ln.strip())
                except Exception:
                    n = 0
            out.append({"name": f, "labeled": has, "n": n})
    return out


# ds是任务编号，f必须是该任务中的图片名。同名异扩展名共享标签时拒绝读写
def image_file(ds, f):
    data = get_dataset(ds)
    if not data or Path(f).name != f or Path(f).suffix.lower() not in IMAGE_SUFFIXES:
        raise ValueError("任务或图片名无效")
    path = Path(data["img_dir"]) / f
    if not path.is_file():
        raise ValueError("图片不存在")
    for other in path.parent.iterdir():
        if other != path and other.suffix.lower() in IMAGE_SUFFIXES and other.stem.casefold() == path.stem.casefold():
            raise ValueError("同名图片共用标签，请先核对原标签并区分图片主文件名")
    return path, Path(data["lbl_dir"]) / (path.stem + ".txt")


# 读取与图片唯一对应的YOLO标签，并将中心坐标转换为左上角坐标
def read_labels(ds, f):
    _, lp = image_file(ds, f)
    boxes = []
    if os.path.exists(lp):
        for ln in lp.read_text(encoding="utf-8-sig").splitlines():
            p = ln.split()
            if len(p) >= 5:
                c = int(float(p[0]))
                cx, cy, w, h = map(float, p[1:5])
                # 旧标签的中心和宽高可能分别舍入，仅读回时消除边缘的微小越界
                x, y = cx - w / 2, cy - h / 2
                if 0 < w <= 1 and -1e-6 <= x <= 1 - w + 1e-6:
                    x = min(1 - w, max(0, x))
                if 0 < h <= 1 and -1e-6 <= y <= 1 - h + 1e-6:
                    y = min(1 - h, max(0, y))
                boxes.append({"cls": c, "x": x, "y": y, "w": w, "h": h})
    return boxes


# boxes使用左上角和宽高的归一化坐标，空列表表示人工确认的负样本
def write_labels(ds, f, boxes):
    _, lp = image_file(ds, f)
    if not isinstance(boxes, list):
        raise ValueError("请明确提交标注框列表")
    lines = []
    for box in boxes:
        c = box["cls"]
        x, y, w, h = float(box["x"]), float(box["y"]), float(box["w"]), float(box["h"])
        if type(c) is not int or c not in range(len(CLASSES)):
            raise ValueError("类别编号无效")
        # 兼容六位小数的读写舍入误差，其他越界坐标不能静默丢失
        if not (-1e-6 <= x < 1 and -1e-6 <= y < 1 and 1e-6 <= w <= 1 - x + 1e-6 and 1e-6 <= h <= 1 - y + 1e-6):
            raise ValueError("标注框超出图片范围或宽高无效")
        # 左上角和宽高统一保留六位小数，中心多留一位以精确表示半个最小单位
        w, h = round(min(w, 1), 6), round(min(h, 1), 6)
        x = min(1 - w, round(max(0, x), 6))
        y = min(1 - h, round(max(0, y), 6))
        lines.append(f"{c} {x + w / 2:.7f} {y + h / 2:.7f} {w:.6f} {h:.6f}")

    # 校验通过后再替换文件，避免多个保存请求同时写入临时文件
    with _file_lock:
        lp.parent.mkdir(parents=True, exist_ok=True)
        tmp = lp.with_suffix(".txt.tmp")
        tmp.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
        os.replace(tmp, lp)
    return len(lines)


# 导入时按主文件名查找冲突，包含遗留的独立标签和不同扩展名的图片
def import_image(img_dir, lbl_dir, fn, raw):
    import cv2
    import numpy as np
    if cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR) is None:
        raise ValueError("文件无法解码为图片")
    stem, ext = os.path.splitext(fn)
    with _file_lock:
        used = {entry.stem.casefold() for entry in Path(img_dir).iterdir()}
        used.update(entry.stem.casefold() for entry in Path(lbl_dir).glob("*.txt"))
        key = stem
        i = 1
        while key.casefold() in used:
            key = "%s_%d" % (stem, i)
            i += 1
        dst = Path(img_dir) / (key + ext)
        with dst.open("xb") as file:
            file.write(raw)
    return dst


# 模型候选供人工选择，不直接替代标签
def predict(ds, f):
    import cv2
    import numpy as np
    D = get_dataset(ds)
    if not D:
        return []
    p, _ = image_file(ds, f)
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
    """在本机提供标注页与任务文件接口"""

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
                return self._send(200, Path(html).read_bytes(), "text/html; charset=utf-8")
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
                return self._send(200, Path(p).read_bytes(), ct)
            return self._send(404, {"error": "not found"})
        except (ValueError, TypeError, KeyError) as error:
            return self._send(400, {"error": str(error)})
        except Exception as e:
            return self._send(500, {"error": "%s: %s" % (type(e).__name__, e)})

    def _handle_import(self, q, raw):
        """浏览器上传图片 → 数据集/标注/<任务>/{images,labels}。"""
        if not raw:
            return self._send(400, {"error": "empty image"})
        name = (q.get("ds", [""])[0] or "").strip()
        if not name:
            name = "导入_" + time.strftime("%Y%m%d_%H%M%S")
        if not re.fullmatch(r"[\w\u4e00-\u9fa5.\-]{1,60}", name) or ".." in name or name.endswith("."):
            return self._send(400, {"error": "bad task name"})
        fn = os.path.basename(q.get("f", ["image.jpg"])[0] or "image.jpg")
        if not fn.lower().endswith(IMAGE_SUFFIXES) or ":" in fn:
            return self._send(400, {"error": "unsupported file type"})
        root = os.path.join(BASE, "数据集", "标注", name)
        img_dir = os.path.join(root, "images")
        lbl_dir = os.path.join(root, "labels")
        os.makedirs(img_dir, exist_ok=True)
        os.makedirs(lbl_dir, exist_ok=True)
        dst = import_image(img_dir, lbl_dir, fn, raw)
        return self._send(200, {"ok": True, "ds": "标注:" + name,
                                "file": os.path.basename(dst),
                                "dir": os.path.relpath(img_dir, BASE).replace("\\", "/")})

    def do_POST(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if n < 0 or n > 32 * 1024 * 1024:
                return self._send(400, {"error": "文件大小无效或超出32MB"})
            raw = self.rfile.read(n) if n else b""
            if u.path == "/api/import":
                return self._handle_import(q, raw)
            body = json.loads(raw.decode("utf-8")) if raw else {}
            if u.path == "/api/save":
                ds = q.get("ds", ["webcam"])[0]
                f = q.get("f", [body.get("name", "")])[0]
                boxes = body.get("boxes")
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
        except (ValueError, TypeError, KeyError) as error:
            return self._send(400, {"error": str(error)})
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
