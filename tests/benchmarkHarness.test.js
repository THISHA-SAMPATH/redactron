import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { generateCorpus, corpusManifest, ibanValid, luhnValid, verhoeffValid, POSITIVE_CATEGORIES } from "../benchmarks/js/corpus.mjs";
import { canonicalize, score } from "../benchmarks/js/scoring.mjs";
import { loadRedactron, runRedactronArm } from "../benchmarks/js/cli.mjs";

const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");

describe("benchmark corpus v2", () => {
  const rows = generateCorpus();
  it("is deterministic, large enough and matches the manifest (and generated file when present)", async () => {
    expect(JSON.stringify(generateCorpus())).toBe(JSON.stringify(rows));
    expect(rows.length).toBeGreaterThanOrEqual(2000);
    const body = rows.map(r => JSON.stringify(r)).join("\n") + "\n";
    const manifest = JSON.parse(await read("benchmarks/data/corpus_v2.manifest.json"));
    if (existsSync(new URL("../benchmarks/data/corpus_v2.jsonl", import.meta.url))) {
      expect(await read("benchmarks/data/corpus_v2.jsonl")).toBe(body);
    }
    expect(createHash("sha256").update(body).digest("hex")).toBe(manifest.sha256);
    expect(corpusManifest(rows).records).toBe(manifest.records);
  });

  it("has valid gold spans and checksum-valid identifiers", () => {
    for (const row of rows) for (const e of row.entities) {
      const value = row.text.slice(e.start, e.end);
      expect(value.length).toBeGreaterThan(0);
      expect(value).toBe(value.trim());
      if (e.label === "IBAN") expect(ibanValid(value)).toBe(true);
      if (e.label === "IN_AADHAAR") expect(verhoeffValid(value.replace(/\D/g, ""))).toBe(true);
      if (e.label === "CREDIT_CARD") expect(luhnValid(value.replace(/\D/g, ""))).toBe(true);
      if (e.label === "EMAIL") expect(value.toLowerCase()).toMatch(/@([a-z]+\.)?example\.(com|org|net)$/); // RFC 2606 only
    }
    for (const c of POSITIVE_CATEGORIES) expect(rows.filter(r => r.split === "test" && r.entities.some(e => e.label === c)).length).toBeGreaterThanOrEqual(20);
    expect(rows.filter(r => r.split === "test" && r.kind === "negative").length).toBeGreaterThanOrEqual(100);
  });

  it("keeps templates and value pools disjoint between test and train/dev", () => {
    const other = rows.filter(r => r.split !== "test"), test = rows.filter(r => r.split === "test");
    const values = (subset, label, f = v => v) => new Set(subset.flatMap(r => r.entities.filter(e => e.label === label).map(e => f(r.text.slice(e.start, e.end)))));
    const overlap = (a, b) => [...a].filter(x => b.has(x));
    // Frame + phrase text before the value: no test context string appears in train/dev.
    const prefixes = subset => new Set(subset.filter(r => r.kind === "positive").map(r => r.text.slice(0, r.entities[0].start)));
    expect(overlap(prefixes(test), prefixes(other))).toEqual([]);
    // Name, street/city and e-mail domain pools are split too.
    expect(overlap(values(test, "PERSON", v => v.split(" ")[0]), values(other, "PERSON", v => v.split(" ")[0]))).toEqual([]);
    expect(overlap(values(test, "ADDRESS", v => v.replace(/^\d+ /, "")), values(other, "ADDRESS", v => v.replace(/^\d+ /, "")))).toEqual([]);
    expect(overlap(values(test, "EMAIL", v => v.toLowerCase().split("@")[1]), values(other, "EMAIL", v => v.toLowerCase().split("@")[1]))).toEqual([]);
  });
});

