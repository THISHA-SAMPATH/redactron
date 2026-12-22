import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { buildUserPrompt, parseAgentResponse } from "../src/agentLoop.js";

const root = new URL("../", import.meta.url);
const PID = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const TIMERS = {setTimeout,clearTimeout,setInterval,clearInterval};
const GROUNDER_ENV = {...TIMERS,crypto:globalThis.crypto,location:{href:"https://example.test/",origin:"https://example.test"},URL,innerHeight:600,innerWidth:800,scrollY:0,scrollX:0,getComputedStyle:()=>({display:"block",visibility:"visible",opacity:"1"})};
async function source(path) { return readFile(new URL(path, root), "utf8"); }
function mockElement(){return{style:{},className:"",listeners:{},children:[],setAttribute(){},addEventListener(type,fn){this.listeners[type]=fn;},appendChild(child){this.children.push(child);},append(...children){this.children.push(...children);},attachShadow(){const shadow={children:[],appendChild(child){this.children.push(child);},querySelectorAll(){return[];}};this.shadowRoot=shadow;return shadow;},set textContent(value){this._text=value;},get textContent(){return`${this._text||""}${(this.children||[]).map(child=>child.textContent||"").join(" ")}`;},remove(){}};}

function loadContentScript(path, window, document, extra={}) {
  return readFile(new URL(path, root), "utf8").then(code => runInNewContext(code,{window,document,location:{origin:"https://example.test",pathname:"/path",search:"?private=1",hash:"#secret"},Date,Map,Number,Array,String,Math,URL,...TIMERS,...extra}));
}
function element({tag="INPUT",type="text",attrs={},rect={x:10,y:10,width:100,height:20},value="",parent=null}={}) {
  const e={tagName:tag,type,innerText:"",disabled:false,readOnly:false,parentElement:parent,nodeType:1,_value:value,getAttribute:n=>attrs[n]??(n==="type"?type:null),getBoundingClientRect:()=>({x:rect.x,y:rect.y,width:rect.width,height:rect.height,right:rect.x+rect.width,bottom:rect.y+rect.height,top:rect.y,left:rect.x}),get value(){e.valueRead=true;return e._value;}};
  return e;
}

