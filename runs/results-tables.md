| Config | Passed | Cost per passed task, paid | Cost per passed task, list $ (cached / uncached / output) | Total list cost, all held-out tasks | Cache hit rate | Median latency per LLM call | Median wall-clock per task (agent) | Switches |
|---|---|---|---|---|---|---|---|---|
| A | 1/5 | $0 | $1.4098 ($0.9856 / $0.3056 / $0.1185) | $1.4098 | 94.2% | 4.2 s | 577 s | 0 |
| B | 1/5 | $0 | $0.2467 ($0.1845 / $0.0359 / $0.0263) | $0.2467 | 96.3% | 2.9 s | 437 s | 0 |
| Best | 1/5 | $0 | $0.7074 ($0.4177 / $0.2213 / $0.0684) | $0.7074 | 89.4% | 3.5 s | 428 s | 18 |

| Task | A: reward, LLM calls, list $, agent time | B: reward, LLM calls, list $, agent time | Best: reward, LLM calls, list $, agent time |
|---|---|---|---|
| `nesquena__hermes-webui-330_interface` | 0, 54, $0.1910, 483 s | 0, 60, $0.0377, 276 s | 0, 52, $0.1919, 535 s |
| `pyinfra-dev__pyinfra-1679_interface` | 0, 91, $0.2700, 577 s | 0, 101, $0.0406, 429 s | 0, 45, $0.0768, 428 s |
| `copier-org__copier-2646` | 0, 101, $0.4902, 1607 s | 0, 101, $0.0713, 590 s | 0, 87, $0.1802, 553 s |
| `olofk__fusesoc-776_interface` | 1, 64, $0.2223, 472 s | 1, 44, $0.0156, 437 s | 1, 44, $0.0691, 225 s |
| `sigma67__ytmusicapi-909_interface` | 0, 100, $0.2362, 764 s | 0, 101, $0.0815, 1335 s | 0, 47, $0.1895, 395 s |

| Config | LLM calls | Calls that errored | Model mix (calls) | Latency p90 | Calls over the 60 s target | Tasks stopped by the 100-turn cap | Harbor retries | Harbor's token totals match `pi.txt` |
|---|---|---|---|---|---|---|---|---|
| A | 410 | 87 | nemotron-3-ultra-550b-a55b: 410 | 11.1 s | 3 of 323 | 2 (copier, ytmusicapi) | 0 | 5/5 trials |
| B | 407 | 2 | nemotron-3.5-lightning-30b-a3b: 407 | 8.5 s | 2 of 405 | 3 (pyinfra, copier, ytmusicapi) | 0 | 5/5 trials |
| Best | 275 | 0 | nemotron-3-ultra-550b-a55b: 216, nemotron-3.5-lightning-30b-a3b: 59 | 11.0 s | 2 of 275 | 0 | 0 | 5/5 trials |

