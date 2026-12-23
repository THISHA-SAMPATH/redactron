import {
  validateDisambiguation,
  collectSensitiveTokens,
  deterministicPlan,
  redactText,
  decomposeGoal,
  getGuidePhase,
  openGoalReached,
  planStrength,
  STRONG_MATCH,
  hydrateGoalValue,
  goalLiteralsFor
} from "./agentLoop.js";
import { NER_MODEL_BUNDLED } from "./nerRelease.js";
import { userMessage, describePlaceholder, describeCounts } from "./userMessages.js";
import {
  createCapability,
  authorizeCapability,
  cancelCapability,
  capabilityStatus,
  recordUserActivity,
  remainingCapabilityMs
} from "./capabilityBroker.js";
import {
  createPendingConfirmation,
  createPendingChoice,
  evaluateDecision,
  evaluateChoice,
  panelView,
  sanitizeSummary,
  isBinding,
  DECISION_TTL_MS
} from "./confirmationBroker.js";
import { evaluateActionPolicy, explainPolicy, verifyExecutionReport } from "./actionPolicy.js";
import { appendReceipt, verifyLedger, exportLedger, clearLedger } from "./auditLedger.js";
import { createGuidingSession, recordCompletedStep, settleTerminalStep, completeSession } from "./guidingSession.js";
import { unsupportedPage, classifyAccessError } from "./pageAccess.js";
import { migration } from "./background/migration.js";
import { inject, toPage, withPage } from "./background/pageScripts.js";
import {
  pending,
  nerInFlight,
  NER_MAX_IN_FLIGHT_PER_TAB,
  NER_MAX_TOTAL_CHARS,
  requestNer,
  NER_NOT_INSTALLED,
  closeHostWhenIdle
} from "./background/offscreenHost.js";
import { countTypes, sanitizeCounts, displayPending, filterCompletedTargets, pageReason } from "./background/format.js";

const MAX_STEPS = 12;
const SESSION_KEY = "redactronGuidingSession";
let agentState = {
  running: false,
  sessionId: null,
  capability: null,
  goal: null,
  tabId: null,
  origin: null,
  history: [],
  stepCount: 0,
  guidingSession: null,
  pendingChoices: null,
  approvedLiterals: []
};

/* ---- Side panel: the only context that can approve an action or pick a candidate ---- */
const SIDE_PANEL_PATH = "sidepanel/sidepanel.html",
  SIDE_PANEL_PORT = "redactron-sidepanel";
const panelPorts = new Set();
let pendingDecision = null,
  lastPanelEvent = null,
  startInFlight = false;
const SESSION_PORT = "redactron-session",
  sessionPorts = new Map(); // port -> sessionId it is bound to
const INTERRUPTED_REASON =
  "Redactron restarted, so the guide was ended. No action was taken. Start again from the Redactron popup.";
/* MV3 may terminate this worker. All approval state lives in memory, so it cannot safely
 * survive a restart: on boot, any session that storage.session still marks active is
 * orphaned. End it in its tab (clears the parked proposal and overlay) and tell the panel. */
const recovery = (async () => {
  try {
    const stored = await chrome.storage.session.get(SESSION_KEY),
      orphan = stored?.[SESSION_KEY];
    if (!orphan?.active) return;
    await chrome.storage.session.remove(SESSION_KEY);
    lastPanelEvent = { kind: "error", code: "SESSION_INTERRUPTED", reason: INTERRUPTED_REASON, ts: Date.now() };
    if (Number.isInteger(orphan.tabId) && typeof orphan.sessionId === "string")
      await toPage(orphan.tabId, {
        type: "END_SESSION",
        sessionId: orphan.sessionId,
        reason: "SESSION_INTERRUPTED"
      }).catch(() => {});
  } catch {}
})();
// Phase 17: the guided tab closing, or going to another website, ends the guide at once. Before, a pending approval
// stayed on screen until a decision or expiry (execution was still refused by the origin check). After a cross-site
// navigation Chrome withdraws activeTab, so the URL becomes unreadable: that also counts as leaving the site.
// These listeners can only stop a guide, never start or extend one.
function endIfTabLeft(tabId) {
  if (!agentState.running || tabId !== agentState.tabId) return;
  const sessionId = agentState.sessionId,
    origin = agentState.origin;
  chrome.tabs.get(tabId).then(
    tab => {
      let now = null;
      try {
        now = tab?.url ? new URL(tab.url).origin : null;
      } catch {}
      // Phase 17: this listener ends an approval or choice that is on screen. Between steps nothing is on screen and
      // the loop checks the website itself before anything else runs; stopping here instead raced the step that had
      // just run (its own click is often what moved the tab) and told the user nothing was done.
      if (!pendingDecision) return;
      if (now !== origin && agentState.running && agentState.sessionId === sessionId)
        stopAgent("ORIGIN_CHANGED", "error");
    },
    () => {
      if (agentState.running && agentState.sessionId === sessionId) stopAgent("TAB_CLOSED", "error");
    }
  );
}
chrome.tabs.onUpdated?.addListener((tabId, changeInfo) => {
  if (changeInfo && ("status" in changeInfo || "url" in changeInfo)) endIfTabLeft(tabId);
});
chrome.tabs.onRemoved?.addListener(tabId => {
  if (agentState.running && tabId === agentState.tabId) stopAgent("TAB_CLOSED", "error");
});
// Content scripts report the *page* URL as sender.url, and sidepanel.html is not web-accessible,
// so only an extension-origin document at this exact path can pass.
function isSidePanelSender(sender) {
  return (
    !!sender &&
    sender.id === chrome.runtime.id &&
    typeof sender.url === "string" &&
    sender.url.startsWith(chrome.runtime.getURL(SIDE_PANEL_PATH))
  );
}
chrome.runtime.onConnect?.addListener(port => {
  if (port.name === SESSION_PORT) {
    acceptSessionPort(port);
    return;
  }
  if (port.name !== SIDE_PANEL_PORT || !isSidePanelSender(port.sender)) {
    try {
      port.disconnect();
    } catch {}
    return;
  }
  panelPorts.add(port);
  port.onDisconnect.addListener(() => panelPorts.delete(port));
  port.onMessage.addListener(message => {
    recovery.then(() => handlePanelMessage(message));
  });
  recovery.then(() => {
    try {
      port.postMessage(panelState());
    } catch {}
  });
});
/* Content-script liveness port for the active session. Its disconnect is how the page learns
 * that this worker (and therefore every pending approval) is gone; its pings keep the worker
 * alive while a session is active. Only the session's own tab, top frame, may hold one. */
