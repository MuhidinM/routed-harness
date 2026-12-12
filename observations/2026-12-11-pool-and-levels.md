# Model pool, caching, sub-tasks and compaction, 11 Dec 2026 (Pi 1.8.0 in our container)

## 1. Why the pool changed (policy 0.2.0 → 0.3.0)

| Candidate | Route | What we saw | Decision |
|---|---|---|---|
| Gemini 4 Hydrogen | Google free tier | Daily quota of **20 requests** (`generate_content_free_tier_requests, limit: 20` in `raw/2026-12-10-error-fallback.jsonl`) | Dropped: A needs hundreds of calls |
| Gemma 4 26B | Google free tier | Fixed a one-line bug with tools, but calls took 61 s and 96 s, with 503 "high demand" between them; the OpenRouter `:free` copy returned 429 (`raw/2026-12-11-pool-gemma4-google.jsonl`) | Backup only |
| Gemini 3.8 Flash | Google free tier | Two 503s, then fixed the bug; `cacheRead = 0` | Strong backup |
| Nemotron 3 Ultra 550B | NVIDIA build | Fixed the bug in 4 calls; `cacheRead = 0` on every call | **Strong (A)** |
| Inkling 2 Mini | NVIDIA build | Fixed the bug in 13 s; **cache reads from call 2** | **Cheap (B)** |
| GLM 5.3 Flash, Inkling 2 Small | NVIDIA build | 241 s and 128 s for the same task | Not used |

Inkling 2 Mini is not in Pi 1.8.0's built-in NVIDIA catalog, so `ctx.modelRegistry.find()` returned nothing and the router fell back (seen in a run). `docker/pi-models.json` adds it to the built-in `nvidia` provider. `pi --model` had already reached it on NVIDIA (not OpenRouter) through an ad-hoc model, so no paid route was used.

## 2. Caching

Inkling 2 Mini reports `cacheRead` in 128-token blocks (1,792, 1,920, 2,048, …). Nemotron 3 Ultra, Gemini 3.8 Flash and Gemma 4 report 0 on every call. (Corrected in section 5: Nemotron 3 Ultra caches in 4,384-token blocks; these test prompts were too short to fill one.) In the compaction runs, Inkling's **first** call of a fresh session read 1,792 cached tokens: the prefix (system prompt and tools) was cached by the previous session minutes earlier, so the provider cache is shared across sessions with the same key and prefix.

Estimate versus report, first calls of `raw/2026-12-11-subtask-smoke8.decisions.jsonl`:

| Call | Estimated cached / uncached | Reported cacheRead / input |
|---|---|---|
| 1 | 1,901 / 96 | 1,792 / 167 |
| 2 | 1,959 / 107 | 1,920 / 108 |
| 3 | 2,028 / 109 | 1,920 / 178 |
| 4 | 2,098 / 170 | 2,048 / 182 |

The gap is the 128-token block rounding: the provider caches whole blocks only.

## 3. Sub-task level works

In `raw/2026-12-11-subtask-smoke8.*` the parent on Inkling called `delegate_subtask`; the child (`pi -p --no-session`, spec only) ran on Inkling, wrote `test_calc.py`, and its usage (1,221 input, 8,832 cache read over its calls) is in the parent's `level: "subtask"` record with stay and switch estimates. Two calls later the parent stepped up to Nemotron on `step-up:no-progress(6)`; this led us to count a successful sub-task as progress (policy 0.3.0 code).

## 4. Compaction did not trigger

Four runs with `compaction.reserveTokens` set so the threshold sat near 2,500 tokens (`raw/2026-12-11-compaction-try4.*`), with and without `--no-session`, ran 9 calls past that size with no `session_compact` event. We did not find out why. The plugin's compaction handling is therefore untested live (KNOWN_GAPS.md).

## 5. First Harbor runs (tuning task `BerriAI__litellm-14715`, not held-out)

Decision records: `raw/2026-12-11-harbor-litellm-14715-policy0.3.decisions.jsonl` (policy 0.3.0, slimmed to the routing fields).

- **The plugin loads under Harbor 0.28.0**: the first record is `plugin_loaded` with `harbor: "1"` and the policy path inside the task container.
- **Nemotron 3 Ultra caches in 4,384-token blocks.** Its cache reads were 13,152, 17,536, 21,920, 26,304, 30,688, 35,072, 39,456 (3 to 9 × 4,384); prompts under about 4.4K tokens never read. Our earlier "Nemotron never caches" came from ≈2K-token test prompts. Policy 0.5.0 sets its lifetime to 300 s and `cacheBlockTokens: 4384`.
- **Inkling 2 Mini**: 99.6% of its prompt tokens were cache reads over 551 calls, on a prompt that grew to 520K tokens.
- **Routing stopped at call 37.** Inkling edits files with `bash`, which policy 0.3.0 did not count as progress, so "no progress" stayed high: step-up at calls 6, 15 and 24, step-down at calls 12, 21 and 37, and all 6 switches were used by call 37. Then the $0.50 ceiling (reached at call 260) kept the agent on the cheap model for 314 more calls until Harbor's 50-minute timeout. Fixed in policy 0.4.0.
- **Compaction started twice** at about 518K tokens; both summaries went to the cheap model (`direct-request-to-cheap`) and failed on a 429, so no `session_compact` fired.
- **The prefix estimate overshot** one call by about 2× (32,820 estimated vs 17,008 reported) because it measured JSON-escaped tool output; fixed in 0.5.0 by counting text only.
- **NVIDIA build throttled Inkling 2 Mini** after this run: it returned 429 from 04:44 UTC, and every call of a pinned run at 05:15:50-05:16:55 UTC failed with 429; the errors carried no retry time (`raw/2026-12-11-inkling-429.jsonl`; every call of these runs in `raw/2026-12-11-nvidia-throttle-calls.jsonl`). Nemotron 3 Ultra answered at 05:09 and Ultra and Lightning at 05:23-05:29 on the same key. (Corrected 12-12: this note first said 05:00 to 05:19, which no log covers.)
- **Two trials at once crashed WSL** (kernel panic; Docker daemon lost mid-unpack). All runs since go one trial at a time.
