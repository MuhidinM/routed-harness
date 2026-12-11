// Shared types for the routed harness. Engines and the policy only meet through these.

export type ModelKey = string; // a key of policy.models, e.g. "cheap" or "strong"

export interface Prices {
	input: number; // USD per 1M uncached input tokens
	output: number;
	cacheRead: number;
	cacheWrite: number;
}

export interface PoolModel {
	provider: string;
	id: string;
	referenceId?: string;
	tier: number;
	pricePerMTok: Prices;
	cacheLifetimeSec: number;
	cacheBlockTokens?: number; // the provider caches whole blocks of this many tokens
	fallback?: ModelKey;
}

export interface Policy {
	version: string;
	models: Record<ModelKey, PoolModel>;
	pinnedModel: ModelKey;
	startModel: ModelKey;
	costCeilingPerTaskUsd: number;
	latencyTargetSecPerCall: number;
	floors: { name: string; pathPattern: string; minTier: number }[];
	stepUp: {
		failedCommandsInWindow: number;
		failingTestRuns: number;
		sameFileEdits: number;
		turnsWithoutProgress: number;
		window: number;
		minEngineConfidence: number;
	};
	stepDown: { afterTestsPass: boolean; quietCallsOnStrong: number; onlyWhenSwitchPaysWithinCalls: number };
	noSwitch: {
		minCallsBetweenSwitches: number;
		maxSwitchesPerTask: number;
		warmPrefixTokensAbove: number;
	};
	errors: Record<string, unknown>;
	subtasks: { enabled: boolean; defaultModel: ModelKey; maxSpecChars: number };
	engine: string;
}

/** What the session looks like right now. Built from the transcript only. */
export interface Signals {
	callIndex: number; // LLM calls so far in this task
	userText: string; // last user message, truncated
	failedCommands: number; // failed bash calls in the window
	failingTestRuns: number; // bash outputs that look like failing tests, in the window
	testsPassedSinceStepUp: boolean;
	maxSameFileEdits: number;
	turnsWithoutProgress: number; // assistant turns since the last successful edit
	touchedPaths: string[]; // paths read or edited this task
	prefixTokens: number; // tokens the next request resends
}

/** An engine's advice. Never a decision: the policy decides. */
export interface Advice {
	tier: number;
	effort: "low" | "medium" | "high";
	confidence: number; // 0..1
	why: string;
}

export interface Engine {
	name: string;
	usesLLM: boolean;
	advise(signals: Signals, ctx: EngineContext): Promise<Advice>;
}

export interface EngineContext {
	signal?: AbortSignal;
	// Hosted engines call a model through this; rule engines ignore it.
	complete?: (prompt: string) => Promise<string>;
}

export interface CostEstimate {
	model: ModelKey;
	cacheWarm: boolean;
	cachedTokens: number;
	uncachedTokens: number;
	usd: number; // estimated input cost of the next call at reference prices
}

export interface Decision {
	ts: string;
	task: string;
	call: number;
	reason: string; // Pi's route reason: user | continuation | retry | direct
	level: "call" | "subtask";
	engine: string;
	advice: Advice | null;
	signals: Signals;
	from: ModelKey | null;
	to: ModelKey;
	effort: string;
	rule: string; // the policy rule that fired
	switched: boolean;
	estimates: { stay: CostEstimate | null; switch: CostEstimate | null; paysBackInCalls: number | null };
	usage?: { input: number; cacheRead: number; cacheWrite: number; output: number; latencyMs: number; model: string; stopReason?: string; error?: string };
	outcome?: string | null;
}
