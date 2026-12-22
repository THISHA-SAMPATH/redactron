/**
 * Redactron — Content Script Orchestrator
 *
 * The only file that talks to chrome.runtime. Raw bounded text may cross
 * to the packaged local NER worker for detection; only redacted snapshots,
 * counts and action metadata reach the planner, popup, logs or receipt ledger.
 *
 * Phase 1.5: the user's goal and its original sensitive values never enter this
 * context. Approval happens in the extension side panel; this script parks a
 * proposal and executes it only when the service worker relays the decision.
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
  function guideContext(msg){return{sessionId:activeSession,stepNumber:Number.isSafeInteger(msg.context?.stepNumber)?msg.context.stepNumber:undefined};}

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    // Only the extension (service worker) can address content scripts; page scripts cannot.
    if (!msg || typeof msg.type !== "string" || (sender && sender.id && sender.id !== chrome.runtime.id)) return false;
    switch (msg.type) {
      case "SCAN_PAGE":
      case "GET_SNAPSHOT": {
        buildRedactedSnapshot().then(result => {
          sendResponse(result);
        }).catch(() => sendResponse({ ok: false, code: "SCAN_FAILED" }));
        return true;
      }

      case "PROPOSE_ACTION": {
        if (!activeSession || msg.sessionId !== activeSession) { sendResponse({ok:false,reason:"session_mismatch"}); return false; }
        buildRedactedSnapshot()
          .then(({snapshot})=>window.Redactron.proposeAction(msg.action,snapshot.elements,{proposalId:msg.proposalId,...guideContext(msg)}))
          .then(result=>{if(!result?.ok)vault.clearPageValues();sendResponse(result);},()=>{vault.clearPageValues();sendResponse({ok:false,reason:"snapshot_unavailable"});});
        return true; // async response
      }

      case "EXECUTE_PROPOSAL": {
        if (!activeSession || msg.sessionId !== activeSession) { sendResponse({ok:false,executed:false,reason:"session_mismatch"}); return false; }
        window.Redactron.executeProposal(msg.proposalId,{fillValue:typeof msg.fillValue==="string"?msg.fillValue:undefined,hydratePage:value=>vault.hydrate(value),refreshSnapshot:buildRedactedSnapshot})
          .then(result=>sendResponse(result),()=>sendResponse({ok:false,executed:false,reason:"execution_failed"}))
          .finally(()=>vault.clearPageValues());
        return true;
      }

      case "CANCEL_PROPOSAL": {
        if (msg.sessionId === activeSession) window.Redactron.cancelProposal(msg.proposalId);
        vault.clearPageValues(); sendResponse({ok:true}); return false;
      }

      case "WAIT_FOR_SETTLE": {
        waitForDomSettle().then(()=>sendResponse({ok:true}));return true;
      }
      case "UPDATE_GUIDE": if(activeSession&&msg.sessionId===activeSession){window.Redactron.updateGuide(guideContext(msg),typeof msg.status==="string"?msg.status:"Finding the next safe step…");sendResponse({ok:true});return false;}sendResponse({ok:false});return false;

      case "CLEAR_HIGHLIGHT": {
        window.Redactron.clearHighlight();
        sendResponse({ ok: true });
        return false;
      }

      case "BEGIN_SESSION": {
        if (typeof msg.sessionId !== "string" || !msg.sessionId) { sendResponse({ok:false}); return false; }
        if (activeSession !== msg.sessionId) vault.wipe();
        activeSession = msg.sessionId;
        window.Redactron.showGuide(guideContext(msg),"Finding the next safe step…");sendResponse({ok:true}); return false;
      }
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

  function waitForDomSettle(){return new Promise(resolve=>{let quietTimer,finished=false;const observer=new MutationObserver(()=>{clearTimeout(quietTimer);quietTimer=setTimeout(done,450);});function done(){if(finished)return;finished=true;observer.disconnect();clearTimeout(quietTimer);resolve();}observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true});quietTimer=setTimeout(done,450);setTimeout(done,1200);});}
  addEventListener("pagehide", () => { vault.wipe(); activeSession = null; exposureEntries.clear(); });
})();
