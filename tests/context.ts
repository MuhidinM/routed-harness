// Direct tests of context integrity, run against the plugin (plugin/src/index.ts) with a stand-in for
// Pi's extension API, plus Pi's own message transform. No model calls. Written on 2026-12-12 against the
// frozen 0.5.0 code, where it found KNOWN_GAPS 38 (output: observations/raw/2026-12-12-context-tests-0.5.0.jsonl);
// rows 7 and 8 now check the 0.5.1 fixes (output: observations/raw/2026-12-12-context-tests-0.5.2.jsonl).
// Each row prints what was checked, what happened, and pass true/false.
//
//   sh scripts/test-in-container.sh tests/context.ts
//   (index.ts imports typebox, which ships inside the Pi container; the script links Pi's packages.)
//
// What it checks:
//   1. route() itself never rewrites a request: the plugin has no before_provider_request or context handler, route()
//      leaves the messages alone and only returns a model and an effort.
//   2. 0.5.2: outside sub-tasks it writes nothing into the main session: no message after a provider
//      error (0.5.0 and 0.5.1 appended a hidden "continue" note), no tool-call blocking; the one addition
//      is the delegate_subtask tool, registered once before the first call, so the tool list never changes.
//   3. A compaction is a cache reset: the next estimate prices the prompt cold on every model.
//   4. A compaction summary (`direct` request) goes to the cheap model and does not move the session.
//   5. What a switch loses: Pi drops another model's thinking blocks (its own transformMessages).
//   6. A sub-task gets only its spec: goal, what the parent knows, files, done-when; capped in size.
//      Its child process does not route or rewrite (0.5.1 adds only a floor guard on tool calls).
//   7. 0.5.1: after a compaction the call number keeps counting (in 0.5.0 it restarted lower: KNOWN_GAPS 17).
//   8. 0.5.1: an error that gives only a status code gets the cooldown, and the next call moves to its fallback (0.5.0 missed it: KNOWN_GAPS 38; 0.5.1 also added the note, removed in 0.5.2).

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import routedHarness, { plainRule } from "../plugin/src/index.ts";
import { buildSpec } from "../plugin/src/subtask.ts";

const PI_AI = "/usr/local/lib/node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-ai/dist/api/transform-messages.js";
const ULTRA = { provider: "nvidia", id: "nvidia/nemotron-3-ultra-550b-a55b" };
const LIGHTNING = { provider: "nvidia", id: "nvidia/nemotron-3.5-lightning-30b-a3b" };

const rows: Record<string, unknown>[] = [];
const check = (test: string, pass: boolean, seen: Record<string, unknown>) => rows.push({ test, pass, ...seen });

