# Failures

Every failure of the plugin we saw in our own runs, with its evidence, its cause, and the PREDICTIONS.md scenario it matches where one fits. Two sets of runs:

- **Held-out runs** (policy 0.5.0, frozen): A, B and Best on the five ids in HELDOUT.md, files in `runs/`.
- **Tuning and observation runs** (policies 0.2.0 to 0.4.0, before the freeze): one SWE-rebench tuning task, `BerriAI__litellm-14715`, plus small observation tasks. Files in `observations/`.

A "failure of the plugin" is the plugin doing something its policy or design says it should not, or failing to do something they say it does. Provider errors and infrastructure faults are listed separately at the end when they changed what a run measured.

## Held-out runs (policy 0.5.0, frozen)

Seen in the Best traces (`traces/<task>.decisions.jsonl`, also under `runs/Best/<trial>/agent/router/`). A and B run without the plugin, so their provider errors are in the faults table below.

| # | Failure | Evidence | Cause | Scenario |
|---|---|---|---|---|
| H-0 | **Every task stepped up at call 6, during normal exploration.** All five Best tasks went to Ultra at call 6 by `step-up:no-progress(6)`: the agent had spent its first six calls reading the repository, which the no-progress count treats as being stuck. 216 of Best's 275 calls ran on Ultra (79%). | `traces/*.decisions.jsonl`, call 6 of each task; RESULTS.md, model mix | "Turns without progress" (POLICY.md rule 4) counts from the start of the task: any turn without a successful edit, write, sub-task or file-writing command, so the opening reads count as being stuck. | None fits |
| H-1 | **Step-down on passing tests, then straight back up.** After tests passed, Best stepped down to Lightning and stepped back up to Ultra 3 calls later, the moment the switch guard allowed: copier calls 77 → 80 and 83 → 86, fusesoc 39 → 42, pyinfra 29 → 32. In pyinfra the sixth switch came at call 41 and only the switch limit stopped a seventh. | `traces/copier-org__copier-2646.decisions.jsonl` calls 77-86; `traces/olofk__fusesoc-776_interface.decisions.jsonl` 39-42; `traces/pyinfra-dev__pyinfra-1679_interface.decisions.jsonl` 29-41 | A step-down on passing tests does not check that the step-up signals are clear (POLICY.md rule 5 says "or"). Three of the four step-ups back were `same-file-edits(5)`: that count covers the whole task, so once over 3 it stays over (at every one of these step-downs one file had been edited 5 or 6 times, and copier's no-progress count was 29 and 35). The fourth, pyinfra call 32, was `failed-commands(3)`, a count over recent commands. The 0.4.0 fix for T1 covered only the "quiet" step-down. | None fits (same family as T1) |
| H-2 | **The 60,000-token guard blocked step-downs that would have paid at once.** ytmusicapi: 9 step-downs blocked between calls 24 and 46, each logged `does-not-pay(0)`; on each, the logged estimate for Lightning was below staying on Ultra (e.g. call 24: stay $0.0054, switch $0.0031). The task stayed on Ultra to the end. | `traces/sigma67__ytmusicapi-909_interface.decisions.jsonl`, `no-switch:step-down:*` records | The guard keeps a warm prompt over 60,000 tokens whatever the price, and the label reuses the payback field (KNOWN_GAPS 8). At these prices the guard costs money; it can only be justified as keeping the stronger model on a long task, which the policy does not say. | None fits |
| H-3 | **Lightning's cached tokens were estimated wrong.** On calls Lightning answered, the cached-token estimate was exact on 1 of 54. Six times a switch back to Lightning was estimated warm: the provider read nothing on 2 (fusesoc call 39 and pyinfra call 15, each under 3 minutes after Lightning's last call) and about the estimate or more on 4, at similar gaps. | RESULTS.md, estimate and switch tables; the same traces | Lightning's 2,112-token cache block was unmeasured before the freeze, and its cache lifetime is assumed. The two misses followed small Lightning prompts (6,498 and 10,537 tokens) and the four hits larger ones (16,481 to 39,857), so the gap alone does not explain them. The cost effect is small: $0.0018 over all 54 Lightning calls. | s3 usage-fields: no (the usage was read right; our model of the cache was wrong) |

### Seen in tests, not in held-out runs

