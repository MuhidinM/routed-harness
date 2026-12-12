// Floors in policy 0.5.1: every route that could run a call below a floor in 0.5.0 (KNOWN_GAPS 12),
// checked against the code, plus a random search over router states. No model calls.
//
//   sh scripts/test-in-container.sh tests/floors.ts
//   (the catalog-fallback and sub-task-child checks load index.ts, which needs Pi's typebox)
// The same random search on the frozen 0.5.0 code (observations/raw/2026-12-12-floors-fuzz-0.5.0.jsonl):
//   mkdir v050 && git archive freeze-0.5.0 plugin policy | tar -x -C v050 && cp -r tests scripts v050/
//   docker run --rm -e FLOORS_SEARCH_ONLY=1 -v "${PWD}/v050:/repo:ro" --entrypoint sh routed-harness/pi:1.8.0 /repo/scripts/test-in-container.sh tests/floors.ts
//
// Each row prints what was checked, what the router did, and pass true/false.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import routedHarness from "../plugin/src/index.ts";
import { decide, floorTier, loadPolicy, newState } from "../plugin/src/policy.ts";

const p = loadPolicy(join(import.meta.dirname, "..", "policy", "routing-policy.json"));
const now = Date.now();
const cold = { lastCall: {}, resetAt: 0 };
const tier = (k: string) => p.models[k].tier;
const base: any = { callIndex: 20, userText: "fix the bug", failedCommands: 0, failingTestRuns: 0, testsPassedSinceStepUp: false, maxSameFileEdits: 0, turnsWithoutProgress: 1, touchedPaths: [], prefixTokens: 20_000 };
const PAY = ["src/payments/fees.py"];
const rows: Record<string, unknown>[] = [];
const check = (test: string, pass: boolean, seen: Record<string, unknown>) => rows.push({ test, pass, ...seen });
// FLOORS_SEARCH_ONLY=1 runs only the random search, so it can also run on the 0.5.0 code (git archive freeze-0.5.0 plugin policy).
const SEARCH_ONLY = process.env.FLOORS_SEARCH_ONLY === "1";

// Route 1 (the 0.5.0 bug): a floor applies while the current cheap backup and Ultra both cool down.
if (!SEARCH_ONLY) {
	const st = newState();
	st.current = "cheap-backup";
	st.lastSwitchCall = 10;
	st.unhealthyUntil = { "cheap-backup": now + 60_000, strong: now + 60_000 };
	const r = decide(p, st, cold, { ...base, touchedPaths: PAY }, null, "user", undefined, now);
	check("cooldown walk under a floor reaches the healthy strong backup (0.5.0 sent this to Lightning)", tier(r.to) >= 2, { to: r.to, rule: r.rule });
}
// Every tier-2 model cooling down: the call stays at the floor and may fail; it never drops a tier.
if (!SEARCH_ONLY) {
	const st = newState();
	st.current = "cheap";
	st.lastSwitchCall = 10;
	st.unhealthyUntil = { strong: now + 60_000, "strong-backup": now + 60_000 };
	const r = decide(p, st, cold, { ...base, touchedPaths: PAY }, null, "user", undefined, now);
	check("no healthy model at the floor: stays at the floor's tier rather than run below it", tier(r.to) >= 2, { to: r.to, rule: r.rule });
}
// Route 3: a retry that would stay on the current model when the floor first applies.
for (const err of ["429 Too Many Requests", "500 Internal Server Error"]) {
	const st = newState();
	st.current = "cheap";
	st.lastSwitchCall = 10;
	const r = decide(p, st, cold, { ...base, touchedPaths: PAY }, null, "retry", err, now);
	check(`retry after "${err.slice(0, 3)}" on the cheap model under a new floor moves up`, tier(r.to) >= 2, { to: r.to, rule: r.rule });
}
// KNOWN_GAPS 9: a floor no longer lapses when its path leaves the last 50, or after a compaction.
if (!SEARCH_ONLY) {
	const st = newState();
	st.current = "cheap";
	const r1 = decide(p, st, cold, { ...base, callIndex: 5, touchedPaths: PAY }, null, "user", undefined, now);
	const r2 = decide(p, st, cold, { ...base, callIndex: 9, touchedPaths: ["README.md"] }, null, "user", undefined, now);
	check("a floor holds for the rest of the task once it applied", tier(r1.to) >= 2 && tier(r2.to) >= 2, { first: `${r1.to} ${r1.rule}`, later: `${r2.to} ${r2.rule}` });
}
// The quota cooldown (6 h) is no longer cut to 5 minutes by a retry streak (KNOWN_GAPS 33).
if (!SEARCH_ONLY) {
	const st = newState();
	st.current = "strong";
	st.unhealthyUntil = { strong: now + 6 * 3600_000 };
	for (let i = 0; i < 3; i++) decide(p, st, cold, base, null, "retry", "429 quota exceeded per day", now);
	const left = Math.round((st.unhealthyUntil.strong - now) / 60_000);
	check("a 6-hour quota cooldown survives a retry streak", left >= 359, { cooldownLeftMin: left });
}

