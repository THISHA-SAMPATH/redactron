// Phase 15: accessibility checks on the REAL popup and side panel pages in Chromium. Only the extension APIs are
// stubbed (an init script); markup, styles, bundle and side-panel script are the shipped files. No axe-core: these
// checks are written out so each one is explicit and needs no extra dependency.
import { test, expect, chromium } from "@playwright/test";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PANEL = pathToFileURL(path.join(ROOT, "sidepanel/sidepanel.html")).href;
const POPUP = pathToFileURL(path.join(ROOT, "popup/popup.html")).href;

// A fake extension runtime: the side panel gets a port the test can push STATE into; the popup gets canned replies.
const STUB = () => {
  const sent = []; let onMessage = null;
  window.__sent = sent; window.__push = state => onMessage?.({ type: "STATE", ...state });
  window.chrome = {
    runtime: {
      id: "test", connect: () => ({ onMessage: { addListener: fn => { onMessage = fn; } }, onDisconnect: { addListener() {} }, postMessage: m => sent.push(m), disconnect() {} }),
      sendMessage: async m => { sent.push(m); if (m.type === "GET_AGENT_STATE") return window.__agentState || { running: false }; if (m.type === "GET_GOVERNANCE_STATUS") return { planner: "built-in", audit: { valid: true, count: 3 } }; if (m.type === "GET_DETECTION_STATUS") return { status: "fallback_rules_only" }; if (m.type === "SCAN_EXPOSURE") return { ok: true, count: 2, findings: [{ id: "a", area: "localStorage", entityCounts: { EMAIL: 1 } }, { id: "b", area: "sessionStorage", entityCounts: { PHONE: 1 } }] }; return { ok: true }; },
      onMessage: { addListener() {}, removeListener() {} },
    },
    // Phase 17: a tab Chrome has granted access to (after the icon click) has a readable URL; without one the popup
    // shows "No page access" instead of "Ready".
    tabs: { query: async () => [{ id: 1, windowId: 1, url: "https://example.test/" }], get: async () => ({ id: 1, windowId: 1, url: "https://example.test/" }) },
    windows: { getCurrent: async () => ({ id: 1 }) }, sidePanel: { open: async () => {} },
  };
};
const CONFIRM = { running: true, stepNumber: 2, goal: "type ‹your email address, hidden› into Note", protection: { goal: "email address (1)", page: "phone number (2)", pageScanned: true },
  pending: { kind: "confirm", sessionId: "s1", proposalId: "p1", requiresAcknowledgement: true, expiresAt: Date.now() + 600_000,
    summary: { action: "fill", label: "Note", valueText: "‹your email address, hidden›", risk: "ELEVATED", riskText: "Elevated risk", target: "https://example.test/submit", flags: { sensitiveValue: true } },
    policy: { rules: [{ id: "SENSITIVE_VALUE", text: "The value includes protected data from your goal." }, { id: "ELEVATED_RISK", text: "The page-side check rated this action as elevated risk." }] } }, last: null };

// Every interactive element must have a non-empty accessible name (label, aria-label/labelledby or text).
const unnamedControls = page => page.evaluate(() => [...document.querySelectorAll("button, input, textarea, select, summary, a[href]")]
  .filter(el => { const name = (el.getAttribute("aria-label") || [...(el.labels || [])].map(l => l.textContent).join(" ") || el.textContent || el.getAttribute("title") || "").trim(); return !name; })
  .map(el => el.outerHTML.slice(0, 80)));
const horizontalOverflow = page => page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);

let browser;
test.beforeAll(async () => { browser = await chromium.launch({ headless: true }); });
test.afterAll(async () => { await browser?.close(); });
async function open(url, { width = 360, height = 800, colorScheme = "light", reducedMotion = "no-preference", agentState = null } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme, reducedMotion });
  await context.addInitScript(STUB);
  if (agentState) await context.addInitScript(state => { window.__agentState = state; }, agentState);
  const page = await context.newPage(); await page.goto(url); return { page, context };
}

test("side panel: named controls, live regions, keyboard-only approval, word labels", async () => {
  const { page, context } = await open(PANEL);
  await page.evaluate(state => window.__push(state), CONFIRM);
  expect(await unnamedControls(page)).toEqual([]);
  await expect(page.locator("#status")).toHaveAttribute("role", "status");
  await expect(page.locator("#last")).toHaveAttribute("aria-live", "polite");
  await expect(page.locator("#status")).toHaveText("Guiding · step 2 · waiting for your approval");
  // The new request took focus, so a keyboard or screen-reader user lands on it.
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("pending-heading");
  // Keyboard only: Tab to the acknowledgement, Space to tick it, Tab to Approve, Enter to approve.
  for (let i = 0; i < 10 && await page.evaluate(() => document.activeElement?.id) !== "ack"; i++) await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await expect(page.locator("#ack")).toBeChecked();
  for (let i = 0; i < 4 && await page.evaluate(() => document.activeElement?.id) !== "approve"; i++) await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("approve");
  // The focused control shows a visible outline.
  expect(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle)).not.toBe("none");
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => window.__sent.filter(m => m.type === "DECIDE"))).toEqual([{ type: "DECIDE", sessionId: "s1", proposalId: "p1", approve: true, acknowledged: true }]);
  await expect(page.locator("#last")).toHaveText(/^Running: /); // a word, not only a colour
  await page.evaluate(() => window.__push({ running: false, pending: null, last: { kind: "blocked", code: "ACTION_BLOCKED", reason: "Submitting forms is not allowed.", ts: 1 } }));
  await expect(page.locator("#last")).toHaveText(/^Blocked: Submitting forms is not allowed\./);
  await context.close();
});