| # | Failure | Evidence | Cause | Scenario |
|---|---|---|---|---|
| H-E1 | **The `llm` engine never answers as shipped.** In `tests/engine-swap.ts` every llm-engine call fell back to `rules`: 503s and "Unexpected end of JSON input". | `observations/raw/2026-12-12-engine-swap-shipped.jsonl`; raw Gemma responses at 200 and 1,024 tokens in `observations/raw/2026-12-12-gemma4-thinking-cap.jsonl` | Gemma 4 on AI Studio thinks by default and its thoughts count against `maxOutputTokens` (200 in `index.ts:31`): the response is all thought parts and ends with `MAX_TOKENS`. The plugin joins all parts, thoughts included, and parses that as JSON. | None fits |
| H-T1 | **A floor can be broken by the cooldown fallback**, and two latent problems (call numbers after a compaction; a quota cooldown cut to 5 minutes). Found by code review, reproduced without model calls; none happened in a run. Fixed in 0.5.1, except that `decide()` still trusts the call number it is given (now kept counting by `index.ts:132`). | `tests/known-gaps.ts`, `observations/raw/2026-12-12-known-gaps.jsonl`; KNOWN_GAPS 12, 17, 33 | `policy.ts:54-63`, `:132-135`; `signals.ts:107`; `policy.ts:112` | s1 floor-silent: same effect (a floor not applied), different mechanism (a fallback walk, not a schema rename) |


## Tuning and observation runs (before the freeze)

| # | Failure | Evidence | Cause | Fixed in | Scenario |
|---|---|---|---|---|---|
| T1 | Routing flip-flopped and spent its switch budget by call 37 of 579: step-up at calls 6, 15 and 24, step-down at calls 12, 21 and 37; after call 37 the guard blocked every switch (232 `no-switch:guard` records) | `observations/raw/2026-12-11-harbor-litellm-14715-policy0.3.decisions.jsonl`, `switched: true` records | Step-down needed only "6 quiet calls on strong" and did not check that the step-up signal had cleared, so the same no-progress count fired again on the cheap model | 0.4.0: step-down needs every step-up signal clear (`plugin/src/policy.ts:170`) | None fits |
| T2 | "No progress" stayed high while the agent was editing: Inkling 2 Mini edited files with `sed -i` and heredocs, which the progress counter did not see | Same file: `step-up:no-progress(15)` and `(24)` fired during edits | The counter reset only on Pi's `edit` and `write` tools | 0.4.0: shell commands that write files count as progress (`plugin/src/signals.ts:13`, `:100`) | None fits |
| T3 | The $0.50 cost ceiling did not stop the task: from call 260 the agent ran 314 more calls on the cheap model until Harbor's 50-minute timeout (`AgentTimeoutError`, reward 0) | Same file, 314 `cost-ceiling` records; `observations/raw/2026-12-11-harbor-litellm-14715-policy0.3.result.json` | The ceiling only chose the cheapest tier; nothing ended the task | 0.4.0: the plugin aborts the task and writes `cost_ceiling_stop` (`plugin/src/index.ts:237-243`) | None fits |
| T4 | No receipt for that task | Its router directory holds a decisions file and no receipt (observations, section 5) | The receipt was written only at `agent_settled`, which never fires when Harbor kills the agent at its timeout | 0.4.0: the receipt is rewritten after every call (`plugin/src/index.ts:235`) | None fits |
| T5 | Nemotron 3 Ultra's cache was priced as always cold: all 25 strong calls in that run were estimated with 0 cached tokens, while 20 of them read 631,296 cached tokens in total | Same decisions file, `estimates` against `usage.cacheRead` | We had set its cache lifetime to 0 after small test prompts (about 2,000 tokens) read nothing; it caches in 4,384-token blocks, so short prompts never show a read | 0.5.0: lifetime 300 s and `cacheBlockTokens: 4384` (`policy/routing-policy.json`, `plugin/src/cost.ts:35-38`) | s3 usage-fields: same effect (cached input priced at the full rate), different cause (our wrong reading of the usage, not a renamed field) |
| T6 | The prompt-size estimate overshot one call by about 2× (32,820 estimated, 17,008 reported, call 10) | Same file, call 10 | It measured messages as JSON, so escaped tool output counted twice | 0.5.0: count text only (`plugin/src/signals.ts:46-61`) | None fits |
| T7 | Compaction summaries failed: both went to the cheap model (`direct-request-to-cheap`), the first got a 429, and no compaction completed | Same file, calls 573-574 | Policy sends summaries to the cheapest allowed model; that model was rate-limited at the time | Not fixed: KNOWN_GAPS.md | s4 rate-limit (rate-limit errors stall work), see the Brier section |
| T8 | Inkling 2 Mini was not in Pi 1.8.0's NVIDIA catalog, so the router's lookup failed and it fell back | `observations/2026-12-11-pool-and-levels.md`, section 1 | Pi's built-in catalog lacked the model | `docker/pi-models.json` adds it | None fits |

## Provider and infrastructure faults

