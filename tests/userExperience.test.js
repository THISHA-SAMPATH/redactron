// Phase 9: user experience and product completeness.
// - every code the extension shows has fixed, value-free text (src/userMessages.js);
// - the interface never says an action happened before the page confirmed it;
// - failures, declines, blocks and stops are distinguishable and never reported as success;
// - unsupported pages say so; the side panel explains, counts down, manages focus and announces outcomes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { workerSource } from "./workerSource.js";
import { MESSAGES, PAGE_REASONS, userMessage, describePlaceholder, RISK_TEXT } from "../src/userMessages.js";

const root = new URL("../", import.meta.url);
const source = path => readFile(new URL(path, root), "utf8");
const BINDING = "0123456789abcdef0123456789abcdef";
const EMAIL = "alice.secret@example.test"; // synthetic

describe("message catalogue", () => {
  it("has text for every code the service worker logs, puts in the panel or returns to the popup", async () => {
    const bg = await workerSource();
    const codes = new Set([
      // Whitespace-tolerant: src/background.js is formatted (Phase 17), the minified layout before matched without spaces.
      ...[...bg.matchAll(/log\(\s*"[a-z]+",\s*"([A-Z_]+)"/g)].map(m => m[1]),
      ...[...bg.matchAll(/panelEvent\(\s*"[a-z]+",\s*"([A-Z_]+)"/g)].map(m => m[1]),
      ...[...bg.matchAll(/fail\(\s*"([A-Z_]+)"\s*\)/g)].map(m => m[1]),
      ...[...bg.matchAll(/code:\s*"([A-Z_]+)"/g)].map(m => m[1]),
    ]);
    for (const code of ["MODEL_NOT_INSTALLED", "UNAUTHORIZED_CALLER", "PAGE_UNAVAILABLE"]) expect(codes.has(code)).toBe(true); // the scan worked
    const missing = [...codes].filter(code => !Object.hasOwn(MESSAGES, code));
    expect(missing).toEqual([]);
  });

  it("has text for every broker code and every page refusal reason", async () => {
    const brokers = (await source("src/confirmationBroker.js")) + (await source("src/actionPolicy.js"));
    const brokerCodes = new Set([...brokers.matchAll(/code: *"([A-Z_]+)"/g)].map(m => m[1]));
    expect([...brokerCodes].filter(code => !Object.hasOwn(MESSAGES, code))).toEqual([]);
    const page = (await source("src/actionGrounder.js")) + (await source("src/content.js"));
    const reasons = new Set([...page.matchAll(/reason:"([a-z_]+)"/g)].map(m => m[1]));
    expect(reasons.size).toBeGreaterThan(10);
    expect([...reasons].filter(reason => !Object.hasOwn(PAGE_REASONS, reason))).toEqual([]);
  });

  it("is fixed text: no interpolation, bounded length, and failures say nothing was done", () => {
    for (const [code, text] of Object.entries(MESSAGES)) {
      expect(typeof text, code).toBe("string");
      expect(text, code).not.toMatch(/\$\{|\[[A-Z_]+_\d+\]|undefined|null/);
      expect(text.length, code).toBeLessThanOrEqual(220);
    }
    for (const code of ["PAGE_UNAVAILABLE", "START_FAILED", "CONFIRMATION_EXPIRED", "DECLINED_BY_USER", "ACTION_BLOCKED", "ORIGIN_CHANGED", "PAGE_CHANGED", "TARGET_REJECTED", "PLACEHOLDER_UNRESOLVED", "NO_SAFE_ACTION", "GUIDE_FAILED"])
      expect(MESSAGES[code], code).toMatch(/Nothing was done on the page/);
    // Only codes emitted after the page confirmed execution may claim it happened.
    const claimsDone = Object.entries(MESSAGES).filter(([, text]) => /^Done\b|confirmed|was (clicked|filled|entered|submitted)/i.test(text)).map(([code]) => code).sort();
    expect(claimsDone).toEqual(["GUIDING_STEP_COMPLETE", "STEP_DONE"]);
  });

  it("never echoes caller-supplied detail and falls back to a safe generic message", () => {
    expect(userMessage("NOT_A_CODE")).toMatch(/Something went wrong\. Nothing was done on the page\./);
    expect(userMessage("TARGET_REJECTED", EMAIL)).toBe(MESSAGES.TARGET_REJECTED);
    expect(userMessage("TARGET_REJECTED", "stale_element")).toMatch(/the control was replaced/);
    expect(userMessage("__proto__")).toMatch(/Something went wrong/);
  });

  it("describes goal placeholders by kind only", () => {
    expect(describePlaceholder("send [GOAL_EMAIL_1] and [GOAL_PRIVATE_KEY_2]")).toBe("send ‹your email address, hidden› and ‹your private key, hidden›");
    expect(describePlaceholder("[GOAL_NEWTYPE_1]")).toBe("‹your sensitive value, hidden›");
    expect(describePlaceholder("[EMAIL_1] stays")).toBe("[EMAIL_1] stays"); // page placeholders are not goal values
    expect(Object.keys(RISK_TEXT)).toEqual(["LOW", "MEDIUM", "ELEVATED", "HIGH"]);
  });
});

// ---------------- service worker ----------------
function makeChrome({ tabUrl = "https://example.test/compose", execute } = {}) {
  const tabMessages = [], runtimeMessages = [], injected = [];
  let messageListener, connectListener, panel = null;
  const elements = [{ rid: "r0", tag: "input", type: "text", role: "textbox", accessibleName: "Message", label: "Message", semanticDescriptor: "textbox: Message", disabled: false, readOnly: false, tabIndex: 0, inMain: true, position: { w: 200, h: 30 } }];
  const tab = { id: 7, url: tabUrl };
  const chrome = {
    runtime: {
      id: "ext", getURL: path => `chrome-extension://ext/${path.replace(/^\//, "")}`,
      onMessage: { addListener: fn => { messageListener = fn; } },
      onConnect: { addListener: fn => { connectListener = fn; } },
      sendMessage: async message => { runtimeMessages.push(message); return undefined; },
    },
    storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} }, session: { set: async () => {}, remove: async () => {} } },
    tabs: {
      get: async () => ({ ...tab }), query: async () => [{ ...tab }],
      sendMessage: async (_tabId, message) => {
        tabMessages.push(JSON.parse(JSON.stringify(message)));
        switch (message.type) {
          case "GET_SNAPSHOT": { const done = tabMessages.some(m => m.type === "EXECUTE_PROPOSAL"); return { snapshot: { url: tabUrl, title: "Compose", headings: [], elements: done ? [] : elements }, hitCount: 0, hitsByType: {} }; }
          case "PROPOSE_ACTION": return { ok: true, proposal: { proposalId: message.proposalId, binding: BINDING, groundedRid: message.action.rid, action: message.action.action, label: "Message", value: message.action.value, display: { risk: "ELEVATED", sensitiveValue: true, target: "" }, requiresAcknowledgement: true, blockedReason: null } };
          case "EXECUTE_PROPOSAL": {
            // Snapshot what the panel had been told at the moment the page is asked to act.
            message.panelSeenBefore = panel ? panel.posted.length : 0;
            tabMessages[tabMessages.length - 1].panelSeenBefore = message.panelSeenBefore;
            if (execute) return execute(message);
            const proposed = tabMessages.find(m => m.type === "PROPOSE_ACTION" && m.proposalId === message.proposalId);
            return { ok: true, executed: true, action: { action: proposed.action.action, rid: proposed.action.rid, ...(proposed.action.action === "fill" ? { value: proposed.action.value } : {}) }, label: "Message" };
          }
          default: return { ok: true };
        }
      },
    },
    scripting: { executeScript: async details => { injected.push(details); return [{ result: false }]; }, insertCSS: async () => {} },
  };
  const connectPanel = () => {
    const posted = []; let onMessage;
    const port = { name: "redactron-sidepanel", sender: { id: "ext", url: "chrome-extension://ext/sidepanel/sidepanel.html" }, postMessage: message => posted.push(JSON.parse(JSON.stringify(message))), onMessage: { addListener: fn => { onMessage = fn; } }, onDisconnect: { addListener() {} }, disconnect: vi.fn() };
    connectListener(port);
    panel = { port, posted, send: message => onMessage?.(message) };
    return panel;
  };
  return { chrome, tabMessages, runtimeMessages, injected, connectPanel, message: (msg, sender) => new Promise(resolve => { messageListener(msg, sender, resolve); }) };
}
const POPUP = { id: "ext", url: "chrome-extension://ext/popup/popup.html" };
async function waitFor(predicate, label) { for (let i = 0; i < 300; i++) { const value = predicate(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 5)); } throw new Error(`timed out waiting for ${label}`); }
const lastEvents = panel => panel.posted.map(state => state.last).filter(Boolean);
const logCodes = env => env.runtimeMessages.filter(m => m.type === "LOG").map(m => m.entry);

