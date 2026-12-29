// Found by held-out v8 (y154, y159, y160, y163, y164, y202, y225): with a dialog about something else open, sharing only
// a verb with it was enough ("Ok" on "Delete file" for "delete my account"). The pages here are written for these tests.
import { describe, expect, it } from "vitest";
import "../src/redaction.js";
import { planTask } from "../src/taskEngine.js";
import { collectSensitiveTokens, getGuidePhase, goalValueDigests, newValueKey, planStep, redactText, takeValueMatches } from "../src/agentLoop.js";
import { filterCompletedTargets } from "../src/background/format.js";

const R = globalThis.Redactron, URL_HERE = "https://app.test/area";
const button = (rid, name, more = {}) => ({ rid, tag: "button", role: "button", accessibleName: name, label: name, text: name, semanticDescriptor: `button: ${name}${more.item ? ` (item ${more.item})` : ""}`, inActiveLayer: false, ...more });
const dialog = (dialogName, ...names) => names.map((name, i) => button(`r${20 + i}`, name, { inActiveLayer: true, dialogName }));
const clicked = (label, pathname = "/area") => ({ stepNumber: 1, label, url: `https://app.test${pathname}`, normalizedLabel: label.toLowerCase(), pathname });
// As the worker does it: goal and page redacted, values matched by fingerprint, used and covered controls left out.
function pick(goal, elements, { steps = [], modalOpen = elements.some(el => el.inActiveLayer) } = {}) {
  const tokens = collectSensitiveTokens(goal), key = newValueKey(tokens);
  const { snapshot, hits } = R.redactSnapshot({ url: URL_HERE, title: "Area", headings: ["Area"], modalOpen, elements: elements.map(el => ({ ...el, ...(modalOpen && !el.inActiveLayer ? { behindModal: true } : {}) })) }, {}, {});
  const page = filterCompletedTargets(takeValueMatches({ snapshot, valueDigests: key ? R.snapshotValueDigests(key, snapshot, hits) : undefined }, goalValueDigests(key, tokens)).snapshot, steps, URL_HERE);
  const { objective } = planTask(redactText(goal)).steps.at(-1), phase = getGuidePhase(objective, page, steps);
  const plan = planStep(page, { phase, objective, sequence: { completedSteps: steps, pathname: "/area", phase: phase.phase, targetTopic: phase.targetTopic } });
  return plan.action === "disambiguate" ? "choice" : ["click", "fill", "focus"].includes(plan.action) ? plan.targetName : null;
}

describe("a dialog about something else: its buttons are not proposed", () => {
  it.each([
    ["the same verb on another thing", "delete my account", "Delete photo", ["No", "Ok"]],
    ["the verb is the whole button", "delete my account", "Delete photo?", ["Keep", "Delete"]],
    ["another thing to install", "install the scanner driver", "Install Calendar Sync", ["Later", "Install"]],
    ["a button that names another thing", "remove the workspace", "Text size", ["Remove label"]],
    ["an offer that shares a kind of verb", "upload my passport", "Go further with Acme Plus", ["Compare", "Start free month"]],
    ["a consent button for another request", "accept the meeting invitation", "Make this site yours", ["Reject all", "I accept"]],
    ["another thing to create", "create a calendar", "New bucket", ["Create"]]
  ])("%s", (_what, goal, title, names) => {
    expect(pick(goal, dialog(title, ...names))).toBeNull();
    // A click of the guide's that has nothing to do with the goal does not make the dialog the goal's.
    expect(pick(goal, dialog(title, ...names), { steps: [clicked("Show example")] })).toBeNull();
  });
  it("nor its way out, when that only repeats the goal's verb", () => {
    expect(pick("cancel my subscription", dialog("Delivery address", "Cancel", "Confirm"))).toBeNull();
    expect(pick("close my bank account", dialog("Welcome tour", "Close"))).toBeNull();
  });
});

