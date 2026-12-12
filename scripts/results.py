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
import math
import statistics
from datetime import datetime
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
TASK_ID = re.compile(r"\b[\w.-]+__[\w.-]+-\d+(?:_[a-z]+)?\b")
CONFIGS = ("A", "B", "Best")


POLICY_JSON = json.loads((Path(__file__).resolve().parent.parent / "policy" / "routing-policy.json").read_text(encoding="utf-8"))
KEY = {f"{m['provider']}/{m['id']}": k for k, m in POLICY_JSON["models"].items()}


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
        turns = 0
        for e in read_jsonl(d / "agent" / "pi.txt"):
            if e.get("type") == "turn_end":
                turns += 1  # Harbor's max_turns counts these, errored calls included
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
        pi_calls = [c for c in calls if not c.get("subtask")]
        ar = res.get("agent_result") or {}
        harbor_match = None
        if ar.get("n_input_tokens") is not None:
            harbor_match = (ar.get("n_input_tokens") == sum(c["input"] + c["cacheRead"] for c in pi_calls)
                            and ar.get("n_cache_tokens") == sum(c["cacheRead"] for c in pi_calls)
                            and ar.get("n_output_tokens") == sum(c["output"] for c in pi_calls))
        prev = tasks.get(name)
        if prev is not None:
            prev_key = (prev["reward"] is not None, prev["finished"] or "")
            if prev_key >= (reward is not None, res.get("finished_at") or ""):
                continue
        tasks[name] = {"finished": res.get("finished_at"), "trial": d.name, "reward": reward, "passed": (reward or 0) >= 1, "wall": wall, "calls": calls,
                       # Switches of the agent loop's model (what the 6-switch guard counts); sub-tasks on another
                       # model and compaction summaries are counted apart, as the receipt counts them all together.
                       "switches": sum(1 for r in decisions if r.get("switched") and r.get("level") == "call" and r.get("reason") != "direct"),
                       "switches_other": sum(1 for r in decisions if r.get("switched") and not (r.get("level") == "call" and r.get("reason") != "direct")),
                       "decisions": len(decisions),
                       "exception": (res.get("exception_info") or {}).get("exception_type"),
                       "dir": d, "decision_records": decisions, "harbor_match": harbor_match, "turns": turns,
                       "trial_wall": (ts(res["finished_at"]) - ts(res["started_at"])).total_seconds() if res.get("started_at") and res.get("finished_at") else None}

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
    jr = json.loads((job / "result.json").read_text(encoding="utf-8")) if (job / "result.json").exists() else {}
    return {"retries": (jr.get("stats") or {}).get("n_retries", 0),
        "tasks": tasks, "missing": [i for i, t in zip(ids, rows) if not t], "passed": passed, "n": len(ids),
        "cost": {"cached": cached, "uncached": uncached, "output": out_, "total": total},
        "per_passed": (total / passed) if passed else None,
        "cache_hit": read / prompt if prompt else 0.0,
        "median_latency_s": statistics.median(lat) / 1000 if lat else None,
        "p90_latency_s": sorted(lat)[math.ceil(0.9 * len(lat)) - 1] / 1000 if lat else None,  # nearest rank
        "over_target": sum(1 for x in lat if x > POLICY_JSON["latencyTargetSecPerCall"] * 1000), "n_lat": len(lat),
        "median_wall_s": statistics.median(walls) if walls else None, "total_wall_s": sum(walls),
        "calls": len(allcalls), "switches": sum(t["switches"] for t in present), "switches_other": sum(t["switches_other"] for t in present), "mix": mix,
    }


def call_cost(c: dict, P: dict) -> float:
    p = P[c["model"]]
    return (c["cacheRead"] * p["cacheRead"] + (c["input"] + c["cacheWrite"]) * p["input"] + c["output"] * p["output"]) / 1e6


def prompt_cost(u: dict, P: dict) -> float:
    """List price of the prompt side of one reported call (what the plugin's estimate prices)."""
    p = P[u["model"]]
    return (u["cacheRead"] * p["cacheRead"] + (u["input"] + u["cacheWrite"]) * p["input"]) / 1e6


