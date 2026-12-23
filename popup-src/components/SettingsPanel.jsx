import React, { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { MESSAGES } from "../../src/userMessages.js";
import { diagnosticsReport } from "../lib/diagnostics.js";

// Phase 5: export downloads the user's own receipts (metadata only); clear asks first and then deletes them.
// Phase 9: both report what happened instead of failing silently.
async function exportAudit(){try{const result=await chrome.runtime.sendMessage({type:"EXPORT_AUDIT_LEDGER"});if(!result?.ok)return MESSAGES.AUDIT_EXPORT_FAILED;const url=URL.createObjectURL(new Blob([JSON.stringify(result.ledger,null,2)],{type:"application/json"}));const link=document.createElement("a");link.href=url;link.download="redactron-audit-receipts.json";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return "Receipts exported as redactron-audit-receipts.json.";}catch{return MESSAGES.AUDIT_EXPORT_FAILED;}}
async function clearAudit(){if(!window.confirm("Delete all Redactron audit receipts on this device? This cannot be undone."))return null;try{const result=await chrome.runtime.sendMessage({type:"CLEAR_AUDIT_LEDGER",confirm:true});return result?.ok?"All audit receipts on this device were deleted.":MESSAGES.AUDIT_CLEAR_FAILED;}catch{return MESSAGES.AUDIT_CLEAR_FAILED;}}

export default function SettingsPanel({ open, detectionStatus, governance={audit:{valid:false,count:0}}, onRefreshGovernance, diagnostics }) {
  const [auditNote,setAuditNote]=useState("");
  const [copyNote,setCopyNote]=useState("");
  const runAudit=async task=>{const note=await task();if(note)setAuditNote(note);onRefreshGovernance?.();};
  const engineStatus=detectionStatus==="ready"?"On-device rules plus a local detection model.":"On-device rules (emails, phone numbers, card numbers, IDs, keys and tokens). Names and street addresses are often missed.";
  if(!open)return null;
  return <section id="settingsPanel" aria-label="Settings and privacy" className="r-card r-stack settings">
    <h2>Privacy</h2>
    <p className="r-hint"><ShieldCheck size={14} aria-hidden="true" className="inline-icon"/> Page text, your goal and detected values stay on this device. Redactron has no servers, accounts or cloud AI providers.</p>
    <h2>Permissions</h2>
    <ul className="r-hint permission-list">
      <li><strong>Current tab only, when you click:</strong> Redactron reads a page only after you press Check this page or Start guiding on it (activeTab, scripting).</li>
      <li><strong>Side panel:</strong> where you approve or decline each action.</li>
      <li><strong>Local storage:</strong> settings, the current guide's step number and audit receipts on this device.</li>
    </ul>
    <h2>Detection</h2>
    <p className="r-hint">{engineStatus}</p>
    <h2>Planner</h2>
    <p className="r-hint">Built-in on-device planner (keyword and spelling matching). No model is downloaded or run.</p>
    <h2>Audit receipts</h2>
    <p className="r-hint" role="status">{governance.audit?.count||0} on this device · {governance.audit?.valid?"chain intact (not tampered with)":"chain check failed: receipts may have been changed"}</p>
    <div className="r-row"><button type="button" className="r-button" onClick={onRefreshGovernance}>Verify</button><button type="button" className="r-button" onClick={()=>runAudit(exportAudit)}>Export</button><button type="button" className="r-button" onClick={()=>runAudit(clearAudit)}>Clear…</button></div>
    {auditNote&&<p className="r-hint" role="status">{auditNote}</p>}
    <p className="r-hint">Receipts keep time, site origin, action type, entity counts and the decision, never page text or values. Kept for at most 30 days / 500 receipts.</p>
    <DiagnosticsSection report={diagnosticsReport({...diagnostics,detectionStatus,audit:governance.audit})} note={copyNote} setNote={setCopyNote}/>
  </section>;
}

// Phase 17: the user sees exactly what would be copied before copying it. Clipboard writes from a click in the popup
// need no extra permission. Nothing is sent anywhere: the user decides where to paste it.
function DiagnosticsSection({ report, note, setNote }) {
  const copy=async()=>{try{await navigator.clipboard.writeText(report);setNote("Copied. It holds codes only, no URLs or page text.");}catch{setNote("Could not copy. Select the text above and copy it by hand.");}};
  return <>
    <h2>Diagnostics</h2>
    <p className="r-hint">For a bug report. Codes only: no URLs, page text, goals or values.</p>
    <pre id="diagnosticsReport" className="diagnostics" tabIndex={0} aria-label="Diagnostics report">{report}</pre>
    <div className="r-row"><button type="button" className="r-button" onClick={copy}>Copy diagnostics</button></div>
    {note&&<p className="r-hint" role="status">{note}</p>}
  </>;
}
