# Known gaps

Everything we know is missing, weak, wrong or untested, and what each affects. Code references are to policy 0.5.0, frozen for the held-out runs: none of these was fixed after the draw.

## Model pool and pricing

1. **Both primary models come through one API provider (NVIDIA build).** Nemotron 3 Ultra and Nemotron 3.5 Lightning are NVIDIA models on NVIDIA build. The backups add a second lab (Inkling 2 Mini) and a second provider (Gemini 3.8 Flash and Gemma 4 26B on Google AI Studio). It was the only free pool without a small daily cap: Gemini 4 Hydrogen's free tier allows 20 requests a day (`observations/raw/2026-12-10-error-fallback.jsonl`).
2. **We paid $0.** Every cost in RESULTS.md and the receipts is at OpenRouter list prices for the same models (checked 2026-12-11), not money spent. Free-tier latency (queueing, 429s, 503s) is not what a paid endpoint would show.
3. **Configuration A is Nemotron 3 Ultra, not a frontier model.** It is the strongest model we could run at $0 without a daily cap. Copperline's real A would be stronger and dearer, so savings against it would differ.
4. **NVIDIA build throttles a model after heavy use**, with 429s and no `Retry-After` (Inkling 2 Mini: after about 700 calls, still blocked 25 minutes later). A and B also hit 429s in the held-out runs (RESULTS.md). The router's response changes the model mix (item 15).
5. **Cache lifetimes are assumed** (300 s for the NVIDIA models; none is published). Block sizes are measured for Nemotron 3 Ultra (4,384) and Inkling (128), not for Lightning. The Google routes reported no cache reads, on small prompts only.
6. **The provider cache is shared across sessions.** Inkling's first call in a new session read 1,792 cached tokens (`observations/raw/2026-12-11-compaction-try4.events.jsonl`, call 0). The estimator treats a task's first call on a model as cold, so it overestimates those calls.
7. **Payback uses the cached-read price even for routes the policy treats as never caching** (Gemini 3.8 Flash, Gemma 4; `cost.ts:45-48`). Only a fallback to those models is affected.
8. **The 4-call payback test never blocks a step-down at these prices.** Lightning's full input price ($0.05/M) is below Ultra's cached price ($0.06/M), so a step-down is always cheaper at once. Only the 60,000-token warm-prefix guard can block one, and the trace then says `does-not-pay(0)` although it would pay (`policy.ts:176-178`).

## Floors

