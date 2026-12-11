import React, { useEffect, useState, useCallback } from "react";
import { motion } from "framer-motion";
import Header from "./components/Header.jsx";
import SettingsPanel from "./components/SettingsPanel.jsx";
import GoalPanel from "./components/GoalPanel.jsx";
import ActivityLog from "./components/ActivityLog.jsx";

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
  const [exposureFindings, setExposureFindings] = useState([]);

  useEffect(() => {
    chrome.runtime.sendMessage({ type: "GET_DETECTION_STATUS" })
      .then((result) => setDetectionStatus(result?.status === "ready" ? "ready" : "fallback_rules_only"))
      .catch(() => setDetectionStatus("fallback_rules_only"));
  }, []);
  const refreshGovernance = useCallback(async () => {
    try { setGovernance(await chrome.runtime.sendMessage({ type: "GET_GOVERNANCE_STATUS" })); } catch { setGovernance({llmReady:false,audit:{valid:false,count:0}}); }
  }, []);
  useEffect(() => { refreshGovernance(); }, [refreshGovernance]);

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
      const safeEntry = { type: entry.type, code: entry.code, detail: entry.detail, text: messages[entry.code] || "Local event.", id: nextId() };
      setEntries((prev) => [safeEntry, ...prev]);
      if (["success", "warn", "error", "info"].includes(entry.type)) setRunning(false);
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, []);

  const addLocalEntry = useCallback((entry) => {
    setEntries((prev) => [{ ...entry, id: nextId() }, ...prev]);
  }, []);

  const startAgent = async () => {
    if (!goal.trim()) return;
    setEntries([]);
    setRedactedCount(0);
    setRunning(true);
    await chrome.runtime.sendMessage({ type: "START_AGENT", goal: goal.trim(), tabId: await targetTabId() });
  };

  const stopAgent = async () => {
    await chrome.runtime.sendMessage({ type: "STOP_AGENT" });
    setRunning(false);
  };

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
      <Header settingsOpen={settingsOpen} onToggleSettings={() => setSettingsOpen((o) => !o)} running={running} detectionStatus={detectionStatus} llmReady={governance.llmReady} />
      <SettingsPanel open={settingsOpen} detectionStatus={detectionStatus} governance={governance} onRefreshGovernance={refreshGovernance} />
      <GoalPanel
        goal={goal}
        setGoal={setGoal}
        running={running}
        onStart={startAgent}
        onStop={stopAgent}
        onScan={scanPage}
        scanning={scanning}
        onScanExposure={scanExposure}
        onScrubExposure={scrubExposure}
        exposureFindings={exposureFindings}
      />
      <ActivityLog entries={entries} redactedCount={redactedCount} audit={governance.audit} />
    </motion.div>
  );
}