function acceptSessionPort(port) {
  const sender = port.sender || {},
    extensionPage = typeof sender.url === "string" && sender.url.startsWith(chrome.runtime.getURL(""));
  if (
    sender.id !== chrome.runtime.id ||
    extensionPage ||
    !agentState.running ||
    sender.tab?.id !== agentState.tabId ||
    (sender.frameId !== undefined && sender.frameId !== 0)
  ) {
    try {
      port.disconnect();
    } catch {}
    return;
  }
  let bound = false;
  port.onMessage.addListener(message => {
    if (message?.sessionId !== agentState.sessionId || !agentState.running) {
      try {
        port.disconnect();
      } catch {}
      sessionPorts.delete(port);
      return;
    }
    if (!bound) {
      bound = true;
      sessionPorts.set(port, message.sessionId);
    }
  });
  port.onDisconnect.addListener(() => sessionPorts.delete(port));
}
// Phase 16: closes only the ports of the session that ended. Closing every port raced a stop-then-start: the old
// session's END_SESSION reply arrived after the new session's port was bound, and cut the new session's liveness port.
function closeSessionPorts(sessionId) {
  for (const [port, bound] of sessionPorts) {
    if (sessionId !== undefined && bound !== sessionId) continue;
    try {
      port.disconnect();
    } catch {}
    sessionPorts.delete(port);
  }
}
function protectionView() {
  if (!agentState.running) return null;
  const goal = countTypes(
      collectSensitiveTokens(String(agentState.goal || "")).map(
        token => /^\[GOAL_([A-Z][A-Z0-9_]*?)_\d+\]$/.exec(token.token)?.[1]
      )
    ),
    page = sanitizeCounts(agentState.pageCounts);
  return { goal: describeCounts(goal), page: describeCounts(page), pageScanned: !!agentState.pageCounts };
}
function panelState() {
  return {
    type: "STATE",
    running: !!agentState.running,
    sessionId: agentState.sessionId,
    goal:
      agentState.running && agentState.goal
        ? describePlaceholder(redactText(String(agentState.goal))).slice(0, 240)
        : "",
    stepNumber: agentState.guidingSession?.stepNumber || 0,
    protection: protectionView(),
    pending: displayPending(panelView(pendingDecision?.state)),
    last: lastPanelEvent
  };
}
function broadcastPanel() {
  const state = panelState();
  for (const port of panelPorts) {
    try {
      port.postMessage(state);
    } catch {
      panelPorts.delete(port);
    }
  }
}
let eventSeq = 0;
const PANEL_OUTCOMES = new Set(["blocked", "error", "declined", "stopped"]);
function panelEvent(kind, code, reason) {
  lastPanelEvent = {
    kind,
    code,
    reason: redactText(typeof reason === "string" ? reason : userMessage(code)).slice(0, 200),
    ts: Date.now(),
    seq: ++eventSeq
  };
  broadcastPanel();
}
function handlePanelMessage(message) {
  if (!message || typeof message.type !== "string") return;
  if (message.type === "PING" || message.type === "GET_STATE") {
    broadcastPanel();
    return;
  }
  if (message.type === "STOP") {
    stopAgent();
    return;
  }
  if (message.type === "DECIDE") {
    const verdict = evaluateDecision(pendingDecision?.state, message);
    if (!verdict.ok) {
      if (verdict.code === "CONFIRMATION_EXPIRED") settlePending({ approved: false, code: verdict.code });
      panelEvent("error", verdict.code);
      return;
    }
    settlePending({ approved: verdict.approved });
    return;
  }
  if (message.type === "CHOOSE") {
    const verdict = evaluateChoice(pendingDecision?.state, message);
    if (!verdict.ok) {
      if (verdict.code === "CHOICE_EXPIRED") settlePending({ candidate: null, code: verdict.code });
      panelEvent("error", verdict.code);
      return;
    }
    settlePending({ candidate: verdict.candidate });
  }
}
function awaitDecision(state) {
  settlePending({ approved: false, candidate: null, code: "SUPERSEDED" });
  return new Promise(resolve => {
    const timer = setTimeout(
      () => {
        if (pendingDecision?.state === state) {
          state.settled = true;
          settlePending({
            approved: false,
            candidate: null,
            code: state.kind === "confirm" ? "CONFIRMATION_EXPIRED" : "CHOICE_EXPIRED"
          });
        }
      },
      Math.max(0, state.expiresAt - Date.now())
    );
    pendingDecision = { state, resolve, timer };
    broadcastPanel();
  });
}
function settlePending(result) {
  const current = pendingDecision;
  if (!current) return;
  pendingDecision = null;
  clearTimeout(current.timer);
  current.state.settled = true;
  current.resolve(result);
  broadcastPanel();
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== "string") return false;
  if (msg.type === "NER_RESULT" && msg.target === "background") {
    if (sender.url !== chrome.runtime.getURL("src/nerHost.html")) return false;
    const item = pending.get(msg.id);
    if (!item) return false;
    clearTimeout(item.timer);
    pending.delete(msg.id);
    item.resolve(msg);
    return false;
  }
  switch (msg.type) {
    case "START_AGENT": {
      if (!isPopupSender(sender)) {
        sendResponse({ ok: false, code: "UNAUTHORIZED_CALLER" });
        return false;
      }
      // Reply only once the session really exists (or failed), so the popup never reports a start
      // that did not happen. Concurrent starts are rejected rather than queued.
      if (startInFlight) {
        sendResponse({ ok: false, code: "START_IN_PROGRESS" });
        return false;
      }
      startInFlight = true;
      new Promise(resolve => {
        startAgent(msg.goal, msg.tabId, resolve).then(
          () => resolve({ ok: false, code: "START_FAILED" }),
          () => {
            log("error", "START_FAILED");
            resolve({ ok: false, code: "START_FAILED" });
          }
        );
      }).then(result => {
        startInFlight = false;
        sendResponse(result);
      });
      return true;
    }
    case "STOP_AGENT":
      if (!isPopupSender(sender)) {
        sendResponse({ ok: false, code: "UNAUTHORIZED_CALLER" });
        return false;
      }
      stopAgent();
      sendResponse({ ok: true });
      return false;
    // Phase 15: this session's own page script (top frame of the guided tab) reports that the submit guard cancelled a
    // form submission after an approved action. It can only end the session, never extend or approve anything.
    case "SUBMISSION_PREVENTED":
      if (
        !sender.tab?.id ||
        sender.tab.id !== agentState.tabId ||
        (sender.frameId !== undefined && sender.frameId !== 0) ||
        !agentState.running ||
        msg.sessionId !== agentState.sessionId
      ) {
        sendResponse({ ok: false, code: "UNAUTHORIZED_CALLER" });
        return false;
      }
      log("error", "SUBMISSION_PREVENTED");
      chrome.tabs
        .get(sender.tab.id)
        .then(
          tab => record(tab, "submission_prevented", "", {}, { decision: "refused" }),
          () => {}
        )
        .finally(() => stopAgent("SUBMISSION_PREVENTED", "error"));
      sendResponse({ ok: true });
      return false;
    case "STOP_GUIDING_FROM_PAGE":
      if (!sender.tab?.id || sender.tab.id !== agentState.tabId || msg.sessionId !== agentState.sessionId) {
        sendResponse({ ok: false, code: "UNAUTHORIZED_CALLER" });
        return false;
      }
      stopAgent();
      sendResponse({ ok: true });
      return false;
    case "SCAN_PAGE":
      if (!isPopupSender(sender)) {
        sendResponse({ ok: false, code: "UNAUTHORIZED_CALLER" });
        return false;
      }
      relayScan(msg.tabId).then(sendResponse, error => sendResponse({ ok: false, code: classifyAccessError(error) }));
      return true;
    case "SCAN_EXPOSURE":
      if (!isPopupSender(sender)) {
        sendResponse({ ok: false, code: "UNAUTHORIZED_CALLER" });
        return false;
      }
      scanExposure(msg.tabId).then(sendResponse, error =>
        sendResponse({ ok: false, code: classifyAccessError(error) })
      );
      return true;
    case "SCRUB_EXPOSURE":
      if (!isPopupSender(sender)) {
        sendResponse({ ok: false, code: "UNAUTHORIZED_CALLER" });
        return false;
      }
      scrubExposure(msg.ids, msg.tabId).then(sendResponse, error =>
        sendResponse({ ok: false, code: classifyAccessError(error) })
      );
      return true;
    // Popup-only: whether a guide is running, so a reopened popup can offer to reopen the approval panel. No goal text.
    case "GET_AGENT_STATE":
      if (!isPopupSender(sender)) {
        sendResponse({ running: false, code: "UNAUTHORIZED_CALLER" });
        return false;
      }
      recovery.then(() =>
        sendResponse({
          running: agentState.running === true,
          ...(agentState.running === true && panelView(pendingDecision?.state) ? { awaitingDecision: true } : {})
        })
      );
      return true;
    case "GET_DETECTION_STATUS":
      if (!isPopupSender(sender)) {
        sendResponse({ status: "fallback_rules_only", code: "UNAUTHORIZED_CALLER" });
        return false;
      }
      (NER_MODEL_BUNDLED ? requestNer("STATUS") : Promise.resolve(NER_NOT_INSTALLED))
        .then(sendResponse, () => sendResponse({ status: "fallback_rules_only", code: "MODEL_NOT_INSTALLED" }))
        .finally(() => void closeHostWhenIdle());
      return true; // Phase 14: like NER_DETECT (Phase 8), a rules-only build answers without creating the offscreen document
    case "GET_GOVERNANCE_STATUS":
      if (!isPopupSender(sender)) {
        sendResponse({ code: "UNAUTHORIZED_CALLER", audit: { valid: false, count: 0 } });
        return false;
      }
      migration
        .then(() => verifyLedger(chrome.storage.local))
        .then(
          audit => sendResponse({ planner: "built-in", audit }),
          () => sendResponse({ planner: "built-in", audit: { valid: false, count: 0 } })
        );
      return true;
    // Phase 5: the user's own audit receipts. Popup-only; receipts are metadata, never values.
    case "EXPORT_AUDIT_LEDGER":
      if (!isPopupSender(sender)) {
        sendResponse({ ok: false, code: "UNAUTHORIZED_CALLER" });
        return false;
      }
      exportLedger(chrome.storage.local).then(
        ledger => sendResponse({ ok: true, ledger }),
        () => sendResponse({ ok: false, code: "AUDIT_EXPORT_FAILED" })
      );
      return true;
    case "CLEAR_AUDIT_LEDGER":
      if (!isPopupSender(sender) || msg.confirm !== true) {
        sendResponse({ ok: false, code: "UNAUTHORIZED_CALLER" });
        return false;
      }
      clearLedger(chrome.storage.local).then(
        () => sendResponse({ ok: true }),
        () => sendResponse({ ok: false, code: "AUDIT_CLEAR_FAILED" })
      );
      return true;
    case "NER_DETECT": {
      if (
        !sender.tab?.id ||
        !sender.url ||
        sender.url.startsWith("chrome-extension://") ||
        !Array.isArray(msg.texts) ||
        msg.texts.length > 1200 ||
        msg.texts.some(
          x =>
            !x || typeof x.key !== "string" || x.key.length > 40 || typeof x.text !== "string" || x.text.length > 2000
        )
      ) {
        sendResponse({ status: "fallback_rules_only", code: "INVALID_WORKER_REQUEST", spans: {} });
        return false;
      }
      // Phase 6 resource bounds: per-tab concurrency and total size. Excess requests get rules-only
      // detection (rules always run in the page), never an error that could skip redaction.
      const tabId = sender.tab.id,
        total = msg.texts.reduce((sum, item) => sum + item.text.length, 0);
      if (total > NER_MAX_TOTAL_CHARS || (nerInFlight.get(tabId) || 0) >= NER_MAX_IN_FLIGHT_PER_TAB) {
        sendResponse({ status: "fallback_rules_only", code: "NER_BUSY", spans: {} });
        return false;
      }
      nerInFlight.set(tabId, (nerInFlight.get(tabId) || 0) + 1);
      (NER_MODEL_BUNDLED ? requestNer("DETECT", msg.texts) : Promise.resolve(NER_NOT_INSTALLED))
        .then(sendResponse, () =>
          sendResponse({ status: "fallback_rules_only", code: "MODEL_NOT_INSTALLED", spans: {} })
        )
        .finally(() => {
          const left = (nerInFlight.get(tabId) || 1) - 1;
          if (left > 0) nerInFlight.set(tabId, left);
          else nerInFlight.delete(tabId);
        });
      return true;
    }
    default:
      return false;
  }
});

