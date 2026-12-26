import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { createGuideStarter } from "../popup-src/lib/startGuide.js";
import { createCapability, capabilityStatus, authorizeCapability, cancelCapability, recordUserActivity, remainingCapabilityMs, SESSION_MAX_MS, IDLE_TIMEOUT_MS } from "../src/capabilityBroker.js";
import { DECISION_TTL_MS } from "../src/confirmationBroker.js";

const root = new URL("../", import.meta.url);
const source = path => readFile(new URL(path, root), "utf8");
const PID = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const MIN = 60 * 1000;
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
async function waitFor(predicate, label) { for (let i = 0; i < 300; i++) { const value = predicate(); if (value) return value; await new Promise(r => setTimeout(r, 5)); } throw new Error(`timed out waiting for ${label}`); }

// ---------------- popup start sequence ----------------
describe("popup start sequence", () => {
  it("waits for the worker to accept the start before opening the side panel", async () => {
    const order = [], accept = deferred();
    const start = createGuideStarter({ sendStart: goal => { order.push(`send:${goal}`); return accept.promise; }, openPanel: async () => { order.push("open"); return true; } });
    const pending = start("  click Continue ");
    await new Promise(r => setTimeout(r, 5));
    expect(order).toEqual(["send:click Continue"]); // panel NOT opened before acceptance
    accept.resolve({ ok: true, sessionId: "s1" });
    await expect(pending).resolves.toEqual({ started: true, sessionId: "s1", panelOpened: true });
    expect(order).toEqual(["send:click Continue", "open"]);
  });

  it("never opens the panel or reports success when the start is rejected or throws", async () => {
    const openPanel = vi.fn(async () => true);
    await expect(createGuideStarter({ sendStart: async () => ({ ok: false, code: "PAGE_UNAVAILABLE" }), openPanel })("go")).resolves.toEqual({ started: false, code: "PAGE_UNAVAILABLE" });
    await expect(createGuideStarter({ sendStart: async () => undefined, openPanel })("go")).resolves.toEqual({ started: false, code: "START_FAILED" });
    await expect(createGuideStarter({ sendStart: async () => { throw new Error("Receiving end does not exist"); }, openPanel })("go")).resolves.toEqual({ started: false, code: "WORKER_UNAVAILABLE" });
    expect(openPanel).not.toHaveBeenCalled();
  });

  it("reports a started session with panelOpened:false when the side panel cannot open", async () => {
    await expect(createGuideStarter({ sendStart: async () => ({ ok: true, sessionId: "s1" }), openPanel: async () => false })("go")).resolves.toMatchObject({ started: true, panelOpened: false });
    await expect(createGuideStarter({ sendStart: async () => ({ ok: true, sessionId: "s1" }), openPanel: async () => { throw new Error("may only be called in response to a user gesture"); } })("go")).resolves.toMatchObject({ started: true, panelOpened: false });
  });

  it("rejects duplicate starts while one is in flight and allows a new one afterwards", async () => {
    const accept = deferred(), sendStart = vi.fn(() => accept.promise);
    const start = createGuideStarter({ sendStart, openPanel: async () => true });
    const first = start("go");
    await expect(start("go")).resolves.toEqual({ started: false, code: "START_IN_PROGRESS" });
    expect(sendStart).toHaveBeenCalledTimes(1);
    accept.resolve({ ok: true, sessionId: "s1" });await first;
    sendStart.mockResolvedValueOnce({ ok: true, sessionId: "s2" });
    await expect(start("go")).resolves.toMatchObject({ started: true, sessionId: "s2" });
    await expect(start("   ")).resolves.toEqual({ started: false, code: "INVALID_GOAL" });
  });
});

