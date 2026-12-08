# Admission results

World: `software/copperline-routed-harness` 1.1.0 (draft). Exports in [`world/`](world/).

All four scenarios compile and save as drafts with no lint warnings. Admission (the six project checks, including the Oracle check that diagnostic evidence differs from the fault-free world) has **not run yet**. This table is updated when it does.

| Scenario | Fault (summarised) | Draft version | Draft hash | Admission | Date passed |
| --- | --- | --- | --- | --- | --- |
| `s1-floor-silent` | Policy key renamed; plugin still reads the old key, so review and plan lose their floor | 1.0.1 | `sha256:1b5e8290ac3e12e8c14df34049fbee837bca49084be72d1bc9d78b8ba15385bf` | pending | |
| `s2-prefix-churn` | Pi session template puts time and branch on line 1; prompt cache stops hitting | 1.0.0 | `sha256:db071f6159e83a6031a2e3d300f93d8fd6d1ab20b2d47e954c14e7b99d880fbe` | pending | |
| `s3-usage-fields` | Provider API v2 renames the cached-token field; meter prices cached input at full rate | 1.0.0 | `sha256:f386ca18cabfc9f92271fe22d178066d4e94303988e7efba5a2b1e8dac014ec0` | pending | |
| `s4-rate-limit` | Provider account drops to a 20 rpm tier; floor-bound calls wait and fail | 1.0.0 | `sha256:d6d7f2aa53512540f30c2021de2b596870a7f16711a02464da378f61a3d1b077` | pending | |

## Lint fixes made before saving

| Scenario | Issue | Fix |
| --- | --- | --- |
| s1 | Fact ids not opaque; brief missing `now` and `on_call_for` | Opaque ids (`f-104` style); added both fields |
| s1 | Each persona had one fact (warning) | Second fact per persona; saved as 1.0.1 |
| s3 | Reporter's `saw` did not cover the brief | Made the card's `saw` match the brief |
| s3 | Tag with a space (`kill switch`) | `kill-switch` |
| s4 | Four-digit fact ids read as non-opaque | Three-digit ids |

## What is not in this repo

`sealed.yaml` (fault and answer key) and `rubric.yaml` (which holds the oracle trajectory) stay out of this public repo, so a solver cannot read the answers. Their hashes are on Sim Hours.
