import React from "react";
import { Settings } from "lucide-react";

// Phase 15: restrained header. The status chip's word carries the state; colour only repeats it.
export default function Header({ settingsOpen, onToggleSettings, running, awaitingDecision, detectionStatus }) {
  const engine = detectionStatus === "ready" ? "rules + local model" : "rules only";
  const status = running ? (awaitingDecision ? "Needs approval" : "Guiding") : "Idle";
  const tone = running ? (awaitingDecision ? " r-chip-attention" : " r-chip-active") : "";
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