// ---------------- capability lifecycle ----------------
describe("capability lifecycle", () => {
  const scope = { sessionId: "s1", origin: "https://example.test" };
  it("has a 30-minute hard cap and a 15-minute idle limit; decisions wait at most 10 minutes", () => {
    expect([SESSION_MAX_MS, IDLE_TIMEOUT_MS, DECISION_TTL_MS]).toEqual([30 * MIN, 15 * MIN, 10 * MIN]);
    const cap = createCapability({ sessionId: "s1", allowedOrigin: scope.origin, now: 0, ttlMs: 99 * MIN, idleMs: 99 * MIN });
    expect([cap.expiresAt, cap.idleExpiresAt]).toEqual([30 * MIN, 15 * MIN]); // caller cannot exceed the caps
  });

  it("goes idle without user activity and an approval cannot revive it", () => {
    const cap = createCapability({ sessionId: "s1", allowedOrigin: scope.origin, now: 0 });
    expect(capabilityStatus(cap, { ...scope, now: 15 * MIN })).toBe("idle_expired");
    expect(recordUserActivity(cap, { ...scope, now: 15 * MIN })).toBe(false);
    expect(cap.idleExpiresAt).toBe(15 * MIN);
    expect(authorizeCapability(cap, { ...scope, action: "click", now: 15 * MIN })).toBe(false);
  });

  it("refreshes idle time only on activity while active, never past the hard cap", () => {
    const cap = createCapability({ sessionId: "s1", allowedOrigin: scope.origin, now: 0 });
    expect(recordUserActivity(cap, { ...scope, now: 14 * MIN })).toBe(true);
    expect(cap.idleExpiresAt).toBe(29 * MIN);
    expect(recordUserActivity(cap, { ...scope, now: 28 * MIN })).toBe(true);
    expect(cap.idleExpiresAt).toBe(30 * MIN);
    expect(capabilityStatus(cap, { ...scope, now: 30 * MIN })).toBe("expired");
    expect(recordUserActivity(cap, { ...scope, now: 30 * MIN })).toBe(false);
    expect(remainingCapabilityMs(cap, 30 * MIN)).toBe(0);
  });

  it("revocation is permanent and reported distinctly", () => {
    const cap = createCapability({ sessionId: "s1", allowedOrigin: scope.origin, now: 0 });
    cancelCapability(cap);
    expect(capabilityStatus(cap, { ...scope, now: 1 })).toBe("revoked");
    expect(recordUserActivity(cap, { ...scope, now: 1 })).toBe(false);
    expect(remainingCapabilityMs(cap, 1)).toBe(0);
    expect(capabilityStatus(createCapability({ sessionId: "s1", allowedOrigin: scope.origin, now: 0 }), { sessionId: "s1", origin: "https://evil.test", now: 1 })).toBe("mismatch");
  });
});

