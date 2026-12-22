import { buildUserPrompt, validateDisambiguation, proposalFromScores, collectSensitiveTokens, deterministicPlan, redactText, decomposeGoal, getGuidePhase, hydrateGoalValue, goalLiteralsFor } from "./agentLoop.js";
import { NER_MODEL_BUNDLED } from "./nerRelease.js";
import { userMessage, describePlaceholder, RISK_TEXT } from "./userMessages.js";
import { createCapability, authorizeCapability, cancelCapability, capabilityStatus, recordUserActivity, remainingCapabilityMs } from "./capabilityBroker.js";
import { createPendingConfirmation, createPendingChoice, evaluateDecision, evaluateChoice, panelView, sanitizeSummary, isBinding, DECISION_TTL_MS } from "./confirmationBroker.js";
import { evaluateActionPolicy, explainPolicy, verifyExecutionReport } from "./actionPolicy.js";
import { appendReceipt, verifyLedger, exportLedger, clearLedger } from "./auditLedger.js";
import { createGuidingSession, recordCompletedStep, wasStepCompleted } from "./guidingSession.js";

const MAX_STEPS=12;
const SESSION_KEY="redactronGuidingSession";
let agentState={running:false,sessionId:null,capability:null,goal:null,tabId:null,origin:null,history:[],stepCount:0,guidingSession:null,pendingChoices:null,approvedLiterals:[]};
const migration=(async()=>{
  let stored={};
  try{stored=await chrome.storage.local.get(null);}catch{}
  const legacyKeys=["llmProvider","geminiApiKey","groqApiKey","anthropicApiKey","openaiApiKey","apiKey"];
  const staleErrorKeys=Object.entries(stored||{}).filter(([key,value])=>key!=="redactronAuditLedger"&&(value==="WEBLLM_INIT_ERROR"||value?.code==="WEBLLM_INIT_ERROR")).map(([key])=>key);
  await chrome.storage.local.remove([...new Set([...legacyKeys,...staleErrorKeys])]);
})();
const pending=new Map();let offscreenCreation;let sequence=0;
const NER_MAX_IN_FLIGHT_PER_TAB=2,NER_MAX_TOTAL_CHARS=1_000_000,nerInFlight=new Map();
const MODEL_DOWNLOAD_ORIGINS=["https://huggingface.co/*","https://*.huggingface.co/*","https://hf.co/*","https://*.hf.co/*"];
let modelDownloadTask=null,modelDownloadCancelled=false;

/* ---- Side panel: the only context that can approve an action or pick a candidate ---- */
const SIDE_PANEL_PATH="sidepanel/sidepanel.html",SIDE_PANEL_PORT="redactron-sidepanel";
const panelPorts=new Set();
let pendingDecision=null,lastPanelEvent=null,startInFlight=false;
const SESSION_PORT="redactron-session",sessionPorts=new Set();
const INTERRUPTED_REASON="Redactron restarted, so the guide was ended. No action was taken. Start again from the Redactron popup.";
/* MV3 may terminate this worker. All approval state lives in memory, so it cannot safely
 * survive a restart: on boot, any session that storage.session still marks active is
 * orphaned. End it in its tab (clears the parked proposal and overlay) and tell the panel. */
const recovery=(async()=>{
  try{
    const stored=await chrome.storage.session.get(SESSION_KEY),orphan=stored?.[SESSION_KEY];
    if(!orphan?.active)return;
    await chrome.storage.session.remove(SESSION_KEY);
    lastPanelEvent={kind:"error",code:"SESSION_INTERRUPTED",reason:INTERRUPTED_REASON,ts:Date.now()};
    if(Number.isInteger(orphan.tabId)&&typeof orphan.sessionId==="string")await chrome.tabs.sendMessage(orphan.tabId,{type:"END_SESSION",sessionId:orphan.sessionId,reason:"SESSION_INTERRUPTED"}).catch(()=>{});
  }catch{}
})();
// Content scripts report the *page* URL as sender.url, and sidepanel.html is not web-accessible,
// so only an extension-origin document at this exact path can pass.
function isSidePanelSender(sender){return !!sender&&sender.id===chrome.runtime.id&&typeof sender.url==="string"&&sender.url.startsWith(chrome.runtime.getURL(SIDE_PANEL_PATH));}
chrome.runtime.onConnect?.addListener(port=>{
  if(port.name===SESSION_PORT){acceptSessionPort(port);return;}
  if(port.name!==SIDE_PANEL_PORT||!isSidePanelSender(port.sender)){try{port.disconnect();}catch{}return;}
  panelPorts.add(port);
  port.onDisconnect.addListener(()=>panelPorts.delete(port));
  port.onMessage.addListener(message=>{recovery.then(()=>handlePanelMessage(message));});
  recovery.then(()=>{try{port.postMessage(panelState());}catch{}});
});
/* Content-script liveness port for the active session. Its disconnect is how the page learns
 * that this worker (and therefore every pending approval) is gone; its pings keep the worker
 * alive while a session is active. Only the session's own tab, top frame, may hold one. */
