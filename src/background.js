import { buildUserPrompt, validateDisambiguation, proposalFromScores, collectSensitiveTokens, deterministicPlan, redactText, decomposeGoal, getGuidePhase } from "./agentLoop.js";
import { createCapability, authorizeCapability, cancelCapability } from "./capabilityBroker.js";
import { appendReceipt, verifyLedger } from "./auditLedger.js";
import { createGuidingSession, recordCompletedStep, wasStepCompleted } from "./guidingSession.js";

const MAX_STEPS=12;
const SESSION_KEY="redactronGuidingSession";
let agentState={running:false,sessionId:null,capability:null,goal:null,tabId:null,origin:null,history:[],stepCount:0,guidingSession:null,pendingChoices:null};
const migration=(async()=>{
  let stored={};
  try{stored=await chrome.storage.local.get(null);}catch{}
  const legacyKeys=["llmProvider","geminiApiKey","groqApiKey","anthropicApiKey","openaiApiKey","apiKey"];
  const staleErrorKeys=Object.entries(stored||{}).filter(([key,value])=>key!=="redactronAuditLedger"&&(value==="WEBLLM_INIT_ERROR"||value?.code==="WEBLLM_INIT_ERROR")).map(([key])=>key);
  await chrome.storage.local.remove([...new Set([...legacyKeys,...staleErrorKeys])]);
})();
const pending=new Map();let offscreenCreation;let sequence=0;
const MODEL_DOWNLOAD_ORIGINS=["https://huggingface.co/*","https://*.huggingface.co/*","https://hf.co/*","https://*.hf.co/*"];
let modelDownloadTask=null,modelDownloadCancelled=false;

chrome.runtime.onMessage.addListener((msg,sender,sendResponse)=>{
  if(!msg||typeof msg.type!=="string")return false;
  if((msg.type==="NER_RESULT"||msg.type==="LLM_RESULT")&&msg.target==="background"){
    if(sender.url!==chrome.runtime.getURL("src/nerHost.html"))return false;
    const item=pending.get(msg.id);if(!item)return false;clearTimeout(item.timer);pending.delete(msg.id);item.resolve(msg);return false;
  }
  switch(msg.type){
    case"START_AGENT":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}startAgent(msg.goal,msg.tabId).catch(()=>log("error","LOCAL_LLM_UNAVAILABLE"));sendResponse({ok:true});return false;
    case"STOP_AGENT":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}stopAgent();sendResponse({ok:true});return false;
    case"STOP_GUIDING_FROM_PAGE":if(!sender.tab?.id||sender.tab.id!==agentState.tabId||msg.sessionId!==agentState.sessionId){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}stopAgent();sendResponse({ok:true});return false;
    case"AGENT_CANDIDATE_SELECTED":{
      const fromPage=!!sender.tab?.id&&sender.tab.id===agentState.tabId,fromPopup=isPopupSender(sender);
      if(!agentState.running||msg.sessionId!==agentState.sessionId||(!fromPage&&!fromPopup)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}
      const candidate=agentState.pendingChoices?.get(msg.rid);
      if(!candidate||!authorizeCapability(agentState.capability,{sessionId:agentState.sessionId,origin:agentState.origin,action:candidate.action})){sendResponse({ok:false,code:"CAPABILITY_REJECTED"});return false;}
      if(fromPopup)chrome.tabs.sendMessage(agentState.tabId,{type:"EXTERNAL_CANDIDATE_SELECTED",sessionId:agentState.sessionId,rid:msg.rid}).catch(()=>{});
      agentState.pendingChoices=null;sendResponse({ok:true});return false;
    }
    case"SCAN_PAGE":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}relayScan(msg.tabId).then(sendResponse,()=>sendResponse({ok:false,code:"PAGE_UNAVAILABLE"}));return true;
    case"SCAN_EXPOSURE":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}scanExposure(msg.tabId).then(sendResponse,()=>sendResponse({ok:false,code:"PAGE_UNAVAILABLE"}));return true;
    case"SCRUB_EXPOSURE":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}scrubExposure(msg.ids,msg.tabId).then(sendResponse,()=>sendResponse({ok:false,code:"PAGE_UNAVAILABLE"}));return true;
    case"GET_DETECTION_STATUS":if(!isPopupSender(sender)){sendResponse({status:"fallback_rules_only",code:"UNAUTHORIZED_CALLER"});return false;}requestNer("STATUS").then(sendResponse,()=>sendResponse({status:"fallback_rules_only",code:"MODEL_NOT_INSTALLED"}));return true;
    case"GET_GOVERNANCE_STATUS":if(!isPopupSender(sender)){sendResponse({llmReady:false,llmCode:"UNAUTHORIZED_CALLER",audit:{valid:false,count:0}});return false;}migration.then(()=>Promise.all([requestLlm("STATUS"),verifyLedger(chrome.storage.local)])).then(([llm,audit])=>sendResponse({llmReady:!!llm.ready,llmCode:llm.code||"LOCAL_SEMANTIC_MODEL_ERROR",audit}));return true;
    case"PREPARE_LOCAL_MODEL_DOWNLOAD":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}if(modelDownloadTask){sendResponse({ok:false,code:"LOCAL_MODEL_SETUP_BUSY"});return false;}modelDownloadCancelled=false;modelDownloadTask=runModelDownloadWorkflow(sendResponse).finally(()=>{modelDownloadTask=null;});return true;
    case"CANCEL_LOCAL_MODEL_DOWNLOAD":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}modelDownloadCancelled=true;sendResponse({ok:true});return false;
    case"NER_DETECT":if(!sender.tab?.id||!sender.url||sender.url.startsWith("chrome-extension://")||!Array.isArray(msg.texts)||msg.texts.length>1200||msg.texts.some(x=>!x||typeof x.key!=="string"||typeof x.text!=="string"||x.text.length>2000)){sendResponse({status:"fallback_rules_only",code:"INVALID_WORKER_REQUEST",spans:{}});return false;}requestNer("DETECT",msg.texts).then(sendResponse,()=>sendResponse({status:"fallback_rules_only",code:"MODEL_NOT_INSTALLED",spans:{}}));return true;
    default:return false;
  }
});

