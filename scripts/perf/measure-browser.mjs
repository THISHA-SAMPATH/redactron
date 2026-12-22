// Phase 14: performance and resource measurement in a real, headed browser.
//
// Usage: npm run build && node scripts/perf/measure-browser.mjs --browser=chrome [--samples=20] [--wake=3] [--idle=60] [--no-model] [--evidence]
//
// Conditions:
// - fresh temporary profile;
// - browser launched over --remote-debugging-pipe, extension installed with Extensions.loadUnpacked (as in Phase 10);
// - no debugger is attached to the service worker until the final heap reading, so Chrome's idle termination is real.
// Extension pages are driven as tabs (popup.html, sidepanel.html), not as the native toolbar popup or side panel.
// Test-only manifest change: host_permissions for http://127.0.0.1/* (and the Hugging Face origins unless --no-model),
// because activeTab needs a real toolbar click.
// Every number is reported with its sample count; p50/p95 are nearest-rank. "cold" and "warm" are defined per metric
// in the output.
import { chromium } from "@playwright/test";
import { launchPipe } from "../native/cdp.mjs";
import { stats } from "./stats.mjs";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir, cpus, totalmem } from "node:os"; import path from "node:path"; import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)).replace(/[\\/]$/, "");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const arg = (name, dflt) => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.split("=").slice(1).join("=") : dflt; };
const BROWSER = arg("browser", "chrome"), N = Number(arg("samples", 20)), WAKE = Number(arg("wake", 3)), IDLE_S = Number(arg("idle", 60)), WITH_MODEL = !process.argv.includes("--no-model");
const EXECUTABLES = { chrome: "C:/Program Files/Google/Chrome/Application/chrome.exe", msedge: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", chromium: chromium.executablePath() };
const exe = arg("exe") || EXECUTABLES[BROWSER];

const out = { conditions: {}, startup: {}, messaging: {}, extraction: {}, guide: {}, concurrency: {}, worker: {}, model: {}, memory: {}, idle: {}, notes: [] };
const log = (k, v) => console.log(`${k.padEnd(44)} ${typeof v === "string" ? v : JSON.stringify(v)}`);

// ---------- fixtures (synthetic) ----------
const fixture = await readFile(`${ROOT}/tests/e2e/fixture.html`, "utf8");
// Controls are laid out in a compact grid at the top so they are inside the viewport: extraction only reads
// on-screen elements (isVisible), so controls below the fold would not be measured at all.
const page = (rows, inputs) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Synthetic ${rows}/${inputs}</title><style>body{margin:4px;font:10px sans-serif}.g{display:grid;grid-template-columns:repeat(20,1fr);gap:1px}.g input,.g a{font-size:9px;width:100%;box-sizing:border-box;height:14px;padding:0}</style></head><body><h1>Directory</h1><form class="g">${Array.from({ length: inputs }, (_, i) => `<input aria-label="Field ${i}" name="f${i}" value="user${i}@example.test">`).join("")}</form><div class="g">${Array.from({ length: Math.ceil(inputs / 5) }, (_, i) => `<a href="#l${i}">Link ${i}</a>`).join("")}</div><button id="go">Continue</button>${Array.from({ length: rows }, (_, i) => `<p>Row ${i}: contact user${i}@example.test or +1 555 01${String(i % 100).padStart(2, "0")}</p>`).join("")}</body></html>`;
const PAGES = { small: null, medium: page(100, 40), large: page(1000, 300) };
const server = createServer((q, r) => { r.writeHead(200, { "content-type": "text/html; charset=utf-8" }); const k = (q.url.match(/^\/(medium|large)/) || [])[1]; r.end(k ? PAGES[k] : fixture); });
await new Promise(r => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const dir = await mkdtemp(path.join(tmpdir(), "rx-perf-")); const ext = path.join(dir, "ext"), profile = path.join(dir, "profile");
await mkdir(ext, { recursive: true });
for (const n of ["manifest.json", "popup", "sidepanel", "src", "dist", "models", "icons"]) await cp(path.join(ROOT, n), path.join(ext, n), { recursive: true }).catch(() => {});
const manifest = JSON.parse(await readFile(path.join(ext, "manifest.json"), "utf8"));
manifest.host_permissions = ["http://127.0.0.1/*", ...(WITH_MODEL ? manifest.optional_host_permissions || [] : [])];
await writeFile(path.join(ext, "manifest.json"), JSON.stringify(manifest));

const cdp = launchPipe(exe, [`--user-data-dir=${profile}`, "--enable-unsafe-extension-debugging", "--no-first-run", "--no-default-browser-check", "about:blank"]);
let extId = null; const live = new Map();
const isSw = i => extId && i.type === "service_worker" && i.url === `chrome-extension://${extId}/src/background.js`;
const isOffscreen = i => extId && i.url.startsWith(`chrome-extension://${extId}/src/nerHost.html`);
const swEvents = []; const offscreenIds = new Set();
cdp.on(m => {
  if (m.method === "Target.targetCreated" || m.method === "Target.targetInfoChanged") { const i = m.params.targetInfo; if (!live.has(i.targetId) && isSw(i)) swEvents.push({ e: "start", t: Date.now() }); if (isOffscreen(i)) offscreenIds.add(i.targetId); live.set(i.targetId, i); }
  if (m.method === "Target.targetDestroyed") { const i = live.get(m.params.targetId); live.delete(m.params.targetId); if (i && isSw(i)) swEvents.push({ e: "stop", t: Date.now() }); }
});
const swAlive = () => [...live.values()].some(isSw);
const offscreenOpen = () => [...live.values()].some(isOffscreen);
async function waitFor(pred, ms, step = 50) { const end = Date.now() + ms; while (Date.now() < end) { const v = await pred(); if (v) return v; await sleep(step); } return null; }
async function openTab(url) { const { targetId } = await cdp.send("Target.createTarget", { url }); const s = await cdp.attach(targetId); return { targetId, s }; }
const closeTab = t => cdp.send("Target.closeTarget", { targetId: t.targetId }).catch(() => {});
const extReady = s => waitFor(() => cdp.evaluate(s, "location.protocol==='chrome-extension:'&&document.readyState==='complete'&&!!globalThis.chrome?.runtime?.sendMessage").catch(() => false), 15_000);

// In-page readiness clock: a MutationObserver installed before the document is parsed records performance.now()
// (milliseconds since this navigation started) the first time the ready condition holds.
const READY = {
  popup: `!!document.querySelector("#goalInput")&&/start guiding/i.test(document.body?.innerText||"")`,
  sidepanel: `(document.querySelector("#status")?.textContent||"Connecting…")!=="Connecting…"`,
};
async function timedLoad(url, condition) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" }); const s = await cdp.attach(targetId);
  await cdp.send("Page.enable", {}, s);
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `(()=>{const ok=()=>{try{return ${condition}}catch{return false}};const mark=()=>{if(!window.__rxReady&&ok())window.__rxReady=performance.now();return !!window.__rxReady};const mo=new MutationObserver(()=>{if(mark())mo.disconnect()});mo.observe(document,{subtree:true,childList:true,characterData:true,attributes:true});})()` }, s);
  await cdp.send("Page.navigate", { url }, s);
  const ready = await waitFor(() => cdp.evaluate(s, "window.__rxReady||0").catch(() => 0), 15_000, 20);
  const nav = await cdp.evaluate(s, `(()=>{const n=performance.getEntriesByType("navigation")[0];return n?{dcl:n.domContentLoadedEventEnd,load:n.loadEventEnd}:null})()`).catch(() => null);
  return { t: { targetId, s }, readyMs: ready || null, dclMs: nav?.dcl ?? null, loadMs: nav?.load ?? null };
}

