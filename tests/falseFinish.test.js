// "Guide finished" with nothing done. A verb the parser did not know was read as "open", and an open step is reached
// once the page (or a dialog) shows the goal's words: "revoke the seat of X" ended at the dialog "Revoke the seat of
// X?". A delete ended at a confirmation whose button is "Yes". An action is finished only by its own click.
import { afterEach, describe, expect, it, vi } from "vitest";
import { intentOf, topicOf } from "../src/goalParser.js";
import { planTask, settleEffect, stepReached } from "../src/taskEngine.js";
import { openGoalReached } from "../src/agentLoop.js";
import * as W from "./fixtures/taskWorld.js";

const intents = goal => planTask(goal).steps.map(step => step.intent);
const shown = (goal, more = {}) => ({ url: "https://a.test/x", title: goal, headings: [goal], elements: [{ rid: "r1", role: "button", accessibleName: "Go", ...more }] });

describe("the goal's own verb", () => {
  it.each(["revoke the seat", "deactivate my account", "uninstall the app", "disconnect the drive", "discard the draft"])("%s ends something", goal => expect(intentOf(goal)).toBe("delete"));
  it.each(["restart the server", "reboot node-2", "publish the survey", "suspend the user", "reset the counter", "approve the request", "assign the ticket", "merge pull request 12", "log out", "please restart the server"])("%s changes something", goal => expect(intentOf(goal)).toBe("edit"));
  it("a verb nobody listed is still an action when it is followed by what it acts on", () => {
    expect(intentOf("frobnicate the seat")).toBe("edit");
    expect(topicOf("frobnicate the seat")).toBe("seat");
  });
  it("a later word is not taken for the verb: revoking an invite does not create one", () => {
    expect(intents("revoke the invite for the designer")).toEqual(["delete"]);
    expect(intents("publish the new post")).toEqual(["edit"]);
    expect(intents("restart the build")).toEqual(["edit"]);
  });
  it.each(["settings", "billing invoices", "password reset", "publish settings page", "open the restart page", "check my balance", "review the invoice", "track my parcel", "continue my application", "contact the seller", "about the team", "all the invoices", "go to my profile", "take me to the settings", "sign in"])("%s still goes somewhere", goal => expect(intentOf(goal)).toBe("open"));
  it("is the topic itself when it needs no object, and names nothing when it only points", () => {
    expect(topicOf("log out")).toBe("log out");
    expect(topicOf("sign out")).toBe("sign out");
    expect(topicOf("translate the page")).toBe("translate");
    for (const goal of ["log out", "sign out", "translate the page", "rate this page"]) expect(planTask(goal).mode, goal).toBe("do");
    for (const goal of ["reset it", "restart this thing", "delete it"]) expect(planTask(goal).mode, goal).toBe("clarify");
  });
  it("is a step of its own after 'and'", () => {
    expect(intents("open the team page and revoke the seat")).toEqual(["open", "delete"]);
  });
});

describe("showing the goal's words does not finish an action", () => {
  it.each(["revoke the seat", "restart the server", "frobnicate the seat", "download the report", "export my contacts", "start the server"])("%s", goal => {
    const step = planTask(goal).steps[0];
    expect(stepReached(step, shown(goal))).toBe(false);
    expect(stepReached(step, shown("Home", { inActiveLayer: true, dialogName: `${goal}?` }))).toBe(false);
  });
  it("it still finishes going somewhere", () => {
    for (const goal of ["open the report", "billing invoices", "password reset"]) expect(stepReached(planTask(goal).steps[0], shown(goal)), goal).toBe(true);
  });
});

describe("an action is finished by its own click", () => {
  const after = (goal, label, page, effect = true) => stepReached({ ...planTask(goal).steps[0], actions: [{ label, pathname: "/x", action: "click", effect }] }, page);
  const quiet = { url: "https://a.test/x", title: "Acme", headings: ["Overview"], elements: [{ rid: "r1", tag: "button", role: "button", accessibleName: "Help" }] };
  const field = { rid: "r2", tag: "input", type: "text", role: "textbox", accessibleName: "Name" };
  it("that changed the page and carries the goal's verb, or confirms", () => {
    expect(after("archive the board", "Archive", quiet)).toBe(true);
    expect(after("archive the board", "Yes", quiet)).toBe(true);
    expect(after("download the report", "Download report", quiet)).toBe(true);
  });
  it("not by a click that changed nothing or did something else", () => {
    expect(after("archive the board", "Archive", quiet, false)).toBe(false);
    expect(after("archive the board", "Board options", quiet)).toBe(false);
    expect(after("archive the board", "Cancel", quiet)).toBe(false);
  });
  it("not while a dialog or menu is open, or the form for it was only opened", () => {
    expect(after("archive the board", "Archive", { ...quiet, elements: [{ rid: "r1", role: "button", accessibleName: "Yes", inActiveLayer: true }] })).toBe(false);
    expect(after("rename the board", "Rename", { ...quiet, elements: [field] })).toBe(false);
    expect(after("archive the board", "Archive", { ...quiet, url: "https://a.test/archive", elements: [field] })).toBe(false);
  });
});

