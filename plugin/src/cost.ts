// Switch-cost model. Prices the next call if we stay and if we switch, before any switch happens.
//
// Next-call input cost on model m:
//   warm cache: cachedPrefix * cacheRead(m) + newTokens * input(m)
//   cold cache: prefix * (input(m) + cacheWrite(m))
// A cache is warm when the same model answered within its cache lifetime and no compaction
// happened since. A switch pays back when the cheaper model's per-call saving covers the one-off
// cold-cache cost within `horizon` calls.

import type { CostEstimate, ModelKey, Policy } from "./types.ts";

const M = 1_000_000;

export interface CacheState {
	// Per model: when it last answered, and how many prompt tokens that request carried.
	lastCall: Record<ModelKey, { at: number; promptTokens: number } | undefined>;
	resetAt: number; // last compaction or session start; caches before this are treated as cold
}

export function isWarm(policy: Policy, cache: CacheState, model: ModelKey, now: number): boolean {
	const last = cache.lastCall[model];
	if (!last || last.at < cache.resetAt) return false;
	return now - last.at <= policy.models[model].cacheLifetimeSec * 1000;
}

export function estimateNextCall(
	policy: Policy,
	cache: CacheState,
	model: ModelKey,
	prefixTokens: number,
	now: number,
): CostEstimate {
	const p = policy.models[model].pricePerMTok;
	const warm = isWarm(policy, cache, model, now);
	// Providers cache whole blocks only (measured: Inkling 2 Mini 128 tokens, Nemotron 3 Ultra
	// 4,384 tokens on NVIDIA build), so the cached part rounds down to a block.
	const block = policy.models[model].cacheBlockTokens ?? 1;
	const cached = warm ? Math.floor(Math.min(cache.lastCall[model]!.promptTokens, prefixTokens) / block) * block : 0;
	const uncached = prefixTokens - cached;
	const usd = (cached * p.cacheRead + uncached * (p.input + p.cacheWrite)) / M;
	return { model, cacheWarm: warm, cachedTokens: cached, uncachedTokens: uncached, usd };
}

/** Steady-state input cost per call once a model's cache is warm (new tokens per call ~ delta). */
function steadyCost(policy: Policy, model: ModelKey, prefixTokens: number, delta: number): number {
	const p = policy.models[model].pricePerMTok;
	return (prefixTokens * p.cacheRead + delta * p.input) / M;
}

/**
 * Calls until a switch from `from` to `to` has paid back, or null if it never does.
 * Includes the one-off cost of the first call on `to` against staying on `from`.
 */
export function paysBackInCalls(
	policy: Policy,
	stay: CostEstimate,
	sw: CostEstimate,
	prefixTokens: number,
	delta = 2_000,
): number | null {
	const extraNow = sw.usd - stay.usd;
	if (extraNow <= 0) return 0;
	const perCallSaving = steadyCost(policy, stay.model, prefixTokens, delta) - steadyCost(policy, sw.model, prefixTokens, delta);
	if (perCallSaving <= 0) return null;
	return Math.ceil(extraNow / perCallSaving);
}

/** Reference cost of one call from the usage the provider reported. */
export function usageCost(policy: Policy, model: ModelKey, u: { input: number; cacheRead: number; cacheWrite: number; output: number }): number {
	const p = policy.models[model].pricePerMTok;
	return (u.input * p.input + u.cacheRead * p.cacheRead + u.cacheWrite * (p.input + p.cacheWrite) + u.output * p.output) / M;
}
