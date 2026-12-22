#!/usr/bin/env node
// Phase 7 evaluation. Never writes into results/v2 or any other locked path (BASELINE_LOCK.json).
//
//   node benchmarks/js/phase7.mjs           -> benchmarks/data/challenge_v1.jsonl (not committed) + manifest,
//                                              benchmarks/results/phase7/report.json + PHASE7_REPORT.md
//
// Evidence classes are kept apart in the output and must never be merged:
//   1. synthetic benchmark   corpus v2 (re-scored from the locked prediction files) and challenge v1
//   2. external benchmark    none run yet (see docs/research/PHASE7_PREREGISTRATION.md)
//   3. manual adversarial    benchmarks/data/manual_adversarial_v1.json, reported per case
//   4. real-world deployment none: the extension has collected no field data and has no telemetry
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { cpus, platform, release } from "node:os";
import path from "node:path";
import { loadCorpus, loadLabelMap, loadRedactron, runRedactronArm } from "./cli.mjs";
import { evaluate, entityCoverage } from "./extended.mjs";
import { verifyLock } from "./baseline_lock.mjs";
import { generateChallenge, challengeManifest } from "../challenge/generate.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const OUT = path.join(ROOT, "benchmarks/results/phase7");
const CHALLENGE = path.join(ROOT, "benchmarks/data/challenge_v1.jsonl"), CHALLENGE_MANIFEST = path.join(ROOT, "benchmarks/data/challenge_v1.manifest.json");
const MANUAL = path.join(ROOT, "benchmarks/data/manual_adversarial_v1.json");
const sha256 = text => createHash("sha256").update(text).digest("hex");
const readJson = async rel => { try { return JSON.parse(await readFile(path.join(ROOT, rel), "utf8")); } catch { return null; } };

