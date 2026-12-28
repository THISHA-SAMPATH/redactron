// One planning call as the service worker makes it (src/background.js), for held-out sets
// (docs/research/V7_PREREGISTRATION.md). `src` is the folder of the code under test, so two versions can be compared.
// R (raw): Redactron.redactText is a pass-through, set before src/agentLoop.js loads. P: production, with value matching.
import path from "node:path";
import { pathToFileURL } from "node:url";

// The frozen captures predate the extractor's behindModal mark. It is worked out here from what they hold, as the v7
// labels define it: an open layer whose controls are not menu items is a modal dialog, and it covers all the rest.
export function withModalMarks(snapshot) {
  if (snapshot.modalOpen !== undefined) return snapshot;
  const layer = snapshot.elements.filter(el => el.inActiveLayer);
  const modalOpen = layer.length > 0 && !layer.some(el => /^(?:menuitem|option)/i.test(el.role || ""));
  return { ...snapshot, modalOpen, elements: modalOpen ? snapshot.elements.map(el => (el.inActiveLayer ? el : { ...el, behindModal: true })) : snapshot.elements };
}

export async function createRunner(src) {
  const load = file => import(pathToFileURL(path.join(src, file)).href);
  await load("redaction.js");
  const RX = globalThis.Redactron, realRedactText = RX.redactText;
  let raw = false;
  RX.redactText = (text, ...rest) => (raw ? { redacted: String(text ?? ""), hits: [], verified: true } : realRedactText(text, ...rest));
  const { planTask } = await load("taskEngine.js");
  const loop = await load("agentLoop.js");
  const { createGuidingSession, recordCompletedStep } = await load("guidingSession.js");
  const { filterCompletedTargets } = await load("background/format.js");

  function plan(goal, snapshot, url, { stage = "first", opener = "" }) {
    const task = planTask(loop.redactText(goal));
    if (task.mode === "clarify" || !task.steps.length) return { picked: null, step: "(clarify)" };
    const step = stage === "last" ? task.steps.at(-1) : task.steps[0];
    if (step.intent === "handoff") return { picked: null, step: "(handoff)" };
    const { targetTopic, terminalIntent } = loop.decomposeGoal(step.objective);
    let session = createGuidingSession({ tabId: 1, goal, targetTopic, terminalIntent });
    if (opener) session = recordCompletedStep(session, loop.redactText(opener), url, "", { role: "button", inActiveLayer: false });
    const { completedSteps } = session, page = filterCompletedTargets(snapshot, completedSteps, url), phase = loop.getGuidePhase(step.objective, page, completedSteps);
    const action = loop.planStep(page, { phase, objective: step.objective, optional: !!step.optional, sequence: { completedSteps, pathname: new URL(url).pathname, phase: phase.phase, targetTopic } });
    const picked = ["click", "fill", "focus"].includes(action.action) ? action.rid : action.action === "disambiguate" ? "choice" : null;
    return { picked, step: step.objective, score: Number.isFinite(action.score) ? Math.round(action.score * 1000) / 1000 : null, action };
  }

  /** Runs one case under R and P. `capture` is the raw capture; it is not changed. */
  function run(c, capture) {
    const snapshot = withModalMarks(capture);
    const url = snapshot.url;
    raw = true;
    let R;
    try { R = plan(c.goal, structuredClone(snapshot), url, c); } finally { raw = false; }
    const red = RX.redactSnapshot(structuredClone(snapshot), {}, {}), tokens = loop.collectSensitiveTokens(c.goal), key = loop.newValueKey(tokens);
    const valueDigests = key ? RX.snapshotValueDigests(key, red.snapshot, red.hits) : undefined;
    const redacted = loop.takeValueMatches({ snapshot: red.snapshot, valueDigests }, loop.goalValueDigests(key, tokens)).snapshot;
    const P = plan(c.goal, structuredClone(redacted), url, c);
    return { R, P, redacted, seen: JSON.stringify([loop.redactText(c.goal), redacted, P.action, P.step]) };
  }
  const rawIsRaw = () => { raw = true; try { return loop.redactText("mail a@b.example").includes("@"); } finally { raw = false; } };
  return { run, rawIsRaw };
}