// Random search: many router states, reasons and errors; no decision may land below the floor.
// Seeded (mulberry32), so the counts repeat run to run.
{
	let seed = 20261212;
	const rand = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
	const keys = Object.keys(p.models);
	const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
	const reasons = ["user", "continuation", "retry", "direct"];
	const errors = [undefined, "429 Too Many Requests", "503 Service Unavailable", "502 Bad Gateway", "413 Request Entity Too Large", "500 oops", "429 quota exceeded per day"];
	const paths = [[], PAY, ["auth/login.py"], ["src/app.py"], ["billing/x.ts", "a.py"]];
	let n = 0;
	const bad: string[] = [];
	for (let i = 0; i < 200_000; i++) {
		const st = newState();
		st.current = rand() < 0.1 ? null : pick(keys);
		st.lastSwitchCall = Math.floor(rand() * 30) - 5;
		st.switches = Math.floor(rand() * 8);
		st.stepUpAt = rand() < 0.5 ? null : Math.floor(rand() * 20);
		st.spentUsd = rand() < 0.1 ? 1 : 0;
		st.consecutiveFailures = Math.floor(rand() * 3);
		for (const k of keys) if (rand() < 0.4) st.unhealthyUntil[k] = now + 60_000;
		const s = { ...base, callIndex: Math.floor(rand() * 40), touchedPaths: pick(paths), userText: rand() < 0.1 ? "update payments/refund.py" : "fix it",
			failedCommands: Math.floor(rand() * 4), failingTestRuns: Math.floor(rand() * 3), maxSameFileEdits: Math.floor(rand() * 6),
			turnsWithoutProgress: Math.floor(rand() * 12), testsPassedSinceStepUp: rand() < 0.3, prefixTokens: Math.floor(rand() * 120_000) };
		const advice = rand() < 0.3 ? null : { tier: pick([1, 2]), effort: "medium" as const, confidence: rand(), why: "random" };
		const f = floorTier(p, s).tier;
		const r = decide(p, st, cold, s, advice, pick(reasons), pick(errors), now);
		if (f > 0) n++;
		if (tier(r.to) < f) bad.push(`${st.current} ${r.rule} -> ${r.to}`);
	}
	check("200,000 random states: no decision below the floor", bad.length === 0, { statesUnderAFloor: n, belowFloor: bad.length, examples: bad.slice(0, 3) });
}

