import { inferModality, scoreDescriptors } from "./semanticFallback.js";
const SYSTEM_PROMPT = "Semantic ranking receives only redacted candidate descriptors and returns scores; actions remain capability-checked and user-confirmed.";

import "./redaction.js";

// Goal redaction uses the exact rule set from src/redaction.js (single source of
// truth). Goal placeholders are namespaced [GOAL_<TYPE>_<n>] so they never collide
// with page-value placeholders. Fail closed: an unverifiable result yields no tokens.
const RULES=(typeof window!=="undefined"?window:globalThis).Redactron;
if(typeof RULES?.redactText!=="function")throw new Error("REDACTION_RULES_UNAVAILABLE");
const ruleRedact=RULES.redactText;
function redactTextWithTokens(value,namespace="GOAL_") {
  if(typeof value!=="string")return{text:value,tokens:[]};
  const result=ruleRedact(value,{},[],{namespace,profile:"goal"});
  if(!result.verified||result.redacted==="[REDACTED_UNVERIFIED]")return{text:"[REDACTED_UNVERIFIED]",tokens:[]};
  return{text:result.redacted,tokens:result.hits.map(hit=>({token:hit.token,original:hit.original}))};
}
const GOAL_TOKEN=/\[GOAL_[A-Z][A-Z0-9_]*_\d+\]/g;
// Background-only: replaces goal placeholders with originals immediately before an
// approved fill is dispatched to the tab. Unknown placeholders are left untouched.
// Goal originals referenced by an approved fill value, with their detected type. Sent with that fill
// only, so the content script keeps them redacted in later page snapshots (page rules are stricter
// than goal rules, e.g. lower-case PAN). Never sent before approval.
function goalLiteralsFor(value,tokens=[]){
  if(typeof value!=="string")return [];
  const byToken=new Map((tokens||[]).filter(item=>typeof item?.token==="string"&&typeof item.original==="string").map(item=>[item.token,item.original]));
  const literals=[];for(const token of new Set(value.match(GOAL_TOKEN)||[])){const original=byToken.get(token);if(original)literals.push({value:original,type:token.slice(6).replace(/_\d+\]$/,"")});}
  return literals.slice(0,20);
}
function hydrateGoalValue(value,tokens=[]){
  if(typeof value!=="string")return value;
  const map=new Map((tokens||[]).filter(item=>typeof item?.token==="string"&&typeof item.original==="string").map(item=>[item.token,item.original]));
  return value.replace(GOAL_TOKEN,token=>map.get(token)??token);
}
function redactText(value){return redactTextWithTokens(value).text;}
function collectSensitiveTokens(value){return redactTextWithTokens(value).tokens;}

const GOAL_NOISE=new Set(["how","what","where","when","why","can","could","would","should","do","does","i","me","my","you","please","to","the","a","an","in","on","at","for","of","with","from","is","are","be","this","that","new","create","generate","add","build","launch","make","set","up","configure","open","view","show","find","locate","see","access","visit","navigate","go","click","select","tap","press","play","resume","edit","update","change","modify","delete","remove","fill","type","enter","write","input","search","instance","instances","item","items","resource","resources"]);
export function decomposeGoal(goal){
  const text=redactText(String(goal||"")).toLocaleLowerCase(),terminalIntent=/\b(create|generate|add|build|launch|make)\b/.test(text)?"create":/\b(play|resume)\b/.test(text)?"play":/\b(edit|update|change|modify)\b/.test(text)?"edit":/\b(delete|remove)\b/.test(text)?"delete":/\b(fill|type|enter|write|input|search)\b/.test(text)?"fill":"open";
  const words=text.match(/[\p{L}\p{N}]+/gu)||[],topic=words.filter(word=>!GOAL_NOISE.has(word)&&!(terminalIntent==="play"&&["song","songs","track","tracks","music"].includes(word))).join(" ").slice(0,100).trim();
  return{targetTopic:redactText(topic||(terminalIntent==="play"?"":text)).slice(0,100),terminalIntent};
}
export function getGuidePhase(goal,snapshot,completedSteps=[]){
  const safeGoal=redactText(String(goal||"")),{targetTopic,terminalIntent}=decomposeGoal(safeGoal),topicTokens=targetTopic.toLocaleLowerCase().split(/\s+/).filter(Boolean),context=[snapshot?.title,snapshot?.url,...(snapshot?.headings||[]),...(snapshot?.elements||[]).filter(el=>el.inActiveLayer).map(el=>`${el.accessibleName||""} ${el.semanticDescriptor||""}`)].join(" ").toLocaleLowerCase();
  const pageMatches=topicTokens.length>0&&topicTokens.some(token=>context.includes(token));
  const progressMatches=(completedSteps||[]).some(step=>topicTokens.some(token=>String(step.label||"").toLocaleLowerCase().includes(token))||String(step.pathname||"").toLocaleLowerCase().includes(topicTokens[0]||"\u0000"));
  const phase=!targetTopic||pageMatches||progressMatches?"action":"discovery";
  const planningGoal=terminalIntent==="fill"?safeGoal:phase==="discovery"?targetTopic:terminalIntent==="open"?`open ${targetTopic}`:`${terminalIntent} ${targetTopic}`;
  return{targetTopic,terminalIntent,phase,planningGoal};
}

