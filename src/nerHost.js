(() => {
  let worker = null;
  let llmWorker = null;
  const pending = new Set();
  const llmOperations = new Map();
  let webGpuAdapterCheck;
  async function webGpuAvailable() {
    if (!webGpuAdapterCheck) webGpuAdapterCheck = (async () => {
      try { const adapter = navigator.gpu ? await navigator.gpu.requestAdapter() : null; return !!adapter; }
      catch (error) { if (/no available adapters|requestadapter/i.test(`${error?.name || ""} ${error?.message || ""}`)) return false; return true; }
    })();
    return webGpuAdapterCheck;
  }
  function postResult(message) {
    chrome.runtime.sendMessage({ type: message.worker === "llm" ? "LLM_RESULT" : "NER_RESULT", target: "background", ...message }).catch(() => {});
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
  function ensureLlmWorker() {
    if (llmWorker) return llmWorker;
    try {
      llmWorker = new Worker(chrome.runtime.getURL("dist/llmWorker.bundle.js"), { type: "module" });
      llmWorker.onmessage = event => {
        if (event.data?.type === "PROGRESS") { chrome.runtime.sendMessage({ type: "LOCAL_MODEL_PROGRESS", progress: event.data.progress }).catch(() => {}); return; }
        pending.delete(event.data?.id);
        const operation=llmOperations.get(event.data?.id);llmOperations.delete(event.data?.id);
        if(operation==="DOWNLOAD")chrome.runtime.sendMessage({type:"LOCAL_MODEL_SETUP_RESULT",ready:!!event.data?.ready,code:event.data?.code||"WEBLLM_INIT_ERROR"}).catch(()=>{});
        if(event.data?.code==="WEBGPU_DEVICE_LOST")chrome.runtime.sendMessage({type:"LOCAL_MODEL_SETUP_RESULT",ready:false,code:"WEBGPU_DEVICE_LOST"}).catch(()=>{});
        postResult({ ...event.data, worker: "llm" });
      };
      llmWorker.onerror = () => { for (const id of pending) {if(llmOperations.get(id)==="DOWNLOAD")chrome.runtime.sendMessage({type:"LOCAL_MODEL_SETUP_RESULT",ready:false,code:"WEBLLM_INIT_ERROR"}).catch(()=>{});llmOperations.delete(id);postResult({ id, ready: false, code: "WEBLLM_INIT_ERROR", worker: "llm" });} pending.clear(); llmWorker?.terminate(); llmWorker = null; };
      return llmWorker;
    } catch { return null; }
  }
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || message?.target !== "ner-host" || !["NER_HOST_JOB", "LLM_HOST_JOB"].includes(message.type)) return false;
    if (message.type === "LLM_HOST_JOB") {
      if (message.operation === "DOWNLOAD") webGpuAdapterCheck = null;
      webGpuAvailable().then(available => {
        if (!available) {
          const unavailable = { id: message.id, ready: false, code: "WEBGPU_UNAVAILABLE", worker: "llm" };
          if (message.operation === "DOWNLOAD") chrome.runtime.sendMessage({ type: "LOCAL_MODEL_SETUP_RESULT", ready: false, code: unavailable.code }).catch(() => {});
          postResult(unavailable); return;
        }
        const current = ensureLlmWorker();
        if (!current) { postResult({ id: message.id, ready: false, code: "LOCAL_LLM_UNAVAILABLE", worker: "llm" }); return; }
        pending.add(message.id);
        llmOperations.set(message.id,message.operation);
        current.postMessage({ id: message.id, type: message.operation, prompt: message.prompt, extensionRoot: chrome.runtime.getURL("/") });
      }).catch(() => postResult({ id: message.id, ready: false, code: "WEBLLM_INIT_ERROR", worker: "llm" }));
      sendResponse({ accepted: true }); return false;
    }
    const current = ensureWorker();
    if (!current) { postResult({ id: message.id, status: "fallback_rules_only", code: "WORKER_ASSET_MISSING", spans: {} }); sendResponse({ accepted: false }); return false; }
    pending.add(message.id);
    current.postMessage({ ...message, extensionRoot: chrome.runtime.getURL("/") });
    sendResponse({ accepted: true });
    return false;
  });
})();
