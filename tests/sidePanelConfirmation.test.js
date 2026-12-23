import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { collectSensitiveTokens, deterministicPlan, decomposeGoal, hydrateGoalValue, redactText as goalRedact } from "../src/agentLoop.js";
import { workerSource } from "./workerSource.js";
import { createPendingConfirmation, createPendingChoice, evaluateDecision, evaluateChoice, panelView, sanitizeSummary } from "../src/confirmationBroker.js";

const root = new URL("../", import.meta.url);
const source = path => readFile(new URL(path, root), "utf8");
const PID = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const OTHER_PID = "00000000-0000-4000-8000-000000000000";
const BINDING = "0123456789abcdef0123456789abcdef";

// Synthetic secrets only.
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcDEF123_-xyz";
const GOOGLE_KEY = "AIzaSyA1234567890abcdefghijklmnopqrstuv";
const PEM = "-----BEGIN RSA PRIVATE KEY-----MIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX6Ppy1tPf9Cnzj4p4WGeKLs1Pt8Qu-----END RSA PRIVATE KEY-----";
const EMAIL = "alice.secret@example.test";
const ORIGINALS = [JWT, GOOGLE_KEY, PEM, EMAIL, "MIIBOgIBAAJBAKj34", "abcDEF123_-xyz", "1234567890abcdefghijklmnopqrstuv"];
const SECRET_GOAL = `type ${JWT} ${GOOGLE_KEY} ${PEM} ${EMAIL}`;
const expectNoOriginals = (label, value) => { const text = typeof value === "string" ? value : JSON.stringify(value); for (const raw of ORIGINALS) expect(text, `${label} leaked ${raw.slice(0, 12)}…`).not.toContain(raw); };

describe("goal redaction uses the shared rule set", () => {
  it("redacts JWTs, Google API keys and PEM private keys in goals (previously leaked)", () => {
    for (const [raw, type] of [[JWT, "JWT"], [GOOGLE_KEY, "GOOGLE_API_KEY"], [PEM, "PRIVATE_KEY"], [EMAIL, "EMAIL"]]) {
      const redacted = goalRedact(`please use ${raw} now`);
      expect(redacted).not.toContain(raw);
      expect(redacted).toContain(`[GOAL_${type}_1]`);
    }
    const tokens = collectSensitiveTokens(SECRET_GOAL);
    expect(tokens.map(t => t.original)).toEqual([JWT, GOOGLE_KEY, PEM, EMAIL]);
    expect(tokens.every(t => /^\[GOAL_[A-Z_]+_\d+\]$/.test(t.token))).toBe(true);
  });

  it("has no second pattern list in agentLoop.js", async () => {
    const code = await source("src/agentLoop.js");
    expect(code).not.toContain("SENSITIVE_PATTERNS");
    expect(code).toContain('import "./redaction.js"');
  });

  it("keeps every derived planning string free of originals", () => {
    expectNoOriginals("plan", JSON.stringify(deterministicPlan(SECRET_GOAL, { elements: [{ rid: "r1", tag: "input", type: "text", role: "textbox", accessibleName: "Message", disabled: false, readOnly: false }] })));
    expectNoOriginals("decomposition", decomposeGoal(SECRET_GOAL));
  });

  it("hydrates only exact goal placeholders, only from the supplied session tokens", () => {
    const tokens = collectSensitiveTokens(`mail ${EMAIL}`);
    expect(hydrateGoalValue("to [GOAL_EMAIL_1] and [EMAIL_1] and [GOAL_EMAIL_2]", tokens)).toBe(`to ${EMAIL} and [EMAIL_1] and [GOAL_EMAIL_2]`);
    expect(hydrateGoalValue("[GOAL_EMAIL_1]", [])).toBe("[GOAL_EMAIL_1]");
  });
});

