// Phase 7: the historical benchmark record stays reproducible and untouched, the challenge corpus is
// a properly separated dataset, and the extra metrics mean what the report says they mean.
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { generateCorpus } from "../benchmarks/js/corpus.mjs";
import { buildReport, loadLabelMap } from "../benchmarks/js/cli.mjs";
import { verifyLock } from "../benchmarks/js/baseline_lock.mjs";
import { leakage, falseAlarms, entityCoverage, evaluate } from "../benchmarks/js/extended.mjs";
import { generateChallenge, challengeManifest, luhnValid, verhoeffValid, ibanValid, FAMILIES } from "../benchmarks/challenge/generate.mjs";
import { parseManual } from "../benchmarks/js/phase7.mjs";

const root = new URL("../", import.meta.url);
const json = async rel => JSON.parse(await readFile(new URL(rel, root), "utf8"));
const sha = text => createHash("sha256").update(text).digest("hex");

describe("historical baseline (Phase 2 / Phase 3) is preserved", () => {
  it("every locked file (corpus manifest, frozen rules, scorer, predictions, reports, pre-registration) is unchanged", async () => {
    const result = await verifyLock();
    expect({ changed: result.changed, missing: result.missing, added: result.added }).toEqual({ changed: [], missing: [], added: [] });
    expect(result.files).toBeGreaterThanOrEqual(33);
  });

  it("re-scoring the committed v2 predictions with the common scorer reproduces the committed report exactly", async () => {
    const rows = generateCorpus(), manifest = await json("benchmarks/data/corpus_v2.manifest.json");
    expect(sha(rows.map(r => JSON.stringify(r)).join("\n") + "\n")).toBe(manifest.sha256);
    const files = (await readdir(new URL("benchmarks/results/v2/", root))).filter(f => /^predictions_.*\.json$/.test(f)).sort();
    const payloads = await Promise.all(files.map(f => json(`benchmarks/results/v2/${f}`)));
    for (const p of payloads) expect(p.corpus_sha256).toBe(manifest.sha256);
    const committed = await json("benchmarks/results/v2/report.json");
    const rebuilt = await buildReport(rows, payloads, await loadLabelMap());
    expect(Object.keys(rebuilt).sort()).toEqual(Object.keys(committed.arms).sort());
    for (const arm of Object.keys(rebuilt)) expect(JSON.parse(JSON.stringify(rebuilt[arm].metrics)), arm).toEqual(committed.arms[arm].metrics);
  }, 60000);
});

describe("challenge corpus v1 is a separate, governed synthetic dataset", () => {
  const rows = generateChallenge();
  it("is deterministic and matches its committed manifest", async () => {
    const manifest = await json("benchmarks/data/challenge_v1.manifest.json");
    const body = rows.map(r => JSON.stringify(r)).join("\n") + "\n";
    expect(sha(body)).toBe(manifest.sha256);
    expect(sha(generateChallenge().map(r => JSON.stringify(r)).join("\n") + "\n")).toBe(manifest.sha256);
    expect({ ...challengeManifest(rows), sha256: manifest.sha256, generator: manifest.generator }).toEqual(manifest);
  });

  it("covers every investigation area in both splits, with every gold label present in both", () => {
    for (const family of Object.keys(FAMILIES)) for (const split of ["dev", "test"]) expect(rows.filter(r => r.family === family && r.split === split).length, `${family}/${split}`).toBeGreaterThanOrEqual(40);
    const labels = split => new Set(rows.filter(r => r.split === split).flatMap(r => r.entities.map(e => e.label)));
    expect([...labels("dev")].sort()).toEqual([...labels("test")].sort());
    expect(rows.filter(r => r.family === "context_dependent" && r.split === "dev" && r.kind === "negative").length).toBeGreaterThan(0);
    expect(rows.filter(r => r.family === "context_dependent" && r.split === "test" && r.kind === "negative").length).toBeGreaterThan(0);
  });

  it("keeps templates and value pools disjoint between dev and test", () => {
    const templates = split => new Set(rows.filter(r => r.split === split).map(r => r.template_id));
    expect([...templates("dev")].filter(t => templates("test").has(t))).toEqual([]);
    const values = (split, label, f = v => v) => new Set(rows.filter(r => r.split === split).flatMap(r => r.entities.filter(e => e.label === label).map(e => f(r.text.slice(e.start, e.end)))));
    const shared = (a, b) => [...a].filter(x => b.has(x));
    const domain = v => (v.match(/@([a-z.]+)$/i) || [])[1];
    expect(shared(values("dev", "EMAIL", domain), values("test", "EMAIL", domain)).filter(Boolean)).toEqual([]);
    expect(shared(values("dev", "PERSON"), values("test", "PERSON"))).toEqual([]);
  });

  it("has exact gold spans, checksum-valid identifiers and only synthetic contact data", () => {
    for (const row of rows) for (const e of row.entities) {
      const value = row.text.slice(e.start, e.end).replace(/[\u200b\u00ad]/g, "");
      expect(value.trim().length).toBeGreaterThan(0);
      if (e.label === "CREDIT_CARD") expect(luhnValid(value), value).toBe(true);
      if (e.label === "IN_AADHAAR") expect(verhoeffValid(value.replace(/[\uff10-\uff19]/g, d => String(d.charCodeAt(0) - 0xff10))), value).toBe(true);
      if (e.label === "IBAN") expect(ibanValid(value), value).toBe(true);
      if (e.label === "EMAIL" && value.includes("@")) expect(value.toLowerCase()).toMatch(/example\.(com|org|net)$/);
      if (e.label === "IP_ADDRESS") expect(value).toMatch(/^(192\.0\.2|198\.51\.100|203\.0\.113)\./);
    }
  });
});

