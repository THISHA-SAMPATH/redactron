(function () {
  const INTERACTIVE_SELECTOR = ["a[href]", "button", "input", "select", "textarea", "[role='button']", "[role='link']", "[role='checkbox']", "[role='radio']", "[role='tab']", "[role='menuitem']", "[role='switch']", "[role='combobox']", "[tabindex]:not([tabindex='-1'])", "[onclick]", "[contenteditable='true']", "summary"].join(",");
  const SECRET_ATTRS = /(?:otp|totp|one.?time|verification.?code|pin|cvv|cvc|cc-csc|security.?code|card.?code|cc-number|credit.?card|secret|token|password|passwd|auth.?code)/i;
  let idCounter=0;
  const registry=new Map();
  function isSensitive(el) {
    if(el.tagName.toLowerCase()==="input" && ["password","hidden"].includes((el.type||"").toLowerCase())) return true;
    return ["name","id","autocomplete","aria-label"].some(a=>SECRET_ATTRS.test(el.getAttribute(a)||""));
  }
  function isStretchedOverlay(el){
    if(el.tagName.toLowerCase()!=="a"||typeof el.hasAttribute!=="function"||!el.hasAttribute("href")||window.getComputedStyle(el).position!=="absolute")return false;
    const rect=el.getBoundingClientRect(),area=rect.width*rect.height;
    if(area<=0)return false;
    for(let parent=el.parentElement;parent&&parent.nodeType===1;parent=parent.parentElement){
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
    for(let node=el;node&&node.nodeType===1;node=node.parentElement){
      const s=window.getComputedStyle(node);
      if(s.display==="none"||s.visibility==="hidden"||node.getAttribute("aria-hidden")==="true") return false;
      if(Number.parseFloat(s.opacity)<0.1&&!(node===el&&isStretchedOverlay(el))) return false;
    }
    return true;
  }
  function accessibleName(el){
    const normalize=value=>String(value||"").replace(/\s+/g," ").trim();
    const labelled=(el.getAttribute("aria-labelledby")||"").split(/\s+/).filter(Boolean).map(id=>{const node=document.getElementById(id);return normalize(node?.innerText||node?.textContent);}).filter(Boolean).join(" ");
    const parentText=isStretchedOverlay(el)?normalize(el.parentElement?.innerText):"";
    return [el.getAttribute("aria-label"),labelled,el.getAttribute("title"),el.getAttribute("placeholder"),el.getAttribute("alt"),el.innerText,parentText].map(normalize).find(Boolean)?.slice(0,120)||"";
  }
  function describeElement(el){
    const rid=`r${idCounter++}`;registry.set(rid,el);const rect=el.getBoundingClientRect();
    const safeValue=isSensitive(el)?"":("value" in el?String(el.value||""):"");
    return {rid,tag:el.tagName.toLowerCase(),role:el.getAttribute("role")||implicitRole(el),accessibleName:accessibleName(el),label:accessibleName(el),text:(el.innerText||"").replace(/\s+/g," ").trim().slice(0,200),value:safeValue,placeholder:el.getAttribute("placeholder")||"",testId:el.getAttribute("data-testid")||el.getAttribute("data-test")||"",type:el.getAttribute("type")||"",tabIndex:el.tabIndex,contentEditable:!!el.isContentEditable,disabled:!!el.disabled,inMain:typeof el.closest==="function"&&!!el.closest("main"),position:{x:Math.round(rect.x),y:Math.round(rect.y),w:Math.round(rect.width),h:Math.round(rect.height)}};
  }
  function implicitRole(el){const t=el.tagName.toLowerCase();if(t==="a")return "link";if(t==="button")return "button";if(t==="input")return ["checkbox","radio"].includes(el.type)?el.type:"textbox";if(t==="select")return "combobox";if(t==="textarea")return "textbox";return "generic";}
  function extractSnapshot(opts={}){
    idCounter=0;registry.clear();
    const nodes=Array.from(document.querySelectorAll(INTERACTIVE_SELECTOR));
    const elements=nodes.filter(el=>!isSensitive(el)&&isVisible(el)).slice(0,opts.maxElements||250).map(describeElement);
    return {url:opts.includeUrl===false?undefined:location.origin+location.pathname,title:document.title,elements,capturedAt:Date.now()};
  }
  function resolveElement(rid){return registry.get(rid)||null;}
  window.Redactron=window.Redactron||{};window.Redactron.extractSnapshot=extractSnapshot;window.Redactron.resolveElement=resolveElement;
})();
