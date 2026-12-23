// Phase 10: keep the declared minimum Chrome version honest.
// minimum_chrome_version is 116 because chrome.sidePanel.open() (the "open approval side panel" flow) and
// chrome.runtime.getContexts() first shipped in Chrome 116. Anything newer that the runtime code starts to use
// must either raise the minimum or be feature-detected; this test fails until one of those happens.
// Only Chrome 159 (Stable), Chromium 160 and Edge 159 are actually tested (docs/compatibility/README.md).
import { describe, expect, it } from "vitest";
import { workerSource } from "./workerSource.js";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const source = path => readFile(new URL(path, root), "utf8");
const RUNTIME = ["src/background.js", "src/background/migration.js", "src/background/pageScripts.js", "src/background/offscreenHost.js", "src/background/format.js", "src/content.js", "src/actionGrounder.js", "src/pageStateExtractor.js", "src/redaction.js", "src/tokenVault.js", "src/exposureScanner.js", "src/agentLoop.js", "src/actionPolicy.js", "src/confirmationBroker.js", "src/capabilityBroker.js", "src/auditLedger.js", "src/guidingSession.js", "src/semanticFallback.js", "src/userMessages.js", "src/pageAccess.js", "src/nerHost.js", "src/nerRelease.js", "sidepanel/sidepanel.js", "popup/popup.bundle.js"];

// Feature -> first Chrome version. Only features newer than 116 are listed.
const NEWER_THAN_116 = {
  "Object.groupBy": 117, "Map.groupBy": 117, "Promise.withResolvers": 119, "Array.fromAsync": 121,
  ".isSubsetOf(": 122, ".symmetricDifference(": 122, "Iterator.from(": 122, "RegExp.escape": 136, "Promise.try": 128,
  "Float16Array": 135, "Error.isError": 134, "Math.sumPrecise": 999,
  "chrome.sidePanel.close": 141, "chrome.sidePanel.getLayout": 140, "chrome.action.openPopup": 127, "chrome.userScripts": 120,
};

describe("browser compatibility contract", () => {
  it("declares Chrome 116 as the minimum and keeps the permission set unchanged", async () => {
    const manifest = JSON.parse(await source("manifest.json"));
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.minimum_chrome_version).toBe("116");
    expect([...manifest.permissions].sort()).toEqual(["activeTab", "scripting", "sidePanel", "storage"]); // Phase 15: offscreen removed (rules-only)
    expect(manifest.host_permissions).toBeUndefined(); // test harnesses add 127.0.0.1 only to their temp copies
    expect(manifest.optional_host_permissions).toBeUndefined(); // Phase 13 close-out: the model download (Hugging Face) was removed
  });

  it("runtime code uses no API or language feature newer than the declared minimum", async () => {
    const found = [];
    for (const file of RUNTIME) {
      const code = await source(file);
      for (const [feature, version] of Object.entries(NEWER_THAN_116)) if (code.includes(feature)) found.push(`${file}: ${feature} (Chrome ${version})`);
    }
    expect(found).toEqual([]);
  });

  it("APIs that need 116 are used, so the minimum is not set lower by mistake", async () => {
    const background = await workerSource(), app = await source("popup-src/App.jsx");
    expect(background).toContain("chrome.runtime.getContexts");
    expect(app).toContain("chrome.sidePanel.open");
    // ...and both are feature-detected, so an older browser fails safely rather than crashing.
    expect(background.replace(/\s+/g, "")).toContain("chrome.runtime.getContexts?");
    expect(app).toContain("!chrome.sidePanel?.open");
  });
});
