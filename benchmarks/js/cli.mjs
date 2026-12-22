#!/usr/bin/env node
// Redactron benchmark v2 CLI.
//   node benchmarks/js/cli.mjs corpus                              -> benchmarks/data/corpus_v2.jsonl (+ manifest)
//   node benchmarks/js/cli.mjs redactron [--redaction <file>] [--label <name>]
//                                                                  -> benchmarks/results/v2/predictions_redactron_<label>.json
//   (python) benchmarks/presidio/run_presidio.py                   -> benchmarks/results/v2/predictions_presidio_<model>.json
//   node benchmarks/js/cli.mjs ablation                            -> one predictions file per benchmarks/ablation/phase2/*.js + current
//   node benchmarks/js/cli.mjs report                              -> benchmarks/results/v2/report.json + BENCHMARK_V2.md
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { cpus, platform, release } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { generateCorpus, corpusManifest, DEFAULT_SEED } from "./corpus.mjs";
import { canonicalize, score, latencySummary } from "./scoring.mjs";
import { renderMarkdown } from "./report.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const CORPUS = path.join(ROOT, "benchmarks/data/corpus_v2.jsonl"), MANIFEST = path.join(ROOT, "benchmarks/data/corpus_v2.manifest.json");
const OUT = path.join(ROOT, "benchmarks/results/v2");
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const sha256 = buf => createHash("sha256").update(buf).digest("hex");
export const loadCorpus = async (file = CORPUS) => (await readFile(file, "utf8")).split("\n").filter(Boolean).map(line => JSON.parse(line));
export const loadLabelMap = async () => JSON.parse(await readFile(path.join(ROOT, "benchmarks/js/labelMap.json"), "utf8"));

// Loads the shipped classic script exactly as the content script does (no window → globalThis scope).
export async function loadRedactron(file = path.join(ROOT, "src/redaction.js")) {
  const source = await readFile(file);
  const context = {};
  runInNewContext(source.toString("utf8"), context, { filename: file });
  if (typeof context.Redactron?.redactText !== "function") throw new Error(`${file} did not expose Redactron.redactText`);
  return { api: context.Redactron, sha256: sha256(source), file: path.relative(ROOT, file).replaceAll("\\", "/") };
}

export function runRedactronArm(api, rows, { warmupPasses = 2, profile } = {}) {
  const options = profile ? { profile } : {};
  for (let p = 0; p < warmupPasses; p++) for (const row of rows) api.redactText(row.text, {}, [], options);
  return rows.map(row => {
    const t0 = performance.now(); const result = api.redactText(row.text, {}, [], options); const ms = performance.now() - t0;
    return { case_id: row.case_id, latency_ms: ms, unverified: result.verified === false || result.redacted === "[REDACTED_UNVERIFIED]", predictions: result.hits.map(h => ({ start: h.start, end: h.end, label: h.type })) };
  });
}

