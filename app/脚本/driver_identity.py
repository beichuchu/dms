"""Opt-in local driver verification; no image files or biometric logging."""
import threading
import os
import cv2
import numpy as np

ROOT = os.path.join(os.path.dirname(os.path.dirname(__file__)), "weights")
_lock = threading.Lock()
_detector = _recognizer = None

def inspect_jpeg(jpeg):
    global _detector, _recognizer
    if not (2 <= len(jpeg) <= 2*1024*1024 and jpeg[:2] == b"\xff\xd8"):
        raise ValueError("invalid jpeg")
    img = cv2.imdecode(np.frombuffer(jpeg, dtype=np.uint8), cv2.IMREAD_COLOR)
    if img is None or not (96 <= min(img.shape[:2]) <= max(img.shape[:2]) <= 1280):
        raise ValueError("invalid dimensions")
    h,w=img.shape[:2]
    with _lock:
        if _detector is None:
            with open(os.path.join(ROOT,"face_detection_yunet_2023mar.onnx"),"rb") as f:
                _detector=cv2.FaceDetectorYN.create("onnx",f.read(),b"",(w,h),.8,.35,64)
        if _recognizer is None:
            with open(os.path.join(ROOT,"face_recognition_sface_2021dec.onnx"),"rb") as f:
                _recognizer=cv2.FaceRecognizerSF.create("onnx",f.read(),b"")
        _detector.setInputSize((w,h))
        _,faces=_detector.detect(img)
        count=0 if faces is None else len(faces)
        # All detected faces remain transient; no identity label or persistent storage.
        # The local browser compares only against self-enrolled roster templates.
        result=[]
        if count<=4 and faces is not None:
            for row in faces:
                x,y,bw,bh=map(float,row[:4])
                box={"x":(x+bw/2)/w,"y":(y+bh/2)/h,"w":bw/w,"h":bh/h}
                item={"box":box}
                if row[14]>=.9 and min(bw,bh)>=64:
                    crop=_recognizer.alignCrop(img,row)
                    vector=_recognizer.feature(crop).reshape(-1)
                    norm=np.linalg.norm(vector)
                    if len(vector)==128 and np.isfinite(vector).all() and norm>1e-8:
                        item["vector"]=(vector/norm).tolist()
                result.append(item)
        return {"count":count,"faces":result}
