import { inferModality, scoreDescriptors } from "./semanticFallback.js";
const SYSTEM_PROMPT = "Semantic ranking receives only redacted candidate descriptors and returns scores; actions remain capability-checked and user-confirmed.";

// Worker-side sanitizer: offsets remain tied to the exact original string.
const SENSITIVE_PATTERNS = [
  ["EMAIL",/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g],
  ["AWS_ACCESS_KEY",/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ["GITHUB_TOKEN",/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g],
  ["VENDOR_SECRET",/\b(?:sk|pk|rk)[-_](?:live|test|proj|ant)?[-_]?(?:api\d{0,2}[-_])?[A-Za-z0-9]{10,}(?:[-_][A-Za-z0-9]{4,})*\b/gi],
  ["BEARER_TOKEN",/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi],
  ["PAN",/\b[A-Z]{5}[0-9]{4}[A-Z]\b/gi],
  ["SSN",/\b\d{3}-\d{2}-\d{4}\b/g],
  ["AADHAAR",/\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b/g],
  ["PAYMENT_CARD",/\b\d(?:[ -]?\d){12,18}\b/g],
  ["PHONE",/(?:\+\d{1,3}[ .()-]?)?(?:\d[ .()-]?){9,13}\d/g],
  ["NUMERIC_ID",/\b\d{10,19}\b/g],
];
function redactTextWithTokens(value,namespace="GOAL_") {
  if(typeof value!=="string")return{text:value,tokens:[]};
  const spans=[];for(const[type,regex]of SENSITIVE_PATTERNS)for(const match of value.matchAll(regex))spans.push({start:match.index,end:match.index+match[0].length,type});
  spans.sort((a,b)=>a.start-b.start||b.end-a.end);const counts={},chosen=[];let end=-1;
  for(const span of spans){if(span.start<end)continue;const index=counts[span.type]=(counts[span.type]||0)+1;chosen.push({...span,token:`[${namespace}${span.type}_${index}]`});end=span.end;}
  let text=value;for(let i=chosen.length-1;i>=0;i--){const span=chosen[i];text=text.slice(0,span.start)+span.token+text.slice(span.end);}
  return{text,tokens:chosen.map(span=>({token:span.token,original:value.slice(span.start,span.end)}))};
}
function redactText(value){return redactTextWithTokens(value).text;}
function collectSensitiveTokens(value){return redactTextWithTokens(value).tokens;}

function buildUserPrompt({goal,snapshot,history=[]}) {
  const safeGoal=redactText(String(goal||"").slice(0,120));
  const candidates=getAgentCandidates(safeGoal,snapshot).map(({rid,role,descriptor})=>({rid,role,descriptor}));
  return JSON.stringify({goal:safeGoal,candidates});
}
function getAgentCandidates(goal,snapshot){
  const action=inferModality(goal).action;
  return(snapshot?.elements||[]).filter(el=>!el.disabled&&/^r\d{1,8}$/.test(el.rid||"")&&isCandidateType(el,action)).slice(0,250).map(el=>({rid:el.rid,role:String(el.role||"generic").slice(0,24),tag:String(el.tag||"").slice(0,16),descriptor:redactText(String(el.semanticDescriptor||`${el.role||el.tag||"control"}: ${el.accessibleName||el.label||el.text||el.placeholder||""}`).slice(0,500))}));
}

function deterministicPlan(goal,snapshot,sequence={}) {
  const modality=inferModality(goal),action=modality.action;
  const controls=(snapshot?.elements||[]).filter(el=>!el.disabled&&/^r\d{1,8}$/.test(el.rid||"")&&isCandidateType(el,action));
  const candidates=getAgentCandidates(goal,{elements:controls});
  const scores=scoreDescriptors(redactText(String(goal||"").slice(0,1200)),candidates.map(item=>item.descriptor));
  const ranked=candidates.map((item,index)=>({item,element:controls[index],score:(action==="fill"?(String(controls[index].role||"").toLowerCase()==="searchbox"?1:0.5):scores[index])+milestoneBoost(goal,snapshot,controls[index],sequence),name:String(controls[index].accessibleName||controls[index].label||""),area:Math.max(0,Number(controls[index].position?.w)||0)*Math.max(0,Number(controls[index].position?.h)||0)})).sort((a,b)=>b.score-a.score);
  const threshold=action==="fill"?0.04:0.12;
  if(!ranked.length||ranked[0].score<threshold)return{action:"unclear",reason:`No matching control (scanned ${controls.length} controls).`};
  const top=ranked[0],same=ranked.filter(row=>row.name.toLocaleLowerCase()===top.name.toLocaleLowerCase());
  if(ranked[1]&&ranked[1].score>=threshold&&top.score-ranked[1].score<0.025&&!sameDestination(top.element,ranked[1].element))return{action:"disambiguate",candidates:ranked.filter(row=>top.score-row.score<0.025).slice(0,3).map(row=>candidateChoice(row.element,action,modality.value)),reason:"Choose the control that best matches your goal."};
  let winner=top;
  if(same.length>1){winner=[...same].sort((a,b)=>Number(b.element.inMain)-Number(a.element.inMain)||b.area-a.area||a.element.rid.localeCompare(b.element.rid))[0];}
  return{action,rid:winner.element.rid,...(modality.value!==undefined?{value:modality.value}:{}),reason:`Matched '${redactText(winner.name||"control").slice(0,80)}'`};
}
function isCandidateType(element,action){const tag=String(element.tag||"").toLowerCase(),type=String(element.type||"").toLowerCase();if(action==="fill")return((tag==="textarea"||tag==="input"&&!/^(password|hidden|button|submit|reset|checkbox|radio|file)$/.test(type))&&!element.disabled&&!element.readOnly)||element.contentEditable===true;if(action==="focus")return true;const role=String(element.role||"").toLowerCase();return["a","button","summary"].includes(tag)||["button","link","menuitem","tab"].includes(role)||Number(element.tabIndex)>=0;}
function candidateChoice(element,action,value){return{rid:element.rid,action,...(value!==undefined?{value}:{}),label:redactText(String(element.accessibleName||element.label||element.text||element.placeholder||"control")).slice(0,100)};}
function milestoneBoost(goal,snapshot,element,sequence){
  if(!/\b(create|set\s+up|configure|build|launch)\b/i.test(goal||""))return 0;
  const role=String(element.role||"").toLowerCase(),tag=String(element.tag||"").toLowerCase(),label=String(element.accessibleName||element.label||element.text||"");
  const path=String(sequence.pathname||snapshot?.url||"");
  const dashboard=/\/$|dashboard|console|home/i.test(path)||/dashboard|console|home/i.test(snapshot?.title||"");
  if(!(sequence.completedSteps||[]).length&&dashboard&&(role==="link"||tag==="a"))return 0.22;
  if((sequence.completedSteps||[]).length&&["button","menuitem"].includes(role)&&/\b(create|launch|submit|continue|next)\b/i.test(label))return 0.12;
  return 0;
}
function escapeRegex(value){return value.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");}

function parseAgentResponse(text) {
  let parsed;
  try { parsed=JSON.parse(text); } catch { throw new Error("INVALID_AGENT_RESPONSE"); }
  if(!parsed||typeof parsed!=="object"||Array.isArray(parsed)) throw new Error("INVALID_AGENT_RESPONSE");
  if(Object.keys(parsed).some(k=>!new Set(["action","reason"]).has(k))||typeof parsed.reason!=="string"||parsed.reason.length>160) throw new Error("INVALID_AGENT_RESPONSE");
  if(parsed.action===null)return{action:"unclear",reason:parsed.reason||"No safe action is available."};
  const proposal=parsed.action;
  if(!proposal||typeof proposal!=="object"||Array.isArray(proposal)||Object.keys(proposal).some(k=>!new Set(["type","rid","value"]).has(k))) throw new Error("INVALID_AGENT_RESPONSE");
  if(!["click","fill","focus"].includes(proposal.type)||typeof proposal.rid!=="string"||!/^r\d{1,8}$/.test(proposal.rid)) throw new Error("INVALID_AGENT_RESPONSE");
  if(proposal.type==="fill"&&(typeof proposal.value!=="string"||proposal.value.length>500)) throw new Error("INVALID_AGENT_RESPONSE");
  if(proposal.type!=="fill"&&proposal.value!==undefined) throw new Error("INVALID_AGENT_RESPONSE");
  return{action:proposal.type,rid:proposal.rid,...(proposal.value!==undefined?{value:proposal.value}:{}),reason:parsed.reason};
}

function validateAgentProposal(text,snapshot,goal="") {
  let proposal;
  try{proposal=parseAgentResponse(text);}catch{return{action:"unclear",reason:"Invalid model proposal."};}
  if(proposal.action==="unclear")return proposal;
  const candidateIds=new Set(getAgentCandidates(goal,snapshot).map(element=>element.rid));
  const matches=(snapshot?.elements||[]).filter(element=>candidateIds.has(element.rid)&&element.rid===proposal.rid&&!element.disabled&&isCandidateType(element,proposal.action));
  if(matches.length!==1)return{action:"unclear",reason:"Model target is not a unique active candidate."};
  const label=String(matches[0].accessibleName||matches[0].label||"").trim();
  if(!label)return{action:"unclear",reason:"Model target has no accessible name."};
  return proposal;
}

function validateDisambiguation(proposal,snapshot,goal=""){
  if(proposal?.action!=="disambiguate"||!Array.isArray(proposal.candidates)||proposal.candidates.length<2||proposal.candidates.length>3)return{action:"unclear",reason:"Invalid candidate choice."};
  const eligible=new Map(getAgentCandidates(goal,snapshot).map(candidate=>[candidate.rid,candidate])),seen=new Set(),candidates=[];
  for(const candidate of proposal.candidates){
    if(!candidate||Object.keys(candidate).some(key=>!new Set(["rid","action","value","label"]).has(key))||!/^r\d{1,8}$/.test(candidate.rid||"")||seen.has(candidate.rid)||!["click","fill","focus"].includes(candidate.action))return{action:"unclear",reason:"Invalid candidate choice."};
    const element=(snapshot?.elements||[]).find(item=>item.rid===candidate.rid),expected=eligible.get(candidate.rid);
    if(!element||!expected||element.disabled||!isCandidateType(element,candidate.action)||typeof candidate.label!=="string"||!candidate.label.trim()||candidate.label!==String(element.accessibleName||element.label||element.text||element.placeholder||"control").slice(0,100))return{action:"unclear",reason:"Candidate is not an active grounded target."};
    if(candidate.action==="fill"&&(typeof candidate.value!=="string"||candidate.value.length>500))return{action:"unclear",reason:"Invalid fill candidate."};
    if(candidate.action!=="fill"&&candidate.value!==undefined)return{action:"unclear",reason:"Invalid candidate action."};
    seen.add(candidate.rid);candidates.push(candidate);
  }
  return{...proposal,candidates};
}

function proposalFromScores(goal,snapshot,scores,sequence={}){
  if(!Array.isArray(scores))return{action:"unclear",reason:"Invalid local ranking response."};
  const modality=inferModality(goal),eligible=getAgentCandidates(goal,snapshot),byRid=new Map(eligible.map(candidate=>[candidate.rid,candidate]));
  if(modality.action==="fill"&&modality.intent==="search"){
    const searchControls=(snapshot?.elements||[]).filter(element=>byRid.has(element.rid)&&!element.disabled&&!element.readOnly&&isCandidateType(element,"fill")&&(String(element.role||"").toLowerCase()==="searchbox"||(String(element.tag||"").toLowerCase()==="input"&&String(element.type||"").toLowerCase()==="search")));
    if(searchControls.length===1)return{action:"fill",rid:searchControls[0].rid,value:modality.value,reason:"Selected the unique visible search control"};
  }
  const rows=scores.filter(row=>byRid.has(row?.rid)&&Number.isFinite(row.score)).map(row=>({row,element:(snapshot.elements||[]).find(el=>el.rid===row.rid)})).filter(item=>item.element&&!item.element.disabled&&isCandidateType(item.element,modality.action)).map(item=>({...item,adjustedScore:item.row.score+milestoneBoost(goal,snapshot,item.element,sequence)})).sort((a,b)=>b.adjustedScore-a.adjustedScore);
  if(!rows.length||rows[0].adjustedScore<0.2)return{action:"unclear",reason:"No semantically relevant control was found."};
  const same=rows.filter(item=>String(item.element.accessibleName||item.element.label||"").toLocaleLowerCase()===String(rows[0].element.accessibleName||rows[0].element.label||"").toLocaleLowerCase());
  let selected=rows[0];
  const closeRows=rows.filter(item=>rows[0].adjustedScore-item.adjustedScore<0.05);
  if(closeRows.length>1){
    const lexicalScores=scoreDescriptors(redactText(String(goal||"").slice(0,1200)),closeRows.map(item=>byRid.get(item.row.rid).descriptor));
    const lexical=closeRows.map((item,index)=>({item,score:lexicalScores[index]})).sort((a,b)=>b.score-a.score);
    if(lexical[0].score-lexical[1].score>=0.06){selected=lexical[0].item;}
    else if(closeRows.every(item=>sameDestination(item.element,closeRows[0].element))){
      const sameTarget=closeRows.filter(item=>String(item.element.accessibleName||item.element.label||"").toLocaleLowerCase()===String(closeRows[0].element.accessibleName||closeRows[0].element.label||"").toLocaleLowerCase());
      if(sameTarget.length!==closeRows.length)return{action:"disambiguate",candidates:closeRows.slice(0,3).map(item=>candidateChoice(item.element,modality.action,modality.value)),reason:"Choose the control that best matches your goal."};
      selected=[...sameTarget].sort((a,b)=>Number(b.element.inMain)-Number(a.element.inMain)||(Number(b.element.position?.w)||0)*(Number(b.element.position?.h)||0)-(Number(a.element.position?.w)||0)*(Number(a.element.position?.h)||0))[0];
    }else return{action:"disambiguate",candidates:closeRows.slice(0,3).map(item=>candidateChoice(item.element,modality.action,modality.value)),reason:"Choose the control that best matches your goal."};
  }else if(same.length>1&&same.every(item=>sameDestination(item.element,same[0].element))){
    selected=[...same].sort((a,b)=>Number(b.element.inMain)-Number(a.element.inMain)||(Number(b.element.position?.w)||0)*(Number(b.element.position?.h)||0)-(Number(a.element.position?.w)||0)*(Number(a.element.position?.h)||0))[0];
  }
  return{action:modality.action,rid:selected.element.rid,...(modality.value!==undefined?{value:modality.value}:{}),reason:"Local semantic match"};
}
function sameDestination(a,b){return typeof a?.destination==="string"&&a.destination.length>0&&a.destination===b?.destination;}

export {SYSTEM_PROMPT,buildUserPrompt,parseAgentResponse,validateAgentProposal,validateDisambiguation,proposalFromScores,redactText,collectSensitiveTokens,deterministicPlan};