// Whole tasks through the real service worker: a button on the page, then no dialog, a dialog that repeats the verb, or
// a dialog with "Yes".
const c = W.control("https://a.test");
const site = (verb, confirm) => {
  const dialog = { inDialog: true, dialogName: `${verb} the badge?` };
  return {
    start: "https://a.test/x",
    pages: {
      "/x": { title: "Acme", headings: ["Overview"], elements: [c("r1", "button", `${verb} badge`, confirm ? { opens: "dialog" } : { go: "/y" }), c("r9", "link", "Help", { go: "/h" }), ...(confirm ? [c("r2", "button", "Cancel", { ...dialog, go: "/x" }), c("r3", "button", confirm, { ...dialog, go: "/y" })] : [])] },
      "/y": { title: "Acme", headings: ["All good"], elements: [c("r5", "link", "Home", { go: "/x" })] },
      "/h": { title: "Help", headings: ["Help"], elements: [] }
    }
  };
};
describe("whole tasks: every confirmation is asked for, and only then is it finished", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
  const verbs = ["Revoke", "Restart", "Archive", "Delete", "Assign", "Frobnicate"];
  it.each(verbs.flatMap(verb => [[verb, ""], [verb, `${verb} now`], [verb, "Yes"]]).filter(([verb, confirm]) => verb !== "Assign" || confirm))("%s, confirmed by '%s'", async (verb, confirm) => {
    const world = await W.boot(site(verb, confirm)), { panel } = await W.start(world, `${verb.toLowerCase()} the badge`);
    const { final } = await W.drive(world, panel);
    expect(world.log.executed).toEqual([`${verb} badge`, ...(confirm ? [confirm] : [])]);
    expect(final.last).toMatchObject({ kind: "done", code: "GOAL_SEQUENCE_COMPLETE" });
  });
  it("a button that usually opens a form stops for the user when nothing says it worked", async () => {
    const world = await W.boot(site("Assign", "")), { panel } = await W.start(world, "assign the badge");
    const { final } = await W.drive(world, panel);
    expect(world.log.executed).toEqual(["Assign badge"]);
    expect(final.last.kind).toBe("error");
    expect(final.task.state).toBe("PAUSED");
  });
});

// A goal can use a verb no list knows, with no "the" after it. It is still read as a place, so a page or dialog that
// asks about it must not count as being there.
describe("a question about the goal is not its outcome", () => {
  const step = goal => planTask(goal).steps[0];
  const layer = (name, ...buttons) => buttons.map((label, i) => ({ rid: `r${i + 1}`, tag: "button", role: "button", accessibleName: label, inActiveLayer: true, dialogName: name }));
  const at = (elements, title = "Home") => ({ url: "https://a.test/x", title, headings: [], elements });
  it.each(["ban user 12", "promote bo to admin", "void invoice 12", "wipe node-2"])("%s", goal => {
    const verb = goal.split(" ")[0], used = { ...step(goal), actions: [{ label: goal, pathname: "/x", action: "click", effect: true }] };
    for (const page of [at(layer(`${goal}?`, "Cancel", "Yes")), at(layer(goal, "Cancel", verb)), at(layer(goal, "No", "Continue")), at([{ rid: "r1", tag: "button", role: "button", accessibleName: goal }, { rid: "r2", tag: "a", role: "link", accessibleName: "Cancel" }], goal)]) {
      expect(stepReached(step(goal), page)).toBe(false);
      expect(stepReached(used, page)).toBe(false);
      expect(openGoalReached(goal, page, [{ label: goal }])).toBe(false);
    }
  });
  it("a dialog or page that is the place still counts", () => {
    expect(stepReached(step("notification settings"), at(layer("Notification settings", "Cancel", "Save")))).toBe(true);
    expect(stepReached(step("settings"), at([{ rid: "r1", tag: "a", role: "link", accessibleName: "Settings" }], "Settings"))).toBe(true);
    expect(stepReached(step("open the delete dialog"), at(layer("Delete dialog", "Cancel", "Delete")))).toBe(true);
  });
  it("words before the verb do not hide it", () => {
    for (const goal of ["just restart the server", "I need to restart the server", "kindly restart the server", "I would like to restart the server"]) {
      expect(intentOf(goal), goal).toBe("edit");
      expect(topicOf(goal), goal).toBe("server");
    }
  });
  it.each(["stop", "pause", "sync", "duplicate", "clone", "install", "replace", "clear", "activate", "discard"])("'and %s the …' is a step of its own", verb => {
    expect(planTask(`open the server page and ${verb} the server`).steps).toHaveLength(2);
  });
  it("the same words as nouns do not split a goal", () => {
    expect(planTask("open the import and sync settings").steps).toHaveLength(1);
  });
});

