# Routed Harness (TRP2 Week 1)

A model-routing plugin for the [Pi coding agent](https://github.com/earendil-works/pi). It picks a model and reasoning effort for every LLM call and every delegated sub-task, prices each switch against the prompt cache before making it, explains itself through `/route`, and writes one JSONL record per decision.

Client scenario: Copperline (fictional payments company), from the TRP2 Week 1 brief.

| | |
|---|---|
| Pi | `@earendil-works/pi-coding-agent@1.8.0` |
| Harbor | `harbor==0.28.0`, dataset `swe-rebench/swe-rebench-leaderboard` |
| Agent adapter | Harbor's built-in `pi` adapter, subclassed in [`harbor_agent/routed_pi.py`](harbor_agent/routed_pi.py): `PinnedPi` (A, B) and `RoutedPi` (Best) |
| Model pool | Nemotron 3 Ultra (strong, A) and Nemotron 3.5 Lightning 30B (cheap, B) on NVIDIA build; Inkling 2 Mini (NVIDIA build), Gemini 3.8 Flash and Gemma 4 26B (Google AI Studio) as backups. All free tiers. Every configuration is capped at 100 turns per task. |
| Versions | Held-out runs: plugin and policy 0.5.0, frozen at commit 97ea8d5 (tag `freeze-0.5.0`) before the ids were posted. `main` carries 0.5.2. 0.5.1 (2026-12-12, after the first grade): floor fixes (a last floor check, a floor that holds for the task, guards on file tools), policy-file validation, one error-pattern fix, call numbers across a compaction. 0.5.2 (same day, after the second grade): removed the hidden "continue" note and the main-session floor guard, so outside sub-tasks the plugin adds only the `delegate_subtask` tool to the main session's context (POLICY.md "Changes"). Replaying the held-out records through 0.5.2 gives the same 275 decisions and 270 estimates (`scripts/replay.ts`), so every figure in RESULTS.md stands. |

| Document | What it holds |
|---|---|
| [POLICY.md](POLICY.md) | The routing rules in plain words ([`policy/routing-policy.json`](policy/routing-policy.json)) |
| [DESIGN.md](DESIGN.md) | Engines, routing levels, switch-cost model, context integrity |
| [HELDOUT.md](HELDOUT.md) | The shared held-out task ids, unchanged |
| [RESULTS.md](RESULTS.md) | A, B and Best on the held-out ids |
| [FAILURES.md](FAILURES.md), [PREDICTIONS.md](PREDICTIONS.md) | What failed, against what we predicted at the interim |
| [CLAIMS.md](CLAIMS.md), [KNOWN_GAPS.md](KNOWN_GAPS.md) | What we claim and how sure we are; what we know is missing |
| [MEMO.md](MEMO.md) | One page for Copperline's VP of Engineering |

## Install the plugin into the pinned Pi

Pi has no permission prompts and plugins get full machine access, so Pi runs only in a container.

```powershell
docker build -t routed-harness/pi:1.8.0 docker
```

```powershell
copy .env.example .env   # then set NVIDIA_API_KEY and GEMINI_API_KEY (OPENROUTER_API_KEY optional)
```

One command installs the plugin into the pinned Pi and starts a routed session in `./workspace`:

```powershell
docker run --rm -it --env-file .env -v "${PWD}:/repo:ro" -v "${PWD}/workspace:/work" --entrypoint /repo/scripts/pi-in-container.sh routed-harness/pi:1.8.0 -e /repo/plugin/src/index.ts --model router/auto
```

On Linux or macOS run `mkdir -p workspace` first, so the folder is yours and not root's. `scripts/pi-in-container.sh` copies our Pi settings and `models.json` (which adds Inkling 2 Mini to Pi's built-in NVIDIA provider) into Pi's config directory, then starts Pi. In a session: `/route` explains the last decisions, `/route off` pins Nemotron 3 Ultra, `/route on` resumes. `ROUTER_OFF=1` starts with routing off; `ROUTER_ENGINE=llm` swaps the engine.

## Run a configuration through Harbor on a list of task ids

```powershell
pip install harbor==0.28.0
```

```powershell
python scripts/run_config.py Best --ids HELDOUT.md --jobs runs
```

`A` and `B` in place of `Best` run the pinned baselines. The script reads every `owner__repo-NNN` id in the file and calls `harbor run` with our agent class. Then:

```powershell
python scripts/results.py runs --collect --md runs/results-tables.md
```

prints the RESULTS.md figures from the run files, writes the same tables to `runs/results-tables.md`, and (with `--collect`) copies Best's decision records and receipts into `traces/` with each task's outcome joined. Harbor's run files stay in `runs/A`, `runs/B` and `runs/Best`.

Each configuration runs one trial at a time (two at once crashed WSL on our 16 GB machine). Pi is installed from the network inside every task container; `run_config.py` allows Harbor's agent setup twice its default time and retries a trial once on a setup error, which happens before the agent's first model call.