// ---------------- service worker ----------------
function makeChrome({ sessionStore = {}, holdPropose = null, injectDelay = null } = {}) {
  const tabMessages = [], runtimeMessages = [], session = { ...sessionStore }, localStore = {};
  let messageListener, connectListener;
  const elements = [{ rid: "r0", tag: "input", type: "text", role: "textbox", accessibleName: "Message", label: "Message", semanticDescriptor: "textbox: Message", disabled: false, readOnly: false, tabIndex: 0, inMain: true, position: { w: 200, h: 30 } }];
  const tab = { id: 7, url: "https://example.test/compose", windowId: 1 };
  const chrome = {
    runtime: { id: "ext", getURL: path => `chrome-extension://ext/${path.replace(/^\//, "")}`, onMessage: { addListener: fn => { messageListener = fn; } }, onConnect: { addListener: fn => { connectListener = fn; } }, sendMessage: async message => { runtimeMessages.push(message); } },
    storage: {
      local: { get: async key => key === null ? { ...localStore } : { [key]: localStore[key] }, set: async v => Object.assign(localStore, v), remove: async () => {} },
      session: { get: async key => ({ [key]: session[key] }), set: async v => Object.assign(session, JSON.parse(JSON.stringify(v))), remove: async key => { delete session[key]; } },
    },
    tabs: {
      get: async () => ({ ...tab }), query: async () => [{ ...tab }],
      sendMessage: async (_id, message) => {
        tabMessages.push(JSON.parse(JSON.stringify(message)));
        if (message.type === "GET_SNAPSHOT") return { snapshot: { url: tab.url, title: "Compose", headings: [], elements: tabMessages.some(m => m.type === "EXECUTE_PROPOSAL") ? [] : elements }, hitCount: 0, hitsByType: {} };
        if (message.type === "PROPOSE_ACTION") { if (holdPropose) await holdPropose.promise; return { ok: true, proposal: { proposalId: message.proposalId, binding: "0123456789abcdef0123456789abcdef", groundedRid: message.action.rid, action: message.action.action, label: "Message", value: message.action.value, display: { risk: "ELEVATED", sensitiveValue: false, target: "" }, requiresAcknowledgement: false, blockedReason: null } }; }
        if (message.type === "EXECUTE_PROPOSAL") { const proposed = tabMessages.find(m => m.type === "PROPOSE_ACTION" && m.proposalId === message.proposalId); return { ok: true, executed: true, action: { action: proposed.action.action, rid: proposed.action.rid, ...(proposed.action.action === "fill" ? { value: proposed.action.value } : {}) }, label: "Message" }; }
        return { ok: true };
      },
    },
    scripting: { executeScript: async () => { if (injectDelay) await injectDelay.promise; }, insertCSS: async () => {} },
  };
  const port = (name, sender) => {
    const posted = [];let onMessage, onDisconnect;
    const p = { name, sender, postMessage: m => posted.push(JSON.parse(JSON.stringify(m))), onMessage: { addListener: fn => { onMessage = fn; } }, onDisconnect: { addListener: fn => { onDisconnect = fn; } }, disconnect: vi.fn(() => onDisconnect?.()) };
    connectListener(p);
    return { port: p, posted, send: m => onMessage?.(m), drop: () => onDisconnect?.() };
  };
  const connectPanel = () => port("redactron-sidepanel", { id: "ext", url: "chrome-extension://ext/sidepanel/sidepanel.html" });
  const connectSession = (tabId = 7, extra = {}) => port("redactron-session", { id: "ext", url: "https://example.test/compose", tab: { id: tabId }, frameId: 0, ...extra });
  return { chrome, tab, tabMessages, runtimeMessages, session, connectPanel, connectSession, message: (msg, sender) => new Promise(resolve => { if (messageListener(msg, sender, resolve) === false) { /* answered synchronously */ } }) };
}
const POPUP = { id: "ext", url: "chrome-extension://ext/popup/popup.html" };
const latestPending = panel => [...panel.posted].reverse().find(state => state.pending)?.pending;