function isPopupSender(sender){return sender.id===chrome.runtime.id&&typeof sender.url==="string"&&sender.url.startsWith(chrome.runtime.getURL("popup/popup.html"));}
async function activeTab(tabId){if(Number.isInteger(tabId))return chrome.tabs.get(tabId);const[t]=await chrome.tabs.query({active:true,currentWindow:true});return t;}
async function inject(tabId){await chrome.scripting.executeScript({target:{tabId},files:["src/redaction.js","src/tokenVault.js","src/exposureScanner.js","src/pageStateExtractor.js","src/actionGrounder.js","src/content.js"]});await chrome.scripting.insertCSS({target:{tabId},files:["src/overlay.css"]});}
async function relayScan(tabId){await migration;const tab=await activeTab(tabId);if(!tab?.id)return{ok:false,code:"PAGE_UNAVAILABLE"};try{await inject(tab.id);const result=await chrome.tabs.sendMessage(tab.id,{type:"SCAN_PAGE"});if(!result?.snapshot)return{ok:false,code:result?.code||"PAGE_UNAVAILABLE"};await record(tab,"scan","",result.hitsByType);return{ok:true,...result};}catch{return{ok:false,code:"PAGE_UNAVAILABLE"};}}
async function ensureHost(){const path="src/nerHost.html",url=chrome.runtime.getURL(path);const contexts=chrome.runtime.getContexts?await chrome.runtime.getContexts({contextTypes:["OFFSCREEN_DOCUMENT"],documentUrls:[url]}):[];if(contexts.length)return;if(!offscreenCreation)offscreenCreation=chrome.offscreen.createDocument({url:path,reasons:["WORKERS"],justification:"Run packaged local inference workers in an extension offscreen document."}).finally(()=>offscreenCreation=null);await offscreenCreation;}
async function workerRequest(type,operation,payload){try{await ensureHost();}catch{return{ready:false,code:type==="LLM_HOST_JOB"?"LOCAL_SEMANTIC_MODEL_ERROR":"MODEL_NOT_INSTALLED",status:"fallback_rules_only",spans:{}};}const id=`worker-${Date.now()}-${++sequence}`;return new Promise(resolve=>{const timer=setTimeout(()=>{pending.delete(id);resolve({ready:false,code:type==="LLM_HOST_JOB"?"LOCAL_SEMANTIC_MODEL_ERROR":"MODEL_NOT_INSTALLED",status:"fallback_rules_only",spans:{}});},operation==="DOWNLOAD"?900000:30000);pending.set(id,{resolve,timer});const message={type,target:"ner-host",id,operation,payload};chrome.runtime.sendMessage(message).catch(()=>{clearTimeout(timer);pending.delete(id);resolve({ready:false,code:type==="LLM_HOST_JOB"?"LOCAL_SEMANTIC_MODEL_ERROR":"MODEL_NOT_INSTALLED",status:"fallback_rules_only",spans:{}});});});}
const requestNer=(operation,payload)=>workerRequest("NER_HOST_JOB",operation,payload);
const requestLlm=(operation,payload)=>workerRequest("LLM_HOST_JOB",operation,payload);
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
    const result=await requestLlm("DOWNLOAD");
    const response={ok:!!result.ready,code:result.code||"LOCAL_SEMANTIC_MODEL_ERROR"};
    reply(response);announce(response.ok,response.code);
  }catch{const result={ok:false,code:"LOCAL_SEMANTIC_MODEL_ERROR"};reply(result);announce(false,result.code);}
}

