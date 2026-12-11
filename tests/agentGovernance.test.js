import { describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { createCapability, authorizeCapability, cancelCapability } from "../src/capabilityBroker.js";
import { appendReceipt, verifyLedger } from "../src/auditLedger.js";
import { createLocalOnlyFetch, createAllowlistedArtifactFetch, installLocalXhrGuard, blockNetworkChannels } from "../src/localNetworkGuard.js";
import { buildUserPrompt, collectSensitiveTokens, deterministicPlan, parseAgentResponse, validateAgentProposal } from "../src/agentLoop.js";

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

  it("hydrates redaction tokens only through the session vault and wipes on stop", async () => {
    const window={Redactron:{}};
    runInNewContext(await source("src/tokenVault.js"),{window,Map});
    const vault=window.Redactron.createTokenVault();
    vault.remember([{token:"[EMAIL_1]",original:"person@example.test"}]);
    expect(vault.hydrate("Send to [EMAIL_1]")).toBe("Send to person@example.test");
    vault.wipe();
    expect(vault.hydrate("Send to [EMAIL_1]")).toBe("Send to [EMAIL_1]");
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
    expect(payload.candidates).toEqual([{rid:"r1",role:"button",name:"Play"}]);
    expect(JSON.stringify(payload)).not.toContain("alice@example.test");
    expect(JSON.stringify(payload)).not.toContain("private");
  });

  it("ranks lexical matches and transport controls into a 35-candidate WebGPU prompt",()=>{
    const elements=Array.from({length:80},(_,i)=>({rid:`r${i}`,tag:"button",role:"button",accessibleName:`Unrelated control ${i}`,label:`Unrelated control ${i}`,disabled:false}));
    elements.push({rid:"r80",tag:"button",role:"button",accessibleName:"Play",label:"Play",disabled:false});
    elements.push({rid:"r81",tag:"input",role:"searchbox",accessibleName:"Search",label:"Search",disabled:false});
    const payload=JSON.parse(buildUserPrompt({goal:"play the song",snapshot:{elements}}));
    expect(payload.candidates).toHaveLength(35);
    expect(payload.candidates[0]).toMatchObject({rid:"r80",role:"button",name:"Play"});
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
    expect(worker).toContain("LOCAL_LLM_UNAVAILABLE");
    expect(worker).toContain('type === "DOWNLOAD"');
    expect(worker).toContain("createModelDownloadFetch");
    expect(await source("models/llm-manifest.json")).toContain('"requiresUserDownload": true');
    const background=await source("src/background.js");
    expect(background).not.toMatch(/\bfetch\s*\(/);
    expect(background).toContain("deterministicPlan(goal,response.snapshot)");
    expect(background).toContain("validateAgentProposal(result.content,response.snapshot,goal)");
    expect(background).toContain('if(local.ready)');
    expect(worker).toContain("context_window_size: 2048");
    expect(worker).toContain("max_tokens: 96");
    expect(worker).toContain("WEBGPU_DEVICE_LOST");
    expect(worker).toContain("DXGI_ERROR_DEVICE_HUNG");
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
    expect(manifest.optional_host_permissions).toContain("https://cas-bridge.xethub.hf.co/*");
    expect(manifest.optional_host_permissions).toContain("https://*.hf.co/*");
    expect(worker).toContain("INDEXEDDB_QUOTA_EXCEEDED");
    expect(worker).toContain("WEBLLM_INIT_ERROR");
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
    expect(grounder).toContain('risk:crossOrigin||highRisk?"HIGH":form||anchor?"MEDIUM":"LOW"');
    expect(grounder).toContain("formMethod");
    expect(grounder).toContain("visibleConnected(node)");
    expect(grounder).not.toContain("fuzzyResolve");
  });

  it("extracts an accessible React ARIA card label without relaxing visibility filtering", async () => {
    const attributes={role:"button","aria-label":"Liked Songs",tabindex:"0"};
    const node={tagName:"DIV",innerText:"",textContent:"",tabIndex:0,isContentEditable:false,disabled:false,type:"",parentElement:null,nodeType:1,isConnected:true,getAttribute:key=>attributes[key]??null,getBoundingClientRect:()=>({x:20,y:30,width:160,height:80,right:180,bottom:110,top:30,left:20})};
    const window={innerHeight:800,innerWidth:1200,Redactron:{},getComputedStyle:()=>({display:"block",visibility:"visible",opacity:"1"})};
    const document={querySelectorAll:()=>[node],getElementById:()=>null};
    runInNewContext(await source("src/pageStateExtractor.js"),{window,document,location:{origin:"https://example.test",pathname:"/"},Map,Array,Number,Math,Date});
    const snapshot=window.Redactron.extractSnapshot();
    expect(snapshot.elements).toHaveLength(1);
    expect(snapshot.elements[0].accessibleName).toBe("Liked Songs");
    expect(snapshot.elements[0].rid).toBe("r0");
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
    expect(proposal).toEqual({action:"unclear",reason:"No matching control for 'payroll admin' (scanned 1 controls)."});
  });

  it("turns a search goal into a fill proposal for an accessible search field", () => {
    const proposal=deterministicPlan("search ambient jazz",{elements:[{rid:"r3",tag:"input",type:"text",role:"searchbox",tabIndex:0,accessibleName:"What do you want to play?",label:"What do you want to play?",placeholder:"What do you want to play?",disabled:false}]});
    expect(proposal).toMatchObject({action:"fill",rid:"r3",value:"ambient jazz"});
  });

  it("uses one unambiguous Play control for playback goals and fails closed when duplicated",()=>{
    const unique=deterministicPlan("play the song",{elements:[{rid:"r12",tag:"button",role:"button",accessibleName:"Play",label:"Play",disabled:false}]});
    expect(unique).toMatchObject({action:"click",rid:"r12"});
    const duplicate=deterministicPlan("play",{elements:[{rid:"r12",tag:"button",role:"button",accessibleName:"Play",label:"Play",disabled:false},{rid:"r13",tag:"button",role:"button",accessibleName:"Play",label:"Play",disabled:false}]});
    expect(duplicate.action).toBe("unclear");
  });

  it("plans natural playback intents with the preferred primary transport RID",()=>{
    const snapshot={elements:[
      {rid:"r1",tag:"button",role:"button",accessibleName:"Play",label:"Play",testId:"track-row-play",disabled:false},
      {rid:"r2",tag:"button",role:"button",accessibleName:"Play",label:"Play",testId:"primary-player-playpause",disabled:false},
    ]};
    expect(deterministicPlan("play the song",snapshot)).toMatchObject({action:"click",rid:"r2"});
    for(const goal of ["resume","play"]){expect(deterministicPlan(goal,{elements:[{rid:"r4",tag:"button",role:"button",accessibleName:"Play this track",disabled:false}]})).toMatchObject({action:"click",rid:"r4"});}
    expect(deterministicPlan("pause",{elements:[{rid:"r5",tag:"button",role:"button",accessibleName:"Pause",disabled:false}]})).toMatchObject({action:"click",rid:"r5"});
    expect(deterministicPlan("skip to next",{elements:[{rid:"r6",tag:"button",role:"button",accessibleName:"Next",disabled:false}]})).toMatchObject({action:"click",rid:"r6"});
    expect(deterministicPlan("previous",{elements:[{rid:"r7",tag:"button",role:"button",accessibleName:"Previous",disabled:false}]})).toMatchObject({action:"click",rid:"r7"});
  });

  it("matches natural-language navigation plurals and search/type/find inputs",()=>{
    const card={rid:"r8",tag:"div",role:"link",tabIndex:0,accessibleName:"Liked Songs",text:"",disabled:false};
    for(const goal of ["click liked song","open liked songs","go to liked song","select liked songs"]){expect(deterministicPlan(goal,{elements:[card]})).toMatchObject({action:"click",rid:"r8"});}
    const field={rid:"r9",tag:"input",type:"text",role:"searchbox",accessibleName:"Search",placeholder:"Search",disabled:false};
    for(const goal of ["search ambient jazz","type ambient jazz","find ambient jazz"]){expect(deterministicPlan(goal,{elements:[field]})).toMatchObject({action:"fill",rid:"r9",value:"ambient jazz"});}
  });

  it("normalizes conversational stop words and deterministically selects the primary duplicate target",()=>{
    const snapshot={elements:[
      {rid:"r20",tag:"a",role:"link",accessibleName:"Liked Songs",label:"Liked Songs",disabled:false,position:{w:150,h:36}},
      {rid:"r21",tag:"a",role:"link",accessibleName:"Liked Songs",label:"Liked Songs",disabled:false,inMain:true,position:{w:240,h:180}},
    ]};
    const proposal=deterministicPlan("click the liked songs playlist",snapshot);
    expect(proposal).toMatchObject({action:"click",rid:"r21"});
    expect(proposal.reason).toBe("Matched 'Liked Songs' (2 identical controls; selected primary card)");
    expect(deterministicPlan("click the missing playlist",snapshot).reason).toContain("No matching control for 'missing' (scanned 2 controls).");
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
    const document={querySelectorAll:()=>[link],getElementById:()=>null};
    runInNewContext(await source("src/pageStateExtractor.js"),{window,document,location:{origin:"https://open.spotify.com",pathname:"/"},Map,Array,Number,Math,Date});
    expect(window.Redactron.extractSnapshot().elements[0].accessibleName).toBe("Liked Songs");
    parent.getAttribute=key=>key==="aria-hidden"?"true":null;
    expect(window.Redactron.extractSnapshot().elements).toHaveLength(0);
  });

  it("fails closed for unmatched local goals and preserves the WebGPU diagnostic across worker relays",async()=>{
    expect(deterministicPlan("open confidential billing panel",{elements:[{rid:"r10",tag:"button",role:"button",accessibleName:"Play",disabled:false}]}).action).toBe("unclear");
    const worker=await source("src/workers/llmWorker.js"),host=await source("src/nerHost.js"),background=await source("src/background.js"),settings=await source("popup-src/components/SettingsPanel.jsx");
    expect(worker).toContain("navigator.gpu ? await navigator.gpu.requestAdapter() : null");
    expect(worker).toContain('code: "WEBGPU_UNAVAILABLE"');
    expect(worker).toContain("adapterCheck=Promise.resolve(false)");
    expect(worker).toContain("unable to find a compatible gpu");
    expect(host).not.toContain("requestAdapter");
    expect(host).toContain("...event.data");
    expect(background).toContain("llmCode:llm.code||\"LOCAL_LLM_UNAVAILABLE\"");
    expect(background).toContain("local.code||\"\"");
    expect(settings).toContain("WebGPU unavailable on this device");
    expect(settings).toContain("Retry WebGPU");
    expect(settings).not.toContain("requestAdapter");
    expect(worker.match(/navigator\.gpu\s*\?\s*await navigator\.gpu\.requestAdapter\(\)\s*:\s*null/g)).toHaveLength(1);
  });
});
