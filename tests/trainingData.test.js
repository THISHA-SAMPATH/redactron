import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { generateAll, generateSplit, splitSpecs, buildManifest, CONFIG, SPLITS } from "../benchmarks/training_data/generate.mjs";
import { specIsolation, datasetIsolation, evalLeakage, GENERIC_FIELD_LABELS } from "../benchmarks/training_data/isolation.mjs";
import { spanProblems, unlabelledLookalikes } from "../benchmarks/training_data/quality.mjs";
import { TEMPLATES, FRAMES } from "../benchmarks/training_data/templates.mjs";
import { STREET_TYPES } from "../benchmarks/training_data/pools.mjs";

// Closed-class words shared by design (street types, unit words, compass points); not names or places.
const CLOSED_CLASS = new Set([...STREET_TYPES, "Unit", "Plot", "Ship", "Box", "West", "East", "North", "South"]);

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");
const specs = splitSpecs();
const data = generateAll({ specs });
const evalRows = (await read("benchmarks/data/corpus_v2.jsonl")).split("\n").filter(Boolean).map(line => JSON.parse(line));
const clone = value => structuredClone(value);

describe("training data generator (Phase 3 step 2A)", () => {
  it("is deterministic and matches the checked-in manifest byte for byte", async () => {
    const manifest = JSON.parse(await read("benchmarks/training_data/manifest.json"));
    expect(buildManifest(generateAll())).toEqual(manifest);
    expect(manifest.seed).toBe(CONFIG.seed);
  });

  it("produces the configured split sizes and category counts", () => {
    for (const split of SPLITS) {
      const expected = Object.values(CONFIG.counts[split]).reduce((a, b) => a + b, 0);
      expect(data[split]).toHaveLength(expected);
      expect(new Set(data[split].map(r => r.text)).size).toBe(expected);
    }
  });

  it("has valid, non-overlapping, trimmed spans; negatives carry no labels; no unlabelled look-alikes", () => {
    for (const split of SPLITS) {
      expect(spanProblems(data[split])).toEqual([]);
      expect(unlabelledLookalikes(data[split])).toEqual([]);
    }
    for (const r of data.train.slice(0, 400)) for (const e of r.entities) expect(r.text.slice(e.start, e.end).length).toBeGreaterThan(0);
  });

  it("covers multiline and partial addresses, multi-entity records and every label in every split", () => {
    for (const split of SPLITS) {
      const rows = data[split], labels = new Set(rows.flatMap(r => r.entities.map(e => e.label)));
      expect([...labels].sort()).toEqual(["ADDRESS", "DATE_OF_BIRTH", "PASSWORD", "PERSON"]);
      expect(rows.some(r => r.entities.length >= 3)).toBe(true);
      expect(rows.some(r => r.entities.some(e => e.label === "ADDRESS" && r.text.slice(e.start, e.end).includes("\n")))).toBe(true);
      expect(rows.filter(r => r.kind === "negative").length).toBeGreaterThan(0);
    }
    expect(specs.train.structures.some(s => s.partial) && specs.dev.structures.some(s => s.partial)).toBe(true);
  });
});

describe("split isolation", () => {
  it("shares no template, frame, pool value, address structure or DOB year across train/dev/gval", () => {
    expect(specIsolation(specs)).toEqual([]);
    expect(datasetIsolation(data)).toEqual([]);
  });

  it("detects a deliberately shared template", () => {
    const mutated = clone(specs); mutated.dev.templates.PERSON.push(mutated.train.templates.PERSON[0]);
    expect(specIsolation(mutated).some(p => p.startsWith("template"))).toBe(true);
  });

  it("detects a deliberately shared value pool entry, in the spec and in the generated records", () => {
    const mutated = clone(specs); mutated.dev.pools.first = [mutated.train.pools.first[0]];
    expect(specIsolation(mutated).some(p => p.startsWith("pool first"))).toBe(true);
    const leaked = { ...data, dev: generateSplit("dev", mutated.dev, { counts: { PERSON: 50 } }) };
    expect(datasetIsolation(leaked).some(p => p.startsWith("PERSON name token"))).toBe(true);
  });

  it("detects a deliberately shared address structure, frame and DOB year", () => {
    const s1 = clone(specs); s1.gval.structures.push(s1.train.structures[0]);
    expect(specIsolation(s1).some(p => p.startsWith("address structure"))).toBe(true);
    const leaked = { ...data, gval: generateSplit("gval", s1.gval, { counts: { ADDRESS: 200 } }) };
    expect(datasetIsolation(leaked).some(p => p.startsWith("address structure used"))).toBe(true);
    const s2 = clone(specs); s2.dev.frames.push(s2.train.frames[1]);
    expect(specIsolation(s2).some(p => p.startsWith("frame"))).toBe(true);
    const s3 = clone(specs); s3.gval.years.push(s3.train.years[0]);
    expect(specIsolation(s3).some(p => p.startsWith("DOB year"))).toBe(true);
  });
});

