import {
  validateDisambiguation,
  collectSensitiveTokens,
  planStep,
  isStrongFor,
  isSearchGoal,
  redactText,
  decomposeGoal,
  getGuidePhase,
  openGoalReached,
  planStrength,
  STRONG_MATCH,
  hydrateGoalValue,
  goalLiteralsFor,
  newValueKey,
  goalValueDigests,
  takeValueMatches
} from "./agentLoop.js";
import { NER_MODEL_BUNDLED } from "./nerRelease.js";
import { userMessage, describePlaceholder, describeCounts, PAGE_REASONS } from "./userMessages.js";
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
import {
  createGuidingSession,
  recordCompletedStep,
  settleTerminalStep,
  completeSession,
  standingLayers,
  withoutStanding
} from "./guidingSession.js";
import {
  planTask,
  currentStep,
  transition,
  completeStep,
  recordAction,
  settleEffect,
  retryStep,
  excludeTarget,
  withoutExcluded,
  excludeElement,
  failStep,
  handOff,
  interrupt,
  isStale,
  isFinal,
  taskView,
  persistable,
  restore,
  openStepReached,
  pageFingerprint,
  stepReached,
  pickField,
  hasForm,
  skipTo,
  markStep
} from "./taskEngine.js";
import { isMenuControl } from "./semanticConcepts.js";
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
import {
  countTypes,
  sanitizeCounts,
  displayPending,
  inReach,
  filterCompletedTargets,
  pageReason
} from "./background/format.js";

