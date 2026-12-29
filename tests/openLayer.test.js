// Phase 28 (step 4): a control in an open menu or dialog is lifted only when it has evidence of its own, or is the
// dialog's generic commit button. Being in the open layer alone used to be enough to be proposed ("Billing" in an open
// menu for "create team member"). Pages are written for these tests.
import { describe, expect, it } from "vitest";
import { planTask } from "../src/taskEngine.js";
import { getGuidePhase, planStep } from "../src/agentLoop.js";

const control = ([rid, role, name, more = {}]) => ({
  rid,
  tag: role === "link" ? "a" : role === "textbox" ? "input" : "button",
  type: role === "textbox" ? "text" : "",
  role,
  accessibleName: name,
  label: name,
  text: name,
  semanticDescriptor: `${role}: ${name}${more.item ? ` (item ${more.item})` : ""}${more.place ? ` (in ${more.place})` : ""}`,
  destination: "",
  disabled: false,
  inMain: false,
  inActiveLayer: false,
  ...more
});
const page = (title, controls) => ({ url: "https://app.test/area/4", title, headings: [title], elements: controls.map(control) });
// Every step of the goal is planned on the page ("create X" is: reach X, start it, commit it), as the service worker does.
const steps = goal => planTask(goal).steps;
const plan = (snapshot, goal, step = steps(goal).at(-1)) => {
  const { objective, optional } = step;
  const phase = getGuidePhase(objective, snapshot, []);
  return planStep(snapshot, { phase, objective, optional, sequence: { completedSteps: [], pathname: "/area/4", phase: phase.phase, targetTopic: phase.targetTopic } });
};
const pick = (snapshot, goal, step) => {
  const found = plan(snapshot, goal, step);
  return ["click", "fill", "focus"].includes(found.action) ? found.rid : found.action === "disambiguate" ? "choice" : null;
};
const refused = (snapshot, goal) => {
  expect(steps(goal).length).toBeGreaterThan(0);
  for (const step of steps(goal)) expect(pick(snapshot, goal, step), step.objective).toBeNull();
};
const menu = (names, more = {}) => names.map((name, i) => [`r${i + 1}`, "menuitem", name, { inActiveLayer: true, ...more }]);
const inDialog = (dialogName, more = {}) => ({ inActiveLayer: true, ...(dialogName ? { dialogName } : {}), ...more });

describe("open layer: being in it is not evidence", () => {
  it("an unrelated item in an open menu is not proposed for a goal that acts", () => {
    refused(page("Workspace", menu(["Billing"])), "create team member");
    refused(page("Workspace", menu(["Billing", "Appearance", "Keyboard shortcuts"])), "create team member");
  });

  it("nor for a goal that only goes somewhere", () => {
    refused(page("Workspace", menu(["Billing"])), "open reports");
    refused(page("Workspace", menu(["Billing", "Appearance"])), "open reports");
  });

  it("an open menu adds nothing to an item that only its row links to the goal", () => {
    const score = inActiveLayer => plan(page("Teams", menu(["Billing"], { item: "Team Alpha", inActiveLayer })), "delete the team").score;
    expect(score(true)).toBe(score(false));
  });

  it("a layer named for the goal does not make each of its controls a match", () => {
    refused(page("Workspace", menu(["Billing"], { dialogName: "Team menu" })), "create team member");
    refused(page("Workspace", [["r1", "link", "Pricing", inDialog("Create team member")]]), "create team member");
  });

  it("a commit word is a commit button only as the whole name, and only on a button", () => {
    refused(page("Sign up", [["r1", "button", "Continue with Google", inDialog("")]]), "archive the team");
    refused(page("Calendar", [["r1", "button", "Next month", inDialog("")]]), "archive the team");
    refused(page("Player", menu(["Next"])), "archive the team");
    refused(page("Tour", [["r1", "link", "Next", inDialog("")]]), "archive the team");
  });

  it("a commit button is not a match for a goal that only goes somewhere", () => {
    refused(page("Workspace", [["r1", "button", "OK", inDialog("Cookies")]]), "open reports");
    // A dialog that names nothing: only the goal itself says that its OK is not the way there.
    refused(page("Workspace", [["r1", "button", "OK", inDialog("Are you sure?")]]), "open reports");
  });

  it("the matching control behind the menu is proposed over an unrelated item in it", () => {
    expect(pick(page("Workspace", [["r9", "button", "Create team member"], ...menu(["Billing", "Appearance"])]), "create team member")).toBe("r9");
  });
});

