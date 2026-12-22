// Data-quality inspection for the Phase 3 step 2 training data. Prints a Markdown report.
//   node benchmarks/training_data/quality.mjs [--samples 3] > benchmarks/training_data/QUALITY.md
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateAll, splitSpecs, SPLITS, LABELS } from "./generate.mjs";
import * as P from "./pools.mjs";
import { loadRedactron } from "../js/cli.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const samplesAt = process.argv.indexOf("--samples"), samplesPer = samplesAt > 0 ? Number(process.argv[samplesAt + 1]) : 3;

// Mechanical checks, used by the report and by tests/trainingData.test.js.
// Whitespace at either edge is always wrong. Punctuation at an edge is wrong except for PASSWORD,
// whose values may legitimately start or end with symbols.
const EDGE_SPACE = /^\s|\s$/, EDGE_PUNCT = /^[.,;:!?'"()|-]|[.,;:!?'"(|-]$/;
export function spanProblems(rows) {
  const problems = [];
  for (const r of rows) {
    let lastEnd = -1;
    for (const e of [...r.entities].sort((a, b) => a.start - b.start)) {
      const v = r.text.slice(e.start, e.end);
      if (!LABELS.includes(e.label)) problems.push(`${r.id}: unknown label ${e.label}`);
      if (!(e.start >= 0 && e.end <= r.text.length && e.end > e.start)) problems.push(`${r.id}: bad bounds`);
      if (e.start < lastEnd) problems.push(`${r.id}: overlapping entities`);
      if (EDGE_SPACE.test(v) || (e.label !== "PASSWORD" && EDGE_PUNCT.test(v))) problems.push(`${r.id}: ${e.label} span has edge whitespace/punctuation: ${JSON.stringify(v)}`);
      lastEnd = e.end;
    }
    if (r.kind === "negative" && r.entities.length) problems.push(`${r.id}: negative with entities`);
    if (r.kind !== "negative" && !r.entities.length) problems.push(`${r.id}: positive without entities`);
  }
  return problems;
}

// Text outside labelled spans that looks like an unlabelled entity.
const ALL_FIRST = new Set(P.FIRST_NAMES), ALL_LAST = new Set(P.LAST_NAMES.flatMap(n => n.split(/[\s-]/)).filter(t => /^\p{Lu}/u.test(t))); // drop particles such as "van", "de"
const STREET_RE = new RegExp(`\\b\\d{1,4}[A-Z]?,? (?:[A-Z][a-z]+ ){1,2}(?:${P.STREET_TYPES.join("|")})\\b`);
export function unlabelledLookalikes(rows) {
  const found = [];
  for (const r of rows) {
    let outside = r.text;
    for (const e of [...r.entities].sort((a, b) => b.start - a.start)) outside = outside.slice(0, e.start) + " ".repeat(e.end - e.start) + outside.slice(e.end);
    const nameHit = outside.split(/[^\p{L}'’]+/u).find(t => ALL_FIRST.has(t) || ALL_LAST.has(t));
    if (nameHit) found.push(`${r.id}: name-pool token "${nameHit}" outside a PERSON span`);
    if (STREET_RE.test(outside)) found.push(`${r.id}: street-address pattern outside an ADDRESS span`);
  }
  return found;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const data = generateAll({ specs: splitSpecs() }), { api } = await loadRedactron(), lines = [];
  const out = (...l) => lines.push(...l);
  out("# Training data quality report (generated)", "", "Produced by `node benchmarks/training_data/quality.mjs`. Synthetic data only; see README for limitations.", "");
  for (const split of SPLITS) {
    const rows = data[split];
    out(`## ${split} (${rows.length} records)`, "");
    const sp = spanProblems(rows), lk = unlabelledLookalikes(rows);
    out(`- Span problems: ${sp.length}${sp.length ? ` (e.g. ${sp.slice(0, 3).join("; ")})` : ""}`);
    out(`- Unlabelled look-alikes (possible missing labels): ${lk.length}${lk.length ? ` (e.g. ${lk.slice(0, 3).join("; ")})` : ""}`);
    // Shipped-rule overlap: how many DOB/PASSWORD examples the keyword rules already catch, and rule hits on negatives.
    const ruleCaught = { DATE_OF_BIRTH: [0, 0], PASSWORD: [0, 0] }, negHits = {};
    for (const r of rows) {
      const hits = api.redactText(r.text, {}, []).hits;
      for (const e of r.entities) if (ruleCaught[e.label]) { ruleCaught[e.label][1]++; if (hits.some(h => h.type === e.label && h.start === e.start && h.end === e.end)) ruleCaught[e.label][0]++; }
      if (r.kind === "negative") for (const h of hits) negHits[h.type] = (negHits[h.type] || 0) + 1;
    }
    for (const [label, [c, n]] of Object.entries(ruleCaught)) out(`- ${label} entities the shipped keyword rules already find exactly: ${c}/${n} (${((100 * c) / n).toFixed(0)}%)`);
    out(`- Shipped-rule hits on hard negatives: ${JSON.stringify(negHits)}`);
    const uses = {}; for (const r of rows) uses[r.template_id] = (uses[r.template_id] || 0) + 1;
    const counts = Object.values(uses).sort((a, b) => a - b);
    out(`- Templates: ${counts.length}, uses min ${counts[0]} / median ${counts[Math.floor(counts.length / 2)]} / max ${counts[counts.length - 1]}`);
    const bodies = new Set(rows.map(r => r.text)); out(`- Distinct texts: ${bodies.size}/${rows.length}`);
    const lengths = rows.map(r => r.text.length).sort((a, b) => a - b); out(`- Text length (chars): median ${lengths[Math.floor(lengths.length / 2)]}, p95 ${lengths[Math.floor(lengths.length * 0.95)]}, max ${lengths[lengths.length - 1]}`, "");
    out("Samples:", "");
    for (const category of ["PERSON", "ADDRESS", "DATE_OF_BIRTH", "PASSWORD", "MULTI", "NEGATIVE"]) {
      for (const r of rows.filter(x => x.category === category).filter((_, i) => i % 97 === 0).slice(0, samplesPer)) {
        out(`- \`${category}\` ${JSON.stringify(r.text)} → ${r.entities.map(e => `${e.label}=${JSON.stringify(r.text.slice(e.start, e.end))}`).join(", ") || "(none)"}`);
      }
    }
    out("", "One address per structure:", "");
    const seen = new Set();
    for (const r of rows) for (const [i, s] of r.structure_ids.entries()) if (!seen.has(s)) { seen.add(s); const e = r.entities.filter(x => x.label === "ADDRESS")[i]; out(`- ${s}: ${JSON.stringify(r.text.slice(e.start, e.end))}`); }
    out("");
  }
  console.log(lines.join("\n"));
}
