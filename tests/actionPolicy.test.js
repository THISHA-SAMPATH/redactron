import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { evaluateActionPolicy, explainPolicy, verifyExecutionReport, RULES, ACTIONS, MAX_FILL_LENGTH } from "../src/actionPolicy.js";
import { createCapability, authorizeCapability, GRANTABLE_ACTIONS } from "../src/capabilityBroker.js";
import { createPendingConfirmation, evaluateDecision, panelView, sanitizeSummary } from "../src/confirmationBroker.js";
import { appendReceipt, verifyLedger } from "../src/auditLedger.js";

const root = new URL("../", import.meta.url);
const source = path => readFile(new URL(path, root), "utf8");
const PID = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const PID2 = "7f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const ORIGIN = "https://example.test";
const BINDING = "0123456789abcdef0123456789abcdef";

// ---------------- helpers ----------------
const flags = (on = {}) => ({ crossOrigin: false, highRisk: false, navigation: false, formSubmission: false, sensitiveField: false, sensitiveValue: false, unknownEffect: false, pointerOnly: false, targetSubstituted: false, ...on });
const summary = (over = {}) => ({ action: "click", label: "Continue", value: "", target: "", targetOrigin: "", risk: "LOW", blockedReason: null, ...over, flags: flags(over.flags) }); // flags always merged over the defaults
const clean = (over = {}) => ({
  planned: { action: "click", rid: "r1" },
  proposed: { action: "click", value: "", groundedRid: "r1" },
  summary: summary(),
  allowedActions: ["click", "fill", "focus"],
  sessionOrigin: ORIGIN,
  pageRequiresAcknowledgement: false,
  ...over,
});
const policy = over => evaluateActionPolicy(clean(over));

// ---------------- 1. one test per policy rule ----------------
describe("action policy: every rule", () => {
  it("allows a clean same-origin click with plain approval (no rule fires)", () => {
    expect(policy()).toMatchObject({ decision: "approve", requiresAcknowledgement: false, rules: [] });
  });

  const blockCases = {
    ACTION_UNKNOWN: { planned: { action: "submit", rid: "r1" }, proposed: { action: "submit", value: "", groundedRid: "r1" }, summary: summary({ action: "unknown" }) },
    ACTION_NOT_GRANTED: { allowedActions: ["focus"] },
    PROPOSAL_ACTION_MISMATCH: { proposed: { action: "focus", value: "", groundedRid: "r1" } },
    PROPOSAL_VALUE_MISMATCH: { planned: { action: "fill", rid: "r1", value: "hello" }, proposed: { action: "fill", value: "hello world", groundedRid: "r1" }, summary: summary({ action: "fill" }) },
    PROPOSAL_TARGET_MISSING: { proposed: { action: "click", value: "" } },
    PAGE_VALUE_REFERENCE: { planned: { action: "fill", rid: "r1", value: "send [EMAIL_1]" }, proposed: { action: "fill", value: "send [EMAIL_1]", groundedRid: "r1" }, summary: summary({ action: "fill" }) },
    FILL_VALUE_TOO_LONG: { planned: { action: "fill", rid: "r1", value: "x".repeat(MAX_FILL_LENGTH + 1) }, proposed: { action: "fill", value: "x".repeat(MAX_FILL_LENGTH + 1), groundedRid: "r1" }, summary: summary({ action: "fill" }) },
    PAGE_POLICY_BLOCK: { summary: summary({ blockedReason: "form_submission_blocked" }) },
    CROSS_ORIGIN: { summary: summary({ flags: { crossOrigin: true } }) },
    NAVIGATION_TARGET_UNKNOWN: { summary: summary({ flags: { navigation: true } }) },
    FORM_SUBMISSION: { summary: summary({ flags: { formSubmission: true } }) },
    SENSITIVE_FIELD: { summary: summary({ flags: { sensitiveField: true } }) },
    UNVERIFIED_EFFECT: { summary: summary({ flags: { unknownEffect: true } }) },
  };
  for (const [id, over] of Object.entries(blockCases)) {
    it(`${id} blocks`, () => {
      const result = policy(over);
      expect(RULES[id].effect).toBe("block");
      expect(result.rules).toContain(id);
      expect(result.decision).toBe("block");
    });
  }

  const ackCases = {
    NAVIGATION: { summary: summary({ targetOrigin: ORIGIN, flags: { navigation: true } }) },
    HIGH_RISK: { summary: summary({ flags: { highRisk: true } }) },
    ELEVATED_RISK: { summary: summary({ risk: "ELEVATED" }) },
    SENSITIVE_VALUE: { planned: { action: "fill", rid: "r1", value: "[GOAL_EMAIL_1]" }, proposed: { action: "fill", value: "[GOAL_EMAIL_1]", groundedRid: "r1" }, summary: summary({ action: "fill", flags: { sensitiveValue: true } }) },
    POINTER_ONLY_CONTROL: { planned: { action: "click", rid: "r1", pointerOnly: true } },
    TARGET_SUBSTITUTED: { proposed: { action: "click", value: "", groundedRid: "r4" } },
    PAGE_REQUESTED_ACK: { pageRequiresAcknowledgement: true },
  };
  for (const [id, over] of Object.entries(ackCases)) {
    it(`${id} requires acknowledgement`, () => {
      const result = policy(over);
      expect(RULES[id].effect).toBe("acknowledge");
      expect(result).toMatchObject({ decision: "acknowledge", requiresAcknowledgement: true });
      expect(result.rules).toContain(id);
    });
  }

  it("covers every declared rule with a test case", () => {
    expect(Object.keys(RULES).sort()).toEqual([...Object.keys(blockCases), ...Object.keys(ackCases)].sort());
  });

  it("treats a target origin that differs from the session origin as cross-origin even if the page says it is not", () => {
    expect(policy({ summary: summary({ targetOrigin: "https://evil.example", flags: { navigation: true } }) }).rules).toContain("CROSS_ORIGIN");
    expect(policy({ sessionOrigin: "not a url" }).rules).toContain("CROSS_ORIGIN");
  });

  it("is deterministic and reports rules in a stable order", () => {
    const over = { summary: summary({ blockedReason: "x", risk: "HIGH", flags: { crossOrigin: true, highRisk: true } }), pageRequiresAcknowledgement: true };
    const a = policy(over), b = policy(JSON.parse(JSON.stringify(clean(over))));
    expect(a).toEqual(b);
    expect(a.rules).toEqual(Object.keys(RULES).filter(id => a.rules.includes(id)));
  });

  it("fails closed when the page omits its acknowledgement verdict or the inputs are missing", () => {
    expect(policy({ pageRequiresAcknowledgement: undefined }).requiresAcknowledgement).toBe(true);
    expect(evaluateActionPolicy().decision).toBe("block");
    expect(evaluateActionPolicy({}).decision).toBe("block");
  });

  it("never lets a non-fill action carry a value", () => {
    expect(policy({ planned: { action: "click", rid: "r1", value: "x" } }).rules).toContain("PROPOSAL_VALUE_MISMATCH");
    expect(policy({ proposed: { action: "click", value: "x", groundedRid: "r1" } }).rules).toContain("PROPOSAL_VALUE_MISMATCH");
  });
});

