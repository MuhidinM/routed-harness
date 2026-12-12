# Observations

What Pi and the providers actually did in our own runs. Each entry: date, setup, command, raw log file, what we saw.
These are the "behaviour you observed yourself" the interim Realism row asks for.

## Entries

| File | What it covers |
|---|---|
| [`2026-12-10-platform-tests.md`](2026-12-10-platform-tests.md) | `setModel` mid-run, provider errors, first caching checks (corrected on 12-11), prompt size |
| [`2026-12-11-pool-and-levels.md`](2026-12-11-pool-and-levels.md) | Model pool choice, cache blocks, sub-tasks, compaction, first Harbor tuning runs |
| [`pi-1.8.0-docs.md`](pi-1.8.0-docs.md) | What Pi 1.8.0's docs and changelog say about routing-relevant behaviour |
| `raw/2026-12-12-engine-swap-*.jsonl` | Both engines through one policy (`tests/engine-swap.ts`), as shipped and with the request fixed |
| `raw/2026-12-12-gemma4-thinking-cap.jsonl` | Gemma 4's thoughts filling a 200-token output cap |
| `raw/2026-12-12-heldout-A-copier-setup-timeout.*` | The held-out A trial that failed while installing Pi, before its rerun |
| `whatif/policy-0.5.1-candidate.json` | A candidate policy file (Lightning's 2,112-token cache blocks) checked by replay; written before 0.5.1 and not part of it: 0.5.1 changed no number in the policy file |
| `raw/2026-12-11-nvidia-throttle-calls.jsonl` | Every call of four tuning runs on 12-11 (time, model, outcome): Inkling 2 Mini's 429s after 548 calls, other models answering on the same key |
| `raw/2026-12-12-context-tests-0.5.0.jsonl`, `raw/2026-12-12-context-tests-0.5.2.jsonl` | Output of `tests/context.ts` with a stand-in for Pi: 15 checks on the frozen 0.5.0 code, where they found KNOWN_GAPS 38, and 21 on 0.5.2. 0.5.1 had 19 (four added: a retry keeps its call number, also after an overflow or a threshold compaction; tests that pass after a compaction count). 0.5.2 replaces the two "continue" note checks with three: the main session has no handler that adds messages or blocks tool calls; the tool list is fixed before the first call; NVIDIA's plain 429 cools the model down and the next call moves to its fallback, and adds one: `/route` puts every held-out rule into plain words |
| `raw/2026-12-12-floors-0.5.2.jsonl`, `raw/2026-12-12-floors-fuzz-0.5.0.jsonl` | `tests/floors.ts` on 0.5.2 (13 checks): each 0.5.0 route, routing off, the main session (no `tool_call` handler; after a floor path appears the next call runs at the floor and stays there), task text, the sub-task child guard, and 200,000 seeded random router states, 127,790 under a floor, none decided below it. The same file on the 0.5.0 code (`FLOORS_SEARCH_ONLY=1`; how: header of `tests/floors.ts`): 16,348 of its 119,799 floor states decided below the floor, and both retry checks fail (0.5.1 and 0.5.2 also count a path inside the task text, so they see more floor states) |
| `raw/2026-12-12-subtask-floor-live-0.5.2.jsonl` | `tests/subtask-floor-live.ts` on 0.5.2: a real sub-task child on Lightning, started the way the plugin starts one, asked to read `payments/fees.py`; the floor guard blocked the read |
| `raw/2026-12-12-policy-validation-0.5.2.jsonl` | `tests/policy-validation.ts` on 0.5.2: the shipped policy file passes and 14 broken copies are refused (15 of 15 checks pass) |
| `raw/2026-12-12-replay-0.5.0.jsonl`, `raw/2026-12-12-replay-0.5.2.jsonl` | `scripts/replay.ts` over the five held-out decision files, with 0.5.0 (commit ca081e3) and with 0.5.2: 275 of 275 decisions and 270 of 270 estimates the same in both |
| `raw/2026-12-12-engine-swap-0.5.2.jsonl` | `tests/engine-swap.ts` on 0.5.2 with the shipped engine request and no `GEMINI_API_KEY`: the `llm` engine fell back to `rules` on every case; case 5 still floors. The confidence-1.00 case is in `-engine-swap-fixed.jsonl` (0.5.0) |
| `raw/2026-12-12-compaction-live.jsonl`, `raw/2026-12-12-compaction-live-router/` | A container session in Pi's RPC mode (`tests/compaction-rpc.mjs`) through one manual compaction: what Pi reported, and the router's records and receipt |
| `raw/2026-12-12-route-command.jsonl`, `raw/2026-12-12-route-command-router/` | A container session in Pi's RPC mode (`tests/route-rpc.mjs`): what `/route`, `/route off`, `/route on` print, which model answered each call, and the router's records and receipt |
| `raw/2026-12-12-route-command-0.5.2.jsonl` | The same session script on 0.5.2 (18:22 UTC): `/route` now gives each rule in plain words with its id in brackets, e.g. "because first call: start on the cheap model [start-cheap]" |
| `raw/2026-12-12-route-off-env.jsonl` | The same with `ROUTER_OFF=1` from the start |
| `../runs-aborted/` | Held-out attempts stopped before a result (KNOWN_GAPS 30) |

## Answers to the open questions

1. Yes (platform tests, section 1).
2. On Nemotron 3 Ultra, yes on 24 of 25 held-out effort changes; the other, copier call 7, read 0 where one 4,384-token block was expected; why is unclear (RESULTS.md "Effort changes"). Whether the endpoint acts on effort is unknown.
3. Yes for the NVIDIA models (Ultra 4,384-token blocks, Lightning 2,112, Inkling 128); never on the Google routes.
4. Pi reports `input` (uncached) and `cacheRead` separately; Harbor's `n_input_tokens` is their sum.
5. One compaction completed, in a short container session after the held-out runs (`raw/2026-12-12-compaction-live.jsonl`): the next call was priced cold and the provider read 0 cached tokens; the summary's own tokens are not recorded, and in 0.5.0 the call number restarted lower (KNOWN_GAPS 17; 0.5.1 keeps counting).

## Open questions to test (as written on 2026-12-08)

1. Does `pi.setModel` during a run take effect at the next LLM call?
2. Does changing reasoning effort keep the provider's prompt cache?
3. Does Pi send cache markers for each provider in the pool (cache read/write tokens > 0 on call 2+)?
4. How does each provider report usage: are cached tokens inside or outside the input count?
5. What does Pi's compaction do to the next call's cache read?
