// Dialogs that do not say aria-modal="true". One is an open layer when it blocks the page (a backdrop over the page's
// controls, or a page made inert or hidden from assistive technology) or when an expanded button points to it. Only the
// first kind blocks what is behind it: a popover or a cookie bar must not stop the guide.
import { describe, expect, it } from "vitest";
import { getGuidePhase, planStep } from "../src/agentLoop.js";
import { planTask } from "../src/taskEngine.js";
import { h, read } from "./fixtures/smallDom.js";

const button = (name, more, attrs = {}) => h("button", { "aria-label": name, ...attrs }, [], more);
const page = (attrs = {}, extra = []) => h("main", attrs, [button("New board", { rect: [10, 10, 100, 30] }), button("Delete board", { rect: [10, 60, 100, 30] }), ...extra], { rect: [0, 0, 1200, 800] });
const backdrop = (more = {}) => h("div", {}, [], { rect: [0, 0, 1200, 800], zIndex: "5", ...more });
const box = (attrs, more = {}, children = [button("Keep", { rect: [420, 400, 80, 30] }), button("Delete", { rect: [520, 400, 80, 30] })]) =>
  h("div", { role: "dialog", "aria-label": "Delete Apollo?", ...attrs }, children, { rect: [400, 300, 400, 200], zIndex: "6", ...more });
const inLayer = snapshot => snapshot.elements.filter(el => el.inActiveLayer).map(el => el.accessibleName);
const blocks = async (children, behindNames = ["New board", "Delete board"]) => {
  const { snapshot, behind } = await read(children);
  expect(snapshot.modalOpen).toBe(true);
  expect(behind).toEqual(behindNames);
  expect(inLayer(snapshot)).toEqual(["Keep", "Delete"]);
  expect(snapshot.elements.find(el => el.inActiveLayer).dialogName).toBe("Delete Apollo?");
};
const notALayer = async children => {
  const { snapshot, behind } = await read(children);
  expect(snapshot.modalOpen).toBe(false);
  expect(behind).toEqual([]);
  expect(inLayer(snapshot)).toEqual([]);
};
const opener = (attrs = {}) => button("Options", { rect: [10, 110, 100, 30] }, { "aria-expanded": "true", "aria-controls": "x pop", ...attrs });

describe("a dialog that blocks the page", () => {
  it("alertdialog with aria-modal", () => blocks([page(), box({ role: "alertdialog", "aria-modal": "true" })]));
  it("a backdrop over the page's controls", () => blocks([page(), backdrop(), box({})]));
  it("the same for alertdialog", () => blocks([page(), backdrop(), box({ role: "alertdialog" })]));
  it("a backdrop that wraps the dialog", () => blocks([page(), h("div", {}, [box({})], { rect: [0, 0, 1200, 800], zIndex: "5" })]));
  it("a dialog that fills the screen", () => blocks([page(), box({}, { rect: [0, 0, 1200, 800] })]));
  it("the page is inert", () => blocks([page({ inert: "" }), box({})]));
  it("the page is hidden from assistive technology", () => blocks([page({ "aria-hidden": "true" }), box({})], []));
  it("a chat button above the backdrop does not hide that the page is blocked", () =>
    blocks([page(), backdrop(), box({}), button("Chat", { rect: [1100, 740, 60, 30], zIndex: "9" })], ["New board", "Delete board", "Chat"]));
  it("a dialog whose own box has no height is open when its controls show", () => blocks([page(), box({ "aria-modal": "true" }, { rect: [0, 0, 1200, 0] })]));
});

describe("a dialog that blocks nothing", () => {
  it("a cookie bar is not taken for the open dialog", () => notALayer([page(), box({}, { rect: [0, 700, 1200, 100] })]));
  it("nor one on a page with a full-screen canvas under its controls", () =>
    notALayer([h("canvas", {}, [], { rect: [0, 0, 1200, 800] }), page({}, []), box({})]));
  it("nor in an app whose shell fills the screen", () => notALayer([h("div", {}, [page(), box({})], { rect: [0, 0, 1200, 800], zIndex: "1" })]));
  it("nor when that shell shows through controls that take no pointer (disabled buttons in many style sheets)", () =>
    notALayer([h("div", {}, [button("New board", { noPointer: true }), button("Delete board", { noPointer: true }), box({})], { rect: [0, 0, 1200, 800] })]));
  it("nor when a toast in a full-screen wrapper that lets clicks through (Redactron's own panel is one) lies over the controls", () =>
    notALayer([page(), h("div", {}, [h("div", {}, [], { rect: [0, 0, 300, 120] })], { rect: [0, 0, 1200, 800], zIndex: "9", noPointer: true }), box({})]));
  it("nor one that happens to lie over the only control", () =>
    notALayer([button("New board", { rect: [500, 350, 100, 30] }), box({})]));
  it("nor when a few hidden copies are on the page", () =>
    notALayer([page(), h("div", { "aria-hidden": "true" }, [button("Slide 2"), button("Slide 3"), button("Slide 4")]), box({})]));
  it("a closed one that is still in the document is not open", () => notALayer([page(), backdrop({ hidden: true }), box({ "aria-modal": "true" }, { hidden: true }, [button("Keep", { hidden: true })])]));
  it("one with no height and no control showing is not open", () => notALayer([page(), box({ "aria-modal": "true" }, { rect: [0, 0, 1200, 0] }, [])]));
});

