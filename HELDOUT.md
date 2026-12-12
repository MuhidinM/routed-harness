# Held-out tasks

Posted by the lead tutor in #all-announcement on 2026-12-11 at 14:33 EAT (11:33 UTC). The five ids exactly as posted, numbered and ordered as in the post (which also linked each id to its page on hub.harborframework.com); the freeze note below is ours. Every configuration (A, B, Best) runs these five from the `swe-rebench/swe-rebench-leaderboard` dataset on Harbor 0.28.0.

1. nesquena__hermes-webui-330_interface
2. pyinfra-dev__pyinfra-1679_interface
3. copier-org__copier-2646
4. olofk__fusesoc-776_interface
5. sigma67__ytmusicapi-909_interface

## Freeze

The routing plugin and policy are frozen at policy 0.5.0 (commit 97ea8d5, 2026-12-11 05:54 UTC, before the list was posted at 11:33 UTC). Nothing in `plugin/` or `policy/` changes until A, B and Best have run these tasks. Any fix made afterwards is reported separately in FAILURES.md, labelled "after the freeze", and does not replace a held-out result. On 2026-12-12, after the first grade, `main` moved to 0.5.1 (floor and policy-file fixes), and after the second grade to 0.5.2 (the hidden "continue" note and the main-session floor block removed, so the plugin adds nothing to the main session but the `delegate_subtask` tool); both in POLICY.md "Changes". The frozen version stays tagged `freeze-0.5.0`, and every held-out result comes from it. Replaying the held-out records through 0.5.2 gives the same 275 decisions and 270 estimates (`scripts/replay.ts`).

None of these five tasks was used for tuning; the only tuning task was the LiteLLM task named in `observations/2026-12-11-pool-and-levels.md`.