/** One plugin instance with a stand-in for Pi. Each scenario gets its own trace directory. */
function harness(task: string) {
	const dir = mkdtempSync(join(tmpdir(), "ctx-"));
	process.env.ROUTER_TRACE_DIR = dir;
	process.env.ROUTER_TASK_ID = task;
	process.env.ROUTER_ENGINE = "rules";
	const handlers: Record<string, Function[]> = {};
	const tools: string[] = [];
	let vm: any = null;
	const pi: any = {
		on: (ev: string, fn: Function) => (handlers[ev] ??= []).push(fn),
		registerVirtualModel: (d: any) => (vm = d),
		registerTool: (t: any) => tools.push(t.name),
		registerCommand: () => {},
		setModel: async () => true,
		appendUsage: () => {},
	};
	routedHarness(pi);
	const ctx: any = {
		cwd: dir, hasUI: false, ui: { notify: () => {} }, abort: () => {},
		sessionManager: { getSessionId: () => task },
		modelRegistry: { find: (provider: string, id: string) => ({ provider, id }) },
	};
	const emit = async (ev: string, e: any) => {
		let out: any;
		for (const f of handlers[ev] ?? []) out = (await f(e, ctx)) ?? out;
		return out;
	};
	const route = (messages: any[], reason = "user") => vm.route({ messages, reason, signal: new AbortController().signal }, ctx);
	const records = () => readFileSync(join(dir, `${task}.decisions.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => "rule" in r);
	return { handlers, tools, vm, emit, route, records };
}

const user = (text: string) => ({ role: "user", content: text });
const asst = (m: { provider: string; id: string }, input: number, cacheRead: number, blocks: any[] = [{ type: "text", text: "ok" }]) =>
	({ role: "assistant", provider: m.provider, model: m.id, api: "openai-completions", content: blocks, usage: { input, cacheRead, cacheWrite: 0, output: 300 }, stopReason: "toolUse" });
const bash = (id: string, command: string) => ({ type: "toolCall", id, name: "bash", arguments: { command } });
const result = (id: string, text: string, isError = false) => ({ role: "toolResult", toolCallId: id, toolName: "bash", content: [{ type: "text", text }], isError });

// 1 and 2. What the plugin registers, and what route() does to the request.
{
	const H = harness("no-rewrite");
	await H.emit("session_start", {});
	const events = Object.keys(H.handlers).sort();
	check("no request-rewriting hook", !events.includes("before_provider_request") && !events.includes("context"), { events });
	check("the only tool the plugin adds is delegate_subtask", H.tools.length === 1 && H.tools[0] === "delegate_subtask", { tools: H.tools });
	const msgs = [user("Fix the failing test in app.py."), asst(LIGHTNING, 9000, 0, [bash("c1", "pytest -q")]), result("c1", "1 failed, 3 passed")];
	const before = JSON.stringify(msgs);
	const r = await H.route(msgs);
	check("route() leaves the messages unchanged and returns only a model and an effort", JSON.stringify(msgs) === before && Object.keys(r).sort().join() === "model,thinkingLevel", { returned: Object.keys(r).sort() });

	// 0.5.2: the main session gets no message from the plugin and no tool call is blocked or rewritten.
	check("main session: no handler that adds messages or blocks tool calls (agent_before_settle, tool_call, before_agent_start)",
		!events.includes("agent_before_settle") && !events.includes("tool_call") && !events.includes("before_agent_start") && !events.includes("input"), { events });
	const toolsAtStart = H.tools.join();
	await H.route(msgs); await H.route(msgs);
	check("the tool list is fixed before the first call and never changes", H.tools.join() === toolsAtStart, { tools: H.tools });

	// KNOWN_GAPS 38, found by this test in 0.5.0: the status-code part of the pattern at index.ts:225 held
	// two backspace characters where `\b` was meant, so NVIDIA's plain 429 text was missed. Fixed in 0.5.1.
	// The error now only cools the model down: the next call goes to its fallback, and nothing is added.
	await H.emit("message_end", { message: { ...asst(LIGHTNING, 0, 0), stopReason: "error", errorMessage: '429 {"status":429,"title":"Too Many Requests"}' } });
	const next = await H.route(msgs);
	await H.emit("message_end", { message: asst({ provider: next.model.provider, id: next.model.id }, 9000, 0) }); // the record is written when the reply ends
	const rec = H.records().at(-1);
	check("NVIDIA's plain 429 text cools the model down and the next call moves to its fallback (0.5.0 missed it: KNOWN_GAPS 38)", /unavailable:cheap->fallback/.test(rec.rule) && next.model.id !== LIGHTNING.id,
		{ error: "429 {\"status\":429,...}", rule: rec.rule, nextModel: next.model.id });
}

// 3, 4 and 7. A compaction: the summary request, the cache reset, and the call number.
async function compactionScenario(compact: boolean) {
	const H = harness(compact ? "compaction" : "no-compaction");
	await H.emit("session_start", {});
	const u = user("Fix the failing test in app.py.");
	// Call 0 on Lightning (start-cheap); two failed commands then step up to Ultra at call 1.
	await H.route([u]);
	const a0 = asst(LIGHTNING, 20_000, 0, [bash("c1", "pytest -q"), bash("c2", "python -m pytest")]);
	await H.emit("message_end", { message: a0 });
	const m1 = [u, a0, result("c1", "boom", true), result("c2", "boom", true)];
	await H.route(m1);
	const a1 = asst(ULTRA, 22_000, 0, [bash("c3", "cat app.py")]);
	await H.emit("message_end", { message: a1 });
	const m2 = [...m1, a1, result("c3", "x".repeat(4000))];
	await H.route(m2); // call 2: stays on Ultra, whose cache is warm
	const a2 = asst(ULTRA, 1_200, 21_920, [bash("c4", "ls")]);
	await H.emit("message_end", { message: a2 });
	let after = [...m2, a2, result("c4", "app.py")];
	if (compact) {
		await H.route(after, "direct"); // Pi asks for the summary
		await new Promise((r) => setTimeout(r, 20)); // the summary request takes time (cost.ts:22 compares with <)
		await H.emit("message_end", { message: { ...asst(LIGHTNING, 24_000, 0), stopReason: "stop" } });
		await H.emit("session_compact", { reason: "manual" });
		after = [user("Summary of the work so far: the test fails in app.py; ran pytest twice."), a2, result("c4", "5 passed in 0.31s")];
	}
	await H.route(after); // the first agent call after the compaction (or without one)
	await H.emit("message_end", { message: asst(ULTRA, 2_000, 0) });
	return H.records();
}
{
	const withC = await compactionScenario(true);
	const without = await compactionScenario(false);
	const call2 = withC[2];
	const direct = withC.find((r) => r.reason === "direct");
	const next = withC.at(-1);
	const control = without.at(-1);
	check("before the compaction Ultra's cache is estimated warm", call2.estimates.stay.cacheWarm === true && call2.estimates.stay.cachedTokens > 0,
		{ call: call2.call, model: call2.to, cacheWarm: call2.estimates.stay.cacheWarm, cachedTokens: call2.estimates.stay.cachedTokens });
	check("the compaction summary goes to the cheap model at low effort", direct?.to === "cheap" && direct?.rule === "direct-request-to-cheap" && direct?.effort === "low", { to: direct?.to, rule: direct?.rule, effort: direct?.effort });
	check("the summary request does not move the session off Ultra", next.from === "strong" && next.to === "strong", { from: next.from, to: next.to });
	check("after the compaction the same model is priced cold (cache reset)", next.estimates.stay.cacheWarm === false && next.estimates.stay.cachedTokens === 0,
		{ cacheWarm: next.estimates.stay.cacheWarm, cachedTokens: next.estimates.stay.cachedTokens, usd: next.estimates.stay.usd });
	check("control: with no compaction the same call is priced warm", control.estimates.stay.cacheWarm === true && control.estimates.stay.cachedTokens > 0,
		{ cacheWarm: control.estimates.stay.cacheWarm, cachedTokens: control.estimates.stay.cachedTokens });
	// KNOWN_GAPS 17: in 0.5.0 `call` counted the assistant messages left in Pi's context and restarted lower.
	check("after the compaction the call number keeps counting (0.5.0 restarted it lower: KNOWN_GAPS 17)", next.call === call2.call + 1,
		{ callBefore: call2.call, callAfter: next.call, ruleAfter: next.rule });
	check("tests that pass after the compaction count as passing since the step-up (the step-up point moves with the numbers)", next.signals.testsPassedSinceStepUp === true,
		{ testsPassedSinceStepUp: next.signals.testsPassedSinceStepUp });
}

// A retry keeps the number of the call it retries; only a compaction moves the numbering.
{
	const H = harness("retry-numbers");
	await H.emit("session_start", {});
	const m = [user("Fix it."), asst(LIGHTNING, 5000, 0, [bash("c1", "ls")]), result("c1", "a.py")];
	await H.route(m);
	await H.emit("message_end", { message: { ...asst(LIGHTNING, 0, 0), stopReason: "error", errorMessage: "500 Internal Server Error" } });
	await H.route(m, "retry");
	await H.emit("message_end", { message: asst(LIGHTNING, 5200, 0) });
	const recs = H.records();
	check("a retry keeps the number of the call it retries", recs.length === 2 && recs[0].call === recs[1].call && recs[1].reason === "retry", { calls: recs.map((r: any) => `${r.call}:${r.reason}`) });
}

// An overflow compaction: Pi summarises, then retries the call that hit the context limit. The retry keeps its number.
{
	const H = harness("overflow-retry");
	await H.emit("session_start", {});
	const a0 = asst(LIGHTNING, 5000, 0, [bash("c1", "ls")]);
	const m1 = [user("Fix it."), a0, result("c1", "a.py")];
	await H.route([user("Fix it.")]);
	await H.emit("message_end", { message: a0 });
	await H.route(m1, "continuation");
	await H.emit("message_end", { message: { ...asst(LIGHTNING, 0, 0), stopReason: "error", errorMessage: "400 maximum context length exceeded" } });
	await H.route(m1, "direct");
	await H.emit("message_end", { message: { ...asst(LIGHTNING, 4000, 0), stopReason: "stop" } });
	await H.emit("session_compact", { reason: "overflow", willRetry: true });
	await H.route([user("Summary: listed the files.")], "retry");
	await H.emit("message_end", { message: asst(LIGHTNING, 900, 0) });
	const recs = H.records().filter((r: any) => r.reason !== "direct");
	check("after an overflow compaction the retried call keeps its number", recs.length === 3 && recs[2].reason === "retry" && recs[2].call === recs[1].call, { calls: recs.map((r: any) => `${r.call}:${r.reason}`) });
}

// A threshold compaction runs after route() numbered the call; if that call then fails, Pi retries it
// (willRetry is false here). The retry still keeps its number.
{
	const H = harness("threshold-retry");
	await H.emit("session_start", {});
	const a0 = asst(LIGHTNING, 5000, 0, [bash("c1", "ls")]);
	const m1 = [user("Fix it."), a0, result("c1", "a.py")];
	await H.route([user("Fix it.")]);
	await H.emit("message_end", { message: a0 });
	await H.route(m1, "continuation");
	await H.route(m1, "direct");
	await H.emit("message_end", { message: { ...asst(LIGHTNING, 4000, 0), stopReason: "stop" } });
	await H.emit("session_compact", { reason: "threshold", willRetry: false });
	await H.emit("message_end", { message: { ...asst(LIGHTNING, 0, 0), stopReason: "error", errorMessage: "503 Service Unavailable" } });
	await H.route([user("Summary: listed the files.")], "retry");
	await H.emit("message_end", { message: asst(LIGHTNING, 900, 0) });
	const recs = H.records().filter((r: any) => r.reason !== "direct");
	check("after a threshold compaction and a failed call, the retry keeps its number", recs.length === 3 && recs[2].reason === "retry" && recs[2].call === recs[1].call, { calls: recs.map((r: any) => `${r.call}:${r.reason}`) });
}

// /route explains each decision in plain words (0.5.2), with the rule id after it in brackets.
{
	const heldOut = ["no-switch:guard", "no-switch:step-down:quiet-does-not-pay(0)", "no-switch:step-down:tests-pass-does-not-pay(0)", "start-cheap", "stay", "step-down:quiet", "step-down:tests-pass", "step-up:failed-commands(2)", "step-up:failed-commands(3)", "step-up:no-progress(6)", "step-up:same-file-edits(5)"];
	const said = heldOut.map((r) => plainRule(r));
	check("/route turns every rule in the held-out records into plain words", said.every((w, i) => w !== heldOut[i] && !/^[a-z-]+:[a-z]/.test(w)), { examples: said.slice(0, 3) });
}

// 5. What a switch loses: Pi's own transform drops another model's thinking blocks.
{
	const { transformMessages } = await import(PI_AI);
	const thinking = { type: "thinking", thinking: "The bug is the off-by-one in line 40; check the loop bound." };
	const msgs = [user("Fix it."), { ...asst(LIGHTNING, 9000, 0, [thinking, { type: "text", text: "Looking at the loop." }]), stopReason: "stop" }];
	const toUltra = transformMessages(msgs, { ...ULTRA, api: "openai-completions", input: ["text"] });
	const toSame = transformMessages(msgs, { ...LIGHTNING, api: "openai-completions", input: ["text"] });
	const kinds = (m: any[]) => m[1].content.map((b: any) => b.type);
	check("switching drops the previous model's thinking; the same model keeps it", !kinds(toUltra).includes("thinking") && kinds(toSame).includes("thinking"),
		{ blocksSentToUltra: kinds(toUltra), blocksSentToLightning: kinds(toSame) });
}

// 6. A sub-task sees only its spec, and its child process does not route or rewrite.
{
	const spec = buildSpec("Write a test for parse()", "parse() drops the last line", ["src/parse.py"], "the new test fails before the fix", 6000);
	const sections = ["## Goal", "## What the parent already knows", "## Files to start from", "## Done when"].filter((s) => spec.includes(s));
	const capped = buildSpec("x".repeat(10_000), "", [], "", 6000).length;
	check("a sub-task spec has goal, known facts, files and done-when, and nothing else from the parent", sections.length === 4 && !spec.includes("Fix the failing test"), { sections, chars: spec.length });
	check("the spec is capped at subtasks.maxSpecChars", capped === 6000, { cappedAt: capped });
	process.env.ROUTER_CHILD = "1";
	const child: string[] = [];
	routedHarness({ on: (e: string) => child.push(e), registerVirtualModel: () => child.push("virtualModel"), registerTool: () => child.push("tool"), registerCommand: () => child.push("command") } as any);
	delete process.env.ROUTER_CHILD;
	// 0.5.1: the child registers only a tool_call floor guard (tests/floors.ts); no routing, no request hook.
	check("a sub-task child does not route or rewrite: Pi's own context handling, pinned model", child.every((e) => e === "tool_call"), { registeredInChild: child });
}

for (const r of rows) console.log(JSON.stringify(r));
const failed = rows.filter((r) => !r.pass).length;
console.log(JSON.stringify({ total: rows.length, failed }));
process.exit(failed ? 1 : 0);
