import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ShieldCheck } from "lucide-react";

export default function SettingsPanel({ open, detectionStatus, governance={llmReady:false,audit:{valid:false,count:0}}, modelProgress, modelSetupBusy=false, onDownloadLocalModel, onRefreshGovernance }) {
  const engineStatus = detectionStatus === "ready" ? "Hybrid: Rules + Local ONNX NER" : "Rules Only — ONNX Model Pending";
  const noWebGpu = governance.llmCode === "WEBGPU_UNAVAILABLE" || modelProgress?.code === "WEBGPU_UNAVAILABLE";
  return (
    <AnimatePresence initial={false}>
      {open && <motion.section className="settings-panel" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: "spring", stiffness: 380, damping: 38 }}>
        <div className="settings-inner">
          <span className="field-label">detection engine</span>
          <p className="hint" aria-live="polite">{engineStatus}</p>
          <p className="hint"><ShieldCheck size={14} /> Page scans stay on this device. No cloud providers or API keys are configured.</p>
          <p className="hint" aria-live="polite">{noWebGpu ? "WebGPU unavailable on this device — Fast Local Planner active" : governance.llmReady ? "Local WebGPU LLM Ready" : "Deterministic Safe Planner"}</p>
          {!governance.llmReady && <button className="btn btn-ghost" onClick={onDownloadLocalModel} disabled={modelSetupBusy}>
            {modelSetupBusy ? "Downloading local model…" : noWebGpu ? "Retry WebGPU" : "Download & Initialize Local WebGPU Model"}
          </button>}
          {!governance.llmReady && !noWebGpu && <p className="hint">Model files are downloaded from Hugging Face and MLC only after your browser permission, then cached in local IndexedDB. Page data is not part of the download.</p>}
          {modelProgress && !noWebGpu && <div className="hint model-progress" aria-live="polite">
            <span>{modelProgress.text}</span>
            {modelProgress.code && <code className="model-diagnostic">Diagnostic: {modelProgress.code}</code>}
            <progress aria-label="Local model download progress" max="1" value={modelProgress.progress||0} />
          </div>}
          <div className="settings-audit-row">
            <p className="hint" aria-live="polite">Audit receipts: {governance.audit?.count || 0} · chain {governance.audit?.valid ? "intact" : "invalid"}</p>
            <button className="btn btn-ghost" onClick={onRefreshGovernance}>verify audit</button>
          </div>
        </div>
      </motion.section>}
    </AnimatePresence>
  );
}
