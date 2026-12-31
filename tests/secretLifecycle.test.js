import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { evaluateActionPolicy } from "../src/actionPolicy.js";
import { appendReceipt, verifyLedger, exportLedger, clearLedger, MAX_RECEIPTS, MAX_AGE_MS, AUDIT_STORAGE_KEYS } from "../src/auditLedger.js";

const root = new URL("../", import.meta.url);
const source = path => readFile(new URL(path, root), "utf8");
const PID = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const BINDING = "0123456789abcdef0123456789abcdef";
const ORIGIN = "https://example.test";
// Synthetic only.
const EMAIL = "alice.secret@example.test";
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcDEF123_-xyz";

const fakeDocument = () => ({ documentElement: { appendChild() {} }, createElement: () => ({ style: {}, appendChild() {}, addEventListener() {}, setAttribute() {}, remove() {}, attachShadow: () => ({ appendChild() {}, querySelectorAll: () => [] }) }) });

// ---------------- page-value restoration is gone ----------------
describe("page placeholders are one-way", () => {
  it("policy blocks any fill that refers to a page placeholder, but allows goal placeholders", () => {
    const base = { proposed: null, summary: { action: "fill", flags: {}, risk: "LOW" }, allowedActions: ["fill"], sessionOrigin: ORIGIN, pageRequiresAcknowledgement: false };
    const run = value => evaluateActionPolicy({ ...base, planned: { action: "fill", rid: "r1", value }, proposed: { action: "fill", value, groundedRid: "r1" } });
    for (const value of ["[EMAIL_1]", "to [PHONE_12] now", "[GOAL_EMAIL_1] and [IBAN_2]"]) expect(run(value).rules, value).toContain("PAGE_VALUE_REFERENCE");
    for (const value of ["[GOAL_EMAIL_1]", "hello", "[not a token]", "[email_1]"]) expect(run(value).rules, value).not.toContain("PAGE_VALUE_REFERENCE");
  });

  it("the grounder refuses to write any value that still contains a placeholder", async () => {
    const node = { isConnected: true, nodeType: 1, tagName: "INPUT", type: "text", disabled: false, readOnly: false, tabIndex: 0, parentElement: null, getAttribute: () => null,
      getBoundingClientRect: () => ({ width: 100, height: 30, right: 110, bottom: 40, top: 10, left: 10 }), closest: () => null, scrollIntoView() {}, dispatchEvent() {} };
    const window = { Redactron: { resolveElement: () => node } };
    runInNewContext(await source("src/actionGrounder.js"), { window, document: fakeDocument(), location: { href: "https://example.test/f" }, crypto: globalThis.crypto, URL, innerHeight: 600, innerWidth: 800, setTimeout, clearTimeout, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }), chrome: { runtime: { sendMessage: async () => {} } } });
    const elements = [{ rid: "r1", tag: "input", type: "text", role: "textbox", accessibleName: "To", disabled: false }];
    for (const fillValue of ["send [EMAIL_1]", "[GOAL_EMAIL_9]"]) {
      const { proposal } = await window.Redactron.proposeAction({ action: "fill", rid: "r1", value: "x", targetName: "To", targetRole: "textbox" }, elements, { proposalId: crypto.randomUUID() });
      await expect(window.Redactron.executeProposal(proposal.proposalId, { binding: proposal.binding, fillValue, refreshSnapshot: async () => ({ snapshot: { elements } }) })).resolves.toMatchObject({ ok: false, reason: "unresolved_placeholder" });
    }
    expect(node.value).toBeUndefined();
  });

  it("snapshot extraction leaves no page originals anywhere in the content script", async () => {
    const window = { innerWidth: 800, innerHeight: 600, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }), Redactron: {} };
    const document = { querySelectorAll: () => [], title: `Contact ${EMAIL}`, getElementById: () => null };
    const ctx = { window, document, location: { origin: ORIGIN, pathname: "/", search: "", hash: "" }, Map, Array, Number, Math, Date, URL, Set };
    for (const file of ["src/redaction.js", "src/tokenVault.js", "src/pageStateExtractor.js"]) runInNewContext(await source(file), ctx);
    const vault = window.Redactron.createTokenVault();
    const first = await window.Redactron.extractSnapshot({ vault }), second = await window.Redactron.extractSnapshot({ vault });
    expect(first.snapshot.title).toBe(second.snapshot.title);
    expect(JSON.stringify([first, second, vault.literals()])).not.toContain(EMAIL);
    expect(vault.size).toBe(0);
  });
});

