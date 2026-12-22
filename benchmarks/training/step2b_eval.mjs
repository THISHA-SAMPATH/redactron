// Phase 3 step 2B evaluation on corpus v2 (docs/research/phase3_step2_preregistration.md, s. 3-8).
//
// Selection (evaluation-corpus dev only):
//   node benchmarks/training/step2b_eval.mjs select --name <candidate> --preds seed11.json,seed22.json,seed33.json --out <json>
//   Threshold from {0.3..0.9} maximising the mean over seeds of PERSON exact F1 + ADDRESS complete-exact F1
//   of rules+model, subject to every seed's dev hard-negative records flagged <= rules + 3 (ties -> higher
//   threshold). Then the seed whose dev score at that threshold is closest to the mean (ties -> first seed).
//
// Test (run once per frozen configuration):
//   node benchmarks/training/step2b_eval.mjs test --name <candidate> --preds <test predictions> --threshold <t> --out <json>
//
// Model spans are merged with the shipped rules by cli.mjs mergeNerArm (page profile); model DATE_OF_BIRTH and
// PASSWORD spans are discarded by mergeSpans' NER type whitelist, exactly as in the extension.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadCorpus, loadLabelMap, loadRedactron, mergeNerArm } from "../js/cli.mjs";
import { canonicalize, score } from "../js/scoring.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const THRESHOLDS = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
export const MAX_EXTRA_FLAGGED = 3;
export const LOCALITY_LIMIT = 0.30;

const f1 = (tp, fp, fn) => (tp ? (2 * tp) / (2 * tp + fp + fn) : 0);

// Exact-span counts for one label (s. 6: PERSON exact; ADDRESS complete-exact).
function exactCounts(rows, mergedById, label) {
  let tp = 0, fp = 0, fn = 0;
  const per = [];
  for (const row of rows) {
    const gold = row.entities.filter(e => e.label === label).map(e => `${e.start}:${e.end}`);
    const pred = new Set(mergedById.get(row.case_id).filter(p => p.label === label).map(p => `${p.start}:${p.end}`));
    const goldSet = new Set(gold);
    let a = 0; for (const g of goldSet) if (pred.has(g)) a++;
    const b = pred.size - a, c = goldSet.size - a;
    tp += a; fp += b; fn += c; per.push([a, b, c]);
  }
  return { tp, fp, fn, f1: f1(tp, fp, fn), per };
}

function flagged(rows, mergedById) {
  return rows.map(row => (row.kind === "negative" && mergedById.get(row.case_id).length > 0 ? 1 : 0));
}

export function mergedPredictions(api, rows, nerRecords, threshold) {
  const merged = mergeNerArm(api, rows, nerRecords, threshold, {});
  return new Map(merged.map(r => [r.case_id, r.predictions]));
}

function rulesOnly(api, rows) {
  return mergedPredictions(api, rows, rows.map(r => ({ case_id: r.case_id, predictions: [] })), 1);
}

export function summarize(rows, mergedById, rulesById) {
  const person = exactCounts(rows, mergedById, "PERSON"), address = exactCounts(rows, mergedById, "ADDRESS");
  const fl = flagged(rows, mergedById), rulesFl = flagged(rows, rulesById);
  return { person, address, flagged: fl.reduce((a, b) => a + b, 0), rules_flagged: rulesFl.reduce((a, b) => a + b, 0), fl, rulesFl,
    negatives: rows.filter(r => r.kind === "negative").length, selection_score: person.f1 + address.f1 };
}

