import { saysSuccess } from "./semanticConcepts.js";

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
function isMenuItem(control){return /^(?:menuitem|option)/i.test(String(control.role||""));}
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
  const terminalPending=terminal&&!complete?{pathname,inDialog:!!control?.inActiveLayer&&!isMenuItem(control)}:null;
  return{...session,active:!complete,stepNumber,completedSteps,terminalPending,status:complete?"completed":"guiding"};
}

// A layer that was open before a click on the page behind it (a cookie banner, a chat) is not that click's confirmation:
// it used to keep a finished delete waiting. Kept in the worker's memory only, for the last click.
const layerKey=el=>`${el.dialogName||""}\n${el.accessibleName||""}`;
export function standingLayers(snapshot,control){
  return new Set(control?.inActiveLayer?[]:(snapshot?.elements||[]).filter(el=>el.inActiveLayer).map(layerKey));
}
export function withoutStanding(snapshot,standing){
  if(!standing?.size||!snapshot?.elements)return snapshot;
  return{...snapshot,elements:snapshot.elements.map(el=>el.inActiveLayer&&standing.has(layerKey(el))?{...el,inActiveLayer:false}:el)};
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
  // A dialog that this click opened is the confirmation, whatever its button says ("Yes", "Move to bin"), unless it
  // reports success. The click that was already inside a dialog did not open one.
  const asks=session.terminalPending.inDialog===false&&elements.some(el=>el.inActiveLayer&&!isMenuItem(el))&&!elements.some(el=>el.inActiveLayer&&(isMenuItem(el)||saysSuccess(el.dialogName||"")));
  // A delete that led to another page is not over while that page asks: its title or a heading is a question, its
  // address is named after the action, or a control outside any row still offers it. Not for create or edit: the list
  // they return to usually offers "Create" again.
  const asksOnPage=session.terminalIntent==="delete"&&pathname!==session.terminalPending.pathname&&(
    [snapshot?.title,...(snapshot?.headings||[])].some(text=>/\?\s*$/.test(String(text||"")))||/\b(?:delete|remove)\b/i.test(pathname)||
    elements.some(el=>!el.item&&(/^yes\b/i.test(String(el.accessibleName||"").trim())||isTerminalLabel("delete",el.accessibleName||el.label||el.text||""))));
  const goesOn=asks||asksOnPage||offered.some(el=>el.inActiveLayer)||(pathname!==session.terminalPending.pathname&&fillable&&offered.length>0);
  if(goesOn)return{session:{...session,terminalPending:null},done:false};
  return{session:completeSession(session),done:true};
}
export function completeSession(session){return{...session,active:false,terminalPending:null,status:"completed"};}

export function pathnameOf(url){try{return new URL(url).pathname;}catch{return"";}}
function isTerminalLabel(intent,label){const value=String(label||"");if(intent==="create")return/\b(launch|create|submit)\b/i.test(value);if(intent==="edit")return/\b(save|update|apply)\b/i.test(value);if(intent==="delete")return/\b(delete|remove|confirm)\b/i.test(value);if(intent==="play")return/\b(play|resume)\b/i.test(value);return false;}
function safePageUrl(url){try{const parsed=new URL(url);return`${parsed.origin}${parsed.pathname}`.slice(0,500);}catch{return"";}}