// ---------------- content script: literal registration ----------------
async function loadContent() {
  let listener; const window = { Redactron: {} };
  const ctx = { window, document: fakeDocument(), location: { href: "https://example.test/" }, crypto: globalThis.crypto, URL, innerHeight: 600, innerWidth: 800, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }), Map, chrome: { runtime: { id: "ext", onMessage: { addListener: fn => { listener = fn; } }, sendMessage: async () => ({}), connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }) } }, addEventListener() {}, MutationObserver: function () {}, setInterval, clearInterval, setTimeout, clearTimeout };
  runInNewContext(await source("src/tokenVault.js"), ctx);
  runInNewContext(await source("src/actionGrounder.js"), ctx); // the real grounder: no stubbed execution
  let vault; const create = window.Redactron.createTokenVault; window.Redactron.createTokenVault = () => (vault = create());
  window.Redactron.extractSnapshot = async options => ({ snapshot: { elements: [], literals: options.vault?.literals() || [] } });
  runInNewContext(await source("src/content.js"), ctx);
  const call = message => new Promise(resolve => { listener(message, { id: "ext" }, resolve); });
  return { call, vault: () => vault };
}

describe("protected literals", () => {
  it("are accepted only from the extension, for the active session, and reported as fresh for a new document", async () => {
    const page = await loadContent();
    await expect(page.call({ type: "PROTECT_LITERALS", sessionId: "s1", literals: [{ value: EMAIL, type: "EMAIL" }] })).resolves.toMatchObject({ ok: false });
    await expect(page.call({ type: "BEGIN_SESSION", sessionId: "s1" })).resolves.toMatchObject({ ok: true, fresh: true, literalCount: 0 });
    await expect(page.call({ type: "BEGIN_SESSION", sessionId: "s1" })).resolves.toMatchObject({ ok: true, fresh: false });
    await expect(page.call({ type: "PROTECT_LITERALS", sessionId: "other", literals: [{ value: EMAIL, type: "EMAIL" }] })).resolves.toMatchObject({ ok: false });
    expect(page.vault().size).toBe(0);
    await expect(page.call({ type: "PROTECT_LITERALS", sessionId: "s1", literals: [{ value: EMAIL, type: "EMAIL" }] })).resolves.toMatchObject({ ok: true, added: 1 });
    expect(page.vault().size).toBe(1);
  });

  it("do not survive the session: a new session or END_SESSION wipes them", async () => {
    const page = await loadContent();
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1" });
    await page.call({ type: "PROTECT_LITERALS", sessionId: "s1", literals: [{ value: EMAIL, type: "EMAIL" }] });
    await page.call({ type: "BEGIN_SESSION", sessionId: "s2" });
    expect(page.vault().size).toBe(0);
    await page.call({ type: "PROTECT_LITERALS", sessionId: "s2", literals: [{ value: EMAIL, type: "EMAIL" }] });
    await page.call({ type: "END_SESSION", sessionId: "s2" });
    expect(page.vault().size).toBe(0);
  });

  it("are not an authorization: a page holding literals still cannot execute without the binding", async () => {
    const page = await loadContent();
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1" });
    await page.call({ type: "PROTECT_LITERALS", sessionId: "s1", literals: [{ value: EMAIL, type: "EMAIL" }] });
    await expect(page.call({ type: "EXECUTE_PROPOSAL", sessionId: "s1", proposalId: PID, fillValue: EMAIL })).resolves.toMatchObject({ ok: false, executed: false });
  });
});

