// The policy. Reads one JSON file a non-engineer can follow (see POLICY.md) and turns an engine's
// advice into a decision. Floors are applied after the engine's answer, and (0.5.1) every result passes
// a last floor check, so once a floor applies no advice, retry or fallback takes a call below it.

import { readFileSync } from "node:fs";
import { estimateNextCall, paysBackInCalls, type CacheState } from "./cost.ts"; import { validatePolicy } from "./validate.ts";
import type { Advice, CostEstimate, ModelKey, Policy, Signals } from "./types.ts";

export function loadPolicy(path: string): Policy {
	const p = JSON.parse(readFileSync(path, "utf8")) as Policy;
	const problems = validatePolicy(p); // 0.5.1: every key the router reads, not only the model keys (validate.ts)
	if (problems.length) throw new Error(`policy ${p?.version} in ${path} is not valid: ${problems.join("; ")}`);

	return p;
}

export interface RouterState {
	current: ModelKey | null;
	lastSwitchCall: number; // call index of the last switch
	switches: number;
	stepUpAt: number | null; // call index when we last stepped up
	spentUsd: number; // reference cost so far this task
	unhealthyUntil: Record<ModelKey, number>;
	consecutiveFailures: number; floor?: { tier: number; name: string | null }; // 0.5.1: the highest floor seen this task
}

export function newState(): RouterState {
	return { current: null, lastSwitchCall: -99, switches: 0, stepUpAt: null, spentUsd: 0, unhealthyUntil: {}, consecutiveFailures: 0 };
}

export interface PolicyResult {
	to: ModelKey;
	effort: "low" | "medium" | "high";
	rule: string;
	stay: CostEstimate | null;
	switch: CostEstimate | null;
	paysBackInCalls: number | null;
	backoffMs: number;
}

const tierOf = (p: Policy, k: ModelKey) => p.models[k].tier;

