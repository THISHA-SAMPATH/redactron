#!/usr/bin/env node
// Phase 7 external benchmark: the shipped rules on the Nemotron-PII test split (CC BY 4.0).
//
//   node benchmarks/external/run_nemotron.mjs D:/redactron-ml/external/nemotron_pii/nemotron_test.jsonl
//
// Reads the converted JSONL from outside the repository, checks its hash against the committed
// manifest, and writes AGGREGATES ONLY to benchmarks/results/phase7/external_nemotron_pii.json.
// No record text, span value or per-record result is written.
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadLabelMap, loadRedactron, runRedactronArm } from "../js/cli.mjs";
import { evaluate, leakage } from "../js/extended.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MANIFEST = path.join(ROOT, "benchmarks/external/nemotron_pii.manifest.json");
export const OUTPUT = path.join(ROOT, "benchmarks/results/phase7/external_nemotron_pii.json");

// Share of predicted spans that overlap ANY gold PII span (mapped or not). A redaction of an account
// number labelled NUMERIC_ID is not a false alarm even though it has no canonical category.
export function anyPiiPrecision(rows, records) {
  let predicted = 0, onPii = 0; const offTarget = {};
  rows.forEach((row, i) => {
    const gold = [...row.entities, ...(row.other_spans || [])];
    for (const p of records[i].predictions) {
      predicted++;
      if (gold.some(g => p.start < g.end && g.start < p.end)) onPii++; else offTarget[p.label] = (offTarget[p.label] || 0) + 1;
    }
  });
  return { predicted, on_pii: onPii, precision: predicted ? onPii / predicted : null, off_target_by_rule: offTarget };
}

const luhnValid = value => { const d = value.replace(/\D/g, "").split("").reverse().map(Number); let t = 0; d.forEach((x, i) => { if (i % 2) { x *= 2; if (x > 9) x -= 9; } t += x; }); return d.length >= 12 && d.length <= 19 && t % 10 === 0; };

// Gold-data validity: the dataset's card numbers are mostly random digits. Real issued card numbers always
// pass Luhn, so recall on the Luhn-valid subset is the figure that speaks to real cards.
export function cardValidity(rows, records) {
  let gold = 0, valid = 0, validCovered = 0;
  rows.forEach((row, i) => { for (const e of row.entities) if (e.label === "CREDIT_CARD") {
    gold++; if (!luhnValid(row.text.slice(e.start, e.end))) continue; valid++;
    if (records[i].predictions.some(p => p.start <= e.start && p.end >= e.end)) validCovered++;
  } });
  return { gold_cards: gold, luhn_valid: valid, luhn_valid_share: gold ? valid / gold : null, luhn_valid_fully_redacted: validCovered, luhn_valid_recall: valid ? validCovered / valid : null };
}

async function main(file) {
  if (!file) { console.error("usage: run_nemotron.mjs <converted jsonl>"); process.exit(2); }
  const manifest = JSON.parse(await readFile(MANIFEST, "utf8")), body = await readFile(file, "utf8");
  if (createHash("sha256").update(body).digest("hex") !== manifest.converted_sha256) throw new Error("converted file does not match benchmarks/external/nemotron_pii.manifest.json");
  const rows = body.split("\n").filter(Boolean).map(l => JSON.parse(l)), labelMap = await loadLabelMap(), detector = await loadRedactron();
  const out = { dataset: manifest.dataset, revision: manifest.revision, licence: manifest.licence, converted_sha256: manifest.converted_sha256, records: rows.length,
    detector: { file: detector.file, sha256: detector.sha256 }, note: "External synthetic dataset (independent authorship). Aggregates only. Not real-world data.", profiles: {} };
  for (const profile of ["page", "goal"]) {
    const records = runRedactronArm(detector.api, rows, { profile, warmupPasses: 1 });
    const all = evaluate(rows, records, labelMap, "redactron_rules", { splits: ["external_test"] }).external_test;
    const slices = {};
    for (const [name, pred] of [["locale us", r => r.locale === "us"], ["locale intl", r => r.locale === "intl"], ["structured", r => r.format === "structured"], ["unstructured", r => r.format === "unstructured"]]) {
      const idx = rows.map((r, i) => (pred(r) ? i : -1)).filter(i => i >= 0);
      const m = evaluate(idx.map(i => rows[i]), idx.map(i => records[i]), labelMap, "redactron_rules", { splits: ["external_test"] }).external_test;
      slices[name] = { records: m.records, exact: m.exact, overlap: m.overlap, entity_leak_rate: m.leakage.entity_leak_rate };
    }
    const allLabels = leakage(rows.map(r => ({ ...r, entities: [...r.entities, ...r.other_spans] })), new Map(records.map(r => [r.case_id, r])));
    const bySource = leakage(rows.map(r => ({ ...r, entities: r.entities.map(e => ({ ...e, label: e.source_label })) })), new Map(records.map(r => [r.case_id, r])));
    delete all.false_alarms.by_type; // keyed by locale:format only; the single negative record is reported in the counts
    out.profiles[profile] = { ...all, any_pii_precision: anyPiiPrecision(rows, records), card_validity: cardValidity(rows, records), leakage_by_source_label: Object.fromEntries(Object.entries(bySource.by_label).map(([k, v]) => [k, { entities: v.entities, entity_leak_rate: v.entity_leak_rate }])), leakage_all_labels: { entity_leak_rate: allLabels.entity_leak_rate, char_leak_rate: allLabels.char_leak_rate, by_label: Object.fromEntries(Object.entries(allLabels.by_label).map(([k, v]) => [k, { entities: v.entities, entity_leak_rate: v.entity_leak_rate }])) }, slices };
  }
  await mkdir(path.dirname(OUTPUT), { recursive: true });
  await writeFile(OUTPUT, JSON.stringify(out, null, 2) + "\n");
  const p = out.profiles.page; console.log(`nemotron-pii ${rows.length} records: exact F1 ${(100 * p.exact.f1).toFixed(1)}, overlap F1 ${(100 * p.overlap.f1).toFixed(1)}, any-PII precision ${(100 * p.any_pii_precision.precision).toFixed(1)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv[2]);
