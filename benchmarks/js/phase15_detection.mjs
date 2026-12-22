#!/usr/bin/env node
// Phase 15 detection change: the previous detector (the committed src/redaction.js, passed with --before) against
// the working-tree src/redaction.js, on the same three synthetic evidence sets Phase 7 used. Writes only to
// benchmarks/results/phase15/ (never results/v2, results/phase7 or any locked path).
//
//   git show HEAD:src/redaction.js > <scratch>/redaction.before.js
//   node benchmarks/js/phase15_detection.mjs --before <scratch>/redaction.before.js
//
// The change under test: AZURE_ID renamed UUID (same regex, same list position; the old duplicate UUID rule was
// unreachable), BEARER_TOKEN requires a 16-character credential. Both labels are outside the scored canonical
// categories except BEARER_TOKEN (SECRET), so most of the effect shows in hard-negative false alarms and in the
// per-case prediction diff, which is listed in full.
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadCorpus, loadLabelMap, loadRedactron, runRedactronArm } from "./cli.mjs";
import { evaluate } from "./extended.mjs";
import { parseManual } from "./phase7.mjs";
import { verifyLock } from "./baseline_lock.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const OUT = path.join(ROOT, "benchmarks/results/phase15");
const arg = name => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const sha256 = text => createHash("sha256").update(text).digest("hex");
const readJsonl = async rel => (await readFile(path.join(ROOT, rel), "utf8")).split("\n").filter(Boolean).map(line => JSON.parse(line));

function summary(perSplit) {
  const pick = m => ({ records: m.records, exact_p: m.exact.precision, exact_r: m.exact.recall, exact_f1: m.exact.f1, record_fpr: m.record_fpr, hard_negative_flagged: m.hard_negative_flagged, unmapped: m.unmapped_predictions });
  return Object.fromEntries(Object.entries(perSplit).map(([split, m]) => [split, pick(m)]));
}
function diff(rows, before, after) {
  const key = p => `${p.start}:${p.end}:${p.label}`, byB = new Map(before.map(r => [r.case_id, r])), out = [];
  for (const a of after) {
    const b = byB.get(a.case_id), row = rows.find(r => r.case_id === a.case_id);
    const bs = new Set(b.predictions.map(key)), as = new Set(a.predictions.map(key));
    const removed = b.predictions.filter(p => !as.has(key(p))), added = a.predictions.filter(p => !bs.has(key(p)));
    if (removed.length || added.length) out.push({ case_id: a.case_id, split: row.split, kind: row.kind,
      removed: removed.map(p => ({ label: p.label, text: row.text.slice(p.start, p.end) })), added: added.map(p => ({ label: p.label, text: row.text.slice(p.start, p.end) })) });
  }
  return out;
}

async function main() {
  const beforeFile = arg("before");
  if (!beforeFile) throw new Error("pass --before <file> (the previous src/redaction.js)");
  const lock = await verifyLock();
  if (!lock.ok) throw new Error("baseline lock broken; refusing to run");
  const labelMap = await loadLabelMap();
  const before = await loadRedactron(path.resolve(beforeFile)), after = await loadRedactron();
  const manualSpec = JSON.parse(await readFile(path.join(ROOT, "benchmarks/data/manual_adversarial_v1.json"), "utf8"));
  const sets = {
    corpus_v2_test: { rows: (await loadCorpus()).filter(r => r.split === "test"), splits: ["test"] },
    challenge_v1: { rows: await readJsonl("benchmarks/data/challenge_v1.jsonl"), splits: ["dev", "test"] },
    manual_adversarial_v1: { rows: parseManual(manualSpec.cases), splits: ["manual"] },
  };
  const report = { generated_by: "benchmarks/js/phase15_detection.mjs", evidence_class: "synthetic benchmark + manual adversarial (no real-world data)",
    detectors: { before: { file: "git HEAD:src/redaction.js", sha256: before.sha256 }, after: { file: after.file, sha256: after.sha256 } }, sets: {} };
  for (const [name, { rows, splits }] of Object.entries(sets)) {
    report.sets[name] = { rows: rows.length, input_sha256: sha256(rows.map(r => JSON.stringify(r)).join("\n")), profiles: {} };
    for (const profile of ["page", "goal"]) {
      const b = runRedactronArm(before.api, rows, { profile, warmupPasses: 0 }), a = runRedactronArm(after.api, rows, { profile, warmupPasses: 0 });
      report.sets[name].profiles[profile] = { before: summary(evaluate(rows, b, labelMap, "redactron_rules", { splits })), after: summary(evaluate(rows, a, labelMap, "redactron_rules", { splits })), changed_cases: diff(rows, b, a) };
    }
  }
  await mkdir(OUT, { recursive: true });
  await writeFile(path.join(OUT, "detection_change.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  const lines = ["# Phase 15 detection change (generated; do not edit)", "", `Before: committed src/redaction.js (sha256 ${before.sha256.slice(0, 12)}). After: working tree (sha256 ${after.sha256.slice(0, 12)}).`,
    "Evidence class: synthetic corpora and the manual adversarial set only. Latency is not compared here (no warm-up).", ""];
  for (const [name, set] of Object.entries(report.sets)) for (const [profile, r] of Object.entries(set.profiles)) {
    lines.push(`## ${name}, ${profile} profile (${set.rows} rows)`, "", "| split | exact P before → after | exact R before → after | record FPR before → after |", "|---|---|---|---|");
    const f = v => v === null || v === undefined ? "n/a" : v.toFixed(4);
    for (const split of Object.keys(r.after)) lines.push(`| ${split} | ${f(r.before[split].exact_p)} → ${f(r.after[split].exact_p)} | ${f(r.before[split].exact_r)} → ${f(r.after[split].exact_r)} | ${f(r.before[split].record_fpr)} → ${f(r.after[split].record_fpr)} |`);
    lines.push("", `Cases whose predictions changed: ${r.changed_cases.length}`);
    for (const c of r.changed_cases.slice(0, 40)) lines.push(`- ${c.case_id} (${c.split}, ${c.kind}): removed ${JSON.stringify(c.removed)} added ${JSON.stringify(c.added)}`);
    if (r.changed_cases.length > 40) lines.push(`- … ${r.changed_cases.length - 40} more in detection_change.json`);
    lines.push("");
  }
  await writeFile(path.join(OUT, "DETECTION_CHANGE.md"), lines.join("\n"), "utf8");
  console.log(lines.join("\n"));
}

await main();