def estimate_check(best: dict, P: dict) -> dict:
    """Each call-level decision's estimate for the model that ran (stay, or switch when it switched)
    against the usage the provider reported for that same call."""
    rows = []
    for name, t in best["tasks"].items():
        for r in t["decision_records"]:
            u = r.get("usage") or {}
            if r.get("level") != "call" or not u or u.get("stopReason") == "error" or u.get("error"):
                continue
            est = (r.get("estimates") or {}).get("switch" if r.get("switched") else "stay")
            if not est or u.get("model") not in P:
                continue
            if est.get("model") and KEY.get(u["model"]) and est["model"] != KEY[u["model"]]:
                continue  # another model answered (catalog fallback): the estimate was for a different model
            actual_prompt = u["input"] + u["cacheRead"] + u["cacheWrite"]
            est_prompt = est["cachedTokens"] + est["uncachedTokens"]
            if not actual_prompt:
                continue
            rows.append({"task": name, "call": r["call"], "switched": bool(r.get("switched")), "model": u["model"],
                         "ratio": est_prompt / actual_prompt, "est_cached": est["cachedTokens"], "cached": u["cacheRead"],
                         "prompt": actual_prompt, "est_usd": est["usd"], "usd": prompt_cost(u, P)})
    if not rows:
        return {"n": 0}
    ratios = sorted(x["ratio"] for x in rows)
    q = lambda f: ratios[min(len(ratios) - 1, int(f * len(ratios)))]
    sw = [x for x in rows if x["switched"]]
    return {
        "n": len(rows),
        "prompt_ratio_median": statistics.median(ratios), "prompt_ratio_p10": q(0.1), "prompt_ratio_p90": q(0.9),
        "prompt_within_10pct": sum(1 for x in ratios if abs(x - 1) <= 0.10) / len(rows),
        "cached_exact": sum(1 for x in rows if x["est_cached"] == x["cached"]) / len(rows),
        "cached_within_5pct_of_prompt": sum(1 for x in rows if abs(x["est_cached"] - x["cached"]) <= 0.05 * x["prompt"]) / len(rows),
        "est_usd_total": sum(x["est_usd"] for x in rows), "usd_total": sum(x["usd"] for x in rows),
        "switch_rows": sw,
        "by_model": {m: {"n": len(xs), "cached_exact": sum(1 for x in xs if x["est_cached"] == x["cached"]) / len(xs),
                         "est_cached": sum(x["est_cached"] for x in xs), "cached": sum(x["cached"] for x in xs),
                         "est_usd": sum(x["est_usd"] for x in xs), "usd": sum(x["usd"] for x in xs)}
                     for m in sorted({x["model"] for x in rows}) for xs in [[x for x in rows if x["model"] == m]]},
    }


def effort_changes(best: dict) -> list[dict]:
    """Consecutive answered calls on the same model where the reasoning effort changed:
    did the provider still read the cache on the second call?"""
    out = []
    for name, t in best["tasks"].items():
        prev = None
        for r in t["decision_records"]:
            u = r.get("usage") or {}
            if r.get("level") != "call" or not u or u.get("stopReason") == "error":
                continue
            if prev and prev["usage"]["model"] == u["model"] and prev.get("effort") != r.get("effort"):
                out.append({"task": name, "call": r["call"], "model": u["model"], "from": prev.get("effort"), "to": r.get("effort"),
                            "read_before": prev["usage"]["cacheRead"], "read_after": u["cacheRead"],
                            "prompt_after": u["input"] + u["cacheRead"] + u["cacheWrite"]})
            prev = r
    return out


def switch_rows(best: dict, P: dict) -> list[dict]:
    out = []
    for name, t in best["tasks"].items():
        for r in t["decision_records"]:
            if not r.get("switched"):
                continue
            e = r.get("estimates") or {}
            u = r.get("usage") or {}
            out.append({"task": name, "call": r.get("call"), "level": r.get("level"), "from": r.get("from"), "to": r.get("to"),
                        "rule": r.get("rule"), "stay": (e.get("stay") or {}), "switch": (e.get("switch") or {}),
                        "payback": e.get("paysBackInCalls"),
                        "actual": (prompt_cost(u, P) if u and u.get("model") in P and u.get("stopReason") != "error" else None),
                        "cacheRead": u.get("cacheRead"), "prompt": (u.get("input", 0) + u.get("cacheRead", 0) + u.get("cacheWrite", 0)) if u else None})
    return out


