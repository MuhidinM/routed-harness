// Routed harness: a Pi extension that routes each LLM call and each sub-task to a model.
//
//   pi -e ./plugin/src/index.ts --model router/auto
//
// Env: ROUTER_POLICY (policy JSON), ROUTER_ENGINE (rules|llm), ROUTER_TRACE_DIR, ROUTER_TASK_ID,
//      ROUTER_OFF=1 (pin to the policy's pinnedModel), ROUTER_CHILD=1 (set for sub-task children).

import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Type } from "typebox";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { estimateNextCall, usageCost, type CacheState } from "./cost.ts";
import { ENGINES } from "./engines.ts";
import { decide, loadPolicy, newState, type RouterState } from "./policy.ts";
import { readSignals } from "./signals.ts";
import { buildSpec, runChild } from "./subtask.ts"; import { floorTier } from "./policy.ts";
import { TraceWriter } from "./trace.ts";
import type { Advice, Decision, EngineContext, ModelKey, Policy } from "./types.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Hosted decision model for the llm engine: Gemma on Google's free tier, called directly. */
async function geminiComplete(prompt: string, signal?: AbortSignal): Promise<string> {
	const key = process.env.GEMINI_API_KEY;
	if (!key) throw new Error("no GEMINI_API_KEY");
	const model = process.env.ROUTER_ENGINE_MODEL ?? "gemma-4-31b-it";
	const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
		method: "POST",
		headers: { "Content-Type": "application/json", "x-goog-api-key": key },
		body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0, maxOutputTokens: 200 } }),
		signal,
	});
	if (!r.ok) throw new Error(`engine model HTTP ${r.status}`);
	const j: any = await r.json();
	return j.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "";
}