function acceptSessionPort(port){
  const sender=port.sender||{},extensionPage=typeof sender.url==="string"&&sender.url.startsWith(chrome.runtime.getURL(""));
  if(sender.id!==chrome.runtime.id||extensionPage||!agentState.running||sender.tab?.id!==agentState.tabId||(sender.frameId!==undefined&&sender.frameId!==0)){try{port.disconnect();}catch{}return;}
  let bound=false;
  port.onMessage.addListener(message=>{
    if(message?.sessionId!==agentState.sessionId||!agentState.running){try{port.disconnect();}catch{}sessionPorts.delete(port);return;}
    if(!bound){bound=true;sessionPorts.add(port);}
  });
  port.onDisconnect.addListener(()=>sessionPorts.delete(port));
}
function closeSessionPorts(){for(const port of sessionPorts){try{port.disconnect();}catch{}}sessionPorts.clear();}
function panelState(){return{type:"STATE",running:!!agentState.running,sessionId:agentState.sessionId,goal:agentState.goal?describePlaceholder(redactText(String(agentState.goal))).slice(0,240):"",stepNumber:agentState.guidingSession?.stepNumber||0,pending:displayPending(panelView(pendingDecision?.state)),last:lastPanelEvent};}
// Phase 9: readable risk and value lines for the panel. Values are goal placeholders, described, never resolved.
function displayPending(view){if(view?.kind!=="confirm"||!view.summary)return view;return{...view,summary:{...view.summary,riskText:RISK_TEXT[view.summary.risk]||"Risk not rated",...(typeof view.summary.value==="string"?{valueText:describePlaceholder(view.summary.value).slice(0,200)}:{})}};}
function broadcastPanel(){const state=panelState();for(const port of panelPorts){try{port.postMessage(state);}catch{panelPorts.delete(port);}}}
function panelEvent(kind,code,reason){lastPanelEvent={kind,code,reason:redactText(typeof reason==="string"?reason:userMessage(code)).slice(0,200),ts:Date.now()};broadcastPanel();}
function handlePanelMessage(message){
  if(!message||typeof message.type!=="string")return;
  if(message.type==="PING"||message.type==="GET_STATE"){broadcastPanel();return;}
  if(message.type==="STOP"){stopAgent();return;}
  if(message.type==="DECIDE"){const verdict=evaluateDecision(pendingDecision?.state,message);if(!verdict.ok){if(verdict.code==="CONFIRMATION_EXPIRED")settlePending({approved:false,code:verdict.code});panelEvent("error",verdict.code);return;}settlePending({approved:verdict.approved});return;}
  if(message.type==="CHOOSE"){const verdict=evaluateChoice(pendingDecision?.state,message);if(!verdict.ok){if(verdict.code==="CHOICE_EXPIRED")settlePending({candidate:null,code:verdict.code});panelEvent("error",verdict.code);return;}settlePending({candidate:verdict.candidate});}
}
function awaitDecision(state){
  settlePending({approved:false,candidate:null,code:"SUPERSEDED"});
  return new Promise(resolve=>{
    const timer=setTimeout(()=>{if(pendingDecision?.state===state){state.settled=true;settlePending({approved:false,candidate:null,code:state.kind==="confirm"?"CONFIRMATION_EXPIRED":"CHOICE_EXPIRED"});}},Math.max(0,state.expiresAt-Date.now()));
    pendingDecision={state,resolve,timer};broadcastPanel();
  });
}
function settlePending(result){const current=pendingDecision;if(!current)return;pendingDecision=null;clearTimeout(current.timer);current.state.settled=true;current.resolve(result);broadcastPanel();}