def markdown(res: dict, ids: list[str], P: dict) -> str:
    f = lambda x, d=4: "n/a" if x is None else f"{x:.{d}f}"
    L = ["| Config | Passed | Cost per passed task, paid | Cost per passed task, list $ (cached / uncached / output) | Total list cost, all held-out tasks | Cache hit rate | Median latency per LLM call | Median wall-clock per task (agent) | Switches |",
         "|---|---|---|---|---|---|---|---|---|"]
    for cfg, r in res.items():
        c = r["cost"]
        split = "n/a (0 passed)" if not r["passed"] else (
            f"${f(r['per_passed'])} (${f(c['cached']/r['passed'])} / ${f(c['uncached']/r['passed'])} / ${f(c['output']/r['passed'])})")
        L.append(f"| {cfg} | {r['passed']}/{r['n']} | $0 | {split} | ${c['total']:.4f} | {r['cache_hit']:.1%} | {f(r['median_latency_s'],1)} s | {f(r['median_wall_s'],0)} s | {r['switches']}{f" (+{r['switches_other']} sub-task or summary)" if r.get('switches_other') else ""} |")
    L += ["", "| Task | " + " | ".join(f"{c}: reward, LLM calls, list $, agent time" for c in res) + " |",
          "|---|" + "---|" * len(res)]
    for i in ids:
        cells = []
        for cfg, r in res.items():
            t = r["tasks"].get(i)
            if not t:
                cells.append("missing")
                continue
            rew = "no result (" + (t["exception"] or "?") + ")" if t["reward"] is None else f"{t['reward']:g}"
            cells.append(f"{rew}, {len(t['calls'])}, ${sum(call_cost(c, P) for c in t['calls']):.4f}, {f(t['wall'],0)} s")
        L.append(f"| `{i}` | " + " | ".join(cells) + " |")
    L += ["", "| Config | LLM calls | Calls that errored | Model mix (calls) | Latency p90 | Calls over the 60 s target | Tasks stopped by the 100-turn cap | Harbor retries | Harbor's token totals match `pi.txt` |", "|---|---|---|---|---|---|---|---|---|"]
    for cfg, r in res.items():
        nerr = sum(1 for i in ids if r["tasks"].get(i) for c in r["tasks"][i]["calls"] if c["error"])
        mix = ", ".join(f"{k.split('/')[-1]}: {v}" for k, v in sorted(r["mix"].items(), key=lambda kv: -kv[1]))
        hm = [r["tasks"][i]["harbor_match"] for i in ids if r["tasks"].get(i)]
        capped = [i.split("__")[1].split("-")[0] for i in ids if r["tasks"].get(i) and r["tasks"][i]["turns"] >= 100]
        L.append(f"| {cfg} | {r['calls']} | {nerr} | {mix} | {f(r['p90_latency_s'],1)} s | {r['over_target']} of {r['n_lat']} | {len(capped)}{' (' + ', '.join(capped) + ')' if capped else ''} | {r.get('retries', 0)} | {sum(1 for x in hm if x)}/{len(hm)} trials |")
    if "Best" in res:
        ec = estimate_check(res["Best"], P)
        if ec.get("n"):
            L += ["", "Estimates against reported usage (Best, call-level decisions with a pre-call estimate: every call but each task's first):", "",
                  "| Calls checked | Prompt tokens, estimate / reported (median, p10–p90) | Within ±10% | Cached tokens exact | Cached within 5% of prompt | Estimated prompt cost | Reported prompt cost at list price |",
                  "|---|---|---|---|---|---|---|",
                  f"| {ec['n']} | {ec['prompt_ratio_median']:.3f} ({ec['prompt_ratio_p10']:.3f}–{ec['prompt_ratio_p90']:.3f}) | {ec['prompt_within_10pct']:.0%} | {ec['cached_exact']:.0%} | {ec['cached_within_5pct_of_prompt']:.0%} | ${ec['est_usd_total']:.4f} | ${ec['usd_total']:.4f} |"]
            L += ["", "| Model that answered | Calls | Cached tokens exact | Cached tokens, estimate / reported | Prompt cost, estimate / reported |", "|---|---|---|---|---|"]
            for m, b in ec["by_model"].items():
                L.append(f"| {m.split('/')[-1]} | {b['n']} | {b['cached_exact']:.0%} | {b['est_cached']:,} / {b['cached']:,} | ${b['est_usd']:.4f} / ${b['usd']:.4f} |")
        efc = effort_changes(res["Best"])
        if efc:
            kept = sum(1 for x in efc if x["read_after"] >= x["read_before"] and x["read_after"] > 0)
            L += ["", f"Effort changes on the same model between consecutive calls (Best): {len(efc)}; cache reads kept or grew on {kept}.", "",
                  "| Task | Call | Model | Effort | Cache read before → after | Prompt tokens after |", "|---|---|---|---|---|---|"]
            for x in efc:
                L.append(f"| `{x['task']}` | {x['call']} | {x['model'].split('/')[-1]} | {x['from']} → {x['to']} | {x['read_before']} → {x['read_after']} | {x['prompt_after']} |")
        sr = switch_rows(res["Best"], P)
        if sr:
            L += ["", "Every switch in the Best runs (estimates computed before the call; prompt cost at list price):", "",
                  "| Task | Call | Level | From → to | Rule | Stay: cached / uncached tokens, $ | Switch: cached / uncached tokens, $ | Pays back in calls | Reported: cache read / prompt tokens, $ |",
                  "|---|---|---|---|---|---|---|---|---|"]
            for x in sr:
                st, sw = x["stay"], x["switch"]
                L.append(f"| `{x['task']}` | {x['call']} | {x['level']} | {x['from']} → {x['to']} | `{x['rule']}` | "
                         f"{st.get('cachedTokens','-')} / {st.get('uncachedTokens','-')}, ${f(st.get('usd'),5)} | "
                         f"{sw.get('cachedTokens','-')} / {sw.get('uncachedTokens','-')}, ${f(sw.get('usd'),5)} | {x['payback'] if x['payback'] is not None else '-'} | "
                         f"{x['cacheRead'] if x['cacheRead'] is not None else '-'} / {x['prompt'] if x['prompt'] is not None else '-'}, ${f(x['actual'],5)} |")
    return "\n".join(L) + "\n"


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
    ap.add_argument("--md", default=None, help="also write the RESULTS.md tables to this file")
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
        print(f"| {cfg} | {r['passed']}/{r['n']} | ${c['total']:.4f} | {split} | $0 | {r['cache_hit']:.1%} | {f(r['median_latency_s'],1)} s | {f(r['median_wall_s'],0)} s | {r['switches']}{f" (+{r['switches_other']} sub-task or summary)" if r.get('switches_other') else ""} |")
    print()
    for cfg, r in res.items():
        print(f"{cfg}: total list cost ${r['cost']['total']:.4f}, {r['calls']} calls, missing ids: {r['missing'] or 'none'}, mix {r['mix']}")
        for i in ids:
            t = r["tasks"].get(i)
            if t:
                print(f"   {i}: reward={t['reward']} wall={f(t['wall'],0)}s calls={len(t['calls'])} switches={t['switches']} exception={t['exception']}")
    if a.md:
        Path(a.md).write_text(markdown(res, ids, P), encoding="utf-8")
    if a.json:
        slim = {k: {kk: vv for kk, vv in v.items() if kk != "tasks"} | {"tasks": {n: {kk: vv for kk, vv in t.items() if kk not in ('dir', 'calls', 'decision_records')} | {"calls": len(t['calls'])} for n, t in v["tasks"].items()}} for k, v in res.items()}
        Path(a.json).write_text(json.dumps(slim, indent=2, default=str), encoding="utf-8")


if __name__ == "__main__":
    main()
