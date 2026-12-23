import React from "react";
import { userMessage } from "../../src/userMessages.js";

// Phase 16: the two conditions that stop everything else in the popup from working, said up front instead of after
// a failed click. Words carry the state; the note colour only repeats it.
export default function StatusBanner({ connection, page, running, onRetry }) {
  if (connection === "unavailable") return (
    <div className="r-note r-note-high r-stack" role="alert">
      <p><strong>Redactron isn't responding.</strong> {userMessage("WORKER_UNAVAILABLE")}</p>
      <div><button type="button" className="r-button" onClick={onRetry}>Try again</button></div>
    </div>
  );
  // Phase 17: Chrome has not granted access to this tab (or withdrew it when the tab went to another website).
  if (page === "no-access" && !running) return (
    <p className="r-note r-note-warn" role="status"><strong>Redactron can't see this tab right now.</strong> {userMessage("NO_PAGE_ACCESS")}</p>
  );
  if (page === "unsupported" && !running) return (
    <p className="r-note r-note-warn" role="status"><strong>This page can't be guided.</strong> {userMessage("UNSUPPORTED_PAGE")}</p>
  );
  return null;
}