describe("which dialog blocks the page", () => {
  const bar = zIndex => h("div", { role: "dialog", "aria-label": "Cookies" }, [button("OK", { rect: [20, 720, 60, 30] })], { rect: [0, 700, 1200, 100], zIndex });
  const catcher = () => h("div", {}, [], { rect: [0, 0, 1200, 800], zIndex: "7" });
  it("the one that came with the backdrop, not a bar or chat above it", async () => {
    for (const zIndex of ["1", "99"]) for (const first of [true, false]) {
      const { snapshot, behind } = await read([page(), ...(first ? [bar(zIndex)] : []), backdrop(), box({}), ...(first ? [] : [bar(zIndex)])]);
      expect(inLayer(snapshot), zIndex).toEqual(["Keep", "Delete"]);
      expect(behind, zIndex).toEqual(expect.arrayContaining(["New board", "Delete board", "OK"]));
    }
  });
  it("a dialog without a role is missed, but a cookie bar is not taken for it", async () => {
    const plain = () => h("div", {}, [button("Yes", { rect: [420, 400, 80, 30] })], { rect: [400, 300, 400, 200], zIndex: "6" });
    for (const zIndex of ["1", "99"]) await notALayer([page(), bar(zIndex), backdrop(), plain()]);
  });
  it("a cookie bar right after the backdrop: not when it lies under it, nor when the backdrop is a declared dialog's", async () => {
    await notALayer([page(), backdrop(), bar("1")]);
    const { snapshot } = await read([page({}, [button("Share", { rect: [10, 110, 100, 30] }), button("Export", { rect: [10, 160, 100, 30] })]), backdrop(), bar("99"), box({ "aria-modal": "true" })]);
    expect(inLayer(snapshot)).toEqual(["Keep", "Delete"]);
  });
  it("a full-screen view with controls of its own over the old page is the page, not a backdrop", () =>
    notALayer([page(), h("section", {}, [button("Back", { rect: [600, 60, 80, 30] })], { rect: [0, 0, 1200, 800], zIndex: "5" }), bar("9")]));
  it("a page menu with a click-catcher is not a cookie bar's backdrop", async () => {
    for (const zIndex of ["1", "99"]) {
      const menu = h("div", { role: "menu" }, [h("div", { role: "menuitem", "aria-label": "Rename" }, [], { rect: [20, 200, 100, 30] })], { rect: [10, 190, 200, 200], zIndex: "8" });
      const { snapshot, behind } = await read([page(), catcher(), bar(zIndex), menu]);
      expect(snapshot.modalOpen, zIndex).toBe(false);
      expect(behind).toEqual([]);
    }
  });
  it("a list opened from the dialog, with its own click-catcher, leaves the dialog in front", async () => {
    const pick = button("Owner", { rect: [420, 350, 80, 30] }, { "aria-controls": "owners", "aria-expanded": "true" });
    const list = h("div", { role: "listbox", id: "owners" }, [h("div", { role: "option", tabindex: "0", "aria-label": "Ana" }, [], { rect: [420, 390, 80, 30] })], { rect: [420, 380, 200, 100], zIndex: "8" });
    const { snapshot, behind } = await read([page(), backdrop(), box({}, {}, [pick]), catcher(), list]);
    expect(snapshot.modalOpen).toBe(true);
    expect(behind).toEqual(["New board", "Delete board"]);
  });
  it("<dialog> opened with show() over a backdrop blocks the page", () =>
    blocks([page(), backdrop(), h("dialog", { open: "", "aria-label": "Delete Apollo?" }, [button("Keep", { rect: [420, 400, 80, 30] }), button("Delete", { rect: [520, 400, 80, 30] })], { rect: [400, 300, 400, 200], zIndex: "6" })]));
});