describe("service worker outcomes", () => {
  // Let a guide or request that a test left in flight finish its step while the chrome mock still exists.
  afterEach(async () => { await new Promise(resolve => setTimeout(resolve, 0)); vi.unstubAllGlobals(); vi.resetModules(); });
  async function boot(options) {
    const env = makeChrome(options);
    vi.stubGlobal("chrome", env.chrome);
    vi.resetModules();
    await import("../src/background.js");
    return env;
  }
  async function startAndWait(env, goal = `type ${EMAIL}`) {
    const panel = env.connectPanel();
    await expect(env.message({ type: "START_AGENT", goal, tabId: 7 }, POPUP)).resolves.toMatchObject({ ok: true });
    const state = await waitFor(() => [...panel.posted].reverse().find(s => s.pending?.kind === "confirm"), "confirmation request");
    return { panel, pending: state.pending, state };
  }

  it("explains the request with readable risk and a described value, never the original", async () => {
    const env = await boot();
    const { pending, state } = await startAndWait(env);
    expect(pending.summary.riskText).toBe("Elevated risk");
    expect(pending.summary.valueText).toBe("‹your email address, hidden›");
    expect(state.goal).toContain("‹your email address, hidden›");
    expect(JSON.stringify(state)).not.toContain(EMAIL);
    await expect(env.message({ type: "GET_AGENT_STATE" }, POPUP)).resolves.toEqual({ running: true, awaitingDecision: true });
  });

  it("says 'running' while the page acts and 'done' only after the page confirmed the action", async () => {
    const env = await boot();
    const { panel, pending } = await startAndWait(env);
    panel.send({ type: "DECIDE", sessionId: pending.sessionId, proposalId: pending.proposalId, approve: true, acknowledged: true });
    const execute = await waitFor(() => env.tabMessages.find(m => m.type === "EXECUTE_PROPOSAL"), "execution");
    await waitFor(() => env.tabMessages.some(m => m.type === "END_SESSION"), "session end");
    const before = panel.posted.slice(0, execute.panelSeenBefore).map(s => s.last).filter(Boolean);
    expect(before.some(e => e.kind === "done")).toBe(false);
    expect(before.at(-1)).toMatchObject({ kind: "executing", code: "EXECUTING" });
    const done = lastEvents(panel).find(e => e.code === "STEP_DONE");
    expect(done).toMatchObject({ kind: "done" });
    expect(done.reason).toBe("Typed into “Message”. The page confirmed it.");
    const step = logCodes(env).find(e => e.code === "GUIDING_STEP_COMPLETE");
    expect(step.message).toBe("Done: Message. The page confirmed it.");
    expect(JSON.stringify(env.runtimeMessages)).not.toContain(EMAIL);
  });

  it("a page refusal is reported as not done, with a safe reason, and never as success", async () => {
    const env = await boot({ execute: () => ({ ok: false, executed: false, reason: "stale_element" }) });
    const { panel, pending } = await startAndWait(env);
    panel.send({ type: "DECIDE", sessionId: pending.sessionId, proposalId: pending.proposalId, approve: true, acknowledged: true });
    const end = await waitFor(() => env.tabMessages.find(m => m.type === "END_SESSION"), "session end");
    expect(end.reason).toBe("ENDED");
    const events = lastEvents(panel);
    expect(events.some(e => e.kind === "done")).toBe(false);
    expect(events.find(e => e.code === "TARGET_REJECTED")).toMatchObject({ kind: "error", reason: expect.stringMatching(/Nothing was done on the page\. \(Reason: the control was replaced\.\)/) });
    expect(logCodes(env).some(e => e.code === "GOAL_SEQUENCE_COMPLETE" || e.type === "success")).toBe(false);
  });

  it("a page that lies about what it did is reported as a mismatch, not as done", async () => {
    const env = await boot({ execute: () => ({ ok: true, executed: true, action: { action: "click", rid: "r9" }, label: "Delete" }) });
    const { panel, pending } = await startAndWait(env);
    panel.send({ type: "DECIDE", sessionId: pending.sessionId, proposalId: pending.proposalId, approve: true, acknowledged: true });
    await waitFor(() => env.tabMessages.some(m => m.type === "END_SESSION"), "session end");
    expect(lastEvents(panel).some(e => e.kind === "done")).toBe(false);
    expect(lastEvents(panel).at(-1)).toMatchObject({ kind: "error", code: "EXECUTION_MISMATCH" });
  });

  it("declining is shown as declined, ends the guide without a success claim, and the page is told it ended", async () => {
    const env = await boot();
    const { panel, pending } = await startAndWait(env);
    panel.send({ type: "DECIDE", sessionId: pending.sessionId, proposalId: pending.proposalId, approve: false });
    const end = await waitFor(() => env.tabMessages.find(m => m.type === "END_SESSION"), "session end");
    expect(end.reason).toBe("ENDED");
    expect(lastEvents(panel).at(-1)).toMatchObject({ kind: "declined", code: "DECLINED_BY_USER", reason: MESSAGES.DECLINED_BY_USER });
    expect(logCodes(env).some(e => e.type === "success")).toBe(false);
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
  });

  it("stopping is shown as stopped and the page gets a STOPPED notice", async () => {
    const env = await boot();
    const { panel } = await startAndWait(env);
    panel.send({ type: "STOP" });
    const end = await waitFor(() => env.tabMessages.find(m => m.type === "END_SESSION"), "session end");
    expect(end.reason).toBe("STOPPED");
    await waitFor(() => lastEvents(panel).some(e => e.kind === "stopped"), "stopped event");
    expect(logCodes(env).some(e => e.type === "success")).toBe(false);
  });

  it("Phase 10: losing page access mid-guide (activeTab revoked by navigation) stops with a specific message", async () => {
    let lost = false, env;
    env = await boot({ execute: message => {
      const proposed = env.tabMessages.find(m => m.type === "PROPOSE_ACTION" && m.proposalId === message.proposalId);
      lost = true; // from now on the page cannot be reached or scripted, as after a revoked activeTab grant
      return { ok: true, executed: true, action: { action: proposed.action.action, rid: proposed.action.rid, ...(proposed.action.action === "fill" ? { value: proposed.action.value } : {}) }, label: "Message" };
    } });
    const original = env.chrome.tabs.sendMessage;
    env.chrome.tabs.sendMessage = async (id, message) => { if (lost && message.type === "BEGIN_SESSION") throw new Error("Cannot access contents of the page"); return original(id, message); };
    const originalScript = env.chrome.scripting.executeScript;
    env.chrome.scripting.executeScript = async details => { if (lost) throw new Error("Cannot access contents of the page"); return originalScript(details); };
    const { panel, pending } = await startAndWait(env, `type ${EMAIL}, then open settings`);
    panel.send({ type: "DECIDE", sessionId: pending.sessionId, proposalId: pending.proposalId, approve: true, acknowledged: true });
    await waitFor(() => lastEvents(panel).some(e => e.code === "PAGE_ACCESS_LOST"), "access lost event");
    expect(lastEvents(panel).find(e => e.code === "PAGE_ACCESS_LOST")).toMatchObject({ kind: "error", reason: MESSAGES.PAGE_ACCESS_LOST });
    expect(logCodes(env).some(e => e.code === "GUIDE_FAILED" || e.type === "success")).toBe(false);
  });

  it("says a browser page is unsupported instead of trying to script it", async () => {
    for (const url of ["chrome://settings/", "https://chromewebstore.google.com/detail/x", "chrome-extension://other/page.html", "file:///C:/notes.txt"]) {
      const env = await boot({ tabUrl: url });
      await expect(env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP)).resolves.toEqual({ ok: false, code: "UNSUPPORTED_PAGE" });
      await expect(env.message({ type: "SCAN_PAGE", tabId: 7 }, POPUP)).resolves.toEqual({ ok: false, code: "UNSUPPORTED_PAGE" });
      expect(env.injected).toEqual([]);
      expect(logCodes(env).find(e => e.code === "UNSUPPORTED_PAGE").message).toBe(MESSAGES.UNSUPPORTED_PAGE);
      vi.unstubAllGlobals(); vi.resetModules();
    }
  });

  it("attaches catalogue text to every log entry and keeps goal values out of it", async () => {
    const env = await boot();
    const { panel, pending } = await startAndWait(env);
    panel.send({ type: "DECIDE", sessionId: pending.sessionId, proposalId: pending.proposalId, approve: true, acknowledged: true });
    await waitFor(() => env.tabMessages.some(m => m.type === "END_SESSION"), "session end");
    const entries = logCodes(env);
    expect(entries.length).toBeGreaterThan(2);
    for (const entry of entries) { expect(typeof entry.message, entry.code).toBe("string"); expect(entry.message).not.toContain(EMAIL); }
  });
});

