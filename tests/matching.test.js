// Phase 24: target-matching faults found by held-out set v2 (benchmarks/guidance/holdout-v2.json, scored on the
// unchanged code first). The cases below are written for these tests, not copied from that set.
import { describe, expect, it } from "vitest";
import { getGuidePhase, planStep } from "../src/agentLoop.js";
import { sharesWord } from "../src/semanticFallback.js";

const page = (url, title, controls) => ({
  url, title, headings: [title],
  elements: controls.map(([rid, role, name, place]) => ({ rid, tag: role === "link" ? "a" : "button", type: "", role, accessibleName: name, label: name, text: name, semanticDescriptor: `${role}: ${name}${place ? ` (in ${place})` : ""}`, destination: "" }))
});
const pick = (snapshot, objective) => {
  const phase = getGuidePhase(objective, snapshot, []);
  const plan = planStep(snapshot, { phase, objective, sequence: { completedSteps: [], pathname: new URL(snapshot.url).pathname, phase: phase.phase, targetTopic: phase.targetTopic } });
  return ["click", "fill", "focus"].includes(plan.action) ? plan.rid : plan.action === "disambiguate" ? "choice" : null;
};

describe("a shared opening is not a shared word", () => {
  it("word rule: endings and joined words count, openings do not", () => {
    expect(sharesWord(["booking"], ["book"])).toBe(true);
    expect(sharesWord(["repository"], ["repositories"])).toBe(true);
    expect(sharesWord(["settings"], ["setting"])).toBe(true);
    expect(sharesWord(["signin"], ["sign", "in"])).toBe(true);
    expect(sharesWord(["transactions"], ["transfers"])).toBe(false);
    expect(sharesWord(["cart"], ["gift", "cards"])).toBe(false);
    expect(sharesWord(["invoice"], ["involve"])).toBe(false);
  });
  it("no control is proposed when only letters overlap", () => {
    expect(pick(page("https://a.test/", "Home", [["r1", "link", "Transport", "Header"], ["r2", "link", "Careers", "Footer"]]), "open my transcripts")).toBeNull();
    expect(pick(page("https://a.test/", "Home", [["r1", "link", "Cardholders", "Header"], ["r2", "link", "About", "Footer"]]), "open my cart")).toBeNull();
  });
});

describe("a control that names the goal beats one that only shares its meaning", () => {
  it("'open sent messages' picks Sent, not Inbox (Inbox means messages, Sent names sent)", () => {
    expect(pick(page("https://m.test/", "Mailbox", [["r1", "link", "Inbox", "Folders"], ["r2", "link", "Sent", "Folders"], ["r3", "link", "Drafts", "Folders"]]), "open sent messages")).toBe("r2");
    expect(pick(page("https://m.test/", "Mailbox", [["r1", "link", "Inbox", "Folders"], ["r2", "link", "Spam", "Folders"], ["r3", "link", "Drafts", "Folders"]]), "open spam messages")).toBe("r2");
  });
});

describe("same-named look-alikes", () => {
  it("the one whose place fits the goal wins over one earlier on the page", () => {
    expect(pick(page("https://c.test/team/x", "x", [["r1", "link", "Members", "Organization"], ["r2", "link", "Members", "Project"]]), "open project members")).toBe("r2");
  });
});

describe("account topics live behind Settings", () => {
  const hub = more => page("https://s.test/", "Home", [["r1", "link", "Settings", "Header"], ["r2", "link", "Help", "Footer"], ...more]);
  it("a single Settings link is the way to an account topic nothing on the page names", () => {
    expect(pick(hub([]), "open notification preferences")).toBe("r1");
    expect(pick(hub([]), "open api keys")).toBe("r1");
  });
  it("never for other topics, never over a real match, never between two hubs", () => {
    expect(pick(hub([]), "open the photo gallery")).toBeNull();
    expect(pick(hub([["r3", "link", "API keys", "Header"]]), "open api keys")).toBe("r3");
    expect(pick(hub([["r3", "link", "Account", "Header"]]), "open api keys")).toBeNull();
  });
});