describe("service worker session lifecycle", () => {
  // Let a guide or request that a test left in flight finish its step while the chrome mock still exists.
  afterEach(async () => { await new Promise(resolve => setTimeout(resolve, 0)); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetModules(); });
  async function boot(options) { const env = makeChrome(options); vi.stubGlobal("chrome", env.chrome); vi.resetModules(); await import("../src/background.js"); return env; }

  it("answers START_AGENT only after the session exists, with its sessionId", async () => {
    const env = await boot();
    const response = await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    expect(response).toMatchObject({ ok: true });
    expect(response.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    const begin = env.tabMessages.find(m => m.type === "BEGIN_SESSION");
    expect(begin?.sessionId).toBe(response.sessionId);
    expect(env.session.redactronGuidingSession).toMatchObject({ sessionId: response.sessionId, tabId: 7, active: true });
  });

  it("tells a reopened popup (and only the popup) whether a guide is running, without goal text", async () => {
    const env = await boot();
    await expect(env.message({ type: "GET_AGENT_STATE" }, POPUP)).resolves.toEqual({ running: false });
    await env.message({ type: "START_AGENT", goal: "type hello secret@example.com", tabId: 7 }, POPUP);
    await expect(env.message({ type: "GET_AGENT_STATE" }, POPUP)).resolves.toEqual({ running: true });
    await expect(env.message({ type: "GET_AGENT_STATE" }, { id: "ext", url: "https://example.test/", tab: { id: 7 } })).resolves.toMatchObject({ running: false, code: "UNAUTHORIZED_CALLER" });
  });

  it("reports a failed start instead of success", async () => {
    const env = await boot();
    // Phase 16: a tab whose URL Chrome hides is a tab without an activeTab grant, and is reported as exactly that.
    env.chrome.tabs.get = async () => ({ id: 7, url: "" });
    await expect(env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP)).resolves.toEqual({ ok: false, code: "NO_PAGE_ACCESS" });
    await expect(env.message({ type: "START_AGENT", goal: "", tabId: 7 }, POPUP)).resolves.toEqual({ ok: false, code: "INVALID_GOAL" });
  });

  it("rejects a duplicate START_AGENT while the first is still starting", async () => {
    const injectDelay = deferred();
    const env = await boot({ injectDelay });
    const first = env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    await new Promise(r => setTimeout(r, 10));
    await expect(env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP)).resolves.toEqual({ ok: false, code: "START_IN_PROGRESS" });
    injectDelay.resolve();
    await expect(first).resolves.toMatchObject({ ok: true });
    expect(env.tabMessages.filter(m => m.type === "BEGIN_SESSION").map(m => m.sessionId).filter((v, i, a) => a.indexOf(v) === i)).toHaveLength(1);
  });

  it("ends an orphaned session after a worker restart and tells the panel; stale decisions do nothing", async () => {
    const env = await boot({ sessionStore: { redactronGuidingSession: { active: true, tabId: 7, sessionId: "old-session", goal: "[redacted]", stepNumber: 2, completedSteps: [] } } });
    const panel = env.connectPanel();
    const state = await waitFor(() => panel.posted.at(-1), "panel state");
    expect(state).toMatchObject({ running: false, pending: null, last: { code: "SESSION_INTERRUPTED" } });
    expect(state.last.reason).toMatch(/No action was taken/);
    expect(env.tabMessages).toContainEqual({ type: "END_SESSION", sessionId: "old-session", reason: "SESSION_INTERRUPTED" });
    expect(env.session.redactronGuidingSession).toBeUndefined();
    panel.send({ type: "DECIDE", sessionId: "old-session", proposalId: PID, approve: true, acknowledged: true });
    await new Promise(r => setTimeout(r, 20));
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
    expect(panel.posted.at(-1).last.code).toBe("NO_PENDING_CONFIRMATION");
  });

  it("does not resurrect a completed or stopped session on restart", async () => {
    const env = await boot({ sessionStore: { redactronGuidingSession: { active: false, status: "completed", tabId: 7, sessionId: "done" } } });
    const panel = env.connectPanel();
    await waitFor(() => panel.posted.length, "panel state");
    expect(env.tabMessages).toHaveLength(0);
    expect(panel.posted.at(-1).last).toBeNull();
  });

  it("restores the same pending approval when the side panel is closed and reopened", async () => {
    const env = await boot();
    const first = env.connectPanel();
    await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    const pending = await waitFor(() => latestPending(first), "pending approval");
    first.drop();
    const reopened = env.connectPanel();
    const restored = await waitFor(() => reopened.posted.at(-1)?.pending, "restored state");
    expect(restored).toMatchObject({ kind: "confirm", proposalId: pending.proposalId, sessionId: pending.sessionId });
    // Phase 4: an ELEVATED-risk summary always needs acknowledgement (the page's own flag can only add to that).
    expect(restored.requiresAcknowledgement).toBe(true);
    reopened.send({ type: "DECIDE", sessionId: pending.sessionId, proposalId: pending.proposalId, approve: true, acknowledged: true });
    await waitFor(() => env.tabMessages.find(m => m.type === "EXECUTE_PROPOSAL"), "execution after reopen");
  });

  it("an approval after the decision window expired is refused, cancelled in the page and cannot be replayed", async () => {
    let now = Date.now();vi.spyOn(Date, "now").mockImplementation(() => now);
    const env = await boot();
    const panel = env.connectPanel();
    await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    const pending = await waitFor(() => latestPending(panel), "pending approval");
    expect(pending.expiresAt - now).toBe(DECISION_TTL_MS);
    now += DECISION_TTL_MS + 1;
    panel.send({ type: "DECIDE", sessionId: pending.sessionId, proposalId: pending.proposalId, approve: true });
    await waitFor(() => env.tabMessages.some(m => m.type === "CANCEL_PROPOSAL"), "cancel after expiry");
    expect(env.runtimeMessages.some(m => m.entry?.code === "CONFIRMATION_EXPIRED")).toBe(true);
    panel.send({ type: "DECIDE", sessionId: pending.sessionId, proposalId: pending.proposalId, approve: true });
    await new Promise(r => setTimeout(r, 20));
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
    await waitFor(() => env.tabMessages.some(m => m.type === "END_SESSION"), "session end");
  });

  it("clips the decision window to the capability's remaining lifetime", async () => {
    let now = Date.now();vi.spyOn(Date, "now").mockImplementation(() => now);
    const holdPropose = deferred();
    const env = await boot({ holdPropose });
    const panel = env.connectPanel();
    await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    const started = now;
    await waitFor(() => env.tabMessages.some(m => m.type === "PROPOSE_ACTION"), "proposal");
    now = started + 12 * MIN; // idle limit 15 min -> only 3 min of authority left
    holdPropose.resolve();
    const pending = await waitFor(() => latestPending(panel), "pending approval");
    expect(pending.expiresAt).toBe(started + 15 * MIN);
  });

  it("ends the session without asking when the capability went idle before the approval request", async () => {
    let now = Date.now();vi.spyOn(Date, "now").mockImplementation(() => now);
    const holdPropose = deferred();
    const env = await boot({ holdPropose });
    const panel = env.connectPanel();
    await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    await waitFor(() => env.tabMessages.some(m => m.type === "PROPOSE_ACTION"), "proposal");
    now += IDLE_TIMEOUT_MS + 1;
    holdPropose.resolve();
    await waitFor(() => env.runtimeMessages.some(m => m.entry?.code === "SESSION_IDLE_EXPIRED"), "idle expiry");
    expect(panel.posted.some(state => state.pending)).toBe(false);
    expect(env.tabMessages.some(m => m.type === "CANCEL_PROPOSAL")).toBe(true);
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
    expect(panel.posted.at(-1).last.code).toBe("SESSION_IDLE_EXPIRED");
  });

  it("revoking (Stop) during approval settles it, cancels in the page, closes session ports and refuses later approvals", async () => {
    const env = await boot();
    const panel = env.connectPanel();
    const { sessionId } = await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    const live = env.connectSession();live.send({ type: "HELLO", sessionId });
    const pending = await waitFor(() => latestPending(panel), "pending approval");
    panel.send({ type: "STOP" });
    await waitFor(() => env.tabMessages.some(m => m.type === "CANCEL_PROPOSAL"), "cancel after stop");
    await waitFor(() => live.port.disconnect.mock.calls.length, "session port closed");
    const endIndex = env.tabMessages.findIndex(m => m.type === "END_SESSION");
    expect(endIndex).toBeGreaterThan(-1);
    panel.send({ type: "DECIDE", sessionId: pending.sessionId, proposalId: pending.proposalId, approve: true });
    await new Promise(r => setTimeout(r, 20));
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
    expect(panel.posted.at(-1)).toMatchObject({ running: false, pending: null });
  });

  it("accepts a session liveness port only from the session's own tab and session", async () => {
    const env = await boot();
    const { sessionId } = await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    const otherTab = env.connectSession(8);
    expect(otherTab.port.disconnect).toHaveBeenCalled();
    const subframe = env.connectSession(7, { frameId: 3 });
    expect(subframe.port.disconnect).toHaveBeenCalled();
    const extPage = env.connectSession(7, { url: "chrome-extension://ext/popup/popup.html" });
    expect(extPage.port.disconnect).toHaveBeenCalled();
    const wrongSession = env.connectSession(7);wrongSession.send({ type: "HELLO", sessionId: "forged" });
    expect(wrongSession.port.disconnect).toHaveBeenCalled();
    const good = env.connectSession(7);good.send({ type: "HELLO", sessionId });
    expect(good.port.disconnect).not.toHaveBeenCalled();
  });
});