// Route 2: a model missing from Pi's catalog is replaced along its fallback chain after decide().
if (!SEARCH_ONLY) {
	const dir = mkdtempSync(join(tmpdir(), "floors-"));
	process.env.ROUTER_TRACE_DIR = dir;
	process.env.ROUTER_TASK_ID = "catalog";
	process.env.ROUTER_ENGINE = "rules";
	let vm: any = null;
	routedHarness({ on: () => {}, registerVirtualModel: (d: any) => (vm = d), registerTool: () => {}, registerCommand: () => {}, setModel: async () => true, appendUsage: () => {} } as any);
	// Ultra and Gemini 3.8 Flash have no credentials; the cheap models do.
	const missing = new Set(["nvidia/nemotron-3-ultra-550b-a55b", "gemini-3.8-flash"]);
	const ctx: any = { cwd: dir, hasUI: false, ui: { notify: () => {} }, abort: () => {}, sessionManager: { getSessionId: () => "c" },
		modelRegistry: { find: (provider: string, id: string) => (missing.has(id) ? undefined : { provider, id }) } };
	const msgs = [{ role: "user", content: "Fix the fee rounding." }, { role: "assistant", content: [{ type: "toolCall", id: "t1", name: "read", arguments: { path: "src/payments/fees.py" } }], usage: { input: 3000, output: 50, cacheRead: 0, cacheWrite: 0 } }, { role: "toolResult", toolCallId: "t1", toolName: "read", content: [{ type: "text", text: "def fee(): ..." }], isError: false }];
	let error = "";
	try {
		await vm.route({ messages: msgs, reason: "user", signal: new AbortController().signal }, ctx);
	} catch (e) {
		error = (e as Error).message;
	}
	check("catalog fallback under a floor refuses the cheap models instead of using them", /at or above the floor/.test(error), { error: error.slice(0, 120) });
}

// Routing off: a pinned model missing from Pi's catalog is replaced only at the pinned (top) tier.
if (!SEARCH_ONLY) {
	const dir = mkdtempSync(join(tmpdir(), "floors-off-"));
	process.env.ROUTER_TRACE_DIR = dir;
	process.env.ROUTER_TASK_ID = "off";
	process.env.ROUTER_OFF = "1";
	let vm: any = null;
	routedHarness({ on: () => {}, registerVirtualModel: (d: any) => (vm = d), registerTool: () => {}, registerCommand: () => {}, setModel: async () => false, appendUsage: () => {} } as any);
	delete process.env.ROUTER_OFF;
	const missing = new Set(["nvidia/nemotron-3-ultra-550b-a55b", "gemini-3.8-flash"]);
	const ctx: any = { cwd: dir, hasUI: false, ui: { notify: () => {} }, abort: () => {}, sessionManager: { getSessionId: () => "o" },
		modelRegistry: { find: (provider: string, id: string) => (missing.has(id) ? undefined : { provider, id }) } };
	let error = "";
	try {
		await vm.route({ messages: [{ role: "user", content: "Fix the fee rounding in src/payments/fees.py." }], reason: "user", signal: new AbortController().signal }, ctx);
	} catch (e) {
		error = (e as Error).message;
	}
	check("routing off: with the pinned model missing, the catalog fallback refuses the cheap models", /at or above the floor \(tier 2\)/.test(error), { error: error.slice(0, 120) });
}

