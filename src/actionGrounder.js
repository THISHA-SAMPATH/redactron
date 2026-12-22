/* Redactron — page-side action grounding (isolated world).
 *
 * Security model (Phase 1.5):
 *  - The page HUD is DISPLAY-ONLY. It lives in a closed shadow root and contains no
 *    approve/acknowledge/choose controls and no goal text. Page scripts therefore
 *    cannot click, read or forge a confirmation.
 *  - Approval happens in the extension side panel. This file only (1) grounds and
 *    inspects a proposed action and parks it under an extension-issued proposal ID,
 *    and (2) executes that exact parked proposal when the service worker relays an
 *    approved decision, after re-validating the target and its consequences.
 */
(function(){
  if(window.Redactron?.proposeAction)return; // Phase 8: never replace live grounding state on re-injection
  let hudHost=null,hudRoot=null,guideContext={},pending=null,endTimer=null;
  // Phase 4: every proposal ID this document has ever parked. An ID is parked at most once and
  // executed at most once, so a replayed PROPOSE/EXECUTE pair can never act twice.
  const consumedProposalIds=new Set();const MAX_PARK_MS=10*60*1000;
  function newBinding(){const bytes=new Uint8Array(16);(globalThis.crypto||window.crypto).getRandomValues(bytes);return[...bytes].map(b=>b.toString(16).padStart(2,"0")).join("");}
  // The page the approval was given on: origin, path and query (fragment changes are in-page).
  function pageKey(){try{const url=new URL(location.href);return`${url.origin}${url.pathname}${url.search}`;}catch{return"";}}
  const colors={paper:"#191d23",ink:"#f7f4ec",accent:"#f2b705",border:"rgba(255,255,255,.18)"};
  const PROPOSAL_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const SECRET_ATTR=/(?:otp|totp|one.?time|verification.?code|pin|cvv|cvc|secret|token|password|passwd|auth.?code)/i;
  function ensureHud(){
    if(hudRoot)return hudRoot;hudHost=document.createElement("div");hudHost.id="redactron-quick-guide";hudHost.setAttribute("data-redactron-ui","true");Object.assign(hudHost.style,{position:"fixed",inset:"0",zIndex:"2147483647",pointerEvents:"none",contain:"layout style",margin:"0",padding:"0",border:"0",background:"transparent",maxWidth:"none",maxHeight:"none"});
    // Closed: page scripts get null from hudHost.shadowRoot and cannot query the HUD.
    hudRoot=hudHost.attachShadow({mode:"closed"});document.documentElement.appendChild(hudHost);return hudRoot;
  }
  function style(node,values){Object.assign(node.style,values);}
  function el(tag,className,text){const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;}
  function removeSpotlights(){if(!hudRoot)return;hudRoot.querySelectorAll(".guide-spotlight").forEach(node=>node.remove());}
  function removePanels(){if(!hudRoot)return;hudRoot.querySelectorAll(".guide-panel,.guide-spotlight").forEach(node=>node.remove());}
  function clearHighlight(){removePanels();pending=null;}
  function hideGuide(){clearTimeout(endTimer);endTimer=null;pending=null;removePanels();hudHost?.remove();hudHost=null;hudRoot=null;}
  function visibleConnected(node){if(!node?.isConnected)return false;const r=node.getBoundingClientRect();if(r.width<=0||r.height<=0||r.bottom<=0||r.right<=0||r.top>=innerHeight||r.left>=innerWidth)return false;for(let n=node;n&&n.nodeType===1;n=n.parentElement||n.getRootNode?.().host){const s=getComputedStyle(n);if(s.display==="none"||s.visibility==="hidden"||Number.parseFloat(s.opacity)<.1||n.getAttribute?.("aria-hidden")==="true")return false;}return true;}
  function typeAllowed(node,action){const tag=node.tagName.toLowerCase(),type=(node.getAttribute("type")||"").toLowerCase();if(action==="fill")return(tag==="textarea"||tag==="input"&&!/^(password|hidden|button|submit|reset|checkbox|radio|file)$/.test(type)||node.isContentEditable)&&!node.disabled&&!node.readOnly&&!(["name","id","autocomplete","aria-label"].some(key=>SECRET_ATTR.test(node.getAttribute?.(key)||"")));if(action==="focus")return typeof node.focus==="function";return["a","button","input","select","textarea","summary"].includes(tag)||["button","link","menuitem","tab"].includes(node.getAttribute("role"))||node.tabIndex>=0;}
  function resolveGroundedTarget(action,elements){
    let record=(elements||[]).find(item=>item.rid===action.rid),node=window.Redactron.resolveElement(action.rid);
    const metadataMatches=record&&(!action.targetName||record.accessibleName===action.targetName)&&(!action.targetRole||record.role===action.targetRole)&&(!action.targetTag||record.tag===action.targetTag)&&(!action.targetType||record.type===action.targetType);
    if(record&&node&&metadataMatches&&node.isConnected)return{record,node};
    if(typeof action.targetName!=="string"||!action.targetName||typeof action.targetRole!=="string"||!action.targetRole)return null;
    const exact=(elements||[]).filter(item=>item.accessibleName===action.targetName&&item.role===action.targetRole&&!item.disabled);
    if(exact.length!==1)return null;const replacement=window.Redactron.resolveElement(exact[0].rid);
    return replacement?.isConnected&&visibleConnected(replacement)&&typeAllowed(replacement,action.action)?{record:exact[0],node:replacement}:null;
  }
  function inspectConsequence(node,action){
    const form=node.closest?.("form")||null,anchor=node.closest?.("a[href]")||null,rawTarget=anchor?.href||node.getAttribute?.("formaction")||(form?(form.getAttribute?.("action")||form.action||location.href):"");
    let targetOrigin="",targetDisplay="",crossOrigin=false,targetValid=true;
    try{if(rawTarget){const parsed=new URL(rawTarget,location.href);targetOrigin=parsed.origin;crossOrigin=parsed.origin!==location.origin;targetDisplay=window.Redactron?.redactText?.(`${parsed.origin}${parsed.pathname}`).redacted||`${parsed.origin}${parsed.pathname}`;if(!["http:","https:"].includes(parsed.protocol))targetValid=false;}}catch{targetValid=false;}
    const type=String(node.getAttribute?.("type")||node.type||"").toLowerCase(),tag=String(node.tagName||"").toLowerCase();
    const formSubmission=action.action==="click"&&!!form&&((tag==="button"&&!type||type==="submit")||((tag==="input")&&["submit","image"].includes(type)));
    const navigation=action.action==="click"&&!!anchor;
    const terms=`${action.reason||""} ${node.innerText||""} ${node.getAttribute?.("aria-label")||""}`;
    const highRisk=/\b(submit|delete|remove|pay|payment|transfer|purchase|send money|grant|revoke)\b/i.test(terms)||formSubmission;
    const sensitiveField=action.action==="fill"&&(/^(password|hidden)$/i.test(type)||["name","id","autocomplete","aria-label"].some(key=>SECRET_ATTR.test(node.getAttribute?.(key)||"")));
    const sensitiveValue=action.action==="fill"&&/\[[A-Z][A-Z0-9_]*_\d+\]/.test(String(action.value||""));
    const inlineHandler=typeof node.onclick==="function"||!!node.getAttribute?.("onclick"),submitHandler=!!form&&(typeof form.onsubmit==="function"||!!form.getAttribute?.("onsubmit"));
    const unknownEffect=inlineHandler||submitHandler||tag.includes("-")||!targetValid;
    const display={crossOrigin,highRisk,navigation,formSubmission,sensitiveField,sensitiveValue,unknownEffect,target:targetDisplay,targetOrigin,risk:crossOrigin||formSubmission||highRisk||sensitiveField?"HIGH":navigation||unknownEffect||sensitiveValue?"ELEVATED":form||anchor?"MEDIUM":"LOW",formMethod:String(node.getAttribute?.("formmethod")||form?.method||"").toUpperCase(),formEnctype:String(node.getAttribute?.("formenctype")||form?.enctype||""),requiresAcknowledgement:navigation||highRisk||unknownEffect||sensitiveValue};
    const key=JSON.stringify({rawTarget,targetOrigin,targetValid,navigation,formSubmission,formMethod:display.formMethod,formEnctype:display.formEnctype,highRisk,sensitiveField,sensitiveValue,unknownEffect,inlineHandler,submitHandler,tag,type,anchorTarget:anchor?.target||""});
    const blockedReason=crossOrigin?"cross_origin_blocked":formSubmission?"form_submission_blocked":sensitiveField?"sensitive_field_blocked":!targetValid?"unverified_consequence":unknownEffect?"unverified_page_effect":null;
    return{display,key,blockedReason};
  }
  function getConsequence(node,action){return inspectConsequence(node,action).display;}
  function stepTitle(context){const step=Number.isSafeInteger(context?.stepNumber)&&context.stepNumber>0?context.stepNumber:1;return`Redactron guide · Step ${step}`;}
  function createPanel(context=guideContext,{withStop=true}={}){const root=ensureHud();removePanels();const panel=el("section","guide-panel");panel.setAttribute("aria-label","Redactron guide (information only; approvals happen in the side panel)");style(panel,{position:"fixed",left:"50%",bottom:"18px",transform:"translateX(-50%)",width:"min(480px,calc(100vw - 24px))",boxSizing:"border-box",padding:"10px 14px",border:`1px solid ${colors.border}`,borderRadius:"12px",background:colors.paper,color:colors.ink,boxShadow:"0 8px 32px rgba(0,0,0,.48)",font:"13px/1.4 system-ui,sans-serif",display:"flex",flexDirection:"column",gap:"6px",pointerEvents:"auto"});
    const header=el("div","guide-header");style(header,{display:"flex",alignItems:"center",justifyContent:"space-between",gap:"10px"});header.appendChild(el("strong","guide-heading",stepTitle(context)));
    // Stop is the only control and only ever reduces capability. Synthetic (page-dispatched) clicks are ignored.
    const stop=el("button","guide-button guide-stop","Stop guide");style(stop,{appearance:"none",border:`1px solid ${colors.border}`,borderRadius:"7px",padding:"6px 10px",font:"600 12px system-ui,sans-serif",color:colors.ink,background:"#303640",cursor:"pointer",pointerEvents:"auto"});
    stop.addEventListener("click",event=>{if(!event?.isTrusted)return;chrome.runtime.sendMessage({type:"STOP_GUIDING_FROM_PAGE",sessionId:context.sessionId}).catch(()=>{});hideGuide();});
    if(withStop)header.appendChild(stop);panel.appendChild(header);root.appendChild(panel);return panel;
  }
  // Terminal notice: no controls, any parked proposal is destroyed, overlay removes itself.
  function showEnded(status){pending=null;clearTimeout(endTimer);const panel=createPanel(guideContext,{withStop:false});const message=el("div","guide-status",String(status).slice(0,200));message.setAttribute("role","status");style(message,{color:"#d3d7df",font:"12px/1.45 system-ui,sans-serif"});panel.appendChild(message);endTimer=setTimeout(hideGuide,8000);}
  function showGuide(context,status="Finding the next safe step…"){clearTimeout(endTimer);endTimer=null;guideContext={sessionId:typeof context?.sessionId==="string"?context.sessionId:guideContext.sessionId,stepNumber:Number.isSafeInteger(context?.stepNumber)?context.stepNumber:guideContext.stepNumber};const panel=createPanel(guideContext);const message=el("div","guide-status",String(status).slice(0,160));message.setAttribute("role","status");style(message,{color:"#d3d7df",font:"12px/1.45 system-ui,sans-serif"});panel.appendChild(message);}
  function addSpotlight(node){node.scrollIntoView({behavior:"smooth",block:"center",inline:"center"});const rect=node.getBoundingClientRect(),root=ensureHud(),ring=el("div","guide-spotlight");style(ring,{position:"fixed",top:`${rect.top}px`,left:`${rect.left}px`,width:`${rect.width}px`,height:`${rect.height}px`,boxSizing:"border-box",border:`3px solid ${colors.accent}`,borderRadius:"7px",boxShadow:"0 0 0 5px rgba(242,183,5,.2),0 0 18px rgba(242,183,5,.65)",pointerEvents:"none"});root.appendChild(ring);}
  function targetIdentity(record){return JSON.stringify({tag:String(record?.tag||""),role:String(record?.role||""),name:String(record?.accessibleName||""),type:String(record?.type||""),destination:String(record?.destination||"")});}
  function recordLabel(record){return String(record?.accessibleName||record?.label||record?.text||record?.placeholder||"control").slice(0,120);}

  // Grounds and inspects an action, parks it under the extension-issued proposalId and
  // returns a redacted summary for the side panel. Never executes anything.
  function proposeAction(action,snapshotElements,context={}){
    guideContext={...guideContext,...(Number.isSafeInteger(context.stepNumber)?{stepNumber:context.stepNumber}:{}),...(typeof context.sessionId==="string"?{sessionId:context.sessionId}:{})};
    pending=null;removeSpotlights();
    if(!PROPOSAL_ID.test(String(context.proposalId||"")))return Promise.resolve({ok:false,reason:"invalid_proposal_id"});
    if(consumedProposalIds.has(context.proposalId))return Promise.resolve({ok:false,reason:"proposal_replayed"});
    consumedProposalIds.add(context.proposalId);if(consumedProposalIds.size>512)consumedProposalIds.delete(consumedProposalIds.values().next().value);
    if(!action||!["click","fill","focus"].includes(action.action))return Promise.resolve({ok:false,reason:"invalid_action"});
    if(!/^r\d{1,8}$/.test(action.rid||""))return Promise.resolve({ok:false,reason:"invalid_target"});
    const grounded=resolveGroundedTarget(action,snapshotElements);if(!grounded)return Promise.resolve({ok:false,reason:"stale_element"});
    const{record,node}=grounded;if(!visibleConnected(node))return Promise.resolve({ok:false,reason:"element_not_visible"});if(!typeAllowed(node,action.action))return Promise.resolve({ok:false,reason:"invalid_target_type"});
    const boundAction={action:action.action,rid:action.rid,...(action.action==="fill"?{value:String(action.value??"")}:{}),reason:typeof action.reason==="string"?action.reason.slice(0,160):"",targetName:action.targetName||record.accessibleName,targetRole:action.targetRole||record.role,targetTag:action.targetTag||record.tag,targetType:action.targetType||record.type};
    const inspected=inspectConsequence(node,boundAction);
    let binding;try{binding=newBinding();}catch{return Promise.resolve({ok:false,reason:"binding_unavailable"});}
    const now=Date.now(),expiresAt=Number.isFinite(context.expiresAt)?Math.min(context.expiresAt,now+MAX_PARK_MS):now+MAX_PARK_MS;
    const targetSubstituted=record.rid!==action.rid,url=pageKey();if(!url)return Promise.resolve({ok:false,reason:"page_unavailable"});
    pending={proposalId:context.proposalId,action:boundAction,groundedRid:record.rid,record,node,key:inspected.key,blockedReason:inspected.blockedReason,binding,expiresAt,pageUrl:url};
    showGuide(guideContext,inspected.blockedReason?"This step is blocked by safety policy. See the Redactron side panel.":"Review and approve this step in the Redactron side panel.");addSpotlight(node);
    return Promise.resolve({ok:true,proposal:{proposalId:context.proposalId,binding,groundedRid:record.rid,targetSubstituted,action:boundAction.action,label:recordLabel(record),value:boundAction.action==="fill"?boundAction.value:"",display:inspected.display,requiresAcknowledgement:inspected.display.requiresAcknowledgement||targetSubstituted,blockedReason:inspected.blockedReason}});
  }

  // Executes ONLY the parked proposal with the matching ID, once. `fillValue` is the
  // background-hydrated goal value. Page placeholders are never resolved (Phase 5): a value
  // that still contains any placeholder is refused. Everything is re-validated first.
  // Phase 4: the caller must also present the proposal's binding (issued here, echoed by the
  // service worker after side-panel approval). The parked proposal is consumed by ANY attempt,
  // so a wrong binding cannot be retried; it must still be unexpired and on the same page.
  async function executeProposal(proposalId,{binding,fillValue,refreshSnapshot}={}){
    if(!pending||!PROPOSAL_ID.test(String(proposalId||""))||pending.proposalId!==proposalId)return{ok:false,executed:false,reason:"unknown_proposal"};
    const parked=pending;pending=null;removePanels();
    if(typeof binding!=="string"||binding!==parked.binding)return{ok:false,executed:false,reason:"binding_mismatch"};
    if(Date.now()>=parked.expiresAt)return{ok:false,executed:false,reason:"proposal_expired"};
    if(pageKey()!==parked.pageUrl)return{ok:false,executed:false,reason:"page_changed"};
    if(parked.blockedReason)return{ok:false,executed:false,reason:parked.blockedReason};
    if(typeof refreshSnapshot!=="function")return{ok:false,executed:false,reason:"execution_revalidation_unavailable"};
    const{action,node,record}=parked;
    let value;if(action.action==="fill"){value=typeof fillValue==="string"?fillValue:action.value;if(/\[[A-Z][A-Z0-9_]*_\d+\]/.test(value))return{ok:false,executed:false,reason:"unresolved_placeholder"};}
    let latest;try{latest=await refreshSnapshot();}catch{latest=null;}
    const records=latest?.snapshot?.elements||[],currentRecord=records.find(item=>window.Redactron.resolveElement(item.rid)===node);
    if(pageKey()!==parked.pageUrl||Date.now()>=parked.expiresAt)return{ok:false,executed:false,reason:"page_changed"};
    if(!currentRecord||!node.isConnected||!visibleConnected(node)||!typeAllowed(node,action.action)||targetIdentity(currentRecord)!==targetIdentity(record))return{ok:false,executed:false,reason:"stale_or_modified_target"};
    const current=inspectConsequence(node,action);
    if(current.blockedReason||current.key!==parked.key)return{ok:false,executed:false,reason:current.blockedReason||"consequence_changed"};
    try{executeAction(node,{...action,value});}catch{return{ok:false,executed:false,reason:"execution_failed"};}
    return{ok:true,executed:true,metadata:current.display,action:{action:action.action,rid:parked.groundedRid,...(action.action==="fill"?{value:action.value}:{})},label:recordLabel(currentRecord)};
  }
  function cancelProposal(proposalId){if(!pending||(proposalId&&pending.proposalId!==proposalId))return false;pending=null;removeSpotlights();return true;}
  function executeAction(node,action){node.scrollIntoView({behavior:"smooth",block:"center"});switch(action.action){case"click":node.click();break;case"fill":if("value"in node){const proto=node.tagName.toLowerCase()==="textarea"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;const setter=Object.getOwnPropertyDescriptor(proto,"value")?.set;if(setter)setter.call(node,action.value);node.dispatchEvent(new Event("input",{bubbles:true}));node.dispatchEvent(new Event("change",{bubbles:true}));}else if(node.isContentEditable)node.textContent=action.value;break;case"focus":node.focus();break;}}
  function updateGuide(context,status){showGuide({...guideContext,...context},status);}
  window.Redactron=window.Redactron||{};
  Object.assign(window.Redactron,{proposeAction,executeProposal,cancelProposal,getConsequence,clearHighlight,hideGuide,showGuide,showEnded,updateGuide});
})();
