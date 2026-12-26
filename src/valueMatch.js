// Phase 28 (step 3): keyed value fingerprints, so a goal that names a sensitive value ("edit the payee GB82 …") can
// find the control that shows the same value without either value crossing between the page and the service worker.
//
// - The service worker draws a random 256-bit key per guide (only when the goal names a value) and sends it with
//   BEGIN_SESSION. It never sends a goal value or a goal fingerprint to the page.
// - During that guide the content script fingerprints the values it redacted in each snapshot's controls:
//   HMAC-SHA256(key, TYPE + NUL + normalized value), truncated to 128 bits, per control and field. Only the
//   fingerprints go to the worker, next to the snapshot, never inside it.
// - The worker fingerprints the goal's values with the same key and keeps, per control, only which goal placeholder
//   matched ([GOAL_IBAN_1] at r12). The fingerprints are dropped there and then.
// Only identifiers are fingerprinted (MATCHABLE); passwords, keys, tokens and dates of birth never are. HMAC is pure
// JavaScript because crypto.subtle is missing in content scripts on plain http:// pages (not a secure context).
(function(){
  const scope=typeof window!=="undefined"?window:globalThis;
  const K=new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
  function sha256(bytes){
    const length=bytes.length,padded=new Uint8Array(((length+9+63)>>6)<<6);padded.set(bytes);padded[length]=0x80;
    const view=new DataView(padded.buffer),bits=length*8;view.setUint32(padded.length-8,Math.floor(bits/0x100000000));view.setUint32(padded.length-4,bits>>>0);
    const h=new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]),w=new Uint32Array(64);
    const rotr=(x,n)=>(x>>>n)|(x<<(32-n));
    for(let offset=0;offset<padded.length;offset+=64){
      for(let i=0;i<16;i++)w[i]=view.getUint32(offset+i*4);
      for(let i=16;i<64;i++){const s0=rotr(w[i-15],7)^rotr(w[i-15],18)^(w[i-15]>>>3),s1=rotr(w[i-2],17)^rotr(w[i-2],19)^(w[i-2]>>>10);w[i]=(w[i-16]+s0+w[i-7]+s1)>>>0;}
      let [a,b,c,d,e,f,g,k]=h;
      for(let i=0;i<64;i++){const t1=(k+(rotr(e,6)^rotr(e,11)^rotr(e,25))+((e&f)^(~e&g))+K[i]+w[i])>>>0,t2=((rotr(a,2)^rotr(a,13)^rotr(a,22))+((a&b)^(a&c)^(b&c)))>>>0;k=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;}
      h[0]+=a;h[1]+=b;h[2]+=c;h[3]+=d;h[4]+=e;h[5]+=f;h[6]+=g;h[7]+=k;
    }
    const out=new Uint8Array(32),outView=new DataView(out.buffer);h.forEach((value,i)=>outView.setUint32(i*4,value));return out;
  }
  function hmacSha256(key,message){
    let block=key.length>64?sha256(key):key;const padded=new Uint8Array(64);padded.set(block);block=padded;
    const inner=new Uint8Array(64+message.length),outer=new Uint8Array(96);
    for(let i=0;i<64;i++){inner[i]=block[i]^0x36;outer[i]=block[i]^0x5c;}
    inner.set(message,64);outer.set(sha256(inner),64);return sha256(outer);
  }
  const hex=bytes=>[...bytes].map(b=>b.toString(16).padStart(2,"0")).join("");
  const KEY=/^[0-9a-f]{64}$/;
  // Identifiers a person names to find a record. Secrets are never fingerprinted.
  const MATCHABLE=new Set(["EMAIL","PHONE","IBAN","CREDIT_CARD","PAN","AADHAAR","SSN","NUMERIC_ID","IPV4","UUID"]);
  const SEPARATED=new Set(["PHONE","IBAN","CREDIT_CARD","PAN","AADHAAR","SSN","NUMERIC_ID"]);
  // One normalization for both sides: case never matters; spaces, dashes, dots and brackets do not for numbers.
  function normalizeValue(type,value){const text=String(value||"").normalize("NFKC").trim().toLowerCase();return SEPARATED.has(type)?text.replace(/[\s\-.()/]+/g,""):text;}
  function valueDigest(key,type,value){
    if(typeof key!=="string"||!KEY.test(key)||!MATCHABLE.has(type))return null;
    const normalized=normalizeValue(type,value);if(!normalized)return null;
    const keyBytes=new Uint8Array(32);for(let i=0;i<32;i++)keyBytes[i]=parseInt(key.slice(i*2,i*2+2),16);
    return hex(hmacSha256(keyBytes,new TextEncoder().encode(`${type}\u0000${normalized}`))).slice(0,32);
  }
  // Content side: fingerprints of the values redacted in each control, keyed by rid. Hits carry the element index and
  // field (src/redaction.js redactSnapshot). Bounded: 250 controls, 4 values per control and field.
  const FIELDS=new Set(["accessibleName","label","text","item","destination","dialogName","semanticDescriptor"]);
  function snapshotValueDigests(key,snapshot,hits){
    if(typeof key!=="string"||!KEY.test(key))return null;
    const out={},elements=snapshot?.elements||[];
    for(const hit of Array.isArray(hits)?hits:[]){
      const element=elements[hit?.element],rid=element?.rid;if(!rid||!/^r\d{1,8}$/.test(rid)||!FIELDS.has(hit.field)||!MATCHABLE.has(hit.type))continue;
      const list=out[rid]||(out[rid]=[]);if(list.length>=4*FIELDS.size||Object.keys(out).length>250)continue;
      const digest=valueDigest(key,hit.type,hit.original);if(digest&&!list.some(item=>item.digest===digest&&item.field===hit.field))list.push({field:hit.field,digest});
    }
    return out;
  }
  // Worker side: per control, the goal placeholders whose value it shows (and in which fields). Nothing else is kept.
  function matchValueDigests(pageDigests,goalDigests){
    const byDigest=new Map((Array.isArray(goalDigests)?goalDigests:[]).filter(item=>typeof item?.digest==="string"&&/^\[GOAL_[A-Z][A-Z0-9_]*_\d+\]$/.test(item.token||"")).map(item=>[item.digest,item.token]));
    const matches={};if(!byDigest.size||!pageDigests||typeof pageDigests!=="object")return matches;
    for(const [rid,list] of Object.entries(pageDigests)){if(!/^r\d{1,8}$/.test(rid)||!Array.isArray(list))continue;
      for(const item of list){const token=byDigest.get(item?.digest);if(!token||!FIELDS.has(item.field))continue;const found=matches[rid]||(matches[rid]=[]);if(!found.some(m=>m.token===token&&m.field===item.field))found.push({token,field:item.field});}}
    return matches;
  }
  function goalValueDigests(key,tokens){
    return (Array.isArray(tokens)?tokens:[]).map(item=>{const type=/^\[GOAL_([A-Z][A-Z0-9_]*?)_\d+\]$/.exec(item?.token||"")?.[1];const digest=type?valueDigest(key,type,item.original):null;return digest?{token:item.token,digest}:null;}).filter(Boolean);
  }
  scope.Redactron=scope.Redactron||{};
  Object.assign(scope.Redactron,{sha256,hmacSha256,normalizeValue,valueDigest,snapshotValueDigests,matchValueDigests,goalValueDigests,VALUE_MATCHABLE:MATCHABLE});
})();