describe("manual adversarial set", () => {
  it("parses gold spans exactly and fills secret placeholders at load time only", async () => {
    const file = await json("benchmarks/data/manual_adversarial_v1.json"), raw = JSON.stringify(file);
    expect(raw).not.toMatch(/ghp_[A-Za-z0-9]{20}|AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]{10,}\.|BEGIN [A-Z ]*PRIVATE KEY/);
    const cases = parseManual(file.cases);
    expect(cases).toHaveLength(file.cases.length);
    const m19 = cases.find(c => c.case_id === "m19");
    expect(m19.text.slice(m19.entities[0].start, m19.entities[0].end)).toMatch(/^ghp_[A-Za-z0-9]{36}$/);
    for (const c of cases) expect(c.text).not.toMatch(/[⟦⟧]|\{\{/);
    expect(parseManual(file.cases)).toEqual(cases); // deterministic
  });
});

describe("Phase 7 metrics", () => {
  const row = { case_id: "x", split: "test", kind: "positive", category: "EMAIL", text: "mail a b@example.com now", entities: [{ label: "EMAIL", start: 5, end: 20 }] };
  it("counts leakage label-agnostically and ignores whitespace", () => {
    expect(entityCoverage(row.text, row.entities, [{ start: 5, end: 20, label: "NUMERIC_ID" }])[0]).toEqual({ label: "EMAIL", chars: 14, leaked: 0 });
    expect(entityCoverage(row.text, row.entities, [{ start: 7, end: 20, label: "EMAIL" }])[0].leaked).toBe(1);
    const l = leakage([row], new Map([["x", { predictions: [] }]]));
    expect(l).toMatchObject({ entities: 1, leaking: 1, exposed: 1, char_leak_rate: 1, record_leak_rate: 1 });
  });
  it("treats an unverified (blanked) record as leaking nothing", () => {
    expect(leakage([row], new Map([["x", { predictions: [], unverified: true }]]))).toMatchObject({ leaking: 0, char_leak_rate: 0 });
  });
  it("counts false alarms per negative record and type", () => {
    const neg = { case_id: "n", split: "test", kind: "negative", category: "VERSION", text: "v 1.2.3.4", entities: [] };
    const fa = falseAlarms([neg, row], new Map([["n", { predictions: [{ start: 2, end: 9, label: "IPV4" }] }], ["x", { predictions: [] }]]));
    expect(fa).toMatchObject({ negative_records: 1, spans: 1, per_100_records: 100, by_type: { VERSION: { flagged: 1, labels: { IPV4: 1 } } } });
  });
  it("reports FNR as 1 - recall from the common scorer", async () => {
    const m = evaluate([row], [{ case_id: "x", latency_ms: 1, predictions: [{ start: 5, end: 20, label: "EMAIL" }] }], await loadLabelMap(), "redactron_rules", { splits: ["test"] });
    expect(m.test).toMatchObject({ fnr_exact: 0, exact: { tp: 1, fp: 0, fn: 0 } });
  });
});

describe("external benchmark (Nemotron-PII) artifacts", () => {
  it("pins the dataset revision and licence and commits aggregates only, never records", async () => {
    const manifest = await json("benchmarks/external/nemotron_pii.manifest.json"), map = await json("benchmarks/external/nemotron_label_map.json");
    expect(manifest).toMatchObject({ dataset: "nvidia/Nemotron-PII", revision: map.revision, licence: "CC BY 4.0" });
    expect(manifest.source_sha256).toMatch(/^[0-9a-f]{64}$/);
    const canonical = new Set((await loadLabelMap()).canonical_categories);
    for (const target of Object.values(map.map)) expect(canonical.has(target), target).toBe(true);
    const raw = await readFile(new URL("benchmarks/results/phase7/external_nemotron_pii.json", root), "utf8"), result = JSON.parse(raw);
    expect(result.converted_sha256).toBe(manifest.converted_sha256);
    const keys = new Set(), entityFields = []; (function walk(o) { if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { keys.add(k); if (k === "entities") entityFields.push(v); walk(v); } })(result);
    for (const forbidden of ["text", "other_spans", "case_id", "predictions", "start", "end"]) expect(keys.has(forbidden), forbidden).toBe(false);
    expect(entityFields.every(v => typeof v === "number")).toBe(true); // "entities" only ever appears as a count
    // No string value may look like record content (e-mail, long digit runs); hashes are the only long hex strings.
    const strings = []; (function walk(o) { if (typeof o === "string") strings.push(o); else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { strings.push(k); walk(v); } })(result);
    expect(strings.filter(v => !/^[0-9a-f]{40,64}$/.test(v) && /@|\d{9,}/.test(v))).toEqual([]);
    expect(raw.length).toBeLessThan(150000);
  });

  it("any-PII precision and card validity mean what the report says", async () => {
    const { anyPiiPrecision, cardValidity } = await import("../benchmarks/external/run_nemotron.mjs");
    const row = { text: "acct 12345678 card 4111111111111111 x", entities: [{ label: "CREDIT_CARD", start: 19, end: 35 }], other_spans: [{ label: "account_number", start: 5, end: 13 }] };
    const records = [{ predictions: [{ start: 5, end: 13, label: "PHONE" }, { start: 19, end: 35, label: "CREDIT_CARD" }, { start: 36, end: 37, label: "X" }] }];
    expect(anyPiiPrecision([row], records)).toMatchObject({ predicted: 3, on_pii: 2, off_target_by_rule: { X: 1 } });
    const bad = { ...row, text: "acct 12345678 card 4111111111111112 x" };
    expect(cardValidity([row, bad], [records[0], records[0]])).toMatchObject({ gold_cards: 2, luhn_valid: 1, luhn_valid_fully_redacted: 1, luhn_valid_recall: 1 });
  });
});
