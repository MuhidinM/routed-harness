"""Explain every decision record of the Best runs in plain words, one table per task.

    python scripts/explain_records.py traces            # writes traces/<task>.explained.md

For each record: which model ran (what the provider reported), why (the rule that fired and the
signal behind it), what staying on the previous model was estimated to cost, what the switch was
estimated to cost, and what the call cost from the usage the provider reported. Costs are the
prompt side at list prices from policy/routing-policy.json, the same quantity the plugin estimates
(plugin/src/cost.ts estimateNextCall). The wording follows the plugin's /route text (index.ts explain()).
"""

import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
POLICY = json.loads((REPO / "policy" / "routing-policy.json").read_text(encoding="utf-8"))
PRICES = {f"{m['provider']}/{m['id']}": m["pricePerMTok"] for m in POLICY["models"].values()}
SHORT = {"nemotron-3-ultra-550b-a55b": "Ultra", "nemotron-3.5-lightning-30b-a3b": "Lightning", "inkling-2-mini": "Inkling 2 Mini",
         "gemini-3.8-flash": "Gemini 3.8 Flash", "gemma-4-26b-a4b-it": "Gemma 4 26B"}
NAMES = {k: SHORT.get(m["id"].split("/")[-1], m["id"]) for k, m in POLICY["models"].items()}
UP = POLICY["stepUp"]


TIER = {k: m["tier"] for k, m in POLICY["models"].items()}
DOWN, GUARD = POLICY["stepDown"], POLICY["noSwitch"]


def signals_on(s: dict) -> list[str]:
    """The step-up signals over their thresholds (policy.ts:153-157)."""
    on = []
    if s.get("failedCommands", 0) >= UP["failedCommandsInWindow"]:
        on.append(f"{s['failedCommands']} failed shell commands in the last {UP['window']} tool results")
    if s.get("failingTestRuns", 0) >= UP["failingTestRuns"]:
        on.append(f"{s['failingTestRuns']} failing test outputs")
    if s.get("maxSameFileEdits", 0) >= UP["sameFileEdits"]:
        on.append(f"one file edited {s['maxSameFileEdits']} times")
    if s.get("turnsWithoutProgress", 0) >= UP["turnsWithoutProgress"]:
        on.append(f"{s['turnsWithoutProgress']} turns without a successful edit")
    return on


def why(r: dict, ctx: dict) -> str:
    """Plain words for the rule, following decide() in plugin/src/policy.ts.
    ctx carries what the plugin tracks across calls: stepUpAt, the last switch, the switch count."""
    rule, s = r.get("rule", ""), r.get("signals") or {}
    a = r.get("advice") or {}
    engine_strong = a.get("tier", 0) >= 2 and a.get("confidence", 0) >= UP["minEngineConfidence"]
    if rule.startswith("step-up:failed-commands"):
        return f"{s.get('failedCommands')} failed shell commands in the last {UP['window']} tool results (threshold {UP['failedCommandsInWindow']})"
    if rule.startswith("step-up:failing-tests"):
        return f"{s.get('failingTestRuns')} failing test outputs in the last {UP['window']} tool results (threshold {UP['failingTestRuns']})"
    if rule.startswith("step-up:same-file-edits"):
        return f"one file edited {s.get('maxSameFileEdits')} times in the task (threshold {UP['sameFileEdits']})"
    if rule.startswith("step-up:no-progress"):
        return f"{s.get('turnsWithoutProgress')} turns without a successful edit (threshold {UP['turnsWithoutProgress']})"
    if rule.startswith("step-up:engine"):
        return f"engine advised tier {a.get('tier')} at confidence {a.get('confidence', 0):.2f} ({a.get('why')})"
    if rule == "step-down:tests-pass":
        return f"tests pass again since the step-up at call {ctx['step_up_at']}, and the switch pays back"
    if rule == "step-down:quiet":
        return f"{DOWN['quietCallsOnStrong']}+ calls on strong since the step-up at call {ctx['step_up_at']} with no step-up signal, and the switch pays back"
    if rule.startswith("no-switch:step-down"):
        due = "tests pass again" if "tests-pass" in rule else f"{DOWN['quietCallsOnStrong']}+ quiet calls on strong"
        pb = rule.rsplit("(", 1)[-1].rstrip(")")
        if pb.isdigit() and int(pb) <= DOWN["onlyWhenSwitchPaysWithinCalls"]:
            return (f"{due}, and the step-down pays back in {pb} calls, but the warm-prefix guard holds it: "
                    f"the current model's cache is warm and the prompt is over {GUARD['warmPrefixTokensAbove']:,} tokens (policy.ts:176)")
        return f"{due}, but the step-down would not pay back within {DOWN['onlyWhenSwitchPaysWithinCalls']} calls"
    if rule == "no-switch:guard":
        if ctx["switches"] >= GUARD["maxSwitchesPerTask"]:
            return f"switch guard: all {GUARD['maxSwitchesPerTask']} switches used (last at call {ctx['last_switch']})"
        n = r.get("call") - ctx["last_switch"]
        return f"switch guard: {n} call{'s' if n != 1 else ''} since the switch at call {ctx['last_switch']} (minimum {GUARD['minCallsBetweenSwitches']})"
    if rule == "stay":
        cur = r.get("from") or r.get("to")
        on = signals_on(s)
        if TIER.get(cur, 1) < 2:
            adv = f"; engine advised tier {a.get('tier')} at {a.get('confidence', 0):.2f}" if a else ""
            return f"on the cheap tier and no step-up signal over its threshold{adv}"
        tests = bool(s.get("testsPassedSinceStepUp"))
        quiet = not on and ctx["step_up_at"] is not None and r.get("call", 0) - ctx["step_up_at"] >= DOWN["quietCallsOnStrong"]
        if (tests or quiet) and engine_strong:
            return (f"{'tests pass again' if tests else 'quiet on strong'}, but the engine advised strong "
                    f"(tier 2 at {a.get('confidence', 0):.2f}: {a.get('why')}), which holds the step-down (policy.ts:172-173)")
        if tests or quiet:
            return "a step-down was due, but a floor keeps the strong tier"
        if on:
            return "on strong; no step-down: tests have not passed since the step-up, and a step-up signal is still on (" + "; ".join(on) + ")"
        return (f"on strong; no step-down yet: tests have not passed since the step-up at call {ctx['step_up_at']}, "
                f"and fewer than {DOWN['quietCallsOnStrong']} calls have passed since it")
    if rule == "start-cheap":
        return "first call: start on the cheap model"
    if rule.startswith("floor:"):
        return "a touched path or the task text matches the payments/auth floor"
    if rule.startswith("error-") and "backoff" in rule:
        return "provider error: wait, then retry the same model"
    if rule.startswith("error-") or rule.startswith("unavailable:"):
        return "provider error: the model is cooling down, so its backup answers"
    if rule.startswith("direct"):
        return "a request outside the agent loop (compaction summary)"
    if rule.startswith("subtask"):
        return "delegated sub-task in a fresh context"
    return rule


