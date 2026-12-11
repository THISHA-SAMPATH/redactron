import { SYSTEM_PROMPT, buildUserPrompt, parseAgentResponse } from "./agentLoop.js";

const MAX_STEPS=15;
let agentState={running:false,goal:null,tabId:null,history:[],stepCount:0};
const migration=chrome.storage.local.remove(["llmProvider","geminiApiKey","groqApiKey","anthropicApiKey"]);
const pendingNer=new Map();
let offscreenCreation;
let nerRequestSequence=0;

chrome.runtime.onMessage.addListener((msg,sender,sendResponse)=>{
  if(!msg||typeof msg.type!=="string")return false;
  if(msg.type==="NER_RESULT"&&msg.target==="background"){
    if(sender.url!==chrome.runtime.getURL("src/nerHost.html"))return false;
    const pending=pendingNer.get(msg.id);if(!pending)return false;
    clearTimeout(pending.timer);pendingNer.delete(msg.id);pending(msg.result);return false;
  }
  switch(msg.type){
    case"START_AGENT": startAgent(msg.goal).catch(()=>log("error","LOCAL_MODEL_NOT_READY"));sendResponse({ok:true});return false;
    case"STOP_AGENT":agentState.running=false;log("info","STOPPED_BY_USER");sendResponse({ok:true});return false;
    case"SCAN_PAGE":relayScan().then(sendResponse,()=>sendResponse({ok:false,code:"PAGE_UNAVAILABLE"}));return true;
    case"GET_DETECTION_STATUS":requestNer("STATUS").then(sendResponse,()=>sendResponse({status:"fallback_rules_only",code:"MODEL_NOT_INSTALLED"}));return true;
    case"NER_DETECT":
      if(!Array.isArray(msg.texts)||msg.texts.length>1200||msg.texts.some(x=>!x||typeof x.key!=="string"||typeof x.text!=="string"||x.text.length>2000)){sendResponse({status:"fallback_rules_only",code:"INVALID_WORKER_REQUEST",spans:{}});return false;}
      requestNer("DETECT",msg.texts).then(sendResponse,()=>sendResponse({status:"fallback_rules_only",code:"MODEL_NOT_INSTALLED",spans:{}}));return true;
    default:return false;
  }
});

async function activeTab(){const [tab]=await chrome.tabs.query({active:true,currentWindow:true});return tab;}
async function inject(tabId){
  await chrome.scripting.executeScript({target:{tabId},files:["src/redaction.js","src/pageStateExtractor.js","src/actionGrounder.js","src/content.js"]});
  await chrome.scripting.insertCSS({target:{tabId},files:["src/overlay.css"]});
}
async function relayScan(){
  await migration;const tab=await activeTab();if(!tab?.id)return{ok:false,code:"PAGE_UNAVAILABLE"};
  try{await inject(tab.id);const result=await chrome.tabs.sendMessage(tab.id,{type:"SCAN_PAGE"});if(!result?.snapshot)return{ok:false,code:result?.code||"PAGE_UNAVAILABLE"};return{ok:true,...result};}
  catch{return{ok:false,code:"PAGE_UNAVAILABLE"};}
}
async function ensureNerHost(){
  const path="src/nerHost.html",url=chrome.runtime.getURL(path);
  const exists=async()=>{
    if(chrome.runtime.getContexts){const contexts=await chrome.runtime.getContexts({contextTypes:["OFFSCREEN_DOCUMENT"],documentUrls:[url]});return contexts.length>0;}
    const clients=await self.clients.matchAll();return clients.some(client=>client.url===url);
  };
  if(await exists())return;
  if(!offscreenCreation){offscreenCreation=chrome.offscreen.createDocument({url:path,reasons:["WORKERS"],justification:"Run packaged ONNX token classification in a local Web Worker without blocking page scanning."}).finally(()=>{offscreenCreation=null;});}
  await offscreenCreation;
}
async function requestNer(operation,payload){
  try{await ensureNerHost();}catch{return{status:"fallback_rules_only",code:"MODEL_NOT_INSTALLED",spans:{}};}
  const id=`ner-${Date.now()}-${++nerRequestSequence}`;
  return new Promise(resolve=>{
    const timer=setTimeout(()=>{pendingNer.delete(id);resolve({status:"fallback_rules_only",code:"MODEL_NOT_INSTALLED",spans:{}});},30000);
    pendingNer.set(id,result=>resolve(result||{status:"fallback_rules_only",code:"MODEL_NOT_INSTALLED",spans:{}}));
    chrome.runtime.sendMessage({type:"NER_HOST_JOB",target:"ner-host",id,operation,payload}).catch(()=>{clearTimeout(timer);pendingNer.delete(id);resolve({status:"fallback_rules_only",code:"MODEL_NOT_INSTALLED",spans:{}});});
  });
}
async function localModelReady(){return false;}
async function startAgent(goal){
  await migration;
  if(!await localModelReady()){log("error","LOCAL_MODEL_NOT_READY");return;}
  const tab=await activeTab();if(!tab?.id){log("error","PAGE_UNAVAILABLE");return;}
  try{await inject(tab.id);}catch{log("error","PAGE_UNAVAILABLE");return;}
  agentState={running:true,goal:String(goal||""),tabId:tab.id,history:[],stepCount:0};
  while(agentState.running&&agentState.stepCount<MAX_STEPS){
    agentState.stepCount++;
    try{
      const resp=await chrome.tabs.sendMessage(tab.id,{type:"GET_SNAPSHOT"});
      if(!resp?.snapshot){log("error","PAGE_UNAVAILABLE");break;}
      log("redaction","REDACTION_COMPLETE",Number(resp.hitCount)||0,resp.hitsByType||{});
      // Inference is deliberately unavailable until a vetted local runtime is configured.
      const action=await runLocalInference({goal:agentState.goal,snapshot:resp.snapshot,history:agentState.history});
      if(["done","unclear"].includes(action.action)){log("info",action.action==="done"?"TASK_COMPLETE":"NO_SAFE_ACTION");break;}
      const result=await chrome.tabs.sendMessage(tab.id,{type:"PROPOSE_ACTION",action});
      if(!result?.ok){log("error","TARGET_REJECTED");break;}
      if(!result.executed)break;
      agentState.history.push({action:action.action,rid:action.rid});
    }catch{log("error","LOCAL_INFERENCE_FAILED");break;}
  }
  agentState.running=false;
}
async function runLocalInference(input){
  if(!await localModelReady())throw new Error("LOCAL_MODEL_NOT_READY");
  const prompt=buildUserPrompt(input);
  // No inference backend is bundled in this phase. This guard is intentionally fail-closed.
  void SYSTEM_PROMPT;void prompt;
  throw new Error("LOCAL_MODEL_NOT_READY");
}
function log(type,code,count,detail){
  const entry={type,code,ts:Date.now()};
  if(Number.isFinite(count))entry.count=count;
  if(detail&&typeof detail==="object")entry.detail=Object.fromEntries(Object.entries(detail).filter(([k,v])=>/^[A-Z_]+$/.test(k)&&Number.isFinite(v)));
  chrome.runtime.sendMessage({type:"LOG",entry}).catch(()=>{});
}