function buildUserPrompt({goal,snapshot,history=[]}) {
  const safeGoal=redactText(String(goal||"").slice(0,120));
  const candidates=getAgentCandidates(safeGoal,snapshot).map(({rid,role,descriptor})=>({rid,role,descriptor}));
  return JSON.stringify({goal:safeGoal,candidates});
}
function getAgentCandidates(goal,snapshot){
  const action=inferModality(redactText(String(goal||""))).action;
  return(snapshot?.elements||[]).filter(el=>!el.disabled&&/^r\d{1,8}$/.test(el.rid||"")&&isCandidateType(el,action)).slice(0,250).map(el=>({rid:el.rid,role:String(el.role||"generic").slice(0,24),tag:String(el.tag||"").slice(0,16),descriptor:redactText(String(el.semanticDescriptor||`${el.role||el.tag||"control"}: ${el.accessibleName||el.label||el.text||el.placeholder||""}`).slice(0,500))}));
}

function deterministicPlan(goal,snapshot,sequence={}) {
  const safeGoal=redactText(String(goal||"")),modality=inferModality(safeGoal),action=modality.action;
  const controls=(snapshot?.elements||[]).filter(el=>!el.disabled&&/^r\d{1,8}$/.test(el.rid||"")&&isCandidateType(el,action));
  const candidates=getAgentCandidates(goal,{elements:controls});
  const scores=scoreDescriptors(safeGoal.slice(0,1200),candidates.map(item=>item.descriptor));
  const ranked=candidates.map((item,index)=>({item,element:controls[index],score:(action==="fill"?(String(controls[index].role||"").toLowerCase()==="searchbox"?1:0.5):scores[index])+milestoneBoost(safeGoal,snapshot,controls[index],sequence)+(controls[index].inActiveLayer?0.25:0),name:String(controls[index].accessibleName||controls[index].label||""),area:Math.max(0,Number(controls[index].position?.w)||0)*Math.max(0,Number(controls[index].position?.h)||0)})).sort((a,b)=>b.score-a.score);
  const threshold=action==="fill"?0.04:0.12;
  if(!ranked.length||ranked[0].score<threshold)return searchFirstFallback(safeGoal,snapshot,sequence)||{action:"unclear",reason:`No matching control (scanned ${controls.length} controls).`};
  const top=ranked[0],same=ranked.filter(row=>row.name.toLocaleLowerCase()===top.name.toLocaleLowerCase());
  if(ranked[1]&&ranked[1].score>=threshold&&top.score-ranked[1].score<0.025&&!sameDestination(top.element,ranked[1].element))return{action:"disambiguate",candidates:ranked.filter(row=>top.score-row.score<0.025).slice(0,3).map(row=>candidateChoice(row.element,action,modality.value)),reason:"Choose the control that best matches your goal."};
  let winner=top;
  if(same.length>1){winner=[...same].sort((a,b)=>Number(b.element.inMain)-Number(a.element.inMain)||b.area-a.area||a.element.rid.localeCompare(b.element.rid))[0];}
  return{action,rid:winner.element.rid,...(modality.value!==undefined?{value:modality.value}:{}),targetName:redactText(String(winner.element.accessibleName||"")).slice(0,120),targetRole:String(winner.element.role||"").slice(0,40),reason:`Matched '${redactText(winner.name||"control").slice(0,80)}'`};
}
function isCandidateType(element,action){const tag=String(element.tag||"").toLowerCase(),type=String(element.type||"").toLowerCase(),role=String(element.role||"").toLowerCase();if(action==="fill")return((tag==="textarea"||tag==="input"&&!/^(password|hidden|button|submit|reset|checkbox|radio|file)$/.test(type))&&!element.disabled&&!element.readOnly)||element.contentEditable===true;if(action==="focus")return true;if((tag==="input"&&!/^(button|submit|reset|checkbox|radio|image)$/.test(type)||tag==="textarea"||element.contentEditable===true)&&!["button","link","menuitem","tab"].includes(role))return false;return["a","button","summary","select"].includes(tag)||["button","link","menuitem","tab"].includes(role)||Number(element.tabIndex)>=0;}
function candidateChoice(element,action,value){return{rid:element.rid,action,...(value!==undefined?{value}:{}),label:redactText(String(element.accessibleName||element.label||element.text||element.placeholder||"control")).slice(0,100),targetName:redactText(String(element.accessibleName||"")).slice(0,120),targetRole:String(element.role||"").slice(0,40)};}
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
  const seen=new Set(),candidates=[];
  for(const candidate of proposal.candidates){
    if(!candidate||Object.keys(candidate).some(key=>!new Set(["rid","action","value","label","targetName","targetRole"]).has(key))||!/^r\d{1,8}$/.test(candidate.rid||"")||seen.has(candidate.rid)||!["click","fill","focus"].includes(candidate.action))return{action:"unclear",reason:"Invalid candidate choice."};
    const matches=(snapshot?.elements||[]).filter(item=>item.rid===candidate.rid),element=matches[0];
    if(matches.length!==1||!element||element.disabled||!isCandidateType(element,candidate.action)||typeof candidate.label!=="string"||!candidate.label.trim()||candidate.label!==String(element.accessibleName||element.label||element.text||element.placeholder||"control").slice(0,100)||candidate.targetName!==String(element.accessibleName||"").slice(0,120)||candidate.targetRole!==String(element.role||"").slice(0,40))return{action:"unclear",reason:"Candidate is not an active grounded target."};
    if(candidate.action==="fill"&&(typeof candidate.value!=="string"||candidate.value.length>500))return{action:"unclear",reason:"Invalid fill candidate."};
    if(candidate.action!=="fill"&&candidate.value!==undefined)return{action:"unclear",reason:"Invalid candidate action."};
    seen.add(candidate.rid);candidates.push(candidate);
  }
  return{...proposal,candidates};
}

