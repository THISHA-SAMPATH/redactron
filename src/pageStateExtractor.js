(function () {
  const INTERACTIVE_SELECTOR = ["a[href]", "button", "input", "select", "textarea", "[role='button']", "[role='link']", "[role='checkbox']", "[role='radio']", "[role='tab']", "[role='menuitem']", "[role='switch']", "[role='combobox']", "[tabindex]:not([tabindex='-1'])", "[onclick]", "[contenteditable='true']", "summary"].join(",");
  const SECRET_ATTRS = /(?:otp|totp|one.?time|verification.?code|pin|cvv|cvc|cc-csc|security.?code|card.?code|cc-number|credit.?card|secret|token|password|passwd|auth.?code)/i;
  let idCounter=0;
  const registry=new Map();
  function isSensitive(el) {
    if(el.tagName.toLowerCase()==="input" && ["password","hidden"].includes((el.type||"").toLowerCase())) return true;
    return ["name","id","autocomplete","aria-label"].some(a=>SECRET_ATTRS.test(el.getAttribute(a)||""));
  }
  function isVisible(el) {
    const rect=el.getBoundingClientRect();
    if(rect.width<=0||rect.height<=0||rect.bottom<=0||rect.right<=0||rect.top>=window.innerHeight||rect.left>=window.innerWidth) return false;
    for(let node=el;node&&node.nodeType===1;node=node.parentElement){
      const s=window.getComputedStyle(node);
      if(s.display==="none"||s.visibility==="hidden"||Number.parseFloat(s.opacity)<0.1) return false;
    }
    return true;
  }
  function accessibleName(el){
    const labelled=(el.getAttribute("aria-labelledby")||"").split(/\s+/).filter(Boolean).map(id=>document.getElementById(id)?.innerText||document.getElementById(id)?.textContent||"");
    const parts=[el.getAttribute("aria-label"),...labelled,el.getAttribute("title"),el.getAttribute("placeholder"),el.getAttribute("alt"),el.innerText];
    return [...new Set(parts.map(value=>String(value||"").replace(/\s+/g," ").trim()).filter(Boolean))].join(" ").slice(0,120);
  }
  function describeElement(el){
    const rid=`r${idCounter++}`;registry.set(rid,el);const rect=el.getBoundingClientRect();
    const safeValue=isSensitive(el)?"":("value" in el?String(el.value||""):"");
    return {rid,tag:el.tagName.toLowerCase(),role:el.getAttribute("role")||implicitRole(el),accessibleName:accessibleName(el),label:accessibleName(el),text:(el.innerText||"").replace(/\s+/g," ").trim().slice(0,200),value:safeValue,placeholder:el.getAttribute("placeholder")||"",testId:el.getAttribute("data-testid")||el.getAttribute("data-test")||"",type:el.getAttribute("type")||"",tabIndex:el.tabIndex,contentEditable:!!el.isContentEditable,disabled:!!el.disabled,position:{x:Math.round(rect.x),y:Math.round(rect.y),w:Math.round(rect.width),h:Math.round(rect.height)}};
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
