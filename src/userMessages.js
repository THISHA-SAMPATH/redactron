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
  UNSUPPORTED_PAGE: "Redactron can't run on this page. Browser pages (chrome://, the Web Store), PDF viewers and local files are not supported. Open a normal website and try again.",
  PAGE_UNAVAILABLE: "Redactron couldn't reach this tab. Reload the page and try again. " + NOTHING,
  PAGE_ACCESS_LOST: "Redactron can no longer reach this page (it may have navigated). Nothing more was done. Click the Redactron icon on this page and start again.",
  START_FAILED: "The guide couldn't start. " + NOTHING,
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
  LOCAL_LLM_UNAVAILABLE: "The optional local model didn't answer, so Redactron used its built-in planner.",
  // Approval
  APPROVAL_REQUESTED: "Waiting for your decision in the side panel.",
  ACKNOWLEDGEMENT_REQUIRED: "Tick the acknowledgement box before approving.",
  CONFIRMATION_EXPIRED: "The approval request expired. " + NOTHING,
  CHOICE_EXPIRED: "The choice request expired. " + NOTHING,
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
  STEP_LIMIT_REACHED: "The guide reached its 12-step limit and ended. Start a new guide to continue.",
  ORIGIN_CHANGED: "The tab moved to a different website before the action ran. " + NOTHING,
  PAGE_CHANGED: "The page changed before the action ran. " + NOTHING,
  TARGET_REJECTED: "The control changed or disappeared before the action ran. " + NOTHING,
  PLACEHOLDER_UNRESOLVED: "The value to enter isn't one you typed in your goal, so Redactron won't enter it. " + NOTHING,
  EXECUTION_MISMATCH: "The page reported something different from what you approved, so the guide stopped.",
  EXECUTION_REFUSED: "The page refused the action. " + NOTHING,
  // Scanning, detection, storage
  REDACTION_COMPLETE: "Sensitive values on this page were redacted before planning.",
  SCAN_CLEAN: "No sensitive values in the on-screen controls Redactron reads (buttons, links, fields, headings). Body text and anything scrolled out of view are not scanned. Rules can miss names and addresses.",
  STORAGE_SCAN_FAILED: "Couldn't check this page's local storage. Nothing was changed.",
  STORAGE_SCRUB_FAILED: "Couldn't remove the storage entries. Nothing was changed.",
  MODEL_NOT_INSTALLED: "Detection is running with on-device rules.",
  NER_BUSY: "Detection is busy, so this scan used on-device rules only.",
  INVALID_WORKER_REQUEST: "Detection used on-device rules only.",
  // Optional semantic model
  HOST_PERMISSION_DENIED: "Download cancelled: access to Hugging Face wasn't granted. Nothing was downloaded.",
  LOCAL_SEMANTIC_MODEL_ERROR: "The local model couldn't be set up. Redactron keeps using its built-in planner.",
  LOCAL_MODEL_SETUP_BUSY: "A model download is already in progress.",
  LOCAL_MODEL_NOT_INSTALLED: "The optional local model is not installed. Redactron uses its built-in planner.",
  LOCAL_SEMANTIC_MODEL_INSTALLED: "The optional local model is installed. It is loaded only while a guide runs.",
  WEBLLM_INIT_ERROR: "The local model couldn't start. Redactron keeps using its built-in planner.",
  // Audit
  AUDIT_WRITE_FAILED: "Couldn't save the audit receipt for this step. The guide continues.",
  AUDIT_EXPORT_FAILED: "Couldn't export the audit receipts.",
  AUDIT_CLEAR_FAILED: "Couldn't delete the audit receipts.",
  UNAUTHORIZED_CALLER: "That request wasn't allowed. " + NOTHING,
});

// Reasons the page-side grounder gives when it refuses to execute (closed vocabulary, src/actionGrounder.js).
export const PAGE_REASONS = Object.freeze({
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
  stale_or_modified_target: "the control changed",
  unknown_proposal: "no matching request was waiting",
  unresolved_placeholder: "the value isn't one from your goal",
});

const GENERIC = "Something went wrong. " + NOTHING;

export function userMessage(code, detail) {
  const base = Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : GENERIC;
  if (code === "TARGET_REJECTED" && Object.hasOwn(PAGE_REASONS, detail)) return `${base} (Reason: ${PAGE_REASONS[detail]}.)`;
  return base;
}

// Readable labels for side-panel risk badges and goal placeholders.
export const RISK_TEXT = Object.freeze({ LOW: "Low risk", MEDIUM: "Medium risk", ELEVATED: "Elevated risk", HIGH: "High risk" });
const PLACEHOLDER_KIND = Object.freeze({ EMAIL: "email address", PHONE: "phone number", CREDIT_CARD: "card number", PAN: "PAN", AADHAAR: "Aadhaar number", SSN: "Social Security number", IBAN: "IBAN", IP: "IP address", IPV4: "IP address", PASSWORD: "password", DATE_OF_BIRTH: "date of birth", ADDRESS: "address", PERSON: "name", ID_NUM: "ID number", NUMERIC_ID: "ID number", UUID: "identifier", JWT: "token", BEARER_TOKEN: "token", GITHUB_TOKEN: "GitHub token", GOOGLE_API_KEY: "API key", AWS_ACCESS_KEY: "AWS key", AWS_ARN: "AWS resource name", AZURE_ID: "Azure ID", PRIVATE_KEY: "private key", VENDOR_SECRET_KEY: "secret key", SECRET: "secret" });
// "[GOAL_EMAIL_1]" -> "‹your email address, hidden›". Only the kind is shown, never the value.
export function describePlaceholder(value) {
  return String(value ?? "").replace(/\[GOAL_([A-Z][A-Z0-9_]*?)_\d+\]/g, (_, kind) => `‹your ${PLACEHOLDER_KIND[kind] || "sensitive value"}, hidden›`);
}
