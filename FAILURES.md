# Failures

Every failure of the plugin we saw in our own runs, with its evidence, its cause, and the PREDICTIONS.md scenario it matches where one fits. Two sets of runs:

- **Held-out runs** (policy 0.5.0, frozen): A, B and Best on the five ids in HELDOUT.md, files in `runs/`.
- **Tuning and observation runs** (policies 0.2.0 to 0.4.0, before the freeze): one SWE-rebench tuning task, `BerriAI__litellm-14715`, plus small observation tasks. Files in `observations/`.

A "failure of the plugin" is the plugin doing something its policy or design says it should not, or failing to do something they say it does. Provider errors and infrastructure faults are listed separately at the end when they changed what a run measured.

<!-- HELDOUT-FAILURES -->

## Tuning and observation runs (before the freeze)

| # | Failure | Evidence | Cause | Fixed in | Scenario |
|---|---|---|---|---|---|
| T1 | Routing flip-flopped and spent its switch budget by call 37 of 579: step-up at calls 6, 15 and 24, step-down 6 calls later each time; after call 37 the guard blocked every switch (232 `no-switch:guard` records) | `observations/raw/2026-12-11-harbor-litellm-14715-policy0.3.decisions.jsonl`, `switched: true` records | Step-down needed only "6 quiet calls on strong" and did not check that the step-up signal had cleared, so the same no-progress count fired again on the cheap model | 0.4.0: step-down needs every step-up signal clear (`plugin/src/policy.ts:170`) | None fits |
| T2 | "No progress" stayed high while the agent was editing: Inkling 2 Mini edited files with `sed -i` and heredocs, which the progress counter did not see | Same file: `step-up:no-progress(15)` and `(24)` fired during edits | The counter reset only on Pi's `edit` and `write` tools | 0.4.0: shell commands that write files count as progress (`plugin/src/signals.ts:13`, `:100`) | None fits |
| T3 | The $0.50 cost ceiling did not stop the task: from call 260 the agent ran 314 more calls on the cheap model until Harbor's 50-minute timeout (`AgentTimeoutError`, reward 0) | Same file, 314 `cost-ceiling` records; `observations/raw/2026-12-11-harbor-litellm-14715-policy0.3.result.json` | The ceiling only chose the cheapest tier; nothing ended the task | 0.4.0: the plugin aborts the task and writes `cost_ceiling_stop` (`plugin/src/index.ts:237-243`) | None fits |
| T4 | No receipt for that task | Its router directory holds a decisions file and no receipt (observations, section 5) | The receipt was written only at `agent_settled`, which never fires when Harbor kills the agent at its timeout | 0.4.0: the receipt is rewritten after every call (`plugin/src/index.ts:235`) | None fits |
| T5 | Nemotron 3 Ultra's cache was priced as always cold: all 25 strong calls in that run were estimated with 0 cached tokens, while 20 of them read 631,296 cached tokens in total | Same decisions file, `estimates` against `usage.cacheRead` | We had set its cache lifetime to 0 after small test prompts (about 2,000 tokens) read nothing; it caches in 4,384-token blocks, so short prompts never show a read | 0.5.0: lifetime 300 s and `cacheBlockTokens: 4384` (`policy/routing-policy.json`, `plugin/src/cost.ts:35-38`) | s3 usage-fields: same effect (cached input priced at the full rate), different cause (our wrong reading of the usage, not a renamed field) |
| T6 | The prompt-size estimate overshot one call by about 2× (32,820 estimated, 17,008 reported, call 10) | Same file, call 10 | It measured messages as JSON, so escaped tool output counted twice | 0.5.0: count text only (`plugin/src/signals.ts:46-61`) | None fits |
| T7 | Compaction summaries failed: both went to the cheap model (`direct-request-to-cheap`), the first got a 429, and no compaction completed | Same file, calls 573-574 | Policy sends summaries to the cheapest allowed model; that model was rate-limited at the time | Not fixed: KNOWN_GAPS.md | s4 rate-limit (rate-limit errors stall work), see the Brier section |
| T8 | Inkling 2 Mini was not in Pi 1.8.0's NVIDIA catalog, so the router's lookup failed and it fell back | `observations/2026-12-11-pool-and-levels.md`, section 1 | Pi's built-in catalog lacked the model | `docker/pi-models.json` adds it | None fits |

## Provider and infrastructure faults that changed a run

| What | Evidence | Effect | What we did |
|---|---|---|---|
| NVIDIA build returned 429 on every Inkling 2 Mini call for 25+ minutes after about 700 calls in an hour | `observations/raw/2026-12-11-inkling-429.jsonl` | A pinned-B tuning run made no progress | Moved the cheap tier to Nemotron 3.5 Lightning (policy 0.5.0, before the freeze) |
| Two Harbor trials at once crashed WSL (kernel panic) and the Docker daemon | observations, section 5 | Both trials died before the agent started | Every run since goes one trial at a time |
| A held-out A trial (`copier-org__copier-2646`) timed out installing Pi (360 s) while the laptop's lid was closed | `observations/raw/2026-12-12-heldout-A-copier-setup-timeout.result.json` and `.exception.txt` (the removed trial's files) | The trial failed before the agent's first model call | Removed by `harbor jobs resume -f AgentSetupTimeoutError` and run again; B and Best run with a 720 s setup limit and one retry on setup errors |

## Fixes after the freeze (not applied; not part of the graded result)

Nothing in `plugin/` or `policy/` changed after the held-out ids were posted. These are the fixes we would make next, each with the evidence that calls for it. A policy-file change can be checked against the held-out traces with `scripts/replay.ts`.

| Fix | Why | Kind |
|---|---|---|
| Ask Gemma for up to 1,024 tokens and drop its `thought` parts; retry a 503 twice | H-E1: as shipped, the `llm` engine always fell back to `rules`. With the fix it advises (`observations/raw/2026-12-12-engine-swap-fixed.jsonl`) | Code (`index.ts:24-37`) |
| `cacheBlockTokens: 2112` for Lightning | Every non-zero Lightning cache read in the held-out B runs is a multiple of 2,112; the estimate rounds to 1 token. Candidate file: `observations/whatif/policy-0.5.1-candidate.json` | Policy file |
| Clear a model's cooldown when Pi's retry succeeds | One recovered 429 sends the next calls to the backup for 5 minutes (KNOWN_GAPS 14) | Code (`index.ts:221-230`) |
| One floor check at the end of `decide()` and after the catalog fallback; walk the whole fallback chain under a floor; floors from the first task message and every touched path | Floors can be missed (KNOWN_GAPS 9-12; the cooldown walk in `tests/known-gaps.ts`) | Code |
| Check model health before routing a compaction summary; attach usage to the right record when a `direct` request interrupts a pending one | FAILURES T7; KNOWN_GAPS 16 | Code |