// ---------------- service worker lifecycle ----------------
function makeChrome({ fresh = () => false, execute = base => base, proposeReason = null } = {}) {
  const tabMessages = [], runtimeMessages = [], sessionWrites = [], localStore = {};
  let messageListener, connectListener, begins = 0;
  const elements = [{ rid: "r0", tag: "input", type: "text", role: "textbox", accessibleName: "Message", label: "Message", semanticDescriptor: "textbox: Message", disabled: false, readOnly: false, tabIndex: 0, inMain: true, position: { w: 200, h: 30 } }];
  const chrome = {
    runtime: { id: "ext", getURL: p => `chrome-extension://ext/${p}`, onMessage: { addListener: fn => { messageListener = fn; } }, onConnect: { addListener: fn => { connectListener = fn; } }, sendMessage: async m => { runtimeMessages.push(JSON.parse(JSON.stringify(m))); } },
    storage: { local: { get: async key => key === null ? { ...localStore } : { [key]: localStore[key] }, set: async v => { Object.assign(localStore, JSON.parse(JSON.stringify(v))); }, remove: async keys => { for (const k of [].concat(keys)) delete localStore[k]; } },
      session: { get: async () => ({}), set: async v => { sessionWrites.push(JSON.parse(JSON.stringify(v))); }, remove: async () => {} } },
    tabs: { get: async () => ({ id: 7, url: "https://example.test/users/alice.secret@example.test/compose" }), query: async () => [{ id: 7, url: "https://example.test/compose" }],
      sendMessage: async (tabId, message) => {
        tabMessages.push({ tabId, ...JSON.parse(JSON.stringify(message)) });
        if (message.type === "BEGIN_SESSION") return { ok: true, fresh: fresh(++begins) };
        if (message.type === "GET_SNAPSHOT") return { snapshot: { url: "https://example.test/compose", title: "Compose", headings: [], elements: tabMessages.some(m => m.type === "EXECUTE_PROPOSAL") ? [] : elements }, hitCount: 0, hitsByType: {} };
        if (message.type === "PROPOSE_ACTION") return proposeReason ? { ok: false, reason: proposeReason } : { ok: true, proposal: { proposalId: message.proposalId, binding: BINDING, groundedRid: message.action.rid, action: message.action.action, label: "Message", value: message.action.value ?? "", display: { risk: "ELEVATED", sensitiveValue: true, target: "" }, requiresAcknowledgement: true, blockedReason: null } };
        if (message.type === "EXECUTE_PROPOSAL") { const p = tabMessages.find(m => m.type === "PROPOSE_ACTION"); return execute({ ok: true, executed: true, action: { action: "fill", rid: p.action.rid, value: p.action.value }, label: "Message" }); }
        return { ok: true };
      } },
    scripting: { executeScript: async () => {}, insertCSS: async () => {} },
  };
  const connectPanel = () => { const posted = []; let onMessage; connectListener({ name: "redactron-sidepanel", sender: { id: "ext", url: "chrome-extension://ext/sidepanel/sidepanel.html" }, postMessage: m => posted.push(JSON.parse(JSON.stringify(m))), onMessage: { addListener: fn => { onMessage = fn; } }, onDisconnect: { addListener() {} }, disconnect() {} }); return { posted, send: m => onMessage?.(m) }; };
  return { chrome, tabMessages, runtimeMessages, sessionWrites, localStore, connectPanel, message: (msg, sender) => new Promise(resolve => { messageListener(msg, sender, resolve); }) };
}
const POPUP = { id: "ext", url: "chrome-extension://ext/popup/popup.html" };
async function waitFor(predicate, label) { for (let i = 0; i < 300; i++) { const v = predicate(); if (v) return v; await new Promise(r => setTimeout(r, 5)); } throw new Error(`timed out waiting for ${label}`); }
const codes = env => env.runtimeMessages.map(m => m.entry?.code).filter(Boolean);

