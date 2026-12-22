// Capability lifecycle (Phase 1.5b). All limits are absolute; nothing is ever extended
// past SESSION_MAX_MS and nothing expired or revoked can be revived.
//
//   expiresAt      hard session cap: createdAt + ttlMs (default 30 min). Never extended.
//   idleExpiresAt  lastUserActivity + idleMs (default 15 min). Refreshed ONLY by an explicit
//                  user decision in extension UI (start, approve, choose) via recordUserActivity,
//                  and only while the capability is still active.
//   cancelled      explicit stop/revocation. Permanent.
//   steps/maxSteps bounded number of authorized actions.
export const SESSION_MAX_MS = 30 * 60 * 1000;
export const IDLE_TIMEOUT_MS = 15 * 60 * 1000;

// Phase 4: the only action types a capability can ever grant. Anything else a caller passes
// (e.g. "submit", "navigate", "execute_script") is dropped; a capability with none left is invalid.
export const GRANTABLE_ACTIONS = Object.freeze(["click", "fill", "focus"]);

export function createCapability({ sessionId, allowedOrigin, allowedActions = GRANTABLE_ACTIONS, maxSteps = 12, now = Date.now(), ttlMs = SESSION_MAX_MS, idleMs = IDLE_TIMEOUT_MS }) {
  if (typeof sessionId !== "string" || !sessionId || typeof allowedOrigin !== "string") throw new Error("INVALID_CAPABILITY");
  let origin;try{const url=new URL(allowedOrigin);origin=["http:","https:"].includes(url.protocol)?url.origin:null;}catch{origin=null;}
  if (origin !== allowedOrigin) throw new Error("INVALID_CAPABILITY");
  allowedActions = (Array.isArray(allowedActions) ? allowedActions : []).filter(action => GRANTABLE_ACTIONS.includes(action));
  if (!allowedActions.length) throw new Error("INVALID_CAPABILITY");
  const hardTtl = Math.min(SESSION_MAX_MS, Math.max(0, ttlMs)), idle = Math.min(IDLE_TIMEOUT_MS, Math.max(0, idleMs));
  return { sessionId, allowedOrigin, allowedActions: Object.freeze([...new Set(allowedActions)]), maxSteps: Math.min(12, Math.max(1, maxSteps)), createdAt: now, expiresAt: now + hardTtl, idleMs: idle, idleExpiresAt: Math.min(now + idle, now + hardTtl), steps: 0, cancelled: false };
}

// "active" | "revoked" | "expired" | "idle_expired" | "mismatch" | "missing"
export function capabilityStatus(capability, { sessionId, origin, now = Date.now() }) {
  if (!capability) return "missing";
  if (capability.cancelled) return "revoked";
  if (capability.sessionId !== sessionId || capability.allowedOrigin !== origin) return "mismatch";
  if (now >= capability.expiresAt) return "expired";
  if (now >= capability.idleExpiresAt) return "idle_expired";
  return "active";
}

export function authorizeCapability(capability, { sessionId, origin, action, now = Date.now() }) {
  if (!GRANTABLE_ACTIONS.includes(action) || capabilityStatus(capability, { sessionId, origin, now }) !== "active" || capability.steps >= capability.maxSteps || !capability.allowedActions.includes(action)) return false;
  capability.steps++;
  return true;
}

export function cancelCapability(capability) { if (capability) capability.cancelled = true; }

// Non-consuming re-check used immediately before an approved action executes.
export function isCapabilityActive(capability, { sessionId, origin, now = Date.now() }) {
  return capabilityStatus(capability, { sessionId, origin, now }) === "active";
}

// Records an explicit user decision. Refuses (returns false, changes nothing) unless the
// capability is active right now, so an approval can never revive an expired/revoked one.
export function recordUserActivity(capability, { sessionId, origin, now = Date.now() }) {
  if (capabilityStatus(capability, { sessionId, origin, now }) !== "active") return false;
  capability.idleExpiresAt = Math.min(now + capability.idleMs, capability.expiresAt);
  return true;
}

// Milliseconds the capability can still be used, or 0.
export function remainingCapabilityMs(capability, now = Date.now()) {
  if (!capability || capability.cancelled) return 0;
  return Math.max(0, Math.min(capability.expiresAt, capability.idleExpiresAt) - now);
}