// ---------------- side panel DOM ----------------
function fakeDocument() {
  const byId = new Map();
  const doc = { activeElement: null };
  const node = tag => {
    const n = {
      tagName: tag.toUpperCase(), children: [], attrs: {}, listeners: {}, className: "", hidden: false, disabled: false, checked: false, open: false, type: "", parent: null, _text: "",
      get id() { return this._id || ""; }, set id(value) { this._id = value; byId.set(value, this); },
      get textContent() { return this._text + this.children.map(c => c.textContent).join(" "); },
      set textContent(value) { this._text = String(value); this.children = []; },
      appendChild(child) { child.parent = this; this.children.push(child); if (child._id) byId.set(child._id, child); return child; },
      append(...nodes) { nodes.forEach(c => this.appendChild(c)); },
      replaceChildren() { const all = []; const walk = x => { x.children.forEach(c => { all.push(c); walk(c); }); }; walk(this); all.forEach(c => { if (c._id && byId.get(c._id) === c) byId.delete(c._id); c.detached = true; }); this.children = []; },
      setAttribute(name, value) { this.attrs[name] = String(value); }, getAttribute(name) { return this.attrs[name] ?? null; },
      addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
      dispatch(type, isTrusted = true) { (this.listeners[type] || []).forEach(fn => fn({ isTrusted, type })); },
      focus() { doc.activeElement = this; },
      contains(other) { for (let x = other; x; x = x.parent) if (x === this) return true; return false; },
      querySelector(selector) { const id = selector.replace(/^#/, ""); const found = byId.get(id); return found && this.contains(found) ? found : null; },
    };
    return n;
  };
  for (const id of ["status", "goal", "protection", "pending", "last", "stop"]) { const n = node(id === "stop" ? "button" : "p"); n.id = id; if (id === "pending" || id === "protection") n.hidden = true; if (id === "stop") n.disabled = true; }
  Object.assign(doc, { getElementById: id => byId.get(id) || null, createElement: node, byId });
  return doc;
}
async function loadPanel() {
  const document = fakeDocument();
  const posted = []; let onMessage;
  const port = { postMessage: m => posted.push(m), onMessage: { addListener: fn => { onMessage = fn; } }, onDisconnect: { addListener() {} } };
  const chrome = { runtime: { id: "unit-extension", connect: () => port } };
  runInNewContext(await source("sidepanel/sidepanel.js"), { document, chrome, setTimeout, clearTimeout, setInterval, clearInterval, Date, Number, Object, String, Math });
  const $ = id => document.getElementById(id);
  const buttons = () => { const out = []; const walk = n => n.children.forEach(c => { if (c.tagName === "BUTTON") out.push(c); walk(c); }); walk($("pending")); return out; };
  const button = text => buttons().find(b => b.textContent === text);
  return { document, posted, $, button, push: state => onMessage({ type: "STATE", ...state }) };
}
const CONFIRM = (expiresIn = 90_000) => ({ kind: "confirm", sessionId: "s1", proposalId: "p1", requiresAcknowledgement: true, expiresAt: Date.now() + expiresIn,
  summary: { action: "fill", label: "Email", value: "[GOAL_EMAIL_1]", valueText: "‹your email address, hidden›", risk: "ELEVATED", riskText: "Elevated risk", flags: { sensitiveValue: true, navigation: false } },
  policy: { rules: [{ id: "SENSITIVE_VALUE", text: "A sensitive value from your goal will be typed." }, { id: "bad id", text: "page text" }] } });

describe("side panel", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("Phase 15: shows what was hidden from planning as kinds and counts, and a page flag with no matching rule", async () => {
    const p = await loadPanel();
    const pending = { ...CONFIRM(), summary: { ...CONFIRM().summary, flags: { sensitiveValue: true, navigation: true } } };
    p.push({ running: true, stepNumber: 1, goal: "g", protection: { goal: "email address (1)", page: "phone number (2)", pageScanned: true }, pending, last: null });
    expect(p.$("protection").hidden).toBe(false);
    expect(p.$("protection").textContent).toBe("Hidden from planning. In your goal: email address (1). On this page: phone number (2).");
    expect(p.$("pending").textContent).toContain("It opens another page on this site"); // no NAVIGATION rule here, so the flag shows
    expect(p.$("status").className).toBe("r-chip r-chip-attention");
    p.push({ running: true, stepNumber: 1, goal: "g", protection: { goal: "", page: "", pageScanned: true }, pending: null, last: null });
    expect(p.$("protection").textContent).toBe("Hidden from planning. On this page: nothing detected in the controls Redactron reads.");
    expect(p.$("status").className).toBe("r-chip r-chip-active");
    p.push({ running: false, protection: null, pending: null, last: null });
    expect(p.$("protection").hidden).toBe(true);
  });

  it("explains what, the risk, and why approval is required, and moves focus to the request", async () => {
    const p = await loadPanel();
    p.push({ running: true, stepNumber: 2, goal: "type ‹your email address, hidden›", pending: CONFIRM(), last: null });
    const text = p.$("pending").textContent;
    expect(text).toContain("Type into “Email”");
    expect(text).toContain("Text to enter: ‹your email address, hidden›");
    expect(text).not.toContain("[GOAL_EMAIL_1]");
    expect(text).toContain("Elevated risk");
    expect(text).toContain("Every page action needs your approval");
    // Phase 15: the policy rule and the page flag say the same thing; it is listed once (the rule's text).
    expect(text).toContain("A sensitive value from your goal will be typed.");
    expect(text).not.toContain("A sensitive value from your goal will be entered");
    expect(text).not.toContain("page text"); // malformed rule ids are dropped
    expect(text).toMatch(/expires in 1:30/);
    expect(p.$("status").textContent).toBe("Guiding · step 2 · waiting for your approval");
    expect(p.document.activeElement?.id).toBe("pending-heading");
    expect(p.button("Approve").disabled).toBe(true);
    expect(p.button("Approve").getAttribute("aria-describedby")).toBe("ack-hint");
  });

  it("ignores synthetic clicks, and after approval says it is waiting for the page, not that it is done", async () => {
    const p = await loadPanel();
    p.push({ running: true, stepNumber: 1, goal: "", pending: CONFIRM(), last: null });
    const ack = p.document.getElementById("ack");
    ack.checked = true; ack.dispatch("change", false);
    expect(p.button("Approve").disabled).toBe(true);
    ack.dispatch("change", true);
    p.button("Approve").dispatch("click", false);
    expect(p.posted.filter(m => m.type === "DECIDE")).toEqual([]);
    p.button("Approve").dispatch("click", true);
    expect(p.posted.filter(m => m.type === "DECIDE")).toEqual([{ type: "DECIDE", sessionId: "s1", proposalId: "p1", approve: true, acknowledged: true }]);
    expect(p.$("last").textContent).toBe("Running: Approval sent. Waiting for the page to confirm…");
    expect(p.$("last").textContent).not.toMatch(/Done/);
    // A keep-alive refresh with no outcome yet keeps the local line.
    p.push({ running: true, stepNumber: 1, goal: "", pending: null, last: null });
    expect(p.$("last").textContent).toMatch(/^Running:/);
    expect(p.document.activeElement?.id).toBe("last"); // focus does not fall to <body> when the request closes
    p.push({ running: true, stepNumber: 2, goal: "", pending: null, last: { kind: "done", code: "STEP_DONE", reason: "Typed into “Email”. The page confirmed it.", ts: 5 } });
    expect(p.$("last").textContent).toBe("Done: Typed into “Email”. The page confirmed it.");
    expect(p.$("last").className).toBe("sp-last sp-last-done");
  });

  it("labels each outcome with a word, not only a colour", async () => {
    const p = await loadPanel();
    const cases = [["declined", "Declined: "], ["blocked", "Blocked: "], ["stopped", "Stopped: "], ["error", "Not done: "], ["executing", "Running: "], ["weird", "Not done: "]];
    cases.forEach(([kind, prefix], i) => {
      p.push({ running: false, goal: "", pending: null, last: { kind, code: "X", reason: "Reason text.", ts: i + 1 } });
      expect(p.$("last").textContent).toBe(`${prefix}Reason text.`);
    });
    p.push({ running: false, goal: "", pending: null, last: { kind: "error", code: "CONFIRMATION_EXPIRED", ts: 99 } });
    expect(p.$("last").textContent).toBe("Not done: The approval request expired. Nothing was done on the page.");
    expect(p.$("status").textContent).toBe("Connected · no guide running");
  });

  it("counts down and locks the buttons when the request expires", async () => {
    const p = await loadPanel();
    p.push({ running: true, stepNumber: 1, goal: "", pending: CONFIRM(3_000), last: null });
    expect(p.$("pending").textContent).toMatch(/expires in 0:03/);
    vi.advanceTimersByTime(1_000);
    expect(p.$("pending").textContent).toMatch(/expires in 0:02/);
    vi.advanceTimersByTime(3_000);
    expect(p.$("pending").textContent).toContain("This request expired. Nothing was done on the page.");
    expect(p.button("Decline").disabled).toBe(true);
    expect(p.button("Approve").disabled).toBe(true);
  });

  it("explains that choosing a candidate does not run it", async () => {
    const p = await loadPanel();
    p.push({ running: true, stepNumber: 1, goal: "", pending: { kind: "choose", sessionId: "s1", choiceId: "c1", expiresAt: Date.now() + 60_000, candidates: [{ rid: "r1", label: "Save" }, { rid: "r2", label: "Save as" }] }, last: null });
    expect(p.$("pending").textContent).toContain("Choosing one does not run it");
    expect(p.$("status").textContent).toContain("waiting for your choice");
    p.button("Save").dispatch("click", true);
    expect(p.posted.filter(m => m.type === "CHOOSE")).toEqual([{ type: "CHOOSE", sessionId: "s1", choiceId: "c1", rid: "r1" }]);
    expect(p.button("Save as").disabled).toBe(true);
  });
});

describe("static UI checks", () => {
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const lum = h => { const [r, g, b] = hex(h); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const tokens = (css, block) => Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})/gi)].map(m => [m[1], m[2]]));

  it("shared design-system text colours meet WCAG AA (4.5:1) and borders 3:1, in light and dark themes", async () => {
    const css = await source("ui/tokens.css");
    const light = tokens(css, css.split("@media")[0]), dark = { ...light, ...tokens(css, css.match(/@media \(prefers-color-scheme: dark\)[^}]*\}[^}]*\}/)[0]) };
    for (const theme of [light, dark]) {
      for (const [fg, bg] of [["ink", "bg"], ["ink", "card"], ["muted", "bg"], ["muted", "card"], ["on-accent", "accent"], ["high", "high-bg"], ["ok", "ok-bg"], ["warn", "warn-bg"]])
        expect(contrast(theme[fg], theme[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      for (const fg of ["accent"]) for (const bg of ["bg", "card"]) expect(contrast(theme[fg], theme[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      for (const bg of ["bg", "card"]) expect(contrast(theme.border, theme[bg]), `border on ${bg}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("popup and side panel use only the shared colour tokens (no stray hex colours)", async () => {
    for (const file of ["popup/popup.css", "sidepanel/sidepanel.css"]) expect((await source(file)).match(/#[0-9a-f]{3,8}\b/gi) || [], file).toEqual([]);
    for (const file of ["popup/popup.html", "sidepanel/sidepanel.html"]) expect(await source(file), file).toContain('href="../ui/tokens.css"');
  });

  it("page overlay stays informational: no approval wording, labelled, status role, and no goal text", async () => {
    const grounder = await source("src/actionGrounder.js"), content = await source("src/content.js");
    expect(grounder).not.toMatch(/"Approve"|"Decline"|I reviewed these consequences/);
    expect(grounder).toContain('aria-label","Redactron guide (information only; approvals happen in the side panel)"');
    expect((grounder.match(/setAttribute\("role","status"\)/g) || []).length).toBe(2);
    expect(content).not.toMatch(/msg\.goal|goal:/);
  });

  it("popup shows real state and explains permissions, privacy, and how guiding works", async () => {
    const app = await source("popup-src/App.jsx"), goal = await source("popup-src/components/GoalPanel.jsx"), settings = await source("popup-src/components/SettingsPanel.jsx"), header = await source("popup-src/components/Header.jsx"), log = await source("popup-src/components/ActivityLog.jsx");
    expect(app).not.toMatch(/\.includes\(entry\.type\)\) setRunning\(false\)/); // a warning no longer fakes "stopped"
    expect(app).toContain('type: "GET_AGENT_STATE"');
    expect(goal).toContain("how guiding works");
    expect(goal).toContain("An action is waiting for your approval in the side panel.");
    expect(goal).toContain("open approval side panel");
    for (const permission of ["activeTab, scripting", "Side panel:", "Local storage:"]) expect(settings).toContain(permission);
    expect(settings).not.toMatch(/offscreen/i); // Phase 15: the permission was removed, so the popup must not explain it
    expect(settings).not.toMatch(/Hugging Face|Download optional|local model \(|onDownloadLocalModel/i); // Phase 13 close-out: no model download exists to explain
    expect(settings).toContain("stay on this device");
    expect(header).toContain("aria-expanded={settingsOpen}");
    expect(log).toContain('role="log"');
    const manifest = JSON.parse(await source("manifest.json"));
    expect(manifest.permissions.sort()).toEqual(["activeTab", "scripting", "sidePanel", "storage"]); // the explanation must match
  });
});
