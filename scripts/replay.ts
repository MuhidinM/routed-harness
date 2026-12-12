// Replay decision records through a policy: would it decide the same way on the same inputs?
//
//   node --experimental-strip-types --no-warnings scripts/replay.ts traces/<task>.decisions.jsonl [policy.json]
//
// Each call-level record carries what the policy saw: the run signals, the engine's advice, the
// request reason and the time. Replay feeds those to decide() (plugin/src/policy.ts) in order and
// rebuilds the router's state the way index.ts does after each call (current model, switches, cache
// warmth from the reported usage, spend, models cooling down after errors), following what actually
// happened in the run. With the policy that ran, every decision should come out the same; with an
// edited policy the output lists the decisions that would change. After the first changed decision
// the real run would have gone differently, so later differences are indicative only.
// Sub-task records are replayed on their own (fresh state with the parent's floor, cold cache), as index.ts does.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decide, loadPolicy, newState } from "../plugin/src/policy.ts";
import { usageCost, type CacheState } from "../plugin/src/cost.ts";

const [file, policyArg] = process.argv.slice(2);
if (!file) throw new Error("usage: replay.ts <decisions.jsonl> [policy.json]");
const policy = loadPolicy(policyArg ?? join(import.meta.dirname, "..", "policy", "routing-policy.json"));
const recs = readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));

const keyOf = (model: string | undefined) => {
	if (!model) return null;
	const [provider, id] = model.split(/\/(.+)/);
	return Object.keys(policy.models).find((k) => policy.models[k].provider === provider && policy.models[k].id === id) ?? null;
};
const stripFallback = (rule: string) => rule.replace(/; [\w-]+-unavailable->[\w-]+$/, "");
const tier = (k: string) => policy.models[k]?.tier ?? 0;

const st = newState();
const loaded = recs.find((r) => r.type === "plugin_loaded");
const cache: CacheState = { lastCall: {}, resetAt: loaded ? Date.parse(loaded.ts) : 0 };
let prev: any = null;
let n = 0, same = 0, sameEst = 0, estChecked = 0;
const diffs: string[] = [];

for (const r of recs) {
	if (r.type === "compaction") cache.resetAt = Date.parse(r.ts);
	if (!r.rule) continue;
	const now = Date.parse(r.ts);
	if (r.level === "subtask") {
		const res = decide(policy, Object.assign(newState(), { floor: st.floor }), { lastCall: {}, resetAt: now }, r.signals, r.advice, "user", undefined, now);
		const recorded = r.rule.replace(/^subtask:/, "");
		n++;
		if (r.rule === "subtask:caller-marked-hard" || res.rule === recorded) same++;
		else diffs.push(`sub-task @${r.ts}: recorded ${r.to} (${recorded}), replay ${res.to} (${res.rule})`);
		continue;
	}
	const failedError = r.reason === "retry" ? prev?.usage?.error : undefined;
	const res = decide(policy, st, cache, r.signals, r.advice, r.reason, failedError, now);
	const recordedRule = stripFallback(r.rule);
	// The policy's choice before index.ts replaced a model missing from Pi's catalog.
	const recordedTo = r.rule !== recordedRule ? (r.rule.match(/; ([\w-]+)-unavailable->/)?.[1] ?? r.to) : r.to;
	n++;
	if (res.to === recordedTo && res.rule === recordedRule) same++;
	else diffs.push(`call ${r.call} (${r.reason}): recorded ${r.from} -> ${recordedTo} by ${recordedRule}; replay -> ${res.to} by ${res.rule}`);
	const recEst = r.switched ? r.estimates?.switch : r.estimates?.stay;
	const repEst = r.switched ? res.switch : res.stay;
	if (recEst && repEst && res.to === recordedTo) {
		estChecked++;
		if (Math.abs(recEst.usd - repEst.usd) < 1e-9 && recEst.cachedTokens === repEst.cachedTokens) sameEst++;
	}

	// Rebuild state as index.ts does, following what actually happened (r.to, r.usage).
	const from = st.current;
	const to = r.to;
	if (r.reason !== "direct") {
		if (from !== null && from !== to) {
			st.switches++;
			st.lastSwitchCall = r.signals.callIndex;
			if (tier(to) > tier(from)) st.stepUpAt = r.signals.callIndex;
		}
		if (from === null && tier(to) > 1) st.stepUpAt = 0;
		st.current = to;
	}
	const u = r.usage;
	if (u) {
		const k = keyOf(u.model) ?? to;
		const doneAt = now + (u.latencyMs ?? 0);
		if (u.stopReason !== "error") {
			cache.lastCall[k] = { at: doneAt, promptTokens: u.input + u.cacheRead + u.cacheWrite };
			st.spentUsd += usageCost(policy, k, u);
		} else if (/\b(429|503|502|504|413)\b|quota|overloaded|high demand/i.test(u.error ?? "")) {
			st.unhealthyUntil[k] = doneAt + (/quota|per day/i.test(u.error ?? "") ? 6 * 3600_000 : 5 * 60_000);
		}
	}
	prev = r;
}

console.log(JSON.stringify({ file, policy: policy.version, decisions: n, sameDecision: same, changed: n - same, estimatesChecked: estChecked, sameEstimate: sameEst }));
for (const d of diffs.slice(0, 40)) console.log("  " + d);
