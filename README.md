# Routed Harness (TRP2 Week 1)

A model-routing plugin for the [Pi coding agent](https://github.com/earendil-works/pi): it picks a model and reasoning effort per LLM call and per sub-task, prices every switch against the warm prompt cache, and logs each decision.

Client scenario: Copperline (fictional payments company). Brief, interim and final docs are in the TRP2 Week 1 challenge pack.

## Status

| Part | State |
| --- | --- |
| Pi pinned in Docker | `@earendil-works/pi-coding-agent@1.8.0` |
| Harbor | not installed yet |
| Plugin | not started |
| Interim (Sim Hours world + scenarios) | world 1.1.0 and 4 scenarios saved as drafts; Admission pending. See `interim/ADMISSION.md`. Due Wed 20:00 UTC |

## Layout

| Path | What it holds |
| --- | --- |
| `docker/` | Pinned Pi image. Pi runs only inside this container. |
| `plugin/` | The routing plugin (policy, engines, switch-cost estimator, `/route`). |
| `observations/` | What we saw Pi and the providers do, with raw logs. Cited by the interim. |
| `interim/` | Sim Hours world, scenarios, Admission results, sources. |
| `PREDICTIONS.md` | One probability per scenario. Frozen at the interim deadline. |
| `traces/`, `runs/` | Decision records and Harbor outputs (final). |

## Run Pi in the container

Pi has no permission prompts and plugins get full machine access, so it never runs on the host.

```powershell
docker build -t routed-harness/pi:1.8.0 docker
```

```powershell
copy .env.example .env   # then fill in only the provider keys you use
```

```powershell
docker run --rm -it --env-file .env -v "${PWD}/workspace:/work" routed-harness/pi:1.8.0
```

`.env` is git-ignored. Only model-provider keys go in it.

## Credits

None yet. Any forked code will be listed here with our own parts marked.