export function floorTier(p: Policy, s: Signals): { tier: number; name: string | null } {
	let best = { tier: 0, name: null as string | null };
	for (const f of p.floors) {
		const re = new RegExp(f.pathPattern);
		const hit = s.touchedPaths.some((x) => re.test(x)) || re.test(s.userText) || s.userText.split(/[\s`'"(),;:<>\[\]{}]+/).some((w) => w.includes("/") && re.test(w)); // 0.5.1: a path inside a sentence counts
		if (hit && f.minTier > best.tier) best = { tier: f.minTier, name: f.name };
	}
	return best;
}

/** Healthy model for a tier, following fallbacks past models that are cooling down. */
function modelForTier(p: Policy, st: RouterState, tier: number, now: number, minTier = 0): ModelKey {
	const start = Object.keys(p.models).find((k) => p.models[k].tier === tier && !k.includes("-backup")) ?? p.startModel;
	let k: ModelKey = start;
	for (let i = 0; i <= Object.keys(p.models).length; i++) { // 0.5.1: the whole chain (0.5.0 stopped after 4 hops)
		// Never fall back below a floor: failing the call is better than breaking the floor.
		if ((st.unhealthyUntil[k] ?? 0) <= now && p.models[k].tier >= minTier) return k;
		k = p.models[k].fallback ?? k;
	}
	return p.models[start].tier >= minTier ? start : (Object.keys(p.models).find((m) => p.models[m].tier >= minTier && !m.includes("-backup")) ?? Object.keys(p.models).find((m) => p.models[m].tier >= minTier) ?? start); // 0.5.1: all cooling down: stay at the floor and let the call fail
}

function statusOf(errorMessage: string | undefined): number | null {
	const m = errorMessage?.match(/\b(413|429|500|502|503|504)\b/);
	return m ? Number(m[1]) : null;
}

export function decide(
	p: Policy,
	st: RouterState,
	cache: CacheState,
	s: Signals,
	advice: Advice | null,
	reason: string,
	failedError: string | undefined,
	now: number,
): PolicyResult {
	const out = (to: ModelKey, rule: string, effort: "low" | "medium" | "high" = advice?.effort ?? "medium", backoffMs = 0): PolicyResult => {
		if (p.models[to].tier < floor.tier) { to = modelForTier(p, st, floor.tier, now, floor.tier); rule += `;floor-check:${floor.name}`; backoffMs = 0; } const from = st.current; // 0.5.1: every result passes the floor
		const stay = from ? estimateNextCall(p, cache, from, s.prefixTokens, now) : null;
		const sw = from && to !== from ? estimateNextCall(p, cache, to, s.prefixTokens, now) : null;
		const payback = stay && sw ? paysBackInCalls(p, stay, sw, s.prefixTokens) : null;
		return { to, effort, rule, stay, switch: sw, paysBackInCalls: payback, backoffMs };
	};

	const seen = floorTier(p, s); const floor = seen.tier >= (st.floor?.tier ?? 0) ? (st.floor = seen) : st.floor!; // 0.5.1: a floor, once it applies, holds for the rest of the task
	const current = st.current ?? p.startModel;

	// 1. Requests outside the agent loop (compaction summaries) go to the cheapest model the floor allows.
	if (reason === "direct") {
		if (floor.tier > tierOf(p, p.startModel)) return out(modelForTier(p, st, floor.tier, now, floor.tier), `direct-request;floor:${floor.name}`, "low");
		return out(p.startModel, "direct-request-to-cheap", "low");
	}

	// 2. Errors. Retries stay on the failed model after a backoff, then move to its fallback,
	//    never below a floor.
	if (reason === "retry") {
		const code = statusOf(failedError);
		st.consecutiveFailures++;
		if (code === 413) {
			let fb = p.models[current].fallback ?? p.pinnedModel;
			if (tierOf(p, fb) < floor.tier) fb = modelForTier(p, st, floor.tier, now, floor.tier);
			return out(fb, "error-413-switch-provider");
		}
		if (code === 429 || code === 503 || code === 502 || code === 504) {
			const rule = (p.errors[String(code === 429 ? 429 : 503)] as { backoffSec: number[] }) ?? { backoffSec: [5, 15] };
			if (st.consecutiveFailures <= rule.backoffSec.length) {
				return out(current, `error-${code}-backoff`, advice?.effort ?? "medium", rule.backoffSec[st.consecutiveFailures - 1] * 1000);
			}
			st.unhealthyUntil[current] = Math.max(st.unhealthyUntil[current] ?? 0, now + 5 * 60_000); // 0.5.1: never shortens a longer (quota) cooldown
			let fb = p.models[current].fallback ?? p.startModel;
			if (tierOf(p, fb) < floor.tier) fb = modelForTier(p, st, floor.tier, now, floor.tier);
			return out(fb, `error-${code}-fallback`);
		}
		return out(current, "retry-same-model");
	}
	st.consecutiveFailures = 0;

	// 3. First call of the task.
	if (st.current === null) {
		const want = Math.max(advice && advice.confidence >= p.stepUp.minEngineConfidence ? advice.tier : 1, floor.tier);
		const rule = floor.tier > 1 && floor.tier >= want ? `floor:${floor.name}` : want > 1 ? "start-strong:engine" : "start-cheap";
		return out(modelForTier(p, st, want, now, floor.tier), rule);
	}

	const curTier = tierOf(p, current);
	const sinceSwitch = s.callIndex - st.lastSwitchCall;

	// 4. The current model is cooling down after a provider error: move along its fallback chain.
	if ((st.unhealthyUntil[current] ?? 0) > now) {
		const fb = modelForTier(p, st, curTier, now, floor.tier);
		if (fb !== current) return out(fb, `unavailable:${current}->fallback`);
	}

	// 5. Floors raise the tier at once, whatever the guards say.
	if (floor.tier > curTier) return out(modelForTier(p, st, floor.tier, now, floor.tier), `floor:${floor.name}`);

	// 6. Cost ceiling. The plugin stops the task when a call takes spend past the ceiling
	//    (index.ts, message_end). If a call still gets here (e.g. a retry in flight), it goes to
	//    the cheapest tier the floor allows.
	if (st.spentUsd >= p.costCeilingPerTaskUsd) {
		const t = Math.max(1, floor.tier);
		return out(modelForTier(p, st, t, now, floor.tier), "cost-ceiling");
	}

	// 7. No-switch guards.
	const guarded = sinceSwitch < p.noSwitch.minCallsBetweenSwitches || st.switches >= p.noSwitch.maxSwitchesPerTask;

	// 8. Step up on signals from the run, or on confident engine advice.
	const u = p.stepUp;
	const hit =
		s.failedCommands >= u.failedCommandsInWindow ? `step-up:failed-commands(${s.failedCommands})` :
		s.failingTestRuns >= u.failingTestRuns ? `step-up:failing-tests(${s.failingTestRuns})` :
		s.maxSameFileEdits >= u.sameFileEdits ? `step-up:same-file-edits(${s.maxSameFileEdits})` :
		s.turnsWithoutProgress >= u.turnsWithoutProgress ? `step-up:no-progress(${s.turnsWithoutProgress})` :
		advice && advice.tier > curTier && advice.confidence >= u.minEngineConfidence ? `step-up:engine(${advice.confidence.toFixed(2)})` : null;
	if (curTier < 2 && hit && !guarded) {
		const up = modelForTier(p, st, 2, now);
		if (tierOf(p, up) >= 2) return out(up, hit, "high");
		return out(current, `${hit};blocked:tier-2-unavailable`);
	}

	// 9. Step down when the hard part is over and the switch pays back soon enough.
	if (curTier >= 2 && !guarded) {
		const d = p.stepDown;
		// Quiet = calls on strong with no step-up signal still active; otherwise stepping down
		// re-triggers the step-up a few calls later (seen in a dev run: 6 switches by call 37).
		const quiet = !hit && st.stepUpAt !== null && s.callIndex - st.stepUpAt >= d.quietCallsOnStrong;
		const why = d.afterTestsPass && s.testsPassedSinceStepUp ? "step-down:tests-pass" : quiet ? "step-down:quiet" : null;
		const engineWantsStrong = advice && advice.tier >= 2 && advice.confidence >= u.minEngineConfidence;
		if (why && !engineWantsStrong && floor.tier < 2) {
			const cand = out(modelForTier(p, st, 1, now), why, "medium");
			const pays = cand.paysBackInCalls !== null && cand.paysBackInCalls <= d.onlyWhenSwitchPaysWithinCalls;
			const warmBig = cand.stay?.cacheWarm && s.prefixTokens > p.noSwitch.warmPrefixTokensAbove;
			if (pays && !warmBig) return cand;
			const stayRes = out(current, `no-switch:${why}-does-not-pay(${cand.paysBackInCalls ?? "never"})`);
			return { ...stayRes, switch: cand.switch, paysBackInCalls: cand.paysBackInCalls };
		}
	}

	return out(current, guarded ? "no-switch:guard" : "stay");
}
