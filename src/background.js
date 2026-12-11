import { buildUserPrompt, validateAgentProposal, collectSensitiveTokens, deterministicPlan, redactText } from "./agentLoop.js";
import { createCapability, authorizeCapability, cancelCapability } from "./capabilityBroker.js";
import { appendReceipt, verifyLedger } from "./auditLedger.js";

const MAX_STEPS=10;
const WEBGPU_SESSION_KEY="redactronWebGpuUnavailable";
let agentState={running:false,sessionId:null,capability:null,goal:null,tabId:null,origin:null,history:[],stepCount:0};
const migration=(async()=>{
  let stored={};
  try{stored=await chrome.storage.local.get(null);}catch{}
  const legacyKeys=["llmProvider","geminiApiKey","groqApiKey","anthropicApiKey","openaiApiKey","apiKey"];
  const staleErrorKeys=Object.entries(stored||{}).filter(([key,value])=>key!=="redactronAuditLedger"&&(value==="WEBLLM_INIT_ERROR"||value?.code==="WEBLLM_INIT_ERROR")).map(([key])=>key);
  await chrome.storage.local.remove([...new Set([...legacyKeys,...staleErrorKeys])]);
})();
const pending=new Map();let offscreenCreation;let sequence=0;
const MODEL_DOWNLOAD_ORIGINS=["https://huggingface.co/*","https://*.huggingface.co/*","https://cdn-lfs.huggingface.co/*","https://cdn-lfs-us-1.huggingface.co/*","https://hf.co/*","https://*.hf.co/*","https://cas-bridge.xethub.hf.co/*","https://raw.githubusercontent.com/*"];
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
    case"SCAN_PAGE":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}relayScan(msg.tabId).then(sendResponse,()=>sendResponse({ok:false,code:"PAGE_UNAVAILABLE"}));return true;
    case"SCAN_EXPOSURE":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}scanExposure(msg.tabId).then(sendResponse,()=>sendResponse({ok:false,code:"PAGE_UNAVAILABLE"}));return true;
    case"SCRUB_EXPOSURE":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}scrubExposure(msg.ids,msg.tabId).then(sendResponse,()=>sendResponse({ok:false,code:"PAGE_UNAVAILABLE"}));return true;
    case"GET_DETECTION_STATUS":if(!isPopupSender(sender)){sendResponse({status:"fallback_rules_only",code:"UNAUTHORIZED_CALLER"});return false;}requestNer("STATUS").then(sendResponse,()=>sendResponse({status:"fallback_rules_only",code:"MODEL_NOT_INSTALLED"}));return true;
    case"GET_GOVERNANCE_STATUS":if(!isPopupSender(sender)){sendResponse({llmReady:false,llmCode:"UNAUTHORIZED_CALLER",audit:{valid:false,count:0}});return false;}migration.then(()=>Promise.all([requestLlm("STATUS"),verifyLedger(chrome.storage.local)])).then(([llm,audit])=>sendResponse({llmReady:!!llm.ready,llmCode:llm.code||"LOCAL_LLM_UNAVAILABLE",audit}));return true;
    case"PREPARE_LOCAL_MODEL_DOWNLOAD":if(!isPopupSender(sender)){sendResponse({ok:false,code:"UNAUTHORIZED_CALLER"});return false;}if(modelDownloadTask){sendResponse({ok:false,code:"WEBLLM_INIT_ERROR"});return false;}modelDownloadCancelled=false;modelDownloadTask=runModelDownloadWorkflow(sendResponse).finally(()=>{modelDownloadTask=null;});return true;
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
async function workerRequest(type,operation,payload){try{await ensureHost();}catch{return{ready:false,code:type==="LLM_HOST_JOB"?"WEBLLM_INIT_ERROR":"MODEL_NOT_INSTALLED",status:"fallback_rules_only",spans:{}};}const id=`worker-${Date.now()}-${++sequence}`;return new Promise(resolve=>{const timer=setTimeout(()=>{pending.delete(id);resolve({ready:false,code:type==="LLM_HOST_JOB"?"WEBLLM_INIT_ERROR":"MODEL_NOT_INSTALLED",status:"fallback_rules_only",spans:{}});},operation==="DOWNLOAD"?900000:30000);pending.set(id,{resolve,timer});const message=type==="LLM_HOST_JOB"?{type,target:"ner-host",id,operation,prompt:payload}:{type,target:"ner-host",id,operation,payload};chrome.runtime.sendMessage(message).catch(()=>{clearTimeout(timer);pending.delete(id);resolve({ready:false,code:type==="LLM_HOST_JOB"?"WEBLLM_INIT_ERROR":"MODEL_NOT_INSTALLED",status:"fallback_rules_only",spans:{}});});});}
const requestNer=(operation,payload)=>workerRequest("NER_HOST_JOB",operation,payload);
const requestLlm=async(operation,prompt)=>{
  const session=chrome.storage.session;
  if(operation==="STATUS"&&session){try{const state=await session.get(WEBGPU_SESSION_KEY);if(state?.[WEBGPU_SESSION_KEY]===true)return{ready:false,code:"WEBGPU_UNAVAILABLE"};}catch{}}
  if(operation==="DOWNLOAD"&&session){try{await session.remove(WEBGPU_SESSION_KEY);}catch{}}
  const result=await workerRequest("LLM_HOST_JOB",operation,prompt);
  if(session){
    try{
      if(result.code==="WEBGPU_UNAVAILABLE")await session.set({[WEBGPU_SESSION_KEY]:true});
      else if(operation==="STATUS"&&result.ready)await session.remove(WEBGPU_SESSION_KEY);
    }catch{}
  }
  return result;
};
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
    const response={ok:!!result.ready,code:result.code||"WEBLLM_INIT_ERROR"};
    reply(response);announce(response.ok,response.code);
  }catch{const result={ok:false,code:"WEBLLM_INIT_ERROR"};reply(result);announce(false,result.code);}
}

