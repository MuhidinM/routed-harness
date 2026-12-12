# Results

A, B and Best on the five held-out tasks in [HELDOUT.md](HELDOUT.md), one run per task per configuration, policy 0.5.0 frozen before the list was posted (commit 97ea8d5, tag `freeze-0.5.0`; `main` now carries 0.5.2, which replays to the same decisions: see "Replay"). No other task is reported here. Every table comes from the run files in `runs/A`, `runs/B` and `runs/Best` through `python scripts/results.py runs --collect --md runs/results-tables.md`; the tables below are that file.

| Config | What it is |
|---|---|
| A | Nemotron 3 Ultra on every call (Pi with no plugin) |
| B | Nemotron 3.5 Lightning on every call (Pi with no plugin). The cheapest primary model; by list price the pool's cheapest is the backup Gemma 4 26B ($0.033 / $0.121 per million), which we did not pin because on Google's free tier its calls took 61 s and 96 s, with 503 "high demand" between them (`observations/2026-12-11-pool-and-levels.md`) |
| Best | Our router, policy 0.5.0, `rules` engine |

## The table

| Config | Passed | Cost per passed task, paid | Cost per passed task, list $ (cached / uncached / output) | Total list cost, all held-out tasks | Cache hit rate | Median latency per LLM call | Median wall-clock per task (agent) | Switches |
|---|---|---|---|---|---|---|---|---|
| A | 1/5 | $0 | $1.4098 ($0.9856 / $0.3056 / $0.1185) | $1.4098 | 94.2% | 4.2 s | 577 s | 0 |
| B | 1/5 | $0 | $0.2467 ($0.1845 / $0.0359 / $0.0263) | $0.2467 | 96.3% | 2.9 s | 437 s | 0 |
| Best | 1/5 | $0 | $0.7074 ($0.4177 / $0.2213 / $0.0684) | $0.7074 | 89.4% | 3.5 s | 428 s | 18 |

We paid $0: every model ran on a free tier. "List $" prices the tokens each provider reported at the list prices in `policy/routing-policy.json`, so the configurations can be compared. Cost per passed task divides the cost of all five tasks, failed ones included, by the tasks passed. Latency target: 60 s per call (POLICY.md); see the calls table.

## Where Best did worse than A

Best passed no task that A failed, and was worse than A in these ways:

- **Passed tasks: no better.** One of five each, and the same task (`olofk__fusesoc-776_interface`). Routing bought no extra pass.
- **hermes-webui cost more on Best than on A** ($0.1919 against $0.1910 at list price) and took longer (535 s against 483 s). On the other four tasks Best cost less.
- **Cache hit rate: 89.4% against A's 94.2%.** Each switch starts the new model's cache cold or partly cold (the five call-6 step-ups read nothing on prompts of 6,094 to 38,435 tokens).

Two caveats on the comparison with A:

