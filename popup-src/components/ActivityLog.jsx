import React from "react";
import { Info, MousePointerClick, EyeOff, CheckCircle2, AlertTriangle, XCircle } from "lucide-react";

const ICONS = { info: Info, step: MousePointerClick, redaction: EyeOff, success: CheckCircle2, warn: AlertTriangle, error: XCircle };
// Each entry starts with a word, so its kind never depends on colour or the icon alone.
const KIND = { info: "Info", step: "Step", redaction: "Hidden", success: "Done", warn: "Warning", error: "Problem" };

export default function ActivityLog({ entries, redactedCount, audit }) {
  return (
    <section className="r-stack" aria-labelledby="activityHeading">
      <div className="r-row log-header">
        <h2 id="activityHeading">Activity</h2>
        <span className="r-hint">{redactedCount} hidden on the last page read · receipts {audit?.count || 0}{audit?.valid ? "" : " (check failed, see settings)"}</span>
      </div>
      <ol className="log" role="log" aria-live="polite" aria-label="Activity">
        {entries.length === 0 && <li className="r-hint log-empty">No activity yet.</li>}
        {entries.map((entry) => {
          const Icon = ICONS[entry.type] || Info;
          return (
            <li key={entry.id} className={`log-entry log-entry-${entry.type in KIND ? entry.type : "info"}`}>
              <Icon size={14} className="log-icon" aria-hidden="true" />
              <span><strong className="log-kind">{KIND[entry.type] || "Info"}:</strong> {entry.text}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
