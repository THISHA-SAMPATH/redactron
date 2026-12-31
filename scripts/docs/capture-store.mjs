// Chrome Web Store screenshots: 1280 x 800 PNGs in docs/images/store/, from the REAL extension in Google Chrome on
// the synthetic page scripts/docs/store-page.html (every value is fake). Automation cannot photograph the popup and
// side panel inside the browser window, so each image puts separate real captures (page, popup, side panel) together
// where Chrome shows them, without the browser's own frame. Nothing in a capture is drawn or edited.
// Usage: npm run build && node scripts/docs/capture-store.mjs [--browser=chrome|chromium]
// Test-only change, as in capture-states.mjs: the temp copy gets host_permissions for the local page.
import { chromium } from "@playwright/test";
import { connectBrowser } from "../native/cdp.mjs";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os"; import path from "node:path"; import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)).replace(/[\\/]$/, "");
const OUT = path.join(ROOT, "docs", "images", "store");
const W = 1280, H = 800, PANEL = 400;
const GOAL = "type demo.user@example.test into Invoice email";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const BROWSER = (process.argv.find(a => a.startsWith("--browser=")) || "--browser=chrome").split("=")[1];
const html = await readFile(`${ROOT}/scripts/docs/store-page.html`);
const server = createServer((q, r) => { r.writeHead(200, { "content-type": "text/html" }); r.end(html); });
await new Promise(r => server.listen(0, "127.0.0.1", r));
const base = `http://fernhill.test:${server.address().port}`;
const dir = await mkdtemp(path.join(tmpdir(), "rx-store-")); const ext = path.join(dir, "ext"), profile = path.join(dir, "profile");
await mkdir(ext, { recursive: true }); await mkdir(OUT, { recursive: true });
for (const n of ["manifest.json", "popup", "sidepanel", "ui", "src", "models", "icons"]) await cp(path.join(ROOT, n), path.join(ext, n), { recursive: true });
const m = JSON.parse(await readFile(path.join(ext, "manifest.json"), "utf8")); m.host_permissions = ["http://fernhill.test/*"]; await writeFile(path.join(ext, "manifest.json"), JSON.stringify(m));
const branded = BROWSER !== "chromium";
const common = ["--remote-debugging-port=0", "--force-device-scale-factor=1", "--host-resolver-rules=MAP fernhill.test 127.0.0.1"];
const ctx = await chromium.launchPersistentContext(profile, branded
  ? { channel: BROWSER, headless: false, viewport: { width: W, height: H }, ignoreDefaultArgs: ["--disable-extensions"], args: ["--enable-unsafe-extension-debugging", ...common] }
  : { channel: "chromium", headless: false, viewport: { width: W, height: H }, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, ...common] });
