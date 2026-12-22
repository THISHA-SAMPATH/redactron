// One scorer for every arm (Redactron JS and Presidio predictions are scored identically).
//
// Definitions (all reported per split and per canonical category):
//   exact TP   prediction with the same canonical label and identical [start,end) as an unmatched gold span
//   overlap TP same canonical label and any character overlap (secondary, lenient)
//   precision  TP / (TP + FP) over canonical predictions        recall (= 1 - FNR)  TP / (TP + FN)
//   F1         harmonic mean                                     FNR                 FN / (TP + FN)
//   record FPR share of hard-negative records with >= 1 prediction of ANY label, canonical or not
//              (a redaction on a clean record is a utility cost regardless of its label)
// Predictions whose label has no canonical mapping are excluded from P/R/F1 and listed as "unmapped".
export function canonicalize(predictions, labelMap) {
  return predictions.map(p => ({ ...p, canonical: Object.hasOwn(labelMap, p.label) ? labelMap[p.label] : null }));
}

function matchSpans(gold, preds, overlap) {
  const matched = new Set(), goldHit = gold.map(g => {
    const idx = preds.findIndex((p, i) => !matched.has(i) && p.canonical === g.label && (overlap ? p.start < g.end && g.start < p.end : p.start === g.start && p.end === g.end));
    if (idx >= 0) matched.add(idx);
    return idx >= 0;
  });
  return { goldHit, matched };
}

const ratio = (a, b) => (b === 0 ? null : a / b);
function prf(tp, fp, fn) { const precision = ratio(tp, tp + fp), recall = ratio(tp, tp + fn); return { tp, fp, fn, precision, recall, f1: precision === null || recall === null || precision + recall === 0 ? (tp === 0 && (fp > 0 || fn > 0) ? 0 : null) : (2 * precision * recall) / (precision + recall), fnr: ratio(fn, tp + fn) }; }

export function score(rows, predictionsById, { categories, splits = ["train", "dev", "test"] } = {}) {
  const out = {};
  for (const split of [...splits, "all"]) {
    const subset = rows.filter(r => split === "all" || r.split === split);
    const per = Object.fromEntries(categories.map(c => [c, { exact: { tp: 0, fp: 0, fn: 0 }, overlap: { tp: 0, fp: 0, fn: 0 } }]));
    const unmapped = {}, negByCategory = {}; let negRecords = 0, negFlagged = 0, unverified = 0;
    for (const row of subset) {
      const record = predictionsById.get(row.case_id);
      if (!record) throw new Error(`missing predictions for ${row.case_id}`);
      if (record.unverified) unverified++;
      const preds = record.predictions.filter(p => p.canonical);
      for (const p of record.predictions) if (!p.canonical) unmapped[p.label] = (unmapped[p.label] || 0) + 1;
      if (row.kind === "negative") {
        negRecords++; const flagged = record.predictions.length > 0; if (flagged) negFlagged++;
        negByCategory[row.category] ??= { records: 0, flagged: 0, labels: {} };
        negByCategory[row.category].records++; if (flagged) negByCategory[row.category].flagged++;
        for (const p of record.predictions) negByCategory[row.category].labels[p.label] = (negByCategory[row.category].labels[p.label] || 0) + 1;
      }
      for (const mode of ["exact", "overlap"]) {
        const { goldHit, matched } = matchSpans(row.entities, preds, mode === "overlap");
        row.entities.forEach((g, i) => { if (per[g.label]) per[g.label][mode][goldHit[i] ? "tp" : "fn"]++; });
        preds.forEach((p, i) => { if (!matched.has(i) && per[p.canonical]) per[p.canonical][mode].fp++; });
      }
    }
    const categoriesOut = {}, micro = { exact: { tp: 0, fp: 0, fn: 0 }, overlap: { tp: 0, fp: 0, fn: 0 } };
    for (const c of categories) { categoriesOut[c] = {}; for (const mode of ["exact", "overlap"]) { const m = per[c][mode]; categoriesOut[c][mode] = prf(m.tp, m.fp, m.fn); for (const k of ["tp", "fp", "fn"]) micro[mode][k] += m[k]; } }
    out[split] = {
      records: subset.length,
      micro: { exact: prf(micro.exact.tp, micro.exact.fp, micro.exact.fn), overlap: prf(micro.overlap.tp, micro.overlap.fp, micro.overlap.fn) },
      categories: categoriesOut,
      hard_negatives: { records: negRecords, flagged: negFlagged, record_fpr: ratio(negFlagged, negRecords), by_category: negByCategory },
      unmapped_predictions: unmapped,
      unverified_records: unverified,
    };
  }
  return out;
}

export function latencySummary(values) {
  const sorted = [...values].sort((a, b) => a - b), q = p => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  return { n: sorted.length, mean_ms: sorted.reduce((a, b) => a + b, 0) / sorted.length, p50_ms: q(0.5), p95_ms: q(0.95), p99_ms: q(0.99), max_ms: sorted.at(-1) };
}