// ---------------- page side ----------------
function domNode(tag) {
  const node = { tagName: tag.toUpperCase(), style: {}, className: "", textContent: "", children: [], listeners: {}, attrs: {},
    setAttribute(name, value) { this.attrs[name] = value; }, addEventListener(type, fn) { this.listeners[type] = fn; },
    appendChild(child) { child.parent = this; this.children.push(child); return child; },
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(n => n !== this); this.removed = true; },
    attachShadow() { const shadow = { children: [], appendChild(child) { child.parent = this; this.children.push(child); return child; }, querySelectorAll(selector) { const classes = selector.split(",").map(s => s.trim().replace(/^\./, "")); return flatten(this).filter(n => n !== this && classes.some(c => String(n.className).split(/\s+/).includes(c))); } }; this.__root = shadow; return shadow; } };
  return node;
}
const flatten = node => [node, ...(node.children || []).flatMap(flatten)];
async function loadPage({ connectThrows = false, targetMore = {} } = {}) {
  const created = [], ports = [], pageListeners = {};
  const target = { isConnected: true, nodeType: 1, tagName: "BUTTON", type: "button", innerText: "Continue", disabled: false, readOnly: false, tabIndex: 0, parentElement: null, getAttribute: n => n === "aria-label" ? "Continue" : null, getBoundingClientRect: () => ({ x: 10, y: 10, width: 100, height: 30, right: 110, bottom: 40, top: 10, left: 10 }), closest: () => null, scrollIntoView() {}, click() { this.clicks = (this.clicks || 0) + 1; }, ...targetMore };
  const elements = [{ rid: "r1", tag: "button", type: "button", role: "button", accessibleName: "Continue", disabled: false }];
  const window = { Redactron: {} };let listener;
  const chrome = { runtime: { id: "ext", onMessage: { addListener: fn => { listener = fn; } }, sendMessage: async () => ({}),
    connect: () => { if (connectThrows) throw new Error("Extension context invalidated."); const port = { posted: [], onDisconnect: { addListener(fn) { port.fire = fn; } }, postMessage(m) { port.posted.push(m); }, disconnect() { port.closed = true; } }; ports.push(port); return port; } } };
  const context = { window, document: { documentElement: { appendChild: n => created.push(n) }, querySelectorAll: () => [], createElement: domNode }, chrome, crypto: globalThis.crypto, location: { href: "https://example.test/", origin: "https://example.test" }, URL, Map, innerHeight: 600, innerWidth: 800, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }), addEventListener(type, fn) { (pageListeners[type] ||= []).push(fn); }, removeEventListener(type, fn) { pageListeners[type] = (pageListeners[type] || []).filter(f => f !== fn); }, MutationObserver: function () {}, setTimeout, clearTimeout, setInterval, clearInterval };
  for (const file of ["src/tokenVault.js", "src/actionGrounder.js"]) runInNewContext(await source(file), context);
  window.Redactron.resolveElement = () => target;
  window.Redactron.extractSnapshot = async () => ({ snapshot: { elements } });
  runInNewContext(await source("src/content.js"), context);
  const call = message => new Promise(resolve => { listener(message, { id: "ext" }, resolve); });
  const hudText = () => { const host = created.filter(n => !n.removed).at(-1); return host ? flatten(host.__root).map(n => n.textContent).join(" ") : ""; };
  const propose = () => call({ type: "PROPOSE_ACTION", sessionId: "s1", proposalId: PID, action: { action: "click", rid: "r1", targetName: "Continue", targetRole: "button" } });
  // Phase 27: the rings on screen, and page events as a real user (trusted) or page script (untrusted) would send them.
  const rings = () => created.filter(n => !n.removed).flatMap(host => flatten(host.__root || { children: [] })).filter(n => n.attrs?.["data-blocked"] === "true" && !n.removed);
  const fire = (type, isTrusted) => (pageListeners[type] || []).slice().forEach(fn => fn({ type, isTrusted }));
  return { created, ports, target, call, hudText, propose, window, document: context.document, rings, fire };
}