describe("confirmation broker (extension-side state)", () => {
  const summary = sanitizeSummary({ action: "fill", label: `Email ${EMAIL}`, value: "[GOAL_EMAIL_1]", display: { risk: "ELEVATED", sensitiveValue: true, target: "" } }, goalRedact);

  it("re-redacts and bounds the page-provided summary", () => {
    expectNoOriginals("summary", summary);
    expect(sanitizeSummary({ action: "rm -rf", display: { risk: "NOPE" }, blockedReason: "<script>" })).toMatchObject({ action: "unknown", risk: "HIGH", blockedReason: null });
  });

  it("binds a decision to session + proposal, requires acknowledgement and is single-use", () => {
    const pending = createPendingConfirmation({ sessionId: "s1", proposalId: PID, summary, requiresAcknowledgement: true, now: 0, ttlMs: 1000 });
    expect(evaluateDecision(pending, { sessionId: "s2", proposalId: PID, approve: true, acknowledged: true }, 1)).toMatchObject({ ok: false, code: "PROPOSAL_MISMATCH" });
    expect(evaluateDecision(pending, { sessionId: "s1", proposalId: OTHER_PID, approve: true, acknowledged: true }, 1)).toMatchObject({ ok: false, code: "PROPOSAL_MISMATCH" });
    expect(evaluateDecision(pending, { sessionId: "s1", proposalId: PID, approve: true }, 1)).toMatchObject({ ok: false, code: "ACKNOWLEDGEMENT_REQUIRED" });
    expect(evaluateDecision(pending, { sessionId: "s1", proposalId: PID, approve: "yes", acknowledged: true }, 1)).toMatchObject({ ok: false, code: "INVALID_DECISION" });
    expect(evaluateDecision(pending, { sessionId: "s1", proposalId: PID, approve: true, acknowledged: true }, 1)).toEqual({ ok: true, approved: true });
    expect(evaluateDecision(pending, { sessionId: "s1", proposalId: PID, approve: true, acknowledged: true }, 2)).toMatchObject({ ok: false, code: "NO_PENDING_CONFIRMATION" });
  });

  it("treats an unspecified acknowledgement requirement as required (fail closed)", () => {
    const pending = createPendingConfirmation({ sessionId: "s1", proposalId: PID, summary, now: 0 });
    expect(evaluateDecision(pending, { sessionId: "s1", proposalId: PID, approve: true }, 1)).toMatchObject({ ok: false, code: "ACKNOWLEDGEMENT_REQUIRED" });
  });

  it("expires and never approves a blocked action", () => {
    const expired = createPendingConfirmation({ sessionId: "s1", proposalId: PID, summary, requiresAcknowledgement: false, now: 0, ttlMs: 10 });
    expect(evaluateDecision(expired, { sessionId: "s1", proposalId: PID, approve: true }, 10)).toMatchObject({ ok: false, code: "CONFIRMATION_EXPIRED" });
    const blocked = createPendingConfirmation({ sessionId: "s1", proposalId: PID, summary: { ...summary, blockedReason: "cross_origin_blocked" }, requiresAcknowledgement: false, now: 0 });
    expect(evaluateDecision(blocked, { sessionId: "s1", proposalId: PID, approve: true, acknowledged: true }, 1)).toMatchObject({ ok: false, code: "ACTION_BLOCKED" });
    expect(evaluateDecision(blocked, { sessionId: "s1", proposalId: PID, approve: false }, 1)).toEqual({ ok: true, approved: false });
  });

  it("accepts only an offered candidate for the current choice", () => {
    const candidates = [{ rid: "r1", action: "click", label: "A" }, { rid: "r2", action: "click", label: "B" }];
    const pending = createPendingChoice({ sessionId: "s1", choiceId: PID, candidates, now: 0 });
    expect(evaluateChoice(pending, { sessionId: "s1", choiceId: OTHER_PID, rid: "r1" }, 1)).toMatchObject({ ok: false, code: "CHOICE_MISMATCH" });
    expect(evaluateChoice(pending, { sessionId: "s1", choiceId: PID, rid: "r9" }, 1)).toMatchObject({ ok: false, code: "INVALID_CHOICE" });
    expect(evaluateChoice(pending, { sessionId: "s1", choiceId: PID, rid: "r2" }, 1)).toMatchObject({ ok: true, candidate: { rid: "r2" } });
    expect(evaluateChoice(pending, { sessionId: "s1", choiceId: PID, rid: "r1" }, 2)).toMatchObject({ ok: false, code: "NO_PENDING_CHOICE" });
    expect(panelView(pending)).toBeNull();
  });
});

