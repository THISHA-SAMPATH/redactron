(function(){
  window.Redactron=window.Redactron||{};
  window.Redactron.createTokenVault=function(){const goalValues=new Map(),pageValues=new Map(),literals=new Map();function add(target,hits=[]){for(const hit of hits)if(hit?.token&&typeof hit.original==="string")target.set(hit.token,hit.original);}return{remember(hits=[],scope="goal"){add(scope==="page"?pageValues:goalValues,hits);},replacePageValues(hits=[]){pageValues.clear();add(pageValues,hits);},clearPageValues(){pageValues.clear();},
    // Goal secrets hydrated into an approved fill: kept redacted in later snapshots until the session ends.
    protectLiterals(list=[]){for(const item of Array.isArray(list)?list.slice(0,20):[])if(typeof item?.value==="string"&&item.value.length>=4&&item.value.length<=500&&typeof item.type==="string"&&/^[A-Z][A-Z0-9_]{0,30}$/.test(item.type))literals.set(item.value.toLowerCase(),{value:item.value,type:item.type});},
    literals(){return [...literals.values()];},hydrate(text){return typeof text==="string"?text.replace(/\[[A-Z][A-Z0-9_]*_\d+\]/g,token=>pageValues.get(token)??goalValues.get(token)??token):text;},wipe(){goalValues.clear();pageValues.clear();literals.clear();},get size(){return goalValues.size+pageValues.size;}};};
})();