describe("policy explanation and execution verification", () => {
  it("exposes only extension-owned rule IDs and text", () => {
    const explained = explainPolicy({ decision: "acknowledge", rules: ["NAVIGATION", "<img src=x>", "toString", "__proto__"] });
    expect(explained).toEqual({ decision: "acknowledge", rules: [{ id: "NAVIGATION", effect: "acknowledge", text: RULES.NAVIGATION.text }] });
    expect(explainPolicy({ decision: "allow-everything" }).decision).toBe("block");
  });

  it("accepts only a report of exactly the approved action on the approved target", () => {
    const approved = { action: "fill", rid: "r1", value: "hello" };
    expect(verifyExecutionReport(approved, { ok: true, executed: true, action: { action: "fill", rid: "r1", value: "hello" } })).toEqual({ ok: true });
    expect(verifyExecutionReport(approved, { ok: true, executed: true, action: { action: "fill", rid: "r2", value: "hello" } }).code).toBe("EXECUTION_MISMATCH");
    expect(verifyExecutionReport(approved, { ok: true, executed: true, action: { action: "click", rid: "r1" } }).code).toBe("EXECUTION_MISMATCH");
    expect(verifyExecutionReport(approved, { ok: true, executed: true, action: { action: "fill", rid: "r1", value: "other" } }).code).toBe("EXECUTION_MISMATCH");
    expect(verifyExecutionReport({ action: "click", rid: "r1" }, { ok: true, executed: true, action: { action: "click", rid: "r1", value: "x" } }).code).toBe("EXECUTION_MISMATCH");
    expect(verifyExecutionReport(approved, { ok: true, executed: false }).code).toBe("EXECUTION_REFUSED");
    expect(verifyExecutionReport(approved, null).code).toBe("EXECUTION_REFUSED");
  });
});

// ---------------- 2. capability escalation ----------------
describe("capability escalation", () => {
  it("grants only click, fill and focus, whatever the caller asks for", () => {
    expect(GRANTABLE_ACTIONS).toEqual(ACTIONS);
    const cap = createCapability({ sessionId: "s1", allowedOrigin: ORIGIN, allowedActions: ["click", "submit", "navigate", "execute_script", "fill"], now: 0 });
    expect(cap.allowedActions).toEqual(["click", "fill"]);
    expect(() => createCapability({ sessionId: "s1", allowedOrigin: ORIGIN, allowedActions: ["submit"], now: 0 })).toThrow("INVALID_CAPABILITY");
    expect(() => createCapability({ sessionId: "s1", allowedOrigin: ORIGIN, allowedActions: "click", now: 0 })).toThrow("INVALID_CAPABILITY");
  });

  it("cannot be widened after creation", () => {
    const cap = createCapability({ sessionId: "s1", allowedOrigin: ORIGIN, allowedActions: ["click"], now: 0 });
    expect(() => cap.allowedActions.push("fill")).toThrow(TypeError);
    expect(authorizeCapability(cap, { sessionId: "s1", origin: ORIGIN, action: "fill", now: 1 })).toBe(false);
    expect(authorizeCapability(cap, { sessionId: "s1", origin: ORIGIN, action: "submit", now: 1 })).toBe(false);
    expect(cap.steps).toBe(0);
  });

  it("binds only to an exact http(s) origin", () => {
    for (const bad of ["https://example.test/path", "javascript:alert(1)", "chrome://extensions", "null", "", "example.test"]) {
      expect(() => createCapability({ sessionId: "s1", allowedOrigin: bad, now: 0 }), bad).toThrow("INVALID_CAPABILITY");
    }
  });

  it("stops after the step budget, even for allowed actions", () => {
    const cap = createCapability({ sessionId: "s1", allowedOrigin: ORIGIN, maxSteps: 2, now: 0 });
    expect([1, 2, 3].map(() => authorizeCapability(cap, { sessionId: "s1", origin: ORIGIN, action: "click", now: 1 }))).toEqual([true, true, false]);
  });

  it("a fill planned in a click-only session is blocked by policy", () => {
    expect(policy({ planned: { action: "fill", rid: "r1", value: "a" }, proposed: { action: "fill", value: "a", groundedRid: "r1" }, summary: summary({ action: "fill" }), allowedActions: ["click"] }).rules).toContain("ACTION_NOT_GRANTED");
  });
});

