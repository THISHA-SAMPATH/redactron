import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { collectSensitiveTokens, redactText as goalRedact, goalLiteralsFor } from "../src/agentLoop.js";
import { loadCorpus, loadRedactron } from "../benchmarks/js/cli.mjs";

const root = new URL("../", import.meta.url);
const source = path => readFile(new URL(path, root), "utf8");
const TIMERS = { setTimeout, clearTimeout, setInterval, clearInterval };

// Synthetic values only.
const PAN_LOWER = "abcpe1234f";                        // valid holder type (P), lower case
const IBAN_LOWER = "de89370400440532013000";           // checksum-valid, lower case
const IBAN_LOWER_SPACED = "gb29 nwbk 6016 1331 9268 19";
const PHONE_SPACED = "9 8 4 5 0 1 2 3 4 5";
const PHONE_HYPHENS = "9-8-4-5-0-1-2-3-4-5";
const PHONE_CC_SPACED = "+91 9 8 4 5 0 1 2 3 4 5";

const { api } = await loadRedactron();
const spans = (text, profile) => api.redactText(text, {}, [], { profile }).hits.map(h => `${h.type}:${text.slice(h.start, h.end)}`);

describe("goal redaction restores lower-case PAN/IBAN and spaced-digit phones", () => {
  it.each([
    [`please update my PAN ${PAN_LOWER} on the form`, PAN_LOWER, "PAN"],
    [`file the return for ${PAN_LOWER} today`, PAN_LOWER, "PAN"],             // no keyword: goal-only holder-type rule
    [`transfer to ${IBAN_LOWER} by friday`, IBAN_LOWER, "IBAN"],
    [`refund to ${IBAN_LOWER_SPACED} please`, IBAN_LOWER_SPACED, "IBAN"],
    [`call me on ${PHONE_SPACED} after noon`, PHONE_SPACED, "PHONE"],
    [`call me on ${PHONE_HYPHENS} after noon`, PHONE_HYPHENS, "PHONE"],
    [`whatsapp ${PHONE_CC_SPACED} tomorrow`, PHONE_CC_SPACED, "PHONE"],
  ])("redacts %j", (goal, raw, type) => {
    const redacted = goalRedact(goal);
    expect(redacted).not.toContain(raw);
    expect(redacted).toContain(`[GOAL_${type}_1]`);
    expect(collectSensitiveTokens(goal)).toEqual([{ token: `[GOAL_${type}_1]`, original: raw }]);
  });

  it("protects lower-case PAN after a keyword and lower-case IBAN/spaced phones in page text too", () => {
    expect(spans(`PAN: ${PAN_LOWER}`, "page")).toEqual([`PAN:${PAN_LOWER}`]);
    expect(spans(`iban ${IBAN_LOWER}`, "page")).toEqual([`IBAN:${IBAN_LOWER}`]);
    expect(spans(`phone ${PHONE_SPACED}`, "page")).toEqual([`PHONE:${PHONE_SPACED}`]);
  });
});

describe("Phase 2 false-positive fixes still hold", () => {
  it.each(["page", "goal"])("rejects reference-number shapes in the %s profile", profile => {
    for (const text of [
      "coupon PSMUJ7763i applies",            // booking code, 4th char not a PAN holder type
      "voucher code QZXKA1234b",              // lower-case-suffixed booking code (K is not a holder type)
      "part ab12cdefghij3456 shipped",        // lower-case IBAN shape, checksum fails
      "pay de89370400440532013001 now",       // checksum broken by one digit
      "ISBN 978-0-306-40615-7", "ts=1734876543210", "[2026-03-14 09:12:44] INFO ok", "version 4.18.2.1",
      "Order # 4 0 2 1 8 8 6 5 3 3 shipped",  // spaced digits after a reference keyword
      "pages 1 2 3 4 5 6 7 8 9 10 next",      // pagination: last group is two digits
      "code 9 8-4 5 0 1 2 3 4 5",             // mixed separators
      "dial 9 8 4 5 0 1 2 3 4",               // 9 digits only
      "DE89 3704 0044 0532 0130 00",          // IBAN digits must not become a phone
    ]) expect(spans(text, profile).filter(s => /^(PAN|IBAN|PHONE):/.test(s) && !s.startsWith("IBAN:DE89"))).toEqual([]);
  });

  it("documents the goal-only trade-off: holder-type lower-case codes are tokenised in goals, not in page text", () => {
    expect(spans("reservation eiqpa9377s", "goal")).toEqual(["PAN:eiqpa9377s"]);
    expect(spans("reservation eiqpa9377s", "page")).toEqual([]);
  });
});

