# Predictions

Probability (0 to 1) that each interim scenario's failure happens in our own runs this week, with reasons.
Frozen at the interim deadline (Wed 20:00 UTC); scored against FAILURES.md with a Brier score at the final.

"Happens" means the same mechanism shows up in our own Pi + plugin runs (Harbor or observation runs), not the Copperline story details.

| Scenario | Probability | Reasons (plugin features and observed behaviour) |
| --- | --- | --- |
| s4 rate-limit | 0.55 | Harbor runs tasks in parallel processes on one key, and each Pi process holds its own view of the rate limit; the plugin has no shared limiter yet, which is exactly the per-process mechanism. Our observation keys are low-tier, so the limit is close. The plugin's fallback keeps review and plan on their floor, so those calls wait rather than fall back. Not higher because we can cap Harbor concurrency to one process per key. |
| s2 stale-key | 0.20 | The mechanism is a long-running process that loads a provider key at start and keeps it after the key is rotated, so the provider rejects its calls and the plugin's fallback sends them one tier up to a pricier model. Pi reads keys when a session starts and our Harbor runs are short, so a rotation mid-run is unlikely this week. Not lower because the plugin's fallback would hide the auth errors as a cost rise rather than a failure, and we rotate observation keys when they leak into logs. |
| s3 usage-fields | 0.25 | Our pool mixes two providers that report cached tokens differently [CACHE-A] [CACHE-B]. The plugin reads usage from Pi's `message_end`, which already normalises fields, so a miscount needs a Pi or provider bug; one such bug was fixed in this Pi line [PI-CL]. We compare logged usage with provider dashboards, so we would see it if it happens. |
| s1 floor-silent | 0.10 | The mechanism is a reader on an older policy schema filling a renamed key with its default. Our plugin reads the policy file directly at load (no separate sync job) and validates it, failing loudly on a missing floor key, so a silent rename should not get through. Residual risk is a key present but empty, or a policy edit between validation and use. |

Aliases are defined in [`interim/SOURCES.md`](interim/SOURCES.md).
