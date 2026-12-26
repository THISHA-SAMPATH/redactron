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
  // Phase 28: the guide's value-fingerprint key (src/valueMatch.js), only while its session is active.
  let activeSession = null, sessionPort = null, pingTimer = null, valueKey = null;
  const exposureEntries = new Map();
  const END_NOTICES = {
    SESSION_LOST: "Guide stopped: the Redactron session ended. No action was taken. Start again from the Redactron popup.",
    SESSION_INTERRUPTED: "Guide stopped because Redactron restarted. No action was taken. Start again from the Redactron popup.",
    // Phase 9: terminal states the worker names (closed vocabulary). Informational only; no controls.
    COMPLETED: "Guide finished. Redactron is no longer acting on this page.",
    STOPPED: "Guide stopped. Redactron is no longer acting on this page.",
    ENDED: "Guide ended without finishing. Redactron is no longer acting on this page. The Redactron side panel says why.",
  };

  /* Liveness port to the service worker for the active session. If it disconnects while the
   * session is active (worker terminated/restarted, or the worker rejected this session),
   * every pending approval is gone with it: fail closed and say so. Pings keep the worker
   * alive during long approvals. */
  function openSessionPort(sessionId) {
    closeSessionPort();
    let port;
    try { port = chrome.runtime.connect({ name: "redactron-session" }); } catch { endWithNotice("SESSION_LOST"); return; }
    sessionPort = port;
    port.onDisconnect.addListener(() => { if (sessionPort !== port) return; sessionPort = null; clearInterval(pingTimer); pingTimer = null; if (activeSession === sessionId) endWithNotice("SESSION_LOST"); });
    try { port.postMessage({ type: "HELLO", sessionId }); } catch {}
    pingTimer = setInterval(() => { try { port.postMessage({ type: "PING", sessionId }); } catch {} }, 20000);
  }
  function closeSessionPort() { clearInterval(pingTimer); pingTimer = null; const port = sessionPort; sessionPort = null; try { port?.disconnect(); } catch {} }
  function endWithNotice(code) {
    activeSession = null; valueKey = null; vault.wipe(); closeSessionPort(); unwatchPage();
    window.Redactron.cancelProposal();
    window.Redactron.showEnded(END_NOTICES[code] || END_NOTICES.SESSION_LOST);
  }

  async function buildRedactedSnapshot(forSession = null) {
    return window.Redactron.extractSnapshot({maxElements:250,detectSensitive:texts=>chrome.runtime.sendMessage({type:"NER_DETECT",texts}),vault:activeSession?vault:null,valueKey:forSession&&forSession===activeSession?valueKey:null});
  }

  /* Phase 16: each guided step read the whole page twice: once for planning (GET_SNAPSHOT) and again, a few
   * milliseconds later, to ground the proposal. While a session is active, any DOM change, scroll or resize bumps
   * `pageVersion`; the planning snapshot is reused for the proposal only if nothing changed since it was taken, it
   * belongs to this session and it is under 2 s old. It is used once. Execution always re-reads the page. Redactron's
   * own information bar ([data-redactron-ui]) does not count as a change. The observer runs only during a session. */
  let pageVersion = 0, planningSnapshot = null, pageObserver = null;
  const bump = () => { pageVersion++; };
  const ownUi = node => node?.nodeType === 1 && !!node.closest?.("[data-redactron-ui]");
  // Without a working observer nothing is ever reused (snapshotForProposal requires pageObserver).
  function watchPage() {
    if (pageObserver) return;
    try {
      const observer = new MutationObserver(records => { if (records.some(r => !ownUi(r.target) && !(r.type === "childList" && [...r.addedNodes, ...r.removedNodes].every(ownUi)))) bump(); });
      observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      pageObserver = observer;
      addEventListener("scroll", bump, { capture: true, passive: true }); addEventListener("resize", bump, { passive: true });
    } catch { pageObserver = null; }
  }
  function unwatchPage() {
    planningSnapshot = null;
    if (!pageObserver) return;
    pageObserver.disconnect(); pageObserver = null;
    removeEventListener("scroll", bump, { capture: true }); removeEventListener("resize", bump);
  }
  function snapshotForProposal(sessionId) {
    const cached = planningSnapshot; planningSnapshot = null;
    if (pageObserver && cached && cached.sessionId === sessionId && cached.version === pageVersion && Date.now() - cached.at < 2000) return Promise.resolve(cached.result);
    return buildRedactedSnapshot();
  }
  // Phase 15: the submit guard (actionGrounder.js) cancelled a form submission that page script started after an
  // approved action had already reported back. Tell the service worker, which ends the guide and says why.
  window.Redactron.onSubmissionPrevented=()=>{const sessionId=activeSession;if(sessionId)chrome.runtime.sendMessage({type:"SUBMISSION_PREVENTED",sessionId}).catch(()=>{});};
  function guideContext(msg){return{sessionId:activeSession,stepNumber:Number.isSafeInteger(msg.context?.stepNumber)?msg.context.stepNumber:undefined};}

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    // Only this extension (service worker) can address content scripts; page scripts cannot.
    // Phase 6: fail closed when the sender's extension ID is missing, not only when it differs.
    if (!msg || typeof msg.type !== "string" || sender?.id !== chrome.runtime.id) return false;
    switch (msg.type) {
      case "SCAN_PAGE":
      case "GET_SNAPSHOT": {
        const version = pageVersion, at = Date.now(), forSession = msg.type === "GET_SNAPSHOT" && activeSession && msg.sessionId === activeSession ? activeSession : null;
        buildRedactedSnapshot(forSession).then(result => {
          // Kept only if the page did not change while it was being built.
          planningSnapshot = pageObserver && forSession && result?.snapshot && version === pageVersion && activeSession === forSession ? { sessionId: forSession, version, at, result } : null;
          sendResponse(result);
        }).catch(() => sendResponse({ ok: false, code: "SCAN_FAILED" }));
        return true;
      }

      // Phase 17: during a guide, the worker may scroll the page to look for a control below the visible part (a link
      // the next step needs is often under the fold). Scrolling only: nothing is clicked, typed or submitted. Current
      // session only. "next" moves down about one screen; a number returns to a position this message reported.
      case "SCROLL_VIEW": {
        if (!activeSession || msg.sessionId !== activeSession) { sendResponse({ ok: false, reason: "session_mismatch" }); return false; }
        const before = Math.round(window.scrollY), max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        const target = msg.to === "next" ? Math.min(max, before + Math.round(window.innerHeight * 0.85)) : Number.isFinite(msg.to) ? Math.max(0, Math.min(max, Math.round(msg.to))) : before;
        window.scrollTo({ top: target, left: window.scrollX, behavior: "instant" });
        const y = Math.round(window.scrollY);
        sendResponse({ ok: true, y, moved: y !== before, from: before });
        return false;
      }

      case "PROPOSE_ACTION": {
        if (!activeSession || msg.sessionId !== activeSession) { sendResponse({ok:false,reason:"session_mismatch"}); return false; }
        snapshotForProposal(msg.sessionId)
          .then(({snapshot})=>window.Redactron.proposeAction(msg.action,snapshot.elements,{proposalId:msg.proposalId,expiresAt:Number.isFinite(msg.expiresAt)?msg.expiresAt:undefined,...guideContext(msg)}))
          .then(result=>sendResponse(result),()=>sendResponse({ok:false,reason:"snapshot_unavailable"}));
        return true; // async response
      }

      case "EXECUTE_PROPOSAL": {
        if (!activeSession || msg.sessionId !== activeSession) { sendResponse({ok:false,executed:false,reason:"session_mismatch"}); return false; }
        // Phase 5: literals for an approved fill are registered only once that fill really executed.
        const literals = typeof msg.fillValue === "string" && Array.isArray(msg.protectLiterals) ? msg.protectLiterals : [];
        window.Redactron.executeProposal(msg.proposalId,{binding:typeof msg.binding==="string"?msg.binding:undefined,fillValue:typeof msg.fillValue==="string"?msg.fillValue:undefined,refreshSnapshot:buildRedactedSnapshot})
          .then(result=>{if(result?.ok&&result.executed===true&&activeSession===msg.sessionId)vault.protectLiterals(literals);sendResponse(result);},()=>sendResponse({ok:false,executed:false,reason:"execution_failed"}));
        return true;
      }

      // Phase 27: mark a step the policy blocked (display only; the parked proposal is destroyed, never executed).
      case "MARK_BLOCKED": {
        const marked = msg.sessionId === activeSession && typeof msg.proposalId === "string" && window.Redactron.markBlocked(msg.proposalId) === true;
        sendResponse({ok:marked}); return false;
      }
      case "CANCEL_PROPOSAL": {
        if (msg.sessionId === activeSession) window.Redactron.cancelProposal(msg.proposalId);
        sendResponse({ok:true}); return false;
      }

      case "WAIT_FOR_SETTLE": {
        waitForDomSettle().then(()=>sendResponse({ok:true}));return true;
      }
      case "UPDATE_GUIDE": if(activeSession&&msg.sessionId===activeSession){window.Redactron.updateGuide(guideContext(msg),typeof msg.status==="string"?msg.status:"Finding the next safe step…");sendResponse({ok:true});return false;}sendResponse({ok:false});return false;

      case "BEGIN_SESSION": {
        if (typeof msg.sessionId !== "string" || !msg.sessionId) { sendResponse({ok:false}); return false; }
        let fresh = false;
        if (activeSession !== msg.sessionId) {
          vault.wipe(); planningSnapshot = null; valueKey = null; activeSession = msg.sessionId; openSessionPort(msg.sessionId); fresh = true; watchPage();
          // Liveness port could not be opened: the session is already ended in this page.
          if (activeSession !== msg.sessionId) { sendResponse({ok:false,code:"SESSION_LOST"}); return false; }
        }
        // Phase 28: the key arrives with every BEGIN_SESSION of a guide whose goal names a value, and only then.
        valueKey = typeof msg.valueKey === "string" && /^[0-9a-f]{64}$/.test(msg.valueKey) ? msg.valueKey : null;
        // `fresh`: this document has just joined the session (e.g. after a same-origin navigation) and
        // holds no protected literals yet; the service worker re-sends the session's approved ones.
        window.Redactron.showGuide(guideContext(msg),"Finding the next safe step…");sendResponse({ok:true,fresh,literalCount:vault.size}); return false;
      }
      case "PROTECT_LITERALS": {
        // Re-protection of values already filled earlier in this session, after this document joined it.
        if (!activeSession || msg.sessionId !== activeSession || !Array.isArray(msg.literals)) { sendResponse({ok:false}); return false; }
        sendResponse({ok:true,added:vault.protectLiterals(msg.literals)}); return false;
      }
      case "END_SESSION": {
        if (!msg.sessionId || activeSession === msg.sessionId) {
          if (Object.hasOwn(END_NOTICES, msg.reason) && msg.reason !== "SESSION_LOST") endWithNotice(msg.reason);
          else { activeSession = null; valueKey = null; vault.wipe(); closeSessionPort(); unwatchPage(); window.Redactron.cancelProposal(); window.Redactron.hideGuide(); }
        }
        sendResponse({ok:true}); return false;
      }
      case "SCAN_EXPOSURE": {
        try { const findings = window.Redactron.findExposedStorage(window, text => window.Redactron.redactText(text));
          exposureEntries.clear(); findings.forEach(f => exposureEntries.set(f.id,{area:f.area,key:f.key}));
          sendResponse({ok:true,findings:findings.map(({id,area,entityCounts})=>({id,area,entityCounts})),count:findings.length});
        } catch { sendResponse({ok:false,code:"EXPOSURE_SCAN_FAILED"}); } return false;
      }
      case "SCRUB_EXPOSURE": {
        // Phase 22: the IDs must all come from this document's last scan. After a reload or another scan they do not, and
        // removing "0 entries" was reported as success while the exposed values stayed. Refuse instead; nothing is removed.
        const ids = Array.isArray(msg.ids) ? msg.ids : [];
        if (!ids.length || ids.some(id => !exposureEntries.has(id))) { sendResponse({ok:false,code:"EXPOSURE_SCAN_STALE"}); return false; }
        try { const entries = ids.map(id=>exposureEntries.get(id)).filter(Boolean);
          const removed = window.Redactron.scrubExposedStorage(window,entries); exposureEntries.clear(); sendResponse({ok:true,removed});
        } catch { exposureEntries.clear(); sendResponse({ok:false,code:"EXPOSURE_SCRUB_FAILED"}); } return false;
      }

      default:
        return false;
    }
  });

  function waitForDomSettle(){return new Promise(resolve=>{let quietTimer,finished=false;const observer=new MutationObserver(()=>{clearTimeout(quietTimer);quietTimer=setTimeout(done,450);});function done(){if(finished)return;finished=true;observer.disconnect();clearTimeout(quietTimer);resolve();}observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true});quietTimer=setTimeout(done,450);setTimeout(done,1200);});}
  addEventListener("pagehide", () => { vault.wipe(); activeSession = null; valueKey = null; closeSessionPort(); unwatchPage(); exposureEntries.clear(); });
})();
