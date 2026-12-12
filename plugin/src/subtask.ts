// Second routing level: a sub-task handed to a fresh Pi process with a written spec, not the
// parent's history. The child starts with a cold cache, so this is the cheap moment to change model.
// Process handling follows Pi's examples/extensions/subagent (MIT); the spec and routing are ours.

import { spawn } from "node:child_process";

export interface ChildResult {
	text: string;
	exitCode: number | null;
	calls: { model: string; provider: string; usage: { input: number; cacheRead: number; cacheWrite: number; output: number }; stopReason?: string }[];
	error?: string;
}

export function buildSpec(goal: string, context: string, files: string[], done: string, maxChars: number): string {
	const spec = [
		"You are doing one sub-task for a coding agent. You do not see its conversation; this spec is all you get.",
		`## Goal\n${goal}`,
		`## What the parent already knows\n${context || "(nothing beyond the goal)"}`,
		files.length ? `## Files to start from\n${files.map((f) => `- ${f}`).join("\n")}` : "",
		`## Done when\n${done || "the goal is met; reply with a short summary of what you changed and what you checked."}`,
		"Work only on this goal. Reply with: what you changed, what you ran, what is still open.",
	].filter(Boolean).join("\n\n");
	return spec.slice(0, maxChars);
}

export function runChild(cwd: string, model: string, spec: string, signal?: AbortSignal, timeoutMs = 15 * 60_000, env: Record<string, string> = {}): Promise<ChildResult> {
	return new Promise((resolve) => {
		const out: ChildResult = { text: "", exitCode: null, calls: [] };
		const proc = spawn("pi", ["--mode", "json", "-p", "--no-session", ...(env.ROUTER_EXTENSION ? ["--extension", env.ROUTER_EXTENSION] : []), "--model", model, spec], { // 0.5.1: the child loads the plugin for its floor guard
			cwd,
			env: { ...process.env, ROUTER_CHILD: "1", ...env }, // 0.5.1: plus the child's tier and the policy path, for its floor guard
			stdio: ["ignore", "pipe", "pipe"],
		});
		let buf = "";
		let err = "";
		const timer = setTimeout(() => proc.kill("SIGTERM"), timeoutMs);
		signal?.addEventListener("abort", () => proc.kill("SIGTERM"));
		proc.stdout.on("data", (d) => {
			buf += d.toString();
			let i;
			while ((i = buf.indexOf("\n")) >= 0) {
				const line = buf.slice(0, i);
				buf = buf.slice(i + 1);
				try {
					const e = JSON.parse(line);
					if (e.type === "message_end" && e.message?.role === "assistant") {
						const m = e.message;
						const u = m.usage ?? {};
						out.calls.push({ model: m.model, provider: m.provider, usage: { input: u.input ?? 0, cacheRead: u.cacheRead ?? 0, cacheWrite: u.cacheWrite ?? 0, output: u.output ?? 0 }, stopReason: m.stopReason });
						const t = (m.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
						if (t) out.text = t;
					}
				} catch {
					/* non-JSON line */
				}
			}
		});
		proc.stderr.on("data", (d) => (err += d.toString()));
		proc.on("close", (code) => {
			clearTimeout(timer);
			out.exitCode = code;
			if (code !== 0) out.error = err.slice(-500);
			resolve(out);
		});
		proc.on("error", (e) => {
			clearTimeout(timer);
			out.error = e.message;
			resolve(out);
		});
	});
}
