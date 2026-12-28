// Phase 19: the mocked browser and side panel shared by the worker-level task suites (multiStepTask, crossSiteTasks).
// A site is a map of paths to pages; each control says what clicking it does (go, opens a dialog, reveals a menu,
// submits a form). Only the mocked browser is fake: the service worker, planner and task engine are the real ones.
import { expect, vi } from "vitest";

export const POPUP = { id: "ext", url: "chrome-extension://ext/popup/popup.html" };
/** A control on a page of `origin`. Text fields are type "search" unless `type` says otherwise. */
export const control = origin => (rid, role, name, more = {}) => ({
  rid, tag: role === "textbox" ? "input" : role === "link" ? "a" : "button", type: role === "textbox" ? "search" : "", role,
  accessibleName: name, label: name, text: name, semanticDescriptor: `${role}: ${name}`, disabled: false, readOnly: false, tabIndex: 0,
  inMain: true, inActiveLayer: false, position: { w: 120, h: 30 },
  destination: role === "link" && more.go && !/^https?:/.test(more.go) ? `${origin}${more.go}` : "", ...more
});
export function makeWorld(site, { session = {} } = {}) {
  const tab = { id: 7, url: site.start, windowId: 1 };
  const log = { tabMessages: [], executed: [], fills: [], proposals: [] };
  const state = { dialog: false, snaps: {} };
  let messageListener, connectListener, updatedListener, lastProposed;
  const page = () => site.pages[new URL(tab.url).pathname];
  const visible = (p, path) => p.elements.filter(e => (!e.inDialog || state.dialog) && (!e.appearAfter || (state.snaps[path] || 0) > e.appearAfter) && (!e.hiddenUntil || state.revealed?.[e.hiddenUntil]) && (!e.hiddenWhen || !state.revealed?.[e.hiddenWhen]));
  const modalOf = p => (p.modal && (state.modal ?? !p.modal.later) ? p.modal : null);
  const navigate = (go, spa) => {
    tab.url = /^https?:/.test(go) ? go : new URL(go, tab.url).href;
    state.dialog = false;
    // A single-page app changes the URL with history.pushState: Chrome reports no "loading" for it.
    if (!spa) setTimeout(() => updatedListener?.(7, { status: "loading", url: tab.url }, {}), 0);
  };
  const onTab = async message => {
    log.tabMessages.push(message.type);
    if (message.type === "GET_SNAPSHOT") {
      const p = page(), path = new URL(tab.url).pathname;
      if (!p) return { ok: false, code: "SCAN_FAILED" };
      state.snaps[path] = (state.snaps[path] || 0) + 1;
      const base = visible(p, path).map(({ go: _g, opens: _o, inDialog, appearAfter: _a, spa: _s, mode: _m, submit: _sb, reveals: _rv, hiddenWhen: _hw, newRid: _nr, rerendered: _rr, awayTo: _at, ...e }) => ({ ...e, inActiveLayer: !!inDialog || !!e.inActiveLayer }));
      // A modal dialog in front of the page (page.modal: { name, elements }), until state.modal is set to false.
      const modal = modalOf(p), elements = modal ? [...base.map(e => ({ ...e, behindModal: true })), ...modal.elements.map(e => ({ ...e, inActiveLayer: true, dialogName: modal.name }))] : base;
      return { snapshot: { url: tab.url, title: p.title, headings: [...p.headings, ...(state.dialog ? p.dialogHeadings || [] : [])], modalOpen: !!modal, elements }, hitCount: 0, hitsByType: {} };
    }
    if (message.type === "SCROLL_VIEW") return { ok: true, y: 0, moved: false, from: 0 };
    if (message.type === "PROPOSE_ACTION") {
      const p = page(), path = new URL(tab.url).pathname;
      const el = visible(p, path).find(e => e.rid === message.action.rid);
      if (!el) return { ok: false, reason: "element_not_visible" };
      if (el.mode === "coveredAtProposal" && state.modal === undefined) state.modal = true;
      if (modalOf(p)) return { ok: false, reason: "behind_dialog" };
      log.proposals.push(el.accessibleName);
      // Phase 20: the page re-creates the control between the planner's read and the proposal (a framework re-render):
      // the grounder refuses the old rid, and the next read shows the control under a new rid.
      if (el.mode === "rerender" && !el.rerendered) { el.rerendered = true; el.rid = el.newRid; return { ok: false, reason: "target_gone" }; }
      if (el.mode === "ambiguous") return { ok: false, reason: "target_ambiguous" };
      if (el.mode === "rerenderAway" && !el.rerendered) { el.rerendered = true; tab.url = el.awayTo; return { ok: false, reason: "target_gone" }; }
      // The page moves on by itself while the request is on screen (a redirect, a client-side route change).
      if (el.mode === "drift" && !el.drifted) { el.drifted = true; tab.url = new URL(el.driftTo, tab.url).href; }
      return { ok: true, proposal: { proposalId: message.proposalId, binding: "0123456789abcdef0123456789abcdef", groundedRid: el.rid, action: message.action.action, label: el.accessibleName, value: message.action.value, display: el.submit ? { risk: "HIGH", formSubmission: true, highRisk: true } : { risk: "LOW" }, ...(el.submit ? { blockedReason: "form_submission_blocked" } : {}), requiresAcknowledgement: !!el.submit } };
    }
    if (message.type === "EXECUTE_PROPOSAL") {
      const p = page();
      const el = p.elements.find(e => e.rid === lastProposed.rid);
      // Phase 21: the page re-created the control between approval and execution: the old node is gone (refused,
      // nothing ran) and a copy with a new rid is there now.
      if (el.mode === "staleOnce" && !el.staled) { el.staled = true; el.rid = el.newRid; return { ok: false, executed: false, reason: "stale_or_modified_target" }; }
      if (el.mode === "refuse" || (el.mode === "refuseOnce" && !el.refused)) { el.refused = true; return { ok: false, executed: false, reason: "stale_element" }; }
      if (el.mode === "coveredAtExecution" && state.modal === undefined) { state.modal = true; return { ok: false, executed: false, reason: "behind_dialog" }; }
      if (el.mode === "silent") return undefined;
      if (lastProposed.action === "fill") {
        log.executed.push(`fill:${el.accessibleName}`); log.fills.push(message.fillValue);
        return { ok: true, executed: true, action: { action: "fill", rid: el.rid, value: lastProposed.value }, label: el.accessibleName };
      }
      log.executed.push(el.accessibleName);
      if (el.opens === "dialog") state.dialog = true;
      if (el.reveals) state.revealed = { ...(state.revealed || {}), [el.reveals]: true };
      if (el.go && el.mode !== "noop") navigate(el.go, el.spa);
      return { ok: true, executed: true, action: { action: "click", rid: el.rid }, label: el.accessibleName };
    }
    if (message.type === "WAIT_FOR_SETTLE") await new Promise(r => setTimeout(r, 20));
    return { ok: true };
  };
  const chrome = {
    runtime: { id: "ext", getURL: path => `chrome-extension://ext/${path}`, onMessage: { addListener: fn => { messageListener = fn; } }, onConnect: { addListener: fn => { connectListener = fn; } }, sendMessage: async () => {} },
    storage: {
      local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
      session: { get: async key => ({ [key]: session[key] }), set: async v => Object.assign(session, JSON.parse(JSON.stringify(v))), remove: async key => { delete session[key]; } }
    },
    tabs: {
      get: async () => ({ ...tab }), query: async () => [{ ...tab }],
      onUpdated: { addListener: fn => { updatedListener = fn; } }, onRemoved: { addListener: () => {} },
      sendMessage: async (_id, message) => { if (message.type === "PROPOSE_ACTION") lastProposed = message.action; return onTab(message); }
    },
    scripting: { executeScript: async () => [{ result: false }], insertCSS: async () => {} }
  };
  const panel = () => {
    const posted = []; let onMessage;
    connectListener({ name: "redactron-sidepanel", sender: { id: "ext", url: "chrome-extension://ext/sidepanel/sidepanel.html" }, postMessage: m => posted.push(JSON.parse(JSON.stringify(m))), onMessage: { addListener: fn => { onMessage = fn; } }, onDisconnect: { addListener: () => {} }, disconnect: () => {} });
    // Like the real panel: task commands carry the id of the task on screen, unless a test sets its own.
    const TASK_COMMANDS = ["PAUSE", "RESUME", "FINISH_TASK", "CLEAR_TASK", "STOP"];
    const send = m => onMessage?.(TASK_COMMANDS.includes(m.type) && !("taskId" in m) ? { ...m, taskId: posted.at(-1)?.task?.id || "" } : m);
    return { posted, send, last: () => posted.at(-1) };
  };
  return { chrome, tab, site, state, log, session, panel, message: (msg, sender) => new Promise(resolve => { setTimeout(() => resolve(undefined), 300); messageListener(msg, sender, resolve); }) };
}
export async function waitFor(predicate, label) { for (let i = 0; i < 1500; i++) { const v = predicate(); if (v) return v; await new Promise(r => setTimeout(r, 5)); } throw new Error(`timed out waiting for ${label}`); }
export const settle = () => new Promise(r => setTimeout(r, 120));

