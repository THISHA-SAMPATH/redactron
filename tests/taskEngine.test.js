// Phase 18: the task engine (src/taskEngine.js): one goal becomes ordered, dependent steps with explicit states.
import { describe, expect, it } from "vitest";
import {
  TASK_STATES,
  canTransition,
  transition,
  planTask,
  currentStep,
  completeStep,
  recordAction,
  settleEffect,
  retryStep,
  withoutExcluded,
  excludeTarget,
  failStep,
  handOff,
  interrupt,
  isStale,
  topicShown,
  openStepReached,
  pageFingerprint,
  persistable,
  restore,
  taskView,
  TASK_STALE_MS
} from "../src/taskEngine.js";

const GOAL = "Open my redactron repository, navigate to Settings, find Collaborators, prepare an invitation, type [GOAL_EMAIL_1] into the search field and help me complete it";

describe("planning: one goal, ordered dependent steps", () => {
  it("splits the GitHub-style goal into six steps, each depending on the one before", () => {
    const task = planTask(GOAL, { tabId: 7, origin: "https://h.test" });
    expect(task.state).toBe("READY");
    expect(task.steps.map(step => [step.intent, step.text])).toEqual([
      ["open", "Open redactron repository"],
      ["open", "Open settings"],
      ["open", "Open collaborators"],
      ["open", "Open invitation"],
      ["fill", "Type [GOAL_EMAIL_1] into the search field"],
      ["handoff", "Your turn: complete it"]
    ]);
    expect(task.steps.map(step => step.dependsOn)).toEqual([[], ["s1"], ["s2"], ["s3"], ["s4"], ["s5"]]);
    expect(task.steps.map(step => step.risk)).toEqual(["low", "low", "low", "low", "medium", "consequential"]);
    expect(task.steps.map(step => step.status)).toEqual(["active", "pending", "pending", "pending", "pending", "pending"]);
    expect(task.steps.every(step => step.expected && step.maxAttempts === 2 && step.attempts === 0)).toBe(true);
  });

  it("understands then / and then / arrows / numbered lists, and keeps a one-clause goal whole", () => {
    expect(planTask("open settings then billing then invoices").steps.map(s => s.objective)).toEqual(["open settings", "open billing", "open invoices"]);
    expect(planTask("1. open docs 2. open classes 3. open errors").steps).toHaveLength(3);
    expect(planTask("settings > billing > invoices").steps.map(s => s.topic)).toEqual(["settings", "billing", "invoices"]);
    // One clause: the planner gets the user's own words, exactly as a one-step guide always did.
    expect(planTask("open billing invoices").steps).toMatchObject([{ objective: "open billing invoices", intent: "open" }]);
    // Phase 20: a create request on its own is a task of dependent steps (reach the area, open the form, the form's create).
    expect(planTask("create a database").steps.map(s => [s.intent, s.topic, !!s.optional, s.risk])).toEqual([
      ["open", "database", true, "low"],
      ["start", "database", false, "low"],
      ["commit", "database", false, "consequential"]
    ]);
    // Live finding (Wikipedia): "help" is a topic, not filler; and a goal of several parts never plans as its whole text.
    expect(planTask("open help, then introduction").steps.map(s => s.objective)).toEqual(["open help", "open introduction"]);
    expect(planTask("open it, then billing").steps.map(s => s.objective)).toEqual(["open billing"]);
    // "and" splits only before a verb: "terms and conditions" is one topic.
    expect(planTask("open terms and conditions").steps).toHaveLength(1);
  });

  it("caps the plan at 10 steps and says so; holds only redacted text", () => {
    const long = Array.from({ length: 12 }, (_, i) => `open page${i}`).join(", then ");
    const task = planTask(long);
    expect(task.steps).toHaveLength(10);
    expect(task.truncated).toBe(true);
    expect(JSON.stringify(planTask(GOAL))).not.toMatch(/@/);
  });

  it("a goal that is only a hand-off is not a task Redactron performs", () => {
    expect(planTask("submit it").steps.map(s => s.intent)).not.toContain("handoff");
  });
});

describe("states: only allowed transitions", () => {
  it("lists the twelve states and refuses moves that skip a check", () => {
    expect(TASK_STATES).toHaveLength(12);
    // Phase 23: recovering never leads straight to an action or a result; it goes back to reading and planning.
    for (const to of ["WAITING_FOR_APPROVAL", "VERIFYING", "COMPLETED", "WAITING_FOR_USER"]) expect(canTransition("RECOVERING", to), to).toBe(false);
    expect(canTransition("RECOVERING", "RUNNING")).toBe(true);
    expect(canTransition("WAITING_FOR_APPROVAL", "RECOVERING")).toBe(false); // an approval on screen is settled first
    expect(canTransition("WAITING_FOR_APPROVAL", "COMPLETED")).toBe(false); // an approval is not a result
    expect(canTransition("CANCELLED", "RUNNING")).toBe(false);
    expect(canTransition("COMPLETED", "RUNNING")).toBe(false);
    expect(canTransition("FAILED", "PAUSED")).toBe(false);
    expect(canTransition("WAITING_FOR_USER", "RUNNING")).toBe(false); // the user's step is never taken over
    expect(canTransition("VERIFYING", "COMPLETED")).toBe(true);
    expect(transition(planTask("open alpha"), "COMPLETED")).toBeNull();
  });
});

