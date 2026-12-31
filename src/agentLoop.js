import { inferModality, scoreDescriptors, sharesWord } from "./semanticFallback.js";
import { conceptOverlap, fullMeaning, sameConcept } from "./semanticConcepts.js";
import { GET_VERB, VERB, asksAbout, intentOf, isOrdinal, leadingVerb } from "./goalParser.js";

import "./redaction.js";
import "./valueMatch.js";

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
// Phase 28 (step 3): value fingerprints (src/valueMatch.js). A key only for a guide whose goal names a matchable value.
const VALUE=RULES;
function newValueKey(tokens){
  if(!(tokens||[]).some(item=>VALUE.VALUE_MATCHABLE.has(/^\[GOAL_([A-Z][A-Z0-9_]*?)_\d+\]$/.exec(item?.token||"")?.[1])))return null;
  return [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map(b=>b.toString(16).padStart(2,"0")).join("");
}
function goalValueDigests(key,tokens){return key?VALUE.goalValueDigests(key,tokens):[];}
// The page's fingerprints leave the response here: what stays is, per control, which goal placeholder it shows.
function takeValueMatches(response,goalDigests){
  if(!response||typeof response!=="object")return response;
  const digests=response.valueDigests;delete response.valueDigests;
  if(!response.snapshot||typeof response.snapshot!=="object")return response;
  const {valueMatches:_ignored,valueChecked:_unchecked,...snapshot}=response.snapshot,checked=!!goalDigests?.length&&!!digests&&typeof digests==="object",matches=checked?VALUE.matchValueDigests(digests,goalDigests):{};
  // valueChecked: this snapshot's values were fingerprinted with the guide's key, so "no control matched" is known.
  response.snapshot={...snapshot,...(checked?{valueChecked:true}:{}),...(Object.keys(matches).length?{valueMatches:matches}:{})};
  return response;
}
function collectSensitiveTokens(value){return redactTextWithTokens(value).tokens;}

const GOAL_NOISE=new Set(["how","what","where","when","why","can","could","would","should","do","does","i","me","my","you","please","to","the","a","an","in","on","at","for","of","with","from","is","are","be","this","that","new","create","generate","add","build","launch","make","set","up","configure","open","view","show","find","locate","see","access","visit","navigate","go","click","select","tap","press","play","resume","edit","update","change","modify","delete","remove","fill","type","enter","write","input","search","instance","instances","item","items","resource","resources"]);
// Phase 26: the terminal intent is the clause's own verb, read by src/goalParser.js exactly as the task planner reads it
// (it used to be the first of five word lists to match anywhere, so "search for delete account" was a deletion and
// "upload my resume" a play request). The topic is read as before (a verb the noise list does not hold, such as
// "invite" or "compose", stays: it is what matches "Add people" or "Compose"), less any position ("the second draft").
const TERMINAL=Object.freeze({create:"create",start:"create",commit:"create",play:"play",edit:"edit",delete:"delete",fill:"fill"});
export function decomposeGoal(goal){
  const safe=redactText(String(goal||"")),text=safe.toLocaleLowerCase(),terminalIntent=TERMINAL[intentOf(safe)]||"open";
  const words=text.match(/[\p{L}\p{N}]+/gu)||[],topic=words.filter(word=>!GOAL_NOISE.has(word)&&!isOrdinal(word)&&!(terminalIntent==="play"&&["song","songs","track","tracks","music"].includes(word))).join(" ").slice(0,100).trim();
  return{targetTopic:redactText(topic||(terminalIntent==="play"?"":text)).slice(0,100),terminalIntent};
}
export function getGuidePhase(goal,snapshot,completedSteps=[]){
  const safeGoal=redactText(String(goal||"")),{targetTopic,terminalIntent}=decomposeGoal(safeGoal),topicTokens=targetTopic.toLocaleLowerCase().split(/\s+/).filter(Boolean),context=[snapshot?.title,snapshot?.url,...(snapshot?.headings||[]),...(snapshot?.elements||[]).filter(el=>el.inActiveLayer).map(el=>`${el.accessibleName||""} ${el.semanticDescriptor||""}`)].join(" ").toLocaleLowerCase();
  const pageMatches=topicTokens.length>0&&topicTokens.some(token=>context.includes(token));
  const progressMatches=(completedSteps||[]).some(step=>topicTokens.some(token=>String(step.label||"").toLocaleLowerCase().includes(token))||String(step.pathname||"").toLocaleLowerCase().includes(topicTokens[0]||"\u0000"));
  const phase=!targetTopic||pageMatches||progressMatches?"action":"discovery";
  // Phase 27: when the goal's own verb is already part of the topic ("unlock payee", "archive email"), no canonical
  // verb is added: "edit unlock payee" matched "Edit nickname" by the word Redactron added, not one the user wrote.
  const ownVerb=String(leadingVerb(safeGoal)?.word||"").toLocaleLowerCase(),verbInTopic=!!ownVerb&&!GOAL_NOISE.has(ownVerb)&&topicTokens.includes(ownVerb);
  // Phase 28 (held-out v6, live pages): nor is "open" added to a goal that did not say it. "sign in to my node account"
  // matched "OpenJS Foundation", and "post a new listing" "OpenStreetMap", by that added word.
  const planningGoal=terminalIntent==="fill"?safeGoal:phase==="discovery"||verbInTopic||terminalIntent==="open"&&ownVerb!=="open"?targetTopic:`${terminalIntent} ${targetTopic}`;
  return{targetTopic,terminalIntent,phase,planningGoal};
}

// Phase 17: an "open" goal is reached when every word of its topic is covered by where the user now is: the page
// title, headings and path, or the labels of the steps taken. One matching word used to be enough, so "open billing
// invoices" ended on the Billing page. Links and buttons on the page do not count: they are where the guide could go,
// not where it is. Goal placeholders are not words of the topic.
const TOPIC_WORD=/[\p{L}\p{N}]+/gu;
export function openGoalReached(goal,snapshot,completedSteps=[]){
  const {targetTopic,terminalIntent}=decomposeGoal(redactText(String(goal||"")));
  if(terminalIntent!=="open"||!targetTopic||GET_VERB.test(leadingVerb(String(goal||""))?.word||"")||asksAbout(goal,snapshot))return false;
  const tokens=[...new Set(targetTopic.replace(GOAL_TOKEN," ").toLocaleLowerCase().match(TOPIC_WORD)||[])];
  if(!tokens.length)return false;
  let path="";try{path=decodeURIComponent(new URL(snapshot?.url).pathname);}catch{}
  const words=new Set(`${snapshot?.title||""} ${(snapshot?.headings||[]).join(" ")} ${path} ${(completedSteps||[]).map(step=>step.label||"").join(" ")}`.toLocaleLowerCase().match(TOPIC_WORD)||[]);
  const covered=token=>words.has(token)||[...words].some(word=>token.length>=4&&word.length>=4&&(word.startsWith(token)||token.startsWith(word)));
  return tokens.every(covered);
}

function getAgentCandidates(goal,snapshot,action=inferModality(redactText(String(goal||""))).action){
  return(snapshot?.elements||[]).filter(el=>!el.disabled&&/^r\d{1,8}$/.test(el.rid||"")&&isCandidateType(el,action)).slice(0,250).map(el=>({rid:el.rid,role:String(el.role||"generic").slice(0,24),tag:String(el.tag||"").slice(0,16),descriptor:redactText(String(el.semanticDescriptor||`${el.role||el.tag||"control"}: ${el.accessibleName||el.label||el.text||el.placeholder||""}`).slice(0,500))}));
}

// Phase 19: the same meaning under different words ("create" and "Launch", "invitation" and "Add people") scores up
// to this much (src/semanticConcepts.js). A control keeps the higher of its word score and its meaning score, so a
// meaning match rescues a control whose words differ but never outranks one that names the goal.
const CONCEPT_WEIGHT=0.35;
// Phase 21: what a verb does. A control whose verb does something else than the goal's ("Remove member" for "add a
// team member", "Accept all cookies" for "close the cookie banner") is never a match, however many words it shares;
// one whose verb does the same thing gets a small lift (a tie-breaker, never more than a navigation lift) over a control that only shares the topic. "close" both
// removes and dismisses. Goals without such a verb ("open settings") are not affected.
const ACTION_CLASSES=Object.freeze({
  add:"add create new invite make generate build launch start join subscribe follow enable connect install upload register",
  remove:"remove delete erase destroy close cancel unsubscribe leave unfollow disable disconnect uninstall revoke deactivate terminate",
  dismiss:"close dismiss hide skip",
  consent:"accept agree allow consent",
  refuse:"reject decline deny refuse",
  // Phase 27 (held-out v5): state changes and their undoing are opposite verbs too. "Archive" for "unarchive this
  // conversation", "Mute" for "unmute", "Pin message" for "unpin", "Delete forever" for "restore the deleted file" and
  // "Mute group" for "join the group" were proposed because they share the noun; each is now a different verb.
  archive:"archive",
  restore:"restore recover undelete unarchive untrash",
  mute:"mute silence",
  unmute:"unmute",
  pin:"pin",
  unpin:"unpin",
  block:"block",
  unblock:"unblock",
  lock:"lock",
  unlock:"unlock",
  print:"print",
  export:"export download",
  import:"import upload",
  keep:"save bookmark favorite favourite",
  // Phase 28 (held-out v6): "Report repository" was proposed for "delete this repository". Only as the first word
  // (an imperative): "report" is also a common noun ("Quarterly report"), which must not change a verb's fit.
  report:"report flag"
});
const LEADING_ONLY=new Set(["report"]);
const CLASS_OF=new Map();for(const[name,words]of Object.entries(ACTION_CLASSES))for(const word of words.split(" "))CLASS_OF.set(word,[...(CLASS_OF.get(word)||[]),name]);
export function actionClasses(text){const found=new Set(),words=String(text||"").toLocaleLowerCase().match(/\p{L}+/gu)||[];words.forEach((word,at)=>{for(const name of CLASS_OF.get(word)||CLASS_OF.get(word.replace(/(?:s|es|ing|ed)$/u,""))||[])if(at===0||!LEADING_ONLY.has(name))found.add(name);});return found;}
// Phase 28 (held-out v6, live pages): the site's own name, from its address ("python" on docs.python.org, "kernel" and
// "org" on kernel.org), is on nearly every control of the site, so sharing it alone says nothing. "report a bug in
// python" proposed "Python developer's guide"; "log in to my Debian account" proposed "Why Debian".
const SECOND_LEVEL=new Set(["co","com","org","net","gov","ac","edu"]);
export function siteWords(url){let host;try{host=new URL(String(url||"")).hostname.toLocaleLowerCase();}catch{return new Set();}const labels=host.split(".").filter(Boolean);if(labels.length<2)return new Set();
  const tld=labels.at(-1),second=labels.length>=3&&tld.length===2&&SECOND_LEVEL.has(labels.at(-2)),own=labels.at(second?-3:-2);
  return new Set([...own.split("-"),tld,...(second?[labels.at(-2)]:[])].filter(w=>w.length>=3));}
// A goal word is the site's name when it is a label of the address or its start ("node" for nodejs.org; "newsletter" is
// not "news"), and it says nothing only when at least three controls carry it: "tickets" on tickets.test names one link,
// "My tickets", and is the topic there.
const SITE_SPREAD=3;
function isSiteWord(word,site){return site.has(word)||[...site].some(b=>word.length>=4&&b.startsWith(word));}
// The lift is skipped when the control's score already came from its meaning (the concept match counts the verb).
// Phase 27: "Save" is how a create, edit or delete step is committed, so for a goal that acts it is no opposite; for a
// goal that gets something ("print the recipe") it is a different verb.
function verbFit(goalClasses,name,meaningCounted=false,acting=false){if(!goalClasses.size)return 0;const own=actionClasses(name);if(!own.size)return 0;if(acting&&[...own].every(c=>c==="keep"))return 0;return[...own].some(c=>goalClasses.has(c))?(meaningCounted?0:0.05):-1;}
// Phase 21: among controls that tie, a different-named one whose place on the page ("in Repositories") shares the
// goal's words is the one meant. Same-named look-alikes are still the user's choice.
const placeWords=element=>new Set((placeOf(element).toLocaleLowerCase().match(/\p{L}{4,}/gu)||[]).map(w=>w.slice(0,5)));
const SEARCH_CONTROL=/\b(?:search|find)\b/i;
// Once the words are in the search field, only a control that plainly runs that search is next (not "Search history").
const SEARCH_RUN=/^\s*(?:(?:start|run|submit)\s+)?search(?:\s+(?:button|now|icon))?\s*$/i;
export function isSearchGoal(goal){return inferModality(redactText(String(goal||""))).intent==="search";}
// Phase 27: words that say nothing about what a control is ("the", "my"), left out when its own name is matched.
// Phase 27: a pointer-only control (src/pageStateExtractor.js) ranks below a real control that matches as well.
const POINTER_PENALTY=0.05;
const ACTING=new Set(["create","start","commit","edit","delete","play"]);
// Phase 28 (step 3): a control that shows the very value the goal names (matched by keyed fingerprint in the worker,
// snapshot.valueMatches: rid -> [{token,field}]) is the goal's record. Its own evidence, a lift, and the other
// records' controls (they show a different value of that type) are not proposed for it. The value names the record,
// not the action: a control of that record whose verb is the opposite one keeps verbFit's -1 ("Add note" for "delete").
// When the page was fingerprinted and nothing matched, a control showing another value of the goal's type is another
// record too, but only for types written one way (an email, an IBAN); a phone number has many forms (+44 / 0).
const VALUE_MATCH=0.5,PAGE_TOKEN=/\[(?!GOAL_)([A-Z][A-Z0-9_]*)_\d+\]/g,CANONICAL_VALUE=new Set(["EMAIL","IBAN","CREDIT_CARD","PAN","AADHAAR","SSN","UUID","IPV4","NUMERIC_ID"]);
// Phase 28 (step 4): being in the open menu or dialog is not evidence. A click target there gets the layer's lift only
// when its own name fits the goal (a word, a meaning or the goal's verb), or when it is the button that commits the
// dialog for a goal that acts: a commit word as the whole name, or "Save name" in a dialog named for the goal. Menu
// items and links never commit. A way out ("Cancel") is not a delete verb there: it fits only a goal that
// says it or that dismisses something ("close the popup").
const LAYER_LIFT=0.25,COMMIT_NAME=/^(?:continue|next|save|apply|confirm|ok|okay|done|submit|finish|proceed|yes|(?:save|apply) changes|save and continue)$/,COMMIT_START=/^(?:save|apply|submit|confirm) /,WAY_OUT=/^(?:cancel|close|dismiss|back|no|not now)$/;
// A dialog about another record than the goal's ("Remove Studio North?" for "remove Studio South"): its confirm button
// acts on the wrong one. Only a contradiction counts, never a dialog that says less or more than the goal ("Delete
// Apollo?" for "delete my project"): it shows another value of the type the goal names (matched by fingerprint), it
// names one row of the page and the goal another, or both name a path, or a number after the same word, and they differ.
const lowerWords=text=>String(text||"").toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
const PATH_NAME=/[\p{L}\p{N}_.-]+\/[\p{L}\p{N}_.-]*[\p{L}\p{N}]/gu;
function namedRows(text,rows){const words=new Set(lowerWords(text)),named=rows.filter(row=>row.every(w=>words.has(w)));return named.filter(row=>!named.some(other=>other.length>row.length&&row.every(w=>other.includes(w)))).map(row=>row.join(" "));}
function numbersAfter(text){const words=lowerWords(text),found=new Map();words.forEach((w,i)=>{const before=words[i-1];if(/^\d+$/.test(w)&&before&&!GOAL_NOISE.has(before))found.set(before,[...(found.get(before)||[]),w]);});return found;}
function dialogOfAnotherRecord(goalText,dialogName,rowNames,recordTypes,showsGoalValue){
  if(!showsGoalValue&&[...dialogName.matchAll(PAGE_TOKEN)].some(m=>recordTypes.has(m[1])))return true;
  const goal=goalText.replace(GOAL_TOKEN," "),dialog=dialogName.replace(PAGE_TOKEN," "),differ=(a,b)=>a.length>0&&b.length>0&&!a.some(x=>b.includes(x));
  const rows=[...new Set(rowNames.map(String))].filter(item=>item&&!item.match(PAGE_TOKEN)).map(lowerWords).filter(row=>row.length);
  if(differ(namedRows(goal,rows),namedRows(dialog,rows)))return true;
  if(differ(goal.toLocaleLowerCase().match(PATH_NAME)||[],dialog.toLocaleLowerCase().match(PATH_NAME)||[]))return true;
  const asked=numbersAfter(goal);return[...numbersAfter(dialog)].some(([word,numbers])=>differ(asked.get(word)||[],numbers));
}
const ASKS_ONLY=new Set("are sure is ok okay confirm confirmation please really want do continue proceed warning attention cannot can't can be undone undo action".split(" "));
const OWN_STOP=new Set("the and for this that these those with from into onto your you my our its their his her them all any".split(" "));
// Phase 28 (held-out v8): a dialog about something else that shares only its verb with the goal ("Ok" on "Delete file" for
// "delete my account"). What a text is about is its words less verbs, small words and words that only say how.
const VERB_WORD=new RegExp(`^(?:${VERB})$`,"i"),HOW_WORDS=new Set("now permanently forever anyway here later again yes not all everything selected danger zone settings".split(" "));
const aboutWords=text=>lowerWords(String(text||"").replace(GOAL_TOKEN," ").replace(PAGE_TOKEN," ")).filter(w=>w.length>=3&&!/^\d+$/.test(w)&&!OWN_STOP.has(w)&&!ASKS_ONLY.has(w)&&!GOAL_NOISE.has(w)&&!HOW_WORDS.has(w)&&!VERB_WORD.test(w)&&!CLASS_OF.has(w));
const aboutOther=(goalAbout,about)=>goalAbout.length>0&&about.length>0&&!sharesWord(goalAbout,about)&&!conceptOverlap(goalAbout.join(" "),about.join(" "));
// Consent dialogs rarely say "cookies" in their title.
const CONSENT_TOPIC=/^(?:cookies?|consent|tracking|privacy)$/;
// "Cancel plan" is not a way to "change my plan": a goal that changes something keeps it.
const CHANGES=/^(?:change|edit|update|modify|rename)$/i,ENDS=/^\s*(?:cancel|delete|remove|erase|destroy|terminate|deactivate|revoke|uninstall|unsubscribe|leave)\b/i;
function deterministicPlan(goal,snapshot,sequence={}) {
  const safeGoal=redactText(String(goal||"")),modality=sequence.searchAsClick?{action:"click",value:undefined}:inferModality(safeGoal),action=modality.action;
  const controls=(snapshot?.elements||[]).filter(el=>!el.disabled&&/^r\d{1,8}$/.test(el.rid||"")&&isCandidateType(el,action)&&(!sequence.searchAsClick||(sequence.searchTyped?SEARCH_RUN:SEARCH_CONTROL).test(String(el.accessibleName||el.label||""))));
  // Phase 26: "search flights to Oslo" on a page with no field to type in is a click on one of its Search controls
  // ("Search flights"), ranked like any click; only a control named for searching qualifies. With a search field it is
  // still typed there.
  if(action==="fill"&&modality.intent==="search"&&!controls.length)return deterministicPlan(goal,snapshot,{...sequence,searchAsClick:true});
  const candidates=getAgentCandidates(goal,{elements:controls},action);
  if(action==="fill"){const named=namedFillTarget(modality.value,controls);if(named)return named;}
  // 1.1.0: "type X into Y" or "fill Y with X" names its field. When no such field is here (another page, already
  // filled, set aside), nothing is typed: before, the whole phrase ("X into Y") was offered for another field.
  if(action==="fill"&&modality.intent!=="search"&&namesField(safeGoal,modality.value))return{action:"unclear",reason:"The field that the goal names is not on this page."};
  // Phase 15: a goal placeholder's type ("email") is useful signal for ranking; its index digit is not, and used to
  // match unrelated labels that contain the same number ("Unrelated control 1").
  const scoringGoal=safeGoal.replace(GOAL_TOKEN,token=>` ${token.slice(6,-1).replace(/_\d+$/,"").replace(/_/g," ").toLowerCase()} `);
  // Phase 26: a row or card the goal does not name ("Delete" in the "Trip plan" row for "delete the draft") does not
  // move a control's score; it used to, so the shorter row name won a choice that is the user's.
  const goalTermsForItems=scoringGoal.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
  const scoringDescriptors=candidates.map((c,index)=>{const item=String(controls[index].item||"").toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)||[];return item.length&&!sharesWord(goalTermsForItems,item)?c.descriptor.replace(/\s*\(item [^()]*\)/,""):c.descriptor;});
  const scores=scoreDescriptors(scoringGoal.slice(0,1200),scoringDescriptors);
  // Phase 24: a meaning match covers only part of a goal when another control names, word for word, a goal word it
  // lacks ("open sent mail": "Inbox" means mail, "Sent" names sent). Its meaning score is then scaled by how much of the
  // goal it covers, so the control that names the goal wins. Without such a rival nothing changes.
  const topicWords=[...new Set((scoringGoal.toLocaleLowerCase().match(/\p{L}{3,}/gu)||[]).filter(w=>!GOAL_NOISE.has(w)))];
  const ownWords=candidates.map(c=>String(c.descriptor).replace(/\s*\(in [^()]*\)$/,"").replace(/\s*\(item [^()]*\)$/,"").replace(/^[^:]*:\s*/,"").toLocaleLowerCase().match(/\p{L}+/gu)||[]);
  const conceptScores=candidates.map((c,index)=>{const raw=CONCEPT_WEIGHT*conceptOverlap(scoringGoal,c.descriptor);if(!raw||topicWords.length<2)return raw;
    const covered=topicWords.filter(w=>sharesWord([w],ownWords[index])||sameConcept(w,ownWords[index].join(" ")));
    const rival=topicWords.some(w=>!covered.includes(w)&&ownWords.some((words,other)=>other!==index&&sharesWord([w],words)));
    return rival?raw*covered.length/topicWords.length:raw;});
  const goalClasses=action==="click"?actionClasses(redactText(String(sequence.actionText||safeGoal))):new Set();
  // Phase 27 (held-out v5): for a goal that acts (a create, edit, delete or play step, or any goal verb the verb
  // classes know), a click target must match the goal by what it is itself: its own name, its row or card, the dialog
  // it is in, or where it leads (a word, a meaning or the goal's verb). Its place on the page only breaks ties.
  // "Report (in Profile)" was proposed for "unblock this account" and "Share (in Recipe)" for "print the recipe"
  // because the place alone matched. Going somewhere ("open repository settings": a repository link named for the
  // repository, in Repositories) still counts its place, and the open dialog's commit button needs no match (step 4).
  // "un" is set aside when words are compared, so a "Subscribed" toggle is the one for "unsubscribe"; an imperative
  // opposite ("Mute" for "unmute") is still a different verb class (verbFit).
  const acting=ACTING.has(String(sequence.terminalIntent||intentOf(safeGoal))),requireOwn=action==="click"&&(goalClasses.size>0||acting);
  const goalOwnTerms=(scoringGoal.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)||[]).filter(w=>!OWN_STOP.has(w)).flatMap(w=>/^un\p{L}{4}/u.test(w)?[w,w.slice(2)]:[w]);
  const nameOf=index=>normalizeName(controls[index].accessibleName||controls[index].label),layerTerms=requireOwn?goalOwnTerms:goalOwnTerms.filter(w=>!GOAL_NOISE.has(w));
  const dismissing=goalClasses.size===1&&goalClasses.has("dismiss"); // "close my account" is a remove goal too
  // A bare "Continue" says nothing of what it continues. It counts when the dialog names the goal's thing, names nothing
  // ("Are you sure?"), or followed the guide's last click on this same page; not in a "Back up your photos" that was simply there.
  const lastAction=(sequence.completedSteps||[]).at(-1),fitsGoal=step=>{const label=String(step.label||"");return sharesWord(goalOwnTerms,lowerWords(label))||conceptOverlap(scoringGoal,label)>0||[...actionClasses(label)].some(c=>goalClasses.has(c));};
  // Only a click made for the goal counts, or a "Continue" after one: any other click may have opened anything.
  const followsClick=!!lastAction&&lastAction.pathname===sequence.pathname&&(fitsGoal(lastAction)||COMMIT_NAME.test(normalizeName(lastAction.label))&&sequence.completedSteps.some(fitsGoal));
  const goalText=redactText(String(sequence.actionText||safeGoal)),goalAbout=aboutWords(goalText),changing=!goalClasses.size&&CHANGES.test(leadingVerb(goalText)?.word||"");
  // A button of an open dialog that the guide did not open, for a goal about another thing: the button or the dialog's
  // title names that other thing and does the goal's kind of act to it, or the button only consents, or only leaves.
  const otherDialog=index=>{const el=controls[index],name=String(el.accessibleName||el.label||"");if(!requireOwn||dismissing||followsClick||!el.inActiveLayer||!el.dialogName||String(el.role||el.tag||"").toLowerCase()!=="button"||valueHit(index))return false;
    const own=aboutWords(name),title=String(el.dialogName);if(!aboutOther(goalAbout,[...own,...aboutWords(title)]))return false;
    if(WAY_OUT.test(nameOf(index))||own.length)return true;
    const classes=[...actionClasses(name)];if(classes.length&&classes.every(c=>c==="consent"||c==="refuse"))return!goalAbout.some(w=>CONSENT_TOPIC.test(w));
    return[...actionClasses(title)].some(c=>goalClasses.has(c));};
  const ownDialog=el=>{const words=lowerWords(el.dialogName).filter(w=>!OWN_STOP.has(w)&&!ASKS_ONLY.has(w));return!words.length&&snapshot.modalOpen!==false||followsClick||sharesWord(goalOwnTerms,words)||conceptOverlap(scoringGoal,words.join(" "))>0;};
  const commitsLayer=index=>{const el=controls[index];if(!requireOwn||!el.inActiveLayer||String(el.role||el.tag||"").toLowerCase()!=="button"&&!(String(el.tag||"").toLowerCase()==="input"&&/^(?:button|submit)$/i.test(el.type||"")))return false;
    return COMMIT_NAME.test(nameOf(index))&&ownDialog(el)||COMMIT_START.test(nameOf(index))&&sharesWord(goalOwnTerms,normalizeName(el.dialogName).split(" "));};
  const layerFit=index=>{const name=nameOf(index);if(action!=="click"||valueHit(index)||commitsLayer(index))return true;if(WAY_OUT.test(name))return dismissing||goalOwnTerms.includes(name);
    return sharesWord(layerTerms,name.split(" "))||conceptOverlap(scoringGoal,name)>0||[...actionClasses(name)].some(c=>goalClasses.has(c));};
  const ownMatch=index=>{const el=controls[index];if(commitsLayer(index)||dismissing&&el.inActiveLayer&&WAY_OUT.test(nameOf(index)))return true;const words=[...(String(el.accessibleName||el.label||"").toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)||[]),...(String(el.item||"").toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)||[]),...(String(el.dialogName||"").toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)||[]),...(String(el.destination||"").toLocaleLowerCase().match(/\p{L}+/gu)||[])];
    return sharesWord(goalOwnTerms,words)||conceptOverlap(scoringGoal,words.join(" "))>0||[...actionClasses(el.accessibleName||el.label||"")].some(c=>goalClasses.has(c));};
  // Phase 27 (held-out v5): a control in a row or card the goal names is that row's control only if the row has every
  // word of the goal's topic (the list it is in counts: "Drafts" for "draft"). "Delete" in the "March invoice" row was
  // proposed for "delete the May invoice"; another row's control is never put up in place of the one asked for.
  const wrongRow=index=>{const item=String(controls[index].item||"").toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)||[];if(!item.length||!sharesWord(topicWords,item))return false;
    const own=[...item,...ownWords[index],...(placeOf(controls[index]).toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)||[])];return topicWords.some(w=>!sharesWord([w],own));};
  // Phase 28: a click target that shares only the site's own name with the goal is not one, while the goal names
  // something else that it does not match (its name, row or where it leads; the site's address is not counted).
  const address=action==="click"?siteWords(snapshot?.url):new Set(),nameWords=controls.map(el=>String(el.accessibleName||el.label||"").toLocaleLowerCase().match(/\p{L}+/gu)||[]);
  const goalValues=new Set([...(safeGoal.match(GOAL_TOKEN)||[]),...(String(sequence.actionText||"").match(GOAL_TOKEN)||[])]),valueMatches=snapshot?.valueMatches&&typeof snapshot.valueMatches==="object"?snapshot.valueMatches:{};
  const valueHit=index=>goalValues.size>0&&Array.isArray(valueMatches[controls[index].rid])&&valueMatches[controls[index].rid].some(m=>goalValues.has(m?.token));
  // Also when the goal's record is out of reach (its row is behind the dialog, or its button was used): the page shows the
  // value as the goal writes it, so another number in the dialog is another record.
  const anyValueHit=goalValues.size>0&&Object.values(valueMatches).some(list=>Array.isArray(list)&&list.some(m=>goalValues.has(m?.token))),valueTypes=new Set([...goalValues].map(token=>token.slice(6).replace(/_\d+\]$/,"")));
  const recordTypes=anyValueHit?valueTypes:snapshot?.valueChecked===true?new Set([...valueTypes].filter(type=>CANONICAL_VALUE.has(type))):new Set();
  const otherRecord=index=>{if(!recordTypes.size||valueHit(index))return false;const el=controls[index];return[...`${el.accessibleName||el.label||""} ${el.item||""}`.matchAll(PAGE_TOKEN)].some(m=>recordTypes.has(m[1]));};
  // Nothing in such a dialog is proposed, nor what it covers. A menu or a popover (the page says that no dialog blocks
  // it) covers nothing: only its own items are left out.
  const layer=action==="click"&&!dismissing?(snapshot?.elements||[]).filter(el=>el.inActiveLayer&&el.dialogName):[];
  const anotherRecord=layer.length>0&&dialogOfAnotherRecord(`${safeGoal} ${sequence.actionText||""}`,String(layer[0].dialogName),Array.isArray(snapshot.rowNames)?snapshot.rowNames:snapshot.elements.filter(el=>!el.inActiveLayer).map(el=>el.item||""),recordTypes,layer.some(el=>Array.isArray(valueMatches[el.rid])&&valueMatches[el.rid].some(m=>m?.field==="dialogName"&&goalValues.has(m.token))));
  if(anotherRecord&&snapshot.modalOpen!==false&&!layer.some(el=>/^(?:menuitem|option)/i.test(String(el.role||""))))return{action:"unclear",anotherRecord:true,reason:"The open dialog is about another item than the goal's."};
  const site=new Set([...address].filter(b=>nameWords.filter(words=>words.some(w=>w===b||w.length>=4&&b.startsWith(w))).length>=SITE_SPREAD)),otherTopic=topicWords.filter(w=>!isSiteWord(w,site)),goalNumbers=scoringGoal.match(/\d+/g)||[];
  const siteOnly=index=>{if(!site.size||!otherTopic.length||otherTopic.length===topicWords.length)return false;const el=controls[index];let path="";try{path=new URL(String(el.destination||"")).pathname;}catch{/* no destination */}
    const own=[...ownWords[index],...(String(el.item||"").toLocaleLowerCase().match(/\p{L}+/gu)||[]),...(path.toLocaleLowerCase().match(/\p{L}+/gu)||[])];
    const shared=topicWords.filter(w=>sharesWord([w],own));if(!shared.length||!shared.every(w=>isSiteWord(w,site)))return false;
    // The numbers the goal names are evidence too, all of them ("Python 3.12", not "Python 3.15").
    const numbers=String(el.accessibleName||el.label||"").match(/\d+/g)||[];if(goalNumbers.length&&goalNumbers.every(n=>numbers.includes(n)))return false;
    return conceptOverlap(otherTopic.join(" "),own.join(" "))===0;};
  const ranked=candidates.map((item,index)=>({item,element:controls[index],score:(requireOwn&&!ownMatch(index)&&!valueHit(index)||action==="click"&&(!valueHit(index)&&wrongRow(index)||siteOnly(index)||otherRecord(index)||otherDialog(index)||changing&&ENDS.test(String(controls[index].accessibleName||controls[index].label||""))||anotherRecord&&controls[index].inActiveLayer)?-1:0)+(valueHit(index)?VALUE_MATCH:0)+(base=>base+milestoneBoost(safeGoal,snapshot,controls[index],sequence,base))(action==="fill"?(String(controls[index].role||"").toLowerCase()==="searchbox"?1:0.5):Math.max(scores[index],conceptScores[index]))+verbFit(goalClasses,controls[index].accessibleName||controls[index].label||"",conceptScores[index]>0&&conceptScores[index]>=scores[index],acting)+(controls[index].inActiveLayer&&layerFit(index)?LAYER_LIFT:0)-(linksHere(controls[index],snapshot)?0.3:0)-(controls[index].pointer===true?POINTER_PENALTY:0),name:String(controls[index].accessibleName||controls[index].label||""),area:Math.max(0,Number(controls[index].position?.w)||0)*Math.max(0,Number(controls[index].position?.h)||0)})).sort((a,b)=>b.score-a.score);
  const threshold=action==="fill"?0.04:0.12;
  if(!ranked.length||ranked[0].score<threshold)return searchFirstFallback(safeGoal,snapshot,sequence)||{action:"unclear",reason:`No matching control (scanned ${controls.length} controls).`};
  // Phase 24: only same-named controls that scored about as well compete; a look-alike the ranking put far below (its
  // place does not fit the goal) is not chosen by layout. Before, the account "Settings" beat the repository's.
  const top=ranked[0],same=ranked.filter(row=>row.name.toLocaleLowerCase()===top.name.toLocaleLowerCase()&&top.score-row.score<0.025);
  const tied=ranked.filter(row=>row.score>=threshold&&top.score-row.score<0.025);
  if(tied.length>1&&new Set(tied.map(row=>row.name.toLocaleLowerCase())).size===tied.length){const goalWords=new Set((scoringGoal.toLocaleLowerCase().match(/\p{L}{4,}/gu)||[]).map(w=>w.slice(0,5)));const placed=tied.filter(row=>[...placeWords(row.element)].some(w=>goalWords.has(w)));if(placed.length===1){placed[0].score=top.score+0.03;ranked.sort((a,b)=>b.score-a.score);}}
  if(ranked[0]!==top)return deterministicPick(ranked,action,modality,snapshot);
  if(ranked[1]&&ranked[1].score>=threshold&&top.score-ranked[1].score<0.025&&!sameDestination(top.element,ranked[1].element))return{action:"disambiguate",score:Number(top.score.toFixed(4)),candidates:withPlaces(ranked.filter(row=>top.score-row.score<0.025).slice(0,3).map(row=>candidateChoice(row.element,action,modality.value)),snapshot),reason:"Choose the control that best matches your goal."};
  let winner=top;
  // Phase 15: among same-named controls, one in the active layer (an open dialog) wins first; a control behind the
  // dialog must never be preferred, because a scripted click reaches it even though the user cannot.
  if(same.length>1){winner=[...same].sort((a,b)=>Number(!!b.element.inActiveLayer)-Number(!!a.element.inActiveLayer)||Number(b.element.inMain)-Number(a.element.inMain)||b.area-a.area||a.element.rid.localeCompare(b.element.rid))[0];}
  return{action,score:Number(top.score.toFixed(4)),rid:winner.element.rid,...(modality.value!==undefined?{value:modality.value}:{}),targetName:redactText(String(winner.element.accessibleName||"")).slice(0,120),targetRole:String(winner.element.role||"").slice(0,40),reason:`Matched '${redactText(winner.name||"control").slice(0,80)}'`};
}
function deterministicPick(ranked,action,modality){const winner=ranked[0];return{action,score:Number(winner.score.toFixed(4)),rid:winner.element.rid,...(modality.value!==undefined?{value:modality.value}:{}),targetName:redactText(String(winner.element.accessibleName||"")).slice(0,120),targetRole:String(winner.element.role||"").slice(0,40),reason:`Matched '${redactText(winner.name||"control").slice(0,80)}' (its place on the page fits)`};}
// Phase 15: "type VALUE into NAME" / "fill NAME with VALUE". The text after the verb used to be typed whole (so the
// field's name ended up in the field). A field phrase is split off only when it names exactly one or more real
// fields on this page, so "type meet me in Paris" still types all of it. Same-named fields: the active layer
// (an open dialog) first, then main content. Returns null when no field is named.
function normalizeName(value){return String(value||"").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();}
function namesField(goal,value){return/\S\sinto\s+\S/i.test(String(value||""))||/^\s*(?:please\s+)?fill\b/i.test(goal)&&/\S\swith\s+\S/i.test(String(value||""));}
function namedFillTarget(value,controls){
  const text=String(value||"");if(!text)return null;
  const byName=new Map();for(const el of controls)for(const name of new Set([el.accessibleName,el.label,el.placeholder].map(normalizeName).filter(Boolean))){if(!byName.has(name))byName.set(name,[]);byName.get(name).push(el);}
  // Exact name first; else the phrase may be the start of a longer name ("Note" for "Note Anything else?", from a
  // label plus placeholder), on a word boundary.
  const field=phrase=>{const key=normalizeName(String(phrase).replace(/^(?:the|my)\s+/i,"").replace(/\s+(?:field|box|input)$/i,""));if(key.length<2)return null;
    if(byName.has(key))return byName.get(key);const els=[...new Set([...byName].filter(([name])=>name.startsWith(key+" ")).flatMap(([,list])=>list))];return els.length?els:null;};
  const choices=[];
  for(const match of text.matchAll(/\s(?:into|in|to)\s/gi)){const head=text.slice(0,match.index).trim(),tail=text.slice(match.index+match[0].length).trim(),els=head&&field(tail);if(els)choices.push({value:head,els});}
  const lead=/^(.+?)\s+with\s+(.+)$/i.exec(text);if(lead){const els=field(lead[1]);if(els&&lead[2].trim())choices.push({value:lead[2].trim(),els});}
  if(!choices.length)return null;
  const pick=choices.sort((a,b)=>b.value.length-a.value.length)[0],winner=[...pick.els].sort((a,b)=>Number(!!b.inActiveLayer)-Number(!!a.inActiveLayer)||Number(b.inMain)-Number(a.inMain)||String(a.rid).localeCompare(String(b.rid)))[0];
  return{action:"fill",rid:winner.rid,value:pick.value.slice(0,500),targetName:redactText(String(winner.accessibleName||"")).slice(0,120),targetRole:String(winner.role||"").slice(0,40),reason:`Matched field '${redactText(String(winner.accessibleName||winner.label||winner.placeholder||"field")).slice(0,80)}'`};
}
function isCandidateType(element,action){const tag=String(element.tag||"").toLowerCase(),type=String(element.type||"").toLowerCase(),role=String(element.role||"").toLowerCase();if(action==="fill")return((tag==="textarea"||tag==="input"&&!/^(password|hidden|button|submit|reset|checkbox|radio|file)$/.test(type))&&!element.disabled&&!element.readOnly)||element.contentEditable===true;if(action==="focus")return true;if((tag==="input"&&!/^(button|submit|reset|checkbox|radio|image)$/.test(type)||tag==="textarea"||element.contentEditable===true)&&!["button","link","menuitem","tab"].includes(role))return false;return["a","button","summary","select"].includes(tag)||["button","link","menuitem","tab"].includes(role)||Number(element.tabIndex)>=0||action==="click"&&element.pointer===true;}
// Phase 20: where a control is on the page ("Console header", "Instances"), from the extractor's descriptor, redacted.
function placeOf(element){const match=/\(in ([^()]*)\)$/.exec(String(element?.semanticDescriptor||""));return match?redactText(match[1]).slice(0,80):"";}
// Phase 25: a same-named choice is told apart by the row or card it belongs to first ("Delete" for "Quarterly report"),
// then by its place. Both come from the redacted snapshot; the side panel shows them as they are.
function choicePlace(element){const item=redactText(String(element?.item||"")).slice(0,80),place=placeOf(element);return(item?(place?`${item} · ${place}`:item):place).slice(0,120);}
// Two choices with the same name are told apart by where they are; a choice the user cannot tell apart is no choice.
function withPlaces(choices,snapshot){
  const counts=new Map();for(const c of choices)counts.set(c.label,(counts.get(c.label)||0)+1);
  return choices.map(c=>{if(counts.get(c.label)<2)return c;const place=choicePlace((snapshot?.elements||[]).find(item=>item.rid===c.rid));return place?{...c,place}:c;});
}
function candidateChoice(element,action,value){return{rid:element.rid,action,...(value!==undefined?{value}:{}),label:redactText(String(element.accessibleName||element.label||element.text||element.placeholder||"control")).slice(0,100),targetName:redactText(String(element.accessibleName||"")).slice(0,120),targetRole:String(element.role||"").slice(0,40)};}
// Phase 21: the lift for a first link on a dashboard goes only to a link that already fits the goal a little; it used
// to go to every link, so "add a team member" on a dashboard picked "Billing" (evaluation case p45).
function milestoneBoost(goal,snapshot,element,sequence,base=1){
  if(!/\b(create|set\s+up|configure|build|launch)\b/i.test(goal||""))return 0;
  const role=String(element.role||"").toLowerCase(),tag=String(element.tag||"").toLowerCase(),label=String(element.accessibleName||element.label||element.text||"");
  const path=String(sequence.pathname||snapshot?.url||"");
  const dashboard=/\/$|dashboard|console|home/i.test(path)||/dashboard|console|home/i.test(snapshot?.title||"");
  if(!(sequence.completedSteps||[]).length&&dashboard&&(role==="link"||tag==="a"))return base>=0.05?0.22:0;
  if((sequence.completedSteps||[]).length&&["button","menuitem"].includes(role)&&/\b(create|launch|submit|continue|next)\b/i.test(label))return 0.12;
  return 0;
}