// s. 6 CA-cover and s. 7 residual leakage, over gold ADDRESS spans.
export function addressLeakage(rows, mergedById) {
  const out = { gold: 0, covered: 0, residual_fraction_sum: 0, any_residual: 0, detected: 0, detected_locality_visible: 0,
    detected_postcode_visible: 0, no_locality_part: 0, examples: [] };
  for (const row of rows) {
    const spans = mergedById.get(row.case_id);
    const hidden = new Uint8Array(row.text.length);
    for (const s of spans) for (let i = s.start; i < s.end; i++) hidden[i] = 1;
    for (const gold of row.entities.filter(e => e.label === "ADDRESS")) {
      out.gold++;
      let alnum = 0, visible = 0, nonSpaceVisible = 0;
      for (let i = gold.start; i < gold.end; i++) {
        const ch = row.text[i];
        if (/[\p{L}\p{N}]/u.test(ch)) { alnum++; if (!hidden[i]) visible++; }
        if (!/\s/u.test(ch) && !hidden[i]) nonSpaceVisible++;
      }
      if (nonSpaceVisible === 0) out.covered++;
      out.residual_fraction_sum += alnum ? visible / alnum : 0;
      if (visible) out.any_residual++;
      const detected = spans.some(s => s.start < gold.end && gold.start < s.end);
      if (!detected) continue;
      out.detected++;
      const text = row.text.slice(gold.start, gold.end), cut = text.search(/[,\r\n]/);
      if (cut < 0) { out.no_locality_part++; continue; }
      const localityStart = gold.start + cut + 1;
      let localityVisible = false;
      for (let i = localityStart; i < gold.end; i++) if (!hidden[i] && /[\p{L}\p{N}]/u.test(row.text[i])) { localityVisible = true; break; }
      let postcodeVisible = false;
      for (const m of text.matchAll(/[\p{L}\p{N}]+/gu)) {
        const token = m[0], start = gold.start + m.index;
        const postcodeLike = /^\d{3,}$/.test(token) || (/\p{L}/u.test(token) && /\p{N}/u.test(token));
        if (!postcodeLike) continue;
        for (let i = start; i < start + token.length; i++) if (!hidden[i]) { postcodeVisible = true; break; }
      }
      if (localityVisible) { out.detected_locality_visible++; if (out.examples.length < 10) out.examples.push({ case_id: row.case_id, address: text, visible: [...text].map((c, k) => (hidden[gold.start + k] ? "█" : c)).join("") }); }
      if (postcodeVisible) out.detected_postcode_visible++;
    }
  }
  out.ca_cover = out.gold ? out.covered / out.gold : 0;
  out.mean_residual_fraction = out.gold ? out.residual_fraction_sum / out.gold : 0;
  out.any_residual_share = out.gold ? out.any_residual / out.gold : 0;
  out.locality_visible_share = out.detected ? out.detected_locality_visible / out.detected : 0;
  out.postcode_visible_share = out.detected ? out.detected_postcode_visible / out.detected : 0;
  return out;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// s. 4: 2,000 record-level resamples, seed 2027; percentile 95% intervals.
export function bootstrap(summary, n = 2000, seed = 2027) {
  const rand = mulberry32(seed), size = summary.person.per.length;
  const stats = { person_f1: [], address_ca_exact_f1: [], extra_flagged: [] };
  for (let b = 0; b < n; b++) {
    const acc = { p: [0, 0, 0], a: [0, 0, 0], fl: 0, rfl: 0 };
    for (let k = 0; k < size; k++) {
      const i = Math.floor(rand() * size);
      for (let j = 0; j < 3; j++) { acc.p[j] += summary.person.per[i][j]; acc.a[j] += summary.address.per[i][j]; }
      acc.fl += summary.fl[i]; acc.rfl += summary.rulesFl[i];
    }
    stats.person_f1.push(f1(...acc.p)); stats.address_ca_exact_f1.push(f1(...acc.a)); stats.extra_flagged.push(acc.fl - acc.rfl);
  }
  const ci = values => { const s = [...values].sort((x, y) => x - y); return [s[Math.floor(0.025 * n)], s[Math.ceil(0.975 * n) - 1]]; };
  return { resamples: n, seed, person_f1: ci(stats.person_f1), address_ca_exact_f1: ci(stats.address_ca_exact_f1), extra_flagged: ci(stats.extra_flagged) };
}

function strip(summary) { const { fl, rulesFl, ...rest } = summary; return { ...rest, person: { ...summary.person, per: undefined }, address: { ...summary.address, per: undefined } }; }
const arg = name => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : null; };
const loadPreds = (file, rows) => {
  const payload = JSON.parse(readFileSync(file, "utf8"));
  const corpusHash = createHash("sha256").update(readFileSync(path.join(ROOT, "benchmarks/data/corpus_v2.jsonl"))).digest("hex");
  if (payload.corpus_sha256 !== corpusHash) throw new Error(`${file}: predictions were made on a different corpus`);
  const ids = new Set(payload.records.map(r => r.case_id));
  for (const row of rows) if (!ids.has(row.case_id)) throw new Error(`${file}: missing ${row.case_id}`);
  return payload;
};

