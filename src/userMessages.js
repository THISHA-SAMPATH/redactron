// Phase 9: the one place that turns internal codes into words people can act on.
//
// Rules for every message:
//  - fixed text only: no page text, goal text or values are ever interpolated;
//  - say what happened and, for failures, that nothing was done (or what was done);
//  - never claim an action happened unless the code is only emitted after the page confirmed it
//    (GUIDING_STEP_COMPLETE / STEP_DONE are emitted after verifyExecutionReport succeeds).
// The service worker attaches these to log entries and side-panel events; the popup uses them for its own
// local failures. tests/userExperience.test.js checks that every code the extension emits has a message.

const NOTHING = "Nothing was done on the page.";

export const MESSAGES = Object.freeze({
  // Session lifecycle
  START_IN_PROGRESS: "A guide is already starting.",
  INVALID_GOAL: "Describe what you want to do in 1–2,000 characters.",
  GOAL_UNCLEAR:
    "Which control or page do you mean? Name it, for example “open billing” or “create a project named Atlas”. Nothing was done.",
  GOAL_CONDITION:
    "Redactron can follow “if there is a banner, close it”, but not other conditions. Say the steps you want instead. Nothing was done.",
  UNSUPPORTED_PAGE:
    "Redactron can't run on this page. Browser pages (chrome://, the Web Store), PDF viewers and local files are not supported. Open a normal website and try again.",
  // Phase 16: why the tab could not be reached, each with the step that actually helps (src/pageAccess.js).
  PAGE_UNAVAILABLE:
    "Redactron couldn't connect to this page. Reload the page, click the Redactron icon again and retry. If it keeps happening, this site may block extensions. " +
    NOTHING,
  // Phase 17: Chrome grants access when the icon is clicked on the page and withdraws it when the tab goes to another website.
  NO_PAGE_ACCESS:
    "Chrome hasn't given Redactron access to this tab. Access starts when you click the Redactron icon on a page and ends if the tab goes to another site. Click the icon again, then try again. " +
    NOTHING,
  PAGE_ERROR:
    "This tab is showing a browser error page, so there is nothing for Redactron to read. Load the page successfully, then try again. " +
    NOTHING,
  TAB_CLOSED: "That tab was closed or replaced. Open the page again, click the Redactron icon and retry. " + NOTHING,
  PAGE_NOT_RESPONDING:
    "The page didn't answer Redactron, even after Redactron reconnected to it. Reload the page, click the Redactron icon again and retry. " +
    NOTHING,
  WORKER_UNAVAILABLE:
    "Redactron's background service didn't respond. Open chrome://extensions, click Reload on Redactron (or restart Chrome), then try again. " +
    NOTHING,
  SCAN_FAILED:
    "Redactron couldn't read this page's controls. Wait for the page to finish loading, then try again. " + NOTHING,
  PAGE_ACCESS_LOST:
    "Redactron can no longer reach this page (it may have navigated). Nothing more was done. Click the Redactron icon on this page and start again.",
  START_FAILED: "The guide couldn't start. " + NOTHING,
  START_TIMEOUT:
    "Redactron took too long to start the guide. If the side panel shows a running guide, continue there; otherwise try again. " +
    NOTHING,
  STOPPED_BY_USER: "You stopped the guide. No further actions will run.",
  SESSION_ENDED: "The guide ended. No further actions are allowed for it.",
  SESSION_INTERRUPTED: "Redactron restarted, so the guide ended. " + NOTHING + " Start again from the popup.",
  SESSION_EXPIRED: "The guide reached its 30-minute limit and ended. Start again from the popup.",
  SESSION_IDLE_EXPIRED: "The guide ended after 15 minutes without a decision. Start again from the popup.",
  CAPABILITY_REVOKED: "The guide was stopped. No further actions are allowed for it.",
  CAPABILITY_REJECTED: "This guide is no longer allowed to act on this page. " + NOTHING,
  SUPERSEDED: "A newer guide replaced this one.",
  GUIDE_FAILED: "The guide stopped because of an unexpected problem. " + NOTHING + " Start again from the popup.",
  // Planning
  PLAN_MATCH: "Found a control that matches your goal. Review it in the side panel.",
  CANDIDATES_READY: "Several controls could match. Pick one in the side panel.",
  NO_SAFE_ACTION: "Redactron couldn't find a control on this page that safely matches your goal. " + NOTHING,
  // Approval
  APPROVAL_REQUESTED: "Waiting for your decision in the side panel.",
  ACKNOWLEDGEMENT_REQUIRED: "Tick the acknowledgement box before approving.",
  CONFIRMATION_EXPIRED: "The approval request expired. " + NOTHING,
  CHOICE_EXPIRED: "The choice request expired. " + NOTHING,
  CHOICE_CANCELLED: "You said none of the suggested controls match, so the guide ended. " + NOTHING,
  PROPOSAL_MISMATCH: "That request is no longer current. " + NOTHING,
  CHOICE_MISMATCH: "That choice is no longer current. " + NOTHING,
  NO_PENDING_CONFIRMATION: "Nothing is waiting for approval.",
  NO_PENDING_CHOICE: "Nothing is waiting for a choice.",
  INVALID_DECISION: "That decision couldn't be read. " + NOTHING,
  INVALID_CHOICE: "That option is no longer available. " + NOTHING,
  DECLINED_BY_USER: "You declined this action. " + NOTHING,
  ACTION_BLOCKED: "Redactron's safety policy does not allow this action. " + NOTHING,
  // Execution (after approval)
  EXECUTING: "Approved. Checking the page again and carrying out this one action…",
  STEP_DONE: "The page confirmed the approved action.",
  GUIDING_STEP_COMPLETE: "The page confirmed the approved action.",
  GOAL_SEQUENCE_COMPLETE: "Guide finished.",
  // Phase 18: multi-step tasks (src/taskEngine.js). Step results come from reading the page again after the action.
  TASK_STEP_DONE: "This step's result now shows on the page. Moving to the next step.",
  TASK_PAUSED: "The task is paused. Nothing more will run until you press Resume.",
  TASK_RESUMED: "Resuming the task from the current step. Each action still needs your approval.",
  TASK_CANCELLED: "The task was stopped. Nothing more will run.",
  TASK_HANDED_OVER: "Redactron got the page ready. The last step is yours: review it and finish it yourself.",
  // Phase 27: highlight-only fallback for a blocked step (display only; nothing was done).
  BLOCKED_MARKED: "The control is marked on the page with a dashed ring, so you can use it yourself if you choose.",
  TASK_COMPLETE: "All steps of the task are finished.",
  TASK_EXPLAINED: "Redactron showed the next step on this page. It did not do anything on the page.",
  TASK_STALE: "This paused task is more than 30 minutes old, so it was cleared. Start it again from the popup.",
  TASK_NOT_PAUSED: "There is no paused task to resume.",
  TASK_TAB_CHANGED: "The paused task belongs to another tab. Go back to that tab, or start a new guide. " + NOTHING,
  STEP_NO_EFFECT:
    "The last action did not change the page, so this step is not done. Check the page, then Resume or Stop.",
  STEP_RETRY: "That did not work, so Redactron will look for another control for this step.",
  STEP_LIMIT_REACHED: "The guide reached its 12-step limit and ended. Start a new guide to continue.",
  ORIGIN_CHANGED: "The tab moved to a different website before the action ran. " + NOTHING,
  PAGE_CHANGED: "The page changed before the action ran. " + NOTHING,
  TARGET_REJECTED: "The control changed or disappeared before the action ran. " + NOTHING,
  TARGET_REGROUND:
    "The control changed on the page before it could be shown to you. Redactron read the page again to find it. Nothing was done.",
  GOAL_VALUE_FORGOTTEN:
    "This step types a sensitive value from your goal. Redactron forgets such values when a guide pauses, so it can't type it now. Nothing was done. Start the task again from the popup, or type it yourself.",
  PLACEHOLDER_UNRESOLVED:
    "The value to enter isn't one you typed in your goal, so Redactron won't enter it. " + NOTHING,
  EXECUTION_MISMATCH: "The page reported something different from what you approved, so the guide stopped.",
  // Phase 15: the approved action ran, then page script tried to submit a form. Honest: the action did happen.
  SUBMISSION_PREVENTED:
    "The approved step ran, but the page then tried to submit a form. Redactron cancelled that submission and stopped the guide. Check the page before you continue.",
  EXECUTION_REFUSED: "The page refused the action. " + NOTHING,
  // Scanning, detection, storage
  REDACTION_COMPLETE: "Sensitive values on this page were redacted before planning.",
  SCAN_CLEAN:
    "No sensitive values in the on-screen controls Redactron reads (buttons, links, fields, headings). Body text and anything scrolled out of view are not scanned. Rules can miss names and addresses.",
  STORAGE_SCAN_FAILED: "Couldn't check this page's local storage. Nothing was changed.",
  EXPOSURE_SCAN_STALE: "The page changed since the storage check, so nothing was removed. Run the check again.",
  STORAGE_SCRUB_FAILED: "Couldn't remove the storage entries. Nothing was changed.",
  MODEL_NOT_INSTALLED: "Detection is running with on-device rules.",
  NER_BUSY: "Detection is busy, so this scan used on-device rules only.",
  INVALID_WORKER_REQUEST: "Detection used on-device rules only.",
  // Audit
  AUDIT_WRITE_FAILED: "Couldn't save the audit receipt for this step. The guide continues.",
  AUDIT_EXPORT_FAILED: "Couldn't export the audit receipts.",
  AUDIT_CLEAR_FAILED: "Couldn't delete the audit receipts.",
  UNAUTHORIZED_CALLER: "That request wasn't allowed. " + NOTHING
});

