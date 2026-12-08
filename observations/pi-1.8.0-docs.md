# Pi 1.8.0: what the docs say about routing, caching and switching

Source: the docs, examples and CHANGELOG shipped inside `@earendil-works/pi-coding-agent@1.8.0` (MIT), read from our pinned image on 2026-12-08.
These are **documented** behaviours, not yet observed. Each one still needs a run that confirms it (see `README.md` open questions).

## Routing mechanism

| Finding | Where | Why it matters |
| --- | --- | --- |
| **Virtual models.** An extension can register a model (e.g. `router/auto`) that picks a physical model + thinking level **for each request**. Assistant messages record the physical model; `/session` lists cost per physical model; the footer shows `auto • high → <model> • medium`. | `docs/virtual-models.md` | The natural place for per-call routing. Gives us the per-call dispatch and an engineer-visible footer for free. |
| `pi.setModel()` changes the session model and fires `model_select`. The docs do **not** say whether a change made mid-run applies at the next LLM call. | `docs/extensions.md` §pi.setModel | Still the Monday test. Must be observed, not assumed. |
| `pi.setThinkingLevel()` changes effort; clamped to what the model supports. | `docs/extensions.md` | Effort change is a separate lever from model change. |
| `pi-jev-router` ships as an example (`jev/auto`): plans on one model, switches once on the first `edit`/`write` to a cheaper one, accepts one cache miss. | `examples/extensions/jev-router.ts` | Prior art to credit; it is configuration C. |
| A sub-agent example exists. | `examples/extensions/subagent/` | Starting point for sub-task routing. |

## Request hooks

Order per model request: `context` → `context_with_system` → `before_provider_headers` → `before_provider_request` (can replace payload) → `after_provider_response` → `provider_stream_event` / `message_end`.
`message_end` carries `usage` (including cost fields `cacheRead`, `cacheWrite`). That is where we log reported usage against our estimate.

## Caching behaviour that changes the switch-cost model

| Finding | Where | Consequence |
| --- | --- | --- |
| **Idle cache warming is on by default** (`cacheWarming: "idle"`): Pi keeps eligible caches warm for up to **30 minutes** between runs when it estimates ≥ $0.05 avoided miss cost. Warming requests are billed and count in session totals. Extensions see `cache_warming_decision`. | `docs/settings.md`, CHANGELOG | "Idle gap > cache lifetime ⇒ cold cache" is **wrong in Pi 1.8** unless warming is off. Our estimator must read Pi's warming state, not just time since last call. |
| **Anthropic message threads**: requests send only new messages and the server continues from the previous reply; falls back to the full request after compaction or a tool-list change. | CHANGELOG | Payload size seen in `before_provider_request` is not the prefix size. Estimate the prefix from context usage, not payload bytes. |
| **Switching drops the previous model's thinking blocks** (not replayed as text). Notice available: `notices.reasoningDrops`. | CHANGELOG | What a switch loses. Turn the notice on in our runs so it shows in logs. |
| Compaction/summarisation requests **disable cache writes**; thinking blocks are omitted from the summary. | `docs/compaction.md` | Compaction is a cache reset; the next call rebuilds the cache. |
| If the routed model's context window is smaller than the conversation, **Pi compacts before sending**. | `docs/virtual-models.md` | Routing down to a small-window model can trigger a compaction we did not plan — a hidden cost and cache reset. |
| Notices for cache misses, warming cost, compaction cost: `notices.cacheMisses`, `notices.cacheWarming`, `notices.compactionCosts`. All off by default. | `docs/settings.md` | Turn all on in our container so runs record them. |
| Changing thinking level keeps the cache only on some providers/models (CHANGELOG mentions Copilot Claude 5.x / GPT-6). | CHANGELOG | "Effort change is cheaper than model change" is provider-specific. Test on our pool. |

## Scenario material (for the interim)

1. Router assumes the cache went cold after an idle gap and switches "for free", but Pi's idle warming kept it warm (and billed for it): cost spike plus warming charges.
2. Router steps down to a model with a smaller context window; Pi silently compacts before the request; cache reset + summary cost; quality drop after losing history.
3. Usage accounting: per-provider differences in how cached tokens are reported (an OpenAI usage bug dropping cache read/write tokens was fixed in this line, per CHANGELOG).
