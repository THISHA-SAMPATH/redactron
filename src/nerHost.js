(() => {
  let worker = null;
  // Phase 13 close-out: the optional planner-model worker was retired. This document hosts only the NER worker,
  // which a rules-only build never starts (src/nerRelease.js), and accepts only NER_HOST_JOB.
  const pendingNer = new Set();
  function postResult(message) {
    chrome.runtime.sendMessage({ type: "NER_RESULT", target: "background", ...message }).catch(() => {});
  }
  function ensureWorker() {
    if (worker) return worker;
    try {
      worker = new Worker(chrome.runtime.getURL("dist/nerWorker.bundle.js"));
      worker.onmessage = event => { pendingNer.delete(event.data?.id); postResult(event.data || {}); };
      worker.onerror = () => {
        for (const id of pendingNer) postResult({ id, status: "fallback_rules_only", code: "WORKER_ASSET_MISSING", spans: {} });
        pendingNer.clear(); worker?.terminate(); worker = null;
      };
      return worker;
    } catch {
      return null;
    }
  }
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || message?.target !== "ner-host" || message.type !== "NER_HOST_JOB") return false;
    const current = ensureWorker();
    if (!current) { postResult({ id: message.id, status: "fallback_rules_only", code: "WORKER_ASSET_MISSING", spans: {} }); sendResponse({ accepted: false }); return false; }
    pendingNer.add(message.id);
    current.postMessage({ ...message, extensionRoot: chrome.runtime.getURL("/") });
    sendResponse({ accepted: true });
    return false;
  });
})();
