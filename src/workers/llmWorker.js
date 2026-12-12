import { env, pipeline } from "@huggingface/transformers";
import { createLocalOnlyFetch, createAllowlistedArtifactFetch, installLocalXhrGuard, blockNetworkChannels } from "../localNetworkGuard.js";

// Transformers.js defaults ONNX WASM assets to a jsDelivr CDN URL in
// dedicated workers. Pin them to the matching packaged extension assets.
env.backends.onnx.wasm.wasmPaths=new URL("./",import.meta.url).href;
const nativeFetch=globalThis.fetch.bind(globalThis);
const DB_NAME="redactron-semantic-model-v1", STORE="artifacts";
let extensionOrigin=null, extractor=null, initialization=null, setupStage="IDLE", status={ready:false,code:"LOCAL_MODEL_NOT_INSTALLED"};
let modelConfig=null;

/* Hugging Face's streamed Xet responses can omit Content-Length. Transformers.js
 * handles this by growing its buffer as chunks arrive; suppress only that expected
 * warning so it is not misreported by Chrome as a worker error. */
const CONTENT_LENGTH_WARNING="Unable to determine content-length from response headers. Will expand buffer when needed.";
const nativeWarn=console.warn.bind(console);
console.warn=(...args)=>{if(args[0]===CONTENT_LENGTH_WARNING)return;nativeWarn(...args);};

self.onmessage=async event=>{
  const {id,type,extensionRoot,payload}=event.data||{};
  try {
    if(type==="STATUS"){
      if(extractor)status={ready:true,code:"LOCAL_SEMANTIC_MODEL_READY"};
      else status=await cachedStatus(extensionRoot);
      self.postMessage({id,...status});return;
    }
    if(type==="DOWNLOAD"){
      status=await initialize(extensionRoot,true);
      self.postMessage({id,...status});return;
    }
    if(type==="RANK_CANDIDATES"){
      if(!extractor)throw new Error("LOCAL_MODEL_NOT_INSTALLED");
      const result=await rank(payload);
      self.postMessage({id,ready:true,scores:result});return;
    }
    throw new Error("UNKNOWN_LOCAL_MODEL_OPERATION");
  }catch(error){
    status={ready:false,code:diagnostic(error)};
    self.postMessage({id,...status});
  }finally{restoreLocalNetwork();}
};

