(function(){
  window.Redactron=window.Redactron||{};
  // Phase 5: the content script keeps NO page originals and NO goal-token mappings.
  // Page placeholders in snapshots are one-way: nothing in the extension can turn them back
  // into page values, so a fill can never copy a page secret (no confused-deputy restoration,
  // no wrong-value restoration after page tokens are renumbered by a later snapshot).
  //
  // The only originals held here are protected literals: goal values the user approved filling
  // into this page, which the page now contains. They are used ONLY to keep those values
  // redacted in later snapshots of the same session. They are never used to hydrate, approve
  // or authorize anything, and are wiped when the session ends, the document unloads, or the
  // service worker is lost. They arrive only from the service worker (never from the page).
  const MAX_LITERALS=20,TYPE=/^[A-Z][A-Z0-9_]{0,30}$/;
  window.Redactron.createTokenVault=function(){const literals=new Map();return{
    protectLiterals(list=[]){let added=0;for(const item of Array.isArray(list)?list.slice(0,MAX_LITERALS):[]){if(literals.size>=MAX_LITERALS)break;if(typeof item?.value==="string"&&item.value.length>=4&&item.value.length<=500&&typeof item.type==="string"&&TYPE.test(item.type)){const key=item.value.toLowerCase();if(!literals.has(key)){literals.set(key,{value:item.value,type:item.type});added++;}}}return added;},
    literals(){return [...literals.values()].map(item=>({...item}));},
    wipe(){literals.clear();},
    get size(){return literals.size;}};};
})();
