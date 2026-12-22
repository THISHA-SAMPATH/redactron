// Minimal raw Chrome DevTools Protocol client (browser-level, flattened sessions) used by
// verify-native-chrome.mjs to reach targets Playwright does not expose (action popup, side panel).
import { readFile } from "node:fs/promises";
export async function connectBrowser(profileDir){
  let text;for(let i=0;i<50;i++){try{text=await readFile(`${profileDir}/DevToolsActivePort`,"utf8");break;}catch{await new Promise(r=>setTimeout(r,100));}}
  const [port,wsPath]=text.trim().split(/\r?\n/);
  const ws=new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);await new Promise((res,rej)=>{ws.onopen=res;ws.onerror=rej;});
  let id=0;const waits=new Map(),listeners=[];
  ws.onmessage=ev=>{const m=JSON.parse(ev.data);if(m.id&&waits.has(m.id)){const w=waits.get(m.id);waits.delete(m.id);m.error?w.rej(new Error(JSON.stringify(m.error))):w.res(m.result);}else listeners.forEach(fn=>fn(m));};
  const send=(method,params={},sessionId)=>new Promise((res,rej)=>{const mid=++id;waits.set(mid,{res,rej});ws.send(JSON.stringify({id:mid,method,params,...(sessionId?{sessionId}:{})}));});
  return {send,on:fn=>listeners.push(fn),close:()=>ws.close(),
    async targets(){return (await send("Target.getTargets")).targetInfos;},
    async attach(targetId){const {sessionId}=await send("Target.attachToTarget",{targetId,flatten:true});await send("Runtime.enable",{},sessionId).catch(()=>{});return sessionId;},
    async evaluate(sessionId,expression){const r=await send("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true,userGesture:false},sessionId);if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;},
    // Trusted input: real mouse press/release at element centre.
    async clickSelector(sessionId,selector){const box=await this.evaluate(sessionId,`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,disabled:!!e.disabled};})()`);if(!box)throw new Error("no element "+selector);
      for(const type of ["mouseMoved","mousePressed","mouseReleased"])await send("Input.dispatchMouseEvent",{type,x:box.x,y:box.y,button:"left",clickCount:1},sessionId);return box;},
    async typeInto(sessionId,selector,text){await this.clickSelector(sessionId,selector);await send("Input.insertText",{text},sessionId);},
  };
}

// Phase 10: launch a browser binary over --remote-debugging-pipe (fd 3 in, fd 4 out, NUL-terminated JSON).
// Used by verify-worker-lifecycle.mjs, which must observe the extension service worker WITHOUT attaching a
// debugger to it (an attached debugger keeps an MV3 worker alive, so idle termination could never be seen).
// The pipe is also what Extensions.loadUnpacked requires in branded Chrome.
import { spawn } from "node:child_process";
export function launchPipe(executable, args) {
  const child = spawn(executable, ["--remote-debugging-pipe", ...args], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  const toBrowser = child.stdio[3], fromBrowser = child.stdio[4];
  let id = 0, buffer = "";
  const waits = new Map(), listeners = [];
  fromBrowser.on("data", chunk => {
    buffer += chunk.toString("utf8");
    let end;
    while ((end = buffer.indexOf("\0")) >= 0) {
      const m = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
      if (m.id && waits.has(m.id)) { const w = waits.get(m.id); waits.delete(m.id); m.error ? w.rej(new Error(JSON.stringify(m.error))) : w.res(m.result); }
      else listeners.forEach(fn => fn(m));
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const mid = ++id; waits.set(mid, { res, rej }); toBrowser.write(JSON.stringify({ id: mid, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0"); });
  const client = {
    child, send, on: fn => listeners.push(fn),
    async close() { try { await send("Browser.close"); } catch {} setTimeout(() => { try { child.kill(); } catch {} }, 3000); },
    async targets() { return (await send("Target.getTargets")).targetInfos; },
    async attach(targetId) { const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true }); await send("Runtime.enable", {}, sessionId).catch(() => {}); return sessionId; },
    async evaluate(sessionId, expression) { const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; },
    async clickSelector(sessionId, selector) {
      const box = await this.evaluate(sessionId, `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
      if (!box) throw new Error(`no element ${selector}`);
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 }, sessionId);
      return box;
    },
  };
  return client;
}