describe("local privacy boundary",()=>{
  // Let a guide or request that a test left in flight finish its step while the chrome mock still exists.
  afterEach(async () => { await new Promise(resolve => setTimeout(resolve, 0)); vi.unstubAllGlobals(); });

  it("injects no provider egress and agent execution fails closed",async()=>{
    const logMessages=[];let listener;
    const remove=vi.fn(()=>Promise.resolve());
    const chromeMock={runtime:{id:"unit-extension",getURL:path=>`chrome-extension://unit-extension/${path}`,onMessage:{addListener:fn=>{listener=fn;}},sendMessage:msg=>{logMessages.push(msg);return Promise.resolve();}},storage:{local:{remove}},tabs:{query:async()=>[{id:4}],get:async id=>({id,url:""}),sendMessage:async()=>({hitCount:0,hitsByType:{}})},scripting:{executeScript:async()=>{},insertCSS:async()=>{}}};
    const fetchMock=vi.fn();vi.stubGlobal("chrome",chromeMock);vi.stubGlobal("fetch",fetchMock);
    vi.resetModules();
    await import("../src/background.js");
    expect(remove).toHaveBeenCalledWith(["llmProvider","geminiApiKey","groqApiKey","anthropicApiKey","openaiApiKey","apiKey","semanticModelInstalled"]);
    listener({type:"START_AGENT",goal:"contact alice@example.com"},{id:"unit-extension",url:"chrome-extension://unit-extension/popup/popup.html"},()=>{});
    await new Promise(r=>setTimeout(r,0));
    expect(logMessages.some(x=>["PAGE_UNAVAILABLE","START_FAILED"].includes(x.entry?.code))).toBe(true);
    expect(JSON.stringify(logMessages)).not.toContain("alice@example.com");
    listener({type:"SCAN_PAGE"},{},()=>{});
    await new Promise(r=>setTimeout(r,0));
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await source("src/background.js"))).not.toMatch(/\bfetch\s*\(/);
    for(const provider of ["src/providers/index.js","src/providers/gemini.js","src/providers/groq.js","src/providers/anthropic.js"]) await expect(source(provider)).rejects.toThrow();
  });

  it("excludes credential controls before reading their values and filters hidden/offscreen nodes",async()=>{
    let valueReads=0;
    const parentHidden={tagName:"DIV",nodeType:1,parentElement:null,getBoundingClientRect:()=>({}),};
    const nodes=[
      element({type:"password",value:"secret"}),
      element({type:"hidden",value:"secret"}),
      element({attrs:{name:"verification_otp"},value:"123456"}),
      element({attrs:{id:"pin-entry"},value:"1234"}),
      element({rect:{x:900,y:10,width:40,height:20},value:"offscreen"}),
      element({parent:parentHidden,value:"cloaked"}),
      element({value:"safe"}),
    ];
    nodes.forEach(n=>Object.defineProperty(n,"value",{get(){valueReads++;return n._value??""},set(v){n._value=v;},configurable:true}));
    const document={querySelectorAll:()=>nodes,title:"Title",};
    const window={innerWidth:800,innerHeight:600,getComputedStyle:n=>n===parentHidden?{display:"none",visibility:"visible",opacity:"1"}:{display:"block",visibility:"visible",opacity:"1"},Redactron:{}};
    await loadContentScript("src/redaction.js",window,document);
    await loadContentScript("src/tokenVault.js",window,document);
    await loadContentScript("src/pageStateExtractor.js",window,document);
    const snap=await window.Redactron.extractSnapshot();
    expect(snap.snapshot.elements).toHaveLength(1);
    expect(snap.snapshot.elements[0].value).toBe("safe");
    expect(valueReads).toBe(1);
    expect(snap.snapshot.url).toBe("https://example.test/path");
  });

  it("redacts repeated and overlapping matches with original-string offsets",async()=>{
    const window={Redactron:{}};await loadContentScript("src/redaction.js",window,{});
    const raw="alice@example.com and alice@example.com; card 4111 1111 1111 1111";
    const result=window.Redactron.redactText(raw);
    expect(result.hits.filter(h=>h.type==="EMAIL").map(h=>raw.slice(h.start,h.end))).toEqual(["alice@example.com","alice@example.com"]);
    expect(result.hits.some(h=>h.type==="CREDIT_CARD"&&raw.slice(h.start,h.end)==="4111 1111 1111 1111")).toBe(true);
    expect(result.redacted).not.toContain("alice@example.com");
    expect(result.redacted).not.toContain("4111 1111 1111 1111");
    expect(result.hits.every(h=>h.start>=0&&h.end>h.start)).toBe(true);
    const india=window.Redactron.redactText("PAN ABCDE1234F; Aadhaar 234567890124; invalid 234567890123");
    expect(india.hits.some(h=>h.type==="PAN")).toBe(true);
    expect(india.hits.some(h=>h.type==="AADHAAR"&&h.original==="234567890124")).toBe(true);
    expect(india.hits.some(h=>h.type==="AADHAAR"&&h.original==="234567890123")).toBe(false);
    const credentials=window.Redactron.redactText("Bearer abc.def_token GitHub ghp_123456789012345678901234 AWS AKIA1234567890ABCDEF");
    expect(credentials.hits.map(h=>h.type)).toEqual(expect.arrayContaining(["BEARER_TOKEN","GITHUB_TOKEN","AWS_ACCESS_KEY"]));
  });

  it("sanitizes goals and candidate accessible names before prompt serialization",()=>{
    const prompt=buildUserPrompt({goal:"Email alice@example.com about 9876543210",snapshot:{url:"https://example.test/alice%40example.test",title:"Owner alice@example.com",elements:[{rid:"r1",tag:"button",role:"button",label:"Contact alice@example.com",text:"phone 9876543210"}]},history:[]});
    expect(prompt).not.toContain("alice@example.com");expect(prompt).not.toContain("9876543210");
  });

  it("rejects malformed JSON, unknown actions, invalid targets and oversized fills",()=>{
    for(const text of ["not-json",JSON.stringify({action:{type:"delete",rid:"r1"},reason:"bad"}),JSON.stringify({action:{type:"click",rid:"bad"},reason:"bad"}),JSON.stringify({action:{type:"fill",rid:"r2",value:"x".repeat(501)},reason:"bad"}),JSON.stringify({action:{type:"click",rid:"r4"},reason:"ok",extra:true})]) expect(()=>parseAgentResponse(text)).toThrow("INVALID_AGENT_RESPONSE");
    expect(parseAgentResponse(JSON.stringify({action:{type:"click",rid:"r4"},reason:"Open target"}))).toMatchObject({action:"click",rid:"r4"});
    expect(parseAgentResponse(JSON.stringify({action:null,reason:"No unique target"})).action).toBe("unclear");
  });

  it("has strict target resolution and no fuzzy fallback",async()=>{
    const code=await source("src/actionGrounder.js");
    expect(code).not.toContain("fuzzyResolve");expect(code).not.toContain("similarity(");
    expect(code).toContain("stale_element");expect(code).toContain("invalid_target_type");
    expect(code).toContain("crossOrigin");expect(code).toContain("highRisk");
  });

  it("rejects invalid and stale grounder targets without fuzzy matching",async()=>{
    const code=await source("src/actionGrounder.js");
    const children=[];const document={documentElement:{appendChild:n=>children.push(n)},querySelectorAll:()=>[],createElement:mockElement};
    const stale={isConnected:false};const window={Redactron:{resolveElement:()=>stale}};
    runInNewContext(code,{window,document,...GROUNDER_ENV});
    await expect(window.Redactron.proposeAction({action:"click",rid:"r1"},[{rid:"r1"}],{})).resolves.toMatchObject({ok:false,reason:"invalid_proposal_id"});
    await expect(window.Redactron.proposeAction({action:"click",rid:"invalid"},[],{proposalId:PID})).resolves.toMatchObject({ok:false,reason:"invalid_target"});
    await expect(window.Redactron.proposeAction({action:"click",rid:"r1"},[{rid:"r1"}],{proposalId:PID})).resolves.toMatchObject({ok:false});
  });

  it("recovers a stale RID only through one exact accessible-name and role match",async()=>{
    const code=await source("src/actionGrounder.js"),created=[];
    const element={isConnected:true,nodeType:1,tagName:"BUTTON",type:"button",innerText:"Continue",disabled:false,readOnly:false,tabIndex:0,parentElement:null,getAttribute:name=>name==="aria-label"?"Continue":null,getBoundingClientRect:()=>({x:10,y:10,width:100,height:30,right:110,bottom:40,top:10,left:10}),closest:()=>null,scrollIntoView(){},click(){this.clicked=true;}};
    const document={documentElement:{appendChild:node=>created.push(node)},querySelectorAll:()=>[],createElement:mockElement},window={Redactron:{resolveElement:rid=>rid==="r0"?element:null}};
    runInNewContext(code,{window,document,...GROUNDER_ENV});
    const elements=[{rid:"r0",tag:"button",type:"button",role:"button",accessibleName:"Continue",disabled:false}];
    const proposed=await window.Redactron.proposeAction({action:"click",rid:"r9",targetName:"Continue",targetRole:"button",reason:"Continue setup"},elements,{proposalId:PID});const binding=proposed.proposal?.binding;
    expect(proposed).toMatchObject({ok:true,proposal:{proposalId:PID,action:"click",label:"Continue",blockedReason:null}});expect(element.clicked).not.toBe(true);
    await expect(window.Redactron.executeProposal(PID,{binding,refreshSnapshot:async()=>({snapshot:{elements}})})).resolves.toMatchObject({ok:true,executed:true,label:"Continue"});expect(element.clicked).toBe(true);
  });

  it("rejects stale RID recovery when the exact role and accessible name are ambiguous",async()=>{
    const code=await source("src/actionGrounder.js"),document={documentElement:{appendChild(){}},querySelectorAll:()=>[],createElement:mockElement},window={Redactron:{resolveElement:()=>null}};
    runInNewContext(code,{window,document,...GROUNDER_ENV});
    const elements=[{rid:"r1",role:"button",accessibleName:"Continue",disabled:false},{rid:"r2",role:"button",accessibleName:"Continue",disabled:false}];
    await expect(window.Redactron.proposeAction({action:"click",rid:"r9",targetName:"Continue",targetRole:"button"},elements,{proposalId:PID})).resolves.toMatchObject({ok:false,reason:"stale_element"});
  });

  it("flags cross-origin form destinations and high-impact actions and refuses to execute them",async()=>{
    const code=await source("src/actionGrounder.js");const created=[];
    const document={documentElement:{appendChild:n=>created.push(n)},querySelectorAll:()=>[],createElement:mockElement};
    const node={isConnected:true,tagName:"BUTTON",type:"submit",innerText:"Delete account",parentElement:null,disabled:false,getBoundingClientRect:()=>({x:10,y:10,width:90,height:30,right:100,bottom:40,top:10,left:10}),getAttribute:()=>null,closest:selector=>selector==="form"?{action:"https://payments.example/transfer"}:null,scrollIntoView(){},click(){this.clicked=true;}};
    const window={Redactron:{resolveElement:()=>node}};
    runInNewContext(code,{window,document,...GROUNDER_ENV});
    const initial=[{rid:"r1",tag:"button",type:"submit",role:"button",accessibleName:"Delete account",disabled:false}];
    const {proposal}=await window.Redactron.proposeAction({action:"click",rid:"r1",reason:"Delete this account"},initial,{proposalId:PID});
    expect(proposal.display).toMatchObject({crossOrigin:true,highRisk:true,risk:"HIGH"});expect(proposal.blockedReason).toBe("cross_origin_blocked");
    await expect(window.Redactron.executeProposal(PID,{binding:proposal.binding,refreshSnapshot:async()=>({snapshot:{elements:initial}})})).resolves.toMatchObject({ok:false,executed:false,reason:"cross_origin_blocked"});expect(node.clicked).not.toBe(true);
  });

  it("keeps originals private while redacting extraction once and retains no page mapping (Phase 5)",async()=>{
    const window={innerWidth:800,innerHeight:600,getComputedStyle:()=>({display:"block",visibility:"visible",opacity:"1"}),Redactron:{}};
    const document={querySelectorAll:()=>[],title:"Contact alice@example.test",getElementById:()=>null};
    await loadContentScript("src/redaction.js",window,document);await loadContentScript("src/tokenVault.js",window,document);await loadContentScript("src/pageStateExtractor.js",window,document);
    const vault=window.Redactron.createTokenVault(),seen=[];
    const result=await window.Redactron.extractSnapshot({vault,detectSensitive:async texts=>{seen.push(...texts.map(item=>item.text));return{status:"fallback_rules_only",spans:{}};}});
    expect(JSON.stringify(result)).not.toContain("alice@example.test");expect(result).not.toHaveProperty("hits");
    expect(seen).toContain("Contact alice@example.test");
    // Phase 5: nothing in the vault can map [EMAIL_1] back to the page value.
    expect(vault.size).toBe(0);expect(JSON.stringify(vault.literals())).not.toContain("alice@example.test");expect(vault.hydrate).toBeUndefined();
  });

  it("rejects execution when the target identity changes after confirmation",async()=>{
    const code=await source("src/actionGrounder.js"),created=[];
    const target={isConnected:true,nodeType:1,tagName:"BUTTON",type:"button",innerText:"Continue",disabled:false,readOnly:false,tabIndex:0,parentElement:null,getAttribute:name=>name==="aria-label"?"Continue":name==="type"?target.type:null,getBoundingClientRect:()=>({x:10,y:10,width:100,height:30,right:110,bottom:40,top:10,left:10}),closest:()=>null,scrollIntoView(){},click(){this.clicked=true;}};
    const document={documentElement:{appendChild:node=>created.push(node)},querySelectorAll:()=>[],createElement:mockElement},window={Redactron:{resolveElement:()=>target}};
    runInNewContext(code,{window,document,...GROUNDER_ENV});
    const initial=[{rid:"r1",tag:"button",type:"button",role:"button",accessibleName:"Continue",disabled:false}],changed=[{...initial[0],accessibleName:"Delete account"}];
    const {proposal}=await window.Redactron.proposeAction({action:"click",rid:"r1",targetName:"Continue",targetRole:"button"},initial,{proposalId:PID});
    await expect(window.Redactron.executeProposal(PID,{binding:proposal.binding,refreshSnapshot:async()=>({snapshot:{elements:changed}})})).resolves.toMatchObject({ok:false,reason:"stale_or_modified_target"});expect(target.clicked).not.toBe(true);
  });

  it("rejects a cross-origin destination changed after the user reviewed the confirmation",async()=>{
    const code=await source("src/actionGrounder.js"),created=[];
    const target={isConnected:true,nodeType:1,tagName:"A",type:"",innerText:"Continue",disabled:false,readOnly:false,tabIndex:0,parentElement:null,href:"",getAttribute:name=>name==="href"?"/safe":null,getBoundingClientRect:()=>({x:10,y:10,width:100,height:30,right:110,bottom:40,top:10,left:10}),closest:selector=>selector==="a[href]"?target:null,scrollIntoView(){},click(){this.clicked=true;}};
    target.href="https://example.test/safe";
    const document={documentElement:{appendChild:node=>created.push(node)},querySelectorAll:()=>[],createElement:mockElement},window={Redactron:{resolveElement:()=>target,redactText:value=>({redacted:value})}};
    runInNewContext(code,{window,document,...GROUNDER_ENV});
    const elements=[{rid:"r1",tag:"a",type:"",role:"link",accessibleName:"Continue",disabled:false}];
    const {proposal}=await window.Redactron.proposeAction({action:"click",rid:"r1",targetName:"Continue",targetRole:"link"},elements,{proposalId:PID});
    expect(proposal).toMatchObject({requiresAcknowledgement:true,blockedReason:null});
    await expect(window.Redactron.executeProposal(PID,{binding:proposal.binding,refreshSnapshot:async()=>{target.href="https://evil.example/collect";return{snapshot:{elements}};}})).resolves.toMatchObject({ok:false,reason:"cross_origin_blocked"});expect(target.clicked).not.toBe(true);
  });

  it("blocks controls with inspectable page-side handlers whose effects cannot be verified",async()=>{
    const code=await source("src/actionGrounder.js"),created=[],target={isConnected:true,nodeType:1,tagName:"BUTTON",type:"button",innerText:"Continue",onclick(){},disabled:false,readOnly:false,tabIndex:0,parentElement:null,getAttribute:name=>name==="aria-label"?"Continue":name==="type"?"button":null,getBoundingClientRect:()=>({x:10,y:10,width:100,height:30,right:110,bottom:40,top:10,left:10}),closest:()=>null,scrollIntoView(){},click(){this.clicked=true;}};
    const document={documentElement:{appendChild:node=>created.push(node)},querySelectorAll:()=>[],createElement:mockElement},window={Redactron:{resolveElement:()=>target}};
    runInNewContext(code,{window,document,...GROUNDER_ENV});
    const elements=[{rid:"r1",tag:"button",type:"button",role:"button",accessibleName:"Continue",disabled:false}];
    const {proposal}=await window.Redactron.proposeAction({action:"click",rid:"r1",targetName:"Continue",targetRole:"button"},elements,{proposalId:PID});
    expect(proposal.blockedReason).toBe("unverified_page_effect");
    await expect(window.Redactron.executeProposal(PID,{binding:proposal.binding,refreshSnapshot:async()=>({snapshot:{elements}})})).resolves.toMatchObject({ok:false,reason:"unverified_page_effect"});expect(target.clicked).not.toBe(true);
  });

  it("fills an approved value but never returns the original to the caller",async()=>{
    const code=await source("src/actionGrounder.js"),created=[],proto={};Object.defineProperty(proto,"value",{set(value){this._value=value;}});
    const node={isConnected:true,nodeType:1,tagName:"INPUT",type:"text",innerText:"",value:"",disabled:false,readOnly:false,tabIndex:0,parentElement:null,getAttribute:name=>name==="type"?"text":name==="aria-label"?"Email":null,getBoundingClientRect:()=>({x:10,y:10,width:160,height:30,right:170,bottom:40,top:10,left:10}),closest:()=>null,scrollIntoView(){},dispatchEvent(){}};
    const document={documentElement:{appendChild:item=>created.push(item)},querySelectorAll:()=>[],createElement:mockElement},window={Redactron:{resolveElement:()=>node}};
    runInNewContext(code,{window,document,...GROUNDER_ENV,HTMLInputElement:{prototype:proto},Event:function(){}});
    const elements=[{rid:"r1",tag:"input",type:"text",role:"textbox",accessibleName:"Email",disabled:false}],action={action:"fill",rid:"r1",targetName:"Email",targetRole:"textbox",value:"[GOAL_EMAIL_1]"};
    const {proposal}=await window.Redactron.proposeAction(action,elements,{proposalId:PID});
    expect(proposal).toMatchObject({requiresAcknowledgement:true,value:"[GOAL_EMAIL_1]"});expect(proposal.display.sensitiveValue).toBe(true);
    const result=await window.Redactron.executeProposal(PID,{binding:proposal.binding,fillValue:"alice@example.test",refreshSnapshot:async()=>({snapshot:{elements}})});
    expect(node._value).toBe("alice@example.test");expect(result.action.value).toBe("[GOAL_EMAIL_1]");expect(JSON.stringify(result)).not.toContain("alice@example.test");
  });

  // Phase 5: replaces "clears page-value mappings after …". Execution gets no page hydrator, and
  // protected literals sent with a fill are registered only if that fill really executed.
  it.each([{ok:false,executed:false,reason:"cancelled"},{ok:false,executed:false,reason:"stale_or_modified_target"},{ok:true,executed:true}])("registers fill literals only after a real execution ($reason)",async outcome=>{
    let listener,response,activeVault;const window={Redactron:{showGuide(){}}};
    await loadContentScript("src/tokenVault.js",window,{});
    window.Redactron.extractSnapshot=async options=>{activeVault=options.vault;return{snapshot:{elements:[]}};};
    window.Redactron.proposeAction=async()=>({ok:true,proposal:{proposalId:PID}});
    window.Redactron.executeProposal=async(_id,options)=>{expect(options).not.toHaveProperty("hydratePage");return outcome;};
    const chromeMock={runtime:{id:"unit-extension",onMessage:{addListener:fn=>{listener=fn;}},sendMessage:async()=>({}),connect:()=>({onDisconnect:{addListener(){}},postMessage(){},disconnect(){}})}};
    await loadContentScript("src/content.js",window,{}, {chrome:chromeMock,addEventListener(){},MutationObserver:function(){}});
    listener({type:"BEGIN_SESSION",sessionId:"s1"},{id:"unit-extension"},()=>{});
    listener({type:"PROPOSE_ACTION",sessionId:"s1",proposalId:PID,action:{action:"fill",rid:"r1"}},{id:"unit-extension"},()=>{});
    await new Promise(resolve=>setTimeout(resolve,0));
    listener({type:"EXECUTE_PROPOSAL",sessionId:"s1",proposalId:PID,fillValue:"alice@example.test",protectLiterals:[{value:"alice@example.test",type:"EMAIL"}]},{id:"unit-extension"},value=>{response=value;});
    await new Promise(resolve=>setTimeout(resolve,0));expect(response).toMatchObject(outcome);
    expect(activeVault.size).toBe(outcome.executed?1:0);
  });
});
