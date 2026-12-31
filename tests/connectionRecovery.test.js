// Phase 16: connection recovery. Regression tests for "Redactron couldn't reach this tab" (popup) and an endless
// "Reconnecting to Redactron…" (side panel): every way of not reaching a tab or the worker has its own code, page
// scripts that stopped listening are replaced once, a stop-then-start cannot cut the new session, a guide that ends
// always tells the panel why, and the side panel's reconnection is bounded. Nothing runs without a panel approval.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { classifyAccessError, unsupportedPage, pageState } from "../src/pageAccess.js";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Header from "../popup-src/components/Header.jsx";
import StatusBanner from "../popup-src/components/StatusBanner.jsx";
import { callWorker, startRequest } from "../popup-src/lib/worker.js";
import { MESSAGES } from "../src/userMessages.js";

const root = new URL("../", import.meta.url);
const source = path => readFile(new URL(path, root), "utf8");
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
async function waitFor(predicate, label) { for (let i = 0; i < 400; i++) { const value = predicate(); if (value) return value; await new Promise(r => setTimeout(r, 5)); } throw new Error(`timed out waiting for ${label}`); }

describe("why a tab could not be reached", () => {
  it("classifies Chrome's errors into codes, with the error page checked before the permission wording", () => {
    const cases = [
      ["Cannot access contents of the page. Extension manifest must request permission to access the respective host.", "NO_PAGE_ACCESS"],
      ['Cannot access contents of url "https://example.test/". Extension manifest must request permission to access this host.', "NO_PAGE_ACCESS"],
      ["Frame with ID 0 is showing error page", "PAGE_ERROR"],
      ['Cannot access contents of url "chrome-error://chromewebdata/".', "PAGE_ERROR"],
      ["Cannot access a chrome:// URL", "UNSUPPORTED_PAGE"],
      ["The extensions gallery cannot be scripted.", "UNSUPPORTED_PAGE"],
      ["No tab with id: 7.", "TAB_CLOSED"],
      ["Could not establish connection. Receiving end does not exist.", "PAGE_NOT_RESPONDING"],
      ["The message port closed before a response was received.", "PAGE_NOT_RESPONDING"],
      ["something new", "PAGE_UNAVAILABLE"],
    ];
    for (const [text, code] of cases) expect(classifyAccessError(new Error(text)), text).toBe(code);
    expect(classifyAccessError(undefined)).toBe("PAGE_UNAVAILABLE");
  });

  it("every connection code has a message that says nothing was done and what to do next", () => {
    for (const code of ["PAGE_UNAVAILABLE", "NO_PAGE_ACCESS", "PAGE_ERROR", "TAB_CLOSED", "PAGE_NOT_RESPONDING", "WORKER_UNAVAILABLE", "SCAN_FAILED"]) {
      expect(MESSAGES[code], code).toMatch(/Nothing was done on the page\.$/);
      expect(MESSAGES[code], code).toMatch(/(try again|retry|Reload)/i);
    }
    // "Reload the page" is advice only where reloading can help.
    for (const code of ["NO_PAGE_ACCESS", "WORKER_UNAVAILABLE", "TAB_CLOSED"]) expect(MESSAGES[code]).not.toMatch(/Reload the page/);
  });

  it("knows which pages can never be guided", () => {
    expect(unsupportedPage("chrome://extensions/")).toBe(true);
    expect(unsupportedPage("https://chromewebstore.google.com/detail/x")).toBe(true);
    expect(unsupportedPage("file:///C:/x.html")).toBe(true);
    expect(unsupportedPage("https://example.test/")).toBe(false);
    expect(unsupportedPage("")).toBe(false); // unknown is not "unsupported"
  });
});