// OS-level process memory and CPU for every process of this browser instance (Windows).
async function processSample() {
  const info = (await cdp.send("SystemInfo.getProcessInfo")).processInfo;
  const ids = info.map(p => p.id).filter(Boolean);
  let privateMB = null, workingSetMB = null;
  if (process.platform === "win32" && ids.length) {
    // A process can exit between the two calls; Get-Process then exits 1 but still prints the rest.
    let json; try { json = execFileSync("powershell", ["-NoProfile", "-Command", `Get-Process -Id ${ids.join(",")} -ErrorAction SilentlyContinue | Select-Object Id,PrivateMemorySize64,WorkingSet64 | ConvertTo-Json -Compress`], { encoding: "utf8" }); } catch (e) { json = e.stdout; }
    const rows = [].concat(JSON.parse(json || "[]"));
    privateMB = Number((rows.reduce((a, r) => a + r.PrivateMemorySize64, 0) / 1048576).toFixed(1));
    workingSetMB = Number((rows.reduce((a, r) => a + r.WorkingSet64, 0) / 1048576).toFixed(1));
  }
  return { processes: info.length, byType: info.reduce((a, p) => (a[p.type] = (a[p.type] || 0) + 1, a), {}), cpuByPid: Object.fromEntries(info.map(p => [p.id, p.cpuTime || 0])), privateMB, workingSetMB };
}
const memSample = async () => { const { cpuByPid, ...rest } = await processSample(); return rest; };
async function idleWindow(label) {
  const a = await processSample(); await sleep(IDLE_S * 1000); const b = await processSample();
  // CPU per process id: processes alive at both samples contribute their delta, processes started during the
  // window contribute all of their CPU time; CPU of processes that exited during the window is not visible.
  const used = Object.entries(b.cpuByPid).reduce((acc, [pid, t]) => acc + (pid in a.cpuByPid ? t - a.cpuByPid[pid] : t), 0);
  const exited = Object.keys(a.cpuByPid).filter(pid => !(pid in b.cpuByPid)).length;
  out.idle[label] = { seconds: IDLE_S, cpuSecondsUsed: Number(used.toFixed(2)), cpuPercentOfOneCore: Number((used / IDLE_S * 100).toFixed(2)), processesExitedDuringWindow: exited, privateMBStart: a.privateMB, privateMBEnd: b.privateMB, swAliveAtEnd: swAlive(), offscreenOpenAtEnd: offscreenOpen() };
  log(`idle ${label}`, out.idle[label]);
}
// In-page helper for direct offscreen-host jobs. The service worker now closes the host when nothing needs it
// (Phase 14), so the harness recreates it the same way before sending, and every job has a timeout.
const HOST_JOB = `async function hostJob(operation,payload){const url=chrome.runtime.getURL("src/nerHost.html");const open=await chrome.runtime.getContexts({contextTypes:["OFFSCREEN_DOCUMENT"],documentUrls:[url]});if(!open.length)await chrome.offscreen.createDocument({url:"src/nerHost.html",reasons:["WORKERS"],justification:"perf"}).catch(()=>{});const id="perf-"+operation+"-"+Math.random().toString(36).slice(2);return await new Promise(resolve=>{const timer=setTimeout(()=>{chrome.runtime.onMessage.removeListener(on);resolve({ready:false,code:"PERF_TIMEOUT"})},120000);const on=m=>{if(m?.id===id){clearTimeout(timer);chrome.runtime.onMessage.removeListener(on);resolve(m)}};chrome.runtime.onMessage.addListener(on);chrome.runtime.sendMessage({type:"LLM_HOST_JOB",target:"ner-host",id,operation,payload})})}`;
const heap = async s => Number(((await cdp.send("Runtime.getHeapUsage", {}, s)).usedSize / 1048576).toFixed(2));

