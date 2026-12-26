// Phase 28 (step 3): keyed value fingerprints (src/valueMatch.js). A goal that names a sensitive value finds the control
// that shows the same value, while neither value crosses between the page and the service worker. Pages are written for
// these tests, not copied from held-out v6.
import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { createHash, createHmac } from "node:crypto";
import "../src/redaction.js";
import { planTask } from "../src/taskEngine.js";
import { collectSensitiveTokens, getGuidePhase, goalValueDigests, newValueKey, planStep, redactText, takeValueMatches } from "../src/agentLoop.js";

const R = globalThis.Redactron;
const source = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const hex = bytes => Buffer.from(bytes).toString("hex");
const KEY_A = "a1".repeat(32), KEY_B = "b2".repeat(32);

const control = (rid, name, item, role = "button") => ({ rid, tag: role === "link" ? "a" : "button", role, accessibleName: name, ...(item ? { item } : {}) });
const IBAN_A = "GB82 WEST 1234 5698 7654 32", IBAN_B = "GB33 BUKB 2020 1555 5555 55", IBAN_C = "DE89 3704 0044 0532 0130 00";
const payees = () => ({ url: "https://bank.example/payees", title: "Payees", headings: ["Payees"], elements: [control("r1", "Add payee"), control("r2", "Edit", `Rent ${IBAN_B}`), control("r3", "Edit", `Savings ${IBAN_A}`), control("r4", "Edit", `Gym ${IBAN_C}`)] });
const inbox = () => ({ url: "https://post.example/inbox", title: "Inbox", headings: ["Inbox"], elements: [control("r1", "New message"), control("r2", "dana.ruiz@example.org Quarterly numbers", "", "link"), control("r3", "eli.park@example.com Team lunch", "", "link"), control("r4", "Archive")] });

// As the service worker and content script do it: goal redacted, a per-guide key, page fingerprints, matches only.
function guide(goal, raw, { keyed = true, pageKey } = {}) {
  const tokens = collectSensitiveTokens(goal), key = keyed ? newValueKey(tokens) : null;
  const { snapshot, hits } = R.redactSnapshot(structuredClone(raw), {}, {});
  const digests = key ? R.snapshotValueDigests(pageKey || key, snapshot, hits) : undefined;
  const response = takeValueMatches({ snapshot, valueDigests: digests }, goalValueDigests(key, tokens));
  const task = planTask(redactText(goal)), step = task.steps[0], phase = getGuidePhase(step.objective, response.snapshot, []);
  const plan = planStep(response.snapshot, { phase, objective: step.objective, sequence: { completedSteps: [], pathname: new URL(raw.url).pathname, phase: phase.phase, targetTopic: phase.targetTopic } });
  return { plan, response, digests };
}

const pickOf = plan => (plan.action === "disambiguate" ? "choice" : plan.rid || null);

