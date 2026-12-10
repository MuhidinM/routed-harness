// Test: does pi.setModel() called during an agent run take effect at the next LLM call?
// Start pinned on OpenRouter's Nemotron; after the first tool result, switch to NVIDIA's Nemotron.
// Each assistant message records the physical model that answered, so the JSON events show the answer.
//   pi -e tests/setmodel-midrun.ts --mode json --model openrouter/nvidia/nemotron-3-ultra-550b-a55b:free "..."

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	let switched = false;
	pi.on("tool_result", async (_e, ctx) => {
		if (switched) return;
		switched = true;
		const to = ctx.modelRegistry.find("nvidia", "nvidia/nemotron-3-ultra-550b-a55b");
		const ok = to ? await pi.setModel(to) : false;
		console.error(`[setmodel-test] setModel(nvidia) called after first tool result at ${new Date().toISOString()}: ${ok}`);
	});
}
