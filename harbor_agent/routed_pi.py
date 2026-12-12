"""Harbor agents: Harbor's built-in Pi adapter, with the same Pi setup for every configuration.

    A     harbor run -a harbor_agent.routed_pi:PinnedPi -m nvidia/nvidia/nemotron-3-ultra-550b-a55b ...
    B     harbor run -a harbor_agent.routed_pi:PinnedPi -m nvidia/nvidia/nemotron-3.5-lightning-30b-a3b ...
    Best  harbor run -a harbor_agent.routed_pi:RoutedPi -m router/auto ...

(scripts/run_config.py builds these commands.) Everything Harbor's Pi adapter does (install the
pinned Pi, run `pi --print --mode json`, collect the session and trajectory) is unchanged.
Both classes:
  1. write the same Pi settings (no idle cache warming, 6 retries) and models.json (adds
     Inkling 2 Mini to Pi's built-in NVIDIA provider) for the agent user,
  2. pass provider keys from the host environment.
RoutedPi also uploads plugin/src and policy/, adds `--extension .../index.ts`, passes ROUTER_*
settings, and writes decision records under /logs/agent/router, which Harbor copies back.
"""

import os
import shlex
from pathlib import Path

from harbor.agents.installed.pi import Pi
from harbor.environments.base import BaseEnvironment

REPO = Path(__file__).resolve().parent.parent
REMOTE = "/tmp/routed-harness"
KEYS = ("GEMINI_API_KEY", "NVIDIA_API_KEY", "OPENROUTER_API_KEY")
ROUTER_VARS = ("ROUTER_ENGINE", "ROUTER_OFF", "ROUTER_ENGINE_MODEL", "ROUTER_POLICY")


class PinnedPi(Pi):
    """Configurations A and B: plain Pi on one model, same settings and catalog as Best."""

    PASS_VARS: tuple[str, ...] = KEYS

    def __init__(self, *args, **kwargs):
        extra = dict(kwargs.pop("extra_env", None) or {})
        for name in self.PASS_VARS:
            if name in os.environ and name not in extra:
                extra[name] = os.environ[name]
        super().__init__(*args, extra_env=extra, **kwargs)

    async def configure(self, environment: BaseEnvironment) -> None:
        await super().configure(environment)
        await environment.upload_file(REPO / "docker" / "pi-settings.json", f"{REMOTE}/pi-settings.json")
        await environment.upload_file(REPO / "docker" / "pi-models.json", f"{REMOTE}/pi-models.json")
        await self.exec_as_root(environment, command=f"chmod -R a+rX {REMOTE}")
        await self.exec_as_agent(
            environment,
            command=(
                "mkdir -p ~/.pi/agent"
                f" && cp {REMOTE}/pi-settings.json ~/.pi/agent/settings.json"
                f" && cp {REMOTE}/pi-models.json ~/.pi/agent/models.json"
            ),
        )


class RoutedPi(PinnedPi):
    """Configuration Best: Pi with the routing plugin on the virtual model router/auto."""

    PASS_VARS = (*KEYS, *ROUTER_VARS)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        trace_dir = (self.environment_logs_dir / "router").as_posix()
        self._extra_env.setdefault("ROUTER_TRACE_DIR", trace_dir)
        self._extra_env.setdefault("ROUTER_POLICY", f"{REMOTE}/policy/routing-policy.json")
        self._extra_env.setdefault("ROUTER_HARBOR", "1")

    async def configure(self, environment: BaseEnvironment) -> None:
        await environment.upload_dir(REPO / "plugin", f"{REMOTE}/plugin")
        await environment.upload_dir(REPO / "policy", f"{REMOTE}/policy")
        await super().configure(environment)

    def build_cli_flags(self) -> str:
        flags = super().build_cli_flags()
        ext = f"--extension {shlex.quote(REMOTE + '/plugin/src/index.ts')}"
        return f"{flags} {ext}".strip()
