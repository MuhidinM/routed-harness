// Policy 0.5.1 (after the freeze): check every key the router reads before it uses the policy file.
// A missing, renamed or mistyped key stops the plugin with a message that names the key, instead of
// being skipped in silence (KNOWN_GAPS 35: a renamed `minTier` used to switch a floor off).

const TOP = ["version", "models", "pinnedModel", "startModel", "costCeilingPerTaskUsd", "latencyTargetSecPerCall", "floors", "stepUp", "stepDown", "noSwitch", "errors", "subtasks", "engine"];
const NOTES = ["updated", "pricesChecked", "cacheNote", "maxTurnsNote"]; // free text for people; the router does not read them
const MODEL = ["provider", "id", "referenceId", "tier", "pricePerMTok", "cacheLifetimeSec", "fallback", "cacheBlockTokens", "priceSource"];
const PRICES = ["input", "output", "cacheRead", "cacheWrite"];

/** Every problem found in a parsed policy file; an empty list means the router can use it. */
export function validatePolicy(p: any): string[] {
	const bad: string[] = [];
	const isObj = (v: unknown) => v !== null && typeof v === "object" && !Array.isArray(v);
	const obj = (at: string, v: unknown, keys: string[]): boolean => {
		if (!isObj(v)) return bad.push(`${at} must be an object`), false;
		for (const k of Object.keys(v as object)) if (!keys.includes(k)) bad.push(`${at}.${k} is not a key the router knows (misspelt?)`);
		return true;
	};
	const num = (at: string, v: unknown, min = 0, whole = false, max = Infinity) => {
		if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (whole && !Number.isInteger(v)))
			bad.push(`${at} must be a${whole ? " whole" : ""} number from ${min}${max < Infinity ? ` to ${max}` : " up"} (got ${JSON.stringify(v)})`);
	};
	const str = (at: string, v: unknown) => {
		if (typeof v !== "string" || !v) bad.push(`${at} must be a non-empty string (got ${JSON.stringify(v)})`);
	};
	const bool = (at: string, v: unknown) => {
		if (typeof v !== "boolean") bad.push(`${at} must be true or false (got ${JSON.stringify(v)})`);
	};

	const notes = isObj(p) ? [...NOTES, ...Object.keys(p).filter((k) => k.endsWith("Note"))] : NOTES; // any "...Note" key is free text
	if (!obj("policy", p, [...TOP, "maxTurnsPerTask", ...notes])) return bad;
	for (const k of TOP) if (!(k in p)) bad.push(`${k} is missing`);
	for (const k of notes) if (k in p && typeof p[k] !== "string") bad.push(`${k} must be text`);
	str("version", p.version);

	// Models.
	const keys = isObj(p.models) ? Object.keys(p.models) : [];
	if (isObj(p.models) && !keys.length) bad.push("models must list at least one model");
	for (const k of keys) {
		const m = p.models[k];
		const at = `models.${k}`;
		if (!obj(at, m, MODEL)) continue;
		str(`${at}.provider`, m.provider);
		str(`${at}.id`, m.id);
		if ("referenceId" in m) str(`${at}.referenceId`, m.referenceId);
		num(`${at}.tier`, m.tier, 1, true);
		if (obj(`${at}.pricePerMTok`, m.pricePerMTok, PRICES)) for (const f of PRICES) num(`${at}.pricePerMTok.${f}`, m.pricePerMTok[f]);
		num(`${at}.cacheLifetimeSec`, m.cacheLifetimeSec);
		if ("fallback" in m && !keys.includes(m.fallback)) bad.push(`${at}.fallback "${m.fallback}" is not a model key`);
		if ("cacheBlockTokens" in m) num(`${at}.cacheBlockTokens`, m.cacheBlockTokens, 1, true);
	}
	const named: [string, unknown][] = [["pinnedModel", p.pinnedModel], ["startModel", p.startModel], ["subtasks.defaultModel", p.subtasks?.defaultModel]];
	for (const [at, v] of named) if (!keys.includes(v as string)) bad.push(`${at} "${v}" is not a model key`);
	const tiers = keys.map((k) => p.models[k]?.tier).filter((t): t is number => typeof t === "number");
	const top = Math.max(0, ...tiers);
	// /route off and ROUTER_OFF=1 pin this model without a floor check, so it must be at the top tier.
	if (keys.includes(p.pinnedModel) && p.models[p.pinnedModel]?.tier !== top) bad.push(`pinnedModel "${p.pinnedModel}" must be a top-tier model (tier ${top}), so routing off never runs below a floor`);

	// Limits and floors.
	for (const k of ["costCeilingPerTaskUsd", "latencyTargetSecPerCall"]) if (!(typeof p[k] === "number" && Number.isFinite(p[k]) && p[k] > 0)) bad.push(`${k} must be a number above 0 (got ${JSON.stringify(p[k])})`);
	if ("maxTurnsPerTask" in p) num("maxTurnsPerTask", p.maxTurnsPerTask, 1, true); // read by the run harness (Harbor max_turns), not the router
	if (!Array.isArray(p.floors)) {
		if ("floors" in p) bad.push("floors must be a list (an empty list means no floors)");
	} else {
		p.floors.forEach((f: any, i: number) => {
			const at = `floors[${i}]`;
			if (!obj(at, f, ["name", "pathPattern", "minTier"])) return;
			str(`${at}.name`, f.name);
			str(`${at}.pathPattern`, f.pathPattern);
			if (typeof f.pathPattern === "string") {
				try {
					new RegExp(f.pathPattern);
				} catch {
					bad.push(`${at}.pathPattern is not a valid regular expression`);
				}
			}
			num(`${at}.minTier`, f.minTier, 1, true);
			if (typeof f.minTier === "number" && f.minTier > top) bad.push(`${at}.minTier ${f.minTier}: no model in the pool has that tier`);
		});
	}

	// Switching rules.
	if (obj("stepUp", p.stepUp, ["failedCommandsInWindow", "failingTestRuns", "sameFileEdits", "turnsWithoutProgress", "window", "minEngineConfidence"])) {
		for (const k of ["failedCommandsInWindow", "failingTestRuns", "sameFileEdits", "turnsWithoutProgress", "window"]) num(`stepUp.${k}`, p.stepUp[k], 1, true);
		num("stepUp.minEngineConfidence", p.stepUp.minEngineConfidence, 0, false, 1);
	}
	if (obj("stepDown", p.stepDown, ["afterTestsPass", "quietCallsOnStrong", "onlyWhenSwitchPaysWithinCalls"])) {
		bool("stepDown.afterTestsPass", p.stepDown.afterTestsPass);
		num("stepDown.quietCallsOnStrong", p.stepDown.quietCallsOnStrong, 1, true);
		num("stepDown.onlyWhenSwitchPaysWithinCalls", p.stepDown.onlyWhenSwitchPaysWithinCalls, 0, true);
	}
	if (obj("noSwitch", p.noSwitch, ["minCallsBetweenSwitches", "maxSwitchesPerTask", "warmPrefixTokensAbove"])) {
		num("noSwitch.minCallsBetweenSwitches", p.noSwitch.minCallsBetweenSwitches, 0, true);
		num("noSwitch.maxSwitchesPerTask", p.noSwitch.maxSwitchesPerTask, 0, true);
		num("noSwitch.warmPrefixTokensAbove", p.noSwitch.warmPrefixTokensAbove, 0);
	}

	// Provider errors.
	if (obj("errors", p.errors, ["413", "429", "503"])) {
		if (p.errors["413"] !== "switch-provider") bad.push(`errors.413 must be "switch-provider"`);
		for (const c of ["429", "503"]) {
			const e = p.errors[c];
			if (!obj(`errors.${c}`, e, ["backoffSec", "then"])) continue;
			if (!Array.isArray(e.backoffSec) || !e.backoffSec.length) bad.push(`errors.${c}.backoffSec must be a non-empty list of seconds`);
			else e.backoffSec.forEach((s: unknown, i: number) => num(`errors.${c}.backoffSec[${i}]`, s, 0, false, 3600));
			if (e.then !== "fallback") bad.push(`errors.${c}.then must be "fallback"`);
		}
	}

	// Sub-tasks and engine.
	if (obj("subtasks", p.subtasks, ["enabled", "defaultModel", "maxSpecChars"])) {
		bool("subtasks.enabled", p.subtasks.enabled);
		num("subtasks.maxSpecChars", p.subtasks.maxSpecChars, 1, true);
	}
	str("engine", p.engine);
	return bad;
}