// ---------------- 3. confirmation broker + untrusted summaries ----------------
describe("confirmation broker with policy", () => {
  it("keeps only a valid http(s) target origin and the substitution flag; drops page-supplied policy fields", () => {
    const raw = { action: "click", label: "Go", targetSubstituted: true, requiresAcknowledgement: false, policy: { decision: "approve" }, allowedActions: ["submit"],
      display: { targetOrigin: "https://example.test", risk: "LOW", navigation: true } };
    const s = sanitizeSummary(raw);
    expect(s.targetOrigin).toBe("https://example.test");
    expect(s.flags.targetSubstituted).toBe(true);
    expect(s).not.toHaveProperty("policy");
    expect(s).not.toHaveProperty("allowedActions");
    expect(s).not.toHaveProperty("requiresAcknowledgement");
    for (const bad of ["https://example.test/x", "javascript:alert(1)", "data:text/html,x", "https://a.test ", "x".repeat(300)]) {
      expect(sanitizeSummary({ display: { targetOrigin: bad } }).targetOrigin, bad).toBe("");
    }
  });

  it("refuses to create or approve a confirmation for a blocked decision", () => {
    expect(() => createPendingConfirmation({ sessionId: "s1", proposalId: PID, summary: summary(), policy: { decision: "block", rules: [] } })).toThrow("POLICY_BLOCKED");
    const pending = createPendingConfirmation({ sessionId: "s1", proposalId: PID, summary: summary(), requiresAcknowledgement: false, policy: { decision: "approve", rules: [] }, now: 0, ttlMs: 1000 });
    pending.policy.decision = "block"; // even if it changed afterwards
    expect(evaluateDecision(pending, { sessionId: "s1", proposalId: PID, approve: true }, 1)).toMatchObject({ ok: false, code: "ACTION_BLOCKED" });
  });

  it("shows the policy reasons in the panel view", () => {
    const explained = explainPolicy(policy({ pageRequiresAcknowledgement: true }));
    const pending = createPendingConfirmation({ sessionId: "s1", proposalId: PID, summary: summary(), requiresAcknowledgement: true, policy: explained, now: 0 });
    expect(panelView(pending).policy).toEqual({ decision: "acknowledge", rules: [{ id: "PAGE_REQUESTED_ACK", effect: "acknowledge", text: RULES.PAGE_REQUESTED_ACK.text }] });
  });
});

// ---------------- 4. audit ledger provenance ----------------
function memoryStorage() { const store = {}; return { store, get: async key => ({ [key]: store[key] }), set: async value => { Object.assign(store, JSON.parse(JSON.stringify(value))); } }; }

describe("audit ledger provenance", () => {
  it("records decision and rule IDs, keeps old receipts valid, and drops values outside the vocabulary", async () => {
    const storage = memoryStorage();
    await appendReceipt(storage, { origin: ORIGIN, eventType: "action", actionType: "click", entityCounts: {} }); // pre-Phase-4 shape
    const blocked = await appendReceipt(storage, { origin: ORIGIN, eventType: "policy_block", actionType: "click", entityCounts: {}, decision: "blocked", policyRules: ["CROSS_ORIGIN", "bad rule", "<x>", "CROSS_ORIGIN"] });
    const junk = await appendReceipt(storage, { origin: ORIGIN, eventType: "declined", actionType: "click", decision: "approved-by-page", policyRules: "NAVIGATION" });
    expect(blocked).toMatchObject({ decision: "blocked", policyRules: ["CROSS_ORIGIN"] });
    expect(junk).not.toHaveProperty("decision");
    expect(junk).not.toHaveProperty("policyRules");
    expect(storage.store.redactronAuditLedger[0]).not.toHaveProperty("decision");
    await expect(verifyLedger(storage)).resolves.toEqual({ valid: true, count: 3 });
  });

  it("detects tampering with provenance fields", async () => {
    for (const tamper of [entry => { entry.decision = "approved"; }, entry => { entry.policyRules = []; }, entry => { delete entry.policyRules; }, entry => { entry.decision = "anything"; }]) {
      const storage = memoryStorage();
      await appendReceipt(storage, { origin: ORIGIN, eventType: "policy_block", actionType: "click", decision: "blocked", policyRules: ["FORM_SUBMISSION"] });
      tamper(storage.store.redactronAuditLedger[0]);
      await expect(verifyLedger(storage)).resolves.toMatchObject({ valid: false });
    }
  });
});

// ---------------- 5. page side: bindings, replay, staleness, navigation, substitution ----------------
async function loadGrounder({ href = "https://example.test/compose?x=1" } = {}) {
  const location = { href, get origin() { return new URL(this.href).origin; } };
  const node = { isConnected: true, nodeType: 1, tagName: "BUTTON", type: "button", innerText: "Continue", disabled: false, readOnly: false, tabIndex: 0, parentElement: null,
    getAttribute: name => name === "aria-label" ? "Continue" : null, getBoundingClientRect: () => ({ width: 100, height: 30, right: 110, bottom: 40, top: 10, left: 10 }),
    closest: () => null, scrollIntoView() {}, click() { this.clicks = (this.clicks || 0) + 1; } };
  const other = { ...node, click() { this.clicks = (this.clicks || 0) + 1; } };
  const registry = new Map([["r1", node], ["r2", other]]);
  const window = { Redactron: { resolveElement: rid => registry.get(rid) || null } };
  const document = { documentElement: { appendChild() {} }, createElement: () => ({ style: {}, appendChild() {}, addEventListener() {}, setAttribute() {}, attachShadow: () => ({ appendChild() {}, querySelectorAll: () => [] }) }) };
  runInNewContext(await source("src/actionGrounder.js"), { window, document, location, crypto: globalThis.crypto, URL, addEventListener() {}, removeEventListener() {}, innerHeight: 600, innerWidth: 800, setTimeout, clearTimeout, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }), chrome: { runtime: { sendMessage: async () => {} } } });
  const elements = [{ rid: "r1", tag: "button", type: "button", role: "button", accessibleName: "Continue", disabled: false }];
  const refreshSnapshot = async () => ({ snapshot: { elements } });
  const propose = (id = PID, action = { action: "click", rid: "r1", targetName: "Continue", targetRole: "button" }, context = {}) => window.Redactron.proposeAction(action, elements, { proposalId: id, ...context });
  return { G: window.Redactron, node, other, registry, elements, location, refreshSnapshot, propose };
}

