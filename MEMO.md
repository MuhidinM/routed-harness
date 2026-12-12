# Memo: per-call model routing for Pi

**To:** Copperline, VP of Engineering · **Date:** 12 December 2026 · **About:** whether to turn on the routing plugin for Pi agents

## Recommendation

**Do not turn routing on by default yet.** On five held-out tasks it passed no more than either model alone: one of five, the same task as Ultra-only and Lightning-only. It cost half of what Ultra-only cost in our runs but 2.9 times Lightning-only, and the extra over Lightning bought nothing we could measure. Fix the two rules below, then rerun on at least 30 tasks before deciding. Five tasks cannot tell the three apart on quality, so this is not evidence that Lightning alone is good enough either.

## What routing saved and cost on these five tasks

| | Ultra only (A) | Lightning only (B) | Routed (Best) |
|---|---|---|---|
| Tasks passed | 1 of 5 | 1 of 5 | 1 of 5 |
| Cost at list prices, all five tasks | $1.41 | $0.25 | $0.71 |
| Prompt tokens served from cache | 94% | 96% | 89% |
| Median wait per model call | 4.2 s | 2.9 s | 3.5 s |
| Median agent time per task | 577 s | 437 s | 428 s |

We paid $0 (free tiers); list prices make the three comparable. Ultra-only lost turns to 87 rate-limit errors, so its column is the weakest. The receipts price the routed runs' own tokens at Ultra's rates at an estimated $0.86, so by that estimate routing saved about 18% (not a run).

**Why it cost more than Lightning alone.** Every task moved to Ultra at call 6 (its seventh, counting from 0), because the rule meant to catch a stuck agent counts the opening file reads as "no progress"; 79% of calls then ran on Ultra. Four times, after tests passed, the router stepped down and straight back up three calls later, because a step-up signal was still on. Both are in FAILURES.md (H-0, H-1), with proposed fixes that are not implemented; 0.5.2 still behaves this way.

**What worked.** The router's cost estimate before each call after the first matched what the provider reported to about 0.1% in total. Every call went to the model the policy chose, and every decision can be replayed and explained.

## What an engineer will see

- Pi's model line shows `Routed (policy 0.5.2)`; each reply shows which real model answered.
- `/route` prints the last five decisions in plain words, with the rule id in brackets (0.5.2, live: `observations/raw/2026-12-12-route-command-0.5.2.jsonl`; 0.5.0 printed the id alone: `observations/raw/2026-12-12-route-command.jsonl`). Applied to held-out copier call 77 (those runs were non-interactive), it gives:
  > #77 Switched strong -> cheap (nvidia/nemotron-3.5-lightning-30b-a3b, medium) because the tests pass again after the step-up [step-down:tests-pass]; engine said tier 1 @0.70: same file edited 5x; 29 turns without an edit; tests pass again. Staying would cost ~$0.0032 input, switching ~$0.0021, pays back in 0 calls.
- In `.router/`: one JSON line per decision (what the router saw, the rule, the estimates) and a receipt per task (calls, switches, model mix, cache hit rate, list cost, and the same tokens priced on Ultra).
- Work on `payments/`, `auth/`, `billing/` or `security/` paths is meant to go to Ultra. No held-out task touched such a path, so this has held only in tests. The tool call that first names such a path is made by the model already in use (the floor applies from the next call), and files changed only by shell commands never raise it (KNOWN_GAPS 10). Four rare routes below a floor in the version that ran (one fallback bug, three missing checks) are closed in 0.5.1; none fired, and no held-out decision changes (KNOWN_GAPS 12).

## How to turn it off

- In a session: `/route off` pins Nemotron 3 Ultra from the next call; `/route on` resumes.
- For a whole run: start Pi with `ROUTER_OFF=1`, or without the `-e plugin/src/index.ts` flag.
- `route()` only picks the model and effort; it never edits the request. The plugin's one addition to what the main session sends the model is the `delegate_subtask` tool, fixed before the first call; when the agent calls it, the result is the child's final answer. 0.5.0 and 0.5.1 could also append a hidden "continue" note after a provider error (it never fired); 0.5.2 removed it.
- With routing off the agent keeps the tool; the session's own calls bypass `route()` and are not recorded (KNOWN_GAPS 21), but a sub-task it starts is. Without the extension nothing remains.

Details: [RESULTS.md](RESULTS.md), [CLAIMS.md](CLAIMS.md), [FAILURES.md](FAILURES.md), [KNOWN_GAPS.md](KNOWN_GAPS.md).
