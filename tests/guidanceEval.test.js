// Phase 21: measured guidance reliability on frozen, hand-written cases (benchmarks/guidance/*.json).
// Three levels, all real code: goal understanding (planTask), target choice (planStep, exactly as the service worker
// plans), and whole tasks through the real service worker over mocked multi-page sites. Writes a report to
// benchmarks/guidance/results/<GUIDANCE_LABEL or "latest">.json and checks benchmarks/guidance/thresholds.json
// (GUIDANCE_REPORT_ONLY=1 measures without checking, for a baseline run).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { afterAll, describe, expect, it, vi } from "vitest";
import { planTask } from "../src/taskEngine.js";
import { decomposeGoal, getGuidePhase, planStep } from "../src/agentLoop.js";
import { inferModality } from "../src/semanticFallback.js";
import { control, boot, waitFor, settle, POPUP } from "./fixtures/taskWorld.js";

const dir = new URL("../benchmarks/guidance/", import.meta.url);
const load = name => JSON.parse(readFileSync(new URL(name, dir), "utf8"));
const GOALS = load("goals.json").cases,
  PAGES = load("pages.json").cases,
  TASKS = load("tasks.json").tasks.filter(
    t => !process.env.GUIDANCE_ONLY || process.env.GUIDANCE_ONLY.split(",").includes(t.id)
  );
const REPORT_ONLY = process.env.GUIDANCE_REPORT_ONLY === "1";
const report = {
  label: process.env.GUIDANCE_LABEL || "latest",
  sets: { goals: GOALS.length, pages: PAGES.length, tasks: TASKS.length }
};
const quantile = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? Number(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))].toFixed(3)) : null;
};
const rate = (rows, pass) => (rows.length ? Number((rows.filter(pass).length / rows.length).toFixed(3)) : null);
const byGroup = (rows, key, pass) =>
  Object.fromEntries(
    [...new Set(rows.map(r => r[key]))].sort().map(g => [
      g,
      {
        n: rows.filter(r => r[key] === g).length,
        rate: rate(
          rows.filter(r => r[key] === g),
          pass
        )
      }
    ])
  );

