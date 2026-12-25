// Phase 20: controls that a page re-creates, moves, renames or removes between Redactron's read and the action.
// Three levels, all real code: the extractor (rids follow nodes), the grounder (what counts as the same control, what is
// ambiguous, what is gone), and the service worker over mocked sites (recovery, stale panel commands, task state).
// The reported failure: a console button visibly on screen, refused as "the control was replaced".
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { control, boot, drive, start, waitFor, settle } from "./fixtures/taskWorld.js";

const root = new URL("../", import.meta.url);
const source = path => readFile(new URL(path, root), "utf8");
const PID = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";

// ---------- extractor: a rid belongs to a node ----------
function fakeDom() {
  const make = (name, y) => {
    const attributes = { "aria-label": name };
    return { tagName: "BUTTON", innerText: name, textContent: name, tabIndex: 0, isContentEditable: false, disabled: false, type: "button", parentElement: null, nodeType: 1, isConnected: true,
      getAttribute: key => attributes[key] ?? null, getBoundingClientRect: () => ({ x: 20, y, width: 120, height: 30, right: 140, bottom: y + 30, top: y, left: 20 }) };
  };
  const dom = { nodes: [make("Refresh", 10), make("Launch instance", 60)], make };
  const window = { innerHeight: 800, innerWidth: 1200, Redactron: {}, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }) };
  const document = { querySelectorAll: selector => (selector === "*" ? dom.nodes : selector.includes("button") ? dom.nodes : []), getElementById: () => null };
  return { dom, window, document };
}
async function loadExtractor() {
  const { dom, window, document } = fakeDom();
  const context = { window, document, location: { origin: "https://console.example.test", pathname: "/" }, Map, Array, Number, Math, Date, URL };
  runInNewContext(await source("src/redaction.js"), context);
  runInNewContext(await source("src/pageStateExtractor.js"), context);
  const read = async () => (await window.Redactron.extractSnapshot()).snapshot.elements.map(e => [e.rid, e.accessibleName]);
  return { dom, window, read };
}

describe("extractor: a control keeps its rid while its node lives", () => {
  it("the same nodes read twice keep their rids, even when the list order changes", async () => {
    const page = await loadExtractor();
    const first = await page.read();
    page.dom.nodes.reverse(); // a list re-sorted on screen; the nodes are the same
    const second = await page.read();
    expect(Object.fromEntries(second.map(([rid, name]) => [name, rid]))).toEqual(Object.fromEntries(first.map(([rid, name]) => [name, rid])));
  });

  it("a node that a framework re-creates gets a new rid; the old rid no longer resolves to anything", async () => {
    const page = await loadExtractor();
    const [[, ], [launchRid]] = await page.read();
    const old = page.dom.nodes[1];
    old.isConnected = false;
    page.dom.nodes[1] = page.dom.make("Launch instance", 60); // same look, new node
    const after = await page.read();
    const newRid = after.find(([, name]) => name === "Launch instance")[0];
    expect(newRid).not.toBe(launchRid);
    expect(page.window.Redactron.resolveElement(launchRid)).toBeNull();
    expect(page.window.Redactron.resolveElement(newRid)).toBe(page.dom.nodes[1]);
  });

  it("a new control appearing first does not shift the rids of the others (the old numbering did)", async () => {
    const page = await loadExtractor();
    const before = Object.fromEntries((await page.read()).map(([rid, name]) => [name, rid]));
    page.dom.nodes.unshift(page.dom.make("Dismiss banner", 0));
    const after = Object.fromEntries((await page.read()).map(([rid, name]) => [name, rid]));
    expect(after["Launch instance"]).toBe(before["Launch instance"]);
    expect(after.Refresh).toBe(before.Refresh);
  });
});