describe("a place whose name starts with a word that can be a verb", () => {
  it.each(["install guide", "rate limits", "sync settings", "move history", "connect wallet docs", "merge requests", "deploy logs", "publish guide", "print settings"])("%s is a place", goal => {
    const step = planTask(goal).steps[0];
    expect(step.intent).toBe("open");
    expect(step.risk).toBe("low");
    expect(stepReached(step, shown(goal))).toBe(true);
  });
  it.each(["clear history", "reset settings", "install the guide", "merge pull request 12", "sync my settings", "restart server"])("%s is an action", goal => expect(intentOf(goal)).toBe("edit"));
  it("print my settings is still a print", () => expect(stepReached(planTask("print my settings").steps[0], shown("settings"))).toBe(false));
});

describe("a click that is not yet the action", () => {
  const button = (label, more = {}) => ({ rid: "r1", tag: "button", role: "button", accessibleName: label, ...more });
  const at = (path, elements = [], title = "Acme") => ({ url: `https://a.test${path}`, title, headings: [], elements });
  const after = (goal, labels, page) => stepReached({ ...planTask(goal).steps[0], actions: labels.map(label => ({ label, pathname: "/x", action: "click", effect: true })) }, page);
  it("one more page asks, whatever its button is called", () => {
    expect(after("cancel my subscription", ["Cancel subscription"], at("/plan", [button("Cancel my subscription")]))).toBe(false);
    expect(after("suspend the user", ["Suspend"], at("/sure", [button("Go ahead")], "Suspend this user?"))).toBe(false);
    expect(after("suspend the user", ["Suspend"], at("/suspend"))).toBe(false);
    expect(after("suspend the user", ["Suspend"], at("/x", [button("Yes")]))).toBe(false);
    expect(after("suspend the user", ["Suspend"], at("/users", [button("Suspend", { item: "Bo" })]))).toBe(true);
  });
  it("the button that opens a form or a list of choices", () => {
    expect(after("book a table", ["Book a table"], at("/slots", [button("19:00")]))).toBe(false);
    expect(after("reschedule the meeting", ["Reschedule"], at("/x"))).toBe(false);
    expect(after("reschedule the meeting", ["Reschedule", "Save"], at("/x"))).toBe(true);
    expect(after("reschedule the meeting", ["Reschedule", "Reschedule meeting"], at("/x"))).toBe(true);
    expect(after("reschedule the meeting", ["Reschedule"], at("/x", [], "Meeting updated successfully"))).toBe(true);
  });
  it("a place named after the action, or a way out", () => {
    expect(after("block the user", ["Blocked users"], at("/blocked"))).toBe(false);
    expect(after("delete the file", ["Deleted items"], at("/bin"))).toBe(false);
    expect(after("archive the board", ["Archived"], at("/old"))).toBe(false);
    expect(after("cancel my subscription", ["Cancel subscription", "Cancel"], at("/x"))).toBe(false);
    for (const label of ["Cancel", "Close"]) expect(after("revoke the seat", ["Revoke", label], at("/x")), label).toBe(false);
    expect(after("cancel my subscription", ["Cancel subscription", "Yes"], at("/x"))).toBe(true);
  });
});

