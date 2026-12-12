# Routing policy, version 0.5.0

This is the rule book the router follows. The models, prices, thresholds and limits live in one file, [`policy/routing-policy.json`](policy/routing-policy.json); a few behaviours are fixed in the plugin's code and are listed under "Fixed in code" below. This page says both in plain words. If this page and the code ever disagree, the code is what runs, and that is a bug in this page.

**Who decides.** A *decision engine* gives advice: "this looks like hard work, use the strong model, 80% sure". The *policy* decides. Advice can move work up to the strong model; it can never move work below a floor. Text in the task cannot change a floor either.

## 1. Which models may be used

| Name in the policy | Model | Served by | Tier | List price per 1M tokens (input / output / cached input) | What we pay |
|---|---|---|---|---|---|
| `strong` | Nemotron 3 Ultra 550B | NVIDIA build | 2 (strong) | $0.30 / $1.20 / $0.06 | $0 (free, per-minute limit) |
| `cheap` | Nemotron 3.5 Lightning 30B | NVIDIA build | 1 (cheap) | $0.05 / $0.16 / $0.01 | $0 (free, per-minute limit) |
| `strong-backup` | Gemini 3.8 Flash | Google AI Studio | 2 | $0.825 / $4.125 / $0.0825 | $0 (free tier) |
| `cheap-backup` | Inkling 2 Mini | NVIDIA build | 1 | $0.06 / $0.24 / $0.012 | $0 (free, per-minute limit) |
| `cheap-backup-2` | Gemma 4 26B | Google AI Studio | 1 | $0.033 / $0.121 / $0.009 | $0 (free tier) |

