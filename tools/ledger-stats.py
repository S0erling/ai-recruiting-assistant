#!/usr/bin/env python3
"""台账统计：把 dedup-ledger.csv 与 screening-detail.csv 汇总成可读报告。

用法:
    python tools/ledger-stats.py            # 打印到终端
    python tools/ledger-stats.py --md       # 同时写入 runtime/reports/<日期>-台账统计.md
"""
import csv
import os
import sys
from collections import Counter, defaultdict
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LEDGER = os.path.join(ROOT, "02-sourcing", "dedup-ledger.csv")
DETAIL = os.path.join(ROOT, "02-sourcing", "screening-detail.csv")

STAGE_OF = {
    "未处理": "待初筛", "未初筛": "待初筛", "待初筛": "待初筛",
    "待沟通": "待沟通", "信息不全": "待沟通",
    "初筛通过": "沟通中", "第一轮沟通": "沟通中", "第二轮沟通": "沟通中", "第三轮沟通": "沟通中",
    "待确认": "待决策", "观望": "待决策", "待发邀约": "待决策",
    "发出邀约": "面试", "已接受邀约": "面试", "面试中": "面试",
    "面试结束": "已面试", "offer": "已面试", "已发offer": "已面试", "已接受offer": "已面试",
    "入职": "入职", "已入职": "入职",
    "初筛不合适": "已结束", "已拒": "已结束", "已排除": "已结束", "无法线下到面": "已结束",
}
STAGES = ["待初筛", "待沟通", "沟通中", "待决策", "面试", "已面试", "入职", "已结束", "未归类"]


def read_csv(path):
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def bar(n, total, width=18):
    if not total:
        return ""
    filled = round(width * n / total)
    return "█" * filled + "·" * (width - filled)


def main():
    ledger = read_csv(LEDGER)
    detail = read_csv(DETAIL)
    out = []

    def p(line=""):
        out.append(line)

    p(f"台账统计 · {date.today().isoformat()}")
    p("=" * 46)
    p(f"候选人总数 {len(ledger)} 人 ｜ 已出评估 {len(detail)} 人")

    unknown = [r["姓名"] for r in ledger if r.get("状态", "") not in STAGE_OF]
    if unknown:
        p(f"⚠ 状态未在枚举内（会被看板归入未归类）：{'、'.join(unknown)}")
    p()

    by_role = defaultdict(list)
    for r in ledger:
        by_role[r.get("应聘岗位", "未标注")].append(r)

    p("一、按岗位 × 阶段")
    p("-" * 46)
    for role, items in sorted(by_role.items(), key=lambda kv: -len(kv[1])):
        p(f"{role}（{len(items)} 人）")
        c = Counter(STAGE_OF.get(r.get("状态", ""), "未归类") for r in items)
        for s in STAGES:
            if c.get(s):
                p(f"  {s:<6} {c[s]:>3}  {bar(c[s], len(items))}")
        p()

    p("二、硬门槛通过率（来自 screening-detail.csv）")
    p("-" * 46)
    if not detail:
        p("  宽表为空，尚无评估明细。")
    else:
        for role in sorted({r["应聘岗位"] for r in detail}):
            items = [r for r in detail if r["应聘岗位"] == role]
            n = len(items)
            p(f"{role}（已评估 {n} 人）")
            for dim in ["学历判定", "年限判定", "行业判定", "技能判定"]:
                ok = sum(1 for r in items if r.get(dim) == "达标")
                p(f"  {dim[:2]:<4} 达标 {ok:>2}/{n}  {bar(ok, n)}")
            passed = sum(1 for r in items if r.get("综合判定") == "达标")
            p(f"  综合   达标 {passed:>2}/{n}  {bar(passed, n)}")
            p()

    p("三、不达标原因")
    p("-" * 46)
    reasons = Counter(r["不达标原因"] for r in detail if r.get("不达标原因"))
    if not reasons:
        p("  （无）")
    for reason, n in reasons.most_common():
        p(f"  {n} 人  {reason}")
    p()

    p("四、下一步待办")
    p("-" * 46)
    todo = Counter()
    for r in ledger:
        st = r.get("状态", "")
        if st in ("待初筛", "未初筛"):
            todo["待初筛"] += 1
        elif st == "初筛通过":
            todo["待安排联系"] += 1
        elif st == "待确认":
            todo["等你拍板"] += 1
    if not todo:
        p("  （无）")
    for k, v in todo.items():
        p(f"  {k}：{v} 人")

    text = "\n".join(out)
    print(text)

    if "--md" in sys.argv:
        d = os.path.join(ROOT, "runtime", "reports")
        os.makedirs(d, exist_ok=True)
        path = os.path.join(d, f"{date.today().isoformat()}-台账统计.md")
        with open(path, "w", encoding="utf-8") as f:
            f.write("```\n" + text + "\n```\n")
        print(f"\n已写入 {path}")


if __name__ == "__main__":
    main()
