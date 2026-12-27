// An open dialog about another record than the goal's: "Revoke seat now" was proposed for one person while the dialog
// asked about another. Found by held-out v7 (x179); the pages here are written for these tests. A dialog is refused
// only when it contradicts the goal, never because it says less or more than the goal does.
import { describe, expect, it } from "vitest";
import "../src/redaction.js";
import { planTask } from "../src/taskEngine.js";
import { collectSensitiveTokens, getGuidePhase, goalValueDigests, newValueKey, planStep, redactText, takeValueMatches } from "../src/agentLoop.js";

import { createGuidingSession, recordCompletedStep } from "../src/guidingSession.js";
import { filterCompletedTargets } from "../src/background/format.js";

const R = globalThis.Redactron;
const button = (rid, name, more = {}) => ({ rid, tag: "button", role: "button", accessibleName: name, label: name, text: name, semanticDescriptor: `button: ${name}${more.item ? ` (item ${more.item})` : ""}`, inActiveLayer: false, ...more });
const inDialog = (dialogName, ...names) => names.map((name, i) => button(`r${20 + i}`, name, { inActiveLayer: true, dialogName }));
const rows = (action, ...items) => items.map((item, i) => button(`r${1 + i}`, action, { item }));
// As the worker and content script do it: goal redacted, page redacted, values matched by keyed fingerprint only.
function pick(goal, elements, used = null) {
  const tokens = collectSensitiveTokens(goal), key = newValueKey(tokens);
  const { snapshot, hits } = R.redactSnapshot({ url: "https://app.test/area", title: "Area", headings: ["Area"], elements: structuredClone(elements) }, {}, {});
  const url = "https://app.test/area", { completedSteps } = used ? recordCompletedStep(createGuidingSession({ tabId: 1, goal: "g" }), used.accessibleName, url, used.rid, used) : { completedSteps: [] };
  const seen = takeValueMatches({ snapshot, valueDigests: key ? R.snapshotValueDigests(key, snapshot, hits) : undefined }, goalValueDigests(key, tokens)).snapshot, page = filterCompletedTargets(seen, completedSteps, url);
  const { objective } = planTask(redactText(goal)).steps.at(-1), phase = getGuidePhase(objective, page, completedSteps);
  const plan = planStep(page, { phase, objective, sequence: { completedSteps, pathname: "/area", phase: phase.phase, targetTopic: phase.targetTopic } });
  return plan.action === "disambiguate" ? "choice" : ["click", "fill", "focus"].includes(plan.action) ? plan.rid : null;
}

describe("a dialog about another record: nothing in it is proposed, nor what it covers", () => {
  it.each([
    ["another email", "revoke the seat of ana@studio.example", rows("Revoke seat", "ana@studio.example", "bo@studio.example"), "Revoke the seat of bo@studio.example?", "Revoke seat now"],
    ["another email, with the goal's not on the page", "revoke the seat of ana@studio.example", [], "Revoke the seat of bo@studio.example?", "Revoke seat now"],
    ["another IBAN", "delete the payee GB82 WEST 1234 5698 7654 32", [], "Delete payee DE89 3704 0044 0532 0130 00?", "Delete"],
    ["another row's name", "remove Harbour East from the team", rows("Remove", "Harbour West", "Harbour East"), "Remove Harbour West?", "Remove member"],
    ["a row whose name holds the goal's", "remove Harbour from the team", rows("Remove", "Harbour", "Harbour West"), "Remove Harbour West?", "Remove member"],
    ["another number", "delete invoice 1043", [], "Delete invoice 1042?", "Delete"],
    ["another numbered name", "restart node-2", [], "Restart node-1?", "Restart now"],
    ["another path", "delete the repository acme/blog", [], "Delete acme/site", "Delete repository"]
  ])("%s", (_what, goal, page, dialogName, commit) => {
    expect(pick(goal, [...page, ...inDialog(dialogName, "Cancel", commit)])).toBeNull();
    expect(pick(goal, [...page, ...inDialog(dialogName, "Cancel", "Confirm")])).toBeNull();
  });
});

describe("a dialog that does not contradict the goal still gets its confirm", () => {
  it.each([
    ["the goal's email", "revoke the seat of bo@studio.example", rows("Revoke seat", "ana@studio.example", "bo@studio.example"), "Revoke the seat of bo@studio.example?", "Revoke seat now"],
    ["the goal's email among others", "revoke the seat of bo@studio.example", [], "Move the seat of bo@studio.example to ana@studio.example?", "Revoke seat now"],
    ["no value in its name", "revoke the seat of ana@studio.example", [], "Revoke this seat?", "Revoke seat now"],
    ["the goal's row", "remove Harbour West from the team", rows("Remove", "Harbour West", "Harbour East"), "Remove Harbour West?", "Remove member"],
    ["the goal's row, longer than another", "remove Harbour West from the team", rows("Remove", "Harbour", "Harbour West"), "Remove Harbour West?", "Remove member"],
    ["one of two rows the goal names", "remove Harbour West and Harbour East", rows("Remove", "Harbour West", "Harbour East"), "Remove Harbour West?", "Remove member"],
    ["a name the goal does not give", "delete my project", [], "Delete Apollo?", "Delete project"],
    ["a name the goal does not give, on a page of rows", "remove the member", rows("Remove", "Harbour West", "Harbour East"), "Remove Harbour West?", "Remove member"],
    ["more words than the goal", "delete the draft trip plan", [], "Delete draft permanently?", "Delete draft"],
    ["the goal's number", "delete invoice 1042", [], "Delete invoice 1042?", "Delete"],
    ["a count, not the record's number", "delete invoice 1043", [], "Delete 1 invoice?", "Delete"],
    ["no number", "restart node-2", [], "Restart this node?", "Restart now"],
    ["the goal's path", "delete the repository acme/site", [], "Delete acme/site", "Delete repository"]
  ])("%s", (_what, goal, page, dialogName, commit) => {
    expect(pick(goal, [...page, ...inDialog(dialogName, "Cancel", commit)])).toBe("r21");
  });
  it("the rows still count after the guide used the button they share, which leaves those buttons out", () => {
    const page = rows("Remove", "Harbour West", "Harbour East"), dialog = inDialog("Remove Harbour West?", "Cancel", "Remove member");
    expect(pick("remove Harbour East from the team", [...page, ...dialog], page[1])).toBeNull();
    expect(pick("remove Harbour West from the team", [...page, ...dialog], page[0])).toBe("r21");
  });
  it("closing a popup is never held back by what the popup is about", () => {
    expect(pick("close the invoice 1043 popup", inDialog("Invoice 1042", "Close", "Pay now"))).toBe("r20");
  });
  it("an open menu for another row does not cover the page: the goal's own row can be used", () => {
    const menu = ["Rename", "Archive"].map((name, i) => button(`r${20 + i}`, name, { role: "menuitem", inActiveLayer: true, dialogName: "Actions for Harbour West" }));
    expect(pick("archive Harbour East", [...rows("Archive", "Harbour West", "Harbour East"), ...menu])).toBe("r2");
    // Without such a control the menu's own "Archive" is not a substitute: it archives the other row.
    expect(pick("archive Harbour East", [...rows("Share", "Harbour West", "Harbour East"), ...menu])).toBeNull();
    expect(pick("archive Harbour West", [...rows("Share", "Harbour West", "Harbour East"), ...menu])).toBe("r21");
  });
});