// ---------- manual adversarial set ----------
function synthSecrets() {
  let seed = 99; const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const s = (alphabet, n) => Array.from({ length: n }, () => alphabet[Math.floor(next() * alphabet.length)]).join("");
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789", B64 = A + "+/";
  const b64url = obj => Buffer.from(JSON.stringify(obj)).toString("base64url");
  return {
    GHP: `ghp_${s(A, 36)}`, AKIA: `AKIA${s("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", 16)}`,
    JWT: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: "synthetic-0001", iat: 1700000000 })}.${s(A + "-_", 43)}`,
    PEM: `-----BEGIN PRIVATE KEY-----\n${Array.from({ length: 4 }, () => s(B64, 64)).join("\n")}\n-----END PRIVATE KEY-----`,
  };
}
export function parseManual(cases, secrets = synthSecrets()) {
  return cases.map(c => {
    const raw = c.text.replace(/\{\{(\w+)\}\}/g, (_, k) => { if (!(k in secrets)) throw new Error(`unknown placeholder ${k}`); return secrets[k]; });
    let text = "", entities = [], i = 0;
    const re = /⟦([A-Z_]+)\|([\s\S]*?)⟧/g; let m;
    while ((m = re.exec(raw))) { text += raw.slice(i, m.index); entities.push({ label: m[1], start: text.length, end: text.length + m[2].length }); text += m[2]; i = m.index + m[0].length; }
    text += raw.slice(i);
    return { case_id: c.id, split: "manual", probe: c.probe, kind: entities.length ? (entities.length > 1 ? "multi" : "positive") : "negative", category: entities.length ? entities.map(e => e.label).join("+") : `manual:${c.id}`, text, entities };
  });
}

// ---------- resource measurements ----------
async function memoryProbe(file, corpusFile, profile) {
  const run = spawnSync(process.execPath, ["--expose-gc", fileURLToPath(import.meta.url), "--memory-probe", file, corpusFile, profile || "page"], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`memory probe failed: ${run.stderr}`);
  return JSON.parse(run.stdout.trim().split("\n").at(-1));
}
async function memoryProbeChild([file, corpusFile, profile]) {
  const { runInNewContext } = await import("node:vm");
  const rows = (await readFile(corpusFile, "utf8")).split("\n").filter(Boolean).map(l => JSON.parse(l)), source = await readFile(file, "utf8");
  const heap = () => { global.gc(); global.gc(); return process.memoryUsage().heapUsed; };
  const h0 = heap(), ctx = {}; runInNewContext(source, ctx); const h1 = heap();
  let peak = 0; rows.forEach((r, i) => { ctx.Redactron.redactText(r.text, {}, [], { profile }); if (i % 25 === 0) peak = Math.max(peak, process.memoryUsage().heapUsed - h0); });
  const h2 = heap();
  console.log(JSON.stringify({ detector_heap_after_load_bytes: h1 - h0, heap_retained_after_run_bytes: h2 - h0, peak_heap_during_run_bytes: peak, records: rows.length }));
}

// ---------- external benchmark (aggregates committed by benchmarks/external/run_nemotron.mjs) ----------
async function externalEvidence(detector) {
  const result = await readJson("benchmarks/results/phase7/external_nemotron_pii.json"), manifest = await readJson("benchmarks/external/nemotron_pii.manifest.json");
  if (!result || !manifest) return { status: "not run", note: "No external dataset has been evaluated." };
  if (result.converted_sha256 !== manifest.converted_sha256) throw new Error("external result was produced from a different conversion than the committed manifest");
  return { status: result.detector.sha256 === detector.sha256 ? "run" : "run with an older detector", manifest: { dataset: manifest.dataset, revision: manifest.revision, licence: manifest.licence, source_sha256: manifest.source_sha256, records: manifest.records, excluded: manifest.excluded, kinds: manifest.kinds }, result };
}

// ---------- main ----------
async function main() {
  const lock = await verifyLock();
  if (!lock.ok) throw new Error(`historical baseline changed (${[...lock.changed, ...lock.missing].join(", ")}); refusing to report`);
  const labelMap = await loadLabelMap();
  const report = { generated_by: "benchmarks/js/phase7.mjs", date: new Date().toISOString().slice(0, 10), baseline_lock: { ok: true, files: lock.files }, environment: { node: process.version, platform: `${platform()} ${release()}`, cpu: cpus()[0]?.model }, evidence: {} };

  // 1a. corpus v2: re-score the LOCKED prediction files with the extra metrics (no detector rerun).
  const v2rows = await loadCorpus(), v2manifest = await readJson("benchmarks/data/corpus_v2.manifest.json");
  if (sha256(v2rows.map(r => JSON.stringify(r)).join("\n") + "\n") !== v2manifest.sha256) throw new Error("corpus_v2.jsonl does not match its manifest; run npm run bench:corpus");
  const v2arms = {};
  for (const [name, file] of [["Presidio 2.2.366 + en_core_web_lg", "predictions_presidio_en_core_web_lg.json"], ["Redactron rules, page profile (shipped, Phase 3 step 0)", "predictions_redactron_p3_1_dob_password_page.json"], ["Redactron rules, goal profile (shipped, Phase 3 step 0)", "predictions_redactron_p3_1_dob_password_goal_profile.json"]]) {
    const payload = await readJson(`benchmarks/results/v2/${file}`);
    v2arms[name] = { source: `benchmarks/results/v2/${file}`, family: payload.family, unsupported: labelMap.arms[payload.family].unsupported, test: evaluate(v2rows.filter(r => r.split === "test"), payload.records, labelMap, payload.family, { splits: ["test"] }).test };
  }

  // 1b. challenge v1: generated here, run with the current shipped detector.
  const challenge = generateChallenge(), body = challenge.map(r => JSON.stringify(r)).join("\n") + "\n";
  const manifest = { ...challengeManifest(challenge), sha256: sha256(body), generator: "benchmarks/challenge/generate.mjs" };
  await writeFile(CHALLENGE, body, "utf8");
  await writeFile(CHALLENGE_MANIFEST, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  const detector = await loadRedactron(), challengeArms = {}, familyBreakdown = {};
  for (const profile of ["page", "goal"]) {
    const records = runRedactronArm(detector.api, challenge, { profile });
    challengeArms[profile] = evaluate(challenge, records, labelMap, "redactron_rules", { splits: ["dev", "test"] });
    familyBreakdown[profile] = {};
    for (const family of Object.keys(manifest.families)) {
      const rows = challenge.filter(r => r.family === family);
      familyBreakdown[profile][family] = evaluate(rows, records.filter(r => rows.some(x => x.case_id === r.case_id)), labelMap, "redactron_rules", { splits: ["dev", "test"] });
    }
  }

  // 3. manual adversarial, per case.
  const manual = parseManual((await readJson("benchmarks/data/manual_adversarial_v1.json")).cases), manualOut = {};
  for (const profile of ["page", "goal"]) {
    const records = runRedactronArm(detector.api, manual, { profile });
    manualOut[profile] = manual.map((row, i) => {
      const preds = records[i].predictions, cover = entityCoverage(row.text, row.entities, preds);
      return { id: row.case_id, probe: row.probe, gold: row.entities.map(e => e.label), predicted: preds.map(p => p.label),
        outcome: row.entities.length ? (cover.every(c => c.leaked === 0) ? "protected" : cover.every(c => c.leaked === c.chars) ? "missed" : "partly leaked") : (preds.length ? "false alarm" : "clean") };
    });
  }

  // Resources: latency comes from the runs above; memory from a clean child process; model size from artifacts.
  const memory = await memoryProbe(path.join(ROOT, "src/redaction.js"), CHALLENGE, "page");
  const sizes = { "Redactron rules (src/redaction.js, shipped)": { bytes: (await stat(path.join(ROOT, "src/redaction.js"))).size, source: "measured" } };
  for (const [name, rel] of [["GLiNER multi_pii-v1 INT8 (Phase 3 step 1, not shipped)", "benchmarks/results/phase3_step1/ortweb_latency_multi_pii_v1_int8.json"], ["GLiNER pii-small-v1.0 INT8 (Phase 3 step 1, not shipped)", "benchmarks/results/phase3_step1/ortweb_latency_pii_small_v1_int8.json"]]) { const j = await readJson(rel); if (j?.model_bytes) sizes[name] = { bytes: j.model_bytes, source: rel }; }
  for (const m of ["distilbert_base_cased", "ettin_encoder_32m", "ettin_encoder_17m"]) { const rel = `benchmarks/results/phase3_step2b/export_${m}.json`, j = await readJson(rel); if (j?.runtime_total_bytes) sizes[`${m} INT8 runtime files (Phase 3 step 2B, NO-GO, not shipped)`] = { bytes: j.runtime_total_bytes, source: rel }; }
  sizes["Presidio + en_core_web_lg"] = { bytes: null, source: "not measured in this repository (Python reference arm)" };
  const tokenizer = { "Redactron rules": "not applicable: the shipped detector has no tokenizer" };
  for (const m of ["distilbert", "ettin"]) { const rel = `benchmarks/results/phase3_step2b/tokenizer_parity_${m}.json`, j = await readJson(rel); if (j) tokenizer[`${j.model} (browser JS vs Python reference, Phase 3 step 2B)`] = { source: rel, sets: Object.fromEntries(Object.entries(j.sets).map(([k, v]) => [k, { texts: v.texts, mismatched: v.mismatched, mismatch_rate: v.mismatch_rate }])) }; }

  report.evidence = {
    "1_synthetic": { corpus_v2: { manifest_sha256: v2manifest.sha256, note: "Re-scored from the locked v2 prediction files; nothing was rerun or rewritten.", arms: v2arms },
      challenge_v1: { manifest, detector: { file: detector.file, sha256: detector.sha256 }, arms: challengeArms, families: familyBreakdown } },
    "2_external": await externalEvidence(detector),
    "3_manual_adversarial": { version: "manual-adversarial-1.0.0", cases: manual.length, per_case: manualOut },
    "4_real_world": { status: "none", note: "The extension has no telemetry and no field study has been run. No statement in this report is deployment evidence." },
  };
  report.resources = { memory_page_profile: memory, model_size: sizes, tokenizer_disagreement: tokenizer };
  await mkdir(OUT, { recursive: true });
  await writeFile(path.join(OUT, "report.json"), JSON.stringify(report, null, 2) + "\n");
  await writeFile(path.join(OUT, "PHASE7_REPORT.md"), render(report));
  console.log(`phase7 report: challenge ${manifest.records} records (sha ${manifest.sha256.slice(0, 12)}), manual ${manual.length} cases`);
}

// ---------- markdown ----------
const pct = v => (v === null || v === undefined ? "—" : `${(100 * v).toFixed(1)}`);
const kb = b => (b === null ? "not measured" : b < 1e6 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`);
function armRow(name, m) { return `| ${name} | ${pct(m.exact.precision)} | ${pct(m.exact.recall)} | ${pct(m.exact.f1)} | ${pct(m.overlap.f1)} | ${pct(m.fnr_exact)} | ${pct(m.record_fpr)} (${m.hard_negative_flagged}/${m.hard_negative_records}) | ${m.false_alarms.per_100_records?.toFixed(1) ?? "—"} | ${pct(m.leakage.entity_leak_rate)} | ${pct(m.leakage.entity_exposed_rate)} | ${pct(m.leakage.char_leak_rate)} | ${pct(m.leakage.record_leak_rate)} | ${m.latency.p50_ms?.toFixed(3)} / ${m.latency.p95_ms?.toFixed(3)} |`; }
const HEAD = "| Arm | Exact P | Exact R | Exact F1 | Overlap F1 | FNR (exact) | Hard-neg record FPR | False alarms /100 neg | Entity leak | Entity fully exposed | Char leak | Record leak | p50 / p95 ms |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|";
function categoryTable(cats) { return "| Category | Exact P | Exact R | Exact F1 | Overlap F1 | n |\n|---|---|---|---|---|---|\n" + Object.entries(cats).filter(([, c]) => c.exact.tp + c.exact.fn + c.exact.fp > 0).map(([k, c]) => `| ${k} | ${pct(c.exact.precision)} | ${pct(c.exact.recall)} | ${pct(c.exact.f1)} | ${pct(c.overlap.f1)} | ${c.exact.tp + c.exact.fn} |`).join("\n"); }
export function render(r) {
  const s = r.evidence["1_synthetic"], ch = s.challenge_v1, L = [];
  L.push("# Phase 7 detection quality report", "", `Generated by \`${r.generated_by}\` on ${r.date} (${r.environment.platform}, Node ${r.environment.node}). Every number below is rendered from \`report.json\`.`, "");
  L.push(`Historical baseline lock: ${r.baseline_lock.files} files verified unchanged (\`benchmarks/BASELINE_LOCK.json\`). Phase 2 / Phase 3 results are not rewritten; this report only adds to them.`, "");
  L.push("The four evidence classes below are separate. A number from one class is never evidence for another.", "");
  L.push("## 1. Synthetic benchmark performance", "", "### 1a. Corpus v2, test split (re-scored from the locked prediction files)", "",
    "Same predictions as `results/v2`; only the extra metrics are new. Leakage is label-agnostic: a character counts as protected if any prediction covers it.", "", HEAD);
  for (const [name, a] of Object.entries(s.corpus_v2.arms)) L.push(armRow(name, a.test));
  L.push("", `Presidio latency includes spaCy NER; Redactron latency is from the original Phase 3 run. Unsupported categories (counted as misses): ${Object.entries(s.corpus_v2.arms).map(([n, a]) => `${n.split(",")[0].split(" (")[0]}: ${a.unsupported.join(", ") || "none"}`).join("; ")}.`, "");
  L.push("### 1b. Challenge corpus v1 (separate dataset, current `src/redaction.js`)", "", `${ch.manifest.version}, seed ${ch.manifest.seed}, ${ch.manifest.records} records, sha256 \`${ch.manifest.sha256.slice(0, 16)}…\`. Detector sha256 \`${ch.detector.sha256.slice(0, 12)}\`. No rule was changed in Phase 7: both splits are measured once.`, "", HEAD);
  for (const p of ["page", "goal"]) for (const split of ["dev", "test"]) L.push(armRow(`${p} profile, ${split}`, ch.arms[p][split]));
  L.push("", "#### By investigation area (page profile, dev + test)", "", "| Area | Records | Exact R | Overlap R | Exact P | Entity leak | Fully exposed | Hard-neg record FPR |", "|---|---|---|---|---|---|---|---|");
  for (const [family, m] of Object.entries(ch.families.page)) { const a = m.all; L.push(`| ${family} | ${a.records} | ${pct(a.exact.recall)} | ${pct(a.overlap.recall)} | ${pct(a.exact.precision)} | ${pct(a.leakage.entity_leak_rate)} | ${pct(a.leakage.entity_exposed_rate)} | ${a.hard_negative_records ? `${pct(a.record_fpr)} (${a.hard_negative_flagged}/${a.hard_negative_records})` : "—"} |`); }
  L.push("", "#### By category (page profile, test split)", "", categoryTable(ch.arms.page.test.categories), "");
  L.push("#### Leakage by gold label (page profile, dev + test)", "", "| Label | Entities | Leaking | Fully exposed | Char leak |", "|---|---|---|---|---|");
  for (const [k, v] of Object.entries(ch.arms.page.all.leakage.by_label)) L.push(`| ${k} | ${v.entities} | ${v.leaking} | ${v.exposed} | ${pct(v.char_leak_rate)} |`);
  L.push("", "#### False alarms on hard negatives (page profile, dev + test)", "", "| Negative type | Records | Flagged | Labels |", "|---|---|---|---|");
  for (const [k, v] of Object.entries(ch.arms.page.all.false_alarms.by_type)) L.push(`| ${k} | ${v.records} | ${v.flagged} | ${Object.entries(v.labels).map(([l, n]) => `${l}×${n}`).join(", ") || "—"} |`);
  L.push("", "## 2. External benchmark performance", "");
  const ex = r.evidence["2_external"];
  if (!ex.result) L.push(`**${ex.status}.** ${ex.note}`, "");
  else {
    const m = ex.manifest, res = ex.result;
    L.push(`**${ex.status}.** \`${m.dataset}\` test split at revision \`${m.revision.slice(0, 12)}\` (${m.licence}), source sha256 \`${m.source_sha256.slice(0, 16)}…\`. ${m.records} records, ${Object.values(m.excluded).reduce((a, b) => a + b, 0)} excluded. The data was downloaded outside the repository and only aggregates are committed. **It is synthetic as well**: different authors and generator, not real-world data. Label mapping: \`benchmarks/external/nemotron_label_map.json\`. Detector sha256 \`${res.detector.sha256.slice(0, 12)}\`. Only ${m.kinds.negative} record has no PII, so hard-negative FPR cannot be measured here; any-PII precision is reported instead.`, "", HEAD);
    for (const p of ["page", "goal"]) L.push(armRow(`${p} profile`, res.profiles[p]));
    const pg = res.profiles.page, cv = pg.card_validity;
    L.push("", `- **Any-PII precision** (share of redactions that overlap some gold PII span, of any label): ${pct(pg.any_pii_precision.precision)}% (${pg.any_pii_precision.on_pii}/${pg.any_pii_precision.predicted}). Canonical precision is lower mostly because of label confusion, e.g. account numbers and medical record numbers redacted as PHONE: the value is still removed.`,
      `- **Gold card numbers are mostly not real-shaped:** only ${pct(cv.luhn_valid_share)}% (${cv.luhn_valid}/${cv.gold_cards}) pass Luhn. On the Luhn-valid subset the rules fully redact ${cv.luhn_valid_fully_redacted}/${cv.luhn_valid} (${pct(cv.luhn_valid_recall)}%). The low overall CREDIT_CARD recall therefore reflects random synthetic digits, which real issued cards never are.`,
      `- Unverified records (whole text replaced by \`[REDACTED_UNVERIFIED]\`): ${pg.unverified_records}.`, "",
      "#### By category (page profile)", "", categoryTable(pg.categories), "",
      "#### Leakage by Nemotron source label (page profile)", "", "| Source label | Entities | Entity leak |", "|---|---|---|");
    for (const [k, v] of Object.entries(pg.leakage_by_source_label).sort((a, b) => b[1].entities - a[1].entities)) L.push(`| ${k} | ${v.entities} | ${pct(v.entity_leak_rate)} |`);
    L.push("", `Counting every Nemotron PII label, including the ones with no canonical category: ${pct(pg.leakage_all_labels.entity_leak_rate)}% of entities leak.`, "", "#### Slices (page profile)", "", "| Slice | Records | Exact P | Exact R | Exact F1 | Entity leak |", "|---|---|---|---|---|---|");
    for (const [k, v] of Object.entries(pg.slices)) L.push(`| ${k} | ${v.records} | ${pct(v.exact.precision)} | ${pct(v.exact.recall)} | ${pct(v.exact.f1)} | ${pct(v.entity_leak_rate)} |`);
    L.push("");
  }
  L.push("## 3. Manual adversarial testing", "", `${r.evidence["3_manual_adversarial"].cases} hand-written cases (\`benchmarks/data/manual_adversarial_v1.json\`). Written by the same side that maintains the rules, so this is weak, non-independent evidence. It is reported per case and is not a rate.`, "", "| Case | Probe | Gold | Page profile | Goal profile |", "|---|---|---|---|---|");
  const goal = Object.fromEntries(r.evidence["3_manual_adversarial"].per_case.goal.map(c => [c.id, c]));
  for (const c of r.evidence["3_manual_adversarial"].per_case.page) L.push(`| ${c.id} | ${c.probe} | ${c.gold.join(", ") || "—"} | ${c.outcome}${c.predicted.length ? ` (${c.predicted.join(", ")})` : ""} | ${goal[c.id].outcome} |`);
  L.push("", "## 4. Real-world deployment evidence", "", `**${r.evidence["4_real_world"].status}.** ${r.evidence["4_real_world"].note}`, "");
  L.push("## Resources", "", "### Memory (shipped detector, page profile, challenge corpus; one machine, indicative)", "", `- Heap after loading the detector: ${kb(r.resources.memory_page_profile.detector_heap_after_load_bytes)}`, `- Peak heap growth while redacting ${r.resources.memory_page_profile.records} records: ${kb(r.resources.memory_page_profile.peak_heap_during_run_bytes)}`, `- Heap retained after the run (after GC): ${kb(r.resources.memory_page_profile.heap_retained_after_run_bytes)}`, "");
  L.push("### Model size", "", "| Detector | Size | Source |", "|---|---|---|");
  for (const [k, v] of Object.entries(r.resources.model_size)) L.push(`| ${k} | ${kb(v.bytes)} | ${v.source} |`);
  L.push("", "### Tokenizer disagreement", "");
  for (const [k, v] of Object.entries(r.resources.tokenizer_disagreement)) L.push(typeof v === "string" ? `- ${k}: ${v}` : `- ${k}: ${Object.entries(v.sets).map(([set, x]) => `${set} ${x.mismatched}/${x.texts}`).join(", ")} (\`${v.source}\`)`);
  return L.join("\n") + "\n";
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "--memory-probe") await memoryProbeChild(process.argv.slice(3));
  else await main();
}
