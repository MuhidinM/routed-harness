# Observations

What Pi and the providers actually did in our own runs. Each entry: date, setup, command, raw log file, what we saw.
These are the "behaviour you observed yourself" the interim Realism row asks for.

## Open questions to test

1. Does `pi.setModel` during a run take effect at the next LLM call?
2. Does changing reasoning effort keep the provider's prompt cache?
3. Does Pi send cache markers for each provider in the pool (cache read/write tokens > 0 on call 2+)?
4. How does each provider report usage: are cached tokens inside or outside the input count?
5. What does Pi's compaction do to the next call's cache read?
