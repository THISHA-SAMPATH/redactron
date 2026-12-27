// Phase 17: a guide runs the whole sequence of steps, not one. Regression tests for "Redactron only guides one step":
// an "open" goal ended at the first page that shared one word with the goal, and a "Create…/Save…/Delete…" click
// ended the guide even when it only opened the form or the confirmation. Every step still needs its own approval.
import { afterEach, describe, expect, it, vi } from "vitest";
import { openGoalReached } from "../src/agentLoop.js";
import { createGuidingSession, recordCompletedStep, settleTerminalStep } from "../src/guidingSession.js";

const step = (label, path) => ({ label, pathname: path, normalizedLabel: label.toLowerCase() });

describe("an open goal is reached only when all of it is covered", () => {
  it("does not end on a page that matches one word of the goal", () => {
    const billing = { url: "https://acme.test/settings/billing", title: "Billing", headings: ["Billing"], elements: [{ accessibleName: "Invoices" }] };
    expect(openGoalReached("open billing invoices", billing, [step("Settings", "/"), step("Billing", "/settings")])).toBe(false);
    const invoices = { url: "https://acme.test/settings/billing/invoices", title: "Invoices", headings: ["Invoices"], elements: [] };
    expect(openGoalReached("open billing invoices", invoices, [step("Billing", "/settings"), step("Invoices", "/settings/billing")])).toBe(true);
  });
  it("counts where the user is (title, headings, path, steps taken), not links that are only offered", () => {
    const home = { url: "https://acme.test/", title: "Acme", headings: [], elements: [{ accessibleName: "Invoices", inActiveLayer: true }] };
    expect(openGoalReached("open invoices", home, [])).toBe(false);
    expect(openGoalReached("open invoices", { ...home, url: "https://acme.test/invoices" }, [])).toBe(true);
    expect(openGoalReached("show my invoices", { ...home, headings: ["Your invoice history"] }, [])).toBe(true); // invoice/invoices
  });
  it("applies to open goals only, and never to an empty topic", () => {
    const page = { url: "https://acme.test/projects", title: "Projects", headings: ["Projects"], elements: [] };
    expect(openGoalReached("create a project", page, [])).toBe(false);
    expect(openGoalReached("open", page, [])).toBe(false);
  });
});

describe("a terminal-labelled click ends the guide only when the next page says the task is done", () => {
  const created = recordCompletedStep(createGuidingSession({ tabId: 1, goal: "create a database", targetTopic: "database", terminalIntent: "create" }), "Create database", "https://acme.test/console", "r1");
  const input = { rid: "r5", tag: "input", type: "text", accessibleName: "Database name" };
  it("goes on to the form that the Create button opened", () => {
    expect(created).toMatchObject({ active: true, terminalPending: { pathname: "/console" } });
    const form = { elements: [input, { rid: "r6", tag: "button", accessibleName: "Create" }] };
    expect(settleTerminalStep(created, form, "https://acme.test/db/new")).toMatchObject({ done: false, session: { active: true, terminalPending: null } });
  });
  it("is done on the result page, even if it offers to create another", () => {
    const result = { elements: [{ rid: "r7", tag: "button", accessibleName: "Create database" }] };
    expect(settleTerminalStep(created, result, "https://acme.test/db/1")).toMatchObject({ done: true, session: { active: false, status: "completed" } });
  });
  it("goes on to a delete confirmation dialog, and is done once it closes", () => {
    const deleting = recordCompletedStep(createGuidingSession({ tabId: 1, goal: "delete the report", targetTopic: "report", terminalIntent: "delete" }), "Delete old report", "https://acme.test/reports", "r1");
    const search = { rid: "r2", tag: "input", type: "search", accessibleName: "Search reports" };
    expect(settleTerminalStep(deleting, { elements: [search, { rid: "r3", tag: "button", accessibleName: "Delete", inActiveLayer: true }] }, "https://acme.test/reports").done).toBe(false);
    // Same page, no dialog: the other rows' Delete buttons are not a reason to keep going.
    expect(settleTerminalStep(deleting, { elements: [search, { rid: "r4", tag: "button", accessibleName: "Delete new report" }] }, "https://acme.test/reports").done).toBe(true);
  });
});

