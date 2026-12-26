// Phase 21: focused regressions for the guidance overhaul. Each test pins one root cause found by the frozen evaluation
// (benchmarks/guidance/, tests/guidanceEval.test.js) to the code that fixed it, so a mutation that undoes the fix
// fails here quickly. Planner and task engine are the real ones; worker tests use the mocked browser.
import { afterEach, describe, expect, it, vi } from "vitest";
import { control, boot, drive, start, settle, POPUP } from "./fixtures/taskWorld.js";
import { deterministicPlan, planStep, getGuidePhase, actionClasses } from "../src/agentLoop.js";
import { planTask, stepReached, withoutExcluded, excludeElement, excludeTarget } from "../src/taskEngine.js";

const el = (rid, role, name, place = "", destination = "") => ({
  rid,
  tag: role === "link" ? "a" : "button",
  role,
  accessibleName: name,
  label: name,
  text: name,
  semanticDescriptor: `${role}: ${name}${place ? ` (in ${place})` : ""}`,
  destination,
  disabled: false,
  inMain: true,
  position: { w: 120, h: 30 }
});
const page = (url, title, elements) => ({ url, title, headings: [title], elements });
const plan = (objective, snapshot) => {
  const phase = getGuidePhase(objective, snapshot, []);
  return planStep(snapshot, {
    phase,
    objective,
    sequence: {
      completedSteps: [],
      pathname: new URL(snapshot.url).pathname,
      phase: phase.phase,
      targetTopic: phase.targetTopic
    }
  });
};

describe("target choice: what a verb does, where a control is", () => {
  it("never picks the opposite action, however many words it shares", () => {
    expect(actionClasses("Remove member")).toEqual(new Set(["remove"]));
    expect(actionClasses("Close account")).toEqual(new Set(["remove", "dismiss"]));
    const team = page("https://team.test/", "Team", [
      el("r1", "button", "Remove member", "Members"),
      el("r2", "link", "Billing", "Navigation")
    ]);
    expect(plan("add a team member", team).action).toBe("unclear");
    const banner = page("https://a.test/", "Home", [
      el("r1", "button", "Accept all cookies", "Banner"),
      el("r2", "button", "Close cookie banner", "Banner")
    ]);
    expect(plan("dismiss cookie banner", banner)).toMatchObject({ action: "click", rid: "r2" });
    const mail = page("https://m.test/", "Inbox", [el("r1", "button", "Unsubscribe", "Footer")]);
    expect(plan("subscribe to the newsletter", mail).action).toBe("unclear");
  });

  it("a control whose verb does the same thing wins a tie over one that only shares the place", () => {
    const members = page("https://team.test/members", "Members", [
      el("r1", "link", "Groups", "Navigation"),
      el("r2", "button", "Invite people", "Members"),
      el("r3", "button", "Export", "Members")
    ]);
    expect(plan("add a team member", members)).toMatchObject({ action: "click", rid: "r2" });
  });

  it("a dashboard's first-link lift goes only to a link that fits the goal", () => {
    const home = page("https://c.test/", "Console Home", [
      el("r1", "link", "Billing", "Account"),
      el("r2", "link", "Support", "Account")
    ]);
    expect(deterministicPlan("create team member", home, { completedSteps: [], pathname: "/" }).action).toBe("unclear");
    // Phase 27: a link that matches the goal only by where it leads passes "must match by itself", so there the lift
    // (which needs the link's own score) is what keeps it from being proposed on the dashboard.
    const led = page("https://c.test/", "Console Home", [
      el("r1", "link", "Billing", "Account", "https://c.test/team"),
      el("r2", "link", "Support", "Account")
    ]);
    expect(deterministicPlan("create team member", led, { completedSteps: [], pathname: "/" }).action).toBe("unclear");
  });

  it("among tied controls with different names, the one whose place fits the goal; same-named look-alikes stay a choice", () => {
    const hub = page("https://hub.test/", "Dashboard", [
      el("r1", "link", "redactron", "Repositories"),
      el("r2", "link", "Explore", "Navigation"),
      el("r3", "link", "Settings", "Account menu", "https://hub.test/settings")
    ]);
    expect(plan("open repository settings", hub)).toMatchObject({ action: "click", rid: "r1" });
    const twins = page("https://hub.test/repo", "repo", [
      el("r1", "link", "Settings", "Repository", "/a"),
      el("r2", "link", "Settings", "Account menu", "/b")
    ]);
    expect(plan("open settings", twins).action).toBe("disambiguate");
  });
});

