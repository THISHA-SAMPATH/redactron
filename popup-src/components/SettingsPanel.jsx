import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ShieldCheck } from "lucide-react";

// Phase 5: export downloads the user's own receipts (metadata only); clear asks first and then deletes them.
async function exportAudit(){try{const result=await chrome.runtime.sendMessage({type:"EXPORT_AUDIT_LEDGER"});if(!result?.ok)return;const url=URL.createObjectURL(new Blob([JSON.stringify(result.ledger,null,2)],{type:"application/json"}));const link=document.createElement("a");link.href=url;link.download="redactron-audit-receipts.json";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch{}}
async function clearAudit(){if(!window.confirm("Delete all Redactron audit receipts on this device? This cannot be undone."))return;try{await chrome.runtime.sendMessage({type:"CLEAR_AUDIT_LEDGER",confirm:true});}catch{}}

export default function SettingsPanel({ open, detectionStatus, governance={llmReady:false,audit:{valid:false,count:0}}, modelProgress, modelSetupBusy=false, onDownloadLocalModel, onRefreshGovernance }) {
  const engineStatus=detectionStatus==="ready"?"Hybrid: Rules + Local ONNX NER":"Rules Only — ONNX Model Pending";
  return <AnimatePresence initial={false}>{open&&<motion.section className="settings-panel" initial={{height:0,opacity:0}} animate={{height:"auto",opacity:1}} exit={{height:0,opacity:0}} transition={{type:"spring",stiffness:380,damping:38}}>
    <div className="settings-inner">
      <span className="field-label">detection engine</span>
      <p className="hint" aria-live="polite">{engineStatus}</p>
      <p className="hint"><ShieldCheck size={14}/> Page scans stay on this device. No cloud providers or API keys are configured.</p>
      <p className="hint" aria-live="polite">{governance.llmReady?"Local Semantic Model Ready (CPU WASM)":"Local semantic model not installed — TF-IDF + character-trigram planner active"}</p>
      {!governance.llmReady&&<button className="btn btn-ghost" onClick={onDownloadLocalModel} disabled={modelSetupBusy}>{modelSetupBusy?"Downloading local model…":"Download & Initialize Local Semantic Model (~23 MB, CPU WASM)"}</button>}
      {!governance.llmReady&&<p className="hint">Model files are downloaded from Hugging Face only after your browser permission, then cached in local IndexedDB. Page data is never included.</p>}
      {modelProgress&&<div className="hint model-progress" aria-live="polite"><span>{modelProgress.text}</span>{modelProgress.code&&<code className="model-diagnostic">Diagnostic: {modelProgress.code}</code>}<progress aria-label="Local model download progress" max="1" value={modelProgress.progress||0}/></div>}
      <div className="settings-audit-row"><p className="hint" aria-live="polite">Audit receipts: {governance.audit?.count||0} · chain {governance.audit?.valid?"intact":"invalid"}</p><button className="btn btn-ghost" onClick={onRefreshGovernance}>verify audit</button><button className="btn btn-ghost" onClick={exportAudit}>export</button><button className="btn btn-ghost" onClick={clearAudit}>clear</button></div>
      <p className="hint">Receipts keep time, site origin, action type, entity counts and the decision, never page text or values. Kept for at most 30 days / 500 receipts.</p>
    </div>
  </motion.section>}</AnimatePresence>;
}
