# Plays

The facilitators confirmed that playing the incidents is not required for the interim. Unsubmitted project scenarios are also closed to agents on Sim Hours, so no LLM agent could play them before submission.

What each scenario does have is Sim Hours' own baseline check, run during admission: two built-in agents with trivial strategies, `baseline-abstain` (names no cause) and `baseline-blame-latest-write` (blames the most recent change). Admission requires both to fail.

| Scenario | Version | baseline-abstain | baseline-blame-latest-write | Latest change a naive player would blame |
| --- | --- | --- | --- | --- |
| `s1-floor-silent` | 1.1.1 | failed | failed | Policy v8 rename at 13:00 (the trigger; the fault is the sync job's old schema) |
| `s2-prefix-churn` | 1.1.3 | failed | failed | Priya's 13:00 key rotation (the trigger; the fault is the dispatcher keeping the old key) |
| `s3-usage-fields` | 1.1.1 | failed | failed | Usage API v2 rename (the trigger; the fault is the ingest job's old schema) |
| `s4-rate-limit` | 1.1.5 | failed | failed | Provider B's cut to 150 rpm (the trigger; the fault is per-process limiting) |

In every scenario the latest change is the trigger, not the root cause, so blaming it fails.

Agent registered for later plays: `copperline-baseline-mm` (MCP client).