function proposalFromScores(goal,snapshot,scores,sequence={}){
  if(!Array.isArray(scores))return{action:"unclear",reason:"Invalid local ranking response."};
  const safeGoal=redactText(String(goal||"")),modality=inferModality(safeGoal),eligible=getAgentCandidates(safeGoal,snapshot),byRid=new Map(eligible.map(candidate=>[candidate.rid,candidate]));
  if(modality.action==="fill"&&modality.intent==="search"){
    const searchControls=(snapshot?.elements||[]).filter(element=>byRid.has(element.rid)&&!element.disabled&&!element.readOnly&&isCandidateType(element,"fill")&&(String(element.role||"").toLowerCase()==="searchbox"||(String(element.tag||"").toLowerCase()==="input"&&String(element.type||"").toLowerCase()==="search")));
    if(searchControls.length===1)return{action:"fill",rid:searchControls[0].rid,value:modality.value,targetName:redactText(String(searchControls[0].accessibleName||"")).slice(0,120),targetRole:String(searchControls[0].role||"").slice(0,40),reason:"Selected the unique visible search control"};
  }
  const rows=scores.filter(row=>byRid.has(row?.rid)&&Number.isFinite(row.score)).map(row=>({row,element:(snapshot.elements||[]).find(el=>el.rid===row.rid)})).filter(item=>item.element&&!item.element.disabled&&isCandidateType(item.element,modality.action)).map(item=>({...item,adjustedScore:item.row.score+milestoneBoost(safeGoal,snapshot,item.element,sequence)+(item.element.inActiveLayer?0.25:0)})).sort((a,b)=>b.adjustedScore-a.adjustedScore);
  if(!rows.length||rows[0].adjustedScore<0.2)return searchFirstFallback(goal,snapshot,sequence)||{action:"unclear",reason:"No semantically relevant control was found."};
  const same=rows.filter(item=>String(item.element.accessibleName||item.element.label||"").toLocaleLowerCase()===String(rows[0].element.accessibleName||rows[0].element.label||"").toLocaleLowerCase());
  let selected=rows[0];
  const closeRows=rows.filter(item=>rows[0].adjustedScore-item.adjustedScore<0.05);
  if(closeRows.length>1){
    if(closeRows.every(item=>sameDestination(item.element,closeRows[0].element))){
      const sameTarget=closeRows.filter(item=>String(item.element.accessibleName||item.element.label||"").toLocaleLowerCase()===String(closeRows[0].element.accessibleName||closeRows[0].element.label||"").toLocaleLowerCase());
      if(sameTarget.length!==closeRows.length)return{action:"disambiguate",candidates:closeRows.slice(0,3).map(item=>candidateChoice(item.element,modality.action,modality.value)),reason:"Choose the control that best matches your goal."};
      selected=[...sameTarget].sort((a,b)=>Number(b.element.inMain)-Number(a.element.inMain)||(Number(b.element.position?.w)||0)*(Number(b.element.position?.h)||0)-(Number(a.element.position?.w)||0)*(Number(a.element.position?.h)||0))[0];
    }else return{action:"disambiguate",candidates:closeRows.slice(0,3).map(item=>candidateChoice(item.element,modality.action,modality.value)),reason:"Choose the control that best matches your goal."};
  }else if(same.length>1&&same.every(item=>sameDestination(item.element,same[0].element))){
    selected=[...same].sort((a,b)=>Number(b.element.inMain)-Number(a.element.inMain)||(Number(b.element.position?.w)||0)*(Number(b.element.position?.h)||0)-(Number(a.element.position?.w)||0)*(Number(a.element.position?.h)||0))[0];
  }
  return{action:modality.action,rid:selected.element.rid,...(modality.value!==undefined?{value:modality.value}:{}),targetName:redactText(String(selected.element.accessibleName||"")).slice(0,120),targetRole:String(selected.element.role||"").slice(0,40),reason:"Local semantic match"};
}
function sameDestination(a,b){return typeof a?.destination==="string"&&a.destination.length>0&&a.destination===b?.destination;}

