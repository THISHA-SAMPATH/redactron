import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { createCapability, authorizeCapability, cancelCapability } from "../src/capabilityBroker.js";
import { appendReceipt, verifyLedger } from "../src/auditLedger.js";
import { readdir, access } from "node:fs/promises";
import { collectSensitiveTokens, decomposeGoal, getGuidePhase, deterministicPlan, validateDisambiguation } from "../src/agentLoop.js";
import { scoreDescriptors } from "../src/semanticFallback.js";
import { workerSource } from "./workerSource.js";
import { createGuidingSession, recordCompletedStep, wasStepCompleted } from "../src/guidingSession.js";

const root = new URL("../", import.meta.url);
const source = path => readFile(new URL(path, root), "utf8");

describe("Phase 4 governance boundary", () => {
  it("binds capabilities to origin, session, action, step limit, expiry and cancellation", () => {
    const capability = createCapability({sessionId:"s1",allowedOrigin:"https://example.test",maxSteps:10,now:100,ttlMs:50});
    expect(authorizeCapability(capability,{sessionId:"s1",origin:"https://evil.test",action:"click",now:101})).toBe(false);
    expect(authorizeCapability(capability,{sessionId:"s1",origin:"https://example.test",action:"delete",now:101})).toBe(false);
    expect(authorizeCapability(capability,{sessionId:"s1",origin:"https://example.test",action:"click",now:101})).toBe(true);
    expect(authorizeCapability(capability,{sessionId:"s1",origin:"https://example.test",action:"click",now:151})).toBe(false);
    cancelCapability(capability);
    expect(authorizeCapability(capability,{sessionId:"s1",origin:"https://example.test",action:"click",now:102})).toBe(false);
  });

  // Phase 5: replaces "hydrates redaction tokens only through the session vault". Page/goal token
  // hydration was removed from the content script; the vault holds only protected literals.
  it("vault cannot hydrate tokens at all, holds only bounded protected literals, and wipes on stop", async () => {
    const window={Redactron:{}};
    runInNewContext(await source("src/tokenVault.js"),{window,Map});
    const vault=window.Redactron.createTokenVault();
    expect(vault.hydrate).toBeUndefined();expect(vault.remember).toBeUndefined();expect(vault.replacePageValues).toBeUndefined();
    expect(vault.protectLiterals([{value:"person@example.test",type:"EMAIL"},{value:"x",type:"EMAIL"},{value:"good-value",type:"bad type"}])).toBe(1);
    expect(vault.protectLiterals(Array.from({length:40},(_,i)=>({value:`literal-${i}`,type:"SECRET"})))).toBe(19);
    expect(vault.size).toBe(20);
    vault.literals()[0].value="mutated";expect(vault.literals()[0].value).toBe("person@example.test"); // copies only
    vault.wipe();
    expect(vault.size).toBe(0);
  });

  // Phase 15: the planner is deterministic and local; these pin what it derives from a goal that holds PII.
  it("plans with goal placeholders only and supplies the placeholder mapping only to the session vault", () => {
    const goal="Fill Email with person@example.test";
    const plan=deterministicPlan(goal,{elements:[{rid:"r1",tag:"input",type:"text",role:"textbox",accessibleName:"Email",disabled:false,readOnly:false}]});
    expect(plan).toMatchObject({action:"fill",rid:"r1"});
    expect(JSON.stringify(plan)).not.toContain("person@example.test");
    expect(plan.value).toContain("[GOAL_EMAIL_1]");
    expect(collectSensitiveTokens(goal)).toEqual([{token:"[GOAL_EMAIL_1]",original:"person@example.test"}]);
  });

  it("finds the one relevant control among many unrelated ones without a site-specific shortlist",()=>{
    const elements=Array.from({length:80},(_,i)=>({rid:`r${i}`,tag:"button",role:"button",accessibleName:`Unrelated control ${i}`,label:`Unrelated control ${i}`,disabled:false}));
    elements.push({rid:"r80",tag:"button",role:"button",accessibleName:"Play",label:"Play",disabled:false,value:"private"});
    const plan=deterministicPlan("play the song for alice@example.test",{elements});
    expect(plan).toMatchObject({action:"click",rid:"r80"});
    expect(JSON.stringify(plan)).not.toMatch(/alice@example\.test|private/);
  });

  it("reports only entity counts and removes selected exposed local/session storage keys", async () => {
    const data=new Map([["account","person@example.test"],["safe","hello"]]);
    const store={get length(){return data.size;},key:i=>[...data.keys()][i]??null,getItem:key=>data.get(key)??null,removeItem:key=>data.delete(key)};
    const window={Redactron:{}};
    runInNewContext(await source("src/exposureScanner.js"),{window});
    const redactor=text=>({hits:text.includes("@")?[{type:"EMAIL"}]:[]});
    const findings=window.Redactron.findExposedStorage({localStorage:store},redactor);
    expect(findings).toEqual([{id:"localStorage:0",area:"localStorage",key:"account",entityCounts:{EMAIL:1}}]);
    expect(JSON.stringify(findings)).not.toContain("person@example.test");
    const selected=findings.map(({area,key})=>({area,key}));
    expect(window.Redactron.scrubExposedStorage({localStorage:store},selected)).toBe(1);
    expect(data.has("account")).toBe(false);
  });

  it("hash-chains privacy-safe receipts and detects mutation", async () => {
    const data={};const storage={get:async key=>({[key]:data[key]}),set:async value=>Object.assign(data,value)};
    await appendReceipt(storage,{timestamp:1,origin:"https://example.test",eventType:"scan",entityCounts:{EMAIL:2}});
    await appendReceipt(storage,{timestamp:2,origin:"https://example.test",eventType:"action",actionType:"click",entityCounts:{EMAIL:2}});
    expect(await verifyLedger(storage)).toEqual({valid:true,count:2});
    data.redactronAuditLedger[0].origin="https://tampered.test";
    expect(await verifyLedger(storage)).toEqual({valid:false,count:2});
    expect(JSON.stringify(data)).not.toContain("person@example.test");
  });

  // Phase 13 close-out: the optional MiniLM planner, its download path and its network guard were removed. The
  // boundary is now enforced by the browser: no host permissions at all and connect-src limited to the extension.
  it("has no model download or remote network path: CSP connect-src is 'self' and no code reaches a model host", async () => {
    const manifest=JSON.parse(await source("manifest.json"));
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.optional_host_permissions).toBeUndefined();
    expect(manifest.permissions).not.toContain("webRequest");
    const csp=manifest.content_security_policy.extension_pages;
    expect(csp).toMatch(/(^|;)\s*connect-src 'self';/);
    expect(csp).not.toMatch(/https?:/);
    const background=await workerSource();
    expect(background).not.toMatch(/\bfetch\s*\(/);
    const compact=text=>text.replace(/\s+/g,""); // the worker is formatted; the check is on the token sequence
    // Phase 17: one planner call, wrapped so the guide can plan again after looking further down the page.
    // Phase 18: the planner sees the current step's controls minus the ones this step already set aside.
    // Phase 21: the worker plans only through planStep (src/agentLoop.js), which calls only the deterministic ranker.
    expect(compact(background)).toContain("planStep(filterCompletedTargets(withoutExcluded(snapshot,forStep,stepPath),agentState.guidingSession.completedSteps,currentTab.url),");
    expect(compact(background).match(/planStep\(/g)).toHaveLength(1);
    expect(background).not.toMatch(/deterministicPlan\(/);
    expect(background).not.toMatch(/proposalFromScores|buildUserPrompt|requestLlm|LLM_HOST_JOB|LLM_RESULT|PREPARE_LOCAL_MODEL_DOWNLOAD|permissions\.(request|contains)/);
    expect(background).toContain("chrome.storage.session.set");
    expect(background).toContain("WAIT_FOR_SETTLE");
    expect(background).toContain("authorizeCapability");
    expect(background).toContain("END_SESSION");
    for (const removed of ["src/workers/llmWorker.js","src/localNetworkGuard.js","models/llm-manifest.json"]) await expect(access(new URL(removed,root)),removed).rejects.toThrow();
    const pkg=JSON.parse(await source("package.json"));
    expect(Object.keys({...pkg.dependencies,...pkg.devDependencies})).not.toContain("@huggingface/transformers");
    expect(JSON.stringify(pkg.scripts)).not.toMatch(/llmWorker|semantic|verify-model-inference/);
    const files=[];
    for (const dir of ["src","src/workers","popup-src","popup-src/components","popup-src/lib","sidepanel"]) for (const name of await readdir(new URL(dir+"/",root))) if (/\.(m?js|jsx|html)$/.test(name)) files.push(`${dir}/${name}`);
    expect(files.length).toBeGreaterThan(20);
    for (const file of files) expect(await source(file),file).not.toMatch(/huggingface|hf\.co|@huggingface\/transformers|MiniLM|llmWorker|LLM_HOST_JOB|semantic model/i);
  });

  it("keeps action confirmation consequence-aware and blocks stale action targets", async () => {
    const grounder=await source("src/actionGrounder.js");
    expect(grounder).toContain("execution_revalidation_unavailable");
    expect(grounder).toContain("consequence_changed");
    expect(grounder).toContain("cross_origin_blocked");
    expect(grounder).toContain("form_submission_blocked");
    expect(grounder).toContain("formMethod");
    expect(grounder).toContain("visibleConnected(node)");
    expect(grounder).not.toContain("fuzzyResolve");
  });

  it("resets popup guiding state on start errors; the popup has no candidate chooser (Phase 15)",async()=>{
    const app=await source("popup-src/App.jsx"),grounder=await source("src/actionGrounder.js");
    expect(app).toContain("createGuideStarter");expect(app).toContain('userMessage("START_FAILED")');expect(await source("src/userMessages.js")).toMatch(/START_FAILED: "The guide couldn't start\. " \+ NOTHING/);
    // Behaviour of the start sequence itself is covered in tests/sessionLifecycle.test.js.
    expect(app).not.toMatch(/AGENT_CANDIDATE_SELECTED|chooseCandidate/);   // the side panel is the only chooser
    expect(app).toContain('ask({ type: "STOP_AGENT" })');
    // Candidate choice moved out of the page: the grounder has no chooser; stale choices are rejected by the broker.
    expect(grounder).not.toContain("chooseCandidates");expect(grounder).not.toContain("selectCandidate");
    expect(await source("src/confirmationBroker.js")).toContain('"INVALID_CHOICE"');
  });

  it("persists guiding progress and prevents repeating the same control on the same route",()=>{
    const session=createGuidingSession({tabId:7,goal:"create a project"});
    expect(session).toMatchObject({active:true,stepNumber:1,completedSteps:[],maxSteps:12,status:"guiding"});
    const next=recordCompletedStep(session,"Projects","https://console.example.test/","r1");
    expect(next).toMatchObject({active:true,stepNumber:2,completedSteps:[{stepNumber:1,rid:"r1",label:"Projects",url:"https://console.example.test/",pathname:"/"}],status:"guiding"});
    expect(wasStepCompleted(next.completedSteps,"Projects","https://console.example.test/")).toBe(true);
    expect(wasStepCompleted(next.completedSteps,"Projects","https://console.example.test/projects")).toBe(false);
    // Phase 17: a terminal-labelled click no longer ends the guide by itself (it is often the button that opens the form);
    // it is terminal-pending and the next page decides (tests/guideSequence.test.js). The step limit and "play" still end it.
    expect(recordCompletedStep({...session,terminalIntent:"create"},"Launch instance","https://console.example.test/ec2","r2")).toMatchObject({active:true,status:"guiding",stepNumber:2,terminalPending:{pathname:"/ec2"}});
    expect(recordCompletedStep({...session,terminalIntent:"play"},"Play","https://music.example.test/","r3")).toMatchObject({active:false,status:"completed"});
    expect(recordCompletedStep({...session,stepNumber:12},"Next","https://console.example.test/","r4")).toMatchObject({active:false,status:"completed"});
  });

  it("decomposes goals and switches from topic discovery to terminal action phase",()=>{
    expect(decomposeGoal("how to create an ec2 instance")).toMatchObject({targetTopic:"ec2",terminalIntent:"create"});
    expect(decomposeGoal("how to view liked songs")).toMatchObject({targetTopic:"liked songs",terminalIntent:"open"});
    expect(decomposeGoal("generate new api keys")).toMatchObject({targetTopic:"api keys",terminalIntent:"create"});
    const goal="how to create an ec2 instance";
    expect(getGuidePhase(goal,{title:"Cloud Console",url:"https://console.example.test/",headings:[]},[])).toMatchObject({targetTopic:"ec2",terminalIntent:"create",phase:"discovery",planningGoal:"ec2"});
    expect(getGuidePhase(goal,{title:"Cloud Console",url:"https://console.example.test/ec2",headings:["EC2"]},[])).toMatchObject({phase:"action",planningGoal:"create ec2"});
    expect(decomposeGoal("play the song")).toMatchObject({targetTopic:"",terminalIntent:"play"});
  });

  it("uses a grounded visible search field as discovery fallback when no topic control matches",()=>{
    const snapshot={elements:[
      {rid:"r68",tag:"button",role:"button",accessibleName:"Billing",semanticDescriptor:"button: Billing",disabled:false},
      {rid:"r69",tag:"input",type:"text",role:"textbox",accessibleName:"Search resources",placeholder:"Search resources",semanticDescriptor:"textbox: Search resources",disabled:false,readOnly:false},
    ]};
    expect(deterministicPlan("ec2",snapshot,{phase:"discovery",targetTopic:"ec2",pathname:"/",completedSteps:[]})).toMatchObject({action:"fill",rid:"r69",value:"ec2"});
  });

  // Phase 15: among same-named controls the one in the open dialog wins; the one behind it is never chosen.
  it("prefers the same-named control inside the active modal layer over the one behind it",()=>{
    const behind={rid:"r65",tag:"button",role:"button",accessibleName:"Save changes",disabled:false,inMain:true,inActiveLayer:false};
    const dialog={rid:"r66",tag:"button",role:"button",accessibleName:"Save changes",disabled:false,inMain:false,inActiveLayer:true};
    expect(deterministicPlan("save changes",{elements:[behind,dialog]})).toMatchObject({action:"click",rid:"r66"});
    expect(deterministicPlan("save changes",{elements:[dialog,behind]})).toMatchObject({action:"click",rid:"r66"});
  });

  it("offers at most three grounded choices for a tie between different destinations, and rejects invented ones",()=>{
    const snapshot={elements:["1","2","3","4"].map(n=>({rid:`r6${n}`,tag:"button",role:"button",accessibleName:"Settings",disabled:false,destination:`https://a.test/${n}`}))};
    const proposal=deterministicPlan("open settings",snapshot);
    expect(proposal.action).toBe("disambiguate");
    expect(proposal.candidates.length).toBeGreaterThanOrEqual(2);expect(proposal.candidates.length).toBeLessThanOrEqual(3);
    expect(validateDisambiguation(proposal,snapshot).candidates.map(item=>item.rid)).toEqual(proposal.candidates.map(item=>item.rid));
    expect(validateDisambiguation({...proposal,candidates:[...proposal.candidates.slice(0,2),{rid:"r999",action:"click",label:"fake"}]},snapshot).action).toBe("unclear");
  });

  it("uses navigation on a console dashboard first and creation controls after entering the service",()=>{
    const goal="how to create an ec2 instance",home={url:"https://console.example.test/",title:"Console Home",elements:[
      {rid:"r71",tag:"a",role:"link",accessibleName:"EC2",semanticDescriptor:"link: EC2",disabled:false},
      {rid:"r72",tag:"button",role:"button",accessibleName:"Launch instance",semanticDescriptor:"button: Launch instance",disabled:false},
    ]};
    expect(deterministicPlan(goal,home,{completedSteps:[],pathname:"/"})).toMatchObject({action:"click",rid:"r71"});
    expect(deterministicPlan(goal,{...home,url:"https://console.example.test/ec2",title:"EC2"},{completedSteps:[{label:"EC2"}],pathname:"/ec2"})).toMatchObject({action:"click",rid:"r72"});
  });

  it("extracts an accessible React ARIA card label without relaxing visibility filtering", async () => {
    const attributes={role:"button","aria-label":"Liked Songs",tabindex:"0"};
    const node={tagName:"DIV",innerText:"",textContent:"",tabIndex:0,isContentEditable:false,disabled:false,type:"",parentElement:null,nodeType:1,isConnected:true,getAttribute:key=>attributes[key]??null,getBoundingClientRect:()=>({x:20,y:30,width:160,height:80,right:180,bottom:110,top:30,left:20})};
    const window={innerHeight:800,innerWidth:1200,Redactron:{},getComputedStyle:()=>({display:"block",visibility:"visible",opacity:"1"})};
    const document={querySelectorAll:selector=>selector==="*"?[node]:selector.includes("a[href]")?[node]:[],getElementById:()=>null};
    const context={window,document,location:{origin:"https://example.test",pathname:"/"},Map,Array,Number,Math,Date,URL};
    runInNewContext(await source("src/redaction.js"),context);runInNewContext(await source("src/pageStateExtractor.js"),context);
    const snapshot=await window.Redactron.extractSnapshot();
    expect(snapshot.snapshot.elements).toHaveLength(1);
    expect(snapshot.snapshot.elements[0].accessibleName).toBe("Liked Songs");
    expect(snapshot.snapshot.elements[0].semanticDescriptor).toBe("button: Liked Songs");
    expect(snapshot.snapshot.elements[0].rid).toBe("r0");
  });

  it("traverses open shadow roots and tags active modal controls",async()=>{
    const sourceText=await source("src/pageStateExtractor.js"),rect={x:20,y:30,width:120,height:40,right:140,bottom:70,top:30,left:20};
    const attrs=(values)=>key=>values[key]??null;
    const shadowRoot={host:null,getElementById:()=>null,querySelectorAll(selector){if(selector==="*")return[dialog,modalButton];if(selector.includes("[role='dialog']"))return[dialog];if(selector.includes("a[href]"))return[modalButton];return[];}};
    const host={tagName:"X-CONSOLE",nodeType:1,parentElement:null,shadowRoot,getAttribute:attrs({}),getBoundingClientRect:()=>rect};shadowRoot.host=host;
    const dialog={tagName:"DIV",nodeType:1,parentElement:null,getRootNode:()=>shadowRoot,getAttribute:attrs({role:"dialog","aria-modal":"true","aria-label":"EC2 setup"}),matches:selector=>selector.includes("[role='region']"),querySelectorAll:()=>[],getBoundingClientRect:()=>rect};
    const modalButton={tagName:"BUTTON",nodeType:1,parentElement:dialog,getRootNode:()=>shadowRoot,isConnected:true,tabIndex:0,disabled:false,type:"",isContentEditable:false,innerText:"Continue",textContent:"Continue",getAttribute:attrs({"aria-label":"Continue"}),getBoundingClientRect:()=>rect};
    const pageButton={tagName:"BUTTON",nodeType:1,parentElement:null,isConnected:true,tabIndex:0,disabled:false,type:"",isContentEditable:false,innerText:"Background link",textContent:"Background link",getAttribute:attrs({role:"button","aria-label":"Background link"}),getBoundingClientRect:()=>rect};
    const document={title:"Console",getElementById:()=>null,querySelectorAll(selector){if(selector==="*")return[host,pageButton];if(selector.includes("a[href]"))return[pageButton];return[];}};
    const window={innerHeight:800,innerWidth:1200,Redactron:{},getComputedStyle:()=>({display:"block",visibility:"visible",opacity:"1",zIndex:"10"})};
    const context={window,document,location:{origin:"https://console.example.test",pathname:"/"},Map,Array,Number,Math,Date,URL};runInNewContext(await source("src/redaction.js"),context);runInNewContext(sourceText,context);
    const elements=(await window.Redactron.extractSnapshot()).snapshot.elements;expect(elements.map(item=>item.accessibleName)).toEqual(["Background link","Continue"]);expect(elements[0].inActiveLayer).toBe(false);expect(elements[1].inActiveLayer).toBe(true);
  });

  it("proposes a strict rid-only deterministic click for an exact accessible-name token match", () => {
    const proposal=deterministicPlan("click Liked Songs",{elements:[{rid:"r7",tag:"div",role:"button",tabIndex:0,accessibleName:"Liked Songs",label:"Liked Songs",text:"",disabled:false}]});
    expect(proposal).toMatchObject({action:"click",rid:"r7"});
  });

  it("never targets a control that is not in the current snapshot, is disabled, or is a secret field",()=>{
    expect(deterministicPlan("click Play",{elements:[]}).action).toBe("unclear");
    expect(deterministicPlan("click Play",{elements:[{rid:"r1",tag:"button",role:"button",accessibleName:"Play",disabled:true}]}).action).toBe("unclear");
    expect(deterministicPlan("type hello in Password",{elements:[{rid:"r2",tag:"input",type:"password",role:"textbox",accessibleName:"Password",disabled:false,readOnly:false}]}).action).toBe("unclear");
    expect(deterministicPlan("click Play",{elements:[{rid:"__proto__",tag:"button",role:"button",accessibleName:"Play",disabled:false}]}).action).toBe("unclear");
  });
  it("fails closed when no target meets deterministic planner confidence", () => {
    const proposal=deterministicPlan("click payroll admin",{elements:[{rid:"r2",tag:"button",role:"button",accessibleName:"Play",label:"Play",text:"",disabled:false}]});
    expect(proposal.action).toBe("unclear");
  });

  it("turns a search goal into a fill proposal for an accessible search field", () => {
    const proposal=deterministicPlan("search ambient jazz",{elements:[{rid:"r3",tag:"input",type:"text",role:"searchbox",tabIndex:0,accessibleName:"What do you want to play?",label:"What do you want to play?",placeholder:"What do you want to play?",disabled:false}]});
    expect(proposal).toMatchObject({action:"fill",rid:"r3",value:"ambient jazz"});
  });

  it("uses one unambiguous Play control for playback goals and fails closed when duplicated",()=>{
    const unique=deterministicPlan("play the song",{elements:[{rid:"r12",tag:"button",role:"button",accessibleName:"Play",label:"Play",disabled:false}]});
    expect(unique).toMatchObject({action:"click",rid:"r12"});
    const duplicate=deterministicPlan("play",{elements:[{rid:"r12",tag:"button",role:"button",accessibleName:"Play",label:"Play",disabled:false},{rid:"r13",tag:"button",role:"button",accessibleName:"Play",label:"Play",disabled:false}]});
    expect(duplicate.action).toBe("disambiguate");
  });

  it("plans natural playback intents with the preferred primary transport RID",()=>{
    const snapshot={elements:[
      {rid:"r1",tag:"button",role:"button",accessibleName:"Play",label:"Play",destination:"https://spotify.test/player",disabled:false},
      {rid:"r2",tag:"button",role:"button",accessibleName:"Play",label:"Play",destination:"https://spotify.test/player",inMain:true,position:{w:48,h:48},disabled:false},
    ]};
    expect(deterministicPlan("play the song",snapshot)).toMatchObject({action:"click",rid:"r2"});
    expect(deterministicPlan("play",{elements:[{rid:"r4",tag:"button",role:"button",accessibleName:"Play this track",disabled:false}]})).toMatchObject({action:"click",rid:"r4"});
    expect(deterministicPlan("pause",{elements:[{rid:"r5",tag:"button",role:"button",accessibleName:"Pause",disabled:false}]})).toMatchObject({action:"click",rid:"r5"});
    expect(deterministicPlan("skip to next",{elements:[{rid:"r6",tag:"button",role:"button",accessibleName:"Next",disabled:false}]})).toMatchObject({action:"click",rid:"r6"});
    expect(deterministicPlan("previous",{elements:[{rid:"r7",tag:"button",role:"button",accessibleName:"Previous",disabled:false}]})).toMatchObject({action:"click",rid:"r7"});
  });

  it("matches natural-language navigation plurals and search/type/find inputs",()=>{
    const card={rid:"r8",tag:"div",role:"link",tabIndex:0,accessibleName:"Liked Songs",text:"",disabled:false};
    for(const goal of ["click liked song","open liked songs","go to liked song","select liked songs"]){expect(deterministicPlan(goal,{elements:[card]})).toMatchObject({action:"click",rid:"r8"});}
    const field={rid:"r9",tag:"input",type:"text",role:"searchbox",accessibleName:"Search",placeholder:"Search",disabled:false};
    for(const goal of ["search ambient jazz","type ambient jazz","enter ambient jazz","fill ambient jazz","write ambient jazz","input ambient jazz"]){expect(deterministicPlan(goal,{elements:[field]})).toMatchObject({action:"fill",rid:"r9",value:"ambient jazz"});}
  });

  it("normalizes conversational stop words and deterministically selects the primary duplicate target",()=>{
    const snapshot={elements:[
      {rid:"r20",tag:"a",role:"link",accessibleName:"Liked Songs",label:"Liked Songs",destination:"https://spotify.test/liked",disabled:false,position:{w:150,h:36}},
      {rid:"r21",tag:"a",role:"link",accessibleName:"Liked Songs",label:"Liked Songs",destination:"https://spotify.test/liked",disabled:false,inMain:true,position:{w:240,h:180}},
    ]};
    const proposal=deterministicPlan("click the liked songs playlist",snapshot);
    expect(proposal).toMatchObject({action:"click",rid:"r21"});
    expect(proposal.reason).toBe("Matched 'Liked Songs'");
    expect(deterministicPlan("click the missing playlist",snapshot).action).toBe("unclear");
    expect(deterministicPlan("play a song",{elements:[{rid:"r22",tag:"button",role:"button",accessibleName:"Play",disabled:false}]})).toMatchObject({action:"click",rid:"r22"});
  });

  it("strips exploratory question and action prefixes before matching Spotify targets",()=>{
    const snapshot={elements:[{rid:"r23",tag:"a",role:"link",accessibleName:"Liked Songs",label:"Liked Songs",disabled:false,position:{w:180,h:44}}]};
    for(const goal of ["how to view liked songs","where is liked songs","show me liked songs"]){
      expect(deterministicPlan(goal,snapshot)).toMatchObject({action:"click",rid:"r23"});
    }
  });

  it("extracts an opacity-zero stretched Spotify link using its visible parent label",async()=>{
    const rect={x:30,y:40,width:220,height:96,right:250,bottom:136,top:40,left:30};
    const parent={tagName:"DIV",nodeType:1,parentElement:null,innerText:"Liked Songs",textContent:"Liked Songs",getAttribute:key=>key==="aria-hidden"?null:null,getBoundingClientRect:()=>rect};
    const attrs={href:"/collection/tracks",tabindex:"0"};
    const link={tagName:"A",nodeType:1,parentElement:parent,innerText:"",textContent:"",tabIndex:0,isContentEditable:false,disabled:false,type:"",isConnected:true,hasAttribute:key=>key==="href",getAttribute:key=>attrs[key]??null,getBoundingClientRect:()=>rect};
    const window={innerHeight:800,innerWidth:1200,Redactron:{},getComputedStyle:node=>node===link?{display:"block",visibility:"visible",opacity:"0",position:"absolute"}:{display:"block",visibility:"visible",opacity:"1",position:"relative"}};
    const document={querySelectorAll:selector=>selector==="*"?[link]:selector.includes("a[href]")?[link]:[],getElementById:()=>null};
    const context={window,document,location:{origin:"https://open.spotify.com",pathname:"/"},Map,Array,Number,Math,Date,URL};runInNewContext(await source("src/redaction.js"),context);runInNewContext(await source("src/pageStateExtractor.js"),context);
    expect((await window.Redactron.extractSnapshot()).snapshot.elements[0].accessibleName).toBe("Liked Songs");
    parent.getAttribute=key=>key==="aria-hidden"?"true":null;
    expect((await window.Redactron.extractSnapshot()).snapshot.elements).toHaveLength(0);
  });

  it("generalizes built-in matching; the host and popup offer no model",async()=>{
    expect(deterministicPlan("open confidential billing panel",{elements:[{rid:"r10",tag:"button",role:"button",accessibleName:"Play",disabled:false}]}).action).toBe("unclear");
    const host=await source("src/nerHost.js"),background=await workerSource(),settings=await source("popup-src/components/SettingsPanel.jsx");
    expect(host).toContain('message.type !== "NER_HOST_JOB"');
    expect(host).not.toMatch(/llm|semantic\/|type: "module"/i);
    expect(settings).toContain("Built-in on-device planner (keyword and spelling matching). No model is downloaded or run.");
    expect(settings).not.toMatch(/Download optional|Hugging Face|llmReady/);
    expect(background.replace(/\s+/g,"")).toContain('sendResponse({planner:"built-in",audit})');
    expect(background).not.toMatch(/\bfetch\s*\(/);
    const scores=scoreDescriptors("open billing overview",["link: Billing Overview (in Admin)","button: Save"]);
    expect(scores[0]).toBeGreaterThan(scores[1]);
    expect(deterministicPlan("open repository settings",{elements:[{rid:"r40",tag:"a",role:"link",accessibleName:"Repository settings",semanticDescriptor:"link: Repository settings (in Project settings)",disabled:false}]})).toMatchObject({action:"click",rid:"r40"});
    expect(deterministicPlan("search quarterly report",{elements:[{rid:"r41",tag:"input",role:"searchbox",accessibleName:"Search records",semanticDescriptor:"searchbox: Search records",disabled:false}]})).toMatchObject({action:"fill",rid:"r41",value:"quarterly report"});
    expect(deterministicPlan("open settings",{elements:[{rid:"r42",tag:"button",role:"button",accessibleName:"Settings",disabled:false}]})).toMatchObject({action:"click",rid:"r42"});
    expect(background).not.toContain('if(action.action==="unclear")action=deterministicPlan');
  });
});

// Phase 15: the text after "type"/"fill" used to be typed whole, field name included.
describe("Phase 15: fill goals that name a field", () => {
  const fields=[{rid:"r0",tag:"input",type:"text",role:"textbox",accessibleName:"Email",label:"Email",disabled:false,readOnly:false},
    {rid:"r1",tag:"input",type:"text",role:"textbox",accessibleName:"Phone",label:"Phone",disabled:false,readOnly:false},
    {rid:"r2",tag:"input",type:"text",role:"textbox",accessibleName:"Note Anything else?",label:"Note Anything else?",placeholder:"Anything else?",disabled:false,readOnly:false}];
  it("types only the value into the named field", () => {
    expect(deterministicPlan("type demo.user@example.test into Note",{elements:fields})).toMatchObject({action:"fill",rid:"r2",value:"[GOAL_EMAIL_1]"});
    expect(deterministicPlan("fill Email with person@example.test",{elements:fields})).toMatchObject({action:"fill",rid:"r0",value:"[GOAL_EMAIL_1]"});
    expect(deterministicPlan("enter hello world in the phone field",{elements:fields})).toMatchObject({action:"fill",rid:"r1",value:"hello world"});
    expect(deterministicPlan("type meet me in Paris into the Note field",{elements:fields})).toMatchObject({rid:"r2",value:"meet me in Paris"});
  });
  it("keeps the whole value when the trailing phrase names no field on the page", () => {
    const plan=deterministicPlan("type meet me in Paris",{elements:fields});
    expect(plan.action).toBe("disambiguate");
    for(const candidate of plan.candidates)expect(candidate.value).toBe("meet me in Paris");
  });
  it("never targets a field the planner may not fill, even by name", () => {
    const withSecret=[...fields,{rid:"r3",tag:"input",type:"password",role:"textbox",accessibleName:"Password",disabled:false,readOnly:false},{rid:"r4",tag:"input",type:"text",role:"textbox",accessibleName:"Code",disabled:false,readOnly:true}];
    expect(deterministicPlan("type hunter2 into Password",{elements:withSecret}).rid).not.toBe("r3");
    expect(deterministicPlan("type 1234 into Code",{elements:withSecret}).rid).not.toBe("r4");
  });
});