// ---------- Page side: a hostile page script must not be able to approve anything ----------
function domNode(tag) {
  return { tagName: tag.toUpperCase(), style: {}, className: "", textContent: "", children: [], listeners: {}, attrs: {},
    setAttribute(name, value) { this.attrs[name] = value; }, addEventListener(type, fn) { this.listeners[type] = fn; },
    appendChild(child) { child.parent = this; this.children.push(child); return child; },
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this); },
    attachShadow(init) {
      this.shadowInit = init;
      // Minimal class-selector support so removePanels() behaves like the real DOM.
      const shadow = { children: [], appendChild(child) { child.parent = this; this.children.push(child); return child; },
        querySelectorAll(selector) { const classes = selector.split(",").map(part => part.trim().replace(/^\./, "")); return flatten(this).filter(node => node !== this && classes.some(name => String(node.className).split(/\s+/).includes(name))); } };
      this.__closedRoot = shadow; if (init.mode === "open") this.shadowRoot = shadow; return shadow;
    } };
}
const flatten = node => [node, ...(node.children || []).flatMap(flatten)];

async function loadPage() {
  const created = [], sent = [], ports = [];
  const target = { isConnected: true, nodeType: 1, tagName: "BUTTON", type: "button", innerText: "Continue", disabled: false, readOnly: false, tabIndex: 0, parentElement: null, getAttribute: name => name === "aria-label" ? "Continue" : null, getBoundingClientRect: () => ({ x: 10, y: 10, width: 100, height: 30, right: 110, bottom: 40, top: 10, left: 10 }), closest: () => null, scrollIntoView() {}, click() { this.clicks = (this.clicks || 0) + 1; } };
  const elements = [{ rid: "r1", tag: "button", type: "button", role: "button", accessibleName: "Continue", disabled: false }];
  const window = { Redactron: {} };
  const document = { documentElement: { appendChild: node => created.push(node) }, querySelectorAll: () => [], createElement: domNode };
  let listener;
  const chrome = { runtime: { id: "ext", onMessage: { addListener: fn => { listener = fn; } }, sendMessage: async message => { sent.push(message); return {}; },
    connect: () => { const port = { posted: [], onDisconnect: { addListener(fn) { port.drop = fn; } }, postMessage(message) { port.posted.push(message); }, disconnect() { port.closed = true; } }; ports.push(port); return port; } } };
  const context = { window, document, chrome, crypto: globalThis.crypto, location: { href: "https://example.test/", origin: "https://example.test" }, URL, Map, innerHeight: 600, innerWidth: 800, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }), addEventListener() {}, removeEventListener() {} /* the submit guard disarms itself 1.5 s after a click (Phase 15) */, MutationObserver: function () {}, setTimeout, clearTimeout, setInterval, clearInterval };
  for (const file of ["src/tokenVault.js", "src/actionGrounder.js"]) runInNewContext(await source(file), context);
  window.Redactron.resolveElement = () => target;
  window.Redactron.extractSnapshot = async () => ({ snapshot: { elements } });
  runInNewContext(await source("src/content.js"), context);
  const call = message => new Promise(resolve => { if (listener(message, { id: "ext" }, resolve) === false) { /* answered synchronously */ } });
  return { created, sent, ports, target, call, window };
}

