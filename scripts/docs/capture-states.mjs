// Phase 15: capture every UI state of the REAL extension in Google Chrome (or Chromium) for review: popup and the
// native side panel, light and dark, narrow width, 2x zoom and keyboard focus. Nothing is staged: each image is the
// real UI after a real flow on the synthetic fixture tests/e2e/states-fixture.html (all values are fake).
// Writes docs/images/states/*.png and docs/images/states/manifest.json (what each image shows and how it was made).
//
// Usage: npm run build && node scripts/docs/capture-states.mjs [--browser=chrome|chromium] [--expiry]
//   --expiry also captures the expired-request state by waiting out the real 10-minute approval TTL.
// Test-only change, as in the native checks: the temp copy gets host_permissions for http://127.0.0.1/* because
// automation cannot grant activeTab (docs/compatibility/README.md). Light theme is forced over CDP unless a shot says dark.
import { chromium } from "@playwright/test";
import { connectBrowser } from "../native/cdp.mjs";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os"; import path from "node:path"; import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)).replace(/[\\/]$/, "");
const OUT = path.join(ROOT, "docs", "images", "states");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const BROWSER = (process.argv.find(a => a.startsWith("--browser=")) || "--browser=chrome").split("=")[1];
const WITH_EXPIRY = process.argv.includes("--expiry");
const fixture = await readFile(`${ROOT}/tests/e2e/states-fixture.html`);
const server = createServer((q, r) => { r.writeHead(200, { "content-type": "text/html" }); r.end(fixture); });
await new Promise(r => server.listen(0, "127.0.0.1", r));
// Served as http://states.test (mapped to 127.0.0.1 by --host-resolver-rules), so link and form destinations hold
// no IP address that detection would count.
const base = `http://states.test:${server.address().port}`;
const dir = await mkdtemp(path.join(tmpdir(), "rx-states-")); const ext = path.join(dir, "ext"), profile = path.join(dir, "profile");
await mkdir(ext, { recursive: true }); await mkdir(OUT, { recursive: true });
for (const n of ["manifest.json", "popup", "sidepanel", "ui", "src", "dist", "models", "icons"]) await cp(path.join(ROOT, n), path.join(ext, n), { recursive: true }).catch(() => {});
const m = JSON.parse(await readFile(path.join(ext, "manifest.json"), "utf8")); m.host_permissions = ["http://states.test/*"]; await writeFile(path.join(ext, "manifest.json"), JSON.stringify(m));
const branded = BROWSER !== "chromium";
const ctx = branded
  ? await chromium.launchPersistentContext(profile, { channel: BROWSER, headless: false, viewport: { width: 1100, height: 700 }, ignoreDefaultArgs: ["--disable-extensions"], args: ["--enable-unsafe-extension-debugging", "--remote-debugging-port=0", "--host-resolver-rules=MAP states.test 127.0.0.1"] })
  : await chromium.launchPersistentContext(profile, { channel: "chromium", headless: false, viewport: { width: 1100, height: 700 }, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--remote-debugging-port=0", "--host-resolver-rules=MAP states.test 127.0.0.1"] });
if (branded) await (await ctx.browser().newBrowserCDPSession()).send("Extensions.loadUnpacked", { path: ext });
const cdp = await connectBrowser(profile);
const getSw = async () => ctx.serviceWorkers().find(w => w.url().includes("background.js")) || ctx.waitForEvent("serviceworker", { timeout: 10000 });
const findTarget = async (pred, ms = 8000) => { for (let t = 0; t < ms; t += 150) { const x = (await cdp.targets()).find(pred); if (x) return x; await sleep(150); } return null; };
const records = [];
const setTheme = (s, value) => cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }] }, s);
const shot = async (session, name, shows, how) => {
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, session);
  await writeFile(path.join(OUT, name), Buffer.from(data, "base64")); records.push({ file: `docs/images/states/${name}`, shows, how }); console.log(`wrote ${name}`);
};
const text = (s, sel) => cdp.evaluate(s, `document.querySelector(${JSON.stringify(sel)})?.innerText||""`);
const waitFor = async (s, expr, ms = 15000) => { for (let t = 0; t < ms; t += 200) { if (await cdp.evaluate(s, expr)) return true; await sleep(200); } return false; };
const clickButton = async (s, re) => { const ok = await cdp.evaluate(s, `(()=>{const b=[...document.querySelectorAll("button")].find(b=>${re}.test(b.textContent)&&!b.disabled);if(!b)return false;document.querySelectorAll("[data-shot]").forEach(n=>n.removeAttribute("data-shot"));b.setAttribute("data-shot","1");return true;})()`); if (!ok) throw new Error(`no enabled button ${re}`); await cdp.clickSelector(s, `[data-shot="1"]`); };
async function openPopup() { const sw = await getSw(); await ctx.pages().find(p => p.url().includes("states.test"))?.bringToFront(); await sleep(300); await sw.evaluate(() => chrome.action.openPopup()); const t = await findTarget(x => x.url.includes("/popup/popup.html")); const s = await cdp.attach(t.targetId); await setTheme(s, "light"); await waitFor(s, `!!document.querySelector("#goalInput")`); await sleep(400); return s; }
async function closePopup() { const t = (await cdp.targets()).find(x => x.url.includes("/popup/popup.html")); if (t) await cdp.send("Target.closeTarget", { targetId: t.targetId }).catch(() => {}); await sleep(300); }
let panel = null;
async function startGuide(goal) {
  const pop = await openPopup();
  await cdp.clickSelector(pop, "#goalInput"); await cdp.send("Input.insertText", { text: goal }, pop); await sleep(200);
  await clickButton(pop, "/start guiding/i");
  if (!panel) { const t = await findTarget(x => x.url.includes("/sidepanel/sidepanel.html")); panel = await cdp.attach(t.targetId); await setTheme(panel, "light"); }
  return pop;
}
const pendingShown = () => waitFor(panel, `!document.querySelector("#pending").hidden`);
async function stopIfRunning() { if (panel && await cdp.evaluate(panel, `!document.querySelector("#stop").disabled`)) { await cdp.clickSelector(panel, "#stop"); await waitFor(panel, `document.querySelector("#stop").disabled`); } await sleep(500); }