describe("benchmark scorer", () => {
  const rows = [
    { case_id: "a", split: "test", kind: "positive", text: "call +91 98450 12345 now", entities: [{ label: "PHONE", start: 5, end: 20 }] },
    { case_id: "b", split: "test", kind: "positive", text: "mail x@example.com", entities: [{ label: "EMAIL", start: 5, end: 18 }] },
    { case_id: "n", split: "test", kind: "negative", category: "UUID", text: "id 1234", entities: [] },
  ];
  const map = { PHONE: "PHONE", EMAIL: "EMAIL" };
  const preds = new Map([
    ["a", { predictions: canonicalize([{ start: 9, end: 20, label: "PHONE" }], map) }],          // overlaps, not exact
    ["b", { predictions: canonicalize([{ start: 5, end: 18, label: "EMAIL" }, { start: 0, end: 4, label: "EMAIL" }], map) }],
    ["n", { predictions: canonicalize([{ start: 3, end: 7, label: "AZURE_ID" }], map) }],       // unmapped, still a flagged negative
  ]);
  const result = score(rows, preds, { categories: ["PHONE", "EMAIL"], splits: ["test"] }).test;
  it("distinguishes exact from overlap matches and counts FP/FN", () => {
    expect(result.categories.PHONE.exact).toMatchObject({ tp: 0, fp: 1, fn: 1 });
    expect(result.categories.PHONE.overlap).toMatchObject({ tp: 1, fp: 0, fn: 0 });
    expect(result.categories.EMAIL.exact).toMatchObject({ tp: 1, fp: 1, fn: 0, precision: 0.5, recall: 1 });
    expect(result.micro.exact).toMatchObject({ tp: 1, fp: 2, fn: 1 });
  });
  it("counts any prediction on a hard negative toward record FPR and reports unmapped labels", () => {
    expect(result.hard_negatives).toMatchObject({ records: 1, flagged: 1, record_fpr: 1 });
    expect(result.unmapped_predictions).toEqual({ AZURE_ID: 1 });
  });
  it("refuses to score a record with no predictions", () => {
    expect(() => score(rows, new Map(), { categories: ["PHONE"], splits: ["test"] })).toThrow(/missing predictions/);
  });
});

describe("Redactron arm uses the shipped detector", () => {
  it("loads src/redaction.js byte-for-byte and runs its redactText rules", async () => {
    const { api, sha256, file } = await loadRedactron();
    expect(file).toBe("src/redaction.js");
    expect(sha256).toBe(createHash("sha256").update(await readFile(new URL("../src/redaction.js", import.meta.url))).digest("hex"));
    const [record] = runRedactronArm(api, [{ case_id: "x", text: "token eyJabcdefgh.eyJpayload1234.signature_99" }], { warmupPasses: 0 });
    expect(record.predictions).toEqual([{ start: 6, end: 45, label: "JWT" }]);
  });
});

