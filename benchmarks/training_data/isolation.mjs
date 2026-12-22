// Isolation and leakage checks for the Phase 3 step 2 training generator.
//
// specIsolation(specs)        - no pool value, template, frame, address structure or DOB year in two splits
// datasetIsolation(data)      - the same on the generated records (template/frame/structure ids, entity values, name tokens)
// evalLeakage(data, evalRows) - nothing from the evaluation corpus data: entity values, name tokens, street and
//                               city tokens, template literal segments (>= 3 words), or identical texts.
// The evaluation corpus is read only here, as data, to check for leakage; the generator never reads it.

const norm = s => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const SPLITS = ["train", "dev", "gval"];

function sharedAcross(bySplit, label) {
  const owner = new Map(), problems = [];
  for (const split of SPLITS) for (const raw of bySplit[split] ?? []) {
    const key = norm(typeof raw === "string" ? raw : JSON.stringify(raw));
    if (owner.has(key) && owner.get(key) !== split) problems.push(`${label} "${key}" in ${owner.get(key)} and ${split}`);
    else owner.set(key, split);
  }
  return problems;
}

export function specIsolation(specs) {
  const problems = [], poolNames = Object.keys(specs.train.pools).filter(k => k !== "cities");
  for (const name of poolNames) problems.push(...sharedAcross(Object.fromEntries(SPLITS.map(s => [s, specs[s].pools[name]])), `pool ${name}`));
  const cityKeys = new Set(SPLITS.flatMap(s => Object.keys(specs[s].pools.cities)));
  for (const country of cityKeys) problems.push(...sharedAcross(Object.fromEntries(SPLITS.map(s => [s, (specs[s].pools.cities[country] ?? []).map(c => c[0])])), `city ${country}`));
  problems.push(...sharedAcross(Object.fromEntries(SPLITS.map(s => [s, Object.values(specs[s].templates).flat()])), "template"));
  problems.push(...sharedAcross(Object.fromEntries(SPLITS.map(s => [s, specs[s].frames])), "frame"));
  problems.push(...sharedAcross(Object.fromEntries(SPLITS.map(s => [s, specs[s].structures.map(x => x.id)])), "address structure id"));
  problems.push(...sharedAcross(Object.fromEntries(SPLITS.map(s => [s, specs[s].structures.map(x => x.fmt)])), "address structure format"));
  problems.push(...sharedAcross(Object.fromEntries(SPLITS.map(s => [s, specs[s].years.map(String)])), "DOB year"));
  return problems;
}

const entityText = (r, e) => r.text.slice(e.start, e.end);
const nameTokens = value => value.split(/[\s]+/).map(t => t.replace(/[.,]$/, "")).filter(t => t.length > 1).map(t => t.toLowerCase());

export function datasetIsolation(data) {
  // Template and frame ids carry their split prefix; their TEXT is compared in specIsolation.
  const problems = [];
  problems.push(...sharedAcross(Object.fromEntries(SPLITS.map(s => [s, [...new Set(data[s].flatMap(r => r.structure_ids))]])), "address structure used"));
  for (const label of ["PERSON", "ADDRESS", "PASSWORD"]) {
    problems.push(...sharedAcross(Object.fromEntries(SPLITS.map(s => [s, [...new Set(data[s].flatMap(r => r.entities.filter(e => e.label === label).map(e => entityText(r, e))))]])), `${label} value`));
  }
  problems.push(...sharedAcross(Object.fromEntries(SPLITS.map(s => [s, [...new Set(data[s].flatMap(r => r.entities.filter(e => e.label === "PERSON").flatMap(e => nameTokens(entityText(r, e)))))]])), "PERSON name token"));
  return problems;
}

// Generic field labels that any form uses. A template segment that is exactly one of these is not
// treated as copying an evaluation template. Kept deliberately tiny; tests pin its contents.
export const GENERIC_FIELD_LABELS = ["date of birth"];

// Literal text between slots of a template, split at line breaks and placeholders, kept if >= 3 words.
export function literalSegments(template) {
  return template.split(/\{[A-Za-z_]+\}|\n/).map(s => s.replace(/^[\s,.;:|!?()\-–>"<\/]+|[\s,.;:|!?()\-–>"<\/]+$/g, "")).filter(s => s.split(/\s+/).length >= 3);
}

export function evalLeakage(data, templatesBySplit, framesBySplit, evalRows) {
  const generated = SPLITS.flatMap(s => data[s]), evalTexts = evalRows.map(r => norm(r.text)), evalTextSet = new Set(evalTexts);
  const findings = { identical_texts: [], entity_values: [], person_tokens: [], address_tokens: [], template_segments: [], date_or_password_values: [] };
  for (const r of generated) if (evalTextSet.has(norm(r.text))) findings.identical_texts.push(r.id);
  // Evaluation entity values (any label). Dates and passwords are random values in both corpora, so a
  // chance collision there is reported separately and is not treated as template or pool reuse.
  const genTextsLower = generated.map(r => norm(r.text));
  const evalValues = new Map();
  for (const row of evalRows) for (const e of row.entities) evalValues.set(norm(row.text.slice(e.start, e.end)), e.label);
  for (const [value, label] of evalValues) {
    if (value.length < 6) continue;
    const hit = genTextsLower.findIndex(t => t.includes(value));
    if (hit >= 0) (["DATE_OF_BIRTH", "PASSWORD"].includes(label) ? findings.date_or_password_values : findings.entity_values).push(`${label} "${value}" in ${generated[hit].id}`);
  }
  // Name tokens and address components from the evaluation PERSON/ADDRESS entities.
  const evalNameTokens = new Set(), evalAddressTokens = new Set();
  for (const row of evalRows) for (const e of row.entities) {
    const value = row.text.slice(e.start, e.end);
    if (e.label === "PERSON") for (const t of nameTokens(value)) evalNameTokens.add(t);
    if (e.label === "ADDRESS") {
      const [streetPart, ...rest] = value.split(",");
      evalAddressTokens.add(norm(streetPart.replace(/^\d+\s*/, "")));                                  // e.g. "harbor way"
      for (const part of rest) { const city = norm(part).replace(/\b[A-Z0-9]{2,4} ?[A-Z0-9]{3}\b|\d+/gi, "").replace(/\b[a-z]{2}\b/g, "").trim(); if (city.length > 3) evalAddressTokens.add(city); }
    }
  }
  const addressPatterns = [...evalAddressTokens].map(t => [t, new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`)]);
  for (const r of generated) for (const e of r.entities) {
    const value = entityText(r, e);
    if (e.label === "PERSON") for (const t of nameTokens(value)) if (evalNameTokens.has(t)) findings.person_tokens.push(`"${t}" in ${r.id}`);
    if (e.label === "ADDRESS") { const v = norm(value); for (const [t, re] of addressPatterns) if (re.test(v)) findings.address_tokens.push(`"${t}" in ${r.id}`); }
  }
  const allTemplates = SPLITS.flatMap(s => [...Object.values(templatesBySplit[s]).flat(), ...framesBySplit[s]]);
  for (const t of allTemplates) for (const seg of literalSegments(t)) { const n = norm(seg); if (GENERIC_FIELD_LABELS.includes(n)) continue; if (evalTexts.some(x => x.includes(n))) findings.template_segments.push(`"${seg}" from ${JSON.stringify(t)}`); }
  return findings;
}