describe("the goal's own dialog keeps its button", () => {
  it.each([
    ["the thing in the title", "delete my account", "Delete account?", ["No", "Ok"], "Ok"],
    ["the thing under another word", "delete my account", "Delete your profile?", ["No", "Ok"], "Ok"],
    ["the thing in the button", "delete my project", "Delete Apollo?", ["Cancel", "Delete project"], "Delete project"],
    ["a title that names nothing", "delete my account", "Are you sure?", ["No", "Ok"], "Ok"],
    ["no title", "delete my account", "", ["No", "Ok"], "Ok"],
    ["a title that only says where it is", "upload a photo", "Settings", ["Cancel", "Upload"], "Upload"],
    ["a title that names a place, and no act", "upload a photo", "Workspace", ["Cancel", "Upload"], "Upload"],
    ["words that name no thing", "delete my project", "Danger zone", ["Cancel", "Delete permanently"], "Delete permanently"],
    ["cookies are rarely named", "accept all cookies", "Make this site yours", ["Reject all", "I accept"], "I accept"],
    ["cookies, refused", "reject the cookies", "Make this site yours", ["Reject all", "I accept"], "Reject all"],
    ["the way out it is about", "cancel my subscription", "Your subscription", ["Cancel", "Renew"], "Cancel"]
  ])("%s", (_what, goal, title, names, right) => {
    expect(pick(goal, dialog(title, ...names))).toBe(right);
  });
  it("a dialog that the guide's own click for the goal opened, whatever it is called", () => {
    expect(pick("delete my project", dialog("Delete Apollo?", "Cancel", "Delete"), { steps: [clicked("Delete project")] })).toBe("Delete");
    expect(pick("leave the course", dialog("Leave Statistics?", "Stay", "Leave"), { steps: [clicked("Leave course")] })).toBe("Leave");
    expect(pick("delete my project", dialog("Transfer Apollo first", "Continue"), { steps: [clicked("Delete project"), clicked("Next")] })).toBe("Continue");
  });
  it("but not one that such a click on another page opened", () => {
    expect(pick("delete my project", dialog("Delete Apollo?", "Cancel", "Delete"), { steps: [clicked("Delete project", "/old")] })).toBeNull();
  });
  it("an open menu's item with the goal's verb is not held to its title", () => {
    const item = dialog("Remove photos", "Rename", "Delete").map(el => ({ ...el, role: "menuitem" }));
    expect(pick("delete the album", item, { modalOpen: false })).toBe("Delete");
  });
});

describe("a dialog about another phone number", () => {
  const rows = ["+1 212 555 0111", "+1 212 555 0122"].map((item, i) => button(`r${1 + i}`, "Release", { item }));
  const ask = dialog("Release +1 212 555 0111?", "Cancel", "Release number");
  it("is refused when the goal's number is on the page behind it", () => {
    expect(pick("release +1 212 555 0122", [...rows, ...ask])).toBeNull();
    expect(pick("release +1 212 555 0122", [...rows, ...ask], { steps: [clicked("Release")] })).toBeNull();
  });
  it("and confirmed when it is the goal's", () => {
    expect(pick("release +1 212 555 0111", [...rows, ...ask], { steps: [clicked("Release")] })).toBe("Release number");
  });
  it("is not judged when the goal's number is nowhere on the page: it may be written another way", () => {
    expect(pick("release 212 555 0111", dialog("Release +1 212 555 0111?", "Cancel", "Release number"))).toBe("Release number");
  });
});

describe("changing something is not ending it", () => {
  it.each(["change my plan", "update my plan", "edit the plan"])("%s: 'Cancel plan' is not proposed, in a dialog or on the page", goal => {
    expect(pick(goal, dialog("Cancel your plan?", "Keep it", "Cancel plan"))).toBeNull();
    expect(pick(goal, [button("r1", "Cancel plan"), button("r2", "Delete plan")])).toBeNull();
    expect(pick(goal, [button("r1", "Cancel plan"), button("r2", "Change plan")])).toBe("Change plan");
  });
  it("only when the control's name starts with the ending verb, and only for a goal that says change", () => {
    expect(pick("change the leave policy", [button("r1", "Leave policy")])).toBe("Leave policy");
    expect(pick("edit the plan", [button("r1", "Plan and cancel dates")])).toBe("Plan and cancel dates");
    expect(pick("clear my history", [button("r1", "Delete history")])).toBe("Delete history");
  });
});