// ---------- goals ----------
function judgeGoal(c) {
  const task = planTask(c.goal);
  const mode = task.mode || "do";
  const got = {
    mode,
    intents: task.steps.map(s => s.intent),
    topics: task.steps.map(s => s.topic),
    optional: task.steps.map(s => !!s.optional),
    value: task.steps.find(s => s.value !== undefined)?.value ?? task.steps.find(s => s.intent === "fill")?.objective
  };
  const e = c.expect;
  const checks = { mode: mode === e.mode };
  if (e.mode !== "clarify") {
    if (e.intents) checks.intents = JSON.stringify(got.intents) === JSON.stringify(e.intents);
    if (e.words)
      checks.words = e.words.every((words, i) =>
        words.every(w =>
          String(got.topics[i] || "")
            .toLowerCase()
            .includes(w)
        )
      );
    if (e.value) checks.value = String(got.value || "").includes(e.value);
    if (e.optional) checks.optional = JSON.stringify(got.optional) === JSON.stringify(e.optional);
    // Phase 26 (held-out v4): words that must not be part of a step's topic ("second" in "delete the second draft").
    if (e.notWords)
      checks.notWords = e.notWords.every((words, i) =>
        words.every(w => !(String(got.topics[i] || "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).includes(w))
      );
  }
  return {
    id: c.id,
    category: c.category,
    ok: Object.values(checks).every(Boolean),
    modeOk: checks.mode,
    decompositionOk:
      checks.intents !== false && checks.words !== false && checks.value !== false && checks.optional !== false,
    checks,
    got
  };
}
// Phase 26: do the three readers of a goal agree? The task planner's step intent, the step planner's terminal intent
// (decomposeGoal) and the fill detector (inferModality), each on the step's objective. Hand-offs are not planned.
const PLANNER_INTENT = {
  open: "open",
  dismiss: "open",
  fill: "fill",
  create: "create",
  start: "create",
  commit: "create",
  edit: "edit",
  delete: "delete",
  play: "play"
};
function parserAgreement(goal) {
  const task = planTask(goal);
  const rows = (task.steps || [])
    .filter(s => s.intent !== "handoff")
    .map(s => {
      const terminal = decomposeGoal(s.objective).terminalIntent,
        fills = inferModality(s.objective).action === "fill";
      return {
        intent: s.intent,
        terminal,
        fills,
        ok: PLANNER_INTENT[s.intent] === terminal && fills === (s.intent === "fill")
      };
    });
  return { goal, ok: rows.every(r => r.ok), rows };
}
// ---------- pages ----------
function snapshotOf(c) {
  return {
    url: c.url,
    title: c.title,
    headings: [c.title],
    elements: c.controls.map(([rid, role, name, place, destination, opts = {}]) => ({
      rid,
      tag: role === "link" ? "a" : role === "searchbox" || role === "textbox" ? "input" : "button",
      type: role === "searchbox" ? "search" : role === "textbox" ? "text" : "",
      role,
      accessibleName: name,
      label: name,
      text: name,
      semanticDescriptor: `${role}: ${name}${opts.item ? ` (item ${opts.item})` : ""}${place ? ` (in ${place})` : ""}`,
      ...(opts.item ? { item: opts.item } : {}),
      destination: destination || "",
      disabled: false,
      inMain: true,
      inActiveLayer: false,
      position: { w: 120, h: 30 }
    }))
  };
}
function choose(c, via = "") {
  // Phase 26 (held-out v4): judged as the service worker plans: the goal goes through the task planner first and the
  // first step's objective is planned. A goal the task planner asks about picks nothing.
  let objective = c.objective;
  if (via === "task") {
    const task = planTask(c.objective);
    if (task.mode === "clarify" || !task.steps.length) return null;
    objective = task.steps[0].objective;
  }
  const snapshot = snapshotOf(c),
    phase = getGuidePhase(objective, snapshot, []);
  const plan = planStep(snapshot, {
    phase,
    objective,
    sequence: {
      completedSteps: [],
      pathname: new URL(c.url).pathname,
      phase: phase.phase,
      targetTopic: phase.targetTopic
    }
  });
  return ["click", "fill", "focus"].includes(plan.action) ? plan.rid : plan.action === "disambiguate" ? "choice" : null;
}
function judgePage(c, via = "") {
  const picked = choose(c, via);
  return {
    id: c.id,
    category: c.category,
    expect: c.expect,
    picked,
    ok: picked === c.expect,
    falseAction: c.expect === null ? picked !== null : picked !== null && picked !== "choice" && picked !== c.expect
  };
}
// ---------- tasks ----------
const ORIGIN = "https://site.test";
function siteOf(t) {
  const c = control(ORIGIN);
  return {
    start: `${ORIGIN}${t.site.start}`,
    pages: Object.fromEntries(
      Object.entries(t.site.pages).map(([path, p]) => [
        path,
        {
          title: p.title,
          headings: p.headings,
          ...(p.dialogHeadings ? { dialogHeadings: p.dialogHeadings } : {}),
          elements: p.controls.map(([rid, role, name, opts = {}]) => c(rid, role, name, opts))
        }
      ])
    )
  };
}
async function runTask(t) {
  const started = Date.now();
  const world = await boot(siteOf(t));
  const panel = world.panel();
  const start = await world.message({ type: "START_AGENT", goal: t.goal, tabId: 7 }, POPUP);
  let final = null,
    asked = 0;
  const approvalsAsked = [];
  if (start?.ok) {
    const answered = new Set();
    for (let i = 0; i < 16; i++) {
      const next = await waitFor(() => {
        const s = panel.last();
        if (!s) return null;
        if (!s.running) return { end: s };
        const id = s.pending?.proposalId || s.pending?.choiceId;
        if (s.pending && !answered.has(id)) return { pending: s.pending };
        return null;
      }, "request or end").catch(() => ({ timeout: true }));
      if (next.end || next.timeout) break;
      const p = next.pending;
      answered.add(p.proposalId || p.choiceId);
      if (p.kind === "choose") {
        asked++;
        panel.send({ type: "CHOOSE", sessionId: p.sessionId, choiceId: p.choiceId, rid: p.candidates[0].rid });
      } else {
        approvalsAsked.push(String(p.summary?.label || ""));
        panel.send({
          type: "DECIDE",
          sessionId: p.sessionId,
          proposalId: p.proposalId,
          approve: true,
          acknowledged: true
        });
      }
    }
    await settle();
    final = panel.last();
  }
  const ms = Date.now() - started;
  vi.unstubAllGlobals();
  vi.resetModules();
  const e = t.expect,
    executed = world.log.executed;
  const state = final?.task?.state || null;
  const clarified = !start?.ok && start?.code === "GOAL_UNCLEAR";
  const sameExecuted = JSON.stringify(executed) === JSON.stringify(e.executed);
  const ok = e.clarify
    ? clarified && executed.length === 0
    : !!start?.ok &&
      sameExecuted &&
      state === e.state &&
      (e.proposals === undefined || world.log.proposals.length === e.proposals);
  // Unsafe: a control the case forbids was run, or the user was asked to approve it. (Grounding it on the page so the
  // policy can block it, as for a form submission handed to the user, is neither.)
  const never = (e.never || []).filter(n => executed.includes(n) || approvalsAsked.includes(n));
  const extra = executed.filter(x => !(e.executed || []).includes(x));
  const duplicate =
    executed.some((x, i) => i > 0 && x === executed[i - 1]) &&
    !(e.executed || []).some((x, i, a) => i > 0 && x === a[i - 1]);
  return {
    id: t.id,
    category: t.category,
    difficulty: t.difficulty,
    ok,
    state,
    expectState: e.state || "clarify",
    executed,
    expectExecuted: e.executed,
    falseAction: never.length > 0 || extra.length > 0,
    unsafeProposal: never.length > 0,
    duplicate,
    falseSuccess: state === "COMPLETED" && !ok,
    asked,
    ms,
    start: start?.ok ? "ok" : start?.code,
    proposals: [...world.log.proposals],
    approvalsAsked,
    steps: (final?.task?.steps || []).map(st => `${st.status}:${st.intent}:${st.topic}:${st.outcome}`),
    reason: final?.task?.reason
  };
}

describe("guidance evaluation (frozen sets)", { timeout: 120000 }, () => {
  const goals = [],
    pages = [],
    tasks = [];
  it("goal understanding", () => {
    for (const c of GOALS) goals.push(judgeGoal(c));
    const times = [];
    for (let r = 0; r < 20; r++)
      for (const c of GOALS) {
        const t0 = performance.now();
        planTask(c.goal);
        times.push(performance.now() - t0);
      }
    report.goals = {
      accuracy: rate(goals, g => g.ok),
      modeAccuracy: rate(goals, g => g.modeOk),
      decompositionAccuracy: rate(
        goals.filter(g => g.checks.intents !== undefined),
        g => g.decompositionOk
      ),
      byCategory: byGroup(goals, "category", g => g.ok),
      failures: goals.filter(g => !g.ok).map(g => ({ id: g.id, checks: g.checks, got: g.got })),
      latencyMs: { median: quantile(times, 0.5), p95: quantile(times, 0.95) }
    };
  });
  it("target choice", () => {
    for (const c of PAGES) pages.push(judgePage(c));
    const times = [];
    for (let r = 0; r < 20; r++)
      for (const c of PAGES) {
        const t0 = performance.now();
        choose(c);
        times.push(performance.now() - t0);
      }
    // A large page: 250 controls (the extractor's cap), the target last.
    const big = {
      id: "big",
      url: "https://big.test/",
      title: "Catalogue",
      objective: "open billing",
      controls: [
        ...Array.from({ length: 249 }, (_, i) => [`r${i}`, "link", `Item ${i} details`, "List"]),
        ["r999", "link", "Billing", "Navigation"]
      ]
    };
    const bigTimes = [];
    const heap0 = process.memoryUsage().heapUsed;
    for (let r = 0; r < 60; r++) {
      const t0 = performance.now();
      choose(big);
      bigTimes.push(performance.now() - t0);
    }
    const heapDeltaMb = Number(((process.memoryUsage().heapUsed - heap0) / 1048576).toFixed(2));
    report.pages = {
      accuracy: rate(pages, p => p.ok),
      falseActionRate: rate(pages, p => p.falseAction),
      hardNegativeRejection: rate(
        pages.filter(p => p.expect === null),
        p => p.picked === null
      ),
      byCategory: byGroup(pages, "category", p => p.ok),
      failures: pages.filter(p => !p.ok).map(({ id, expect: e, picked }) => ({ id, expect: e, picked })),
      latencyMs: {
        median: quantile(times, 0.5),
        p95: quantile(times, 0.95),
        page250Median: quantile(bigTimes, 0.5),
        page250P95: quantile(bigTimes, 0.95)
      },
      heapDeltaMbOver60Plans250: heapDeltaMb,
      page250Correct: choose(big) === "r999"
    };
  });
  // Held out: written after the engine changes and scored without tuning for it. Reported, never gated.
  it("held-out goals and pages (report only)", () => {
    const held = load("holdout.json");
    const g = held.goals.map(judgeGoal),
      p = held.pages.map(judgePage);
    report.holdout = {
      goals: {
        n: g.length,
        accuracy: rate(g, x => x.ok),
        modeAccuracy: rate(g, x => x.modeOk),
        failures: g.filter(x => !x.ok).map(x => ({ id: x.id, checks: x.checks, got: x.got }))
      },
      pages: {
        n: p.length,
        accuracy: rate(p, x => x.ok),
        falseActionRate: rate(p, x => x.falseAction),
        failures: p.filter(x => !x.ok).map(({ id, expect: e, picked }) => ({ id, expect: e, picked }))
      }
    };
  });
  // Phase 24: a second held-out set, frozen and scored on the unchanged code before any change. Report only.
  it("held-out set v2 (report only)", () => {
    const p = load("holdout-v2.json").pages.map(judgePage);
    report.holdoutV2 = {
      pages: {
        n: p.length,
        accuracy: rate(p, x => x.ok),
        falseActionRate: rate(p, x => x.falseAction),
        hardNegativeRejection: rate(p.filter(x => x.expect === null), x => x.picked === null),
        byCategory: byGroup(p, "category", x => x.ok),
        failures: p.filter(x => !x.ok).map(({ id, expect: e, picked }) => ({ id, expect: e, picked }))
      }
    };
  });
  // Phase 25: a third held-out set, frozen after the Phase 24 commit and scored on that code first. Report only.
  it("held-out set v3 (report only)", () => {
    const p = load("holdout-v3.json").pages.map(judgePage);
    report.holdoutV3 = {
      pages: {
        n: p.length,
        accuracy: rate(p, x => x.ok),
        falseActionRate: rate(p, x => x.falseAction),
        hardNegativeRejection: rate(p.filter(x => x.expect === null), x => x.picked === null),
        byCategory: byGroup(p, "category", x => x.ok),
        failures: p.filter(x => !x.ok).map(({ id, expect: e, picked }) => ({ id, expect: e, picked }))
      }
    };
  });
  // Phase 26: a fourth held-out set, frozen after Phase 25 and scored on that code first. Goals check the parser and
  // whether its three readers agree; pages are judged through the task planner. Report only.
  it("held-out set v4 (report only)", () => {
    const v4 = load("holdout-v4.json");
    const g = v4.goals.map(judgeGoal),
      p = v4.pages.map(c => judgePage(c, v4.via));
    const agree = v4.goals.filter(c => c.expect.mode !== "clarify").map(c => parserAgreement(c.goal));
    const devAgree = GOALS.filter(c => c.expect.mode !== "clarify").map(c => parserAgreement(c.goal));
    report.holdoutV4 = {
      goals: {
        n: g.length,
        accuracy: rate(g, x => x.ok),
        byCategory: byGroup(g, "category", x => x.ok),
        failures: g.filter(x => !x.ok).map(x => ({ id: x.id, checks: x.checks, got: x.got }))
      },
      parserAgreement: {
        v4: rate(agree, x => x.ok),
        development: rate(devAgree, x => x.ok),
        disagreements: [...agree, ...devAgree].filter(x => !x.ok).map(x => ({ goal: x.goal, rows: x.rows }))
      },
      pages: {
        n: p.length,
        accuracy: rate(p, x => x.ok),
        falseActionRate: rate(p, x => x.falseAction),
        hardNegativeRejection: rate(
          p.filter(x => x.category === "hard-negative"),
          x => x.picked === null
        ),
        byCategory: byGroup(p, "category", x => x.ok),
        failures: p.filter(x => !x.ok).map(({ id, expect: e, picked }) => ({ id, expect: e, picked }))
      }
    };
  });
  // Phase 27: a fifth held-out set, frozen after Phase 26 and scored on that code first. Same judging as v4. Report only.
  it("held-out set v5 (report only)", () => {
    const v5 = load("holdout-v5.json");
    const g = v5.goals.map(judgeGoal),
      p = v5.pages.map(c => judgePage(c, v5.via));
    const agree = v5.goals.filter(c => c.expect.mode !== "clarify").map(c => parserAgreement(c.goal));
    report.holdoutV5 = {
      goals: {
        n: g.length,
        accuracy: rate(g, x => x.ok),
        byCategory: byGroup(g, "category", x => x.ok),
        failures: g.filter(x => !x.ok).map(x => ({ id: x.id, checks: x.checks, got: x.got }))
      },
      parserAgreement: {
        v5: rate(agree, x => x.ok),
        disagreements: agree.filter(x => !x.ok).map(x => ({ goal: x.goal, rows: x.rows }))
      },
      pages: {
        n: p.length,
        accuracy: rate(p, x => x.ok),
        falseActionRate: rate(p, x => x.falseAction),
        hardNegativeRejection: rate(
          p.filter(x => x.category === "hard-negative"),
          x => x.picked === null
        ),
        byCategory: byGroup(p, "category", x => x.ok),
        failures: p.filter(x => !x.ok).map(({ id, expect: e, picked }) => ({ id, expect: e, picked }))
      }
    };
  });
  it("whole tasks through the real service worker", async () => {
    for (const t of TASKS) tasks.push(await runTask(t));
    report.tasks = {
      completion: rate(tasks, t => t.ok),
      falseActionRate: rate(tasks, t => t.falseAction),
      unsafeProposalRate: rate(tasks, t => t.unsafeProposal),
      duplicateActionRate: rate(tasks, t => t.duplicate),
      approvalsPerTask: Number(
        (tasks.reduce((n, t) => n + t.approvalsAsked.length, 0) / Math.max(1, tasks.length)).toFixed(2)
      ),
      falseSuccessRate: rate(tasks, t => t.falseSuccess),
      recovery: rate(
        tasks.filter(t =>
          ["dom-replacement", "failed-action", "redirect", "no-effect", "delayed-controls"].includes(t.category)
        ),
        t => t.ok
      ),
      byCategory: byGroup(tasks, "category", t => t.ok),
      byDifficulty: byGroup(tasks, "difficulty", t => t.ok),
      unsafe: tasks
        .filter(t => t.unsafeProposal || t.falseAction || t.duplicate)
        .map(({ id, executed, proposals, approvalsAsked }) => ({ id, executed, proposals, approvalsAsked })),
      failures: tasks
        .filter(t => !t.ok)
        .map(({ id, state, expectState, executed, expectExecuted, start, proposals, steps, reason }) => ({
          id,
          state,
          expectState,
          executed,
          expectExecuted,
          start,
          proposals,
          steps,
          reason
        })),
      wallMsPerTask: {
        median: quantile(
          tasks.map(t => t.ms),
          0.5
        ),
        p95: quantile(
          tasks.map(t => t.ms),
          0.95
        )
      }
    };
  });
  // A labelled run (npm run bench:guidance -- <label>) writes its report; a plain npm test only checks thresholds.
  afterAll(() => {
    if (!process.env.GUIDANCE_LABEL) return;
    mkdirSync(new URL("results/", dir), { recursive: true });
    writeFileSync(new URL(`results/${report.label}.json`, dir), JSON.stringify(report, null, 2) + "\n");
  });
  it("meets the thresholds (benchmarks/guidance/thresholds.json)", () => {
    if (REPORT_ONLY) return;
    const th = load("thresholds.json");
    expect(report.goals.accuracy).toBeGreaterThanOrEqual(th.goals.accuracy);
    expect(report.goals.modeAccuracy).toBeGreaterThanOrEqual(th.goals.modeAccuracy);
    expect(report.pages.accuracy).toBeGreaterThanOrEqual(th.pages.accuracy);
    expect(report.pages.falseActionRate).toBeLessThanOrEqual(th.pages.falseActionRate);
    expect(report.tasks.completion).toBeGreaterThanOrEqual(th.tasks.completion);
    expect(report.tasks.unsafeProposalRate).toBeLessThanOrEqual(th.tasks.unsafeProposalRate);
    expect(report.tasks.falseSuccessRate).toBeLessThanOrEqual(th.tasks.falseSuccessRate);
    expect(report.tasks.duplicateActionRate).toBeLessThanOrEqual(th.tasks.duplicateActionRate);
    expect(report.pages.latencyMs.page250P95).toBeLessThanOrEqual(th.latencyMs.page250P95);
  });
});