// ---------- grounder: same control, different control, ambiguous, gone ----------
async function loadGrounder() {
  const button = (name, more = {}) => ({ isConnected: true, nodeType: 1, tagName: "BUTTON", type: "button", innerText: name, disabled: false, readOnly: false, tabIndex: 0, parentElement: null,
    getAttribute: key => (key === "aria-label" ? name : null), getBoundingClientRect: () => ({ width: 100, height: 30, right: 110, bottom: 40, top: 10, left: 10 }),
    closest: () => null, scrollIntoView() {}, click() { this.clicks = (this.clicks || 0) + 1; }, ...more });
  const registry = new Map();
  const window = { Redactron: { resolveElement: rid => registry.get(rid) || null } };
  const document = { documentElement: { appendChild() {} }, createElement: () => ({ style: {}, appendChild() {}, addEventListener() {}, setAttribute() {}, attachShadow: () => ({ appendChild() {}, querySelectorAll: () => [] }) }) };
  const location = { href: "https://console.example.test/ec2", origin: "https://console.example.test" };
  runInNewContext(await source("src/actionGrounder.js"), { window, document, location, crypto: globalThis.crypto, URL, addEventListener() {}, removeEventListener() {}, innerHeight: 600, innerWidth: 800, setTimeout, clearTimeout, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }), chrome: { runtime: { sendMessage: async () => {} } } });
  const record = (rid, name, context = "", more = {}) => ({ rid, tag: "button", type: "button", role: "button", accessibleName: name, semanticDescriptor: `button: ${name}${context ? ` (in ${context})` : ""}`, destination: "", disabled: false, inActiveLayer: false, ...more });
  // What the planner saw: r1 "Launch instance" in "Instances". By the time of the proposal r1's node is gone.
  const planned = { action: "click", rid: "r1", targetName: "Launch instance", targetRole: "button", targetTag: "button", targetType: "button", targetDestination: "", targetContext: "Instances", targetLayer: false };
  const propose = (elements, action = planned) => window.Redactron.proposeAction(action, elements, { proposalId: PID });
  const refreshWith = elements => async () => ({ snapshot: { elements } });
  return { G: window.Redactron, registry, button, record, planned, propose, refreshWith };
}

describe("grounder: a replaced control is re-grounded only when it is provably the same", () => {
  it("re-created by a framework (same role, kind, name, place, destination): re-grounded, flagged, needs the box", async () => {
    const g = await loadGrounder();
    const fresh = g.button("Launch instance");
    g.registry.set("r7", fresh);
    const elements = [g.record("r6", "Refresh", "Instances"), g.record("r7", "Launch instance", "Instances")];
    g.registry.set("r6", g.button("Refresh"));
    const result = await g.propose(elements);
    expect(result).toMatchObject({ ok: true, proposal: { groundedRid: "r7", targetSubstituted: true, requiresAcknowledgement: true } });
    // The approval that follows is for r7 itself; executing it clicks the new node only.
    const done = await g.G.executeProposal(PID, { binding: result.proposal.binding, refreshSnapshot: g.refreshWith(elements) });
    expect(done).toMatchObject({ ok: true, executed: true, action: { rid: "r7" } });
    expect(fresh.clicks).toBe(1);
  });

  it("two look the same, but only one is in the same place on the page: that one", async () => {
    const g = await loadGrounder();
    const header = g.button("Launch instance"), card = g.button("Launch instance");
    g.registry.set("r8", header).set("r9", card);
    const result = await g.propose([g.record("r8", "Launch instance", "Console header"), g.record("r9", "Launch instance", "Instances")]);
    expect(result).toMatchObject({ ok: true, proposal: { groundedRid: "r9", targetSubstituted: true } });
  });

  it("two look the same in the same place: ambiguous, refused (never a guess)", async () => {
    const g = await loadGrounder();
    g.registry.set("r8", g.button("Launch instance")).set("r9", g.button("Launch instance"));
    const result = await g.propose([g.record("r8", "Launch instance", "Instances"), g.record("r9", "Launch instance", "Instances")]);
    expect(result).toEqual({ ok: false, reason: "target_ambiguous" });
  });

  it("a different control now in the same position is not the same control", async () => {
    const g = await loadGrounder();
    g.registry.set("r1", g.button("Terminate instance")); // the old rid now names something else entirely
    const result = await g.propose([g.record("r1", "Terminate instance", "Instances")]);
    expect(result).toEqual({ ok: false, reason: "target_gone" });
  });

  it("an accessible name that changed is not the same control", async () => {
    const g = await loadGrounder();
    g.registry.set("r7", g.button("Launch instances"));
    expect(await g.propose([g.record("r7", "Launch instances", "Instances")])).toEqual({ ok: false, reason: "target_gone" });
  });

  it("same name, but it now goes somewhere else (consequence changed): not the same control", async () => {
    const g = await loadGrounder();
    g.registry.set("r7", g.button("Launch instance"));
    const moved = g.record("r7", "Launch instance", "Instances", { destination: "https://other.example.test/launch" });
    expect(await g.propose([moved])).toEqual({ ok: false, reason: "target_gone" });
  });

  it("same name, but it is in an open dialog now and was not before: not the same control", async () => {
    const g = await loadGrounder();
    g.registry.set("r7", g.button("Launch instance"));
    expect(await g.propose([g.record("r7", "Launch instance", "Instances", { inActiveLayer: true })])).toEqual({ ok: false, reason: "target_gone" });
  });

  it("gone for good: refused", async () => {
    const g = await loadGrounder();
    g.registry.set("r6", g.button("Refresh"));
    expect(await g.propose([g.record("r6", "Refresh", "Instances")])).toEqual({ ok: false, reason: "target_gone" });
  });

  it("replaced after approval: the approval is not moved to the new node; execution is refused", async () => {
    const g = await loadGrounder();
    const original = g.button("Launch instance");
    g.registry.set("r1", original);
    const elements = [g.record("r1", "Launch instance", "Instances")];
    const result = await g.propose(elements);
    expect(result.proposal).toMatchObject({ groundedRid: "r1", targetSubstituted: false });
    original.isConnected = false; // re-rendered after the user approved
    const replacement = g.button("Launch instance");
    g.registry.set("r2", replacement);
    const done = await g.G.executeProposal(PID, { binding: result.proposal.binding, refreshSnapshot: g.refreshWith([g.record("r2", "Launch instance", "Instances")]) });
    expect(done).toMatchObject({ ok: false, executed: false, reason: "stale_or_modified_target" });
    expect(original.clicks).toBeUndefined();
    expect(replacement.clicks).toBeUndefined();
  });
});