chrome.runtime.onMessage.addListener((msg,sender,sendResponse)=>{
  if(!msg||typeof msg.type!=="string")return false;
  if((msg.type==="NER_RESULT"||msg.type==="LLM_RESULT")&&msg.target==="background"){
    if(sender.url!==chrome.runtime.getURL("src/nerHost.html"))return false;
    const item=pending.get(msg.id);if(!item)return false;clearTimeout(item.timer);pending.delete(msg.id);item.resolve(msg);return false;
  }
  switch(msg.type){
    case"START_AGENT":{
      if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}
      // Reply only once the session really exists (or failed), so the popup never reports a start
      // that did not happen. Concurrent starts are rejected rather than queued.
      if(startInFlight){sendResponse({ok:false,code:"START_IN_PROGRESS"});return false;}
      startInFlight=true;
      new Promise(resolve=>{startAgent(msg.goal,msg.tabId,resolve).then(()=>resolve({ok:false,code:"START_FAILED"}),()=>{log("error","START_FAILED");resolve({ok:false,code:"START_FAILED"});});})
        .then(result=>{startInFlight=false;sendResponse(result);});
      return true;
    }
    case"STOP_AGENT":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}stopAgent();sendResponse({ok:true});return false;
    case"STOP_GUIDING_FROM_PAGE":if(!sender.tab?.id||sender.tab.id!==agentState.tabId||msg.sessionId!==agentState.sessionId){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}stopAgent();sendResponse({ok:true});return false;
    case"AGENT_CANDIDATE_SELECTED":{
      // Extension UI only (popup or side panel). Page/content-script senders are rejected.
      if(!agentState.running||(!isPopupSender(sender)&&!isSidePanelSender(sender))){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}
      const state=pendingDecision?.state,verdict=evaluateChoice(state,{sessionId:msg.sessionId,choiceId:state?.choiceId,rid:msg.rid});
      if(!verdict.ok){sendResponse({ok:false,code:verdict.code});return false;}
      settlePending({candidate:verdict.candidate});sendResponse({ok:true});return false;
    }
    case"SCAN_PAGE":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}relayScan(msg.tabId).then(sendResponse,()=>sendResponse({ok:false,code:"PAGE_UNAVAILABLE"}));return true;
    case"SCAN_EXPOSURE":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}scanExposure(msg.tabId).then(sendResponse,()=>sendResponse({ok:false,code:"PAGE_UNAVAILABLE"}));return true;
    case"SCRUB_EXPOSURE":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}scrubExposure(msg.ids,msg.tabId).then(sendResponse,()=>sendResponse({ok:false,code:"PAGE_UNAVAILABLE"}));return true;
    // Popup-only: whether a guide is running, so a reopened popup can offer to reopen the approval panel. No goal text.
    case"GET_AGENT_STATE":if(!isPopupSender(sender)){sendResponse({running:false,code:"UNAUTHORIZED_CALLER"});return false;}recovery.then(()=>sendResponse({running:agentState.running===true,...(agentState.running===true&&panelView(pendingDecision?.state)?{awaitingDecision:true}:{})}));return true;
    case"GET_DETECTION_STATUS":if(!isPopupSender(sender)){sendResponse({status:"fallback_rules_only",code:"UNAUTHORIZED_CALLER"});return false;}(NER_MODEL_BUNDLED?requestNer("STATUS"):Promise.resolve(NER_NOT_INSTALLED)).then(sendResponse,()=>sendResponse({status:"fallback_rules_only",code:"MODEL_NOT_INSTALLED"})).finally(()=>void closeHostWhenIdle());return true; // Phase 14: like NER_DETECT (Phase 8), a rules-only build answers without creating the offscreen document
    case"GET_GOVERNANCE_STATUS":if(!isPopupSender(sender)){sendResponse({llmReady:false,llmCode:"UNAUTHORIZED_CALLER",audit:{valid:false,count:0}});return false;}migration.then(()=>Promise.all([modelStatusForPopup(),verifyLedger(chrome.storage.local)])).then(([llm,audit])=>sendResponse({llmReady:!!llm.ready,llmCode:llm.code||"LOCAL_SEMANTIC_MODEL_ERROR",audit}));return true;
    // Phase 5: the user's own audit receipts. Popup-only; receipts are metadata, never values.
    case"EXPORT_AUDIT_LEDGER":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}exportLedger(chrome.storage.local).then(ledger=>sendResponse({ok:true,ledger}),()=>sendResponse({ok:false,code:"AUDIT_EXPORT_FAILED"}));return true;
    case"CLEAR_AUDIT_LEDGER":if(!isPopupSender(sender)||msg.confirm!==true){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}clearLedger(chrome.storage.local).then(()=>sendResponse({ok:true}),()=>sendResponse({ok:false,code:"AUDIT_CLEAR_FAILED"}));return true;
    case"PREPARE_LOCAL_MODEL_DOWNLOAD":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}if(modelDownloadTask){sendResponse({ok:false,code:"LOCAL_MODEL_SETUP_BUSY"});return false;}modelDownloadCancelled=false;modelDownloadTask=runModelDownloadWorkflow(sendResponse).finally(()=>{modelDownloadTask=null;void closeHostWhenIdle();});return true;
    case"CANCEL_LOCAL_MODEL_DOWNLOAD":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}modelDownloadCancelled=true;sendResponse({ok:true});return false;
    case"NER_DETECT":{
      if(!sender.tab?.id||!sender.url||sender.url.startsWith("chrome-extension://")||!Array.isArray(msg.texts)||msg.texts.length>1200||msg.texts.some(x=>!x||typeof x.key!=="string"||x.key.length>40||typeof x.text!=="string"||x.text.length>2000)){sendResponse({status:"fallback_rules_only",code:"INVALID_WORKER_REQUEST",spans:{}});return false;}
      // Phase 6 resource bounds: per-tab concurrency and total size. Excess requests get rules-only
      // detection (rules always run in the page), never an error that could skip redaction.
      const tabId=sender.tab.id,total=msg.texts.reduce((sum,item)=>sum+item.text.length,0);
      if(total>NER_MAX_TOTAL_CHARS||(nerInFlight.get(tabId)||0)>=NER_MAX_IN_FLIGHT_PER_TAB){sendResponse({status:"fallback_rules_only",code:"NER_BUSY",spans:{}});return false;}
      nerInFlight.set(tabId,(nerInFlight.get(tabId)||0)+1);
      (NER_MODEL_BUNDLED?requestNer("DETECT",msg.texts):Promise.resolve(NER_NOT_INSTALLED)).then(sendResponse,()=>sendResponse({status:"fallback_rules_only",code:"MODEL_NOT_INSTALLED",spans:{}})).finally(()=>{const left=(nerInFlight.get(tabId)||1)-1;if(left>0)nerInFlight.set(tabId,left);else nerInFlight.delete(tabId);});
      return true;
    }
    default:return false;
  }
});