describe("a download changes nothing on the page", () => {
  const page = { url: "https://a.test/x", title: "Acme", headings: [], elements: [{ rid: "r1", tag: "button", role: "button", accessibleName: "Download report" }] };
  const clicked = (goal, label) => {
    const task = planTask(goal);
    task.steps[0].actions = [{ label, pathname: "/x", action: "click", before: "", effect: null }];
    const first = settleEffect(task, page).task.steps[0].actions;
    task.steps[0].actions = [{ ...first[0], before: pageOf(task), effect: null }];
    return settleEffect(task, page);
  };
  const pageOf = () => `https://a.test/x||Acme||0|1|`;
  it("its own click is the end of it; another unchanged click is not", () => {
    const done = clicked("download the report", "Download report"), restart = clicked("restart the server", "Restart");
    expect(done.noEffect).toBe(false);
    expect(stepReached(done.task.steps[0], page)).toBe(true);
    expect(restart.noEffect).toBe(true);
    expect(stepReached(restart.task.steps[0], page)).toBe(false);
    expect(clicked("download the report", "Report options").noEffect).toBe(true);
  });
});

describe("whole tasks: downloads, unknown verbs and a banner that was there before", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
  const run = async (pages, goal) => {
    const world = await W.boot({ start: "https://a.test/x", pages }), { panel } = await W.start(world, goal);
    return { world, final: (await W.drive(world, panel)).final };
  };
  it("a download is clicked once and then finished", async () => {
    const { world, final } = await run({ "/x": { title: "Acme", headings: ["Overview"], elements: [c("r1", "button", "Download report"), c("r2", "button", "Download report as CSV"), c("r3", "link", "Help", { go: "/h" })] } }, "download the report");
    expect(world.log.executed).toEqual(["Download report"]);
    expect(final.last.code).toBe("GOAL_SEQUENCE_COMPLETE");
  });
  it("a verb nobody knows is not finished at its own confirmation", async () => {
    const d = { inDialog: true, dialogName: "Ban user 12?" };
    const { world } = await run({ "/x": { title: "Acme", headings: ["Overview"], elements: [c("r1", "button", "Ban user 12", { opens: "dialog" }), c("r2", "button", "Cancel", { ...d, go: "/x" }), c("r3", "button", "Ban user 12 now", { ...d, go: "/y" })] }, "/y": { title: "Acme", headings: ["All good"], elements: [c("r5", "link", "Home", { go: "/x" })] } }, "ban user 12");
    expect(world.log.executed).toEqual(["Ban user 12", "Ban user 12 now"]);
  });
  it.each(["Delete", "Archive"])("%s finishes although a banner stays open", async verb => {
    const banner = (rid, name) => c(rid, "button", name, { inActiveLayer: true, dialogName: "Cookies" });
    const { world, final } = await run({ "/x": { title: "Acme", headings: ["Overview"], elements: [c("r1", "button", `${verb} badge`, { go: "/y" }), banner("r7", "Accept")] }, "/y": { title: "Acme", headings: ["All good"], elements: [c("r5", "link", "Home", { go: "/x" }), banner("r8", "Accept")] } }, `${verb.toLowerCase()} the badge`);
    expect(world.log.executed).toEqual([`${verb} badge`]);
    expect(final.last.code).toBe("GOAL_SEQUENCE_COMPLETE");
  });
});

