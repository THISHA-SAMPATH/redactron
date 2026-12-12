export function normalizeStepLabel(value){return String(value||"").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim().replace(/\s+/g," ");}

export function createGuidingSession({tabId,goal,targetTopic="",terminalIntent="open",maxSteps=12}){
  return{active:true,tabId,goal,targetTopic,terminalIntent,stepNumber:1,completedSteps:[],maxSteps:Math.min(12,Math.max(1,maxSteps)),status:"guiding"};
}

export function wasStepCompleted(completedSteps,label,url){
  const normalizedLabel=normalizeStepLabel(label),pathname=pathnameOf(url);
  return!!normalizedLabel&&(completedSteps||[]).some(step=>step.normalizedLabel===normalizedLabel&&step.pathname===pathname);
}

export function recordCompletedStep(session,label,url,rid=""){
  const normalizedLabel=normalizeStepLabel(label),pathname=pathnameOf(url);
  const completedSteps=[...(session.completedSteps||[]),{stepNumber:session.stepNumber,rid:/^r\d{1,8}$/.test(rid)?rid:"",label:String(label||"control").slice(0,120),url:safePageUrl(url),normalizedLabel,pathname}];
  const stepNumber=session.stepNumber+1,complete=stepNumber>session.maxSteps||isTerminalLabel(session.terminalIntent,label);
  return{...session,active:!complete,stepNumber,completedSteps,status:complete?"completed":"guiding"};
}

export function pathnameOf(url){try{return new URL(url).pathname;}catch{return"";}}
function isTerminalLabel(intent,label){const value=String(label||"");if(intent==="create")return/\b(launch|create|submit)\b/i.test(value);if(intent==="edit")return/\b(save|update|apply)\b/i.test(value);if(intent==="delete")return/\b(delete|remove|confirm)\b/i.test(value);if(intent==="play")return/\b(play|resume)\b/i.test(value);return false;}
function safePageUrl(url){try{const parsed=new URL(url);return`${parsed.origin}${parsed.pathname}`.slice(0,500);}catch{return"";}}
