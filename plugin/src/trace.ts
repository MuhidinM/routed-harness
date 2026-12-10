// Decision records: one JSONL line per decision, written when the call's usage is known.
// Receipts: one JSON file per task. Both go under ROUTER_TRACE_DIR (default <cwd>/.router).

import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Decision } from "./types.ts";

export class TraceWriter {
	readonly dir: string;
	readonly file: string;
	readonly recent: Decision[] = [];

	constructor(dir: string, task: string) {
		this.dir = dir;
		mkdirSync(dir, { recursive: true });
		this.file = join(dir, `${task.replace(/[^\w.-]+/g, "_")}.decisions.jsonl`);
	}

	write(d: Decision | Record<string, unknown>): void {
		appendFileSync(this.file, JSON.stringify(d) + "\n");
		if ("rule" in d) {
			this.recent.push(d as Decision);
			if (this.recent.length > 50) this.recent.shift();
		}
	}

	receipt(task: string, r: Record<string, unknown>): string {
		const f = join(this.dir, `${task.replace(/[^\w.-]+/g, "_")}.receipt.json`);
		writeFileSync(f, JSON.stringify(r, null, 2));
		return f;
	}
}