describe("page side: scrolling to look for the next control (Phase 17)", () => {
  function scrollable(page) {
    page.window.scrollY = 0; page.window.scrollX = 0; page.window.innerHeight = 800; page.document.documentElement.scrollHeight = 3000;
    page.window.scrollTo = vi.fn(({ top }) => { page.window.scrollY = top; });
    return page;
  }
  it("scrolls only for the current session, and only by about one screen", async () => {
    const page = scrollable(await loadPage());
    await expect(page.call({ type: "SCROLL_VIEW", sessionId: "s1", to: "next" })).resolves.toEqual({ ok: false, reason: "session_mismatch" });
    expect(page.window.scrollTo).not.toHaveBeenCalled();
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1" });
    await expect(page.call({ type: "SCROLL_VIEW", sessionId: "other", to: "next" })).resolves.toEqual({ ok: false, reason: "session_mismatch" });
    await expect(page.call({ type: "SCROLL_VIEW", sessionId: "s1", to: "next" })).resolves.toEqual({ ok: true, y: 680, moved: true, from: 0 });
  });
  it("stops at the bottom and returns to a reported position, clamped to the page", async () => {
    const page = scrollable(await loadPage());
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1" });
    page.window.scrollY = 2200;
    await expect(page.call({ type: "SCROLL_VIEW", sessionId: "s1", to: "next" })).resolves.toMatchObject({ y: 2200, moved: false });
    await expect(page.call({ type: "SCROLL_VIEW", sessionId: "s1", to: 340 })).resolves.toMatchObject({ y: 340, moved: true });
    await expect(page.call({ type: "SCROLL_VIEW", sessionId: "s1", to: 99999 })).resolves.toMatchObject({ y: 2200 });
    await expect(page.call({ type: "SCROLL_VIEW", sessionId: "s1", to: "here" })).resolves.toMatchObject({ y: 2200, moved: false });
  });
});