function validateDisambiguation(proposal,snapshot,_goal=""){
  if(proposal?.action!=="disambiguate"||!Array.isArray(proposal.candidates)||proposal.candidates.length<2||proposal.candidates.length>3)return{action:"unclear",reason:"Invalid candidate choice."};
  const seen=new Set(),candidates=[];
  for(const candidate of proposal.candidates){
    if(!candidate||Object.keys(candidate).some(key=>!new Set(["rid","action","value","label","targetName","targetRole","place"]).has(key))||!/^r\d{1,8}$/.test(candidate.rid||"")||seen.has(candidate.rid)||!["click","fill","focus"].includes(candidate.action))return{action:"unclear",reason:"Invalid candidate choice."};
    const matches=(snapshot?.elements||[]).filter(item=>item.rid===candidate.rid),element=matches[0];
    if(matches.length!==1||!element||element.disabled||!isCandidateType(element,candidate.action)||typeof candidate.label!=="string"||!candidate.label.trim()||candidate.label!==String(element.accessibleName||element.label||element.text||element.placeholder||"control").slice(0,100)||candidate.targetName!==String(element.accessibleName||"").slice(0,120)||candidate.targetRole!==String(element.role||"").slice(0,40))return{action:"unclear",reason:"Candidate is not an active grounded target."};
    if(candidate.place!==undefined&&candidate.place!==choicePlace(element))return{action:"unclear",reason:"Candidate place does not match the page."};
    if(candidate.action==="fill"&&(typeof candidate.value!=="string"||candidate.value.length>500))return{action:"unclear",reason:"Invalid fill candidate."};
    if(candidate.action!=="fill"&&candidate.value!==undefined)return{action:"unclear",reason:"Invalid candidate action."};
    seen.add(candidate.rid);candidates.push(candidate);
  }
  return{...proposal,candidates};
}

