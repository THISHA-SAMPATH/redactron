// A dialog that is a plain div: nothing in the markup says so. The only proof is a tinted backdrop as large as the screen
// over most of the page's controls. A transparent one (a menu's click-catcher, a layout box) or an opaque view is not.
import { describe, expect, it } from "vitest";
import { getGuidePhase, planStep } from "../src/agentLoop.js";
import { planTask } from "../src/taskEngine.js";
import { h, read } from "./fixtures/smallDom.js";

const FULL = [0, 0, 1200, 800];
const button = (name, x = 10, y = 10, more = {}, attrs = {}) => h("button", { "aria-label": name, ...attrs }, [], { rect: [x, y, 80, 30], ...more });
const page = () => h("main", {}, [button("New board", 10, 10), button("Delete board", 10, 60), button("Share", 10, 110)], { rect: FULL });
const tint = (children = [], more = {}) => h("div", {}, children, { rect: FULL, zIndex: "5", background: "rgba(0, 0, 0, 0.5)", ...more });
const heading = text => h("h2", {}, [], { rect: [420, 310, 200, 30], text });
const box = (more = {}, children = [heading("Delete Apollo?"), button("Keep", 420, 400), button("Delete", 520, 400)]) => h("div", {}, children, { rect: [400, 300, 400, 200], zIndex: "6", ...more });
const layer = snapshot => snapshot.elements.filter(el => el.inActiveLayer).map(el => el.accessibleName);
const blocks = async (children, inside = ["Keep", "Delete"], behind = ["New board", "Delete board", "Share"]) => {
  const result = await read(children);
  expect(result.snapshot.modalOpen).toBe(true);
  expect(layer(result.snapshot)).toEqual(inside);
  expect(result.behind).toEqual(expect.arrayContaining(behind));
  expect(result.behind).not.toEqual(expect.arrayContaining(inside));
  return result.snapshot;
};
const ignored = async children => {
  const { snapshot, behind } = await read(children);
  expect([snapshot.modalOpen, behind, layer(snapshot)]).toEqual([false, [], []]);
};

describe("a dialog without a role", () => {
  it("next to its backdrop, named by its heading", async () => {
    const snapshot = await blocks([page(), tint(), box()]);
    expect(snapshot.elements.find(el => el.inActiveLayer).dialogName).toBe("Delete Apollo?");
  });
  it("inside its backdrop", () => blocks([page(), tint([box()])]));
  it("in a wrapper with its backdrop", () => blocks([page(), h("div", {}, [tint(), box()], { rect: [0, 0, 0, 0] })]));
  it("before its backdrop in the document", () => blocks([page(), box(), tint()]));
  it("a black backdrop at half opacity", () => blocks([page(), tint([], { background: "rgb(0, 0, 0)", opacity: "0.5" }), box()]));
  it("a drawer at the side", () => blocks([page(), tint(), box({ rect: [900, 0, 300, 800] }, [button("Billing", 920, 20), button("Team", 920, 60)])], ["Billing", "Team"]));
  it("a chat above the backdrop is not taken for it", async () => {
    const chat = () => h("div", {}, [button("Chat", 1100, 740)], { rect: [1080, 720, 120, 80], zIndex: "99" });
    await blocks([page(), tint(), box(), chat()], ["Keep", "Delete"], ["Chat"]);
    await blocks([page(), box(), tint(), chat()], ["Keep", "Delete"], ["Chat"]);
    await blocks([chat(), page(), tint(), box()], ["Keep", "Delete"], ["Chat"]);
  });
  it("a cookie bar is behind it, not in front", () =>
    blocks([page(), h("div", { role: "dialog", "aria-label": "Cookies" }, [button("OK", 20, 720)], { rect: [0, 700, 1200, 100], zIndex: "1" }), tint(), box()], ["Keep", "Delete"], ["OK"]));
  it("one near the top of the screen", () => blocks([page(), tint(), box({ rect: [400, 20, 400, 150] }, [button("Keep", 420, 100), button("Delete", 520, 100)])]));
  it("one that is off the middle both ways", () =>
    blocks([page(), tint(), box({ rect: [200, 200, 260, 120] }, [button("Keep", 220, 270), button("Delete", 320, 270)])]));
  it("in one portal with its backdrop and a chat: the chat is not part of it", () =>
    blocks([page(), h("div", {}, [tint(), box(), h("div", {}, [button("Chat", 1100, 740)], { rect: [1080, 720, 120, 80], zIndex: "9" })], { rect: [0, 0, 0, 0] })], ["Keep", "Delete"], ["Chat"]));
  it("one whose only buttons are wired by script", async () => {
    const { snapshot, behind } = await read([page(), tint(), box({}, [heading("Delete Apollo?"), h("div", {}, [], { rect: [420, 400, 80, 30], text: "Got it", cursor: "pointer" })])]);
    expect(snapshot.modalOpen).toBe(true);
    expect(behind).toEqual(["New board", "Delete board", "Share"]);
    expect(layer(snapshot)).toEqual(["Got it"]);
  });
  it("its close sign is not its name, so a dialog about something else is still noticed", async () => {
    const named = async (lines, buttons) => read([page(), tint(), box({ text: ["×", "Close", ...lines, ...buttons].join("\n") }, [h("span", {}, [], { rect: [760, 310, 20, 20], text: "×", cursor: "pointer" }), ...buttons.map((name, i) => button(name, 420 + i * 100, 400))])]);
    const picked = (snapshot, goal) => {
      const { objective, optional } = planTask(goal).steps.at(-1), phase = getGuidePhase(objective, snapshot, []);
      return planStep(snapshot, { phase, objective, optional, sequence: { completedSteps: [], pathname: "/", phase: phase.phase, targetTopic: phase.targetTopic } }).action;
    };
    const backup = (await named(["Back up your photos"], ["Continue"])).snapshot, reachable = s => ({ ...s, elements: s.elements.filter(el => !el.behindModal) });
    expect(backup.elements.find(el => el.accessibleName === "Continue").dialogName).toBe("Back up your photos");
    expect(picked(reachable(backup), "archive the team")).toBe("unclear");
    const asks = (await named(["Archive this team?"], ["Continue"])).snapshot;
    expect(picked(reachable(asks), "archive the team")).toBe("click");
  });
  it("without a heading it is named by its first line of text", async () => {
    const snapshot = await blocks([page(), tint(), box({ text: "Back up your photos\nKeep\nDelete" }, [button("Keep", 420, 400), button("Delete", 520, 400)])]);
    expect(snapshot.elements.find(el => el.inActiveLayer).dialogName).toBe("Back up your photos");
  });
  it("one that opens over a declared dialog is the one in front, whatever the z-index of its box", () =>
    blocks([page(), h("div", { role: "dialog", "aria-modal": "true", "aria-label": "Settings" }, [button("Rename", 100, 100)], { rect: [50, 50, 900, 700], zIndex: "3" }), h("div", {}, [tint([box({ zIndex: "auto" })], { zIndex: "auto" })], { rect: [0, 0, 0, 0], zIndex: "9" })], ["Keep", "Delete"], ["New board", "Rename"]));
});

