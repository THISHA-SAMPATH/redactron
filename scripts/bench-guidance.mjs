#!/usr/bin/env node
// Phase 21: run the frozen guidance evaluation and write benchmarks/guidance/results/<label>.json.
// Usage: npm run bench:guidance -- <label> [--report-only]
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";

const repo = resolve(fileURLToPath(new URL("../", import.meta.url)));
const label = process.argv.slice(2).find(arg => !arg.startsWith("--")) || "latest";
if (!/^[\w.-]{1,60}$/.test(label)) {
  console.error("The label may use letters, digits, '.', '_' and '-' only.");
  process.exit(2);
}
const env = { ...process.env, GUIDANCE_LABEL: label, ...(process.argv.includes("--report-only") ? { GUIDANCE_REPORT_ONLY: "1" } : {}) };
const run = spawnSync(process.execPath, [join(repo, "node_modules", "vitest", "vitest.mjs"), "run", "tests/guidanceEval.test.js"], { cwd: repo, env, stdio: "inherit" });
console.log(`report: benchmarks/guidance/results/${label}.json`);
process.exit(run.status ?? 1);