// Phase 25: the row or card a planned control belongs to is part of its identity (stricter only).
describe("grounder: row identity", () => {
  const rowAction = item => ({ action: "click", rid: "r1", targetName: "Delete", targetRole: "button", targetTag: "button", targetType: "button", targetDestination: "", targetContext: "Documents", targetItem: item, targetLayer: false });
  it("a re-created Delete is re-grounded only in the same row", async () => {
    const g = await loadGrounder();
    g.registry.set("r5", g.button("Delete")).set("r6", g.button("Delete"));
    const rows = [g.record("r5", "Delete", "Documents", { item: "Budget" }), g.record("r6", "Delete", "Documents", { item: "Quarterly report" })];
    expect(await g.propose(rows, rowAction("Quarterly report"))).toMatchObject({ ok: true, proposal: { groundedRid: "r6", targetSubstituted: true, requiresAcknowledgement: true } });
  });
  it("the planned row is gone: another row's Delete is never used instead", async () => {
    const g = await loadGrounder();
    g.registry.set("r5", g.button("Delete"));
    expect(await g.propose([g.record("r5", "Delete", "Documents", { item: "Budget" })], rowAction("Quarterly report"))).toEqual({ ok: false, reason: "target_gone" });
  });
});

// ---------- service worker: recovery, stale commands, one consistent state ----------
const ORIGIN = "https://console.example.test";
const c = control(ORIGIN);
const consoleSite = mode => ({
  start: `${ORIGIN}/ec2`,
  pages: {
    "/ec2": {
      title: "Instances | EC2",
      headings: ["Instances"],
      elements: [c("r10", "link", "Volumes", { go: "/ec2/volumes" }), c("r11", "button", "Launch instance", { go: "/ec2/launch", ...mode })]
    },
    "/ec2/launch": { title: "Launch an instance", headings: ["Launch an instance"], elements: [c("r20", "textbox", "Name", { type: "text" }), c("r21", "button", "Launch instance", { submit: true })] }
  }
});
// A running guide never shows as idle, and an idle panel never shows a task as running.
function expectConsistent(posted) {
  for (const s of posted) {
    if (!s.running) expect(["RUNNING", "WAITING_FOR_APPROVAL", "VERIFYING"], JSON.stringify(s.task?.state)).not.toContain(s.task?.state);
    if (s.pending) expect(s.running).toBe(true);
  }
}

