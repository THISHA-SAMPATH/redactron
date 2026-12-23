// Popup start sequence (Phase 1.5b).
//
// Measured on Chromium 160: opening the side panel from the action popup closes the popup
// about 0.4 s later, destroying its JS context. So the start request is sent and ACKNOWLEDGED
// by the service worker first (the worker replies only once the session exists), and only
// then is the side panel opened. If the popup dies during or after opening, the session is
// already running and the panel shows it. A rejected or failed start never opens the panel.
//
// sendStart(goal) -> Promise<{ok, code?, sessionId?}>   (chrome.runtime.sendMessage START_AGENT)
// openPanel()     -> Promise<boolean>                  (chrome.sidePanel.open; needs user activation)
export function createGuideStarter({ sendStart, openPanel }) {
  let inFlight = null;
  return function start(goal) {
    if (inFlight) return Promise.resolve({ started: false, code: "START_IN_PROGRESS" });
    const text = typeof goal === "string" ? goal.trim() : "";
    if (!text) return Promise.resolve({ started: false, code: "INVALID_GOAL" });
    inFlight = (async () => {
      let response;
      try { response = await sendStart(text); }
      // Phase 16: a rejected request means the service worker was unreachable, not that the page was.
      catch { return { started: false, code: "WORKER_UNAVAILABLE" }; }
      if (!response?.ok) return { started: false, code: typeof response?.code === "string" ? response.code : "START_FAILED" };
      let panelOpened;
      try { panelOpened = (await openPanel()) === true; } catch { panelOpened = false; }
      return { started: true, sessionId: response.sessionId, panelOpened };
    })().finally(() => { inFlight = null; });
    return inFlight;
  };
}
