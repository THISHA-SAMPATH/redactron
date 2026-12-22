// Phase 11: capture README screenshots from the REAL extension in a real browser (Google Chrome Stable).
// Uses only the synthetic local fixture page (tests/e2e/fixture.html; all values are fake). Nothing is staged:
// every image is the actual popup, native side panel or page overlay at that moment.
// Usage: npm run build && node scripts/docs/capture-screenshots.mjs [--browser=chrome|chromium]
// Test-only change, as in the native checks: the temp copy gets host_permissions for http://127.0.0.1/* because
// automation cannot grant activeTab (docs/compatibility/README.md).
import { chromium } from "@playwright/test";
import { connectBrowser } from "../native/cdp.mjs";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os"; import path from "node:path"; import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)).replace(/[\\/]$/, "");
const OUT = path.join(ROOT, "docs", "images");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const BROWSER = (process.argv.find(a => a.startsWith("--browser=")) || "--browser=chrome").split("=")[1];
const fixture = await readFile(`${ROOT}/tests/e2e/fixture.html`);
const server = createServer((q, r) => { r.writeHead(200, { "content-type": "text/html" }); r.end(fixture); });
await new Promise(r => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const dir = await mkdtemp(path.join(tmpdir(), "rx-shots-")); const ext = path.join(dir, "ext"), profile = path.join(dir, "profile");
await mkdir(ext, { recursive: true }); await mkdir(OUT, { recursive: true });
for (const n of ["manifest.json", "popup", "sidepanel", "ui", "src", "dist", "models", "icons"]) await cp(path.join(ROOT, n), path.join(ext, n), { recursive: true }).catch(() => {});
const m = JSON.parse(await readFile(path.join(ext, "manifest.json"), "utf8")); m.host_permissions = ["http://127.0.0.1/*"]; await writeFile(path.join(ext, "manifest.json"), JSON.stringify(m));
const branded = BROWSER !== "chromium";
const ctx = branded
  ? await chromium.launchPersistentContext(profile, { channel: BROWSER, headless: false, viewport: { width: 1100, height: 640 }, ignoreDefaultArgs: ["--disable-extensions"], args: ["--enable-unsafe-extension-debugging", "--remote-debugging-port=0"] })
  : await chromium.launchPersistentContext(profile, { channel: "chromium", headless: false, viewport: { width: 1100, height: 640 }, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--remote-debugging-port=0"] });
if (branded) await (await ctx.browser().newBrowserCDPSession()).send("Extensions.loadUnpacked", { path: ext });
const cdp = await connectBrowser(profile);
const getSw = async () => ctx.serviceWorkers().find(w => w.url().includes("background.js")) || ctx.waitForEvent("serviceworker", { timeout: 10000 });
const findTarget = async (pred, ms = 8000) => { for (let t = 0; t < ms; t += 150) { const x = (await cdp.targets()).find(pred); if (x) return x; await sleep(150); } return null; };
const shot = async (session, name) => { const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, session); await writeFile(path.join(OUT, name), Buffer.from(data, "base64")); console.log(`wrote docs/images/${name}`); };
async function openPopup() { const sw = await getSw(); await sw.evaluate(() => chrome.action.openPopup()); const t = await findTarget(x => x.url.includes("/popup/popup.html")); const s = await cdp.attach(t.targetId); await sleep(700); return s; }
try {
  const page = ctx.pages()[0] || await ctx.newPage();
  await page.goto(`${base}/fixture.html`); await page.bringToFront(); await sleep(500);
  // 1. Popup with a goal typed, before starting.
  let pop = await openPopup();
  await cdp.clickSelector(pop, "#goalInput"); await cdp.send("Input.insertText", { text: "click Continue" }, pop); await sleep(300);
  await cdp.evaluate(pop, `document.querySelector(".how-it-works").open=true`); await sleep(300);
  await shot(pop, "popup-start.png");
  // 2. Start; the native side panel opens with the approval request.
  await cdp.evaluate(pop, `[...document.querySelectorAll("button")].find(b=>/start guiding/i.test(b.textContent)).setAttribute("data-shot","1")`);
  await cdp.clickSelector(pop, `[data-shot="1"]`);
  const panelT = await findTarget(x => x.url.includes("/sidepanel/sidepanel.html")); const panel = await cdp.attach(panelT.targetId);
  for (let i = 0; i < 60 && !(await cdp.evaluate(panel, `/Approve/.test(document.querySelector("#pending").innerText||"")`)); i++) await sleep(200);
  await cdp.evaluate(panel, `document.querySelector(".sp-policy").open=true`); await sleep(400);
  await shot(panel, "sidepanel-approval.png");
  // 3. The page shows only the information-only guide bar and highlight.
  await page.screenshot({ path: path.join(OUT, "page-overlay.png") }); console.log("wrote docs/images/page-overlay.png");
  // 4. Approve; the panel reports Done only after the page confirmed it.
  if (await cdp.evaluate(panel, `!!document.querySelector("#ack")`)) await cdp.clickSelector(panel, "#ack");
  await cdp.clickSelector(panel, "#approve");
  for (let i = 0; i < 60 && !(await cdp.evaluate(panel, `/^Done:/.test(document.querySelector("#last").textContent)`)); i++) await sleep(200);
  await sleep(1500);
  await shot(panel, "sidepanel-done.png");
  // 5. Popup settings: privacy, permissions and audit receipts.
  await sleep(1000);
  pop = await openPopup();
  await cdp.clickSelector(pop, `button[aria-controls="settingsPanel"]`); await sleep(900);
  await shot(pop, "popup-settings.png");
} catch (e) { console.error(e); process.exitCode = 1; }
finally { cdp.close(); await ctx.close(); server.close(); await rm(dir, { recursive: true, force: true }).catch(() => {}); }