- The strong model costs 6× the cheap one per input token and 7.5× per output token at list price.
- Backups are used when a model is failing (rule 7). Each model names the next one to try: strong → Gemini 3.8 Flash → cheap; cheap → Inkling 2 Mini → Gemma 4 → strong. Once on a backup, the router stays there until the next step up or down picks the tier's main model again.
- **Routing off** pins every call to `strong` (configuration A's model). See "How to turn it off" below.
- Prices are list prices checked on 2026-12-11. Every cost the router reports is at these prices, because on free tiers the real bill is $0.

## 2. Limits

| Limit | Value | What happens |
|---|---|---|
| Cost ceiling per task | $0.50 at list prices | The call that takes spend past it is the last: the router stops the task and says so in the receipt. Only Best has a ceiling: A and B run without the plugin, and `/route off` turns it off too. |
| Latency target per call | 60 s | Reported per configuration in RESULTS.md. It is a target, not a rule that switches models. |
| Turns per task | 100 | Pi stops after 100 model turns. Applied the same way to A, B and Best (Harbor's `max_turns`), so it is a test-bench limit, not a routing rule. A sub-task's child has no turn cap, only a 15-minute timeout. |

## 3. Floors: minimum tier for sensitive work

| Floor | Applies when | Minimum |
|---|---|---|
| `payments-and-auth` | `payments`, `auth`, `billing` or `security` appears as a path segment (at the start, or right after a `/`) in a path the agent passed to a tool (read, edit, write, ls and others with a `path`-style argument; the 50 paths most recently seen for the first time), or in the latest user message | Tier 2 (strong) |

A floor wins over step-down, the cost ceiling, error fallbacks and compaction summaries. If no model at the floor's tier is available, the call stays on a model at that tier and may fail rather than run below the floor. Files touched only through shell commands do not count. Where a floor can still be missed is in KNOWN_GAPS.md (items 9-12): a fallback for a model missing from Pi's catalog, a sub-task, a path that drops out of the 50, and one code bug: if the current model is a cheap backup (Inkling or Gemma) cooling down after errors at the moment a floor first applies, and Nemotron 3 Ultra is cooling down too, the call goes to Lightning instead of Gemini 3.8 Flash.

## 4. When to step up to the strong model

Signals are counted over the last 8 tool results. Any one of these moves work from cheap to strong:

| Signal | Threshold |
|---|---|
| Failed shell commands | 2 or more |
| Shell outputs that look like failing tests | 2 or more |
| The same file edited | 3 or more times this task |
| Turns without progress (no successful edit, write, delegated sub-task, or shell command that writes a file) | 6 in a row |
| The engine advises the strong tier | with confidence 0.6 or more |

A step-up sets reasoning effort to high. If no strong model is available (all cooling down after errors), the call stays where it is and the record says `blocked:tier-2-unavailable`. The first call starts on the cheap model unless the engine is at least 0.6 sure the task is hard, or a floor applies.

With the `rules` engine the last row never fires by itself: that engine advises the strong tier only when one of the four signals above has already crossed its threshold, and that signal's own rule fires first.

## 5. When to step back down

Only from strong to cheap, and only when all of these hold:

- the tests pass again after the step-up, **or** 6 calls on strong passed and none of the step-up signals above is still over its threshold;
- the engine does not advise strong with confidence 0.6 or more;
- no floor applies;
- the switch pays for itself within 4 calls (see "How a switch is priced");
- the strong model's cache is not warm on a prompt over 60,000 tokens.

At today's prices the second-last condition always holds (the cheap model's full price is below the strong model's cached price), so in practice the 60,000-token guard is the cost check that can block a step-down. A step-down sets effort to medium.

## 6. When not to switch at all

- Fewer than 3 calls since the last switch.
- 6 switches already in this task.
- These two guards do not block floors or error fallbacks. Floor raises and fallbacks count toward the 6 switches.

## 7. Provider errors

| Error | What the router does |
|---|---|
| 429 (rate limit) | The model is marked unavailable for 5 minutes at its first 429 (6 hours for a daily-quota 429). Pi's own retry stays on it: wait 5 s, then 20 s; a third failure moves to its backup. Even when Pi's retry succeeds, the next new call goes to the backup, because the mark stays for the 5 minutes. |
| 502, 503, 504 (overloaded) | The same, waiting 5 s, then 15 s. |
| 413 (request too large) | Move to the backup at once; the model is also marked unavailable for 5 minutes. |
| Other errors, including 500 | Retry the same model, with no cooldown. |
| Pi ends the run after a 429, 502, 503, 504, 413, quota or overload error | The router adds a short "continue the task" note and asks Pi to continue (at most 3 times); the next call goes to the backup. |

No error fallback goes below a floor.

## 8. Sub-tasks

The agent may hand a self-contained piece of work to a fresh agent through the `delegate_subtask` tool, with a written spec of at most 6,000 characters instead of the conversation. The fresh agent runs on the cheap model unless the parent marks the sub-task hard, the engine is confident it is hard, or a floor applies to the spec or the files listed with it (the parent's own touched paths are not checked). The child stays on that one model; it is not routed call by call. The floor reads the spec's first 4,000 characters and the listed files. The child does not see the parent's cooldowns, so it can start on a model the parent has marked unavailable, and it has no backup. It runs at Pi's default effort whatever its record says. Its spend counts toward the cost ceiling only when it has finished.

## 9. Compaction summaries

When Pi compacts a long conversation, the summary request goes to the cheap model (reasoning effort low), or to the floor's tier if a floor applies. With no floor it does not check whether the cheap model is cooling down after errors; under a floor it takes a strong model that is not cooling down.

## How a switch is priced

Before every call the router works out what that call would cost if it stayed and if it switched, and keeps the estimate in the call's record. The estimate uses the prompt size, whether that model's cache is still warm (same model answered within its cache lifetime, no compaction since) and the list prices. When the call ends it adds the tokens the provider actually reported and writes the record, so the estimate can be checked. The NVIDIA models cache in blocks (Nemotron 3 Ultra: 4,384 tokens), so the estimate rounds the cached part down to a whole block; DESIGN.md has the numbers.

## Decision engines

Two engines, swapped with `ROUTER_ENGINE=rules` or `ROUTER_ENGINE=llm` (or the `engine` field), with no change to this policy:

- `rules` (default, our best engine): no LLM; a score over the signals in rule 4 and a few words in the task text. In practice it sets reasoning effort (high when its score says strong) and can hold back a step-down after tests pass while failure counts are still high; it never moves the model by itself (rule 4).
- `llm`: asks Gemma 4 31B (Google AI Studio) to rate the task and the run; falls back to `rules` on any error. As shipped in 0.5.0 its request is cut off by Gemma's own reasoning, so it always falls back (FAILURES.md).

The engine is asked again only on the first call or when one of its counts changes (failed commands, failing tests, same-file edits, turns without progress up to 6, tests passing since the step-up); new task text alone does not ask it again.

## How to turn it off

- In a Pi session: `/route off` pins Pi to `strong` (Nemotron 3 Ultra); `/route on` resumes.
- For a whole run: set `ROUTER_OFF=1`, or start Pi without the plugin.
- `/route` with no argument explains the last 5 decisions in plain words (`/route 10` for 10). `/route reload` re-reads this policy file mid-task.
- With routing off, calls are not routed, so they get no decision records; `/route off` mid-task keeps the records written before it.

## Fixed in code

These are part of the policy but are not numbers in the JSON file:

- Cooldowns after errors: 5 minutes, 6 hours for a daily quota (a retry streak can cut the 6 hours to 5 minutes: KNOWN_GAPS 33); at most 3 "continue" notes per task.
- 502 and 504 are handled like 503; a 413 moves to the backup at once (the JSON's `errors` entries for 413 and `then` are descriptive).
- Effort: high on a step-up, medium on a step-down, low for compaction summaries; otherwise the engine's advice.
- After the cost ceiling, any call still in flight goes to the cheapest tier the floor allows.
- A tier's main model is the one whose name has no `-backup`.
- Sub-task children time out after 15 minutes. `subtasks.defaultModel` in the JSON is checked when the policy loads but not used: sub-tasks use the cheap tier's main model.

## Changes

- **Text only, 2026-12-12:** after the held-out freeze, this page was corrected twice to say what the 0.5.0 code does (floors and their one bug, rules 4 and 7, sub-tasks, compaction, engines, "Fixed in code"). No rule, number or code changed.
- **0.5.0** (2026-12-11): cheap model changed to Nemotron 3.5 Lightning (NVIDIA build throttled Inkling 2 Mini with 429s after 548 calls in 45 minutes); Inkling becomes the first cheap backup; Nemotron 3 Ultra is treated as caching, in 4,384-token blocks (seen in a tuning run); a 100-turn cap per task for every configuration.
- **0.4.0** (2026-12-11, from a tuning run on SWE-rebench task BerriAI__litellm-14715): the cost ceiling stops the task instead of pinning the cheap model (it had kept a looping agent running for 314 more calls); step-down needs every step-up signal to be clear (the router had stepped down and back up every 6 calls, using all 6 switches by call 37); shell commands that write files count as progress.
- **0.3.0** (2026-12-11): pool changed to Nemotron 3 Ultra and Inkling 2 Mini on NVIDIA build (Gemini 4 Hydrogen's free tier allows 20 requests a day); floors also hold on 413 errors and compaction summaries.

## Changing this policy

Change `policy/routing-policy.json`, raise `version`, and replay the decision records in `traces/` to see which past decisions would change:

```powershell
node --experimental-strip-types --no-warnings scripts/replay.ts traces/<task>.decisions.jsonl path/to/new-policy.json
```

With the policy that ran, replay reproduces every recorded decision (RESULTS.md). A change that is not tested against held-out tasks it was not tuned on should not ship.
