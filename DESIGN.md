# Design

One Pi 1.8.0 extension ([`plugin/src/index.ts`](plugin/src/index.ts)) registers a virtual model, `router/auto`. Pi calls its `route()` before every LLM request; `route()` returns the real model and thinking level. No request is rewritten (no `before_provider_request`). The plugin adds to Pi's context the `delegate_subtask` tool (its schema, a one-line entry in the tool list and one guideline), and, after a provider error that ends Pi's run, a hidden "continue the task" note ([`index.ts:246-256`](plugin/src/index.ts)). In 0.5.1 a file tool call on a floor path by a model below the floor is blocked, and Pi puts the block message in as that call's tool result. All are appended, so the cached prefix survives.

## Engines and their shared interface

```ts
interface Engine { name: string; usesLLM: boolean; advise(signals: Signals, ctx: EngineContext): Promise<Advice> }
interface Advice { tier: number; effort: "low" | "medium" | "high"; confidence: number; why: string }
```

| Engine | LLM? | How it advises |
|---|---|---|
| `rules` (Best) | No | Score: +2 for ≥2 failed commands, +2 for ≥2 failing test runs, +1 for one file edited ≥3 times, +1 for ≥6 turns without progress, ±1 for hard or easy words in the first message, −2 when tests pass again. Score ≥2 → tier 2; confidence = min(0.95, 0.55 + 0.1 × \|score − 1.5\|). |
| `llm` | Gemma 4 31B (Google) | The same signals plus the task text, fenced as untrusted, in a JSON-only prompt. Any error → `rules`. As shipped it always falls back (FAILURES.md H-E1). |

Engines see only `Signals` ([`signals.ts`](plugin/src/signals.ts)), counted from the transcript, never the policy. `decide()` ([`policy.ts`](plugin/src/policy.ts)) checks floors after the advice, so advice or task text can raise a tier but not lower one below a floor. Once a floor applies, `decide()` never returns a model below it (0.5.1). A floor applies from the call after a floor path appears in a file tool's path argument or in the latest user message; in the main session, while router/auto chooses the model, a file tool call whose path argument matches a floor is blocked when the model in use is below that floor: the floor is kept, the model is told to repeat the step, and the next call runs at the floor (tested with a stand-in for Pi only). Shell commands are not checked (KNOWN_GAPS 10). In 0.5.0, which ran on the held-out tasks, four rare routes could still run below a floor (KNOWN_GAPS 12). `ROUTER_ENGINE=llm` swaps engines with no policy change ([`tests/engine-swap.ts`](tests/engine-swap.ts)).

## Levels of routing and the context each receives

| Level | Where | Context the model receives | Cost |
|---|---|---|---|
| Per call | `route()`, before every request | Pi's request: system prompt, tools, whole history | A switch resends the whole prefix to a model whose cache may be cold |
| Per sub-task | `delegate_subtask` → a fresh `pi -p --no-session` child, pinned to one model (0.5.1: the child loads the plugin only for its floor guard) | Pi's system prompt and tools plus a written spec: goal, what the parent knows, files, how to tell it is done (≤ 6,000 chars). Not the history. | Cold on any model, so a model change costs nothing extra. Child calls are added to the parent's usage and traced as one `level: "subtask"` record. |

## Switch-cost model

[`cost.ts`](plugin/src/cost.ts), run for the current model (stay) and the candidate (switch) before every decision:

```
warm    = that model answered within its cacheLifetimeSec and no compaction since
cached  = warm ? round_down(min(last prompt tokens on that model, prefix), cacheBlockTokens) : 0
cost    = cached × cacheRead + (prefix − cached) × (input + cacheWrite)       # prompt side only
prefix  = last call's reported input + cacheRead + cacheWrite + output, plus text chars ÷ 4 of newer messages
payback = ⌈(switch − stay) ÷ (steady(stay) − steady(switch))⌉, steady(m) = prefix × cacheRead(m) + 2,000 × input(m)
```

