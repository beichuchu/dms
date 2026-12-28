# 在Windows的CPU上逐条验证模拟留出问答，检查事件、严重程度、比较方向和数据缺失
import argparse
import json
import re
import subprocess
import tempfile
import time
from pathlib import Path

from prepare_report_qa import REVIEW, QUALITY, ROOT


# messages只取系统提示和用户输入，留出答案不进入模型上下文
def chat_prompt(messages):
    parts = []
    for item in messages[:2]:
        parts.append("<|im_start|>" + item["role"] + "\n" + item["content"] + "<|im_end|>\n")
    return "".join(parts) + "<|im_start|>assistant\n"


# 规则只核对可自动判定的约束，完整中文回答保存在输出文件中，便于人工复核
def inspect(row, text):
    issues = []
    name = row["关注"]
    key = row["任务"]
    if not text or len(text) > 180 or re.search(r"[0-9]|<\||�", text):
        issues.append("空白、越界或多余数字")
    if row["演示"] and "模拟" not in text:
        issues.append("缺少模拟标识")
    if not row["演示"] and "模拟" in text:
        issues.append("来源错误")
    if key == "对比":
        old = row["上次告警"]
        if old is None:
            if not re.search("缺少|无法|没有|不足|不可比", text):
                issues.append("历史缺失")
        else:
            current = row["告警"]
            direction = "持平|相同|一致|无变化" if current == old else "增加|增多|上升|更多"
            if current < old:
                direction = "减少|下降|降低|更少"
            if not re.search(direction, text):
                issues.append("比较方向")
    elif key == "时长":
        if not re.search("有效|观测", text):
            issues.append("时长说明")
    elif row["次数"] == 0:
        if not re.search("没有|未见|缺少|不足|未记录|无法|未检测|未发现", text):
            issues.append("缺失说明")
    else:
        if name not in text:
            issues.append("遗漏目标名称")
        if name not in QUALITY and row["等级"] not in text:
            issues.append("等级不符")
        if name in QUALITY and "高风险行为" in text:
            issues.append("异常错误归因")
        if row["次数"] == 1 and re.search("反复|多次", text):
            issues.append("次数描述")
        for other in REVIEW:
            if other != name and other not in name and other in text and other not in row["messages"][2]["content"]:
                issues.append("多余事件名")
                break
    return issues


# 通过与实际交付环境相同的命令行程序进行CPU解码，每次独立启动
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine", type=Path, default=ROOT / "weights" / "qwen" / "runtime" / "llama-completion.exe")
    parser.add_argument("--model", type=Path, default=ROOT / "weights" / "qwen" / "DMS-Qwen2.5-0.5B-Q8.gguf")
    parser.add_argument("--samples", type=Path, default=ROOT / "训练" / "助手" / "模拟问答-测试.jsonl")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--threads", type=int, default=4)
    args = parser.parse_args()
    rows = [json.loads(s) for s in args.samples.read_text(encoding="utf-8").splitlines()]
    args.output.parent.mkdir(parents=True, exist_ok=True)
    passed = 0
    with tempfile.TemporaryDirectory() as folder, args.output.open("w", encoding="utf-8") as file:
        prompt = Path(folder) / "query.txt"
        for idx, sample in enumerate(rows):
            prompt.write_text(chat_prompt(sample["messages"]), encoding="utf-8", newline="\n")
            command = [
                str(args.engine), "-m", str(args.model), "-t", str(args.threads), "-ngl", "0", "-c", "1024",
                "-n", "110", "--temp", "0", "--no-warmup", "--no-conversation", "--no-display-prompt",
                "--no-escape", "--simple-io", "-f", str(prompt)
            ]
            start = time.monotonic()
            result = subprocess.run(command, capture_output=True, timeout=70, creationflags=subprocess.CREATE_NO_WINDOW)
            if result.returncode != 0:
                raise RuntimeError(result.stderr.decode("utf-8", errors="replace")[-500:])
            # 生成长度恰好截在汉字中间时保留替换字符，计为失败并继续评估剩余样本
            answer = result.stdout.decode("utf-8", errors="replace").split("[end of text]")[0].strip()
            problems = inspect(sample, answer)
            if not problems:
                passed += 1
            item = {"序号": idx, "数据类型": "模拟数据", "任务": sample["任务"], "回答": answer,
                    "待核对": problems, "用时秒": round(time.monotonic() - start, 3)}
            file.write(json.dumps(item, ensure_ascii=False) + "\n")
            file.flush()
            if (idx + 1) % 10 == 0 or idx == 0:
                print("已评估", idx + 1, "自动检查通过", passed, flush=True)
    print("总计", len(rows), "自动检查通过", passed, flush=True)


if __name__ == "__main__":
    main()