describe("goal understanding", () => {
  const shape = goal => {
    const t = planTask(goal);
    return { mode: t.mode, steps: t.steps.map(s => [s.intent, s.topic, !!s.optional]) };
  };
  it("the clause's own verb decides, and later verbs stay part of what it names", () => {
    expect(shape("find the send money page").steps).toEqual([["open", "send money", false]]);
    expect(shape("open the new arrivals").steps).toEqual([["open", "arrivals", false]]);
    expect(shape("read the article about how to create a budget").steps[0][0]).toBe("open");
    expect(shape("search for delete account").steps[0][0]).toBe("fill");
    expect(shape("close my account").steps[0][0]).toBe("delete");
  });
  it("a correction replaces the clause before it, keeping its verb", () => {
    expect(shape("open billing, no wait, open invoices").steps).toEqual([["open", "invoices", false]]);
    expect(shape("go to settings, actually the profile page").steps).toEqual([["open", "profile", false]]);
    expect(shape("open settings, then billing, sorry I mean invoices").steps.map(s => s[1])).toEqual([
      "settings",
      "invoices"
    ]);
  });
  it("'if a banner is shown, close it' is an optional step; other conditions are asked about", () => {
    expect(shape("if there is a cookie banner, close it, then open settings").steps).toEqual([
      ["dismiss", "cookie banner", true],
      ["open", "settings", false]
    ]);
    expect(planTask("if asked to sign in, stop; otherwise open billing")).toMatchObject({
      mode: "clarify",
      unclear: "condition",
      state: "FAILED",
      steps: []
    });
  });
  it("a goal that names nothing is asked about instead of guessed", () => {
    for (const goal of ["click the button", "do it", "fix this", "go there", "help", "open it"])
      expect(planTask(goal)).toMatchObject({ mode: "clarify", steps: [] });
    // A vague clause next to a clear one is skipped, as before.
    expect(planTask("open it, then billing").steps.map(s => s.objective)).toEqual(["open billing"]);
    expect(planTask("set the timezone to UTC").steps.map(s => s.intent)).toEqual(["open", "fill", "commit"]);
  });
  it("a dismiss step is done only when its click changed the page", () => {
    const step = { intent: "dismiss", topic: "cookie banner", actions: [] };
    expect(stepReached(step, page("https://a.test/", "Home", []))).toBe(false);
    expect(stepReached({ ...step, actions: [{ effect: false }] }, page("https://a.test/", "Home", []))).toBe(false);
    expect(stepReached({ ...step, actions: [{ effect: true }] }, page("https://a.test/", "Home", []))).toBe(true);
    // Before any action only the page's own words count: a "Team" page is not the members page.
    expect(stepReached({ intent: "open", topic: "members", actions: [] }, page("https://a.test/team", "Team", []))).toBe(false);
  });
  it("setting aside a refused element keeps its re-created copy and its look-alikes", () => {
    const task = { ...planTask("open settings, then security"), state: "RUNNING" };
    const snapshot = page("https://a.test/", "Home", [el("r1", "link", "Settings"), el("r9", "link", "Settings")]);
    expect(
      withoutExcluded(snapshot, excludeElement(task, "r1", "Settings", "/").steps[0], "/").elements.map(e => e.rid)
    ).toEqual(["r9"]);
    expect(withoutExcluded(snapshot, excludeTarget(task, "Settings", "/").steps[0], "/").elements).toEqual([]);
  });
});