async function startAgent(goal,tabId){
  await migration;if(typeof goal!=="string"||!goal.trim()||goal.length>2000){log("error","INVALID_GOAL");return;}if(agentState.running)await stopAgent();
  const tab=await activeTab(tabId);if(!tab?.id||!tab.url){log("error","PAGE_UNAVAILABLE");return;}let origin;try{origin=new URL(tab.url).origin;}catch{log("error","PAGE_UNAVAILABLE");return;}try{await inject(tab.id);}catch{log("error","PAGE_UNAVAILABLE");return;}
  const goalTokens=collectSensitiveTokens(goal);goal=redactText(goal);
  const sessionId=crypto.randomUUID(),decomposition=decomposeGoal(goal),guidingSession=createGuidingSession({tabId:tab.id,goal,targetTopic:decomposition.targetTopic,terminalIntent:decomposition.terminalIntent,maxSteps:MAX_STEPS}),capability=createCapability({sessionId,allowedOrigin:origin,maxSteps:MAX_STEPS});
  agentState={running:true,sessionId,capability,goal,tabId:tab.id,origin,history:[],stepCount:0,guidingSession,pendingChoices:null};await chrome.storage.session.set({[SESSION_KEY]:guidingSession});await chrome.tabs.sendMessage(tab.id,{type:"BEGIN_SESSION",sessionId,tokens:goalTokens});
  while(agentState.running&&agentState.stepCount<MAX_STEPS){
    try{
      const currentTab=await chrome.tabs.get(tab.id);if(new URL(currentTab.url).origin!==agentState.origin){log("error","ORIGIN_CHANGED");break;}
      try{await chrome.tabs.sendMessage(tab.id,{type:"BEGIN_SESSION",sessionId,tokens:goalTokens,context:{sessionId,stepNumber:agentState.guidingSession.stepNumber,goal:agentState.guidingSession.goal}});}catch{await inject(tab.id);await chrome.tabs.sendMessage(tab.id,{type:"BEGIN_SESSION",sessionId,tokens:goalTokens,context:{sessionId,stepNumber:agentState.guidingSession.stepNumber,goal:agentState.guidingSession.goal}});}
      let response;try{response=await chrome.tabs.sendMessage(tab.id,{type:"GET_SNAPSHOT"});}catch{await inject(tab.id);await chrome.tabs.sendMessage(tab.id,{type:"BEGIN_SESSION",sessionId,tokens:goalTokens,context:{sessionId,stepNumber:agentState.guidingSession.stepNumber,goal:agentState.guidingSession.goal}});response=await chrome.tabs.sendMessage(tab.id,{type:"GET_SNAPSHOT"});}if(!response?.snapshot){log("error","PAGE_UNAVAILABLE");break;}
      const planningSnapshot=filterCompletedTargets(response.snapshot,agentState.guidingSession.completedSteps,currentTab.url),phase=getGuidePhase(goal,planningSnapshot,agentState.guidingSession.completedSteps),sequenceContext={completedSteps:agentState.guidingSession.completedSteps,pathname:new URL(currentTab.url).pathname,phase:phase.phase,targetTopic:agentState.guidingSession.targetTopic};log("redaction","REDACTION_COMPLETE",response.hitCount||0,response.hitsByType||{});
      if(phase.phase==="action"&&phase.terminalIntent==="open"&&phase.targetTopic){agentState.guidingSession={...agentState.guidingSession,active:false,status:"completed"};await persistGuidingSession();log("success","GOAL_SEQUENCE_COMPLETE",undefined,undefined,"Goal step sequence completed");break;}
      const local=await requestLlm("STATUS");let action;
      if(local.ready){const prompt=JSON.parse(buildUserPrompt({goal:phase.planningGoal,snapshot:planningSnapshot,history:agentState.history}));const result=await requestLlm("RANK_CANDIDATES",prompt);action=result.ready?proposalFromScores(phase.planningGoal,planningSnapshot,result.scores,{...sequenceContext,targetTopic:agentState.guidingSession.targetTopic}):deterministicPlan(phase.planningGoal,planningSnapshot,{...sequenceContext,targetTopic:agentState.guidingSession.targetTopic});}
      else{if(!["LOCAL_MODEL_NOT_INSTALLED","LOCAL_MODEL_NOT_READY"].includes(local.code))log("warn",/^[A-Z0-9_]+$/.test(local.code||"")?local.code:"LOCAL_SEMANTIC_MODEL_ERROR");action=deterministicPlan(phase.planningGoal,planningSnapshot,{...sequenceContext,targetTopic:agentState.guidingSession.targetTopic});}
      if(!agentState.running)break;
      if(action.action==="unclear"||action.action==="done"){if(action.action==="unclear")log("info","NO_SAFE_ACTION",undefined,undefined,action.reason);agentState.guidingSession={...agentState.guidingSession,active:false,status:"completed"};await persistGuidingSession();log("success","GOAL_SEQUENCE_COMPLETE",undefined,undefined,"Goal step sequence completed");break;}
      if(action.action==="disambiguate"){
        action=validateDisambiguation(action,planningSnapshot,goal);if(action.action!=="disambiguate"){log("info","NO_SAFE_ACTION",undefined,undefined,action.reason);break;}
        const validatedCandidates=action.candidates.filter(candidate=>agentState.capability.allowedActions.includes(candidate.action));if(validatedCandidates.length<2){log("error","CAPABILITY_REJECTED");break;}action={...action,candidates:validatedCandidates.slice(0,3)};agentState.pendingChoices=new Map(action.candidates.map(candidate=>[candidate.rid,candidate]));log("step","CANDIDATES_READY",undefined,undefined,action.reason,action.candidates);
      }else if(!authorizeCapability(agentState.capability,{sessionId:agentState.sessionId,origin:agentState.origin,action:action.action})){log("error","CAPABILITY_REJECTED");break;}
      log("step","PLAN_MATCH",undefined,undefined,action.reason);
      const result=await chrome.tabs.sendMessage(tab.id,{type:"PROPOSE_ACTION",action,sessionId,context:{sessionId,stepNumber:agentState.guidingSession.stepNumber,goal:agentState.guidingSession.goal}});agentState.pendingChoices=null;
      if(!result?.ok){log("error","TARGET_REJECTED",undefined,undefined,typeof result?.reason==="string"?result.reason:"TARGET_REJECTED");break;}if(!result.executed)break;
      const executedAction=result.action||action,executedLabel=result.label||planningSnapshot.elements.find(element=>element.rid===executedAction.rid)?.accessibleName||"control";agentState.history.push({action:executedAction.action,rid:executedAction.rid,label:executedLabel});agentState.guidingSession=recordCompletedStep(agentState.guidingSession,executedLabel,currentTab.url,executedAction.rid);agentState.stepCount++;await persistGuidingSession();await record(currentTab,"action",executedAction.action,response.hitsByType);log("step","GUIDING_STEP_COMPLETE",agentState.guidingSession.stepNumber-1,undefined,`Completed step ${agentState.guidingSession.stepNumber-1}: ${redactText(executedLabel).slice(0,80)}`);
      if(!agentState.guidingSession.active){log("success","GOAL_SEQUENCE_COMPLETE",undefined,undefined,"Goal step sequence completed");break;}
      try{await chrome.tabs.sendMessage(tab.id,{type:"UPDATE_GUIDE",context:{sessionId,stepNumber:agentState.guidingSession.stepNumber,goal:agentState.guidingSession.goal},status:"Step confirmed · finding the next safe action…"});}catch{}
      try{await chrome.tabs.sendMessage(tab.id,{type:"WAIT_FOR_SETTLE"});}catch{await new Promise(resolve=>setTimeout(resolve,1200));}
    }catch{log("error","LOCAL_LLM_UNAVAILABLE");break;}
  }
  if(agentState.sessionId===sessionId){if(agentState.running&&agentState.guidingSession?.active){agentState.guidingSession={...agentState.guidingSession,active:false,status:"completed"};await persistGuidingSession();log("success","GOAL_SEQUENCE_COMPLETE",undefined,undefined,"Goal step sequence completed");}agentState.running=false;agentState.pendingChoices=null;cancelCapability(agentState.capability);try{await chrome.tabs.sendMessage(agentState.tabId,{type:"END_SESSION",sessionId:agentState.sessionId});}catch{}}goalTokens.length=0;
}
function filterCompletedTargets(snapshot,completedSteps,url){return{...snapshot,elements:(snapshot.elements||[]).filter(element=>!wasStepCompleted(completedSteps,element.accessibleName||element.label||element.text||element.placeholder,url))};}
async function persistGuidingSession(){if(agentState.guidingSession)await chrome.storage.session.set({[SESSION_KEY]:agentState.guidingSession});}
function stopAgent(){const stopped=agentState;agentState.running=false;agentState.pendingChoices=null;agentState.guidingSession=stopped.guidingSession?{...stopped.guidingSession,active:false,status:"stopped"}:null;cancelCapability(stopped.capability);chrome.storage.session.remove(SESSION_KEY).catch(()=>{});if(stopped.tabId)chrome.tabs.sendMessage(stopped.tabId,{type:"END_SESSION",sessionId:stopped.sessionId}).catch(()=>{});log("info","STOPPED_BY_USER");}
async function scanExposure(tabId){const tab=await activeTab(tabId);if(!tab?.id)return{ok:false,code:"PAGE_UNAVAILABLE"};await inject(tab.id);return chrome.tabs.sendMessage(tab.id,{type:"SCAN_EXPOSURE"});}
async function scrubExposure(ids,tabId){const tab=await activeTab(tabId);if(!tab?.id)return{ok:false,code:"PAGE_UNAVAILABLE"};await inject(tab.id);return chrome.tabs.sendMessage(tab.id,{type:"SCRUB_EXPOSURE",ids});}
async function record(tab,eventType,actionType,entityCounts){try{await appendReceipt(chrome.storage.local,{origin:new URL(tab.url).origin,eventType,actionType,entityCounts});}catch{log("warn","AUDIT_WRITE_FAILED");}}
function log(type,code,count,detail,reason,candidates){const entry={type,code,ts:Date.now()};if(Number.isFinite(count))entry.count=count;if(detail&&typeof detail==="object")entry.detail=Object.fromEntries(Object.entries(detail).filter(([k,v])=>/^[A-Z_]+$/.test(k)&&Number.isFinite(v)));if(typeof reason==="string")entry.reason=redactText(reason).slice(0,180);if(Array.isArray(candidates))entry.candidates=candidates.slice(0,3).map(({rid,label,action})=>({rid,label:redactText(String(label||"control")).slice(0,100),action}));if(agentState.sessionId)entry.sessionId=agentState.sessionId;chrome.runtime.sendMessage({type:"LOG",entry}).catch(()=>{});}
