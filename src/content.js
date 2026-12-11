/**
 * Redactron — Content Script Orchestrator
 *
 * The only file that talks to chrome.runtime. Everything it sends
 * "outward" (to the background service worker, which is the only
 * place a network call is ever made) has already been through the
 * redaction engine. Raw DOM values never cross this boundary.
 */

(function () {
  if (window.__redactronContentLoaded) return;
  window.__redactronContentLoaded = true;
  let lastRedactedElements = [];

  async function buildRedactedSnapshot() {
    const raw = window.Redactron.extractSnapshot({ maxElements: 250 });
    const texts = [];
    if (raw.title) texts.push({ key: "title", text: raw.title.slice(0, 2000) });
    if (raw.url) texts.push({ key: "url", text: raw.url.slice(0, 2000) });
    raw.elements.forEach((element, index) => {
      for (const field of ["text", "label", "value", "placeholder", "testId"]) {
        if (typeof element[field] === "string" && element[field]) texts.push({ key: `${index}:${field}`, text: element[field].slice(0, 2000) });
      }
    });
    let ner = { status: "fallback_rules_only", code: "MODEL_NOT_INSTALLED", spans: {} };
    if (texts.length) {
      try { ner = await chrome.runtime.sendMessage({ type: "NER_DETECT", texts }); } catch { /* deterministic rules continue locally */ }
    }
    const { snapshot, hits, verified } = window.Redactron.redactSnapshot(raw, ner?.status === "ready" ? ner.spans : {});
    lastRedactedElements = snapshot.elements;
    return { snapshot, hits, verified, nerStatus: ner?.status === "ready" ? "ready" : "fallback_rules_only", nerCode: ner?.code || "MODEL_NOT_INSTALLED" };
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    switch (msg.type) {
      case "SCAN_PAGE": {
        buildRedactedSnapshot().then(({ snapshot, hits, verified, nerStatus, nerCode }) => {
          sendResponse({ snapshot, hitCount: hits.length, hitsByType: countByType(hits), verified, nerStatus, nerCode });
        }).catch(() => sendResponse({ ok: false, code: "SCAN_FAILED" }));
        return true;
      }

      case "GET_SNAPSHOT": {
        buildRedactedSnapshot().then(({ snapshot, hits, verified, nerStatus, nerCode }) => {
          sendResponse({ snapshot, hitCount: hits.length, hitsByType: countByType(hits), verified, nerStatus, nerCode });
        }).catch(() => sendResponse({ ok: false, code: "SCAN_FAILED" }));
        return true;
      }

      case "PROPOSE_ACTION": {
        window.Redactron
          .proposeAction(msg.action, lastRedactedElements)
          .then((result) => sendResponse(result));
        return true; // async response
      }

      case "CLEAR_HIGHLIGHT": {
        window.Redactron.clearHighlight();
        sendResponse({ ok: true });
        return false;
      }

      default:
        return false;
    }
  });

  function countByType(hits) {
    const out = {};
    for (const h of hits) out[h.type] = (out[h.type] || 0) + 1;
    return out;
  }
})();
