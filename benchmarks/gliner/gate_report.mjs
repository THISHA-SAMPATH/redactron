// Phase 3 step 1 gate report: test split only, same scorer as benchmark v2.
// Compares the shipped rules (page profile) with rules + GLiNER PERSON/ADDRESS spans merged by the
// shipped mergeSpans, at the configuration fixed on dev (docs/research/PHASE3_PREREGISTRATION.md).
// Usage: node benchmarks/gliner/gate_report.mjs [--latency name=file.json ...]
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadCorpus, loadRedactron, runRedactronArm, mergeNerArm, loadLabelMap } from "../js/cli.mjs";
import { canonicalize, score } from "../js/scoring.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIR = path.join(ROOT, "benchmarks/results/phase3_step1");
const CONFIGS = [
  { name: "multi_pii_v1_int8", file: "predictions_gliner_multi_pii_v1_int8.json", threshold: 0.2, trimLines: true },
  { name: "pii_small_v1_int8", file: "predictions_gliner_pii_small_v1_int8.json", threshold: 0.8, trimLines: true },
];
const rows = (await loadCorpus()).filter(r => r.split === "test");
const lm = await loadLabelMap(), { api, sha256 } = await loadRedactron(), cats = lm.canonical_categories;
const evaluate = (records, map) => score(rows, new Map(records.map(r => [r.case_id, { ...r, predictions: canonicalize(r.predictions, map) }])), { categories: cats, splits: ["test"] }).test;
const pct = x => (x === null || x === undefined ? "n/a" : (x * 100).toFixed(1));
const arms = { rules_only: evaluate(runRedactronArm(api, rows, { warmupPasses: 0 }), lm.arms.redactron_rules.map) };
const modelLatency = {};
for (const c of CONFIGS) {
  const ner = JSON.parse(await readFile(path.join(DIR, c.file), "utf8"));
  const tested = ner.records.filter(r => !r.skipped);
  arms[`rules+${c.name}`] = evaluate(mergeNerArm(api, rows, tested, c.threshold, { trimLines: c.trimLines }), lm.arms.redactron_rules_ner.map);
  const lat = tested.map(r => r.latency_ms).sort((a, b) => a - b);
  modelLatency[c.name] = { runtime: ner.config.detector, p50_ms: +lat[Math.floor(lat.length * 0.5)].toFixed(1), p95_ms: +lat[Math.floor(lat.length * 0.95)].toFixed(1) };
}
const lines = ["# Phase 3 step 1 — GLiNER feasibility, test split", "", `Rules: src/redaction.js sha256 ${sha256.slice(0, 12)}, page profile. Model configurations were fixed on dev before this run.`, "",
  "| Arm | PERSON exact P / R / F1 | ADDRESS overlap P / R / F1 | ADDRESS exact F1 | Micro exact F1 | Hard-negative FPR |", "|---|---|---|---|---|---|"];
for (const [name, m] of Object.entries(arms)) {
  const p = m.categories.PERSON.exact, a = m.categories.ADDRESS.overlap;
  lines.push(`| ${name} | ${pct(p.precision)} / ${pct(p.recall)} / ${pct(p.f1)} (${p.tp}/${p.fp}/${p.fn}) | ${pct(a.precision)} / ${pct(a.recall)} / ${pct(a.f1)} (${a.tp}/${a.fp}/${a.fn}) | ${pct(m.categories.ADDRESS.exact.f1)} | ${pct(m.micro.exact.f1)} | ${m.hard_negatives.flagged}/${m.hard_negatives.records} |`);
}
lines.push("", "Model latency in Python onnxruntime CPU, 1 thread, whole predict_entities call (tokenise + graph + decode):", "");
for (const [k, v] of Object.entries(modelLatency)) lines.push(`- ${k}: p50 ${v.p50_ms} ms, p95 ${v.p95_ms} ms`);
await writeFile(path.join(DIR, "STEP1_TEST.md"), lines.join("\n") + "\n");
await writeFile(path.join(DIR, "step1_test.json"), JSON.stringify({ rules_sha256: sha256, configs: CONFIGS, arms, modelLatency }, null, 1) + "\n");
console.log(lines.join("\n"));
