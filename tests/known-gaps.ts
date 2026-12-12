// Known gaps in the frozen 0.5.0 policy code, shown by calling decide() directly (no model calls).
// Each case prints what the router does and whether that breaks what POLICY.md promises.
// These are disclosed in KNOWN_GAPS.md (items 12, 17, 33). Output on the frozen code: observations/raw/2026-12-12-known-gaps.jsonl.
// Under 0.5.1 cases 1 and 3 hold. Case 2 still trips, because decide() trusts the call number it is given;
// 0.5.1 stops that number restarting after a compaction (index.ts:132; tests/context.ts), so the input no longer arises.
//
//   node --experimental-strip-types --no-warnings tests/known-gaps.ts

import { join } from "node:path";
import { decide, loadPolicy, newState } from "../plugin/src/policy.ts";

const p = loadPolicy(join(import.meta.dirname, "..", "policy", "routing-policy.json"));
const now = Date.now();
const cold = { lastCall: {}, resetAt: 0 };
const base: any = { callIndex: 20, userText: "fix the bug", failedCommands: 0, failingTestRuns: 0, testsPassedSinceStepUp: false, maxSameFileEdits: 0, turnsWithoutProgress: 1, touchedPaths: [], prefixTokens: 20_000 };
const tier = (k: string) => p.models[k].tier;
const rows: object[] = [];

// 1. KNOWN_GAPS 12: floor applies for the first time while the current cheap backup and Ultra are cooling down.
{
	const st = newState();
	st.current = "cheap-backup";
	st.lastSwitchCall = 10;
	st.unhealthyUntil = { "cheap-backup": now + 60_000, strong: now + 60_000 };
	const r = decide(p, st, cold, { ...base, touchedPaths: ["src/payments/fees.py"] }, null, "user", undefined, now);
	rows.push({ case: "floor while cheap-backup and strong cool down; Gemini healthy", to: r.to, tier: tier(r.to), rule: r.rule, breaksPolicy: tier(r.to) < 2 });
}

// Same, but only the current model cooling down: the walk reaches Ultra and the floor holds.
{
	const st = newState();
	st.current = "cheap-backup";
	st.lastSwitchCall = 10;
	st.unhealthyUntil = { "cheap-backup": now + 60_000 };
	const r = decide(p, st, cold, { ...base, touchedPaths: ["src/payments/fees.py"] }, null, "user", undefined, now);
	rows.push({ case: "floor while only cheap-backup cools down", to: r.to, tier: tier(r.to), rule: r.rule, breaksPolicy: tier(r.to) < 2 });
}

// 2. KNOWN_GAPS 17: after a compaction the call index restarts lower, so the switch guard blocks a step-up.
{
	const st = newState();
	st.current = "cheap";
	st.lastSwitchCall = 300;
	st.switches = 2;
	const r = decide(p, st, cold, { ...base, callIndex: 12, failedCommands: 3 }, null, "user", undefined, now);
	rows.push({ case: "3 failed commands, call index 12 after a compaction, last switch at call 300", to: r.to, rule: r.rule, breaksPolicy: r.rule === "no-switch:guard" });
}

// 3. KNOWN_GAPS 33: a daily-quota cooldown (6 h) is cut to 5 minutes if a retry streak on that model reaches the fallback step.
{
	const st = newState();
	st.current = "strong";
	st.unhealthyUntil = { strong: now + 6 * 3600_000 };
	let r: any;
	for (let i = 0; i < 3; i++) r = decide(p, st, cold, base, null, "retry", "429 quota exceeded per day", now);
	const left = Math.round((st.unhealthyUntil.strong - now) / 60_000);
	rows.push({ case: "6 h quota cooldown, then 3 retries on the same model", to: r.to, rule: r.rule, cooldownLeftMin: left, breaksPolicy: left < 360 });
}

for (const r of rows) console.log(JSON.stringify(r));
