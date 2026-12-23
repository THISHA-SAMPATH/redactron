// Phase 17: a support report the user can copy and paste into an issue. It is built only from allow-listed values:
// the extension version, the browser's major version, fixed state names and closed-form codes. Never a URL, page
// text, goal, title, detected value or free-text message, so pasting it publicly cannot leak what Redactron saw.
const CODE = /^[A-Z][A-Z0-9_]{0,39}$/;
const STATES = {
  connection: ["checking", "ready", "unavailable"],
  page: ["unknown", "supported", "unsupported", "no-access"],
  detection: ["ready", "fallback_rules_only"]
};
/** @param {unknown} value @param {string[]} allowed */
const pick = (value, allowed) => (typeof value === "string" && allowed.includes(value) ? value : "other");

export function browserMajor(userAgent) {
  // Edge and Opera also carry a Chrome/ token, so their own tokens are looked for first.
  const ua = String(userAgent || "");
  for (const [token, name] of [["Edg", "Edge"], ["OPR", "Opera"], ["Chrome", "Chrome"], ["Chromium", "Chrome"]]) {
    const match = new RegExp(`\\b${token}\\/(\\d{2,4})\\.`).exec(ua);
    if (match) return `${name} ${match[1]}`;
  }
  return "unknown";
}

/**
 * @typedef {{ version?: unknown, userAgent?: unknown, connection?: unknown, page?: unknown, running?: boolean,
 *   awaitingDecision?: boolean, detectionStatus?: unknown, audit?: { count?: unknown, valid?: boolean },
 *   entries?: Array<{ type?: string, code?: unknown }> }} DiagnosticsInput  Untrusted: every field is checked below.
 */
/** @param {DiagnosticsInput} [input] */
export function diagnosticsReport({ version, userAgent, connection, page, running, awaitingDecision, detectionStatus, audit, entries } = {}) {
  const codes = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if ((entry?.type === "error" || entry?.type === "warn") && typeof entry.code === "string" && CODE.test(entry.code) && !codes.includes(entry.code)) codes.push(entry.code);
    if (codes.length === 10) break;
  }
  return [
    "Redactron diagnostics (codes only: no URLs, page text, goals or values)",
    `version: ${/^\d+(\.\d+){0,3}$/.test(String(version)) ? version : "unknown"}`,
    `browser: ${browserMajor(userAgent)}`,
    `connection: ${pick(connection, STATES.connection)}`,
    `page: ${pick(page, STATES.page)}`,
    `guide: ${running ? (awaitingDecision ? "waiting-for-approval" : "running") : "idle"}`,
    `detection: ${pick(detectionStatus, STATES.detection)}`,
    `audit: ${Number.isSafeInteger(audit?.count) ? audit.count : 0} receipts, chain ${audit?.valid ? "intact" : "check-failed"}`,
    `recent problems: ${codes.length ? codes.join(", ") : "none"}`
  ].join("\n");
}
