"""Compute RESULTS.md figures from Harbor run files, and collect Best's decision records.

    python scripts/results.py runs [--ids HELDOUT.md] [--collect]

Reads runs/<A|B|Best>/<trial>/ as Harbor 0.28.0 writes it:
  result.json          task_name, verifier_result.rewards.reward, agent_execution timing
  agent/pi.txt         Pi's JSON events; every assistant `message_end` carries provider, model,
                       usage (input, cacheRead, cacheWrite, output) and durationMs
  agent/router/        Best only: <task>.decisions.jsonl and <task>.receipt.json from the plugin

--collect copies Best's decision records to traces/<task>.decisions.jsonl with each record's
`outcome` set to the task's verifier result, and receipts to traces/<task>.receipt.json.

Definitions (also in RESULTS.md):
  passed          reward >= 1 from the repository's own tests; a trial with no reward counts as failed
  cost            list prices from policy/routing-policy.json (we paid $0 on free tiers);
                  uncached input = input + cacheWrite tokens; cached input = cacheRead tokens
  cost per passed total cost of the configuration over all held-out tasks / tasks passed
  cache hit rate  cacheRead / (input + cacheRead + cacheWrite), over all calls
  latency         median of message_end.durationMs over assistant calls that did not error
  wall-clock      agent_execution finished - started, per task (median, and total)
  switches        decision records with switched = true (call and sub-task level); 0 for A and B
Sub-task children of Best report usage through the plugin's sub-task record, not pi.txt, so their
tokens are added from the decision records.
"""

import argparse
import json
import re
import shutil
import statistics
from datetime import datetime
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
TASK_ID = re.compile(r"\b[\w.-]+__[\w.-]+-\d+(?:_[a-z]+)?\b")
CONFIGS = ("A", "B", "Best")


def prices() -> dict[str, dict]:
    pol = json.loads((REPO / "policy" / "routing-policy.json").read_text(encoding="utf-8"))
    out = {}
    for m in pol["models"].values():
        out[f"{m['provider']}/{m['id']}"] = m["pricePerMTok"]
    return out


def ts(s: str | None) -> datetime | None:
    return datetime.fromisoformat(s.replace("Z", "+00:00")) if s else None


def read_jsonl(p: Path):
    if not p.exists():
        return
    for line in p.read_text(encoding="utf-8", errors="replace").splitlines():
        try:
            yield json.loads(line)
        except json.JSONDecodeError:
            continue


def trial_dirs(job: Path) -> list[Path]:
    return sorted(d for d in job.iterdir() if d.is_dir() and (d / "config.json").exists())


def analyse(job: Path, ids: list[str], P: dict) -> dict:
    tasks: dict[str, dict] = {}
    for d in trial_dirs(job):
        res = json.loads((d / "result.json").read_text(encoding="utf-8")) if (d / "result.json").exists() else {}
        name = res.get("task_name") or d.name.rsplit("__", 1)[0]
        name = name.split("/")[-1]
        rewards = (res.get("verifier_result") or {}).get("rewards") or {}
        reward = rewards.get("reward")
        ex = res.get("agent_execution") or {}
        wall = None
        if ex.get("started_at") and ex.get("finished_at"):
            wall = (ts(ex["finished_at"]) - ts(ex["started_at"])).total_seconds()
        calls = []
        for e in read_jsonl(d / "agent" / "pi.txt"):
            m = e.get("message") or {}
            if e.get("type") == "message_end" and m.get("role") == "assistant":
                u = m.get("usage") or {}
                calls.append({
                    "model": f"{m.get('provider')}/{m.get('model')}",
                    "input": u.get("input", 0), "cacheRead": u.get("cacheRead", 0),
                    "cacheWrite": u.get("cacheWrite", 0), "output": u.get("output", 0),
                    "ms": m.get("durationMs"), "error": m.get("stopReason") == "error",
                })
        decisions = [r for r in read_jsonl(next(iter((d / "agent" / "router").glob("*.decisions.jsonl")), Path("-"))) if "rule" in r]
        for r in decisions:
            if r.get("level") == "subtask" and r.get("usage"):
                u = r["usage"]
                calls.append({"model": u["model"], "input": u["input"], "cacheRead": u["cacheRead"],
                              "cacheWrite": u["cacheWrite"], "output": u["output"], "ms": None, "error": False, "subtask": True})
        tasks[name] = {"dir": d, "reward": reward, "passed": (reward or 0) >= 1, "wall": wall, "calls": calls,
                       "switches": sum(1 for r in decisions if r.get("switched")), "decisions": len(decisions),
                       "exception": (res.get("exception_info") or {}).get("exception_type")}

    def cost(c):
        p = P.get(c["model"])
        if p is None:
            raise SystemExit(f"no list price for {c['model']} in the policy")
        return (c["cacheRead"] * p["cacheRead"] / 1e6,
                (c["input"] + c["cacheWrite"]) * p["input"] / 1e6,
                c["output"] * p["output"] / 1e6)

    rows = [tasks.get(i) for i in ids]
    present = [t for t in rows if t]
    allcalls = [c for t in present for c in t["calls"]]
    cached = sum(cost(c)[0] for c in allcalls)
    uncached = sum(cost(c)[1] for c in allcalls)
    out_ = sum(cost(c)[2] for c in allcalls)
    passed = sum(1 for t in present if t["passed"])
    read = sum(c["cacheRead"] for c in allcalls)
    prompt = sum(c["input"] + c["cacheRead"] + c["cacheWrite"] for c in allcalls)
    lat = [c["ms"] for c in allcalls if c["ms"] is not None and not c["error"]]
    walls = [t["wall"] for t in present if t["wall"] is not None]
    mix: dict[str, int] = {}
    for c in allcalls:
        mix[c["model"]] = mix.get(c["model"], 0) + 1
    total = cached + uncached + out_
    return {
        "tasks": tasks, "missing": [i for i, t in zip(ids, rows) if not t], "passed": passed, "n": len(ids),
        "cost": {"cached": cached, "uncached": uncached, "output": out_, "total": total},
        "per_passed": (total / passed) if passed else None,
        "cache_hit": read / prompt if prompt else 0.0,
        "median_latency_s": statistics.median(lat) / 1000 if lat else None,
        "median_wall_s": statistics.median(walls) if walls else None, "total_wall_s": sum(walls),
        "calls": len(allcalls), "switches": sum(t["switches"] for t in present), "mix": mix,
    }


