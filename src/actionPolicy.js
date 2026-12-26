// Deterministic action policy (Phase 4). Pure functions, no I/O, no clock, no page access.
//
// Evaluated in the service worker on every proposed action, after the content script has
// grounded and inspected it and before the side panel is asked. The page's own verdict
// (blockedReason, requiresAcknowledgement) is an input that can only make the outcome
// stricter: the policy never lowers a page block or a page acknowledgement request.
//
// Outcomes: "block" (never offered for approval), "acknowledge" (approval plus an explicit
// acknowledgement), "approve" (plain approval). Every action needs a side-panel approval;
// no outcome lets an action run without one.
export const POLICY_VERSION = "phase4-2026-12-22";
export const ACTIONS = Object.freeze(["click", "fill", "focus"]);
export const MAX_FILL_LENGTH = 500;
const RID = /^r\d{1,8}$/;

// Stable IDs. Texts are extension constants shown in the side panel; never page-derived.
export const RULES = Object.freeze({
  ACTION_UNKNOWN:            { effect: "block", text: "The action type is not one Redactron can perform." },
  ACTION_NOT_GRANTED:        { effect: "block", text: "This session's capability does not allow this action type." },
  PROPOSAL_ACTION_MISMATCH:  { effect: "block", text: "The page prepared a different action from the one planned." },
  PROPOSAL_VALUE_MISMATCH:   { effect: "block", text: "The page prepared a different value from the one planned." },
  PROPOSAL_TARGET_MISSING:   { effect: "block", text: "The prepared action has no verifiable target." },
  PAGE_VALUE_REFERENCE:      { effect: "block", text: "The value refers to redacted page data, which Redactron never copies into fields." },
  FILL_VALUE_TOO_LONG:       { effect: "block", text: `Fill values longer than ${MAX_FILL_LENGTH} characters are not allowed.` },
  PAGE_POLICY_BLOCK:         { effect: "block", text: "The page-side safety check blocked this action." },
  CROSS_ORIGIN:              { effect: "block", text: "The action leads to a different site than the one this guide is for." },
  NAVIGATION_TARGET_UNKNOWN: { effect: "block", text: "The link destination could not be verified." },
  FORM_SUBMISSION:           { effect: "block", text: "Submitting forms is not allowed." },
  SENSITIVE_FIELD:           { effect: "block", text: "Filling password, one-time-code or secret fields is not allowed." },
  UNVERIFIED_EFFECT:         { effect: "block", text: "The control runs page code whose effect cannot be checked." },
  NAVIGATION:                { effect: "acknowledge", text: "This opens another page on the same site." },
  HIGH_RISK:                 { effect: "acknowledge", text: "The control looks consequential (for example delete, pay or send)." },
  ELEVATED_RISK:             { effect: "acknowledge", text: "The page-side check rated this action as elevated risk." },
  SENSITIVE_VALUE:           { effect: "acknowledge", text: "The value includes protected data from your goal." },
  // Phase 27: a div or span page script made clickable; what its click does cannot be seen before it runs.
  POINTER_ONLY_CONTROL:      { effect: "acknowledge", text: "The control is not a real button or link, so what it does cannot be checked in advance." },
  TARGET_SUBSTITUTED:        { effect: "acknowledge", text: "The page changed since planning; a control with the same name and role was matched instead." },
  PAGE_REQUESTED_ACK:        { effect: "acknowledge", text: "The page-side check asked for explicit acknowledgement." },
});

function originOf(value) {
  if (typeof value !== "string" || !value) return "";
  try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) ? url.origin : ""; } catch { return ""; }
}

/**
 * @param planned   the action the service worker planned: {action, rid, value?}
 * @param proposed  raw fields the content script parked: {action, value, groundedRid}
 * @param summary   sanitizeSummary() output (bounded, re-redacted, closed vocabularies)
 * @param allowedActions  capability.allowedActions
 * @param sessionOrigin   the origin the capability is bound to
 * @param pageRequiresAcknowledgement  the content script's own request
 */