const MAX_STEPS = 12;
const SESSION_KEY = "redactronGuidingSession";
// Phase 18: the current multi-step task (src/taskEngine.js). Redacted goal and step text only; see persistTask().
const TASK_KEY = "redactronTask";
let currentTask = null;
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
  // Phase 18: a task that was under way is kept, paused, so the panel can show where it got to. It never continues by
  // itself, and a step whose action may have been running is marked as uncertain (see interrupt()).
  try {
    const kept = restore((await chrome.storage.session.get(TASK_KEY))?.[TASK_KEY]);
    if (kept && !isFinal(kept) && !isStale(kept)) {
      currentTask = interrupt(kept);
      await persistTask();
    } else await chrome.storage.session.remove(TASK_KEY);
  } catch {}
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
    task: taskPanelView(),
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
function forThisTask(message) {
  return !!currentTask && typeof message.taskId === "string" && message.taskId === currentTask.id;
}
function handlePanelMessage(message) {
  if (!message || typeof message.type !== "string") return;
  if (message.type === "PING" || message.type === "GET_STATE") {
    broadcastPanel();
    return;
  }
  if (message.type === "STOP") {
    // A paused task, or one waiting for the user, has no session to stop: Stop cancels the task itself.
    if (!agentState.running && currentTask && !isFinal(currentTask)) {
      if (!forThisTask(message)) return;
      setTask(transition(currentTask, "CANCELLED", "stopped_by_user"));
      panelEvent("stopped", "TASK_CANCELLED");
      return;
    }
    stopAgent();
    return;
  }
  // Phase 18: pause, resume and finish a multi-step task. Only the side panel port reaches this function.
  // Phase 20: task commands name the task they were pressed for. A command for an older task (a delayed message, a
  // second panel still showing the previous task) is ignored. Stop of a running guide always works.
  if (["PAUSE", "RESUME", "FINISH_TASK", "CLEAR_TASK"].includes(message.type) && !forThisTask(message)) return;
  if (message.type === "PAUSE") {
    if (agentState.running && currentTask && !isFinal(currentTask)) stopAgent("TASK_PAUSED", "stopped", true);
    return;
  }
  if (message.type === "RESUME") {
    resumeTask();
    return;
  }
  if (message.type === "FINISH_TASK") {
    if (currentTask?.state === "WAITING_FOR_USER" && !agentState.running) {
      const done = {
        ...currentTask,
        steps: currentTask.steps.map((step, index) =>
          index === currentTask.current ? { ...step, status: "done", outcome: "You finished this step." } : step
        )
      };
      setTask(transition(done, "COMPLETED", "user_finished"));
      panelEvent("done", "TASK_COMPLETE");
    }
    return;
  }
  if (message.type === "CLEAR_TASK") {
    if (currentTask && isFinal(currentTask) && !agentState.running) {
      currentTask = null;
      persistTask();
      broadcastPanel();
    }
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
          ...(agentState.running === true && panelView(pendingDecision?.state) ? { awaitingDecision: true } : {}),
          // Phase 25: a paused task is not "idle". The popup says so (step numbers only, no task text) and points to
          // the side panel, which is still the only place to resume or stop it.
          ...(agentState.running !== true && currentTask?.state === "PAUSED"
            ? { pausedTask: { step: currentTask.current + 1, total: currentTask.steps.length } }
            : {})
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
// Phase 18: resume a paused task from its current step, in a new session with a new capability. Its earlier approvals
// are gone; every action still needs its own approval. The page that the task was on must still be on the same site.
function resumeTask() {
  // A start already under way (a second Resume press, or a popup start) is not doubled: two startAgent calls racing
  // through their awaits both created a session for the same tab, and the first one's loop kept running alongside.
  if (agentState.running || startInFlight) return;
  if (!currentTask || currentTask.state !== "PAUSED") {
    panelEvent("error", "TASK_NOT_PAUSED");
    return;
  }
  if (isStale(currentTask)) {
    currentTask = null;
    persistTask();
    panelEvent("error", "TASK_STALE");
    return;
  }
  const task = currentTask;
  startInFlight = true;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    startInFlight = false;
  };
  startAgent(
    task.goal,
    task.tabId,
    result => {
      release();
      if (result?.ok) panelEvent("executing", "TASK_RESUMED");
      else panelEvent("error", result?.code || "START_FAILED");
    },
    task
  ).then(release, release);
}
const capitalize = text =>
  String(text || "")
    .charAt(0)
    .toLocaleUpperCase() + String(text || "").slice(1);
// Phase 20: proposal refusals that mean "the control was re-created, moved or is ambiguous", never "unsafe".
const HANDED_OVER_INTENTS = new Set(["commit", "delete", "edit", "create", "handoff"]);
// Phase 27: blocks that are Redactron's own limits, not a sign the page or plan is wrong. A step blocked only by these
// (and the page-side verdict that comes with them) is marked on the page for the user to do themselves.
const MARKABLE_BLOCKS = new Set(["FORM_SUBMISSION", "SENSITIVE_FIELD", "UNVERIFIED_EFFECT", "PAGE_POLICY_BLOCK"]);
const STALE_REASONS = new Set([
  "stale_element",
  "stale_or_modified_target",
  "target_gone",
  "target_ambiguous",
  "element_not_visible"
]);
const REGROUNDABLE = new Set([
  "stale_element",
  "target_gone",
  "target_ambiguous",
  "element_not_visible",
  "behind_dialog"
]);
const DIALOG_IN_FRONT = "A dialog is open in front of the page. Finish or close it, then press Resume.";
/** The planned control's identity as the planner saw it (redacted snapshot fields only). */
function plannedIdentity(snapshot, rid) {
  const el = (snapshot?.elements || []).find(item => item.rid === rid);
  if (!el) return {};
  const place = /\(in ([^()]*)\)$/.exec(String(el.semanticDescriptor || ""));
  return {
    targetTag: String(el.tag || "").slice(0, 40),
    targetType: String(el.type || "").slice(0, 40),
    targetDestination: String(el.destination || "").slice(0, 400),
    targetContext: place ? place[1] : "",
    // Phase 25: the row or card the control belongs to. A re-created "Delete" in another row is another control.
    targetItem: String(el.item || "").slice(0, 80),
    targetLayer: !!el.inActiveLayer
  };
}
async function startAgent(goal, tabId, onStarted = () => {}, resume = null) {
  await migration;
  await recovery;
  if (typeof goal !== "string" || !goal.trim() || goal.length > 2000) {
    log("error", "INVALID_GOAL");
    onStarted({ ok: false, code: "INVALID_GOAL" });
    return;
  }
  // Phase 21: a goal that names nothing to act on ("click the button", "do it"), or that sets a condition Redactron
  // cannot follow, is answered with a question before anything else happens: no page is read, a running guide keeps
  // running, and nothing can be proposed.
  if (!resume) {
    const understood = planTask(redactText(goal));
    if (understood.mode === "clarify") {
      const code = understood.unclear === "condition" ? "GOAL_CONDITION" : "GOAL_UNCLEAR";
      log("warn", code);
      onStarted({ ok: false, code, message: userMessage(code) });
      return;
    }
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
  if (resume && resume.tabId !== tab.id) {
    fail("TASK_TAB_CHANGED");
    return;
  }
  if (resume && resume.origin !== origin) {
    fail("ORIGIN_CHANGED");
    return;
  }
  try {
    await inject(tab.id);
  } catch (error) {
    fail(classifyAccessError(error));
    return;
  }
  const goalTokens = collectSensitiveTokens(goal);
  // Phase 28 (step 3): a per-guide key for value fingerprints (src/valueMatch.js), only when the goal names a value.
  // Memory only: never persisted, never in a panel event or log; cleared with goalTokens when the guide ends.
  let valueKey = newValueKey(goalTokens);
  const goalDigests = goalValueDigests(valueKey, goalTokens);
  goal = redactText(goal);
  // Phase 18: the goal becomes ordered steps. A resumed task keeps its steps and starts its current one afresh.
  const task = resume
    ? {
        ...resume,
        steps: resume.steps.map((step, index) => (index === resume.current ? { ...step, attempts: 0 } : step))
      }
    : planTask(goal, { tabId: tab.id, origin });
  const sessionId = crypto.randomUUID(),
    decomposition = decomposeGoal(currentStep(task).objective),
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
  currentTask = transition(task, "RUNNING", resume ? "resumed" : "started") || task;
  await persistTask();
  // The page receives only the session ID and step number: never the goal or its original values.
  const pageContext = () => ({ stepNumber: agentState.guidingSession.stepNumber });
  // A document that has just joined the session (same-origin navigation) gets back the goal values
  // already filled in this session, so they stay redacted in its snapshots. Nothing else is re-sent.
  const beginSession = async () => {
    const response = await toPage(tab.id, {
      type: "BEGIN_SESSION",
      sessionId,
      context: pageContext(),
      ...(valueKey ? { valueKey } : {})
    });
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
    setTask(
      resume
        ? failStep(
            currentTask,
            "PAUSED",
            "Redactron could not reach the page. Click the Redactron icon on the page, then Resume."
          )
        : transition(currentTask, "FAILED", "no_page")
    );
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
    if (currentTask && !isFinal(currentTask)) {
      const step = currentStep(currentTask);
      let done = currentTask;
      // Finish any step still open (a one-step task, or the last step) and complete the task.
      while (done && !isFinal(done) && currentStep(done) && currentStep(done).index <= step.index) {
        const next = completeStep(done, "The page shows the result.");
        if (next === done) break;
        done = next;
      }
      setTask(done);
    }
    log("success", "GOAL_SEQUENCE_COMPLETE", undefined, undefined, "Goal step sequence completed");
    panelEvent("done", "GOAL_SEQUENCE_COMPLETE");
  };
  // Phase 18: the planner works on the current step's objective. These keep the guide's topic and intent in step.
  const syncStep = () => {
    const next = decomposeGoal(currentStep(currentTask).objective);
    agentState.guidingSession = {
      ...agentState.guidingSession,
      active: true,
      status: "guiding",
      terminalPending: null,
      targetTopic: next.targetTopic,
      terminalIntent: next.terminalIntent
    };
  };
  // The current step's outcome shows on the page: mark it done and move on. Returns true when the task is complete.
  const stepDone = async outcome => {
    const finished = currentStep(currentTask);
    setTask(completeStep(currentTask, outcome));
    if (currentTask.state === "COMPLETED") {
      await completeGuide();
      return true;
    }
    syncStep();
    lookAgain = 0;
    regrounds = 0;
    await persistGuidingSession();
    const next = currentStep(currentTask);
    log("step", "TASK_STEP_DONE", finished.index + 1);
    panelEvent(
      "done",
      "TASK_STEP_DONE",
      `Step ${finished.index + 1} of ${currentTask.steps.length} done: ${finished.text}. Next: ${next.text}.`
    );
    return false;
  };
  let idleTurns = 0,
    lookAgain = 0,
    // 1.1.0: a goal that is only a search has its words in the field; running the search is all that is left.
    searchTyped = false,
    // Layers that were open before the last click on the page behind them.
    standing = null,
    // Phase 20: proposals refused because the target was re-rendered or is ambiguous, for this step (bounded).
    regrounds = 0;
  // Phase 17: scroll-and-look for a better match below the visible part of the page (see the loop).
  const scanDown = async (firstAction, plan) => {
    const scroll = to => toPage(tab.id, { type: "SCROLL_VIEW", sessionId, to }).catch(() => null);
    const read = () =>
      toPage(tab.id, { type: "GET_SNAPSHOT", sessionId })
        .then(result => takeValueMatches(result, goalDigests))
        .catch(() => null);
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
      takeValueMatches(response, goalDigests);
      if (!response?.snapshot) {
        if (await endAfterTerminal()) break;
        const code = response?.code === "SCAN_FAILED" ? "SCAN_FAILED" : "PAGE_UNAVAILABLE";
        log("error", code);
        panelEvent("error", code);
        break;
      }
      // Phase 18: read the page after the last action. A click that changed nothing did not do the step: that control
      // is set aside for this step and another is looked for, once; then the task pauses for the user.
      const stepPath = new URL(currentTab.url).pathname;
      // Phase 23: the page has been read again after a recovery; planning continues from what it shows now.
      if (currentTask?.state === "RECOVERING") setTask(transition(currentTask, "RUNNING", "recovered"));
      if (currentTask?.state === "VERIFYING") {
        const settled = settleEffect(currentTask, response.snapshot);
        currentTask = settled.task;
        if (settled.noEffect) {
          // The click did nothing, so nothing is waiting to be settled: a dead "Delete" used to end as finished.
          agentState.guidingSession = { ...agentState.guidingSession, terminalPending: null };
          const retry = retryStep(currentTask, "The last action did not change the page.");
          if (!retry) {
            setTask(failStep(currentTask, "PAUSED", userMessage("STEP_NO_EFFECT")));
            log("info", "STEP_NO_EFFECT");
            panelEvent("error", "STEP_NO_EFFECT");
            break;
          }
          currentTask = retry;
          log("info", "STEP_RETRY");
          panelEvent("error", "STEP_RETRY");
        }
        setTask(transition(currentTask, "RUNNING", "verified"));
      }
      if (++idleTurns > 24) {
        log("error", "GUIDE_FAILED");
        panelEvent("error", "GUIDE_FAILED");
        break;
      }
      const step = currentStep(currentTask),
        multi = currentTask.steps.length > 1,
        stepGoal = step.objective;
      // Phase 18: the last step of many goals ("…and send it", "help me complete it") is the user's. Redactron gets the
      // page ready and stops; it never submits or sends anything itself.
      if (step.intent === "handoff") {
        setTask(handOff(currentTask));
        agentState.guidingSession = completeSession(agentState.guidingSession);
        await persistGuidingSession();
        log("success", "TASK_HANDED_OVER");
        panelEvent("done", "TASK_HANDED_OVER");
        break;
      }
      let planningSnapshot = filterCompletedTargets(
          withoutExcluded(response.snapshot, step, stepPath),
          agentState.guidingSession.completedSteps,
          currentTab.url
        ),
        phase = getGuidePhase(stepGoal, planningSnapshot, agentState.guidingSession.completedSteps),
        sequenceContext = {
          completedSteps: agentState.guidingSession.completedSteps,
          pathname: new URL(currentTab.url).pathname,
          phase: phase.phase,
          targetTopic: agentState.guidingSession.targetTopic
        };
      log("redaction", "REDACTION_COMPLETE", response.hitCount || 0, response.hitsByType || {});
      agentState.pageCounts = sanitizeCounts(response.hitsByType);
      broadcastPanel();
      // Phase 19: what the page is, for the side panel (redacted title and its kind; not stored).
      currentTask = {
        ...currentTask,
        page: {
          title: redactText(String(response.snapshot.title || "")).slice(0, 120),
          kind: response.snapshot.elements?.some(el => el.inActiveLayer)
            ? "dialog open"
            : hasForm(response.snapshot)
              ? "form"
              : "page"
        }
      };
      // Phase 19: steps that open or commit a form are checked by stepReached below, not by the one-step settle.
      if (multi && ["start", "commit"].includes(step.intent) && agentState.guidingSession.terminalPending)
        agentState.guidingSession = { ...agentState.guidingSession, terminalPending: null };
      const outcome = withoutStanding(response.snapshot, standing);
      if (agentState.guidingSession.terminalPending) {
        const settled = settleTerminalStep(agentState.guidingSession, outcome, currentTab.url);
        agentState.guidingSession = settled.session;
        if (settled.done) {
          if (await stepDone("The page moved on after the action.")) break;
          joined = true;
          continue;
        }
      }
      // Phase 17: an "open" goal ends only when all of its topic is covered, not at the first matching word.
      // Phase 18: per step. Only this step's actions that changed the page count as evidence, never earlier steps'.
      const evidence = agentState.guidingSession.completedSteps;
      // A task of several steps uses the stricter per-step check (title, main heading, address, open dialog).
      // Phase 21: one-step tasks are checked by the same per-step evidence as longer ones (it knows that "Preferences"
      // is the settings page); the Phase 17 check still applies to them as well.
      if (stepReached(step, outcome) || (!multi && openGoalReached(stepGoal, outcome, evidence))) {
        if (!multi) {
          await completeGuide();
          break;
        }
        if (await stepDone("The page shows it.")) break;
        joined = true;
        continue;
      }
      // Phase 13 close-out: planning is always the built-in deterministic ranker; no model is consulted.
      // Phase 19: one planner call; the look-ahead below asks it about the next step with that step's own phase.
      // Phase 21: planning itself is one pure function (planStep, src/agentLoop.js); the worker only filters the page
      // (controls this step set aside, targets already used) and supplies the step.
      const planWith = (snapshot, goalPhase = phase, forStep = step) =>
        planStep(
          filterCompletedTargets(
            withoutExcluded(snapshot, forStep, stepPath),
            agentState.guidingSession.completedSteps,
            currentTab.url
          ),
          {
            phase: goalPhase,
            objective: forStep.objective,
            optional: !!forStep.optional,
            sequence: {
              ...sequenceContext,
              targetTopic: agentState.guidingSession.targetTopic,
              ...(searchTyped ? { searchAsClick: true, searchTyped: true } : {})
            }
          }
        );
      const strongFor = (candidate, forStep) => isStrongFor(candidate, forStep.objective);
      const plan = snapshot => planWith(snapshot);
      // Phase 19: the page may already be past this step: a later "open" step's page is showing. Jump there.
      if (multi) {
        const ahead = currentTask.steps.findIndex(
          (later, index) =>
            index > currentTask.current &&
            index <= currentTask.current + 2 &&
            later.intent === "open" &&
            openStepReached(later, response.snapshot)
        );
        if (ahead > 0) {
          setTask(skipTo(currentTask, ahead, "Not needed: the page was already past this step."));
          syncStep();
          joined = true;
          continue;
        }
      }
      let action = plan(response.snapshot);
      // No plain Search control (or the page already moved on): the typing was the whole step.
      if (searchTyped && !["click", "disambiguate"].includes(action.action)) {
        await stepDone("Typed. The page reported the text in the field.");
        break;
      }
      // Phase 19: a step that types a value the user gave goes into the field that is for it ("name" → "Instance
      // name"), not into whatever the planner would type the whole phrase into.
      if (step.value !== undefined) {
        const field = pickField(withoutExcluded(inReach(response.snapshot), step, stepPath), step.field);
        if (field)
          action = {
            action: "fill",
            score: 1,
            rid: field.rid,
            value: step.value,
            targetName: redactText(String(field.accessibleName || "")).slice(0, 120),
            targetRole: String(field.role || "").slice(0, 40),
            reason: `Field for ${redactText(step.field || "the value").slice(0, 40)}`
          };
      }
      // Phase 17: only what is on screen is read, and the control the next step needs is often below the fold of the
      // page that step 1 opened. Without a strong match here, look one screen further down at a time (up to 6), keep
      // the best match, and go back to it, or to where the page was if none is better. Nothing but scrolling happens.
      // Not behind an open modal dialog: what scrolls there is out of the user's reach.
      if (planStrength(action) < STRONG_MATCH && agentState.running && !response.snapshot.modalOpen) {
        const found = await scanDown(action, plan);
        if (found) ({ response, action } = found);
        planningSnapshot = filterCompletedTargets(
          response.snapshot,
          agentState.guidingSession.completedSteps,
          currentTab.url
        );
      }
      if (!agentState.running) break;
      // Phase 21: "if there is a cookie banner, close it": nothing like it on this page, so there is nothing to close.
      if (multi && step.intent === "dismiss" && step.optional && !strongFor(action, step)) {
        setTask(skipTo(currentTask, currentTask.current + 1, "Not shown on this page, so nothing to close."));
        syncStep();
        joined = true;
        continue;
      }
      // Phase 19: nothing strong for an optional "reach the area" step, but the next step's control is right here (the
      // console already shows "Launch instance"): this step is not needed on this site.
      if (multi && step.intent === "open" && planStrength(action) < STRONG_MATCH) {
        const next = currentTask.steps[currentTask.current + 1];
        if (next && next.intent !== "handoff") {
          const nextPlan =
            next.value !== undefined
              ? pickField(inReach(response.snapshot), next.field)
                ? { action: "fill", score: 1 }
                : null
              : planWith(
                  response.snapshot,
                  getGuidePhase(next.objective, response.snapshot, agentState.guidingSession.completedSteps),
                  next
                );
          if (nextPlan && strongFor(nextPlan, next)) {
            setTask(
              skipTo(
                currentTask,
                currentTask.current + 1,
                "Not needed: the next step's control is already on this page."
              )
            );
            syncStep();
            joined = true;
            continue;
          }
        }
      }
      // Phase 19: asked how, not asked to do it. Say what to do next on this page, then stop. Nothing is proposed.
      if (currentTask.mode === "explain" && (action.action !== "unclear" || lookAgain >= 2)) {
        const verb = { click: "click", fill: "type into", focus: "go to" }[action.action];
        const where =
          verb && action.targetName
            ? `On this page: ${verb} “${redactText(String(action.targetName)).slice(0, 80)}”. Do it yourself, then press Resume for the next step.`
            : action.action === "disambiguate"
              ? `On this page, one of: ${action.candidates.map(c => `“${redactText(String(c.label || c.targetName || "")).slice(0, 40)}”`).join(", ")}. Do it yourself, then press Resume for the next step.`
              : response.snapshot.modalOpen
                ? DIALOG_IN_FRONT
                : `Not on this page. Look for “${step.topic || step.text}” in the site's menu or search, then press Resume.`;
        setTask({ ...failStep(currentTask, "PAUSED", where), reason: "explained" });
        log("info", "TASK_EXPLAINED");
        panelEvent("done", "TASK_EXPLAINED", `Step ${step.index + 1}: ${step.text}. ${where}`);
        agentState.guidingSession = { ...agentState.guidingSession, active: false, status: "completed" };
        await persistGuidingSession();
        break;
      }
      // Phase 19: before giving up, open the site's menu once ("Menu", "More", "All services"): many layouts keep
      // their navigation there. It is an ordinary proposal and needs its own approval.
      if (action.action === "unclear" && lookAgain >= 2 && !step.menuTried && currentTask.mode !== "explain") {
        const menu = (withoutExcluded(inReach(response.snapshot), step, stepPath).elements || []).find(
          el =>
            /^r\d{1,8}$/.test(el.rid || "") &&
            !el.disabled &&
            (String(el.role || "").toLowerCase() === "button" || String(el.tag || "").toLowerCase() === "button") &&
            String(el.accessibleName || "").split(/\s+/).length <= 3 &&
            isMenuControl(el.accessibleName)
        );
        currentTask = markStep(currentTask, { menuTried: true });
        if (menu)
          action = {
            action: "click",
            score: 1,
            rid: menu.rid,
            targetName: redactText(String(menu.accessibleName || "")).slice(0, 120),
            targetRole: String(menu.role || "button").slice(0, 40),
            reason: `Open the menu to look for ${redactText(step.topic || "the next step").slice(0, 60)}`
          };
      }
      // Phase 9: "no safe action" ends the guide but is not reported as success.
      // Phase 18: controls that render late (a list still loading, a panel that animates in) get two more looks, after
      // the page settles, before the step is given up. Reading only; nothing is clicked or typed.
      if (action.action === "unclear" && lookAgain < 2) {
        lookAgain++;
        try {
          await toPage(tab.id, { type: "WAIT_FOR_SETTLE" });
        } catch {
          await new Promise(resolve => setTimeout(resolve, 800));
        }
        // Same document: no need to join it again (a new one fails GET_SNAPSHOT and is joined then).
        joined = true;
        continue;
      }
      if (action.action === "unclear") {
        log("info", "NO_SAFE_ACTION", undefined, undefined, action.reason);
        // Phase 18: the task is paused, not lost: the user can go to the right page and press Resume.
        setTask(
          failStep(
            currentTask,
            "PAUSED",
            response.snapshot.modalOpen
              ? `${DIALOG_IN_FRONT} Nothing in it fits “${step.text}”.`
              : `Redactron looked on this page (scrolled, waited${step.menuTried ? ", opened the menu" : ""}) and found nothing for “${step.text}”. Resume looks again from wherever the page is; you can also move to the right page first.`
          )
        );
        panelEvent("error", "NO_SAFE_ACTION");
        agentState.guidingSession = { ...agentState.guidingSession, active: false, status: "ended" };
        await persistGuidingSession();
        break;
      }
      if (action.action === "done") {
        if (multi) {
          if (await stepDone("The planner found nothing left to do for this step.")) break;
          joined = true;
          continue;
        }
        agentState.guidingSession = { ...agentState.guidingSession, active: false, status: "completed" };
        await persistGuidingSession();
        setTask(completeStep(currentTask, "Done."));
        log("success", "GOAL_SEQUENCE_COMPLETE", undefined, undefined, "Goal step sequence completed");
        panelEvent("done", "GOAL_SEQUENCE_COMPLETE");
        break;
      }
      if (action.action === "disambiguate") {
        action = validateDisambiguation(action, planningSnapshot, stepGoal);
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
        setTask(transition(currentTask, "WAITING_FOR_APPROVAL", "choice"));
        const choice = await awaitDecision(
          createPendingChoice({ sessionId, choiceId: crypto.randomUUID(), candidates, ttlMs: choiceTtl })
        );
        if (!agentState.running || agentState.sessionId !== sessionId) break;
        if (!choice?.candidate) {
          const code = choice?.code === "CHOICE_EXPIRED" ? "CHOICE_EXPIRED" : "CHOICE_CANCELLED";
          // Phase 18: "None of these" sets the offered controls aside for this step; the task waits for the user.
          let set = currentTask;
          if (code === "CHOICE_CANCELLED")
            for (const candidate of candidates)
              set = excludeTarget(set, candidate.targetName || candidate.label, stepPath);
          setTask(
            failStep(
              set,
              "PAUSED",
              code === "CHOICE_EXPIRED"
                ? "The choice expired. Resume to be asked again."
                : "None of the offered controls was right. Go to the right page or part of it, then press Resume."
            )
          );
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
        setTask(transition(currentTask, "RUNNING", "chosen"));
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
      // Phase 22: a resumed task no longer has its goal's sensitive values (the stored goal is the redacted one), so a
      // fill of one can never run. Before, the user was asked to approve it and only then told "not one you typed".
      // Every other unresolved placeholder still goes through the policy, which refuses and records it.
      if (
        resume &&
        action.action === "fill" &&
        /\[GOAL_[A-Z0-9_]+_\d+\]/.test(hydrateGoalValue(String(action.value ?? ""), goalTokens))
      ) {
        setTask(failStep(currentTask, "FAILED", userMessage("GOAL_VALUE_FORGOTTEN")));
        log("error", "GOAL_VALUE_FORGOTTEN");
        panelEvent("error", "GOAL_VALUE_FORGOTTEN");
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
        targetRole: action.targetRole,
        // Phase 20: what identifies the planned control if the page re-creates it before the proposal is made: its kind,
        // destination, place on the page and layer (the grounder accepts a substitute only if all of these agree).
        ...plannedIdentity(response.snapshot, action.rid)
      };
      const planned = {
        action: pageAction.action,
        rid: pageAction.rid,
        ...(pageAction.action === "fill" ? { value: pageAction.value } : {}),
        // Phase 27: the planned control is a pointer-only element (no role, tabindex or inline handler): the policy
        // always asks for the acknowledgement box, whatever the page-side check says.
        ...((response.snapshot?.elements || []).some(item => item.rid === pageAction.rid && item.pointer === true)
          ? { pointerOnly: true }
          : {})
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
        // Phase 20: before any approval, nothing ran. A control the page re-created or replaced is looked for again on
        // a fresh read of the page and planned again (new proposal, new approval), at most twice per step. Then the
        // task pauses with the reason, and Resume starts from a fresh read.
        if (REGROUNDABLE.has(proposed?.reason) && agentState.running) {
          if (regrounds < 2) {
            regrounds++;
            log("info", "TARGET_REGROUND", regrounds, undefined, pageReason(proposed.reason));
            setTask(transition(currentTask, "RECOVERING", "target_changed"));
            try {
              await toPage(tab.id, { type: "WAIT_FOR_SETTLE" });
            } catch {
              await new Promise(resolve => setTimeout(resolve, 600));
            }
            joined = true;
            continue;
          }
          setTask(
            failStep(
              currentTask,
              "PAUSED",
              `${capitalize(PAGE_REASONS[pageReason(proposed.reason)] || "the control changed")}. Nothing was done. Resume reads the page again.`
            )
          );
        }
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
        // Phase 27: highlight-only fallback. When every rule that blocked the step is one of Redactron's own limits
        // (MARKABLE_BLOCKS), the control is marked on the page so the user can do it themselves; the page's grounder
        // destroys the parked proposal as it marks it. A block for a mismatch between plan and page, a link to another
        // site or an unverifiable destination is never marked. The cancel below still runs either way (fail closed).
        const blockRules = policy.rules.filter(id => explained.rules.find(rule => rule.id === id)?.effect === "block");
        const markable =
          blockRules.every(id => MARKABLE_BLOCKS.has(id)) && blockRules.some(id => id !== "PAGE_POLICY_BLOCK");
        const marked =
          markable &&
          (await toPage(tab.id, { type: "MARK_BLOCKED", sessionId, proposalId }).then(
            reply => reply?.ok === true,
            () => false
          ));
        panelEvent(
          "blocked",
          "ACTION_BLOCKED",
          `${first?.text || userMessage("ACTION_BLOCKED")} Nothing was done on the page. (${summary.action} · ${summary.label})${marked ? ` ${userMessage("BLOCKED_MARKED")}` : ""}`
        );
        log(
          "error",
          "ACTION_BLOCKED",
          undefined,
          undefined,
          policy.rules.filter(id => explained.rules.find(rule => rule.id === id)?.effect === "block").join(",")
        );
        await cancelInPage();
        // Phase 19: the last step of a create or change request turned out to be a form submission, which Redactron
        // never performs. The page is ready, so the step is the user's: hand it over rather than fail the task.
        // Phase 21: the same for any step whose own request is consequential ("delete my account" finds "Close
        // account", a form submission): the control is found, and pressing it is the user's.
        if (HANDED_OVER_INTENTS.has(step.intent) && policy.rules.includes("FORM_SUBMISSION")) {
          setTask({
            ...handOff(currentTask),
            steps: handOff(currentTask).steps.map((item, index) =>
              index === currentTask.current
                ? {
                    ...item,
                    outcome: `Your turn: press “${summary.label}” yourself. Redactron does not submit forms; everything before it is done.`
                  }
                : item
            )
          });
          agentState.guidingSession = completeSession(agentState.guidingSession);
          await persistGuidingSession();
          panelEvent("done", "TASK_HANDED_OVER");
          await record(
            currentTab,
            "policy_block",
            planned.action,
            {},
            { decision: "blocked", policyRules: policy.rules }
          );
          break;
        }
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
      setTask(transition(currentTask, "WAITING_FOR_APPROVAL", "approval"));
      const decision = await awaitDecision(
        createPendingConfirmation({
          sessionId,
          proposalId,
          summary,
          // Phase 19: a consequential step (create, save, delete) always needs the box ticked. Stricter only.
          requiresAcknowledgement: policy.requiresAcknowledgement || step.risk === "consequential",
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
        // Phase 18: a declined control is set aside for this step, so Resume looks for a different one.
        setTask(
          failStep(
            code === "DECLINED_BY_USER" ? excludeTarget(currentTask, action.targetName, stepPath) : currentTask,
            "PAUSED",
            code === "DECLINED_BY_USER"
              ? `You declined “${redactText(String(action.targetName || "that control")).slice(0, 80)}”. Resume to look for a different control, or Stop.`
              : "The approval expired. Resume to be asked again."
          )
        );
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
        // Phase 18: nothing ran (the approval was for the page that was there before). A low-risk step reads the new
        // page and asks again, once, with a new proposal and a new approval; otherwise the task waits for the user.
        const again =
          step.risk !== "consequential" ? retryStep(currentTask, "The page changed before the action ran.") : null;
        if (again) {
          setTask(transition(again, "RUNNING", "page_changed"));
          continue;
        }
        setTask(
          failStep(
            currentTask,
            "PAUSED",
            "The page changed before the action ran. Nothing was done. Check the page, then Resume or Stop."
          )
        );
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
      // Phase 18: from here until the next page is read, the step's result is unknown (VERIFYING). A restart or a lost
      // page in this window pauses the task as uncertain; the action is never sent again by itself.
      setTask(transition(currentTask, "VERIFYING", "executing"));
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
        // Phase 18: the page said plainly that it did not run the action (the control moved or vanished). A low-risk
        // step may look again, once, with a new proposal and a new approval. With no answer from the page the result
        // is unknown: that is never retried.
        const refused = result && result.executed === false,
          covered = refused && result.reason === "behind_dialog";
        const retry =
          refused && step.risk !== "consequential"
            ? retryStep(
                // Phase 21: only the element that refused is set aside (by rid). Setting aside every control with its
                // name hid the copy the page had re-created, so the retry found nothing. Other refusals still set
                // aside the name.
                // A control that a dialog covered is still the right one: nothing is set aside.
                covered
                  ? currentTask
                  : STALE_REASONS.has(String(result?.reason || ""))
                    ? excludeElement(
                        currentTask,
                        proposed.proposal.groundedRid || action.rid,
                        action.targetName,
                        stepPath
                      )
                    : excludeTarget(currentTask, action.targetName, stepPath),
                covered ? "A dialog opened in front of it before it ran." : "The control changed before it ran."
              )
            : null;
        if (retry) {
          setTask(transition(retry, "RECOVERING", "refused_before_run"));
          continue;
        }
        setTask(
          failStep(
            currentTask,
            "PAUSED",
            covered
              ? `Nothing was done. ${DIALOG_IN_FRONT}`
              : refused
                ? "The control changed before the action ran. Check the page, then Resume or Stop."
                : "Redactron could not tell whether the action ran. Check the page before you Resume."
          )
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
      idleTurns = 0;
      lookAgain = 0;
      regrounds = 0;
      setTask(
        recordAction(currentTask, {
          label: redactText(executedLabel),
          pathname: stepPath,
          action: executedAction.action,
          fingerprint: pageFingerprint(response.snapshot)
        })
      );
      standing = standingLayers(
        response.snapshot,
        response.snapshot.elements.find(element => element.rid === executedAction.rid)
      );
      agentState.guidingSession = recordCompletedStep(
        agentState.guidingSession,
        executedLabel,
        currentTab.url,
        executedAction.rid,
        planningSnapshot.elements.find(element => element.rid === executedAction.rid)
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
      // Phase 18: a step that is only typing is done once the page has confirmed the text (verifyExecutionReport above).
      // 1.1.0: also when it is the whole goal; before, the guide went on and asked to type into another field. A goal
      // that is only a search may still press Search, and nothing else.
      if (!multi && executedAction.action === "fill" && isSearchGoal(stepGoal)) {
        searchTyped = true;
      } else if (searchTyped) {
        setTask(transition(settleEffect(currentTask, response.snapshot).task, "RUNNING", "searched"));
        await stepDone("Typed the words, then pressed the search control.");
        break;
      } else if (step.intent === "fill" && executedAction.action === "fill") {
        setTask(transition(settleEffect(currentTask, response.snapshot).task, "RUNNING", "typed"));
        if (await stepDone("Typed. The page reported the text in the field.")) break;
      } else if (agentState.guidingSession.status === "completed") {
        const limit = agentState.guidingSession.stepNumber > agentState.guidingSession.maxSteps;
        if (multi && !limit) {
          setTask(transition(settleEffect(currentTask, response.snapshot).task, "RUNNING", "played"));
          if (await stepDone("Done.")) break;
        } else {
          log("success", "GOAL_SEQUENCE_COMPLETE", undefined, undefined, "Goal step sequence completed");
          panelEvent("done", "GOAL_SEQUENCE_COMPLETE");
          if (!limit) setTask(completeStep(transition(currentTask, "RUNNING", "played") || currentTask, "Done."));
          break;
        }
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
      // Phase 18: lost in the middle of an action means its result is unknown. Pause, say so, never replay.
      if (currentTask?.state === "VERIFYING")
        setTask(
          failStep(
            currentTask,
            "PAUSED",
            "Redactron lost the page during the action, so it can't tell whether it ran. Check the page before you Resume."
          )
        );
      log("error", "GUIDE_FAILED");
      panelEvent("error", "GUIDE_FAILED");
      break;
    }
  }
  // Phase 18: a task whose loop ended without a decided state (blocked, left the site, step limit…) failed. Stop and
  // Pause already set theirs.
  if (
    agentState.sessionId === sessionId &&
    currentTask &&
    ["RUNNING", "WAITING_FOR_APPROVAL", "VERIFYING", "RECOVERING"].includes(currentTask.state)
  ) {
    const code =
      agentState.lastError?.code || (agentState.stepCount >= MAX_STEPS ? "STEP_LIMIT_REACHED" : "GUIDE_FAILED");
    setTask(failStep(currentTask, "FAILED", userMessage(code)));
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
  goalDigests.length = 0;
  valueKey = null;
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
// Phase 18: the task record in chrome.storage.session (memory only, cleared when the browser closes; content scripts
// cannot read it). Redacted goal, step text, statuses and redacted control labels: no original values, no page text.
async function persistTask() {
  try {
    if (currentTask) await chrome.storage.session.set({ [TASK_KEY]: persistable(currentTask) });
    else await chrome.storage.session.remove(TASK_KEY);
  } catch {}
}
function setTask(next) {
  if (!next) return false;
  currentTask = next;
  persistTask();
  broadcastPanel();
  return true;
}
function taskPanelView() {
  const view = taskView(currentTask);
  if (!view) return null;
  const show = text => describePlaceholder(redactText(String(text || ""))).slice(0, 240);
  return {
    ...view,
    goal: show(view.goal),
    steps: view.steps.map(step => ({
      ...step,
      text: show(step.text),
      outcome: show(step.outcome),
      expected: show(step.expected)
    }))
  };
}
function stopAgent(code = "STOPPED_BY_USER", kind = "stopped", pause = false) {
  const stopped = agentState;
  // Phase 18: Stop cancels the task; Pause keeps it at its current step; a stop for a reason (the tab left the site,
  // a blocked submission) fails it. A task already waiting for the user is left for the user.
  if (currentTask && !isFinal(currentTask) && currentTask.state !== "WAITING_FOR_USER" && stopped.running) {
    const uncertain = currentTask.state === "VERIFYING";
    const next = pause
      ? failStep(
          currentTask,
          "PAUSED",
          uncertain
            ? "Paused while an action was running. Check the page before you Resume."
            : "Paused. Resume to continue from this step."
        )
      : kind === "error"
        ? failStep(currentTask, "FAILED", userMessage(code))
        : transition(currentTask, "CANCELLED", "stopped_by_user");
    if (next) {
      currentTask = next;
      persistTask();
    }
  }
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
