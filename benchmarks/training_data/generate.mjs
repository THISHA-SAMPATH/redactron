// Phase 3 step 2A: reproducible synthetic TRAINING data generator (train / dev / gval).
// Independent of the evaluation corpus: does not import benchmarks/js/corpus.mjs or read its data.
//
//   node benchmarks/training_data/generate.mjs --out D:/redactron-ml/training_data   write <split>.jsonl + manifest.json
//   node benchmarks/training_data/generate.mjs --write-manifest                      refresh benchmarks/training_data/manifest.json
//   node benchmarks/training_data/generate.mjs --check                               regenerate and compare with manifest.json
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as P from "./pools.mjs";
import { TEMPLATES, FRAMES, ADDRESS_STRUCTURES } from "./templates.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SPLITS = P.SPLITS;
export const CONFIG = JSON.parse(await readFile(path.join(HERE, "config.json"), "utf8"));
export const LABELS = ["PERSON", "ADDRESS", "DATE_OF_BIRTH", "PASSWORD"];

// --- deterministic PRNG (sfc32 seeded from a string hash) -------------------------------------
function hashSeed(text) { let h1 = 0xdeadbeef, h2 = 0x41c6ce57; for (const ch of text) { const c = ch.codePointAt(0); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); } return [h1 >>> 0, h2 >>> 0, (h1 ^ h2) >>> 0, (h1 + h2) >>> 0]; }
export function rngFor(seed, split) {
  let [a, b, c, d] = hashSeed(`${seed}:${split}`);
  return () => { a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0; let t = (a + b) | 0; a = b ^ (b >>> 9); b = (c + (c << 3)) | 0; c = (c << 21) | (c >>> 11); d = (d + 1) | 0; t = (t + d) | 0; c = (c + t) | 0; return (t >>> 0) / 4294967296; };
}
const int = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
const pick = (rng, list) => { if (!list.length) throw new Error("empty pool"); return list[Math.floor(rng() * list.length)]; };
const digits = (rng, n) => Array.from({ length: n }, () => int(rng, 0, 9)).join("");
const UPPER = "ABCDEFGHJKLMNPRSTUVWXYZ";
const letters = (rng, n) => Array.from({ length: n }, () => pick(rng, UPPER)).join("");
const cap = s => s[0].toUpperCase() + s.slice(1);

// --- per-split specification ------------------------------------------------------------------
// Pools, templates, frames, structures and DOB years are split-specific. STREET_TYPES and TITLES are
// closed-class words shared by all splits (documented in the README).
export function splitSpecs() {
  const a = P.assign, specs = {};
  const parts = {
    first: a(P.FIRST_NAMES), last: a(P.LAST_NAMES), streetBases: a(P.STREET_BASES), germanStreets: a(P.GERMAN_STREETS),
    sgAreas: a(P.SG_AREAS), localities: a(P.IN_LOCALITIES), buildings: a(P.BUILDINGS), orgs: a(P.ORGS), places: a(P.PLACES),
    products: a(P.PRODUCTS), rooms: a(P.ROOMS), passwordWords: a(P.PASSWORD_WORDS),
    cities: Object.fromEntries(Object.entries(P.CITIES).map(([country, list]) => [country, a(list)])),
  };
  const years = [];
  for (let y = CONFIG.dob_years[0]; y <= CONFIG.dob_years[1]; y++) years.push(y);
  const yearParts = a(years);
  for (const split of SPLITS) {
    specs[split] = {
      templates: TEMPLATES[split], frames: FRAMES[split], structures: ADDRESS_STRUCTURES[split], years: yearParts[split],
      pools: {
        first: parts.first[split], last: parts.last[split], streetBases: parts.streetBases[split], germanStreets: parts.germanStreets[split],
        sgAreas: parts.sgAreas[split], localities: parts.localities[split], buildings: parts.buildings[split], orgs: parts.orgs[split],
        places: parts.places[split], products: parts.products[split], rooms: parts.rooms[split], passwordWords: parts.passwordWords[split],
        cities: Object.fromEntries(Object.entries(parts.cities).map(([country, s]) => [country, s[split]])),
      },
    };
  }
  return specs;
}