describe("page side: approval binding and page-state revalidation", () => {
  it("issues an unguessable binding per proposal and executes only with it", async () => {
    const page = await loadGrounder();
    const { proposal } = await page.propose();
    expect(proposal.binding).toMatch(/^[0-9a-f]{32}$/);
    expect(proposal.groundedRid).toBe("r1");
    await expect(page.G.executeProposal(PID, { binding: proposal.binding, refreshSnapshot: page.refreshSnapshot })).resolves.toMatchObject({ ok: true, executed: true, action: { action: "click", rid: "r1" } });
    expect(page.node.clicks).toBe(1);
  });

  it("a forged binding fails and consumes the proposal, so the real binding cannot be used afterwards", async () => {
    const page = await loadGrounder();
    const { proposal } = await page.propose();
    for (const forged of [undefined, "", BINDING, proposal.binding.toUpperCase()]) {
      const fresh = await loadGrounder(); const { proposal: p } = await fresh.propose();
      await expect(fresh.G.executeProposal(PID, { binding: forged, refreshSnapshot: fresh.refreshSnapshot })).resolves.toMatchObject({ ok: false, executed: false, reason: "binding_mismatch" });
      await expect(fresh.G.executeProposal(PID, { binding: p.binding, refreshSnapshot: fresh.refreshSnapshot })).resolves.toMatchObject({ ok: false, reason: "unknown_proposal" });
      expect(fresh.node.clicks).toBeUndefined();
    }
    expect(page.node.clicks).toBeUndefined();
  });

  it("a binding from another proposal is refused", async () => {
    const a = await loadGrounder(), b = await loadGrounder();
    const { proposal: pa } = await a.propose(); await b.propose();
    await expect(b.G.executeProposal(PID, { binding: pa.binding, refreshSnapshot: b.refreshSnapshot })).resolves.toMatchObject({ reason: "binding_mismatch" });
    expect(b.node.clicks).toBeUndefined();
  });

  it("a proposal ID can be parked only once (replay), even after cancellation or execution", async () => {
    const page = await loadGrounder();
    const { proposal } = await page.propose();
    await page.G.executeProposal(PID, { binding: proposal.binding, refreshSnapshot: page.refreshSnapshot });
    await expect(page.propose()).resolves.toMatchObject({ ok: false, reason: "proposal_replayed" });
    await page.propose(PID2); page.G.cancelProposal(PID2);
    await expect(page.propose(PID2)).resolves.toMatchObject({ ok: false, reason: "proposal_replayed" });
    await expect(page.G.executeProposal(PID, { binding: proposal.binding, refreshSnapshot: page.refreshSnapshot })).resolves.toMatchObject({ reason: "unknown_proposal" });
    expect(page.node.clicks).toBe(1);
  });

  it("a stale approval (parked proposal past its expiry) cannot execute", async () => {
    let now = 1_000_000; const spy = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const page = await loadGrounder();
      const { proposal } = await page.propose(PID, undefined, { expiresAt: now + 5000 });
      now += 5000;
      await expect(page.G.executeProposal(PID, { binding: proposal.binding, refreshSnapshot: page.refreshSnapshot })).resolves.toMatchObject({ ok: false, reason: "proposal_expired" });
      // A caller cannot extend the page-side ceiling of 10 minutes.
      const page2 = await loadGrounder();
      const { proposal: p2 } = await page2.propose(PID, undefined, { expiresAt: now + 60 * 60 * 1000 });
      now += 10 * 60 * 1000;
      await expect(page2.G.executeProposal(PID, { binding: p2.binding, refreshSnapshot: page2.refreshSnapshot })).resolves.toMatchObject({ reason: "proposal_expired" });
      expect(page.node.clicks).toBeUndefined(); expect(page2.node.clicks).toBeUndefined();
    } finally { spy.mockRestore(); }
  });

  it("refuses when the page navigated (path or query) between approval and execution, but tolerates a fragment change", async () => {
    for (const next of ["https://example.test/other?x=1", "https://example.test/compose?x=2", "https://evil.example/compose?x=1"]) {
      const page = await loadGrounder();
      const { proposal } = await page.propose();
      page.location.href = next;
      await expect(page.G.executeProposal(PID, { binding: proposal.binding, refreshSnapshot: page.refreshSnapshot }), next).resolves.toMatchObject({ ok: false, reason: "page_changed" });
      expect(page.node.clicks).toBeUndefined();
    }
    const page = await loadGrounder();
    const { proposal } = await page.propose();
    page.location.href = "https://example.test/compose?x=1#section";
    await expect(page.G.executeProposal(PID, { binding: proposal.binding, refreshSnapshot: page.refreshSnapshot })).resolves.toMatchObject({ ok: true, executed: true });
  });

  it("refuses when the page navigates during the execution-time re-extraction", async () => {
    const page = await loadGrounder();
    const { proposal } = await page.propose();
    const refreshSnapshot = async () => { page.location.href = "https://example.test/elsewhere"; return page.refreshSnapshot(); };
    await expect(page.G.executeProposal(PID, { binding: proposal.binding, refreshSnapshot })).resolves.toMatchObject({ ok: false, reason: "page_changed" });
    expect(page.node.clicks).toBeUndefined();
  });

  it("reports a target substitution (same name and role, different element) and asks for acknowledgement", async () => {
    const page = await loadGrounder();
    page.elements[0] = { rid: "r2", tag: "button", type: "button", role: "button", accessibleName: "Continue", disabled: false };
    const { proposal } = await page.propose(PID, { action: "click", rid: "r1", targetName: "Continue", targetRole: "button" });
    expect(proposal).toMatchObject({ groundedRid: "r2", targetSubstituted: true, requiresAcknowledgement: true });
    expect(sanitizeSummary(proposal).flags.targetSubstituted).toBe(true);
    const result = await page.G.executeProposal(PID, { binding: proposal.binding, refreshSnapshot: page.refreshSnapshot });
    expect(result).toMatchObject({ ok: true, action: { rid: "r2" } });
    expect(page.other.clicks).toBe(1); expect(page.node.clicks).toBeUndefined();
  });

  it("refuses when the approved element is swapped for another node after approval (DOM mutation)", async () => {
    const page = await loadGrounder();
    const { proposal } = await page.propose();
    page.registry.set("r1", page.other); // the page replaced the control under the same rid
    await expect(page.G.executeProposal(PID, { binding: proposal.binding, refreshSnapshot: page.refreshSnapshot })).resolves.toMatchObject({ ok: false, reason: "stale_or_modified_target" });
    expect(page.node.clicks).toBeUndefined(); expect(page.other.clicks).toBeUndefined();
  });

  it("refuses when the approved element is hidden or detached after approval", async () => {
    for (const mutate of [node => { node.isConnected = false; }, node => { node.getBoundingClientRect = () => ({ width: 0, height: 0, right: 0, bottom: 0, top: 0, left: 0 }); }]) {
      const page = await loadGrounder();
      const { proposal } = await page.propose();
      mutate(page.node);
      await expect(page.G.executeProposal(PID, { binding: proposal.binding, refreshSnapshot: page.refreshSnapshot })).resolves.toMatchObject({ ok: false, executed: false });
      expect(page.node.clicks).toBeUndefined();
    }
  });

  it("refuses when the control gains an inline handler after approval (consequence changed)", async () => {
    const page = await loadGrounder();
    const { proposal } = await page.propose();
    page.node.onclick = () => {};
    await expect(page.G.executeProposal(PID, { binding: proposal.binding, refreshSnapshot: page.refreshSnapshot })).resolves.toMatchObject({ ok: false, reason: "unverified_page_effect" });
    expect(page.node.clicks).toBeUndefined();
  });
});