describe("popup requests to the worker", () => {
  // The retry pause passes at once; the per-attempt deadline never fires unless a test asks for it.
  const wait = ms => ms === 300 ? Promise.resolve() : new Promise(() => {});
  it("retries a read-only request once, then reports Redactron (not the page) as unreachable", async () => {
    let calls = 0;
    await expect(callWorker(async () => { if (++calls === 1) throw new Error("Could not establish connection"); return { ok: true }; }, { type: "SCAN_PAGE" }, { wait })).resolves.toEqual({ ok: true });
    expect(calls).toBe(2);
    calls = 0;
    await expect(callWorker(async () => { calls++; throw new Error("x"); }, { type: "SCAN_PAGE" }, { wait })).resolves.toEqual({ ok: false, code: "WORKER_UNAVAILABLE" });
    expect(calls).toBe(2);
  });
  it("never repeats a request marked as not retryable", async () => {
    let calls = 0;
    await expect(callWorker(async () => { calls++; throw new Error("x"); }, { type: "SCRUB_EXPOSURE" }, { retry: false, wait })).resolves.toEqual({ ok: false, code: "WORKER_UNAVAILABLE" });
    expect(calls).toBe(1);
  });
  it("the popup sends START_AGENT once, with a deadline, never through the retrying helper", async () => {
    const app = await source("popup-src/App.jsx");
    expect(app).toMatch(/sendStart: async goalText => startRequest\(m => chrome\.runtime\.sendMessage\(m\), \{ type: "START_AGENT"/);
    expect(app).not.toMatch(/ask\(\{ type: "START_AGENT"/);
    let calls = 0;
    const never = () => { calls++; return new Promise(() => {}); };
    await expect(startRequest(never, { type: "START_AGENT" }, { wait: () => Promise.resolve() })).resolves.toEqual({ ok: false, code: "START_TIMEOUT" });
    expect(calls).toBe(1);
  });
  it("a worker that never answers counts as unreachable after the deadline (Chrome does not reject in that case)", async () => {
    let calls = 0;
    await expect(callWorker(() => { calls++; return new Promise(() => {}); }, { type: "GET_AGENT_STATE" }, { wait: () => Promise.resolve() })).resolves.toEqual({ ok: false, code: "WORKER_UNAVAILABLE" });
    expect(calls).toBe(2);
  });
});

// ---------------- service worker ----------------
const ELEMENTS = [{ rid: "r0", tag: "input", type: "text", role: "textbox", accessibleName: "Message", label: "Message", semanticDescriptor: "textbox: Message", disabled: false, readOnly: false, tabIndex: 0, inMain: true, position: { w: 200, h: 30 } }];
const POPUP = { id: "ext", url: "chrome-extension://ext/popup/popup.html" };
function makeChrome({ tabGet, executeScript, onTab } = {}) {
  const tabMessages = [], frames = [], scripts = [], localStore = {}, session = {};
  let messageListener, connectListener, updatedListener, removedListener;
  const tab = { id: 7, url: "https://example.test/compose", windowId: 1 };
  const defaultTab = async (message) => {
    if (message.type === "GET_SNAPSHOT") return { snapshot: { url: tab.url, title: "Compose", headings: [], elements: tabMessages.some(m => m.type === "EXECUTE_PROPOSAL") ? [] : ELEMENTS }, hitCount: 0, hitsByType: {} };
    if (message.type === "PROPOSE_ACTION") return { ok: true, proposal: { proposalId: message.proposalId, binding: "0123456789abcdef0123456789abcdef", groundedRid: message.action.rid, action: message.action.action, label: "Message", value: message.action.value, display: { risk: "LOW" }, requiresAcknowledgement: false } };
    if (message.type === "EXECUTE_PROPOSAL") { const proposed = tabMessages.find(m => m.type === "PROPOSE_ACTION" && m.proposalId === message.proposalId); return { ok: true, executed: true, action: { action: proposed.action.action, rid: proposed.action.rid, ...(proposed.action.action === "fill" ? { value: proposed.action.value } : {}) }, label: "Message", ...(proposed.action.action === "fill" ? { value: proposed.action.value } : {}) }; }
    return { ok: true };
  };
  const chrome = {
    runtime: { id: "ext", getURL: path => `chrome-extension://ext/${path.replace(/^\//, "")}`, onMessage: { addListener: fn => { messageListener = fn; } }, onConnect: { addListener: fn => { connectListener = fn; } }, sendMessage: async () => {} },
    storage: {
      local: { get: async key => key === null ? { ...localStore } : { [key]: localStore[key] }, set: async v => Object.assign(localStore, v), remove: async () => {} },
      session: { get: async key => ({ [key]: session[key] }), set: async v => Object.assign(session, JSON.parse(JSON.stringify(v))), remove: async key => { delete session[key]; } },
    },
    tabs: {
      get: async id => (tabGet ? tabGet(id) : { ...tab }), query: async () => [{ ...tab }],
      onUpdated: { addListener: fn => { updatedListener = fn; } }, onRemoved: { addListener: fn => { removedListener = fn; } },
      sendMessage: async (_id, message, options) => { tabMessages.push(JSON.parse(JSON.stringify(message))); frames.push(options); return onTab ? onTab(message, defaultTab, tabMessages) : defaultTab(message); },
    },
    scripting: { executeScript: async details => { scripts.push(details); return executeScript ? executeScript(details) : [{ result: false }]; }, insertCSS: async () => {} },
  };
  const port = (name, sender) => {
    const posted = []; let onMessage, onDisconnect;
    const p = { name, sender, postMessage: m => posted.push(JSON.parse(JSON.stringify(m))), onMessage: { addListener: fn => { onMessage = fn; } }, onDisconnect: { addListener: fn => { onDisconnect = fn; } }, disconnect: vi.fn(() => onDisconnect?.()) };
    connectListener(p);
    return { port: p, posted, send: m => onMessage?.(m), drop: () => onDisconnect?.() };
  };
  return {
    chrome, tab, tabMessages, frames, scripts,
    connectPanel: () => port("redactron-sidepanel", { id: "ext", url: "chrome-extension://ext/sidepanel/sidepanel.html" }),
    connectSession: () => port("redactron-session", { id: "ext", url: "https://example.test/compose", tab: { id: 7 }, frameId: 0 }),
    message: (msg, sender) => new Promise(resolve => { messageListener(msg, sender, resolve); }),
    updated: (tabId, changeInfo) => updatedListener?.(tabId, changeInfo, {}), removed: tabId => removedListener?.(tabId, {}),
  };
}
const latestPending = panel => [...panel.posted].reverse().find(state => state.pending)?.pending;

describe("service worker: reaching the tab", () => {
  afterEach(async () => { await new Promise(resolve => setTimeout(resolve, 0)); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetModules(); });
  async function boot(options) { const env = makeChrome(options); vi.stubGlobal("chrome", env.chrome); vi.resetModules(); await import("../src/background.js"); return env; }

  it("reports a missing activeTab grant, an error page and a closed tab as themselves", async () => {
    let env = await boot({ executeScript: () => { throw new Error("Cannot access contents of the page. Extension manifest must request permission to access the respective host."); } });
    await expect(env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP)).resolves.toEqual({ ok: false, code: "NO_PAGE_ACCESS" });
    await expect(env.message({ type: "SCAN_PAGE", tabId: 7 }, POPUP)).resolves.toEqual({ ok: false, code: "NO_PAGE_ACCESS" });
    env = await boot({ executeScript: () => { throw new Error("Frame with ID 0 is showing error page"); } });
    await expect(env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP)).resolves.toEqual({ ok: false, code: "PAGE_ERROR" });
    env = await boot({ tabGet: () => { throw new Error("No tab with id: 7."); } });
    await expect(env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP)).resolves.toEqual({ ok: false, code: "TAB_CLOSED" });
    await expect(env.message({ type: "SCAN_PAGE", tabId: 7 }, POPUP)).resolves.toEqual({ ok: false, code: "TAB_CLOSED" });
    expect(env.tabMessages.some(m => m.type === "BEGIN_SESSION")).toBe(false);
  });

  it("replaces page scripts that are marked loaded but no longer listen, once, and then starts", async () => {
    let begins = 0;
    const env = await boot({
      executeScript: details => [{ result: details.func ? !details.args?.[0] : undefined }], // probe: "loaded", unless forced
      onTab: (message, fallback) => { if (message.type === "BEGIN_SESSION" && ++begins === 1) throw new Error("Could not establish connection. Receiving end does not exist."); return fallback(message); },
    });
    const response = await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    expect(response).toMatchObject({ ok: true });
    const forced = env.scripts.filter(s => s.func && s.args?.[0] === true);
    expect(forced).toHaveLength(1);
    expect(env.scripts.some(s => Array.isArray(s.files) && s.files.includes("src/content.js"))).toBe(true);
  });

  it("gives up after one re-injection and reports that the page did not answer", async () => {
    const env = await boot({ onTab: (message, fallback) => { if (message.type === "BEGIN_SESSION") throw new Error("Could not establish connection. Receiving end does not exist."); return fallback(message); } });
    await expect(env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP)).resolves.toEqual({ ok: false, code: "PAGE_NOT_RESPONDING" });
    expect(env.scripts.filter(s => s.func && s.args?.[0] === true)).toHaveLength(1);
    await expect(env.message({ type: "GET_AGENT_STATE" }, POPUP)).resolves.toEqual({ running: false });
  });

  it("addresses only the top frame of the guided tab", async () => {
    const env = await boot();
    const panel = env.connectPanel();
    await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    await waitFor(() => latestPending(panel), "pending approval");
    expect(env.frames.length).toBeGreaterThan(2);
    expect(env.frames.every(options => options?.frameId === 0)).toBe(true);
  });

  it("asks the page to join the session once at start (the first step does not repeat it)", async () => {
    const env = await boot();
    const panel = env.connectPanel();
    await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    await waitFor(() => latestPending(panel), "pending approval");
    expect(env.tabMessages.filter(m => m.type === "BEGIN_SESSION")).toHaveLength(1);
  });

  it("a stop-then-start cannot cut the new session's liveness port", async () => {
    const endA = deferred();
    const env = await boot({ onTab: (message, fallback) => message.type === "END_SESSION" && message.reason === "STOPPED" ? endA.promise.then(() => ({ ok: true })) : fallback(message) });
    const panel = env.connectPanel();
    const a = await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    const portA = env.connectSession(); portA.send({ type: "HELLO", sessionId: a.sessionId });
    await waitFor(() => latestPending(panel), "first pending");
    const b = await env.message({ type: "START_AGENT", goal: "type again", tabId: 7 }, POPUP); // stops A, starts B
    expect(b.ok).toBe(true);
    const portB = env.connectSession(); portB.send({ type: "HELLO", sessionId: b.sessionId });
    endA.resolve(); await new Promise(r => setTimeout(r, 10)); // A's END_SESSION reply arrives after B's port is bound
    expect(portB.port.disconnect).not.toHaveBeenCalled();
    expect(portA.port.disconnect).toHaveBeenCalled();
  });

  it("a guide that ends without its own panel message still tells the panel why", async () => {
    const env = await boot({ onTab: (message, fallback) => message.type === "GET_SNAPSHOT" ? { ok: false, code: "SCAN_FAILED" } : fallback(message) });
    const panel = env.connectPanel();
    await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    const ended = await waitFor(() => [...panel.posted].reverse().find(s => !s.running && s.last), "ended state");
    expect(ended.last).toMatchObject({ kind: "error", code: "SCAN_FAILED" });
    expect(ended.goal).toBe(""); // no goal is shown once nothing is running
  });

  it("a specific block message is not replaced by the generic one when the guide ends (review finding)", async () => {
    const env = await boot({ onTab: (message, fallback) => message.type === "PROPOSE_ACTION"
      ? fallback(message).then(r => ({ ...r, proposal: { ...r.proposal, display: { risk: "LOW", target: "", formSubmission: true } } }))
      : fallback(message) });
    const panel = env.connectPanel();
    await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    await waitFor(() => env.tabMessages.some(m => m.type === "END_SESSION"), "session end");
    await new Promise(r => setTimeout(r, 20));
    const last = [...panel.posted].reverse().find(s => s.last)?.last;
    expect(last).toMatchObject({ kind: "blocked", code: "ACTION_BLOCKED" });
    // Phase 27: a form submission is one of Redactron's own limits, so the control may also be marked on the page.
    expect(last.reason).toMatch(/^Submitting forms is not allowed\. Nothing was done on the page\. \(fill · Message\)( The control is marked on the page with a dashed ring, so you can use it yourself if you choose\.)?$/);
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
  });

  it("an error logged after an earlier step's outcome is still reported when the guide ends", async () => {
    let snapshots = 0;
    const env = await boot({ onTab: (message, fallback) => message.type === "GET_SNAPSHOT" && ++snapshots > 1 ? { ok: false, code: "SCAN_FAILED" } : fallback(message) });
    const panel = env.connectPanel();
    const { sessionId } = await env.message({ type: "START_AGENT", goal: "type hello, then open settings", tabId: 7 }, POPUP);
    const pending = await waitFor(() => latestPending(panel), "pending approval");
    panel.send({ type: "DECIDE", sessionId, proposalId: pending.proposalId, approve: true, acknowledged: true });
    const ended = await waitFor(() => [...panel.posted].reverse().find(s => !s.running && s.last), "ended state");
    expect(ended.last).toMatchObject({ kind: "error", code: "SCAN_FAILED" });
  });

  it("an origin change before the first step is reported in the panel", async () => {
    let gets = 0;
    const env = await boot({ tabGet: () => ({ id: 7, windowId: 1, url: ++gets > 1 ? "https://other.test/" : "https://example.test/compose" }) });
    const panel = env.connectPanel();
    await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    const ended = await waitFor(() => [...panel.posted].reverse().find(s => !s.running && s.last), "ended state");
    expect(ended.last.code).toBe("ORIGIN_CHANGED");
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
  });

  it("an approval sent from a reconnected panel still works, once; a closed panel approves nothing", async () => {
    const env = await boot();
    const first = env.connectPanel();
    const { sessionId } = await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    const pending = await waitFor(() => latestPending(first), "pending approval");
    first.drop(); // panel closed or reloaded
    await new Promise(r => setTimeout(r, 10));
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
    const second = env.connectPanel();
    const again = await waitFor(() => latestPending(second), "pending re-sent to the new panel");
    expect(again.proposalId).toBe(pending.proposalId);
    second.send({ type: "DECIDE", sessionId, proposalId: pending.proposalId, approve: true, acknowledged: true });
    await waitFor(() => env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL"), "execution");
    second.send({ type: "DECIDE", sessionId, proposalId: pending.proposalId, approve: true, acknowledged: true });
    await new Promise(r => setTimeout(r, 20));
    expect(env.tabMessages.filter(m => m.type === "EXECUTE_PROPOSAL" && m.proposalId === pending.proposalId)).toHaveLength(1);
  });
});

// ---------------- Phase 17: the guided tab leaves its website or closes ----------------
describe("service worker: the guided tab changes under a pending approval", () => {
  afterEach(async () => { await new Promise(resolve => setTimeout(resolve, 0)); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetModules(); });
  async function pendingGuide() {
    const env = makeChrome(); vi.stubGlobal("chrome", env.chrome); vi.resetModules(); await import("../src/background.js");
    const panel = env.connectPanel();
    const { sessionId } = await env.message({ type: "START_AGENT", goal: "type hello", tabId: 7 }, POPUP);
    const pending = await waitFor(() => latestPending(panel), "pending approval");
    return { env, panel, sessionId, pending };
  }
  const ended = panel => [...panel.posted].reverse().find(s => !s.running && s.last);

  it("ends the guide when the tab goes to another website (Chrome withdraws access, so the URL is unreadable), and nothing can be approved", async () => {
    const { env, panel, sessionId, pending } = await pendingGuide();
    delete env.tab.url; // what tabs.get returns once the activeTab grant is gone
    env.updated(7, { status: "loading" });
    const state = await waitFor(() => ended(panel), "ended state");
    expect(state.last).toMatchObject({ kind: "error", code: "ORIGIN_CHANGED" });
    expect(state.pending).toBeNull();
    panel.send({ type: "DECIDE", sessionId, proposalId: pending.proposalId, approve: true, acknowledged: true });
    await new Promise(r => setTimeout(r, 20));
    expect(env.tabMessages.some(m => m.type === "EXECUTE_PROPOSAL")).toBe(false);
    expect(env.tabMessages.some(m => m.type === "END_SESSION" && m.sessionId === sessionId)).toBe(true);
  });

  it("ends the guide when the tab shows another website's URL", async () => {
    const { env, panel } = await pendingGuide();
    env.tab.url = "https://other.test/";
    env.updated(7, { url: "https://other.test/" });
    expect((await waitFor(() => ended(panel), "ended state")).last.code).toBe("ORIGIN_CHANGED");
  });

  it("ends the guide when the tab is closed", async () => {
    const { env, panel } = await pendingGuide();
    env.removed(7);
    const state = await waitFor(() => ended(panel), "ended state");
    expect(state.last).toMatchObject({ kind: "error", code: "TAB_CLOSED" });
    await expect(env.message({ type: "GET_AGENT_STATE" }, POPUP)).resolves.toEqual({ running: false });
  });

  it("keeps the guide on a same-site navigation, and ignores other tabs", async () => {
    const { env, panel } = await pendingGuide();
    env.tab.url = "https://example.test/next";
    env.updated(7, { status: "loading" });
    env.updated(8, { status: "loading" }); env.removed(8);
    await new Promise(r => setTimeout(r, 20));
    expect(ended(panel)).toBeUndefined();
    expect(latestPending(panel)).toBeTruthy();
    await expect(env.message({ type: "GET_AGENT_STATE" }, POPUP)).resolves.toMatchObject({ running: true });
  });
});

// ---------------- Phase 17: popup page state ----------------
describe("popup: page access is shown as it is", () => {
  it("a tab whose URL Chrome does not share counts as no access, never as ready", () => {
    expect(pageState({ id: 1 })).toBe("no-access");
    expect(pageState({ id: 1, url: "" })).toBe("no-access");
    expect(pageState({ id: 1, url: "chrome://settings/" })).toBe("unsupported");
    expect(pageState({ id: 1, url: "https://example.test/" })).toBe("supported");
  });
  const chip = props => renderToStaticMarkup(React.createElement(Header, { settingsOpen: false, onToggleSettings() {}, running: false, awaitingDecision: false, detectionStatus: "fallback_rules_only", connection: "ready", ...props })).match(/role="status">([^<]*)</)[1];
  it("the chip says Ready only for a page Redactron can use", () => {
    expect(chip({ page: "supported" })).toBe("Ready");
    expect(chip({ page: "no-access" })).toBe("No page access");
    expect(chip({ page: "unsupported" })).toBe("Not available here");
    expect(chip({ page: "no-access", connection: "unavailable" })).toBe("Not connected");
    expect(chip({ page: "no-access", running: true })).toBe("Guiding");
  });
  it("without page access the popup explains it up front", () => {
    const html = renderToStaticMarkup(React.createElement(StatusBanner, { connection: "ready", page: "no-access", running: false, onRetry() {} }));
    expect(html).toMatch(/can&#x27;t see this tab right now/);
    expect(html).toMatch(/goes to another site/);
    expect(renderToStaticMarkup(React.createElement(StatusBanner, { connection: "ready", page: "supported", running: false, onRetry() {} }))).toBe("");
  });
  it("re-reads the tab when it changes, and after a refusal for lack of access; and disables the page buttons meanwhile", async () => {
    const app = await source("popup-src/App.jsx");
    expect(app).toMatch(/chrome\.tabs\.onUpdated\?\.addListener\(onUpdated\)/);
    expect(app).toMatch(/if \(code === "NO_PAGE_ACCESS"\) setPage\("no-access"\)/);
    expect(app).toMatch(/disabled=\{connection === "unavailable" \|\| page === "unsupported" \|\| page === "no-access"\}/);
  });
});

// ---------------- side panel reconnection ----------------
function fakeDocument() {
  const byId = new Map();
  const doc = { activeElement: null, visibilityState: "visible", docListeners: {}, addEventListener(type, fn) { (this.docListeners[type] ||= []).push(fn); } };
  const node = tag => {
    const n = {
      tagName: tag.toUpperCase(), children: [], attrs: {}, listeners: {}, className: "", hidden: false, disabled: false, type: "", parent: null, _text: "",
      get id() { return this._id || ""; }, set id(value) { this._id = value; byId.set(value, this); },
      get textContent() { return this._text + this.children.map(c => c.textContent).join(" "); },
      set textContent(value) { this._text = String(value); this.children = []; },
      appendChild(child) { child.parent = this; this.children.push(child); if (child._id) byId.set(child._id, child); return child; },
      append(...nodes) { nodes.forEach(c => this.appendChild(c)); },
      replaceChildren() { this.children = []; },
      setAttribute(name, value) { this.attrs[name] = String(value); }, getAttribute(name) { return this.attrs[name] ?? null; },
      addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
      dispatch(type) { (this.listeners[type] || []).forEach(fn => fn({ isTrusted: true, type })); },
      focus() { doc.activeElement = this; },
      contains(other) { for (let x = other; x; x = x.parent) if (x === this) return true; return false; },
      querySelector() { return null; }, querySelectorAll() { const out = []; const walk = x => x.children.forEach(c => { if (c.tagName === "BUTTON" || c.tagName === "INPUT") out.push(c); walk(c); }); walk(this); return out; },
    };
    return n;
  };
  for (const id of ["status", "goal", "protection", "pending", "last", "stop", "problem", "problem-text", "retry"]) { const n = node(["stop", "retry"].includes(id) ? "button" : "p"); n.id = id; if (["pending", "protection", "problem"].includes(id)) n.hidden = true; if (id === "stop") n.disabled = true; }
  Object.assign(doc, { getElementById: id => byId.get(id) || null, createElement: node });
  return doc;
}
async function loadPanel({ answer = () => true } = {}) {
  const document = fakeDocument();
  const runtime = { id: "unit-extension", connects: 0 };
  const ports = [];
  runtime.connect = () => {
    runtime.connects++;
    let onMessage, onDisconnect;
    const port = { posted: [], postMessage(m) { this.posted.push(m); if (m.type === "GET_STATE" && answer(runtime.connects)) queueMicrotask(() => onMessage?.({ type: "STATE", running: false, goal: "", pending: null, last: null })); },
      onMessage: { addListener: fn => { onMessage = fn; } }, onDisconnect: { addListener: fn => { onDisconnect = fn; } }, disconnect() {}, drop: () => onDisconnect?.(), push: s => onMessage?.({ type: "STATE", ...s }) };
    ports.push(port); return port;
  };
  runtime.onMessage = { addListener: fn => { runtime.messageListener = fn; } };
  const window = { listeners: {}, addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); } };
  runInNewContext(await source("sidepanel/sidepanel.js"), { document, window, chrome: { runtime }, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, Date, Number, Object, String, Math });
  return { document, window, runtime, ports, $: id => document.getElementById(id) };
}

