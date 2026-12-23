// Service-worker module (Phase 17 split of src/background.js). Start-up clean-up of what retired versions stored. Runs once per worker start.

const RETIRED_MODEL_KEYS = ["semanticModelInstalled"],
  RETIRED_MODEL_DB = "redactron-semantic-model-v1";
function removeRetiredModelCache() {
  return new Promise(resolve => {
    try {
      const request = globalThis.indexedDB?.deleteDatabase(RETIRED_MODEL_DB);
      if (!request) return resolve(false);
      request.onsuccess = () => resolve(true);
      request.onerror = request.onblocked = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}
const migration = (async () => {
  let stored = {};
  try {
    stored = await chrome.storage.local.get(null);
  } catch {}
  const legacyKeys = ["llmProvider", "geminiApiKey", "groqApiKey", "anthropicApiKey", "openaiApiKey", "apiKey"];
  const staleErrorKeys = Object.entries(stored || {})
    .filter(
      ([key, value]) =>
        key !== "redactronAuditLedger" && (value === "WEBLLM_INIT_ERROR" || value?.code === "WEBLLM_INIT_ERROR")
    )
    .map(([key]) => key);
  // Phase 13 close-out: the optional planner model was retired. Delete what an earlier version may have stored: the
  // "installed" flag and the IndexedDB database that cached the model files (about 23 MB) in this extension's origin.
  await chrome.storage.local.remove([...new Set([...legacyKeys, ...staleErrorKeys, ...RETIRED_MODEL_KEYS])]);
  await removeRetiredModelCache();
})();

export { migration };