| What | Evidence | Effect | What we did |
|---|---|---|---|
| NVIDIA build throttled Inkling 2 Mini: after 548 answered calls in 45 minutes it returned 429, and all 6 calls of a pinned run 30 minutes later failed | `observations/raw/2026-12-11-nvidia-throttle-calls.jsonl`, `observations/raw/2026-12-11-inkling-429.jsonl` | A pinned-B tuning run made no progress | Moved the cheap tier to Nemotron 3.5 Lightning (policy 0.5.0, before the freeze) |
| Two Harbor trials at once crashed WSL (kernel panic) and the Docker daemon | observations, section 5 | Both trials died before the agent started | Every run since goes one trial at a time |
| Held-out A: 87 rate-limit errors (429) on Nemotron 3 Ultra (copier 4, hermes-webui 19, pyinfra 13, ytmusicapi 51) | `runs/A/*/agent/pi.txt`, `stopReason: "error"`; a `turn_end` follows each | Pi retried each, but each ended a turn under Harbor's 100-turn cap: ytmusicapi stopped at the cap with 49 answered calls, the last call still failing | Disclosed (RESULTS.md, KNOWN_GAPS 36); A runs without the plugin, so the router could not fall back |
| Held-out B: one 502 (hermes-webui) and one "Internal server error" (ytmusicapi) on Lightning | `runs/B/*/agent/pi.txt` | Both recovered by Pi's retry | Nothing |
| A held-out A trial (`copier-org__copier-2646`) timed out installing Pi (360 s) while the laptop's lid was closed | `observations/raw/2026-12-12-heldout-A-copier-setup-timeout.result.json` and `.exception.txt` (the removed trial's files) | The trial failed before the agent's first model call | Removed by `harbor jobs resume -f AgentSetupTimeoutError` and run again; B and Best run with a 720 s setup limit and one retry on setup errors |

## Predictions against what happened (Brier score)

PREDICTIONS.md, as committed at the interim, defines the outcome: a scenario happens when **its mechanism** shows up in our own Pi + plugin runs, not just its symptom. We score by that rule. All runs count: held-out, tuning and observation.

| Scenario | p | Mechanism | Happened | Evidence |
|---|---|---|---|---|
| s4 rate-limit | 0.55 | Several processes share one key, each enforcing the rate limit on its own, so together they exceed the key's limit | 0 | Every Harbor job ran one trial at a time (`n_concurrent_trials: 1` in `runs/*/config.json`), and a sub-task child runs while its parent waits on it, so at most one Pi process called a provider at any moment. Rate limits did hit (87 rate-limit errors on Ultra in A's held-out runs, each retried by Pi and each costing a turn, KNOWN_GAPS 36; both compaction summaries in a tuning run, T7), but from one process over the provider's own per-model limit. |
| s2 stale-key | 0.20 | A long-running process keeps a rotated key; rejected calls fall back to a pricier provider | 0 | No key was rotated during a run, and no call in any run file failed with 401 or 403 (every `stopReason: "error"` message in `runs/*/*/agent/pi.txt` and `observations/raw/`). |
| s3 usage-fields | 0.25 | A renamed cached-token field is read as 0, so cached input is priced at the full rate | 0 | Pi reports `cacheRead` on every NVIDIA call, and the plugin's reported cost uses it (`plugin/src/cost.ts:69-72`). Harbor's `n_input_tokens` equals Pi's `input + cacheRead` on every held-out trial. T5 had the same effect from another cause: our wrong cache lifetime, not a misread field. |
| s1 floor-silent | 0.10 | A reader on an older policy schema fills a renamed floor key with its default (no floor) | 0 | There is no second reader: the plugin reads the policy file itself at start (`plugin/src/policy.ts:9-15`). No held-out Best task touched a floor path, so floors were not exercised there; `tests/engine-swap.ts` case 5 shows the floor holding against an engine fooled by injected task text. A floor can be missed by another mechanism, a fallback walk (H-T1), found by test and never in a run. |

**Brier score = mean of (p − outcome)² = (0.55² + 0.20² + 0.25² + 0.10²) ÷ 4 = (0.3025 + 0.04 + 0.0625 + 0.01) ÷ 4 = 0.104.**