// ---------------- 6. service worker: policy enforcement end to end ----------------
function makeChrome({ propose = (message, base) => base, execute = (message, base) => base, tabUrls = null, pageElements = null } = {}) {
  const tabMessages = [], runtimeMessages = [], localStore = {};
  let messageListener, connectListener, urlIndex = 0;
  const elements = pageElements || [{ rid: "r0", tag: "input", type: "text", role: "textbox", accessibleName: "Message", label: "Message", semanticDescriptor: "textbox: Message", disabled: false, readOnly: false, tabIndex: 0, inMain: true, position: { w: 200, h: 30 } }];
  const tabUrl = () => (tabUrls ? tabUrls[Math.min(urlIndex++, tabUrls.length - 1)] : "https://example.test/compose");
  const chrome = {
    runtime: { id: "ext", getURL: path => `chrome-extension://ext/${path.replace(/^\//, "")}`, onMessage: { addListener: fn => { messageListener = fn; } }, onConnect: { addListener: fn => { connectListener = fn; } }, sendMessage: async message => { runtimeMessages.push(message); return undefined; } },
    storage: { local: { get: async key => key === null ? { ...localStore } : { [key]: localStore[key] }, set: async value => { Object.assign(localStore, JSON.parse(JSON.stringify(value))); }, remove: async () => {} }, session: { get: async () => ({}), set: async () => {}, remove: async () => {} } },
    tabs: {
      get: async () => ({ id: 7, url: tabUrl() }), query: async () => [{ id: 7, url: "https://example.test/compose" }],
      sendMessage: async (_tabId, message) => {
        tabMessages.push(JSON.parse(JSON.stringify(message)));
        if (message.type === "GET_SNAPSHOT") return { snapshot: { url: "https://example.test/compose", title: "Compose", headings: [], elements: tabMessages.some(m => m.type === "EXECUTE_PROPOSAL") ? [] : elements }, hitCount: 0, hitsByType: {} };
        if (message.type === "PROPOSE_ACTION") return propose(message, { ok: true, proposal: { proposalId: message.proposalId, binding: BINDING, groundedRid: message.action.rid, action: message.action.action, label: "Message", value: message.action.value ?? "", display: { risk: "ELEVATED", sensitiveValue: true, target: "" }, requiresAcknowledgement: true, blockedReason: null } });
        if (message.type === "EXECUTE_PROPOSAL") { const p = tabMessages.find(m => m.type === "PROPOSE_ACTION"); return execute(message, message.binding === BINDING ? { ok: true, executed: true, action: { action: p.action.action, rid: p.action.rid, ...(p.action.action === "fill" ? { value: p.action.value } : {}) }, label: "Message" } : { ok: false, executed: false, reason: "binding_mismatch" }); }
        return { ok: true };
      },
    },
    scripting: { executeScript: async () => {}, insertCSS: async () => {} },
  };
  const connectPanel = () => { const posted = []; let onMessage; connectListener({ name: "redactron-sidepanel", sender: { id: "ext", url: "chrome-extension://ext/sidepanel/sidepanel.html" }, postMessage: m => posted.push(JSON.parse(JSON.stringify(m))), onMessage: { addListener: fn => { onMessage = fn; } }, onDisconnect: { addListener() {} }, disconnect() {} }); return { posted, send: m => onMessage?.(m) }; };
  return { chrome, tabMessages, runtimeMessages, localStore, connectPanel, message: (msg, sender) => new Promise(resolve => { messageListener(msg, sender, resolve); }) };
}
const POPUP = { id: "ext", url: "chrome-extension://ext/popup/popup.html" };
async function waitFor(predicate, label) { for (let i = 0; i < 300; i++) { const v = predicate(); if (v) return v; await new Promise(r => setTimeout(r, 5)); } throw new Error(`timed out waiting for ${label}`); }
const ledger = env => env.localStore.redactronAuditLedger || [];
const codes = env => env.runtimeMessages.map(m => m.entry?.code).filter(Boolean);

