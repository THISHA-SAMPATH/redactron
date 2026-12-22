// Phase 7 metrics that the locked v2 scorer (scoring.mjs) does not report. scoring.mjs is reused
// unchanged for precision / recall / exact- and overlap-span F1 / per-category F1 / FNR / record FPR;
// this module adds:
//
//   leakage   label-agnostic: a gold character counts as protected if ANY prediction (mapped or not,
//             right label or not) covers it, because a wrong label still removes the value from the
//             output. Whitespace inside a gold span is ignored. An unverified record (output replaced
//             whole by [REDACTED_UNVERIFIED]) leaks nothing.
//               entity_leak_rate     entities with >= 1 unprotected character / entities
//               entity_exposed_rate  entities with no protected character at all / entities
//               char_leak_rate       unprotected characters / gold characters
//               record_leak_rate     records with >= 1 leaking entity / records with entities
//   false alarms on hard-negative records: span count per 100 records and per negative type
//   fpr / fnr summary pulled from the common scorer
import { canonicalize, score, latencySummary } from "./scoring.mjs";

export function entityCoverage(text, entities, predictions) {
  return entities.map(entity => {
    let chars = 0, leaked = 0;
    for (let i = entity.start; i < entity.end; i++) {
      if (/\s/.test(text[i])) continue;
      chars++;
      if (!predictions.some(p => p.start <= i && i < p.end)) leaked++;
    }
    return { label: entity.label, chars, leaked };
  });
}

export function leakage(rows, predictionsById) {
  const total = { entities: 0, leaking: 0, exposed: 0, chars: 0, leakedChars: 0, records: 0, leakingRecords: 0 }, byLabel = {};
  for (const row of rows) {
    if (!row.entities.length) continue;
    const record = predictionsById.get(row.case_id); if (!record) throw new Error(`missing predictions for ${row.case_id}`);
    // A record whose redaction failed verification is replaced whole by [REDACTED_UNVERIFIED]: nothing leaks.
    const cover = entityCoverage(row.text, row.entities, record.unverified ? [{ start: 0, end: row.text.length }] : record.predictions);
    total.records++; if (cover.some(c => c.leaked)) total.leakingRecords++;
    for (const c of cover) {
      const b = (byLabel[c.label] ??= { entities: 0, leaking: 0, exposed: 0, chars: 0, leakedChars: 0 });
      for (const t of [total, b]) { t.entities++; t.chars += c.chars; t.leakedChars += c.leaked; if (c.leaked) t.leaking++; if (c.leaked === c.chars) t.exposed++; }
    }
  }
  const rate = t => ({ ...t, entity_leak_rate: t.entities ? t.leaking / t.entities : null, entity_exposed_rate: t.entities ? t.exposed / t.entities : null, char_leak_rate: t.chars ? t.leakedChars / t.chars : null });
  return { ...rate(total), record_leak_rate: total.records ? total.leakingRecords / total.records : null, by_label: Object.fromEntries(Object.entries(byLabel).map(([k, v]) => [k, rate(v)])) };
}

export function falseAlarms(rows, predictionsById) {
  const negatives = rows.filter(r => r.kind === "negative"); let spans = 0; const byType = {};
  for (const row of negatives) {
    const preds = predictionsById.get(row.case_id).predictions, t = (byType[row.category] ??= { records: 0, flagged: 0, spans: 0, labels: {} });
    t.records++; t.spans += preds.length; spans += preds.length; if (preds.length) t.flagged++;
    for (const p of preds) t.labels[p.label] = (t.labels[p.label] || 0) + 1;
  }
  return { negative_records: negatives.length, spans, per_100_records: negatives.length ? (100 * spans) / negatives.length : null, by_type: byType };
}

// Full metric set for one arm over one row set. `records` are prediction records as produced by
// runRedactronArm / committed prediction files: { case_id, latency_ms, unverified, predictions:[{start,end,label}] }.
export function evaluate(rows, records, labelMap, family, { splits } = {}) {
  const byId = new Map(records.map(r => [r.case_id, { ...r, predictions: canonicalize(r.predictions, labelMap.arms[family].map) }]));
  const usedSplits = splits || [...new Set(rows.map(r => r.split))];
  const metrics = score(rows, byId, { categories: labelMap.canonical_categories, splits: usedSplits });
  const perSplit = {};
  for (const split of [...usedSplits, "all"]) {
    const subset = rows.filter(r => split === "all" || r.split === split), m = metrics[split];
    perSplit[split] = {
      records: subset.length,
      exact: m.micro.exact, overlap: m.micro.overlap,
      fnr_exact: m.micro.exact.recall === null ? null : 1 - m.micro.exact.recall,
      fnr_overlap: m.micro.overlap.recall === null ? null : 1 - m.micro.overlap.recall,
      record_fpr: m.hard_negatives.record_fpr, hard_negative_records: m.hard_negatives.records, hard_negative_flagged: m.hard_negatives.flagged,
      categories: m.categories, unmapped_predictions: m.unmapped_predictions, unverified_records: m.unverified_records,
      leakage: leakage(subset, byId), false_alarms: falseAlarms(subset, byId),
      latency: latencySummary(subset.map(r => byId.get(r.case_id).latency_ms).filter(v => typeof v === "number")),
    };
  }
  return perSplit;
}