function isPopupSender(sender){return sender.id===chrome.runtime.id&&typeof sender.url==="string"&&sender.url.startsWith(chrome.runtime.getURL("popup/popup.html"));}
async function activeTab(tabId){if(Number.isInteger(tabId))return chrome.tabs.get(tabId);const[t]=await chrome.tabs.query({active:true,currentWindow:true});return t;}
// Phase 8: inject once per document. Re-running the page scripts replaced the grounder's and extractor's
// closures mid-session (parked proposal, consumed proposal IDs, element registry, HUD) and stacked CSS.
async function inject(tabId){const probe=(await chrome.scripting.executeScript({target:{tabId},func:()=>window.__redactronContentLoaded===true}))?.[0];if(probe?.result===true)return;await chrome.scripting.executeScript({target:{tabId},files:["src/redaction.js","src/tokenVault.js","src/exposureScanner.js","src/pageStateExtractor.js","src/actionGrounder.js","src/content.js"]});await chrome.scripting.insertCSS({target:{tabId},files:["src/overlay.css"]});}
// Phase 9: browser pages, the Web Store and non-web schemes cannot be scripted; say so instead of "unavailable".
function unsupportedPage(url){let parsed;try{parsed=new URL(url);}catch{return false;}return !/^https?:$/.test(parsed.protocol)||parsed.hostname==="chromewebstore.google.com"||(parsed.hostname==="chrome.google.com"&&parsed.pathname.startsWith("/webstore"));}
async function relayScan(tabId){await migration;const tab=await activeTab(tabId);if(!tab?.id)return{ok:false,code:"PAGE_UNAVAILABLE"};if(unsupportedPage(tab.url))return{ok:false,code:"UNSUPPORTED_PAGE"};try{await inject(tab.id);const result=await chrome.tabs.sendMessage(tab.id,{type:"SCAN_PAGE"});if(!result?.snapshot)return{ok:false,code:result?.code||"PAGE_UNAVAILABLE"};await record(tab,"scan","",result.hitsByType);return{ok:true,...result};}catch{return{ok:false,code:"PAGE_UNAVAILABLE"};}}
// Phase 14: opening and closing the offscreen document are serialised, and every request counts as a host user
// from before ensureHost until its reply (or timeout). The host is closed only when no request is between those points.
let hostUsers=0,hostQueue=Promise.resolve();
function hostSerial(task){const run=hostQueue.then(task,task);hostQueue=run.catch(()=>{});return run;}
async function ensureHost(){return hostSerial(ensureHostNow);}
async function ensureHostNow(){const path="src/nerHost.html",url=chrome.runtime.getURL(path);const contexts=chrome.runtime.getContexts?await chrome.runtime.getContexts({contextTypes:["OFFSCREEN_DOCUMENT"],documentUrls:[url]}):[];if(contexts.length)return;if(!offscreenCreation)offscreenCreation=chrome.offscreen.createDocument({url:path,reasons:["WORKERS"],justification:"Run packaged local inference workers in an extension offscreen document."}).finally(()=>offscreenCreation=null);await offscreenCreation;}
async function workerRequest(type,operation,payload){hostUsers++;let released=false;const release=()=>{if(released)return;released=true;hostUsers--;void closeHostWhenIdle();};try{await ensureHost();}catch{release();return{ready:false,code:type==="LLM_HOST_JOB"?"LOCAL_SEMANTIC_MODEL_ERROR":"MODEL_NOT_INSTALLED",status:"fallback_rules_only",spans:{}};}const id=`worker-${Date.now()}-${++sequence}`;return new Promise(resolve=>{const timer=setTimeout(()=>{pending.delete(id);resolve({ready:false,code:type==="LLM_HOST_JOB"?"LOCAL_SEMANTIC_MODEL_ERROR":"MODEL_NOT_INSTALLED",status:"fallback_rules_only",spans:{}});},operation==="DOWNLOAD"?900000:30000);pending.set(id,{resolve,timer});const message={type,target:"ner-host",id,operation,payload};chrome.runtime.sendMessage(message).catch(()=>{clearTimeout(timer);pending.delete(id);resolve({ready:false,code:type==="LLM_HOST_JOB"?"LOCAL_SEMANTIC_MODEL_ERROR":"MODEL_NOT_INSTALLED",status:"fallback_rules_only",spans:{}});});}).finally(release);}
const requestNer=(operation,payload)=>workerRequest("NER_HOST_JOB",operation,payload);
// Phase 8: rules-only builds bundle no NER model (src/nerRelease.js). Without this, every page snapshot created
// the offscreen document and spawned the NER worker only to learn that no model exists.
const NER_NOT_INSTALLED=Object.freeze({status:"fallback_rules_only",code:"MODEL_NOT_INSTALLED",spans:{}});
const requestLlm=(operation,payload)=>workerRequest("LLM_HOST_JOB",operation,payload);
// Phase 14: the offscreen document and its semantic worker (about 2 MB of code, plus the model once loaded) exist
// only while a model job needs them. Before this, opening the popup created them to ask "is a model installed?",
// even when none was, and nothing ever closed them. The installed state is remembered from the worker's own
// answers (a boolean, no model data); the worker still verifies the cached model before every real use.
const MODEL_FLAG="semanticModelInstalled";
async function knownModelInstalled(){const value=(await chrome.storage.local.get(MODEL_FLAG))?.[MODEL_FLAG];return typeof value==="boolean"?value:null;}
async function rememberModel(result){if(result?.ready===true)await chrome.storage.local.set({[MODEL_FLAG]:true});else if(result?.code==="LOCAL_MODEL_NOT_INSTALLED")await chrome.storage.local.set({[MODEL_FLAG]:false});}
const MODEL_ABSENT=Object.freeze({ready:false,code:"LOCAL_MODEL_NOT_INSTALLED"});
// The popup shows "installed", so it is answered from the remembered state without loading the model.
async function modelStatusForPopup(){const known=await knownModelInstalled();if(known===true)return{ready:true,code:"LOCAL_SEMANTIC_MODEL_INSTALLED"};if(known===false)return MODEL_ABSENT;const result=await requestLlm("STATUS");await rememberModel(result);void closeHostWhenIdle();return result;}
// Planning asks the worker (which loads and verifies the model), unless the model is known to be absent.
async function planningModelStatus(){if(await knownModelInstalled()===false)return MODEL_ABSENT;const result=await requestLlm("STATUS");await rememberModel(result);return result;}
// Closed when idle: no request in flight, no download, no guide running. Runs in the same queue as ensureHost, so a
// request that has started opening the host is always counted before this check.
function closeHostWhenIdle(){return hostSerial(async()=>{if(hostUsers||modelDownloadTask||agentState.running)return;try{const url=chrome.runtime.getURL("src/nerHost.html");const open=chrome.runtime.getContexts?await chrome.runtime.getContexts({contextTypes:["OFFSCREEN_DOCUMENT"],documentUrls:[url]}):[];if(open.length&&!hostUsers&&!modelDownloadTask&&!agentState.running)await chrome.offscreen.closeDocument();}catch{}});}
async function runModelDownloadWorkflow(sendResponse){
  let responseSent=false;
  const reply=result=>{if(responseSent)return;responseSent=true;try{sendResponse(result);}catch{}};
  const announce=(ready,code)=>chrome.runtime.sendMessage({type:"LOCAL_MODEL_SETUP_RESULT",ready,code}).catch(()=>{});
  try{
    await ensureHost();
    chrome.runtime.sendMessage({type:"LOCAL_MODEL_PROGRESS",progress:{text:"Waiting for model-host permission…",progress:0}}).catch(()=>{});
    const deadline=Date.now()+180000;
    let granted=false;
    while(Date.now()<deadline&&!modelDownloadCancelled){granted=await chrome.permissions.contains({origins:MODEL_DOWNLOAD_ORIGINS});if(granted)break;await new Promise(resolve=>setTimeout(resolve,250));}
    if(modelDownloadCancelled){const result={ok:false,code:"HOST_PERMISSION_DENIED"};reply(result);announce(false,result.code);return;}
    if(!granted){const result={ok:false,code:"HOST_PERMISSION_DENIED"};reply(result);announce(false,result.code);return;}
    const result=await requestLlm("DOWNLOAD");await rememberModel(result);
    const response={ok:!!result.ready,code:result.code||"LOCAL_SEMANTIC_MODEL_ERROR"};
    reply(response);announce(response.ok,response.code);
  }catch{const result={ok:false,code:"LOCAL_SEMANTIC_MODEL_ERROR"};reply(result);announce(false,result.code);}
}