Estimates are computed before the call and written to its record with the reported usage when the call ends (`index.ts:176-192`, `:232`); `scripts/replay.ts` recomputes all 270 held-out estimates from the pre-call inputs. Pi's cache warming is off. Measured (observations, section 5): Nemotron 3 Ultra caches in 4,384-token blocks, Inkling 2 Mini in 128; the Google routes never reported a read. Lightning caches in 2,112-token blocks, which we measured only in the held-out runs; the frozen policy rounds Lightning to 1 token, so its cached estimate was exact on only 1 of 54 Lightning calls (RESULTS.md). Lifetimes (300 s) are assumed; no model charges a cache-write premium.

**When a switch pays**, at a 60,000-token prefix: staying on warm Ultra costs 56,992 × $0.06/M + 3,008 × $0.30/M = $0.0043. Stepping down to cold Lightning costs 60,000 × $0.05/M = $0.0030, so it is cheaper at once (payback 0) and saves about $0.0035 a call after. A step-up from warm Lightning ($0.0007) to cold Ultra costs $0.018 and never pays back: it is bought for success, so it waits for run signals. A switch back to Ultra within 300 s is cheap, since Ultra's cache is still warm (held-out copier call 80 read the 39,456 cached tokens estimated, 13 s after Ultra's last call). At these prices every step-down pays at once; the real gate is the guard against leaving a warm prefix over 60,000 tokens (`policy.ts:176`), logged as `does-not-pay(0)`. Sub-task records price the child's first call cold on both models.

## What each switch loses

- **Cache.** The new model's prefix is cold unless it answered within its lifetime; the old model's cache stays warm for its lifetime.
- **Thinking blocks.** Pi drops another model's thinking blocks after a switch. Both Nemotrons write reasoning, so the model that takes over sees the earlier answers and tool calls but not the reasoning behind them.
- **Context window.** A switch to a smaller-window model can make Pi compact first.
- **Format.** Pi converts one internal format for every endpoint; we saw no tool-format failure after a switch.
- **Sub-task.** The child loses everything not in the spec; the parent gets back the child's final text and its file changes.

## Compaction

A compaction replaces old history with a summary, so the next prefix is new for every model: a cache reset. On `session_compact` the plugin sets `cache.resetAt` and `isWarm` treats every earlier call as cold. The summary request (`reason: "direct"`) goes to the cheapest model the floor allows, at low effort, with no health check unless a floor applies. One compaction completed, in a short container session after the held-out runs: the summary went to Lightning at low effort and the next call was priced cold, with the provider reading 0 cached tokens (`observations/raw/2026-12-12-compaction-live.jsonl`). `tests/context.ts` checks the same path with Ultra warm. The summary's own tokens are not recorded, and in 0.5.0 call numbers restarted after a compaction (KNOWN_GAPS 17; 0.5.1 keeps counting).

## Does a model change take effect at the next LLM call?

Yes. [`tests/setmodel-midrun.ts`](tests/setmodel-midrun.ts) calls `pi.setModel()` in the first `tool_result` handler; the next request went to the new model, per each assistant message's `provider` and `model` ([observations](observations/2026-12-10-platform-tests.md)). The held-out records agree: in all 275 Best decisions, 18 switches included, the reply came from the model chosen (CLAIMS R8), and `/route off` took effect at the next call (`observations/raw/2026-12-12-route-command.jsonl`).

## Effort versus model

An effort change keeps the model, so it can keep the cache, and it did: of 26 effort changes in the held-out Best runs (25 on Ultra, between `high` on a step-up and `medium`), the next call read at least as many cached tokens on 25; the other, a task's second Ultra call, had none to keep (RESULTS.md). Whether NVIDIA's endpoint acts on effort we cannot tell. The router never changes effort instead of model. Errors: POLICY.md rule 7.