// Reasons the page-side grounder gives when it refuses to execute (closed vocabulary, src/actionGrounder.js).
export const PAGE_REASONS = Object.freeze({
  behind_dialog: "an open dialog is in front of the control",
  binding_mismatch: "the approval didn't match the waiting action",
  binding_unavailable: "the approval couldn't be checked",
  element_not_visible: "the control is no longer visible",
  execution_failed: "the page didn't accept the action",
  execution_revalidation_unavailable: "the page couldn't be re-checked",
  invalid_action: "the action type isn't allowed",
  invalid_proposal_id: "the request ID was invalid",
  invalid_target: "the control isn't an allowed target",
  invalid_target_type: "the control's type changed",
  page_changed: "the page changed",
  page_unavailable: "the page wasn't ready",
  proposal_expired: "the request expired",
  proposal_replayed: "the request was already used",
  session_mismatch: "the guide session didn't match",
  snapshot_unavailable: "the page couldn't be read again",
  stale_element: "the control was replaced",
  target_gone: "the control is no longer on the page",
  target_ambiguous: "several controls now look the same, and Redactron cannot tell which one was meant",
  stale_or_modified_target: "the control changed",
  unknown_proposal: "no matching request was waiting",
  unresolved_placeholder: "the value isn't one from your goal",
  submission_prevented: "the page tried to submit a form after the action, and Redactron cancelled it"
});

