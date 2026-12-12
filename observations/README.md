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
| `whatif/policy-0.5.1-candidate.json` | A candidate policy checked by replay; not the policy that ran |
| `raw/2026-12-11-nvidia-throttle-calls.jsonl` | Every call of four tuning runs on 12-11 (time, model, outcome): Inkling 2 Mini's 429s after 548 calls, other models answering on the same key |
| `raw/2026-12-12-route-command.jsonl`, `raw/2026-12-12-route-command-router/` | A container session in Pi's RPC mode (`tests/route-rpc.mjs`): what `/route`, `/route off`, `/route on` print, which model answered each call, and the router's records and receipt |
| `raw/2026-12-12-route-off-env.jsonl` | The same with `ROUTER_OFF=1` from the start |
| `../runs-aborted/` | Held-out attempts stopped before a result (KNOWN_GAPS 30) |

## Answers to the open questions

1. Yes (platform tests, section 1).
2. On Nemotron 3 Ultra, yes on 24 of 25 held-out effort changes; the other had no cache yet (RESULTS.md). Whether the endpoint acts on effort is unknown.
3. Yes for the NVIDIA models (Ultra 4,384-token blocks, Lightning 2,112, Inkling 128); never on the Google routes.
4. Pi reports `input` (uncached) and `cacheRead` separately; Harbor's `n_input_tokens` is their sum.
5. Not observed: no compaction completed (KNOWN_GAPS.md).

## Open questions to test (as written on 2026-12-08)

1. Does `pi.setModel` during a run take effect at the next LLM call?
2. Does changing reasoning effort keep the provider's prompt cache?
3. Does Pi send cache markers for each provider in the pool (cache read/write tokens > 0 on call 2+)?
4. How does each provider report usage: are cached tokens inside or outside the input count?
5. What does Pi's compaction do to the next call's cache read?
