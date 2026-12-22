import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Play, Square, ScanEye, Loader2 } from "lucide-react";
import DoodleArrow from "./DoodleArrow.jsx";

export default function GoalPanel({ goal, setGoal, running, awaitingDecision=false, onStart, onOpenPanel, onStop, onScan, scanning, onScanExposure, onScrubExposure, exposureFindings=[] }) {
  const showDoodle = !goal.trim() && !running;

  return (
    <section className="goal-section">
      <label className="field-label" htmlFor="goalInput">
        what are you trying to do on this page?
      </label>

      <div className="goal-input-wrap">
        <AnimatePresence>
          {showDoodle && (
            <motion.div className="goal-doodle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} aria-hidden="true">
              <span className="doodle-label">type here</span>
              <DoodleArrow />
            </motion.div>
          )}
        </AnimatePresence>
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
      </div>
      <p id="goalHelp" className="hint">Sensitive values you type here (emails, card numbers, keys) are hidden before planning and only entered on the page after you approve.</p>
      <details className="how-it-works">
        <summary>how guiding works</summary>
        <ol>
          <li>Describe what you want to do, then press <strong>start guiding</strong>.</li>
          <li>Redactron finds one control at a time on this page and asks you in the side panel.</li>
          <li>Nothing happens on the page until you press <strong>Approve</strong>. Each approval covers one action.</li>
          <li>Stop at any time: <strong>stop</strong> here, <strong>Stop guide</strong> in the side panel or on the page.</li>
        </ol>
      </details>

      <div className="btn-row">
        <motion.button
          className="btn btn-primary"
          disabled={running || !goal.trim()}
          aria-busy={running}
          onClick={onStart}
          whileTap={{ scale: 0.96 }}
          whileHover={!running && goal.trim() ? { y: -1 } : {}}
          transition={{ type: "spring", stiffness: 400, damping: 20 }}
        >
          <span className="btn-inline">
            {running ? <Loader2 size={13} className="spin" aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
            {running ? "guiding…" : "start guiding"}
          </span>
        </motion.button>
        <motion.button
          className="btn btn-secondary"
          disabled={!running}
          aria-label="stop guiding"
          onClick={onStop}
          whileTap={{ scale: 0.96 }}
          transition={{ type: "spring", stiffness: 400, damping: 20 }}
        >
          <span className="btn-inline">
            <Square size={12} aria-hidden="true" />
            stop
          </span>
        </motion.button>
      </div>

      {running && awaitingDecision && <p className="hint hint-attention" role="status">An action is waiting for your approval in the side panel.</p>}
      {running && <button className="btn btn-ghost" onClick={() => onOpenPanel?.()}>open approval side panel</button>}
      <motion.button
        className="btn btn-ghost"
        onClick={onScan}
        whileTap={{ scale: 0.98 }}
        transition={{ type: "spring", stiffness: 400, damping: 20 }}
      >
        <span className="btn-inline">
          {scanning ? <Loader2 size={13} className="spin" aria-hidden="true" /> : <ScanEye size={13} aria-hidden="true" />}
          {scanning ? "checking page…" : "check what Redactron would read here"}
        </span>
      </motion.button>
      <div className="btn-row">
        <button className="btn btn-ghost" onClick={onScanExposure}>check this site's stored data{exposureFindings.length ? ` (${exposureFindings.length} found)` : ""}</button>
        {exposureFindings.length>0 && <button className="btn btn-secondary" onClick={onScrubExposure}>remove {exposureFindings.length} exposed {exposureFindings.length === 1 ? "entry" : "entries"}</button>}
      </div>
    </section>
  );
}
