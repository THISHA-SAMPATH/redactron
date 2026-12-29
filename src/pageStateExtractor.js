(function () {
  if (window.Redactron?.extractSnapshot) return; // Phase 8: keep the element registry and rid numbering on re-injection
  const INTERACTIVE_SELECTOR = ["a[href]", "button", "input", "select", "textarea", "[role='button']", "[role='link']", "[role='checkbox']", "[role='radio']", "[role='tab']", "[role='menuitem']", "[role='switch']", "[role='combobox']", "[role='searchbox']", "[tabindex]:not([tabindex='-1'])", "[onclick]", "[contenteditable='true']", "summary"].join(",");
  // Phase 27: clickable elements with no role, no tabindex and no inline handler: a div or span whose click is wired up
  // by page script (addEventListener), which the selector above cannot see. The only sign is the pointer cursor the
  // page gives it. Only the outermost such element is read, only when it has a short name, holds no real control and is
  // inside none, and only up to POINTER_LIMIT of them on screen. The grounder re-checks all of this on the live node
  // before a proposal, a click is the only action they get, and the policy always asks for the acknowledgement box.
  const POINTER_TAGS="div,span,li,p,img,td,h1,h2,h3,h4,h5,h6,i,svg";
  const REAL_CONTROL="a[href],button,input,select,textarea,summary,label,[role],[tabindex],[onclick],[contenteditable='true']";
  const POINTER_LIMIT=60;
  function pointerOnly(el){
    try{
      if(el.matches?.(REAL_CONTROL)||el.closest?.(REAL_CONTROL.replace(",[role]",",[role='button'],[role='link'],[role='menuitem'],[role='tab'],[role='option'],[role='checkbox'],[role='switch']"))||el.querySelector?.(REAL_CONTROL))return false;
      if(window.getComputedStyle(el).cursor!=="pointer")return false;
      const parent=parentOrHost(el);if(parent&&parent.nodeType===1&&window.getComputedStyle(parent).cursor==="pointer")return false;
      const text=String(el.innerText||el.textContent||"").replace(/\s+/g," ").trim();
      const name=text||String(el.getAttribute?.("aria-label")||el.getAttribute?.("title")||el.getAttribute?.("alt")||"").trim();
      return name.length>0&&name.length<=80;
    }catch{return false;}
  }
  function collectPointerControls(roots,known){const found=[];for(const root of roots){let nodes=[];try{nodes=Array.from(root.querySelectorAll(POINTER_TAGS));}catch{}for(const node of nodes){if(found.length>=POINTER_LIMIT)return found;if(known.has(node)||isRedactronUi(node))continue;if(pointerOnly(node)&&isVisible(node))found.push(node);}}return found;}
  const ACTIVE_LAYER_SELECTOR="[role='dialog'],[role='alertdialog'],dialog[open],[role='menu'],[role='listbox']";
  // An open modal dialog blocks everything outside it: the user cannot reach it, though a scripted click would. A menu, a
  // listbox or a <dialog> opened with show() blocks nothing. Controls behind the dialog are marked, never dropped: the
  // worker still reads their rows and compares the page before and after an action.
  function isPopup(layer){return["menu","listbox"].includes(layer.getAttribute("role"));}
  function nativeModal(layer){try{return layer.tagName.toLowerCase()==="dialog"&&layer.matches(":modal");}catch{return false;}}
  function roleDialog(layer){return["dialog","alertdialog"].includes(layer.getAttribute("role"));}
  function declaredModal(layer){return nativeModal(layer)||roleDialog(layer)&&layer.getAttribute("aria-modal")==="true";}
  // Many dialogs never say that they are modal, and cookie bars and chats use the same role. So a dialog that says
  // nothing blocks the page only on proof: every control of the page on screen is inert or hidden from assistive
  // technology, or most lie under a backdrop (as large as the screen, takes clicks, holds no control of the page) that is
  // this dialog's own: it holds the dialog or comes right before it, and the dialog is above it.
  const PROOF_LIMIT=60;
  function fillsScreen(node){const r=node.getBoundingClientRect();return r.width>=window.innerWidth*0.9&&r.height>=window.innerHeight*0.9;}
  function within(el,list){return list.some(one=>isDescendantOf(el,one));}
  // What lies over the middle of an element, topmost first, down to the element itself; null when that is off screen.
  function over(el){
    const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
    if(r.width<=0||r.height<=0||x<0||y<0||x>=window.innerWidth||y>=window.innerHeight)return null;
    const at=root=>Array.from(root.elementsFromPoint?.(x,y)||[]).flatMap(node=>node.shadowRoot&&node.shadowRoot!==root?[...at(node.shadowRoot).filter(inner=>inner.getRootNode()===node.shadowRoot),node]:[node]);
    const stack=at(document),end=stack.findIndex(node=>isDescendantOf(el,node)||isDescendantOf(node,el));
    return end<0?stack:stack.slice(0,end);
  }
  function pageProof(nodes,layers){
    const page=[],covers=new Set();let off=0,under=0;
    for(const el of nodes){if(page.length>=PROOF_LIMIT)break;if(window.getComputedStyle(el).visibility!=="hidden"&&!within(el,layers)&&over(el))page.push(el);}
    for(const el of page){
      let away=false;for(let n=el;n&&!away;n=parentOrHost(n))away=n.getAttribute?.("aria-hidden")==="true"||n.getAttribute?.("inert")!=null;
      if(away){off++;continue;}
      const found=over(el).filter(node=>fillsScreen(node)&&!page.some(other=>isDescendantOf(other,node)));
      if(found.length)under++;for(const node of found)covers.add(node);
    }
    return{page,covers:[...covers],off:page.length>0&&off===page.length,blocked:under>page.length/2||under>0&&under+off===page.length};
  }
  function ownBackdrop(layer,cover,page){
    if(isDescendantOf(layer,cover)||isDescendantOf(cover,layer))return true;
    let top=cover;for(let up=parentOrHost(top);up&&up!==document.body&&!page.some(el=>isDescendantOf(el,up));up=parentOrHost(up))top=up;
    if(isDescendantOf(layer,top))return true;
    for(let next=top.nextElementSibling;next;next=next.nextElementSibling){if(isDescendantOf(layer,next))return true;const r=next.getBoundingClientRect();if(r.width>0&&r.height>0)return false;}
    return false;
  }
  // A menu or list in front that this dialog did not open: the backdrop may be there to close that one.
  function foreignPopup(layer,popups,named){return popups.some(popup=>!isDescendantOf(popup,layer)&&!named.has(popup.getAttribute("id"))&&!over(popup)?.some(fillsScreen));}
  // A dialog that is a plain element: the only sign is a tinted backdrop over most of the page's controls. The tint tells
  // it from a menu's transparent click-catcher and from a layout box; an opaque view is a page of its own. The dialog is
  // the backdrop itself when it holds controls, or what lies beside it.
  function tinted(node){
    const s=window.getComputedStyle(node),color=String(s.backgroundColor||""),part=/^rgba\(.*,\s*([\d.]+)\)$/.exec(color)||/\/\s*([\d.]+)\)$/.exec(color),alpha=(part?Number(part[1]):1)*(Number.parseFloat(s.opacity)||0);
    return alpha>0.05&&alpha<0.98;
  }
  // All controls in it, also those wired up by script only.
  function controlsIn(node){return[...node.querySelectorAll(INTERACTIVE_SELECTOR),...Array.from(node.querySelectorAll(POINTER_TAGS)).filter(pointerOnly)];}
  function plainDialog(nodes,popups){
    const seen=[];for(const el of nodes){if(seen.length>=PROOF_LIMIT)break;const above=isVisible(el)&&over(el);if(above)seen.push({el,above});}
    const midX=window.innerWidth/2,midY=window.innerHeight/2;
    for(const cover of new Set(seen.flatMap(one=>one.above.filter(node=>fillsScreen(node)&&tinted(node))))){
      const below=seen.filter(one=>one.above.includes(cover)).map(one=>one.el),holdsPage=node=>below.some(el=>isDescendantOf(el,node));
      // Has a control above the backdrop. A menu in a wrapper is still a menu.
      const inFront=node=>{const front=controlsIn(node).filter(el=>{const above=isVisible(el)&&over(el);return above&&!above.includes(cover);});return front.length>0&&!front.every(el=>within(el,popups));};
      // A header or a chat can lie above the backdrop too. The dialog is what lies in the middle of the screen, or what
      // follows the backdrop and is not in a corner (a drawer, a dialog near the top).
      const middle=Array.from(document.elementsFromPoint(midX,midY)),central=node=>middle.some(one=>isDescendantOf(one,node));
      const outer=(at,size)=>Math.abs(at/size-0.5)>0.3,inCorner=node=>{const r=node.getBoundingClientRect();return outer((r.left+r.right)/2,window.innerWidth)&&outer((r.top+r.bottom)/2,window.innerHeight);};
      let layer=inFront(cover)?cover:null;
      for(let top=cover;!layer&&top&&top!==document.body&&!holdsPage(top);top=parentOrHost(top)){
        const beside=step=>{const found=[];for(let node=top[step];node;node=node[step])if(!holdsPage(node)&&inFront(node))found.push(node);return found;};
        const after=beside("nextElementSibling");layer=[...after,...beside("previousElementSibling")].find(central)||after.find(node=>!inCorner(node))||null;
      }
      if(!layer||below.length<=seen.filter(one=>!isDescendantOf(one.el,layer)).length/2)continue;
      if(!foreignPopup(layer,popups,new Set(Array.from(layer.querySelectorAll("[aria-controls],[aria-owns]")).flatMap(controlledIds))))return layer;
    }
    return null;
  }
  function blocksPage(layer,proof,popups){
    if(proof.off)return true;if(!proof.blocked)return false;
    const controls=[layer,...layer.querySelectorAll(INTERACTIVE_SELECTOR)],named=new Set(controls.flatMap(controlledIds));
    if(foreignPopup(layer,popups,named))return false;
    return proof.covers.some(cover=>ownBackdrop(layer,cover,proof.page)&&controls.some(el=>{const above=over(el);return above&&!above.includes(cover);}));
  }
  // Open because the page says so (an expanded button names it), e.g. a popover. It blocks nothing by itself.
  function namedBy(roots){const ids=new Set();for(const el of collectAcrossOpenRoots("[aria-expanded='true'][aria-controls],[aria-expanded='true'][aria-owns]",roots))for(const id of controlledIds(el))ids.add(id);return ids;}
  function controlledIds(el){return["aria-controls","aria-owns"].flatMap(key=>(el.getAttribute(key)||"").split(/\s+/).filter(Boolean));}
  // Some libraries put the role on a wrapper without height; what is in it shows.
  function isOpen(layer){return isVisible(layer)||roleDialog(layer)&&Array.from(layer.querySelectorAll(INTERACTIVE_SELECTOR)).some(isVisible);}
  function findLayers(roots,nodes){
    const shown=collectAcrossOpenRoots(ACTIVE_LAYER_SELECTOR,roots).filter(isOpen),named=namedBy(roots);
    // Under a dialog that says it is modal the page is blocked anyway: then only its own controls are proof for another.
    const declared=shown.filter(declaredModal),silent=shown.filter(layer=>!declared.includes(layer)&&!isPopup(layer));
    const proof=silent.length?pageProof(declared.length?nodes.filter(el=>within(el,declared)):nodes,shown.filter(layer=>!declared.includes(layer))):null;
    blocking=new Set([...declared,...silent.filter(layer=>blocksPage(layer,proof,shown.filter(isPopup)))]);
    const plain=plainDialog(blocking.size?nodes.filter(el=>within(el,[...blocking])):nodes,shown.filter(isPopup));
    // One that lies over another dialog is the one in front, whatever their z-index: it was found by what it covers.
    front=plain||(declared.length?topLayer(silent.filter(isModal)):null);
    if(plain){blocking.add(plain);if(!shown.includes(plain))shown.push(plain);}
    return shown.filter(layer=>blocking.has(layer)||!roleDialog(layer)||layer.matches("dialog[open]")||named.has(layer.getAttribute("id")));
  }
  let blocking=new Set(),front=null;
  function isModal(layer){return blocking.has(layer);}
  function topLayer(layers){const z=layer=>{try{return Number.parseInt(window.getComputedStyle(layer).zIndex,10)||0;}catch{return 0;}};return layers.length?layers.reduce((top,layer)=>z(layer)>=z(top)?layer:top):null;}
  // The dialog in front, and what is still reachable besides it: a menu or listbox opened from it that the page put
  // elsewhere in the document. The browser itself makes everything outside a showModal() dialog inert, popups included.
  function openLayers(layers){
    const natives=layers.filter(nativeModal),modal=natives.length?topLayer(natives):front||topLayer(layers.filter(isModal)),native=!!modal&&natives.length>0;
    if(!modal||native)return{active:topLayer(native?layers.filter(layer=>isDescendantOf(layer,modal)):layers),modal,popups:[]};
    const named=new Set();try{for(const el of modal.querySelectorAll("[aria-controls],[aria-owns]"))for(const id of controlledIds(el))named.add(id);}catch{}
    // A popover of the page itself (a chat) is behind the dialog, whatever its z-index; one opened from the dialog is not.
    const popover=layer=>layer!==modal&&!isPopup(layer),opened=layer=>named.has(layer.getAttribute("id"));
    const active=topLayer(layers.filter(layer=>!popover(layer)||opened(layer)||isDescendantOf(layer,modal)));
    return{active,modal,popups:layers.filter(layer=>opened(layer)&&!isModal(layer)||layer===active&&isPopup(layer))};
  }
  let reachable=null;
  function isBehindModal(el){return!!reachable&&!reachable.some(layer=>isDescendantOf(el,layer));}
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
  let activeLayer=null,activeLayerName="";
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
  // Phase 25: what state a control is in, from ARIA and native state only, as fixed values (never page text). Without it
  // the planner could not tell an open menu, a selected tab or a toggle that is already on, and a tab switch that left
  // the address and headings alone looked like "no effect".
  const TRI=value=>value==="true"?true:value==="false"?false:value==="mixed"?"mixed":undefined;
  const CURRENT=new Set(["page","step","location","date","time","true"]);
  function controlState(el){
    const state={},attr=name=>el.getAttribute?.(name);
    const expanded=TRI(attr("aria-expanded"));if(expanded!==undefined)state.expanded=expanded;
    const selected=TRI(attr("aria-selected"));if(selected!==undefined)state.selected=selected;
    const pressed=TRI(attr("aria-pressed"));if(pressed!==undefined)state.pressed=pressed;
    const native=el.tagName?.toLowerCase()==="input"&&["checkbox","radio"].includes(String(el.type||"").toLowerCase());
    const checked=native?!!el.checked:TRI(attr("aria-checked"));if(checked!==undefined)state.checked=checked;
    const current=String(attr("aria-current")||"").toLowerCase();if(CURRENT.has(current))state.current=current;
    return state;
  }
  // Phase 25: the row or card a control belongs to ("Delete" in the row for "Quarterly report"). Five identical
  // buttons in five rows used to be indistinguishable. Only the item's own name: its label, its heading, or for a table
  // row its first cell; never the whole row's text. Empty when the control is the item's name itself.
  const ITEM_SELECTOR="tr,[role='row'],li,[role='listitem'],article,[role='article']";
  function itemContext(el,ownName){
    const normalize=value=>String(value||"").replace(/\s+/g," ").trim();
    let item=null;try{item=el.parentElement?.closest?.(ITEM_SELECTOR)||null;}catch{}
    if(!item)return"";
    let name=normalize(item.getAttribute("aria-label"));
    if(!name){const heading=item.querySelector?.("h1,h2,h3,h4,h5,h6,[role='heading']");if(heading&&!heading.contains(el))name=normalize(heading.innerText||heading.textContent);}
    const isRow=item.tagName.toLowerCase()==="tr"||item.getAttribute("role")==="row";
    if(!name&&isRow){const cell=item.querySelector?.("th,td,[role='cell'],[role='gridcell'],[role='rowheader']");if(cell&&!cell.contains(el))name=normalize(cell.innerText||cell.textContent);}
    name=name.slice(0,80);
    return name&&name.toLocaleLowerCase()!==normalize(ownName).toLocaleLowerCase()?name:"";
  }
  // Phase 25: the open dialog's own name, so "the dialog that opened is the one asked for" is evidence (src/taskEngine.js
  // pageWords reads it; nothing filled it before).
  function layerName(layer){
    if(!layer)return"";const normalize=value=>String(value||"").replace(/\s+/g," ").trim();
    const labelled=(layer.getAttribute("aria-labelledby")||"").split(/\s+/).filter(Boolean).map(id=>{try{return normalize(layer.getRootNode?.().getElementById?.(id)?.innerText||document.getElementById(id)?.innerText);}catch{return"";}}).join(" ");
    const heading=layer.querySelector?.("h1,h2,h3,h4,h5,h6,[role='heading']");
    // A dialog that is a plain element often has no heading either: its first line of text with a word in it that is not a
    // control's (a close sign, "Close").
    const line=()=>{const controls=new Set(controlsIn(layer).map(el=>normalize(el.innerText)));return String(layer.innerText||"").split("\n").map(normalize).find(text=>/\p{L}{2}/u.test(text)&&!/^(?:close|back)$/i.test(text)&&!controls.has(text))||"";};
    return normalize(layer.getAttribute("aria-label")||labelled||heading?.innerText||heading?.textContent||(layer===front&&!layer.getAttribute("role")?line():"")).slice(0,120);
  }
  function describeElement(el){
    let rid=ridOf.get(el);if(!rid||registry.get(rid)!==el){if(idCounter>=99999999)idCounter=0;rid=`r${idCounter++}`;ridOf.set(el,rid);}registry.set(rid,el);const rect=el.getBoundingClientRect();
    const safeValue=isSensitive(el)?"":("value" in el?String(el.value||""):"");
    const role=el.getAttribute("role")||implicitRole(el),name=accessibleName(el),placeholder=el.getAttribute("placeholder")||"",context=landmarkContext(el),item=itemContext(el,name);
    const label=[placeholder,safeValue].filter(Boolean).join(" ").slice(0,120);
    // "(in …)" stays last: the planner and the grounder read the place from the end of the descriptor.
    const semanticDescriptor=`${role}: ${name||""}${label?` (${label})`:""}${item?` (item ${item})`:""}${context?` (in ${context})`:""}`.slice(0,320);
    const inLayer=!!activeLayer&&isDescendantOf(el,activeLayer);
    let destination="";try{const owner="form" in el&&el.form!==undefined?el.form:el.closest?.("form");const raw=el.tagName.toLowerCase()==="a"?el.getAttribute("href"):owner?.getAttribute("action");if(raw){const url=new URL(raw,location.href);destination=url.origin+url.pathname;}}catch{}
    return {rid,tag:el.tagName.toLowerCase(),role,accessibleName:name.slice(0,120),label:name.slice(0,120),semanticDescriptor,text:(el.innerText||"").replace(/\s+/g," ").trim().slice(0,200),value:safeValue.slice(0,120),placeholder:placeholder.slice(0,120),destination,type:el.getAttribute("type")||"",tabIndex:el.tabIndex,contentEditable:!!el.isContentEditable,disabled:!!el.disabled||el.getAttribute("aria-disabled")==="true",readOnly:!!el.readOnly,inMain:typeof el.closest==="function"&&!!el.closest("main"),inActiveLayer:inLayer,...(inLayer&&activeLayerName?{dialogName:activeLayerName}:{}),...(isBehindModal(el)?{behindModal:true}:{}),...(item?{item}:{}),state:controlState(el),position:{x:Math.round(rect.x),y:Math.round(rect.y),w:Math.round(rect.width),h:Math.round(rect.height)}};
  }
  // As shown on screen: a button slotted into a web component's dialog is inside that dialog.
  function isDescendantOf(node,ancestor){for(let current=node;current;current=current.assignedSlot||parentOrHost(current))if(current===ancestor)return true;return false;}
  function implicitRole(el){const t=el.tagName.toLowerCase();if(t==="a")return "link";if(t==="button")return "button";if(t==="input")return ["checkbox","radio"].includes(el.type)?el.type:"textbox";if(t==="select")return "combobox";if(t==="textarea")return "textbox";return "generic";}
  function extractRawSnapshot(opts={}){
    for(const[rid,node]of registry)if(!node?.isConnected)registry.delete(rid);
    const roots=collectOpenRoots(document),nodes=collectAcrossOpenRoots(INTERACTIVE_SELECTOR,roots),layers=findLayers(roots,nodes);
    const{active,modal,popups}=openLayers(layers);activeLayer=active;reachable=modal?[modal,...popups]:null;
    activeLayerName=layerName(activeLayer);
    const seen=nodes.filter(el=>!isSensitive(el)&&isVisible(el)),max=opts.maxElements||250;
    // A dialog is often last in the document: on a long page its controls come first, or the limit would cut them off.
    const real=modal&&seen.length>max?[...seen.filter(el=>!isBehindModal(el)),...seen.filter(isBehindModal)]:seen;
    // Phase 27: pointer-only controls come after the real ones and only fill what room is left.
    const pointer=real.length<max?collectPointerControls(roots,new Set(nodes)).filter(el=>!isSensitive(el)).slice(0,max-real.length):[];
    const elements=[...real.slice(0,max).map(describeElement),...pointer.map(el=>({...describeElement(el),pointer:true}))];
    const headings=collectAcrossOpenRoots("h1,h2,h3,[role='heading']",roots).filter(isVisible).slice(0,30).map(node=>(node.innerText||node.textContent||"").replace(/\s+/g," ").trim().slice(0,120)).filter(Boolean);
    // Phase 25: a hash route ("#/settings/billing") is where a single-page app is; its query part is left out (it often
    // holds values). Redacted with the rest of the snapshot.
    const hash=String(location.hash||""),route=/^#!?\//.test(hash)?hash.replace(/^#!?/,"").split("?")[0].slice(0,200):"";
    return {url:opts.includeUrl===false?undefined:location.origin+location.pathname,...(route&&opts.includeUrl!==false?{route}:{}),title:document.title||"",headings,modalOpen:!!modal,elements,capturedAt:Date.now()};
  }
  async function extractSnapshot(opts={}){
    const raw=extractRawSnapshot(opts),texts=[];
    if(raw.title)texts.push({key:"title",text:raw.title.slice(0,2000)});
    if(raw.url)texts.push({key:"url",text:raw.url.slice(0,2000)});
    if(raw.route)texts.push({key:"route",text:raw.route.slice(0,2000)});
    (raw.headings||[]).forEach((text,index)=>{if(text)texts.push({key:`heading:${index}`,text:text.slice(0,1000)});});
    raw.elements.forEach((element,index)=>{for(const field of ["text","accessibleName","label","value","placeholder","testId","item","dialogName"]){if(typeof element[field]==="string"&&element[field])texts.push({key:`${index}:${field}`,text:element[field].slice(0,2000)});}});
    let ner={status:"fallback_rules_only",code:"MODEL_NOT_INSTALLED",spans:{}};
    if(texts.length&&typeof opts.detectSensitive==="function")try{ner=await opts.detectSensitive(texts)||ner;}catch{ner={status:"fallback_rules_only",code:"LOCAL_DETECTOR_UNAVAILABLE",spans:{}};}
    const {snapshot,hits,verified}=window.Redactron.redactSnapshot(raw,ner?.status==="ready"?ner.spans:{},{literals:typeof opts.vault?.literals==="function"?opts.vault.literals():[]});
    const hitsByType={};for(const hit of hits)hitsByType[hit.type]=(hitsByType[hit.type]||0)+1;
    // Phase 28: during a guide whose goal names a value, keyed fingerprints of the values redacted in each control
    // (src/valueMatch.js). Never inside the snapshot; never the values.
    const valueDigests=typeof opts.valueKey==="string"&&typeof window.Redactron.snapshotValueDigests==="function"?window.Redactron.snapshotValueDigests(opts.valueKey,snapshot,hits):null;
    return {snapshot,hitCount:hits.length,hitsByType,verified,...(valueDigests?{valueDigests}:{}),nerStatus:ner?.status==="ready"?"ready":"fallback_rules_only",nerCode:ner?.code||"MODEL_NOT_INSTALLED"};
  }
  function resolveElement(rid){return registry.get(rid)||null;}
  window.Redactron=window.Redactron||{};window.Redactron.extractSnapshot=extractSnapshot;window.Redactron.resolveElement=resolveElement;
})();