describe("whole tasks: a delete is not finished by a dead click or by the page that asks", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
  const run = async (pages, goal) => {
    const world = await W.boot({ start: "https://a.test/x", pages }), { panel } = await W.start(world, goal);
    return { world, final: (await W.drive(world, panel)).final };
  };
  const end = { title: "Acme", headings: ["All good"], elements: [c("r5", "link", "Home", { go: "/x" })] };
  it("the click changed nothing", async () => {
    const { world, final } = await run({ "/x": { title: "Acme", headings: ["Overview"], elements: [c("r1", "button", "Delete badge", { go: "/y", mode: "noop" })] }, "/y": end }, "delete the badge");
    expect(world.log.executed).toContain("Delete badge");
    expect(final.last.code).not.toBe("GOAL_SEQUENCE_COMPLETE");
  });
  it("the click behind an open confirmation changed nothing", async () => {
    const d = { inActiveLayer: true, dialogName: "Delete the badge?" };
    const { world, final } = await run({ "/x": { title: "Acme", headings: ["Overview"], elements: [c("r1", "button", "Delete badge", { go: "/y", mode: "noop" }), c("r2", "button", "Cancel", { ...d, go: "/x" }), c("r3", "button", "Yes", { ...d, go: "/y" })] }, "/y": end }, "delete the badge");
    if (!world.log.executed.includes("Yes")) expect(final.last.code).not.toBe("GOAL_SEQUENCE_COMPLETE");
  });
  it.each([["Delete project", "/project/delete", "Project"], ["Yes, I'm sure", "/project/sure", "Are you sure?"], ["Yes, I'm sure", "/project/sure", "Project"]])("the next page asks: '%s' on %s, '%s'", async (button, path, heading) => {
    const { world, final } = await run({ "/x": { title: "Acme", headings: ["Overview"], elements: [c("r1", "button", "Delete project", { go: path })] }, [path]: { title: "Acme", headings: [heading], elements: [c("r2", "button", button, { go: "/y" }), c("r3", "link", "Back", { go: "/x" })] }, "/y": end }, "delete the project");
    if (!world.log.executed.includes(button) || world.log.executed.length < 2) expect(final.last.code).not.toBe("GOAL_SEQUENCE_COMPLETE");
    else expect(world.log.executed).toEqual(["Delete project", button]);
  });
  it("a list that still has Delete buttons on its rows is the end", async () => {
    const { final } = await run({ "/x": { title: "Acme", headings: ["Overview"], elements: [c("r1", "button", "Delete badge", { go: "/y" })] }, "/y": { ...end, elements: [c("r5", "button", "Delete", { item: "Other one" })] } }, "delete the badge");
    expect(final.last.code).toBe("GOAL_SEQUENCE_COMPLETE");
  });
  it("starting a chat ends at its message box", async () => {
    const { world, final } = await run({ "/x": { title: "Acme", headings: ["Overview"], elements: [c("r1", "button", "Start new chat", { go: "/y" })] }, "/y": { title: "Acme", headings: ["Chat"], elements: [{ ...c("r5", "textbox", "Message"), tag: "textarea", type: "" }] } }, "start a new chat");
    expect(world.log.executed).toEqual(["Start new chat"]);
    expect(final.last.code).toBe("GOAL_SEQUENCE_COMPLETE");
  });
});

describe("nouns, commands and joined goals", () => {
  it.each([["orders this month", "orders month"], ["sales this quarter", "sales quarter"], ["messages my team sent", "messages team sent"], ["invoices that are overdue", "invoices are overdue"], ["revenue this year", "revenue year"]])("%s names a place", (goal, topic) => {
    expect(intentOf(goal)).toBe("open");
    expect(topicOf(goal)).toBe(topic);
  });
  it("process the refund, pass the message: still actions", () => {
    for (const goal of ["process the refund", "pass the message"]) expect(intentOf(goal), goal).toBe("edit");
  });
  it.each(["open the server page and frobnicate the server", "open the team page and ban the user", "open the post and share the link"])("%s: two steps", goal => expect(planTask(goal).steps.map(step => step.intent)).toEqual(["open", "edit"]));
  it.each(["open the terms and all the conditions", "open the orders and invoices this month", "open the docs and about the team"])("%s: one step", goal => expect(planTask(goal).steps).toHaveLength(1));
  it("text to type is never cut up", () => {
    expect(planTask("type thanks and hug the dog into the note").steps).toHaveLength(1);
  });
  it.each(["print instructions", "print logs", "print guide"])("%s is a print, not a place", goal => expect(stepReached(planTask(goal).steps[0], shown(goal))).toBe(false));
  it.each(["publish page", "duplicate page"])("%s is an action", goal => expect(intentOf(goal)).toBe("edit"));
});

describe("a create step inside a longer goal", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
  it("ends when its Create button leads to a page with nothing left to fill or confirm", async () => {
    const pages = {
      "/x": { title: "Acme", headings: ["Overview"], elements: [c("r1", "link", "Boards", { go: "/boards" })] },
      "/boards": { title: "Boards", headings: ["Boards"], elements: [c("r2", "button", "Create badge", { go: "/y" })] },
      "/y": { title: "Acme", headings: ["All good"], elements: [c("r5", "link", "Home", { go: "/x" })] }
    };
    const world = await W.boot({ start: "https://a.test/x", pages }), { panel } = await W.start(world, "open boards and create a badge");
    const { final } = await W.drive(world, panel);
    expect(world.log.executed).toEqual(["Boards", "Create badge"]);
    expect(final.task.state).toBe("COMPLETED");
  });
});
