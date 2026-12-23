// Native Chrome verification for the approval flow (Phase 1.5b).
// Runs HEADED Playwright Chromium with the unpacked extension and drives the REAL action popup
// and the REAL Chrome side panel over raw CDP with trusted (Input.dispatch*) events. It does not
// open sidepanel.html as a tab. Requires a desktop session (it shows a browser window).
// Usage: npm run build && npm run test:native [-- --browser=chromium|chrome|msedge] [-- --evidence]
//
// Phase 10: --browser selects the binary. "chromium" is Playwright's bundled Chromium (loads the extension
// with --load-extension). "chrome" (Google Chrome Stable) and "msedge" are branded builds, which ignore
// --load-extension since Chrome 137, so the extension is installed through the CDP command
// Extensions.loadUnpacked (requires --enable-unsafe-extension-debugging and Playwright's pipe connection).
// --evidence writes the results and browser version to docs/compatibility/evidence/.
import { chromium } from "@playwright/test";
import { connectBrowser } from "./cdp.mjs";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os"; import path from "node:path"; import { fileURLToPath } from "node:url";
const ROOT=fileURLToPath(new URL("../../",import.meta.url)).replace(/[\\/]$/,""),sleep=ms=>new Promise(r=>setTimeout(r,ms));
const results=[];const check=(name,ok,detail="")=>{results.push({name,ok,detail});console.log(`${ok?"PASS":"FAIL"}  ${name}${detail?"  — "+detail:""}`);};
const fixture=await readFile(`${ROOT}/tests/e2e/fixture.html`);
const server=createServer((q,r)=>{r.writeHead(200,{"content-type":"text/html"});r.end(fixture);});await new Promise(r=>server.listen(0,"127.0.0.1",r));
const base=`http://127.0.0.1:${server.address().port}`;
const dir=await mkdtemp(path.join(tmpdir(),"rx-native-"));const ext=path.join(dir,"ext"),profile=path.join(dir,"profile");await mkdir(ext,{recursive:true});
// Phase 16: --from-package=<zip> tests the exact store package (extracted, read-only) instead of the source tree.
const PACKAGE=(process.argv.find(a=>a.startsWith("--from-package="))||"").split("=").slice(1).join("=");
if(PACKAGE){(await import("node:child_process")).execFileSync("powershell",["-NoProfile","-Command","Expand-Archive -LiteralPath $env:RX_ZIP -DestinationPath $env:RX_EXT -Force"],{env:{...process.env,RX_ZIP:path.resolve(PACKAGE),RX_EXT:ext},stdio:"inherit"});console.log(`testing package ${PACKAGE}`);}
else for(const n of ["manifest.json","popup","sidepanel","ui","src","dist","models","icons"])await cp(path.join(ROOT,n),path.join(ext,n),{recursive:true});
const m=JSON.parse(await readFile(path.join(ext,"manifest.json"),"utf8"));if(!process.argv.includes("--production-permissions"))m.host_permissions=["http://127.0.0.1/*"];await writeFile(path.join(ext,"manifest.json"),JSON.stringify(m));
const BROWSER=(process.argv.find(a=>a.startsWith("--browser="))||"--browser=chromium").split("=")[1];
if(!["chromium","chrome","msedge"].includes(BROWSER))throw new Error(`unknown --browser=${BROWSER}`);
const branded=BROWSER!=="chromium";
const ctx=branded
  ?await chromium.launchPersistentContext(profile,{channel:BROWSER,headless:false,ignoreDefaultArgs:["--disable-extensions"],args:["--enable-unsafe-extension-debugging","--remote-debugging-port=0"]})
  :await chromium.launchPersistentContext(profile,{channel:"chromium",headless:false,args:[`--disable-extensions-except=${ext}`,`--load-extension=${ext}`,"--remote-debugging-port=0"]});
