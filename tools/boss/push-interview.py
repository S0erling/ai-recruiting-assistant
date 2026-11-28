# -*- coding: utf-8 -*-
"""把「进入面试环节」的候选人写入飞书「面试台账」表。

数据源：03-interview/<姓名>.md 的「面试安排」表 + 02-sourcing/dedup-ledger.csv
范围：台账状态 ∈ {待发邀约, 已约谈, 面试中} —— 即已排期或已进入约面流程的人，不含全量候选人。
"""
import csv
import io
import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
LEDGER = os.path.join(ROOT, "02-sourcing", "dedup-ledger.csv")
BASE_TOKEN = "JiMfbZR5Ua1Wbmsoxtvc8GbAn1e"
TABLE_ID = "tblXJbgxoP693fsy"
CLI = r"C:\Users\Administrator\.workbuddy\binaries\node\versions\22.22.2-7\lark-cli.cmd"
CLI = CLI if os.path.exists(CLI) else r"C:\Users\Administrator\.workbuddy\binaries\node\versions\22.22.2-6\lark-cli.cmd"

INTERVIEW_STATUS = {"待发邀约", "已约谈", "面试中"}
ADDR = "广州白云区岗贝路148号成盛科创园1栋413"


def run(args, payload=None):
    cmd = [CLI] + args
    if payload is not None:
        pf = os.path.join(ROOT, "runtime", "tmp", "_lark_payload.json")
        with open(pf, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False)
        cmd += ["--json", "@" + pf]
    env = dict(os.environ, MSYS_NO_PATHCONV="1")
    p = subprocess.run(cmd, capture_output=True, env=env)
    def dec(b):
        for enc in ("utf-8", "gbk", "latin-1"):
            try:
                return (b or b"").decode(enc)
            except Exception:
                continue
        return ""
    out, err = dec(p.stdout).strip(), dec(p.stderr).strip()
    try:
        return json.loads(out)
    except Exception:
        return {"ok": False, "raw": out[:400], "err": err[:400]}


def ledger_rows():
    raw = open(LEDGER, "rb").read().decode("utf-8-sig")
    return list(csv.DictReader(io.StringIO(raw)))


def interview_time(name):
    """从 03-interview/<姓名>.md 解析第一轮时间，返回 (日期, 时间, 状态)。"""
    path = os.path.join(ROOT, "03-interview", f"{name}.md")
    if not os.path.exists(path):
        return None
    for line in open(path, encoding="utf-8"):
        if line.startswith("| 第一轮"):
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if len(cells) >= 5 and cells[1]:
                parts = cells[1].split()
                date = parts[0] if parts else ""
                tm = parts[1] if len(parts) > 1 else ""
                return date, tm, cells[4].replace("邀约已发，", "").strip()
    return None


def main():
    rows = [r for r in ledger_rows() if (r.get("状态") or "").strip() in INTERVIEW_STATUS]
    print(f"面试环节候选人 {len(rows)} 人")

    records = []
    for r in rows:
        name = r["姓名"].strip()
        rec = {"姓名": name, "应聘岗位": [r["应聘岗位"].strip()]}
        if r.get("评级"):
            rec["评级"] = [r["评级"].strip()]
        status = r["状态"].strip()
        info = interview_time(name)
        if info:
            rec["面试日期"] = info[0]
            rec["面试时间"] = info[1]
            rec["状态"] = ["已接受" if "已接受" in info[2] else "已约谈"]
        else:
            rec["状态"] = [status]
            note = r.get("备注") or ""
            for token in ("11-26 16:00", "11-26 10:00", "11-26 10:30", "11-27 14:00", "11-27 14:30"):
                if token in note:
                    rec["面试日期"] = "2026-" + token.split()[0]
                    rec["面试时间"] = token.split()[1]
                    break
        rec["面试形式"] = ["线下面试"]
        rec["面试地点"] = ADDR
        rec["面试官"] = "—"
        rec["简历"] = "BOSS 在线简历已核验；附件简历已接收"
        rec["面试重点"] = (r.get("备注") or "")[:400]
        if rec.get("面试日期"):
            records.append(rec)
        else:
            print(f"  跳过 {name}：尚未确定面试时间（状态 {status}）")

    print(json.dumps(records[:2], ensure_ascii=False, indent=1)[:600])
    resp = run(["base", "+record-batch-create", "--base-token", BASE_TOKEN,
                "--table-id", TABLE_ID], {"create_records": records})
    ok = resp.get("ok")
    print("写入结果:", "成功" if ok else "失败")
    if not ok:
        print(str(resp)[:800])
        sys.exit(1)
    print("条数:", len((resp.get("data") or {}).get("records") or records))


if __name__ == "__main__":
    main()