test("side panel and popup reflow without horizontal scrolling at 320 px and at 2x zoom, in both themes", async () => {
  for (const colorScheme of ["light", "dark"]) {
    const panel = await open(PANEL, { width: 320, colorScheme });
    await panel.page.evaluate(state => window.__push(state), CONFIRM);
    expect(await horizontalOverflow(panel.page), `panel 320 ${colorScheme}`).toBeLessThanOrEqual(0);
    await panel.page.evaluate(() => { document.documentElement.style.zoom = "2"; });
    expect(await horizontalOverflow(panel.page), `panel 320 zoom 2 ${colorScheme}`).toBeLessThanOrEqual(0);
    await panel.context.close();
  }
  // The toolbar popup has a fixed 360 px content width (Chrome sizes the popup window from its content, and a
  // viewport-relative width collapses it: Phase 11). Under browser zoom Chrome grows the popup window, up to its
  // 800 px cap, so at 2x the window is 720 px: modelled here. Above about 2.2x the popup would be clipped by Chrome's
  // cap; that limit is documented in docs/ACCESSIBILITY.md rather than hidden.
  const popup = await open(POPUP, { width: 720 });
  await expect(popup.page.locator("#goalInput")).toBeVisible();
  expect(await unnamedControls(popup.page)).toEqual([]);
  await popup.page.evaluate(() => { document.documentElement.style.zoom = "2"; });
  expect(await horizontalOverflow(popup.page), "popup zoom 2").toBeLessThanOrEqual(0);
  await popup.context.close();
});

test("popup: labelled goal field, status chip with a word, storage removal needs a second explicit step", async () => {
  const { page, context } = await open(POPUP);
  await expect(page.getByRole("textbox", { name: "What are you trying to do on this page?" })).toBeVisible();
  await expect(page.locator(".r-chip")).toHaveText("Ready"); // Phase 16: "Idle" became "Ready" (worker answered, nothing running)
  await expect(page.getByRole("log", { name: "Activity" })).toBeVisible();
  await page.getByRole("button", { name: "Check site storage" }).click();
  await expect(page.getByText("2 entries in this site's storage contain sensitive data: email address (1), phone number (1).")).toBeVisible();
  expect(await page.evaluate(() => window.__sent.some(m => m.type === "SCRUB_EXPOSURE"))).toBe(false);
  await page.getByRole("button", { name: "Review removal…" }).click();
  await expect(page.getByText("1 in local storage, 1 in session storage. The site may sign you out, forget settings or lose unsaved work. This cannot be undone.")).toBeVisible();
  // Cancel is focused first, so Enter on arrival does not delete anything.
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Cancel");
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => window.__sent.some(m => m.type === "SCRUB_EXPOSURE"))).toBe(false);
  await page.getByRole("button", { name: "Review removal…" }).click();
  await page.getByRole("button", { name: "Remove 2 entries" }).click();
  expect(await page.evaluate(() => window.__sent.filter(m => m.type === "SCRUB_EXPOSURE").map(m => m.ids))).toEqual([["a", "b"]]);
  expect(await unnamedControls(page)).toEqual([]);
  await context.close();
});

// Phase 25: a paused task is shown in the popup (step numbers only) with a way to the side panel; malformed numbers are
// not shown at all.
test("popup: a paused task is not shown as idle; only well-formed step numbers are shown", async () => {
  const { page, context } = await open(POPUP, { agentState: { running: false, pausedTask: { step: 3, total: 4 } } });
  await expect(page.getByText("A task is paused at step 3 of 4. Resume or stop it in the side panel; starting a new goal replaces it.")).toBeVisible();
  await expect(page.getByRole("button", { name: "open side panel" })).toBeVisible();
  await expect(page.locator(".r-chip")).toHaveText("Task paused");
  expect(await unnamedControls(page)).toEqual([]);
  await context.close();
  const bad = await open(POPUP, { agentState: { running: false, pausedTask: { step: "<b>x</b>", total: 99 } } });
  await expect(bad.page.locator(".r-chip")).toHaveText("Ready");
  await expect(bad.page.getByText(/A task is paused/)).toHaveCount(0);
  await bad.context.close();
});

test("reduced motion: the only animation (the busy spinner) is switched off", async () => {
  const { page, context } = await open(POPUP, { reducedMotion: "reduce" });
  const spinner = await page.evaluate(() => { const el = document.createElement("span"); el.className = "spin"; document.body.appendChild(el); const s = getComputedStyle(el); return { name: s.animationName, duration: s.animationDuration }; });
  expect(spinner.name === "none" || spinner.duration === "0s").toBe(true);
  await context.close();
});
