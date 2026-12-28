// Service-worker module (Phase 17 split of src/background.js). Pure helpers: counts, panel display lines, completed-step filtering, page reason codes. No state, no chrome APIs.
import { RISK_TEXT, describePlaceholder } from "../userMessages.js";
import { wasStepCompleted } from "../guidingSession.js";

// Phase 15: what Redactron hid, as counts per kind (never values): goal placeholders and the latest page snapshot.
function countTypes(list) {
  const counts = {};
  for (const type of list)
    if (typeof type === "string" && /^[A-Z][A-Z0-9_]{0,39}$/.test(type)) counts[type] = (counts[type] || 0) + 1;
  return counts;
}
function sanitizeCounts(value) {
  const counts = {};
  for (const [type, n] of Object.entries(value && typeof value === "object" ? value : {}))
    if (/^[A-Z][A-Z0-9_]{0,39}$/.test(type) && Number.isInteger(n) && n > 0 && n < 1e6) counts[type] = n;
  return counts;
}
// Phase 9: readable risk and value lines for the panel. Values are goal placeholders, described, never resolved.
function displayPending(view) {
  if (view?.kind !== "confirm" || !view.summary) return view;
  return {
    ...view,
    summary: {
      ...view.summary,
      riskText: RISK_TEXT[view.summary.risk] || "Risk not rated",
      ...(typeof view.summary.value === "string"
        ? { valueText: describePlaceholder(view.summary.value).slice(0, 200) }
        : {})
    }
  };
}
/** The page without the controls behind an open modal dialog: the user cannot reach them, so they are never planned. */
function inReach(snapshot) {
  return { ...snapshot, elements: (snapshot?.elements || []).filter(element => !element.behindModal) };
}
function filterCompletedTargets(snapshot, completedSteps, url) {
  return {
    ...snapshot,
    // The rows of the page (redacted names), kept when their used buttons are left out: the planner needs them to tell
    // whether an open dialog is about the goal's row or another one (dialogOfAnotherRecord, src/agentLoop.js).
    rowNames: [
      ...new Set(
        (snapshot.elements || []).filter(element => !element.inActiveLayer && element.item).map(element => element.item)
      )
    ],
    elements: inReach(snapshot).elements.filter(
      element =>
        !wasStepCompleted(
          completedSteps,
          element.accessibleName || element.label || element.text || element.placeholder,
          url,
          element
        )
    )
  };
}
// Reasons reported by the page enter logs only as a closed-form code, never as free text.
function pageReason(value) {
  return typeof value === "string" && /^[a-z_]{1,40}$/.test(value) ? value : "TARGET_REJECTED";
}

export { countTypes, sanitizeCounts, displayPending, inReach, filterCompletedTargets, pageReason };
