// Phase 28: held-out v6 under two conditions (docs/research/PHASE28_PREREGISTRATION.md).
//   P (production): the goal redacted as src/agentLoop.js does it, the snapshot through Redactron.redactSnapshot
//     (rules only; no NER model ships), as src/pageStateExtractor.js extractSnapshot does.
//   R (raw): the goal and snapshot unredacted. Redactron.redactText is wrapped BEFORE src/agentLoop.js loads, in this
//     file only; nothing in src/ has a bypass. Report only: writes benchmarks/guidance/results/<UTILITY_LABEL>.json.
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import "../src/redaction.js";
import { scrubPeople } from "../scripts/bench/scrubPeople.mjs";

const RX = globalThis.Redactron, realRedactText = RX.redactText, redactSnapshot = RX.redactSnapshot;
let RAW = false;
RX.redactText = (text, ...rest) => (RAW ? { redacted: String(text ?? ""), hits: [], verified: true } : realRedactText(text, ...rest));
const { planTask } = await import("../src/taskEngine.js");
const { getGuidePhase, planStep, redactText, collectSensitiveTokens, newValueKey, goalValueDigests, takeValueMatches } = await import("../src/agentLoop.js");

const dir = new URL("../benchmarks/guidance/", import.meta.url);
const set = JSON.parse(readFileSync(new URL("holdout-v6.json", dir), "utf8"));
const captures = JSON.parse(readFileSync(new URL("live-v6/captures.json", dir), "utf8"));
const LIVE = Object.fromEntries(captures.pages.map(page => [page.id, page.snapshot]));
const SYNTHETIC = Object.fromEntries(set.synthetic.map(page => [page.id, page]));