Estimates against reported usage (Best, call-level decisions with a pre-call estimate: every call but each task's first):

| Calls checked | Prompt tokens, estimate / reported (median, p10–p90) | Within ±10% | Cached tokens exact | Cached within 5% of prompt | Estimated prompt cost | Reported prompt cost at list price |
|---|---|---|---|---|---|---|
| 270 | 0.999 (0.994–1.006) | 96% | 75% | 85% | $0.6391 | $0.6384 |

| Model that answered | Calls | Cached tokens exact | Cached tokens, estimate / reported | Prompt cost, estimate / reported |
|---|---|---|---|---|
| nemotron-3-ultra-550b-a55b | 216 | 94% | 6,733,824 / 6,760,128 | $0.6170 / $0.6144 |
| nemotron-3.5-lightning-30b-a3b | 54 | 2% | 1,266,753 / 1,208,064 | $0.0221 / $0.0239 |

Effort changes on the same model between consecutive calls (Best): 26; cache reads kept or grew on 25.

| Task | Call | Model | Effort | Cache read before → after | Prompt tokens after |
|---|---|---|---|---|---|
| `copier-org__copier-2646` | 7 | nemotron-3-ultra-550b-a55b | high → medium | 0 → 0 | 8968 |
| `copier-org__copier-2646` | 34 | nemotron-3-ultra-550b-a55b | medium → high | 21920 → 21920 | 22798 |
| `copier-org__copier-2646` | 44 | nemotron-3-ultra-550b-a55b | high → medium | 21920 → 21920 | 25981 |
| `copier-org__copier-2646` | 47 | nemotron-3-ultra-550b-a55b | medium → high | 26304 → 26304 | 26849 |
| `copier-org__copier-2646` | 48 | nemotron-3-ultra-550b-a55b | high → medium | 26304 → 26304 | 27041 |
| `copier-org__copier-2646` | 54 | nemotron-3-ultra-550b-a55b | medium → high | 26304 → 26304 | 28397 |
| `copier-org__copier-2646` | 82 | nemotron-3-ultra-550b-a55b | high → medium | 39456 → 39456 | 43891 |
| `nesquena__hermes-webui-330_interface` | 7 | nemotron-3-ultra-550b-a55b | high → medium | 0 → 35072 | 38626 |
| `nesquena__hermes-webui-330_interface` | 33 | nemotron-3-ultra-550b-a55b | high → medium | 56992 → 56992 | 60100 |
| `olofk__fusesoc-776_interface` | 7 | nemotron-3-ultra-550b-a55b | high → medium | 0 → 8768 | 11034 |
| `olofk__fusesoc-776_interface` | 13 | nemotron-3-ultra-550b-a55b | medium → high | 8768 → 13152 | 13587 |
| `olofk__fusesoc-776_interface` | 14 | nemotron-3-ultra-550b-a55b | high → medium | 13152 → 13152 | 14286 |
| `olofk__fusesoc-776_interface` | 26 | nemotron-3-ultra-550b-a55b | medium → high | 17536 → 17536 | 18535 |
| `olofk__fusesoc-776_interface` | 27 | nemotron-3-ultra-550b-a55b | high → medium | 17536 → 17536 | 18649 |
| `olofk__fusesoc-776_interface` | 28 | nemotron-3-ultra-550b-a55b | medium → high | 17536 → 17536 | 18815 |
| `olofk__fusesoc-776_interface` | 31 | nemotron-3-ultra-550b-a55b | high → medium | 17536 → 17536 | 19733 |
| `olofk__fusesoc-776_interface` | 43 | nemotron-3-ultra-550b-a55b | high → medium | 17536 → 21920 | 24988 |
| `pyinfra-dev__pyinfra-1679_interface` | 7 | nemotron-3-ultra-550b-a55b | high → medium | 0 → 4384 | 7547 |
| `pyinfra-dev__pyinfra-1679_interface` | 27 | nemotron-3-ultra-550b-a55b | high → medium | 21920 → 21920 | 24421 |
| `pyinfra-dev__pyinfra-1679_interface` | 31 | nemotron-3.5-lightning-30b-a3b | medium → high | 21120 → 23232 | 23375 |
| `pyinfra-dev__pyinfra-1679_interface` | 40 | nemotron-3-ultra-550b-a55b | high → medium | 30688 → 30688 | 32802 |
| `sigma67__ytmusicapi-909_interface` | 7 | nemotron-3-ultra-550b-a55b | high → medium | 0 → 8768 | 10032 |
| `sigma67__ytmusicapi-909_interface` | 28 | nemotron-3-ultra-550b-a55b | medium → high | 70144 → 70144 | 71195 |
| `sigma67__ytmusicapi-909_interface` | 34 | nemotron-3-ultra-550b-a55b | high → medium | 74528 → 74528 | 76790 |
| `sigma67__ytmusicapi-909_interface` | 37 | nemotron-3-ultra-550b-a55b | medium → high | 78912 → 78912 | 79796 |
| `sigma67__ytmusicapi-909_interface` | 45 | nemotron-3-ultra-550b-a55b | high → medium | 83296 → 83296 | 87598 |

Every switch in the Best runs (estimates computed before the call; prompt cost at list price):

| Task | Call | Level | From → to | Rule | Stay: cached / uncached tokens, $ | Switch: cached / uncached tokens, $ | Pays back in calls | Reported: cache read / prompt tokens, $ |
|---|---|---|---|---|---|---|---|---|
| `copier-org__copier-2646` | 6 | call | cheap → strong | `step-up:no-progress(6)` | 6507 / 363, $0.00008 | 0 / 6870, $0.00206 | - | 0 / 6767, $0.00203 |
| `copier-org__copier-2646` | 77 | call | strong → cheap | `step-down:tests-pass` | 39456 / 2638, $0.00316 | 0 / 42094, $0.00210 | 0 | 0 / 39153, $0.00196 |
| `copier-org__copier-2646` | 80 | call | cheap → strong | `step-up:same-file-edits(5)` | 39857 / 762, $0.00044 | 39456 / 1163, $0.00272 | - | 39456 / 43019, $0.00344 |
| `copier-org__copier-2646` | 83 | call | strong → cheap | `step-down:tests-pass` | 43840 / 789, $0.00287 | 39857 / 4772, $0.00064 | 0 | 40128 / 41915, $0.00049 |
| `copier-org__copier-2646` | 86 | call | cheap → strong | `step-up:same-file-edits(5)` | 42955 / 464, $0.00045 | 39456 / 3963, $0.00356 | - | 43840 / 46000, $0.00328 |
| `nesquena__hermes-webui-330_interface` | 6 | call | cheap → strong | `step-up:no-progress(6)` | 38926 / 8073, $0.00079 | 0 / 46999, $0.01410 | - | 0 / 38435, $0.01153 |
| `nesquena__hermes-webui-330_interface` | 23 | call | strong → cheap | `step-down:quiet` | 52608 / 4788, $0.00459 | 38926 / 18470, $0.00131 | 0 | 46464 / 63303, $0.00131 |
| `nesquena__hermes-webui-330_interface` | 32 | call | cheap → strong | `step-up:no-progress(6)` | 72667 / 408, $0.00075 | 52608 / 20467, $0.00930 | - | 56992 / 59960, $0.00431 |
| `olofk__fusesoc-776_interface` | 6 | call | cheap → strong | `step-up:no-progress(6)` | 10537 / 635, $0.00014 | 0 / 11172, $0.00335 | - | 0 / 10259, $0.00308 |
| `olofk__fusesoc-776_interface` | 39 | call | strong → cheap | `step-down:tests-pass` | 17536 / 5810, $0.00280 | 10537 / 12809, $0.00075 | 0 | 0 / 23807, $0.00119 |
| `olofk__fusesoc-776_interface` | 42 | call | cheap → strong | `step-up:same-file-edits(5)` | 24741 / 638, $0.00028 | 17536 / 7843, $0.00341 | - | 17536 / 24906, $0.00326 |
| `pyinfra-dev__pyinfra-1679_interface` | 6 | call | cheap → strong | `step-up:no-progress(6)` | 6498 / 143, $0.00007 | 0 / 6641, $0.00199 | - | 0 / 6094, $0.00183 |
| `pyinfra-dev__pyinfra-1679_interface` | 15 | call | strong → cheap | `step-down:quiet` | 13152 / 3763, $0.00192 | 6498 / 10417, $0.00059 | 0 | 0 / 14721, $0.00074 |
| `pyinfra-dev__pyinfra-1679_interface` | 19 | call | cheap → strong | `step-up:failed-commands(2)` | 16481 / 578, $0.00019 | 13152 / 3907, $0.00196 | - | 13152 / 19066, $0.00256 |
| `pyinfra-dev__pyinfra-1679_interface` | 29 | call | strong → cheap | `step-down:tests-pass` | 21920 / 3160, $0.00226 | 16481 / 8599, $0.00059 | 0 | 14784 / 21949, $0.00051 |
| `pyinfra-dev__pyinfra-1679_interface` | 32 | call | cheap → strong | `step-up:failed-commands(3)` | 23375 / 791, $0.00027 | 21920 / 2246, $0.00199 | - | 21920 / 27322, $0.00294 |
| `pyinfra-dev__pyinfra-1679_interface` | 41 | call | strong → cheap | `step-down:tests-pass` | 30688 / 2641, $0.00263 | 23375 / 9954, $0.00073 | 0 | 23232 / 28729, $0.00051 |
| `sigma67__ytmusicapi-909_interface` | 6 | call | cheap → strong | `step-up:no-progress(6)` | 10054 / 188, $0.00011 | 0 / 10242, $0.00307 | - | 0 / 9554, $0.00287 |