// Phase 17: a link to the page that is already open (the site's "Downloads" tab while on /downloads/) changes nothing,
// so it is demoted, not removed: it may still be an in-page tab.
function linksHere(element,snapshot){return action_isLink(element)&&typeof element.destination==="string"&&!!element.destination&&element.destination===snapshot?.url;}
function action_isLink(element){return String(element.tag||"").toLowerCase()==="a"||String(element.role||"").toLowerCase()==="link";}
function sameDestination(a,b){return typeof a?.destination==="string"&&a.destination.length>0&&a.destination===b?.destination;}

function searchFirstFallback(goal,snapshot,sequence={}){
  // Phase 26: typing the topic into the site's search box finds pages and items; it never creates, changes or deletes
  // anything, so a create, edit or delete step does not fall back to it ("create a playlist" typed "playlist").
  // An optional "reach the area" step only navigates; it does not search either.
  if(sequence.phase!=="discovery"||sequence.optional||["create","edit","delete"].includes(sequence.terminalIntent))return null;const topic=redactText(String(sequence.targetTopic||goal||"").trim()).slice(0,100);if(!topic)return null;
  // Phase 28 (step 3): a step that names a value from the goal ("the email from [GOAL_EMAIL_1]") is told apart by that
  // value. A search without it cannot find the record, and its placeholder spelled as words ("email goal email 1") was
  // typed into the search box; the value itself is not typed unasked. No search fallback for such a step.
  if([goal,sequence.actionText,sequence.targetTopic].some(text=>(String(text||"").match(GOAL_TOKEN)||[]).length||/\bgoal(?:\s+[a-z]+)+\s+\d+\b/.test(String(text||""))))return null;
  const pathname=sequence.pathname||(()=>{try{return new URL(snapshot?.url||"").pathname;}catch{return"";}})();
  const fields=(snapshot?.elements||[]).filter(el=>/^r\d{1,8}$/.test(el.rid||"")&&!el.disabled&&!el.readOnly&&isCandidateType(el,"fill")&&(String(el.role||"").toLowerCase()==="searchbox"||(String(el.tag||"").toLowerCase()==="input"&&String(el.type||"").toLowerCase()==="search")||(String(el.tag||"").toLowerCase()==="input"&&/\b(search|find)\b/i.test(`${el.accessibleName||""} ${el.placeholder||""}`)))&&!alreadyCompleted(el,sequence.completedSteps,pathname));
  if(!fields.length)return null;const scores=scoreDescriptors(topic,fields.map(el=>String(el.semanticDescriptor||`${el.role||el.tag}: ${el.accessibleName||el.placeholder||""}`))),ranked=fields.map((element,index)=>({element,score:scores[index]})).sort((a,b)=>b.score-a.score);
  if(ranked.length>1&&ranked[0].score-ranked[1].score<0.04)return{action:"disambiguate",candidates:ranked.slice(0,3).map(row=>candidateChoice(row.element,"fill",topic)),reason:"Choose the search field to find this topic."};
  // Phase 17: score 0, so a guide first looks further down the page for a real match before typing into search.
  return{action:"fill",score:0,rid:ranked[0].element.rid,value:topic,targetName:redactText(String(ranked[0].element.accessibleName||"")).slice(0,120),targetRole:String(ranked[0].element.role||"").slice(0,40),reason:"Search the page for the requested topic"};
}
function alreadyCompleted(element,steps,pathname){const label=String(element.accessibleName||element.label||element.text||element.placeholder||"").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim().replace(/\s+/g," ");return(steps||[]).some(step=>step.pathname===pathname&&step.normalizedLabel===label);}