describe("verifying a step from the page, not from the click", () => {
  const settings = { url: "https://h.test/me/redactron/settings", title: "General", headings: ["General"], elements: [] };
  it("an open step is reached when the page shows its topic (title, headings, path, open dialog)", () => {
    expect(topicShown("settings", settings)).toBe(true); // path
    expect(topicShown("collaborators", settings)).toBe(false);
    expect(topicShown("invitation", { ...settings, headings: ["Invite a collaborator"] })).toBe(true); // word endings
    expect(topicShown("redactron repository", { url: "https://h.test/me/redactron", title: "me/redactron", headings: [] })).toBe(true); // kind word
    // Live finding (Wikipedia Main Page): a later heading is not where the user is.
    expect(topicShown("help", { url: "https://w.test/wiki/Main_Page", title: "Wikipedia", headings: ["Welcome to Wikipedia", "Help us improve this article!"] })).toBe(false);
    // A link that is only offered on the page is not where the user is.
    expect(topicShown("billing", { ...settings, elements: [{ accessibleName: "Billing" }] })).toBe(false);
  });

  it("a click that changed nothing is not progress; that control is set aside and one retry is allowed", () => {
    let task = transition(planTask("open settings, then billing"), "RUNNING");
    const before = { url: "https://h.test/", title: "Home", headings: ["Home"], elements: [] };
    task = transition(recordAction(task, { label: "Billing", pathname: "/", action: "click", fingerprint: pageFingerprint(before) }), "VERIFYING");
    const settled = settleEffect(task, before);
    expect(settled.noEffect).toBe(true);
    expect(currentStep(settled.task).excluded).toEqual([{ label: "Billing", pathname: "/" }]);
    expect(openStepReached(currentStep(settled.task), before)).toBe(false); // the label alone proves nothing
    const once = retryStep(settled.task, "no change");
    expect(currentStep(once).attempts).toBe(1);
    expect(retryStep(once, "no change")).toBeNull(); // bounded
    // Live finding (MDN): a sidebar group that expands in place adds controls; that is an effect.
    expect(pageFingerprint({ ...before, elements: [{}, {}] })).not.toBe(pageFingerprint(before));
    const filtered = withoutExcluded({ elements: [{ accessibleName: "Billing" }, { accessibleName: "Profile" }] }, currentStep(settled.task), "/");
    expect(filtered.elements.map(e => e.accessibleName)).toEqual(["Profile"]);
  });

  it("completing steps advances in order and completes the task after the last", () => {
    let task = transition(planTask("open settings, then billing"), "RUNNING");
    task = completeStep(task, "shown");
    expect(task).toMatchObject({ state: "RUNNING", current: 1 });
    expect(task.steps.map(s => s.status)).toEqual(["done", "active"]);
    task = completeStep(task, "shown");
    expect(task.state).toBe("COMPLETED");
  });
});

describe("recovery, hand-off and what is kept", () => {
  it("pauses for the user, hands the last step over, and never revives a final task", () => {
    const running = transition(planTask("open settings and send the invitation"), "RUNNING");
    const paused = failStep(running, "PAUSED", "No control");
    expect(paused).toMatchObject({ state: "PAUSED" });
    expect(currentStep(paused).status).toBe("active");
    const handed = handOff(completeStep(running, "ok"));
    expect(handed.state).toBe("WAITING_FOR_USER");
    expect(currentStep(handed).status).toBe("yours");
    expect(transition(failStep(running, "FAILED", "x"), "RUNNING")).toBeNull();
  });

  it("after a restart an in-flight step is uncertain, nothing continues, and old tasks are stale", () => {
    const verifying = transition(transition(planTask("open alpha, then beta"), "RUNNING"), "VERIFYING");
    const after = interrupt(verifying);
    expect(after).toMatchObject({ state: "FAILED", reason: "interrupted_uncertain" });
    expect(currentStep(after).outcome).toMatch(/may or may not have run/);
    expect(isStale({ updatedAt: Date.now() - TASK_STALE_MS - 1 })).toBe(true);
  });

  it("the stored record has states and counts only, and is read back only in that shape", () => {
    const task = recordAction(transition(planTask(GOAL, { tabId: 7, origin: "https://h.test" }), "RUNNING"), { label: "redactron", pathname: "/users/alice@example.test", action: "click", fingerprint: "x" });
    const stored = persistable(task);
    expect(JSON.stringify(stored)).not.toMatch(/redactron|alice|https|GOAL_|settings|invitation/i);
    const back = restore(JSON.parse(JSON.stringify(stored)));
    expect(back.steps).toHaveLength(6);
    expect(back.goal).toBe("");
    expect(restore({ ...stored, state: "HACKED" })).toBeNull();
    expect(restore({ ...stored, current: 99 })).toBeNull();
    expect(restore({ ...stored, steps: [{ intent: "submit_everything", risk: "low", status: "active" }] })).toBeNull();
  });

  it("the panel view says what is current, done and next", () => {
    const view = taskView(completeStep(transition(planTask("open settings, then billing, then invoices"), "RUNNING"), "ok"));
    expect(view).toMatchObject({ state: "RUNNING", current: 2, total: 3, done: 1, canPause: true, canResume: false, canCancel: true });
    expect(view.steps.map(s => s.status)).toEqual(["done", "active", "pending"]);
    expect(excludeTarget(planTask("open alpha"), "x", "/").steps[0].excluded).toHaveLength(1);
  });
});