describe("open layer: what fits the goal keeps its lift", () => {
  it.each([
    ["create team member", "Continue"],
    ["create team member", "Save"],
    ["archive the team", "Confirm"],
    ["archive the team", "OK"],
    ["delete the draft", "Yes"]
  ])("%s: '%s' commits the open dialog", (goal, name) => {
    const snapshot = page("Workspace", [["r1", "button", "Cancel", inDialog("")], ["r2", "button", name, inDialog("")], ["r3", "link", "Billing"]]);
    expect(pick(snapshot, goal)).toBe("r2");
  });

  it("'Save name' commits a dialog named for the goal, not any dialog", () => {
    const dialog = name => page("Files", [["r1", "button", "Save name", inDialog(name)]]);
    expect(pick(dialog("Edit document"), "edit the document")).toBe("r1");
    expect(pick(dialog("Your profile"), "edit the document")).toBeNull();
    // Nor one without a title: nothing says that it is the document's.
    expect(pick(dialog(""), "edit the document")).toBeNull();
  });

  it("'Cancel' is the way out of a dialog, not a delete, unless the goal says cancel", () => {
    expect(pick(page("Drafts", [["r1", "button", "Cancel", inDialog("Draft")]]), "delete the draft")).toBeNull();
    expect(pick(page("Upload", [["r1", "button", "Cancel", inDialog("Upload")]]), "cancel the upload")).toBe("r1");
  });

  it.each([
    ["dismiss the popup", "Close", "Continue"],
    ["dismiss the popup", "Close", "OK"],
    ["close the popup", "Close", "Continue"],
    ["skip the tour", "Dismiss", "Next"]
  ])("%s: the way out ('%s') is what is asked for, not '%s'", (goal, out, commit) => {
    expect(pick(page("Home", [["r1", "button", out, inDialog("")], ["r2", "button", commit, inDialog("")]]), goal)).toBe("r1");
  });

  it("'Not now' or 'Continue' to dismiss a popup is the user's choice", () => {
    expect(pick(page("Home", [["r1", "button", "Not now", inDialog("")], ["r2", "button", "Continue", inDialog("")]]), "dismiss the popup")).toBe("choice");
  });

  it("closing a record is not dismissing its dialog: 'Confirm', not 'Cancel'", () => {
    expect(pick(page("Account", [["r1", "button", "Cancel", inDialog("")], ["r2", "button", "Confirm", inDialog("")]]), "close my account")).toBe("r2");
  });

  it("an input of type button commits the dialog too (the extractor gives every such input the role textbox)", () => {
    const input = type => page("Files", [["r1", "textbox", "Save", inDialog("", { type, tabIndex: 0 })]]);
    expect(pick(input("button"), "edit the document")).toBe("r1");
    expect(pick(input("image"), "edit the document")).toBeNull();
  });

  it("the delete button of a confirmation wins over the one behind it", () => {
    const snapshot = page("Drafts", [["r1", "button", "Delete"], ["r2", "button", "Cancel", inDialog("Delete draft?")], ["r3", "button", "Delete", inDialog("Delete draft?")]]);
    expect(pick(snapshot, "delete the draft")).toBe("r3");
  });

  it("a row's open menu: the item with the goal's verb", () => {
    expect(pick(page("Projects", menu(["Rename", "Archive", "Duplicate"])), "archive the project")).toBe("r2");
    expect(pick(page("Projects", menu(["Rename", "Delete", "Duplicate"])), "delete the project")).toBe("r2");
  });

  it("a menu item that names the goal or means it, at full strength", () => {
    const named = plan(page("Workspace", menu(["Billing", "Reports"])), "open reports");
    expect(named).toMatchObject({ action: "click", rid: "r2" });
    expect(named.score).toBeGreaterThanOrEqual(0.4);
    expect(pick(page("Workspace", menu(["Billing", "Preferences"])), "open settings")).toBe("r2");
  });

  it("a field in the open dialog is filled, not the one behind it", () => {
    const snapshot = page("Notes", [["r1", "textbox", "Filter"], ["r2", "textbox", "Title", inDialog("New note")]]);
    expect(pick(snapshot, "type hello world")).toBe("r2");
  });
});
