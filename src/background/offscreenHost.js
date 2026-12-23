// Service-worker module (Phase 17 split of src/background.js). The offscreen NER host. A rules-only build never opens it (src/nerRelease.js).
import { NER_MODEL_BUNDLED } from "../nerRelease.js";

const pending = new Map();
let offscreenCreation;
let sequence = 0;
const NER_MAX_IN_FLIGHT_PER_TAB = 2,
  NER_MAX_TOTAL_CHARS = 1_000_000,
  nerInFlight = new Map();
// Phase 14: opening and closing the offscreen document are serialised, and every request counts as a host user
// from before ensureHost until its reply (or timeout). The host is closed only when no request is between those points.
let hostUsers = 0,
  hostQueue = Promise.resolve();
function hostSerial(task) {
  const run = hostQueue.then(task, task);
  hostQueue = run.catch(() => {});
  return run;
}
async function ensureHost() {
  return hostSerial(ensureHostNow);
}
async function ensureHostNow() {
  const path = "src/nerHost.html",
    url = chrome.runtime.getURL(path);
  const contexts = chrome.runtime.getContexts
    ? await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [url] })
    : [];
  if (contexts.length) return;
  if (!offscreenCreation)
    offscreenCreation = chrome.offscreen
      .createDocument({
        url: path,
        reasons: ["WORKERS"],
        justification: "Run packaged local inference workers in an extension offscreen document."
      })
      .finally(() => (offscreenCreation = null));
  await offscreenCreation;
}
async function workerRequest(type, operation, payload) {
  hostUsers++;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    hostUsers--;
    void closeHostWhenIdle();
  };
  try {
    await ensureHost();
  } catch {
    release();
    return { code: "MODEL_NOT_INSTALLED", status: "fallback_rules_only", spans: {} };
  }
  const id = `worker-${Date.now()}-${++sequence}`;
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve({ code: "MODEL_NOT_INSTALLED", status: "fallback_rules_only", spans: {} });
    }, 30000);
    pending.set(id, { resolve, timer });
    const message = { type, target: "ner-host", id, operation, payload };
    chrome.runtime.sendMessage(message).catch(() => {
      clearTimeout(timer);
      pending.delete(id);
      resolve({ code: "MODEL_NOT_INSTALLED", status: "fallback_rules_only", spans: {} });
    });
  }).finally(release);
}
const requestNer = (operation, payload) => workerRequest("NER_HOST_JOB", operation, payload);
// Phase 8: rules-only builds bundle no NER model (src/nerRelease.js). Without this, every page snapshot created
// the offscreen document and spawned the NER worker only to learn that no model exists.
const NER_NOT_INSTALLED = Object.freeze({ status: "fallback_rules_only", code: "MODEL_NOT_INSTALLED", spans: {} });
// The offscreen document hosts only the NER worker, which a rules-only build never starts (src/nerRelease.js).
// Closed when idle: no request in flight. Runs in the same queue as ensureHost, so a
// request that has started opening the host is always counted before this check.
// Phase 15: a rules-only build has no offscreen permission, so no host can exist and there is nothing to look up or close.
function closeHostWhenIdle() {
  if (!NER_MODEL_BUNDLED) return Promise.resolve();
  return hostSerial(async () => {
    if (hostUsers) return;
    try {
      const url = chrome.runtime.getURL("src/nerHost.html");
      const open = chrome.runtime.getContexts
        ? await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [url] })
        : [];
      if (open.length && !hostUsers) await chrome.offscreen.closeDocument();
    } catch {}
  });
}

export {
  pending,
  nerInFlight,
  NER_MAX_IN_FLIGHT_PER_TAB,
  NER_MAX_TOTAL_CHARS,
  requestNer,
  NER_NOT_INSTALLED,
  closeHostWhenIdle
};
