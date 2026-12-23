const STORAGE_KEY = "redactronAuditLedger";
// Phase 5 retention. The ledger is local metadata only (no page text, values or goal), but it still
// reveals which sites were used, so it is bounded: at most MAX_RECEIPTS entries and MAX_AGE_MS old.
// Pruning keeps the chain verifiable: ANCHOR_KEY stores the hash the first retained receipt links to
// and how many receipts were pruned. Anyone able to rewrite chrome.storage.local can still rewrite
// the whole chain (it is unkeyed); this is tamper-evidence against partial edits, not proof.
const ANCHOR_KEY = "redactronAuditLedgerAnchor";
export const MAX_RECEIPTS = 500;
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const GENESIS = "0".repeat(64);
export const AUDIT_STORAGE_KEYS = Object.freeze([STORAGE_KEY, ANCHOR_KEY]);
/** @type {Promise<unknown>} Serialises ledger writes; each link resolves to that write's result. */
let writeQueue = Promise.resolve();
const digest = async text => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map(x => x.toString(16).padStart(2, "0")).join("");

export async function appendReceipt(storage, data) {
  const write = async () => {
    const stored = await storage.get(STORAGE_KEY);
    let entries = Array.isArray(stored[STORAGE_KEY]) ? stored[STORAGE_KEY] : [];
    const anchor = await readAnchor(storage);
    const receipt = { timestamp: Number(data.timestamp) || Date.now(), origin: minimalOrigin(data.origin), eventType: String(data.eventType || "event").slice(0, 40), actionType: String(data.actionType || "").slice(0, 20), entityCounts: sanitizeCounts(data.entityCounts), previousHash: entries.at(-1)?.hash || anchor.hash };
    // Phase 4 provenance (optional, so receipts written before Phase 4 still verify):
    // who decided (approved/declined by the user, blocked by policy, refused/expired by the system)
    // and which policy rule IDs fired. Closed vocabularies only; never page text or values.
    const decision = sanitizeDecision(data.decision), policyRules = sanitizeRules(data.policyRules);
    if (decision) receipt.decision = decision;
    if (policyRules.length) receipt.policyRules = policyRules;
    receipt.hash = await digest(canonicalReceipt(receipt));
    entries.push(receipt);
    // Retention: drop the oldest receipts beyond the count or age limit; the anchor records the cut.
    const cutoff = receipt.timestamp - MAX_AGE_MS;
    let drop = Math.max(0, entries.length - MAX_RECEIPTS);
    while (drop < entries.length - 1 && entries[drop].timestamp < cutoff) drop++;
    if (drop > 0) { const nextAnchor = { hash: entries[drop - 1].hash, pruned: anchor.pruned + drop }; entries = entries.slice(drop); await storage.set({ [STORAGE_KEY]: entries, [ANCHOR_KEY]: nextAnchor }); }
    else await storage.set({ [STORAGE_KEY]: entries });
    return receipt;
  };
  writeQueue = writeQueue.then(write, write);
  return writeQueue;
}

export async function verifyLedger(storage) {
  const stored = await storage.get(STORAGE_KEY);
  const entries = Array.isArray(stored[STORAGE_KEY]) ? stored[STORAGE_KEY] : [];
  const anchor = await readAnchor(storage);
  if (anchor.invalid) return { valid: false, count: entries.length };
  let previous = anchor.hash;
  for (const entry of entries) {
    if (entry.previousHash !== previous) return { valid: false, count: entries.length };
    if (entry.decision !== undefined && !sanitizeDecision(entry.decision)) return { valid: false, count: entries.length };
    if (entry.policyRules !== undefined && JSON.stringify(sanitizeRules(entry.policyRules)) !== JSON.stringify(entry.policyRules)) return { valid: false, count: entries.length };
    if (await digest(canonicalReceipt(entry)) !== entry.hash) return { valid: false, count: entries.length };
    previous = entry.hash;
  }
  return { valid: true, count: entries.length };
}

// Deletes every receipt and the anchor. User-initiated only (popup), never automatic.
export async function clearLedger(storage) {
  const run = async () => { await storage.remove([...AUDIT_STORAGE_KEYS]); return { cleared: true }; };
  writeQueue = writeQueue.then(run, run);
  return writeQueue;
}

// A self-describing copy for the user. It contains exactly what is stored: metadata, never values.
export async function exportLedger(storage, now = Date.now()) {
  const stored = await storage.get(STORAGE_KEY);
  const entries = Array.isArray(stored[STORAGE_KEY]) ? stored[STORAGE_KEY] : [];
  const anchor = await readAnchor(storage), verification = await verifyLedger(storage);
  return { format: "redactron-audit-ledger/1", exportedAt: now, verification, anchor: { hash: anchor.hash, pruned: anchor.pruned }, retention: { maxReceipts: MAX_RECEIPTS, maxAgeDays: MAX_AGE_MS / 86400000 },
    note: "Receipts hold time, site origin, event and action type, entity counts, decision and policy rule IDs. No page text, values or goals. The hash chain is unkeyed: it shows edits to part of the chain, not who wrote it.",
    entries: entries.map(entry => ({ ...entry })) };
}

async function readAnchor(storage) {
  const stored = await storage.get(ANCHOR_KEY), value = stored?.[ANCHOR_KEY];
  if (value === undefined) return { hash: GENESIS, pruned: 0 };
  if (!value || typeof value.hash !== "string" || !/^[0-9a-f]{64}$/.test(value.hash) || !Number.isSafeInteger(value.pruned) || value.pruned < 1) return { hash: GENESIS, pruned: 0, invalid: true };
  return { hash: value.hash, pruned: value.pruned };
}
// Origin only (scheme, host, port), never a path, query or credentials.
function minimalOrigin(value) { try { const url = new URL(String(value || "")); return ["http:", "https:"].includes(url.protocol) ? url.origin.slice(0, 256) : ""; } catch { return ""; } }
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
