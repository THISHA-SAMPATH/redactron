// An open modal dialog blocks the page behind it. The extractor marks what is behind (never drops it: other checks read
// those rows), the worker's filter leaves it out of planning, and the grounder refuses it, also when the dialog opened
// after the approval. A menu or a listbox blocks nothing.
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { filterCompletedTargets } from "../src/background/format.js";
import { planTask } from "../src/taskEngine.js";
import { getGuidePhase, planStep } from "../src/agentLoop.js";
import { boot, control, drive, start, waitFor } from "./fixtures/taskWorld.js";
import { PAGE_REASONS } from "../src/userMessages.js";

const source = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");

// ---------- a small DOM: enough of selectors for the extractor ----------
const matchOne = (node, selector) => {
  const not = /:not\(([^)]*)\)/.exec(selector);
  if (not && matchOne(node, not[1])) return false;
  const rest = selector.replace(/:not\([^)]*\)/, ""), tag = /^[a-z][a-z0-9]*/i.exec(rest)?.[0];
  if (tag && tag.toUpperCase() !== node.tagName) return false;
  if (rest.includes(":modal") && !node.nativeModal) return false;
  for (const [, key, value] of rest.matchAll(/\[([\w-]+)(?:=['"]([^'"]*)['"])?\]/g))
    if (value === undefined ? !(key in node.attrs) : node.attrs[key] !== value) return false;
  return true;
};
function h(tag, attrs = {}, children = [], more = {}) {
  const node = { tagName: tag.toUpperCase(), attrs, children, nodeType: 1, isConnected: true, parentElement: null, tabIndex: 0, isContentEditable: false, disabled: false, zIndex: "auto", labels: [], ...more };
  for (const child of children) child.parentElement = node;
  node.innerText = attrs["aria-label"] || "";
  node.getAttribute = key => attrs[key] ?? null;
  node.matches = selector => selector.split(",").some(one => matchOne(node, one.trim()));
  node.closest = selector => { for (let n = node; n; n = n.parentElement) if (n.matches(selector)) return n; return null; };
  node.all = () => children.flatMap(child => [child, ...child.all()]);
  node.querySelectorAll = selector => (selector === "*" ? node.all() : node.all().filter(n => n.matches(selector)));
  node.querySelector = selector => node.querySelectorAll(selector)[0] || null;
  node.contains = other => other === node || node.all().includes(other);
  node.getBoundingClientRect = () => ({ x: 10, y: 10, width: 100, height: 30, right: 110, bottom: 40, top: 10, left: 10 });
  return node;
}
const button = (name, more) => h("button", { "aria-label": name }, [], more);
const dialog = (children, attrs = {}, more) => h("div", { role: "dialog", "aria-modal": "true", "aria-label": "Newsletter", ...attrs }, children, more);
async function read(children, opts) {
  const body = h("body", {}, children);
  const document = { querySelectorAll: body.querySelectorAll, getElementById: id => body.all().find(n => n.attrs.id === id) || null, title: "Page" };
  const window = { innerHeight: 800, innerWidth: 1200, Redactron: {}, getComputedStyle: node => ({ display: "block", visibility: node.hidden ? "hidden" : "visible", opacity: "1", zIndex: node.zIndex, cursor: "auto", position: "static" }) };
  const context = { window, document, location: { origin: "https://a.test", pathname: "/", href: "https://a.test/", hash: "" }, URL };
  runInNewContext(await source("src/redaction.js"), context);
  runInNewContext(await source("src/pageStateExtractor.js"), context);
  const { snapshot } = await window.Redactron.extractSnapshot(opts);
  return { snapshot, behind: snapshot.elements.filter(el => el.behindModal).map(el => el.accessibleName), names: snapshot.elements.map(el => el.accessibleName) };
}

