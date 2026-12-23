import React, { useState } from "react";
import { ScanEye, Database, Loader2 } from "lucide-react";
import { describeCounts } from "../../src/userMessages.js";

// Phase 15: checking is read-only; removing site storage is destructive, so it takes a second, explicit step that
// says what will be deleted and what it can break. Key names and values never leave the page (src/content.js).
export default function PageTools({ disabled=false, onScan, scanning, onScanExposure, onScrubExposure, exposureFindings=[], storageChecked=false }) {
  const [confirming, setConfirming] = useState(false);
  const count = exposureFindings.length;
  const byArea = area => exposureFindings.filter(f => f.area === area).length;
  const kinds = describeCounts(exposureFindings.reduce((all, f) => { for (const [k, n] of Object.entries(f.entityCounts || {})) all[k] = (all[k] || 0) + n; return all; }, {}));
  const remove = async () => { setConfirming(false); await onScrubExposure(); };
  return (
    <section className="r-stack" aria-labelledby="toolsHeading">
      <h2 id="toolsHeading">Page tools</h2>
      <div className="r-row">
        <button type="button" className="r-button" onClick={onScan} aria-busy={scanning} disabled={disabled || scanning}>
          {scanning ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <ScanEye size={14} aria-hidden="true" />}
          {scanning ? "Checking…" : "Check this page"}
        </button>
        <button type="button" className="r-button" disabled={disabled} onClick={() => { setConfirming(false); onScanExposure(); }}>
          <Database size={14} aria-hidden="true" />
          Check site storage
        </button>
      </div>
      {storageChecked && count === 0 && <p className="r-hint" role="status">No sensitive values found in this site's local or session storage.</p>}
      {count > 0 && !confirming && (
        <div className="r-note r-note-warn r-stack" role="status">
          <p>{count} {count === 1 ? "entry" : "entries"} in this site's storage {count === 1 ? "contains" : "contain"} sensitive data{kinds ? `: ${kinds}` : ""}.</p>
          <div><button type="button" className="r-button" onClick={() => setConfirming(true)}>Review removal…</button></div>
        </div>
      )}
      {count > 0 && confirming && (
        <div className="r-note r-note-high r-stack" role="group" aria-labelledby="scrubHeading">
          <p id="scrubHeading"><strong>Remove {count} {count === 1 ? "entry" : "entries"} from this site's storage?</strong></p>
          <p>{byArea("localStorage")} in local storage, {byArea("sessionStorage")} in session storage. The site may sign you out, forget settings or lose unsaved work. This cannot be undone.</p>
          <div className="r-row">
            <button type="button" className="r-button" onClick={() => setConfirming(false)} autoFocus>Cancel</button>
            <button type="button" className="r-button r-danger" onClick={remove}>Remove {count} {count === 1 ? "entry" : "entries"}</button>
          </div>
        </div>
      )}
    </section>
  );
}
