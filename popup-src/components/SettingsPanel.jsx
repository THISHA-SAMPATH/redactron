import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ShieldCheck } from "lucide-react";
import { MESSAGES } from "../../src/userMessages.js";

// Phase 5: export downloads the user's own receipts (metadata only); clear asks first and then deletes them.
// Phase 9: both report what happened instead of failing silently.
async function exportAudit(){try{const result=await chrome.runtime.sendMessage({type:"EXPORT_AUDIT_LEDGER"});if(!result?.ok)return MESSAGES.AUDIT_EXPORT_FAILED;const url=URL.createObjectURL(new Blob([JSON.stringify(result.ledger,null,2)],{type:"application/json"}));const link=document.createElement("a");link.href=url;link.download="redactron-audit-receipts.json";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return "Receipts exported as redactron-audit-receipts.json.";}catch{return MESSAGES.AUDIT_EXPORT_FAILED;}}
async function clearAudit(){if(!window.confirm("Delete all Redactron audit receipts on this device? This cannot be undone."))return null;try{const result=await chrome.runtime.sendMessage({type:"CLEAR_AUDIT_LEDGER",confirm:true});return result?.ok?"All audit receipts on this device were deleted.":MESSAGES.AUDIT_CLEAR_FAILED;}catch{return MESSAGES.AUDIT_CLEAR_FAILED;}}

export default function SettingsPanel({ open, detectionStatus, governance={llmReady:false,audit:{valid:false,count:0}}, modelProgress, modelSetupBusy=false, onDownloadLocalModel, onRefreshGovernance }) {
  const [auditNote,setAuditNote]=useState("");
  const runAudit=async task=>{const note=await task();if(note)setAuditNote(note);onRefreshGovernance?.();};
  const engineStatus=detectionStatus==="ready"?"On-device rules plus a local detection model.":"On-device rules (emails, phone numbers, card numbers, IDs, keys and tokens). Names and street addresses are often missed.";
  return <AnimatePresence initial={false}>{open&&<motion.section id="settingsPanel" aria-label="Settings and privacy" className="settings-panel" initial={{height:0,opacity:0}} animate={{height:"auto",opacity:1}} exit={{height:0,opacity:0}} transition={{type:"spring",stiffness:380,damping:38}}>
    <div className="settings-inner">
      <span className="field-label">privacy</span>
      <p className="hint"><ShieldCheck size={14} aria-hidden="true"/> Page text, your goal and detected values stay on this device. Redactron has no servers, accounts or cloud AI providers.</p>
      <span className="field-label">permissions</span>
      <ul className="hint permission-list">
        <li><strong>Current tab only, when you click:</strong> Redactron reads a page only after you press scan or start guiding on it (activeTab, scripting).</li>
        <li><strong>Side panel:</strong> where you approve or decline each action.</li>
        <li><strong>Local storage:</strong> settings, the current guide's step number and audit receipts on this device.</li>
        <li><strong>Optional, asked separately:</strong> access to Hugging Face, only if you download the semantic model below.</li>
      </ul>
      <span className="field-label">detection</span>
      <p className="hint">{engineStatus}</p>
      <span className="field-label">planner</span>
      <p className="hint">{governance.llmReady?"Local semantic model is installed and runs on this device's CPU.":"Built-in on-device planner (keyword and spelling matching). An optional local model can improve matching."}</p>
      {!governance.llmReady&&<button className="btn btn-ghost" onClick={onDownloadLocalModel} disabled={modelSetupBusy} aria-busy={modelSetupBusy}>{modelSetupBusy?"Downloading local model…":"Download optional local model (~23 MB)"}</button>}
      {!governance.llmReady&&<p className="hint">Chrome will ask for permission to reach Hugging Face. Only model files are downloaded and then cached in this browser. Page data is never sent.</p>}
      {modelProgress&&<div className="hint model-progress" role="status"><span>{modelProgress.code?`${modelProgress.text} ${MESSAGES[modelProgress.code]||""}`:modelProgress.text}</span>{modelProgress.code&&<code className="model-diagnostic">Code: {modelProgress.code}</code>}<progress aria-label="Local model download progress" max="1" value={modelProgress.progress||0}/></div>}
      <div className="settings-audit-row"><p className="hint" role="status">Audit receipts: {governance.audit?.count||0} · {governance.audit?.valid?"chain intact (not tampered with)":"chain check failed: receipts may have been changed"}</p><button className="btn btn-ghost" onClick={onRefreshGovernance}>verify audit</button><button className="btn btn-ghost" onClick={()=>runAudit(exportAudit)}>export</button><button className="btn btn-ghost" onClick={()=>runAudit(clearAudit)}>clear</button></div>
      {auditNote&&<p className="hint" role="status">{auditNote}</p>}
      <p className="hint">Receipts keep time, site origin, action type, entity counts and the decision, never page text or values. Kept for at most 30 days / 500 receipts.</p>
    </div>
  </motion.section>}</AnimatePresence>;
}