// ---------------- the real service worker over a mocked multi-page site ----------------
const POPUP = { id: "ext", url: "chrome-extension://ext/popup/popup.html" };
const control = (rid, role, name, go, screen) => ({ screen, destination: role === "link" && go && !/^https?:/.test(go) ? `https://acme.test${go}` : "", rid, tag: role === "textbox" ? "input" : role === "link" ? "a" : "button", type: role === "textbox" ? "text" : "", role, accessibleName: name, label: name, text: name, semanticDescriptor: `${role}: ${name}`, disabled: false, readOnly: false, tabIndex: 0, inMain: true, inActiveLayer: false, position: { w: 120, h: 30 }, go });
const SITES = {
  billing: {
    start: "https://acme.test/",
    pages: {
      "/": { title: "Acme", headings: ["Acme"], elements: [control("r1", "link", "Settings", "/settings"), control("r2", "link", "Help", "/help")] },
      "/settings": { title: "Settings", headings: ["Settings"], elements: [control("r3", "link", "Profile", "/settings/profile"), control("r4", "link", "Billing", "/settings/billing")] },
      "/settings/billing": { title: "Billing", headings: ["Billing"], elements: [control("r5", "link", "Payment methods", "/pm"), control("r6", "link", "Invoices", "/settings/billing/invoices")] },
      "/settings/billing/invoices": { title: "Invoices", headings: ["Invoices"], elements: [control("r7", "link", "Download", "/dl")] }
    }
  },
  database: {
    start: "https://acme.test/console",
    pages: {
      "/console": { title: "Console", headings: ["Console"], elements: [control("r1", "button", "Create database", "/db/new"), control("r2", "link", "Docs", "/docs")] },
      "/db/new": { title: "New database", headings: ["Create a database"], elements: [control("r3", "textbox", "Database name"), control("r4", "button", "Cancel", "/console"), control("r5", "button", "Create", "/db/1")] },
      "/db/1": { title: "Database 1", headings: ["Database 1"], elements: [control("r6", "link", "Console", "/console"), control("r7", "button", "Create database", "/db/new")] }
    }
  },
  // The control the second step needs is two screens down, as on real documentation pages.
  deep: {
    start: "https://acme.test/",
    pages: {
      "/": { title: "Acme", headings: ["Acme"], elements: [control("r1", "link", "Docs", "/docs"), control("r2", "link", "Blog", "/blog")] },
      "/docs": { title: "Documentation", headings: ["Documentation"], elements: [control("r3", "link", "Overview", "/docs/overview", 0), control("r4", "link", "Changelog", "/docs/changes", 1), control("r5", "link", "Classes", "/docs/classes", 2), control("r6", "link", "Errors", "/docs/errors", 3)] },
      "/docs/classes": { title: "Classes", headings: ["Classes"], elements: [] }
    }
  },
  nowhere: {
    start: "https://acme.test/docs",
    pages: { "/docs": { title: "Documentation", headings: ["Documentation"], elements: [control("r3", "link", "Overview", "/docs/overview", 0), control("r4", "link", "Changelog", "/docs/changes", 1)] } }
  },
  // The site's own "Downloads" tab is shown on the Downloads page too; clicking it there changes nothing.
  tabs: {
    start: "https://acme.test/",
    pages: {
      "/": { title: "Acme", headings: ["Acme"], elements: [control("r1", "link", "Downloads", "/downloads"), control("r2", "link", "About", "/about")] },
      "/downloads": { title: "Downloads", headings: ["Download"], elements: [control("r3", "link", "Downloads", "/downloads"), control("r4", "link", "Windows", "/downloads/windows")] },
      "/downloads/windows": { title: "Windows", headings: ["Python for Windows"], elements: [] }
    }
  },
  // Phase 20: a one-step goal whose terminal click opens a confirmation first ("Delete database" → type the name →
  // "Delete"), and one whose terminal click leaves the site. Single-step "create" goals are now tasks of several steps,
  // so these keep the terminal-step checks (Phase 17) covered.
  removal: {
    start: "https://acme.test/db/1",
    pages: {
      "/db/1": { title: "Database 1", headings: ["Database 1"], elements: [control("r1", "link", "Console", "/console"), control("r2", "button", "Delete database", "/db/1/delete")] },
      "/db/1/delete": { title: "Delete database 1", headings: ["Delete database 1?"], elements: [control("r3", "textbox", "Type the database name to confirm"), control("r4", "button", "Cancel", "/db/1"), control("r5", "button", "Delete", "/console")] },
      "/console": { title: "Console", headings: ["Console"], elements: [control("r6", "button", "Create database", "/db/new")] }
    }
  },
  removalLeaves: {
    start: "https://acme.test/db/1",
    pages: { "/db/1": { title: "Database 1", headings: ["Database 1"], elements: [control("r1", "button", "Delete database", "https://auth.other.test/confirm")] } }
  },
  // A dialog on the same address (a key with a hash is that page with its dialog open). Its confirm button has the name
  // of the button that opened it.
  sameName: {
    start: "https://acme.test/bookings",
    pages: {
      "/bookings": { title: "Bookings", headings: ["Bookings"], elements: [control("r1", "button", "Delete booking", "/bookings#ask")] },
      "/bookings#ask": { title: "Bookings", headings: ["Bookings"], elements: [control("r1", "button", "Delete booking"), { ...control("r2", "button", "Keep booking", "/bookings#kept"), inActiveLayer: true }, { ...control("r3", "button", "Delete booking", "/bookings#gone"), inActiveLayer: true }] },
      "/bookings#gone": { title: "Bookings", headings: ["Bookings", "No bookings"], elements: [control("r4", "link", "Help", "/help")] }
    }
  },
  leaves: {
    start: "https://acme.test/console",
    pages: { "/console": { title: "Console", headings: ["Console"], elements: [control("r1", "button", "Create database", "https://auth.other.test/new")] } }
  }
};