let version = "unknown";
try {
  version = (await cdp.send("Browser.getVersion")).product;
  out.conditions = { browser: BROWSER, product: version, platform: `${process.platform} ${process.arch}`, cpu: cpus()[0]?.model, logicalCores: cpus().length, ramGB: Math.round(totalmem() / 2 ** 30), headless: false, profile: "fresh temporary", samples: N, wakeSamples: WAKE, idleSeconds: IDLE_S, date: new Date().toISOString().slice(0, 10), percentiles: "nearest-rank" };
  log("browser", version);
  await cdp.send("Target.setDiscoverTargets", { discover: true });
  await sleep(30_000); // browser first-run work (component updates, profile creation) settles before the baseline

  // ---------- baseline before the extension exists ----------
  out.memory.baselineNoExtension = await memSample();
  await idleWindow("baselineNoExtension");

  // ---------- extension startup (cold, once per install) ----------
  const tInstall = Date.now();
  ({ id: extId } = await cdp.send("Extensions.loadUnpacked", { path: ext }));
  const installMs = Date.now() - tInstall;
  for (const i of await cdp.targets()) { if (!live.has(i.targetId) && isSw(i)) swEvents.push({ e: "start", t: Date.now() }); live.set(i.targetId, i); }
  await waitFor(() => swAlive(), 10_000);
  const swStartMs = (swEvents.find(e => e.e === "start")?.t ?? NaN) - tInstall;
  out.startup.install = { loadUnpackedMs: installMs, serviceWorkerRunningAfterMs: swStartMs, n: 1, note: "loadUnpacked includes reading and validating the unpacked directory" };
  log("install", out.startup.install);
  await sleep(10_000); // let first-run work settle before timing page loads
  const fixtureTab = await openTab(`${base}/fixture.html`); await sleep(800);

  // ---------- popup / side-panel page startup (worker warm) ----------
  const popupLoads = [], panelLoads = [];
  for (let i = 0; i < N; i++) { const r = await timedLoad(`chrome-extension://${extId}/popup/popup.html`, READY.popup); popupLoads.push(r); await closeTab(r.t); }
  for (let i = 0; i < N; i++) { const r = await timedLoad(`chrome-extension://${extId}/sidepanel/sidepanel.html`, READY.sidepanel); panelLoads.push(r); await closeTab(r.t); }
  const summarise = loads => ({ firstLoadReadyMs: loads[0].readyMs, warm: { readyMs: stats(loads.slice(1).map(l => l.readyMs)), domContentLoadedMs: stats(loads.slice(1).map(l => l.dclMs)) }, failures: loads.filter(l => !l.readyMs).length });
  out.startup.popupPage = { ...summarise(popupLoads), ready: "goal input and start button rendered", worker: "running" };
  out.startup.sidePanelPage = { ...summarise(panelLoads), ready: "first state received from the service worker over the port", worker: "running" };
  log("popup page startup", out.startup.popupPage); log("side panel page startup", out.startup.sidePanelPage);

  // ---------- messaging (warm worker) ----------
  const popup = await openTab(`chrome-extension://${extId}/popup/popup.html`); await extReady(popup.s);
  const rtt = await cdp.evaluate(popup.s, `(async()=>{const o=[];for(let i=0;i<${N * 5};i++){const s=performance.now();await chrome.runtime.sendMessage({type:"GET_DETECTION_STATUS"});o.push(performance.now()-s)}return o})()`);
  out.messaging.popupToWorkerRoundTripMs = { warm: stats(rtt), message: "GET_DETECTION_STATUS" };
  log("message round trip (warm)", out.messaging.popupToWorkerRoundTripMs);

  // ---------- page extraction and redaction ----------
  const tabIdOf = urlPattern => cdp.evaluate(popup.s, `(async()=>(await chrome.tabs.query({url:${JSON.stringify(urlPattern)}}))[0]?.id??null)()`);
  for (const [name, url] of [["small", "/fixture.html"], ["medium", "/medium"], ["large", "/large"]]) {
    const tab = name === "small" ? fixtureTab : await openTab(base + url);
    await sleep(800);
    const contexts = [];
    const listener = m => { if (m.sessionId === tab.s && m.method === "Runtime.executionContextCreated" && m.params.context.auxData?.type === "isolated") contexts.push(m.params.context.id); };
    cdp.on(listener);
    const tabId = await tabIdOf(`${base}${url}*`);
    const scan = await cdp.evaluate(popup.s, `(async()=>{const o=[];for(let i=0;i<${N + 1};i++){const s=performance.now();const r=await chrome.runtime.sendMessage({type:"SCAN_PAGE",tabId:${tabId}});o.push({ms:performance.now()-s,ok:!!r?.ok,hits:r?.hitCount||0})}return o})()`);
    // Isolated world of the extension's page scripts: time extraction and redaction separately.
    let split = null;
    for (const contextId of contexts) {
      const r = await cdp.send("Runtime.evaluate", { contextId, awaitPromise: true, returnByValue: true, expression: `(async()=>{if(!window.Redactron?.extractSnapshot)return null;const ex=[],rd=[],tot=[];let els=0,hits=0;for(let i=0;i<${N};i++){let mid=0;const s=performance.now();const res=await window.Redactron.extractSnapshot({maxElements:250,detectSensitive:async()=>{mid=performance.now();return {status:"fallback_rules_only",spans:{}}}});const e=performance.now();ex.push(mid-s);rd.push(e-mid);tot.push(e-s);els=res.snapshot.elements.length;hits=res.hitCount}return {ex,rd,tot,els,hits}})()` }, tab.s);
      if (r.result?.value) { split = r.result.value; break; }
    }
    // Cold scans: each fresh document needs script injection, so every new tab gives one cold sample.
    const coldScans = [];
    for (let k = 0; k < Math.max(3, Math.round(N / 4)); k++) {
      const fresh = await openTab(`${base}${url}${url.includes("?") ? "&" : "?"}cold=${k}`); await sleep(600);
      const fid = await tabIdOf(`${base}${url}*cold=${k}`);
      coldScans.push(await cdp.evaluate(popup.s, `(async()=>{const s=performance.now();const r=await chrome.runtime.sendMessage({type:"SCAN_PAGE",tabId:${fid}});return r?.ok?performance.now()-s:NaN})()`));
      await closeTab(fresh);
    }
    out.extraction[name] = {
      page: name === "small" ? "tests/e2e/fixture.html" : name === "medium" ? "100 text rows + 40 inputs + 8 links" : "1000 text rows + 300 inputs + 60 links",
      scanRoundTripMs: { cold: stats([scan[0].ms, ...coldScans]), coldIncludes: "first scan of a fresh document: script injection + extraction + redaction + messaging", warm: stats(scan.slice(1).map(x => x.ms)) },
      elementsInSnapshot: split?.els ?? null, hits: split?.hits ?? scan[0].hits,
      inPage: split ? { extractionMs: stats(split.ex), redactionMs: stats(split.rd), totalMs: stats(split.tot) } : "isolated world not found",
      allOk: scan.every(x => x.ok),
    };
    log(`extraction ${name}`, out.extraction[name]);
    if (name !== "small") await closeTab(tab);
  }

  // ---------- guide: time to the first proposal (start -> approval pending), then stop ----------
  const guideFirstProposal = async (fromSession, reps) => { const times = [];
    for (let k = 0; k < reps; k++) {
      const g = await openTab(`${base}/fixture.html?guide=${k}-${Date.now()}`); await sleep(700);
      const gid = await cdp.evaluate(fromSession, `(async()=>(await chrome.tabs.query({url:"${base}/fixture.html?guide=${k}-*"}))[0]?.id??null)()`);
      const gs = Date.now();
      const started = await cdp.evaluate(fromSession, `chrome.runtime.sendMessage({type:"START_AGENT",goal:"click Continue",tabId:${gid}})`);
      const proposed = started?.ok ? await waitFor(async () => (await cdp.evaluate(fromSession, `chrome.runtime.sendMessage({type:"GET_AGENT_STATE"})`))?.awaitingDecision === true, 60_000, 100) : null;
      times.push(proposed ? Date.now() - gs : NaN);
      await cdp.evaluate(fromSession, `chrome.runtime.sendMessage({type:"STOP_AGENT"})`); await sleep(1500); await closeTab(g);
    } return times; };
  const rulesGuide = await guideFirstProposal(popup.s, Math.max(3, Math.round(N / 4)));
  out.guide = { firstProposalRulesOnlyMs: { ...stats(rulesGuide), page: "tests/e2e/fixture.html", includes: "START_AGENT to approval pending: injection, snapshot, redaction, planning, policy; timed from the popup with 100 ms polling" } };
  log("guide first proposal (rules only)", out.guide.firstProposalRulesOnlyMs);

  // ---------- concurrent tabs ----------
  const TABS = 8, ROUNDS = Math.max(3, Math.round(N / 4)), extra = [];
  for (let i = 0; i < TABS; i++) extra.push(await openTab(`${base}/fixture.html?tab=${i}`));
  await sleep(1500);
  const ids = await cdp.evaluate(popup.s, `(async()=>(await chrome.tabs.query({url:"${base}/fixture.html?tab=*"})).map(t=>t.id))()`);
  const conc = await cdp.evaluate(popup.s, `(async()=>{const ids=${JSON.stringify(ids)};const first=[];for(const id of ids){const s=performance.now();await chrome.runtime.sendMessage({type:"SCAN_PAGE",tabId:id});first.push(performance.now()-s)}const per=[],rounds=[];let ok=true;for(let r=0;r<${ROUNDS};r++){const s=performance.now();const res=await Promise.all(ids.map(async id=>{const t=performance.now();const x=await chrome.runtime.sendMessage({type:"SCAN_PAGE",tabId:id});per.push(performance.now()-t);return x}));rounds.push(performance.now()-s);ok=ok&&res.every(x=>x?.ok)}return {first,per,rounds,ok}})()`);
  out.concurrency = { tabs: ids.length, rounds: ROUNDS, firstScanPerTabSequentialMs: stats(conc.first), concurrentScanPerTabMs: stats(conc.per), roundWallMs: stats(conc.rounds), allOk: conc.ok, comparedWith: "extraction.small.scanRoundTripMs.warm (one tab, sequential, same session)" };
  log("concurrent tabs", out.concurrency);
  for (const t of extra) await closeTab(t);
  out.memory.extensionPagesOpen = await memSample();
  const panelTab = await openTab(`chrome-extension://${extId}/sidepanel/sidepanel.html`); await extReady(panelTab.s);
  out.memory.heapMB = { popupPage: await heap(popup.s), sidePanelPage: await heap(panelTab.s), fixtureWithPageScripts: await heap(fixtureTab.s) };
  const plain = await openTab(`${base}/fixture.html?plain`); await sleep(1000); out.memory.heapMB.fixtureWithoutPageScripts = await heap(plain.s); await closeTab(plain);
  await closeTab(panelTab);

  // ---------- worker restart: cold-worker message latency after real idle termination ----------
  const wake = [];
  for (let i = 0; i < WAKE; i++) {
    await closeTab(popup); popup.targetId = null;
    const stopped = await waitFor(() => !swAlive(), 180_000, 500);
    if (!stopped) { out.notes.push(`wake sample ${i}: worker did not stop within 180 s`); break; }
    await sleep(2000);
    const r = await timedLoad(`chrome-extension://${extId}/popup/popup.html`, READY.popup);
    const restarted = swEvents.filter(e => e.e === "start").at(-1);
    wake.push({ readyMs: r.readyMs, workerRestarted: !!restarted });
    Object.assign(popup, r.t);
  }
  out.worker.popupReadyWithColdWorkerMs = { ...stats(wake.map(w => w.readyMs)), samples: wake, comparedWith: "startup.popupPage.warm.readyMs (worker already running)" };
  out.worker.serviceWorkerStartsStops = swEvents.reduce((a, e) => (a[e.e] = (a[e.e] || 0) + 1, a), {});
  log("popup ready, cold worker", out.worker.popupReadyWithColdWorkerMs);
  await extReady(popup.s);
  await sleep(2000);
  const contextsNoModel = await cdp.evaluate(popup.s, `chrome.runtime.getContexts({contextTypes:["OFFSCREEN_DOCUMENT"]}).then(c=>c.length)`);
  out.worker.offscreenDocumentsCreatedWithoutModel = offscreenIds.size;
  out.worker.offscreenOpenWithoutModelPerChrome = contextsNoModel;
  log("offscreen without model", { targetsSeen: offscreenIds.size, openPerChrome: contextsNoModel });
  await closeTab(popup); await closeTab(fixtureTab);
  await waitFor(() => !swAlive(), 180_000, 500);
  out.memory.afterIdleNoModel = await memSample();
  await idleWindow("extensionInstalledIdleNoModel");

  // ---------- optional model: initialisation, inference, repeated inference ----------
  if (WITH_MODEL) {
    const p = await openTab(`chrome-extension://${extId}/popup/popup.html`); await extReady(p.s);
    let t = Date.now();
    const setup = await cdp.evaluate(p.s, `chrome.runtime.sendMessage({type:"PREPARE_LOCAL_MODEL_DOWNLOAD"})`);
    out.model.downloadAndFirstInitSeconds = { value: Number(((Date.now() - t) / 1000).toFixed(1)), n: 1, ok: setup?.ok === true, note: "network-dependent: about 23 MB from Hugging Face" };
    log("model download + first init", out.model.downloadAndFirstInitSeconds);
    out.model.hostClosedAfterDownload = !!(await waitFor(() => !offscreenOpen(), 10_000, 100));
    log("host closed after download", out.model.hostClosedAfterDownload);
    // Host warm-up: after the download the service worker closes the host, so recreate it and load the model once.
    const warmup = await cdp.evaluate(p.s, `(async()=>{${HOST_JOB};const s=performance.now();const r=await hostJob("STATUS");return {ms:performance.now()-s,ready:r.ready===true,code:r.code||null}})()`);
    log("model host warm-up", warmup);
    const rank = async (count, reps) => cdp.evaluate(p.s, `(async()=>{${HOST_JOB};const cands=Array.from({length:${count}},(_,i)=>({rid:"r"+i,descriptor:"button: Continue to step "+i+" (in main)"}));const times=[];for(let r=0;r<${reps};r++){const s=performance.now();const res=await hostJob("RANK_CANDIDATES",{goal:"continue to the next step",candidates:cands});times.push({ms:performance.now()-s,ok:res.ready===true&&Array.isArray(res.scores)&&res.scores.length===${count},code:res.code||null})}return times})()`);
    out.model.inferenceMs = {};
    for (const count of [10, 50, 250]) {
      const r = await rank(count, N + 1);
      out.model.inferenceMs[`${count}Candidates`] = { firstCall: Number(r[0].ms.toFixed(1)), warm: stats(r.slice(1).map(x => x.ms)), allOk: r.every(x => x.ok) };
      log(`inference ${count} candidates`, out.model.inferenceMs[`${count}Candidates`]);
    }
    out.model.inferenceIncludes = "extension messaging to the offscreen document and worker, tokenization, ONNX inference over goal + candidates, cosine scoring";
    const off = [...live.values()].find(isOffscreen);
    if (off) {
      const os = await cdp.attach(off.targetId);
      out.memory.heapMB.offscreenDocument = await heap(os);
      out.memory.modelLoaded = await memSample();
    }
    // Cold model initialisation from the local cache: close the offscreen document, create it again the way the
    // service worker does, and ask the worker for STATUS (which loads and verifies the cached model).
    const coldInit = [];
    for (let i = 0; i < Math.max(3, WAKE); i++) {
      await cdp.evaluate(p.s, `chrome.offscreen.closeDocument().catch(()=>{})`); await waitFor(() => !offscreenOpen(), 5000);
      const r = await cdp.evaluate(p.s, `(async()=>{${HOST_JOB};const s=performance.now();const res=await hostJob("STATUS");return {ms:performance.now()-s,ready:res.ready===true}})()`);
      coldInit.push(r);
    }
    out.model.coldInitFromCacheMs = { ...stats(coldInit.map(x => x.ms)), allReady: coldInit.every(x => x.ready), includes: "offscreen document creation, worker start, WASM compile, model read from IndexedDB with hash check, session creation" };
    log("model cold init from cache", out.model.coldInitFromCacheMs);
    const firstAfterCold = await rank(50, 1);
    out.model.firstInferenceAfterColdInitMs50 = Number(firstAfterCold[0].ms.toFixed(1));
    // Product path: a real guide with the model installed creates the host, and ending the guide closes it.
    await cdp.evaluate(p.s, `chrome.offscreen.closeDocument().catch(()=>{})`); await waitFor(() => !offscreenOpen(), 5000);
    const g = await openTab(`${base}/fixture.html?guide=host`); await sleep(800);
    const gid = await cdp.evaluate(p.s, `(async()=>(await chrome.tabs.query({url:"${base}/fixture.html?guide=host*"}))[0]?.id??null)()`);
    const started = await cdp.evaluate(p.s, `chrome.runtime.sendMessage({type:"START_AGENT",goal:"click Continue",tabId:${gid}})`);
    await waitFor(async () => (await cdp.evaluate(p.s, `chrome.runtime.sendMessage({type:"GET_AGENT_STATE"})`))?.awaitingDecision === true, 60_000, 200);
    const hostDuringGuide = offscreenOpen();
    await cdp.evaluate(p.s, `chrome.runtime.sendMessage({type:"STOP_AGENT"})`);
    const closedAfter = await waitFor(() => !offscreenOpen(), 15_000, 100);
    out.model.hostLifecycle = { guideStarted: started?.ok === true, hostOpenDuringGuide: hostDuringGuide, hostClosedAfterGuideEnded: !!closedAfter };
    log("model host lifecycle", out.model.hostLifecycle);
    await closeTab(g);
    // Same measurement as the rules-only guide, same page and session; the host is closed between guides, so each
    // sample includes host creation and model initialisation from the cache.
    const modelGuide = await guideFirstProposal(p.s, Math.max(3, Math.round(N / 4)));
    out.guide.firstProposalWithModelColdHostMs = { ...stats(modelGuide), comparedWith: "guide.firstProposalRulesOnlyMs" };
    log("guide first proposal (model, cold host)", out.guide.firstProposalWithModelColdHostMs);
    await closeTab(p);
    await waitFor(() => !swAlive(), 180_000, 500);
    out.memory.afterIdleModelInstalled = await memSample();
    await idleWindow("extensionIdleAfterModelUse");
  }

  // ---------- service-worker heap (attaching now keeps it alive, so this is last) ----------
  const p2 = await openTab(`chrome-extension://${extId}/popup/popup.html`); await extReady(p2.s);
  const sw = [...live.values()].find(isSw);
  if (sw) out.memory.heapMB.serviceWorker = await heap(await cdp.attach(sw.targetId));
  log("heap MB", out.memory.heapMB);
  log("memory (process private MB)", Object.fromEntries(Object.entries(out.memory).filter(([k]) => k !== "heapMB").map(([k, v]) => [k, v.privateMB])));
} catch (e) { out.notes.push(`script error: ${String(e.stack || e).split("\n").slice(0, 3).join(" | ")}`); console.error(e); process.exitCode = 1; }
finally {
  if (process.argv.includes("--evidence")) {
    const dirOut = path.join(ROOT, "docs", "performance", "evidence"); await mkdir(dirOut, { recursive: true });
    const ver = version.split("/")[1] || version;
    await writeFile(path.join(dirOut, `browser-${BROWSER}-${ver}.json`), JSON.stringify({ script: "scripts/perf/measure-browser.mjs", ...out }, null, 2) + "\n");
  }
  await cdp.close(); server.close(); await sleep(3500); await rm(dir, { recursive: true, force: true }).catch(() => {});
}