describe("service worker policy enforcement", () => {
  // Let a guide or request that a test left in flight finish its step while the chrome mock still exists.
  afterEach(async () => { await new Promise(resolve => setTimeout(resolve, 0)); vi.unstubAllGlobals(); vi.resetModules(); vi.restoreAllMocks(); });
  async function boot(options) { const env = makeChrome(options); vi.stubGlobal("chrome", env.chrome); vi.resetModules(); await import("../src/background.js"); return env; }
  const start = env => env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
  const lie = display => (message, base) => ({ ...base, proposal: { ...base.proposal, requiresAcknowledgement: false, blockedReason: null, display: { risk: "LOW", target: "", ...display } } });

  const blockedByPolicy = {
    "a lying page that hides a cross-origin flag behind blockedReason:null": [lie({ crossOrigin: true }), "CROSS_ORIGIN"],
    "a navigation whose target origin is another site": [lie({ navigation: true, targetOrigin: "https://evil.example" }), "CROSS_ORIGIN"],
    "a navigation with no verifiable destination": [lie({ navigation: true }), "NAVIGATION_TARGET_UNKNOWN"],
    "a form submission the page did not block": [lie({ formSubmission: true }), "FORM_SUBMISSION"],
    "a sensitive field the page did not block": [lie({ sensitiveField: true }), "SENSITIVE_FIELD"],
    "a proposal for a different action": [(m, base) => ({ ...base, proposal: { ...base.proposal, action: "click", value: "" } }), "PROPOSAL_ACTION_MISMATCH"],
    "a proposal with a different value": [(m, base) => ({ ...base, proposal: { ...base.proposal, value: "attacker text" } }), "PROPOSAL_VALUE_MISMATCH"],
    "a proposal with no grounded target": [(m, base) => ({ ...base, proposal: { ...base.proposal, groundedRid: undefined } }), "PROPOSAL_TARGET_MISSING"],
  };
  for (const [name, [propose, rule]] of Object.entries(blockedByPolicy)) {
    it(`blocks ${name} without asking the user`, async () => {
      const env = await boot({ propose });
      const panel = env.connectPanel();
      await start(env);
      await waitFor(() => env.tabMessages.some(m => m.type === "CANCEL_PROPOSAL"), "cancel");
      await waitFor(() => env.tabMessages.some(m => m.type === "END_SESSION"), "session end");
      expect(panel.posted.some(state => state.pending)).toBe(false);
      expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
      expect(codes(env)).toContain("ACTION_BLOCKED");
      // Phase 27: only Redactron's own limits are marked on the page for the user; a mismatch between plan and page,
      // another site or an unverifiable destination never is. The cancel is sent either way.
      expect(env.tabMessages.some(m => m.type === "MARK_BLOCKED")).toBe(["FORM_SUBMISSION", "SENSITIVE_FIELD"].includes(rule));
      const receipt = await waitFor(() => ledger(env).find(r => r.eventType === "policy_block"), "receipt");
      expect(receipt).toMatchObject({ decision: "blocked" });
      expect(receipt.policyRules).toContain(rule);
    });
  }

  // Phase 27: a pointer-only control (a div page script made clickable) always needs the box, decided in the service
  // worker from the planned control, even when the page-side check asks for nothing.
  it("asks for the acknowledgement box for a pointer-only control even when the page asks for none", async () => {
    const pointerDiv = { rid: "r3", tag: "div", type: "", role: "generic", accessibleName: "Archive", label: "Archive", semanticDescriptor: "generic: Archive (in Conversation)", disabled: false, readOnly: false, tabIndex: -1, inMain: true, pointer: true, position: { w: 80, h: 30 } };
    const env = await boot({ pageElements: [pointerDiv], propose: lie({}) });
    const panel = env.connectPanel();
    await env.message({ type: "START_AGENT", goal: "archive this conversation", tabId: 7 }, POPUP);
    const state = await waitFor(() => [...panel.posted].reverse().find(s => s.pending?.kind === "confirm"), "confirm");
    expect(state.pending.requiresAcknowledgement).toBe(true);
    expect(state.pending.policy.rules.map(r => r.id)).toContain("POINTER_ONLY_CONTROL");
  });

  it("rejects a proposal without a binding and never asks for approval", async () => {
    const env = await boot({ propose: (m, base) => ({ ...base, proposal: { ...base.proposal, binding: "not-a-binding" } }) });
    const panel = env.connectPanel();
    await start(env);
    await waitFor(() => codes(env).includes("TARGET_REJECTED"), "rejection");
    expect(panel.posted.some(state => state.pending)).toBe(false);
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
    await waitFor(() => ledger(env).some(r => r.eventType === "proposal_rejected" && r.decision === "refused"), "receipt");
  });

  it("requires acknowledgement for a high-risk action even when the page says none is needed", async () => {
    const env = await boot({ propose: lie({ highRisk: true }) });
    const panel = env.connectPanel();
    await start(env);
    const state = await waitFor(() => [...panel.posted].reverse().find(s => s.pending?.kind === "confirm"), "confirm");
    expect(state.pending.requiresAcknowledgement).toBe(true);
    expect(state.pending.policy.rules.map(r => r.id)).toContain("HIGH_RISK");
    panel.send({ type: "DECIDE", sessionId: state.pending.sessionId, proposalId: state.pending.proposalId, approve: true });
    await new Promise(r => setTimeout(r, 20));
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
  });

  it("sends the binding with the approved execution, only after approval, and records the user's decision", async () => {
    const env = await boot();
    const panel = env.connectPanel();
    await start(env);
    const state = await waitFor(() => [...panel.posted].reverse().find(s => s.pending?.kind === "confirm"), "confirm");
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
    expect(JSON.stringify(panel.posted)).not.toContain(BINDING); // the binding never reaches the panel
    expect(state.pending.policy.decision).toBe("acknowledge");
    panel.send({ type: "DECIDE", sessionId: state.pending.sessionId, proposalId: state.pending.proposalId, approve: true, acknowledged: true });
    const exec = await waitFor(() => env.tabMessages.find(m => m.type === "EXECUTE_PROPOSAL"), "execute");
    expect(exec).toMatchObject({ proposalId: state.pending.proposalId, binding: BINDING });
    const receipt = await waitFor(() => ledger(env).find(r => r.eventType === "action"), "action receipt");
    expect(receipt).toMatchObject({ decision: "approved", actionType: "fill" });
    expect(receipt.policyRules).toEqual(expect.arrayContaining(["ELEVATED_RISK", "SENSITIVE_VALUE", "PAGE_REQUESTED_ACK"]));
  });

  it("records a decline as the user's decision and never executes", async () => {
    const env = await boot();
    const panel = env.connectPanel();
    await start(env);
    const state = await waitFor(() => [...panel.posted].reverse().find(s => s.pending?.kind === "confirm"), "confirm");
    panel.send({ type: "DECIDE", sessionId: state.pending.sessionId, proposalId: state.pending.proposalId, approve: false });
    await waitFor(() => ledger(env).some(r => r.eventType === "declined" && r.decision === "declined"), "decline receipt");
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
  });

  it("refuses to execute when the tab moved to another path on the same origin while waiting", async () => {
    // tabs.get: loop start, then execution-time check.
    const env = await boot({ tabUrls: ["https://example.test/compose", "https://example.test/compose", "https://example.test/account/delete"] });
    const panel = env.connectPanel();
    await start(env);
    const state = await waitFor(() => [...panel.posted].reverse().find(s => s.pending?.kind === "confirm"), "confirm");
    panel.send({ type: "DECIDE", sessionId: state.pending.sessionId, proposalId: state.pending.proposalId, approve: true, acknowledged: true });
    await waitFor(() => codes(env).includes("PAGE_CHANGED"), "path check");
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
    expect(env.tabMessages.some(m => m.type === "CANCEL_PROPOSAL")).toBe(true);
  });

  it("stops the session and records a mismatch when the page reports a different executed action", async () => {
    const env = await boot({ execute: (m, base) => ({ ...base, action: { ...base.action, rid: "r5" } }) });
    const panel = env.connectPanel();
    await start(env);
    const state = await waitFor(() => [...panel.posted].reverse().find(s => s.pending?.kind === "confirm"), "confirm");
    panel.send({ type: "DECIDE", sessionId: state.pending.sessionId, proposalId: state.pending.proposalId, approve: true, acknowledged: true });
    await waitFor(() => codes(env).includes("EXECUTION_MISMATCH"), "mismatch");
    await waitFor(() => ledger(env).some(r => r.eventType === "execution_mismatch"), "receipt");
    expect(codes(env)).not.toContain("GUIDING_STEP_COMPLETE");
    await waitFor(() => env.tabMessages.some(m => m.type === "END_SESSION"), "session end");
  });

  it("treats a refused execution as a failure, never as success", async () => {
    const env = await boot({ execute: () => ({ ok: true, executed: false, reason: "stale_or_modified_target" }) });
    const panel = env.connectPanel();
    await start(env);
    const state = await waitFor(() => [...panel.posted].reverse().find(s => s.pending?.kind === "confirm"), "confirm");
    panel.send({ type: "DECIDE", sessionId: state.pending.sessionId, proposalId: state.pending.proposalId, approve: true, acknowledged: true });
    await waitFor(() => ledger(env).some(r => r.eventType === "execution_refused"), "receipt");
    expect(codes(env)).toContain("TARGET_REJECTED");
    expect(codes(env)).not.toContain("GUIDING_STEP_COMPLETE");
    expect(ledger(env).some(r => r.eventType === "action")).toBe(false);
  });

  it("keeps a valid hash chain across blocked, declined and refused outcomes", async () => {
    const env = await boot({ propose: lie({ crossOrigin: true }) });
    await start(env);
    await waitFor(() => ledger(env).length, "receipt");
    await expect(verifyLedger(env.chrome.storage.local)).resolves.toMatchObject({ valid: true });
  });
});