describe("a dialog that an expanded button points to", () => {
  it("is the open layer, and the page stays usable", async () => {
    const { snapshot, behind } = await read([page({}, [opener()]), box({ id: "pop" })]);
    expect(inLayer(snapshot)).toEqual(["Keep", "Delete"]);
    expect(snapshot.modalOpen).toBe(false);
    expect(behind).toEqual([]);
  });
  it("not when the button is collapsed or points elsewhere", async () => {
    await notALayer([page({}, [opener({ "aria-expanded": "false" })]), box({ id: "pop" })]);
    await notALayer([page({}, [opener({ "aria-controls": "other" })]), box({ id: "pop" })]);
  });
  it("does not win over a dialog that blocks the page, even with a higher z-index", async () => {
    const chat = h("div", { role: "dialog", id: "pop", "aria-label": "Chat" }, [button("Send", { rect: [1000, 700, 60, 30] })], { rect: [900, 500, 300, 300], zIndex: "99" });
    const { snapshot, behind } = await read([page({}, [opener()]), backdrop(), box({ "aria-modal": "true" }), chat]);
    expect(inLayer(snapshot)).toEqual(["Keep", "Delete"]);
    expect(behind).toContain("Send");
  });
  it("a confirmation with its own backdrop over a declared dialog is the one in front", async () => {
    const settings = h("div", { role: "dialog", "aria-modal": "true", "aria-label": "Settings" }, [button("Rename", { rect: [100, 100, 80, 30] })], { rect: [50, 50, 900, 700], zIndex: "3" });
    const { snapshot, behind } = await read([page(), settings, backdrop(), box({ role: "alertdialog" })]);
    expect(inLayer(snapshot)).toEqual(["Keep", "Delete"]);
    expect(behind).toEqual(["New board", "Delete board", "Rename"]);
  });
  it("opened from the blocking dialog, it is reachable", async () => {
    const pop = h("div", { role: "dialog", id: "pop", "aria-label": "Pick a date" }, [button("May 4", { rect: [600, 550, 60, 30] })], { rect: [550, 500, 300, 200], zIndex: "8" });
    const { snapshot, behind } = await read([page(), backdrop(), box({ "aria-modal": "true" }, {}, [opener()]), pop]);
    expect(behind).toEqual(["New board", "Delete board"]);
    expect(inLayer(snapshot)).toEqual(["May 4"]);
  });
});

describe("planning with a popover about another record", () => {
  const el = (rid, name, more = {}) => ({ rid, tag: "button", type: "", role: "button", accessibleName: name, label: name, text: name, semanticDescriptor: `button: ${name}`, destination: "", disabled: false, inMain: true, inActiveLayer: false, ...more });
  const pick = modalOpen => {
    const elements = [el("r1", "Remove member", { item: "Studio South" }), el("r2", "Remove member", { item: "Studio North" }), el("r3", "Remove member", { inActiveLayer: true, dialogName: "Remove Studio North?" })];
    const snapshot = { url: "https://app.test/team", title: "Members", headings: ["Members"], modalOpen, elements };
    const { objective, optional } = planTask("remove the member Studio South").steps.at(-1), phase = getGuidePhase(objective, snapshot, []);
    return planStep(snapshot, { phase, objective, optional, sequence: { completedSteps: [], pathname: "/team", phase: phase.phase, targetTopic: phase.targetTopic } });
  };
  it("leaves out only the popover's own controls; a dialog that blocks the page still stops the plan", () => {
    expect(pick(false).rid).toBe("r1");
    expect(pick(true).action).toBe("unclear");
  });
  it("an unnamed popover's Continue is not the goal's, unless it followed the guide's click; an unnamed dialog's is", () => {
    const run = modalOpen => {
      const snapshot = { url: "https://app.test/team", title: "Members", headings: ["Members"], modalOpen, elements: [el("r1", "Continue", { inActiveLayer: true })] };
      const { objective, optional } = planTask("archive the team").steps.at(-1), phase = getGuidePhase(objective, snapshot, []);
      return planStep(snapshot, { phase, objective, optional, sequence: { completedSteps: [], pathname: "/team", phase: phase.phase, targetTopic: phase.targetTopic } });
    };
    expect(run(false).action).toBe("unclear");
    expect(run(true).rid).toBe("r1");
  });
});