9. **A floor can lapse mid-task.** Floors read the last 50 touched paths (`signals.ts:114`) and the latest user message (`signals.ts:64-65`), not the first task text. A `payments/` file read early can drop out, and after a "continue" note (item 13) the task text is no longer checked.
10. **The floor pattern needs a path segment.** `(^|/)(payments|auth|billing|security)(/|$)` matches `payments/fees.py` or `src/auth/x.py`, not prose such as "the payments module". Only tool arguments named `path`, `file_path`, `filePath` or `file` count, so files opened through `bash` never raise a floor; listing a directory does.
11. **Floors match any path the agent read, not only paths it changed.** Reading or listing under `auth/` raises the floor for as long as the path stays in the last 50.
12. **Three routes skip the floor check:** the catalog fallback in `index.ts:196-208` (a model missing from Pi's catalog or credentials is replaced along its fallback chain after `decide()`, e.g. strong → Gemini 3.8 Flash → cheap); retries that stay on the current model (`policy.ts:110`, `:117`); and sub-tasks, whose floor is judged from the spec and listed files only, with a pinned child whose own reads never raise a floor (`index.ts:322-326`, `:40`). There is no final floor check at the end of `decide()`.

## Context and errors

13. **The plugin adds to the conversation in two places.** Best's system prompt has the `delegate_subtask` tool and its guidance, which A and B do not have. After a provider error that ends Pi's run, a hidden "continue the task" note is appended as a user message (`index.ts:246-256`); it resets the no-progress count (`signals.ts:103`) and replaces the task text the floor check reads (item 9).
14. **One error sends the next call to the backup even when Pi's retry recovered.** The first 429 or 5xx marks the model unavailable for 5 minutes, and success does not clear it (`index.ts:221-230`), so the next new call moves to the backup (`policy.ts:132-135`). Nothing moves back to the main model until the next step up or down. A backup that fails in the same streak gets no backoff (`policy.ts:101-115`).
15. **Fallbacks change what Best is measured on.** A fallback from Ultra goes to Gemini 3.8 Flash, a different model at a higher list price. RESULTS.md shows Best's model mix.
16. **Compaction summaries ignore model health** (`policy.ts:92-95`). In the tuning run the summary went to the cheap model while that model was marked unavailable. That record's `usage` names Gemma 4, the model a retry had fallen back to: when a `direct` request arrives while another call's record is pending, the pending record is written without usage and the next usage can be attached to the wrong record (`index.ts:131`, `:176`).
17. **A successful compaction was never observed.** The cache-reset path (`index.ts:258-261`, `cost.ts:22`) is untested live: both compactions in the tuning run failed on a 429, and four short runs with the threshold forced down did not start one.
18. **Effort versus model is only partly tested.** Effort changes on Nemotron 3 Ultra kept the cache in our logs, but we cannot tell whether NVIDIA's endpoint acts on the effort setting, and the router never tries an effort change instead of a model change.

## Engines and the engineer's view

19. **The `llm` engine never worked as shipped.** Gemma 4 on AI Studio thinks by default; its thoughts use up the plugin's 200-token output cap and the plugin reads the thought text as the answer, so every call falls back to `rules` (`index.ts:24-37`; FAILURES.md H-E1). The swap itself works with a fixed request in `tests/engine-swap.ts`, but only the `rules` engine ran on held-out tasks.
20. **The rules engine's weights are hand-set**, not fitted to data.
21. **Routing off writes no decision records.** With `ROUTER_OFF=1` or after `/route off`, calls bypass `route()`, so they are not recorded, and with `ROUTER_OFF=1` no receipt is written (`index.ts:216`, `:264`).
22. **Receipt counting.** `modelMix` counts a sub-task as one entry while `calls` counts each child call (`index.ts:72-73`). The `llm` engine's own Gemma calls are in neither the receipt nor the cost ceiling.
23. **No shared rate limiter.** Each Pi process tracks provider health alone. Concurrent trials on one key, or a parent and its sub-task child, can each hit the per-minute limit (interim scenario s4).
24. **Edits through `bash` are recognised by a pattern** (`signals.ts:13`). Other ways of writing files are missed, and a heredoc that only prints counts as progress.
25. **Several bug fixes in one file trigger a step-up**: three edits to one file is a step-up signal.
26. **Prefix size is estimated** (last reported prompt and output tokens plus new text ÷ 4), not counted by a tokenizer.

## Evaluation

27. **Five held-out tasks, one sample per task per configuration.** A difference of one or two tasks is within run-to-run noise; RESULTS.md reports counts, not significance.
28. **The configurations differ in more than routing.** Only Best has the cost ceiling (which can stop a task A would finish), the `delegate_subtask` tool and the "continue" note, and Best's sub-task children have no turn cap (15-minute timeout). All three have the same 100-turn cap, Pi version, settings and model definitions.
29. **Not every held-out trial ran under identical harness settings.** A's first two finished trials ran with Harbor's default 360 s agent-setup limit and no retry; the rest of A ran the same way after a resume. B and Best ran with a 720 s setup limit and one retry on setup errors. These settings apply before the agent's first model call.
30. **Some held-out attempts were stopped and not reported.** A's first attempt was stopped by us during its first task, and A's `ytmusicapi` trial was stopped mid-run, both because the machine had to be moved; neither had produced a result. A's `copier` trial failed during Pi's installation (`observations/raw/2026-12-12-heldout-A-copier-setup-timeout.*`). All three were run again; RESULTS.md reports the reruns.
31. **Wall-clock is the agent's execution time** (Harbor's `agent_execution`), not environment setup or the test run.
