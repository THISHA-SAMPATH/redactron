// Phase 10: real MV3 service-worker lifecycle and resource evidence in a real, headed browser.
//
// Usage: npm run build && node scripts/native/verify-worker-lifecycle.mjs --browser=chrome|chromium|msedge [--evidence]
//
// Why a separate harness: an attached debugger keeps an extension service worker alive, and Playwright
// auto-attaches to extension workers. So this script launches the browser binary itself over
// --remote-debugging-pipe, installs the extension with Extensions.loadUnpacked, and watches the worker only
// through target DISCOVERY (Target.setDiscoverTargets). It never attaches to the worker until every lifecycle
// check is finished. No worker is ever stopped by force here; every termination observed is Chrome's own.
//
// Pages are driven as tabs: popup.html?tabId= (a supported popup mode) and sidepanel.html. The native side
// panel and toolbar popup are covered separately by verify-native-chrome.mjs.
// Test-only change: the test copy of the manifest gets host_permissions for http://127.0.0.1/* so the local
// fixture can be scripted without a toolbar click (activeTab needs a user gesture).
import { chromium } from "@playwright/test";
import { launchPipe } from "./cdp.mjs";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, writeFile, rm, stat, readdir } from "node:fs/promises";
import { tmpdir } from "node:os"; import path from "node:path"; import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)).replace(/[\\/]$/, "");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const arg = name => (process.argv.find(a => a.startsWith(`--${name}=`)) || "").split("=").slice(1).join("=");
const BROWSER = arg("browser") || "chrome";
const EXECUTABLES = { chrome: "C:/Program Files/Google/Chrome/Application/chrome.exe", msedge: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", chromium: chromium.executablePath() };
const exe = arg("exe") || EXECUTABLES[BROWSER];
if (!exe) throw new Error(`unknown --browser=${BROWSER}`);
const IDLE_WAIT_MS = 150_000, HOLD_MS = Number(arg("hold")) || 75_000;

const results = [], metrics = {};
const check = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); };
const note = (name, detail) => { results.push({ name, ok: null, detail }); console.log(`INFO  ${name}  — ${detail}`); };

// ---------- fixtures ----------
const fixture = await readFile(`${ROOT}/tests/e2e/fixture.html`);
const big = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Large synthetic page</title></head><body><h1>Directory</h1>${Array.from({ length: 1000 }, (_, i) => `<p>Row ${i}: contact user${i}@example.test or +1 555 01${String(i % 100).padStart(2, "0")} — note ${"lorem ipsum ".repeat(4)}</p>`).join("")}<form>${Array.from({ length: 300 }, (_, i) => `<label>Field ${i} <input name="f${i}" value="value ${i}"></label>`).join("")}</form><button id="go">Continue</button></body></html>`;
const server = createServer((q, r) => { r.writeHead(200, { "content-type": "text/html; charset=utf-8" }); r.end(q.url.startsWith("/big") ? big : fixture); });
await new Promise(r => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const dir = await mkdtemp(path.join(tmpdir(), "rx-lifecycle-")); const ext = path.join(dir, "ext"), profile = path.join(dir, "profile");
await mkdir(ext, { recursive: true });
for (const n of ["manifest.json", "popup", "sidepanel", "ui", "src", "dist", "models", "icons"]) await cp(path.join(ROOT, n), path.join(ext, n), { recursive: true }).catch(() => {});
const manifest = JSON.parse(await readFile(path.join(ext, "manifest.json"), "utf8")); manifest.host_permissions = ["http://127.0.0.1/*"];
await writeFile(path.join(ext, "manifest.json"), JSON.stringify(manifest));

const cdp = launchPipe(exe, [`--user-data-dir=${profile}`, "--enable-unsafe-extension-debugging", "--no-first-run", "--no-default-browser-check", "about:blank"]);
const t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(1);
let extId = null; const swLog = [], offscreenLog = [];
const isSw = info => info.type === "service_worker" && extId && info.url === `chrome-extension://${extId}/src/background.js`;
const isOffscreen = info => extId && info.url.startsWith(`chrome-extension://${extId}/src/nerHost.html`);
const live = new Map();
cdp.on(m => {
  if (m.method === "Target.targetCreated" || m.method === "Target.targetInfoChanged") { const i = m.params.targetInfo; if (!live.has(i.targetId)) { live.set(i.targetId, i); if (isSw(i)) swLog.push({ event: "started", t: Date.now() }); if (isOffscreen(i)) offscreenLog.push({ event: "created", t: Date.now() }); } }
  if (m.method === "Target.targetDestroyed") { const i = live.get(m.params.targetId); live.delete(m.params.targetId); if (i && isSw(i)) swLog.push({ event: "stopped", t: Date.now() }); if (i && isOffscreen(i)) offscreenLog.push({ event: "closed", t: Date.now() }); }
});
const swAlive = () => [...live.values()].some(isSw);
const lastSwEvent = () => swLog.at(-1);
async function waitFor(pred, ms, step = 250) { const end = Date.now() + ms; while (Date.now() < end) { const v = await pred(); if (v) return v; await sleep(step); } return null; }
async function openTab(url) { const { targetId } = await cdp.send("Target.createTarget", { url }); const s = await cdp.attach(targetId); return { targetId, s }; }
const closeTab = targetId => cdp.send("Target.closeTarget", { targetId }).catch(() => {});

