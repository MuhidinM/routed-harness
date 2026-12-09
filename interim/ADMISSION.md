# Admission results

World: `software/copperline-routed-harness` 1.2.1 (18 components). Exports in [`world/`](world/).

Admission runs the six project checks on Sim Hours, including Oracle 5x (the answer key must solve the incident, and diagnostic evidence must differ from the fault-free world) and the do-nothing baseline (the symptom must not clear by itself).

| Scenario | Fault (summarised) | Version | Admission | Date passed |
| --- | --- | --- | --- | --- |
| `s1-floor-silent` | Policy v8 renames the floor key; the policy sync job still decodes with schema v7 and pushes floor 0, so review and plan run on tier 1 | 1.1.3 | **admitted** | 2026-12-09 |
| `s3-usage-fields` | Provider usage API v2 renames the cached-token field; the usage ingest job still decodes v1 and prices cached input at full rate | 1.1.3 | **admitted** | 2026-12-09 |
| `s4-rate-limit` | Provider B cuts the key to 150 rpm; the call dispatcher's four processes each enforce the limit on their own | 1.1.6 | **admitted** | 2026-12-09 |
| `s2-prefix-churn` | Provider B key rotated at 13:00; the call dispatcher loaded the key at start and keeps sending the old one, so rejected economy calls fall back to the pricier provider A | 1.1.5 | **admitted** | 2026-12-09 |

## Failed checks and fixes

| Scenario | Version | Failed check | Cause | Fix |
| --- | --- | --- | --- | --- |
| s1 | 1.0.x | `no_symptom_checks` | Fault sat on the composed routing plugin; no grader fix check can observe it | Moved the fault to a built-in worker (policy sync) with a `reader_schema_current` fix check; the plugin shows the effect through evidence |
| s1 | 1.1.0 | `symptom_not_observed`, `symptom_resolves_itself` | Fault injected before the schema-change beat, so it pinned the reader to the new version | Inject one minute after the 13:00 rename (1.1.1). Admitted |
| s3 | 1.1.0 | not run | Same injection-order bug as s1, found before checking | Same fix (1.1.1). Admitted |
| s4 | 1.1.0 | `clean_world_shows_symptom`, `oracle_grade_unexpected` | Demand (40 calls/min) was above the 20 rpm tier, so even a shared limiter broke the limit | Tier set to 60 rpm, above demand (1.1.1) |
| s4 | 1.1.1 | `oracle_grade_unexpected` | The fix check compares the callers' configured rate with the limit; one shared limiter at the dispatcher's 100/min still exceeded 60, so the oracle's fix never passed | Tier set to 150 rpm: one shared limiter (100) fits, four separate ones (400) do not (1.1.2) |
| s4 | 1.1.2 | `oracle_grade_unexpected` | The shared limiter alone still did not satisfy `callers_within_rate_limit`; the check appears to count every running process | Added a second fix step: the oracle also runs the dispatcher as one process (`worker.scale` to 1), so one caller at 100/min sits under 150 (1.1.3) |
| s4 | 1.1.3 | `symptom_not_in_evidence` | Call volume (40/min) stayed under the limit, so faulty and fault-free runs looked the same | Added a 13:00 backlog of 30,000 review calls (1.1.4) |
| s4 | 1.1.4 | `symptom_not_in_evidence` | The dispatcher had no limiter configured, so "per process" had nothing to change | Added a 13:00 limiter beat: 150/min on each of 4 processes. Faulty: up to 600/min against a 150 key. Shared: 150/min (1.1.5). Admitted |
| s2 | 1.0.0 | `no_symptom_checks` | Fault (prompt-prefix churn) sat on the composed Pi sessions component; no grader fix check can observe it | Changed the mechanism to a stale credential on the built-in call dispatcher after a 13:00 key rotation, with a `deliveries_complete` fix check on provider B (1.1.0) |
| s2 | 1.1.0 | `oracle_call_refused` | One 50-minute wait in the oracle trajectory was refused | Split into 20-minute waits (1.1.1) |
| s2 | 1.1.1 | `symptom_not_observed` | The fix check allowed calls up to 60 minutes old; at the 14:00 page the oldest stuck call was younger, so the check already passed | Window cut to 15 minutes; oracle waits 60 minutes after the restart (1.1.2) |
| s2 | 1.1.2 | `symptom_not_observed` | Fault injected at 13:01, after the 13:00 rotation, so the dispatcher had already picked up the new key | Inject at 12:59, before the rotation (1.1.3). Admitted |

This table is updated as each check finishes.

## What is not in this repo

`sealed.yaml` (fault and answer key) and `rubric.yaml` (which holds the oracle trajectory) stay out of this public repo, so a solver cannot read the answers. Their hashes are on Sim Hours.

## Re-admission after the first grade (2026-12-09)

The first submission scored realism 20: the grader found no evidence from kb or web inside the scenarios. Each scenario got a new wiki evidence item, `ev-wiki-sources`, quoting the vendor docs behind its mechanism with links (Anthropic and OpenAI docs, the Avro 1.11.1 spec, the Pi changelog). s4's tier email no longer says how the limit is counted, so it no longer gives away the cause. s2's milestone evidence was fixed to point at items that hold the clues.

| Scenario | Version | Result |
|---|---|---|
| s1 | 1.1.2 | admitted |
| s2 | 1.1.4 | admitted |
| s3 | 1.1.2 | admitted |
| s4 | 1.1.6 | admitted |
| s1 | 1.1.3 | admitted: milestones numbered as ordered steps; the v8 change note no longer names the renamed key |
| s2 | 1.1.5 | admitted: milestones numbered as ordered steps |
| s3 | 1.1.3 | admitted: milestones numbered as ordered steps; the provider notice no longer names the new field |

Play signals were not added. They come only from a player agent the assignment names, and this assignment names none (`player.agent: null`); `attempt_start` on our scenarios returns `no such scenario`.
