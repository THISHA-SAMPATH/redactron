import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ShieldCheck } from "lucide-react";

export default function SettingsPanel({ open }) {
  return (
    <AnimatePresence initial={false}>
      {open && <motion.section className="settings-panel" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: "spring", stiffness: 380, damping: 38 }}>
        <div className="settings-inner">
          <span className="field-label">privacy boundary</span>
          <p className="hint"><ShieldCheck size={14} /> Page scans stay on this device. No cloud providers or API keys are configured.</p>
          <p className="hint">Local agent inference is not ready. Agent runs stop safely until a local model is available.</p>
        </div>
      </motion.section>}
    </AnimatePresence>
  );
}
