import { describe, expect, it } from "vitest";
import { addressLeakage, bootstrap, summarize } from "../benchmarks/training/step2b_eval.mjs";

const text = "Ship to 12 Oak Street, Dublin D02 X285 today";
const gold = { label: "ADDRESS", start: 8, end: 38 }; // "12 Oak Street, Dublin D02 X285"
const row = (id, spans, kind = "positive") => ({ case_id: id, kind, text, entities: kind === "negative" ? [] : [gold] });

describe("step 2B address residual leakage (pre-registration s. 6-7)", () => {
  it("counts a fully redacted address as covered, with no residual and no visible locality", () => {
    const merged = new Map([["a", [{ start: 8, end: 38, label: "ADDRESS" }]]]);
    const out = addressLeakage([row("a")], merged);
    expect(out).toMatchObject({ gold: 1, covered: 1, any_residual: 0, detected: 1, detected_locality_visible: 0, detected_postcode_visible: 0 });
  });

  it("flags the step 1 failure mode: street redacted, locality and postcode left visible", () => {
    const merged = new Map([["a", [{ start: 8, end: 21, label: "ADDRESS" }]]]);
    const out = addressLeakage([row("a")], merged);
    expect(out.covered).toBe(0);
    expect(out.locality_visible_share).toBe(1);
    expect(out.postcode_visible_share).toBe(1);
    expect(out.examples[0].visible).toBe("█████████████, Dublin D02 X285");
    expect(out.mean_residual_fraction).toBeGreaterThan(0.4);
  });

  it("counts coverage by any label but does not count undetected addresses toward the locality share", () => {
    const covered = addressLeakage([row("a")], new Map([["a", [{ start: 0, end: 44, label: "PHONE" }]]]));
    expect(covered.covered).toBe(1);
    const missed = addressLeakage([row("a")], new Map([["a", []]]));
    expect(missed).toMatchObject({ detected: 0, locality_visible_share: 0, any_residual: 1 });
  });
});

describe("step 2B summary and bootstrap", () => {
  const rows = [row("a"), row("b"), row("n", [], "negative")];
  const merged = new Map([["a", [{ start: 8, end: 38, label: "ADDRESS" }]], ["b", [{ start: 8, end: 21, label: "ADDRESS" }]], ["n", [{ start: 0, end: 4, label: "PERSON" }]]]);
  const rules = new Map([["a", []], ["b", []], ["n", []]]);

  it("scores complete-exact ADDRESS and extra flagged negatives against rules alone", () => {
    const s = summarize(rows, merged, rules);
    expect([s.address.tp, s.address.fp, s.address.fn]).toEqual([1, 1, 1]);
    expect(s.address.f1).toBeCloseTo(0.5);
    expect([s.flagged, s.rules_flagged]).toEqual([1, 0]);
  });

  it("is deterministic for a fixed seed and brackets the point estimate", () => {
    const s = summarize(rows, merged, rules);
    const a = bootstrap(s, 500, 2027), b = bootstrap(s, 500, 2027);
    expect(a).toEqual(b);
    expect(a.address_ca_exact_f1[0]).toBeLessThanOrEqual(0.5);
    expect(a.address_ca_exact_f1[1]).toBeGreaterThanOrEqual(0.5);
  });
});