// Same shape as tests/guidanceEval.test.js snapshotOf.
function syntheticSnapshot(page) {
  return {
    url: page.url,
    title: page.title,
    headings: [page.title],
    elements: page.controls.map(([rid, role, name, place, destination, opts = {}]) => ({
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
const rawSnapshot = c => structuredClone(c.page.startsWith("L") ? LIVE[c.page] : syntheticSnapshot(SYNTHETIC[c.page]));

// As tests/guidanceEval.test.js choose(c, "task"), except that the goal is redacted before the task planner, as the
// service worker does (src/background.js). Under R, redactText is the pass-through.
function choose(goal, snapshot) { return choosePlan(goal, snapshot).picked; }
function choosePlan(goal, snapshot) {
  const task = planTask(redactText(goal));
  if (task.mode === "clarify" || !task.steps.length) return { picked: null, plan: null };
  const objective = task.steps[0].objective,
    phase = getGuidePhase(objective, snapshot, []);
  let pathname = "/";
  try { pathname = new URL(snapshot.url).pathname; } catch { /* a redacted URL */ }
  const plan = planStep(snapshot, { phase, objective, sequence: { completedSteps: [], pathname, phase: phase.phase, targetTopic: phase.targetTopic } });
  return { plan, picked: ["click", "fill", "focus"].includes(plan.action) ? plan.rid : plan.action === "disambiguate" ? "choice" : null };
}
function judge(c, picked) {
  return { picked, ok: picked === c.expect, falseAction: c.expect === null ? picked !== null : picked !== null && picked !== "choice" && picked !== c.expect };
}
// Values known to be sensitive: every rule hit on the raw goal and snapshot, plus the synthetic rows' items.
function sensitiveValues(c, snapshot) {
  const values = new Set([...realRedactText(c.goal, {}, [], { namespace: "GOAL_", profile: "goal" }).hits, ...redactSnapshot(snapshot, {}, {}).hits].map(hit => hit.original));
  if (c.page.startsWith("S")) for (const control of SYNTHETIC[c.page].controls) if (control[5]?.item) values.add(control[5].item);
  for (const m of c.goal.matchAll(/[\w.+-]+@[\w-]+\.[\w.]+/g)) values.add(m[0]);
  return [...values].filter(v => v.length >= 4);
}

// Independent of the rules: the values planted on synthetic pages and in their goals, and, for name targets, the
// target's own name. Each unique value counts once.
const PLANTED = /[\w.+-]+@[\w-]+\.[\w.]+|\+\d[\d ]{9,16}\d|[A-Z]{2}\d{2}(?: [A-Z0-9]{4}){3,7}(?: [A-Z0-9]{1,4})?/g;
const planted = new Map(), names = new Map();
const note = (map, value, seen) => map.set(value, (map.get(value) || false) || seen.includes(value));

const cases = set.cases.map(c => {
  const raw = rawSnapshot(c);
  RAW = true;
  const r = judge(c, choose(c.goal, structuredClone(raw)));
  RAW = false;
  // P: production, with step 3's value fingerprints (key on both sides, as src/background.js and src/content.js do).
  // P0: the redacted path without them (Phase 28 before step 3).
  const red = redactSnapshot(structuredClone(raw), {}, {}),
    tokens = collectSensitiveTokens(c.goal),
    key = newValueKey(tokens),
    digests = key ? RX.snapshotValueDigests(key, red.snapshot, red.hits) : undefined,
    redacted = takeValueMatches({ snapshot: red.snapshot, valueDigests: digests }, goalValueDigests(key, tokens)).snapshot,
    planned = choosePlan(c.goal, redacted),
    p = judge(c, planned.picked),
    p0 = judge(c, choose(c.goal, redactSnapshot(structuredClone(raw), {}, {}).snapshot)),
    seen = JSON.stringify([redactText(c.goal), redacted, planned.plan]),
    fingerprintOut = Object.values(digests || {}).flat().some(item => seen.includes(item.digest)),
    known = sensitiveValues(c, raw),
    leaked = known.filter(value => seen.includes(value));
  if (c.source === "synthetic") {
    for (const control of SYNTHETIC[c.page].controls) for (const m of `${control[2]} ${control[5]?.item || ""}`.matchAll(PLANTED)) note(planted, m[0], seen);
    for (const m of c.goal.matchAll(PLANTED)) note(planted, m[0], seen);
  }
  if (c.split === "name-target") note(names, raw.elements.find(el => el.rid === c.expect)?.accessibleName || "", seen);
  return { id: c.id, split: c.split, source: c.source || "live", goal: c.goal, expect: c.expect, R: r, P: p, P0: p0, valueMatched: !!redacted.valueMatches, fingerprintOut, sensitive: known.length, leaked };
});

const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : null);
function summary(rows) {
  const out = { n: rows.length };
  for (const k of ["R", "P", "P0"]) {
    const negatives = rows.filter(row => row.expect === null);
    out[k] = { accuracy: pct(rows.filter(row => row[k].ok).length, rows.length), wrongPicks: pct(rows.filter(row => row[k].falseAction).length, rows.length), refusedNegatives: negatives.length ? pct(negatives.filter(row => row[k].picked === null).length, negatives.length) : null };
  }
  out.delta = Object.fromEntries(["accuracy", "wrongPicks", "refusedNegatives"].map(m => [m, out.R[m] === null ? null : Math.round((out.P[m] - out.R[m]) * 10) / 10]));
  out.changed = rows.filter(row => row.R.picked !== row.P.picked).map(row => `${row.id}: R=${row.R.picked} P=${row.P.picked} expect=${row.expect}`);
  return out;
}
const splits = {};
for (const split of [...new Set(cases.map(c => c.split))]) splits[split] = summary(cases.filter(c => c.split === split));
splits["pii-target (live)"] = summary(cases.filter(c => c.split === "pii-target" && c.source === "live"));
splits["pii-target (synthetic)"] = summary(cases.filter(c => c.split === "pii-target" && c.source === "synthetic"));
const knownTotal = cases.reduce((n, c) => n + c.sensitive, 0), leakedTotal = cases.reduce((n, c) => n + c.leaked.length, 0);
const report = {
  label: process.env.UTILITY_LABEL || "latest",
  set: { cases: set.cases.length, captures: set.capturesSha256 },
  all: summary(cases),
  splits,
  fingerprintsInOutput: cases.filter(c => c.fingerprintOut).map(c => c.id),
  leakage: { planted: { unique: planted.size, leakedUnderP: [...planted.values()].filter(Boolean).length, leaked: [...planted].filter(([, v]) => v).map(([k]) => k) }, names: { targets: names.size, passedThroughUnderP: [...names.values()].filter(Boolean).length }, ruleHits: knownTotal, leakedUnderP: leakedTotal, rate: pct(leakedTotal, knownTotal), bySplit: Object.fromEntries(Object.keys(splits).filter(s => !s.includes("(")).map(s => [s, cases.filter(c => c.split === s).flatMap(c => c.leaked.map(v => `${c.id}:${v}`))])) },
  cases
};

describe("Phase 28 held-out v6: raw vs redacted (report only)", () => {
  it("runs every case under both conditions and writes the report", () => {
    expect(cases).toHaveLength(set.cases.length);
    // Condition R really is raw: if src/agentLoop.js bound another redaction function, R would silently equal P.
    RAW = true;
    const rawGoal = redactText("mail a@b.example");
    RAW = false;
    expect(rawGoal).toContain("@");
    expect(planted.size).toBeGreaterThan(10);
    // Step 3: no value fingerprint ever reaches a snapshot the planner sees or a plan it returns.
    expect(report.fingerprintsInOutput).toEqual([]);
    // Condition P really is redacted: no goal email reaches the planner's goal text.
    for (const c of cases.filter(row => /@/.test(row.goal))) expect(redactText(c.goal)).not.toMatch(/@/);
    if (process.env.UTILITY_LABEL) writeFileSync(new URL(`results/${report.label}.json`, dir), JSON.stringify(report, null, 2) + "\n");
    console.log(JSON.stringify({ all: report.all, splits: Object.fromEntries(Object.entries(splits).map(([k, v]) => [k, { n: v.n, R: v.R, P: v.P, changed: v.changed }])), leakage: report.leakage }, null, 1));
  });
});

describe("Phase 28 capture scrub (scripts/bench/scrubPeople.mjs)", () => {
  const el = (rid, accessibleName, destination = "", extra = {}) => ({ rid, accessibleName, label: accessibleName, text: accessibleName, destination, ...extra });
  it("replaces handles and names by rule, the same everywhere on the page, and nothing else", () => {
    const { snapshot, replaced } = scrubPeople({
      title: "News",
      headings: [],
      elements: [
        el("r1", "jdoe42", "https://news.example/user"),
        el("r2", "Story by jdoe42 about Tosh.0"),
        el("r3", "github.com/some-dev", "https://news.example/from"),
        el("r4", "some-dev/tool: a tool", "https://github.com/some-dev/tool"),
        el("r5", "commits by jsmith Jane Smith (jsmith)", "https://git.example/commits"),
        el("r6", "Jane Smith wrote this", "", { semanticDescriptor: "link: Jane Smith wrote this" }),
        el("r7", "commits by Copilot Copilot"),
        el("r8", "Settings")
      ]
    });
    expect(replaced).toBe(4);
    const names = snapshot.elements.map(e => e.accessibleName);
    expect(names).toEqual(["user01", "Story by user01 about Tosh.0", "github.com/handle01", "handle01/tool: a tool", "commits by contributor01 Contributor 01 (contributor01)", "Contributor 01 wrote this", "commits by Copilot Copilot", "Settings"]);
    expect(snapshot.elements[3].destination).toBe("https://github.com/handle01/tool");
    expect(snapshot.elements[5].semanticDescriptor).toBe("link: Contributor 01 wrote this");
    expect(snapshot.elements.map(e => e.rid)).toEqual(["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8"]);
  });
  it("leaves a page with no people unchanged", () => {
    const page = { title: "Docs", headings: ["Tutorial"], elements: [el("r1", "Tutorial", "https://docs.example/t")] };
    expect(scrubPeople(page)).toEqual({ snapshot: page, replaced: 0 });
  });
});
