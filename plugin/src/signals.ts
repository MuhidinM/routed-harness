// Signals from the run itself, read from the transcript Pi passes to route().
// No model calls here: every signal is a count over the messages.

import type { Signals } from "./types.ts";

type Msg = { role: string; content?: unknown; toolName?: string; isError?: boolean; usage?: { input?: number; cacheRead?: number; cacheWrite?: number; output?: number } };

const TEST_FAIL = /(\b\d+ failed\b|FAILED|AssertionError|Traceback \(most recent call last\)|\bERROR\b.*test|npm ERR! Test failed|FAIL\s)/;
const TEST_PASS = /(\b\d+ passed\b(?!.*failed)|\bOK\b \(|All tests passed|Tests:\s+\d+ passed)/;
const PATH_ARG = ["path", "file_path", "filePath", "file"];
// Shell commands that write files: sed/perl in place, redirection into a file, tee, patch, git apply,
// heredocs, python/node writing with open(..., "w") or writeFileSync.
const BASH_WRITE = /\bsed\s+(-[a-zA-Z]*\s+)*-i|\bperl\s+-[a-z]*i|[^2&]>{1,2}\s*[\w./-]+\.\w+|\btee\b|\bpatch\b|\bgit\s+apply\b|<<\s*['"]?\w+|open\([^)]*['"][wa]\+?['"]|writeFileSync/;

function text(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((b: any) => (b?.type === "text" ? b.text : "")).join("\n");
}

function toolCalls(m: Msg): { name: string; args: Record<string, unknown> }[] {
	if (m.role !== "assistant" || !Array.isArray(m.content)) return [];
	return (m.content as any[]).filter((b) => b?.type === "toolCall").map((b) => ({ name: b.name, args: b.arguments ?? {} }));
}

function pathOf(args: Record<string, unknown>): string | undefined {
	for (const k of PATH_ARG) if (typeof args[k] === "string") return args[k] as string;
	return undefined;
}

/** Rough prompt size: last reported prompt tokens plus ~4 chars/token for anything newer. */
export function prefixTokens(messages: readonly Msg[]): number {
	let lastIdx = -1;
	let base = 0;
	messages.forEach((m, i) => {
		if (m.role === "assistant" && m.usage && (m.usage.input || m.usage.cacheRead)) {
			lastIdx = i;
			base = (m.usage.input ?? 0) + (m.usage.cacheRead ?? 0) + (m.usage.cacheWrite ?? 0) + (m.usage.output ?? 0);
		}
	});
	let chars = 0;
	for (const m of messages.slice(lastIdx + 1)) chars += msgChars(m);
	return base + Math.ceil(chars / 4);
}

/** Characters the provider will see for one message: text, tool-call arguments, tool output.
 *  (JSON.stringify of the whole message doubled the estimate on escaped tool output: a dev run
 *  estimated 32,820 tokens for a prompt the provider counted as 17,008.) */
function msgChars(m: Msg): number {
	const c = m.content;
	if (typeof c === "string") return c.length;
	if (!Array.isArray(c)) return JSON.stringify(m).length; // e.g. system messages with sections
	let n = 0;
	for (const b of c as any[]) {
		if (b?.type === "text") n += (b.text ?? "").length;
		else if (b?.type === "toolCall") n += (b.name ?? "").length + JSON.stringify(b.arguments ?? {}).length;
		else if (b?.type === "thinking") n += (b.thinking ?? "").length;
		else n += JSON.stringify(b).length;
	}
	return n;
}

export function readSignals(messages: readonly Msg[], window: number, stepUpAt: number | null): Signals {
	const lastUser = messages.map((m) => m.role).lastIndexOf("user");
	const userText = lastUser >= 0 ? text(messages[lastUser].content).slice(0, 4000) : "";
	const results = messages.filter((m) => m.role === "toolResult");
	const recent = results.slice(-window);

	const failedCommands = recent.filter((r) => r.toolName === "bash" && r.isError).length;
	const failingTestRuns = recent.filter((r) => r.toolName === "bash" && TEST_FAIL.test(text(r.content))).length;

	// Tests passing after the step-up point.
	let testsPassedSinceStepUp = false;
	if (stepUpAt !== null) {
		let seen = 0;
		for (const m of messages) {
			if (m.role === "assistant") seen++;
			if (seen > stepUpAt && m.role === "toolResult" && m.toolName === "bash" && !m.isError && TEST_PASS.test(text(m.content))) testsPassedSinceStepUp = true;
		}
	}

	const edits = new Map<string, number>();
	const touched = new Set<string>();
	let turnsWithoutProgress = 0;
	let pendingBashWrite = false;
	for (const m of messages) {
		let bashWrites = false;
		for (const c of toolCalls(m)) {
			const p = pathOf(c.args);
			if (p) touched.add(p);
			if ((c.name === "edit" || c.name === "write") && p) edits.set(p, (edits.get(p) ?? 0) + 1);
			if (c.name === "bash" && typeof c.args.command === "string" && BASH_WRITE.test(c.args.command)) bashWrites = true;
		}
		if (m.role === "assistant") turnsWithoutProgress++;
		if (bashWrites) pendingBashWrite = true;
		// Progress = a successful edit, write or delegated sub-task (the child edits files itself),
		// or a successful shell command that writes a file (many models edit with sed or heredocs).
		if (m.role === "toolResult" && !m.isError) {
			if (m.toolName === "edit" || m.toolName === "write" || m.toolName === "delegate_subtask") turnsWithoutProgress = 0;
			if (m.toolName === "bash" && pendingBashWrite) turnsWithoutProgress = 0;
		}
		if (m.role === "toolResult" && m.toolName === "bash") pendingBashWrite = false;
		if (m.role === "user") turnsWithoutProgress = 0;
	}

	return {
		callIndex: messages.filter((m) => m.role === "assistant").length,
		userText,
		failedCommands,
		failingTestRuns,
		testsPassedSinceStepUp,
		maxSameFileEdits: Math.max(0, ...edits.values()),
		turnsWithoutProgress,
		touchedPaths: [...touched].slice(-50),
		prefixTokens: prefixTokens(messages),
	};
}
