# Decision records

One file per held-out task from the Best runs: `<task>.decisions.jsonl` (one JSON record per routing decision) and `<task>.receipt.json` (the end-of-task receipt). `scripts/results.py runs --collect` copies them from `runs/Best/<trial>/agent/router/` and sets each record's `outcome` and `reward` from Harbor's verifier result. The originals in `runs/Best/` are unchanged.

Tuning-run records (not held-out) are in `observations/raw/`.

## Reading one record

| Field | What it is | Written by |
|---|---|---|
| `call` | Number of assistant messages in Pi's context before this call (0 = first). In 0.5.0, which wrote these records, it would restart lower after a compaction (none happened in these runs); 0.5.1 keeps counting (`index.ts:132`). `-1` for a sub-task. | `plugin/src/signals.ts:107` |
| `reason` | Why Pi asked for a model: `user` (new turn), `continuation`, `retry` (after a provider error), `direct` (a request outside the agent loop, such as a compaction summary), `subtask` | Pi, passed to `route()` |
| `level` | `call` (between LLM calls) or `subtask` (fresh context with a written spec) | `plugin/src/index.ts:181`, `:343` |
| `engine`, `advice` | The engine's name and its advice: tier, effort, confidence, and why. Advice only; the policy decides. The engine is asked again only when one of its counts changes, with turns without progress capped at 6 (`index.ts:147`), so `advice` can come from an earlier call: in ytmusicapi call 14 its `why` says "8 turns without an edit" while `signals.turnsWithoutProgress` is 14. | `plugin/src/engines.ts:10-28` |
| `signals` | What the policy saw: failed commands and failing test runs in the last 8 tool results, most edits to one file, turns since the last successful edit, touched paths, estimated prompt size (`prefixTokens`) | `plugin/src/signals.ts:63-117` |
| `from` → `to`, `effort` | Model key before and after (`strong` = Nemotron 3 Ultra, `cheap` = Nemotron 3.5 Lightning; backups in POLICY.md) | `plugin/src/index.ts:164-174` |
| `rule` | The policy rule that fired (table below) | `plugin/src/policy.ts:70-184` |
| `switched` | `true` when `to` differs from `from` | `plugin/src/index.ts:165` |
| `estimates.stay` | Price of this call on `from`: cached and uncached tokens, whether its cache is warm, USD at list price | `plugin/src/cost.ts:26-42` |
| `estimates.switch` | The same for `to` (only when `to` differs from `from`) | same |
| `estimates.paysBackInCalls` | Calls until a switch's one-off cold-cache cost is repaid by the cheaper model; `0` = cheaper at once; `null` = never (a step-up) | `plugin/src/cost.ts:54-66` |
| `usage` | What the provider reported for this call: `input` (uncached), `cacheRead`, `cacheWrite`, `output`, latency, model, stop reason | `plugin/src/index.ts:214-235` |
| `outcome`, `reward` | The task's verifier result, joined after the run | `scripts/results.py`, `collect()` |

Other record types: `plugin_loaded` (first line; `harbor` is set inside a Harbor run), `compaction` (cache reset), `cost_ceiling_stop`, `routing_off`. In 0.5.0, which wrote these records, and in 0.5.1 there was also `error_continue`, written when the plugin appended its hidden "continue" note after a provider error ended Pi's run; none is in these records (no Best call errored), and 0.5.2 removed the note and the record.

## Rules, in the order the policy checks them

| Rule in the record | Meaning | Code |
|---|---|---|
| `direct-request-to-cheap`, `direct-request;floor:…` | A compaction summary or other request outside the loop goes to the cheapest model the floor allows | `policy.ts:92-95` |
| `error-429-backoff`, `error-503-backoff`, `error-…-fallback`, `error-413-switch-provider`, `retry-same-model` | After a provider error: wait (5 s, then 20 s for 429), then move along the fallback chain (in 0.5.0, which wrote these records, a retry could stay below a floor first seen on that call: KNOWN_GAPS 12; none happened here) | `policy.ts:99-118` |
| `start-cheap`, `start-strong:engine`, `floor:payments-and-auth` | First call of the task | `policy.ts:122-126` |
| `unavailable:<model>->fallback` | The current model is cooling down after errors | `policy.ts:132-135` |
| `floor:payments-and-auth` | A touched path or the task text matches the floor: strong model at once | `policy.ts:138` |
| `cost-ceiling` | Spend at list prices passed $0.50 | `policy.ts:143-146` |
| `step-up:failed-commands(n)`, `step-up:failing-tests(n)`, `step-up:same-file-edits(n)`, `step-up:no-progress(n)`, `step-up:engine(c)` | A run signal crossed its threshold, or the engine asked for tier 2 with confidence ≥ 0.6 (cannot happen under `rules`: KNOWN_GAPS 20). With `;blocked:tier-2-unavailable` appended, no strong model was available and the call stayed. | `policy.ts:152-163` |
| `step-down:tests-pass`, `step-down:quiet` | Back to cheap after tests pass, or after 6 calls on strong with no step-up signal, if the switch pays back within 4 calls | `policy.ts:166-177` |
| `no-switch:step-down:…-does-not-pay(n)` | A step-down was wanted but would not pay back in time (or the warm prefix is over 60,000 tokens) | `policy.ts:178-179` |
| `no-switch:guard` | Fewer than 3 calls since the last switch, or 6 switches used | `policy.ts:149`, `:183` |
| `…;floor-check:<name>` (0.5.1 and later, not in these records) | Added to any rule whose model was below a floor that applies; the model was raised to the floor's tier | `policy.ts:81` |
| `stay` | Nothing fired, or a step-down was due but the engine advised strong at confidence ≥ 0.6 (no `no-switch:` label is written then; the record's `advice` and `signals.testsPassedSinceStepUp` show it) | `policy.ts:172-173`, `:183` |

## Answering "which model ran, why, and what staying would have cost"

1. **Which model ran:** `usage.model` (what the provider answered as), which matches `to` unless a fallback stepped in (then `rule` ends in `; <key>-unavailable-><key>`).
2. **Why:** `rule`, with the `signals` value that crossed the threshold in `POLICY.md`.
3. **What staying would have cost:** `estimates.stay.usd` (prompt side, list price). For a switch, compare it with `estimates.switch.usd` and with the cost of the usage actually reported: `cacheRead × cacheRead price + input × input price` from `policy/routing-policy.json`. For a record that stayed, `stay` is the model that ran, so the estimate can be checked directly against `usage`.

RESULTS.md has a table of every switch in the held-out Best runs with these three numbers side by side.

## Tools

- `python scripts/explain_records.py traces` writes `traces/<task>.explained.md`: every record as one table row in plain words (model that ran, decision, rule, why, stay and switch estimates, reported cost, estimated and reported cached tokens).
- `node --experimental-strip-types --no-warnings scripts/replay.ts traces/<task>.decisions.jsonl [policy.json]` feeds each record's inputs back through `decide()`. With the policy that ran it should reproduce every decision; with an edited policy it lists the decisions that would change.
