(function () {
  if (window.Redactron?.extractSnapshot) return; // Phase 8: keep the element registry and rid numbering on re-injection
  const INTERACTIVE_SELECTOR = ["a[href]", "button", "input", "select", "textarea", "[role='button']", "[role='link']", "[role='checkbox']", "[role='radio']", "[role='tab']", "[role='menuitem']", "[role='switch']", "[role='combobox']", "[role='searchbox']", "[tabindex]:not([tabindex='-1'])", "[onclick]", "[contenteditable='true']", "summary"].join(",");
  const ACTIVE_LAYER_SELECTOR="[role='dialog'][aria-modal='true'],dialog[open],[role='menu'],[role='listbox']";
  // Phase 15: secret-field hints are matched as whole words (camelCase, snake_case and kebab-case are split first), so
  // "shipping" or "spinner" no longer read as "pin", and the field's visible <label> text and placeholder count too.
  // The term list is unchanged; keep it identical in src/actionGrounder.js and src/pageStateExtractor.js (tests check).
  const SECRET_TERMS=/(?:^| )(?:otp|totp|one ?time|verification ?code|pin|cvv|cvc|cc ?csc|security ?code|card ?code|cc ?number|credit ?card|secret|token|password|passwd|auth ?code)(?= |$)/;
  function hintWords(value){return String(value||"").replace(/([a-z0-9])([A-Z])/g,"$1 $2").replace(/[^A-Za-z0-9]+/g," ").toLowerCase().trim();}
  function secretHint(el){const labels=(()=>{try{return Array.from(el.labels||[]).map(label=>label.innerText||label.textContent||"");}catch{return[];}})();return[...["name","id","autocomplete","aria-label","placeholder"].map(key=>el.getAttribute?.(key)||""),...labels].some(value=>SECRET_TERMS.test(hintWords(value)));}
  // Phase 20: a control keeps its rid for as long as its node lives. Every snapshot used to renumber from r0, so on a page
  // that changes between two reads (a console refreshing a list, a framework re-rendering) the planner's rid pointed at a
  // different control in the next snapshot, and the proposal failed as "the control was replaced". A node that really is
  // re-rendered gets a new rid, so "replaced" now means replaced.
  let idCounter=0;
  const registry=new Map(),ridOf=new WeakMap();
  let activeLayer=null;
  function parentOrHost(node){if(node?.parentElement)return node.parentElement;try{return node?.getRootNode?.().host||null;}catch{return null;}}
  function isRedactronUi(node){for(let current=node;current;current=parentOrHost(current))if(current.getAttribute?.("data-redactron-ui")==="true")return true;return false;}
  function collectOpenRoots(root,roots=[root],seen=new Set([root])){let all=[];try{all=Array.from(root.querySelectorAll("*"));}catch{}for(const node of all){if(isRedactronUi(node))continue;const child=node.shadowRoot;if(child&&!seen.has(child)){seen.add(child);roots.push(child);collectOpenRoots(child,roots,seen);}}return roots;}
  function collectAcrossOpenRoots(selector,roots){const nodes=[],seen=new Set();for(const root of roots){let matches=[];try{matches=Array.from(root.querySelectorAll(selector));}catch{}for(const node of matches)if(!seen.has(node)&&!isRedactronUi(node)){seen.add(node);nodes.push(node);}}return nodes;}
  function isSensitive(el) {
    if(el.tagName.toLowerCase()==="input" && ["password","hidden"].includes((el.type||"").toLowerCase())) return true;
    return secretHint(el);
  }
  function isStretchedOverlay(el){
    if(el.tagName.toLowerCase()!=="a"||typeof el.hasAttribute!=="function"||!el.hasAttribute("href")||window.getComputedStyle(el).position!=="absolute")return false;
    const rect=el.getBoundingClientRect(),area=rect.width*rect.height;
    if(area<=0)return false;
    for(let parent=parentOrHost(el);parent&&parent.nodeType===1;parent=parentOrHost(parent)){
      const parentRect=parent.getBoundingClientRect(),parentArea=parentRect.width*parentRect.height;
      if(parentArea<=0)continue;
      const overlapWidth=Math.max(0,Math.min(rect.right,parentRect.right)-Math.max(rect.left,parentRect.left));
      const overlapHeight=Math.max(0,Math.min(rect.bottom,parentRect.bottom)-Math.max(rect.top,parentRect.top));
      if(overlapWidth*overlapHeight/parentArea>=0.8)return true;
    }
    return false;
  }
  function isVisible(el) {
    const rect=el.getBoundingClientRect();
    if(rect.width<=0||rect.height<=0||rect.bottom<=0||rect.right<=0||rect.top>=window.innerHeight||rect.left>=window.innerWidth) return false;
    for(let node=el;node&&node.nodeType===1;node=parentOrHost(node)){
      const s=window.getComputedStyle(node);
      if(s.display==="none"||s.visibility==="hidden"||node.getAttribute("aria-hidden")==="true") return false;
      if(Number.parseFloat(s.opacity)<0.1&&!(node===el&&isStretchedOverlay(el))) return false;
    }
    return true;
  }
  function accessibleName(el){
    const normalize=value=>String(value||"").replace(/\s+/g," ").trim();
    const labelled=(el.getAttribute("aria-labelledby")||"").split(/\s+/).filter(Boolean).map(id=>{let node=null;try{node=el.getRootNode?.().getElementById?.(id)||document.getElementById(id);}catch{}return normalize(node?.innerText||node?.textContent);}).filter(Boolean).join(" ");
    const parentText=isStretchedOverlay(el)?normalize(el.parentElement?.innerText):"";
    // Phase 15: <label for> and a wrapping <label> name a form control (HTML el.labels covers both). Before this a
    // labelled field had no name, so the planner could not target it and the side panel could only say "control".
    let labelText="";try{labelText=Array.from(el.labels||[]).map(label=>normalize(label.innerText||label.textContent)).filter(Boolean).join(" ");}catch{}
    return [...new Set([el.getAttribute("aria-label"),labelled,labelText,el.getAttribute("title"),el.getAttribute("placeholder"),el.getAttribute("alt"),el.innerText,parentText].map(normalize).filter(Boolean))].join(" ").slice(0,120);
  }
  function landmarkContext(el){
    const normalize=value=>String(value||"").replace(/\s+/g," ").trim();
    let landmark=null;for(let node=el;node&&!landmark;node=parentOrHost(node)){try{if(node.matches?.("main,nav,header,footer,aside,[role='main'],[role='navigation'],[role='region'],section"))landmark=node;}catch{}}
    const headingNodes=Array.from(landmark?.querySelectorAll?.("h1,h2,h3,h4,h5,h6,[role='heading']")||[]);
    const heading=headingNodes.find(node=>isVisible(node));
    const name=normalize(landmark?.getAttribute("aria-label")||landmark?.getAttribute("aria-labelledby")?.split(/\s+/).map(id=>{try{return landmark.getRootNode?.().getElementById?.(id)?.innerText||document.getElementById(id)?.innerText||"";}catch{return"";}}).join(" ")||heading?.innerText||"").slice(0,80);
    return name;
  }
  function describeElement(el){
    let rid=ridOf.get(el);if(!rid||registry.get(rid)!==el){if(idCounter>=99999999)idCounter=0;rid=`r${idCounter++}`;ridOf.set(el,rid);}registry.set(rid,el);const rect=el.getBoundingClientRect();
    const safeValue=isSensitive(el)?"":("value" in el?String(el.value||""):"");
    const role=el.getAttribute("role")||implicitRole(el),name=accessibleName(el),placeholder=el.getAttribute("placeholder")||"",context=landmarkContext(el);
    const label=[placeholder,safeValue].filter(Boolean).join(" ").slice(0,120);
    const semanticDescriptor=`${role}: ${name||""}${label?` (${label})`:""}${context?` (in ${context})`:""}`.slice(0,320);
    let destination="";try{const owner="form" in el&&el.form!==undefined?el.form:el.closest?.("form");const raw=el.tagName.toLowerCase()==="a"?el.getAttribute("href"):owner?.getAttribute("action");if(raw){const url=new URL(raw,location.href);destination=url.origin+url.pathname;}}catch{}
    return {rid,tag:el.tagName.toLowerCase(),role,accessibleName:name.slice(0,120),label:name.slice(0,120),semanticDescriptor,text:(el.innerText||"").replace(/\s+/g," ").trim().slice(0,200),value:safeValue.slice(0,120),placeholder:placeholder.slice(0,120),destination,type:el.getAttribute("type")||"",tabIndex:el.tabIndex,contentEditable:!!el.isContentEditable,disabled:!!el.disabled,readOnly:!!el.readOnly,inMain:typeof el.closest==="function"&&!!el.closest("main"),inActiveLayer:!!activeLayer&&isDescendantOf(el,activeLayer),position:{x:Math.round(rect.x),y:Math.round(rect.y),w:Math.round(rect.width),h:Math.round(rect.height)}};
  }
  function isDescendantOf(node,ancestor){for(let current=node;current;current=parentOrHost(current))if(current===ancestor)return true;return false;}
  function implicitRole(el){const t=el.tagName.toLowerCase();if(t==="a")return "link";if(t==="button")return "button";if(t==="input")return ["checkbox","radio"].includes(el.type)?el.type:"textbox";if(t==="select")return "combobox";if(t==="textarea")return "textbox";return "generic";}
  function extractRawSnapshot(opts={}){
    for(const[rid,node]of registry)if(!node?.isConnected)registry.delete(rid);
    const roots=collectOpenRoots(document),nodes=collectAcrossOpenRoots(INTERACTIVE_SELECTOR,roots),layers=collectAcrossOpenRoots(ACTIVE_LAYER_SELECTOR,roots).filter(layer=>isVisible(layer));
    activeLayer=layers.length?layers.reduce((top,layer)=>{let zi=0,topZi=0;try{zi=Number.parseInt(window.getComputedStyle(layer).zIndex,10)||0;topZi=Number.parseInt(window.getComputedStyle(top).zIndex,10)||0;}catch{}return zi>=topZi?layer:top;}):null;
    const elements=nodes.filter(el=>!isSensitive(el)&&isVisible(el)).slice(0,opts.maxElements||250).map(describeElement);
    const headings=collectAcrossOpenRoots("h1,h2,h3,[role='heading']",roots).filter(isVisible).slice(0,30).map(node=>(node.innerText||node.textContent||"").replace(/\s+/g," ").trim().slice(0,120)).filter(Boolean);
    return {url:opts.includeUrl===false?undefined:location.origin+location.pathname,title:document.title||"",headings,elements,capturedAt:Date.now()};
  }
  async function extractSnapshot(opts={}){
    const raw=extractRawSnapshot(opts),texts=[];
    if(raw.title)texts.push({key:"title",text:raw.title.slice(0,2000)});
    if(raw.url)texts.push({key:"url",text:raw.url.slice(0,2000)});
    (raw.headings||[]).forEach((text,index)=>{if(text)texts.push({key:`heading:${index}`,text:text.slice(0,1000)});});
    raw.elements.forEach((element,index)=>{for(const field of ["text","accessibleName","label","value","placeholder","testId"]){if(typeof element[field]==="string"&&element[field])texts.push({key:`${index}:${field}`,text:element[field].slice(0,2000)});}});
    let ner={status:"fallback_rules_only",code:"MODEL_NOT_INSTALLED",spans:{}};
    if(texts.length&&typeof opts.detectSensitive==="function")try{ner=await opts.detectSensitive(texts)||ner;}catch{ner={status:"fallback_rules_only",code:"LOCAL_DETECTOR_UNAVAILABLE",spans:{}};}
    const {snapshot,hits,verified}=window.Redactron.redactSnapshot(raw,ner?.status==="ready"?ner.spans:{},{literals:typeof opts.vault?.literals==="function"?opts.vault.literals():[]});
    const hitsByType={};for(const hit of hits)hitsByType[hit.type]=(hitsByType[hit.type]||0)+1;
    return {snapshot,hitCount:hits.length,hitsByType,verified,nerStatus:ner?.status==="ready"?"ready":"fallback_rules_only",nerCode:ner?.code||"MODEL_NOT_INSTALLED"};
  }
  function resolveElement(rid){return registry.get(rid)||null;}
  window.Redactron=window.Redactron||{};window.Redactron.extractSnapshot=extractSnapshot;window.Redactron.resolveElement=resolveElement;
})();