// --- value generators -------------------------------------------------------------------------
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ordinal = d => `${d}${d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th"}`;
function formatDate(rng, y, m, d) {
  const dd = String(d).padStart(2, "0"), mm = String(m).padStart(2, "0");
  return pick(rng, [
    `${d} ${MONTHS[m - 1].slice(0, 3)} ${y}`, `${y}-${mm}-${dd}`, `${mm}/${dd}/${y}`, `${dd}.${mm}.${y}`,
    `${MONTHS[m - 1]} ${ordinal(d)}, ${y}`, `${ordinal(d)} of ${MONTHS[m - 1]} ${y}`, `${dd}/${mm}/${y}`, `${d} ${MONTHS[m - 1]} ${y}`,
  ]);
}
const randomDate = (rng, years) => { const y = pick(rng, years), m = int(rng, 1, 12); return [y, m, int(rng, 1, new Date(Date.UTC(y, m, 0)).getUTCDate())]; };

function addressFields(rng, spec, structure) {
  const p = spec.pools, cityEntry = structure.country === "SG" ? ["Singapore"] : pick(rng, p.cities[structure.country]);
  return {
    num: String(structure.country === "DE" ? int(rng, 1, 120) : int(rng, 1, 999)), unit: rng() < 0.2 ? `${int(rng, 1, 40)}${pick(rng, ["A", "B", "C"])}` : String(int(rng, 1, 40)),
    base: pick(rng, p.streetBases), stype: pick(rng, P.STREET_TYPES), city: cityEntry[0], st: cityEntry[1] ?? "",
    zip: `${int(rng, 1, 9)}${digits(rng, 4)}`, ukpc: `${letters(rng, int(rng, 1, 2))}${int(rng, 1, 9)}${rng() < 0.3 ? int(rng, 0, 9) : ""} ${int(rng, 1, 9)}${letters(rng, 2)}`,
    pin: `${int(rng, 1, 8)}${digits(rng, 5)}`, locality: pick(rng, p.localities), building: pick(rng, p.buildings),
    capc: `${letters(rng, 1)}${int(rng, 0, 9)}${letters(rng, 1)} ${int(rng, 0, 9)}${letters(rng, 1)}${int(rng, 0, 9)}`, aupc: `${int(rng, 2, 7)}${digits(rng, 3)}`,
    destreet: `${pick(rng, p.germanStreets)}${pick(rng, P.GERMAN_SUFFIXES)}`, plz: `${int(rng, 1, 9)}${digits(rng, 4)}`,
    eircode: `${letters(rng, 1)}${digits(rng, 2)} ${letters(rng, 1)}${int(rng, 0, 9)}${letters(rng, 1)}${int(rng, 0, 9)}`,
    sgblk: String(int(rng, 100, 899)), sgarea: pick(rng, p.sgAreas), sgst: String(int(rng, 11, 95)), sgfl: String(int(rng, 2, 25)).padStart(2, "0"), sgpc: `${int(rng, 1, 8)}${digits(rng, 5)}`,
    pobox: String(int(rng, 100, 9999)),
  };
}

function passwordValue(rng, words) {
  const w = () => pick(rng, words), sym = () => pick(rng, ["!", "@", "#", "$", "%", "&", "*", "?", "+"]);
  return pick(rng, [
    () => `${cap(w())}${sym()}${digits(rng, int(rng, 2, 4))}`,
    () => Array.from({ length: int(rng, 10, 16) }, () => pick(rng, "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*")).join(""),
    () => `${w()}-${w()}-${w()}-${digits(rng, 2)}`,
    () => `${w()}${w()}`, // all-letter passphrase: the keyword rules cannot catch these by design
    () => `${w().replace(/a/g, "@").replace(/o/g, "0").replace(/e/g, "3")}${digits(rng, 2)}`,
  ])();
}