async function main() {
  const mode = process.argv[2], name = arg("name"), out = arg("out");
  const corpus = await loadCorpus();
  const { api, sha256: rulesSha } = await loadRedactron();
  if (mode === "select") {
    const rows = corpus.filter(r => r.split === "dev"), rules = rulesOnly(api, rows);
    const files = arg("preds").split(",");
    const seeds = files.map(f => loadPreds(f, rows));
    const table = THRESHOLDS.map(t => {
      const per = seeds.map(p => summarize(rows, mergedPredictions(api, rows, p.records, t), rules));
      return { threshold: t, per_seed: per.map((s, k) => ({ file: files[k], person_f1: s.person.f1, address_ca_exact_f1: s.address.f1, selection_score: s.selection_score, flagged: s.flagged, rules_flagged: s.rules_flagged })),
        mean_selection_score: per.reduce((a, s) => a + s.selection_score, 0) / per.length,
        allowed: per.every(s => s.flagged <= s.rules_flagged + MAX_EXTRA_FLAGGED) };
    });
    const allowed = table.filter(r => r.allowed);
    const chosen = allowed.reduce((best, r) => (!best || r.mean_selection_score > best.mean_selection_score || (r.mean_selection_score === best.mean_selection_score && r.threshold > best.threshold) ? r : best), null);
    let seedChoice = null;
    if (chosen) {
      const distances = chosen.per_seed.map(s => Math.abs(s.selection_score - chosen.mean_selection_score));
      const index = distances.indexOf(Math.min(...distances));
      seedChoice = { file: files[index], distance_to_mean: distances[index] };
    }
    const report = { candidate: name, split: "dev", rules_sha256: rulesSha, thresholds: table, chosen_threshold: chosen?.threshold ?? null, chosen_checkpoint: seedChoice,
      note: chosen ? undefined : "no threshold satisfies the dev false-alarm constraint for every seed" };
    writeFileSync(out, JSON.stringify(report, null, 1) + "\n");
    console.log(JSON.stringify({ candidate: name, chosen_threshold: report.chosen_threshold, chosen_checkpoint: seedChoice, table: table.map(r => [r.threshold, r.mean_selection_score.toFixed(3), r.allowed]) }));
    return;
  }
  if (mode === "test") {
    const rows = corpus.filter(r => r.split === "test"), threshold = Number(arg("threshold"));
    const payload = loadPreds(arg("preds"), rows);
    const rules = rulesOnly(api, rows), merged = mergedPredictions(api, rows, payload.records, threshold);
    const summary = summarize(rows, merged, rules), rulesSummary = summarize(rows, rules, rules);
    const labelMap = await loadLabelMap();
    const canon = byId => new Map([...byId].map(([id, preds]) => [id, { predictions: canonicalize(preds, labelMap.arms.redactron_rules_ner.map) }]));
    const scorer = score(rows, canon(merged), { categories: labelMap.canonical_categories, splits: ["test"] }).test;
    const scorerRules = score(rows, canon(rules), { categories: labelMap.canonical_categories, splits: ["test"] }).test;
    const goldKeys = new Set(rows.flatMap(r => r.entities.map(e => `${r.case_id}:${e.label}:${e.start}:${e.end}`)));
    const modelFalse = [];
    for (const row of rows) for (const p of merged.get(row.case_id)) {
      if (p.source !== "rule" && (p.label === "PERSON" || p.label === "ADDRESS") && !goldKeys.has(`${row.case_id}:${p.label}:${p.start}:${p.end}`)) modelFalse.push({ case_id: row.case_id, kind: row.kind, label: p.label, text: row.text.slice(p.start, p.end) });
    }
    const negativeCategories = {};
    for (const row of rows.filter(r => r.kind === "negative")) {
      const c = negativeCategories[row.category] ||= { records: 0, rules_flagged: 0, merged_flagged: 0 };
      c.records++; c.rules_flagged += rules.get(row.case_id).length ? 1 : 0; c.merged_flagged += merged.get(row.case_id).length ? 1 : 0;
    }
    const leakage = addressLeakage(rows, merged), rulesLeakage = addressLeakage(rows, rules);
    const gates = {
      person_exact_f1: { value: summary.person.f1, limit: ">= 0.80", pass: summary.person.f1 >= 0.80 },
      address_ca_exact_f1: { value: summary.address.f1, limit: ">= 0.70", pass: summary.address.f1 >= 0.70 },
      extra_hard_negative_records: { value: summary.flagged - summary.rules_flagged, limit: "<= 3", pass: summary.flagged - summary.rules_flagged <= MAX_EXTRA_FLAGGED },
      locality_visible_share: { value: leakage.locality_visible_share, limit: "<= 0.30", pass: leakage.locality_visible_share <= LOCALITY_LIMIT },
    };
    const report = { candidate: name, split: "test", threshold, predictions: { file: path.basename(arg("preds")), arm: payload.arm, config: payload.config },
      rules_sha256: rulesSha, gates, bootstrap: bootstrap(summary), rules_and_model: strip(summary), rules_only: strip(rulesSummary),
      scorer_rules_and_model: scorer, scorer_rules_only: scorerRules, address_leakage: leakage, address_leakage_rules_only: rulesLeakage,
      negative_categories: negativeCategories, model_unmatched_spans: { count: modelFalse.length, on_negatives: modelFalse.filter(m => m.kind === "negative").length, examples: modelFalse.slice(0, 25) } };
    writeFileSync(out, JSON.stringify(report, null, 1) + "\n");
    console.log(JSON.stringify({ candidate: name, gates, bootstrap: report.bootstrap }));
    return;
  }
  console.error("usage: step2b_eval.mjs select|test ...");
  process.exit(2);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