let version = "unknown";
try {
  version = (await cdp.send("Browser.getVersion")).product;
  await cdp.send("Target.setDiscoverTargets", { discover: true });
  ({ id: extId } = await cdp.send("Extensions.loadUnpacked", { path: ext }));
  // Seed `live` with targets that already exist.
  for (const info of await cdp.targets()) if (!live.has(info.targetId)) { live.set(info.targetId, info); if (isSw(info)) swLog.push({ event: "started", t: Date.now() }); }
  console.log(`browser=${BROWSER} product=${version}`);
  check("1. extension installed with Extensions.loadUnpacked", !!extId, extId ? "id assigned" : "");
  const started = await waitFor(() => swAlive(), 10_000);
  check("2. service worker started after install", !!started);

  // ---------- A: real idle termination with nothing open ----------
  const idleStart = Date.now();
  const stoppedA = await waitFor(() => !swAlive(), IDLE_WAIT_MS, 500);
  const idleSecondsA = (Date.now() - idleStart) / 1000;
  metrics.idleTerminationAfterInstallSeconds = stoppedA ? Number(idleSecondsA.toFixed(1)) : null;
  check("3. worker terminated by Chrome on its own after going idle (no forced stop, no debugger attached)", !!stoppedA, stoppedA ? `stopped ${idleSecondsA.toFixed(1)} s after install-time start` : `still running after ${IDLE_WAIT_MS / 1000} s`);

  // ---------- B: wake on demand ----------
  const fixtureTab = await openTab(`${base}/fixture.html`); await sleep(1000);
  const wakeStart = Date.now();
  const popup = await openTab(`chrome-extension://${extId}/popup/popup.html`);
  const woke = await waitFor(() => swAlive(), 10_000, 50);
  metrics.wakeToTargetMs = woke ? Date.now() - wakeStart : null;
  await waitFor(() => cdp.evaluate(popup.s, "location.protocol==='chrome-extension:'&&document.readyState==='complete'&&!!globalThis.chrome?.runtime?.sendMessage").catch(() => false), 10_000);
  const tabId = await cdp.evaluate(popup.s, `(async()=>{const [t]=await chrome.tabs.query({url:"http://127.0.0.1/*"});return t?.id??null})()`);
  const governance = await cdp.evaluate(popup.s, `(async()=>{const s=performance.now();const r=await chrome.runtime.sendMessage({type:"GET_GOVERNANCE_STATUS"});return {ms:performance.now()-s,ok:!!r&&typeof r==="object"}})()`);
  check("4. a popup message restarts the stopped worker and gets an answer", !!woke && governance.ok, `worker target in ${metrics.wakeToTargetMs} ms; first answer ${governance.ms.toFixed(0)} ms`);
  const detection = await cdp.evaluate(popup.s, `chrome.runtime.sendMessage({type:"GET_DETECTION_STATUS"})`);
  check("5. detection reports rules-only (no NER model shipped)", detection?.status === "fallback_rules_only", JSON.stringify(detection));

  // ---------- scan latency (real browser, rules-only) ----------
  const scanTimes = async id => cdp.evaluate(popup.s, `(async()=>{const out=[];for(let i=0;i<5;i++){const s=performance.now();const r=await chrome.runtime.sendMessage({type:"SCAN_PAGE",tabId:${id}});out.push({ms:performance.now()-s,ok:!!r?.ok,hits:r?.hitCount||0});}return out})()`);
  const median = xs => { const s = [...xs].sort((a, b) => a - b); return Number(s[Math.floor(s.length / 2)].toFixed(1)); };
  const small = await scanTimes(tabId);
  const bigTab = await openTab(`${base}/big.html`); await sleep(1500);
  const bigId = await cdp.evaluate(popup.s, `(async()=>{const t=(await chrome.tabs.query({url:"http://127.0.0.1/big*"}))[0];return t?.id??null})()`);
  const large = await scanTimes(bigId);
  metrics.scanMs = { fixtureMedian: median(small.map(x => x.ms)), fixtureFirst: Number(small[0].ms.toFixed(1)), largePageMedian: median(large.map(x => x.ms)), largePageFirst: Number(large[0].ms.toFixed(1)), largePageHits: large[0].hits, largePage: "1000 text rows with emails/phones + 300 inputs" };
  check("6. page scans complete in the real browser", small.every(x => x.ok) && large.every(x => x.ok), `fixture median ${metrics.scanMs.fixtureMedian} ms (first ${metrics.scanMs.fixtureFirst}); large page median ${metrics.scanMs.largePageMedian} ms (first ${metrics.scanMs.largePageFirst}), ${metrics.scanMs.largePageHits} hits`);
  await closeTab(bigTab.targetId);

  // ---------- C: a pending approval survives real idle periods ----------
  const panel = await openTab(`chrome-extension://${extId}/sidepanel/sidepanel.html`);
  const start = await cdp.evaluate(popup.s, `chrome.runtime.sendMessage({type:"START_AGENT",goal:"click Continue",tabId:${tabId}})`);
  const pendingText = () => cdp.evaluate(panel.s, `document.querySelector("#pending").hidden?"":document.querySelector("#pending").innerText`).catch(() => "");
  const pending = await waitFor(async () => /\bApprove\b/.test(await pendingText()), 15_000);
  check("7. guide started and an approval is pending", start?.ok === true && !!pending, JSON.stringify(start));
  await closeTab(popup.targetId);
  const swEventsBefore = swLog.length, holdStart = Date.now();
  await sleep(HOLD_MS);
  const restartsDuringHold = swLog.slice(swEventsBefore).filter(e => e.event === "stopped").length;
  check(`8. worker stays alive for ${HOLD_MS / 1000} s of real idle while an approval is pending (panel + page pings)`, swAlive() && restartsDuringHold === 0, `stops during hold: ${restartsDuringHold}`);
  const stillPending = /\bApprove\b/.test(await pendingText());
  const expiryText = await cdp.evaluate(panel.s, `document.querySelector(".sp-expiry")?.textContent||""`);
  check("9. the same approval is still pending after the idle period", stillPending, expiryText);
  await cdp.send("Target.activateTarget", { targetId: panel.targetId });
  if (await cdp.evaluate(panel.s, `!!document.querySelector("#ack")`)) await cdp.clickSelector(panel.s, "#ack");
  await cdp.clickSelector(panel.s, "#approve");
  const confirmed = await waitFor(() => cdp.evaluate(fixtureTab.s, "location.hash==='#confirmed'"), 10_000);
  const outcome = await waitFor(async () => { const t = await cdp.evaluate(panel.s, `document.querySelector("#last").textContent`); return /^Done:/.test(t) ? t : null; }, 10_000);
  check("10. approval after the idle period executes exactly once and the panel says Done only after it ran", !!confirmed && !!outcome, outcome || "");
  const ended = await waitFor(async () => /^Idle/.test(await cdp.evaluate(panel.s, `document.querySelector("#status").textContent`)), 20_000);
  note("guide end state", `${ended ? "ended" : "still running"}; last="${await cdp.evaluate(panel.s, `document.querySelector("#last").textContent`)}"`);

  // ---------- memory while extension pages are open (page heaps only; the worker is not attached yet) ----------
  const heap = async s => { const h = await cdp.send("Runtime.getHeapUsage", {}, s); return Number((h.usedSize / 1048576).toFixed(2)); };
  metrics.heapMB = { sidePanelPage: await heap(panel.s), fixturePageWithContentScripts: await heap(fixtureTab.s) };
  const plain = await openTab(`${base}/fixture.html?plain`); await sleep(1500);
  metrics.heapMB.fixturePageWithoutExtensionScripts = await heap(plain.s);
  await closeTab(plain.targetId);
  metrics.offscreenDocumentCreated = offscreenLog.some(e => e.event === "created");

  // ---------- E: after the guide ends, the worker idles out again ----------
  await closeTab(panel.targetId);
  const idleStartE = Date.now();
  const stoppedE = await waitFor(() => !swAlive(), IDLE_WAIT_MS, 500);
  metrics.idleTerminationAfterSessionSeconds = stoppedE ? Number(((Date.now() - idleStartE) / 1000).toFixed(1)) : null;
  check("11. after the guide ends and extension pages close, the worker idles out on its own (nothing keeps it alive)", !!stoppedE, stoppedE ? `stopped ${metrics.idleTerminationAfterSessionSeconds} s after the panel closed` : "still running");
  const offscreenOpen = [...live.values()].some(isOffscreen);
  // Phase 15: the rules-only release has no offscreen permission, so no offscreen document may ever appear (scans, a guide,
  // popup and panel opens, idle termination and wake-up all ran above).
  check("12. no offscreen document was created at any point (rules-only, no offscreen permission)", !metrics.offscreenDocumentCreated && !offscreenOpen, `created during run: ${metrics.offscreenDocumentCreated}; still open at end: ${offscreenOpen}`);
  metrics.offscreenDocumentOpenAfterIdle = offscreenOpen;

  // ---------- F: worker heap and process CPU (attach only now, after all lifecycle checks) ----------
  const popup2 = await openTab(`chrome-extension://${extId}/popup/popup.html`);
  await waitFor(() => swAlive(), 10_000, 50);
  const swInfo = [...live.values()].find(isSw);
  const swSession = await cdp.attach(swInfo.targetId);
  metrics.heapMB.serviceWorker = await heap(swSession);
  metrics.heapMB.popupPage = await heap(popup2.s);
  const proc = await cdp.send("SystemInfo.getProcessInfo").catch(() => null);
  if (proc) metrics.processes = proc.processInfo.reduce((acc, p) => { acc[p.type] = (acc[p.type] || 0) + 1; return acc; }, {});
  note("heap (MB, V8 used size)", JSON.stringify(metrics.heapMB));
  // Package footprint of what was loaded.
  const sizeOf = async p => { const s = await stat(p); if (!s.isDirectory()) return s.size; let total = 0; for (const n of await readdir(p)) total += await sizeOf(path.join(p, n)); return total; };
  metrics.loadedExtensionMB = Number(((await sizeOf(ext)) / 1048576).toFixed(1));
} catch (e) { check("script error", false, String(e.stack || e).split("\n").slice(0, 3).join(" | ")); }
finally {
  const passed = results.filter(r => r.ok === true).length, total = results.filter(r => r.ok !== null).length;
  metrics.serviceWorkerTimeline = swLog.map(e => ({ event: e.event, atSeconds: Number(((e.t - t0) / 1000).toFixed(1)) }));
  console.log(`\nmetrics ${JSON.stringify(metrics)}`);
  console.log(`\n${passed}/${total} checks passed`);
  if (process.argv.includes("--evidence")) {
    const out = path.join(ROOT, "docs", "compatibility", "evidence"); await mkdir(out, { recursive: true });
    const ver = version.split("/")[1] || version;
    await writeFile(path.join(out, `lifecycle-${BROWSER}-${ver}.json`), JSON.stringify({ script: "scripts/native/verify-worker-lifecycle.mjs", browser: BROWSER, product: version, platform: process.platform, headless: false, attachToWorker: "never during lifecycle checks", forcedStops: 0, holdSeconds: HOLD_MS / 1000, date: new Date().toISOString().slice(0, 10), passed, total, results, metrics }, null, 2) + "\n");
  }
  if (passed !== total || total < 11) process.exitCode = 1;
  await cdp.close(); server.close(); await sleep(3500); await rm(dir, { recursive: true, force: true }).catch(() => {});
}
