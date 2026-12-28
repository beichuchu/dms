# 生成标有模拟数据的驾驶报告问答，按提问方式划分训练与留出集合
import argparse
import json
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SYSTEM = ("你是驾驶报告复核助手。根据提供的报告和问题，用简短中文分析值得关注的现象，并说明怎么核对。"
          "具体数值已在界面列出，不复述数字。不猜测原因，不添加未记录的行为，不操作设备。"
          "监测异常只说明画面可用性。仅有模拟记录时明确标明模拟数据。")
PROMPTS = {
    "概况": ["总结本次行程", "帮我分析本次驾驶报告", "哪些地方需要留意", "概括下驾驶表现", "这次有什么值得注意的",
             "给我的这趟记录写个简短点评", "请按记录简要讲讲情况", "能从本次行程中看出什么", "对这份记录有哪些建议"],
    "复核": ["哪次告警最值得看", "这条事件要怎么看", "为什么需要核对这个告警", "帮我分析重点事件", "这条记录的依据可信吗",
             "从哪一处回放开始比较好", "看完这段监测我该查什么", "哪段证据适合优先检查", "你会先看哪次提醒"],
    "专项": ["{name}的记录说明什么", "为什么会报{name}", "这趟有{name}吗", "{name}需要复核哪些内容", "分析一下{name}",
             "请帮我看一下跟{name}有关的情况", "怎么看待这里的{name}提醒", "报告里有出现{name}的情况吗", "我该怎么排查{name}"],
    "对比": ["和上一次相比怎么样", "最近两次变化大吗", "和上次对比", "比较两次报告", "这次比之前好点没有",
             "同一来源的前后两份记录有何变化", "请对照上回的情况作个点评", "和上次比告警是多了还是少了", "比上一回的告警次数有变化吗"],
    "时长": ["这次监测时间够吗", "有效监测如何理解", "能看出有效时长吗", "这次的监测覆盖如何", "有效时间指什么",
             "录到的时间和有效时长有什么区别", "这次真正能观察的时间怎么算", "怎样理解可用时长", "这段录像的有效时间如何统计"]
}
# 每项保留可从报告或原始画面核对的内容，避免把模型输出写成已确认的驾驶事实
REVIEW = {
    "低头": ["对照正视时的俯仰角，回看头部向下偏转的过程。", "核对下巴和鼻尖的变化，并检查个人正视参考值。", "查看俯仰角变化是否连续，留意镜头高度对基准的影响。"],
    "仰头": ["把上仰时的头姿与正视参考值放在一起核对。", "回看头部向上偏转前后的画面，并检查俯仰角变化。"],
    "持续转头": ["检查偏航角偏离正视方向的时段，回看转头和回正的过程。", "从头姿曲线定位持续偏转的区间，再核对原画面。"],
    "持续闭眼": ["查看眼部关键点与开合比，核对闭合是否连续。", "对照眼睛开合比和个人睁眼基准，检查闭合时段的画面质量。"],
    "哈欠": ["回看嘴部张开的过程，结合嘴部开合比核对持续时间。", "查看嘴部关键点和张口幅度，排查说话等相似动作。"],
    "视线离开": ["对照眼部位置和头姿变化，确认视线偏离的持续区间。", "回看瞳孔和眼角的位置，留意眼周是否清晰。"],
    "手机使用": ["查看手机框与驾驶员手部的位置，排查邻座物品的干扰。", "核对手机检测框是否持续落在驾驶员区域，结合手部动作复核。"],
    "手持电话": ["核对电话出现的区域和手部动作，留意记录的来源。", "结合时间轴检查手持动作的持续区间。"],
    "喝水": ["回看杯口与嘴部的接触过程，注意杯底朝向镜头时的短暂漏检。", "检查杯子或水瓶是否靠近嘴部，核对拿起和放下的过程。"],
    "吸烟": ["复核烟支与手指、口部的相对位置，注意细小目标的识别误差。", "查看烟支靠近口部的连续画面，排查手指和细长物品的干扰。"],
    "双手离盘": ["核对方向盘和双手能否同时看清，再检查离盘时段。", "检查方向盘区域是否完整入镜，复核手部位置。"],
    "人脸不在摄像头范围内": ["确认驾驶员位于画面中间，再检查座椅位置和摄像头取景范围。", "核对人脸离开中央取景区的时段，检查视野能否覆盖头部。"],
    "摄像头被部分遮挡": ["检查镜头边缘是否有遮挡物，再看驾驶员区域能否完整成像。", "复核画面的局部异常区域，检查镜头附近的遮挡物和光照。"],
    "摄像头被完全遮挡": ["检查镜头前方、照明和视频输入，确认画面是否恢复。", "回看整幅画面失去细节的时段，先排查镜头遮挡或光线不足。"],
    "人脸被遮挡": ["检查口鼻及眼周是否可见，核对遮挡前后的人脸跟踪情况。", "查看面部轮廓和关键点能否稳定跟踪，检查遮住人脸的物体。"],
    "头发遮挡眼睛": ["检查发丝是否覆盖眼周，确认双眼重新清晰可见后再核对眼部指标。", "回看头发与眼睛重叠的区域，避免把遮挡误读成闭眼。"],
    "眼部被遮挡": ["检查眼周遮挡和反光，确认眼睛开合比能否可靠测量。", "核对眼睛是否清晰入镜，遮挡期间的视线判断需要谨慎。"]
}
QUALITY = set(list(REVIEW)[11:])


