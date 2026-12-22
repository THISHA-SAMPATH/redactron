import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Info, MousePointerClick, EyeOff, CheckCircle2, AlertTriangle, XCircle } from "lucide-react";
import MarkerStrip from "./MarkerStrip.jsx";
import { seededRange } from "../lib/seed.js";

const ICONS = {
  info: Info,
  step: MousePointerClick,
  redaction: EyeOff,
  success: CheckCircle2,
  warn: AlertTriangle,
  error: XCircle,
};

function RedactCounter({ count }) {
  return (
    <span className="redact-count">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={count}
          className="redact-count-num"
          initial={{ y: -8, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 8, opacity: 0 }}
          transition={{ type: "spring", stiffness: 500, damping: 30 }}
        >
          {count}
        </motion.span>
      </AnimatePresence>
      &nbsp;redacted
    </span>
  );
}

export default function ActivityLog({ entries, redactedCount, audit, onChooseCandidate }) {
  return (
    <section className="log-section">
      <div className="log-header">
        <span className="log-header-label">activity</span>
        <RedactCounter count={redactedCount} />
      </div>
      <p className="hint">Audit receipts on this device: {audit?.count || 0} · {audit?.valid ? "intact" : "check failed, see settings"}</p>

      <div className="log" role="log" aria-live="polite" aria-label="Activity">
        <AnimatePresence initial={false}>
          {entries.length === 0 && (
            <motion.div
              key="empty"
              className="log-empty"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              no activity yet.
            </motion.div>
          )}
          {entries.map((entry) => {
            const Icon = ICONS[entry.type] || Info;
            const tilt = seededRange(entry.id, -0.9, 0.9);
            return (
              <motion.div
                key={entry.id}
                className={`log-entry torn-card log-entry-${entry.type}`}
                layout
                style={{ "--tilt": `${tilt}deg` }}
                initial={{ opacity: 0, x: -10, y: -4, rotate: tilt * 3, height: 0 }}
                animate={{ opacity: 1, x: 0, y: 0, rotate: tilt, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ type: "spring", stiffness: 380, damping: 30 }}
              >
                {entry.type === "redaction" ? (
                  <MarkerStrip seed={entry.id} />
                ) : (
                  <span className="log-prefix" aria-hidden="true">&gt;</span>
                )}
                <Icon size={12.5} className="log-icon" aria-hidden="true" />
                <span className="sr-only">{({info:"Info",step:"Step",redaction:"Redacted",success:"Done",warn:"Warning",error:"Problem"})[entry.type] || "Info"}: </span>
                <span className="log-text">{entry.text}</span>
                {entry.candidates?.map(candidate=><button key={`${entry.id}-${candidate.rid}`} className="activity-candidate" onClick={()=>onChooseCandidate?.(entry.sessionId,candidate.rid)}>{candidate.label}</button>)}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </section>
  );
}
