// Phase 17: the diagnostics report holds allow-listed values only, so it is safe to paste into a public issue.
import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { diagnosticsReport, browserMajor } from "../popup-src/lib/diagnostics.js";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.7012.3 Safari/537.36";

describe("diagnostics report", () => {
  it("reports version, browser major version, state names and recent problem codes", () => {
    const text = diagnosticsReport({
      version: "1.0.0", userAgent: UA, connection: "ready", page: "no-access", running: true, awaitingDecision: true,
      detectionStatus: "fallback_rules_only", audit: { count: 3, valid: true },
      entries: [{ type: "error", code: "NO_PAGE_ACCESS" }, { type: "info", code: "SCAN_STARTED" }, { type: "warn", code: "AUDIT_WRITE_FAILED" }, { type: "error", code: "NO_PAGE_ACCESS" }]
    });
    expect(text).toContain("version: 1.0.0");
    expect(text).toContain("browser: Chrome 159");
    expect(text).toContain("page: no-access");
    expect(text).toContain("guide: waiting-for-approval");
    expect(text).toContain("audit: 3 receipts, chain intact");
    expect(text).toContain("recent problems: NO_PAGE_ACCESS, AUDIT_WRITE_FAILED");
    expect(text).not.toContain("SCAN_STARTED");
  });
  it("never carries a URL, page text, goal or value, whatever the inputs hold", () => {
    const hostile = "https://bank.example/acct?id=4111111111111111 alice@example.com";
    const text = diagnosticsReport({
      version: hostile, userAgent: hostile, connection: hostile, page: hostile, detectionStatus: hostile,
      audit: { count: hostile, valid: false },
      entries: [{ type: "error", code: hostile, text: hostile, detail: { EMAIL: 1 } }, { type: "error", code: "lower_case" }, { type: "error", text: hostile }]
    });
    for (const leak of ["https", "bank", "4111", "alice", "@", "lower_case", "EMAIL"]) expect(text).not.toContain(leak);
    expect(text).toContain("version: unknown");
    expect(text).toContain("browser: unknown");
    expect(text).toContain("connection: other");
    expect(text).toContain("recent problems: none");
  });
  it("names Edge and Opera by their own tokens and keeps the major version only", () => {
    expect(browserMajor(UA + " Edg/158.0.1.2")).toBe("Edge 158");
    expect(browserMajor(UA + " OPR/120.0.0.0")).toBe("Opera 120");
    expect(browserMajor("curl/8")).toBe("unknown");
  });
  it("is shown in Settings so the user sees what would be copied", async () => {
    const { default: SettingsPanel } = await import("../popup-src/components/SettingsPanel.jsx");
    const html = renderToStaticMarkup(React.createElement(SettingsPanel, { open: true, detectionStatus: "fallback_rules_only", governance: { audit: { valid: true, count: 0 } }, diagnostics: { version: "1.0.0", userAgent: UA, connection: "ready", page: "supported", entries: [] } }));
    expect(html).toContain("Copy diagnostics");
    expect(html).toContain("browser: Chrome 159");
    expect(html).toContain("recent problems: none");
  });
});
