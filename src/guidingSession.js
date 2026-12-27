export function normalizeStepLabel(value){return String(value||"").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim().replace(/\s+/g," ");}

export function createGuidingSession({tabId,goal,targetTopic="",terminalIntent="open",maxSteps=12}){
  return{active:true,tabId,goal,targetTopic,terminalIntent,stepNumber:1,completedSteps:[],maxSteps:Math.min(12,Math.max(1,maxSteps)),status:"guiding"};
}

// A dialog's confirm button is often named like the button that opened it ("Cancel order"). By name and path alone it
// counted as used, so the plan became "Keep order" and a delete was reported finished with its confirmation still open.
// A control in an open layer is another control than a used one of that name that was outside any layer (the page's
// button) or had another role (the menu item). The same node never is, and nothing changes for controls on the page.
function isOtherControl(step,control){
  if(!control?.inActiveLayer||!step.used||step.rid&&step.rid===control.rid)return false;
  return!step.used.inLayer||step.used.role!==roleOf(control);
}
function roleOf(control){return String(control.role||control.tag||"").toLowerCase().slice(0,40);}
export function wasStepCompleted(completedSteps,label,url,control=null){
  const normalizedLabel=normalizeStepLabel(label),pathname=pathnameOf(url);
  return!!normalizedLabel&&(completedSteps||[]).some(step=>step.normalizedLabel===normalizedLabel&&step.pathname===pathname&&!isOtherControl(step,control));
}

export function recordCompletedStep(session,label,url,rid="",control=null){
  const normalizedLabel=normalizeStepLabel(label),pathname=pathnameOf(url);
  const completedSteps=[...(session.completedSteps||[]),{stepNumber:session.stepNumber,rid:/^r\d{1,8}$/.test(rid)?rid:"",label:String(label||"control").slice(0,120),url:safePageUrl(url),normalizedLabel,pathname,...(control?{used:{inLayer:!!control.inActiveLayer,role:roleOf(control)}}:{})}];
  const stepNumber=session.stepNumber+1,terminal=isTerminalLabel(session.terminalIntent,label);
  // Phase 17: a "Create…", "Save…" or "Delete…" click is often only the button that opens the form or the confirmation,
  // so it no longer ends the guide by itself. It marks the guide terminal-pending; settleTerminalStep decides from the
  // next page. "play" still ends at once (a music page shows many more Play buttons), as does the step limit.
  const complete=stepNumber>session.maxSteps||(terminal&&session.terminalIntent==="play");
  const terminalPending=terminal&&!complete?{pathname}:null;
  return{...session,active:!complete,stepNumber,completedSteps,terminalPending,status:complete?"completed":"guiding"};
}

// Phase 17: called with the first snapshot after a terminal-pending step. The guide continues only if this page is
// where the task goes on: a matching control in an open dialog (a delete confirmation), or, on a different page, a
// form (a fillable field) that still offers a matching control (the real "Create" or "Save" button). Anything else
// means the step finished the task.
export function settleTerminalStep(session,snapshot,url){
  if(!session?.terminalPending)return{session,done:false};
  const pathname=pathnameOf(url),elements=(snapshot?.elements||[]).filter(el=>!el.disabled);
  const offered=elements.filter(el=>isTerminalLabel(session.terminalIntent,el.accessibleName||el.label||el.text||"")&&!wasStepCompleted(session.completedSteps,el.accessibleName||el.label||el.text||"",url,el));
  const fillable=elements.some(el=>(el.tag==="textarea"||el.tag==="input"&&!/^(password|hidden|button|submit|reset|checkbox|radio|file|image)$/i.test(el.type||""))&&!el.readOnly);
  const goesOn=offered.some(el=>el.inActiveLayer)||(pathname!==session.terminalPending.pathname&&fillable&&offered.length>0);
  if(goesOn)return{session:{...session,terminalPending:null},done:false};
  return{session:completeSession(session),done:true};
}
export function completeSession(session){return{...session,active:false,terminalPending:null,status:"completed"};}

export function pathnameOf(url){try{return new URL(url).pathname;}catch{return"";}}
function isTerminalLabel(intent,label){const value=String(label||"");if(intent==="create")return/\b(launch|create|submit)\b/i.test(value);if(intent==="edit")return/\b(save|update|apply)\b/i.test(value);if(intent==="delete")return/\b(delete|remove|confirm)\b/i.test(value);if(intent==="play")return/\b(play|resume)\b/i.test(value);return false;}
function safePageUrl(url){try{const parsed=new URL(url);return`${parsed.origin}${parsed.pathname}`.slice(0,500);}catch{return"";}}
