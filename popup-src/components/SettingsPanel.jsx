import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ShieldCheck } from "lucide-react";

export default function SettingsPanel({ open, detectionStatus, governance={llmReady:false,audit:{valid:false,count:0}}, onRefreshGovernance }) {
  const engineStatus = detectionStatus === "ready" ? "Hybrid: Rules + Local ONNX NER" : "Rules Only — ONNX Model Pending";
  return (
    <AnimatePresence initial={false}>
      {open && <motion.section className="settings-panel" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: "spring", stiffness: 380, damping: 38 }}>
        <div className="settings-inner">
          <span className="field-label">detection engine</span>
          <p className="hint" aria-live="polite">{engineStatus}</p>
          <p className="hint"><ShieldCheck size={14} /> Page scans stay on this device. No cloud providers or API keys are configured.</p>
          <p className="hint">{governance.llmReady ? "Local WebGPU agent ready" : "Local WebGPU model unavailable; deterministic safe planner active."}</p>
          <p className="hint" aria-live="polite">Audit receipts: {governance.audit?.count || 0} · chain {governance.audit?.valid ? "intact" : "invalid"}</p>
          <button className="btn btn-ghost" onClick={onRefreshGovernance}>verify local audit chain</button>
        </div>
      </motion.section>}
    </AnimatePresence>
  );
}