describe("what is not one", () => {
  it("a transparent click-catcher behind a menu without a role", () => ignored([page(), tint([], { background: "rgba(0, 0, 0, 0)" }), box()]));
  it("an opaque full-screen view over the old page", () => ignored([page(), tint([button("Back", 420, 400)], { background: "rgb(255, 255, 255)" })]));
  it("a backdrop with nothing to use on it (a loading screen)", () => ignored([page(), tint()]));
  it("a loading screen with a header or a chat above the backdrop", async () => {
    const header = () => h("header", {}, [button("Home", 200, 10), button("Inbox", 300, 10)], { rect: [0, 0, 1200, 50], zIndex: "9" });
    await ignored([page(), header(), tint()]);
    await ignored([header(), page(), tint()]);
    await ignored([page(), tint(), h("div", {}, [button("Chat", 1100, 740)], { rect: [1080, 720, 120, 80], zIndex: "9" })]);
  });
  it("a tint that lets clicks through", () => ignored([page(), tint([], { noPointer: true }), box()]));
  it("a tint behind the page's controls", () => ignored([tint([], { zIndex: "0" }), h("main", {}, page().children, { rect: FULL, zIndex: "2" })]));
  it("a tinted card over a few controls", () => ignored([page(), tint([], { rect: [0, 0, 300, 45] }), box()]));
  it("a backdrop over a small part of the controls", () => {
    const bar = h("nav", {}, ["Home", "Inbox", "Team", "Help"].map((name, i) => button(name, 200 + i * 100, 10)), { rect: [0, 0, 1200, 50], zIndex: "9" });
    return ignored([page(), bar, tint(), box()]);
  });
  it("a tint that a page menu brought along: the menu stays a menu, which blocks nothing", async () => {
    const menu = h("div", { role: "menu" }, [h("div", { role: "menuitem", "aria-label": "Rename" }, [], { rect: [420, 320, 100, 30] })], { rect: [400, 300, 200, 200], zIndex: "8" });
    const { snapshot, behind } = await read([page(), tint(), menu]);
    expect([snapshot.modalOpen, behind, layer(snapshot)]).toEqual([false, [], ["Rename"]]);
    // In a plain wrapper it is still a menu.
    expect((await read([page(), tint(), h("div", {}, [menu], { rect: [390, 290, 220, 220], zIndex: "8" })])).snapshot.modalOpen).toBe(false);
    // Nor is the chat beside it taken for the dialog.
    menu.rect = [900, 10, 200, 100];
    menu.children[0].rect = [920, 20, 100, 30];
    const chat = h("div", {}, [button("Chat", 700, 700)], { rect: [500, 300, 400, 450], zIndex: "9" });
    expect((await read([page(), tint(), menu, chat])).snapshot.modalOpen).toBe(false);
  });
});
