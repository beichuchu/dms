# 使用独立的模拟问答对本地Qwen模型进行LoRA微调，保存适配器和合并权重
import argparse
import json
import math
import random
import time
from pathlib import Path

import torch
from peft import LoraConfig, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer, get_cosine_schedule_with_warmup, set_seed

ROOT = Path(__file__).resolve().parents[1]


# path指向标注为模拟数据的问答文件，tokenizer负责用底模的对话模板划分问题和答案
def examples(path, tokenizer):
    samples = []
    for line in path.read_text(encoding="utf-8").splitlines():
        row = json.loads(line)
        if row["数据类型"] != "模拟数据":
            raise ValueError("请只使用经过确认的模拟问答")
        prefix = tokenizer.apply_chat_template(row["messages"][:2], add_generation_prompt=True, tokenize=True)
        reply = tokenizer.encode(row["messages"][2]["content"], add_special_tokens=False) + [tokenizer.eos_token_id]
        samples.append((prefix, reply))
    return samples


# 只对回答部分计算交叉熵，避免在大词表上为问题和填充位置分配无用的预测张量
def answer_loss(model, group, pad):
    width = max(len(q) + len(a) for q, a in group)
    ids = torch.full((len(group), width), pad, dtype=torch.long)
    labels = torch.full_like(ids, -100)
    for i, (q, a) in enumerate(group):
        end = len(q) + len(a)
        ids[i, :end] = torch.tensor(q + a)
        labels[i, len(q) - 1:end - 1] = torch.tensor(a)
    ids, labels = ids.cuda(), labels.cuda()
    qwen = model.get_base_model()
    with torch.autocast("cuda", dtype=torch.bfloat16):
        hidden = qwen.model(input_ids=ids, attention_mask=ids.ne(pad).long(), use_cache=False).last_hidden_state
        active = labels.ne(-100)
        logits = qwen.lm_head(hidden[active])
        return torch.nn.functional.cross_entropy(logits.float(), labels[active])


# 模型输出仅写到指定训练目录，原始权重保持只读
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", type=Path, required=True, help="Qwen2.5-0.5B-Instruct本地目录")
    parser.add_argument("--data", type=Path, default=ROOT / "训练" / "助手")
    parser.add_argument("--output", type=Path, required=True, help="本次微调的独立输出目录")
    parser.add_argument("--epochs", type=int, default=3)
    parser.add_argument("--batch", type=int, default=3)
    parser.add_argument("--accum", type=int, default=4)
    parser.add_argument("--lr", type=float, default=0.00015)
    parser.add_argument("--seed", type=int, default=24601)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    set_seed(args.seed)
    torch.set_num_threads(3)
    torch.cuda.set_per_process_memory_fraction(0.45)
    tokenizer = AutoTokenizer.from_pretrained(args.base, local_files_only=True)
    train = examples(args.data / "模拟问答-训练.jsonl", tokenizer)
    valid = examples(args.data / "模拟问答-留出.jsonl", tokenizer)
    assert not set(tuple(q) for q, _ in train) & set(tuple(q) for q, _ in valid)
    base = AutoModelForCausalLM.from_pretrained(
        args.base, local_files_only=True, torch_dtype=torch.bfloat16, attn_implementation="sdpa"
    ).cuda()
    base.config.use_cache = False
    config = LoraConfig(
        r=12, lora_alpha=24, lora_dropout=0.05, task_type="CAUSAL_LM",
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "up_proj", "down_proj", "gate_proj"]
    )
    model = get_peft_model(base, config)
    params = [p for p in model.parameters() if p.requires_grad]
    trainable = sum(p.numel() for p in params)
    optimizer = torch.optim.AdamW(params, lr=args.lr, weight_decay=0.01)
    batches = math.ceil(len(train) / args.batch)
    steps = math.ceil(batches / args.accum) * args.epochs
    schedule = get_cosine_schedule_with_warmup(optimizer, max(2, steps // 15), steps)
    record = {"数据类型": "模拟数据", "训练样本": len(train), "留出样本": len(valid), "可训练参数": trainable,
              "随机种子": args.seed, "轮次": args.epochs, "单批": args.batch, "累积": args.accum,
              "学习率": args.lr, "秩": config.r, "记录": []}
    print("准备完成", record, flush=True)
    start = time.monotonic()
    step = 0
    pad = tokenizer.pad_token_id
    for epoch in range(args.epochs + 1):
        losses = []
        if epoch:
            random.shuffle(train)
            model.train()
            optimizer.zero_grad(set_to_none=True)
            for i in range(batches):
                group = train[i * args.batch:(i + 1) * args.batch]
                loss = answer_loss(model, group, pad)
                size = min(args.accum, batches - (i // args.accum) * args.accum)
                (loss / size).backward()
                losses.append(loss.detach().item())
                if (i + 1) % args.accum == 0 or i + 1 == batches:
                    torch.nn.utils.clip_grad_norm_(params, 1.0)
                    optimizer.step()
                    schedule.step()
                    optimizer.zero_grad(set_to_none=True)
                    step += 1
                    if step % 10 == 0 or step == 1:
                        print("步数", step, "/", steps, "近期损失", round(sum(losses[-20:]) / len(losses[-20:]), 4),
                              "显存峰值MB", round(torch.cuda.max_memory_allocated() / 1e6),
                              "已用秒", round(time.monotonic() - start), flush=True)
        model.eval()
        held = []
        with torch.inference_mode():
            for i in range(0, len(valid), args.batch):
                held.append(answer_loss(model, valid[i:i + args.batch], pad).item())
        entry = {"轮次": epoch, "步数": step, "训练损失": sum(losses) / len(losses) if losses else None,
                 "留出损失": sum(held) / len(held), "用时秒": round(time.monotonic() - start, 1)}
        record["记录"].append(entry)
        print("本轮记录", entry, flush=True)
        (args.output / "训练记录.json").write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")
        if epoch:
            model.save_pretrained(args.output / f"adapter-{epoch}", safe_serialization=True)
    merged = model.merge_and_unload(safe_merge=True)
    merged.config.use_cache = True
    merged.save_pretrained(args.output / "merged", safe_serialization=True)
    tokenizer.save_pretrained(args.output / "merged")
    print("已保存合并权重", flush=True)


if __name__ == "__main__":
    main()
