// Phase 22: faults found by the full repository scan. Each test reproduces the fault on the code before the fix.
import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { control, boot, drive, start, settle, waitFor } from "./fixtures/taskWorld.js";

const O = "https://site.test", c = control(O);
const root = new URL("../", import.meta.url);
const source = path => readFile(new URL(path, root), "utf8");

describe("Resume", { timeout: 20000 }, () => {
  it("two Resume presses in a row start one session, not two loops on one tab", async () => {
    const world = await boot({ start: `${O}/`, pages: {
      "/": { title: "Home", headings: ["Home"], elements: [c("r1", "link", "Settings", { go: "/settings" })] },
      "/settings": { title: "Settings", headings: ["Settings"], elements: [c("r2", "link", "Security", { go: "/s" })] },
      "/s": { title: "Security", headings: ["Security"], elements: [] }
    } });
    const { panel } = await start(world, "open settings, then security");
    await drive(world, panel, { decide: () => false });
    expect(panel.last().task.state).toBe("PAUSED");
    const begun = new Set(), send = world.chrome.tabs.sendMessage;
    world.chrome.tabs.sendMessage = async (id, m) => { if (m.type === "BEGIN_SESSION") begun.add(m.sessionId); return send(id, m); };
    panel.send({ type: "RESUME" }); panel.send({ type: "RESUME" });
    await waitFor(() => panel.last()?.running, "running"); await settle(); await settle();
    expect(begun.size).toBe(1);
  });

  it("a resumed step that types a value from the goal is not offered for approval: the value is gone, and it says so", async () => {
    const world = await boot({ start: `${O}/`, pages: {
      "/": { title: "Contact", headings: ["Contact"], elements: [c("r1", "textbox", "Email", { type: "email" }), c("r2", "link", "Settings", { go: "/settings" })] },
      "/settings": { title: "Settings", headings: ["Settings"], elements: [] }
    } });
    const { panel } = await start(world, "type alice@example.test into Email, then open settings");
    await waitFor(() => panel.last()?.pending, "first approval");
    panel.send({ type: "PAUSE" }); await settle();
    expect(panel.last().task.state).toBe("PAUSED");
    const asked = panel.posted.length;
    panel.send({ type: "RESUME" });
    await waitFor(() => panel.last()?.task?.state === "FAILED", "failed");
    const final = panel.last();
    expect(final.last.code).toBe("GOAL_VALUE_FORGOTTEN");
    expect(panel.posted.slice(asked).some(s => s.pending)).toBe(false); // no approval that could never run
    expect(world.log.fills).toEqual([]);
    expect(JSON.stringify(panel.posted)).not.toContain("alice@example.test");
  });
});

describe("storage exposure removal", () => {
  async function loadContent(storage) {
    let listener; const window = { Redactron: {}, ...storage };
    const fakeDocument = { documentElement: { appendChild() {} }, createElement: () => ({ style: {}, appendChild() {}, addEventListener() {}, setAttribute() {}, remove() {}, attachShadow: () => ({ appendChild() {}, querySelectorAll: () => [] }) }) };
    const ctx = { window, document: fakeDocument, location: { href: `${O}/` }, crypto: globalThis.crypto, URL, Map, Set, Array, Object, JSON, String, innerHeight: 600, innerWidth: 800, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
      chrome: { runtime: { id: "ext", onMessage: { addListener: fn => { listener = fn; } }, sendMessage: async () => ({}), connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }) } },
      addEventListener() {}, MutationObserver: function () {}, setInterval, clearInterval, setTimeout, clearTimeout };
    for (const file of ["src/redaction.js", "src/tokenVault.js", "src/exposureScanner.js", "src/actionGrounder.js", "src/content.js"]) runInNewContext(await source(file), ctx);
    return message => new Promise(resolve => { listener(message, { id: "ext" }, resolve); });
  }
  const store = entries => { const map = new Map(Object.entries(entries)); return { get length() { return map.size; }, key: i => [...map.keys()][i] ?? null, getItem: k => (map.has(k) ? map.get(k) : null), removeItem: k => map.delete(k), map }; };

  it("refuses IDs from an earlier document's scan instead of reporting 'removed 0' as success", async () => {
    const local = store({ profile: "alice@example.test" });
    const first = await loadContent({ localStorage: local, sessionStorage: store({}) });
    const scan = await first({ type: "SCAN_EXPOSURE" });
    expect(scan.count).toBe(1);
    // The page reloaded: a fresh content script that never scanned receives the old IDs.
    const reloaded = await loadContent({ localStorage: local, sessionStorage: store({}) });
    await expect(reloaded({ type: "SCRUB_EXPOSURE", ids: scan.findings.map(f => f.id) })).resolves.toEqual({ ok: false, code: "EXPOSURE_SCAN_STALE" });
    expect(local.map.has("profile")).toBe(true);
    // Same document, same scan: removed as before.
    await expect(first({ type: "SCRUB_EXPOSURE", ids: scan.findings.map(f => f.id) })).resolves.toEqual({ ok: true, removed: 1 });
    expect(local.map.has("profile")).toBe(false);
    await expect(first({ type: "SCRUB_EXPOSURE", ids: [] })).resolves.toMatchObject({ ok: false, code: "EXPOSURE_SCAN_STALE" });
  });
});
