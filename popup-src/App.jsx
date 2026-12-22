import React, { useEffect, useState, useCallback, useRef } from "react";
import { motion } from "framer-motion";
import Header from "./components/Header.jsx";
import SettingsPanel from "./components/SettingsPanel.jsx";
import GoalPanel from "./components/GoalPanel.jsx";
import ActivityLog from "./components/ActivityLog.jsx";
import { createGuideStarter } from "./lib/startGuide.js";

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
      const messages = {
        LOCAL_MODEL_NOT_READY: "Local model is not ready. No data was sent.",
        LOCAL_INFERENCE_FAILED: "Local inference failed safely.",
        PAGE_UNAVAILABLE: "This tab is unavailable for scanning.",
        TARGET_REJECTED: "The proposed target was rejected.",
        STOPPED_BY_USER: "Stopped by user.",
        TASK_COMPLETE: "Task complete.",
        NO_SAFE_ACTION: "No safe action is available.",
        REDACTION_COMPLETE: `Redacted ${Number(entry.count) || 0} sensitive value(s).`,
      };
      const safeEntry = { type: entry.type, code: entry.code, detail: entry.detail, candidates:entry.candidates,sessionId:entry.sessionId,text: entry.reason || messages[entry.code] || "Local event.", id: nextId() };
      setEntries((prev) => [safeEntry, ...prev]);
      if (["success", "warn", "error", "info"].includes(entry.type)) setRunning(false);
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, []);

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
  useEffect(() => { chrome.runtime.sendMessage({ type: "GET_AGENT_STATE" }).then(state => { if (state?.running === true) setRunning(true); }).catch(() => {}); }, []);
  const starterRef = useRef(null);
  if (!starterRef.current) starterRef.current = createGuideStarter({
    sendStart: async goalText => chrome.runtime.sendMessage({ type: "START_AGENT", goal: goalText, tabId: targetRef.current.tabId ?? await targetTabId() }),
    openPanel: () => openApprovalPanel(),
  });
  const [starting, setStarting] = useState(false);

  const startAgent = async () => {
    if (!goal.trim() || starting || running) return;
    setStarting(true);
    setEntries([]);
    setRedactedCount(0);
    const result = await starterRef.current(goal);
    setStarting(false);
    if (!result.started) {
      if (result.code === "START_IN_PROGRESS") return;
      addLocalEntry({ type: "error", text: "Could not start the guide; no action was taken." });
      return;
    }
    setRunning(true);
    if (!result.panelOpened) addLocalEntry({ type: "warn", text: "The guide started, but the approval side panel did not open. Click \"open approval side panel\" to review actions." });
  };

  const stopAgent = async () => {
    await chrome.runtime.sendMessage({ type: "STOP_AGENT" });
    setRunning(false);
  };
  const chooseCandidate = useCallback(async(sessionId,rid)=>{try{const result=await chrome.runtime.sendMessage({type:"AGENT_CANDIDATE_SELECTED",sessionId,rid});if(!result?.ok){setRunning(false);addLocalEntry({type:"error",text:"That candidate is no longer available; no action was taken."});chrome.runtime.sendMessage({type:"STOP_AGENT"}).catch(()=>{});}}catch{setRunning(false);addLocalEntry({type:"error",text:"Could not confirm that candidate; no action was taken."});chrome.runtime.sendMessage({type:"STOP_AGENT"}).catch(()=>{});}},[addLocalEntry]);

  const scanPage = async () => {
    setScanning(true);
    addLocalEntry({ type: "info", text: "Scanning current page…" });
    const result = await chrome.runtime.sendMessage({ type: "SCAN_PAGE", tabId: await targetTabId() });
    setScanning(false);
    if (!result?.ok) {
      addLocalEntry({ type: "error", code: result?.code || "PAGE_UNAVAILABLE", text: "Could not scan this page." });
      return;
    }
    setDetectionStatus(result.nerStatus === "ready" ? "ready" : "fallback_rules_only");
    if (result.hitCount) {
      setRedactedCount((c) => c + result.hitCount);
      const summary = Object.entries(result.hitsByType || {})
        .map(([k, v]) => `${v}× ${k}`)
        .join(", ");
      addLocalEntry({ type: "redaction", text: `Found & redacted: ${summary}` });
    } else {
      addLocalEntry({ type: "success", text: "No sensitive data detected on this page." });
    }
  };
  const scanExposure = async () => {
    const result = await chrome.runtime.sendMessage({type:"SCAN_EXPOSURE",tabId:await targetTabId()});
    if (result?.ok) { setExposureFindings(result.findings || []); addLocalEntry({type:"info",text:`Found ${result.count} storage entries containing sensitive data.`}); }
    else addLocalEntry({type:"error",text:"Could not scan page storage."});
  };
  const scrubExposure = async () => {
    const result = await chrome.runtime.sendMessage({type:"SCRUB_EXPOSURE",ids:exposureFindings.map(x=>x.id),tabId:await targetTabId()});
    if (result?.ok) { setExposureFindings([]); addLocalEntry({type:"success",text:`Removed ${result.removed} exposed storage entries.`}); }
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
        onOpenPanel={openApprovalPanel}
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
