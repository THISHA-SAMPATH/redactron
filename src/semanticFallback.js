import { leadingVerb } from "./goalParser.js";

const TOKEN=/[\p{L}\p{N}]+/gu;
function terms(text){return(String(text||"").toLocaleLowerCase().match(TOKEN)||[]);}
function grams(text){const value=`  ${String(text||"").toLocaleLowerCase().replace(/\s+/g," ")}  `;const result=[];for(let i=0;i<value.length-2;i++)result.push(value.slice(i,i+3));return result;}
function cosine(a,b){const dot=[...a.keys()].reduce((sum,key)=>sum+(a.get(key)||0)*(b.get(key)||0),0);const na=Math.sqrt([...a.values()].reduce((sum,n)=>sum+n*n,0)),nb=Math.sqrt([...b.values()].reduce((sum,n)=>sum+n*n,0));return na&&nb?dot/(na*nb):0;}
function vector(items,weights=null){const counts=new Map();for(const item of items)counts.set(item,(counts.get(item)||0)+1);if(!weights)return counts;for(const[key,count]of counts)counts.set(key,count*weights(key));return counts;}
// Phase 24: the same word, ignoring common endings ("booking"/"book", "settings"/"setting"), or one word inside the
// other written together ("signin"/"sign in"). Not a shared opening: "transactions" is not "Transfers", "cart" is not
// "cards".
const stem=word=>word.length>4?word.replace(/(?:ings|ing|ions|ion|ies|es|ed|s|y)$/u,""):word;
export function sharesWord(goalTerms,controlTerms){
  const goal=goalTerms.filter(word=>word.length>=3),control=controlTerms.filter(word=>word.length>=3);
  if(goal.some(g=>control.some(c=>g===c||stem(g)===stem(c)||(Math.min(g.length,c.length)>=4&&(g.startsWith(c)||c.startsWith(g))&&Math.abs(g.length-c.length)<=3))))return true;
  const joined=list=>list.join("");return joined(goalTerms).length>=4&&(control.some(c=>c.length>=6&&joined(goalTerms).includes(c))||goal.some(g=>g.length>=6&&joined(controlTerms).includes(g)));
}
export function scoreDescriptors(goal,descriptors){
  const gTerms=terms(goal),gGrams=grams(goal),corpus=descriptors.map(terms),docs=corpus.length+1;
  const df=new Map();for(const row of [gTerms,...corpus])for(const term of new Set(row))df.set(term,(df.get(term)||0)+1);
  const idf=term=>Math.log(1+docs/(1+(df.get(term)||0)));
  const goalWords=vector(gTerms,idf),goalChars=vector(gGrams);
  // Character similarity counts only when the control shares a word with the goal (Phase 24: held-out set v2).
  return descriptors.map((descriptor,index)=>Math.max(cosine(goalWords,vector(corpus[index],idf)),sharesWord(gTerms,corpus[index])?cosine(goalChars,vector(grams(descriptor))):0));
}
// Phase 26: a goal is typed only when its own verb is a typing verb (src/goalParser.js, the same reading as the task
// planner). Any typing word anywhere used to count, so "find the search page" typed "page". The value is what follows
// that verb ("search for X" types X).
export function inferModality(goal){
  const text=String(goal||"").trim(),verb=leadingVerb(text);
  const value=verb?.intent==="fill"?text.slice(verb.index+verb.word.length).trim():"";
  if(value)return{action:"fill",intent:/^search/i.test(verb.word)?"search":"text-entry",value:value.slice(0,500)};
  return{action:"click",value:undefined};
}
