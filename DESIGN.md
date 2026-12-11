# Design

The plugin is one Pi extension ([`plugin/src/index.ts`](plugin/src/index.ts)) on Pi 1.8.0. It registers a virtual model, `router/auto`. Pi calls the virtual model's `route()` before every LLM request, and `route()` returns the real model and thinking level for that one request. Pi's prompt, tools, history and compaction are untouched.

## Engines and their shared interface

```ts
interface Engine { name: string; usesLLM: boolean; advise(signals: Signals, ctx: EngineContext): Promise<Advice> }
interface Advice { tier: number; effort: "low" | "medium" | "high"; confidence: number; why: string }
```

| Engine | LLM? | How it advises |
|---|---|---|
| `rules` (best) | No | A hand-set score: +2 for ≥2 failed commands, +2 for ≥2 failing test runs, +1 for the same file edited ≥3 times, +1 for ≥6 turns without progress, ±1 for hard/easy words in the first message, −2 when tests pass again. Score ≥2 → tier 2. |
| `llm` | Gemma 4 31B (Google) | Same signals plus the task text, fenced as untrusted, in a JSON-only prompt. Any error → `rules`. |

Engines see only `Signals` ([`signals.ts`](plugin/src/signals.ts)), counted from the transcript Pi passes to `route()`. They never see the policy. `decide()` ([`policy.ts`](plugin/src/policy.ts)) takes the advice as one input among the signals, cache state and floors. Floors are applied after the advice, in every branch, so an engine (or injected task text) can raise a tier but never lower it below a floor. Swapping engines is `ROUTER_ENGINE=llm`; the policy file does not change.

## Levels of routing and the context each receives

| Level | Where | Context the model receives | Cost |
|---|---|---|---|
| Per call | `route()`, before every request | Pi's full request, unchanged: system prompt, tools, whole history | A switch resends the whole prefix to a model whose cache is cold |
| Per sub-task | `delegate_subtask` tool → a fresh `pi -p --no-session` child | Pi's system prompt and tools plus a written spec (goal, what the parent knows, files, done-when; ≤ 6,000 chars). Not the history. | Cold for any model, so it is the cheap moment to change model. The child's calls are added to the parent's usage and traced as one `level: "subtask"` record. |

The plugin assembles context in one place only: the sub-task spec ([`subtask.ts`](plugin/src/subtask.ts)). It does not use `before_provider_request` and does not rewrite any request.

## Switch-cost model

Code: [`cost.ts`](plugin/src/cost.ts). Before every decision, for the current model (stay) and the candidate (switch):

```
warm  = same model answered within its cacheLifetimeSec, and no compaction since
next-call input cost = cached × cacheRead + (prefix − cached) × (input + cacheWrite)
cached = warm ? min(prompt tokens of that model's last call, prefix) : 0
prefix = last reported prompt tokens + (new messages' JSON chars ÷ 4)
pays back in N calls = ⌈(switch − stay) ÷ (steady per-call saving)⌉, steady = prefix × cacheRead + 2,000 × input
```

Both estimates and the payback go into the decision record. After the call, the record gets the provider's reported `input`, `cacheRead`, `cacheWrite` and `output`, so each estimate can be checked against what happened.

What we measured shaped the cache settings in the policy:

- **Nemotron 3 Ultra (NVIDIA build)** caches in blocks of 4,384 tokens: cache reads in a tuning run were 13,152, 17,536, 21,920, … (multiples of 4,384), and prompts under ~4.4K tokens never showed a read. Our first small tests (≈2K-token prompts) read 0, which we first took to mean "no cache".
- **Inkling 2 Mini (NVIDIA build)** caches in 128-token blocks from the second call (99.6% hit rate over 551 calls in a tuning run).
- **Nemotron 3.5 Lightning (NVIDIA build)** reported cache reads on a ~2K-token prompt; its block size is not measured.
- **Gemini 3.8 Flash and Gemma 4 (Google free tier)** reported 0 on the small prompts we sent; the policy treats them as always cold.

`estimateNextCall` rounds the cached part down to a whole block (`cacheBlockTokens`). Cached input is billed at 0.2 of input on all three NVIDIA models at list price, and no provider in the pool charges a cache-write premium.

When a switch pays, with a 60,000-token prefix and both caches warm: staying on Lightning costs 60,000 × $0.01/M = $0.0006 per call; a step-up to Ultra costs 60,000 × $0.30/M = $0.018 for the first (cold) call and 57,024 × $0.06/M + 2,976 × $0.30/M ≈ $0.0043 per call after that. A step-down from warm Ultra to cold Lightning costs 60,000 × $0.05/M = $0.003 once against $0.0043 for staying, and then saves ≈ $0.0037 per call, so it pays back at once. That asymmetry is why step-up waits for run signals (failures, loops) while step-down only needs the signals to clear and a payback within 4 calls.

## What each switch loses

- **Cache.** Covered above. A sub-task child starts cold whatever model it uses.
- **Thinking blocks.** Pi drops another model's thinking blocks after a switch. Nemotron 3 Ultra produces reasoning; Lightning's thinking level is not used by our pool settings. Text and tool calls survive; the reasoning behind them does not.
- **Tool and reasoning format.** All four models go through OpenAI-compatible or Google endpoints that Pi converts from one internal format, so tool calls and results carry over. We saw no tool-format failure after a switch in our runs (see FAILURES.md).
- **Sub-task.** The child loses everything not written in the spec. The parent gets back only the child's final text, plus whatever files it changed.

## Compaction

Pi's compaction replaces old history with a summary, so the next request's prefix is new for every model: a cache reset. The plugin listens for `session_compact`, sets `cache.resetAt`, and treats every model as cold from then on (`isWarm` checks `lastCall.at < resetAt`). The summary request itself (`reason: "direct"`) goes to the cheap model at low effort, or to the floor's tier. Compaction starts only near the context window. In one tuning run Pi started it twice at about 518K tokens; both summary requests went to the cheap model as `direct` requests and failed on a 429, so no compaction completed and the reset path is untested live (KNOWN_GAPS.md).

## Does a model change take effect at the next LLM call?

Yes. `tests/setmodel-midrun.ts` calls `pi.setModel()` in the first `tool_result` handler of a run. The next request went to the new model, as the `provider`/`model` fields on each assistant message show ([`observations/2026-12-10-platform-tests.md`](observations/2026-12-10-platform-tests.md)). The router does not depend on this: `route()` picks the model for the request it is called for, and every decision record carries the model that actually answered.

## Effort versus model

Changing effort keeps the model and therefore its cache, so in principle it is the cheaper move. We did not test whether an effort change keeps the cache: every run kept effort fixed per model, and our only caching data comes from runs without an effort change. The router sets effort from the engine's advice (`high` on a step-up) but never changes effort instead of model. See KNOWN_GAPS.md.

## Errors

Provider errors are routed too: back off on the same model, then move to the model's fallback and mark it unavailable for 5 minutes (6 hours for a daily-quota 429). When Pi gives up on an error it does not retry, `agent_before_settle` asks Pi to continue once more on the fallback (at most 3 times).