async function cachedStatus(rootUrl){
  try{
    await configure(extensionRootFrom(rootUrl));
    const manifest=await readManifest(rootUrl);modelConfig=manifest;
    if(!await hasVerifiedModel(manifest))return{ready:false,code:"LOCAL_MODEL_NOT_INSTALLED"};
    return initialize(rootUrl,false);
  }catch(error){return{ready:false,code:diagnostic(error)};}
}
async function initialize(rootUrl,userDownload){
  if(initialization)return initialization;
  initialization=initializeOnce(rootUrl,userDownload).finally(()=>initialization=null);
  return initialization;
}
async function initializeOnce(rootUrl,userDownload){
  setupStage="MODEL_MANIFEST";
  const root=extensionRootFrom(rootUrl);await configure(root);
  const config=await readManifest(rootUrl);modelConfig=config;
  env.customCache=indexedDbCache(config);
  if(userDownload&&config.requiresUserDownload!==true)throw new Error("DOWNLOAD_NOT_AUTHORIZED");
  setupStage="INDEXEDDB_CACHE_CHECK";
  const verified=await hasVerifiedModel(config);
  if(!verified&&!userDownload)return{ready:false,code:"LOCAL_MODEL_NOT_INSTALLED"};
  env.allowRemoteModels=!!userDownload;
  env.allowLocalModels=true;
  env.useFS=false;env.useFSCache=false;env.useBrowserCache=false;
  env.useCustomCache=true;env.customCache=indexedDbCache(config);
  const localFetch=createLocalOnlyFetch(nativeFetch,root.origin);
  env.fetch=userDownload?createModelDownloadFetch(nativeFetch,config,root.origin):localFetch;
  globalThis.fetch=env.fetch;
  installLocalXhrGuard(globalThis.XMLHttpRequest,root.origin);
  if(!blockNetworkChannels(globalThis))throw new Error("NETWORK_GUARD_UNAVAILABLE");
  try{
    setupStage=userDownload?"MODEL_DOWNLOAD_OR_LOAD":"LOCAL_MODEL_LOAD";
    extractor=await pipeline("feature-extraction",config.modelId,{revision:config.revision,device:"wasm",dtype:"q8",local_files_only:!userDownload,progress_callback:report=>self.postMessage({type:"PROGRESS",progress:sanitizeProgress(report)})});
    setupStage="MODEL_INTEGRITY_CHECK";
    const modelVerified=await hasVerifiedModel(config);
    if(!modelVerified){extractor=null;throw new Error("MODEL_INTEGRITY_FAILED");}
    setupStage="READY";
    return{ready:true,code:"LOCAL_SEMANTIC_MODEL_READY"};
  }finally{restoreLocalNetwork();}
}
function extensionRootFrom(value){const root=new URL(value);if(root.protocol!=="chrome-extension:"||root.origin!==location.origin)throw new Error("INVALID_EXTENSION_ROOT");extensionOrigin=root.origin;return root;}
async function configure(root){
  env.allowRemoteModels=false;env.allowLocalModels=true;env.useFS=false;env.useFSCache=false;env.useBrowserCache=false;env.useCustomCache=true;
  env.customCache=indexedDbCache(modelConfig||{});env.fetch=createLocalOnlyFetch(nativeFetch,root.origin);
  globalThis.fetch=env.fetch;installLocalXhrGuard(globalThis.XMLHttpRequest,root.origin);
  if(!blockNetworkChannels(globalThis))throw new Error("NETWORK_GUARD_UNAVAILABLE");
}
async function readManifest(rootUrl){
  const root=extensionRootFrom(rootUrl),response=await nativeFetch(new URL("models/llm-manifest.json",root));
  if(!response.ok)throw new Error("LOCAL_MANIFEST_UNAVAILABLE");
  const config=await response.json();
  if(config.runtime!=="transformers.js-wasm"||config.modelId!=="Xenova/all-MiniLM-L6-v2"||config.task!=="feature-extraction"||config.device!=="wasm"||config.artifact!=="onnx/model_quantized.onnx"||config.dtype!=="q8"||config.cacheBackend!=="indexeddb"||config.requiresUserDownload!==true||!/^\w{40}$/.test(config.revision||"")||!/^([a-f0-9]{64})$/.test(config.sha256||""))throw new Error("INVALID_MODEL_CONFIG");
  return config;
}
function artifactUrl(config){return`https://huggingface.co/${config.modelId}/resolve/${config.revision}/onnx/model_quantized.onnx`;}
function createModelDownloadFetch(fetchImpl,config,extensionOrigin){
  const remote= createAllowlistedArtifactFetch(fetchImpl,[{origin:"https://huggingface.co",pathPrefix:`/${config.modelId}/resolve/${config.revision}/`},{hostnameSuffix:"hf.co"}]);
  return(input,init)=>{
    try{const value=typeof input==="string"||input instanceof URL?input.toString():input.url;const url=new URL(value,`${extensionOrigin}/`);if(url.origin===extensionOrigin)return fetchImpl(input,init);}catch{}
    return remote(input,init);
  };
}
function indexedDbCache(config){
  const modelUrl=config.modelId&&config.revision?artifactUrl(config):"";
  return{
    async match(request){const key=typeof request==="string"?request:request.url;const record=await dbRequest("readonly",store=>store.get(key));return record?new Response(record.bytes,{status:record.status||200,headers:record.headers||{}}):undefined;},
    async put(request,response,progress){
      const key=typeof request==="string"?request:request.url;
      const bytes=await response.clone().arrayBuffer();
      if(modelUrl&&key===modelUrl){if(bytes.byteLength>Number(config.artifactSizeBytes)+1048576)throw new Error("MODEL_ARTIFACT_TOO_LARGE");const digest=await crypto.subtle.digest("SHA-256",bytes);if(toHex(digest)!==config.sha256)throw new Error("MODEL_INTEGRITY_FAILED");}
      else if(bytes.byteLength>5242880)throw new Error("MODEL_METADATA_TOO_LARGE");
      const headers={};response.headers.forEach((value,name)=>headers[name]=value);
      await dbRequest("readwrite",store=>store.put({url:key,bytes,status:response.status,headers}));
      progress?.({progress:100,loaded:bytes.byteLength,total:bytes.byteLength});
    }
  };
}
async function hasVerifiedModel(config){
  const url=artifactUrl(config),record=await dbRequest("readonly",store=>store.get(url));
  if(!record?.bytes)return false;
  const digest=await crypto.subtle.digest("SHA-256",record.bytes);
  if(toHex(digest)!==config.sha256){await dbRequest("readwrite",store=>store.delete(url));return false;}
  return true;
}
function dbRequest(mode,operation){return new Promise((resolve,reject)=>{
  const open=indexedDB.open(DB_NAME,1);
  open.onupgradeneeded=()=>{if(!open.result.objectStoreNames.contains(STORE))open.result.createObjectStore(STORE,{keyPath:"url"});};
  open.onerror=()=>reject(new Error("INDEXEDDB_UNAVAILABLE"));
  open.onsuccess=()=>{const db=open.result,tx=db.transaction(STORE,mode),request=operation(tx.objectStore(STORE));request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error||new Error("INDEXEDDB_ERROR"));tx.oncomplete=()=>db.close();tx.onerror=()=>reject(tx.error||new Error("INDEXEDDB_ERROR"));};
});}
async function rank(payload){
  const goal=String(payload?.goal||"").slice(0,1200),candidates=Array.isArray(payload?.candidates)?payload.candidates.slice(0,250):[];
  if(!goal||candidates.some(item=>!/^r\d{1,8}$/.test(item?.rid||"")||typeof item.descriptor!=="string"||item.descriptor.length>500))throw new Error("INVALID_RANK_REQUEST");
  const vectors=await extractor([goal,...candidates.map(item=>item.descriptor)],{pooling:"mean",normalize:true});
  const data=vectors.data,dims=vectors.dims,width=dims[dims.length-1];
  return candidates.map((item,index)=>({rid:item.rid,score:cosineFromNormalized(data,0,index+1,width)}));
}
function cosineFromNormalized(data,a,b,width){let sum=0;for(let i=0;i<width;i++)sum+=data[a*width+i]*data[b*width+i];return Number(sum.toFixed(6));}
function toHex(buffer){return[...new Uint8Array(buffer)].map(value=>value.toString(16).padStart(2,"0")).join("");}
function restoreLocalNetwork(){if(!extensionOrigin)return;env.allowRemoteModels=false;env.fetch=createLocalOnlyFetch(nativeFetch,extensionOrigin);globalThis.fetch=env.fetch;}
function sanitizeProgress(report){const progress=Number(report?.progress);return{text:String(report?.file||report?.status||"Preparing local semantic model").slice(0,100),progress:Number.isFinite(progress)?Math.max(0,Math.min(1,progress>1?progress/100:progress)):0};}
function diagnostic(error){
  const message=String(error?.message||"");
  if(/MODEL_INTEGRITY_FAILED/.test(message))return"MODEL_INTEGRITY_FAILED";
  if(/MODEL_ARTIFACT_TOO_LARGE/.test(message))return"MODEL_ARTIFACT_SIZE_INVALID";
  if(/MODEL_METADATA_TOO_LARGE/.test(message))return"MODEL_METADATA_SIZE_INVALID";
  if(/QuotaExceededError|quota/i.test(`${error?.name||""} ${message}`))return"INDEXEDDB_QUOTA_EXCEEDED";
  if(/INDEXEDDB|DataError|InvalidStateError|NotFoundError/i.test(`${error?.name||""} ${message}`))return"INDEXEDDB_CACHE_FAILED";
  const blocked=message.match(/BLOCKED_DOWNLOAD_URL:\s*([a-z0-9.-]+)/i);if(blocked)return`BLOCKED_DOWNLOAD_URL_${blocked[1].toUpperCase().replace(/[^A-Z0-9]/g,"_")}`;
  if(/NETWORK_GUARD_UNAVAILABLE/.test(message))return"NETWORK_GUARD_UNAVAILABLE";
  if(/LOCAL_MODEL_NOT_INSTALLED/.test(message))return"LOCAL_MODEL_NOT_INSTALLED";
  if(/WebAssembly|\bwasm\b|instantiate|compile/i.test(message))return"LOCAL_WASM_INIT_FAILED";
  if(/onnx|inference session|protobuf|tensor/i.test(message))return"ONNX_MODEL_LOAD_FAILED";
  if(/fetch|network|HTTP|status code|404|403|Failed to load/i.test(message))return"MODEL_ARTIFACT_FETCH_FAILED";
  if(/INVALID_MODEL_CONFIG/.test(message))return"INVALID_MODEL_MANIFEST";
  if(/INVALID_EXTENSION_ROOT|LOCAL_MANIFEST_UNAVAILABLE/.test(message))return"LOCAL_EXTENSION_ASSET_MISSING";
  if(setupStage==="MODEL_MANIFEST")return"LOCAL_EXTENSION_ASSET_MISSING";
  if(setupStage==="INDEXEDDB_CACHE_CHECK"||setupStage==="MODEL_INTEGRITY_CHECK")return"INDEXEDDB_CACHE_FAILED";
  if(setupStage==="MODEL_DOWNLOAD_OR_LOAD")return"MODEL_DOWNLOAD_OR_LOAD_FAILED";
  if(setupStage==="LOCAL_MODEL_LOAD")return"LOCAL_ONNX_LOAD_FAILED";
  return"LOCAL_SEMANTIC_MODEL_ERROR";
}
