import { describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { createCapability, authorizeCapability, cancelCapability } from "../src/capabilityBroker.js";
import { appendReceipt, verifyLedger } from "../src/auditLedger.js";
import { createLocalOnlyFetch, createAllowlistedArtifactFetch, installLocalXhrGuard, blockNetworkChannels } from "../src/localNetworkGuard.js";
import { buildUserPrompt, collectSensitiveTokens, decomposeGoal, getGuidePhase, deterministicPlan, parseAgentResponse, validateAgentProposal, validateDisambiguation, proposalFromScores } from "../src/agentLoop.js";
import { scoreDescriptors } from "../src/semanticFallback.js";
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

  it("redacts goal PII in the model payload and supplies its placeholder mapping only to the session vault", () => {
    const goal="Fill email with person@example.test";
    const payload=buildUserPrompt({goal,snapshot:{elements:[]}});
    const tokens=collectSensitiveTokens(goal);
    expect(payload).not.toContain("person@example.test");
    expect(payload).toContain("[GOAL_EMAIL_1]");
    expect(tokens).toEqual([{token:"[GOAL_EMAIL_1]",original:"person@example.test"}]);
  });

  it("sends only a redacted goal and compact rid/role/name candidates",()=>{
    const payload=JSON.parse(buildUserPrompt({goal:"play the song for alice@example.test",snapshot:{elements:[{rid:"r1",role:"button",tag:"button",accessibleName:"Play",label:"Play",disabled:false,value:"private"}]}}));
    expect(payload.goal).toContain("[GOAL_EMAIL_1]");
    expect(payload.candidates).toEqual([{rid:"r1",role:"button",descriptor:"button: Play"}]);
    expect(JSON.stringify(payload)).not.toContain("alice@example.test");
    expect(JSON.stringify(payload)).not.toContain("private");
  });

  it("sends bounded semantic descriptors without a site-specific shortlist",()=>{
    const elements=Array.from({length:80},(_,i)=>({rid:`r${i}`,tag:"button",role:"button",accessibleName:`Unrelated control ${i}`,label:`Unrelated control ${i}`,disabled:false}));
    elements.push({rid:"r80",tag:"button",role:"button",accessibleName:"Play",label:"Play",disabled:false});
    elements.push({rid:"r81",tag:"input",role:"searchbox",accessibleName:"Search",label:"Search",disabled:false});
    const payload=JSON.parse(buildUserPrompt({goal:"play the song",snapshot:{elements}}));
    expect(payload.candidates).toHaveLength(81);
    expect(payload.candidates.find(candidate=>candidate.rid==="r80")).toMatchObject({rid:"r80",role:"button",descriptor:"button: Play"});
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

  it("keeps local inference egress constrained and uses only a non-mutating local fallback", async () => {
    const worker=await source("src/workers/llmWorker.js");
    expect(worker).toContain("createLocalOnlyFetch");
    expect(await source("src/localNetworkGuard.js")).toContain("url.origin !== allowedOrigin");
    expect(worker).toContain("LOCAL_SEMANTIC_MODEL_ERROR");
    expect(worker).toContain('type==="DOWNLOAD"');
    expect(worker).toContain("createModelDownloadFetch");
    expect(await source("models/llm-manifest.json")).toContain('"requiresUserDownload": true');
    const background=await source("src/background.js");
    expect(background).not.toMatch(/\bfetch\s*\(/);
    expect(background).toContain("deterministicPlan(phase.planningGoal,planningSnapshot,{...sequenceContext,targetTopic:agentState.guidingSession.targetTopic})");
    expect(background).toContain("proposalFromScores(phase.planningGoal,planningSnapshot,result.scores,{...sequenceContext,targetTopic:agentState.guidingSession.targetTopic})");
    expect(background).toContain("chrome.storage.session.set");
    expect(background).toContain("WAIT_FOR_SETTLE");
    expect(background).toContain('if(local.ready)');
    expect(worker).toContain('device:"wasm"');
    expect(worker).toContain('type==="RANK_CANDIDATES"');
    expect(worker).not.toContain("navigator.gpu");
    expect(worker).toContain("MODEL_INTEGRITY_FAILED");
    expect(worker).toContain("env.allowRemoteModels=false");
    expect(background).toContain("authorizeCapability");
    expect(background).toContain("END_SESSION");
    const network=vi.fn(async()=>({ok:true}));
    const localFetch=createLocalOnlyFetch(network,"https://extension.test");
    await expect(localFetch("https://example.com/model.bin")).rejects.toThrow("NETWORK_BLOCKED");
    await expect(localFetch("models/weights.bin")).resolves.toEqual({ok:true});
    expect(network).toHaveBeenCalledTimes(1);
    const artifactFetch=createAllowlistedArtifactFetch(network,[{origin:"https://huggingface.co",pathPrefix:"/mlc-ai/model/resolve/abc/"},{origin:"https://cdn-lfs.huggingface.co",pathPrefix:"/"},{hostnameSuffix:"hf.co"},{origin:"https://raw.githubusercontent.com",pathPrefix:"/mlc-ai/binary-mlc-llm-libs/"}]);
    await artifactFetch("https://huggingface.co/mlc-ai/model/resolve/abc/tokenizer.json");
    await artifactFetch("https://cdn-lfs.huggingface.co/repository-shard/weights.bin");
    await artifactFetch("https://cas-bridge.xethub.hf.co/repository-shard/weights.bin");
    await artifactFetch("https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/v0_2_87/model.wasm");
    await expect(artifactFetch("https://huggingface.co/other/model/file.bin")).rejects.toThrow("BLOCKED_DOWNLOAD_URL: huggingface.co");
    await expect(artifactFetch("https://example.com/mlc-ai/model/resolve/abc/weights.bin")).rejects.toThrow("BLOCKED_DOWNLOAD_URL: example.com");
    expect(network).toHaveBeenCalledTimes(5);
    const manifest=JSON.parse(await source("manifest.json"));
    expect(manifest.optional_host_permissions).toContain("https://*.hf.co/*");
    expect(manifest.optional_host_permissions).not.toContain("https://raw.githubusercontent.com/*");
    expect(worker).toContain("INDEXEDDB_QUOTA_EXCEEDED");
    expect(worker).not.toContain("WEBLLM_INIT_ERROR");
    expect(background).toContain("HOST_PERMISSION_DENIED");
    class MockXhr { open(method,url){this.url=url;} }
    installLocalXhrGuard(MockXhr,"https://extension.test");
    expect(()=>new MockXhr().open("GET","https://example.com/collect")).toThrow("NETWORK_BLOCKED");
    const xhr=new MockXhr();xhr.open("GET","models/weights.bin");expect(xhr.url).toBe("https://extension.test/models/weights.bin");
    class MockSocket {}
    const scope={WebSocket:MockSocket};blockNetworkChannels(scope,["WebSocket"]);
    expect(()=>new scope.WebSocket()).toThrow("NETWORK_BLOCKED");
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

  it("resets popup guiding state on start errors and stale candidate errors",async()=>{
    const app=await source("popup-src/App.jsx"),grounder=await source("src/actionGrounder.js");
    expect(app).toContain("createGuideStarter");expect(app).toContain('userMessage("START_FAILED")');expect(await source("src/userMessages.js")).toMatch(/START_FAILED: "The guide couldn't start\. " \+ NOTHING/);
    // Behaviour of the start sequence itself is covered in tests/sessionLifecycle.test.js.
    expect(app).toContain("setRunning(false);addLocalEntry({type:\"error\",text:\"That candidate is no longer available");
    expect(app).toContain("chrome.runtime.sendMessage({type:\"STOP_AGENT\"})");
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
    expect(recordCompletedStep({...session,terminalIntent:"create"},"Launch instance","https://console.example.test/ec2","r2")).toMatchObject({active:false,status:"completed",stepNumber:2});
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

  it("prioritizes controls inside the active modal layer",()=>{
    const snapshot={elements:[
      {rid:"r65",tag:"a",role:"link",accessibleName:"EC2",semanticDescriptor:"link: EC2",disabled:false,inActiveLayer:false},
      {rid:"r66",tag:"button",role:"button",accessibleName:"Continue",semanticDescriptor:"button: Continue",disabled:false,inActiveLayer:true},
    ]};
    expect(proposalFromScores("ec2",snapshot,[{rid:"r65",score:.85},{rid:"r66",score:.7}],{phase:"discovery",targetTopic:"ec2"})).toMatchObject({action:"click",rid:"r66"});
  });

  it("returns only strict grounded top-three choices for close local scores",()=>{
    const snapshot={elements:[
      {rid:"r61",tag:"a",role:"link",accessibleName:"EC2",semanticDescriptor:"navigation: destination",disabled:false},
      {rid:"r62",tag:"a",role:"link",accessibleName:"Instances",semanticDescriptor:"navigation: destination",disabled:false},
      {rid:"r63",tag:"button",role:"button",accessibleName:"Launch instance",semanticDescriptor:"navigation: destination",disabled:false},
      {rid:"r64",tag:"button",role:"button",accessibleName:"Other",semanticDescriptor:"navigation: destination",disabled:false},
    ]};
    const proposal=proposalFromScores("how to create an ec2 instance",snapshot,[{rid:"r61",score:.9},{rid:"r62",score:.89},{rid:"r63",score:.88},{rid:"r64",score:.87}]);
    expect(proposal.action).toBe("disambiguate");expect(proposal.candidates).toHaveLength(3);
    expect(validateDisambiguation(proposal,snapshot,"how to create an ec2 instance").candidates.map(item=>item.rid)).toEqual(["r61","r62","r63"]);
    expect(validateDisambiguation({...proposal,candidates:[...proposal.candidates,{rid:"r999",action:"click",label:"fake"}]},snapshot,"how to create an ec2 instance").action).toBe("unclear");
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
    const modelProposal=JSON.stringify({action:{type:"click",rid:"r7"},reason:"Primary player button"});
    expect(parseAgentResponse(modelProposal)).toMatchObject({action:"click",rid:"r7"});
    expect(validateAgentProposal(modelProposal,{elements:[{rid:"r7",tag:"div",role:"button",tabIndex:0,accessibleName:"Liked Songs",label:"Liked Songs",disabled:false}]})).toMatchObject({action:"click",rid:"r7"});
  });

  it("rejects model action null and hallucinated/stale rids against the current snapshot",()=>{
    const snapshot={elements:[{rid:"r1",tag:"button",role:"button",accessibleName:"Play",label:"Play",disabled:false}]};
    expect(validateAgentProposal(JSON.stringify({action:{type:"click",rid:"r99"},reason:"Hallucinated"}),snapshot).action).toBe("unclear");
    expect(validateAgentProposal(JSON.stringify({action:{type:"click",rid:"r1"},reason:"Stale candidate"}),{elements:[]}).action).toBe("unclear");
    expect(validateAgentProposal(JSON.stringify({action:null,reason:"Ambiguous"}),snapshot).action).toBe("unclear");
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

  it("generalizes semantic matching while preserving the CPU WASM offline boundary",async()=>{
    expect(deterministicPlan("open confidential billing panel",{elements:[{rid:"r10",tag:"button",role:"button",accessibleName:"Play",disabled:false}]}).action).toBe("unclear");
    const worker=await source("src/workers/llmWorker.js"),host=await source("src/nerHost.js"),background=await source("src/background.js"),settings=await source("popup-src/components/SettingsPanel.jsx");
    expect(worker).toContain('modelId!=="Xenova/all-MiniLM-L6-v2"');
    expect(worker).toContain('device:"wasm"');
    expect(worker).not.toContain("requestAdapter");
    expect(worker).not.toContain("navigator.gpu");
    expect(worker).toContain('env.backends.onnx.wasm.wasmPaths=new URL("./",import.meta.url).href');
    expect(worker).not.toContain("cdn.jsdelivr.net");
    expect(host).toContain("...event.data");
    expect(background).toContain("llmCode:llm.code||\"LOCAL_SEMANTIC_MODEL_ERROR\"");
    expect(settings).toContain("Local semantic model is installed and runs on this device's CPU.");
    expect(settings).toContain("Download optional local model (~23 MB)");
    expect(background).not.toMatch(/\bfetch\s*\(/);
    expect(worker).toContain("MODEL_INTEGRITY_FAILED");
    expect(worker).toContain("createAllowlistedArtifactFetch");
    expect(worker).toContain("createLocalOnlyFetch(nativeFetch,extensionOrigin)");
    const scores=scoreDescriptors("open billing overview",["link: Billing Overview (in Admin)","button: Save"]);
    expect(scores[0]).toBeGreaterThan(scores[1]);
    expect(deterministicPlan("open repository settings",{elements:[{rid:"r40",tag:"a",role:"link",accessibleName:"Repository settings",semanticDescriptor:"link: Repository settings (in Project settings)",disabled:false}]})).toMatchObject({action:"click",rid:"r40"});
    expect(deterministicPlan("search quarterly report",{elements:[{rid:"r41",tag:"input",role:"searchbox",accessibleName:"Search records",semanticDescriptor:"searchbox: Search records",disabled:false}]})).toMatchObject({action:"fill",rid:"r41",value:"quarterly report"});
    expect(proposalFromScores("open settings",{elements:[{rid:"r42",tag:"button",role:"button",accessibleName:"Settings",disabled:false}]},[{rid:"r42",score:0.91}])).toMatchObject({action:"click",rid:"r42"});
    expect(proposalFromScores("how to search a song",{elements:[{rid:"r50",tag:"input",type:"search",role:"searchbox",accessibleName:"Search",disabled:false,readOnly:false}]},[{rid:"r50",score:0.01}])).toMatchObject({action:"fill",rid:"r50",value:"a song"});
    expect(proposalFromScores("how to search a song",{elements:[{rid:"r50",tag:"input",type:"search",role:"searchbox",accessibleName:"Search",disabled:false},{rid:"r51",tag:"input",role:"searchbox",accessibleName:"Search within library",disabled:false}]},[{rid:"r50",score:0.01},{rid:"r51",score:0.01}]).action).toBe("unclear");
    expect(proposalFromScores("open settings",{elements:[{rid:"r42",tag:"button",role:"button",accessibleName:"Settings",disabled:false},{rid:"r43",tag:"button",role:"button",accessibleName:"Settings",disabled:false}]},[{rid:"r42",score:0.91},{rid:"r43",score:0.90}]).action).toBe("disambiguate");
    expect(background).not.toContain('if(action.action==="unclear")action=deterministicPlan');
  });
});
