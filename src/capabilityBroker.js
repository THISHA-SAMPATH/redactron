const DEFAULT_TTL_MS = 5 * 60 * 1000;

export function createCapability({ sessionId, allowedOrigin, allowedActions = ["click", "fill", "focus"], maxSteps = 12, now = Date.now(), ttlMs = DEFAULT_TTL_MS }) {
  if (typeof sessionId !== "string" || !sessionId || typeof allowedOrigin !== "string") throw new Error("INVALID_CAPABILITY");
  return { sessionId, allowedOrigin, allowedActions: [...new Set(allowedActions)], maxSteps: Math.min(12, Math.max(1, maxSteps)), expiresAt: now + ttlMs, steps: 0, cancelled: false };
}

export function authorizeCapability(capability, { sessionId, origin, action, now = Date.now() }) {
  if (!capability || capability.cancelled || capability.sessionId !== sessionId || capability.allowedOrigin !== origin || now >= capability.expiresAt || capability.steps >= capability.maxSteps || !capability.allowedActions.includes(action)) return false;
  capability.steps++;
  return true;
}

export function cancelCapability(capability) { if (capability) capability.cancelled = true; }

// Non-consuming re-check used immediately before an approved action executes.
export function isCapabilityActive(capability, { sessionId, origin, now = Date.now() }) {
  return !!capability && !capability.cancelled && capability.sessionId === sessionId && capability.allowedOrigin === origin && now < capability.expiresAt;
}
