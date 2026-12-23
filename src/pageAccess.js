// Phase 16: why Redactron could not reach a tab, as a closed code the UI can explain.
//
// Before this, every failure to script or message a tab became PAGE_UNAVAILABLE ("reload the page"), even when
// reloading could not help: no activeTab grant, a browser error page, a closed tab. Chrome's own error text is
// only matched here and never shown or logged. Shared by the service worker and the popup (bundled by esbuild).

// Browser pages, the Web Store and non-web schemes cannot be scripted.
export function unsupportedPage(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  return !/^https?:$/.test(parsed.protocol) || parsed.hostname === "chromewebstore.google.com" || (parsed.hostname === "chrome.google.com" && parsed.pathname.startsWith("/webstore"));
}

// Phase 17: what the popup can tell about a tab from what Chrome lets it read. Without the "tabs" permission the URL is
// readable only while the activeTab grant lasts (from the icon click until the tab goes to another website), so an
// unreadable URL means "no access", never "ready".
export function pageState(tab) { return !tab?.url ? "no-access" : unsupportedPage(tab.url) ? "unsupported" : "supported"; }

// Maps an error from chrome.scripting / chrome.tabs to a code. Order matters: an error page reports itself as
// "Cannot access contents of url chrome-error://…", which must not read as a missing permission.
export function classifyAccessError(error) {
  const text = String(error?.message ?? error ?? "");
  if (/No tab with id|tab was closed|Tabs cannot be (?:edited|queried)/i.test(text)) return "TAB_CLOSED";
  if (/showing error page|chrome-error:/i.test(text)) return "PAGE_ERROR";
  if (/chrome:\/\/|chrome-extension:\/\/|extensions gallery cannot be scripted|cannot be scripted/i.test(text)) return "UNSUPPORTED_PAGE";
  if (/must request permission|Cannot access contents of|permission to access/i.test(text)) return "NO_PAGE_ACCESS";
  if (/Receiving end does not exist|Could not establish connection|message port closed|back\/forward cache/i.test(text)) return "PAGE_NOT_RESPONDING";
  return "PAGE_UNAVAILABLE";
}