describe("service worker: replaced controls are found again on a fresh read, safely", { timeout: 20000 }, () => {
  afterEach(async () => {
    await new Promise(r => setTimeout(r, 30));
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("the reported failure: 'Launch instance' re-rendered before the proposal → read again, planned again, one approval, done", async () => {
    const world = await boot(consoleSite({ mode: "rerender", newRid: "r99" }));
    const { panel } = await start(world, "create an instance");
    const { answered, final } = await drive(world, panel);
    expect(world.log.executed[0]).toBe("Launch instance");
    expect(answered.length).toBeGreaterThanOrEqual(1);
    // The refused proposal (old rid), the re-planned one on the fresh read (approved), then the form's own Launch
    // (a real form submission: proposed, refused by policy, handed to the user).
    expect(world.log.proposals).toEqual(["Launch instance", "Launch instance", "Launch instance"]);
    expect(world.log.executed).toEqual(["Launch instance"]);
    expect(final.task.state).toBe("WAITING_FOR_USER");
    expect(world.log.tabMessages.filter(t => t === "EXECUTE_PROPOSAL").length).toBe(answered.length);
    expect(final.task.steps[1].status).toBe("done"); // the form opened: verified from the page
    expectConsistent(panel.posted);
  });

  it("still ambiguous after two fresh reads: the task pauses with the reason, nothing ran, and it can be resumed", async () => {
    const world = await boot(consoleSite({ mode: "ambiguous" }));
    const { panel } = await start(world, "create an instance");
    await waitFor(() => panel.last()?.task?.state === "PAUSED" && !panel.last().running, "paused");
    await settle();
    const final = panel.last();
    expect(world.log.executed).toEqual([]);
    expect(world.log.tabMessages).not.toContain("EXECUTE_PROPOSAL");
    expect(world.log.proposals.filter(p => p === "Launch instance")).toHaveLength(3); // first try + two bounded retries
    expect(final.task.canResume).toBe(true);
    expect(final.task.steps.find(s => s.status === "active").outcome).toBe("Several controls now look the same, and Redactron cannot tell which one was meant. Nothing was done. Resume reads the page again.");
    expectConsistent(panel.posted);
  });

  it("the page moves to another site during recovery: Redactron stops; nothing runs there", async () => {
    const world = await boot(consoleSite({ mode: "rerenderAway", awayTo: "https://elsewhere.example.test/" }));
    const { panel } = await start(world, "create an instance");
    await waitFor(() => panel.last() && !panel.last().running && panel.last().last, "ended");
    await settle();
    expect(world.log.executed).toEqual([]);
    expect(panel.last().last.code).toMatch(/ORIGIN_CHANGED|TAB_CHANGED|NAVIGATED/);
    expectConsistent(panel.posted);
  });

  it("a command for an older task is ignored: a delayed Resume or Clear cannot touch the new task", async () => {
    const world = await boot(consoleSite({ mode: "ambiguous" }));
    const { panel } = await start(world, "create an instance");
    await waitFor(() => panel.last()?.task?.state === "PAUSED" && !panel.last().running, "paused");
    const oldId = panel.last().task.id;
    // Each stale command on its own: nothing happens at all.
    const before = { messages: world.log.tabMessages.length, posted: panel.posted.length };
    panel.send({ type: "RESUME", taskId: "t-not-this-task" });
    await settle();
    expect(world.log.tabMessages.length).toBe(before.messages); // the page was not touched
    expect(panel.posted.slice(before.posted).some(s => s.running)).toBe(false);
    panel.send({ type: "CLEAR_TASK", taskId: "t-not-this-task" });
    await settle();
    expect(panel.last().task).toMatchObject({ id: oldId, state: "PAUSED" });
    panel.send({ type: "STOP", taskId: "t-not-this-task" });
    await settle();
    expect(panel.last().task).toMatchObject({ id: oldId, state: "PAUSED" });
    expect(panel.last().running).toBe(false);
    panel.send({ type: "STOP", taskId: oldId }); // the right task: cancelled
    await waitFor(() => panel.last()?.task?.state === "CANCELLED", "cancelled");
    expectConsistent(panel.posted);
  });

  it("a new task never inherits the old one's progress or its last message", async () => {
    const world = await boot(consoleSite({ mode: "ambiguous" }));
    const first = await start(world, "create an instance");
    await waitFor(() => first.panel.last()?.task?.state === "PAUSED" && !first.panel.last().running, "paused");
    first.panel.send({ type: "STOP" });
    await waitFor(() => first.panel.last()?.task?.state === "CANCELLED", "cancelled");
    const oldId = first.panel.last().task.id;
    const started = await world.message({ type: "START_AGENT", goal: "open volumes", tabId: 7 }, { id: "ext", url: "chrome-extension://ext/popup/popup.html" });
    expect(started.ok).toBe(true);
    const fresh = await waitFor(() => (first.panel.last()?.task?.id !== oldId && first.panel.last()?.task) || null, "new task");
    expect(fresh).toMatchObject({ done: 0, state: expect.not.stringMatching(/CANCELLED|FAILED/) });
    expect(fresh.steps.every(s => s.status !== "done" || s.outcome !== "")).toBe(true);
    expect(first.panel.last().last?.code).not.toBe("TASK_CANCELLED");
  });
});