def track(r: dict, ctx: dict) -> None:
    """Update what the plugin tracks after a call-level decision (index.ts:165-172)."""
    if r.get("level") != "call" or r.get("reason") == "direct":
        return
    frm, to = r.get("from"), r.get("to")
    if r.get("switched"):
        ctx["switches"] += 1
        ctx["last_switch"] = r.get("call")
        if frm and TIER.get(to, 1) > TIER.get(frm, 1):
            ctx["step_up_at"] = r.get("call")
    if frm is None and TIER.get(to, 1) > 1:
        ctx["step_up_at"] = 0


def prompt_usd(u: dict) -> float | None:
    p = PRICES.get(u.get("model") or "")
    if not p or u.get("stopReason") == "error":
        return None
    return (u["cacheRead"] * p["cacheRead"] + (u["input"] + u["cacheWrite"]) * p["input"]) / 1e6


def money(x) -> str:
    return "-" if x is None else f"${x:.5f}"


def explain(path: Path) -> str:
    recs = [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]
    loaded = next((r for r in recs if r.get("type") == "plugin_loaded"), {})
    task = path.name.replace(".decisions.jsonl", "")
    out = [f"# {task}: every routing decision", "",
           f"Policy {loaded.get('policy')}, engine `{loaded.get('engine')}`{', Harbor run' if loaded.get('harbor') else ''}. "
           f"Outcome: **{next((r.get('outcome') for r in recs if 'rule' in r), '?')}**. Generated by `scripts/explain_records.py` from `{path.name}`.", "",
           "Costs are the prompt side at list prices. \"Stay\" = the estimate for staying on the model before this call; \"switch\" = the estimate for the model chosen when it differs, or for the step-down that was held; \"reported\" = priced from the usage the provider reported for this call.", "",
           "| Call | Model that ran | Decision | Rule | Why | Stay est. | Switch est. | Reported | Cached tokens est. → reported |",
           "|---|---|---|---|---|---|---|---|---|"]
    ctx = {"step_up_at": None, "last_switch": None, "switches": 0}
    for r in recs:
        if "rule" not in r:
            if r.get("type") not in (None, "plugin_loaded"):
                out.append(f"| | | `{r.get('type')}` | | {json.dumps({k: v for k, v in r.items() if k not in ('type', 'ts', 'task')})[:120]} | | | | |")
            continue
        u = r.get("usage") or {}
        e = r.get("estimates") or {}
        st, sw = e.get("stay") or {}, e.get("switch") or {}
        ran = (u.get("model") or "").split("/")[-1]
        ran = SHORT.get(ran, ran) or "(no response)"
        if u.get("stopReason") == "error":
            ran += " (error)"
        frm, to = r.get("from"), r.get("to")
        dec = f"switch {NAMES.get(frm, frm)} → {NAMES.get(to, to)}" if r.get("switched") else f"stay on {NAMES.get(to, to)}"
        if r.get("effort"):
            dec += f", effort {r['effort']}"
        used = sw if r.get("switched") and sw else st
        cached = f"{used.get('cachedTokens', '-')} → {u.get('cacheRead', '-')}" if used and u else "-"
        call = r.get("call") if r.get("level") != "subtask" else "sub-task"
        out.append(f"| {call} | {ran} | {dec} | `{r.get('rule')}` | {why(r, ctx)} | {money(st.get('usd'))} | {money(sw.get('usd'))} | {money(prompt_usd(u) if u else None)} | {cached} |")
        track(r, ctx)
    return "\n".join(out) + "\n"


def main() -> None:
    d = REPO / (sys.argv[1] if len(sys.argv) > 1 else "traces")
    for f in sorted(d.glob("*.decisions.jsonl")):
        (d / f.name.replace(".decisions.jsonl", ".explained.md")).write_text(explain(f), encoding="utf-8")
        print("wrote", f.name.replace(".decisions.jsonl", ".explained.md"))


if __name__ == "__main__":
    main()