describe("extractor: what an open modal dialog blocks", () => {
  it("marks the page behind the dialog, not the dialog's own controls, and drops nothing", async () => {
    const { snapshot, behind, names } = await read([button("New board"), dialog([button("Skip")])]);
    expect(names).toEqual(["New board", "Skip"]);
    expect(behind).toEqual(["New board"]);
    expect(snapshot.modalOpen).toBe(true);
  });
  it("no dialog: nothing is marked", async () => {
    const { snapshot, behind } = await read([button("New board")]);
    expect(behind).toEqual([]);
    expect(snapshot.modalOpen).toBe(false);
  });
  it("a hidden dialog blocks nothing", async () => {
    const { snapshot, behind } = await read([button("New board"), dialog([button("Skip")], {}, { hidden: true })]);
    expect(behind).toEqual([]);
    expect(snapshot.modalOpen).toBe(false);
  });
  it("<dialog> opened with showModal() blocks the page; one opened with show() does not", async () => {
    const native = nativeModal => read([button("New board"), h("dialog", { open: "" }, [button("Skip")], { nativeModal })]);
    expect((await native(true)).behind).toEqual(["New board"]);
    expect((await native(false)).behind).toEqual([]);
  });
  it("an open menu or listbox blocks nothing", async () => {
    for (const role of ["menu", "listbox"]) expect((await read([button("New board"), h("div", { role }, [button("Rename")])])).behind).toEqual([]);
  });
  it("a listbox opened from the dialog is reachable, and so are the dialog's own buttons", async () => {
    const { behind } = await read([button("New board"), dialog([button("Save")]), h("div", { role: "listbox" }, [button("Weekly")])]);
    expect(behind).toEqual(["New board"]);
  });
  it("a listbox the dialog's own control names (aria-controls) is reachable even when it is not on top", async () => {
    const opener = h("button", { "aria-label": "Every", "aria-controls": "lb" });
    const { behind } = await read([button("New board"), h("div", { role: "listbox", id: "lb" }, [button("Weekly")]), dialog([opener])]);
    expect(behind).toEqual(["New board"]);
  });
  it("a page's own standing menu is behind the dialog", async () => {
    const { behind } = await read([h("div", { role: "menu" }, [button("Docs home")]), dialog([button("Skip")])]);
    expect(behind).toEqual(["Docs home"]);
  });
  it("nothing outside a showModal() dialog is reachable, whatever its z-index, and the dialog is the open layer", async () => {
    const { snapshot, behind } = await read([h("div", { role: "menu" }, [button("Docs home")], { zIndex: "50" }), h("dialog", { open: "", "aria-label": "Rename" }, [button("Save")], { nativeModal: true })]);
    expect(behind).toEqual(["Docs home"]);
    expect(snapshot.elements.find(el => el.accessibleName === "Save")).toMatchObject({ inActiveLayer: true, dialogName: "Rename" });
  });
  it("a list outside a showModal() dialog stays blocked even if the dialog's own control names it", async () => {
    const opener = h("button", { "aria-label": "Every", "aria-controls": "lb" });
    const { behind } = await read([h("div", { role: "listbox", id: "lb" }, [button("Weekly")]), h("dialog", { open: "" }, [opener], { nativeModal: true })]);
    expect(behind).toEqual(["Weekly"]);
  });
  it("a button slotted into a web component's dialog is in the dialog", async () => {
    const inner = dialog([]), slot = h("slot"), slotted = button("Skip");
    slot.parentElement = inner;
    slotted.assignedSlot = slot;
    const { behind } = await read([button("New board"), h("x-dialog", {}, [slotted]), inner]);
    expect(behind).toEqual(["New board"]);
  });
  it("of two stacked dialogs only the top one is reachable", async () => {
    const { behind } = await read([button("New board"), dialog([button("Edit")]), dialog([button("Discard")])]);
    expect(behind).toEqual(["New board", "Edit"]);
  });
  it("a dialog with no controls still blocks the page", async () => {
    const { snapshot, behind } = await read([button("New board"), dialog([])]);
    expect(behind).toEqual(["New board"]);
    expect(snapshot.modalOpen).toBe(true);
  });
  it("the dialog's controls are read first when the page has more controls than are read", async () => {
    const { names } = await read([button("A"), button("B"), button("C"), dialog([button("Skip")])], { maxElements: 2 });
    expect(names).toEqual(["Skip", "A"]);
  });
});

