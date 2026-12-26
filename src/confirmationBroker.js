// Extension-side confirmation state. Lives only in the service worker; the page
// never sees proposal IDs, acknowledgement state or decision messages. Decisions
// are accepted only from the side panel port (sender-checked in background.js).

// A pending approval/choice waits at most 10 minutes. background.js additionally clips it to
// the capability's remaining lifetime, so a decision can never outlive its authorization.
export const DECISION_TTL_MS = 10 * 60 * 1000;
const DEFAULT_DECISION_TTL_MS = DECISION_TTL_MS;
const PROPOSAL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RID = /^r\d{1,8}$/;
const RISKS = new Set(["LOW", "MEDIUM", "ELEVATED", "HIGH"]);
const FLAGS = ["crossOrigin", "highRisk", "navigation", "formSubmission", "sensitiveField", "sensitiveValue", "unknownEffect", "pointerOnly", "targetSubstituted"];
const BINDING = /^[0-9a-f]{32}$/;

export function isBinding(value) { return typeof value === "string" && BINDING.test(value); }

// An http(s) origin, exactly as URL#origin would print it, or "".
function safeOrigin(value) {
  if (typeof value !== "string" || value.length > 256) return "";
  try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && url.origin === value ? value : ""; } catch { return ""; }
}

export function isProposalId(value) { return typeof value === "string" && PROPOSAL_ID.test(value); }

// Re-sanitizes the content script's summary before it reaches extension UI.
// `redact` is the shared rule redactor; strings are bounded and redacted again.
export function sanitizeSummary(summary, redact = value => value) {
  const text = (value, max) => redact(String(value ?? "")).slice(0, max);
  const display = summary?.display || {};
  return {
    action: ["click", "fill", "focus"].includes(summary?.action) ? summary.action : "unknown",
    label: text(summary?.label || "control", 120),
    value: summary?.action === "fill" ? text(summary?.value, 200) : "",
    target: text(display.target, 200),
    targetOrigin: safeOrigin(display.targetOrigin),
    risk: RISKS.has(display.risk) ? display.risk : "HIGH",
    flags: Object.fromEntries(FLAGS.map(flag => [flag, (flag === "targetSubstituted" ? summary?.targetSubstituted : display[flag]) === true])),
    blockedReason: typeof summary?.blockedReason === "string" && /^[a-z_]{1,40}$/.test(summary.blockedReason) ? summary.blockedReason : null,
  };
}

// `policy` is explainPolicy() output from src/actionPolicy.js (extension-owned rule IDs and text).
// A "block" decision can never become a pending confirmation.
export function createPendingConfirmation({ sessionId, proposalId, summary, requiresAcknowledgement, policy = null, now = Date.now(), ttlMs = DEFAULT_DECISION_TTL_MS }) {
  if (typeof sessionId !== "string" || !sessionId || !isProposalId(proposalId)) throw new Error("INVALID_PENDING_CONFIRMATION");
  if (policy && policy.decision === "block") throw new Error("POLICY_BLOCKED");
  return { kind: "confirm", sessionId, proposalId, summary, requiresAcknowledgement: requiresAcknowledgement !== false, policy, expiresAt: now + ttlMs, settled: false };
}

export function createPendingChoice({ sessionId, choiceId, candidates, now = Date.now(), ttlMs = DEFAULT_DECISION_TTL_MS }) {
  if (typeof sessionId !== "string" || !sessionId || !isProposalId(choiceId) || !Array.isArray(candidates) || candidates.length < 2) throw new Error("INVALID_PENDING_CHOICE");
  return { kind: "choose", sessionId, choiceId, candidates: candidates.slice(0, 3), expiresAt: now + ttlMs, settled: false };
}

// Returns {ok:true, approved} once; every later call fails (single use).
export function evaluateDecision(pending, message, now = Date.now()) {
  if (!pending || pending.kind !== "confirm" || pending.settled) return { ok: false, code: "NO_PENDING_CONFIRMATION" };
  if (message?.sessionId !== pending.sessionId || message?.proposalId !== pending.proposalId) return { ok: false, code: "PROPOSAL_MISMATCH" };
  if (now >= pending.expiresAt) { pending.settled = true; return { ok: false, code: "CONFIRMATION_EXPIRED" }; }
  if (typeof message.approve !== "boolean") return { ok: false, code: "INVALID_DECISION" };
  if (message.approve && (pending.summary?.blockedReason || pending.policy?.decision === "block")) return { ok: false, code: "ACTION_BLOCKED" };
  if (message.approve && pending.requiresAcknowledgement && message.acknowledged !== true) return { ok: false, code: "ACKNOWLEDGEMENT_REQUIRED" };
  pending.settled = true;
  return { ok: true, approved: message.approve };
}

export function evaluateChoice(pending, message, now = Date.now()) {
  if (!pending || pending.kind !== "choose" || pending.settled) return { ok: false, code: "NO_PENDING_CHOICE" };
  if (message?.sessionId !== pending.sessionId || message?.choiceId !== pending.choiceId) return { ok: false, code: "CHOICE_MISMATCH" };
  if (now >= pending.expiresAt) { pending.settled = true; return { ok: false, code: "CHOICE_EXPIRED" }; }
  if (message.cancel === true) { pending.settled = true; return { ok: true, candidate: null }; }
  if (typeof message.rid !== "string" || !RID.test(message.rid)) return { ok: false, code: "INVALID_CHOICE" };
  const candidate = pending.candidates.find(item => item.rid === message.rid);
  if (!candidate) return { ok: false, code: "INVALID_CHOICE" };
  pending.settled = true;
  return { ok: true, candidate };
}

// What the side panel is allowed to render. No originals, no DOM references.
export function panelView(pending) {
  if (!pending || pending.settled) return null;
  if (pending.kind === "confirm") return { kind: "confirm", sessionId: pending.sessionId, proposalId: pending.proposalId, requiresAcknowledgement: pending.requiresAcknowledgement, expiresAt: pending.expiresAt, summary: pending.summary, policy: pending.policy ? { decision: pending.policy.decision, rules: (pending.policy.rules || []).map(({ id, effect, text }) => ({ id, effect, text })) } : null };
  return { kind: "choose", sessionId: pending.sessionId, choiceId: pending.choiceId, expiresAt: pending.expiresAt, candidates: pending.candidates.map(({ rid, action, label, place }) => ({ rid, action, label, ...(typeof place === "string" && place ? { place: place.slice(0, 80) } : {}) })) };
}
