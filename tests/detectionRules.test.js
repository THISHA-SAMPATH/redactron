// Phase 17: the two widened rules (spaced SSN, card number wrapped onto a second line), with the negatives that bound them.
// Synthetic values only: the card numbers are generated to pass Luhn, the SSNs are made up.
import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

async function loadRedactor() {
  const code = await readFile(new URL("../src/redaction.js", import.meta.url), "utf8");
  const window = { Redactron: {} };
  runInNewContext(code, { window, Map, Set, Number, String, Array, RegExp, Math, Date });
  return window.Redactron;
}
const types = (redact, text, profile) => redact.redactText(text, {}, [], profile ? { profile } : {}).hits.map(h => [h.type, text.slice(h.start, h.end)]);
const luhnValid = digits => {
  let sum = 0, alt = false;
  for (let i = digits.length - 1; i >= 0; i--) { let n = +digits[i]; if (alt) { n *= 2; if (n > 9) n -= 9; } sum += n; alt = !alt; }
  return sum % 10 === 0;
};
const withCheckDigit = body => [..."0123456789"].map(d => body + d).find(luhnValid);

describe("detection rules: SSN", () => {
  it("finds an SSN written with spaces around the hyphens, in both profiles", async () => {
    const redact = await loadRedactor();
    for (const profile of [undefined, "goal"]) {
      expect(types(redact, "SSN on file: 327 - 72 - 1224 thanks", profile)).toContainEqual(["SSN", "327 - 72 - 1224"]);
      expect(types(redact, "SSN 327-72-1224", profile)).toContainEqual(["SSN", "327-72-1224"]);
    }
  });
  it("does not take mixed spacing or a score line as an SSN", async () => {
    const redact = await loadRedactor();
    expect(types(redact, "ref 327 -72- 1224").some(([t]) => t === "SSN")).toBe(false);
    expect(types(redact, "final 3 - 2 - 1 countdown").some(([t]) => t === "SSN")).toBe(false);
    expect(types(redact, "range 2023 - 12 - 2024").some(([t]) => t === "SSN")).toBe(false);
  });
});

describe("detection rules: card number", () => {
  const card = withCheckDigit("536961469288049"); // 16 digits, Luhn-valid by construction
  const wrapped = `${card.slice(0, 4)} ${card.slice(4, 8)}\n${card.slice(8, 12)} ${card.slice(12)}`;
  it("finds a Luhn-valid card number wrapped onto a second line", async () => {
    const redact = await loadRedactor();
    expect(types(redact, `Card:\n${wrapped}\nexp 09/29`)).toContainEqual(["CREDIT_CARD", wrapped]);
    expect(types(redact, `Card ${wrapped}`, "goal")).toContainEqual(["CREDIT_CARD", wrapped]);
  });
  it("still rejects a wrapped number that fails the Luhn check", async () => {
    const redact = await loadRedactor();
    const bad = card.slice(0, -1) + String((+card.at(-1) + 1) % 10);
    const text = `${bad.slice(0, 8)}\n${bad.slice(8)}`;
    expect(types(redact, text).some(([t]) => t === "CREDIT_CARD")).toBe(false);
  });
  it("does not join numbers across a blank line", async () => {
    const redact = await loadRedactor();
    const text = `${card.slice(0, 8)}\n\n${card.slice(8)}`;
    expect(types(redact, text).some(([t]) => t === "CREDIT_CARD")).toBe(false);
  });
});