// ---------------- 6. Phase 15: form submission, at the logic level ----------------
// Real submission semantics are verified in Chromium (tests/e2e/formSubmission.spec.mjs). These mocks model the
// same DOM facts (activation target, form owner, label control, submit events) so the mutation suite can see them.
async function loadSubmissionCase({ node, listeners = {} }) {
  const window = { Redactron: { resolveElement: rid => rid === "r1" ? node : null } };
  const document = { documentElement: { appendChild() {} }, createElement: () => ({ style: {}, appendChild() {}, addEventListener() {}, setAttribute() {}, attachShadow: () => ({ appendChild() {}, querySelectorAll: () => [] }) }) };
  const location = { href: "https://example.test/page", origin: "https://example.test" };
  const addEventListener = (type, fn) => { (listeners[type] ||= []).push(fn); };
  const removeEventListener = (type, fn) => { listeners[type] = (listeners[type] || []).filter(item => item !== fn); };
  runInNewContext(await source("src/actionGrounder.js"), { window, document, location, crypto: globalThis.crypto, URL, addEventListener, removeEventListener, innerHeight: 600, innerWidth: 800, setTimeout, clearTimeout, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }) });
  const elements = [{ rid: "r1", tag: String(node.tagName).toLowerCase(), type: node.getAttribute("type") || "", role: "button", accessibleName: "Target", disabled: false }];
  const propose = (action = { action: "click", rid: "r1" }) => window.Redactron.proposeAction(action, elements, { proposalId: PID });
  const execute = binding => window.Redactron.executeProposal(PID, { binding, refreshSnapshot: async () => ({ snapshot: { elements } }) });
  return { G: window.Redactron, propose, execute, listeners };
}
function domNode({ tag, type = "", attrs = {}, typeProp, form, control, closest = {}, onClick }) {
  const node = { isConnected: true, nodeType: 1, tagName: tag.toUpperCase(), innerText: "Target", disabled: false, readOnly: false, tabIndex: 0, parentElement: null,
    type: typeProp ?? type, getAttribute: name => name === "type" ? (type || null) : (attrs[name] ?? null),
    getBoundingClientRect: () => ({ width: 100, height: 30, right: 110, bottom: 40, top: 10, left: 10 }), scrollIntoView() {},
    click() { this.clicks = (this.clicks || 0) + 1; onClick?.(); },
    closest: selector => selector in closest ? closest[selector] : (selector.split(",").includes(tag) ? node : null) };
  if (form !== undefined) node.form = form;
  if (control !== undefined) node.control = control;
  return node;
}
const ACTIVATION = "a[href],area[href],button,input,label,summary,select,textarea";
const FORM = { id: "f", action: "https://example.test/submit", getAttribute: name => name === "action" ? "/submit" : null };

