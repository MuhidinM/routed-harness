# Platform tests, 10 Dec 2026 (Pi 1.8.0 in our container)

## 1. Does a model change made during a run take effect at the next LLM call? **Yes.**

Test: `tests/setmodel-midrun.ts` starts Pi pinned to `openrouter/nvidia/nemotron-3-ultra-550b-a55b:free`
and calls `pi.setModel(nvidia/nemotron-3-ultra-550b-a55b)` in the first `tool_result` handler,
in the middle of one agent run (one user prompt, three LLM calls).

| Call | Physical model recorded on the assistant message | Note |
|---|---|---|
| 1 | openrouter / nemotron-3-ultra:free | before the switch; called `read` |
| - | `setModel` returned true after the first tool result | |
| 2 | nvidia / nemotron-3-ultra | first call after the switch |
| 3 | nvidia / nemotron-3-ultra | final answer |

Raw events: `raw/2026-12-10-setmodel-midrun.jsonl`.
Our router does not depend on this: it uses a virtual model (`router/auto`), whose `route()` Pi calls
before every request, so each decision applies to the request it was made for (see the traces).

## 2. Provider errors

| Seen | What Pi did | What the router does |
|---|---|---|
| Gemini 503 "high demand" on the first call | retried (reason `retry`), up to `retry.maxRetries` | backs off 5 s, 15 s, then moves to the fallback model |
| Gemini 429 "requests per day ... Free Tier" mid-run | **ended the run, no retry** | marks the model unavailable for 6 h, asks Pi to continue (`agent_before_settle`), routes to the fallback |
| Failed 503 requests | counted against Gemini's free daily quota | do not probe free quotas in loops |

Raw: `raw/2026-12-10-error-fallback.*` (Hydrogen 429 -> 3.8 Flash 503 x3 -> Nemotron, task finished).

## 3. Caching on the free routes

**Corrected 2026-12-11** (`2026-12-11-pool-and-levels.md`, section 5): Nemotron 3 Ultra on NVIDIA build does cache, in 4,384-token blocks, so prompts under about 4.4K tokens never show a read. The original note follows.

Nemotron 3 Ultra reported `cacheRead = 0` on every call through both OpenRouter `:free` and NVIDIA build,
including calls that resent a 2,000-token prefix a few seconds later. So on these routes the cheap model's
cache is always cold, and the switch-cost model treats it that way once observed (see DESIGN.md).

## 4. Prompt size

Pi's first request in our container was about 1,600-1,900 tokens (system prompt + tools + task),
not the ~33K the tutors' PDF reports for their setup. Harbor's task prompt will add to this.