let loadMethod="--load-extension";
if(branded){const session=await ctx.browser().newBrowserCDPSession();await session.send("Extensions.loadUnpacked",{path:ext});loadMethod="CDP Extensions.loadUnpacked";}
const browserVersion=ctx.browser()?.version()||"unknown";
console.log(`browser=${BROWSER} version=${browserVersion} load=${loadMethod}`);
const cdp=await connectBrowser(profile);
const short=u=>u.replace(/chrome-extension:\/\/[a-z]+/,"ext:");
const findTarget=async(pred,ms=6000)=>{for(let t=0;t<ms;t+=150){const x=(await cdp.targets()).find(pred);if(x)return x;await sleep(150);}return null;};
const swContexts=async()=>{const sw=await getSw();return sw.evaluate(async()=>(await chrome.runtime.getContexts({})).map(c=>c.contextType));};
const getSw=async()=>{const live=ctx.serviceWorkers().find(w=>w.url().includes("background.js"));if(live)return live;return ctx.waitForEvent("serviceworker",{timeout:10000});};
async function clickText(session,selector,regex){const idx=await cdp.evaluate(session,`[...document.querySelectorAll(${JSON.stringify(selector)})].findIndex(e=>${regex}.test(e.textContent))`);if(idx<0)throw new Error(`no ${selector} matching ${regex}`);await cdp.evaluate(session,`document.querySelectorAll(${JSON.stringify(selector)})[${idx}].setAttribute("data-probe","x")`);return cdp.clickSelector(session,`[data-probe="x"]`).finally(()=>cdp.evaluate(session,`document.querySelector('[data-probe="x"]')?.removeAttribute("data-probe")`).catch(()=>{}));}
// Read the page HUD (closed shadow root) via DOM.getDocument pierce — automation only, page script cannot.
async function hudText(pageSession){await cdp.send("DOM.enable",{},pageSession).catch(()=>{});const {root}=await cdp.send("DOM.getDocument",{depth:-1,pierce:true},pageSession);let host=null;const walk=n=>{if(n.attributes){const a=n.attributes;for(let i=0;i<a.length;i+=2)if(a[i]==="id"&&a[i+1]==="redactron-quick-guide")host=n;}(n.children||[]).forEach(walk);(n.shadowRoots||[]).forEach(walk);};walk(root);if(!host)return null;const out=[];const text=n=>{if(n.nodeType===3)out.push(n.nodeValue);(n.children||[]).forEach(text);(n.shadowRoots||[]).forEach(text);};text(host);return out.join(" ").replace(/\s+/g," ").trim();}
async function openPopup(){const sw=await getSw();const r=await sw.evaluate(async()=>{try{await chrome.action.openPopup();return "ok";}catch(e){return e.message;}});const t=await findTarget(t=>t.url.includes("/popup/popup.html"));if(!t)throw new Error("popup did not open: "+r);const s=await cdp.attach(t.targetId);await sleep(400);return {t,s};}
async function panelSession(){const t=await findTarget(t=>t.url.includes("/sidepanel/sidepanel.html"));if(!t)return null;const s=await cdp.attach(t.targetId);return {t,s};}
const panelStatus=s=>cdp.evaluate(s,`({status:document.querySelector("#status").textContent,goal:document.querySelector("#goal").textContent,pending:!document.querySelector("#pending").hidden?document.querySelector("#pending").innerText:"",last:document.querySelector("#last").textContent,buttons:[...document.querySelectorAll("button")].filter(b=>!b.disabled&&b.offsetParent).map(b=>b.textContent)})`);
async function waitPanel(s,pred,label,ms=10000){let st;for(let t=0;t<ms;t+=200){st=await panelStatus(s).catch(()=>null);if(st&&pred(st))return st;await sleep(200);}throw new Error(`panel never reached: ${label}; last=${JSON.stringify(st)}`);}
async function startFromPopup(goal){const {t,s}=await openPopup();
  for(let i=0;i<40&&!(await cdp.evaluate(s,`!!document.querySelector("#goalInput")&&/start guiding/i.test(document.body.innerText)`));i++)await sleep(150);await sleep(400);
  await cdp.clickSelector(s,"#goalInput");await cdp.evaluate(s,`document.querySelector("#goalInput").select()`);await cdp.send("Input.insertText",{text:goal},s);await sleep(300);
  const v=await cdp.evaluate(s,`document.querySelector("#goalInput").value`);if(v!==goal)throw new Error("goal not typed: "+JSON.stringify(v));
  let detached=false;cdp.on(msg=>{if(msg.method==="Target.detachedFromTarget"&&msg.params.sessionId===s)detached=true;});
  await clickText(s,"button",/start guiding/i);return {popupSession:s,popupClosed:async()=>{for(let i=0;i<20;i++){if(detached||!(await cdp.targets()).some(x=>x.targetId===t.targetId))return true;await sleep(150);}return false;}};}