const GENERIC = "Something went wrong. " + NOTHING;

export function userMessage(code, detail) {
  const base = Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : GENERIC;
  if (code === "TARGET_REJECTED" && Object.hasOwn(PAGE_REASONS, detail))
    return `${base} (Reason: ${PAGE_REASONS[detail]}.)`;
  return base;
}

// Readable labels for side-panel risk badges and goal placeholders.
export const RISK_TEXT = Object.freeze({
  LOW: "Low risk",
  MEDIUM: "Medium risk",
  ELEVATED: "Elevated risk",
  HIGH: "High risk"
});
const PLACEHOLDER_KIND = Object.freeze({
  EMAIL: "email address",
  PHONE: "phone number",
  CREDIT_CARD: "card number",
  PAN: "PAN",
  AADHAAR: "Aadhaar number",
  SSN: "Social Security number",
  IBAN: "IBAN",
  IP: "IP address",
  IPV4: "IP address",
  PASSWORD: "password",
  DATE_OF_BIRTH: "date of birth",
  ADDRESS: "address",
  PERSON: "name",
  ID_NUM: "ID number",
  NUMERIC_ID: "ID number",
  UUID: "identifier",
  JWT: "token",
  BEARER_TOKEN: "token",
  GITHUB_TOKEN: "GitHub token",
  GOOGLE_API_KEY: "API key",
  AWS_ACCESS_KEY: "AWS key",
  AWS_ARN: "AWS resource name",
  AZURE_ID: "Azure ID",
  PRIVATE_KEY: "private key",
  VENDOR_SECRET_KEY: "secret key",
  SECRET: "secret"
});
// Phase 15: "email address (2), phone number (1)" from {EMAIL:2,PHONE:1}. Counts and kinds only, never values.
export function describeCounts(counts) {
  const merged = new Map();
  for (const [type, n] of Object.entries(counts || {})) {
    if (!/^[A-Z][A-Z0-9_]{0,39}$/.test(type) || !Number.isInteger(n) || n <= 0) continue;
    const kind = PLACEHOLDER_KIND[type] || "other sensitive value";
    merged.set(kind, (merged.get(kind) || 0) + n);
  }
  return [...merged]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([kind, n]) => `${kind} (${n})`)
    .join(", ");
}
// "[GOAL_EMAIL_1]" -> "‹your email address, hidden›". Only the kind is shown, never the value.
export function describePlaceholder(value) {
  return String(value ?? "").replace(
    /\[GOAL_([A-Z][A-Z0-9_]*?)_\d+\]/g,
    (_, kind) => `‹your ${PLACEHOLDER_KIND[kind] || "sensitive value"}, hidden›`
  );
}
