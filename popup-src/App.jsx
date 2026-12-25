import React, { useEffect, useState, useCallback, useRef } from "react";
import Header from "./components/Header.jsx";
import SettingsPanel from "./components/SettingsPanel.jsx";
import GoalPanel from "./components/GoalPanel.jsx";
import ActivityLog from "./components/ActivityLog.jsx";
import PageTools from "./components/PageTools.jsx";
import { createGuideStarter } from "./lib/startGuide.js";
import { callWorker, startRequest } from "./lib/worker.js";
import StatusBanner from "./components/StatusBanner.jsx";
import { pageState } from "../src/pageAccess.js";
import { userMessage, describeCounts } from "../src/userMessages.js";

let idSeq = 0;
// Phase 16: every popup request to the service worker goes through callWorker, so an unreachable worker is reported
// as WORKER_UNAVAILABLE (Redactron itself) and never as a problem with the page.
const ask = (message, options) => callWorker(m => chrome.runtime.sendMessage(m), message, options);
const nextId = () => `e${idSeq++}`;
async function targetTabId() {
  const explicit = new URLSearchParams(window.location.search).get("tabId");
  if (explicit && /^\d+$/.test(explicit)) return Number(explicit);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

export default function App() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [goal, setGoal] = useState("");
  const [running, setRunning] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [entries, setEntries] = useState([]);
  const [redactedCount, setRedactedCount] = useState(0);
  const [detectionStatus, setDetectionStatus] = useState("fallback_rules_only");
  const [governance, setGovernance] = useState({audit:{valid:true,count:0}});
  const [exposureFindings, setExposureFindings] = useState([]);
  const [storageChecked, setStorageChecked] = useState(false);
  const [awaitingDecision, setAwaitingDecision] = useState(false);
  const [pausedTask, setPausedTask] = useState(null);
  // Phase 16: "checking" until the worker answers once, then "ready" or "unavailable" (never an endless spinner).
  const [connection, setConnection] = useState("checking");
  // Phase 9: the popup shows the worker's real state instead of guessing it from log entries.
  const syncAgentState = useCallback(() => ask({ type: "GET_AGENT_STATE" }).then(state => {
    if (state?.code === "WORKER_UNAVAILABLE") { setConnection("unavailable"); return; }
    setConnection("ready"); setRunning(state?.running === true); setAwaitingDecision(state?.awaitingDecision === true);
    // Phase 25: only two small numbers are accepted; anything else means "no paused task".
    const paused = state?.pausedTask, ok = n => Number.isSafeInteger(n) && n > 0 && n <= 20;
    setPausedTask(state?.running !== true && ok(paused?.step) && ok(paused?.total) && paused.step <= paused.total ? { step: paused.step, total: paused.total } : null);
  }), []);

  const toggleSettings = () => {
    if (!settingsOpen) refreshGovernance();
    setSettingsOpen(value => !value);
  };

  useEffect(() => {
    chrome.runtime.sendMessage({ type: "GET_DETECTION_STATUS" })
      .then((result) => setDetectionStatus(result?.status === "ready" ? "ready" : "fallback_rules_only"))
      .catch(() => setDetectionStatus("fallback_rules_only"));
  }, []);
  const refreshGovernance = useCallback(async () => {
    try { setGovernance(await chrome.runtime.sendMessage({ type: "GET_GOVERNANCE_STATUS" })); } catch { setGovernance({audit:{valid:false,count:0}}); }
  }, []);
  useEffect(() => { refreshGovernance(); }, [refreshGovernance]);
  // Live log stream from background.js
  useEffect(() => {
    const listener = (msg) => {
      if (msg.type !== "LOG") return;
      const entry = msg.entry;
      if (entry.type === "redaction" && entry.detail) {
        const count = Object.values(entry.detail).reduce((a, b) => a + b, 0);
        // Phase 25: values hidden in the latest page read. Summing every read counted the same value once per read.
        setRedactedCount(count);
      }
      // The worker attaches fixed catalogue text (src/userMessages.js); the popup never shows raw codes as the message.
      const text = entry.code === "REDACTION_COMPLETE" ? `Redacted ${Number(entry.count) || 0} sensitive value(s) before planning.` : (typeof entry.message === "string" && entry.message) || userMessage(entry.code);
      const safeEntry = { type: entry.type, code: entry.code, detail: entry.detail, text, id: nextId() };
      setEntries((prev) => [safeEntry, ...prev].slice(0, 40));
      // A warning (e.g. an audit write) does not end a guide, so ask the worker instead of assuming.
      syncAgentState();
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, [syncAgentState]);

  const addLocalEntry = useCallback((entry) => {
    setEntries((prev) => [{ ...entry, id: nextId() }, ...prev].slice(0, 40));
  }, []);

  // Approvals happen only in the side panel. Target tab and window are resolved on mount so
  // the click handler does no extra async work before the start request (see lib/startGuide.js).
  const [target, setTarget] = useState({ tabId: null, windowId: null });
  const targetRef = useRef(target); targetRef.current = target;
  // Phase 16: whether this tab can be guided at all, known before the user types anything.
  // Phase 17: the URL is readable only while Chrome's activeTab grant lasts (from the icon click until the tab goes to
  // a different website). An unreadable URL is therefore shown as "no-access", not as "Ready", and the state is read
  // again whenever the tab changes, because Chrome can withdraw the grant while this popup is open.
  const [page, setPage] = useState("unknown");
  const readPage = useCallback(tabId => chrome.tabs.get(tabId).then(tab => { setPage(pageState(tab)); return tab; }), []);
  useEffect(() => {
    targetTabId().then(tabId => readPage(tabId).then(tab => setTarget({ tabId, windowId: tab.windowId })))
      .catch(() => chrome.windows?.getCurrent?.().then(win => setTarget({ tabId: null, windowId: win?.id ?? null })).catch(() => {}));
  }, [readPage]);
  useEffect(() => {
    const onUpdated = (tabId, changeInfo) => { if (tabId === targetRef.current.tabId && changeInfo && ("status" in changeInfo || "url" in changeInfo)) readPage(tabId).catch(() => setPage("unknown")); };
    chrome.tabs.onUpdated?.addListener(onUpdated);
    return () => chrome.tabs.onUpdated?.removeListener(onUpdated);
  }, [readPage]);
  // A request refused for lack of access also re-reads the tab, so the banner and chip match what just happened.
  const noteAccess = useCallback(code => { if (code === "NO_PAGE_ACCESS") setPage("no-access"); else if (code === "UNSUPPORTED_PAGE") setPage("unsupported"); }, []);
  const openApprovalPanel = useCallback(() => {
    const windowId = targetRef.current.windowId;
    if (!chrome.sidePanel?.open || !Number.isInteger(windowId)) return Promise.resolve(false);
    return chrome.sidePanel.open({ windowId }).then(() => true, () => false);
  }, []);
  // A reopened popup reflects the worker's real state (e.g. to reopen a closed approval panel).
  useEffect(() => { syncAgentState(); }, [syncAgentState]);
  const starterRef = useRef(null);
  if (!starterRef.current) starterRef.current = createGuideStarter({
    // Never retried: the first request may have reached the worker (src/lib/worker.js).
    sendStart: async goalText => startRequest(m => chrome.runtime.sendMessage(m), { type: "START_AGENT", goal: goalText, tabId: targetRef.current.tabId ?? await targetTabId() }),
    openPanel: () => openApprovalPanel(),
  });
  const [starting, setStarting] = useState(false);
  const reopenApprovalPanel = useCallback(async () => {
    if (!(await openApprovalPanel())) addLocalEntry({ type: "warn", text: "Couldn't open the side panel. Click the Redactron icon again, or open it from Chrome's side panel menu." });
  }, [openApprovalPanel, addLocalEntry]);

  const startAgent = async () => {
    if (!goal.trim() || starting || running) return;
    setStarting(true);
    setEntries([]);
    setRedactedCount(0);
    const result = await starterRef.current(goal);
    setStarting(false);
    if (!result.started) {
      if (result.code === "START_IN_PROGRESS") return;
      if (result.code === "WORKER_UNAVAILABLE") setConnection("unavailable");
      if (result.code === "START_TIMEOUT") syncAgentState();
      noteAccess(result.code);
      addLocalEntry({ type: "error", code: result.code, text: result.code === "START_FAILED" ? userMessage("START_FAILED") : `${userMessage(result.code)}` });
      return;
    }
    setRunning(true);
    addLocalEntry({ type: "info", text: "Guide started. Approve or decline each action in the side panel." });
    if (!result.panelOpened) addLocalEntry({ type: "warn", text: "The guide started, but the approval side panel didn't open. Use \"open approval side panel\" below to review actions." });
  };

  const stopAgent = async () => {
    const result = await ask({ type: "STOP_AGENT" });
    if (result?.code === "WORKER_UNAVAILABLE") { setConnection("unavailable"); addLocalEntry({ type: "error", text: "Couldn't reach Redactron to stop the guide. A guide also ends when Redactron restarts, so nothing more can run; closing the tab ends it for certain." }); }
    syncAgentState();
  };

  const scanPage = async () => {
    setScanning(true);
    addLocalEntry({ type: "info", text: "Scanning current page…" });
    const result = await ask({ type: "SCAN_PAGE", tabId: await targetTabId() }, { timeoutMs: 15_000 });
    setScanning(false);
    if (!result?.ok) {
      const code = result?.code || "PAGE_UNAVAILABLE";
      if (code === "WORKER_UNAVAILABLE") setConnection("unavailable");
      noteAccess(code);
      addLocalEntry({ type: "error", code, text: `Couldn't check this page. ${userMessage(code)}` });
      return;
    }
    setDetectionStatus(result.nerStatus === "ready" ? "ready" : "fallback_rules_only");
    if (result.hitCount) {
      setRedactedCount((c) => c + result.hitCount);
      const summary = describeCounts(result.hitsByType);
      addLocalEntry({ type: "redaction", text: `Hidden from planning (in the controls Redactron reads): ${summary}. The page itself is not changed.` });
    } else {
      addLocalEntry({ type: "success", text: userMessage("SCAN_CLEAN") });
    }
  };
  const scanExposure = async () => {
    const result = await ask({type:"SCAN_EXPOSURE",tabId:await targetTabId()});
    if (result?.ok) { setExposureFindings(result.findings || []); setStorageChecked(true); addLocalEntry({type:"info",text:result.count===1?"Found 1 storage entry containing sensitive data.":`Found ${result.count} storage entries containing sensitive data.`}); }
    else { noteAccess(result?.code); addLocalEntry({type:"error",text:["UNSUPPORTED_PAGE","NO_PAGE_ACCESS","PAGE_ERROR","TAB_CLOSED","WORKER_UNAVAILABLE"].includes(result?.code)?userMessage(result.code):userMessage("STORAGE_SCAN_FAILED")}); }
  };
  const scrubExposure = async () => {
    // Not retried: a removal is not repeated without the user seeing the result.
    const result = await ask({type:"SCRUB_EXPOSURE",ids:exposureFindings.map(x=>x.id),tabId:await targetTabId()},{retry:false});
    if (result?.ok) { setExposureFindings([]); addLocalEntry({type:"success",text:result.removed===1?"Removed 1 exposed storage entry.":`Removed ${result.removed} exposed storage entries.`}); }
    else if (result?.code === "EXPOSURE_SCAN_STALE") { setExposureFindings([]); addLocalEntry({type:"error",text:userMessage("EXPOSURE_SCAN_STALE")}); }
    else addLocalEntry({type:"error",text:userMessage("STORAGE_SCRUB_FAILED")});
  };

  return (
    <div className="app r-stack">
      <Header settingsOpen={settingsOpen} onToggleSettings={toggleSettings} running={running} awaitingDecision={awaitingDecision} detectionStatus={detectionStatus} connection={connection} page={page} paused={!!pausedTask} />
      <StatusBanner connection={connection} page={page} running={running} onRetry={() => { setConnection("checking"); syncAgentState(); }} />
      <SettingsPanel open={settingsOpen} detectionStatus={detectionStatus} governance={governance} onRefreshGovernance={refreshGovernance}
        diagnostics={{ version: chrome.runtime.getManifest?.().version, userAgent: navigator.userAgent, connection, page, running, awaitingDecision, entries }} />
      <GoalPanel
        goal={goal}
        setGoal={setGoal}
        running={running || starting}
        starting={starting}
        blocked={connection === "unavailable" || page === "unsupported" || page === "no-access"}
        onStart={startAgent}
        onOpenPanel={reopenApprovalPanel}
        awaitingDecision={awaitingDecision}
        pausedTask={pausedTask}
        onStop={stopAgent}
      />
      <PageTools
        disabled={connection === "unavailable" || page === "unsupported" || page === "no-access"}
        onScan={scanPage}
        scanning={scanning}
        onScanExposure={scanExposure}
        onScrubExposure={scrubExposure}
        exposureFindings={exposureFindings}
        storageChecked={storageChecked}
      />
      <ActivityLog entries={entries} redactedCount={redactedCount} audit={governance.audit} />
    </div>
  );
}