def collect(job: Path, r: dict) -> None:
    dest = REPO / "traces"
    dest.mkdir(exist_ok=True)
    for name, t in r["tasks"].items():
        outcome = "passed" if t["passed"] else ("failed" if t["reward"] is not None else f"no-result:{t['exception'] or 'unknown'}")
        for f in (t["dir"] / "agent" / "router").glob("*.decisions.jsonl"):
            lines = []
            for rec in read_jsonl(f):
                if "rule" in rec:
                    rec["outcome"] = outcome
                    rec["reward"] = t["reward"]
                lines.append(json.dumps(rec))
            (dest / f"{name}.decisions.jsonl").write_text("\n".join(lines) + "\n", encoding="utf-8")
        for f in (t["dir"] / "agent" / "router").glob("*.receipt.json"):
            shutil.copy(f, dest / f"{name}.receipt.json")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("runs", nargs="?", default="runs")
    ap.add_argument("--ids", default="HELDOUT.md")
    ap.add_argument("--collect", action="store_true")
    ap.add_argument("--json", default=None, help="also write all figures to this file")
    a = ap.parse_args()
    ids = list(dict.fromkeys(TASK_ID.findall((REPO / a.ids).read_text(encoding="utf-8"))))
    P = prices()
    res = {}
    for cfg in CONFIGS:
        job = REPO / a.runs / cfg
        if job.exists():
            res[cfg] = analyse(job, ids, P)
    if a.collect and "Best" in res:
        collect(REPO / a.runs / "Best", res["Best"])

    f = lambda x, d=4: "n/a" if x is None else f"{x:.{d}f}"
    print(f"Held-out tasks: {len(ids)}\n")
    print("| Config | Passed | Total cost, list $ | Cost per passed task, list $ (cached / uncached / output) | Paid | Cache hit | Median latency per call | Median wall-clock per task | Switches |")
    print("|---|---|---|---|---|---|---|---|---|")
    for cfg, r in res.items():
        c = r["cost"]
        pp = r["per_passed"]
        split = "n/a (0 passed)" if not r["passed"] else (
            f"${f(pp)} (${f(c['cached']/r['passed'])} / ${f(c['uncached']/r['passed'])} / ${f(c['output']/r['passed'])})")
        print(f"| {cfg} | {r['passed']}/{r['n']} | ${c['total']:.4f} | {split} | $0 | {r['cache_hit']:.1%} | {f(r['median_latency_s'],1)} s | {f(r['median_wall_s'],0)} s | {r['switches']} |")
    print()
    for cfg, r in res.items():
        print(f"{cfg}: total list cost ${r['cost']['total']:.4f}, {r['calls']} calls, missing ids: {r['missing'] or 'none'}, mix {r['mix']}")
        for i in ids:
            t = r["tasks"].get(i)
            if t:
                print(f"   {i}: reward={t['reward']} wall={f(t['wall'],0)}s calls={len(t['calls'])} switches={t['switches']} exception={t['exception']}")
    if a.json:
        slim = {k: {kk: vv for kk, vv in v.items() if kk != "tasks"} | {"tasks": {n: {kk: vv for kk, vv in t.items() if kk not in ('dir', 'calls')} | {"calls": len(t['calls'])} for n, t in v["tasks"].items()}} for k, v in res.items()}
        Path(a.json).write_text(json.dumps(slim, indent=2, default=str), encoding="utf-8")


if __name__ == "__main__":
    main()