describe("Phase 28 step 3: the fingerprint itself", () => {
  it("SHA-256 and HMAC-SHA256 are correct (FIPS 180 'abc', RFC 4231 cases 1, 2 and 6) and agree with node:crypto", () => {
    expect(hex(R.sha256(new TextEncoder().encode("abc")))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(hex(R.hmacSha256(new Uint8Array(20).fill(0x0b), new TextEncoder().encode("Hi There")))).toBe("b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7");
    expect(hex(R.hmacSha256(new TextEncoder().encode("Jefe"), new TextEncoder().encode("what do ya want for nothing?")))).toBe("5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
    expect(hex(R.hmacSha256(new Uint8Array(131).fill(0xaa), new TextEncoder().encode("Test Using Larger Than Block-Size Key - Hash Key First")))).toBe("60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54");
    for (const length of [0, 55, 56, 64, 65, 200]) {
      const data = new Uint8Array(length).map((_, i) => (i * 37 + length) & 255);
      expect(hex(R.sha256(data))).toBe(createHash("sha256").update(data).digest("hex"));
      expect(hex(R.hmacSha256(data.slice(0, 40), data))).toBe(createHmac("sha256", data.slice(0, 40)).update(data).digest("hex"));
    }
  });

  it("the same value written differently matches; another type, another key or a secret does not", () => {
    expect(R.valueDigest(KEY_A, "IBAN", IBAN_A)).toBe(R.valueDigest(KEY_A, "IBAN", "gb82west12345698765432"));
    expect(R.valueDigest(KEY_A, "EMAIL", "Dana.Ruiz@Example.org")).toBe(R.valueDigest(KEY_A, "EMAIL", "dana.ruiz@example.org"));
    expect(R.valueDigest(KEY_A, "PHONE", "020 7946-0958")).toBe(R.valueDigest(KEY_A, "PHONE", "(020) 7946 0958"));
    expect(R.valueDigest(KEY_A, "IBAN", IBAN_A)).not.toBe(R.valueDigest(KEY_A, "IBAN", IBAN_B));
    expect(R.valueDigest(KEY_A, "NUMERIC_ID", "4111111111111111")).not.toBe(R.valueDigest(KEY_A, "CREDIT_CARD", "4111111111111111"));
    expect(R.valueDigest(KEY_A, "IBAN", IBAN_A)).not.toBe(R.valueDigest(KEY_B, "IBAN", IBAN_A));
    expect(R.valueDigest(KEY_A, "IBAN", IBAN_A)).toMatch(/^[0-9a-f]{32}$/);
    for (const type of ["PASSWORD", "PRIVATE_KEY", "JWT", "BEARER_TOKEN", "DATE_OF_BIRTH", "SECRET"]) expect(R.valueDigest(KEY_A, type, "hunter2hunter2")).toBeNull();
    expect(R.valueDigest("not-a-key", "IBAN", IBAN_A)).toBeNull();
  });

  it("a key only for a goal that names an identifier: 256 random bits, new every guide", () => {
    const tokens = collectSensitiveTokens(`edit the payee ${IBAN_A}`), first = newValueKey(tokens), second = newValueKey(tokens);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(second).toMatch(/^[0-9a-f]{64}$/);
    expect(first).not.toBe(second);
    expect(newValueKey(collectSensitiveTokens("open the billing settings"))).toBeNull();
    expect(newValueKey(collectSensitiveTokens("my password is Tr0ub4dor&3x and open settings"))).toBeNull();
  });
});

describe("Phase 28 step 3: what crosses, and what the planner keeps", () => {
  it("the page sends fingerprints per control and field, never a value; the worker keeps only which goal placeholder matched", () => {
    const { digests, response } = guide(`edit the payee ${IBAN_A}`, payees());
    expect(Object.keys(digests).sort()).toEqual(["r2", "r3", "r4"]);
    expect(JSON.stringify(digests)).not.toMatch(/GB82|WEST|5698|GB33|DE89/i);
    expect(digests.r3[0]).toEqual({ field: "item", digest: expect.stringMatching(/^[0-9a-f]{32}$/) });
    expect(response.valueDigests).toBeUndefined();
    expect(response.snapshot.valueMatches).toEqual({ r3: [{ token: "[GOAL_IBAN_1]", field: "item" }] });
    expect(response.snapshot.valueChecked).toBe(true);
    const seen = JSON.stringify(response);
    for (const list of Object.values(digests)) for (const item of list) expect(seen).not.toContain(item.digest);
  });

  it("matches and the checked mark the page itself supplies are dropped; only the worker's own count", () => {
    const forged = { snapshot: { ...R.redactSnapshot(payees(), {}, {}).snapshot, valueMatches: { r2: [{ token: "[GOAL_IBAN_1]", field: "item" }] }, valueChecked: true } };
    const out = takeValueMatches(forged, []).snapshot;
    expect(out.valueMatches).toBeUndefined();
    expect(out.valueChecked).toBeUndefined();
  });

  it("redactSnapshot hits say which control and field they came from", () => {
    const { hits } = R.redactSnapshot(payees(), {}, {});
    expect(hits.filter(hit => hit.type === "IBAN").map(hit => [hit.element, hit.field])).toEqual([[1, "item"], [2, "item"], [3, "item"]]);
  });
});

describe("Phase 28 step 3: the planner", () => {
  it("the row that shows the goal's value is the one proposed; without fingerprints the old answer stands", () => {
    expect(guide(`edit the payee ${IBAN_A.toLowerCase()}`, payees()).plan).toMatchObject({ action: "click", rid: "r3" });
    expect(guide(`edit the payee ${IBAN_C}`, payees()).plan).toMatchObject({ action: "click", rid: "r4" });
    expect(guide(`edit the payee ${IBAN_A}`, payees(), { keyed: false }).plan.rid).not.toBe("r3");
  });

  it("a page fingerprinted with another key matches nothing", () => {
    const { plan, response } = guide(`edit the payee ${IBAN_A}`, payees(), { pageKey: KEY_B });
    expect(response.snapshot.valueMatches).toBeUndefined();
    expect(plan.rid).not.toBe("r3");
  });

  it("a control naming the value in its own name wins over a better-worded one for someone else", () => {
    expect(guide("open the quarterly numbers from eli.park@example.com", inbox()).plan).toMatchObject({ rid: "r3" });
    expect(guide("open the quarterly numbers from eli.park@example.com", inbox(), { keyed: false }).plan).toMatchObject({ rid: "r2" });
  });

  it("when no control shows an email the goal names, another person's message is not proposed", () => {
    const plan = guide("open the message from zoe.hart@example.net", inbox()).plan;
    expect(["r2", "r3"]).not.toContain(plan.rid);
    const rows = { ...inbox(), elements: inbox().elements.map(el => (el.rid === "r1" || el.rid === "r4" ? { ...el, disabled: true } : el)) };
    // With only the two messages left: without fingerprints one of them is put up, with them neither is.
    expect(["r2", "r3", "choice"]).toContain(pickOf(guide("open the message from zoe.hart@example.net", rows, { keyed: false }).plan));
    expect(guide("open the message from zoe.hart@example.net", rows).plan.action).toBe("unclear");
  });

  it("the value names the record, not the action: another record's Delete is not proposed, the record's own is", () => {
    const rows = { ...payees(), elements: [control("r1", "Edit", `Payee ${IBAN_A}`), control("r2", "Delete", `Payee ${IBAN_A}`), control("r3", "Delete", `Payee ${IBAN_B}`), control("r4", "Edit", `Payee ${IBAN_B}`)] };
    expect(guide(`delete payee ${IBAN_A}`, rows).plan).toMatchObject({ action: "click", rid: "r2" });
    expect(guide(`delete payee ${IBAN_B}`, rows).plan).toMatchObject({ action: "click", rid: "r3" });
    const onlyOther = { ...rows, elements: rows.elements.filter(el => el.rid !== "r2") };
    expect(guide(`delete payee ${IBAN_A}`, onlyOther).plan.rid).not.toBe("r3");
  });

  it("a control of the goal's record whose verb is another one gets no lift from the value", () => {
    const rows = { ...payees(), elements: [control("r1", "Add note", `Payee ${IBAN_A}`), control("r2", "Delete", `Payee ${IBAN_B}`)] };
    expect(["r1", "r2"]).not.toContain(guide(`delete payee ${IBAN_A}`, rows).plan.rid);
  });

  it("a goal value that no control shows is not searched for, as words or at all", () => {
    const withSearch = { ...inbox(), elements: [...inbox().elements.filter(el => el.rid !== "r1"), { rid: "r5", tag: "input", type: "search", role: "searchbox", accessibleName: "Search messages" }] };
    for (const keyed of [true, false]) {
      const plan = guide("open the message from zoe.hart@example.net", withSearch, { keyed }).plan;
      expect(plan.rid).not.toBe("r5");
      expect(JSON.stringify(plan)).not.toMatch(/goal email|zoe/i);
    }
    // A goal with no value still falls back to the search box.
    expect(guide("find the travel policy", withSearch).plan).toMatchObject({ action: "fill", rid: "r5" });
  });

  it("a phone number written another way is not grounds to rule rows out", () => {
    const calls = { url: "https://phone.example/calls", title: "Calls", headings: ["Calls"], elements: [control("r1", "Call back", "+44 20 7946 0958"), control("r2", "Call back", "+44 20 7946 0123")] };
    const { response } = guide("call back 020 7946 0958", calls);
    expect(response.snapshot.valueMatches).toBeUndefined();
    expect(guide("call back 020 7946 0958", calls).plan).toEqual(guide("call back 020 7946 0958", calls, { keyed: false }).plan);
  });
});

describe("Phase 28 step 3: wiring (source)", () => {
  it("the content script holds the key only for its session, fingerprints only that session's snapshots and wipes it on every end", async () => {
    const content = await source("src/content.js");
    expect(content).toMatch(/valueKey:forSession&&forSession===activeSession\?valueKey:null/);
    expect(content).toContain("buildRedactedSnapshot(forSession).then");
    expect(content).toMatch(/valueKey = typeof msg\.valueKey === "string" && \/\^\[0-9a-f\]\{64\}\$\/\.test\(msg\.valueKey\) \? msg\.valueKey : null;/);
    // endWithNotice, a fresh session, the worker ending it, and pagehide.
    expect(content.match(/valueKey = null/g).length).toBeGreaterThanOrEqual(4);
    expect((await source("src/background/pageScripts.js")).indexOf('"src/valueMatch.js"')).toBeLessThan((await source("src/background/pageScripts.js")).indexOf('"src/pageStateExtractor.js"'));
  });

  it("the worker sends the key with BEGIN_SESSION only when there is one, matches every guide snapshot and clears the key and goal fingerprints", async () => {
    const worker = await source("src/background.js");
    expect(worker).toContain("...(valueKey ? { valueKey } : {})");
    expect(worker.match(/takeValueMatches\((?:result|response), goalDigests\)/g).length).toBe(2);
    expect(worker).toMatch(/goalTokens\.length = 0;\n {2}goalDigests\.length = 0;\n {2}valueKey = null;/);
    expect(worker).not.toMatch(/persist[^\n]*valueKey|valueKey[^\n]*(?:storage|log\(|panelEvent)/);
  });
});
