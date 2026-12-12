// Drives a real Pi session in RPC mode through one compaction, with the router on, to see what the
// frozen plugin does around it: which model writes the summary, and how the next call is priced.
// Runs inside the pinned Pi container:
//   node /repo/tests/compaction-rpc.mjs <out.jsonl> -- <pi args...>
// Two agent turns that read a file, then Pi's `compact` command, then one more agent turn.
// keepRecentTokens is set low in the session's project settings so a short session has something to summarise.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const [out, sep, ...piArgs] = process.argv.slice(2);
if (!out || sep !== "--") throw new Error("usage: compaction-rpc.mjs <out.jsonl> -- <pi args>");
const cwd = "/tmp/compaction-session";
mkdirSync(cwd, { recursive: true });
writeFileSync(`${cwd}/notes.txt`, Array.from({ length: 400 }, (_, i) => `line ${i + 1}: the quick brown fox jumps over the lazy dog ${i * 7}`).join("\n") + "\n");
// Our usual Pi settings (docker/pi-settings.json) plus a low keepRecentTokens, in Pi's agent directory.
const agentDir = "/tmp/pi-agent-compaction";
mkdirSync(agentDir, { recursive: true });
writeFileSync(`${agentDir}/settings.json`, JSON.stringify({ ...JSON.parse(readFileSync("/repo/docker/pi-settings.json", "utf8")), compaction: { enabled: true, keepRecentTokens: 800 } }));
writeFileSync(`${agentDir}/models.json`, readFileSync("/repo/docker/pi-models.json", "utf8"));

const pi = spawn("pi", ["--mode", "rpc", ...piArgs], { cwd, stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, PI_CODING_AGENT_DIR: agentDir } });
const log = (o) => appendFileSync(out, JSON.stringify({ ts: new Date().toISOString(), ...o }) + "\n");
const waiters = [];
createInterface({ input: pi.stdout }).on("line", (line) => {
	let e;
	try { e = JSON.parse(line); } catch { return; }
	if (e.type === "extension_ui_request" && e.method === "notify") log({ event: "notify", message: e.message });
	if (/compaction/i.test(e.type ?? "")) log({ event: e.type, reason: e.reason, aborted: e.aborted, willRetry: e.willRetry, error: e.errorMessage ?? e.error });
	if (e.type === "message_end" && e.message?.role === "assistant") {
		const m = e.message;
		log({ event: "assistant", provider: m.provider, model: m.model, stopReason: m.stopReason, usage: m.usage, error: m.errorMessage,
			text: (m.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("").slice(0, 200) });
	}
	for (const w of [...waiters]) if (w.test(e)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(e); }
});
const waitFor = (test, ms = 600_000) => new Promise((resolve, reject) => {
	waiters.push({ test, resolve });
	setTimeout(() => reject(new Error("timed out waiting")), ms);
});
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
async function command(body, runsAgent) {
	const id = `req-${++n}`;
	log({ event: "sent", body });
	const response = waitFor((e) => e.type === "response" && e.id === id);
	const end = runsAgent ? waitFor((e) => e.type === "agent_end") : null;
	pi.stdin.write(JSON.stringify({ id, ...body }) + "\n");
	const r = await response;
	const d = r.data ?? {};
	log({ event: "response", command: r.command, success: r.success, error: r.error,
		compaction: body.type === "compact" ? { tokensBefore: d.tokensBefore, estimatedTokensAfter: d.estimatedTokensAfter, usage: d.usage, summaryChars: d.summary?.length } : undefined });
	if (end) await end;
	await pause(1500);
}

await command({ type: "prompt", message: "Show the first 40 lines of notes.txt with head, then reply with the number in line 40 only." }, true);
await command({ type: "prompt", message: "Now show lines 200 to 240 of notes.txt with sed, then reply with the number in line 240 only." }, true);
await command({ type: "compact" }, false);
await command({ type: "prompt", message: "Without running any tool: which two numbers did you report? Reply in one line." }, true);
pi.stdin.end();
await pause(2000);
pi.kill();
process.exit(0);
