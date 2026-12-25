import React from "react";
import { Play, Square, Loader2 } from "lucide-react";

export default function GoalPanel({ goal, setGoal, running, starting=false, blocked=false, awaitingDecision=false, pausedTask=null, onStart, onOpenPanel, onStop }) {
  return (
    <section className="r-stack" aria-labelledby="goalLabel">
      <label id="goalLabel" className="field-label" htmlFor="goalInput">What are you trying to do on this page?</label>
      <textarea
        id="goalInput"
        className="text-input"
        rows={2}
        placeholder="e.g. create a new storage bucket"
        value={goal}
        onChange={(e) => setGoal(e.target.value)}
        disabled={running}
        aria-describedby="goalHelp"
      />
      <p id="goalHelp" className="r-hint">Sensitive values you type here (emails, card numbers, keys) are hidden before planning and only entered on the page after you approve.</p>
      <div className="r-row">
        <button type="button" className="r-button r-primary" disabled={running || blocked || !goal.trim()} aria-busy={starting} onClick={onStart}>
          {running ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
          {starting ? "Starting…" : running ? "Guiding…" : "Start guiding"}
        </button>
        <button type="button" className="r-button" disabled={!running} aria-label="Stop guiding" onClick={onStop}>
          <Square size={13} aria-hidden="true" />
          Stop
        </button>
        {running && <button type="button" className="r-button r-quiet" onClick={() => onOpenPanel?.()}>open approval side panel</button>}
      </div>
      {!running && pausedTask && (
        <div className="r-note r-note-warn" role="status">
          <p>A task is paused at step {pausedTask.step} of {pausedTask.total}. Resume or stop it in the side panel; starting a new goal replaces it.</p>
          <button type="button" className="r-button r-quiet" onClick={() => onOpenPanel?.()}>open side panel</button>
        </div>
      )}
      {running && awaitingDecision && <p className="r-note r-note-warn" role="status">An action is waiting for your approval in the side panel.</p>}
      {running && !starting && !awaitingDecision && <p className="r-hint" role="status">Guide running. Redactron is reading the page and will ask in the side panel before it does anything.</p>}
      <details className="how-it-works">
        <summary>how guiding works</summary>
        <ol className="r-hint">
          <li>Describe what you want to do, then press <strong>Start guiding</strong>.</li>
          <li>Redactron finds one control at a time on this page and asks you in the side panel.</li>
          <li>Nothing happens on the page until you press <strong>Approve</strong>. Each approval covers one action.</li>
          <li>Redactron never submits forms. Stop at any time: <strong>Stop</strong> here, <strong>Stop guide</strong> in the side panel or on the page.</li>
        </ol>
      </details>
    </section>
  );
}