describe("page side: stale overlay and stale proposals", () => {
  it("opens one liveness port per session and pings with the session id", async () => {
    const page = await loadPage();
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1" });
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1" }); // re-sent every loop iteration
    expect(page.ports).toHaveLength(1);
    expect(page.ports[0].posted[0]).toEqual({ type: "HELLO", sessionId: "s1" });
  });

  it("destroys the parked proposal and replaces the pending message when the worker goes away", async () => {
    const page = await loadPage();
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1" });
    await page.propose();
    expect(page.hudText()).toMatch(/approve this step in the Redactron side panel/i);
    page.ports[0].fire(); // service worker terminated / restarted
    expect(page.hudText()).toMatch(/Guide stopped/);
    expect(page.hudText()).toMatch(/No action was taken/);
    expect(page.hudText()).not.toMatch(/side panel\./i);
    expect(page.hudText()).not.toMatch(/Stop guide/); // terminal notice has no controls
    await expect(page.call({ type: "EXECUTE_PROPOSAL", sessionId: "s1", proposalId: PID })).resolves.toMatchObject({ ok: false, executed: false });
    expect(page.target.clicks).toBeUndefined();
  });

  it("shows the restart notice for an interrupted session and plain-hides on a normal end", async () => {
    const page = await loadPage();
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1" });await page.propose();
    await page.call({ type: "END_SESSION", sessionId: "s1", reason: "SESSION_INTERRUPTED" });
    expect(page.hudText()).toMatch(/Redactron restarted/);
    expect(page.ports[0].closed).toBe(true);
    const page2 = await loadPage();
    await page2.call({ type: "BEGIN_SESSION", sessionId: "s1" });
    await page2.call({ type: "END_SESSION", sessionId: "s1" });
    expect(page2.hudText()).toBe("");
    page2.ports[0].fire?.(); // a late disconnect after a normal end must not show an error notice
    expect(page2.hudText()).toBe("");
  });

  it("Phase 9: shows a control-free terminal notice for named ends and ignores unknown reasons", async () => {
    for (const [reason, text] of [["COMPLETED", /Guide finished/], ["STOPPED", /Guide stopped/], ["ENDED", /ended without finishing/]]) {
      const page = await loadPage();
      await page.call({ type: "BEGIN_SESSION", sessionId: "s1" });
      await page.call({ type: "END_SESSION", sessionId: "s1", reason });
      expect(page.hudText()).toMatch(text);
      expect(page.hudText()).toMatch(/no longer acting on this page/);
      expect(page.hudText()).not.toMatch(/Stop guide|Approve/);
      await expect(page.call({ type: "EXECUTE_PROPOSAL", sessionId: "s1", proposalId: PID })).resolves.toMatchObject({ ok: false, executed: false });
    }
    const page = await loadPage();
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1" });
    await page.call({ type: "END_SESSION", sessionId: "s1", reason: "<img src=x onerror=alert(1)>" });
    expect(page.hudText()).toBe("");
  });

  it("fails closed when the liveness port cannot be opened", async () => {
    const page = await loadPage({ connectThrows: true });
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1" });
    await expect(page.propose()).resolves.toMatchObject({ ok: false, reason: "session_mismatch" });
    expect(page.hudText()).toMatch(/Guide stopped/);
  });

  // Phase 27: the worker marks a blocked step, cancels it and ends the session right away (reason ENDED). The mark
  // must outlive all of that, since the side panel says the control is marked, and go only when the user acts.
  it("a blocked step's mark survives the cancel and the end of the session, and goes at the user's own input", async () => {
    const form = { getAttribute: () => null, action: "https://example.test/send", method: "post", enctype: "", id: "" };
    const page = await loadPage({ targetMore: { type: "submit", form } });
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1" });
    await expect(page.propose()).resolves.toMatchObject({ ok: true, proposal: { blockedReason: "form_submission_blocked" } });
    await expect(page.call({ type: "MARK_BLOCKED", sessionId: "s1", proposalId: PID })).resolves.toEqual({ ok: true });
    await page.call({ type: "CANCEL_PROPOSAL", sessionId: "s1", proposalId: PID });
    await page.call({ type: "END_SESSION", sessionId: "s1", reason: "ENDED" });
    expect(page.rings()).toHaveLength(1);
    page.fire("scroll", true);
    expect(page.rings()).toHaveLength(1); // redrawn where the control now is, not left behind
    page.fire("pointerdown", false); // page script cannot remove it
    expect(page.rings()).toHaveLength(1);
    page.fire("pointerdown", true);
    expect(page.rings()).toHaveLength(0);
    await expect(page.call({ type: "EXECUTE_PROPOSAL", sessionId: "s1", proposalId: PID })).resolves.toMatchObject({ ok: false });
    expect(page.target.clicks).toBeUndefined();
  });

  it("a mark is refused for another session", async () => {
    const form = { getAttribute: () => null, action: "https://example.test/send", method: "post", enctype: "", id: "" };
    const page = await loadPage({ targetMore: { type: "submit", form } });
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1" });await page.propose();
    await expect(page.call({ type: "MARK_BLOCKED", sessionId: "other", proposalId: PID })).resolves.toEqual({ ok: false });
    expect(page.rings()).toHaveLength(0);
  });

  it("a cancelled proposal cannot be executed or replayed", async () => {
    const page = await loadPage();
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1" });await page.propose();
    await page.call({ type: "CANCEL_PROPOSAL", sessionId: "s1", proposalId: PID });
    await expect(page.call({ type: "EXECUTE_PROPOSAL", sessionId: "s1", proposalId: PID })).resolves.toMatchObject({ ok: false, reason: "unknown_proposal" });
    expect(page.target.clicks).toBeUndefined();
  });
});
