// Phase 10: real in-browser inference evidence for the OPTIONAL semantic planner model (MiniLM, CPU WASM).
// The NER model is not shipped (rules-only release), so NER inference is out of scope by design.
//
// Usage: npm run build && node scripts/native/verify-model-inference.mjs --browser=chrome [--evidence]
//
// Test-only manifest change: the Hugging Face origins are granted as host_permissions in the test copy, standing
// in for the user's click on Chrome's permission prompt (which automation cannot press). Only public model files
// are downloaded, exactly as in the product; no page or user data is sent.
import { chromium } from "@playwright/test";
import { launchPipe } from "./cdp.mjs";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os"; import path from "node:path"; import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)).replace(/[\\/]$/, "");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const arg = name => (process.argv.find(a => a.startsWith(`--${name}=`)) || "").split("=").slice(1).join("=");
const BROWSER = arg("browser") || "chrome";
const exe = arg("exe") || { chrome: "C:/Program Files/Google/Chrome/Application/chrome.exe", msedge: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", chromium: chromium.executablePath() }[BROWSER];
const results = [], metrics = {};
const check = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); };

const fixture = await readFile(`${ROOT}/tests/e2e/fixture.html`);
const server = createServer((q, r) => { r.writeHead(200, { "content-type": "text/html; charset=utf-8" }); r.end(fixture); });
await new Promise(r => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const dir = await mkdtemp(path.join(tmpdir(), "rx-model-")); const ext = path.join(dir, "ext"), profile = path.join(dir, "profile");
await mkdir(ext, { recursive: true });
for (const n of ["manifest.json", "popup", "sidepanel", "src", "dist", "models", "icons"]) await cp(path.join(ROOT, n), path.join(ext, n), { recursive: true }).catch(() => {});
const manifest = JSON.parse(await readFile(path.join(ext, "manifest.json"), "utf8"));
manifest.host_permissions = ["http://127.0.0.1/*", ...manifest.optional_host_permissions];
await writeFile(path.join(ext, "manifest.json"), JSON.stringify(manifest));

const cdp = launchPipe(exe, [`--user-data-dir=${profile}`, "--enable-unsafe-extension-debugging", "--no-first-run", "--no-default-browser-check", "about:blank"]);
async function waitFor(pred, ms, step = 250) { const end = Date.now() + ms; while (Date.now() < end) { const v = await pred(); if (v) return v; await sleep(step); } return null; }
async function openTab(url) { const { targetId } = await cdp.send("Target.createTarget", { url }); const s = await cdp.attach(targetId); return { targetId, s }; }
let version = "unknown";
try {
  version = (await cdp.send("Browser.getVersion")).product;
  const { id } = await cdp.send("Extensions.loadUnpacked", { path: ext });
  console.log(`browser=${BROWSER} product=${version}`);
  const fixtureTab = await openTab(`${base}/fixture.html`); await sleep(800);
  const popup = await openTab(`chrome-extension://${id}/popup/popup.html`);
  await waitFor(() => cdp.evaluate(popup.s, "location.protocol==='chrome-extension:'&&document.readyState==='complete'&&!!globalThis.chrome?.runtime?.sendMessage").catch(() => false), 10_000);
  const before = await cdp.evaluate(popup.s, `chrome.runtime.sendMessage({type:"GET_GOVERNANCE_STATUS"})`);
  check("1. semantic model is not installed before download", before?.llmReady === false, JSON.stringify({ llmReady: before?.llmReady }));
  const t = Date.now();
  const setup = await cdp.evaluate(popup.s, `chrome.runtime.sendMessage({type:"PREPARE_LOCAL_MODEL_DOWNLOAD"})`);
  metrics.downloadAndInitSeconds = Number(((Date.now() - t) / 1000).toFixed(1));
  check("2. model downloads and initialises in the offscreen WASM worker", setup?.ok === true, `${JSON.stringify(setup)} in ${metrics.downloadAndInitSeconds} s`);
  const after = await cdp.evaluate(popup.s, `chrome.runtime.sendMessage({type:"GET_GOVERNANCE_STATUS"})`);
  check("3. governance reports the local model ready", after?.llmReady === true, JSON.stringify({ llmReady: after?.llmReady }));
  const tabId = await cdp.evaluate(popup.s, `(async()=>(await chrome.tabs.query({url:"http://127.0.0.1/*"}))[0]?.id??null)()`);
  const panel = await openTab(`chrome-extension://${id}/sidepanel/sidepanel.html`);
  const startT = Date.now();
  const start = await cdp.evaluate(popup.s, `chrome.runtime.sendMessage({type:"START_AGENT",goal:"click Continue",tabId:${tabId}})`);
  const pending = await waitFor(async () => /\bApprove\b/.test(await cdp.evaluate(panel.s, `document.querySelector("#pending").hidden?"":document.querySelector("#pending").innerText`)), 60_000);
  metrics.firstProposalWithModelMs = Date.now() - startT;
  const label = await cdp.evaluate(panel.s, `document.querySelector(".sp-action")?.textContent||""`);
  check("4. a guide step is planned with the local model (RANK_CANDIDATES in the offscreen worker)", start?.ok === true && !!pending, `${label}; proposal after ${metrics.firstProposalWithModelMs} ms`);
  const logs = await cdp.evaluate(popup.s, `[...document.querySelectorAll(".log-text")].map(n=>n.textContent).join(" | ")`);
  check("5. no planner fallback warning was logged", !/didn't answer|couldn't start|couldn't be set up/.test(logs), logs.slice(0, 200));
  await cdp.send("Target.activateTarget", { targetId: panel.targetId });
  if (await cdp.evaluate(panel.s, `!!document.querySelector("#ack")`)) await cdp.clickSelector(panel.s, "#ack");
  await cdp.clickSelector(panel.s, "#approve");
  const confirmed = await waitFor(() => cdp.evaluate(fixtureTab.s, "location.hash==='#confirmed'"), 15_000);
  check("6. the approved model-planned action executes", !!confirmed);
  const offscreen = (await cdp.targets()).find(x => x.url.startsWith(`chrome-extension://${id}/src/nerHost.html`));
  if (offscreen) { const s = await cdp.attach(offscreen.targetId); const h = await cdp.send("Runtime.getHeapUsage", {}, s); metrics.offscreenDocumentHeapMB = Number((h.usedSize / 1048576).toFixed(2)); }
  metrics.note = "Offscreen heap excludes the dedicated worker's own heap and WASM memory.";
  console.log(`metrics ${JSON.stringify(metrics)}`);
} catch (e) { check("script error", false, String(e.stack || e).split("\n").slice(0, 3).join(" | ")); }
finally {
  const passed = results.filter(r => r.ok).length;
  console.log(`\n${passed}/${results.length} checks passed`);
  if (process.argv.includes("--evidence")) {
    const out = path.join(ROOT, "docs", "compatibility", "evidence"); await mkdir(out, { recursive: true });
    await writeFile(path.join(out, `model-${BROWSER}-${version.split("/")[1] || version}.json`), JSON.stringify({ script: "scripts/native/verify-model-inference.mjs", browser: BROWSER, product: version, platform: process.platform, model: "Xenova/all-MiniLM-L6-v2 (optional semantic planner, CPU WASM)", permissionGrant: "pre-granted in test manifest (stands in for the user's prompt click)", date: new Date().toISOString().slice(0, 10), passed, total: results.length, results, metrics }, null, 2) + "\n");
  }
  if (passed !== results.length || results.length < 6) process.exitCode = 1;
  await cdp.close(); server.close(); await sleep(3500); await rm(dir, { recursive: true, force: true }).catch(() => {});
}