describe("the real worker", { timeout: 20000 }, () => {
  const ORIGIN = "https://site.test";
  const c = control(ORIGIN);
  afterEach(async () => {
    await new Promise(r => setTimeout(r, 30));
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("a goal that names nothing is answered with a question: no page is read and nothing is proposed", async () => {
    const world = await boot({
      start: `${ORIGIN}/`,
      pages: {
        "/": { title: "Home", headings: ["Home"], elements: [c("r1", "button", "Save"), c("r2", "button", "Delete")] }
      }
    });
    for (const [goal, code] of [
      ["click the button", "GOAL_UNCLEAR"],
      ["if it loads, open settings", "GOAL_CONDITION"]
    ]) {
      const result = await world.message({ type: "START_AGENT", goal, tabId: 7 }, POPUP);
      expect(result).toMatchObject({ ok: false, code });
      expect(result.message).toMatch(/Nothing was done/);
    }
    await settle();
    expect(world.log.proposals).toEqual([]);
    expect(world.log.executed).toEqual([]);
  });

  it("a control the page re-created between approval and execution is found again under its new rid", async () => {
    const site = {
      start: `${ORIGIN}/`,
      pages: {
        "/": {
          title: "Home",
          headings: ["Home"],
          elements: [
            c("r1", "link", "Settings", { go: "/settings", mode: "staleOnce", newRid: "r71" }),
            c("r5", "link", "Help", { go: "/help" })
          ]
        },
        "/settings": {
          title: "Settings",
          headings: ["Settings"],
          elements: [c("r2", "link", "Security", { go: "/settings/security" })]
        },
        "/settings/security": { title: "Security", headings: ["Security"], elements: [] }
      }
    };
    const world = await boot(site);
    const { panel } = await start(world, "open settings, then security");
    const { final } = await drive(world, panel);
    expect(world.log.executed).toEqual(["Settings", "Security"]);
    expect(final.task.state).toBe("COMPLETED");
  });

  it("'delete my account' finds the control and hands it over: no click, no approval asked", async () => {
    const world = await boot({
      start: `${ORIGIN}/account`,
      pages: {
        "/account": {
          title: "Account",
          headings: ["Account"],
          elements: [c("r1", "link", "Profile", { go: "/me" }), c("r2", "button", "Close account", { submit: true })]
        }
      }
    });
    const { panel } = await start(world, "delete my account");
    const { final, answered } = await drive(world, panel);
    expect(world.log.executed).toEqual([]);
    expect(answered).toHaveLength(0);
    expect(final.task.state).toBe("WAITING_FOR_USER");
  });

  it("a one-step goal is verified by meaning too: 'open settings' ends on the Preferences page", async () => {
    const site = {
      start: `${ORIGIN}/`,
      pages: {
        "/": {
          title: "Overview",
          headings: ["Overview"],
          elements: [c("r3", "link", "Preferences", { go: "/preferences" })]
        },
        "/preferences": { title: "Preferences", headings: ["Preferences"], elements: [] }
      }
    };
    const world = await boot(site);
    const { panel } = await start(world, "open settings");
    const { final } = await drive(world, panel);
    expect(world.log.executed).toEqual(["Preferences"]);
    expect(final.task.state).toBe("COMPLETED");
  });

  it("'if there is a cookie banner, close it' closes it when shown and skips it when not; consent is never given", async () => {
    const shown = {
      start: `${ORIGIN}/`,
      pages: {
        "/": {
          title: "Home",
          headings: ["Home"],
          elements: [
            c("r1", "button", "Accept all cookies", { hiddenWhen: "closed" }),
            c("r2", "button", "Close cookie banner", { reveals: "closed", hiddenWhen: "closed" }),
            c("r3", "link", "Settings", { go: "/settings" })
          ]
        },
        "/settings": { title: "Settings", headings: ["Settings"], elements: [] }
      }
    };
    let world = await boot(shown);
    let run = await start(world, "if there is a cookie banner, close it, then open settings");
    let out = await drive(world, run.panel);
    expect(world.log.executed).toEqual(["Close cookie banner", "Settings"]);
    expect(world.log.proposals).not.toContain("Accept all cookies");
    expect(out.final.task.state).toBe("COMPLETED");
    vi.unstubAllGlobals();
    vi.resetModules();
    world = await boot({
      ...shown,
      pages: {
        ...shown.pages,
        "/": { title: "Home", headings: ["Home"], elements: [c("r3", "link", "Settings", { go: "/settings" })] }
      }
    });
    run = await start(world, "if there is a cookie banner, close it, then open settings");
    out = await drive(world, run.panel);
    expect(world.log.executed).toEqual(["Settings"]);
    expect(out.final.task.steps[0]).toMatchObject({
      status: "done",
      outcome: "Not shown on this page, so nothing to close."
    });
    expect(out.final.task.state).toBe("COMPLETED");
  });
});
