// Service-worker module (Phase 17 split of src/background.js). Injecting the page scripts and messaging the top frame of a tab.
import { classifyAccessError } from "../pageAccess.js";

// Phase 8: inject once per document. Re-running the page scripts replaced the grounder's and extractor's
// closures mid-session (parked proposal, consumed proposal IDs, element registry, HUD) and stacked CSS.
// Phase 16: `force` clears the load flag first. It is used only after a message found no listener although the flag
// was set: the page scripts that set it are no longer connected to this extension (for example after a reload), so
// nothing live is replaced.
const PAGE_SCRIPTS = [
  "src/redaction.js",
  "src/tokenVault.js",
  "src/valueMatch.js",
  "src/exposureScanner.js",
  "src/pageStateExtractor.js",
  "src/actionGrounder.js",
  "src/content.js"
];
async function inject(tabId, { force = false } = {}) {
  const probe = (
    await chrome.scripting.executeScript({
      target: { tabId },
      func: clear => {
        if (clear) delete window.__redactronContentLoaded;
        return window.__redactronContentLoaded === true;
      },
      args: [force]
    })
  )?.[0];
  if (probe?.result === true) return;
  await chrome.scripting.executeScript({ target: { tabId }, files: PAGE_SCRIPTS });
  if (!force) await chrome.scripting.insertCSS({ target: { tabId }, files: ["src/overlay.css"] });
}
// Phase 16: page scripts run in the top frame only, so messages go to the top frame only.
function toPage(tabId, message) {
  return chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
}
// Ensures the page scripts are present, runs `request`, and if the page had no listener, re-injects once and retries.
async function withPage(tabId, request) {
  await inject(tabId);
  try {
    return await request();
  } catch (error) {
    if (classifyAccessError(error) !== "PAGE_NOT_RESPONDING") throw error;
    await inject(tabId, { force: true });
    return request();
  }
}

export { PAGE_SCRIPTS, inject, toPage, withPage };
