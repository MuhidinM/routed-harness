"""Run one configuration through Harbor on a list of SWE-rebench task ids.

    python scripts/run_config.py A    [--ids HELDOUT.md] [--jobs runs] [-n 1]
    python scripts/run_config.py B
    python scripts/run_config.py Best [--engine rules|llm]

A    = Pi pinned to the strongest model (Nemotron 3 Ultra, NVIDIA build), default effort
B    = Pi pinned to the cheapest model (Nemotron 3.5 Lightning, NVIDIA build)
Best = Pi with the routing plugin (router/auto) and the rules engine

Task ids are read from a markdown or text file: every token that looks like `owner__repo-123`.
Harbor writes one job directory per configuration under --jobs; scripts/results.py reads them.
Run from the repository root with Harbor 0.28.0 installed (`pip install harbor==0.28.0`).
"""

import argparse
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
DATASET = "swe-rebench/swe-rebench-leaderboard"
PI_VERSION = "1.8.0"
MAX_TURNS = 100  # same cap for A, B and Best (policy maxTurnsPerTask)

CONFIGS = {
    "A": ("harbor_agent.routed_pi:PinnedPi", "nvidia/nvidia/nemotron-3-ultra-550b-a55b"),
    "B": ("harbor_agent.routed_pi:PinnedPi", "nvidia/nvidia/nemotron-3.5-lightning-30b-a3b"),
    "Best": ("harbor_agent.routed_pi:RoutedPi", "router/auto"),
}
TASK_ID = re.compile(r"\b[\w.-]+__[\w.-]+-\d+(?:_[a-z]+)?\b")


def read_ids(path: Path) -> list[str]:
    ids: list[str] = []
    for tok in TASK_ID.findall(path.read_text(encoding="utf-8")):
        if tok not in ids:
            ids.append(tok)
    return ids


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("config", choices=CONFIGS)
    ap.add_argument("--ids", default="HELDOUT.md")
    ap.add_argument("--jobs", default="runs")
    ap.add_argument("--job-name", default=None)
    ap.add_argument("-n", "--concurrent", type=int, default=1)
    ap.add_argument("--engine", default="rules")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    ids = read_ids(REPO / a.ids)
    if not ids:
        print(f"no task ids found in {a.ids}", file=sys.stderr)
        return 2
    agent, model = CONFIGS[a.config]
    # The harbor CLI installed next to this Python (a venv's Scripts/ or bin/), else on PATH.
    here = Path(sys.executable).parent
    harbor = next((str(p) for p in (here / "harbor.exe", here / "harbor") if p.exists()), shutil.which("harbor") or "harbor")
    cmd = [
        harbor, "run", "-d", DATASET,
        "-a", agent, "-m", model, "--ak", f"version={PI_VERSION}", "--ak", f"max_turns={MAX_TURNS}",
        "--env-file", ".env", "-o", a.jobs, "--job-name", a.job_name or a.config,
        "-n", str(a.concurrent), "-y", "--skip-credential-checks",
        # Pi is installed from the network in every task container (~100 s). Setup failures
        # happen before the agent's first model call, so they say nothing about a configuration:
        # allow twice Harbor's 360 s and retry such a trial once. Same for A, B and Best.
        "--agent-setup-timeout-multiplier", "2",
        "--max-retries", "1",
        "--retry-include", "AgentSetupTimeoutError",
        "--retry-include", "EnvironmentStartTimeoutError",
    ]
    for i in ids:
        cmd += ["-i", f"swe-rebench/{i}"]
    env = {**os.environ, "PYTHONPATH": str(REPO), "PYTHONUTF8": "1"}
    if a.config == "Best":
        env["ROUTER_ENGINE"] = a.engine
    print(" ".join(cmd))
    if a.dry_run:
        return 0
    return subprocess.call(cmd, cwd=REPO, env=env)


if __name__ == "__main__":
    sys.exit(main())