function isPopupSender(sender) {
  return (
    sender.id === chrome.runtime.id &&
    typeof sender.url === "string" &&
    sender.url.startsWith(chrome.runtime.getURL("popup/popup.html"))
  );
}
async function activeTab(tabId) {
  if (Number.isInteger(tabId)) return chrome.tabs.get(tabId);
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  return t;
}
async function relayScan(tabId) {
  await migration;
  let tab;
  try {
    tab = await activeTab(tabId);
  } catch (error) {
    return { ok: false, code: classifyAccessError(error) };
  }
  if (!tab?.id) return { ok: false, code: "TAB_CLOSED" };
  if (!tab.url) return { ok: false, code: "NO_PAGE_ACCESS" };
  if (unsupportedPage(tab.url)) return { ok: false, code: "UNSUPPORTED_PAGE" };
  try {
    const result = await withPage(tab.id, () => toPage(tab.id, { type: "SCAN_PAGE" }));
    if (!result?.snapshot)
      return { ok: false, code: result?.code === "SCAN_FAILED" ? "SCAN_FAILED" : "PAGE_UNAVAILABLE" };
    await record(tab, "scan", "", result.hitsByType);
    return { ok: true, ...result };
  } catch (error) {
    return { ok: false, code: classifyAccessError(error) };
  }
}
async function startAgent(goal, tabId, onStarted = () => {}) {
  await migration;
  await recovery;
  if (typeof goal !== "string" || !goal.trim() || goal.length > 2000) {
    log("error", "INVALID_GOAL");
    onStarted({ ok: false, code: "INVALID_GOAL" });
    return;
  }
  if (agentState.running) await stopAgent();
  const fail = code => {
    log("error", code);
    onStarted({ ok: false, code });
  };
  // Phase 16: each way of not reaching the tab has its own code, so the popup can say what will actually help.
  // (A tab without a readable URL means Chrome has not granted activeTab for it.)
  let tab;
  try {
    tab = await activeTab(tabId);
  } catch (error) {
    fail(classifyAccessError(error));
    return;
  }
  if (!tab?.id) {
    fail("TAB_CLOSED");
    return;
  }
  if (!tab.url) {
    fail("NO_PAGE_ACCESS");
    return;
  }
  if (unsupportedPage(tab.url)) {
    fail("UNSUPPORTED_PAGE");
    return;
  }
  let origin;
  try {
    origin = new URL(tab.url).origin;
  } catch {
    fail("PAGE_UNAVAILABLE");
    return;
  }
  try {
    await inject(tab.id);
  } catch (error) {
    fail(classifyAccessError(error));
    return;
  }
  const goalTokens = collectSensitiveTokens(goal);
  goal = redactText(goal);
  const sessionId = crypto.randomUUID(),
    decomposition = decomposeGoal(goal),
    guidingSession = createGuidingSession({
      tabId: tab.id,
      goal,
      targetTopic: decomposition.targetTopic,
      terminalIntent: decomposition.terminalIntent,
      maxSteps: MAX_STEPS
    }),
    capability = createCapability({ sessionId, allowedOrigin: origin, maxSteps: MAX_STEPS });
  agentState = {
    running: true,
    sessionId,
    capability,
    goal,
    tabId: tab.id,
    origin,
    history: [],
    stepCount: 0,
    guidingSession,
    pendingChoices: null,
    approvedLiterals: []
  };
  await persistGuidingSession();
  // The page receives only the session ID and step number: never the goal or its original values.
  const pageContext = () => ({ stepNumber: agentState.guidingSession.stepNumber });
  // A document that has just joined the session (same-origin navigation) gets back the goal values
  // already filled in this session, so they stay redacted in its snapshots. Nothing else is re-sent.
  const beginSession = async () => {
    const response = await toPage(tab.id, { type: "BEGIN_SESSION", sessionId, context: pageContext() });
    if (response?.ok === false)
      throw new Error(response.code === "SESSION_LOST" ? "Receiving end does not exist" : "BEGIN_SESSION refused");
    if (response?.fresh === true && agentState.sessionId === sessionId && agentState.approvedLiterals.length)
      await toPage(tab.id, { type: "PROTECT_LITERALS", sessionId, literals: agentState.approvedLiterals }).catch(
        () => {}
      );
    return response;
  };
  // Decision windows never outlive the capability (hard cap and idle limit).
  const decisionTtl = () => Math.min(DECISION_TTL_MS, remainingCapabilityMs(agentState.capability));
  const endForCapability = () => {
    const status = capabilityStatus(agentState.capability, { sessionId, origin: agentState.origin });
    const code =
      status === "revoked"
        ? "CAPABILITY_REVOKED"
        : status === "expired"
          ? "SESSION_EXPIRED"
          : status === "idle_expired"
            ? "SESSION_IDLE_EXPIRED"
            : "CAPABILITY_REJECTED";
    panelEvent(
      "error",
      code,
      code === "SESSION_EXPIRED"
        ? "The guide reached its 30-minute limit. No action was taken. Start again from the popup."
        : code === "SESSION_IDLE_EXPIRED"
          ? "The guide timed out after 15 minutes without a decision. No action was taken."
          : undefined
    );
    log("error", code);
  };
  try {
    await withPage(tab.id, beginSession);
  } catch (error) {
    agentState.running = false;
    cancelCapability(capability);
    await chrome.storage.session.remove(SESSION_KEY).catch(() => {});
    fail(classifyAccessError(error));
    return;
  }
  onStarted({ ok: true, sessionId });
  lastPanelEvent = null;
  const startSeq = eventSeq;
  broadcastPanel();
  // Phase 16: the page joined the session just above; the first step does not ask it again.
  let joined = true;
  // Phase 17: the guide reached its goal. Used for a finished "open" goal, a planner "done", and a terminal step.
  const completeGuide = async () => {
    agentState.guidingSession = completeSession(agentState.guidingSession);
    await persistGuidingSession();
    log("success", "GOAL_SEQUENCE_COMPLETE", undefined, undefined, "Goal step sequence completed");
    panelEvent("done", "GOAL_SEQUENCE_COMPLETE");
  };
  // Phase 17: scroll-and-look for a better match below the visible part of the page (see the loop).
  const scanDown = async (firstAction, plan) => {
    const scroll = to => toPage(tab.id, { type: "SCROLL_VIEW", sessionId, to }).catch(() => null);
    const read = () => toPage(tab.id, { type: "GET_SNAPSHOT", sessionId }).catch(() => null);
    const start = await scroll("here");
    if (!start?.ok) return null;
    let best = { action: firstAction, y: start.y };
    for (let screen = 0; screen < 6 && agentState.running && agentState.sessionId === sessionId; screen++) {
      const moved = await scroll("next");
      if (!moved?.ok || !moved.moved) break;
      const seen = await read();
      if (!seen?.snapshot) break;
      const candidate = plan(seen.snapshot);
      if (planStrength(candidate) > planStrength(best.action)) best = { action: candidate, y: moved.y };
      if (planStrength(best.action) >= STRONG_MATCH) break;
    }
    // Back to the best position (or the start) and read it again, so the proposal is grounded on what is on screen.
    await scroll(best.y);
    const final = await read();
    if (!final?.snapshot) return null;
    return { response: final, action: plan(final.snapshot) };
  };
  // A terminal step whose next page cannot be read (it moved to another site, or the page went away) finished the
  // task: the approved action ran and the page confirmed it. Nothing else may run.
  const endAfterTerminal = async () => {
    if (!agentState.guidingSession?.terminalPending) return false;
    await completeGuide();
    return true;
  };
  while (agentState.running && agentState.stepCount < MAX_STEPS) {
    try {
      const currentTab = await chrome.tabs.get(tab.id);
      if (!currentTab.url || new URL(currentTab.url).origin !== agentState.origin) {
        if (await endAfterTerminal()) break;
        log("error", "ORIGIN_CHANGED");
        break;
      }
      // Phase 10: with activeTab only, Chrome can revoke page access when the tab navigates. Say so, and stop.
      if (!joined) {
        try {
          await beginSession();
        } catch {
          try {
            await inject(tab.id);
            await beginSession();
          } catch {
            if (await endAfterTerminal()) break;
            log("error", "PAGE_ACCESS_LOST");
            panelEvent("error", "PAGE_ACCESS_LOST");
            break;
          }
        }
      }
      joined = false;
      let response;
      try {
        response = await toPage(tab.id, { type: "GET_SNAPSHOT", sessionId });
      } catch {
        await inject(tab.id);
        await beginSession();
        response = await toPage(tab.id, { type: "GET_SNAPSHOT", sessionId });
      }
      if (!response?.snapshot) {
        if (await endAfterTerminal()) break;
        const code = response?.code === "SCAN_FAILED" ? "SCAN_FAILED" : "PAGE_UNAVAILABLE";
        log("error", code);
        panelEvent("error", code);
        break;
      }
      let planningSnapshot = filterCompletedTargets(
          response.snapshot,
          agentState.guidingSession.completedSteps,
          currentTab.url
        ),
        phase = getGuidePhase(goal, planningSnapshot, agentState.guidingSession.completedSteps),
        sequenceContext = {
          completedSteps: agentState.guidingSession.completedSteps,
          pathname: new URL(currentTab.url).pathname,
          phase: phase.phase,
          targetTopic: agentState.guidingSession.targetTopic
        };
      log("redaction", "REDACTION_COMPLETE", response.hitCount || 0, response.hitsByType || {});
      agentState.pageCounts = sanitizeCounts(response.hitsByType);
      broadcastPanel();
      if (agentState.guidingSession.terminalPending) {
        const settled = settleTerminalStep(agentState.guidingSession, response.snapshot, currentTab.url);
        agentState.guidingSession = settled.session;
        if (settled.done) {
          await persistGuidingSession();
          log("success", "GOAL_SEQUENCE_COMPLETE", undefined, undefined, "Goal step sequence completed");
          panelEvent("done", "GOAL_SEQUENCE_COMPLETE");
          break;
        }
      }
      // Phase 17: an "open" goal ends only when all of its topic is covered, not at the first matching word.
      if (openGoalReached(goal, response.snapshot, agentState.guidingSession.completedSteps)) {
        await completeGuide();
        break;
      }
      // Phase 13 close-out: planning is always the built-in deterministic ranker; no model is consulted.
      const plan = snapshot =>
        deterministicPlan(
          phase.planningGoal,
          filterCompletedTargets(snapshot, agentState.guidingSession.completedSteps, currentTab.url),
          { ...sequenceContext, targetTopic: agentState.guidingSession.targetTopic }
        );
      let action = plan(response.snapshot);
      // Phase 17: only what is on screen is read, and the control the next step needs is often below the fold of the
      // page that step 1 opened. Without a strong match here, look one screen further down at a time (up to 6), keep
      // the best match, and go back to it, or to where the page was if none is better. Nothing but scrolling happens.
      if (planStrength(action) < STRONG_MATCH && agentState.running) {
        const found = await scanDown(action, plan);
        if (found) ({ response, action } = found);
        planningSnapshot = filterCompletedTargets(
          response.snapshot,
          agentState.guidingSession.completedSteps,
          currentTab.url
        );
      }
      if (!agentState.running) break;
      // Phase 9: "no safe action" ends the guide but is not reported as success.
      if (action.action === "unclear") {
        log("info", "NO_SAFE_ACTION", undefined, undefined, action.reason);
        panelEvent("error", "NO_SAFE_ACTION");
        agentState.guidingSession = { ...agentState.guidingSession, active: false, status: "ended" };
        await persistGuidingSession();
        break;
      }
      if (action.action === "done") {
        agentState.guidingSession = { ...agentState.guidingSession, active: false, status: "completed" };
        await persistGuidingSession();
        log("success", "GOAL_SEQUENCE_COMPLETE", undefined, undefined, "Goal step sequence completed");
        panelEvent("done", "GOAL_SEQUENCE_COMPLETE");
        break;
      }
      if (action.action === "disambiguate") {
        action = validateDisambiguation(action, planningSnapshot, goal);
        if (action.action !== "disambiguate") {
          log("info", "NO_SAFE_ACTION", undefined, undefined, action.reason);
          break;
        }
        const validatedCandidates = action.candidates.filter(candidate =>
          agentState.capability.allowedActions.includes(candidate.action)
        );
        if (validatedCandidates.length < 2) {
          log("error", "CAPABILITY_REJECTED");
          break;
        }
        const candidates = validatedCandidates.slice(0, 3);
        log("step", "CANDIDATES_READY", undefined, undefined, action.reason);
        try {
          await toPage(tab.id, {
            type: "UPDATE_GUIDE",
            sessionId,
            context: pageContext(),
            status: "Choose the matching control in the Redactron side panel."
          });
        } catch {}
        const choiceTtl = decisionTtl();
        if (!choiceTtl) {
          endForCapability();
          break;
        }
        const choice = await awaitDecision(
          createPendingChoice({ sessionId, choiceId: crypto.randomUUID(), candidates, ttlMs: choiceTtl })
        );
        if (!agentState.running || agentState.sessionId !== sessionId) break;
        if (!choice?.candidate) {
          const code = choice?.code === "CHOICE_EXPIRED" ? "CHOICE_EXPIRED" : "CHOICE_CANCELLED";
          if (code === "CHOICE_EXPIRED") panelEvent("error", code, "The choice request expired. No action was taken.");
          log("info", code);
          break;
        }
        if (!recordUserActivity(agentState.capability, { sessionId, origin: agentState.origin })) {
          endForCapability();
          break;
        }
        if (
          !authorizeCapability(agentState.capability, {
            sessionId: agentState.sessionId,
            origin: agentState.origin,
            action: choice.candidate.action
          })
        ) {
          log("error", "CAPABILITY_REJECTED");
          break;
        }
        action = choice.candidate;
      } else if (
        !authorizeCapability(agentState.capability, {
          sessionId: agentState.sessionId,
          origin: agentState.origin,
          action: action.action
        })
      ) {
        log("error", "CAPABILITY_REJECTED");
        break;
      }
      log("step", "PLAN_MATCH", undefined, undefined, action.reason);
      // 1) Page grounds + inspects and parks the action under an extension-issued ID. Nothing executes yet.
      const proposalId = crypto.randomUUID();
      // The planned action, normalized. This (not the page's echo) is what policy and execution are checked against.
      const pageAction = {
        action: action.action,
        rid: action.rid,
        ...(action.action === "fill" ? { value: String(action.value ?? "") } : {}),
        reason: typeof action.reason === "string" ? action.reason : "",
        targetName: action.targetName,
        targetRole: action.targetRole
      };
      const planned = {
        action: pageAction.action,
        rid: pageAction.rid,
        ...(pageAction.action === "fill" ? { value: pageAction.value } : {})
      };
      // The parked proposal expires in the page no later than the approval window does.
      const parkTtl = decisionTtl();
      if (!parkTtl) {
        endForCapability();
        break;
      }
      const proposed = await toPage(tab.id, {
        type: "PROPOSE_ACTION",
        sessionId,
        proposalId,
        expiresAt: Date.now() + parkTtl,
        action: pageAction,
        context: pageContext()
      });
      const cancelInPage = () => toPage(tab.id, { type: "CANCEL_PROPOSAL", sessionId, proposalId }).catch(() => {});
      if (!proposed?.ok || proposed.proposal?.proposalId !== proposalId || !isBinding(proposed.proposal?.binding)) {
        await cancelInPage();
        log("error", "TARGET_REJECTED", undefined, undefined, pageReason(proposed?.reason));
        await record(currentTab, "proposal_rejected", planned.action, {}, { decision: "refused" });
        break;
      }
      const binding = proposed.proposal.binding;
      const summary = sanitizeSummary(proposed.proposal, redactText);
      // 2) Deterministic policy in the service worker. Page verdicts can only make it stricter.
      const policy = evaluateActionPolicy({
        planned,
        proposed: {
          action: proposed.proposal.action,
          value: proposed.proposal.value,
          groundedRid: proposed.proposal.groundedRid
        },
        summary,
        allowedActions: agentState.capability.allowedActions,
        sessionOrigin: agentState.origin,
        pageRequiresAcknowledgement: proposed.proposal.requiresAcknowledgement
      });
      const explained = explainPolicy(policy);
      if (policy.decision === "block") {
        /* Phase 15: name the specific rule (e.g. form submission) before the generic page-side one. */ const blocks =
            explained.rules.filter(rule => rule.effect === "block"),
          first = blocks.find(rule => rule.id !== "PAGE_POLICY_BLOCK") || blocks[0];
        panelEvent(
          "blocked",
          "ACTION_BLOCKED",
          `${first?.text || userMessage("ACTION_BLOCKED")} Nothing was done on the page. (${summary.action} · ${summary.label})`
        );
        log(
          "error",
          "ACTION_BLOCKED",
          undefined,
          undefined,
          policy.rules.filter(id => explained.rules.find(rule => rule.id === id)?.effect === "block").join(",")
        );
        await cancelInPage();
        await record(
          currentTab,
          "policy_block",
          planned.action,
          {},
          { decision: "blocked", policyRules: policy.rules }
        );
        break;
      }
      // 3) Only the side panel can approve. The decision is bound to sessionId + proposalId, single-use, and
      //    the parked proposal can execute only with its binding, which never leaves the extension.
      // Re-clip after the (possibly slow) proposal: a decision window never outlives the capability.
      const approvalTtl = decisionTtl();
      if (!approvalTtl) {
        await cancelInPage();
        endForCapability();
        break;
      }
      const decision = await awaitDecision(
        createPendingConfirmation({
          sessionId,
          proposalId,
          summary,
          requiresAcknowledgement: policy.requiresAcknowledgement,
          policy: explained,
          ttlMs: approvalTtl
        })
      );
      if (!agentState.running || agentState.sessionId !== sessionId) {
        await cancelInPage();
        break;
      }
      if (!decision?.approved) {
        await cancelInPage();
        const code = decision?.code === "CONFIRMATION_EXPIRED" ? "CONFIRMATION_EXPIRED" : "DECLINED_BY_USER";
        if (code === "CONFIRMATION_EXPIRED") panelEvent("error", code);
        else panelEvent("declined", code);
        log("info", code);
        await record(
          currentTab,
          code === "CONFIRMATION_EXPIRED" ? "approval_expired" : "declined",
          planned.action,
          {},
          { decision: code === "CONFIRMATION_EXPIRED" ? "expired" : "declined", policyRules: policy.rules }
        );
        break;
      }
      // 4) Re-check origin, page path and capability immediately before execution.
      const execTab = await chrome.tabs.get(tab.id);
      let execOrigin = "",
        execPath = "",
        planPath = "";
      try {
        const url = new URL(execTab.url);
        execOrigin = url.origin;
        execPath = url.pathname;
      } catch {}
      try {
        planPath = new URL(currentTab.url).pathname;
      } catch {}
      if (execOrigin !== agentState.origin) {
        await cancelInPage();
        log("error", "ORIGIN_CHANGED");
        panelEvent("error", "ORIGIN_CHANGED");
        await record(
          currentTab,
          "execution_refused",
          planned.action,
          {},
          { decision: "refused", policyRules: ["CROSS_ORIGIN"] }
        );
        break;
      }
      if (execPath !== planPath) {
        await cancelInPage();
        log("error", "PAGE_CHANGED");
        panelEvent("error", "PAGE_CHANGED");
        await record(currentTab, "execution_refused", planned.action, {}, { decision: "refused" });
        break;
      }
      // An approval never revives the capability: it must still be active *now*, and only then is the decision recorded as activity.
      if (!recordUserActivity(agentState.capability, { sessionId, origin: agentState.origin })) {
        await cancelInPage();
        endForCapability();
        break;
      }
      // 4) Goal originals are hydrated here (service worker) and sent only to this tab, only for an approved fill.
      const fillValue = action.action === "fill" ? hydrateGoalValue(String(action.value ?? ""), goalTokens) : undefined;
      const protectLiterals = action.action === "fill" ? goalLiteralsFor(String(action.value ?? ""), goalTokens) : [];
      // Phase 5: a placeholder that is not one of this session's goal tokens is never resolved (page values are
      // not retained anywhere) and is never written literally into the page either.
      if (fillValue !== undefined && /\[[A-Z][A-Z0-9_]*_\d+\]/.test(fillValue)) {
        await cancelInPage();
        log("error", "PLACEHOLDER_UNRESOLVED");
        panelEvent("error", "PLACEHOLDER_UNRESOLVED");
        await record(
          currentTab,
          "execution_refused",
          planned.action,
          {},
          { decision: "refused", policyRules: policy.rules }
        );
        break;
      }
      // Phase 9: say it is running, never that it is done, until the page has confirmed it.
      panelEvent("executing", "EXECUTING");
      const result = await toPage(tab.id, {
        type: "EXECUTE_PROPOSAL",
        sessionId,
        proposalId,
        binding,
        ...(fillValue !== undefined ? { fillValue } : {}),
        ...(protectLiterals.length ? { protectLiterals } : {})
      });
      // Phase 15: the action ran but made the page try to submit a form, which the page-side guard cancelled.
      if (result?.executed === true && result.reason === "submission_prevented") {
        log("error", "SUBMISSION_PREVENTED");
        panelEvent("error", "SUBMISSION_PREVENTED");
        await record(
          currentTab,
          "submission_prevented",
          planned.action,
          {},
          { decision: "refused", policyRules: policy.rules }
        );
        break;
      }
      if (!result?.ok || result.executed !== true) {
        log("error", "TARGET_REJECTED", undefined, undefined, pageReason(result?.reason));
        panelEvent("error", "TARGET_REJECTED", userMessage("TARGET_REJECTED", pageReason(result?.reason)));
        await record(
          currentTab,
          "execution_refused",
          planned.action,
          {},
          { decision: "refused", policyRules: policy.rules }
        );
        break;
      }
      // 5) The page must report exactly the approved action on the approved target. A mismatch ends the session.
      const verified = verifyExecutionReport(
        {
          action: planned.action,
          rid: proposed.proposal.groundedRid,
          ...(planned.action === "fill" ? { value: planned.value } : {})
        },
        result
      );
      if (!verified.ok) {
        log("error", verified.code);
        panelEvent(
          "error",
          verified.code,
          "The page reported a different action from the one you approved. The guide was stopped."
        );
        await record(
          currentTab,
          "execution_mismatch",
          planned.action,
          {},
          { decision: "refused", policyRules: policy.rules }
        );
        break;
      }
      // Only values that were really filled become session literals; they protect, they never authorize.
      for (const literal of protectLiterals)
        if (
          agentState.approvedLiterals.length < 20 &&
          !agentState.approvedLiterals.some(item => item.value.toLowerCase() === literal.value.toLowerCase())
        )
          agentState.approvedLiterals.push(literal);
      const executedAction = result.action || action,
        executedLabel =
          result.label ||
          planningSnapshot.elements.find(element => element.rid === executedAction.rid)?.accessibleName ||
          "control";
      agentState.history.push({ action: executedAction.action, rid: executedAction.rid, label: executedLabel });
      agentState.guidingSession = recordCompletedStep(
        agentState.guidingSession,
        executedLabel,
        currentTab.url,
        executedAction.rid
      );
      agentState.stepCount++;
      await persistGuidingSession();
      await record(currentTab, "action", executedAction.action, response.hitsByType, {
        decision: "approved",
        policyRules: policy.rules
      });
      log(
        "step",
        "GUIDING_STEP_COMPLETE",
        agentState.guidingSession.stepNumber - 1,
        undefined,
        `Completed step ${agentState.guidingSession.stepNumber - 1}: ${redactText(executedLabel).slice(0, 80)}`
      );
      panelEvent(
        "done",
        "STEP_DONE",
        `${{ click: "Clicked", fill: "Typed into", focus: "Focused" }[executedAction.action] || "Used"} “${redactText(executedLabel).slice(0, 80)}”. The page confirmed it.`
      );
      // Phase 17: a stop that arrived while this step was being recorded (Stop pressed, the tab left the site) is not a
      // success. Before, any inactive guide here was reported as "Guide finished".
      if (!agentState.running || agentState.sessionId !== sessionId) {
        // The step's "done" line went out after the stop; repeat the stop so the panel ends on it.
        if (agentState.sessionId === sessionId && agentState.stoppedWith)
          panelEvent(agentState.stoppedWith.kind, agentState.stoppedWith.code);
        break;
      }
      if (agentState.guidingSession.status === "completed") {
        log("success", "GOAL_SEQUENCE_COMPLETE", undefined, undefined, "Goal step sequence completed");
        panelEvent("done", "GOAL_SEQUENCE_COMPLETE");
        break;
      }
      broadcastPanel();
      try {
        await toPage(tab.id, {
          type: "UPDATE_GUIDE",
          sessionId,
          context: pageContext(),
          status: "Step confirmed · finding the next safe action…"
        });
      } catch {}
      try {
        await toPage(tab.id, { type: "WAIT_FOR_SETTLE" });
      } catch {
        await new Promise(resolve => setTimeout(resolve, 1200));
      }
    } catch {
      log("error", "GUIDE_FAILED");
      panelEvent("error", "GUIDE_FAILED");
      break;
    }
  }
  // Phase 9: leaving the loop while the guide is still active means it failed, was declined or hit the step limit.
  // That is never reported as success (each failure path already logged what happened).
  if (agentState.sessionId === sessionId) {
    const completed = agentState.guidingSession?.status === "completed";
    if (agentState.running && agentState.guidingSession?.active) {
      const limit = agentState.stepCount >= MAX_STEPS;
      agentState.guidingSession = { ...agentState.guidingSession, active: false, status: "ended" };
      await persistGuidingSession();
      if (limit) {
        log("info", "STEP_LIMIT_REACHED");
        panelEvent("error", "STEP_LIMIT_REACHED");
      }
    }
    agentState.running = false;
    agentState.pendingChoices = null;
    agentState.approvedLiterals = [];
    agentState.pageCounts = null;
    cancelCapability(agentState.capability);
    settlePending({ approved: false, candidate: null, code: "SESSION_ENDED" });
    try {
      await toPage(agentState.tabId, {
        type: "END_SESSION",
        sessionId: agentState.sessionId,
        reason: completed ? "COMPLETED" : "ENDED"
      });
    } catch {}
    closeSessionPorts(sessionId);
    // Phase 16: a guide that ended without telling the side panel why (a log-only exit) still says so there, so the
    // panel never shows a bare "no guide running" after a start.
    const lastError = agentState.lastError;
    /* Report a logged reason only if the panel is not already showing a final outcome emitted for the same failure (for example the specific "Blocked: …" line, which is logged right after it is shown). */ const explained =
      lastPanelEvent &&
      lastPanelEvent.seq > startSeq &&
      lastPanelEvent.seq === lastError?.panelSeq &&
      PANEL_OUTCOMES.has(lastPanelEvent.kind);
    if (
      !completed &&
      agentState.guidingSession?.status !== "stopped" &&
      lastError &&
      !explained &&
      lastError.seq > Math.max(startSeq, lastPanelEvent?.seq || 0)
    )
      panelEvent("error", lastError.code, lastError.text);
    broadcastPanel();
  }
  goalTokens.length = 0;
}
// Phase 5 minimization: the persisted record holds only what a restarted worker needs to end an orphaned
// session (sessionId, tabId, active) plus step/status for display. No goal, labels, URLs or paths.
async function persistGuidingSession() {
  const g = agentState.guidingSession;
  if (g)
    await chrome.storage.session.set({
      [SESSION_KEY]: {
        active: g.active === true,
        status: String(g.status || "").slice(0, 20),
        stepNumber: Number.isSafeInteger(g.stepNumber) ? g.stepNumber : 0,
        tabId: Number.isInteger(g.tabId) ? g.tabId : null,
        sessionId: agentState.sessionId
      }
    });
}
function stopAgent(code = "STOPPED_BY_USER", kind = "stopped") {
  const stopped = agentState;
  agentState.running = false;
  agentState.pendingChoices = null;
  agentState.approvedLiterals = [];
  agentState.pageCounts = null;
  settlePending({ approved: false, candidate: null, code: "STOPPED_BY_USER" });
  agentState.guidingSession = stopped.guidingSession
    ? { ...stopped.guidingSession, active: false, status: "stopped" }
    : null;
  cancelCapability(stopped.capability);
  chrome.storage.session.remove(SESSION_KEY).catch(() => {});
  const stoppedSession = stopped.sessionId;
  if (stopped.tabId)
    toPage(stopped.tabId, { type: "END_SESSION", sessionId: stoppedSession, reason: "STOPPED" })
      .catch(() => {})
      .finally(() => closeSessionPorts(stoppedSession));
  else closeSessionPorts(stoppedSession);
  log("info", code);
  if (stopped.sessionId) panelEvent(kind, code);
  stopped.stoppedWith = { kind, code };
}
async function scanExposure(tabId) {
  const tab = await activeTab(tabId);
  if (!tab?.id) return { ok: false, code: "TAB_CLOSED" };
  if (tab.url && unsupportedPage(tab.url)) return { ok: false, code: "UNSUPPORTED_PAGE" };
  return withPage(tab.id, () => toPage(tab.id, { type: "SCAN_EXPOSURE" }));
}
async function scrubExposure(ids, tabId) {
  const tab = await activeTab(tabId);
  if (!tab?.id) return { ok: false, code: "TAB_CLOSED" };
  await inject(tab.id);
  return toPage(tab.id, { type: "SCRUB_EXPOSURE", ids });
}
async function record(tab, eventType, actionType, entityCounts, provenance = {}) {
  try {
    await appendReceipt(chrome.storage.local, {
      origin: new URL(tab.url).origin,
      eventType,
      actionType,
      entityCounts,
      ...provenance
    });
  } catch {
    log("warn", "AUDIT_WRITE_FAILED");
  }
}
function log(type, code, count, detail, reason) {
  const entry = { type, code, ts: Date.now() };
  if (Number.isFinite(count)) entry.count = count;
  if (detail && typeof detail === "object")
    entry.detail = Object.fromEntries(
      Object.entries(detail).filter(([k, v]) => /^[A-Z_]+$/.test(k) && Number.isFinite(v))
    );
  if (typeof reason === "string") entry.reason = redactText(reason).slice(0, 180);
  entry.message =
    code === "GUIDING_STEP_COMPLETE" && entry.reason
      ? `Done: ${entry.reason.replace(/^Completed step \d+: /, "")}. The page confirmed it.`
      : userMessage(code, reason);
  if (agentState.sessionId) entry.sessionId = agentState.sessionId;
  if (agentState.running && (type === "error" || ENDING_INFO.has(code)))
    agentState.lastError = { code, text: entry.message, seq: ++eventSeq, panelSeq: lastPanelEvent?.seq || 0 };
  chrome.runtime.sendMessage({ type: "LOG", entry }).catch(() => {});
}
// Info-level codes that end a guide (the others in log() are progress).
const ENDING_INFO = new Set(["NO_SAFE_ACTION", "CHOICE_CANCELLED", "CHOICE_EXPIRED"]);
