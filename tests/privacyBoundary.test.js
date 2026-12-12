import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { buildUserPrompt, parseAgentResponse } from "../src/agentLoop.js";

const root = new URL("../", import.meta.url);
async function source(path) { return readFile(new URL(path, root), "utf8"); }
function mockElement(){return{style:{},className:"",listeners:{},children:[],setAttribute(){},addEventListener(type,fn){this.listeners[type]=fn;},appendChild(child){this.children.push(child);},append(...children){this.children.push(...children);},attachShadow(){const shadow={children:[],appendChild(child){this.children.push(child);},querySelectorAll(){return[];}};this.shadowRoot=shadow;return shadow;},set textContent(value){this._text=value;},get textContent(){return`${this._text||""}${(this.children||[]).map(child=>child.textContent||"").join(" ")}`;},remove(){}};}

function loadContentScript(path, window, document, extra={}) {
  return readFile(new URL(path, root), "utf8").then(code => runInNewContext(code,{window,document,location:{origin:"https://example.test",pathname:"/path",search:"?private=1",hash:"#secret"},Date,Map,Number,Array,String,Math,URL,...extra}));
}
function element({tag="INPUT",type="text",attrs={},rect={x:10,y:10,width:100,height:20},value="",parent=null}={}) {
  const e={tagName:tag,type,innerText:"",disabled:false,readOnly:false,parentElement:parent,nodeType:1,_value:value,getAttribute:n=>attrs[n]??(n==="type"?type:null),getBoundingClientRect:()=>({x:rect.x,y:rect.y,width:rect.width,height:rect.height,right:rect.x+rect.width,bottom:rect.y+rect.height,top:rect.y,left:rect.x}),get value(){e.valueRead=true;return e._value;}};
  return e;
}