async function startAgent(goal,tabId){await migration;if(typeof goal!=="string"||!goal.trim()||goal.length>2000){log("error","INVALID_GOAL");return;}const tab=await activeTab(tabId);if(!tab?.id||!tab.url){log("error","PAGE_UNAVAILABLE");return;}let origin;try{origin=new URL(tab.url).origin;}catch{log("error","PAGE_UNAVAILABLE");return;}try{await inject(tab.id);}catch{log("error","PAGE_UNAVAILABLE");return;}const sessionId=crypto.randomUUID();const capability=createCapability({sessionId,allowedOrigin:origin,maxSteps:MAX_STEPS});agentState={running:true,sessionId,capability,goal,tabId:tab.id,origin,history:[],stepCount:0};await chrome.tabs.sendMessage(tab.id,{type:"BEGIN_SESSION",sessionId,tokens:collectSensitiveTokens(goal)});
  while(agentState.running&&agentState.stepCount<MAX_STEPS){try{const currentTab=await chrome.tabs.get(tab.id);if(new URL(currentTab.url).origin!==agentState.origin){log("error","ORIGIN_CHANGED");break;}const response=await chrome.tabs.sendMessage(tab.id,{type:"GET_SNAPSHOT"});if(!response?.snapshot){log("error","PAGE_UNAVAILABLE");break;}log("redaction","REDACTION_COMPLETE",response.hitCount||0,response.hitsByType||{});const local=await requestLlm("STATUS");let action;
      if(local.ready){const prompt=buildUserPrompt({goal,snapshot:response.snapshot,history:agentState.history});const result=await requestLlm("INFER",prompt);if(result.ready)action=validateAgentProposal(result.content,response.snapshot,goal);else action=deterministicPlan(goal,response.snapshot);if(action.action==="unclear")action=deterministicPlan(goal,response.snapshot);}
      else{if(!["WEBGPU_UNAVAILABLE","LOCAL_MODEL_NOT_INSTALLED","LOCAL_MODEL_NOT_READY"].includes(local.code))log("warn",/^[A-Z0-9_]+$/.test(local.code||"")?local.code:"LOCAL_LLM_UNAVAILABLE");action=deterministicPlan(goal,response.snapshot);}
      if(["done","unclear"].includes(action.action)){log("info",action.action==="done"?"TASK_COMPLETE":"NO_SAFE_ACTION",undefined,undefined,action.reason);break;}
      if(!authorizeCapability(agentState.capability,{sessionId:agentState.sessionId,origin:agentState.origin,action:action.action})){log("error","CAPABILITY_REJECTED");break;}
      log("step","PLAN_MATCH",undefined,undefined,action.reason);
      const result=await chrome.tabs.sendMessage(tab.id,{type:"PROPOSE_ACTION",action,sessionId});if(!result?.ok){log("error","TARGET_REJECTED");break;}if(!result.executed)break;agentState.history.push({action:action.action,rid:action.rid});await record(tab,"action",action.action,response.hitsByType);
    }catch{log("error","LOCAL_LLM_UNAVAILABLE");break;}agentState.stepCount++;}
  const finished=agentState;agentState.running=false;cancelCapability(finished.capability);try{await chrome.tabs.sendMessage(finished.tabId,{type:"END_SESSION",sessionId:finished.sessionId});}catch{};
}
function stopAgent(){agentState.running=false;cancelCapability(agentState.capability);if(agentState.tabId)chrome.tabs.sendMessage(agentState.tabId,{type:"END_SESSION",sessionId:agentState.sessionId}).catch(()=>{});log("info","STOPPED_BY_USER");}
async function scanExposure(tabId){const tab=await activeTab(tabId);if(!tab?.id)return{ok:false,code:"PAGE_UNAVAILABLE"};await inject(tab.id);return chrome.tabs.sendMessage(tab.id,{type:"SCAN_EXPOSURE"});}
async function scrubExposure(ids,tabId){const tab=await activeTab(tabId);if(!tab?.id)return{ok:false,code:"PAGE_UNAVAILABLE"};await inject(tab.id);return chrome.tabs.sendMessage(tab.id,{type:"SCRUB_EXPOSURE",ids});}
async function record(tab,eventType,actionType,entityCounts){try{await appendReceipt(chrome.storage.local,{origin:new URL(tab.url).origin,eventType,actionType,entityCounts});}catch{log("warn","AUDIT_WRITE_FAILED");}}
function log(type,code,count,detail,reason){const entry={type,code,ts:Date.now()};if(Number.isFinite(count))entry.count=count;if(detail&&typeof detail==="object")entry.detail=Object.fromEntries(Object.entries(detail).filter(([k,v])=>/^[A-Z_]+$/.test(k)&&Number.isFinite(v)));if(typeof reason==="string")entry.reason=redactText(reason).slice(0,180);chrome.runtime.sendMessage({type:"LOG",entry}).catch(()=>{});}