describe("side panel reconnection", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("says Connected only after the worker sent its state", async () => {
    const p = await loadPanel();
    await vi.advanceTimersByTimeAsync(0);
    expect(p.$("status").textContent).toBe("Connected · no guide running");
    expect(p.$("problem").hidden).toBe(true);
  });

  it("stops retrying after six attempts and says what to do, instead of reconnecting forever", async () => {
    const p = await loadPanel({ answer: () => false }); // the worker never answers
    await vi.advanceTimersByTimeAsync(3000);
    expect(p.$("status").textContent).toMatch(/Connecting to Redactron… \(attempt 1 of 6\)/);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(p.runtime.connects).toBe(7); // the first connection plus six retries
    expect(p.$("status").textContent).toBe("Not connected");
    expect(p.$("problem").hidden).toBe(false);
    expect(p.$("problem-text").textContent).toMatch(/chrome:\/\/extensions/);
    expect(p.$("retry").hidden).toBe(false);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(p.runtime.connects).toBe(7); // and then stays quiet
    p.$("retry").dispatch("click");
    expect(p.runtime.connects).toBe(8);
  });

  it("recovers when the worker answers again, and resets the attempt count", async () => {
    const p = await loadPanel({ answer: n => n === 1 || n >= 3 });
    await vi.advanceTimersByTimeAsync(0);
    p.ports[0].drop(); // worker restarted
    await vi.advanceTimersByTimeAsync(10_000);
    expect(p.$("status").textContent).toBe("Connected · no guide running");
    expect(p.$("problem").hidden).toBe(true);
  });

  it("hides a pending request while disconnected, so nothing looks approvable", async () => {
    const p = await loadPanel({ answer: n => n === 1 });
    await vi.advanceTimersByTimeAsync(0);
    p.ports[0].push({ running: true, stepNumber: 1, goal: "g", pending: { kind: "confirm", sessionId: "s", proposalId: "p", expiresAt: Date.now() + 60_000, summary: { action: "click", label: "Go", risk: "LOW" } }, last: null });
    expect(p.$("pending").hidden).toBe(false);
    p.ports[0].drop();
    await vi.advanceTimersByTimeAsync(0);
    expect(p.$("stop").disabled).toBe(true);
    expect(p.$("pending").querySelectorAll().every(control => control.disabled)).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(p.$("pending").hidden).toBe(true);
    expect(p.$("pending").children).toHaveLength(0);
  });

  it("Not connected is not permanent: the panel tries again when shown, focused or messaged by the worker", async () => {
    let up = false;
    const p = await loadPanel({ answer: () => up });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(p.$("status").textContent).toBe("Not connected");
    expect(p.runtime.connects).toBe(7);
    p.runtime.messageListener({ type: "LOG" }, { id: "unit-extension", tab: { id: 3 } }); // a page script: ignored
    expect(p.runtime.connects).toBe(7);
    up = true; // the worker is answering again (the popup shows Ready)
    p.runtime.messageListener({ type: "LOG" }, { id: "unit-extension" });
    await vi.advanceTimersByTimeAsync(0);
    expect(p.runtime.connects).toBe(8);
    expect(p.$("status").textContent).toBe("Connected · no guide running");
    expect(p.$("problem").hidden).toBe(true);
    p.window.listeners.focus[0](); p.document.docListeners.visibilitychange[0]();
    expect(p.runtime.connects).toBe(8); // already connected: no extra port
  });

  it("a panel that gave up reconnects when it becomes visible or focused", async () => {
    let up = false;
    const p = await loadPanel({ answer: () => up });
    await vi.advanceTimersByTimeAsync(60_000);
    up = true; p.document.docListeners.visibilitychange[0]();
    await vi.advanceTimersByTimeAsync(0);
    expect(p.$("status").textContent).toBe("Connected · no guide running");
    let upQ = false;
    const q = await loadPanel({ answer: () => upQ });
    await vi.advanceTimersByTimeAsync(60_000);
    upQ = true; q.window.listeners.focus[0]();
    await vi.advanceTimersByTimeAsync(0);
    expect(q.runtime.connects).toBe(8);
    expect(q.$("status").textContent).toBe("Connected · no guide running");
  });

  it("after the extension was reloaded, says so and does not retry", async () => {
    const p = await loadPanel({ answer: () => false });
    await vi.advanceTimersByTimeAsync(0);
    delete p.runtime.id; // what Chrome does to an orphaned extension page
    p.ports[0].drop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(p.runtime.connects).toBe(1);
    expect(p.$("problem-text").textContent).toMatch(/reloaded or updated/);
    expect(p.$("retry").hidden).toBe(true);
    p.runtime.messageListener?.({ type: "LOG" }, { id: "unit-extension" }); p.window.listeners.focus[0]();
    expect(p.runtime.connects).toBe(1); // an orphaned panel cannot reconnect, so it does not try
  });
});