describe("page HUD is display-only and cannot authorize", () => {
  it("uses a closed shadow root with no approve, acknowledge or choice controls and no goal text", async () => {
    const page = await loadPage();
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1", context: { stepNumber: 1, goal: SECRET_GOAL }, tokens: collectSensitiveTokens(SECRET_GOAL) });
    await page.call({ type: "PROPOSE_ACTION", sessionId: "s1", proposalId: PID, action: { action: "click", rid: "r1", targetName: "Continue", targetRole: "button" }, context: { stepNumber: 1 } });
    const host = page.created.find(node => node.id === "redactron-quick-guide" || node.attrs?.["data-redactron-ui"]);
    expect(host.shadowInit).toEqual({ mode: "closed" });
    expect(host.shadowRoot).toBeUndefined();
    const nodes = flatten(host.__closedRoot);
    const text = nodes.map(node => node.textContent).join(" ");
    expectNoOriginals("HUD", text);
    expect(text).not.toMatch(/Approve This Exact Action|Confirm & Continue|I reviewed these consequences/i);
    expect(text).toContain("side panel");
    const buttons = nodes.filter(node => node.tagName === "BUTTON");
    expect(buttons.map(node => node.textContent)).toEqual(["Stop guide"]);
    expect(nodes.some(node => node.tagName === "INPUT")).toBe(false);
    expect(page.target.clicks).toBeUndefined();
  });

  it("ignores synthetic (page-dispatched) clicks on the Stop control", async () => {
    const page = await loadPage();
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1", context: { stepNumber: 1 } });
    const host = page.created.find(node => node.attrs?.["data-redactron-ui"]);
    const stop = flatten(host.__closedRoot).find(node => node.tagName === "BUTTON");
    stop.listeners.click({ isTrusted: false });
    expect(page.sent.filter(message => message.type === "STOP_GUIDING_FROM_PAGE")).toHaveLength(0);
    stop.listeners.click({ isTrusted: true });
    expect(page.sent.filter(message => message.type === "STOP_GUIDING_FROM_PAGE")).toHaveLength(1);
  });

  it("executes only the parked proposal ID, only in the active session, and only once", async () => {
    const page = await loadPage();
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1", context: { stepNumber: 1 } });
    const proposed = await page.call({ type: "PROPOSE_ACTION", sessionId: "s1", proposalId: PID, action: { action: "click", rid: "r1", targetName: "Continue", targetRole: "button" } });
    expect(proposed).toMatchObject({ ok: true, proposal: { proposalId: PID } });
    expect(page.target.clicks).toBeUndefined();
    await expect(page.call({ type: "EXECUTE_PROPOSAL", sessionId: "s1", proposalId: OTHER_PID })).resolves.toMatchObject({ ok: false, reason: "unknown_proposal" });
    await expect(page.call({ type: "EXECUTE_PROPOSAL", sessionId: "forged", proposalId: PID })).resolves.toMatchObject({ ok: false, reason: "session_mismatch" });
    expect(page.target.clicks).toBeUndefined();
    // The wrong-ID attempt consumed nothing; the real one still runs, exactly once.
    const page2 = await loadPage();
    await page2.call({ type: "BEGIN_SESSION", sessionId: "s1" });
    const { proposal } = await page2.call({ type: "PROPOSE_ACTION", sessionId: "s1", proposalId: PID, action: { action: "click", rid: "r1", targetName: "Continue", targetRole: "button" } });
    await expect(page2.call({ type: "EXECUTE_PROPOSAL", sessionId: "s1", proposalId: PID, binding: proposal.binding })).resolves.toMatchObject({ ok: true, executed: true });
    await expect(page2.call({ type: "EXECUTE_PROPOSAL", sessionId: "s1", proposalId: PID, binding: proposal.binding })).resolves.toMatchObject({ ok: false, reason: "unknown_proposal" });
    expect(page2.target.clicks).toBe(1);
  });

  it("removes the page-side candidate chooser and external selection channel", async () => {
    const grounder = await source("src/actionGrounder.js"), content = await source("src/content.js");
    expect(grounder).not.toMatch(/mode:\s*"open"/);
    expect(grounder).not.toContain("Approve This Exact Action");
    expect(content).not.toContain("EXTERNAL_CANDIDATE_SELECTED");
    expect(content).not.toContain("vault.remember");
  });
});