try {
  const page = ctx.pages()[0] || await ctx.newPage();
  await page.goto(`${base}/states.html`); await page.bringToFront(); await sleep(500);
  await page.evaluate(() => { localStorage.setItem("profile-cache", "contact demo.user@example.test, phone +1 415 555 0134"); localStorage.setItem("theme", "light"); });

  // Popup: initial, detection, storage check and its confirmation step, settings, dark.
  let pop = await openPopup();
  await shot(pop, "popup-initial.png", "Popup before anything happens: goal field, page tools, empty activity.", "Opened with chrome.action.openPopup() on the fixture page.");
  await setTheme(pop, "dark"); await sleep(300);
  await shot(pop, "popup-initial-dark.png", "Same, dark theme.", "prefers-color-scheme: dark emulated over CDP.");
  await setTheme(pop, "light");
  await clickButton(pop, "/^check this page$/i"); await waitFor(pop, `/Hidden:/.test(document.querySelector(".log")?.innerText||"")`);
  await shot(pop, "popup-detection.png", "Detection result after 'Check this page' (counts by type; the page is not changed).", "Real click on 'Check this page'.");
  await clickButton(pop, "/check site storage/i"); await waitFor(pop, `/Review removal/.test(document.body.innerText)`);
  await clickButton(pop, "/review removal/i"); await sleep(300);
  await shot(pop, "popup-storage-confirm.png", "Destructive storage removal asks first and states what it deletes and what it can break.", "Fixture seeded one localStorage entry with fake contact data; 'Check site storage' then 'Review removal…'.");
  await clickButton(pop, "/^cancel$/i"); await sleep(200);
  await cdp.clickSelector(pop, `button[aria-controls="settingsPanel"]`); await sleep(400);
  await shot(pop, "popup-settings.png", "Settings: privacy, permissions, detection, planner, audit receipts.", "Settings toggle pressed.");
  await closePopup();

  // Side panel: pending approval (with acknowledgement and protection counts), keyboard focus, narrow, zoom, dark.
  pop = await startGuide("type demo.user@example.test into Note");
  if (!await pendingShown()) throw new Error("no approval request appeared");
  await sleep(400); await closePopup(); pop = await openPopup(); await sleep(500);
  await shot(pop, "popup-active.png", "Popup while a guide waits for approval: status chip says 'Needs approval'.", "Guide started from the popup; the request is pending in the side panel.");
  await closePopup();
  await shot(panel, "sidepanel-approval.png", "Pending approval: action, value shown as its kind only, risk, what to check, acknowledgement, countdown, and what was hidden.", "Goal holds a fake email; the planner chose the Note field.");
  await cdp.evaluate(panel, `document.querySelector("#pending-heading")?.focus()`);
  for (let i = 0; i < 12 && !(await cdp.evaluate(panel, `document.activeElement?.id==="ack"`)); i++) { await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 }, panel); await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 }, panel); await sleep(80); }
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", text: " ", windowsVirtualKeyCode: 32 }, panel); await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 }, panel);
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 }, panel); await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 }, panel);
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 }, panel); await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 }, panel);
  await sleep(200);
  const focused = await cdp.evaluate(panel, `document.activeElement?.textContent||document.activeElement?.id||""`);
  await shot(panel, "sidepanel-keyboard.png", `Keyboard only: acknowledgement ticked with Space, focus moved with Tab (focused: ${JSON.stringify(focused)}).`, "Input.dispatchKeyEvent Tab/Space; no mouse.");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 700, deviceScaleFactor: 1, mobile: false }, panel); await sleep(300);
  await shot(panel, "sidepanel-narrow-320.png", "Pending approval at 320 CSS px wide.", "Emulation.setDeviceMetricsOverride width 320.");
  await cdp.send("Emulation.clearDeviceMetricsOverride", {}, panel);
  await cdp.evaluate(panel, `document.documentElement.style.zoom="2"`); await sleep(300);
  await shot(panel, "sidepanel-zoom-200.png", "Pending approval with 2x zoom (content reflows into half the width, like 200% browser zoom).", "CSS zoom: 2 on <html>; browser zoom itself cannot be set over CDP.");
  await cdp.evaluate(panel, `document.documentElement.style.zoom=""`);
  await setTheme(panel, "dark"); await sleep(300);
  await shot(panel, "sidepanel-approval-dark.png", "Pending approval, dark theme.", "prefers-color-scheme: dark emulated over CDP.");
  await setTheme(panel, "light");
  if (!await cdp.evaluate(panel, `document.querySelector("#ack")?.checked`) && await cdp.evaluate(panel, `!!document.querySelector("#ack")`)) await cdp.clickSelector(panel, "#ack");
  await cdp.clickSelector(panel, "#approve");
  await waitFor(panel, `/^Done:/.test(document.querySelector("#last").textContent)`);
  await sleep(800);
  await shot(panel, "sidepanel-done.png", "After approval: 'Done' only once the page confirmed the action.", "Approve pressed (real click).");
  await stopIfRunning();
  await shot(panel, "sidepanel-stopped.png", "Guide stopped by the user.", "'Stop guide' pressed.");

  // Rejection.
  await startGuide("click Continue"); await pendingShown(); await sleep(300);
  await clickButton(panel, "/^decline$/i"); await waitFor(panel, `/^Declined:/.test(document.querySelector("#last").textContent)`); await sleep(300);
  await shot(panel, "sidepanel-declined.png", "Declined: nothing ran on the page.", "Decline pressed.");
  await stopIfRunning();

  // Blocked: the planner's target submits a form, so the policy blocks it before any approval is possible.
  await startGuide("click Send message");
  await waitFor(panel, `/^(Blocked|Not done):/.test(document.querySelector("#last").textContent)||!document.querySelector("#pending").hidden`); await sleep(500);
  await shot(panel, "sidepanel-blocked.png", `Form submission: ${JSON.stringify(await text(panel, "#last"))}`, "Goal names the form's submit button.");
  await stopIfRunning();

  // Recovery: Chrome stops the service worker while a request waits; the panel reconnects and shows the real state.
  await startGuide("click Continue"); await pendingShown(); await sleep(300);
  const pageTarget = (await cdp.targets()).find(x => x.url.startsWith(base)); const pageS = await cdp.attach(pageTarget.targetId);
  await cdp.send("ServiceWorker.enable", {}, pageS).catch(() => {}); await cdp.send("ServiceWorker.stopAllWorkers", {}, pageS).catch(() => {});
  await sleep(150);
  await shot(panel, "sidepanel-reconnecting.png", `Right after the service worker was stopped: ${JSON.stringify(await text(panel, "#status"))}`, "ServiceWorker.stopAllWorkers over CDP.");
  await waitFor(panel, `!/Reconnecting|Connecting/.test(document.querySelector("#status").textContent)`, 20000); await sleep(800);
  await shot(panel, "sidepanel-recovered.png", `After reconnecting: ${JSON.stringify(await text(panel, "#status"))} / ${JSON.stringify(await text(panel, "#last"))}`, "Panel reconnected on its own (port retry).");
  await stopIfRunning();

  if (WITH_EXPIRY) {
    await startGuide("click Continue"); await pendingShown();
    console.log("waiting out the real 10-minute approval TTL…");
    await waitFor(panel, `/expired/i.test(document.querySelector("#pending").innerText)||/expired/i.test(document.querySelector("#last").textContent)`, 11 * 60 * 1000); await sleep(1500);
    await shot(panel, "sidepanel-expired.png", `Expired request: ${JSON.stringify(await text(panel, "#last"))}`, "Waited the real TTL; no clock was faked.");
    await stopIfRunning();
  }
  await writeFile(path.join(OUT, "manifest.json"), JSON.stringify({ generated_by: "scripts/docs/capture-states.mjs", browser: branded ? `Google Chrome (${BROWSER})` : "Chromium", version: ctx.browser()?.version?.() || "unknown", fixture: "tests/e2e/states-fixture.html (synthetic)", captures: records }, null, 2) + "\n");
} catch (e) { console.error(e); process.exitCode = 1; }
finally { cdp.close(); await ctx.close(); server.close(); await rm(dir, { recursive: true, force: true }).catch(() => {}); }
