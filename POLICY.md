# Routing policy, version 0.5.2

This is the rule book the router follows. The models, prices, thresholds and limits live in one file, [`policy/routing-policy.json`](policy/routing-policy.json); a few behaviours are fixed in the plugin's code and are listed under "Fixed in code" below. This page says both in plain words. If this page and the code ever disagree, the code is what runs, and that is a bug in this page.

**Which version ran.** The held-out runs used 0.5.0 (tag `freeze-0.5.0`). 0.5.1 and 0.5.2 (2026-12-12, after the first and second grades) change no model, price or threshold. 0.5.1 closes the floor and policy-file gaps listed under "Changes"; 0.5.2 removes the hidden "continue" note and the main-session floor guard, so outside sub-tasks the plugin's only addition to the main session is the `delegate_subtask` tool. Where 0.5.0 behaved differently, this page says so.

**Who decides.** A *decision engine* gives advice: "this looks like hard work, use the strong model, 80% sure". The *policy* decides. Advice can move work up to the strong model, but it cannot lower a floor: a floor comes from paths and task text, never from the advice. Text in the task can raise a floor but not lower one. Since 0.5.1, once a floor applies, `decide()` never returns a model below it. A floor applies from the call after a floor path appears in a file tool's path argument or in the latest user message, so the call that first names the path runs on the model already in use (0.5.1 blocked that file tool call in the main session when its model was below the floor; 0.5.2 removed the block, because its message went into the main session). Files touched only through shell commands never raise a floor (KNOWN_GAPS 10). In 0.5.0, which ran on the held-out tasks, four rare routes could still run below a floor (KNOWN_GAPS 12); none fired.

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
| Cost ceiling per task | $0.50 at list prices | The main-session call that takes spend past it is the last: the router stops the task and says so in the receipt. If a sub-task takes spend past it, one more main-session call runs, on the cheapest tier the floor allows, and then the task stops (`index.ts:238-243`, `policy.ts:143-146`). Compaction summaries are not counted (KNOWN_GAPS 17). Only Best has a ceiling: A and B run without the plugin, and `/route off` turns it off too. |
| Latency target per call | 60 s | Reported per configuration in RESULTS.md. It is a target, not a rule that switches models. |
| Turns per task | 100 | Pi stops after 100 model turns. Applied the same way to A, B and Best (Harbor's `max_turns`), so it is a test-bench limit, not a routing rule. A sub-task's child has no turn cap, only a 15-minute timeout. |

## 3. Floors: minimum tier for sensitive work

| Floor | Applies when | Minimum |
|---|---|---|
| `payments-and-auth` | `payments`, `auth`, `billing` or `security` appears as a path segment (at the start, or right after a `/`) in a path the agent passed to a tool (read, edit, write, ls and others with a `path`-style argument; the 50 paths most recently seen for the first time), or in a path in the latest user message (0.5.1: any word with a `/`, such as `payments/fees.py`; in 0.5.0 only at the very start of the message or right after a `/`). A bare word such as "payments" does not count | Tier 2 (strong) |

Once it applies, a floor wins over every other rule. Since 0.5.1 every result of `decide()` passes one last floor check (`policy.ts:81`), so step-down, the cost ceiling, error retries and fallbacks, and compaction summaries do not go below it. A floor, once it applies in a task, holds for the rest of the task, even after its path drops out of the 50 or a compaction removes it (`policy.ts:88`). A model missing from Pi's catalog is replaced only by one at the floor's tier, and with routing off only by one at the pinned model's tier (`index.ts:197-203`). The call that first names a floor path was chosen before the floor applied, so it runs on the model already in use; from the next call the floor applies. (0.5.1 blocked a main-session file tool call on a floor path by a model below the floor, `parentFloorGuard`; Pi put the block message into the main session, so 0.5.2 removed it.) A sub-task inherits the parent's floor, and its pinned child is blocked from opening a floor path on a lower-tier model (`index.ts:325`, `childFloorGuard`); that block message goes into the child's context, not the main session. If no model at the floor's tier is available, the call stays on a model at that tier and may fail rather than run below the floor. Files touched only through shell commands do not count (KNOWN_GAPS 10). In 0.5.0, the version that ran on the held-out tasks, four routes could still run below a floor (KNOWN_GAPS 12); none fired, because no held-out task touched a floor path.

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

At today's prices the second-last condition always holds (the cheap model's full price is below the strong model's cached price), so the payback test never blocks a step-down; only the 60,000-token guard can, and at these prices it blocks step-downs that would have been cheaper at once (FAILURES.md H-2: 9 on ytmusicapi). A step-down sets effort to medium.

## 6. When not to switch at all

- Fewer than 3 calls since the last switch.
- 6 switches already in this task.
- These two guards do not block floors or error fallbacks. Floor raises and fallbacks count toward the 6 switches.

## 7. Provider errors

| Error | What the router does |
|---|---|
| 429 (rate limit) | The model is marked unavailable for 5 minutes at its first 429 (6 hours for a daily-quota 429). Pi's own retry stays on it: wait 5 s, then 20 s; a third failure moves to its backup. Even when Pi's retry succeeds, the next new call goes to the backup, because the mark stays for the 5 minutes. (In 0.5.0 the mark at the first error was set only when the error text said quota, overloaded or high demand, so NVIDIA's plain `429 {"status":429,...}` did not set it: KNOWN_GAPS 38, fixed in 0.5.1.) |
| 502, 503, 504 (overloaded) | The same, waiting 5 s, then 15 s. |
| 413 (request too large) | Move to the backup at once; the model is also marked unavailable for 5 minutes. |
| Other errors, including 500 | Retry the same model, with no cooldown. |
| Pi ends the run after a 429, 502, 503, 504, 413, quota or overload error | The run ends, as in plain Pi. The model stays marked unavailable (5 minutes, 6 hours for a daily quota), so the next new call, such as the user's next prompt in an interactive session, goes to the backup (`policy.ts:132-135`); a Harbor trial has no next prompt. Pi's own retries of a failed call wait on the same model and move to the backup on the third failure (`policy.ts:107-115`). (In 0.5.0, the version that ran, and in 0.5.1, the router had code to add a hidden "continue the task" note to the main session and asked Pi to continue, at most 3 times per task; it never fired in a held-out run. 0.5.2 removed it: KNOWN_GAPS 13.) |

No error fallback goes below a floor.

## 8. Sub-tasks

The agent may hand a self-contained piece of work to a fresh agent through the `delegate_subtask` tool, with a written spec of at most 6,000 characters instead of the conversation. This tool is the plugin's only addition to what the main session sends the model; after a sub-task the plugin also writes the child's token usage into Pi's session file (`pi.appendUsage`, `index.ts:340`), which Pi keeps out of the model's context and counts only in its cost totals; it is registered once when the plugin loads, before the first call, so the plugin does not change Pi's tool list during a session, and `subtasks.enabled: false` removes it. The fresh agent runs on the cheap model unless the parent marks the sub-task hard, the engine is confident it is hard, or a floor applies to the spec or the files listed with it (0.5.1: the sub-task also inherits the parent's floor, and a child below that floor cannot open floor paths given as tool arguments; the block message stays in the child's context; shell commands are not checked. In 0.5.0 the parent's own touched paths were not checked). The child stays on that one model; it is not routed call by call. The floor reads the spec's first 4,000 characters and the listed files. The child does not see the parent's cooldowns, so it can start on a model the parent has marked unavailable, and it has no backup. It runs at Pi's default effort whatever its record says. Its spend counts toward the cost ceiling only when it has finished.

## 9. Compaction summaries

When Pi compacts a long conversation, the summary request goes to the cheap model (reasoning effort low), or to the floor's tier if a floor applies. With no floor it does not check whether the cheap model is cooling down after errors; under a floor it takes a strong model that is not cooling down.

## How a switch is priced

Before every call the router works out what that call would cost if it stayed and if it switched, and keeps the estimate in the call's record. The estimate uses the prompt size, whether that model's cache is still warm (same model answered within its cache lifetime, no compaction since) and the list prices. When the call ends it adds the tokens the provider actually reported and writes the record, so the estimate can be checked. The NVIDIA models cache in blocks (Nemotron 3 Ultra: 4,384 tokens), so the estimate rounds the cached part down to a whole block; DESIGN.md has the numbers.

## Decision engines

Two engines, swapped with `ROUTER_ENGINE=rules` or `ROUTER_ENGINE=llm` (or the `engine` field), with no change to this policy:

- `rules` (default, our best engine): no LLM; a score over the signals in rule 4 and a few words in the task text. In practice it sets reasoning effort (high when its score says strong) and can hold back a step-down after tests pass while failure counts are still high; it never moves the model by itself (rule 4).
- `llm`: asks Gemma 4 31B (Google AI Studio) to rate the task and the run; falls back to `rules` on any error. As shipped (0.5.0, 0.5.1 and 0.5.2, whose engine code is the same) its request is cut off by Gemma's own reasoning, so it always falls back (FAILURES.md).

The engine is asked on the first two calls (its cache key marks call 0) and after that only when one of its counts changes (failed commands, failing tests, same-file edits, turns without progress up to 6, tests passing since the step-up); new task text alone does not ask it again.

## How to turn it off

- In a Pi session: `/route off` pins Pi to `strong` (Nemotron 3 Ultra); `/route on` resumes.
- For a whole run: set `ROUTER_OFF=1`, or start Pi without the plugin.
- `/route` with no argument explains the last 5 decisions in plain words (`/route 10` for 10). `/route reload` re-reads this policy file mid-task.
- With routing off, calls are not routed, so they get no decision records (a delegated sub-task still gets one, with rule `routing-off`); `/route off` mid-task keeps the records written before it.

## Fixed in code

These are part of the policy but are not numbers in the JSON file:

- Cooldowns after errors: 5 minutes, 6 hours for a daily quota (in 0.5.0 a retry streak could cut the 6 hours to 5 minutes; 0.5.1 keeps the longer one: KNOWN_GAPS 33). 0.5.0 and 0.5.1 could also add at most 3 "continue" notes per task (none fired in a held-out run); 0.5.2 adds none.
- The policy file is checked key by key when it loads (`plugin/src/validate.ts`): a missing, misspelt or mistyped key, a floor pattern that is not a regular expression, a floor tier no model has, or a pinned model below the top tier stops the plugin with a message naming the key. `/route reload` keeps the old policy if the new file fails.
- Call numbers keep counting across a compaction (0.5.1; in 0.5.0 they restarted lower: KNOWN_GAPS 17).
- 502 and 504 are handled like 503; a 413 moves to the backup at once (the JSON's `errors` entries for 413 and `then` are descriptive).
- Effort: high on a step-up, medium on a step-down, low for compaction summaries; otherwise the engine's advice.
- After the cost ceiling, any call still in flight goes to the cheapest tier the floor allows.
- A task is one Pi process (one Harbor trial). In an interactive session every prompt shares one cost ceiling, one switch budget and one floor, and `/reload`, resume and fork start the router fresh (KNOWN_GAPS 39).
- A tier's main model is the one whose name has no `-backup`.
- Sub-task children time out after 15 minutes. `subtasks.defaultModel` in the JSON is checked when the policy loads but not used: sub-tasks use the cheap tier's main model.

## Changes

- **0.5.2** (2026-12-12, after the second grade, which found that the plugin changed the main session outside sub-tasks): removed the hidden "continue the task" note that 0.5.0 and 0.5.1 could append to the main session after a provider error ended Pi's run (it never fired in a held-out run); such a run now ends as in plain Pi, and the error still sets the cooldown, so the next call goes to the backup (KNOWN_GAPS 13). Removed the main-session floor guard (`parentFloorGuard`, 0.5.1), whose block message Pi put into the main session; the call that first names a floor path now runs on the model in use, and the floor applies from the next call (KNOWN_GAPS 10). The sub-task child's guard stays; its block message goes into the child's context. `route()` itself never changes the request, and outside sub-tasks the plugin's only addition to the main session is the `delegate_subtask` tool, registered before the first call. No model, price or threshold changed; the policy file changed only its `version`. Replaying the held-out records through 0.5.2 gives the same 275 decisions and 270 estimates (`scripts/replay.ts`). `/route` also shows each rule in plain words, with its id in brackets (display only; no decision changes).
- **0.5.1** (2026-12-12, after the first grade; the held-out runs used 0.5.0, tag `freeze-0.5.0`): every result of `decide()` passes a last floor check; the cooldown walk covers the whole fallback chain; a floor, once it applies, holds for the rest of the task; the catalog fallback keeps the floor; a sub-task inherits the parent's floor, and its child is blocked from floor paths on a lower tier (KNOWN_GAPS 9 and 12). The policy file is checked key by key (KNOWN_GAPS 35). Errors that give only a status code got the cooldown and the "continue" note (KNOWN_GAPS 38; 0.5.2 keeps the cooldown and removed the note). A quota cooldown is no longer shortened by a retry streak (KNOWN_GAPS 33). Call numbers keep counting after a compaction, and a retry keeps its number (KNOWN_GAPS 17). In the main session, a file tool call whose path argument matched a floor was blocked when the current model was below that floor (`parentFloorGuard`, removed in 0.5.2; shell commands are not checked: KNOWN_GAPS 10). A floor path inside a sentence of the task text counts. With routing off, the catalog fallback stays at the pinned tier. No model, price or threshold changed. Replaying the held-out records through 0.5.1 gives the same 275 decisions and 270 estimates (`scripts/replay.ts`).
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
