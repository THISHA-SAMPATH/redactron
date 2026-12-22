(() => {
  let worker = null;
  let llmWorker = null;
  // Phase 8: one pending set per worker. A shared set let one worker's crash answer (and drop) the other's jobs.
  const pendingNer = new Set(), pendingLlm = new Set();
  const llmOperations = new Map();
  function postResult(message) {
    chrome.runtime.sendMessage({ type: message.worker === "llm" ? "LLM_RESULT" : "NER_RESULT", target: "background", ...message }).catch(() => {});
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
  function ensureLlmWorker() {
    if (llmWorker) return llmWorker;
    try {
      llmWorker = new Worker(chrome.runtime.getURL("dist/semantic/llmWorker.bundle.js"), { type: "module" });
      llmWorker.onmessage = event => {
        if (event.data?.type === "PROGRESS") { chrome.runtime.sendMessage({ type: "LOCAL_MODEL_PROGRESS", progress: event.data.progress }).catch(() => {}); return; }
        pendingLlm.delete(event.data?.id);
        const operation=llmOperations.get(event.data?.id);llmOperations.delete(event.data?.id);
        if(operation==="DOWNLOAD")chrome.runtime.sendMessage({type:"LOCAL_MODEL_SETUP_RESULT",ready:!!event.data?.ready,code:event.data?.code||"LOCAL_SEMANTIC_MODEL_ERROR"}).catch(()=>{});
        postResult({ ...event.data, worker: "llm" });
      };
      llmWorker.onerror = () => { for (const id of pendingLlm) {if(llmOperations.get(id)==="DOWNLOAD")chrome.runtime.sendMessage({type:"LOCAL_MODEL_SETUP_RESULT",ready:false,code:"LOCAL_SEMANTIC_MODEL_ERROR"}).catch(()=>{});llmOperations.delete(id);postResult({ id, ready: false, code: "LOCAL_SEMANTIC_MODEL_ERROR", worker: "llm" });} pendingLlm.clear(); llmWorker?.terminate(); llmWorker = null; };
      return llmWorker;
    } catch { return null; }
  }
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || message?.target !== "ner-host" || !["NER_HOST_JOB", "LLM_HOST_JOB"].includes(message.type)) return false;
    if (message.type === "LLM_HOST_JOB") {
      const current = ensureLlmWorker();
      if (!current) { postResult({ id: message.id, ready: false, code: "LOCAL_LLM_UNAVAILABLE", worker: "llm" }); sendResponse({ accepted: false }); return false; }
      pendingLlm.add(message.id);
      llmOperations.set(message.id,message.operation);
      current.postMessage({ id: message.id, type: message.operation, payload: message.payload, extensionRoot: chrome.runtime.getURL("/") });
      sendResponse({ accepted: true }); return false;
    }
    const current = ensureWorker();
    if (!current) { postResult({ id: message.id, status: "fallback_rules_only", code: "WORKER_ASSET_MISSING", spans: {} }); sendResponse({ accepted: false }); return false; }
    pendingNer.add(message.id);
    current.postMessage({ ...message, extensionRoot: chrome.runtime.getURL("/") });
    sendResponse({ accepted: true });
    return false;
  });
})();
