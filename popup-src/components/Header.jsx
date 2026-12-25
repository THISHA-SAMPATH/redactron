import React from "react";
import { Settings } from "lucide-react";

// Phase 15: restrained header. The status chip's word carries the state; colour only repeats it.
// Phase 16: the chip also says whether Redactron itself is reachable: "Connecting…" until the worker first answers,
// then "Ready", or "Not connected" (with the reason in the banner below), never a state it has not confirmed.
// Phase 17: "Ready" also requires this tab to be usable. Without page access, or on a page Redactron cannot run on,
// the chip says so (the banner below explains), because "Ready" there was a promise the next click broke.
export default function Header({ settingsOpen, onToggleSettings, running, awaitingDecision, detectionStatus, connection = "ready", page = "supported", paused = false }) {
  const engine = detectionStatus === "ready" ? "rules + local model" : "rules only";
  const idle = paused ? ["Task paused", " r-chip-attention"] : page === "no-access" ? ["No page access", " r-chip-attention"] : page === "unsupported" ? ["Not available here", ""] : ["Ready", ""];
  const status = connection === "unavailable" ? "Not connected" : connection === "checking" ? "Connecting…" : running ? (awaitingDecision ? "Needs approval" : "Guiding") : idle[0];
  const tone = connection === "unavailable" ? " r-chip-high" : connection === "checking" ? "" : running ? (awaitingDecision ? " r-chip-attention" : " r-chip-active") : idle[1];
  return (
    <header className="app-header">
      <div className="r-brand">
        <img src="../icons/icon48.png" alt="" />
        <div>
          <h1 className="r-wordmark">Redactron</h1>
          <p className="r-hint">On this device · detection: {engine}</p>
        </div>
      </div>
      <div className="r-row header-right">
        <span className={`r-chip${tone}`} role="status">{status}</span>
        <button
          type="button"
          className="r-button icon-button"
          onClick={onToggleSettings}
          aria-label={settingsOpen ? "Close settings and privacy" : "Open settings and privacy"}
          aria-expanded={settingsOpen}
          aria-controls="settingsPanel"
        >
          <Settings size={16} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
