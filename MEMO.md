# Memo: per-call model routing for Pi

**To:** Copperline, VP of Engineering · **Date:** 12 December 2026 · **About:** whether to turn on the routing plugin for Pi agents

## Recommendation

**Do not turn routing on by default yet.** On five held-out tasks it passed no more than either model alone: one of five, the same task as Ultra-only and Lightning-only. It cost half of what Ultra-only cost in our runs, but 2.9 times Lightning-only, and the extra over Lightning bought nothing we could measure. Two rules misfire in a way the decision records show plainly (below). Fix those, then rerun on at least 30 tasks before deciding. Five tasks cannot tell the three apart on quality, so this is not evidence that Lightning alone is good enough either.

## What routing saved and cost on these five tasks

| | Ultra only (A) | Lightning only (B) | Routed (Best) |
|---|---|---|---|
| Tasks passed | 1 of 5 | 1 of 5 | 1 of 5 |
| Cost at list prices, all five tasks | $1.41 | $0.25 | $0.71 |
| Share of prompt tokens served from cache | 94% | 96% | 89% |
| Median wait per model call | 4.2 s | 2.9 s | 3.5 s |
| Median agent time per task | 577 s | 437 s | 428 s |

We paid $0: all three ran on free tiers. The dollars price the reported tokens at list prices so the three can be compared. Ultra-only hit 87 rate-limit errors that cost it turns, so its column is the weakest; priced at Ultra's rates, the routed runs' own tokens would have cost $0.86, an 18% saving.

**Why routing cost more than Lightning alone.** Every task moved to Ultra at its sixth call, because the rule meant to catch a stuck agent counts the opening file reads as "no progress"; 79% of calls then ran on Ultra. And four times, after tests passed, the router stepped down and straight back up three calls later, because the step-up signals were still on: three of the four times, a count of edits to one file that never resets. Both are in FAILURES.md (H-0, H-1), with fixes we have not yet tested.

**What worked.** The router's cost estimate before each call matched what the provider then reported to within 0.1% in total. Every call went to the model the policy chose, and every decision can be replayed from its record and explained.

## What an engineer will see

- Pi's model line shows `Routed (policy 0.5.0)`; each reply shows which real model answered.
- `/route` prints the last five decisions, one line each (a real session's output is in `observations/raw/2026-12-12-route-command.jsonl`). For a held-out decision, copier call 77, the line reads:
  > #77 Switched strong -> cheap (nvidia/nemotron-3.5-lightning-30b-a3b, medium) because step-down:tests-pass; engine said tier 1 @0.70: same file edited 5x; 29 turns without an edit; tests pass again. Staying would cost ~$0.0032 input, switching ~$0.0021, pays back in 0 calls.
- A receipt per task in `.router/`: calls, switches, model mix, cache hit rate, list cost, and an estimate of the same tokens on Ultra alone.
- One JSON line per decision in `.router/`: what the router saw, the rule that fired and the cost estimates.
- Work touching `payments/`, `auth/`, `billing/` or `security/` paths is meant to go to Ultra. No held-out task touched such a path, so this has held only in tests, and there are known ways it can be missed (files changed only through shell commands, a rare fallback bug; KNOWN_GAPS 9-12).

## How to turn it off

- In a running session: `/route off` pins Nemotron 3 Ultra from the next call; `/route on` resumes.
- For a whole run: start Pi with `ROUTER_OFF=1`, or without the `-e plugin/src/index.ts` extension flag.
- With `/route off` or `ROUTER_OFF=1` the agent still has the plugin's `delegate_subtask` tool, but calls are not recorded, and the receipt leaves them out (KNOWN_GAPS 21). Starting without the extension removes everything; the plugin rewrites no request, so Pi then behaves exactly as it does without it.

Details: [RESULTS.md](RESULTS.md) (every figure and how it is computed), [CLAIMS.md](CLAIMS.md), [FAILURES.md](FAILURES.md), [KNOWN_GAPS.md](KNOWN_GAPS.md).
