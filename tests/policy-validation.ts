// Policy 0.5.1 checks every key the router reads when it loads the policy file (plugin/src/validate.ts).
// The shipped file must pass; each broken copy must be refused with a message that names the key.
// No model calls.
//   node --experimental-strip-types --no-warnings tests/policy-validation.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validatePolicy } from "../plugin/src/validate.ts";

const shipped = JSON.parse(readFileSync(join(import.meta.dirname, "..", "policy", "routing-policy.json"), "utf8"));
const copy = () => JSON.parse(JSON.stringify(shipped));
const rows: Record<string, unknown>[] = [];

const ok = validatePolicy(shipped);
rows.push({ case: "the shipped policy file", pass: ok.length === 0, problems: ok });

const cases: [string, (p: any) => void, RegExp][] = [
	["floor minTier renamed (KNOWN_GAPS 35)", (p) => { p.floors[0].minTeir = p.floors[0].minTier; delete p.floors[0].minTier; }, /floors\[0\]\.minTeir is not a key|floors\[0\]\.minTier must be/],
	["floors list missing", (p) => delete p.floors, /floors is missing/],
	["floor pattern is not a regular expression", (p) => (p.floors[0].pathPattern = "(payments"), /pathPattern is not a valid regular expression/],
	["floor asks for a tier no model has", (p) => (p.floors[0].minTier = 3), /no model in the pool has that tier/],
	["fallback names a model that does not exist", (p) => (p.models.strong.fallback = "strong-bakup"), /fallback "strong-bakup" is not a model key/],
	["price given as text", (p) => (p.models.cheap.pricePerMTok.input = "0.05"), /pricePerMTok\.input must be a number/],
	["tier is not a whole number", (p) => (p.models.cheap.tier = 1.5), /models\.cheap\.tier must be a whole number/],
	["pinned model is not top tier (routing off would skip floors)", (p) => (p.pinnedModel = "cheap"), /pinnedModel "cheap" must be a top-tier model/],
	["step-up threshold missing", (p) => delete p.stepUp.sameFileEdits, /stepUp\.sameFileEdits must be/],
	["engine confidence above 1", (p) => (p.stepUp.minEngineConfidence = 6), /minEngineConfidence must be a number from 0 to 1/],
	["misspelt top-level key", (p) => { p.noSwich = p.noSwitch; delete p.noSwitch; }, /policy\.noSwich is not a key|noSwitch is missing/],
	["backoff list empty", (p) => (p.errors["429"].backoffSec = []), /errors\.429\.backoffSec must be a non-empty list/],
	["cost ceiling zero", (p) => (p.costCeilingPerTaskUsd = 0), /costCeilingPerTaskUsd must be a number above 0/],
	["sub-task model unknown", (p) => (p.subtasks.defaultModel = "tiny"), /subtasks\.defaultModel "tiny" is not a model key/],
];
for (const [name, broken, expect] of cases) {
	const p = copy();
	broken(p);
	const problems = validatePolicy(p);
	rows.push({ case: name, pass: problems.some((m) => expect.test(m)), problems: problems.slice(0, 3) });
}

for (const r of rows) console.log(JSON.stringify(r));
const failed = rows.filter((r) => !r.pass).length;
console.log(JSON.stringify({ total: rows.length, failed }));
process.exit(failed ? 1 : 0);