- **A lost turns to rate limits.** NVIDIA build answered 87 of A's 410 calls with HTTP 429. Pi retried each, but every failed call ended a turn, and Harbor's 100-turn cap counts turns (`max-turns.ts` in Harbor's Pi adapter counts `turn_end`; `pi.txt` shows a `turn_end` after each error). On ytmusicapi, A had 49 answered calls when the cap stopped it. B had 2 errors in all and Best none. A's pass count is from shorter runs than its turn count suggests (KNOWN_GAPS 36).
- **A's dollar figure is for A's own runs**, which made 410 calls against Best's 275. Best's receipts also estimate Best's own tokens at Ultra's rates: $0.862 for the five tasks, against $0.7074 at the list prices of the models Best used. By that estimate routing saved 18% of the cost of the same work on Ultra; against what A's own runs cost ($1.4098), it saved 50%. The first is an estimate (Ultra alone would have cached differently); the second compares different runs.

## What else the runs show

- **Best against B: the same one pass for 2.9 times the cost** ($0.7074 against $0.2467). Every Best task moved to Ultra at call 6, by the no-progress rule counting the opening file reads (FAILURES.md H-0), so 216 of Best's 275 calls ran on Ultra.
- **Best never reached the turn cap.** Its agents stopped by themselves after 44 to 87 calls; B hit the cap on three tasks and A on two.
- **Wall-clock per task:** Best's median 428 s, A's 577 s, B's 437 s. B's ytmusicapi took 1,335 s.
- **Latency per call:** Best's median 3.5 s against A's 4.2 s and B's 2.9 s; the slowest 10% of calls start at 11.0 s for Best, 11.1 s for A and 8.5 s for B.
- **No cost ceiling stop, no provider error, no fallback, no floor and no sub-task in Best's runs.** The most any Best task cost was $0.19, under the $0.50 ceiling; no task touched a payments, auth, billing or security path; the agents never called `delegate_subtask`. Those parts of the plugin were not exercised by these tasks (CLAIMS.md).
- **Harbor's own token totals** in each `result.json` equal the sums from `pi.txt` on all 15 trials, and Best's receipts add up to the same $0.7074.

## Per task

| Task | A: reward, LLM calls, list $, agent time | B: reward, LLM calls, list $, agent time | Best: reward, LLM calls, list $, agent time |
|---|---|---|---|
| `nesquena__hermes-webui-330_interface` | 0, 54, $0.1910, 483 s | 0, 60, $0.0377, 276 s | 0, 52, $0.1919, 535 s |
| `pyinfra-dev__pyinfra-1679_interface` | 0, 91, $0.2700, 577 s | 0, 101, $0.0406, 429 s | 0, 45, $0.0768, 428 s |
| `copier-org__copier-2646` | 0, 101, $0.4902, 1607 s | 0, 101, $0.0713, 590 s | 0, 87, $0.1802, 553 s |
| `olofk__fusesoc-776_interface` | 1, 64, $0.2223, 472 s | 1, 44, $0.0156, 437 s | 1, 44, $0.0691, 225 s |
| `sigma67__ytmusicapi-909_interface` | 0, 100, $0.2362, 764 s | 0, 101, $0.0815, 1335 s | 0, 47, $0.1895, 395 s |

## Calls, errors and latency

| Config | LLM calls | Calls that errored | Model mix (calls) | Latency p90 | Calls over the 60 s target | Tasks stopped by the 100-turn cap | Harbor retries | Harbor's token totals match `pi.txt` |
|---|---|---|---|---|---|---|---|---|
| A | 410 | 87 | nemotron-3-ultra-550b-a55b: 410 | 11.1 s | 3 of 323 | 2 (copier, ytmusicapi) | 0 | 5/5 trials |
| B | 407 | 2 | nemotron-3.5-lightning-30b-a3b: 407 | 8.5 s | 2 of 405 | 3 (pyinfra, copier, ytmusicapi) | 0 | 5/5 trials |
| Best | 275 | 0 | nemotron-3-ultra-550b-a55b: 216, nemotron-3.5-lightning-30b-a3b: 59 | 11.0 s | 2 of 275 | 0 | 0 | 5/5 trials |

Errors: A hit 87 rate-limit errors (429) on Ultra: copier 4, hermes-webui 19, pyinfra 13, ytmusicapi 51. Pi retried each, and each used up a turn; on ytmusicapi the last one was still failing when the 100-turn cap stopped the run. B hit one 502 (hermes-webui) and one "Internal server error" (ytmusicapi), both recovered. Best had no provider errors, so its error rules and fallbacks never ran on held-out tasks, nor did the hidden "continue" note that 0.5.0 (the version that ran) would have appended to the main session after an error that ended Pi's run (0.5.2 removed it). No call failed on 401 or 403.

## Do the switch estimates hold against reported usage?

Estimates against reported usage (Best, call-level decisions with a pre-call estimate: every call but each task's first):

| Calls checked | Prompt tokens, estimate / reported (median, p10–p90) | Within ±10% | Cached tokens exact | Cached within 5% of prompt | Estimated prompt cost | Reported prompt cost at list price |
|---|---|---|---|---|---|---|
| 270 | 0.999 (0.994–1.006) | 96% | 75% | 85% | $0.6391 | $0.6384 |

| Model that answered | Calls | Cached tokens exact | Cached tokens, estimate / reported | Prompt cost, estimate / reported |
|---|---|---|---|---|
| nemotron-3-ultra-550b-a55b | 216 | 94% | 6,733,824 / 6,760,128 | $0.6170 / $0.6144 |
| nemotron-3.5-lightning-30b-a3b | 54 | 2% | 1,266,753 / 1,208,064 | $0.0221 / $0.0239 |

For each Best decision the router computes, before the call, the estimated prompt for the model it chose, and writes it to the record with the reported usage when the call ends (`plugin/src/index.ts:176-192`, `:232`; replay recomputes every estimate from the pre-call inputs): cached and uncached tokens and their list price (`plugin/src/cost.ts:26-42`). The table compares that estimate with what the provider reported for the same call, over the 270 calls with an estimate (all 275 returned usage; each task's first call, `start-cheap`, has no estimate).

- **Prompt size held:** the estimate was within ±10% of the reported prompt on 96% of calls, median ratio 0.999.
- **Cost held:** the estimated prompt cost over all 270 calls was $0.6391 against $0.6384 reported, 0.1% apart.
- **Ultra's cached tokens held:** exact on 202 of 216 Ultra calls (blocks of 4,384 tokens); on 11 of the other 14 the provider read more than estimated, on 3 less.
- **Lightning's cached tokens did not:** exact on 1 of 54 Lightning calls (42 read less than estimated, 11 more). Lightning caches in 2,112-token blocks, which we measured only in these runs; the frozen policy rounds to 1 token. Its cache also missed twice when the estimate said warm (switch table below; FAILURES.md H-3). Lightning is cheap enough that its whole estimate was off by $0.0018 over 54 calls.

## Every switch

Every switch in the Best runs (estimates computed before the call; prompt cost at list price):

| Task | Call | Level | From → to | Rule | Stay: cached / uncached tokens, $ | Switch: cached / uncached tokens, $ | Pays back in calls | Reported: cache read / prompt tokens, $ |
|---|---|---|---|---|---|---|---|---|
| `copier-org__copier-2646` | 6 | call | cheap → strong | `step-up:no-progress(6)` | 6507 / 363, $0.00008 | 0 / 6870, $0.00206 | - | 0 / 6767, $0.00203 |
| `copier-org__copier-2646` | 77 | call | strong → cheap | `step-down:tests-pass` | 39456 / 2638, $0.00316 | 0 / 42094, $0.00210 | 0 | 0 / 39153, $0.00196 |
| `copier-org__copier-2646` | 80 | call | cheap → strong | `step-up:same-file-edits(5)` | 39857 / 762, $0.00044 | 39456 / 1163, $0.00272 | - | 39456 / 43019, $0.00344 |
| `copier-org__copier-2646` | 83 | call | strong → cheap | `step-down:tests-pass` | 43840 / 789, $0.00287 | 39857 / 4772, $0.00064 | 0 | 40128 / 41915, $0.00049 |
| `copier-org__copier-2646` | 86 | call | cheap → strong | `step-up:same-file-edits(5)` | 42955 / 464, $0.00045 | 39456 / 3963, $0.00356 | - | 43840 / 46000, $0.00328 |
| `nesquena__hermes-webui-330_interface` | 6 | call | cheap → strong | `step-up:no-progress(6)` | 38926 / 8073, $0.00079 | 0 / 46999, $0.01410 | - | 0 / 38435, $0.01153 |
| `nesquena__hermes-webui-330_interface` | 23 | call | strong → cheap | `step-down:quiet` | 52608 / 4788, $0.00459 | 38926 / 18470, $0.00131 | 0 | 46464 / 63303, $0.00131 |
| `nesquena__hermes-webui-330_interface` | 32 | call | cheap → strong | `step-up:no-progress(6)` | 72667 / 408, $0.00075 | 52608 / 20467, $0.00930 | - | 56992 / 59960, $0.00431 |
| `olofk__fusesoc-776_interface` | 6 | call | cheap → strong | `step-up:no-progress(6)` | 10537 / 635, $0.00014 | 0 / 11172, $0.00335 | - | 0 / 10259, $0.00308 |
| `olofk__fusesoc-776_interface` | 39 | call | strong → cheap | `step-down:tests-pass` | 17536 / 5810, $0.00280 | 10537 / 12809, $0.00075 | 0 | 0 / 23807, $0.00119 |
| `olofk__fusesoc-776_interface` | 42 | call | cheap → strong | `step-up:same-file-edits(5)` | 24741 / 638, $0.00028 | 17536 / 7843, $0.00341 | - | 17536 / 24906, $0.00326 |
| `pyinfra-dev__pyinfra-1679_interface` | 6 | call | cheap → strong | `step-up:no-progress(6)` | 6498 / 143, $0.00007 | 0 / 6641, $0.00199 | - | 0 / 6094, $0.00183 |
| `pyinfra-dev__pyinfra-1679_interface` | 15 | call | strong → cheap | `step-down:quiet` | 13152 / 3763, $0.00192 | 6498 / 10417, $0.00059 | 0 | 0 / 14721, $0.00074 |
| `pyinfra-dev__pyinfra-1679_interface` | 19 | call | cheap → strong | `step-up:failed-commands(2)` | 16481 / 578, $0.00019 | 13152 / 3907, $0.00196 | - | 13152 / 19066, $0.00256 |
| `pyinfra-dev__pyinfra-1679_interface` | 29 | call | strong → cheap | `step-down:tests-pass` | 21920 / 3160, $0.00226 | 16481 / 8599, $0.00059 | 0 | 14784 / 21949, $0.00051 |
| `pyinfra-dev__pyinfra-1679_interface` | 32 | call | cheap → strong | `step-up:failed-commands(3)` | 23375 / 791, $0.00027 | 21920 / 2246, $0.00199 | - | 21920 / 27322, $0.00294 |
| `pyinfra-dev__pyinfra-1679_interface` | 41 | call | strong → cheap | `step-down:tests-pass` | 30688 / 2641, $0.00263 | 23375 / 9954, $0.00073 | 0 | 23232 / 28729, $0.00051 |
| `sigma67__ytmusicapi-909_interface` | 6 | call | cheap → strong | `step-up:no-progress(6)` | 10054 / 188, $0.00011 | 0 / 10242, $0.00307 | - | 0 / 9554, $0.00287 |

18 switches in 275 decisions: 11 step-ups and 7 step-downs, on every task. What they show:

- **A step-up never pays back in money.** Every step-up has `paysBackInCalls: null`: the first call on Ultra costs more than staying on warm Lightning, and every later call does too. At call 6 of copier, staying on Lightning was estimated at $0.00008 and the switch at $0.00206 (reported: $0.00203). Step-ups are bought for a better chance of passing, which these runs did not show (one pass in five, the same task as A and B).
- **A step-down pays at once.** All 7 have payback 0: Lightning's full input price ($0.05/M) is below Ultra's cached price ($0.06/M).
- **Switching back inside the cache lifetime kept the cache.** All 6 switches back to Ultra read at least the estimated cached tokens (e.g. copier call 80: 39,456 estimated and read, 13 s after Ultra's last call). For Lightning, 4 of 6 switch-backs that the estimate called warm read the cache; 2 read nothing (fusesoc call 39, pyinfra call 15).
- **What a switch loses, in the usage:** the new model's cache (the five call-6 step-ups read 0 cached tokens and paid full price on 6,094 to 38,435 tokens), and the other model's reasoning. Pi drops another model's thinking blocks, and the prompt shrinks: in hermes, Lightning's call 5 answer was 7,928 tokens, mostly reasoning; Ultra's call 6 prompt was 8,419 tokens smaller than Lightning's call 5 prompt plus that answer. On a call with no switch the prompt grows by a median 156 tokens beyond the last answer; on a switch it jumped by −13,080 to +5,923 tokens, as each model gets its own earlier reasoning back and loses the other's.
- **The 6-switch limit was reached once** (pyinfra, call 41); the switch guards (3 calls between switches, at most 6 switches) held 34 decisions.

## Effort changes and the cache

Effort changes on the same model between consecutive calls (Best): 26; cache reads kept or grew on 25.

| Task | Call | Model | Effort | Cache read before → after | Prompt tokens after |
|---|---|---|---|---|---|
| `copier-org__copier-2646` | 7 | nemotron-3-ultra-550b-a55b | high → medium | 0 → 0 | 8968 |
| `copier-org__copier-2646` | 34 | nemotron-3-ultra-550b-a55b | medium → high | 21920 → 21920 | 22798 |
| `copier-org__copier-2646` | 44 | nemotron-3-ultra-550b-a55b | high → medium | 21920 → 21920 | 25981 |
| `copier-org__copier-2646` | 47 | nemotron-3-ultra-550b-a55b | medium → high | 26304 → 26304 | 26849 |
| `copier-org__copier-2646` | 48 | nemotron-3-ultra-550b-a55b | high → medium | 26304 → 26304 | 27041 |
| `copier-org__copier-2646` | 54 | nemotron-3-ultra-550b-a55b | medium → high | 26304 → 26304 | 28397 |
| `copier-org__copier-2646` | 82 | nemotron-3-ultra-550b-a55b | high → medium | 39456 → 39456 | 43891 |
| `nesquena__hermes-webui-330_interface` | 7 | nemotron-3-ultra-550b-a55b | high → medium | 0 → 35072 | 38626 |
| `nesquena__hermes-webui-330_interface` | 33 | nemotron-3-ultra-550b-a55b | high → medium | 56992 → 56992 | 60100 |
| `olofk__fusesoc-776_interface` | 7 | nemotron-3-ultra-550b-a55b | high → medium | 0 → 8768 | 11034 |
| `olofk__fusesoc-776_interface` | 13 | nemotron-3-ultra-550b-a55b | medium → high | 8768 → 13152 | 13587 |
| `olofk__fusesoc-776_interface` | 14 | nemotron-3-ultra-550b-a55b | high → medium | 13152 → 13152 | 14286 |
| `olofk__fusesoc-776_interface` | 26 | nemotron-3-ultra-550b-a55b | medium → high | 17536 → 17536 | 18535 |
| `olofk__fusesoc-776_interface` | 27 | nemotron-3-ultra-550b-a55b | high → medium | 17536 → 17536 | 18649 |
| `olofk__fusesoc-776_interface` | 28 | nemotron-3-ultra-550b-a55b | medium → high | 17536 → 17536 | 18815 |
| `olofk__fusesoc-776_interface` | 31 | nemotron-3-ultra-550b-a55b | high → medium | 17536 → 17536 | 19733 |
| `olofk__fusesoc-776_interface` | 43 | nemotron-3-ultra-550b-a55b | high → medium | 17536 → 21920 | 24988 |
| `pyinfra-dev__pyinfra-1679_interface` | 7 | nemotron-3-ultra-550b-a55b | high → medium | 0 → 4384 | 7547 |
| `pyinfra-dev__pyinfra-1679_interface` | 27 | nemotron-3-ultra-550b-a55b | high → medium | 21920 → 21920 | 24421 |
| `pyinfra-dev__pyinfra-1679_interface` | 31 | nemotron-3.5-lightning-30b-a3b | medium → high | 21120 → 23232 | 23375 |
| `pyinfra-dev__pyinfra-1679_interface` | 40 | nemotron-3-ultra-550b-a55b | high → medium | 30688 → 30688 | 32802 |
| `sigma67__ytmusicapi-909_interface` | 7 | nemotron-3-ultra-550b-a55b | high → medium | 0 → 8768 | 10032 |
| `sigma67__ytmusicapi-909_interface` | 28 | nemotron-3-ultra-550b-a55b | medium → high | 70144 → 70144 | 71195 |
| `sigma67__ytmusicapi-909_interface` | 34 | nemotron-3-ultra-550b-a55b | high → medium | 74528 → 74528 | 76790 |
| `sigma67__ytmusicapi-909_interface` | 37 | nemotron-3-ultra-550b-a55b | medium → high | 78912 → 78912 | 79796 |
| `sigma67__ytmusicapi-909_interface` | 45 | nemotron-3-ultra-550b-a55b | high → medium | 83296 → 83296 | 87598 |

Best changed reasoning effort without changing model 26 times: 25 on Nemotron 3 Ultra and 1 on Lightning (high on a step-up or when the engine scored the run as hard, medium otherwise). On 25 the next call read at least as many cached tokens as the one before. The 26th, copier call 7, read none; it was the second Ultra call of that task, where the other four tasks read 4,384 or 8,768 tokens after the same effort change, so the miss is not clearly the effort change. Whether NVIDIA's endpoint acts on the effort setting we cannot tell from usage.

## Replay

`scripts/replay.ts` feeds each Best record's inputs back through `decide()` with policy 0.5.0. It reproduces all 275 decisions (same model, same rule) and all 270 cost estimates, on all five tasks. So every decision in `traces/` follows from what the record says the policy saw. After the first grade the plugin moved to 0.5.1 (floor and policy-file fixes), and after the second to 0.5.2 (the main-session "continue" note and floor block removed; `decide()` unchanged); replaying the same records through 0.5.2 also gives all 275 decisions and 270 estimates, so the fixes touch no held-out decision. Replay covers `decide()` only, and records keep 200 characters of task text: run on the full first message of all five tasks, the 0.5.1 task-text rule finds no floor path, and no held-out run had a compaction, provider error, catalog fallback or floor path (R10), so the changes in `index.ts` could not fire either. Outputs: `observations/raw/2026-12-12-replay-0.5.0.jsonl` and `-replay-0.5.2.jsonl`. `replay.ts` was written after the freeze, so the tag `freeze-0.5.0` does not have it; commit ca081e3 has it, with `plugin/` and `policy/` identical to the tag (`git diff freeze-0.5.0 ca081e3 -- plugin policy` is empty). To rerun:

```
mkdir v050-replay && git archive ca081e3 plugin policy scripts traces | tar -x -C v050-replay
(cd v050-replay && for f in traces/*.decisions.jsonl; do node --experimental-strip-types --no-warnings scripts/replay.ts $f; done)
for f in traces/*.decisions.jsonl; do node --experimental-strip-types --no-warnings scripts/replay.ts $f; done   # 0.5.2, at main
```

Prices and thresholds are the same in both: `git diff freeze-0.5.0 main -- policy` changes only `version` and `updated`.

## How each figure is computed

The tables come from `python scripts/results.py runs --collect --md runs/results-tables.md`. The other numbers in the text (receipt totals, 429s per task, switch gaps, prompt growth, exact-cache counts, guard count) are computed from the same files (`runs/*/*/agent/pi.txt`, `traces/*.decisions.jsonl`, `traces/*.receipt.json`) and are not printed by the script.

| Figure | Computed from | How |
|---|---|---|
| Passed | `runs/<config>/<trial>/result.json`, `verifier_result.rewards.reward` | A task passes when its reward is 1. |
| Cost per passed task, paid | Provider bills | Every model ran on a free tier, so we paid $0 for every configuration. |
| Cost per passed task, list $ | `agent/pi.txt`, every assistant `message_end` with its `usage` | Each call priced at the list prices in `policy/routing-policy.json` for the model that answered: cached = `cacheRead` × cache-read price; uncached = (`input` + `cacheWrite`) × input price; output = `output` × output price. Summed over all five tasks (failed ones included), then divided by tasks passed. Best's sub-task children are added from their `level: "subtask"` decision records, which carry the child's summed usage. |
| Total list cost | Same | The same sum, not divided. |
| Cache hit rate | Same | Σ `cacheRead` ÷ Σ (`input` + `cacheRead` + `cacheWrite`) over every call. |
| Median latency per LLM call | `pi.txt`, `durationMs` of each assistant message | Median over calls that did not end in an error. |
| Wall-clock per task | `result.json`, `agent_execution.started_at` to `finished_at` | The agent's run only: no container build, Pi install or test run. Median over the five tasks; the per-task table gives each. |
| Switches | Best's decision records (`agent/router/*.decisions.jsonl`) | Call-level records with `switched: true`, fallbacks and floor raises included. A switch for a sub-task or a compaction summary would be counted apart; none happened. A and B are pinned: 0. |
| Calls that errored | `pi.txt`, `stopReason: "error"` | Counted in "LLM calls"; their tokens are zero. |
| Latency p90, calls over the 60 s target | `pi.txt`, `durationMs` | Over answered calls; p90 by nearest rank (the ⌈0.9 n⌉-th fastest call). The target is `latencyTargetSecPerCall` in the policy. |
| Tasks stopped by the 100-turn cap | `pi.txt`, `turn_end` events | Harbor's `max_turns` counts these; a call that errors also ends a turn. |
| Harbor retries | `runs/<config>/result.json`, `stats.n_retries` | Trials Harbor reran after a setup error. |
| Harbor's token totals match | `result.json`, `agent_result.n_input_tokens`, `n_cache_tokens`, `n_output_tokens` | Equal to Σ (`input` + `cacheRead`), Σ `cacheRead` and Σ `output` from `pi.txt` (Best's sub-task children excepted; there were none). |

Prices are list prices for the models' paid tiers: Nemotron 3 Ultra $0.30 / $1.20 per million input / output tokens and $0.06 cached; Nemotron 3.5 Lightning $0.05 / $0.16 and $0.01 cached; the backups as in `policy/routing-policy.json`.

## Run conditions

- One trial at a time on one laptop (Docker on WSL, 16 GB), on 2026-12-12 in this order: A fusesoc and pyinfra (02:36-03:00 UTC), B all five (05:20-06:28), Best all five (06:28-07:17), A copier, ytmusicapi and hermes-webui (07:18-08:12).
- Every configuration: Pi 1.8.0, Harbor 0.28.0, the same Pi settings and model definitions, 100 turns per task.
- Harness differences before the agent's first model call, and attempts stopped and not reported: KNOWN_GAPS.md items 29 and 30. Harbor reran no trial (`n_retries` 0 in every job).
- Free tiers: queueing and rate limits on NVIDIA build add latency a paid endpoint would not.
- Plugin and policy 0.5.0 (tag `freeze-0.5.0`). The 0.5.1 and 0.5.2 changes made after the first and second grades (POLICY.md "Changes") were not run on these tasks; replaying the held-out records through 0.5.2 gives the same 275 decisions and 270 estimates (`scripts/replay.ts`).
