# Predictions

Probability (0 to 1) that each interim scenario's failure happens in our own runs this week, with reasons.
Frozen at the interim deadline (Wed 20:00 UTC); scored against FAILURES.md with a Brier score at the final.

"Happens" means the same mechanism shows up in our own Pi + plugin runs (Harbor or observation runs), not the Copperline story details.

| Scenario | Probability | Reasons (plugin features and observed behaviour) |
| --- | --- | --- |
| s4 rate-limit | 0.60 | Our observation and Harbor runs use low-tier or free keys with small per-minute limits. Parallel tasks plus sub-task fan-out will exceed them. The plugin's fallback keeps review and plan on their floor, so those calls wait rather than fall back. Lowered from higher because we can throttle concurrency in Harbor. |
| s2 prefix-churn | 0.35 | Every model switch the plugin makes starts a cold cache on the new model, and Pi compacts before sending to a smaller-window model [PI-VM]. The switch-cost estimator is meant to block switches where staying is cheaper, which keeps this below even. Not higher because Pi's idle cache warming [PI-CL] keeps caches warm between runs. |
| s3 usage-fields | 0.25 | Our pool mixes two providers that report cached tokens differently [CACHE-A] [CACHE-B]. The plugin reads usage from Pi's `message_end`, which already normalises fields, so a miscount needs a Pi or provider bug; one such bug was fixed in this Pi line [PI-CL]. We compare logged usage with provider dashboards, so we would see it if it happens. |
| s1 floor-silent | 0.10 | The plugin will validate the policy file at load and fail loudly on a missing floor key, so a silent rename should not get through. Residual risk is a key present but empty, or a policy edit between validation and use. |

Aliases are defined in [`interim/SOURCES.md`](interim/SOURCES.md).