describe("rules v2 regressions (phone / IBAN / PAN)", async () => {
  const { api } = await loadRedactron();
  const types = text => api.redactText(text, {}, []).hits.map(h => `${h.type}:${text.slice(h.start, h.end)}`);
  it("detects only checksum-valid IBANs, compact or spaced", () => {
    expect(types("pay DE89370400440532013000 now")).toEqual(["IBAN:DE89370400440532013000"]);
    expect(types("pay GB29 NWBK 6016 1331 9268 19 now")).toEqual(["IBAN:GB29 NWBK 6016 1331 9268 19"]);
    expect(types("part AB12CDEFGHIJ3456 shipped")).toEqual([]);
    expect(types("pay DE89370400440532013001 now")).toEqual([]); // checksum broken
  });
  it("matches PAN only in issued upper case", () => {
    expect(types("PAN ABCDE1234F")).toEqual(["PAN:ABCDE1234F"]);
    expect(types("coupon PSMUJ7763i")).toEqual([]);
  });
  // Hand-written international formats NOT produced by the corpus generator. This set exposed a v2
  // regression (+33 1 / +61 2 area codes) that was then fixed, so it is a regression test, not an unbiased estimate.
  it("keeps international phone formats and rejects reference-number shapes", () => {
    for (const phone of ["+49 30 901820", "(020) 7946 0958", "+61 2 9374 4000", "1-800-555-0199", "+33 1 23 45 67 89", "+81 3-1234-5678", "+91 80 2345 6789", "022 2345 6789", "+1 415 555 0132", "555.013.4567", "+447700900123", "+86 10 6552 9988", "+65 6123 4567", "+27 21 123 4567", "(415) 555-0100"])
      expect(types(`Call ${phone} today.`)).toContain(`PHONE:${phone}`);
    for (const text of ["ISBN 978-0-306-40615-7", "ISBN 0-306-40615-2", "Order #4021886533 shipped", "ts=1734876543210", "[2026-03-14 09:12:44] INFO ok", "Invoice INV-2026-000123", "version 4.18.2.1", "Tracking number 71234567890123456789"])
      expect(types(text).filter(t => t.startsWith("PHONE"))).toEqual([]);
  });
  it("keeps the documented, still-unfixed ambiguities visible", () => {
    expect(types("PO 4500123456").some(t => t.startsWith("PHONE"))).toBe(true);    // bare 10 digits: indistinguishable without context
    expect(types("version 4.18.2.1")).toEqual(["IPV4:4.18.2.1"]);                // IPv4-shaped versions
  });
  it("Phase 15: the Bearer keyword collision is fixed by a 16-character minimum, at a stated recall cost", () => {
    expect(types("Bearer bonds rallied")).toEqual([]);                           // was BEARER_TOKEN:Bearer bonds
    expect(types("the bearer of this letter")).toEqual([]);
    expect(types("Authorization: Bearer eyJhbGciOi.payload_sig-1")).toEqual(["BEARER_TOKEN:Bearer eyJhbGciOi.payload_sig-1"]);
    expect(types("Bearer abcdef0123456789")).toEqual(["BEARER_TOKEN:Bearer abcdef0123456789"]);   // exactly 16
    expect(types("Bearer abcdef012345678")).toEqual([]);                                        // 15: now missed (documented)
  });
  it("Phase 15: a UUID is labelled UUID, not AZURE_ID", () => {
    expect(types("id 123e4567-e89b-12d3-a456-426614174000")).toEqual(["UUID:123e4567-e89b-12d3-a456-426614174000"]);
  });
});

describe("rules + NER merge (Phase 3 step 1 harness)", () => {
  it("passes only spans at or above the threshold, lets rules win overlaps, and can cut spans at a line break", async () => {
    const { mergeNerArm, loadRedactron } = await import("../benchmarks/js/cli.mjs");
    const { api } = await loadRedactron();
    const rows = [{ case_id: "x", text: "patient name: Leila Lopez\n\nRegards, mail leila@example.test" }];
    const at = s => rows[0].text.indexOf(s);
    const ner = [{ case_id: "x", predictions: [
      { start: at("Leila Lopez"), end: at("Regards") + 7, label: "PERSON", score: 0.5 },
      { start: at("leila@"), end: at("leila@") + 5, label: "PERSON", score: 0.9 },
      { start: 0, end: 7, label: "ADDRESS", score: 0.1 },
    ] }];
    const spans = rec => rec[0].predictions.map(p => `${p.label}:${rows[0].text.slice(p.start, p.end)}`);
    expect(spans(mergeNerArm(api, rows, ner, 0.2, { trimLines: true }))).toEqual(["PERSON:Leila Lopez", "EMAIL:leila@example.test"]);
    expect(spans(mergeNerArm(api, rows, ner, 0.2))).toEqual(["PERSON:Leila Lopez\n\nRegards", "EMAIL:leila@example.test"]);
    expect(spans(mergeNerArm(api, rows, ner, 0.6))).toEqual(["EMAIL:leila@example.test"]);
    expect(() => mergeNerArm(api, rows, [], 0.2)).toThrow(/no model predictions/);
  });
});
