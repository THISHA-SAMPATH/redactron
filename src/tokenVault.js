(function(){
  window.Redactron=window.Redactron||{};
  window.Redactron.createTokenVault=function(){const values=new Map();return{remember(hits=[]){for(const hit of hits)if(hit?.token&&typeof hit.original==="string")values.set(hit.token,hit.original);},hydrate(text){return typeof text==="string"?text.replace(/\[[A-Z][A-Z0-9_]*_\d+\]/g,token=>values.get(token)??token):text;},wipe(){values.clear();},get size(){return values.size;}};};
})();
