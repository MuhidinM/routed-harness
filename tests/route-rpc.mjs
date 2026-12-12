// Drives a real Pi session in RPC mode to record what /route, /route off, /route on and
// ROUTER_OFF=1 actually print and do. Runs inside the pinned Pi container:
//   node /repo/tests/route-rpc.mjs <out.jsonl> <script> -- <pi args...>
// <script> is "commands" (routing on, then /route off and back on) or "off" (start with ROUTER_OFF=1).
// Logs every prompt sent, every notify the plugin shows, and the model that answered each call.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { appendFileSync } from "node:fs";

const [out, script, sep, ...piArgs] = process.argv.slice(2);
if (!out || !script || sep !== "--") throw new Error("usage: route-rpc.mjs <out.jsonl> commands|off -- <pi args>");
const pi = spawn("/repo/scripts/pi-in-container.sh", ["--mode", "rpc", ...piArgs], { stdio: ["pipe", "pipe", "inherit"], env: process.env });
const log = (o) => appendFileSync(out, JSON.stringify({ ts: new Date().toISOString(), ...o }) + "\n");
const waiters = [];
createInterface({ input: pi.stdout }).on("line", (line) => {
	let e;
	try { e = JSON.parse(line); } catch { return; }
	if (e.type === "extension_ui_request" && e.method === "notify") log({ event: "notify", message: e.message });
	if (e.type === "message_end" && e.message?.role === "assistant") {
		const m = e.message;
		log({ event: "assistant", provider: m.provider, model: m.model, stopReason: m.stopReason, usage: m.usage,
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
async function send(message, runsAgent) {
	const id = `req-${++n}`;
	log({ event: "sent", message });
	const response = waitFor((e) => e.type === "response" && e.id === id);
	const end = runsAgent ? waitFor((e) => e.type === "agent_end") : null;
	pi.stdin.write(JSON.stringify({ id, type: "prompt", message }) + "\n");
	const r = await response;
	log({ event: "response", success: r.success, disposition: r.data?.disposition, error: r.error });
	if (end) await end;
	await pause(1500); // let a command's notify arrive
}

if (script === "commands") {
	await send("Create a file hello.txt containing the word hi, then show it with cat. Reply in one short sentence.", true);
	await send("/route", false);
	await send("/route off", false);
	await send("Run ls and reply with the file names only.", true);
	await send("/route", false);
	await send("/route on", false);
	await send("Delete hello.txt, then reply done.", true);
	await send("/route 3", false);
} else {
	await send("Create a file hello.txt containing the word hi, then show it with cat. Reply in one short sentence.", true);
	await send("/route", false);
}
pi.stdin.end();
await pause(2000);
pi.kill();
process.exit(0);
