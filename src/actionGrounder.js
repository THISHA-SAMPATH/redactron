(function(){
  let overlayEl=null;
  function ensureOverlay(){if(overlayEl)return overlayEl;overlayEl=document.createElement("div");overlayEl.id="redactron-overlay-root";document.documentElement.appendChild(overlayEl);return overlayEl;}
  function clearHighlight(){document.querySelectorAll(".redactron-highlight-box,.redactron-tooltip").forEach(n=>n.remove());}
  function visibleConnected(node){
    if(!node?.isConnected)return false;const r=node.getBoundingClientRect();
    if(r.width<=0||r.height<=0||r.bottom<=0||r.right<=0||r.top>=innerHeight||r.left>=innerWidth)return false;
    for(let n=node;n&&n.nodeType===1;n=n.parentElement){const s=getComputedStyle(n);if(s.display==="none"||s.visibility==="hidden"||Number.parseFloat(s.opacity)<.1)return false;}
    return true;
  }
  function typeAllowed(node,action){
    const tag=node.tagName.toLowerCase(),type=(node.getAttribute("type")||"").toLowerCase();
    if(action==="fill")return (tag==="textarea"||tag==="input"&&!/^(password|hidden|button|submit|reset|checkbox|radio|file)$/.test(type)||node.isContentEditable)&&!node.disabled&&!node.readOnly;
    if(action==="focus")return typeof node.focus==="function";
    return ["a","button","input","select","textarea","summary"].includes(tag)||node.getAttribute("role")==="button"||node.getAttribute("role")==="link";
  }
  function getConsequence(node,action){
    const form=node.closest("form");const href=node.closest("a[href]")?.href;
    const target=href||form?.action||"";let crossOrigin=false,targetOrigin="";
    try{if(target){targetOrigin=new URL(target,location.href).origin;crossOrigin=targetOrigin!==location.origin;}}catch{crossOrigin=true;}
    const terms=`${action.reason||""} ${node.innerText||""} ${node.value||""} ${node.getAttribute("aria-label")||""}`;
    const highRisk=(node.type||"").toLowerCase()==="submit"||/\b(submit|delete|remove|pay|payment|transfer|purchase|send money)\b/i.test(terms);
    return {crossOrigin,highRisk,target:targetOrigin};
  }
  function proposeAction(action,snapshotElements){
    clearHighlight();ensureOverlay();
    if(!action||!/^r\d{1,8}$/.test(action.rid||""))return Promise.resolve({ok:false,reason:"invalid_target"});
    const record=(snapshotElements||[]).find(x=>x.rid===action.rid);const node=window.Redactron.resolveElement(action.rid);
    if(!record||!node)return Promise.resolve({ok:false,reason:"stale_element"});
    if(!visibleConnected(node))return Promise.resolve({ok:false,reason:"element_not_visible"});
    if(!typeAllowed(node,action.action))return Promise.resolve({ok:false,reason:"invalid_target_type"});
    const consequence=getConsequence(node,action);const rect=node.getBoundingClientRect();
    const box=document.createElement("div");box.className="redactron-highlight-box";box.style.top=`${rect.top+scrollY}px`;box.style.left=`${rect.left+scrollX}px`;box.style.width=`${rect.width}px`;box.style.height=`${rect.height}px`;document.documentElement.appendChild(box);
    return new Promise(resolve=>{
      const tooltip=document.createElement("div");tooltip.className="redactron-tooltip";tooltip.style.top=`${rect.top+scrollY-44}px`;tooltip.style.left=`${rect.left+scrollX}px`;
      const flags=[];if(consequence.crossOrigin)flags.push("Cross-origin destination");if(consequence.highRisk)flags.push("High-impact action");
      tooltip.innerHTML=`<span class="redactron-tooltip-text">${escapeHtml(action.reason||"Next step")}${flags.length?` — REVIEW: ${escapeHtml(flags.join("; "))}`:""}</span><button class="redactron-btn redactron-btn-confirm">Confirm</button><button class="redactron-btn redactron-btn-skip">Skip</button>`;
      document.documentElement.appendChild(tooltip);
      tooltip.querySelector(".redactron-btn-confirm").addEventListener("click",()=>{if(!visibleConnected(node)||!typeAllowed(node,action.action)){clearHighlight();resolve({ok:false,reason:"stale_element"});return;}executeAction(node,action);clearHighlight();resolve({ok:true,executed:true,metadata:{crossOrigin:consequence.crossOrigin,highRisk:consequence.highRisk}});});
      tooltip.querySelector(".redactron-btn-skip").addEventListener("click",()=>{clearHighlight();resolve({ok:true,executed:false});});
    });
  }
  function executeAction(node,action){node.scrollIntoView({behavior:"smooth",block:"center"});switch(action.action){case"click":node.click();break;case"fill":if("value"in node){const proto=node.tagName.toLowerCase()==="textarea"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;const setter=Object.getOwnPropertyDescriptor(proto,"value")?.set;if(setter)setter.call(node,action.value);node.dispatchEvent(new Event("input",{bubbles:true}));node.dispatchEvent(new Event("change",{bubbles:true}));}else if(node.isContentEditable)node.textContent=action.value;break;case"focus":node.focus();break;}}
  function escapeHtml(s){const d=document.createElement("div");d.textContent=s;return d.innerHTML;}
  window.Redactron=window.Redactron||{};window.Redactron.proposeAction=proposeAction;window.Redactron.clearHighlight=clearHighlight;
})();
