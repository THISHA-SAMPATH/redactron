const TOKEN=/[\p{L}\p{N}]+/gu;
function terms(text){return(String(text||"").toLocaleLowerCase().match(TOKEN)||[]);}
function grams(text){const value=`  ${String(text||"").toLocaleLowerCase().replace(/\s+/g," ")}  `;const result=[];for(let i=0;i<value.length-2;i++)result.push(value.slice(i,i+3));return result;}
function cosine(a,b){const dot=[...a.keys()].reduce((sum,key)=>sum+(a.get(key)||0)*(b.get(key)||0),0);const na=Math.sqrt([...a.values()].reduce((sum,n)=>sum+n*n,0)),nb=Math.sqrt([...b.values()].reduce((sum,n)=>sum+n*n,0));return na&&nb?dot/(na*nb):0;}
function vector(items,weights=null){const counts=new Map();for(const item of items)counts.set(item,(counts.get(item)||0)+1);if(!weights)return counts;for(const[key,count]of counts)counts.set(key,count*weights(key));return counts;}
export function scoreDescriptors(goal,descriptors){
  const gTerms=terms(goal),gGrams=grams(goal),corpus=descriptors.map(terms),docs=corpus.length+1;
  const df=new Map();for(const row of [gTerms,...corpus])for(const term of new Set(row))df.set(term,(df.get(term)||0)+1);
  const idf=term=>Math.log(1+docs/(1+(df.get(term)||0)));
  const goalWords=vector(gTerms,idf),goalChars=vector(gGrams);
  return descriptors.map((descriptor,index)=>Math.max(cosine(goalWords,vector(corpus[index],idf)),cosine(goalChars,vector(grams(descriptor)))));
}
export function inferModality(goal){
  const text=String(goal||"").trim();
  const entry=text.match(/\b(search|type|enter|fill|write|input)\s+(.+)$/i);
  if(entry&&entry[2].trim())return{action:"fill",intent:entry[1].toLocaleLowerCase()==="search"?"search":"text-entry",value:entry[2].trim().slice(0,500)};
  return{action:"click",value:undefined};
}