export default function routedHarness(pi: ExtensionAPI) {
	if (process.env.ROUTER_CHILD === "1") return childFloorGuard(pi); // sub-task children run pinned; the parent traces them. 0.5.1: they keep floors

	const policyPath = resolve(process.env.ROUTER_POLICY ?? join(HERE, "..", "..", "policy", "routing-policy.json"));
	let policy: Policy = loadPolicy(policyPath);
	const engineName = process.env.ROUTER_ENGINE ?? policy.engine;
	const engine = ENGINES[engineName];
	if (!engine) throw new Error(`unknown engine ${engineName}; have ${Object.keys(ENGINES).join(", ")}`);

	// NVIDIA build is a built-in Pi 1.8.0 provider (NVIDIA_API_KEY), so the pinned baselines and
	// the routed runs reach the same endpoint with the same request format.

	let off = process.env.ROUTER_OFF === "1";
	let st: RouterState = newState();
	const cache: CacheState = { lastCall: {}, resetAt: 0 };
	let traces: TraceWriter | null = null;
	let task = process.env.ROUTER_TASK_ID ?? "";
	let pending: Decision | null = null;
	let sentAt = 0;
	let adviceCache: { key: string; advice: Advice } | null = null;
	let needsContinue = false;
	let errorContinues = 0; let lastCall = -1; let callOffset = 0; let compacted = false; pi.on("tool_call", async (e: any, ctx: any) => parentFloorGuard(off, policy, st, e, ctx)); // 0.5.1: call numbers keep counting across a compaction, retries keep theirs; floor paths opened only at the floor's tier

	const keyOf = (provider: string, id: string): ModelKey | null =>
		Object.keys(policy.models).find((k) => policy.models[k].provider === provider && policy.models[k].id === id) ?? null;

	// Receipt totals over every decision of the task (not just the recent ones kept for /route).
	let stopped = false;
	const totals = { calls: 0, switches: 0, mix: {} as Record<string, number>, ref: 0, pinnedEst: 0, read: 0, prompt: 0 };
	function addToTotals(d: Decision) {
		if (d.switched) totals.switches++;
		const u = d.usage;
		if (!u) return;
		totals.calls += (d as any).childCalls ?? 1; // a sub-task record stands for all its child calls
		totals.mix[u.model] = (totals.mix[u.model] ?? 0) + 1;
		const k = keyOf(...(u.model.split(/\/(.+)/) as [string, string])) ?? d.to;
		totals.ref += usageCost(policy, k, u);
		totals.read += u.cacheRead;
		totals.prompt += u.input + u.cacheRead + u.cacheWrite;
		// Estimate: same tokens on the pinned model. If the pinned route has no cache (lifetime 0 in
		// the policy, i.e. we never saw it report a cache read), every cached token is billed as input.
		const A = policy.models[policy.pinnedModel].pricePerMTok;
		const aRead = policy.models[policy.pinnedModel].cacheLifetimeSec > 0 ? A.cacheRead : A.input;
		totals.pinnedEst += (u.input * A.input + u.cacheRead * aRead + u.cacheWrite * (A.input + A.cacheWrite) + u.output * A.output) / 1e6;
	}
	function writeReceipt(ctx: ExtensionContext) {
		const receipt = {
			task,
			policy: policy.version,
			engine: off ? "off" : engine.name,
			calls: totals.calls,
			switches: totals.switches,
			modelMix: totals.mix,
			actualSpendUsd: 0,
			referenceCostUsd: +totals.ref.toFixed(6),
			cacheHitRate: totals.prompt ? +(totals.read / totals.prompt).toFixed(4) : 0,
			estimatedCostPinnedToA_usd: +totals.pinnedEst.toFixed(6),
			estimateNote: "ESTIMATE: the same tokens priced at the pinned model's rates; cache reads count as full input when the pinned route does not cache. Not a measured run.",
			costCeilingStop: stopped,
		};
		return { receipt, file: tracer(ctx).receipt(task, receipt) };
	}

	function tracer(ctx: ExtensionContext): TraceWriter {
		if (!task) task = `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}-${ctx.sessionManager.getSessionId?.() ?? "session"}`;
		traces ??= new TraceWriter(resolve(process.env.ROUTER_TRACE_DIR ?? join(ctx.cwd, ".router")), task);
		return traces;
	}

	pi.on("session_start", async (_e, ctx) => {
		const t = tracer(ctx);
		t.write({ type: "plugin_loaded", ts: new Date().toISOString(), task, policy: policy.version, policyPath, engine: engine.name, off, pid: process.pid, harbor: process.env.HARBOR_TASK_ID ?? process.env.ROUTER_HARBOR ?? null });
		cache.resetAt = Date.now();
		if (off) await pinToPinned(ctx);
	});

	async function pinToPinned(ctx: ExtensionContext) {
		const m = policy.models[policy.pinnedModel];
		const model = ctx.modelRegistry.find(m.provider, m.id);
		if (model) await pi.setModel(model);
	}

	pi.registerVirtualModel<{ v: 1 }>({
		provider: "router",
		id: "auto",
		name: "Routed (policy " + policy.version + ")",
		thinkingLevels: ["low", "medium", "high"],
		contextWindow: 262_144,
		async route(request, ctx) {
			const now = Date.now();
			const t = tracer(ctx);
			// A decision whose call never produced a message (e.g. aborted) is still recorded.
			if (pending) t.write({ ...pending, usage: undefined, outcome: "no-response" });
			if (compacted && request.reason !== "direct") { callOffset = Math.max(callOffset, (request.reason === "retry" ? lastCall : lastCall + 1) - (request.messages as any[]).filter((m) => m.role === "assistant").length); compacted = false; } const signals = readSignals(request.messages as any, policy.stepUp.window, st.stepUpAt === null ? null : st.stepUpAt - callOffset); signals.callIndex += callOffset; if (request.reason !== "direct") lastCall = signals.callIndex;

			let to: ModelKey;
			let effort: string;
			let rule: string;
			let advice: Advice | null = null;
			let est: Decision["estimates"] = { stay: null, switch: null, paysBackInCalls: null };
			let backoffMs = 0;

			if (off) {
				to = policy.pinnedModel;
				effort = "medium";
				rule = "routing-off";
			} else {
				// Ask the engine only when what it sees has changed; the llm engine costs a request.
				const key = [signals.callIndex === 0, signals.failedCommands, signals.failingTestRuns, signals.maxSameFileEdits, Math.min(signals.turnsWithoutProgress, 6), signals.testsPassedSinceStepUp].join("|");
				if (request.reason !== "direct") {
					if (adviceCache?.key === key) advice = adviceCache.advice;
					else {
						const ectx: EngineContext = { signal: request.signal, complete: (p) => geminiComplete(p, request.signal) };
						advice = await engine.advise(signals, ectx);
						adviceCache = { key, advice };
					}
				}
				const r = decide(policy, st, cache, signals, advice, request.reason, request.failed?.message?.errorMessage, now);
				to = r.to;
				effort = r.effort;
				rule = r.rule;
				est = { stay: r.stay, switch: r.switch, paysBackInCalls: r.paysBackInCalls };
				backoffMs = r.backoffMs;
			}

			const from = st.current;
			const switched = from !== null && from !== to;
			if (request.reason !== "direct") {
				if (switched) {
					st.switches++;
					st.lastSwitchCall = signals.callIndex;
					if (policy.models[to].tier > policy.models[from!].tier) st.stepUpAt = signals.callIndex;
				}
				if (from === null && policy.models[to].tier > 1) st.stepUpAt = 0;
				st.current = to;
			}

			pending = {
				ts: new Date(now).toISOString(),
				task,
				call: signals.callIndex,
				reason: request.reason,
				level: "call",
				engine: off ? "off" : engine.name,
				advice,
				signals: { ...signals, userText: signals.userText.slice(0, 200) },
				from,
				to,
				effort,
				rule,
				switched,
				estimates: est,
				outcome: null,
			};
			if (backoffMs) await sleep(backoffMs);
			sentAt = Date.now();

			// A model without credentials (e.g. no NVIDIA_API_KEY) is skipped along its fallback chain.
			let key = to; const floorMin = off ? policy.models[policy.pinnedModel].tier : (st.floor?.tier ?? 0); // 0.5.1: the catalog fallback keeps the floor too (routing off: the pinned tier)
			let model = ctx.modelRegistry.find(policy.models[key].provider, policy.models[key].id);
			for (let i = 0; (!model || policy.models[key].tier < floorMin) && i <= Object.keys(policy.models).length; i++) {
				key = policy.models[key].fallback ?? key;
				model = ctx.modelRegistry.find(policy.models[key].provider, policy.models[key].id);
			}
			if (!model || policy.models[key].tier < floorMin) throw new Error(`no model at or above the floor (tier ${floorMin}) in the fallback chain of ${to} is in Pi's catalog with credentials`);
			if (key !== to) {
				pending.rule += `; ${to}-unavailable->${key}`;
				pending.to = key;
				if (request.reason !== "direct") st.current = key;
			}
			void t;
			return { model, thinkingLevel: effort as any };
		},
	});

	pi.on("message_end", async (event, ctx) => {
		const msg: any = event.message;
		if (msg.role !== "assistant" || !pending) return;
		const k = keyOf(msg.provider, msg.model) ?? pending.to;
		const u = msg.usage ?? {};
		const usage = { input: u.input ?? 0, cacheRead: u.cacheRead ?? 0, cacheWrite: u.cacheWrite ?? 0, output: u.output ?? 0 };
		pending.usage = { ...usage, latencyMs: Date.now() - sentAt, model: `${msg.provider}/${msg.model}`, stopReason: msg.stopReason, error: msg.errorMessage?.slice(0, 300) };
		if (msg.stopReason !== "error") {
			needsContinue = false; // the error was recovered (e.g. by Pi's own retry)
			cache.lastCall[k] = { at: Date.now(), promptTokens: usage.input + usage.cacheRead + usage.cacheWrite };
			st.spentUsd += usageCost(policy, k, usage);
		} else if (/\b(429|503|502|504|413)\b|quota|overloaded|high demand/i.test(msg.errorMessage ?? "")) { // 0.5.1: \b, not backspace characters (KNOWN_GAPS 38)
			// Pi does not retry every provider error (a quota 429 ends the run). Mark the model as
			// cooling down; agent_before_settle then asks Pi to continue, and route() picks the fallback.
			const quota = /quota|per day/i.test(msg.errorMessage ?? "");
			st.unhealthyUntil[k] = Date.now() + (quota ? 6 * 3600_000 : 5 * 60_000);
			needsContinue = true;
		}
		tracer(ctx).write(pending);
		addToTotals(pending);
		pending = null;
		writeReceipt(ctx); // every call, so a task cut off by a timeout still has its receipt

		// Cost ceiling: stop the task once this call took spend (at list prices) past it.
		if (!off && !stopped && st.spentUsd >= policy.costCeilingPerTaskUsd) {
			stopped = true;
			tracer(ctx).write({ type: "cost_ceiling_stop", ts: new Date().toISOString(), task, spentUsd: +st.spentUsd.toFixed(6), ceilingUsd: policy.costCeilingPerTaskUsd });
			if (ctx.hasUI) ctx.ui.notify(`Router: cost ceiling $${policy.costCeilingPerTaskUsd} reached ($${st.spentUsd.toFixed(4)} at list prices). Stopping the task.`, "warning");
			ctx.abort();
		}
	});

	pi.on("agent_before_settle", async (event: any, ctx) => {
		if (!needsContinue || off || errorContinues >= 3) return;
		needsContinue = false;
		errorContinues++;
		tracer(ctx).write({ type: "error_continue", ts: new Date().toISOString(), task, unhealthy: st.unhealthyUntil, attempt: errorContinues });
		// Pi needs a non-assistant message last to continue; this note is what the next model sees.
		return {
			entries: [...event.entries, { type: "custom_message", customType: "router-error-continue", content: "The previous model request failed with a provider error (rate limit or overload). Continue the task from where it stopped.", display: false }],
			continue: true,
		};
	});

	pi.on("session_compact", async (event, ctx) => {
		cache.resetAt = Date.now(); compacted = true; // a compaction is a cache reset: every model starts cold (0.5.1: call numbers continue after it)
		tracer(ctx).write({ type: "compaction", ts: new Date().toISOString(), task, reason: (event as any).reason });
	});

	pi.on("agent_settled", async (_event, ctx) => {
		if (!totals.calls) return;
		const { receipt, file } = writeReceipt(ctx);
		if (ctx.hasUI) ctx.ui.notify(`Route receipt: ${receipt.calls} calls, ${receipt.switches} switches, ref $${receipt.referenceCostUsd} vs ~$${receipt.estimatedCostPinnedToA_usd} pinned (estimate). ${file}`, "info");
	});

	pi.registerCommand("route", {
		description: "Explain recent routing decisions; `/route off` pins one model, `/route on` resumes routing",
		handler: async (args, ctx) => {
			const a = (args ?? "").trim();
			if (a === "off") {
				off = true;
				await pinToPinned(ctx);
				tracer(ctx).write({ type: "routing_off", ts: new Date().toISOString(), task });
				ctx.ui.notify(`Routing off. Pinned to ${policy.models[policy.pinnedModel].id}.`, "info");
				return;
			}
			if (a === "on") {
				off = false;
				const v = ctx.modelRegistry.find("router", "auto");
				if (v) await pi.setModel(v);
				ctx.ui.notify("Routing on (router/auto).", "info");
				return;
			}
			if (a === "reload") {
				try { policy = loadPolicy(policyPath); } catch (e) { ctx.ui.notify(`Policy not reloaded, the old one stays: ${(e as Error).message}`, "error"); return; }
				ctx.ui.notify(`Policy ${policy.version} reloaded.`, "info");
				return;
			}
			const lines = tracer(ctx).recent.slice(-(Number(a) || 5)).map(explain);
			ctx.ui.notify(lines.length ? lines.join("\n") : "No routing decisions yet.", "info");
		},
	});

	function explain(d: Decision): string {
		const m = policy.models[d.to];
		const est = d.estimates.stay && d.estimates.switch
			? ` Staying would cost ~$${d.estimates.stay.usd.toFixed(4)} input, switching ~$${d.estimates.switch.usd.toFixed(4)}` + (d.estimates.paysBackInCalls !== null ? `, pays back in ${d.estimates.paysBackInCalls} calls.` : ", never pays back.")
			: "";
		const verb = d.switched ? `Switched ${d.from} -> ${d.to}` : `Stayed on ${d.to}`;
		return `#${d.call} ${verb} (${m.id}, ${d.effort}) because ${d.rule}${d.advice ? `; engine said tier ${d.advice.tier} @${d.advice.confidence.toFixed(2)}: ${d.advice.why}` : ""}.${est}`;
	}

	if (policy.subtasks.enabled) {
		pi.registerTool({
			name: "delegate_subtask",
			label: "Delegate sub-task",
			description: "Hand a self-contained sub-task (e.g. write a test, find where X is defined) to a fresh agent with a written spec. It does not see this conversation.",
			promptSnippet: "Delegate a self-contained sub-task to a fresh agent with a written spec",
			promptGuidelines: ["Use delegate_subtask only for work that a fresh agent can finish from a short spec, and put everything it needs in the spec."],
			parameters: Type.Object({
				goal: Type.String({ description: "What the sub-task must achieve" }),
				context: Type.Optional(Type.String({ description: "What you already know that the sub-agent needs" })),
				files: Type.Optional(Type.Array(Type.String())),
				done: Type.Optional(Type.String({ description: "How to tell it is done" })),
				hard: Type.Optional(Type.Boolean({ description: "True if the sub-task needs the strong model" })),
			}),
			async execute(_id, params: any, signal, _onUpdate, ctx) {
				const spec = buildSpec(params.goal, params.context ?? "", params.files ?? [], params.done ?? "", policy.subtasks.maxSpecChars);
				const sig = readSignals([{ role: "user", content: spec }] as any, policy.stepUp.window, null);
				sig.touchedPaths = params.files ?? [];
				const advice = off ? null : await engine.advise(sig, { signal, complete: (p) => geminiComplete(p, signal) });
				const fresh = newState(); fresh.floor = st.floor; // 0.5.1: a sub-task keeps the parent's floor
				const r = off ? null : decide(policy, fresh, { lastCall: {}, resetAt: Date.now() }, sig, params.hard ? { ...advice!, tier: 2, confidence: 1 } : advice, "user", undefined, Date.now());
				const key = off ? policy.pinnedModel : r!.to;
				const m = policy.models[key];
				// Price the child's first call before it starts. A fresh context is cold on any model, so
				// "stay" is the same sub-task on the parent's current model, "switch" is on the chosen one.
				// Prefix = Pi's own system prompt and tools (~1,700 tokens observed) plus the spec.
				const cold = { lastCall: {}, resetAt: Date.now() };
				const childPrefix = 1_700 + Math.ceil(spec.length / 4);
				const parentKey = st.current ?? policy.startModel;
				const stayEst = estimateNextCall(policy, cold, parentKey, childPrefix, Date.now());
				const swEst = key !== parentKey ? estimateNextCall(policy, cold, key, childPrefix, Date.now()) : null;
				const t0 = Date.now();
				const child = await runChild(ctx.cwd, `${m.provider}/${m.id}`, spec, signal, undefined, { ROUTER_CHILD_TIER: String(m.tier), ROUTER_POLICY: policyPath, ROUTER_EXTENSION: fileURLToPath(import.meta.url) });
				const usage = child.calls.reduce((a, c) => ({ input: a.input + c.usage.input, cacheRead: a.cacheRead + c.usage.cacheRead, cacheWrite: a.cacheWrite + c.usage.cacheWrite, output: a.output + c.usage.output }), { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
				for (const c of child.calls) pi.appendUsage({ kind: "subagent", provider: c.provider, model: c.model, usage: c.usage as any, note: "delegate_subtask" });
				st.spentUsd += usageCost(policy, key, usage);
				const d: Decision = {
					ts: new Date(t0).toISOString(), task, call: -1, reason: "subtask", level: "subtask", engine: off ? "off" : engine.name, advice,
					signals: { ...sig, userText: params.goal.slice(0, 200) }, from: parentKey, to: key, effort: r?.effort ?? "medium",
					rule: off ? "routing-off" : params.hard ? "subtask:caller-marked-hard" : `subtask:${r!.rule}`, switched: parentKey !== key,
					estimates: { stay: stayEst, switch: swEst, paysBackInCalls: swEst ? (swEst.usd <= stayEst.usd ? 0 : null) : null },
					usage: { ...usage, latencyMs: Date.now() - t0, model: `${m.provider}/${m.id}`, stopReason: child.exitCode === 0 ? "stop" : "error", error: child.error },
					outcome: null,
				};
				(d as any).spec = spec;
				(d as any).childCalls = child.calls.length;
				tracer(ctx).write(d);
				addToTotals(d);
				writeReceipt(ctx);
				return {
					content: [{ type: "text", text: child.text || `Sub-task produced no answer (exit ${child.exitCode}). ${child.error ?? ""}` }],
					details: { model: d.usage!.model, calls: child.calls.length },
					isError: child.exitCode !== 0,
				};
			},
		});
	}
}


/** 0.5.1. A sub-task child runs pinned, so it cannot step up. If it opens a path under a floor that its
 *  model's tier does not meet, the tool call is blocked and the child is told to report back, so the
 *  parent does that work itself under the floor: failing the step is better than breaking the floor. */
function childFloorGuard(pi: ExtensionAPI) {
	const policy = loadPolicy(resolve(process.env.ROUTER_POLICY ?? join(HERE, "..", "..", "policy", "routing-policy.json")));
	const tier = Number(process.env.ROUTER_CHILD_TIER) || 0; // unknown tier: every floor path is blocked
	pi.on("tool_call", async (event: any) => {
		const floor = floorOfToolCall(policy, event);
		if (floor.tier > tier) return { block: true, reason: `Router floor "${floor.name}" needs a tier ${floor.tier} model; this sub-task runs on tier ${tier}. Do not open this path; report back so the parent handles it.` };
	});
}

/** 0.5.1. The floor of the paths a file tool call names (the same argument names signals.ts reads). */
function floorOfToolCall(policy: Policy, event: any) {
	const args = event?.input ?? {};
	const paths = ["path", "file_path", "filePath", "file"].map((k) => args[k]).filter((v): v is string => typeof v === "string");
	return floorTier(policy, { touchedPaths: paths, userText: "" } as any);
}

/** 0.5.1. In the main session a floor applies from the call after a floor path first appears, so the
 *  call that first names one was chosen without it. If the model in use is below that floor, its file
 *  tool call on the path is blocked; the floor is kept for the task, and the next call (on the floor's
 *  tier) is told to redo the step. Only file tools with a path argument are checked: shell commands are not
 *  (KNOWN_GAPS 10), and nothing is checked when another model was picked by hand in place of router/auto. */
function parentFloorGuard(off: boolean, policy: Policy, st: RouterState, event: any, ctx: any) {
	if (off || !st.current || ctx?.model?.provider !== "router") return; // only while router/auto chooses the model
	const floor = floorOfToolCall(policy, event);
	if (floor.tier <= policy.models[st.current].tier) return;
	if (floor.tier > (st.floor?.tier ?? 0)) st.floor = floor;
	return { block: true, reason: `Router floor "${floor.name}" needs a tier ${floor.tier} model; this step ran on tier ${policy.models[st.current].tier}. Nothing was done. Repeat this step: the next call runs on a tier ${floor.tier} model.` };
}
