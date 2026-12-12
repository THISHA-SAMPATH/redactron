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
  const vault = window.Redactron.createTokenVault();
  let activeSession = null;
  const exposureEntries = new Map();

  async function buildRedactedSnapshot() {
    const raw = window.Redactron.extractSnapshot({ maxElements: 250 });
    const texts = [];
    if (raw.title) texts.push({ key: "title", text: raw.title.slice(0, 2000) });
    if (raw.url) texts.push({ key: "url", text: raw.url.slice(0, 2000) });
    (raw.headings||[]).forEach((heading,index)=>{if(typeof heading==="string"&&heading)texts.push({key:`heading:${index}`,text:heading.slice(0,1000)});});
    raw.elements.forEach((element, index) => {
      for (const field of ["text", "accessibleName", "label", "value", "placeholder", "testId"]) {
        if (typeof element[field] === "string" && element[field]) texts.push({ key: `${index}:${field}`, text: element[field].slice(0, 2000) });
      }
    });
    let ner = { status: "fallback_rules_only", code: "MODEL_NOT_INSTALLED", spans: {} };
    if (texts.length) {
      try { ner = await chrome.runtime.sendMessage({ type: "NER_DETECT", texts }); } catch { /* deterministic rules continue locally */ }
    }
    const { snapshot, hits, verified } = window.Redactron.redactSnapshot(raw, ner?.status === "ready" ? ner.spans : {});
    if (activeSession) vault.remember(hits);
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
        buildRedactedSnapshot()
          .then(({snapshot})=>window.Redactron.proposeAction(msg.action,snapshot.elements,value=>vault.hydrate(value),msg.context||{}))
          .then((result) => sendResponse(result),()=>sendResponse({ok:false,reason:"snapshot_unavailable"}));
        return true; // async response
      }

      case "WAIT_FOR_SETTLE": {
        waitForDomSettle().then(()=>sendResponse({ok:true}));return true;
      }
      case "EXTERNAL_CANDIDATE_SELECTED": {
        if(msg.sessionId!==activeSession){sendResponse({ok:false});return false;}window.Redactron.selectCandidate(msg.rid);sendResponse({ok:true});return false;
      }
      case "UPDATE_GUIDE": if(msg.context?.sessionId===activeSession){window.Redactron.updateGuide(msg.context,msg.status||"Finding the next safe step…");sendResponse({ok:true});return false;}sendResponse({ok:false});return false;

      case "CLEAR_HIGHLIGHT": {
        window.Redactron.clearHighlight();
        sendResponse({ ok: true });
        return false;
      }

      case "BEGIN_SESSION": activeSession = msg.sessionId; vault.wipe(); vault.remember(Array.isArray(msg.tokens)?msg.tokens:[]);window.Redactron.showGuide(msg.context||{sessionId:msg.sessionId},"Finding topic and next safe action…");sendResponse({ok:true}); return false;
      case "END_SESSION": if (!msg.sessionId || activeSession === msg.sessionId) { activeSession = null; vault.wipe();window.Redactron.hideGuide(); } sendResponse({ok:true}); return false;
      case "SCAN_EXPOSURE": {
        try { const findings = window.Redactron.findExposedStorage(window, text => window.Redactron.redactText(text));
          exposureEntries.clear(); findings.forEach(f => exposureEntries.set(f.id,{area:f.area,key:f.key}));
          sendResponse({ok:true,findings:findings.map(({id,area,entityCounts})=>({id,area,entityCounts})),count:findings.length});
        } catch { sendResponse({ok:false,code:"EXPOSURE_SCAN_FAILED"}); } return false;
      }
      case "SCRUB_EXPOSURE": {
        try { const entries = (Array.isArray(msg.ids)?msg.ids:[]).map(id=>exposureEntries.get(id)).filter(Boolean);
          const removed = window.Redactron.scrubExposedStorage(window,entries); exposureEntries.clear(); sendResponse({ok:true,removed});
        } catch { exposureEntries.clear(); sendResponse({ok:false,code:"EXPOSURE_SCRUB_FAILED"}); } return false;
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
  function waitForDomSettle(){return new Promise(resolve=>{let quietTimer,finished=false;const started=Date.now(),observer=new MutationObserver(()=>{clearTimeout(quietTimer);quietTimer=setTimeout(done,450);});function done(){if(finished)return;finished=true;observer.disconnect();clearTimeout(quietTimer);resolve();}observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true});quietTimer=setTimeout(done,450);setTimeout(done,1200);});}
  addEventListener("pagehide", () => { vault.wipe(); activeSession = null; exposureEntries.clear(); });
})();