export async function boot(site, options) {
  const world = makeWorld(site, options);
  vi.stubGlobal("chrome", world.chrome); vi.resetModules();
  await import("../../src/background.js");
  return world;
}
/** Approve (or answer) each request as it appears, until the worker is no longer running. */
export async function drive(world, panel, { decide = () => true, max = 14, stopWhen } = {}) {
  const answered = [];
  for (let i = 0; i < max; i++) {
    const next = await waitFor(() => {
      const s = panel.last();
      if (!s) return null;
      if (stopWhen?.(s, answered)) return { stop: s };
      if (!s.running) return { ended: s };
      if (s.pending && !answered.includes(s.pending.proposalId)) return { pending: s.pending };
      return null;
    }, `request ${i + 1} or end`);
    if (next.ended || next.stop) { await settle(); return { answered, final: panel.last() }; }
    answered.push(next.pending.proposalId);
    panel.send({ type: "DECIDE", sessionId: next.pending.sessionId, proposalId: next.pending.proposalId, approve: decide(next.pending, i), acknowledged: true });
  }
  throw new Error("too many requests");
}
export async function start(world, goal) {
  const panel = world.panel();
  const started = await world.message({ type: "START_AGENT", goal, tabId: 7 }, POPUP);
  expect(started.ok).toBe(true);
  return { panel, sessionId: started.sessionId };
}

