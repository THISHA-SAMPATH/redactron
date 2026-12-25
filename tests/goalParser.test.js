// Phase 26: one reader of a goal's words (src/goalParser.js), shared by the task planner, the step planner and the
// fill detector, and the planner faults held-out set v4 found (benchmarks/guidance/holdout-v4.json, scored on the
// unchanged code first). The cases below are written for these tests, not copied from that set.
import { describe, expect, it } from "vitest";
import { intentOf, leadingVerb, topicOf } from "../src/goalParser.js";
import { planTask } from "../src/taskEngine.js";
import { decomposeGoal, getGuidePhase, planStep } from "../src/agentLoop.js";
import { inferModality } from "../src/semanticFallback.js";

const page = (url, title, controls) => ({
  url,
  title,
  headings: [title],
  elements: controls.map(([rid, role, name, place, item]) => ({
    rid,
    tag: role === "link" ? "a" : role === "searchbox" ? "input" : "button",
    type: role === "searchbox" ? "search" : "",
    role,
    accessibleName: name,
    label: name,
    text: name,
    semanticDescriptor: `${role}: ${name}${item ? ` (item ${item})` : ""}${place ? ` (in ${place})` : ""}`,
    ...(item ? { item } : {}),
    destination: ""
  }))
});
const plan = (snapshot, objective, { optional = false } = {}) => {
  const phase = getGuidePhase(objective, snapshot, []);
  return planStep(snapshot, {
    phase,
    objective,
    optional,
    sequence: {
      completedSteps: [],
      pathname: new URL(snapshot.url).pathname,
      phase: phase.phase,
      targetTopic: phase.targetTopic
    }
  });
};
const pick = (snapshot, objective, options) => {
  const p = plan(snapshot, objective, options);
  return ["click", "fill", "focus"].includes(p.action) ? p.rid : p.action === "disambiguate" ? "choice" : null;
};

describe("one goal parser", () => {
  it("the clause's own verb decides, and a noun that looks like a verb does not", () => {
    expect(intentOf("upload my resume")).toBe("create");
    expect(intentOf("attach my cover letter and upload the resume")).toBe("create");
    expect(intentOf("resume the episode")).toBe("play");
    expect(intentOf("resume my application")).toBe("open");
    expect(intentOf("cancel my membership")).toBe("delete");
    expect(intentOf("unfollow this page")).toBe("delete");
    expect(intentOf("turn off notifications")).toBe("edit");
    expect(intentOf("enable dark theme")).toBe("edit");
    expect(intentOf("download the report")).toBe("open");
    expect(intentOf("export my contacts")).toBe("open");
    expect(leadingVerb("print the label")?.word).toBe("print");
  });
  it("a position in a list is not part of what is named", () => {
    expect(topicOf("delete the third draft")).toBe("draft");
    expect(topicOf("cancel the last booking")).toBe("booking");
    expect(topicOf("open the 2nd invoice")).toBe("invoice");
    expect(decomposeGoal("delete the third draft").targetTopic).toBe("draft");
  });
  it("only the form-creating verbs become reach, open and commit steps", () => {
    const follow = planTask("follow this artist");
    expect(follow.steps.map(s => s.intent)).toEqual(["create"]);
    expect(follow.steps[0].objective).toBe("follow this artist");
    expect(follow.steps[0].risk).toBe("consequential");
    expect(planTask("create a workspace").steps.map(s => s.intent)).toEqual(["open", "start", "commit"]);
  });
  it("a getting verb starts its own step and keeps its word", () => {
    const task = planTask("open the account page and export my history");
    expect(task.steps.map(s => s.intent)).toEqual(["open", "open"]);
    expect(task.steps[1].objective).toBe("export my history");
    expect(planTask("download it").mode).toBe("clarify");
  });
  it("the step planner and the fill detector read the verb as the task planner does", () => {
    expect(decomposeGoal("search for close account").terminalIntent).toBe("fill");
    expect(decomposeGoal("upload my resume").terminalIntent).toBe("create");
    expect(decomposeGoal("read the guide about how to create a team").terminalIntent).toBe("open");
    expect(inferModality("find the search settings").action).toBe("click");
    expect(inferModality("search for blue lamps")).toMatchObject({ action: "fill", intent: "search", value: "blue lamps" });
    expect(inferModality("put hello in the note")).toMatchObject({ action: "fill", value: "hello in the note" });
  });
});

describe("search as a click, and no search fallback for changes", () => {
  it("a page with no field to type in: its Search control is clicked, and only that", () => {
    const buttons = page("https://rail.test/", "Rail", [
      ["r1", "link", "My tickets", "Header"],
      ["r2", "button", "Search trains", "Journey planner"]
    ]);
    expect(pick(buttons, "search trains to Leeds")).toBe("r2");
    const none = page("https://rail.test/", "Rail", [
      ["r1", "link", "My tickets", "Header"],
      ["r2", "link", "Become a member", "Footer"]
    ]);
    expect(pick(none, "search for a seat")).toBeNull();
  });
  it("with a field to type in, a search is still typed", () => {
    const field = page("https://rail.test/", "Rail", [
      ["r1", "button", "Search", "Header"],
      ["r2", "searchbox", "Search stations", "Header"]
    ]);
    expect(plan(field, "search for Leeds")).toMatchObject({ action: "fill", rid: "r2", value: "Leeds" });
  });
  it("create, edit and delete steps never fall back to typing their topic into search", () => {
    const home = page("https://notes.test/", "Home", [
      ["r1", "searchbox", "Search", "Header"],
      ["r2", "link", "Home", "Sidebar"]
    ]);
    expect(pick(home, "create a notebook")).toBeNull();
    expect(pick(home, "delete my old notebook")).toBeNull();
    expect(pick(home, "edit my notebook title")).toBeNull();
    expect(plan(home, "notebook recipes")).toMatchObject({ action: "fill", rid: "r1" });
  });
  it("an optional step that only reaches an area does not search", () => {
    const home = page("https://notes.test/", "Home", [
      ["r1", "searchbox", "Search", "Header"],
      ["r2", "link", "Home", "Sidebar"]
    ]);
    expect(pick(home, "open notebooks", { optional: true })).toBeNull();
    expect(pick(home, "open notebooks")).toBe("r1");
  });
});

describe("rows the goal does not name", () => {
  it("same-named controls in rows the goal does not name stay the user's choice", () => {
    const list = page("https://mail.test/drafts", "Drafts", [
      ["r1", "button", "Delete", "Drafts", "Quarterly numbers"],
      ["r2", "button", "Delete", "Drafts", "Hi"],
      ["r3", "link", "Inbox", "Navigation"]
    ]);
    const p = plan(list, "delete the first draft");
    expect(p.action).toBe("disambiguate");
    expect(p.candidates.map(c => c.rid).sort()).toEqual(["r1", "r2"]);
  });
  it("a row the goal names still decides", () => {
    const list = page("https://mail.test/drafts", "Drafts", [
      ["r1", "button", "Delete", "Drafts", "Quarterly numbers"],
      ["r2", "button", "Delete", "Drafts", "Hi"]
    ]);
    expect(pick(list, "delete the quarterly numbers draft")).toBe("r1");
  });
});
