# Routed Harness (TRP2 Week 1)

A model-routing plugin for the [Pi coding agent](https://github.com/earendil-works/pi). It picks a model and reasoning effort for every LLM call and every delegated sub-task, prices each switch against the prompt cache before making it, explains itself through `/route`, and writes one JSONL record per decision.

Client scenario: Copperline (fictional payments company), from the TRP2 Week 1 brief.

| | |
|---|---|
| Pi | `@earendil-works/pi-coding-agent@1.8.0` |
| Harbor | `harbor==0.28.0`, dataset `swe-rebench/swe-rebench-leaderboard` |
| Agent adapter | Harbor's built-in `pi` adapter, subclassed in [`harbor_agent/routed_pi.py`](harbor_agent/routed_pi.py): `PinnedPi` (A, B) and `RoutedPi` (Best) |
| Model pool | Nemotron 3 Ultra (strong, A) and Nemotron 3.5 Lightning 30B (cheap, B) on NVIDIA build; Inkling 2 Mini (NVIDIA build), Gemini 3.8 Flash and Gemma 4 26B (Google AI Studio) as backups. All free tiers. Every configuration is capped at 100 turns per task. |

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

`scripts/pi-in-container.sh` copies our Pi settings and `models.json` (which adds Inkling 2 Mini to Pi's built-in NVIDIA provider) into Pi's config directory, then starts Pi. In a session: `/route` explains the last decisions, `/route off` pins Nemotron 3 Ultra, `/route on` resumes. `ROUTER_OFF=1` starts with routing off; `ROUTER_ENGINE=llm` swaps the engine.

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
| `plugin/src/` | The plugin: `index.ts` (virtual model, `/route`, receipts, sub-task tool), `policy.ts`, `engines.ts`, `cost.ts`, `signals.ts`, `subtask.ts`, `trace.ts` |
| `policy/` | The policy file |
| `harbor_agent/` | Harbor agent classes |
| `scripts/` | Container entry, Harbor runner, results |
| `runs/` | Harbor output for A, B and Best on the held-out ids |
| `traces/` | Decision records and receipts for the Best runs |
| `observations/` | What Pi and the providers actually did, with raw logs |
| `interim/` | Sim Hours world and scenarios (interim submission) |
| `tests/` | `setmodel-midrun.ts`: does a model change apply at the next call; `engine-swap.ts`: both engines through the same policy, and a floor against injected task text |

## Credits

- The sub-task process handling in [`plugin/src/subtask.ts`](plugin/src/subtask.ts) (`runChild`: spawn `pi --mode json -p`, read `message_end` events from stdout) follows Pi's `examples/extensions/subagent` (MIT). The spec format, routing of the child and its tracing are ours.
- [`harbor_agent/routed_pi.py`](harbor_agent/routed_pi.py) subclasses Harbor's `harbor.agents.installed.pi.Pi` without copying it.
- Everything else in `plugin/`, `policy/` and `scripts/` is ours. No code was forked from pi-jev-router or any other router.
