// A dialog's confirm button often has the same name as the button that opened it ("Cancel order"). The guide leaves out
// controls it has already used, by name and path, so it lost that confirm button: the plan became "Keep order", and a
// delete was reported finished with its confirmation still open. Found by held-out v7 (x129, x133, x148); the pages here
// are written for these tests.
import { describe, expect, it } from "vitest";
import { createGuidingSession, recordCompletedStep, settleTerminalStep, wasStepCompleted } from "../src/guidingSession.js";
import { filterCompletedTargets } from "../src/background/format.js";

const URL_ = "https://app.test/bookings";
const el = (rid, accessibleName, more = {}) => ({ rid, tag: "button", role: "button", accessibleName, inActiveLayer: false, ...more });
const clicked = (control, terminalIntent = "delete", session = createGuidingSession({ tabId: 1, goal: "g", targetTopic: "booking", terminalIntent })) => recordCompletedStep(session, control.accessibleName, URL_, control.rid, control);
const left = (session, ...elements) => filterCompletedTargets({ elements }, session.completedSteps, URL_).elements.map(e => e.rid);
const opener = el("r1", "Delete booking"), keep = el("r2", "Keep it", { inActiveLayer: true }), confirm = el("r3", "Delete booking", { inActiveLayer: true });

describe("a confirm button named like its opener", () => {
  it("stays available, and the opener behind the dialog does not", () => {
    expect(left(clicked(opener), opener, keep, confirm)).toEqual(["r2", "r3"]);
  });
  it("the task is not finished while it waits, and is once it was used", () => {
    const opened = clicked(opener);
    const waiting = settleTerminalStep(opened, { elements: [opener, keep, confirm] }, URL_);
    expect(waiting.done).toBe(false);
    const confirmed = clicked(confirm, "delete", waiting.session);
    expect(settleTerminalStep(confirmed, { elements: [opener] }, URL_).done).toBe(true);
  });
  it("stays available when a menu item opened the dialog", () => {
    const item = el("r4", "Delete booking", { role: "menuitem", inActiveLayer: true });
    expect(left(clicked(item), keep, confirm)).toEqual(["r2", "r3"]);
  });
});

describe("a control that was used is still not offered again", () => {
  it("the confirm button itself, also when the dialog is drawn again", () => {
    const session = clicked(confirm);
    expect(left(session, confirm)).toEqual([]);
    expect(left(session, { ...confirm, rid: "r9" })).toEqual([]);
  });
  it("the opener, also when the page is drawn again", () => {
    expect(left(clicked(opener), { ...opener, rid: "r9" })).toEqual([]);
  });
  it("the very same control, when it now counts as part of an open layer", () => {
    expect(left(clicked(opener), { ...opener, inActiveLayer: true })).toEqual([]);
  });
  it("a page control named like one used in a dialog", () => {
    expect(left(clicked(confirm), { ...opener, rid: "r9" })).toEqual([]);
  });
  it("a step recorded without its control matches by name and path, as before", () => {
    const session = recordCompletedStep(createGuidingSession({ tabId: 1, goal: "g" }), "Delete booking", URL_, "r1");
    expect(wasStepCompleted(session.completedSteps, "Delete booking", URL_, confirm)).toBe(true);
  });
});

describe("a menu that stays open beside its confirmation", () => {
  it("does not hide that the confirmation still asks", () => {
    const url = "https://acme.test/orders";
    const item = { rid: "r1", tag: "button", role: "menuitem", accessibleName: "Delete order", inActiveLayer: true };
    const confirm = { rid: "r2", tag: "button", role: "button", accessibleName: "Delete order", inActiveLayer: true, dialogName: "Order 7" };
    const session = createGuidingSession({ tabId: 1, goal: "delete the order", targetTopic: "order", terminalIntent: "delete" });
    const opened = recordCompletedStep(session, "Delete order", url, "r1", item);
    expect(settleTerminalStep(opened, { elements: [item, confirm] }, url).done).toBe(false);
    expect(settleTerminalStep(opened, { elements: [] }, url).done).toBe(true);
  });
});
