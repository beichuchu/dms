"""Classify an unrecognized report question using locally installed Qwen weights."""

import json
import os
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from transformers import AutoModelForCausalLM, AutoTokenizer
import torch

LABELS = {
    "A": "highest", "B": "recent", "C": "longest", "D": "compare",
    "E": "summary", "F": "metrics", "G": "duration", "H": "unknown",
}
INTENT_CUES = {
    "highest": r"优先|先复核|最高|最严重|最危险|先看|入手",
    "recent": r"最近|刚刚|最后|刚才|最新",
    "longest": r"最长|最久|持续时间|拖了多久",
    "compare": r"之前|以前|过去|改善|对比|比较|上一|前一趟|相比",
    "summary": r"概况|整体|建议|总结|表现|汇总",
    "metrics": r"眼睛|闭眼|视线|头姿|疲劳|分心|指标|评分|注意力",
    "duration": r"耗时|监测多久|多长时间|用时|有效时长|行程时长",
}
PROMPT = """将驾驶报告问题归到一个类别。只输出单个大写字母。
A 优先复核、风险最高、最应该先看的一段
B 刚发生、最后一条或最近一次预警
C 持续时间最长的事件
D 和前一趟或过去的行程比较
E 本次行程概况和建议
F 当前疲劳、视线、分心或眼嘴指标
G 整个行程的有效监测时长
H 上述范围之外
示例：
安全员先复核哪段？ A
最需要优先看的片段？ A
刚刚发生什么？ B
哪一条拖了最久？ C
是不是比前一趟改善了？ D
整体表现和建议有哪些？ E
目前分心分数是多少？ F
一共监测了多长时间？ G
帮我查天气。 H"""


def build_classifier(model_path):
    torch.set_num_threads(min(4, os.cpu_count() or 1))
    tokenizer = AutoTokenizer.from_pretrained(model_path, local_files_only=True)
    model = AutoModelForCausalLM.from_pretrained(
        model_path, local_files_only=True, torch_dtype=torch.float32
    ).eval()
    lock = threading.Lock()

    def classify(question):
        messages = [
            {"role": "system", "content": PROMPT},
            {"role": "user", "content": question},
        ]
        tokens = tokenizer.apply_chat_template(
            messages, add_generation_prompt=True, tokenize=True, return_tensors="pt"
        )
        with lock, torch.inference_mode():
            output = model.generate(
                tokens, attention_mask=torch.ones_like(tokens), max_new_tokens=5,
                do_sample=False, temperature=None, top_p=None, top_k=None,
                pad_token_id=tokenizer.eos_token_id,
            )
        answer = tokenizer.decode(output[0, tokens.shape[1]:], skip_special_tokens=True).strip()
        match = re.fullmatch(r"([A-H])[.。]?", answer)
        label = LABELS.get(match[1], "unknown") if match else "unknown"
        cues = INTENT_CUES.get(label)
        return label if cues and re.search(cues, question) else "unknown"

    return classify


def main():
    model_path = Path(os.environ["DMS_ASSISTANT_MODEL_DIR"]).resolve(strict=True)
    classify = build_classifier(model_path)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def send_json(self, status, payload):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path == "/status":
                return self.send_json(200, {"ready": True, "model": model_path.name})
            return self.send_json(404, {"error": "not_found"})

        def do_POST(self):
            if self.path != "/intent":
                return self.send_json(404, {"error": "not_found"})
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 4096:
                    raise ValueError()
                payload = json.loads(self.rfile.read(length))
                question = payload.get("question")
                if not isinstance(question, str) or not 0 < len(question.strip()) <= 500:
                    raise ValueError()
            except (ValueError, AttributeError):
                return self.send_json(400, {"error": "invalid_question"})
            try:
                label = classify(question.strip())
            except Exception:
                return self.send_json(503, {"error": "model_unavailable"})
            return self.send_json(200, {"intent": label})

    port = int(os.environ.get("DMS_ASSISTANT_PORT", "18082"))
    with ThreadingHTTPServer(("127.0.0.1", port), Handler) as service:
        print(f"Assistant ready at http://127.0.0.1:{port}", flush=True)
        service.serve_forever()


if __name__ == "__main__":
    main()