// ---------------- page side: one page read per step, never a stale one ----------------
async function loadContent() {
  const observers = [], listeners = {};
  let extracts = 0, now = 1_000_000, listener;
  const elements = [{ rid: "r1", tag: "button", role: "button", accessibleName: "Continue" }];
  const proposals = [];
  const window = { Redactron: {} };
  const chrome = { runtime: { id: "ext", onMessage: { addListener: fn => { listener = fn; } }, sendMessage: async () => ({}), connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }) } };
  function MutationObserver(callback) { const o = { callback, active: false, observe() { o.active = true; }, disconnect() { o.active = false; } }; observers.push(o); return o; }
  const context = { window, chrome, MutationObserver, document: { documentElement: {} }, Date: { now: () => now }, setInterval: () => 0, clearInterval() {}, setTimeout, clearTimeout, Map, Promise,
    addEventListener: (type, fn) => { (listeners[type] ||= new Set()).add(fn); }, removeEventListener: (type, fn) => { listeners[type]?.delete(fn); } };
  runInNewContext(await source("src/tokenVault.js"), context);
  Object.assign(window.Redactron, {
    extractSnapshot: async () => { extracts++; return { snapshot: { elements: elements.map(e => ({ ...e })) }, hitCount: 0, hitsByType: {} }; },
    proposeAction: async (_action, snapshotElements) => { proposals.push(snapshotElements); return { ok: true }; },
    cancelProposal() {}, showGuide() {}, hideGuide() {}, showEnded() {}, updateGuide() {},
  });
  runInNewContext(await source("src/content.js"), context);
  const call = message => new Promise(resolve => { listener(message, { id: "ext" }, resolve); });
  const propose = (sessionId = "s1") => call({ type: "PROPOSE_ACTION", sessionId, proposalId: "p", action: { action: "click", rid: "r1" } });
  const mutate = target => observers.filter(o => o.active).forEach(o => o.callback([{ type: "attributes", target }]));
  return { call, propose, mutate, observers, listeners, proposals, extracts: () => extracts, tick: ms => { now += ms; } };
}
const pageNode = { nodeType: 1, closest: () => null }, ownBar = { nodeType: 1, closest: selector => selector === "[data-redactron-ui]" ? {} : null };

