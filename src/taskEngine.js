import { conceptsOf, sameConcept, saysSuccess } from "./semanticConcepts.js";
import {
  FORM_CREATE,
  GET_VERB,
  VERB,
  WORD,
  asksAbout,
  isPlaceName,
  intentOf,
  leadingVerb,
  splitUnknownVerbs,
  tidy,
  topicOf
} from "./goalParser.js";

// Phase 18: the task engine. One goal in plain words becomes an ordered list of steps, each with its own objective,
// expected outcome, risk and retry budget, and the task moves through explicit states. This module is pure: it holds
// no secrets, touches no page and authorizes nothing. The service worker (src/background.js) asks it what the current
// step is and whether the page now shows that step's outcome; every page action still goes through grounding, policy,
// the side-panel approval and the execute-time checks, exactly as for a one-step guide.
//
// Input is always the already-redacted goal (goal values appear as [GOAL_<TYPE>_<n>] placeholders), so nothing here,
// and nothing it returns or persists, holds an original sensitive value.

export const TASK_STATES = Object.freeze([
  "CREATED",
  "PLANNING",
  "READY",
  "RUNNING",
  "WAITING_FOR_APPROVAL",
  "WAITING_FOR_USER",
  "VERIFYING",
  // Phase 23: the page changed under a step (a control re-created, or refused before it ran). Nothing runs in this
  // state: the page is read again and the step planned again, and every action still needs its own approval.
  "RECOVERING",
  "PAUSED",
  "COMPLETED",
  "FAILED",
  "CANCELLED"
]);
const FINAL = new Set(["COMPLETED", "FAILED", "CANCELLED"]);
// Allowed moves. Anything else is refused (transition() returns null), so a bug cannot, for example, revive a
// cancelled task or jump from "waiting for approval" straight to "completed".
const NEXT = {
  CREATED: ["PLANNING", "CANCELLED"],
  PLANNING: ["READY", "FAILED", "CANCELLED"],
  READY: ["RUNNING", "PAUSED", "CANCELLED"],
  RUNNING: [
    "RUNNING",
    "RECOVERING",
    "WAITING_FOR_APPROVAL",
    "WAITING_FOR_USER",
    "VERIFYING",
    "PAUSED",
    "COMPLETED",
    "FAILED",
    "CANCELLED"
  ],
  WAITING_FOR_APPROVAL: ["RUNNING", "VERIFYING", "PAUSED", "FAILED", "CANCELLED"],
  VERIFYING: ["RUNNING", "RECOVERING", "WAITING_FOR_USER", "PAUSED", "COMPLETED", "FAILED", "CANCELLED"],
  // Recovery never leads straight to running an action: it goes back to RUNNING, which reads and plans again.
  RECOVERING: ["RUNNING", "PAUSED", "FAILED", "CANCELLED"],
  WAITING_FOR_USER: ["COMPLETED", "CANCELLED"],
  PAUSED: ["RUNNING", "CANCELLED", "FAILED"],
  COMPLETED: [],
  FAILED: [],
  CANCELLED: []
};
// Phase 23: ten steps (was eight). The session's own limit of 12 approved actions (src/capabilityBroker.js) is unchanged.
export const MAX_TASK_STEPS = 10;
// A paused task can be resumed for this long; after that it is stale and is discarded.
export const TASK_STALE_MS = 30 * 60 * 1000;
const MAX_ATTEMPTS = 2;

export function canTransition(from, to) {
  return Array.isArray(NEXT[from]) && NEXT[from].includes(to);
}
/** @returns {object|null} the task in its new state, or null when the move is not allowed. */
export function transition(task, to, reason = "", now = Date.now()) {
  if (!task || !canTransition(task.state, to)) return null;
  return { ...task, state: to, reason: String(reason || "").slice(0, 60), updatedAt: now };
}
export function isFinal(task) {
  return !!task && FINAL.has(task.state);
}

