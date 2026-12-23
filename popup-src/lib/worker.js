// Phase 16: popup -> service worker requests.
//
// A rejected chrome.runtime.sendMessage means the extension's service worker could not be reached. That used to be
// reported as PAGE_UNAVAILABLE ("couldn't reach this tab"), which pointed people at the page when the problem was
// Redactron itself. Measured in Chromium: when the worker fails at start-up, sendMessage does not reject at all, it
// never settles. So every attempt also has a deadline, and the popup can never wait forever.
//
// Read-only requests (state, scans) are retried once after a short pause, because Chrome may still be starting the
// worker. START_AGENT is never retried (the first request may have reached the worker); it only gets a deadline.
export const RETRY_DELAY_MS = 300;
export const DEFAULT_TIMEOUT_MS = 5000;

const TIMED_OUT = Symbol("timed out");
function withDeadline(promise, ms, wait) {
  return Promise.race([Promise.resolve(promise), wait(ms).then(() => { throw TIMED_OUT; })]);
}

export async function callWorker(send, message, { retry = true, delayMs = RETRY_DELAY_MS, timeoutMs = DEFAULT_TIMEOUT_MS, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const attempt = () => withDeadline(Promise.resolve().then(() => send(message)), timeoutMs, wait);
  try { return await attempt(); }
  catch {
    if (!retry) return { ok: false, code: "WORKER_UNAVAILABLE" };
    await wait(delayMs);
    try { return await attempt(); } catch { return { ok: false, code: "WORKER_UNAVAILABLE" }; }
  }
}

// START_AGENT: one attempt with a deadline. A timeout is reported as START_TIMEOUT, not as "unavailable", because the
// worker may have started the guide after all; the popup then re-reads the worker's state.
export async function startRequest(send, message, { timeoutMs = 20_000, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  try { return await withDeadline(Promise.resolve().then(() => send(message)), timeoutMs, wait); }
  catch (error) { if (error === TIMED_OUT) return { ok: false, code: "START_TIMEOUT" }; throw error; }
}