describe("the worker's filter", () => {
  const el = (rid, name, more = {}) => ({ rid, accessibleName: name, tag: "button", role: "button", ...more });
  it("leaves out what is behind the dialog but keeps its row names", () => {
    const out = filterCompletedTargets({ elements: [el("r1", "Remove", { item: "Studio North", behindModal: true }), el("r2", "Remove member", { inActiveLayer: true })] }, [], "https://a.test/");
    expect(out.elements.map(e => e.rid)).toEqual(["r2"]);
    expect(out.rowNames).toEqual(["Studio North"]);
  });
});

// ---------- grounder ----------
const PID = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
async function grounder() {
  const node = { ...button("Delete album"), clicks: 0, type: "button", closest: () => null, scrollIntoView() {}, click() { this.clicks++; } };
  const window = { Redactron: { resolveElement: rid => (rid === "r1" ? node : null) } };
  const element = () => ({ style: {}, appendChild() {}, addEventListener() {}, setAttribute() {}, attachShadow: () => ({ appendChild() {}, querySelectorAll: () => [] }) });
  runInNewContext(await source("src/actionGrounder.js"), { window, document: { documentElement: { appendChild() {} }, createElement: element }, location: { href: "https://a.test/", origin: "https://a.test" }, crypto: globalThis.crypto, URL, addEventListener() {}, removeEventListener() {}, innerHeight: 600, innerWidth: 800, setTimeout, clearTimeout, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }), chrome: { runtime: { sendMessage: async () => {} } } });
  const record = more => ({ rid: "r1", tag: "button", type: "button", role: "button", accessibleName: "Delete album", semanticDescriptor: "button: Delete album", destination: "", disabled: false, inActiveLayer: false, ...more });
  const action = { action: "click", rid: "r1", targetName: "Delete album", targetRole: "button", targetTag: "button", targetType: "button" };
  return { G: window.Redactron, node, record, propose: elements => window.Redactron.proposeAction(action, elements, { proposalId: PID }) };
}
describe("grounder", () => {
  it("does not propose a control behind an open dialog", async () => {
    const g = await grounder();
    expect(await g.propose([g.record({ behindModal: true })])).toEqual({ ok: false, reason: "behind_dialog" });
    expect(PAGE_REASONS.behind_dialog).toMatch(/dialog/);
  });
  it("refuses an approved click when a dialog opened over the control meanwhile", async () => {
    const g = await grounder(), { proposal } = await g.propose([g.record()]);
    const result = await g.G.executeProposal(PID, { binding: proposal.binding, refreshSnapshot: async () => ({ snapshot: { elements: [g.record({ behindModal: true })] } }) });
    expect(result).toEqual({ ok: false, executed: false, reason: "behind_dialog" });
    expect(g.node.clicks).toBe(0);
  });
  it("still runs an approved click when nothing is in front", async () => {
    const g = await grounder(), { proposal } = await g.propose([g.record()]);
    const result = await g.G.executeProposal(PID, { binding: proposal.binding, refreshSnapshot: async () => ({ snapshot: { elements: [g.record()] } }) });
    expect(result.ok).toBe(true);
    expect(g.node.clicks).toBe(1);
  });
});