// ---- Planning: split the goal into ordered clauses, one step each. ----
// Phase 26: the words of a clause (its verb, intent and topic) are read by src/goalParser.js, shared with the step
// planner and the fill detector.
const SPLIT = new RegExp(
  String.raw`\s*(?:[;\n]|,\s*(?:and\s+)?(?:then\s+)?|\s(?:and\s+)?then\s|\s(?:and\s+)?after\s+that\s|\s(?:and\s+)?next\s|\s->\s|\s→\s|\s>\s|\sand\s(?=(?:${VERB})\b))\s*`,
  "giu"
);
const NUMBERED = /(?:^|\s)\d{1,2}[.)]\s+/g;
function objectiveOf(intent, clause, topic) {
  // "navigate to", "find", "go to" all mean open; the other verbs are kept, since the planner reads them
  // ("add people" looks for an Add control, "type V into F" names the value and the field).
  // Phase 26: "download my data" keeps its verb: the planner looks for a Download control, not a Data link.
  if (intent === "open" && GET_VERB.test(leadingVerb(clause)?.word || "")) return tidy(clause).slice(0, 160);
  if (intent === "open") return `open ${topic}`.trim().slice(0, 160);
  // "dismiss" is a verb only of closing, so the planner never takes "Accept all cookies" or "Delete" for it.
  if (intent === "dismiss") return `dismiss ${topic}`.trim().slice(0, 160);
  return tidy(clause).slice(0, 160);
}
const EXPECTED = {
  open: topic => `A page or panel about “${topic}” is open`,
  fill: () => "The field holds the text, and the page confirmed it",
  create: topic => `“${topic}” is created, or its form is ready`,
  edit: topic => `The change to “${topic}” is applied`,
  delete: topic => `“${topic}” is removed, or its confirmation is shown`,
  play: topic => `“${topic || "the item"}” is playing`,
  dismiss: topic => `“${topic}” is closed, or was not shown`,
  handoff: () => "You review the result and finish it yourself",
  start: topic => `The form or dialog to create “${topic}” is open`,
  commit: topic => `“${topic}” is created or saved, and the page shows the result`
};
const RISK = {
  open: "low",
  play: "low",
  dismiss: "low",
  fill: "medium",
  create: "consequential",
  edit: "consequential",
  delete: "consequential",
  handoff: "consequential",
  start: "low",
  commit: "consequential"
};

// Phase 19: a request to be told how, rather than to have it done. Redactron then explains the next step on the page
// in front of you and never proposes an action.
const EXPLAIN =
  /^\s*(?:how\s+(?:do|can|would|should|could)\s+(?:i|we|you)\s+|how\s+to\s+|where\s+(?:do|can)\s+(?:i|we)\s+|where\s+(?:is|are)\s+|show\s+me\s+how\s+(?:to\s+)?|walk\s+me\s+through\s+(?:how\s+to\s+)?|explain\s+how\s+(?:to\s+)?|what\s+are\s+the\s+steps\s+to\s+)/i;
export function goalMode(goal) {
  return EXPLAIN.test(String(goal || "")) ? "explain" : "do";
}
// Phase 21: "open billing, no wait, open invoices", "go to settings, actually the profile page": the words after the
// correction replace the clause before it (and keep its verb when they have none).
const CORRECTION =
  /\s*[,;.]\s*(?:no,?\s+)?(?:wait,?\s+)?(?:no\s+wait|actually|sorry,?\s+i\s+meant?|i\s+meant?|scratch\s+that|correction:?|i\s+mean|instead)\s*,?\s*/i;
const CLAUSES = text =>
  text
    .replace(NUMBERED, "; ")
    .split(SPLIT)
    .flatMap(splitUnknownVerbs)
    .map(part => part.replace(/^(?:and|then|also|finally|lastly)\s+/i, "").trim())
    .filter(part => part && /[\p{L}\p{N}\]]/u.test(part));