function siteChrome(site, { afterExecute } = {}) {
  const tab = { id: 7, url: site.start, windowId: 1 }, tabMessages = [], executed = [], scrolls = [], localStore = {}, session = {};
  let screen = 0; // which screen of the current page is visible; a navigation starts at the top
  const onScreen = e => e.screen === undefined || e.screen === screen;
  let messageListener, connectListener, updatedListener;
  const page = () => { const { pathname, hash } = new URL(tab.url); return site.pages[pathname + hash] || site.pages[pathname]; };
  const onTab = async message => {
    tabMessages.push(message.type);
    if (message.type === "GET_SNAPSHOT") {
      const p = page();
      return p ? { snapshot: { url: tab.url.split("#")[0], title: p.title, headings: p.headings, elements: p.elements.filter(onScreen).map(({ go, screen: _s, ...e }) => e) }, hitCount: 0, hitsByType: {} } : { ok: false, code: "SCAN_FAILED" };
    }
    if (message.type === "SCROLL_VIEW") {
      scrolls.push(message.to);
      const last = Math.max(0, ...page().elements.map(e => e.screen ?? 0)), from = screen;
      screen = message.to === "next" ? Math.min(last, screen + 1) : Number.isFinite(message.to) ? Math.max(0, Math.min(last, Math.round(message.to / 680))) : screen;
      return { ok: true, y: screen * 680, moved: screen !== from, from: from * 680 };
    }
    if (message.type === "PROPOSE_ACTION") {
      const el = page().elements.find(e => e.rid === message.action.rid);
      if (!onScreen(el)) return { ok: false, reason: "element_not_visible" }; // as the real grounder
      return { ok: true, proposal: { proposalId: message.proposalId, binding: "0123456789abcdef0123456789abcdef", groundedRid: el.rid, action: message.action.action, label: el.accessibleName, value: message.action.value, display: { risk: "LOW" }, requiresAcknowledgement: false } };
    }
    if (message.type === "EXECUTE_PROPOSAL") {
      const el = page().elements.find(e => e.rid === message.rid) || page().elements.find(e => e.rid === lastProposed);
      executed.push(el.accessibleName);
      if (el.go) { tab.url = /^https?:/.test(el.go) ? el.go : new URL(el.go, tab.url).href; screen = 0; }
      // Chrome reports every navigation through tabs.onUpdated, as soon as it starts.
      if (el.go) setTimeout(() => updatedListener?.(7, { status: "loading", url: tab.url }, {}), 0);
      afterExecute?.();
      return { ok: true, executed: true, action: { action: "click", rid: el.rid }, label: el.accessibleName };
    }
    // A real page takes a moment to settle after a click; Chrome's onUpdated arrives during that wait.
    if (message.type === "WAIT_FOR_SETTLE") await new Promise(r => setTimeout(r, 30));
    return { ok: true };
  };
  let lastProposed;
  const chrome = {
    runtime: { id: "ext", getURL: path => `chrome-extension://ext/${path}`, onMessage: { addListener: fn => { messageListener = fn; } }, onConnect: { addListener: fn => { connectListener = fn; } }, sendMessage: async () => {} },
    storage: {
      local: { get: async key => (key === null ? { ...localStore } : { [key]: localStore[key] }), set: async v => Object.assign(localStore, v), remove: async () => {} },
      session: { get: async key => ({ [key]: session[key] }), set: async v => Object.assign(session, JSON.parse(JSON.stringify(v))), remove: async key => { delete session[key]; } }
    },
    tabs: {
      get: async () => ({ ...tab }), query: async () => [{ ...tab }],
      onUpdated: { addListener: fn => { updatedListener = fn; } }, onRemoved: { addListener: () => {} },
      sendMessage: async (_id, message) => { if (message.type === "PROPOSE_ACTION") lastProposed = message.action.rid; return onTab(message); }
    },
    scripting: { executeScript: async () => [{ result: false }], insertCSS: async () => {} }
  };
  const panel = () => {
    const posted = []; let onMessage;
    connectListener({ name: "redactron-sidepanel", sender: { id: "ext", url: "chrome-extension://ext/sidepanel/sidepanel.html" }, postMessage: m => posted.push(JSON.parse(JSON.stringify(m))), onMessage: { addListener: fn => { onMessage = fn; } }, onDisconnect: { addListener: () => {} }, disconnect: () => {} });
    return { posted, send: m => onMessage?.(m) };
  };
  return { chrome, tab, executed, tabMessages, scrolls, panel, message: (msg, sender) => new Promise(resolve => messageListener(msg, sender, resolve)), updated: changeInfo => updatedListener?.(7, changeInfo, {}) };
}
async function waitFor(predicate, label) { for (let i = 0; i < 600; i++) { const v = predicate(); if (v) return v; await new Promise(r => setTimeout(r, 5)); } throw new Error(`timed out waiting for ${label}`); }