// ---------- the guide: the real service worker over a mocked page ----------
describe("the guide with a dialog in front of the page", () => {
  afterEach(() => vi.unstubAllGlobals());
  const ORIGIN = "https://photos.example.test", c = control(ORIGIN);
  const site = (elements, modal = {}) => ({ start: `${ORIGIN}/albums`, pages: { "/albums": { title: "Albums", headings: ["Albums"], elements, modal: { name: "Back up your photos", elements: [c("r8", "button", "Not now")], ...modal } }, "/albums/new": { title: "Sharing", headings: ["Sharing"], elements: [] } } });
  const sharing = more => c("r1", "link", "Sharing", { go: "/albums/new", ...more });
  const IN_FRONT = /dialog is open in front of the page.*[Cc]lose it.*Resume/;

  it("pauses and says to close the dialog; it does not scroll behind it; Resume then proposes the control", async () => {
    const world = await boot(site([sharing()])), { panel } = await start(world, "open sharing");
    let { final } = await drive(world, panel);
    expect(final.task.state).toBe("PAUSED");
    expect(final.task.steps[0].outcome).toMatch(IN_FRONT);
    expect(world.log.proposals).toEqual([]);
    expect(world.log.tabMessages).not.toContain("SCROLL_VIEW");
    world.state.modal = false;
    panel.send({ type: "RESUME" });
    await waitFor(() => panel.last()?.running, "resumed");
    ({ final } = await drive(world, panel));
    expect(world.log.executed).toEqual(["Sharing"]);
    expect(final.task.state).toBe("COMPLETED");
  });

  it("without a dialog the pause still says what was looked at", async () => {
    const world = await boot(site([], { later: true })), { panel } = await start(world, "open sharing");
    const { final } = await drive(world, panel);
    expect(final.task.steps[0].outcome).toMatch(/looked on this page/);
    expect(world.log.tabMessages).toContain("SCROLL_VIEW");
  });

  it("does not type into a field behind the dialog", async () => {
    const world = await boot(site([c("r1", "textbox", "Album name")])), { panel } = await start(world, "type Summer into Album name, then open sharing");
    const { final } = await drive(world, panel);
    expect(world.log.tabMessages).not.toContain("PROPOSE_ACTION");
    expect(final.task.steps[0].outcome).toMatch(IN_FRONT);
  });

  // The value steps ("Type Summer into album name") pick their field on their own path, before the planner's.
  it("a value's field behind the dialog is not offered, and does not make the step before it look unneeded", async () => {
    const world = await boot(site([c("r1", "textbox", "Album name", { type: "text" })])), { panel } = await start(world, "set the album name to Summer");
    const { final } = await drive(world, panel);
    expect(world.log.tabMessages).not.toContain("PROPOSE_ACTION");
    expect(final.task.steps[0].outcome).toMatch(IN_FRONT);
  });

  it("a value's field that a dialog covers just before the proposal is not offered again", async () => {
    const world = await boot(site([c("r1", "textbox", "Album name", { type: "text", mode: "coveredAtProposal" })], { later: true })), { panel } = await start(world, "set the album name to Summer");
    const { final } = await drive(world, panel);
    expect(world.log.tabMessages.filter(type => type === "PROPOSE_ACTION")).toHaveLength(1);
    expect(final.task.steps[1].outcome).toMatch(IN_FRONT);
  });

  it("does not open the site's menu behind the dialog", async () => {
    const world = await boot(site([c("r1", "button", "Menu")])), { panel } = await start(world, "open sharing");
    await drive(world, panel);
    expect(world.log.tabMessages).not.toContain("PROPOSE_ACTION");
  });

  it("asked how, it says that a dialog is in front, not that the control is missing", async () => {
    const world = await boot(site([sharing()])), { panel } = await start(world, "how do I open sharing?");
    await waitFor(() => panel.last() && !panel.last().running, "explained");
    expect(panel.last().task.steps[0].outcome).toMatch(IN_FRONT);
  });

  it("a dialog that opens just before the proposal is read again, then named", async () => {
    const world = await boot(site([sharing({ mode: "coveredAtProposal" })], { later: true })), { panel } = await start(world, "open sharing");
    const { final } = await drive(world, panel);
    expect(world.log.executed).toEqual([]);
    expect(final.task.steps[0].outcome).toMatch(IN_FRONT);
  });

  it("a dialog that opens after the approval: nothing runs, and the control is still there once it is closed", async () => {
    const world = await boot(site([sharing({ mode: "coveredAtExecution" })], { later: true })), { panel } = await start(world, "open sharing");
    const { final } = await drive(world, panel);
    expect(world.log.executed).toEqual([]);
    expect(final.task.steps[0].outcome).toMatch(IN_FRONT);
    world.state.modal = false;
    panel.send({ type: "RESUME" });
    await waitFor(() => panel.last()?.running, "resumed");
    await drive(world, panel);
    expect(world.log.executed).toEqual(["Sharing"]);
  });

  it("the same for a delete: it is not retried by itself, and the pause names the dialog", async () => {
    const world = await boot(site([c("r1", "button", "Delete album", { mode: "coveredAtExecution" })], { later: true })), { panel } = await start(world, "delete the album");
    const { final } = await drive(world, panel);
    expect(world.log.executed).toEqual([]);
    expect(final.task.state).toBe("PAUSED");
    expect(final.task.steps[0].outcome).toMatch(IN_FRONT);
  });
});