function applyCorrections(text) {
  let work = text;
  for (let guard = 0; guard < 5; guard++) {
    const match = CORRECTION.exec(work);
    if (!match || !match.index) break;
    const before = CLAUSES(work.slice(0, match.index)),
      replaced = before.pop() || "",
      after = work.slice(match.index + match[0].length).trim();
    if (!after) break;
    const verb = leadingVerb(replaced);
    const fixed = leadingVerb(after) || !verb ? after : `${verb.word} ${after}`;
    work = [...before, fixed].join("; ");
  }
  return work;
}
// Phase 21: the one condition Redactron follows is whether something is shown: "if there is a cookie banner, close
// it". It becomes an optional step (skipped when nothing like it is on the page). Any other condition ("if asked to
// sign in, stop") is not guessed at: the user is asked to say the steps instead.
const IF_SHOWN =
  /^\s*if\s+(?:there\s+(?:is|are)|there's|you\s+see|it\s+shows)?\s*(?:an?\s+|the\s+|any\s+)?(.+?)\s*(?:is\s+(?:shown|open|there)\s*)?(?:,\s*|\s+then\s+)(close|dismiss|hide|skip)\s+(?:it|them|that)\b[\s,;]*(?:and\s+)?(?:then\s+)?/i;
const CONDITION = /^(?:if|unless|otherwise|when|whenever|in\s+case|only\s+if)\b/i;
// "named web-1", "called Apollo", "with the name X", "titled X".
const NAMED =
  /\s*\b(?:named|called|titled|with\s+(?:the\s+|a\s+)?(?:name|title)(?:\s+of)?)\s+("[^"]+"|'[^']+'|\[GOAL_[A-Z0-9_]+\]|[^\s,;]+)/i;
// "change my display name to Sam", "set the timezone to UTC", "rename the board to Q3".
const CHANGE_TO =
  /^\s*(?:change|set|update|rename|modify|edit)\s+(?:my\s+|the\s+|our\s+)?(.+?)\s+to\s+("[^"]+"|'[^']+'|.+?)\s*$/i;
const unquote = value =>
  String(value || "")
    .replace(/^["']|["']$/g, "")
    .trim();
/**
 * Phase 19: the intermediate outcomes a one-line create or change request needs, whatever the site calls them:
 * reach the right area (skipped when the page is already past it), open the form, fill what the user gave, and
 * commit (consequential: it needs an approval with the box ticked). Without a value to fill, a create request stays
 * one step, which already follows the opener to its form (src/guidingSession.js).
 */
function expand(step, alone = false) {
  // Phase 26: only the form-creating verbs expand; "follow this podcast" or "book a table" is one step in its own words.
  if (step.intent === "create" && FORM_CREATE.test(leadingVerb(step.clause)?.word || "")) {
    const named = step.clause.match(NAMED);
    // Phase 20: "create an instance" on its own is still a task of several steps: reach the area, open the form, then
    // the form's own create control (approval with the box ticked; a real form submission is never clicked and is
    // handed to the user instead). Inside a longer goal the user's own clauses say what comes next.
    if (!named && alone && step.topic)
      return [
        { intent: "open", topic: step.topic, clause: `open ${step.topic}`, optional: true },
        { intent: "start", topic: step.topic, clause: `create ${step.topic}` },
        { intent: "commit", topic: step.topic, clause: `create ${step.topic}` }
      ];
    if (!named) return [step];
    const rest = step.clause.replace(NAMED, " ").replace(/\s+/g, " ").trim(),
      topic = topicOf(rest) || step.topic,
      value = unquote(named[1]);
    return [
      { intent: "open", topic, clause: `open ${topic}`, optional: true },
      { intent: "start", topic, clause: `create ${topic}` },
      { intent: "fill", topic: "name", clause: `type ${value} into name`, value, field: "name" },
      { intent: "commit", topic, clause: `create ${topic}` }
    ];
  }
  if (step.intent === "edit") {
    const change = step.clause.match(CHANGE_TO);
    if (!change) return [step];
    const field = topicOf(change[1]) || unquote(change[1]),
      value = unquote(change[2]);
    return [
      { intent: "open", topic: field, clause: `open ${field}`, optional: true },
      { intent: "fill", topic: field, clause: `type ${value} into ${field}`, value, field },
      { intent: "commit", topic: field, clause: `save ${field}` }
    ];
  }
  return [step];
}

/**
 * Turn a redacted goal into a task. A goal with one clause is a one-step task (the same guide as before).
 * @param {string} safeGoal the goal after redaction (placeholders only)
 */
export function planTask(safeGoal, { tabId = null, origin = "", now = Date.now(), id = "" } = {}) {
  const goal = String(safeGoal || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2000);
  let task = {
    id: /^[\w-]{8,64}$/.test(id) ? id : `t${now.toString(36)}`,
    goal,
    state: "CREATED",
    reason: "",
    tabId: Number.isInteger(tabId) ? tabId : null,
    origin: typeof origin === "string" ? origin.slice(0, 200) : "",
    steps: [],
    current: 0,
    createdAt: now,
    updatedAt: now
  };
  task = transition(task, "PLANNING", "", now);
  task.mode = goalMode(goal);
  const work =
    goal
      .replace(EXPLAIN, "")
      .replace(/\?+\s*$/, "")
      .trim() || goal;
  const steps = [];
  let unclear = "";
  let rest = applyCorrections(work);
  const shown = IF_SHOWN.exec(rest);
  if (shown) {
    const topic = topicOf(shown[1]);
    if (topic) steps.push({ intent: "dismiss", topic, clause: `dismiss ${topic}`, optional: true });
    rest = rest.slice(shown[0].length);
  }
  const clauses = CLAUSES(rest);
  if (clauses.some(clause => CONDITION.test(clause))) unclear = "condition";
  for (const clause of clauses) {
    const intent = intentOf(clause);
    let topic = topicOf(clause);
    // "open it", "complete it": a step with no topic of its own continues the previous one.
    if (!topic && intent !== "handoff" && intent !== "fill" && steps.length) topic = steps.at(-1).topic;
    // A clause that names nothing is skipped; if nothing at all is left, the user is asked (below).
    if (!topic && intent !== "handoff" && intent !== "fill" && intent !== "play") continue;
    // A repeated clause adds nothing: "open settings, settings".
    if (steps.some(step => step.intent === intent && step.topic === topic && intent !== "fill")) continue;
    steps.push(...expand({ intent, topic, clause }, clauses.length === 1 && !shown));
  }
  // A goal that is only "help" names nothing to do.
  if (/^\s*(?:help|help\s+me|\?+)\s*[.!?]*\s*$/i.test(goal)) unclear = "target";
  if (unclear || !steps.length || (steps.every(step => step.intent === "handoff") && !topicOf(rest))) {
    // Phase 21: nothing here says what to act on. Redactron asks instead of guessing (it used to click whatever
    // matched "the button"). Nothing is planned, so nothing can be proposed.
    task.mode = "clarify";
    task.unclear = unclear || "target";
    task.steps = [];
    return transition(task, "FAILED", "unclear", now);
  }
  // A goal that is only a hand-off ("complete it") or that yields nothing becomes one step of the whole goal.
  if (!steps.length || steps.every(step => step.intent === "handoff"))
    steps.splice(0, steps.length, {
      intent: intentOf(goal) === "handoff" || intentOf(goal) === "dismiss" ? "open" : intentOf(goal),
      topic: topicOf(work),
      clause: work
    });
  const capped = steps.slice(0, MAX_TASK_STEPS);
  task.steps = capped.map((step, index) => ({
    id: `s${index + 1}`,
    index,
    intent: step.intent,
    topic: step.topic,
    clause: String(step.clause || "").slice(0, 160),
    // A single-clause goal keeps its own words, so a one-step task plans exactly as the guide always did.
    objective:
      capped.length === 1 && clauses.length === 1 && !shown && step.intent !== "handoff" && step.intent !== "dismiss"
        ? work
        : objectiveOf(
            step.intent === "start" || step.intent === "commit" ? "create" : step.intent,
            step.clause,
            step.topic
          ),
    text: describeStep(step),
    expected: EXPECTED[step.intent](step.topic),
    risk: RISK[step.intent],
    // Every action needs its own approval in the side panel. A consequential step also needs the box ticked.
    // Every action in every step needs its own approval in the side panel; the policy adds an acknowledgement box
    // for high-impact ones. A hand-off step is never done by Redactron.
    approval: step.intent === "handoff" ? "you do it" : "each action approved",
    dependsOn: index > 0 ? [`s${index}`] : [],
    status: index === 0 ? "active" : "pending",
    outcome: "",
    attempts: 0,
    maxAttempts: MAX_ATTEMPTS,
    actions: [],
    excluded: [],
    optional: !!step.optional,
    ...(step.value !== undefined
      ? { value: String(step.value).slice(0, 500), field: String(step.field || "").slice(0, 80) }
      : {})
  }));
  task.truncated = steps.length > MAX_TASK_STEPS;
  return transition(task, "READY", task.steps.length > 1 ? "planned" : "single", now);
}
const capital = text => text.charAt(0).toLocaleUpperCase() + text.slice(1);
function describeStep({ intent, topic, clause, optional }) {
  const t = topic || "it";
  const text = {
    open: `Open ${t}`,
    fill: capital(tidy(clause)),
    create: capital(tidy(clause)),
    edit: `Change ${t}`,
    delete: `Delete ${t}`,
    play: `Play ${t}`,
    dismiss: optional ? `If “${t}” is shown, close it` : `Close ${t}`,
    handoff: `Your turn: ${tidy(clause)}`,
    start: `Open the form to create ${t}`,
    commit: capital(tidy(clause)).replace(/^Save /, "Save the change to ")
  }[intent];
  return text.slice(0, 120);
}

export function currentStep(task) {
  return task?.steps?.[task.current] || null;
}
function withStep(task, patch, now) {
  const steps = task.steps.map((step, index) => (index === task.current ? { ...step, ...patch } : step));
  return { ...task, steps, updatedAt: now };
}

// ---- Verifying a step against the page as it is now. ----
// Word endings only ("invitation"/"invite" → "invit", "settings"/"setting" → "sett"); "level1" and "level2" stay apart.
const stem = word => {
  const root = word.replace(/(?:ations?|ions?|ings?|ers?|ed|es|s|e)$/u, "");
  return root.length >= 4 ? root : word;
};
function pageWords(snapshot) {
  let path = "";
  try {
    path = decodeURIComponent(new URL(snapshot?.url).pathname).replace(/[-_/]+/g, " ");
  } catch {}
  // Phase 25: a single-page app's hash route ("#/settings/billing") is where the user is, like the path.
  try {
    path += " " + decodeURIComponent(String(snapshot?.route || "")).replace(/[-_/]+/g, " ");
  } catch {}
  // Where the user is: title, main heading, path and an open dialog's name. Links and buttons elsewhere on the page
  // are where the guide could go, not where it is, so they do not count. Nor do later headings: Wikipedia's Main Page
  // has "Help us improve this article!", which is not the Help page (live finding).
  const layer = (snapshot?.elements || []).filter(el => el.inActiveLayer && el.dialogName).map(el => el.dialogName);
  return new Set(
    `${snapshot?.title || ""} ${(snapshot?.headings || []).slice(0, 1).join(" ")} ${path} ${layer.join(" ")}`
      .toLocaleLowerCase()
      .match(WORD) || []
  );
}
// Words that say what kind of thing the topic is, not which one: "my redactron repository" is shown by a page about
// redactron, which rarely says "repository". They are dropped from the check when a specific word remains.
const KIND_WORDS = new Set(
  "repository repositories repo repos project projects page pages site website section area screen panel tab list dashboard".split(
    " "
  )
);
/** Every specific word of the step's topic is covered by where the user now is (allowing word endings). */
export function topicShown(topic, snapshot, effectiveLabels = []) {
  const all = [
    ...new Set(
      String(topic || "")
        .toLocaleLowerCase()
        .match(WORD) || []
    )
  ];
  const specific = all.filter(token => !KIND_WORDS.has(token));
  const tokens = specific.length ? specific : all;
  if (!tokens.length) return false;
  const words = pageWords(snapshot);
  for (const label of effectiveLabels)
    for (const word of String(label).toLocaleLowerCase().match(WORD) || []) words.add(word);
  const stems = new Set([...words].map(stem));
  // Phase 19: the same meaning in the title or main heading counts ("invitation" is shown by "Add people to …",
  // "settings" by "Preferences"). Only there: a word deeper in the page is not where the user is.
  const main = mainText(snapshot);
  // Phase 21: a same-meaning word counts only once this step's own action changed the page. Before that, only the
  // page's own words show the user is already there: a "Team" page is not proof that "members" is open (live
  // browser finding: the task reported done without a click), though after clicking "Members" it may well say "Team".
  const byMeaning = effectiveLabels.length > 0;
  return tokens.every(token => words.has(token) || stems.has(stem(token)) || (byMeaning && sameConcept(token, main)));
}
/** A short fingerprint of where the page is, to tell whether an action had any visible effect. */
export function pageFingerprint(snapshot) {
  // The number of controls counts too: a section that expands in place (a sidebar group) adds controls, and that is
  // an effect, even though the address, title and headings stay the same.
  // Phase 25: also the hash route and which controls are open, selected, checked, pressed or current. A tab switch,
  // a toggle or an expanded menu changes these and nothing else, and used to count as "no effect".
  const elements = snapshot?.elements || [],
    layer = elements.filter(el => el.inActiveLayer).length;
  const on = elements
    .filter(el => el.state && typeof el.state === "object")
    .map(el => {
      const s = el.state;
      const flags = `${s.expanded === true ? "e" : ""}${s.selected === true ? "s" : ""}${s.checked === true ? "c" : s.checked === "mixed" ? "m" : ""}${s.pressed === true ? "p" : ""}${s.current ? "u" : ""}`;
      return flags ? `${el.rid}:${flags}` : "";
    })
    .filter(Boolean)
    .join(",");
  return `${snapshot?.url || ""}|${snapshot?.route || ""}|${snapshot?.title || ""}|${(snapshot?.headings || []).slice(0, 8).join("/")}|${layer}|${elements.length}|${on}`.slice(
    0,
    1200
  );
}
/** Labels of this step's actions that changed the page: only those count as evidence that the step got somewhere. */
export function effectiveLabels(step) {
  return (step?.actions || []).filter(action => action.effect === true).map(action => action.label);
}

const FILLABLE = el =>
  !el.disabled &&
  !el.readOnly &&
  (String(el.tag || "").toLowerCase() === "textarea" ||
    (String(el.tag || "").toLowerCase() === "input" &&
      !/^(password|hidden|button|submit|reset|checkbox|radio|file|image|search)$/i.test(String(el.type || ""))) ||
    el.contentEditable === true);
/** A form is on screen: a text field that is not a search box, or an open dialog. */
export function hasForm(snapshot) {
  const elements = snapshot?.elements || [];
  return (
    elements.some(el => FILLABLE(el) && String(el.role || "").toLowerCase() !== "searchbox") ||
    elements.some(el => el.inActiveLayer)
  );
}
function mainText(snapshot) {
  return `${snapshot?.title || ""} ${(snapshot?.headings || []).slice(0, 1).join(" ")}`;
}
/**
 * Phase 19: has this step's outcome appeared? Each kind of step has its own evidence, always from the page as it is
 * now, never from the click alone. (A "fill" step is checked against the page's own execution report instead.)
 */
export function stepReached(step, snapshot) {
  if (!step) return false;
  if (step.intent === "open") return openStepReached(step, snapshot);
  const last = step.actions?.at(-1);
  // Phase 21: a banner or dialog is closed when the click on its close control changed the page.
  if (step.intent === "dismiss") return !!last && last.effect === true;
  if (step.intent === "start") {
    // A form for it is already open, or this step's click opened one.
    if (last) return last.effect === true && hasForm(snapshot);
    return hasForm(snapshot) && (topicShown(step.topic, snapshot) || conceptsOf(mainText(snapshot)).has("create"));
  }
  if (step.intent === "commit") {
    if (!last || last.effect !== true) return false;
    let path = "";
    try {
      path = new URL(snapshot?.url).pathname;
    } catch {}
    return (
      path !== last.pathname ||
      !hasForm(snapshot) ||
      saysSuccess(`${mainText(snapshot)} ${(snapshot?.headings || []).join(" ")}`)
    );
  }
  return ["edit", "delete", "create"].includes(step.intent) && actionDone(step, snapshot);
}
// The buttons that only confirm. Not "Continue" or "Next": those often lead to one more page.
const CONFIRMS = /^(?:yes|ok|okay|confirm|done|finish|apply|save|save changes|submit)$/i;
// Verbs whose own button usually opens a form or a list of choices. That click alone proves nothing: a second one with
// the verb, a confirming one, or a page that reports success does.
const NEEDS_FORM =
  /^(?:create|add|invite|make|generate|build|launch|new|upload|attach|book|reserve|edit|update|change|modify|rename|set|reschedule|assign|reset|replace|move)$/i;
// Getting a file changes nothing on the page, so its click counts without a visible effect.
const FILE_VERB = /^(?:download|export|print)$/i;
const ownVerb = step => String(leadingVerb(String(step?.objective || ""))?.word || "").toLocaleLowerCase();
/**
 * The label carries the verb as a word of its own ("Archive board", not "Archived") or says the same ("Sign out"). A
 * bare "Cancel" never does: it is the way out of a dialog as often as the action.
 */
function carries(verb, label) {
  const text = (label.toLocaleLowerCase().match(WORD) || []).join(" ");
  if (!verb || !text || text === "cancel") return false;
  return ` ${text} `.includes(` ${verb} `) || text === verb.replace(/\s+/g, "") || sameConcept(verb, label);
}
/**
 * An action is finished by this step's own click, never by what a page or dialog says: the last click changed the page,
 * it carried the step's verb or confirmed, and nothing is left open (a dialog, a menu, the form or question it led to).
 */
function actionDone(step, snapshot) {
  const last = step.actions?.at(-1),
    verb = ownVerb(step);
  if (!last || !verb || !(last.effect === true || (last.effect === false && FILE_VERB.test(verb)))) return false;
  const elements = snapshot?.elements || [],
    label = String(last.label || "").trim(),
    confirmed = CONFIRMS.test(label);
  if (elements.some(el => el.inActiveLayer) || !(confirmed || carries(verb, label))) return false;
  const main = mainText(snapshot);
  if (saysSuccess(main)) return true;
  if (/\?\s*$/.test(snapshot?.title || "") || /\?\s*$/.test(snapshot?.headings?.[0] || "")) return false;
  const before = step.actions.slice(0, -1).some(action => action.effect === true && carries(verb, String(action.label || "")));
  if (NEEDS_FORM.test(verb) && !confirmed && !before) return false;
  let path = "";
  try {
    path = decodeURIComponent(new URL(snapshot?.url).pathname);
  } catch {}
  const names = elements.filter(el => !el.disabled && !el.item).map(el => String(el.accessibleName || "").trim());
  if (names.some(name => /^(?:yes|confirm)\b/i.test(name))) return false;
  if (path === last.pathname) return true;
  // Another page: not one that is named after the action, has a form, or still offers the action or its confirmation.
  const place = (path.toLocaleLowerCase().match(WORD) || []).join(" ");
  return (
    !` ${place} `.includes(` ${verb} `) &&
    // "Start a new chat" leads to its message box: that form is the outcome.
    (/^(?:start|begin)$/.test(verb) || !hasForm(snapshot)) &&
    !names.some(name => CONFIRMS.test(name) || carries(verb, name))
  );
}
/** "download the report", "start the server": kept as an open step, but being where the report is does not do it. */
function getsSomething(step) {
  return GET_VERB.test(ownVerb(step)) && !isPlaceName(step.clause || step.objective);
}
/**
 * Phase 19: the field a value goes into, by what the field is for ("name" finds "Name", "Instance name", "Title";
 * "display name" finds "Display name"). An open dialog's fields come first. Null when no field fits; the planner then
 * decides as before.
 */
export function pickField(snapshot, hint) {
  const fields = (snapshot?.elements || []).filter(el => /^r\d{1,8}$/.test(el.rid || "") && FILLABLE(el));
  if (!fields.length) return null;
  const words =
    String(hint || "")
      .toLocaleLowerCase()
      .match(WORD) || [];
  const named = el => `${el.accessibleName || ""} ${el.label || ""} ${el.placeholder || ""}`;
  const fit = el => {
    const name = named(el).toLocaleLowerCase(),
      have = new Set((name.match(WORD) || []).map(stem));
    const lexical = words.length ? words.filter(word => have.has(stem(word))).length / words.length : 0;
    return Math.max(lexical, words.length && sameConcept(hint, name) ? 0.6 : 0) + (el.inActiveLayer ? 0.05 : 0);
  };
  const ranked = fields.map(el => ({ el, score: fit(el) })).sort((a, b) => b.score - a.score);
  if (ranked[0].score >= 0.5) return ranked[0].el;
  // No field names it: only an obvious single field in a form or dialog will do.
  const inLayer = fields.filter(el => el.inActiveLayer);
  if (inLayer.length === 1) return inLayer[0];
  return fields.length === 1 ? fields[0] : null;
}

/** The step is open-type and the page already shows its outcome (also before any action: the user may be there). */
export function openStepReached(step, snapshot) {
  if (step?.intent === "open" && getsSomething(step)) return actionDone(step, snapshot);
  if (step?.intent !== "open" || asksAbout(step.clause || step.objective, snapshot)) return false;
  return topicShown(step.topic, snapshot, effectiveLabels(step));
}

export function completeStep(task, outcome, now = Date.now()) {
  const step = currentStep(task);
  if (!step) return task;
  let next = withStep(task, { status: "done", outcome: String(outcome || "Done").slice(0, 160) }, now);
  if (next.current + 1 < next.steps.length) {
    next = { ...next, current: next.current + 1 };
    next = withStep(next, { status: "active" }, now);
    return transition(next, "RUNNING", "next_step", now) || next;
  }
  return transition(next, "COMPLETED", "all_steps", now) || next;
}
/** Record an action the user approved and the page confirmed. effect is filled in when the next page is read. */
export function recordAction(task, { label, pathname, action, fingerprint }, now = Date.now()) {
  const step = currentStep(task);
  if (!step) return task;
  const entry = {
    label: String(label || "control").slice(0, 120),
    pathname: String(pathname || "").slice(0, 300),
    action,
    before: fingerprint,
    effect: null
  };
  return withStep(task, { actions: [...step.actions, entry].slice(-12) }, now);
}
/** Read the page after the last action: did it change anything? Returns { task, noEffect }. */
export function settleEffect(task, snapshot, now = Date.now()) {
  const step = currentStep(task);
  const last = step?.actions?.at(-1);
  if (!last || last.effect !== null) return { task, noEffect: false };
  const effect = last.action === "fill" ? true : pageFingerprint(snapshot) !== last.before;
  // A download that changed nothing visible worked as far as anyone can see: it is not set aside for another control.
  const file = !effect && FILE_VERB.test(ownVerb(step)) && carries(ownVerb(step), String(last.label || ""));
  const actions = step.actions.map((action, index) =>
    index === step.actions.length - 1 ? { ...action, effect } : action
  );
  let next = withStep(task, { actions }, now);
  if (!effect && !file)
    next = withStep(
      next,
      { excluded: [...step.excluded, { label: last.label, pathname: last.pathname }].slice(-12) },
      now
    );
  return { task: next, noEffect: !effect && !file };
}
/** One more try at the current step, if its budget allows. */
export function retryStep(task, why, now = Date.now()) {
  const step = currentStep(task);
  if (!step || step.attempts + 1 >= step.maxAttempts) return null;
  return withStep(task, { attempts: step.attempts + 1, outcome: String(why || "").slice(0, 160) }, now);
}
export function excludeTarget(task, label, pathname, now = Date.now()) {
  const step = currentStep(task);
  if (!step) return task;
  return withStep(
    task,
    {
      excluded: [
        ...step.excluded,
        { label: String(label || "").slice(0, 120), pathname: String(pathname || "") }
      ].slice(-12)
    },
    now
  );
}
/**
 * Phase 21: set aside one element (by its rid), not every control with its name. Used when the page refused to run
 * an action on it: a control the page re-created has a new rid and stays eligible, and a look-alike stays too.
 */
export function excludeElement(task, rid, label, pathname, now = Date.now()) {
  const step = currentStep(task);
  if (!step || !/^r\d{1,8}$/.test(String(rid || ""))) return task;
  return withStep(
    task,
    {
      excluded: [
        ...step.excluded,
        { rid: String(rid), label: String(label || "").slice(0, 120), pathname: String(pathname || "") }
      ].slice(-12)
    },
    now
  );
}
/** Drop controls this step already tried without effect (or that the user declined) from what the planner sees. */
export function withoutExcluded(snapshot, step, pathname) {
  const out = step?.excluded || [];
  if (!out.length) return snapshot;
  const norm = value =>
    String(value || "")
      .toLocaleLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  const elements = (snapshot?.elements || []).filter(
    el =>
      !out.some(
        item =>
          item.pathname === pathname &&
          (item.rid ? item.rid === el.rid : norm(item.label) === norm(el.accessibleName || el.label || el.text))
      )
  );
  return { ...snapshot, elements };
}
/** Change fields of the current step (bookkeeping only: menuTried, outcome). */
export function markStep(task, patch, now = Date.now()) {
  return currentStep(task) ? withStep(task, patch, now) : task;
}
/**
 * Phase 19: the page is already past the current step (a later step's outcome shows, or its control is right here).
 * The steps in between are marked done with that reason, never silently dropped, and the task goes on from there.
 */
export function skipTo(task, index, why, now = Date.now()) {
  if (!task || index <= task.current || index >= task.steps.length) return task;
  const steps = task.steps.map((step, i) =>
    i >= task.current && i < index
      ? { ...step, status: "done", outcome: String(why || "Not needed here.").slice(0, 160) }
      : i === index
        ? { ...step, status: "active" }
        : step
  );
  return { ...task, steps, current: index, updatedAt: now };
}
export function failStep(task, to, why, now = Date.now()) {
  const marked = withStep(
    task,
    { status: to === "PAUSED" ? "active" : "failed", outcome: String(why || "").slice(0, 160) },
    now
  );
  return transition(marked, to, to === "PAUSED" ? "recover" : "step_failed", now) || marked;
}
export function handOff(task, now = Date.now()) {
  const marked = withStep(
    task,
    { status: "yours", outcome: "Your turn: review the page and finish this yourself. Redactron does not submit it." },
    now
  );
  return transition(marked, "WAITING_FOR_USER", "handoff", now) || marked;
}
/**
 * A worker restart in the middle of a task. The task never continues by itself and is never replayed. A step whose
 * action may have been running is reported as uncertain. A task read back from storage holds no goal, so it ends
 * here (FAILED, "interrupted"); the user starts it again from the popup after checking the page.
 */
export function interrupt(task, now = Date.now()) {
  if (!task || isFinal(task) || task.state === "WAITING_FOR_USER") return task;
  const step = currentStep(task);
  const uncertain = task.state === "VERIFYING" || task.state === "WAITING_FOR_APPROVAL";
  const marked = step
    ? withStep(
        task,
        {
          status: "failed",
          outcome: uncertain
            ? "Redactron restarted during this step. Check the page: its last action may or may not have run. Start again from the popup."
            : "Redactron restarted, so the task ended here. Nothing was replayed. Start again from the popup."
        },
        now
      )
    : task;
  return { ...marked, state: "FAILED", reason: uncertain ? "interrupted_uncertain" : "interrupted", updatedAt: now };
}
export function isStale(task, now = Date.now()) {
  return !task || now - (Number(task.updatedAt) || 0) > TASK_STALE_MS;
}

// ---- What may leave the worker: the side panel view and the session-storage record. ----
// Both are built only from the redacted goal, extension-written step text and redacted control labels.
export function taskView(task) {
  if (!task) return null;
  const steps = task.steps.map(step => ({
    n: step.index + 1,
    text: step.text,
    status: step.status,
    expected: step.expected,
    outcome: step.outcome,
    risk: step.risk,
    approval: step.approval
  }));
  const done = task.steps.filter(step => step.status === "done").length;
  return {
    id: task.id,
    state: task.state,
    reason: task.reason,
    goal: task.goal.slice(0, 240),
    steps,
    current: Math.min(task.current + 1, task.steps.length),
    total: task.steps.length,
    done,
    truncated: !!task.truncated,
    limit: MAX_TASK_STEPS,
    mode: task.mode === "explain" ? "explain" : "do",
    page:
      task.page && typeof task.page === "object"
        ? { title: String(task.page.title || "").slice(0, 120), kind: String(task.page.kind || "").slice(0, 20) }
        : null,
    canPause: ["RUNNING", "WAITING_FOR_APPROVAL", "VERIFYING", "RECOVERING"].includes(task.state),
    canResume: task.state === "PAUSED",
    canFinish: task.state === "WAITING_FOR_USER",
    canCancel: !isFinal(task)
  };
}
/**
 * The record kept in chrome.storage.session. It follows the Phase 5 rule for session storage: recovery fields only.
 * No goal, step text, control labels, URLs or paths (a path can hold an email or an ID). So a task survives a worker
 * restart only as "interrupted at step N of M"; it cannot be resumed from there, because what it was cannot be read
 * back. Pause and Resume while the worker runs keep the full task in memory.
 */
export function persistable(task) {
  if (!task) return null;
  return {
    id: String(task.id || "").slice(0, 64),
    state: task.state,
    tabId: Number.isInteger(task.tabId) ? task.tabId : null,
    current: task.current,
    updatedAt: task.updatedAt,
    steps: task.steps.map(step => ({ intent: step.intent, risk: step.risk, status: step.status }))
  };
}
const STEP_STATUS = new Set(["pending", "active", "done", "failed", "yours"]);
/** Rebuild the interrupted task from the stored record, accepting only the shape persistable() writes. */
export function restore(record) {
  if (!record || typeof record !== "object" || !TASK_STATES.includes(record.state) || !Array.isArray(record.steps))
    return null;
  if (!record.steps.length || record.steps.length > MAX_TASK_STEPS || !Number.isInteger(record.current)) return null;
  if (record.current < 0 || record.current >= record.steps.length) return null;
  if (record.steps.some(step => !RISK[step?.intent] || !STEP_STATUS.has(step.status))) return null;
  return {
    id: typeof record.id === "string" ? record.id.slice(0, 64) : "",
    goal: "",
    state: record.state,
    reason: "",
    tabId: Number.isInteger(record.tabId) ? record.tabId : null,
    origin: "",
    current: record.current,
    truncated: false,
    restored: true,
    createdAt: Number(record.updatedAt) || 0,
    updatedAt: Number(record.updatedAt) || 0,
    steps: record.steps.map((step, index) => ({
      id: `s${index + 1}`,
      index,
      intent: step.intent,
      topic: "",
      objective: "",
      text: `Step ${index + 1}`,
      expected: "",
      risk: RISK[step.intent],
      approval: step.intent === "handoff" ? "you do it" : "each action approved",
      dependsOn: index > 0 ? [`s${index}`] : [],
      status: step.status,
      outcome: "",
      attempts: 0,
      maxAttempts: MAX_ATTEMPTS,
      actions: [],
      excluded: []
    }))
  };
}
