// Phase 25: what the engine does with the richer page model (src/pageStateExtractor.js; read in a real browser by
// tests/e2e/pageModel.spec.mjs): state changes count as an effect, a hash route and an open dialog's name are where the
// user is, and same-named controls are chosen, or offered, by the row they belong to.
import { describe, expect, it } from "vitest";
import { pageFingerprint, topicShown } from "../src/taskEngine.js";
import { getGuidePhase, planStep, validateDisambiguation } from "../src/agentLoop.js";

const el = (rid, name, more = {}) => ({
  rid,
  tag: "button",
  type: "button",
  role: "button",
  accessibleName: name,
  label: name,
  text: name,
  semanticDescriptor: `button: ${name}${more.item ? ` (item ${more.item})` : ""} (in Documents)`,
  destination: "",
  disabled: false,
  inMain: true,
  inActiveLayer: false,
  state: {},
  position: { w: 80, h: 30 },
  ...more
});
const page = (elements, more = {}) => ({ url: "https://docs.test/app", title: "Documents", headings: ["Documents"], elements, ...more });
function plan(objective, snapshot) {
  const phase = getGuidePhase(objective, snapshot, []);
  return planStep(snapshot, { phase, objective, sequence: { completedSteps: [], pathname: "/app", phase: phase.phase, targetTopic: phase.targetTopic } });
}

describe("effect: a change of control state is a change of the page", () => {
  const tabs = (files, shared) => page([el("r1", "Files", { role: "tab", state: { selected: files } }), el("r2", "Shared", { role: "tab", state: { selected: shared } })]);
  it("switching tabs changes the fingerprint even when address, title, headings and counts stay", () => {
    expect(pageFingerprint(tabs(true, false))).not.toBe(pageFingerprint(tabs(false, true)));
  });
  it("a toggle turned on and a menu opened count as effects", () => {
    const sw = on => page([el("r1", "Dark mode", { role: "switch", state: { checked: on } })]);
    expect(pageFingerprint(sw(false))).not.toBe(pageFingerprint(sw(true)));
    const menu = open => page([el("r1", "Menu", { state: { expanded: open } })]);
    expect(pageFingerprint(menu(false))).not.toBe(pageFingerprint(menu(true)));
  });
  it("the same page read twice has the same fingerprint", () => {
    expect(pageFingerprint(tabs(true, false))).toBe(pageFingerprint(tabs(true, false)));
  });
  it("a hash route change is an effect", () => {
    expect(pageFingerprint(page([], { route: "/inbox" }))).not.toBe(pageFingerprint(page([], { route: "/settings" })));
  });
});

describe("where the user is: hash route and open dialog", () => {
  it("a single-page app's hash route shows the topic", () => {
    expect(topicShown("billing", page([], { title: "App", headings: ["App"], route: "/settings/billing" }))).toBe(true);
    expect(topicShown("billing", page([], { title: "App", headings: ["App"] }))).toBe(false);
  });
  it("an open dialog's name shows the topic; a control's name alone does not", () => {
    const dialog = el("r1", "Save name", { inActiveLayer: true, dialogName: "Rename document" });
    expect(topicShown("rename", page([dialog], { title: "Documents", headings: ["Documents"] }))).toBe(true);
    expect(topicShown("rename", page([el("r1", "Rename")]))).toBe(false);
  });
});

describe("rows: same-named controls", () => {
  const rows = page([el("r1", "Delete", { item: "Budget" }), el("r2", "Delete", { item: "Quarterly report" })]);
  it("a goal naming the row picks that row's control", () => {
    expect(plan("delete the quarterly report", rows)).toMatchObject({ action: "click", rid: "r2" });
    expect(plan("delete the budget", rows)).toMatchObject({ action: "click", rid: "r1" });
  });
  it("a goal naming no row asks, and each choice names its row", () => {
    const choice = plan("delete", rows);
    expect(choice.action).toBe("disambiguate");
    expect(choice.candidates.map(c => c.place).sort()).toEqual(["Budget · Documents", "Quarterly report · Documents"]);
    expect(validateDisambiguation(choice, rows).action).toBe("disambiguate");
  });
  it("a choice whose row label was changed is refused", () => {
    const choice = plan("delete", rows);
    const forged = { ...choice, candidates: choice.candidates.map(c => (c.rid === "r1" ? { ...c, place: "Quarterly report · Documents" } : c)) };
    expect(validateDisambiguation(forged, rows).action).toBe("unclear");
  });
  it("row words never make a control 'name the goal' by themselves", () => {
    // "open the budget": the Budget row's Delete button is not a way to open the budget.
    const p = plan("open the budget", page([el("r1", "Delete", { item: "Budget" }), el("r2", "Budget", { role: "link", tag: "a" })]));
    expect(p).toMatchObject({ action: "click", rid: "r2" });
  });
});

describe("redaction covers the new page fields", () => {
  it("a row name, a dialog name and a hash route are redacted like every other field", () => {
    const { redactSnapshot } = globalThis.Redactron;
    const raw = {
      url: "https://docs.test/app",
      route: "/users/ada@example.com/settings",
      title: "Documents",
      headings: [],
      elements: [el("r1", "Delete", { item: "Budget for ada@example.com", inActiveLayer: true, dialogName: "Share with ada@example.com" })]
    };
    const { snapshot, verified } = redactSnapshot(raw, {}, {});
    expect(JSON.stringify(snapshot)).not.toContain("ada@example.com");
    expect(snapshot.elements[0].item).toMatch(/^Budget for \[EMAIL_\d+\]$/);
    expect(snapshot.elements[0].dialogName).toMatch(/^Share with \[EMAIL_\d+\]$/);
    expect(snapshot.route).toMatch(/^\/users\/\[EMAIL_\d+\]\/settings$/);
    expect(verified).toBe(true);
  });
});
