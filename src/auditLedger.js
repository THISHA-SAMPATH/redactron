const STORAGE_KEY = "redactronAuditLedger";
let writeQueue = Promise.resolve();
const digest = async text => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map(x => x.toString(16).padStart(2, "0")).join("");

export async function appendReceipt(storage, data) {
  const write = async () => {
    const stored = await storage.get(STORAGE_KEY);
    const entries = Array.isArray(stored[STORAGE_KEY]) ? stored[STORAGE_KEY] : [];
    const receipt = { timestamp: Number(data.timestamp) || Date.now(), origin: String(data.origin || "").slice(0, 256), eventType: String(data.eventType || "event").slice(0, 40), actionType: String(data.actionType || "").slice(0, 20), entityCounts: sanitizeCounts(data.entityCounts), previousHash: entries.at(-1)?.hash || "0".repeat(64) };
    // Phase 4 provenance (optional, so receipts written before Phase 4 still verify):
    // who decided (approved/declined by the user, blocked by policy, refused/expired by the system)
    // and which policy rule IDs fired. Closed vocabularies only; never page text or values.
    const decision = sanitizeDecision(data.decision), policyRules = sanitizeRules(data.policyRules);
    if (decision) receipt.decision = decision;
    if (policyRules.length) receipt.policyRules = policyRules;
    receipt.hash = await digest(canonicalReceipt(receipt));
    entries.push(receipt);
    await storage.set({ [STORAGE_KEY]: entries });
    return receipt;
  };
  writeQueue = writeQueue.then(write, write);
  return writeQueue;
}

export async function verifyLedger(storage) {
  const stored = await storage.get(STORAGE_KEY);
  const entries = Array.isArray(stored[STORAGE_KEY]) ? stored[STORAGE_KEY] : [];
  let previous = "0".repeat(64);
  for (const entry of entries) {
    if (entry.previousHash !== previous) return { valid: false, count: entries.length };
    if (entry.decision !== undefined && !sanitizeDecision(entry.decision)) return { valid: false, count: entries.length };
    if (entry.policyRules !== undefined && JSON.stringify(sanitizeRules(entry.policyRules)) !== JSON.stringify(entry.policyRules)) return { valid: false, count: entries.length };
    if (await digest(canonicalReceipt(entry)) !== entry.hash) return { valid: false, count: entries.length };
    previous = entry.hash;
  }
  return { valid: true, count: entries.length };
}

function sanitizeCounts(value) { return Object.fromEntries(Object.entries(value || {}).filter(([key, count]) => /^[A-Z_]+$/.test(key) && Number.isSafeInteger(count) && count >= 0).sort(([a],[b])=>a.localeCompare(b)).slice(0, 40)); }
const DECISIONS = new Set(["approved", "declined", "blocked", "refused", "expired"]);
function sanitizeDecision(value) { return DECISIONS.has(value) ? value : ""; }
function sanitizeRules(value) { return Array.isArray(value) ? [...new Set(value.filter(id => typeof id === "string" && /^[A-Z][A-Z_]{0,39}$/.test(id)))].slice(0, 20) : []; }
function canonicalReceipt(value) {
  const base = {timestamp:value.timestamp,origin:value.origin,eventType:value.eventType,actionType:value.actionType,entityCounts:sanitizeCounts(value.entityCounts),previousHash:value.previousHash};
  // Provenance fields are hashed exactly as stored; a stored value outside the vocabulary fails verification.
  if (value.decision !== undefined) base.decision = value.decision;
  if (value.policyRules !== undefined) base.policyRules = value.policyRules;
  return JSON.stringify(base);
}