// Phase 15: the LLM-era prompt builder, response parser, model-proposal validator and score-to-proposal mapper were
// removed; nothing in the shipped extension called them. The deterministic planner is the only planner.
// Phase 17: below this score a match is weak; a guide looks further down the page before settling for it. Measured on
// live pages (python.org, docs.python.org, MDN, nodejs.org, Wikipedia, GitHub): correct picks scored 0.40 to 0.70, the
// wrong pick made while the real target was below the fold scored 0.30.
export const STRONG_MATCH=0.4;
// Phase 21: the one way a step is planned (the service worker and the evaluation suite both call this).
// Strong: a clear word match, or a click on a control that means all of what the step means.
export function isStrongFor(plan,objective){return planStrength(plan)>=STRONG_MATCH||(plan?.action==="click"&&fullMeaning(objective,plan.targetName));}
// While the page does not mention the step's topic ("discovery"), the planner looks for the topic alone; a control for
// the whole step already on the page ("Launch instance") is then tried too, and used only if it is strong itself.
// An optional "reach the area" step only navigates. The snapshot is already filtered by the caller.
// Phase 24: account topics live behind the site's settings or account area. While nothing on the page matches such a
// topic, a single link or button named for that area is the way there (a weak match, so a real match further down the
// page still wins). It used to be found by accident: "billing" and "Settings" share the letters "ing".
const ACCOUNT_TOPIC=/\b(?:billing|invoices?|payments?|subscriptions?|plans?|password|security|privacy|notifications?|profile|email address|two[- ]factor|2fa|api keys?|tokens?|sessions?|devices?|connected apps|integrations|appearance|theme|language|account)\b/i;
const HUB=/^(?:settings|account settings|account|my account|preferences)$/i;
function accountHub(snapshot,objective,sequence){
  if(sequence.phase!=="discovery"||!ACCOUNT_TOPIC.test(String(objective||"")))return null;
  const hubs=(snapshot?.elements||[]).filter(el=>!el.disabled&&/^r\d{1,8}$/.test(el.rid||"")&&["link","button","menuitem","tab"].includes(String(el.role||"").toLowerCase())&&HUB.test(String(el.accessibleName||"").trim())&&!linksHere(el,snapshot));
  if(hubs.length!==1)return null;const hub=hubs[0];
  return{action:"click",score:0.15,rid:hub.rid,targetName:redactText(String(hub.accessibleName||"")).slice(0,120),targetRole:String(hub.role||"").slice(0,40),reason:`Matched '${redactText(String(hub.accessibleName||"")).slice(0,80)}' (account topics are found there)`};
}
export function planStep(snapshot,{phase,objective="",optional=false,sequence={}}){
  sequence={...sequence,actionText:objective||phase.planningGoal,terminalIntent:phase.terminalIntent,optional:!!optional};
  const found=deterministicPlan(phase.planningGoal,snapshot,sequence);
  const first=planStrength(found)<0&&!found.anotherRecord?accountHub(snapshot,objective||phase.planningGoal,sequence)||found:found;
  if(phase.phase!=="discovery"||planStrength(first)>=STRONG_MATCH||!objective||optional)return first;
  const direct=deterministicPlan(objective,snapshot,sequence);
  return isStrongFor(direct,objective)?direct:first;
}
export function planStrength(action){return action?.action==="click"||action?.action==="fill"||action?.action==="focus"||action?.action==="disambiguate"?(Number.isFinite(action.score)?action.score:1):-1;}
export {hydrateGoalValue,goalLiteralsFor,validateDisambiguation,redactText,collectSensitiveTokens,deterministicPlan,newValueKey,goalValueDigests,takeValueMatches};