describe("service worker secret lifecycle", () => {
  // Let a guide or request that a test left in flight finish its step while the chrome mock still exists.
  afterEach(async () => { await new Promise(resolve => setTimeout(resolve, 0)); vi.unstubAllGlobals(); vi.resetModules(); });
  async function boot(options) { const env = makeChrome(options); vi.stubGlobal("chrome", env.chrome); vi.resetModules(); await import("../src/background.js"); return env; }
  async function approveFirst(env, goal) {
    const panel = env.connectPanel();
    const { sessionId } = await env.message({ type: "START_AGENT", goal, tabId: 7 }, POPUP);
    const state = await waitFor(() => [...panel.posted].reverse().find(s => s.pending?.kind === "confirm"), "confirm");
    panel.send({ type: "DECIDE", sessionId: state.pending.sessionId, proposalId: state.pending.proposalId, approve: true, acknowledged: true });
    // Match this session's end only: a previous test's worker loop may still be finishing.
    await waitFor(() => env.tabMessages.some(m => m.type === "END_SESSION" && m.sessionId === sessionId), "session end");
    return panel;
  }

  it("re-protects approved fill values in a document that newly joined the session, and only those", async () => {
    const env = await boot({ fresh: n => n >= 2 }); // Phase 16: the first BEGIN_SESSION is the start (the first step no longer repeats it); later = new document
    await approveFirst(env, `type ${EMAIL}, then open settings`);
    const restore = env.tabMessages.filter(m => m.type === "PROTECT_LITERALS");
    expect(restore).toHaveLength(1);
    expect(restore[0]).toMatchObject({ tabId: 7, literals: [{ value: EMAIL, type: "EMAIL" }] });
    expect(env.tabMessages.findIndex(m => m.type === "PROTECT_LITERALS")).toBeGreaterThan(env.tabMessages.findIndex(m => m.type === "EXECUTE_PROPOSAL"));
  });

  it("never sends literals before an approved fill has executed, nor after a refused one", async () => {
    const env = await boot({ fresh: () => true, execute: () => ({ ok: true, executed: false, reason: "stale_or_modified_target" }) });
    await approveFirst(env, `type ${EMAIL}`);
    expect(env.tabMessages.some(m => m.type === "PROTECT_LITERALS")).toBe(false);
    const beforeExecute = env.tabMessages.slice(0, env.tabMessages.findIndex(m => m.type === "EXECUTE_PROPOSAL"));
    expect(JSON.stringify(beforeExecute)).not.toContain(EMAIL);
  });

  it("refuses a goal that references a page placeholder instead of copying a page value", async () => {
    const env = await boot();
    const panel = env.connectPanel();
    const { sessionId } = await env.message({ type: "START_AGENT", goal: "type [EMAIL_1]", tabId: 7 }, POPUP);
    await waitFor(() => env.tabMessages.some(m => m.type === "END_SESSION" && m.sessionId === sessionId), "session end");
    expect(panel.posted.some(s => s.pending)).toBe(false);
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
    expect((env.localStore.redactronAuditLedger || []).find(r => r.eventType === "policy_block")?.policyRules).toContain("PAGE_VALUE_REFERENCE");
  });

  it("refuses a goal placeholder that this session never issued", async () => {
    const env = await boot();
    await approveFirst(env, "type [GOAL_EMAIL_9]");
    expect(codes(env)).toContain("PLACEHOLDER_UNRESOLVED");
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
  });

  it("persists only recovery fields: no goal, labels, URLs or paths in session storage", async () => {
    const env = await boot();
    await approveFirst(env, `type ${EMAIL} ${JWT}`);
    expect(env.sessionWrites.length).toBeGreaterThan(1);
    for (const write of env.sessionWrites) {
      // Phase 18: the task record follows the same rule (src/taskEngine.js persistable): states and counts only.
      if (write.redactronTask) {
        expect(Object.keys(write).sort()).toEqual(["redactronTask"]);
        expect(Object.keys(write.redactronTask).sort()).toEqual(["current", "id", "state", "steps", "tabId", "updatedAt"]);
        for (const step of write.redactronTask.steps) expect(Object.keys(step).sort()).toEqual(["intent", "risk", "status"]);
        continue;
      }
      const record = write.redactronGuidingSession;
      expect(Object.keys(record).sort()).toEqual(["active", "sessionId", "status", "stepNumber", "tabId"]);
    }
    const text = JSON.stringify(env.sessionWrites);
    for (const banned of [EMAIL, JWT, "alice", "/users/", "compose", "Message", "GOAL_"]) expect(text, banned).not.toContain(banned);
  });

  it("logs page-supplied reasons only as closed-form codes", async () => {
    const env = await boot({ proposeReason: `stale <img src=x onerror=alert(1)> ${EMAIL}` });
    const { sessionId } = await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    await waitFor(() => codes(env).includes("TARGET_REJECTED"), "rejection");
    await waitFor(() => env.tabMessages.some(m => m.type === "END_SESSION" && m.sessionId === sessionId), "session end");
    const entry = env.runtimeMessages.find(m => m.entry?.code === "TARGET_REJECTED").entry;
    expect(entry.reason).toBe("TARGET_REJECTED");
    expect(JSON.stringify(env.runtimeMessages)).not.toContain("onerror");
  });

  it("keeps goal originals out of logs, panel, session storage, ledger and the ledger export", async () => {
    const env = await boot({ fresh: n => n >= 2 });
    const panel = await approveFirst(env, `type ${EMAIL} ${JWT}, then open settings`);
    const exported = await env.message({ type: "EXPORT_AUDIT_LEDGER" }, POPUP);
    expect(exported.ok).toBe(true);
    for (const [label, data] of [["logs", env.runtimeMessages], ["panel", panel.posted], ["session", env.sessionWrites], ["ledger", env.localStore], ["export", exported]]) {
      const text = JSON.stringify(data);
      expect(text, label).not.toContain(EMAIL); expect(text, label).not.toContain(JWT);
    }
    // Originals travel only in the approved EXECUTE and in the post-execution re-protection, only to tab 7.
    const carriers = env.tabMessages.filter(m => JSON.stringify(m).includes(EMAIL));
    expect(carriers.map(m => m.type).sort()).toEqual(["EXECUTE_PROPOSAL", "PROTECT_LITERALS"]);
    expect(carriers.every(m => m.tabId === 7)).toBe(true);
  });

  it("allows export and clear of the ledger only from the popup, and clear only with confirmation", async () => {
    const env = await boot();
    await appendReceipt(env.chrome.storage.local, { origin: ORIGIN, eventType: "action", actionType: "click" });
    const page = { id: "ext", tab: { id: 7 }, url: "https://example.test/" };
    await expect(env.message({ type: "EXPORT_AUDIT_LEDGER" }, page)).resolves.toMatchObject({ ok: false, code: "UNAUTHORIZED_CALLER" });
    await expect(env.message({ type: "CLEAR_AUDIT_LEDGER", confirm: true }, page)).resolves.toMatchObject({ ok: false });
    await expect(env.message({ type: "CLEAR_AUDIT_LEDGER" }, POPUP)).resolves.toMatchObject({ ok: false });
    expect(env.localStore.redactronAuditLedger).toHaveLength(1);
    await expect(env.message({ type: "CLEAR_AUDIT_LEDGER", confirm: true }, POPUP)).resolves.toEqual({ ok: true });
    expect(env.localStore.redactronAuditLedger).toBeUndefined();
  });
});

