import React, { useEffect, useState, useCallback, useRef } from "react";
import { motion } from "framer-motion";
import Header from "./components/Header.jsx";
import SettingsPanel from "./components/SettingsPanel.jsx";
import GoalPanel from "./components/GoalPanel.jsx";
import ActivityLog from "./components/ActivityLog.jsx";
import { createGuideStarter } from "./lib/startGuide.js";
import { userMessage } from "../src/userMessages.js";

let idSeq = 0;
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
  const [governance, setGovernance] = useState({llmReady:false,audit:{valid:true,count:0}});
  const [modelProgress, setModelProgress] = useState(null);
  const [modelSetupBusy, setModelSetupBusy] = useState(false);
  const [exposureFindings, setExposureFindings] = useState([]);
  const [awaitingDecision, setAwaitingDecision] = useState(false);
  // Phase 9: the popup shows the worker's real state instead of guessing it from log entries.
  const syncAgentState = useCallback(() => chrome.runtime.sendMessage({ type: "GET_AGENT_STATE" })
    .then(state => { setRunning(state?.running === true); setAwaitingDecision(state?.awaitingDecision === true); })
    .catch(() => {}), []);

  const toggleSettings = () => {
    if (!settingsOpen) {
      setModelProgress(current => current?.code === "LOCAL_SEMANTIC_MODEL_ERROR" ? null : current);
      refreshGovernance();
    }
    setSettingsOpen(value => !value);
  };

  useEffect(() => {
    chrome.runtime.sendMessage({ type: "GET_DETECTION_STATUS" })
      .then((result) => setDetectionStatus(result?.status === "ready" ? "ready" : "fallback_rules_only"))
      .catch(() => setDetectionStatus("fallback_rules_only"));
  }, []);
  const refreshGovernance = useCallback(async () => {
    try { setGovernance(await chrome.runtime.sendMessage({ type: "GET_GOVERNANCE_STATUS" })); } catch { setGovernance({llmReady:false,audit:{valid:false,count:0}}); }
  }, []);
  useEffect(() => { refreshGovernance(); }, [refreshGovernance]);
  useEffect(() => {
    const listener = message => {
      if(message?.type==="LOCAL_MODEL_PROGRESS")setModelProgress(message.progress||{text:"Preparing local model",progress:0});
      if(message?.type==="LOCAL_MODEL_SETUP_RESULT"){
        setModelSetupBusy(false);
        if(message.ready){setModelProgress({text:"Local model is ready and cached in browser storage.",progress:1});refreshGovernance();}
        else {setGovernance(current=>({...current,llmReady:false,llmCode:message.code||"LOCAL_SEMANTIC_MODEL_ERROR"}));setModelProgress({text:"Local model unavailable; semantic fallback planner active.",code:message.code||"LOCAL_SEMANTIC_MODEL_ERROR",progress:0});}
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, [refreshGovernance]);
  const downloadLocalModel = useCallback(async () => {
    setModelSetupBusy(true);setModelProgress({text:"Requesting model download permission…",progress:0});
    let stage="permission";
    try {
      // Queue the operation before Chrome displays its permission UI. The
      // background starts/retains the offscreen worker and waits for the grant.
      const queued=chrome.runtime.sendMessage({type:"PREPARE_LOCAL_MODEL_DOWNLOAD"});
      const granted=await chrome.permissions.request({origins:["https://huggingface.co/*","https://*.huggingface.co/*","https://hf.co/*","https://*.hf.co/*"]});
      if(!granted){chrome.runtime.sendMessage({type:"CANCEL_LOCAL_MODEL_DOWNLOAD"}).catch(()=>{});setModelProgress({text:"Model setup failed safely.",code:"HOST_PERMISSION_DENIED",progress:0});return;}
      stage="worker";
      setModelProgress({text:"Starting local model download…",progress:0});
      const acknowledgement=await queued;
      if(!acknowledgement?.ok){setModelProgress({text:"Model setup failed safely.",code:acknowledgement?.code||"LOCAL_SEMANTIC_MODEL_ERROR",progress:0});return;}
    } catch(error) {
      const code=stage==="permission"?"HOST_PERMISSION_DENIED":String(error?.message||"").startsWith("BLOCKED_DOWNLOAD_URL:")?error.message:"LOCAL_SEMANTIC_MODEL_ERROR";
      setModelProgress({text:"Model setup failed safely.",code,progress:0});
    }
    finally { setModelSetupBusy(false); }
  },[]);

  // Live log stream from background.js
  useEffect(() => {
    const listener = (msg) => {
      if (msg.type !== "LOG") return;
      const entry = msg.entry;
      if (entry.type === "redaction" && entry.detail) {
        const count = Object.values(entry.detail).reduce((a, b) => a + b, 0);
        setRedactedCount((c) => c + count);
      }
      // The worker attaches fixed catalogue text (src/userMessages.js); the popup never shows raw codes as the message.
      const text = entry.code === "REDACTION_COMPLETE" ? `Redacted ${Number(entry.count) || 0} sensitive value(s) before planning.` : (typeof entry.message === "string" && entry.message) || userMessage(entry.code);
      const safeEntry = { type: entry.type, code: entry.code, detail: entry.detail, candidates:entry.candidates,sessionId:entry.sessionId,text, id: nextId() };
      setEntries((prev) => [safeEntry, ...prev]);
      // A warning (e.g. an audit write) does not end a guide, so ask the worker instead of assuming.
      syncAgentState();
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, [syncAgentState]);

  const addLocalEntry = useCallback((entry) => {
    setEntries((prev) => [{ ...entry, id: nextId() }, ...prev]);
  }, []);

  // Approvals happen only in the side panel. Target tab and window are resolved on mount so
  // the click handler does no extra async work before the start request (see lib/startGuide.js).
  const [target, setTarget] = useState({ tabId: null, windowId: null });
  useEffect(() => {
    targetTabId().then(tabId => chrome.tabs.get(tabId).then(tab => setTarget({ tabId, windowId: tab.windowId })))
      .catch(() => chrome.windows?.getCurrent?.().then(win => setTarget({ tabId: null, windowId: win?.id ?? null })).catch(() => {}));
  }, []);
  const targetRef = useRef(target); targetRef.current = target;
  const openApprovalPanel = useCallback(() => {
    const windowId = targetRef.current.windowId;
    if (!chrome.sidePanel?.open || !Number.isInteger(windowId)) return Promise.resolve(false);
    return chrome.sidePanel.open({ windowId }).then(() => true, () => false);
  }, []);
  // A reopened popup reflects the worker's real state (e.g. to reopen a closed approval panel).
  useEffect(() => { syncAgentState(); }, [syncAgentState]);
  const starterRef = useRef(null);
  if (!starterRef.current) starterRef.current = createGuideStarter({
    sendStart: async goalText => chrome.runtime.sendMessage({ type: "START_AGENT", goal: goalText, tabId: targetRef.current.tabId ?? await targetTabId() }),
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
      addLocalEntry({ type: "error", code: result.code, text: result.code === "START_FAILED" ? userMessage("START_FAILED") : `${userMessage(result.code)}` });
      return;
    }
    setRunning(true);
    addLocalEntry({ type: "info", text: "Guide started. Approve or decline each action in the side panel." });
    if (!result.panelOpened) addLocalEntry({ type: "warn", text: "The guide started, but the approval side panel didn't open. Use \"open approval side panel\" below to review actions." });
  };

  const stopAgent = async () => {
    try { await chrome.runtime.sendMessage({ type: "STOP_AGENT" }); }
    catch { addLocalEntry({ type: "error", text: "Couldn't reach Redactron to stop the guide. Close the tab to end it." }); }
    syncAgentState();
  };
  const chooseCandidate = useCallback(async(sessionId,rid)=>{try{const result=await chrome.runtime.sendMessage({type:"AGENT_CANDIDATE_SELECTED",sessionId,rid});if(!result?.ok){setRunning(false);addLocalEntry({type:"error",text:"That candidate is no longer available; no action was taken."});chrome.runtime.sendMessage({type:"STOP_AGENT"}).catch(()=>{});}}catch{setRunning(false);addLocalEntry({type:"error",text:"Could not confirm that candidate; no action was taken."});chrome.runtime.sendMessage({type:"STOP_AGENT"}).catch(()=>{});}},[addLocalEntry]);

  const scanPage = async () => {
    setScanning(true);
    addLocalEntry({ type: "info", text: "Scanning current page…" });
    let result;
    try { result = await chrome.runtime.sendMessage({ type: "SCAN_PAGE", tabId: await targetTabId() }); } catch { result = null; }
    setScanning(false);
    if (!result?.ok) {
      const code = result?.code || "PAGE_UNAVAILABLE";
      addLocalEntry({ type: "error", code, text: `Couldn't scan this page. ${userMessage(code)}` });
      return;
    }
    setDetectionStatus(result.nerStatus === "ready" ? "ready" : "fallback_rules_only");
    if (result.hitCount) {
      setRedactedCount((c) => c + result.hitCount);
      const summary = Object.entries(result.hitsByType || {})
        .map(([k, v]) => `${v}× ${k}`)
        .join(", ");
      addLocalEntry({ type: "redaction", text: `Hidden from planning (in the controls Redactron reads): ${summary}. The page itself is not changed.` });
    } else {
      addLocalEntry({ type: "success", text: userMessage("SCAN_CLEAN") });
    }
  };
  const scanExposure = async () => {
    let result; try { result = await chrome.runtime.sendMessage({type:"SCAN_EXPOSURE",tabId:await targetTabId()}); } catch { result = null; }
    if (result?.ok) { setExposureFindings(result.findings || []); addLocalEntry({type:"info",text:`Found ${result.count} storage entries containing sensitive data.`}); }
    else addLocalEntry({type:"error",text:result?.code==="UNSUPPORTED_PAGE"?userMessage("UNSUPPORTED_PAGE"):userMessage("STORAGE_SCAN_FAILED")});
  };
  const scrubExposure = async () => {
    let result; try { result = await chrome.runtime.sendMessage({type:"SCRUB_EXPOSURE",ids:exposureFindings.map(x=>x.id),tabId:await targetTabId()}); } catch { result = null; }
    if (result?.ok) { setExposureFindings([]); addLocalEntry({type:"success",text:`Removed ${result.removed} exposed storage entries.`}); }
    else addLocalEntry({type:"error",text:userMessage("STORAGE_SCRUB_FAILED")});
  };

  return (
    <motion.div className="app" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 300, damping: 26 }}>
      <Header settingsOpen={settingsOpen} onToggleSettings={toggleSettings} running={running} detectionStatus={detectionStatus} llmReady={governance.llmReady} />
      <SettingsPanel open={settingsOpen} detectionStatus={detectionStatus} governance={governance} modelProgress={modelProgress} modelSetupBusy={modelSetupBusy} onDownloadLocalModel={downloadLocalModel} onRefreshGovernance={refreshGovernance} />
      <GoalPanel
        goal={goal}
        setGoal={setGoal}
        running={running || starting}
        onStart={startAgent}
        onOpenPanel={reopenApprovalPanel}
        awaitingDecision={awaitingDecision}
        onStop={stopAgent}
        onScan={scanPage}
        scanning={scanning}
        onScanExposure={scanExposure}
        onScrubExposure={scrubExposure}
        exposureFindings={exposureFindings}
      />
      <ActivityLog entries={entries} redactedCount={redactedCount} audit={governance.audit} onChooseCandidate={chooseCandidate} />
    </motion.div>
  );
}