describe("service worker: a guide runs every step to the goal", () => {
  afterEach(async () => { await new Promise(r => setTimeout(r, 0)); vi.unstubAllGlobals(); vi.resetModules(); });
  async function run(site, goal, { decide = () => true, afterExecute } = {}) {
    const env = siteChrome(site, { afterExecute: afterExecute && (() => afterExecute(env)) });
    vi.stubGlobal("chrome", env.chrome); vi.resetModules();
    await import("../src/background.js");
    const panel = env.panel();
    const { sessionId } = await env.message({ type: "START_AGENT", goal, tabId: 7 }, POPUP);
    const approvals = [];
    for (let i = 0; i < 12; i++) {
      const next = await waitFor(() => { const s = panel.posted.at(-1); return s && (!s.running ? { ended: s } : s.pending && !approvals.includes(s.pending.proposalId) ? { pending: s.pending } : null); }, `step ${i + 1} or end`);
      if (next.ended) {
        // The first "not running" state is not necessarily the last word: let the worker finish, then read the final state.
        await new Promise(r => setTimeout(r, 150));
        return { env, ended: panel.posted.at(-1), approvals, outcomes: [...new Set(panel.posted.map(p => p.last?.code).filter(Boolean))] };
      }
      approvals.push(next.pending.proposalId);
      const approve = decide(next.pending, i);
      panel.send({ type: "DECIDE", sessionId, proposalId: next.pending.proposalId, approve, acknowledged: true });
    }
    throw new Error("more than 12 steps");
  }

  it("open goal: Settings → Billing → Invoices, three approvals, then done (it used to end after Billing)", async () => {
    const { env, ended, approvals } = await run(SITES.billing, "open billing invoices");
    expect(env.executed).toEqual(["Settings", "Billing", "Invoices"]);
    expect(approvals).toHaveLength(3);
    expect(ended.last).toMatchObject({ kind: "done", code: "GOAL_SEQUENCE_COMPLETE" });
  });

  it("create goal: the Create button that opens the form, then the form's Create, then done (it used to end after the first)", async () => {
    const { env, ended, approvals } = await run(SITES.database, "create a database");
    expect(env.executed).toEqual(["Create database", "Create"]);
    expect(approvals).toHaveLength(2);
    expect(ended.last).toMatchObject({ kind: "done", code: "GOAL_SEQUENCE_COMPLETE" });
  });

  it("delete goal: a confirm button named like its opener is proposed next, and only then is it done", async () => {
    const { env, ended, approvals } = await run(SITES.sameName, "delete the booking");
    expect(env.executed).toEqual(["Delete booking", "Delete booking"]);
    expect(env.tab.url).toBe("https://acme.test/bookings#gone");
    expect(approvals).toHaveLength(2);
    expect(ended.last).toMatchObject({ kind: "done", code: "GOAL_SEQUENCE_COMPLETE" });
  });

  it("delete goal: the button that opens the confirmation, then the confirmation's Delete, then done", async () => {
    const { env, ended, approvals } = await run(SITES.removal, "delete the database");
    expect(env.executed).toEqual(["Delete database", "Delete"]);
    expect(approvals).toHaveLength(2);
    expect(ended.last).toMatchObject({ kind: "done", code: "GOAL_SEQUENCE_COMPLETE" });
  });

  it("a finishing click that moves the tab to another site counts as done, and nothing else runs", async () => {
    const { env, ended, outcomes } = await run(SITES.removalLeaves, "delete the database");
    expect(outcomes).not.toContain("ORIGIN_CHANGED");
    expect(env.executed).toEqual(["Delete database"]);
    expect(ended.last).toMatchObject({ kind: "done", code: "GOAL_SEQUENCE_COMPLETE" });
    expect(env.tabMessages.filter(t => t === "PROPOSE_ACTION")).toHaveLength(1);
  });

  it("each step executes only after its own approval; declining a later step ends the guide without success", async () => {
    const { env, ended } = await run(SITES.billing, "open billing invoices", { decide: (_pending, i) => i < 1 });
    expect(env.executed).toEqual(["Settings"]);
    expect(env.tabMessages.filter(t => t === "EXECUTE_PROPOSAL")).toHaveLength(1);
    expect(ended.last).not.toMatchObject({ code: "GOAL_SEQUENCE_COMPLETE" });
  });

  // Phase 20: "Create database" opens the form (a step of the task), so a click that takes the tab to another site
  // leaves the task unfinished: Redactron cannot follow it there and says so. It is never reported as success.
  it("a click that moves the tab to another site mid-task stops the guide without success, and nothing else runs", async () => {
    const { env, ended, outcomes } = await run(SITES.leaves, "create a database");
    expect(outcomes).toContain("ORIGIN_CHANGED");
    expect(env.executed).toEqual(["Create database"]);
    expect(ended.last).not.toMatchObject({ code: "GOAL_SEQUENCE_COMPLETE" });
    expect(env.tabMessages.filter(t => t === "PROPOSE_ACTION")).toHaveLength(1);
  });

  it("a Stop that arrives while an executed step is being recorded is not reported as success", async () => {
    let stopped = false;
    const { env, ended, outcomes } = await run(SITES.billing, "open billing invoices", {
      // Stop arrives while the executed step's reply is still on its way back, before the worker records the step.
      afterExecute: env => { if (!stopped) { stopped = true; env.message({ type: "STOP_AGENT" }, POPUP); } }
    });
    expect(outcomes).not.toContain("GOAL_SEQUENCE_COMPLETE");
    expect(ended.last).toMatchObject({ kind: "stopped", code: "STOPPED_BY_USER" });
    expect(env.executed).toEqual(["Settings"]);
  });

  it("finds the next step's control below the fold by scrolling, then proposes it on screen", async () => {
    const { env, ended, approvals } = await run(SITES.deep, "open docs classes");
    expect(env.executed).toEqual(["Docs", "Classes"]);
    expect(approvals).toHaveLength(2);
    expect(env.scrolls).toContain("next");
    expect(ended.last).toMatchObject({ kind: "done", code: "GOAL_SEQUENCE_COMPLETE" });
  });

  it("when nothing below matches either, scrolls back to where the page was and says so; nothing runs", async () => {
    const { env, ended } = await run(SITES.nowhere, "open docs classes");
    expect(env.executed).toEqual([]);
    expect(env.scrolls.at(-1)).toBe(0);
    expect(ended.last).toMatchObject({ kind: "error", code: "NO_SAFE_ACTION" });
  });

  it("does not spend a step on a link to the page that is already open", async () => {
    const { env, ended } = await run(SITES.tabs, "open downloads windows");
    expect(env.executed).toEqual(["Downloads", "Windows"]);
    expect(ended.last).toMatchObject({ kind: "done" });
  });
});
