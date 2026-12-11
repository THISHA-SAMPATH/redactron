(() => {
  let worker = null;
  const pending = new Set();
  function postResult(message) {
    chrome.runtime.sendMessage({ type: "NER_RESULT", target: "background", id: message.id, result: message }).catch(() => {});
  }
  function ensureWorker() {
    if (worker) return worker;
    try {
      worker = new Worker(chrome.runtime.getURL("dist/nerWorker.bundle.js"));
      worker.onmessage = event => { pending.delete(event.data?.id); postResult(event.data || {}); };
      worker.onerror = () => {
        for (const id of pending) postResult({ id, status: "fallback_rules_only", code: "WORKER_ASSET_MISSING", spans: {} });
        pending.clear(); worker?.terminate(); worker = null;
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
    pending.add(message.id);
    current.postMessage({ ...message, extensionRoot: chrome.runtime.getURL("/") });
    sendResponse({ accepted: true });
    return false;
  });
})();
