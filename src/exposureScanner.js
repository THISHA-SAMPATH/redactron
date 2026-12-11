(function(){
  window.Redactron=window.Redactron||{};
  window.Redactron.findExposedStorage=function(storage,redactText){const findings=[];for(const area of ["localStorage","sessionStorage"]){const source=storage[area];if(!source)continue;for(let i=0;i<source.length;i++){const key=source.key(i),value=source.getItem(key)||"",result=redactText(`${key} ${value}`);if(result.hits?.length)findings.push({id:`${area}:${i}`,area,key,entityCounts:result.hits.reduce((counts,hit)=>(counts[hit.type]=(counts[hit.type]||0)+1,counts),{})});}}return findings;};
  window.Redactron.scrubExposedStorage=function(storage,entries){if(!Array.isArray(entries))return 0;let removed=0;for(const item of entries){if(!item||!["localStorage","sessionStorage"].includes(item.area)||typeof item.key!=="string")continue;const source=storage[item.area];if(source?.getItem(item.key)!==null){source.removeItem(item.key);removed++;}}return removed;};
})();
