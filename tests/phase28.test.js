// Phase 28: planner faults that held-out v6 found on live pages (benchmarks/guidance/holdout-v6.json, scored on the
// unchanged Phase 27 code first, results/holdout-v6-before-r3.json). The pages below are written for these tests
// (other sites, other words), not copied from that set.
import { describe, expect, it } from "vitest";
import { planTask } from "../src/taskEngine.js";
import { actionClasses, getGuidePhase, planStep, siteWords } from "../src/agentLoop.js";

const page = (url, title, controls) => ({
  url,
  title,
  headings: [title],
  elements: controls.map(([rid, role, name, destination = ""]) => ({
    rid,
    tag: role === "link" ? "a" : "button",
    type: "",
    role,
    accessibleName: name,
    label: name,
    text: name,
    semanticDescriptor: `${role}: ${name}`,
    destination
  }))
});
const pick = (snapshot, goal) => {
  const objective = planTask(goal).steps[0]?.objective ?? goal;
  const phase = getGuidePhase(objective, snapshot, []);
  const plan = planStep(snapshot, { phase, objective, sequence: { completedSteps: [], pathname: new URL(snapshot.url).pathname, phase: phase.phase, targetTopic: phase.targetTopic } });
  return ["click", "fill", "focus"].includes(plan.action) ? plan.rid : plan.action === "disambiguate" ? "choice" : null;
};

describe("Phase 28: the site's own name is not evidence", () => {
  it("reads the site's name from its address", () => {
    expect([...siteWords("https://docs.zephyr.io/guide")].sort()).toEqual(["zephyr"]);
    expect([...siteWords("https://www.gardening-club.org/")].sort()).toEqual(["club", "gardening", "org"]);
    expect([...siteWords("https://shop.example.co.uk/")].sort()).toEqual(["example"]);
    expect(siteWords("not a url").size).toBe(0);
  });
  const zephyr = page("https://www.zephyr.io/", "Zephyr", [
    ["r1", "link", "Zephyr releases"],
    ["r2", "link", "Why Zephyr"],
    ["r3", "link", "Zephyr community"],
    ["r4", "link", "Zephyr 4.2 notes"],
    ["r5", "link", "Zephyr 4.1 notes"],
    ["r6", "link", "Tutorials"]
  ]);
  it("does not propose a control that shares only the site's name with the goal", () => {
    expect(pick(zephyr, "log in to my zephyr account")).toBeNull();
    expect(pick(zephyr, "file a complaint about zephyr")).toBeNull();
  });
  it("still uses another shared word, and every number the goal names", () => {
    expect(pick(zephyr, "open the zephyr tutorials")).toBe("r6");
    expect(pick(zephyr, "show the docs for zephyr 4.2")).toBe("r4");
    expect(pick(zephyr, "join the zephyr community")).toBe("r3");
  });
  it("counts a site word only when at least three controls carry it", () => {
    const tickets = page("https://tickets.example/", "Events", [
      ["r1", "link", "My tickets"],
      ["r2", "link", "Events"],
      ["r3", "link", "Help"]
    ]);
    expect(pick(tickets, "get a refund for my tickets")).toBe("r1");
  });
  it("does not read a longer goal word as the site's name", () => {
    const news = page("https://news.example/", "News", [
      ["r1", "link", "Newsletter sign-up"],
      ["r2", "link", "News today"],
      ["r3", "link", "World news"],
      ["r4", "link", "Local news"]
    ]);
    expect(pick(news, "subscribe to the newsletter")).toBe("r1");
  });
});

describe("Phase 28: report is a verb only when it leads", () => {
  it("reads report as a verb at the start and as a noun elsewhere", () => {
    expect(actionClasses("Report repository").has("report")).toBe(true);
    expect(actionClasses("Flag comment").has("report")).toBe(true);
    expect(actionClasses("Quarterly report").has("report")).toBe(false);
    expect(actionClasses("Delete report").has("report")).toBe(false);
  });
  it("does not propose Report for a delete goal", () => {
    const snap = page("https://code.example/acme/widget", "acme/widget", [
      ["r1", "link", "Report project"],
      ["r2", "link", "Issues"]
    ]);
    expect(pick(snap, "delete this project")).not.toBe("r1");
  });
});

describe("Phase 28: no added open verb", () => {
  it("plans an open goal by its topic unless the user wrote open", () => {
    const snap = page("https://lantern.example/", "Lantern", [["r1", "link", "Lantern account"]]);
    expect(getGuidePhase("sign in to my lantern account", snap, []).planningGoal).not.toMatch(/^open\b/);
    expect(getGuidePhase("open the lantern account", snap, []).planningGoal).toMatch(/^open\b/);
  });
  it("does not match a control by the added word", () => {
    const snap = page("https://lantern.example/", "Lantern", [
      ["r1", "link", "OpenWeave Foundation"],
      ["r2", "link", "Lantern blog"],
      ["r3", "link", "Lantern docs"],
      ["r4", "link", "Lantern home"]
    ]);
    expect(pick(snap, "sign in to my lantern account")).toBeNull();
  });
});