// ---------- Service worker: full guided step with a secret-laden goal ----------
function makeChrome({ tabUrl = "https://example.test/compose" } = {}) {
  const tabMessages = [], runtimeMessages = [], sessionWrites = [], localStore = {};
  let messageListener, connectListener;
  const elements = [{ rid: "r0", tag: "input", type: "text", role: "textbox", accessibleName: "Message", label: "Message", semanticDescriptor: "textbox: Message", disabled: false, readOnly: false, tabIndex: 0, inMain: true, position: { w: 200, h: 30 } }];
  const tab = { id: 7, url: tabUrl };
  const chrome = {
    runtime: {
      id: "ext", getURL: path => `chrome-extension://ext/${path.replace(/^\//, "")}`,
      onMessage: { addListener: fn => { messageListener = fn; } },
      onConnect: { addListener: fn => { connectListener = fn; } },
      sendMessage: async message => { runtimeMessages.push(message); return undefined; },
    },
    storage: {
      local: { get: async key => key === null ? { ...localStore } : { [key]: localStore[key] }, set: async value => { Object.assign(localStore, JSON.parse(JSON.stringify(value))); }, remove: async () => {} },
      session: { set: async value => { sessionWrites.push(JSON.parse(JSON.stringify(value))); }, remove: async () => {} },
    },
    tabs: {
      get: async () => ({ ...tab }), query: async () => [{ ...tab }],
      sendMessage: async (_tabId, message) => {
        tabMessages.push(JSON.parse(JSON.stringify(message)));
        switch (message.type) {
          case "GET_SNAPSHOT": { const done = tabMessages.some(m => m.type === "EXECUTE_PROPOSAL"); return { snapshot: { url: "https://example.test/compose", title: "Compose", headings: [], elements: done ? [] : elements }, hitCount: 0, hitsByType: {} }; }
          case "PROPOSE_ACTION": return { ok: true, proposal: { proposalId: message.proposalId, binding: "0123456789abcdef0123456789abcdef", groundedRid: message.action.rid, action: message.action.action, label: "Message", value: message.action.value, display: { risk: "ELEVATED", sensitiveValue: true, target: "" }, requiresAcknowledgement: true, blockedReason: null } };
          case "EXECUTE_PROPOSAL": { const proposed = tabMessages.find(m => m.type === "PROPOSE_ACTION" && m.proposalId === message.proposalId); return message.binding === BINDING && proposed ? { ok: true, executed: true, action: { action: proposed.action.action, rid: proposed.action.rid, ...(proposed.action.action === "fill" ? { value: proposed.action.value } : {}) }, label: "Message" } : { ok: false, executed: false, reason: "binding_mismatch" }; }
          default: return { ok: true };
        }
      },
    },
    scripting: { executeScript: async () => {}, insertCSS: async () => {} },
  };
  const connectPanel = (url = "chrome-extension://ext/sidepanel/sidepanel.html", tabInfo) => {
    const posted = [];let onMessage;
    const port = { name: "redactron-sidepanel", sender: { id: "ext", url, ...(tabInfo ? { tab: tabInfo } : {}) }, postMessage: message => posted.push(JSON.parse(JSON.stringify(message))), onMessage: { addListener: fn => { onMessage = fn; } }, onDisconnect: { addListener() {} }, disconnect: vi.fn() };
    connectListener(port);
    return { port, posted, send: message => onMessage?.(message) };
  };
  return { chrome, tabMessages, runtimeMessages, sessionWrites, localStore, connectPanel, message: (msg, sender) => new Promise(resolve => { messageListener(msg, sender, resolve); }) };
}
const POPUP = { id: "ext", url: "chrome-extension://ext/popup/popup.html" };
async function waitFor(predicate, label) { for (let i = 0; i < 200; i++) { const value = predicate(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 5)); } throw new Error(`timed out waiting for ${label}`); }