## Layout

| Path | What it holds |
|---|---|
| `plugin/src/` | The plugin: `index.ts` (virtual model, `/route`, receipts, sub-task tool, the sub-task child's floor guard), `policy.ts`, `validate.ts` (policy file check, 0.5.1), `engines.ts`, `cost.ts`, `signals.ts`, `subtask.ts`, `trace.ts`, `types.ts` |
| `policy/` | The policy file |
| `harbor_agent/` | Harbor agent classes |
| `src` | A symbolic link to `plugin/src`, for tools that look for code in `src/`. It is not a copy: the plugin's only code is `plugin/src/`. |
| `scripts/` | Container entry, Harbor runner (`run_config.py`), results (`results.py`), plain-words explanation of each decision record (`explain_records.py`), policy replay over past records (`replay.ts`), tests that load the plugin inside the Pi container (`test-in-container.sh`) |
| `runs/` | Harbor output for A, B and Best on the held-out ids |
| `traces/` | Decision records and receipts for the Best runs |
| `observations/` | What Pi and the providers actually did, with raw logs |
| `interim/` | Sim Hours world and scenarios (interim submission) |
| `tests/` | `floors.ts`: every route that could run below a floor in 0.5.0, and 200,000 random router states (none below a floor since 0.5.1); `policy-validation.ts`: the policy file checked key by key; `context.ts`: `route()` changes no request, the main session gets only the `delegate_subtask` tool (fixed before the first call) and no added messages or blocked tool calls, a plain 429 moves the next call to the backup, compaction priced as a cache reset, Pi dropping another model's thinking, what a sub-task sees; `compaction-rpc.mjs`: one live compaction in Pi's RPC mode; `subtask-floor-live.ts`: a real Lightning sub-task child blocked from a `payments/` file; `engine-swap.ts`: both engines through the same policy, and a floor against injected task text; `known-gaps.ts`: the frozen code's known failures, reproduced without model calls; `route-rpc.mjs`: what `/route` and its off switches print and do; `setmodel-midrun.ts`: does a model change apply at the next call. Outputs are in `observations/raw/`. Tests that load `index.ts` run in the Pi container: `sh scripts/test-in-container.sh tests/<file>` |

## What we found that nobody asked about

| Finding | Evidence |
|---|---|
| **Nemotron 3 Ultra on NVIDIA build caches in 4,384-token blocks.** A prompt under about 4.4K tokens never shows a cache read, so a small test makes the model look as if it does not cache at all (we believed that for a day and priced it that way: FAILURES.md T5). | `observations/2026-12-11-pool-and-levels.md`, section 5; reads of 13,152, 17,536, 21,920 … in `observations/raw/2026-12-11-harbor-litellm-14715-policy0.3.decisions.jsonl` |
| **Nemotron 3.5 Lightning on NVIDIA build caches in 2,112-token blocks.** Every non-zero cache read in our held-out B runs is a multiple of 2,112. | `runs/B/*/agent/pi.txt`, `usage.cacheRead`; RESULTS.md |
| **Gemma 4 on Google AI Studio thinks by default, and its thoughts count against `maxOutputTokens`.** With a 200-token cap the response is all `thought` parts and ends with `MAX_TOKENS`, so a caller that asks for short JSON gets none. This silently disabled our `llm` engine. | `observations/raw/2026-12-12-gemma4-thinking-cap.jsonl` (same prompt at 200 and 1,024 tokens); `tests/engine-swap.ts` |
| **NVIDIA build throttles one model at a time after heavy use**: Inkling 2 Mini answered 548 calls in a 45-minute tuning run, then began returning 429 (3 errors at 04:44-04:45 UTC); 30 minutes later all 6 calls of a pinned run failed with 429 over 65 s (05:15:50-05:16:55), while Nemotron 3 Ultra answered on the same key at 05:09 and Ultra and Lightning at 05:23-05:29. The errors carried no retry time. | `observations/raw/2026-12-11-nvidia-throttle-calls.jsonl` (every call, its time, model and outcome) |
| **An effort change on Nemotron 3 Ultra kept the cache** on 24 of 25 held-out changes (the 25th, copier call 7, read 0 where one 4,384-token block was expected; the cause is unclear, RESULTS.md "Effort changes"); Pi's changelog says this holds only for some providers. | RESULTS.md, effort-change table; `observations/pi-1.8.0-docs.md` |

## Credits

- The sub-task process handling in [`plugin/src/subtask.ts`](plugin/src/subtask.ts) (`runChild`: spawn `pi --mode json -p`, read `message_end` events from stdout) follows Pi's `examples/extensions/subagent` (MIT). The spec format, routing of the child and its tracing are ours.
- [`harbor_agent/routed_pi.py`](harbor_agent/routed_pi.py) subclasses Harbor's `harbor.agents.installed.pi.Pi` without copying it.
- Everything else in `plugin/`, `policy/` and `scripts/` is ours. No code was forked from pi-jev-router or any other router.