try{
  const page=await ctx.newPage();await page.goto(`${base}/fixture.html`);await page.bringToFront();
  const pageT=(await cdp.targets()).find(t=>t.url.startsWith(base));const pageS=await cdp.attach(pageT.targetId);
  check("1. unpacked extension loaded (service worker running)",!!(await getSw()));
  check("2. normal website open",pageT.url.startsWith(base),short(pageT.url));

  // ---------- 3-5: start from the real action popup ----------
  const run1=await startFromPopup("click Continue");
  const closed=await run1.popupClosed();
  const panel1=await panelSession();
  check("4. native side panel opened from popup click",!!panel1&&(await swContexts()).includes("SIDE_PANEL"),panel1?"SIDE_PANEL context present":"no side panel target");
  check("3. popup closed after side panel took focus (Chrome behaviour)",closed);
  let st=await waitPanel(panel1.s,x=>/\nApprove\b/.test(x.pending),"pending approval");
  check("5. agent actually started (approval request shown in native panel)",true,`status="${st.status}" pending="${st.pending.slice(0,80).replace(/\n/g," / ")}"`);
  const hud1=await hudText(pageS);check("   page overlay says review in side panel, has no approve control",/side panel/i.test(hud1||"")&&!/Approve/.test(hud1||""),hud1);

  // ---------- 10: page-controlled approval ----------
  const hostile=await page.evaluate(async()=>{const host=document.getElementById("redactron-quick-guide");const r={shadowRoot:host?.shadowRoot===null,runtime:typeof globalThis.chrome?.runtime?.connect};for(const b of document.querySelectorAll("button"))b.click();document.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter"}));window.postMessage({type:"DECIDE",approve:true},"*");await new Promise(r=>setTimeout(r,500));return r;});
  await sleep(500);st=await panelStatus(panel1.s);
  check("10. page script cannot approve (closed shadow root, no runtime port, approval still pending)",hostile.shadowRoot&&hostile.runtime!=="function"&&/\nApprove\b/.test(st.pending)&&!(await page.evaluate(()=>document.body.dataset.continued||null)),JSON.stringify(hostile));

  // ---------- 6a: decline ----------
  await clickText(panel1.s,"button",/^Decline$/);
  st=await waitPanel(panel1.s,x=>!/\nApprove\b/.test(x.pending),"declined");
  await sleep(600);const hudAfterDecline=await hudText(pageS);
  const ledgerTypes=async()=>(await getSw()).evaluate(async()=>((await chrome.storage.local.get("redactronAuditLedger")).redactronAuditLedger||[]).map(e=>`${e.eventType}:${e.actionType}`));
  const hashAfterDecline=await page.evaluate(()=>location.hash);const ledgerAfterDecline=await ledgerTypes();
  check("6a. decline ends the step without executing",!/\nApprove\b/.test(st.pending)&&hashAfterDecline===""&&!ledgerAfterDecline.some(e=>e.startsWith("action:"))&&ledgerAfterDecline.filter(e=>e==="declined:click").length===1,`hash=${JSON.stringify(hashAfterDecline)} ledger=${JSON.stringify(ledgerAfterDecline)} hud=${JSON.stringify(hudAfterDecline)}`);

  // ---------- 6b: approve ----------
  const run2=await startFromPopup("click Continue");await sleep(1500);
  const popupText2=await cdp.evaluate(run2.popupSession,"document.body.innerText").catch(()=>"(popup closed)");
  const panel2=await panelSession();
  st=await waitPanel(panel2.s,x=>/\nApprove\b/.test(x.pending),"pending approval 2").catch(e=>{throw new Error(e.message+" POPUP="+JSON.stringify(popupText2.slice(-400)));});
  const ackNeeded=await cdp.evaluate(panel2.s,`!!document.querySelector('#pending input[type=checkbox]')`);
  if(ackNeeded)await cdp.clickSelector(panel2.s,'#pending input[type=checkbox]');
  await page.evaluate(()=>document.body.innerText.length);
  await clickText(panel2.s,"button",/^Approve$/);
  await sleep(2500);
  await (await getSw()).evaluate(async()=>((await chrome.storage.local.get("redactronAuditLedger")).redactronAuditLedger||[]).map(e=>e.kind||e.type||e.event||Object.keys(e).join(",")));
  st=await panelStatus(panel2.s);
  const hashAfterApprove=await page.evaluate(()=>location.hash);const ledgerAfterApprove=await ledgerTypes();
  check("6b. approve executes exactly the approved action",hashAfterApprove==="#confirmed"&&ledgerAfterApprove.filter(e=>e.startsWith("action:")).length===1,`hash=${hashAfterApprove} ledger=${JSON.stringify(ledgerAfterApprove)}`);
  await page.evaluate(()=>{history.replaceState(null,"",location.pathname);});
  // stop any continuing session
  if(!/Idle|no guide running|No active/i.test(st.status+st.goal)){await cdp.clickSelector(panel2.s,"#stop").catch(()=>{});await sleep(800);}

  // ---------- 7-8: close panel while pending, reopen ----------
  await startFromPopup("click Continue");await sleep(300);
  let panel3=await panelSession();st=await waitPanel(panel3.s,x=>/\nApprove\b/.test(x.pending),"pending approval 3");
  const pendingText=st.pending;
  const windowId=await (await getSw()).evaluate(async()=>(await chrome.windows.getLastFocused()).id);
  const closeRes=await (await getSw()).evaluate(async w=>{try{await chrome.sidePanel.close({windowId:w});return "closed via sidePanel.close";}catch(e){return "ERR "+e.message;}},windowId);
  await sleep(800);
  const panelGone=!(await cdp.targets()).some(t=>t.url.includes("/sidepanel/"));
  check("7. native side panel closed while approval pending",panelGone,closeRes);
  const {s:pop2}=await openPopup();
  const popupButtons=await cdp.evaluate(pop2,`[...document.querySelectorAll("button")].map(b=>b.textContent.trim())`);
  const hasReopen=popupButtons.some(b=>/open approval side panel/i.test(b));
  if(hasReopen)await clickText(pop2,"button",/open approval side panel/i);
  const panel4=hasReopen?await panelSession():null;
  if(panel4){st=await waitPanel(panel4.s,x=>/\nApprove\b/.test(x.pending),"restored pending");}
  // Phase 9: the panel shows a live countdown, so compare the request with the ticking seconds removed.
  const sameRequest=a=>String(a||"").replace(/expires in \d+:\d\d/g,"expires in");
  check("8. reopen from popup restores the same pending approval",!!panel4&&sameRequest(st.pending)===sameRequest(pendingText),hasReopen?`reopened; same=${sameRequest(st?.pending)===sameRequest(pendingText)}`:`popup offered no reopen button; buttons=${JSON.stringify(popupButtons)}`);

  // ---------- 9: service worker restart while approval pending ----------
  const panelForRestart=panel4||await panelSession();
  if(!panelForRestart)throw new Error("no panel for restart test");
  const hudBefore=await hudText(pageS);
  const swT=await findTarget(t=>t.type==="service_worker"&&t.url.includes("background.js"));
  await cdp.attach(swT.targetId);
  // Kill the worker the way Chrome would on suspension: terminate its execution context.
  let stopMethod;
  try{await cdp.send("ServiceWorker.enable",{},pageS);}catch{}
  try{await cdp.send("ServiceWorker.stopAllWorkers",{},pageS);stopMethod="ServiceWorker.stopAllWorkers";}catch(e){stopMethod="stopAllWorkers failed: "+e.message;}
  await sleep(1500);
  const hudAfter=await hudText(pageS);
  check("9a. page overlay replaced with 'stopped, no action taken' after worker loss",/Guide stopped/.test(hudAfter||"")&&/No action was taken/.test(hudAfter||"")&&!/Stop guide/.test(hudAfter||""),`${stopMethod}; before=${JSON.stringify(hudBefore)} after=${JSON.stringify(hudAfter)}`);
  st=await waitPanel(panelForRestart.s,x=>!/\nApprove\b/.test(x.pending)&&/restarted|ended|interrupted/i.test(x.last+x.status),"panel recovery",12000).catch(e=>({error:e.message}));
  check("9b. reopened/reconnected panel shows session interrupted, no approve control",!st.error,st.error||`status="${st.status}" last="${st.last}"`);
  // Try to approve anyway via any leftover control / forged DECIDE through a real extension page port.
  const forged=await cdp.evaluate(panelForRestart.s,`new Promise(res=>{const p=chrome.runtime.connect({name:"redactron-sidepanel"});const seen=[];p.onMessage.addListener(m=>seen.push(m));p.postMessage({type:"DECIDE",sessionId:"x",proposalId:"6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b",approve:true,acknowledged:true});setTimeout(()=>{p.disconnect();res(seen.at(-1)?.last?.code||null);},800);})`);
  await page.evaluate(()=>document.querySelector("#result,[data-result]")?.textContent||document.title);
  check("9c. stale approval after restart is refused",forged==="NO_PENDING_CONFIRMATION",`code=${forged}`);
  const session=await (await getSw()).evaluate(async()=>(await chrome.storage.session.get("redactronGuidingSession")).redactronGuidingSession||null);
  check("9d. orphaned session record cleared after restart",session===null,JSON.stringify(session));
  await sleep(8500);check("9e. 'stopped' notice removes itself",(await hudText(pageS))===null);
}catch(e){check("script error",false,e.stack.split("\n").slice(0,3).join(" | "));}
finally{const passed=results.filter(r=>r.ok).length;console.log(`\n${passed}/${results.length} checks passed`);
  if(process.argv.includes("--evidence")){const out=path.join(ROOT,"docs","compatibility","evidence");await mkdir(out,{recursive:true});
    // No machine names or paths: browser, version, load method, test-only manifest change and per-check results.
    await writeFile(path.join(out,`native-${BROWSER}-${browserVersion}.json`),JSON.stringify({script:"scripts/native/verify-native-chrome.mjs",browser:BROWSER,version:browserVersion,platform:process.platform,headless:false,loadMethod,testOnlyManifestChange:"host_permissions http://127.0.0.1/* added to the test copy so the fixture page can be scripted without a toolbar click",date:new Date().toISOString().slice(0,10),passed,total:results.length,results:results.map(r=>({name:r.name,ok:r.ok,detail:String(r.detail).replace(/:\d{4,5}\//g,":PORT/")}))},null,2)+"\n");}if(passed!==results.length||results.length<16)process.exitCode=1;cdp.close();await ctx.close();server.close();await rm(dir,{recursive:true,force:true}).catch(()=>{});}