function searchFirstFallback(goal,snapshot,sequence={}){
  if(sequence.phase!=="discovery")return null;const topic=redactText(String(sequence.targetTopic||goal||"").trim()).slice(0,100);if(!topic)return null;
  const pathname=sequence.pathname||(()=>{try{return new URL(snapshot?.url||"").pathname;}catch{return"";}})();
  const fields=(snapshot?.elements||[]).filter(el=>/^r\d{1,8}$/.test(el.rid||"")&&!el.disabled&&!el.readOnly&&isCandidateType(el,"fill")&&(String(el.role||"").toLowerCase()==="searchbox"||(String(el.tag||"").toLowerCase()==="input"&&String(el.type||"").toLowerCase()==="search")||(String(el.tag||"").toLowerCase()==="input"&&/\b(search|find)\b/i.test(`${el.accessibleName||""} ${el.placeholder||""}`)))&&!alreadyCompleted(el,sequence.completedSteps,pathname));
  if(!fields.length)return null;const scores=scoreDescriptors(topic,fields.map(el=>String(el.semanticDescriptor||`${el.role||el.tag}: ${el.accessibleName||el.placeholder||""}`))),ranked=fields.map((element,index)=>({element,score:scores[index]})).sort((a,b)=>b.score-a.score);
  if(ranked.length>1&&ranked[0].score-ranked[1].score<0.04)return{action:"disambiguate",candidates:ranked.slice(0,3).map(row=>candidateChoice(row.element,"fill",topic)),reason:"Choose the search field to find this topic."};
  return{action:"fill",rid:ranked[0].element.rid,value:topic,targetName:redactText(String(ranked[0].element.accessibleName||"")).slice(0,120),targetRole:String(ranked[0].element.role||"").slice(0,40),reason:"Search the page for the requested topic"};
}
function alreadyCompleted(element,steps,pathname){const label=String(element.accessibleName||element.label||element.text||element.placeholder||"").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim().replace(/\s+/g," ");return(steps||[]).some(step=>step.pathname===pathname&&step.normalizedLabel===label);}

export {SYSTEM_PROMPT,hydrateGoalValue,goalLiteralsFor,buildUserPrompt,parseAgentResponse,validateAgentProposal,validateDisambiguation,proposalFromScores,redactText,collectSensitiveTokens,deterministicPlan};