Scored by symptom instead, s4 = 1 (rate-limit errors stalled work: T7 and A's held-out 429s) and s3 = 1 (cached input priced at the full rate: T5), giving (0.2025 + 0.04 + 0.5625 + 0.01) ÷ 4 = **0.204**. For reference, 0.5 on every scenario scores 0.25.

**Why the misses.** Every scenario stayed at 0, so every probability above 0 is a miss; the size of each:

- **s4 (0.55) was the worst.** We named the reason not to go higher ourselves: we could run one Harbor process per key. When two trials at once crashed WSL (infrastructure table below), one-at-a-time became forced, which removed the mechanism. Once that was known the forecast should have dropped to about 0.1, the chance of a parent and sub-task child overlapping. The symptom did show up, from one process, and it mattered: per-model throttling by NVIDIA build that a shared limiter would not have prevented cost A 87 of its 410 calls and the turns they used (KNOWN_GAPS 36).
- **s3 (0.25).** Pi's normalised usage held on both providers. The failure we did have in this area was our own reading of a provider's behaviour (T5), which the prediction did not cover.
- **s2 (0.20).** Runs were short and no key was rotated. 
- **s1 (0.10).** There is no second reader of the policy file, so the mechanism had nowhere to happen. Part of our reason was wrong, though: the prediction says the plugin fails loudly on a missing floor key, but in 0.5.0 `loadPolicy` checked only the model keys (`policy.ts:9-15`; 0.5.1 checks every key). A floor whose `minTier` key were renamed would silently not apply, which is this mechanism inside one reader (KNOWN_GAPS 35). Floors can also be missed for other reasons (KNOWN_GAPS 9-12).

Most failures we saw match no scenario: the scenarios describe a production dispatcher around the plugin, while our failures were in the plugin's own rules (T1-T4, T6, H-*).

## Fixes after the freeze (some applied in 0.5.1; none is part of a held-out result)

Nothing in `plugin/` or `policy/` changed between the freeze and the end of the held-out runs. On 2026-12-12, after the first grade, version 0.5.1 applied the rows marked **applied in 0.5.1**; the rest are still open. Replaying the held-out records through 0.5.1 gives the same 275 decisions and 270 estimates (`scripts/replay.ts`), so no result in this file or RESULTS.md moves. These are the fixes, each with the evidence that calls for it. A policy-file change can be checked against the held-out traces with `scripts/replay.ts`.

| Fix | Why | Kind |
|---|---|---|
| Count turns without progress only from the agent's first edit | H-0: in every held-out task the first edit came at call 14 to 25, so a count of 6 from the start fires during the opening reads every time | Code (`signals.ts:84-103`) |
| Step down on passing tests only when the step-up signals are clear, and count same-file edits since the last step-up instead of since the start | H-1: four step-downs reversed three calls later, three by `same-file-edits` and one by `failed-commands` | Code (`policy.ts:171`, `signals.ts:112`) |
| Drop the warm-prefix guard on step-downs that pay back at once | H-2: 9 step-downs blocked on ytmusicapi, each estimated cheaper than staying | Policy file (`noSwitch.warmPrefixTokensAbove`) or code (`policy.ts:176`) |
| Check every floor's pattern and `minTier` when the policy loads | KNOWN_GAPS 35 | Code (`policy.ts:9-15`): **applied in 0.5.1** (`validate.ts`, `tests/policy-validation.ts`) |
| Ask Gemma for up to 1,024 tokens and drop its `thought` parts; retry a 503 twice | H-E1: as shipped, the `llm` engine always fell back to `rules`. With the fix it advises (`observations/raw/2026-12-12-engine-swap-fixed.jsonl`) | Code (`index.ts:24-37`) |
| `cacheBlockTokens: 2112` for Lightning | Every non-zero Lightning cache read in the held-out B runs is a multiple of 2,112; the estimate rounds to 1 token. Candidate file: `observations/whatif/policy-0.5.1-candidate.json` | Policy file |
| Clear a model's cooldown when Pi's retry succeeds | One recovered 429 sends the next calls to the backup for 5 minutes (KNOWN_GAPS 14) | Code (`index.ts:221-230`) |
| One floor check at the end of `decide()` and after the catalog fallback; walk the whole fallback chain under a floor; floors from the first task message and every touched path | Floors can be missed (KNOWN_GAPS 9-12; the cooldown walk in `tests/known-gaps.ts`) | Code: **applied in 0.5.1**, with a floor that holds for the rest of the task in place of re-reading the first message (`tests/floors.ts`) |
| Put `\b` back in the error pattern at `index.ts:225` | KNOWN_GAPS 38, found by `tests/context.ts`: NVIDIA's plain `429 {...}` text gets no cooldown and no continue note | Code (`index.ts:225`): **applied in 0.5.1** |
| Keep counting calls across a compaction, and record the summary request's usage | KNOWN_GAPS 17, seen in a live compaction: the call number fell from 5 to 3, and the summary's tokens are in no record | Code: call numbering **applied in 0.5.1** (`index.ts:132`); the summary's usage is still open |
| Check model health before routing a compaction summary; attach usage to the right record when a `direct` request interrupts a pending one | FAILURES T7; KNOWN_GAPS 16 | Code |