async function cmdCorpus() {
  const seed = Number(arg("seed", DEFAULT_SEED)), rows = generateCorpus({ seed });
  await mkdir(path.dirname(CORPUS), { recursive: true });
  const body = rows.map(r => JSON.stringify(r)).join("\n") + "\n";
  await writeFile(CORPUS, body, "utf8");
  const manifest = { ...corpusManifest(rows, seed), sha256: sha256(body), generator: "benchmarks/js/corpus.mjs" };
  await writeFile(MANIFEST, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  console.log(JSON.stringify({ records: rows.length, sha256: manifest.sha256, splits: manifest.splits }));
}

async function cmdRedactron(fileArg = arg("redaction"), label = arg("label", "current"), profile = arg("profile")) {
  const rows = await loadCorpus();
  const { api, sha256: codeHash, file } = await loadRedactron(fileArg ? path.resolve(fileArg) : undefined);
  const records = runRedactronArm(api, rows, { profile });
  const corpusHash = sha256(await readFile(CORPUS, "utf8"));
  await mkdir(OUT, { recursive: true });
  const payload = { arm: `redactron_rules_${label}`, family: "redactron_rules", config: { detector: `src/redaction.js redactText() rules only, no NER spans, profile ${profile || "page (default)"}`, file, sha256: codeHash }, corpus_sha256: corpusHash, environment: { runtime: `node ${process.version}`, platform: `${platform()} ${release()}`, cpu: cpus()[0]?.model }, records };
  await writeFile(path.join(OUT, `predictions_redactron_${label}.json`), JSON.stringify(payload) + "\n", "utf8");
  console.log(`wrote predictions_redactron_${label}.json (${records.length} records, redaction.js sha256 ${codeHash.slice(0, 12)})`);
}

// Ablation: frozen copies of redaction.js before each rule change (benchmarks/ablation/phase2, phase3)
// + the current file. phase3/0_phase2_final.js is the committed Phase 2 result (commit a851c64).
async function cmdAblation() {
  for (const phase of ["phase2", "phase3"]) {
    const dir = path.join(ROOT, "benchmarks/ablation", phase);
    for (const f of (await readdir(dir)).filter(f => f.endsWith(".js")).sort()) await cmdRedactron(path.join(dir, f), `${phase.replace("phase", "p")}_${f.replace(/\.js$/, "")}`);
  }
  await cmdRedactron(path.join(ROOT, "benchmarks/ablation/phase3/0_phase2_final.js"), "p3_0_phase2_final_goal_profile", "goal");
  await cmdRedactron(undefined, "p3_1_dob_password_page", undefined);
  // The goal profile is what user goals and every worker-side sink use; measured separately.
  await cmdRedactron(undefined, "p3_1_dob_password_goal_profile", "goal");
}

// Rules + model: the shipped redactText() with a GLiNER prediction file's spans (score >= threshold)
// passed as nerSpans, so overlaps are resolved by the extension's own mergeSpans (rules win).
// Latency is the rules step only; model latency is in the model's own prediction file.
// trimLines: cut each model span at its first line break (and trailing whitespace); chosen on dev only.
export function mergeNerArm(api, rows, nerRecords, threshold, { profile, trimLines = false } = {}) {
  const byId = new Map(nerRecords.map(r => [r.case_id, r]));
  const options = profile ? { profile } : {};
  return rows.map(row => {
    const ner = byId.get(row.case_id);
    if (!ner || ner.skipped) throw new Error(`no model predictions for ${row.case_id}`);
    const spans = ner.predictions.filter(p => p.score >= threshold).map(p => {
      let end = p.end;
      if (trimLines) { const nl = row.text.slice(p.start, p.end).search(/[\r\n]/); if (nl >= 0) end = p.start + nl; while (end > p.start && /\s/.test(row.text[end - 1])) end--; }
      return { start: p.start, end, type: p.label, score: p.score };
    }).filter(span => span.end > span.start);
    const t0 = performance.now(); const result = api.redactText(row.text, {}, spans, options); const ms = performance.now() - t0;
    return { case_id: row.case_id, latency_ms: ms, unverified: !result.verified, predictions: result.hits.map(h => ({ start: h.start, end: h.end, label: h.type, source: h.source })) };
  });
}

async function cmdNerMerge() {
  const nerFile = arg("ner"), threshold = Number(arg("threshold")), label = arg("label"), trimLines = process.argv.includes("--trim-lines");
  if (!nerFile || !(threshold > 0) || !label) { console.error("usage: cli.mjs ner-merge --ner predictions_gliner_X.json --threshold 0.5 --label name"); process.exit(2); }
  const rows = await loadCorpus(), ner = JSON.parse(await readFile(path.resolve(nerFile), "utf8"));
  const { api, sha256: codeHash, file } = await loadRedactron();
  const corpusHash = createHash("sha256").update(await readFile(CORPUS)).digest("hex");
  if (ner.corpus_sha256 !== corpusHash) throw new Error("model predictions were made on a different corpus");
  const payload = { arm: `redactron_rules_ner_${label}`, family: "redactron_rules_ner", config: { detector: `src/redaction.js redactText() with ${ner.arm} spans score >= ${threshold}${trimLines ? ", cut at first line break" : ""} as nerSpans`, file, sha256: codeHash, model_config: ner.config.detector }, corpus_sha256: corpusHash, environment: { runtime: `node ${process.version}` }, records: mergeNerArm(api, rows, ner.records, threshold, { trimLines }) };
  await writeFile(path.join(OUT, `predictions_redactron_rules_ner_${label}.json`), JSON.stringify(payload) + "\n");
  console.log(`wrote predictions_redactron_rules_ner_${label}.json`);
}

export async function buildReport(rows, armPayloads, labelMap) {
  const categories = labelMap.canonical_categories, arms = {};
  for (const payload of armPayloads) {
    const family = labelMap.arms[payload.family]; if (!family) throw new Error(`no label map for ${payload.family}`);
    const byId = new Map(payload.records.map(r => [r.case_id, { ...r, predictions: canonicalize(r.predictions, family.map) }]));
    arms[payload.arm] = { family: payload.family, config: payload.config, environment: payload.environment, corpus_sha256: payload.corpus_sha256, unsupported: family.unsupported, metrics: score(rows, byId, { categories }), latency: { all: latencySummary(payload.records.map(r => r.latency_ms)) } };
  }
  return arms;
}

async function cmdReport() {
  const rows = await loadCorpus(), labelMap = await loadLabelMap(), manifest = JSON.parse(await readFile(MANIFEST, "utf8"));
  const files = (await readdir(OUT)).filter(f => /^predictions_.*\.json$/.test(f)).sort();
  const payloads = await Promise.all(files.map(async f => JSON.parse(await readFile(path.join(OUT, f), "utf8"))));
  for (const p of payloads) if (p.corpus_sha256 !== manifest.sha256) throw new Error(`${p.arm} was run on a different corpus (${p.corpus_sha256?.slice(0, 12)} vs ${manifest.sha256.slice(0, 12)}); rerun it`);
  const report = { generated_by: "benchmarks/js/cli.mjs report", corpus: manifest, label_map: labelMap, arms: await buildReport(rows, payloads, labelMap) };
  await writeFile(path.join(OUT, "report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  await writeFile(path.join(OUT, "BENCHMARK_V2.md"), renderMarkdown(report), "utf8");
  console.log(`report over ${payloads.length} arm(s): ${Object.keys(report.arms).join(", ")}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2];
  const run = { corpus: cmdCorpus, redactron: () => cmdRedactron(), ablation: cmdAblation, "ner-merge": cmdNerMerge, report: cmdReport }[cmd];
  if (!run) { console.error("usage: cli.mjs corpus | redactron [--redaction file] [--label name] | ablation | report"); process.exit(2); }
  await run();
}