describe("service worker confirmation flow", () => {
  // Let a guide or request that a test left in flight finish its step while the chrome mock still exists.
  afterEach(async () => { await new Promise(resolve => setTimeout(resolve, 0)); vi.unstubAllGlobals(); vi.resetModules(); });

  async function boot(options) {
    const env = makeChrome(options);
    vi.stubGlobal("chrome", env.chrome);
    vi.resetModules();
    await import("../src/background.js");
    return env;
  }

  it("rejects side-panel connections and candidate choices from page/content-script senders", async () => {
    const env = await boot();
    const evil = env.connectPanel("https://evil.example/sidepanel/sidepanel.html", { id: 7 });
    expect(evil.port.disconnect).toHaveBeenCalled();
    expect(evil.posted).toHaveLength(0);
  });

  // Phase 15: the side panel is the only chooser. The popup's runtime channel (AGENT_CANDIDATE_SELECTED) is gone, so
  // no sender, the popup included, can settle a choice that way, and candidate labels are not broadcast to the popup.
  it("a candidate choice can be made only in the side panel, never by runtime message (popup or page)", async () => {
    const env = await boot();
    const noAnswer = (msg, sender) => Promise.race([env.message(msg, sender), new Promise(resolve => setTimeout(() => resolve("no handler"), 50))]);
    for (const sender of [POPUP, { id: "ext", tab: { id: 7 }, url: "https://example.test/compose" }, { id: "ext", url: "chrome-extension://ext/sidepanel/sidepanel.html" }])
      await expect(noAnswer({ type: "AGENT_CANDIDATE_SELECTED", sessionId: "x", rid: "r1" }, sender)).resolves.toBe("no handler");
    const background = await workerSource(), app = await source("popup-src/App.jsx"), log = await source("popup-src/components/ActivityLog.jsx");
    expect(background).not.toContain("AGENT_CANDIDATE_SELECTED");
    expect(background).not.toMatch(/entry\.candidates=/);
    expect(app + log).not.toMatch(/AGENT_CANDIDATE_SELECTED|onChooseCandidate|chooseCandidate/);
  });

  it("executes only after a side-panel approval with acknowledgement and keeps goal secrets out of every sink", async () => {
    const env = await boot();
    const panel = env.connectPanel();
    await expect(env.message({ type: "START_AGENT", goal: SECRET_GOAL, tabId: 7 }, POPUP)).resolves.toMatchObject({ ok: true });
    const pendingState = await waitFor(() => [...panel.posted].reverse().find(state => state.pending?.kind === "confirm"), "confirmation request");
    const { sessionId, proposalId } = pendingState.pending;
    expect(pendingState.pending.summary).toMatchObject({ action: "fill", risk: "ELEVATED" });
    expect(pendingState.pending.requiresAcknowledgement).toBe(true);

    // Forged / incomplete decisions do nothing.
    panel.send({ type: "DECIDE", sessionId, proposalId: OTHER_PID, approve: true, acknowledged: true });
    panel.send({ type: "DECIDE", sessionId, proposalId, approve: true });
    const forgedPort = env.connectPanel("https://example.test/compose", { id: 7 });
    forgedPort.send({ type: "DECIDE", sessionId, proposalId, approve: true, acknowledged: true });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);

    panel.send({ type: "DECIDE", sessionId, proposalId, approve: true, acknowledged: true });
    const execute = await waitFor(() => env.tabMessages.find(m => m.type === "EXECUTE_PROPOSAL"), "execution");
    expect(execute).toMatchObject({ sessionId, proposalId });
    // The approved fill is the ONLY place originals travel, and only to the target tab.
    for (const raw of [JWT, GOOGLE_KEY, PEM, EMAIL]) expect(execute.fillValue).toContain(raw);
    await waitFor(() => env.tabMessages.some(m => m.type === "END_SESSION"), "session end");

    const beforeExecute = env.tabMessages.filter(m => m !== execute);
    expectNoOriginals("tab messages", beforeExecute);
    for (const message of env.tabMessages.filter(m => ["BEGIN_SESSION", "UPDATE_GUIDE"].includes(m.type))) {
      expect(message).not.toHaveProperty("tokens");
      expect(JSON.stringify(message.context || {})).not.toMatch(/goal/i);
    }
    const proposeMessage = env.tabMessages.find(m => m.type === "PROPOSE_ACTION");
    expect(proposeMessage.action.value).toMatch(/\[GOAL_JWT_1\].*\[GOAL_GOOGLE_API_KEY_1\].*\[GOAL_PRIVATE_KEY_1\].*\[GOAL_EMAIL_1\]/);
    expectNoOriginals("session storage", env.sessionWrites);
    expectNoOriginals("logs", env.runtimeMessages);
    expectNoOriginals("side panel state", panel.posted);
    expectNoOriginals("audit ledger", env.localStore);
    expect(env.runtimeMessages.some(m => m.entry?.code === "GUIDING_STEP_COMPLETE")).toBe(true);
  });

  it("keeps lower-case PAN/IBAN and spaced-digit phone goal values out of every sink and protects them after the fill", async () => {
    const values = ["abcpe1234f", "de89370400440532013000", "9 8 4 5 0 1 2 3 4 5"];
    const env = await boot();
    const panel = env.connectPanel();
    await expect(env.message({ type: "START_AGENT", goal: `type ${values.join(" ")}`, tabId: 7 }, POPUP)).resolves.toMatchObject({ ok: true });
    const pendingState = await waitFor(() => [...panel.posted].reverse().find(state => state.pending?.kind === "confirm"), "confirmation request");
    const { sessionId, proposalId } = pendingState.pending;
    panel.send({ type: "DECIDE", sessionId, proposalId, approve: true, acknowledged: true });
    const execute = await waitFor(() => env.tabMessages.find(m => m.type === "EXECUTE_PROPOSAL"), "execution");
    await waitFor(() => env.tabMessages.some(m => m.type === "END_SESSION"), "session end");
    for (const raw of values) expect(execute.fillValue).toContain(raw);
    expect(execute.protectLiterals).toEqual([{ value: values[0], type: "PAN" }, { value: values[1], type: "IBAN" }, { value: values[2], type: "PHONE" }]);
    const clean = (label, data) => { const text = JSON.stringify(data); for (const raw of values) expect(text, `${label} leaked ${raw}`).not.toContain(raw); };
    clean("tab messages before the approved fill", env.tabMessages.filter(m => m !== execute));
    expect(env.tabMessages.find(m => m.type === "PROPOSE_ACTION").action.value).toMatch(/\[GOAL_PAN_1\].*\[GOAL_IBAN_1\].*\[GOAL_PHONE_1\]/);
    clean("session storage", env.sessionWrites);
    clean("logs", env.runtimeMessages);
    clean("side panel state", panel.posted);
    clean("audit ledger", env.localStore);
  });

  it("declining in the side panel cancels the parked proposal and never executes", async () => {
    const env = await boot();
    const panel = env.connectPanel();
    await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    const { pending } = await waitFor(() => [...panel.posted].reverse().find(state => state.pending?.kind === "confirm"), "confirmation request");
    panel.send({ type: "DECIDE", sessionId: pending.sessionId, proposalId: pending.proposalId, approve: false });
    await waitFor(() => env.tabMessages.some(m => m.type === "CANCEL_PROPOSAL"), "cancel");
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
    expect(env.runtimeMessages.some(m => m.entry?.code === "DECLINED_BY_USER")).toBe(true);
  });

  it("refuses to execute an approved action if the tab origin changed while waiting", async () => {
    const env = await boot();
    const panel = env.connectPanel();
    await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    const { pending } = await waitFor(() => [...panel.posted].reverse().find(state => state.pending?.kind === "confirm"), "confirmation request");
    env.chrome.tabs.get = async () => ({ id: 7, url: "https://evil.example/phish" });
    panel.send({ type: "DECIDE", sessionId: pending.sessionId, proposalId: pending.proposalId, approve: true, acknowledged: true });
    await waitFor(() => env.runtimeMessages.some(m => m.entry?.code === "ORIGIN_CHANGED"), "origin check");
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
  });

  it("Phase 15: a block names the specific rule (form submission), not only the generic page-side check", async () => {
    const env = await boot();
    const realSend = env.chrome.tabs.sendMessage;
    env.chrome.tabs.sendMessage = async (tabId, message) => {
      const reply = await realSend(tabId, message);
      return message.type === "PROPOSE_ACTION" ? { ...reply, proposal: { ...reply.proposal, display: { ...reply.proposal.display, formSubmission: true }, blockedReason: "form_submission_blocked" } } : reply;
    };
    const panel = env.connectPanel();
    await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    const last = await waitFor(() => panel.posted.map(state => state.last).find(event => event?.kind === "blocked"), "blocked event");
    expect(last.reason).toMatch(/^Submitting forms is not allowed\. Nothing was done on the page\./);
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
  });

  // Phase 15: an approved action that made the page try to submit a form (cancelled by the page-side guard).
  it("an approved step that triggered a cancelled form submission is reported as such, never as done", async () => {
    const env = await boot();
    const realSend = env.chrome.tabs.sendMessage;
    env.chrome.tabs.sendMessage = async (tabId, message) => message.type === "EXECUTE_PROPOSAL"
      ? (env.tabMessages.push(JSON.parse(JSON.stringify(message))), { ok: false, executed: true, reason: "submission_prevented", action: { action: "fill", rid: "r0" } })
      : realSend(tabId, message);
    const panel = env.connectPanel();
    await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    const { pending } = await waitFor(() => [...panel.posted].reverse().find(state => state.pending?.kind === "confirm"), "confirmation request");
    panel.send({ type: "DECIDE", sessionId: pending.sessionId, proposalId: pending.proposalId, approve: true, acknowledged: true });
    const last = await waitFor(() => panel.posted.map(state => state.last).find(event => event?.code === "SUBMISSION_PREVENTED"), "submission event");
    expect(last.kind).toBe("error");
    expect(last.reason).toMatch(/ran, but the page then tried to submit a form/);
    expect(panel.posted.some(state => state.last?.code === "STEP_DONE")).toBe(false);
    await waitFor(() => env.localStore.redactronAuditLedger?.some(r => r.eventType === "submission_prevented"), "receipt");
    expect(env.localStore.redactronAuditLedger.find(r => r.eventType === "submission_prevented").decision).toBe("refused");
  });

  it("a late submission report ends the session only from the guided tab's top frame and current session", async () => {
    const env = await boot();
    const panel = env.connectPanel();
    await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    const { pending } = await waitFor(() => [...panel.posted].reverse().find(state => state.pending?.kind === "confirm"), "confirmation request");
    const page = { id: "ext", tab: { id: 7 }, frameId: 0, url: "https://example.test/compose" };
    for (const [msg, sender] of [
      [{ type: "SUBMISSION_PREVENTED", sessionId: pending.sessionId }, { ...page, tab: { id: 8 } }],
      [{ type: "SUBMISSION_PREVENTED", sessionId: pending.sessionId }, { ...page, frameId: 3 }],
      [{ type: "SUBMISSION_PREVENTED", sessionId: "someone-else" }, page],
      [{ type: "SUBMISSION_PREVENTED", sessionId: pending.sessionId }, { id: "ext", url: "chrome-extension://ext/popup/popup.html" }],
    ]) await expect(env.message(msg, sender)).resolves.toMatchObject({ ok: false, code: "UNAUTHORIZED_CALLER" });
    expect(panel.posted.at(-1).running).toBe(true);
    await expect(env.message({ type: "SUBMISSION_PREVENTED", sessionId: pending.sessionId }, page)).resolves.toMatchObject({ ok: true });
    const state = await waitFor(() => [...panel.posted].reverse().find(s => s.last?.code === "SUBMISSION_PREVENTED"), "stop with reason");
    expect(state.running).toBe(false);
    expect(state.last.kind).toBe("error");
    expect(panel.posted.some(s => s.last?.code === "STOPPED_BY_USER")).toBe(false);
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
  });

  it("stopping while a confirmation is pending settles it as declined", async () => {
    const env = await boot();
    const panel = env.connectPanel();
    await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    await waitFor(() => [...panel.posted].reverse().find(state => state.pending?.kind === "confirm"), "confirmation request");
    panel.send({ type: "STOP" });
    await waitFor(() => env.tabMessages.some(m => m.type === "CANCEL_PROPOSAL"), "cancel after stop");
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
    expect(panel.posted.at(-1).pending).toBeNull();
  });
});