let cdp;
try {
  if (branded) await (await ctx.browser().newBrowserCDPSession()).send("Extensions.loadUnpacked", { path: ext });
  cdp = await connectBrowser(profile);
  const findTarget = async (part, ms = 8000) => { for (let t = 0; t < ms; t += 150) { const x = (await cdp.targets()).find(x => x.url.includes(part)); if (x) return x; await sleep(150); } throw new Error(`no target ${part}`); };
  const waitFor = async (s, expr) => { for (let t = 0; t < 15000; t += 200) { if (await cdp.evaluate(s, expr)) return; await sleep(200); } throw new Error(`timed out: ${expr}`); };
  const light = s => cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] }, s);
  const grab = async s => (await cdp.send("Page.captureScreenshot", { format: "png" }, s)).data;
  const page = ctx.pages()[0] || await ctx.newPage();
  const grabPage = async width => { await page.setViewportSize({ width, height: H }); await sleep(400); return (await page.screenshot()).toString("base64"); };
  const click = async (s, re) => { if (!await cdp.evaluate(s, `(()=>{document.querySelectorAll("[data-shot]").forEach(n=>n.removeAttribute("data-shot"));const b=[...document.querySelectorAll("button")].find(b=>${re}.test(b.textContent)&&!b.disabled);b?.setAttribute("data-shot","1");return !!b})()`)) throw new Error(`no button ${re}`); await cdp.clickSelector(s, `[data-shot="1"]`); };
  const openPopup = async () => {
    const sw = ctx.serviceWorkers().find(w => w.url().includes("background.js")) || await ctx.waitForEvent("serviceworker", { timeout: 10000 });
    await page.bringToFront(); await sleep(300); await sw.evaluate(() => chrome.action.openPopup());
    const s = await cdp.attach((await findTarget("/popup/popup.html")).targetId); await light(s); await waitFor(s, `/Ready|Needs approval/.test(document.body.innerText)`); await sleep(400); return s;
  };
  const closePopup = async () => { const t = (await cdp.targets()).find(x => x.url.includes("/popup/popup.html")); if (t) await cdp.send("Target.closeTarget", { targetId: t.targetId }).catch(() => {}); await sleep(300); };
  const img = (data, style) => `<img src="data:image/png;base64,${data}" style="position:absolute;${style}">`;
  const compose = async (name, body) => {
    const p = await ctx.newPage(); await p.setViewportSize({ width: W, height: H });
    await p.setContent(`<body style="margin:0;background:#fff;overflow:hidden">${body}</body>`); await p.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth));
    const png = await p.screenshot({ omitBackground: false }); await p.close();
    if (png.readUInt32BE(16) !== W || png.readUInt32BE(20) !== H || png[25] !== 2) throw new Error(`${name}: not a ${W}x${H} PNG without alpha`);
    await writeFile(path.join(OUT, name), png); console.log(`wrote docs/images/store/${name}`);
  };
  const withPopup = (pageShot, popup) => img(pageShot, "left:0;top:0") + img(popup, "right:16px;top:8px;border-radius:8px;box-shadow:0 8px 32px #0006");
  const withPanel = (pageShot, panel) => img(pageShot, "left:0;top:0") + img(panel, `left:${W - PANEL}px;top:0;box-shadow:-1px 0 0 #c4c7c5`);

  await page.goto(`${base}/account`); await sleep(500);
  const full = await grabPage(W);
  let pop = await openPopup();
  await click(pop, "/^check this page$/i"); await waitFor(pop, `/Hidden:/.test(document.querySelector(".log")?.innerText||"")`); await sleep(300);
  const checked = await grab(pop);
  await cdp.clickSelector(pop, `button[aria-controls="settingsPanel"]`); await sleep(500);
  const settings = await grab(pop); await closePopup();
  pop = await openPopup();
  await cdp.clickSelector(pop, "#goalInput"); await cdp.send("Input.insertText", { text: GOAL }, pop); await sleep(300);
  const goal = await grab(pop);
  await click(pop, "/start guiding/i");
  const panel = await cdp.attach((await findTarget("/sidepanel/sidepanel.html")).targetId); await light(panel);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: PANEL, height: H, deviceScaleFactor: 1, mobile: false }, panel);
  await waitFor(panel, `!document.querySelector("#pending").hidden`); await closePopup(); await sleep(400);
  await cdp.evaluate(panel, `document.querySelector("#approve").scrollIntoView({ block: "end" }); scrollBy(0, 12)`); await sleep(300);
  const askPanel = await grab(panel), askPage = await grabPage(W - PANEL);
  if (await cdp.evaluate(panel, `!!document.querySelector("#ack")`)) await cdp.clickSelector(panel, "#ack");
  await cdp.clickSelector(panel, "#approve"); await waitFor(panel, `/^Done:/.test(document.querySelector("#last").textContent)`); await sleep(800);
  const donePanel = await grab(panel), donePage = await grabPage(W - PANEL);

  await compose("1-goal.png", withPopup(full, goal));
  await compose("2-approve.png", withPanel(askPage, askPanel));
  await compose("3-done.png", withPanel(donePage, donePanel));
  await compose("4-check-page.png", withPopup(full, checked));
  await compose("5-settings.png", withPopup(full, settings));
} catch (e) { console.error(e); process.exitCode = 1; }
finally { cdp?.close(); await ctx.close(); server.close(); await rm(dir, { recursive: true, force: true }).catch(() => {}); }
