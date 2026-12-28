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
  let hudHost=null,hudRoot=null,guideContext={},pending=null,endTimer=null,blockedMark=null;
  // Phase 4: every proposal ID this document has ever parked. An ID is parked at most once and
  // executed at most once, so a replayed PROPOSE/EXECUTE pair can never act twice.
  const consumedProposalIds=new Set();const MAX_PARK_MS=10*60*1000;
  function newBinding(){const bytes=new Uint8Array(16);(globalThis.crypto||window.crypto).getRandomValues(bytes);return[...bytes].map(b=>b.toString(16).padStart(2,"0")).join("");}
  // The page the approval was given on: origin, path and query (fragment changes are in-page).
  function pageKey(){try{const url=new URL(location.href);return`${url.origin}${url.pathname}${url.search}`;}catch{return"";}}
  const colors={paper:"#191d23",ink:"#f7f4ec",accent:"#f2b705",border:"rgba(255,255,255,.18)"};
  const PROPOSAL_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  // Phase 15: secret-field hints are matched as whole words (camelCase, snake_case and kebab-case are split first), so
  // "shipping" or "spinner" no longer read as "pin", and the field's visible <label> text and placeholder count too.
  // The term list is unchanged; keep it identical in src/actionGrounder.js and src/pageStateExtractor.js (tests check).
  const SECRET_TERMS=/(?:^| )(?:otp|totp|one ?time|verification ?code|pin|cvv|cvc|cc ?csc|security ?code|card ?code|cc ?number|credit ?card|secret|token|password|passwd|auth ?code)(?= |$)/;
  function hintWords(value){return String(value||"").replace(/([a-z0-9])([A-Z])/g,"$1 $2").replace(/[^A-Za-z0-9]+/g," ").toLowerCase().trim();}
  function secretHint(el){const labels=(()=>{try{return Array.from(el.labels||[]).map(label=>label.innerText||label.textContent||"");}catch{return[];}})();return[...["name","id","autocomplete","aria-label","placeholder"].map(key=>el.getAttribute?.(key)||""),...labels].some(value=>SECRET_TERMS.test(hintWords(value)));}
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
  function hideGuide({keepMark=false}={}){clearTimeout(endTimer);endTimer=null;pending=null;
    // Phase 27: when the guide's own notice times out, a blocked step's mark stays until its own end (see markBlocked).
    if(keepMark&&markLive()){removePanels();drawMark();return;}
    clearMark();removePanels();hudHost?.remove();hudHost=null;hudRoot=null;}
  function visibleConnected(node){if(!node?.isConnected)return false;const r=node.getBoundingClientRect();if(r.width<=0||r.height<=0||r.bottom<=0||r.right<=0||r.top>=innerHeight||r.left>=innerWidth)return false;for(let n=node;n&&n.nodeType===1;n=n.parentElement||n.getRootNode?.().host){const s=getComputedStyle(n);if(s.display==="none"||s.visibility==="hidden"||Number.parseFloat(s.opacity)<.1||n.getAttribute?.("aria-hidden")==="true")return false;}return true;}
  // Phase 27: a clickable element with no role, tabindex or inline handler (page script listens on it), recognised the
  // way the extractor recognised it: the outermost element with the pointer cursor, a short name, no real control in it
  // and none around it. Click only.
  const REAL_CONTROL="a[href],button,input,select,textarea,summary,label,[role],[tabindex],[onclick],[contenteditable='true']";
  const POINTER_TAGS=new Set(["div","span","li","p","img","td","h1","h2","h3","h4","h5","h6","i","svg"]);
  function pointerOnly(node){
    try{
      if(!POINTER_TAGS.has(String(node.tagName||"").toLowerCase())||node.isContentEditable)return false;
      if(node.matches?.(REAL_CONTROL)||node.closest?.("a[href],button,input,select,textarea,summary,label,[role='button'],[role='link'],[role='menuitem'],[role='tab'],[role='option'],[role='checkbox'],[role='switch'],[tabindex],[onclick]")||node.querySelector?.(REAL_CONTROL))return false;
      if(getComputedStyle(node).cursor!=="pointer")return false;
      const parent=node.parentElement;if(parent&&getComputedStyle(parent).cursor==="pointer")return false;
      const text=String(node.innerText||node.textContent||node.getAttribute?.("aria-label")||"").replace(/\s+/g," ").trim();
      return text.length>0&&text.length<=80;
    }catch{return false;}
  }
  function typeAllowed(node,action){const tag=node.tagName.toLowerCase(),type=(node.getAttribute("type")||"").toLowerCase();if(action==="fill")return(tag==="textarea"||tag==="input"&&!/^(password|hidden|button|submit|reset|checkbox|radio|file)$/.test(type)||node.isContentEditable)&&!node.disabled&&!node.readOnly&&!secretHint(node);if(action==="focus")return typeof node.focus==="function";return["a","button","input","select","textarea","summary"].includes(tag)||["button","link","menuitem","tab"].includes(node.getAttribute("role"))||node.tabIndex>=0||action==="click"&&pointerOnly(node);}
  // Phase 20: where a control sits ("in Instances", "in Account settings"), from the extractor's descriptor.
  function contextOf(record){const match=/\(in ([^()]*)\)$/.exec(String(record?.semanticDescriptor||""));return match?match[1]:"";}
  // The same intended control, re-created: same role, element kind, name, destination, place on the page and layer.
  // Only fields the planner saw are compared; a field the request did not send is not assumed.
  function equivalent(action,item){
    if(!item||item.disabled)return false;
    if(item.accessibleName!==action.targetName||item.role!==action.targetRole)return false;
    if(typeof action.targetTag==="string"&&action.targetTag&&item.tag!==action.targetTag)return false;
    if(typeof action.targetType==="string"&&item.type!==action.targetType)return false;
    if(typeof action.targetDestination==="string"&&String(item.destination||"")!==action.targetDestination)return false;
    if(typeof action.targetLayer==="boolean"&&!!item.inActiveLayer!==action.targetLayer)return false;
    // Phase 25: stricter only. The row or card the planned control belonged to must be the same.
    if(typeof action.targetItem==="string"&&String(item.item||"")!==action.targetItem)return false;
    return true;
  }
  /**
   * The planned control, or the one control on the page now that is provably the same. Returns {record,node},
   * {reason:"target_ambiguous"} when several fit and nothing tells them apart, or {reason:"target_gone"}.
   * A substitute is always reported (targetSubstituted), so the policy asks for the acknowledgement box; the approval is
   * given for the substitute, never carried over from another control.
   */
  function resolveGroundedTarget(action,elements){
    let record=(elements||[]).find(item=>item.rid===action.rid),node=window.Redactron.resolveElement(action.rid);
    const metadataMatches=record&&(!action.targetName||record.accessibleName===action.targetName)&&(!action.targetRole||record.role===action.targetRole)&&(!action.targetTag||record.tag===action.targetTag)&&(!action.targetType||record.type===action.targetType);
    if(record&&node&&metadataMatches&&node.isConnected)return{record,node};
    if(typeof action.targetName!=="string"||!action.targetName||typeof action.targetRole!=="string"||!action.targetRole)return{reason:"target_gone"};
    const usable=item=>{const candidate=window.Redactron.resolveElement(item.rid);return candidate?.isConnected&&visibleConnected(candidate)&&typeAllowed(candidate,action.action)?candidate:null;};
    let matches=(elements||[]).filter(item=>equivalent(action,item));
    // Several look the same: the one in the same place on the page (its landmark or section) is the same control.
    if(matches.length>1&&typeof action.targetContext==="string"){const placed=matches.filter(item=>contextOf(item)===action.targetContext);if(placed.length)matches=placed;}
    if(matches.length>1)return{reason:"target_ambiguous"};
    const replacement=matches.length?usable(matches[0]):null;
    return replacement?{record:matches[0],node:replacement}:{reason:"target_gone"};
  }
  // Phase 15: what a click on `node` really activates. The browser runs the activation behaviour of the nearest
  // element (the node itself or an ancestor) that has one, and a label passes activation on to its control. So a
  // span inside a submit button, or a label for one, submits the form exactly like the button would.
  const ACTIVATION="a[href],area[href],button,input,label,summary,select,textarea";
  function activationTarget(node){let target=node.closest?.(ACTIVATION)||node;for(let hops=0;hops<3&&String(target?.tagName||"").toLowerCase()==="label";hops++){const control=target.control;if(!control||control===target)break;target=control.closest?.(ACTIVATION)||control;}return target||node;}
  // The form a control submits: its real form owner (this honours the form="id" attribute), else an ancestor form.
  function formOwner(node){const owner=node&&"form" in node?node.form:undefined;return owner===undefined?(node?.closest?.("form")||null):owner;}
  function isSubmitter(node){const tag=String(node?.tagName||"").toLowerCase(),type=String(node?.type||node?.getAttribute?.("type")||"").toLowerCase();return tag==="button"?type!=="button"&&type!=="reset"&&type!=="menu":tag==="input"&&(type==="submit"||type==="image");}
  function inspectConsequence(node,action){
    const activator=action.action==="click"?activationTarget(node):node,submitter=action.action==="click"&&isSubmitter(activator)&&!activator.disabled;
    const form=formOwner(activator)||(action.action==="fill"?formOwner(node):null)||node.closest?.("form")||null,anchor=node.closest?.("a[href]")||node.closest?.("area[href]")||null;
    const rawTarget=anchor?.href||(submitter?(activator.getAttribute?.("formaction")||(form?(form.getAttribute?.("action")||form.action||location.href):"")):(form?(form.getAttribute?.("action")||form.action||location.href):""));
    let targetOrigin="",targetDisplay="",crossOrigin=false,targetValid=true;
    try{if(rawTarget){const parsed=new URL(rawTarget,location.href);targetOrigin=parsed.origin;crossOrigin=parsed.origin!==location.origin;targetDisplay=window.Redactron?.redactText?.(`${parsed.origin}${parsed.pathname}`).redacted||`${parsed.origin}${parsed.pathname}`;if(!["http:","https:"].includes(parsed.protocol))targetValid=false;}}catch{targetValid=false;}
    const type=String(node.getAttribute?.("type")||node.type||"").toLowerCase(),tag=String(node.tagName||"").toLowerCase();
    const formSubmission=submitter&&!!formOwner(activator);
    const navigation=action.action==="click"&&!!anchor;
    const terms=`${action.reason||""} ${node.innerText||""} ${node.getAttribute?.("aria-label")||""}`;
    const highRisk=/\b(submit|delete|remove|pay|payment|transfer|purchase|send money|grant|revoke)\b/i.test(terms)||formSubmission;
    const sensitiveField=action.action==="fill"&&(/^(password|hidden)$/i.test(type)||secretHint(node));
    const sensitiveValue=action.action==="fill"&&/\[[A-Z][A-Z0-9_]*_\d+\]/.test(String(action.value||""));
    // Inline handlers the page wrote into the markup. A fill fires input and change events, so their handlers count too.
    const handlerAttrs=action.action==="fill"?["onclick","oninput","onchange","onkeydown","onkeyup","onblur"]:["onclick"];
    const inlineHandler=[node,activator].some(item=>handlerAttrs.some(attr=>typeof item?.[attr]==="function"||!!item?.getAttribute?.(attr))),submitHandler=!!form&&(typeof form.onsubmit==="function"||!!form.getAttribute?.("onsubmit"));
    const unknownEffect=inlineHandler||submitHandler||tag.includes("-")||!targetValid;
    // Phase 27: a pointer-only control's click runs page code that cannot be inspected: elevated, with the box.
    const pointer=action.action==="click"&&pointerOnly(node);
    const display={crossOrigin,highRisk,navigation,formSubmission,sensitiveField,sensitiveValue,unknownEffect,pointerOnly:pointer,target:targetDisplay,targetOrigin,risk:crossOrigin||formSubmission||highRisk||sensitiveField?"HIGH":navigation||unknownEffect||sensitiveValue||pointer?"ELEVATED":form||anchor?"MEDIUM":"LOW",formMethod:String(node.getAttribute?.("formmethod")||form?.method||"").toUpperCase(),formEnctype:String(node.getAttribute?.("formenctype")||form?.enctype||""),requiresAcknowledgement:navigation||highRisk||unknownEffect||sensitiveValue||pointer};
    const key=JSON.stringify({pointer,rawTarget,targetOrigin,targetValid,navigation,formSubmission,formMethod:display.formMethod,formEnctype:display.formEnctype,highRisk,sensitiveField,sensitiveValue,unknownEffect,inlineHandler,submitHandler,tag,type,anchorTarget:anchor?.target||"",activatorTag:String(activator?.tagName||"").toLowerCase(),activatorType:String(activator?.type||"").toLowerCase(),formOwned:!!form,formId:String(form?.id||"")});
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
    if(withStop)header.appendChild(stop);panel.appendChild(header);root.appendChild(panel);
    // Phase 27: a step policy blocked stays marked while the guide shows anything, so the user can find it.
    drawMark();
    return panel;
  }
  // Terminal notice: no controls, any parked proposal is destroyed, overlay removes itself.
  function showEnded(status){pending=null;clearTimeout(endTimer);const panel=createPanel(guideContext,{withStop:false});const message=el("div","guide-status",String(status).slice(0,200));message.setAttribute("role","status");style(message,{color:"#d3d7df",font:"12px/1.45 system-ui,sans-serif"});panel.appendChild(message);endTimer=setTimeout(()=>hideGuide({keepMark:true}),8000);}
  function showGuide(context,status="Finding the next safe step…"){clearTimeout(endTimer);endTimer=null;guideContext={sessionId:typeof context?.sessionId==="string"?context.sessionId:guideContext.sessionId,stepNumber:Number.isSafeInteger(context?.stepNumber)?context.stepNumber:guideContext.stepNumber};const panel=createPanel(guideContext);const message=el("div","guide-status",String(status).slice(0,160));message.setAttribute("role","status");style(message,{color:"#d3d7df",font:"12px/1.45 system-ui,sans-serif"});panel.appendChild(message);}
  function drawRing(node,{scroll=true,blocked=false}={}){if(scroll)node.scrollIntoView({behavior:"smooth",block:"center",inline:"center"});const rect=node.getBoundingClientRect(),root=ensureHud(),ring=el("div","guide-spotlight");style(ring,{position:"fixed",top:`${rect.top}px`,left:`${rect.left}px`,width:`${rect.width}px`,height:`${rect.height}px`,boxSizing:"border-box",border:`3px ${blocked?"dashed":"solid"} ${colors.accent}`,borderRadius:"7px",boxShadow:"0 0 0 5px rgba(242,183,5,.2),0 0 18px rgba(242,183,5,.65)",pointerEvents:"none"});if(blocked)ring.setAttribute("data-blocked","true");root.appendChild(ring);}
  function addSpotlight(node){drawRing(node);}
  // Phase 27: highlight-only fallback. A step the policy blocked for a reason that is Redactron's own limit (a form
  // submission, a secret field, page code whose effect cannot be checked) is marked on the page so the user can do it
  // themselves. Marking destroys the parked proposal: nothing can execute it afterwards (its ID is already spent, see
  // proposeAction). The mark is a ring in the closed, pointer-transparent HUD: no event is sent to the page, nothing is
  // focused or clicked, and no value is shown.
  function markBlocked(proposalId){
    if(!pending||!PROPOSAL_ID.test(String(proposalId||""))||pending.proposalId!==proposalId||!pending.blockedReason)return false;
    const node=pending.node;pending=null;removeSpotlights();
    if(!node?.isConnected||!visibleConnected(node))return false;
    clearMark();blockedMark={node,timer:setTimeout(()=>{clearMark();if(!hudRoot?.querySelector?.(".guide-panel"))hideGuide();},MARK_MS)};
    // It outlives the guide (the worker ends the session right after a block) and follows the page as it scrolls, so it
    // never sits over another control. It goes at the user's next real click or key press, a new proposal, or MARK_MS.
    blockedMark.onMove=()=>{removeSpotlights();drawMark();};
    blockedMark.onUser=event=>{if(event.isTrusted)clearMark();};
    addEventListener("scroll",blockedMark.onMove,{capture:true,passive:true});addEventListener("resize",blockedMark.onMove,{passive:true});
    for(const type of ["pointerdown","keydown"])addEventListener(type,blockedMark.onUser,true);
    showGuide(guideContext,"Redactron will not do this step. It is marked on the page: you can do it yourself.");return true;
  }
  const MARK_MS=2*60*1000;
  function markLive(){return!!blockedMark&&!!blockedMark.node?.isConnected&&visibleConnected(blockedMark.node);}
  function drawMark(){if(markLive()&&!hudRoot?.querySelector?.("[data-blocked]"))drawRing(blockedMark.node,{scroll:false,blocked:true});}
  function clearMark(){const mark=blockedMark;if(!mark)return;blockedMark=null;clearTimeout(mark.timer);removeEventListener("scroll",mark.onMove,{capture:true});removeEventListener("resize",mark.onMove);for(const type of ["pointerdown","keydown"])removeEventListener(type,mark.onUser,true);removeSpotlights();}
  function targetIdentity(record){return JSON.stringify({tag:String(record?.tag||""),role:String(record?.role||""),name:String(record?.accessibleName||""),type:String(record?.type||""),destination:String(record?.destination||"")});}
  function recordLabel(record){return String(record?.accessibleName||record?.label||record?.text||record?.placeholder||"control").slice(0,120);}

  // Grounds and inspects an action, parks it under the extension-issued proposalId and
  // returns a redacted summary for the side panel. Never executes anything.
  function proposeAction(action,snapshotElements,context={}){
    guideContext={...guideContext,...(Number.isSafeInteger(context.stepNumber)?{stepNumber:context.stepNumber}:{}),...(typeof context.sessionId==="string"?{sessionId:context.sessionId}:{})};
    pending=null;clearMark();removeSpotlights();
    if(!PROPOSAL_ID.test(String(context.proposalId||"")))return Promise.resolve({ok:false,reason:"invalid_proposal_id"});
    if(consumedProposalIds.has(context.proposalId))return Promise.resolve({ok:false,reason:"proposal_replayed"});
    consumedProposalIds.add(context.proposalId);if(consumedProposalIds.size>512)consumedProposalIds.delete(consumedProposalIds.values().next().value);
    if(!action||!["click","fill","focus"].includes(action.action))return Promise.resolve({ok:false,reason:"invalid_action"});
    if(!/^r\d{1,8}$/.test(action.rid||""))return Promise.resolve({ok:false,reason:"invalid_target"});
    const grounded=resolveGroundedTarget(action,snapshotElements);if(!grounded?.node)return Promise.resolve({ok:false,reason:grounded?.reason||"target_gone"});
    const{record,node}=grounded;if(record.behindModal===true)return Promise.resolve({ok:false,reason:"behind_dialog"});if(!visibleConnected(node))return Promise.resolve({ok:false,reason:"element_not_visible"});if(!typeAllowed(node,action.action))return Promise.resolve({ok:false,reason:"invalid_target_type"});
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
    // A dialog that opened after the approval blocks the control for the user, so the approved action does not run either.
    if(currentRecord.behindModal===true)return{ok:false,executed:false,reason:"behind_dialog"};
    const current=inspectConsequence(node,action);
    if(current.blockedReason||current.key!==parked.key)return{ok:false,executed:false,reason:current.blockedReason||"consequence_changed"};
    const guard=armSubmitGuard();guard.executing=true;
    try{executeAction(node,{...action,value});}catch{guard.executing=false;return{ok:false,executed:false,reason:"execution_failed"};}
    guard.executing=false;
    // The action ran, but it made the page try to submit a form; that submission was cancelled. Say so: never "done".
    if(guard.prevented){preventedSubmissions=Math.max(0,preventedSubmissions-guard.prevented);return{ok:false,executed:true,reason:"submission_prevented",action:{action:action.action,rid:parked.groundedRid}};}
    return{ok:true,executed:true,metadata:current.display,action:{action:action.action,rid:parked.groundedRid,...(action.action==="fill"?{value:action.value}:{})},label:recordLabel(currentRecord)};
  }
  function cancelProposal(proposalId){if(!pending||(proposalId&&pending.proposalId!==proposalId))return false;pending=null;removeSpotlights();return true;}
  // Phase 15: Redactron never submits forms (FORM_SUBMISSION is block-only), but page script can react to an approved
  // click or fill by calling requestSubmit() or clicking a submit button itself: invisible to inspection
  // (addEventListener). For a short window after each guided action, a capture listener cancels any submit event the
  // user did not cause; real (trusted) pointer or key input from the user ends the window at once.
  // Limits: form.submit() fires no event and cannot be cancelled here, and a hostile page that stops propagation in
  // its own earlier window listener can still submit (docs/THREAT_MODEL.md).
  const SUBMIT_GUARD_MS=1500;let submitGuard=null,preventedSubmissions=0;
  function armSubmitGuard(){disarmSubmitGuard();const guard={prevented:0,timer:null};
    guard.onSubmit=event=>{event.preventDefault();event.stopImmediatePropagation();guard.prevented++;preventedSubmissions++;if(!guard.executing)try{window.Redactron.onSubmissionPrevented?.();}catch{}};
    guard.onUser=event=>{if(event.isTrusted)disarmSubmitGuard();};
    addEventListener("submit",guard.onSubmit,true);for(const type of ["pointerdown","keydown"])addEventListener(type,guard.onUser,true);
    guard.timer=setTimeout(disarmSubmitGuard,SUBMIT_GUARD_MS);submitGuard=guard;return guard;}
  function disarmSubmitGuard(){const guard=submitGuard;if(!guard)return;submitGuard=null;clearTimeout(guard.timer);removeEventListener("submit",guard.onSubmit,true);for(const type of ["pointerdown","keydown"])removeEventListener(type,guard.onUser,true);}
  // Submissions cancelled after an action's own report (scheduled by page script); content.js reports and resets.
  function takePreventedSubmissions(){const count=preventedSubmissions;preventedSubmissions=0;return count;}
  function executeAction(node,action){node.scrollIntoView({behavior:"smooth",block:"center"});switch(action.action){case"click":node.click();break;case"fill":if("value"in node){const proto=node.tagName.toLowerCase()==="textarea"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;const setter=Object.getOwnPropertyDescriptor(proto,"value")?.set;if(setter)setter.call(node,action.value);node.dispatchEvent(new Event("input",{bubbles:true}));node.dispatchEvent(new Event("change",{bubbles:true}));}else if(node.isContentEditable)node.textContent=action.value;break;case"focus":node.focus();break;}}
  function updateGuide(context,status){showGuide({...guideContext,...context},status);}
  window.Redactron=window.Redactron||{};
  Object.assign(window.Redactron,{proposeAction,executeProposal,cancelProposal,markBlocked,getConsequence,clearHighlight,hideGuide,showGuide,showEnded,updateGuide,takePreventedSubmissions});
})();