describe("goal and page enforcement stay consistent", () => {
  it("goal profile is a superset of the page profile on every train/dev corpus record", async () => {
    const rows = (await loadCorpus()).filter(r => r.split !== "test");
    for (const row of rows) {
      const goal = new Set(spans(row.text, "goal"));
      for (const s of spans(row.text, "page")) expect(goal.has(s), `${row.case_id}: ${s}`).toBe(true);
    }
  });

  it("an approved fill carries its goal originals as protected literals, typed from the goal token", () => {
    const tokens = collectSensitiveTokens(`use ${PAN_LOWER} and ${PHONE_SPACED}`);
    expect(goalLiteralsFor("[GOAL_PAN_1] / [GOAL_PHONE_1] / [GOAL_EMAIL_9]", tokens)).toEqual([{ value: PAN_LOWER, type: "PAN" }, { value: PHONE_SPACED, type: "PHONE" }]);
    expect(goalLiteralsFor("no tokens here", tokens)).toEqual([]);
  });

  it("a goal secret filled into the page stays redacted in later snapshots, only for this session", async () => {
    const field = { tagName: "INPUT", type: "text", innerText: "", disabled: false, readOnly: false, parentElement: null, nodeType: 1, value: `ref ${PAN_LOWER}`, getAttribute: n => (n === "type" ? "text" : n === "aria-label" ? "Tax id" : null), getBoundingClientRect: () => ({ x: 10, y: 10, width: 100, height: 20, right: 110, bottom: 30, top: 10, left: 10 }) };
    const window = { innerWidth: 800, innerHeight: 600, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }), Redactron: {} };
    const document = { querySelectorAll: () => [field], title: "Form" };
    for (const file of ["src/redaction.js", "src/tokenVault.js", "src/pageStateExtractor.js"]) runInNewContext(await source(file), { window, document, location: { origin: "https://example.test", pathname: "/" }, Date, Map, Number, Array, String, Math, URL, ...TIMERS });
    const vault = window.Redactron.createTokenVault();
    const snapshot = async () => JSON.stringify((await window.Redactron.extractSnapshot({ vault })).snapshot);
    const value = async () => (await window.Redactron.extractSnapshot({ vault })).snapshot.elements[0].value;
    expect(await value()).toBe(`ref ${PAN_LOWER}`); // page rules alone do not recognise it (no keyword, lower case)
    vault.protectLiterals([{ value: PAN_LOWER, type: "PAN" }, { value: "x", type: "PAN" }, { value: "abcd1", type: "bad type" }]);
    expect(vault.literals()).toEqual([{ value: PAN_LOWER, type: "PAN" }]);
    expect(await value()).toMatch(/^ref \[PAN_\d+\]$/);
    expect((await snapshot()).toLowerCase()).not.toContain(PAN_LOWER); // no field of the snapshot keeps it
    field.value = `REF ${PAN_LOWER.toUpperCase()}`; // case changes do not bypass it
    expect(await value()).toMatch(/^REF \[PAN_\d+\]$/);
    expect((await snapshot()).toLowerCase()).not.toContain(PAN_LOWER);
    vault.wipe();
    field.value = `ref ${PAN_LOWER}`;
    expect(await value()).toBe(`ref ${PAN_LOWER}`);
  });

  it("the content script registers protected literals only with an approved fill in the active session", async () => {
    let seenVault = null, listener;
    const window = { Redactron: {} };
    const chrome = { runtime: { id: "ext", onMessage: { addListener: fn => { listener = fn; } }, sendMessage: async () => ({}), connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }) } };
    const context = { window, document: { documentElement: { appendChild() {} }, querySelectorAll: () => [] }, chrome, location: { href: "https://example.test/", origin: "https://example.test" }, URL, Map, addEventListener() {}, ...TIMERS };
    runInNewContext(await source("src/tokenVault.js"), context);
    Object.assign(window.Redactron, { extractSnapshot: async opts => { seenVault = opts.vault; return { snapshot: { elements: [] } }; }, executeProposal: async (_id, opts) => { await opts.refreshSnapshot(); return { ok: true, executed: true }; }, cancelProposal() {}, showGuide() {}, hideGuide() {}, showEnded() {} });
    runInNewContext(await source("src/content.js"), context);
    const call = message => new Promise(resolve => listener(message, { id: "ext" }, resolve));
    const literals = [{ value: PAN_LOWER, type: "PAN" }];
    await call({ type: "EXECUTE_PROPOSAL", sessionId: "s1", proposalId: "p", fillValue: PAN_LOWER, protectLiterals: literals }); // no session yet
    await call({ type: "BEGIN_SESSION", sessionId: "s1" });
    await call({ type: "EXECUTE_PROPOSAL", sessionId: "s1", proposalId: "p", protectLiterals: literals }); // not a fill
    expect(seenVault.literals()).toEqual([]);
    await call({ type: "EXECUTE_PROPOSAL", sessionId: "s1", proposalId: "p", fillValue: PAN_LOWER, protectLiterals: literals });
    expect(seenVault.literals()).toEqual(literals);
    await call({ type: "END_SESSION", sessionId: "s1" });
    expect(seenVault.literals()).toEqual([]);
  });
});