describe("the guide and a dialog's bare Continue", () => {
  afterEach(() => vi.unstubAllGlobals());
  const ORIGIN = "https://photos.example.test", c = control(ORIGIN);
  it("goes on in the dialog its own click opened, whatever that dialog is called", async () => {
    const layout = { inDialog: true, dialogName: "Choose a layout" };
    const world = await boot({ start: `${ORIGIN}/albums`, pages: {
      "/albums": { title: "Albums", headings: ["Albums"], elements: [c("r1", "button", "Create album", { opens: "dialog" }), c("r2", "button", "Not now", layout), c("r3", "button", "Continue", { ...layout, go: "/albums/9" })] },
      "/albums/9": { title: "Album created", headings: ["Album created"], elements: [] }
    } }), { panel } = await start(world, "create an album");
    await drive(world, panel);
    expect(world.log.executed).toEqual(["Create album", "Continue"]);
  });
  it("leaves an unrelated dialog alone on a page it has just come to", async () => {
    const world = await boot({ start: `${ORIGIN}/home`, pages: {
      "/home": { title: "Home", headings: ["Home"], elements: [c("r1", "link", "Albums", { go: "/albums" })] },
      "/albums": { title: "Albums", headings: ["Albums"], elements: [c("r2", "button", "Delete album")], modal: { name: "Back up your photos", elements: [c("r8", "button", "Not now"), c("r9", "button", "Continue")] } }
    } }), { panel } = await start(world, "open albums, then delete the album");
    const { final } = await drive(world, panel);
    expect(world.log.executed).toEqual(["Albums"]);
    expect(world.log.tabMessages.filter(type => type === "PROPOSE_ACTION")).toHaveLength(1);
    expect(final.task.steps[1].outcome).toMatch(/dialog is open in front of the page/);
  });
});

// ---------- planner: a bare "Continue" belongs to its own dialog ----------
describe("a dialog's bare commit button", () => {
  const c = control("https://photos.example.test");
  const pick = (goal, dialogName, completedSteps = []) => {
    const snapshot = { url: "https://photos.example.test/albums", title: "Albums", headings: ["Albums"], modalOpen: true, elements: [c("r5", "button", "Not now", { inActiveLayer: true, dialogName }), c("r6", "button", "Continue", { inActiveLayer: true, dialogName })] };
    const step = planTask(goal).steps.at(-1), phase = getGuidePhase(step.objective, snapshot, completedSteps);
    const found = planStep(snapshot, { phase, objective: step.objective, optional: false, sequence: { completedSteps, pathname: "/albums", phase: phase.phase, targetTopic: phase.targetTopic } });
    return found.rid || null;
  };
  it("is not proposed in a dialog about something else that the guide did not open", () => {
    expect(pick("delete the album", "Back up your photos")).toBeNull();
    expect(pick("rename the summer album", "Back up your photos")).toBeNull();
  });
  it("is proposed when the dialog names the goal's thing, asks without naming anything, or has no name", () => {
    expect(pick("delete the album", "Delete this album?")).toBe("r6");
    expect(pick("delete the album", "Are you sure?")).toBe("r6");
    expect(pick("delete the album", "")).toBe("r6");
  });
  const clicked = (label, pathname) => ({ stepNumber: 1, label, url: `https://photos.example.test${pathname}`, normalizedLabel: label.toLowerCase(), pathname });
  it("is proposed in a dialog that followed the guide's own click on this page", () => {
    expect(pick("delete the album", "Team workspace", [clicked("Delete album", "/albums")])).toBe("r6");
  });
  it("is not proposed when the guide's last click was on another page", () => {
    expect(pick("delete the album", "Team workspace", [clicked("Albums", "/home")])).toBeNull();
    expect(pick("delete the album", "Team workspace", [clicked("More", "/albums"), clicked("Albums", "/home")])).toBeNull();
  });
});