describe("local privacy boundary",()=>{
  afterEach(()=>vi.unstubAllGlobals());

  it("injects no provider egress and agent execution fails closed",async()=>{
    const logMessages=[];let listener;
    const remove=vi.fn(()=>Promise.resolve());
    const chromeMock={runtime:{id:"unit-extension",getURL:path=>`chrome-extension://unit-extension/${path}`,onMessage:{addListener:fn=>{listener=fn;}},sendMessage:msg=>{logMessages.push(msg);return Promise.resolve();}},storage:{local:{remove}},tabs:{query:async()=>[{id:4}],get:async id=>({id,url:""}),sendMessage:async()=>({hitCount:0,hitsByType:{}})},scripting:{executeScript:async()=>{},insertCSS:async()=>{}}};
    const fetchMock=vi.fn();vi.stubGlobal("chrome",chromeMock);vi.stubGlobal("fetch",fetchMock);
    vi.resetModules();
    await import("../src/background.js");
    expect(remove).toHaveBeenCalledWith(["llmProvider","geminiApiKey","groqApiKey","anthropicApiKey","openaiApiKey","apiKey"]);
    listener({type:"START_AGENT",goal:"contact alice@example.com"},{id:"unit-extension",url:"chrome-extension://unit-extension/popup/popup.html"},()=>{});
    await new Promise(r=>setTimeout(r,0));
    expect(logMessages.some(x=>x.entry?.code==="LOCAL_LLM_UNAVAILABLE"||x.entry?.code==="PAGE_UNAVAILABLE")).toBe(true);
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
    await loadContentScript("src/pageStateExtractor.js",window,document);
    const snap=window.Redactron.extractSnapshot();
    expect(snap.elements).toHaveLength(1);
    expect(snap.elements[0].value).toBe("safe");
    expect(valueReads).toBe(1);
    expect(snap.url).toBe("https://example.test/path");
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
    runInNewContext(code,{window,document,location:{href:"https://example.test/",origin:"https://example.test"},URL,innerHeight:600,innerWidth:800,getComputedStyle:()=>({display:"block",visibility:"visible",opacity:"1"})});
    await expect(window.Redactron.proposeAction({action:"click",rid:"invalid"},[])).resolves.toMatchObject({ok:false,reason:"invalid_target"});
    await expect(window.Redactron.proposeAction({action:"click",rid:"r1"},[{rid:"r1"}])).resolves.toMatchObject({ok:false});
  });

  it("recovers a stale RID only through one exact accessible-name and role match",async()=>{
    const code=await source("src/actionGrounder.js"),created=[];
    const element={isConnected:true,nodeType:1,tagName:"BUTTON",type:"button",innerText:"Continue",disabled:false,readOnly:false,tabIndex:0,parentElement:null,getAttribute:name=>name==="aria-label"?"Continue":null,getBoundingClientRect:()=>({x:10,y:10,width:100,height:30,right:110,bottom:40,top:10,left:10}),closest:()=>null,scrollIntoView(){},click(){this.clicked=true;}};
    const document={documentElement:{appendChild:node=>created.push(node)},querySelectorAll:()=>[],createElement:mockElement},window={Redactron:{resolveElement:rid=>rid==="r0"?element:null}};
    runInNewContext(code,{window,document,location:{href:"https://example.test/",origin:"https://example.test"},URL,innerHeight:600,innerWidth:800,scrollY:0,scrollX:0,getComputedStyle:()=>({display:"block",visibility:"visible",opacity:"1"})});
    const pending=window.Redactron.proposeAction({action:"click",rid:"r9",targetName:"Continue",targetRole:"button",reason:"Continue setup"},[{rid:"r0",role:"button",accessibleName:"Continue",disabled:false}]);
    const hud=created.find(node=>node.id==="redactron-quick-guide"),panel=hud.shadowRoot.children.find(node=>node.className==="guide-panel"),flatten=node=>[node,...(node.children||[]).flatMap(flatten)];
    flatten(panel).find(node=>node.className==="guide-button guide-primary").listeners.click();
    await expect(pending).resolves.toMatchObject({ok:true,executed:true,label:"Continue"});expect(element.clicked).toBe(true);
  });

  it("rejects stale RID recovery when the exact role and accessible name are ambiguous",async()=>{
    const code=await source("src/actionGrounder.js"),document={documentElement:{appendChild(){}},querySelectorAll:()=>[],createElement:mockElement},window={Redactron:{resolveElement:()=>null}};
    runInNewContext(code,{window,document,location:{href:"https://example.test/",origin:"https://example.test"},URL,innerHeight:600,innerWidth:800,getComputedStyle:()=>({display:"block",visibility:"visible",opacity:"1"})});
    const elements=[{rid:"r1",role:"button",accessibleName:"Continue",disabled:false},{rid:"r2",role:"button",accessibleName:"Continue",disabled:false}];
    await expect(window.Redactron.proposeAction({action:"click",rid:"r9",targetName:"Continue",targetRole:"button"},elements)).resolves.toMatchObject({ok:false,reason:"stale_element"});
  });

  it("flags cross-origin form destinations and high-impact actions before confirmation",async()=>{
    const code=await source("src/actionGrounder.js");const created=[];
    const document={documentElement:{appendChild:n=>created.push(n)},querySelectorAll:()=>[],createElement:mockElement};
    const node={isConnected:true,tagName:"BUTTON",type:"submit",innerText:"Delete account",parentElement:null,disabled:false,getBoundingClientRect:()=>({x:10,y:10,width:90,height:30,right:100,bottom:40,top:10,left:10}),getAttribute:()=>null,closest:selector=>selector==="form"?{action:"https://payments.example/transfer"}:null,scrollIntoView(){},click(){this.clicked=true;}};
    const window={Redactron:{resolveElement:()=>node}};
    runInNewContext(code,{window,document,location:{href:"https://example.test/",origin:"https://example.test"},URL,innerHeight:600,innerWidth:800,scrollY:0,scrollX:0,getComputedStyle:()=>({display:"block",visibility:"visible",opacity:"1"})});
    const pending=window.Redactron.proposeAction({action:"click",rid:"r1",reason:"Delete this account"},[{rid:"r1"}]);
    const hud=created.find(n=>n.id==="redactron-quick-guide"),panel=hud.shadowRoot.children.find(n=>n.className==="guide-panel");
    expect(panel.textContent).toContain("Cross-origin destination");expect(panel.textContent).toContain("High-impact action");
    const flatten=node=>[node,...(node.children||[]).flatMap(flatten)],confirmButton=flatten(panel).find(n=>n.className==="guide-button guide-primary");expect(confirmButton.textContent).toBe("Confirm & Continue");confirmButton.listeners.click();
    await expect(pending).resolves.toMatchObject({ok:true,executed:true,metadata:{crossOrigin:true,highRisk:true}});
  });
});
