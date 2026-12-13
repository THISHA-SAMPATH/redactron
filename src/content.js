/**
 * Redactron — Content Script Orchestrator
 *
 * The only file that talks to chrome.runtime. Raw bounded text may cross
 * to the packaged local NER worker for detection; only redacted snapshots,
 * counts and action metadata reach the planner, popup, logs or receipt ledger.
 */

(function () {
  if (window.__redactronContentLoaded) return;
  window.__redactronContentLoaded = true;
  const vault = window.Redactron.createTokenVault();
  let activeSession = null;
  const exposureEntries = new Map();

  async function buildRedactedSnapshot() {
    return window.Redactron.extractSnapshot({maxElements:250,detectSensitive:texts=>chrome.runtime.sendMessage({type:"NER_DETECT",texts}),vault:activeSession?vault:null});
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    switch (msg.type) {
      case "SCAN_PAGE": {
        buildRedactedSnapshot().then(result => {
          sendResponse(result);
        }).catch(() => sendResponse({ ok: false, code: "SCAN_FAILED" }));
        return true;
      }

      case "GET_SNAPSHOT": {
        buildRedactedSnapshot().then(result => {
          sendResponse(result);
        }).catch(() => sendResponse({ ok: false, code: "SCAN_FAILED" }));
        return true;
      }

      case "PROPOSE_ACTION": {
        buildRedactedSnapshot()
          .then(({snapshot})=>window.Redactron.proposeAction(msg.action,snapshot.elements,value=>vault.hydrate(value),msg.context||{},buildRedactedSnapshot))
          .then((result) => sendResponse(result),()=>sendResponse({ok:false,reason:"snapshot_unavailable"}))
          .finally(()=>vault.clearPageValues());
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

  function waitForDomSettle(){return new Promise(resolve=>{let quietTimer,finished=false;const started=Date.now(),observer=new MutationObserver(()=>{clearTimeout(quietTimer);quietTimer=setTimeout(done,450);});function done(){if(finished)return;finished=true;observer.disconnect();clearTimeout(quietTimer);resolve();}observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true});quietTimer=setTimeout(done,450);setTimeout(done,1200);});}
  addEventListener("pagehide", () => { vault.wipe(); activeSession = null; exposureEntries.clear(); });
})();