function makeGenerators(spec) {
  const p = spec.pools;
  const person = rng => {
    const f = pick(rng, p.first), l = pick(rng, p.last), r = rng();
    if (r < 0.6) return `${f} ${l}`;
    if (r < 0.75) return `${f} ${pick(rng, UPPER)}. ${l}`;
    if (r < 0.9) { let f2 = pick(rng, p.first); if (f2 === f) f2 = p.first[(p.first.indexOf(f) + 1) % p.first.length]; return `${f} ${f2} ${l}`; }
    return `${f} ${l}`.toUpperCase();
  };
  return {
    PERSON: { label: "PERSON", value: person },
    PERSON_FIRST: { label: "PERSON", value: rng => pick(rng, p.first) },
    ADDRESS: { label: "ADDRESS", value: (rng, record) => { const s = pick(rng, spec.structures); record.structure_ids.push(s.id); const f = addressFields(rng, spec, s); return s.fmt.replace(/\{([a-z]+)\}/g, (_, k) => { if (!(k in f)) throw new Error(`unknown field ${k}`); return f[k]; }); } },
    DOB: { label: "DATE_OF_BIRTH", value: rng => formatDate(rng, ...randomDate(rng, spec.years)) },
    PASSWORD: { label: "PASSWORD", value: rng => passwordValue(rng, p.passwordWords) },
    TITLE: { value: rng => pick(rng, P.TITLES) },
    ORG: { value: rng => pick(rng, p.orgs) },
    PLACE: { value: rng => pick(rng, p.places) },
    STREETNAME: { value: rng => `${pick(rng, p.streetBases)} ${pick(rng, P.STREET_TYPES)}` },
    PRODUCT: { value: rng => pick(rng, p.products) },
    ROOM: { value: rng => pick(rng, p.rooms) },
    SKU: { value: rng => `${letters(rng, 2)}-${digits(rng, 4)}-${letters(rng, 1)}` },
    REF: { value: rng => `CR-${int(rng, 2021, 2027)}-${digits(rng, 6)}` },
    VERSION: { value: rng => `v${int(rng, 1, 9)}.${int(rng, 0, 20)}.${int(rng, 0, 9)}` },
    DATE: { value: rng => formatDate(rng, ...randomDate(rng, [2021, 2022, 2023, 2024, 2025, 2026, 2027])) },
    MONEY: { value: rng => pick(rng, [`$${int(rng, 1, 99)}.${int(rng, 0, 9)}M`, `€${int(rng, 10, 990)},000`, `₹${int(rng, 1, 90)}.${int(rng, 0, 9)} lakh`]) },
    QUARTER: { value: rng => `Q${int(rng, 1, 4)} ${int(rng, 2021, 2026)}` },
  };
}

// Fill slots left to right; labelled slots record [start, end) in the final text.
function fill(template, gens, rng, record, out) {
  const re = /\{([A-Z_]+)\}/g; let last = 0, m;
  while ((m = re.exec(template))) {
    out.text += template.slice(last, m.index); last = re.lastIndex;
    const gen = gens[m[1]]; if (!gen) throw new Error(`unknown slot ${m[1]} in ${JSON.stringify(template)}`);
    const value = gen.value(rng, record), start = out.text.length;
    out.text += value;
    if (gen.label) out.entities.push({ label: gen.label, start, end: out.text.length });
  }
  out.text += template.slice(last);
}

const KIND_OF = { PERSON: "single", ADDRESS: "single", DOB: "single", PASSWORD: "single", MULTI: "multi", NEGATIVE: "negative" };
const CATEGORY_OF = { DOB: "DATE_OF_BIRTH" };