// ---------------- audit ledger retention ----------------
function memoryStorage() { const store = {}; return { store, get: async key => ({ [key]: store[key] }), set: async v => { Object.assign(store, JSON.parse(JSON.stringify(v))); }, remove: async keys => { for (const k of [].concat(keys)) delete store[k]; } }; }

describe("audit ledger retention and minimization", () => {
  it("keeps at most MAX_RECEIPTS and stays verifiable through the anchor", async () => {
    const storage = memoryStorage();
    for (let i = 0; i < MAX_RECEIPTS + 7; i++) await appendReceipt(storage, { timestamp: 1_000_000 + i, origin: ORIGIN, eventType: "action", actionType: "click" });
    expect(storage.store.redactronAuditLedger).toHaveLength(MAX_RECEIPTS);
    expect(storage.store.redactronAuditLedgerAnchor.pruned).toBe(7);
    await expect(verifyLedger(storage)).resolves.toEqual({ valid: true, count: MAX_RECEIPTS });
  }, 30000);

  it("drops receipts older than MAX_AGE_MS but always keeps the newest", async () => {
    const storage = memoryStorage();
    await appendReceipt(storage, { timestamp: 1000, origin: ORIGIN, eventType: "scan" });
    await appendReceipt(storage, { timestamp: 2000, origin: ORIGIN, eventType: "scan" });
    await appendReceipt(storage, { timestamp: 2000 + MAX_AGE_MS + 1, origin: ORIGIN, eventType: "scan" });
    expect(storage.store.redactronAuditLedger.map(r => r.timestamp)).toEqual([2000 + MAX_AGE_MS + 1]);
    await expect(verifyLedger(storage)).resolves.toEqual({ valid: true, count: 1 });
  });

  it("detects a forged anchor, a removed receipt, or a reordered chain", async () => {
    const build = async () => { const s = memoryStorage(); for (let i = 0; i < 4; i++) await appendReceipt(s, { timestamp: 10 + i, origin: ORIGIN, eventType: "scan" }); return s; };
    let s = await build(); s.store.redactronAuditLedgerAnchor = { hash: "f".repeat(64), pruned: 1 }; await expect(verifyLedger(s)).resolves.toMatchObject({ valid: false });
    s = await build(); s.store.redactronAuditLedgerAnchor = { hash: "nope", pruned: 1 }; await expect(verifyLedger(s)).resolves.toMatchObject({ valid: false });
    s = await build(); s.store.redactronAuditLedger.splice(1, 1); await expect(verifyLedger(s)).resolves.toMatchObject({ valid: false });
    s = await build(); s.store.redactronAuditLedger.reverse(); await expect(verifyLedger(s)).resolves.toMatchObject({ valid: false });
  });

  it("stores only a bare origin: no path, query, credentials or non-web schemes", async () => {
    const storage = memoryStorage();
    for (const origin of [`https://user:pw@example.test:8443/users/${EMAIL}?t=1#x`, "javascript:alert(1)", "chrome-extension://abc/popup.html", "not a url"]) await appendReceipt(storage, { origin, eventType: "scan" });
    expect(storage.store.redactronAuditLedger.map(r => r.origin)).toEqual(["https://example.test:8443", "", "", ""]);
    expect(JSON.stringify(storage.store)).not.toContain("alice");
  });

  it("exports exactly what is stored, with verification, and clear removes every ledger key", async () => {
    const storage = memoryStorage();
    await appendReceipt(storage, { timestamp: 5, origin: ORIGIN, eventType: "action", actionType: "fill", entityCounts: { EMAIL: 1 }, decision: "approved", policyRules: ["SENSITIVE_VALUE"] });
    const exported = await exportLedger(storage, 99);
    expect(exported).toMatchObject({ format: "redactron-audit-ledger/1", exportedAt: 99, verification: { valid: true, count: 1 }, anchor: { pruned: 0 } });
    expect(exported.entries).toEqual(storage.store.redactronAuditLedger);
    exported.entries[0].origin = "changed"; expect(storage.store.redactronAuditLedger[0].origin).toBe(ORIGIN); // a copy
    await clearLedger(storage);
    for (const key of AUDIT_STORAGE_KEYS) expect(storage.store[key]).toBeUndefined();
    await expect(verifyLedger(storage)).resolves.toEqual({ valid: true, count: 0 });
  });
});