export function evaluateActionPolicy(/** @type {{planned?: any, proposed?: any, summary?: any, allowedActions?: string[], sessionOrigin?: string, pageRequiresAcknowledgement?: boolean}} */ { planned, proposed, summary, allowedActions = [], sessionOrigin, pageRequiresAcknowledgement = true } = {}) {
  const fired = new Set(), flags = summary?.flags || {};
  const action = planned?.action;
  if (!ACTIONS.includes(action) || summary?.action === "unknown") fired.add("ACTION_UNKNOWN");
  if (!Array.isArray(allowedActions) || !allowedActions.includes(action)) fired.add("ACTION_NOT_GRANTED");
  if (proposed?.action !== action || summary?.action !== action) fired.add("PROPOSAL_ACTION_MISMATCH");
  if (action === "fill") {
    if (typeof planned?.value !== "string" || proposed?.value !== planned.value) fired.add("PROPOSAL_VALUE_MISMATCH");
    if (typeof planned?.value === "string" && planned.value.length > MAX_FILL_LENGTH) fired.add("FILL_VALUE_TOO_LONG");
    // Phase 5: only this session's goal placeholders may appear in a fill; page placeholders are one-way.
    if (typeof planned?.value === "string" && /\[(?!GOAL_)[A-Z][A-Z0-9_]*_\d+\]/.test(planned.value)) fired.add("PAGE_VALUE_REFERENCE");
  } else if ((proposed?.value ?? "") !== "" || planned?.value !== undefined) fired.add("PROPOSAL_VALUE_MISMATCH");
  if (typeof proposed?.groundedRid !== "string" || !RID.test(proposed.groundedRid) || typeof planned?.rid !== "string" || !RID.test(planned.rid)) fired.add("PROPOSAL_TARGET_MISSING");
  else if (proposed.groundedRid !== planned.rid || flags.targetSubstituted) fired.add("TARGET_SUBSTITUTED");
  if (summary?.blockedReason) fired.add("PAGE_POLICY_BLOCK");
  const targetOrigin = originOf(summary?.targetOrigin), session = originOf(sessionOrigin);
  if (flags.crossOrigin || (targetOrigin && targetOrigin !== session) || !session) fired.add("CROSS_ORIGIN");
  if (flags.navigation && !targetOrigin) fired.add("NAVIGATION_TARGET_UNKNOWN");
  if (flags.formSubmission) fired.add("FORM_SUBMISSION");
  if (flags.sensitiveField) fired.add("SENSITIVE_FIELD");
  if (flags.unknownEffect) fired.add("UNVERIFIED_EFFECT");
  if (flags.navigation) fired.add("NAVIGATION");
  if (planned?.pointerOnly === true || flags.pointerOnly) fired.add("POINTER_ONLY_CONTROL");
  if (flags.highRisk || summary?.risk === "HIGH") fired.add("HIGH_RISK");
  if (summary?.risk === "ELEVATED") fired.add("ELEVATED_RISK");
  if (flags.sensitiveValue) fired.add("SENSITIVE_VALUE");
  if (pageRequiresAcknowledgement !== false) fired.add("PAGE_REQUESTED_ACK");
  const rules = Object.keys(RULES).filter(id => fired.has(id)); // stable order
  const decision = rules.some(id => RULES[id].effect === "block") ? "block" : rules.length ? "acknowledge" : "approve";
  return { version: POLICY_VERSION, decision, requiresAcknowledgement: decision !== "approve", rules };
}

// What the panel and the ledger may show: rule IDs and extension-owned text only.
export function explainPolicy(result) {
  const rules = (Array.isArray(result?.rules) ? result.rules : []).filter(id => Object.hasOwn(RULES, id)).slice(0, 20);
  const decision = ["block", "acknowledge", "approve"].includes(result?.decision) ? result.decision : "block";
  return { decision, rules: rules.map(id => ({ id, effect: RULES[id].effect, text: RULES[id].text })) };
}

// After execution: the content script must report exactly the approved action on the approved target.
export function verifyExecutionReport(approved, result) {
  if (!result?.ok || result.executed !== true) return { ok: false, code: "EXECUTION_REFUSED" };
  const done = result.action || {};
  if (done.action !== approved?.action || done.rid !== approved?.rid) return { ok: false, code: "EXECUTION_MISMATCH" };
  if (approved.action === "fill" ? done.value !== approved.value : done.value !== undefined) return { ok: false, code: "EXECUTION_MISMATCH" };
  return { ok: true };
}