export function generateSplit(split, spec, { seed = CONFIG.seed, counts = CONFIG.counts[split] } = {}) {
  const rng = rngFor(seed, split), gens = makeGenerators(spec), rows = [], seen = new Set();
  for (const [templateKey, count] of Object.entries(counts)) {
    const templates = spec.templates[templateKey]; if (!templates?.length) throw new Error(`${split}: no ${templateKey} templates`);
    for (let n = 0; n < count; n++) {
      let row = null;
      for (let attempt = 0; attempt < 50 && !row; attempt++) {
        const ti = Math.floor(rng() * templates.length), fi = Math.floor(rng() * spec.frames.length), frame = spec.frames[fi];
        const record = { structure_ids: [] }, body = { text: "", entities: [] };
        fill(templates[ti], gens, rng, record, body);
        const at = frame.indexOf("{body}"), text = frame.slice(0, at) + body.text + frame.slice(at + 6);
        if (seen.has(text)) continue;
        seen.add(text);
        row = {
          id: `${split}-${String(rows.length).padStart(5, "0")}`, split, kind: KIND_OF[templateKey], category: CATEGORY_OF[templateKey] ?? templateKey,
          template_id: `${split}:${templateKey}:${ti}`, frame_id: `${split}:frame:${fi}`, structure_ids: record.structure_ids,
          text, entities: body.entities.map(e => ({ ...e, start: e.start + at, end: e.end + at })),
        };
      }
      if (!row) throw new Error(`${split}: could not generate a unique ${templateKey} record`);
      rows.push(row);
    }
  }
  return rows;
}

export function generateAll({ seed = CONFIG.seed, specs = splitSpecs() } = {}) {
  return Object.fromEntries(SPLITS.map(split => [split, generateSplit(split, specs[split], { seed })]));
}

export const toJsonl = rows => rows.map(r => JSON.stringify(r)).join("\n") + "\n";
const sha256 = text => createHash("sha256").update(text).digest("hex");

export function buildManifest(data) {
  const splits = {};
  for (const split of SPLITS) {
    const rows = data[split], entityCounts = {}, categoryCounts = {}, templateUse = {}, structureUse = {};
    for (const r of rows) {
      categoryCounts[r.category] = (categoryCounts[r.category] || 0) + 1;
      templateUse[r.template_id] = (templateUse[r.template_id] || 0) + 1;
      for (const s of r.structure_ids) structureUse[s] = (structureUse[s] || 0) + 1;
      for (const e of r.entities) entityCounts[e.label] = (entityCounts[e.label] || 0) + 1;
    }
    const uses = Object.values(templateUse);
    splits[split] = {
      records: rows.length, sha256: sha256(toJsonl(rows)), categories: categoryCounts, entities: entityCounts,
      multiline_addresses: rows.flatMap(r => r.entities.filter(e => e.label === "ADDRESS" && r.text.slice(e.start, e.end).includes("\n"))).length,
      templates: { distinct: uses.length, min_uses: Math.min(...uses), max_uses: Math.max(...uses) }, address_structures: structureUse,
    };
  }
  return { generator: "benchmarks/training_data/generate.mjs", version: CONFIG.version, seed: CONFIG.seed, splits };
}

// --- CLI ---------------------------------------------------------------------------------------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2), outIndex = argv.indexOf("--out");
  const data = generateAll(), manifest = buildManifest(data), manifestPath = path.join(HERE, "manifest.json");
  if (outIndex >= 0) {
    const out = path.resolve(argv[outIndex + 1]); await mkdir(out, { recursive: true });
    for (const split of SPLITS) await writeFile(path.join(out, `${split}.jsonl`), toJsonl(data[split]));
    await writeFile(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 1) + "\n");
    console.log(`wrote ${SPLITS.map(s => `${s}.jsonl (${data[s].length})`).join(", ")} to ${out}`);
  }
  if (argv.includes("--write-manifest")) { await writeFile(manifestPath, JSON.stringify(manifest, null, 1) + "\n"); console.log("wrote manifest.json"); }
  if (argv.includes("--check")) {
    const stored = JSON.parse(await readFile(manifestPath, "utf8"));
    const same = SPLITS.every(s => stored.splits[s]?.sha256 === manifest.splits[s].sha256);
    console.log(same ? "manifest matches: regenerated data is byte-identical" : "MANIFEST MISMATCH");
    if (!same) process.exit(1);
  }
  if (outIndex < 0 && !argv.includes("--write-manifest") && !argv.includes("--check")) console.log(JSON.stringify(manifest, null, 1));
}
