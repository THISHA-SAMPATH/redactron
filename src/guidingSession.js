export function normalizeStepLabel(value){return String(value||"").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim().replace(/\s+/g," ");}

export function createGuidingSession({tabId,goal,maxSteps=10}){
  return{active:true,tabId,goal,stepNumber:1,completedSteps:[],maxSteps:Math.min(10,Math.max(1,maxSteps)),status:"guiding"};
}

export function wasStepCompleted(completedSteps,label,url){
  const normalizedLabel=normalizeStepLabel(label),pathname=pathnameOf(url);
  return!!normalizedLabel&&(completedSteps||[]).some(step=>step.normalizedLabel===normalizedLabel&&step.pathname===pathname);
}

export function recordCompletedStep(session,label,url){
  const normalizedLabel=normalizeStepLabel(label),pathname=pathnameOf(url);
  const completedSteps=[...(session.completedSteps||[]),{stepNumber:session.stepNumber,label:String(label||"control").slice(0,120),url:safePageUrl(url),normalizedLabel,pathname}];
  const stepNumber=session.stepNumber+1,complete=stepNumber>session.maxSteps||/\b(launch|create|submit)\b/i.test(label||"");
  return{...session,active:!complete,stepNumber,completedSteps,status:complete?"completed":"guiding"};
}

export function pathnameOf(url){try{return new URL(url).pathname;}catch{return"";}}
function safePageUrl(url){try{const parsed=new URL(url);return`${parsed.origin}${parsed.pathname}`.slice(0,500);}catch{return"";}}
