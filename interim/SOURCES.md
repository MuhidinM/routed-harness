# Sources

For each mechanism a scenario rests on: where it is documented, or where we observed it. Aliases are listed in full under References.

"Observed" means we saw it in our own runs. None are observed yet: the observation runs of Pi with a real key are still to come (see [`../observations/README.md`](../observations/README.md)).

| Scenario | Mechanism | Source (alias) | Observed? |
| --- | --- | --- | --- |
| s1 | A consumer decoding with an older schema than the writer fills a renamed field with its default instead of failing, so the floor arrives as 0 | Schema resolution: a reader field missing from the writer's schema takes the reader's default [AVRO]; the sync job pushes floors to the plugin, which applies them after the engine's advice [BRIEF], [DESIGN] | No. Design risk. |
| s1 | Pi routes per request through a virtual model and records the physical model per message | [PI-VM] | No |
| s2 | A rotated or revoked API key is rejected with an authentication error (HTTP 401); a client must present the current key | [ERR-A], [RATE-B] (keys per organization) | No |
| s2 | A process that reads its credentials only at start keeps the old key after a rotation until it restarts | [DESIGN] (dispatcher loads config at process start) | No. Design risk in a long-running dispatcher. |
| s2 | Our fallback sends a rejected call one tier up, so auth failures on the cheap provider show up as higher cost per task, not as errors | [DESIGN], [BRIEF] | No. Design choice. |
| s3 | Providers report cached input under different usage fields (`cache_read_input_tokens` vs `prompt_tokens_details.cached_tokens`), counted outside or inside the input total | [CACHE-A], [CACHE-B] | No |
| s3 | The ingest job decodes usage events with its build-time schema, so a renamed cached-token field reads as the default 0 (same schema-resolution rule as s1) | [AVRO] | No |
| s3 | Pi 1.8 fixed a usage bug that dropped cache read/write tokens for one provider, so field handling does break in practice | [PI-CL] | No |
| s4 | Providers enforce requests-per-minute limits per usage tier and answer HTTP 429 above them | [RATE-A], [RATE-B] | No |
| s4 | The limit is counted per API key across every client; a limiter kept in each process lets N processes send up to N times the limit | [RATE-A], [RATE-B] (limits per organization and key) | No. Design risk in a multi-process dispatcher. |
| s4 | Our fallback never drops review or plan below their floor, so rejected floor-bound calls wait | [DESIGN], [BRIEF] | No. Design choice. |

Prices and limits in the world are rounded list prices in minor units, set for the simulation; they are not quotes.

## References

- **[BRIEF]** 10 Academy, TRP2 Week 1 challenge "The Routed Harness": client brief (Copperline), interim and final documents. Course pack, December 2026.
- **[DESIGN]** This repo: `README.md` and `interim/world/world.json` (routing plugin description and the `kb-routing-policy` doc).
- **[PI-VM]** Earendil Works, `@earendil-works/pi-coding-agent` 1.8.0, `docs/virtual-models.md`. Read from our pinned image, 2026-12-08.
- **[PI-COMPACT]** Same package, `docs/compaction.md`.
- **[PI-CL]** Same package, `CHANGELOG.md` (idle cache warming, message threads, reasoning drops on switch, usage-token fix).
- **[OBS-PI]** This repo, [`observations/pi-1.8.0-docs.md`](../observations/pi-1.8.0-docs.md): our summary of the Pi docs above.
- **[CACHE-A]** Anthropic, "Prompt caching", Claude API documentation. https://docs.anthropic.com/en/docs/build-with-claude/prompt-caching (accessed December 2026).
- **[CACHE-B]** OpenAI, "Prompt caching", API guide. https://platform.openai.com/docs/guides/prompt-caching (accessed December 2026).
- **[AVRO]** Apache Avro specification, "Schema Resolution". https://avro.apache.org/docs/1.11.1/specification/#schema-resolution (accessed December 2026).
- **[ERR-A]** Anthropic, "Errors", Claude API documentation (`authentication_error`, HTTP 401). https://docs.anthropic.com/en/api/errors (accessed December 2026).
- **[RATE-A]** Anthropic, "Rate limits", Claude API documentation. https://docs.anthropic.com/en/api/rate-limits (accessed December 2026).
- **[RATE-B]** OpenAI, "Rate limits", API guide. https://platform.openai.com/docs/guides/rate-limits (accessed December 2026).