async function startAgent(goal,tabId,onStarted=()=>{}){
  await migration;await recovery;if(typeof goal!=="string"||!goal.trim()||goal.length>2000){log("error","INVALID_GOAL");onStarted({ok:false,code:"INVALID_GOAL"});return;}if(agentState.running)await stopAgent();
  const fail=code=>{log("error",code);onStarted({ok:false,code});};
  const tab=await activeTab(tabId);if(!tab?.id||!tab.url){fail("PAGE_UNAVAILABLE");return;}if(unsupportedPage(tab.url)){fail("UNSUPPORTED_PAGE");return;}let origin;try{origin=new URL(tab.url).origin;}catch{fail("PAGE_UNAVAILABLE");return;}try{await inject(tab.id);}catch{fail("PAGE_UNAVAILABLE");return;}
  const goalTokens=collectSensitiveTokens(goal);goal=redactText(goal);
  const sessionId=crypto.randomUUID(),decomposition=decomposeGoal(goal),guidingSession=createGuidingSession({tabId:tab.id,goal,targetTopic:decomposition.targetTopic,terminalIntent:decomposition.terminalIntent,maxSteps:MAX_STEPS}),capability=createCapability({sessionId,allowedOrigin:origin,maxSteps:MAX_STEPS});
  agentState={running:true,sessionId,capability,goal,tabId:tab.id,origin,history:[],stepCount:0,guidingSession,pendingChoices:null,approvedLiterals:[]};await persistGuidingSession();
  // The page receives only the session ID and step number: never the goal or its original values.
  const pageContext=()=>({stepNumber:agentState.guidingSession.stepNumber});
  // A document that has just joined the session (same-origin navigation) gets back the goal values
  // already filled in this session, so they stay redacted in its snapshots. Nothing else is re-sent.
  const beginSession=async()=>{const response=await chrome.tabs.sendMessage(tab.id,{type:"BEGIN_SESSION",sessionId,context:pageContext()});if(response?.fresh===true&&agentState.sessionId===sessionId&&agentState.approvedLiterals.length)await chrome.tabs.sendMessage(tab.id,{type:"PROTECT_LITERALS",sessionId,literals:agentState.approvedLiterals}).catch(()=>{});return response;};
  // Decision windows never outlive the capability (hard cap and idle limit).
  const decisionTtl=()=>Math.min(DECISION_TTL_MS,remainingCapabilityMs(agentState.capability));
  const endForCapability=()=>{const status=capabilityStatus(agentState.capability,{sessionId,origin:agentState.origin});const code=status==="revoked"?"CAPABILITY_REVOKED":status==="expired"?"SESSION_EXPIRED":status==="idle_expired"?"SESSION_IDLE_EXPIRED":"CAPABILITY_REJECTED";panelEvent("error",code,code==="SESSION_EXPIRED"?"The guide reached its 30-minute limit. No action was taken. Start again from the popup.":code==="SESSION_IDLE_EXPIRED"?"The guide timed out after 15 minutes without a decision. No action was taken.":undefined);log("error",code);};
  try{await beginSession();}catch{agentState.running=false;cancelCapability(capability);await chrome.storage.session.remove(SESSION_KEY).catch(()=>{});fail("PAGE_UNAVAILABLE");return;}
  onStarted({ok:true,sessionId});lastPanelEvent=null;broadcastPanel();
  while(agentState.running&&agentState.stepCount<MAX_STEPS){
    try{
      const currentTab=await chrome.tabs.get(tab.id);if(new URL(currentTab.url).origin!==agentState.origin){log("error","ORIGIN_CHANGED");break;}
      // Phase 10: with activeTab only, Chrome can revoke page access when the tab navigates. Say so, and stop.
      try{await beginSession();}catch{try{await inject(tab.id);await beginSession();}catch{log("error","PAGE_ACCESS_LOST");panelEvent("error","PAGE_ACCESS_LOST");break;}}
      let response;try{response=await chrome.tabs.sendMessage(tab.id,{type:"GET_SNAPSHOT"});}catch{await inject(tab.id);await beginSession();response=await chrome.tabs.sendMessage(tab.id,{type:"GET_SNAPSHOT"});}if(!response?.snapshot){log("error","PAGE_UNAVAILABLE");break;}
      const planningSnapshot=filterCompletedTargets(response.snapshot,agentState.guidingSession.completedSteps,currentTab.url),phase=getGuidePhase(goal,planningSnapshot,agentState.guidingSession.completedSteps),sequenceContext={completedSteps:agentState.guidingSession.completedSteps,pathname:new URL(currentTab.url).pathname,phase:phase.phase,targetTopic:agentState.guidingSession.targetTopic};log("redaction","REDACTION_COMPLETE",response.hitCount||0,response.hitsByType||{});
      if(phase.phase==="action"&&phase.terminalIntent==="open"&&phase.targetTopic){agentState.guidingSession={...agentState.guidingSession,active:false,status:"completed"};await persistGuidingSession();log("success","GOAL_SEQUENCE_COMPLETE",undefined,undefined,"Goal step sequence completed");panelEvent("done","GOAL_SEQUENCE_COMPLETE");break;}
      const local=await planningModelStatus();let action;
      if(local.ready){const prompt=JSON.parse(buildUserPrompt({goal:phase.planningGoal,snapshot:planningSnapshot,history:agentState.history}));const result=await requestLlm("RANK_CANDIDATES",prompt);action=result.ready?proposalFromScores(phase.planningGoal,planningSnapshot,result.scores,{...sequenceContext,targetTopic:agentState.guidingSession.targetTopic}):deterministicPlan(phase.planningGoal,planningSnapshot,{...sequenceContext,targetTopic:agentState.guidingSession.targetTopic});}
      else{if(!["LOCAL_MODEL_NOT_INSTALLED","LOCAL_MODEL_NOT_READY"].includes(local.code))log("warn",/^[A-Z0-9_]+$/.test(local.code||"")?local.code:"LOCAL_SEMANTIC_MODEL_ERROR");action=deterministicPlan(phase.planningGoal,planningSnapshot,{...sequenceContext,targetTopic:agentState.guidingSession.targetTopic});}
      if(!agentState.running)break;
      // Phase 9: "no safe action" ends the guide but is not reported as success.
      if(action.action==="unclear"){log("info","NO_SAFE_ACTION",undefined,undefined,action.reason);panelEvent("error","NO_SAFE_ACTION");agentState.guidingSession={...agentState.guidingSession,active:false,status:"ended"};await persistGuidingSession();break;}
      if(action.action==="done"){agentState.guidingSession={...agentState.guidingSession,active:false,status:"completed"};await persistGuidingSession();log("success","GOAL_SEQUENCE_COMPLETE",undefined,undefined,"Goal step sequence completed");panelEvent("done","GOAL_SEQUENCE_COMPLETE");break;}
      if(action.action==="disambiguate"){
        action=validateDisambiguation(action,planningSnapshot,goal);if(action.action!=="disambiguate"){log("info","NO_SAFE_ACTION",undefined,undefined,action.reason);break;}
        const validatedCandidates=action.candidates.filter(candidate=>agentState.capability.allowedActions.includes(candidate.action));if(validatedCandidates.length<2){log("error","CAPABILITY_REJECTED");break;}
        const candidates=validatedCandidates.slice(0,3);log("step","CANDIDATES_READY",undefined,undefined,action.reason,candidates);
        try{await chrome.tabs.sendMessage(tab.id,{type:"UPDATE_GUIDE",sessionId,context:pageContext(),status:"Choose the matching control in the Redactron side panel."});}catch{}
        const choiceTtl=decisionTtl();if(!choiceTtl){endForCapability();break;}
        const choice=await awaitDecision(createPendingChoice({sessionId,choiceId:crypto.randomUUID(),candidates,ttlMs:choiceTtl}));
        if(!agentState.running||agentState.sessionId!==sessionId)break;
        if(!choice?.candidate){const code=choice?.code==="CHOICE_EXPIRED"?"CHOICE_EXPIRED":"CHOICE_CANCELLED";if(code==="CHOICE_EXPIRED")panelEvent("error",code,"The choice request expired. No action was taken.");log("info",code);break;}
        if(!recordUserActivity(agentState.capability,{sessionId,origin:agentState.origin})){endForCapability();break;}
        if(!authorizeCapability(agentState.capability,{sessionId:agentState.sessionId,origin:agentState.origin,action:choice.candidate.action})){log("error","CAPABILITY_REJECTED");break;}
        action=choice.candidate;
      }else if(!authorizeCapability(agentState.capability,{sessionId:agentState.sessionId,origin:agentState.origin,action:action.action})){log("error","CAPABILITY_REJECTED");break;}
      log("step","PLAN_MATCH",undefined,undefined,action.reason);
      // 1) Page grounds + inspects and parks the action under an extension-issued ID. Nothing executes yet.
      const proposalId=crypto.randomUUID();
      // The planned action, normalized. This (not the page's echo) is what policy and execution are checked against.
      const pageAction={action:action.action,rid:action.rid,...(action.action==="fill"?{value:String(action.value??"")}:{}),reason:typeof action.reason==="string"?action.reason:"",targetName:action.targetName,targetRole:action.targetRole};
      const planned={action:pageAction.action,rid:pageAction.rid,...(pageAction.action==="fill"?{value:pageAction.value}:{})};
      // The parked proposal expires in the page no later than the approval window does.
      const parkTtl=decisionTtl();if(!parkTtl){endForCapability();break;}
      const proposed=await chrome.tabs.sendMessage(tab.id,{type:"PROPOSE_ACTION",sessionId,proposalId,expiresAt:Date.now()+parkTtl,action:pageAction,context:pageContext()});
      const cancelInPage=()=>chrome.tabs.sendMessage(tab.id,{type:"CANCEL_PROPOSAL",sessionId,proposalId}).catch(()=>{});
      if(!proposed?.ok||proposed.proposal?.proposalId!==proposalId||!isBinding(proposed.proposal?.binding)){await cancelInPage();log("error","TARGET_REJECTED",undefined,undefined,pageReason(proposed?.reason));await record(currentTab,"proposal_rejected",planned.action,{},{decision:"refused"});break;}
      const binding=proposed.proposal.binding;
      const summary=sanitizeSummary(proposed.proposal,redactText);
      // 2) Deterministic policy in the service worker. Page verdicts can only make it stricter.
      const policy=evaluateActionPolicy({planned,proposed:{action:proposed.proposal.action,value:proposed.proposal.value,groundedRid:proposed.proposal.groundedRid},summary,allowedActions:agentState.capability.allowedActions,sessionOrigin:agentState.origin,pageRequiresAcknowledgement:proposed.proposal.requiresAcknowledgement});
      const explained=explainPolicy(policy);
      if(policy.decision==="block"){const first=explained.rules.find(rule=>rule.effect==="block");panelEvent("blocked","ACTION_BLOCKED",`${first?.text||userMessage("ACTION_BLOCKED")} Nothing was done on the page. (${summary.action} · ${summary.label})`);log("error","ACTION_BLOCKED",undefined,undefined,policy.rules.filter(id=>explained.rules.find(rule=>rule.id===id)?.effect==="block").join(","));await cancelInPage();await record(currentTab,"policy_block",planned.action,{},{decision:"blocked",policyRules:policy.rules});break;}
      // 3) Only the side panel can approve. The decision is bound to sessionId + proposalId, single-use, and
      //    the parked proposal can execute only with its binding, which never leaves the extension.
      // Re-clip after the (possibly slow) proposal: a decision window never outlives the capability.
      const approvalTtl=decisionTtl();if(!approvalTtl){await cancelInPage();endForCapability();break;}
      const decision=await awaitDecision(createPendingConfirmation({sessionId,proposalId,summary,requiresAcknowledgement:policy.requiresAcknowledgement,policy:explained,ttlMs:approvalTtl}));
      if(!agentState.running||agentState.sessionId!==sessionId){await cancelInPage();break;}
      if(!decision?.approved){await cancelInPage();const code=decision?.code==="CONFIRMATION_EXPIRED"?"CONFIRMATION_EXPIRED":"DECLINED_BY_USER";if(code==="CONFIRMATION_EXPIRED")panelEvent("error",code);else panelEvent("declined",code);log("info",code);await record(currentTab,code==="CONFIRMATION_EXPIRED"?"approval_expired":"declined",planned.action,{},{decision:code==="CONFIRMATION_EXPIRED"?"expired":"declined",policyRules:policy.rules});break;}
      // 4) Re-check origin, page path and capability immediately before execution.
      const execTab=await chrome.tabs.get(tab.id);let execOrigin="",execPath="",planPath="";try{const url=new URL(execTab.url);execOrigin=url.origin;execPath=url.pathname;}catch{}try{planPath=new URL(currentTab.url).pathname;}catch{}
      if(execOrigin!==agentState.origin){await cancelInPage();log("error","ORIGIN_CHANGED");panelEvent("error","ORIGIN_CHANGED");await record(currentTab,"execution_refused",planned.action,{},{decision:"refused",policyRules:["CROSS_ORIGIN"]});break;}
      if(execPath!==planPath){await cancelInPage();log("error","PAGE_CHANGED");panelEvent("error","PAGE_CHANGED");await record(currentTab,"execution_refused",planned.action,{},{decision:"refused"});break;}
      // An approval never revives the capability: it must still be active *now*, and only then is the decision recorded as activity.
      if(!recordUserActivity(agentState.capability,{sessionId,origin:agentState.origin})){await cancelInPage();endForCapability();break;}
      // 4) Goal originals are hydrated here (service worker) and sent only to this tab, only for an approved fill.
      const fillValue=action.action==="fill"?hydrateGoalValue(String(action.value??""),goalTokens):undefined;
      const protectLiterals=action.action==="fill"?goalLiteralsFor(String(action.value??""),goalTokens):[];
      // Phase 5: a placeholder that is not one of this session's goal tokens is never resolved (page values are
      // not retained anywhere) and is never written literally into the page either.
      if(fillValue!==undefined&&/\[[A-Z][A-Z0-9_]*_\d+\]/.test(fillValue)){await cancelInPage();log("error","PLACEHOLDER_UNRESOLVED");panelEvent("error","PLACEHOLDER_UNRESOLVED");await record(currentTab,"execution_refused",planned.action,{},{decision:"refused",policyRules:policy.rules});break;}
      // Phase 9: say it is running, never that it is done, until the page has confirmed it.
      panelEvent("executing","EXECUTING");
      const result=await chrome.tabs.sendMessage(tab.id,{type:"EXECUTE_PROPOSAL",sessionId,proposalId,binding,...(fillValue!==undefined?{fillValue}:{}),...(protectLiterals.length?{protectLiterals}:{})});
      if(!result?.ok||result.executed!==true){log("error","TARGET_REJECTED",undefined,undefined,pageReason(result?.reason));panelEvent("error","TARGET_REJECTED",userMessage("TARGET_REJECTED",pageReason(result?.reason)));await record(currentTab,"execution_refused",planned.action,{},{decision:"refused",policyRules:policy.rules});break;}
      // 5) The page must report exactly the approved action on the approved target. A mismatch ends the session.
      const verified=verifyExecutionReport({action:planned.action,rid:proposed.proposal.groundedRid,...(planned.action==="fill"?{value:planned.value}:{})},result);
      if(!verified.ok){log("error",verified.code);panelEvent("error",verified.code,"The page reported a different action from the one you approved. The guide was stopped.");await record(currentTab,"execution_mismatch",planned.action,{},{decision:"refused",policyRules:policy.rules});break;}
      // Only values that were really filled become session literals; they protect, they never authorize.
      for(const literal of protectLiterals)if(agentState.approvedLiterals.length<20&&!agentState.approvedLiterals.some(item=>item.value.toLowerCase()===literal.value.toLowerCase()))agentState.approvedLiterals.push(literal);
      const executedAction=result.action||action,executedLabel=result.label||planningSnapshot.elements.find(element=>element.rid===executedAction.rid)?.accessibleName||"control";agentState.history.push({action:executedAction.action,rid:executedAction.rid,label:executedLabel});agentState.guidingSession=recordCompletedStep(agentState.guidingSession,executedLabel,currentTab.url,executedAction.rid);agentState.stepCount++;await persistGuidingSession();await record(currentTab,"action",executedAction.action,response.hitsByType,{decision:"approved",policyRules:policy.rules});log("step","GUIDING_STEP_COMPLETE",agentState.guidingSession.stepNumber-1,undefined,`Completed step ${agentState.guidingSession.stepNumber-1}: ${redactText(executedLabel).slice(0,80)}`);panelEvent("done","STEP_DONE",`${{click:"Clicked",fill:"Typed into",focus:"Focused"}[executedAction.action]||"Used"} “${redactText(executedLabel).slice(0,80)}”. The page confirmed it.`);
      if(!agentState.guidingSession.active){log("success","GOAL_SEQUENCE_COMPLETE",undefined,undefined,"Goal step sequence completed");panelEvent("done","GOAL_SEQUENCE_COMPLETE");break;}
      broadcastPanel();
      try{await chrome.tabs.sendMessage(tab.id,{type:"UPDATE_GUIDE",sessionId,context:pageContext(),status:"Step confirmed · finding the next safe action…"});}catch{}
      try{await chrome.tabs.sendMessage(tab.id,{type:"WAIT_FOR_SETTLE"});}catch{await new Promise(resolve=>setTimeout(resolve,1200));}
    }catch{log("error","GUIDE_FAILED");panelEvent("error","GUIDE_FAILED");break;}
  }
  // Phase 9: leaving the loop while the guide is still active means it failed, was declined or hit the step limit.
  // That is never reported as success (each failure path already logged what happened).
  if(agentState.sessionId===sessionId){const completed=agentState.guidingSession?.status==="completed";if(agentState.running&&agentState.guidingSession?.active){const limit=agentState.stepCount>=MAX_STEPS;agentState.guidingSession={...agentState.guidingSession,active:false,status:"ended"};await persistGuidingSession();if(limit){log("info","STEP_LIMIT_REACHED");panelEvent("error","STEP_LIMIT_REACHED");}}agentState.running=false;agentState.pendingChoices=null;agentState.approvedLiterals=[];cancelCapability(agentState.capability);settlePending({approved:false,candidate:null,code:"SESSION_ENDED"});try{await chrome.tabs.sendMessage(agentState.tabId,{type:"END_SESSION",sessionId:agentState.sessionId,reason:completed?"COMPLETED":"ENDED"});}catch{}closeSessionPorts();broadcastPanel();}goalTokens.length=0;void closeHostWhenIdle();
}
function filterCompletedTargets(snapshot,completedSteps,url){return{...snapshot,elements:(snapshot.elements||[]).filter(element=>!wasStepCompleted(completedSteps,element.accessibleName||element.label||element.text||element.placeholder,url))};}
// Phase 5 minimization: the persisted record holds only what a restarted worker needs to end an orphaned
// session (sessionId, tabId, active) plus step/status for display. No goal, labels, URLs or paths.
async function persistGuidingSession(){const g=agentState.guidingSession;if(g)await chrome.storage.session.set({[SESSION_KEY]:{active:g.active===true,status:String(g.status||"").slice(0,20),stepNumber:Number.isSafeInteger(g.stepNumber)?g.stepNumber:0,tabId:Number.isInteger(g.tabId)?g.tabId:null,sessionId:agentState.sessionId}});}
// Reasons reported by the page enter logs only as a closed-form code, never as free text.
function pageReason(value){return typeof value==="string"&&/^[a-z_]{1,40}$/.test(value)?value:"TARGET_REJECTED";}
function stopAgent(){const stopped=agentState;agentState.running=false;agentState.pendingChoices=null;agentState.approvedLiterals=[];settlePending({approved:false,candidate:null,code:"STOPPED_BY_USER"});agentState.guidingSession=stopped.guidingSession?{...stopped.guidingSession,active:false,status:"stopped"}:null;cancelCapability(stopped.capability);chrome.storage.session.remove(SESSION_KEY).catch(()=>{});if(stopped.tabId)chrome.tabs.sendMessage(stopped.tabId,{type:"END_SESSION",sessionId:stopped.sessionId,reason:"STOPPED"}).catch(()=>{}).finally(closeSessionPorts);else closeSessionPorts();log("info","STOPPED_BY_USER");if(stopped.sessionId)panelEvent("stopped","STOPPED_BY_USER");}
async function scanExposure(tabId){const tab=await activeTab(tabId);if(!tab?.id)return{ok:false,code:"PAGE_UNAVAILABLE"};await inject(tab.id);return chrome.tabs.sendMessage(tab.id,{type:"SCAN_EXPOSURE"});}
async function scrubExposure(ids,tabId){const tab=await activeTab(tabId);if(!tab?.id)return{ok:false,code:"PAGE_UNAVAILABLE"};await inject(tab.id);return chrome.tabs.sendMessage(tab.id,{type:"SCRUB_EXPOSURE",ids});}
async function record(tab,eventType,actionType,entityCounts,provenance={}){try{await appendReceipt(chrome.storage.local,{origin:new URL(tab.url).origin,eventType,actionType,entityCounts,...provenance});}catch{log("warn","AUDIT_WRITE_FAILED");}}
function log(type,code,count,detail,reason,candidates){const entry={type,code,ts:Date.now()};if(Number.isFinite(count))entry.count=count;if(detail&&typeof detail==="object")entry.detail=Object.fromEntries(Object.entries(detail).filter(([k,v])=>/^[A-Z_]+$/.test(k)&&Number.isFinite(v)));if(typeof reason==="string")entry.reason=redactText(reason).slice(0,180);entry.message=code==="GUIDING_STEP_COMPLETE"&&entry.reason?`Done: ${entry.reason.replace(/^Completed step \d+: /,"")}. The page confirmed it.`:userMessage(code,reason);if(Array.isArray(candidates))entry.candidates=candidates.slice(0,3).map(({rid,label,action})=>({rid,label:redactText(String(label||"control")).slice(0,100),action}));if(agentState.sessionId)entry.sessionId=agentState.sessionId;chrome.runtime.sendMessage({type:"LOG",entry}).catch(()=>{});}