# rng控制复现，i确定样本场景，split分别使用训练、开发和最终测试的不同提问措辞
def example(rng, i, split):
    name = list(REVIEW)[i % len(REVIEW)]
    task = ["概况", "复核", "专项", "对比", "时长", "复核", "专项", "概况"][i % 8]
    questions = [PROMPTS[task][:5], PROMPTS[task][5:7], PROMPTS[task][7:]][split]
    question = rng.choice(questions).format(name=name)
    simulated = rng.random() < 0.12
    source = "演示回放（模拟数据）" if simulated else "本机摄像头"
    total = rng.randint(30, 5400)
    valid = round(total * rng.uniform(0.32, 1.0), 1)
    n = rng.choice([1, 1, 2, 3, 4, 5])
    alerts = n + rng.randint(0, 6)
    high = rng.choice([True, False])
    if name in {"喝水", "哈欠", "视线离开", "双手离盘"}:
        high = False
    severity = "高风险" if high else "预警"
    duration = round(rng.uniform(3.2 if high else 1.3, 7.9 if high else 2.8), 1)
    if i % 13 == 0:
        alerts = 0
        n = 0
    if task == "专项" and i % 5 == 0:
        n = 0
    if i % 31 == 0:
        valid = 0
        if name not in QUALITY:
            alerts = n = 0
    risk = 0 if not alerts or name in QUALITY else round(rng.uniform(0.1, 23), 1)
    risk_text = f"{risk:g}%" if valid else "缺少有效观测"
    previous = max(0, alerts + rng.choice([-3, -2, 0, 2, 4])) if i % 9 else None
    lines = [f"问题={question}", f"来源={source}", f"有效秒={valid:g}，告警={alerts}，风险占比={risk_text}"]
    if task == "对比":
        lines.append("上次告警=" + ("无记录" if previous is None else str(previous)))
        # 比较方向和线上报告采用同一口径，模型不负责心算
        if previous is not None:
            change = "增加" if alerts > previous else "减少"
            if alerts == previous:
                change = "持平"
            lines.append("告警次数变化=" + change)
    if task not in {"时长", "对比"} and (n or task == "专项"):
        detail = f"，等级={severity}，持续秒={duration:g}" if n else ""
        lines.append(f"关注={name}，次数={n}{detail}")
    if task == "时长":
        if not valid:
            answer = "本次缺少有效观测，不能根据监控开启时间判断驾驶表现。请检查画面和跟踪状态。"
        else:
            answer = rng.choice(["有效监测只累计能够可靠跟踪驾驶员的时间。核对报告里的未判定时长，可以看出哪些区间缺少观测。",
                                 "有效时长反映实际能够评估的区间。核对总时长和未判定时长，避免把断流和丢失人脸的时间算进去。"])
    elif task == "对比":
        if previous is None:
            answer = "缺少同来源的上次行程，暂时无法比较变化。可以先复核本次告警记录。"
        else:
            answer = "与同来源上次行程相比，告警次数" + change + "。" + rng.choice([
                "还应核对两次的有效时长和具体告警类别，再判断变化。", "监测时间和画面质量会影响次数，建议结合有效观测区间复核。"])
    elif not valid and not n:
        answer = "本次缺少有效观测，暂时无法判断驾驶状态。请先确认驾驶员和摄像头画面是否清晰。"
    elif not n:
        if task == "专项":
            answer = "这趟没有记录" + name + "告警。结论限于当前报告中能够评估的时段。"
        else:
            answer = rng.choice(["本次没有记录告警。建议核对有效监测覆盖范围，缺少观测的时段仍无法判断。",
                                 "报告中未见告警记录，复核时还需留意未判定时长和画面质量。"])
    else:
        if name in QUALITY:
            start = name + "影响了监测可靠性。"
            if n > 1:
                start = name + "反复出现，部分时段的指标无法可靠判断。"
        elif high:
            start = rng.choice(["优先复核" + name + "的高风险记录。", name + "达到了高风险等级，建议优先回看。"])
        elif n > 1:
            start = rng.choice([name + "预警多次出现，建议对照各次触发时刻。", "本次反复记录到" + name + "预警。"])
        else:
            start = rng.choice(["这次记录了" + name + "预警。", "建议从" + name + "的预警时刻开始复核。"])
        answer = start + rng.choice(REVIEW[name])
    if simulated:
        answer = "以下基于模拟数据。" + answer
    return {"数据类型": "模拟数据", "任务": task, "关注": name, "次数": n, "等级": severity if n else None,
            "有效秒": valid, "告警": alerts, "上次告警": previous, "演示": simulated,
            "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": "\n".join(lines)},
                         {"role": "assistant", "content": answer}]}


# 输出显式标注的模拟数据，三个集合的完整问题文本不重叠
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=ROOT / "训练" / "助手")
    parser.add_argument("--seed", type=int, default=24601)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    for split, size, filename in [(0, 1360, "模拟问答-训练.jsonl"), (1, 136, "模拟问答-留出.jsonl"),
                                  (2, 272, "模拟问答-测试.jsonl")]:
        rng = random.Random(args.seed + split)
        with (args.output / filename).open("w", encoding="utf-8") as file:
            for i in range(size):
                row = example(rng, i + 10001 * split, split)
                file.write(json.dumps(row, ensure_ascii=False) + "\n")
        print(filename, size, "条")


if __name__ == "__main__":
    main()
