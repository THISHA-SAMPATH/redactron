// Phase 16: time from "Start guiding" to the first approval request, event-timed (no polling), on small, large and
// hostile pages. Used to compare two builds under identical conditions.
//
// Usage: npm run build && node scripts/perf/measure-guide-start.mjs [--rev=<git revision>] [--samples=15] [--browser=chromium|chrome]
//   --rev  measures that committed revision (extracted with `git archive`, read-only) instead of the working tree.
//
// Timing: the popup page stamps performance.timeOrigin + performance.now() just before it sends START_AGENT; the
// side panel page stamps the same clock when the first STATE with a pending request arrives over its port. Both are
// extension pages in one browser, so the clock is shared. Pages are opened fresh for every sample (cold document:
// includes script injection). Test-only manifest change: host_permissions for http://127.0.0.1/* (automation cannot
// click the toolbar). Synthetic pages only.
import { chromium } from "@playwright/test";
import { stats } from "./stats.mjs";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)).replace(/[\\/]$/, "");
const arg = (name, fallback) => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.split("=").slice(1).join("=") : fallback; };
const PAGE_FILTER = arg("pages", ""), REV = arg("rev", ""), N = Number(arg("samples", 15)), BROWSER = arg("browser", "chromium");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const fixture = await readFile(`${ROOT}/tests/e2e/fixture.html`, "utf8");
// Same generators as scripts/perf/measure-browser.mjs; the hostile page also gets one "Continue" button so that the
// guide has a step to propose (on the large page it is moved to the top: below 300 inputs it is off-screen, and
// extraction reads on-screen controls only) (otherwise it ends with "no safe action" and nothing is timed).
const grid = (rows, inputs) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Synthetic ${rows}/${inputs}</title><style>body{margin:4px;font:10px sans-serif}.g{display:grid;grid-template-columns:repeat(20,1fr);gap:1px}.g input,.g a{font-size:9px;width:100%;box-sizing:border-box;height:14px;padding:0}</style></head><body><button id="go">Continue</button><h1>Directory</h1><form class="g">${Array.from({ length: inputs }, (_, i) => `<input aria-label="Field ${i}" name="f${i}" value="user${i}@example.test">`).join("")}</form><div class="g">${Array.from({ length: Math.ceil(inputs / 5) }, (_, i) => `<a href="#l${i}">Link ${i}</a>`).join("")}</div>${Array.from({ length: rows }, (_, i) => `<p>Row ${i}: contact person${i}@example.test, phone +1 555 01${String(i % 100).padStart(2, "0")}</p>`).join("")}</body></html>`;
const hostileName = i => [`${"9".repeat(18)}-${i}`, `a${i}@b.${"c".repeat(40)}`, `GB${String(i).padStart(2, "0")} ${"ABCD ".repeat(8)}`, `${"1.".repeat(30)}${i}`, `Bearer ${"x".repeat(60)}`, `+${"1 ".repeat(20)}${i}`].join(" ");
const hostile = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Hostile 250</title><style>body{margin:2px;font:6px sans-serif}.g{display:grid;grid-template-columns:repeat(25,1fr);gap:1px}.g button{font-size:5px;height:10px;overflow:hidden;padding:0}</style></head><body><button id="go">Continue</button><div class="g">${Array.from({ length: 250 }, (_, i) => `<button aria-label="${hostileName(i)}" title="${hostileName(i + 1)}">${hostileName(i + 2)}</button>`).join("")}</div></body></html>`;
const PAGES = { small: fixture, large: grid(1000, 300), hostile };
const server = createServer((request, response) => { const key = (request.url.match(/^\/(small|large|hostile)/) || [])[1] || "small"; response.writeHead(200, { "content-type": "text/html; charset=utf-8" }); response.end(PAGES[key]); });
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const dir = await mkdtemp(path.join(tmpdir(), "rx-guide-start-")), ext = path.join(dir, "ext");
await mkdir(ext, { recursive: true });
if (REV) execFileSync("bash", ["-c", `git -C "${ROOT}" archive ${REV} manifest.json src popup sidepanel ui icons models | tar -x -C "${ext.replace(/\\/g, "/")}"`]);
else for (const name of ["manifest.json", "popup", "sidepanel", "ui", "src", "models", "icons"]) await cp(path.join(ROOT, name), path.join(ext, name), { recursive: true });
const manifest = JSON.parse(await readFile(path.join(ext, "manifest.json"), "utf8"));
manifest.host_permissions = ["http://127.0.0.1/*"];
await writeFile(path.join(ext, "manifest.json"), JSON.stringify(manifest));

const context = await chromium.launchPersistentContext(path.join(dir, "profile"), { channel: BROWSER === "chrome" ? undefined : "chromium", headless: false, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
try {
  const sw = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const id = new URL(sw.url()).host;
  const popup = await context.newPage(); await popup.goto(`chrome-extension://${id}/popup/popup.html`);
  const panel = await context.newPage(); await panel.goto(`chrome-extension://${id}/sidepanel/sidepanel.html`);
  // The panel records when each new pending request arrives.
  await panel.evaluate(() => { window.__pending = []; const port = chrome.runtime.connect({ name: "redactron-sidepanel" }); let last = ""; port.onMessage.addListener(s => { const key = s?.pending ? s.pending.proposalId || s.pending.choiceId : ""; if (key && key !== last) { last = key; window.__pending.push(performance.timeOrigin + performance.now()); } }); });
  const results = {};
  for (const name of Object.keys(PAGES).filter(n => !PAGE_FILTER || PAGE_FILTER.split(",").includes(n))) {
    const times = [];
    for (let k = 0; k < N + 1; k++) { // the first sample per page warms the worker and is discarded
      const page = await context.newPage(); await page.goto(`${base}/${name}?k=${k}-${Date.now()}`); await sleep(400);
      const tabId = await popup.evaluate(async url => (await chrome.tabs.query({})).find(t => t.url === url)?.id, page.url());
      const before = await panel.evaluate(() => window.__pending.length);
      const t0 = await popup.evaluate(async tabId => { const t = performance.timeOrigin + performance.now(); const r = await chrome.runtime.sendMessage({ type: "START_AGENT", goal: "click Continue", tabId }); return r?.ok ? t : null; }, tabId);
      let t1 = null;
      for (let i = 0; i < 400 && t0 !== null && t1 === null; i++) { t1 = await panel.evaluate(n => window.__pending[n] ?? null, before); if (t1 === null) await sleep(10); }
      if (k > 0) times.push(t0 !== null && t1 !== null ? t1 - t0 : NaN);
      await popup.evaluate(() => chrome.runtime.sendMessage({ type: "STOP_AGENT" })); await sleep(300); await page.close();
    }
    results[name] = { ...stats(times), failed: times.filter(Number.isNaN).length };
    console.log(`${REV || "working tree"}  ${name.padEnd(8)} ${JSON.stringify(results[name])}`);
  }
  console.log(JSON.stringify({ build: REV || "working tree", browser: context.browser()?.version?.() || BROWSER, samplesPerPage: N, metric: "START_AGENT sent (popup) -> first approval request received (side panel port)", results }));
} finally {
  await context.close(); server.close(); await rm(dir, { recursive: true, force: true }).catch(() => {});
}