describe("independence from the evaluation corpus", () => {
  it("never imports or reads the evaluation corpus generator or data", async () => {
    for (const file of ["generate.mjs", "pools.mjs", "templates.mjs"]) {
      const code = await read(`benchmarks/training_data/${file}`);
      const imports = code.match(/^\s*import\b[^;]*;/gm) ?? [], literals = code.match(/(["'`])[^"'`\n]*\1/g) ?? [];
      for (const statement of [...imports, ...literals]) expect(statement, file).not.toMatch(/corpus|benchmarks\/data|benchmarks\/js/);
    }
  });

  it("shares no texts, entity values, name tokens, street/city names or template phrases with the evaluation corpus", { timeout: 30000 }, () => {
    const findings = evalLeakage(data, TEMPLATES, FRAMES, evalRows);
    for (const key of ["identical_texts", "entity_values", "person_tokens", "address_tokens", "template_segments"]) expect(findings[key], key).toEqual([]);
    // Random dates/passwords may coincide by chance; reported, never more than a handful, and only these labels.
    expect(findings.date_or_password_values.length).toBeLessThan(10);
    expect(findings.date_or_password_values.every(x => /^(DATE_OF_BIRTH|PASSWORD) /.test(x))).toBe(true);
    expect(GENERIC_FIELD_LABELS).toEqual(["date of birth"]);
  });

  it("keeps the step 2 probe's names, streets and places out of the training data", async () => {
    const probe = JSON.parse(await read("benchmarks/data/phase3_step2_probe.json"));
    for (const { label, text, value } of probe.positives) expect(text.includes(value), `${label} value must be in its text`).toBe(true);
    const tokens = new Set(probe.positives.flatMap(p => p.value.split(/[\s,\n]+/)).filter(t => /^\p{Lu}\p{Ll}{3,}/u.test(t) && !CLOSED_CLASS.has(t)));
    const training = SPLITS.flatMap(s => data[s].map(r => r.text)).join("\n");
    for (const token of tokens) expect(new RegExp(`\\b${token}\\b`).test(training), `probe token ${token} appears in training data`).toBe(false);
  });

  it("detects evaluation phrasing and evaluation names when they are deliberately introduced", { timeout: 30000 }, () => {
    const templates = clone(TEMPLATES); templates.train.ADDRESS.push("my address is {ADDRESS}");
    expect(evalLeakage(data, templates, FRAMES, evalRows).template_segments.length).toBeGreaterThan(0);
    const mutated = clone(specs); mutated.train.pools.first = ["Leila"];
    const leaked = { ...data, train: generateSplit("train", mutated.train, { counts: { PERSON: 30 } }) };
    expect(evalLeakage(leaked, TEMPLATES, FRAMES, evalRows).person_tokens.length).toBeGreaterThan(0);
    const streets = clone(specs); streets.train.pools.streetBases = ["Harbor"]; streets.train.structures = [{ id: "x", country: "US", fmt: "{num} {base} Way, {city}, {st} {zip}" }];
    const leakedStreets = { ...data, train: generateSplit("train", streets.train, { counts: { ADDRESS: 30 } }) };
    expect(evalLeakage(leakedStreets, TEMPLATES, FRAMES, evalRows).address_tokens.length).toBeGreaterThan(0);
  });
});