describe("page side: reusing the planning snapshot", () => {
  it("reuses the planning snapshot for the proposal when nothing changed, once", async () => {
    const page = await loadContent();
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1" });
    const planning = await page.call({ type: "GET_SNAPSHOT", sessionId: "s1" });
    await page.propose();
    expect(page.extracts()).toBe(1);
    expect(page.proposals[0]).toBe(planning.snapshot.elements);
    await page.propose(); // single use
    expect(page.extracts()).toBe(2);
  });
  it("reads the page again after any page change, scroll or delay, but not for Redactron's own bar", async () => {
    const page = await loadContent();
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1" });
    await page.call({ type: "GET_SNAPSHOT", sessionId: "s1" }); page.mutate(pageNode); await page.propose();
    expect(page.extracts()).toBe(2);
    await page.call({ type: "GET_SNAPSHOT", sessionId: "s1" }); [...page.listeners.scroll].forEach(fn => fn()); await page.propose();
    expect(page.extracts()).toBe(4);
    await page.call({ type: "GET_SNAPSHOT", sessionId: "s1" }); page.tick(2500); await page.propose();
    expect(page.extracts()).toBe(6);
    await page.call({ type: "GET_SNAPSHOT", sessionId: "s1" }); page.mutate(ownBar); await page.propose();
    expect(page.extracts()).toBe(7);
  });
  it("never reuses across sessions or without a session, and stops watching when the session ends", async () => {
    const page = await loadContent();
    await page.call({ type: "SCAN_PAGE" });
    await page.call({ type: "BEGIN_SESSION", sessionId: "s1" }); await page.propose();
    expect(page.extracts()).toBe(2);
    await page.call({ type: "GET_SNAPSHOT", sessionId: "s1" });
    await page.call({ type: "BEGIN_SESSION", sessionId: "s2" }); await page.propose("s2");
    expect(page.extracts()).toBe(4);
    expect(page.observers.some(o => o.active)).toBe(true);
    await page.call({ type: "END_SESSION", sessionId: "s2", reason: "STOPPED" });
    expect(page.observers.some(o => o.active)).toBe(false);
    expect(page.listeners.scroll?.size || 0).toBe(0);
  });
});