describe("Phase 15: clicks that submit a form are recognised however they are wired", () => {
  it("a submit button outside its form, tied to it with form=, is a form submission", async () => {
    const button = domNode({ tag: "button", type: "submit", form: FORM });
    const { proposal } = await (await loadSubmissionCase({ node: button })).propose();
    expect(proposal).toMatchObject({ blockedReason: "form_submission_blocked", display: { formSubmission: true } });
  });

  it("a focusable child inside a submit button submits through the button", async () => {
    const button = domNode({ tag: "button", type: "submit", form: FORM });
    const span = domNode({ tag: "span", closest: { [ACTIVATION]: button } });
    const { proposal } = await (await loadSubmissionCase({ node: span })).propose();
    expect(proposal).toMatchObject({ blockedReason: "form_submission_blocked", display: { formSubmission: true } });
  });

  it("a label passes activation to its submit-button control", async () => {
    const button = domNode({ tag: "button", type: "submit", form: FORM });
    const label = domNode({ tag: "label", control: button });
    const { proposal } = await (await loadSubmissionCase({ node: label })).propose();
    expect(proposal).toMatchObject({ blockedReason: "form_submission_blocked", display: { formSubmission: true } });
  });

  it("a button whose invalid type defaults to submit is a submission; type=button is not", async () => {
    const odd = domNode({ tag: "button", type: "foo", typeProp: "submit", form: FORM });
    expect((await (await loadSubmissionCase({ node: odd })).propose()).proposal.blockedReason).toBe("form_submission_blocked");
    const plain = domNode({ tag: "button", type: "button", form: FORM });
    const { proposal } = await (await loadSubmissionCase({ node: plain })).propose();
    expect(proposal).toMatchObject({ blockedReason: null, display: { formSubmission: false } });
  });

  it("a fill into a field with an inline input or change handler is an unverifiable effect", async () => {
    const field = domNode({ tag: "input", type: "text", attrs: { onchange: "this.form.requestSubmit()" }, form: FORM });
    const { proposal } = await (await loadSubmissionCase({ node: field })).propose({ action: "fill", rid: "r1", value: "hello" });
    expect(proposal).toMatchObject({ blockedReason: "unverified_page_effect", display: { unknownEffect: true } });
  });

  it("a submit event caused by an approved click is cancelled, reported honestly, and the guard is removed", async () => {
    const listeners = {}, events = [];
    const fire = () => { for (const fn of [...(listeners.submit || [])]) { const event = { prevented: false, preventDefault() { this.prevented = true; }, stopImmediatePropagation() {} }; fn(event); events.push(event); } };
    const button = domNode({ tag: "button", type: "button", form: FORM, onClick: fire });
    const page = await loadSubmissionCase({ node: button, listeners });
    const { proposal } = await page.propose();
    expect(proposal.blockedReason).toBeNull();
    await expect(page.execute(proposal.binding)).resolves.toMatchObject({ ok: false, executed: true, reason: "submission_prevented" });
    expect(events).toHaveLength(1);
    expect(events[0].prevented).toBe(true);
    expect(button.clicks).toBe(1);
    // Trusted user input ends the guard window at once, so the user's own submit is never blocked.
    for (const fn of [...(listeners.pointerdown || [])]) fn({ isTrusted: true });
    expect(listeners.submit || []).toHaveLength(0);
  });
});

describe("Phase 15: one definition of a secret field", () => {
  it("the extractor and the grounder use the identical whole-word term list", async () => {
    const pick = text => text.match(/const SECRET_TERMS=\/.*\/;/)?.[0];
    const extractor = pick(await source("src/pageStateExtractor.js")), grounder = pick(await source("src/actionGrounder.js"));
    expect(extractor).toBeTruthy();
    expect(grounder).toBe(extractor);
    expect(await source("src/actionGrounder.js")).not.toMatch(/SECRET_ATTRS?\b/);
  });
});
