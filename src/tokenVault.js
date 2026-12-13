(function(){
  window.Redactron=window.Redactron||{};
  window.Redactron.createTokenVault=function(){const goalValues=new Map(),pageValues=new Map();function add(target,hits=[]){for(const hit of hits)if(hit?.token&&typeof hit.original==="string")target.set(hit.token,hit.original);}return{remember(hits=[],scope="goal"){add(scope==="page"?pageValues:goalValues,hits);},replacePageValues(hits=[]){pageValues.clear();add(pageValues,hits);},clearPageValues(){pageValues.clear();},hydrate(text){return typeof text==="string"?text.replace(/\[[A-Z][A-Z0-9_]*_\d+\]/g,token=>pageValues.get(token)??goalValues.get(token)??token):text;},wipe(){goalValues.clear();pageValues.clear();},get size(){return goalValues.size+pageValues.size;}};};
})();