describe("Phase 3 step 0: keyword-context DATE_OF_BIRTH and PASSWORD", async () => {
  const probe = JSON.parse(await source("benchmarks/data/phase3_probe.json"));

  it.each(["page", "goal"])("finds every hand-written probe value exactly in the %s profile", profile => {
    for (const { label, text, value } of probe.positives) expect(spans(text, profile), text).toContain(`${label}:${value}`);
  });

  it.each(["page", "goal"])("flags no DATE_OF_BIRTH/PASSWORD in the probe negatives in the %s profile", profile => {
    for (const text of probe.negatives) expect(spans(text, profile).filter(s => /^(DATE_OF_BIRTH|PASSWORD):/.test(s)), text).toEqual([]);
  });

  it("rejects impossible dates, bare dates and future birth years", () => {
    for (const text of ["DOB: 31/02/1990", "DOB 1990-13-01", "born on 1899-12-31", `born on ${new Date().getFullYear() + 1}-01-01`, "meeting on 1990-01-01", "invoice dated 12/04/1965"]) {
      expect(spans(text, "page").filter(s => s.startsWith("DATE_OF_BIRTH:")), text).toEqual([]);
    }
    expect(spans("DOB: 29/02/2000", "page")).toEqual(["DATE_OF_BIRTH:29/02/2000"]);
  });

  it("tokenises goal DOB/password values and types them for protected literals", () => {
    const goal = "sign up with password: S3cure!pass and DOB 03/07/1988";
    const redacted = goalRedact(goal);
    expect(redacted).toBe("sign up with password: [GOAL_PASSWORD_1] and DOB [GOAL_DATE_OF_BIRTH_1]");
    const tokens = collectSensitiveTokens(goal);
    expect(goalLiteralsFor("[GOAL_PASSWORD_1] [GOAL_DATE_OF_BIRTH_1]", tokens)).toEqual([{ value: "S3cure!pass", type: "PASSWORD" }, { value: "03/07/1988", type: "DATE_OF_BIRTH" }]);
  });

  it("verification still passes on redacted output (no keyword-led residue)", () => {
    const result = api.redactText("password: hunter2!! and DOB: 1990-01-01", {}, []);
    expect(result).toMatchObject({ redacted: "password: [PASSWORD_1] and DOB: [DATE_OF_BIRTH_1]", verified: true });
  });
});