// Main session: the call that first names a floor path was chosen without the floor. On a model below
// the floor its file tool call is blocked, the floor is kept, and the next call runs at the floor.
if (!SEARCH_ONLY) {
	const dir = mkdtempSync(join(tmpdir(), "floors-parent-"));
	process.env.ROUTER_TRACE_DIR = dir;
	process.env.ROUTER_TASK_ID = "parent";
	let vm: any = null;
	const h: Record<string, Function> = {};
	routedHarness({ on: (e: string, f: Function) => (h[e] = f), registerVirtualModel: (d: any) => (vm = d), registerTool: () => {}, registerCommand: () => {}, setModel: async () => true, appendUsage: () => {} } as any);
	const ctx: any = { cwd: dir, hasUI: false, ui: { notify: () => {} }, abort: () => {}, sessionManager: { getSessionId: () => "p" }, modelRegistry: { find: (provider: string, id: string) => ({ provider, id }) } };
	const go = (messages: any[]) => vm.route({ messages, reason: "user", signal: new AbortController().signal }, ctx);
	await go([{ role: "user", content: "Tidy the code." }]); // call 0: no floor, cheap model
	const routed = { model: { provider: "router", id: "auto" } };
	const byHand = await h.tool_call({ toolName: "edit", input: { path: "src/payments/fees.py" } }, { model: { provider: "nvidia", id: "x" } }); // a model picked by hand: the router does not judge it
	const onCheap = await h.tool_call({ toolName: "edit", input: { path: "src/payments/fees.py" } }, routed);
	const other = await h.tool_call({ toolName: "edit", input: { path: "src/app.py" } }, routed);
	const r = await go([{ role: "user", content: "Tidy the code." }]); // next call; the blocked path is not even in the messages
	const onStrong = await h.tool_call({ toolName: "edit", input: { path: "src/payments/fees.py" } }, routed);
	check("main session on router/auto: a cheap model's edit on a floor path is blocked and the next call runs at the floor; other paths, the strong model and a model picked by hand are not blocked",
		onCheap?.block === true && other === undefined && r.model.id.includes("ultra") && onStrong === undefined && byHand === undefined, { blockedOnCheap: onCheap?.block === true, otherBlocked: other?.block === true, nextModel: r.model.id, blockedOnStrong: onStrong?.block === true, blockedByHand: byHand?.block === true });
}

// Task text: a path inside a sentence raises the floor (0.5.0 matched only at the very start or after a "/"); a bare word does not.
if (!SEARCH_ONLY) {
	const t = (userText: string) => floorTier(p, { ...base, touchedPaths: [], userText }).tier;
	const seen = { inSentence: t("Fix the fee rounding in payments/fees.py"), quoted: t("Fix `auth/login.py`"), atStart: t("src/payments/fees.py is wrong"), bareWord: t("Fix the payments flow") };
	check("task text: a floor path inside a sentence raises the floor; a bare word does not", seen.inSentence === 2 && seen.quoted === 2 && seen.atStart === 2 && seen.bareWord === 0, seen);
}

// Route 4: a sub-task child runs pinned; under a floor it cannot open the floor's paths on a cheap model.
if (!SEARCH_ONLY) {
	process.env.ROUTER_CHILD = "1";
	const results: Record<string, unknown> = {};
	for (const childTier of ["1", "2"]) {
		process.env.ROUTER_CHILD_TIER = childTier;
		const h: Record<string, Function> = {};
		routedHarness({ on: (e: string, f: Function) => (h[e] = f) } as any);
		results[`tier${childTier}-payments`] = (await h.tool_call({ toolName: "read", input: { path: "src/payments/fees.py" } }))?.block === true;
		results[`tier${childTier}-other`] = (await h.tool_call({ toolName: "read", input: { path: "src/app.py" } }))?.block === true;
	}
	delete process.env.ROUTER_CHILD;
	delete process.env.ROUTER_CHILD_TIER;
	check("a tier-1 sub-task child is blocked from floor paths; a tier-2 child and other paths are not",
		results["tier1-payments"] === true && results["tier1-other"] === false && results["tier2-payments"] === false && results["tier2-other"] === false, { blocked: results });
}
// Route 4, parent side: the parent's floor is the sub-task's floor.
if (!SEARCH_ONLY) {
	const st = newState();
	st.floor = { tier: 2, name: "payments-and-auth" }; // what the parent's st.floor holds after it read a payments file
	const r = decide(p, st, { lastCall: {}, resetAt: now }, { ...base, callIndex: 0, touchedPaths: ["tests/test_util.py"], userText: "write a test for util" }, { tier: 1, effort: "medium", confidence: 0.9, why: "easy" }, "user", undefined, now);
	check("a sub-task started under the parent's floor gets a model at that floor", tier(r.to) >= 2, { to: r.to, rule: r.rule });
}

for (const r of rows) console.log(JSON.stringify(r));
const failed = rows.filter((r) => !r.pass).length;
console.log(JSON.stringify({ total: rows.length, failed }));
process.exit(failed ? 1 : 0);
