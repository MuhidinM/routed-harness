# Known gaps

Everything we know is missing, weak or untested. Each line says what it affects.

## Model pool and pricing

1. **Both primary models come through one API provider (NVIDIA build).** Nemotron 3 Ultra and Nemotron 3.5 Lightning are both NVIDIA models served by NVIDIA build. The backups add a second lab (Inkling 2 Mini, Thinking Machines) and a second provider (Gemini 3.8 Flash and Gemma 4 26B on Google AI Studio). We chose this because it was the only free pool without a small daily cap: Gemini 4 Hydrogen's free tier allows 20 requests a day (`observations/raw/2026-12-10-error-fallback.jsonl`), too few for configuration A.
2. **We paid $0.** All costs in RESULTS.md and receipts are at OpenRouter list prices for the same models (checked 2026-12-11), not money spent. Free-tier latency (queueing, 503s, 429s) is not what a paid endpoint would show.
3. **Configuration A is Nemotron 3 Ultra, not a frontier model.** It is the strongest model we could run at $0 without a daily cap. Copperline's real A (a frontier model) would be stronger and dearer, so savings against it would differ.
4. **NVIDIA build throttles a model after heavy use.** Inkling 2 Mini returned 429 on every call, with no `Retry-After`, after about 700 calls on 2026-12-11 and was still blocked 25 minutes later. We moved the cheap tier to Nemotron 3.5 Lightning. The same may happen to any model mid-run; the router then falls back, which changes the model mix of that task.
5. **Cache lifetimes are assumed.** 300 s for the NVIDIA models; none is published. Block sizes are measured for Nemotron 3 Ultra (4,384) and Inkling (128), not for Lightning. Google routes reported no cache reads on small prompts only.
6. **The provider cache is shared across sessions.** Inkling's first call in a new session read 1,792 cached tokens (`observations/raw/2026-12-11-compaction-try4.events.jsonl`, call 0): the system prompt and tools were cached by an earlier session. The estimator treats every task's first call on a model as cold, so it overestimates those calls.

## Routing behaviour

7. **A successful compaction was never observed.** The plugin treats `session_compact` as a cache reset (`index.ts`, `cost.ts: isWarm`). In a tuning run Pi started compaction twice at a ~518K-token prompt; both summary requests were routed to the cheap model as the policy says, and both failed on a 429 (`compaction_end` with `Auto-compaction failed`), so `session_compact` never fired. Four short runs with the threshold forced down did not start compaction at all. The cache-reset path is therefore untested live.
8. **Effort versus model was not tested.** No run changed effort on the same model mid-task, so we cannot say from our own logs whether an effort change keeps the cache.
9. **Edits through `bash` are recognised by a pattern.** Since policy 0.4.0, a successful shell command matching `sed -i`, `perl -i`, redirection into a file, `tee`, `patch`, `git apply`, a heredoc, or a file write from Python/Node counts as progress (`signals.ts: BASH_WRITE`). Other ways of writing files are missed, and a heredoc that only prints is counted.
10. **Fixing several bugs in one file triggers a step-up.** Three edits to the same file is a step-up signal, which also fires on normal multi-fix work (seen in the compaction test runs).
11. **Floors match any path the agent read, not only paths it changed.** Reading a file under `payments/` raises the floor for the rest of the task.
12. **The rules engine's weights are hand-set.** They were not fitted to data. The `llm` engine was not run on the held-out tasks.
13. **No shared rate limiter.** Each Pi process tracks provider health alone; concurrent Harbor trials on one key can each hit the per-minute limit (interim scenario s4).
14. **Prefix size is estimated** as the last reported prompt tokens plus new message characters ÷ 4. It is not a tokenizer count.

## Evaluation

15. **A 100-turn cap per task, for all three configurations.** Some tasks a configuration would solve in more turns count as failed. The cap is the same for A, B and Best.
16. **One sample per task per configuration.** With at most 10 held-out tasks, a difference of one or two tasks is within run-to-run noise. RESULTS.md reports counts, not significance.
17. **Free-tier errors affect configurations unequally.** Retries and fallbacks add latency and can change the model that answers; the run files show where.
18. **Dev traces in `traces/dev/` predate policy 0.3.0** and used a different model pool. They are kept for history and are not in RESULTS.md.
