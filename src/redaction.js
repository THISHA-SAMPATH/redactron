/* Local structured-data redaction. Candidate spans are selected on the original
 * string, then replaced from right to left so offsets never drift. */
(function () {
  const PATTERNS = [
    { type: "PRIVATE_KEY", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
    { type: "BEARER_TOKEN", regex: /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi },
    { type: "JWT", regex: /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g },
    { type: "AWS_ARN", regex: /\barn:aws:[a-zA-Z0-9-]+:[a-zA-Z0-9-]*:\d{0,12}:[^\s"'<>]+/g },
    { type: "AWS_ACCESS_KEY", regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
    { type: "GITHUB_TOKEN", regex: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g },
    { type: "VENDOR_SECRET_KEY", regex: /\b(?:sk|pk|rk)[-_](?:live|test|proj|ant)?[-_]?(?:api\d{0,2}[-_])?[A-Za-z0-9]{10,}(?:[-_][A-Za-z0-9]{4,})*\b/gi },
    { type: "GOOGLE_API_KEY", regex: /\bAIza[0-9A-Za-z_-]{35}\b/g },
    { type: "PAN", regex: /\b[A-Z]{5}[0-9]{4}[A-Z]\b/gi },
    { type: "AADHAAR", regex: /\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b/g, validate: verhoeffCheck },
    { type: "SSN", regex: /\b\d{3}-\d{2}-\d{4}\b/g },
    { type: "CREDIT_CARD", regex: /\b\d(?:[ -]?\d){12,18}\b/g, validate: luhnCheck },
    { type: "IBAN", regex: /\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/gi },
    { type: "AZURE_ID", regex: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi },
    { type: "EMAIL", regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
    { type: "IPV4", regex: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g },
    { type: "PHONE", regex: /(?:\+\d{1,3}[ .()-]?)?(?:\d[ .()-]?){9,13}\d/g, validate: (v) => v.replace(/\D/g, "").length >= 10 && v.replace(/\D/g, "").length <= 15 },
    { type: "UUID", regex: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi },
  ];
  const D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
  const P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
  function verhoeffCheck(raw) { const a=raw.replace(/\D/g, "").split("").reverse().map(Number); if(a.length!==12)return false; let c=0; for(let i=0;i<a.length;i++) c=D[c][P[i%8][a[i]]]; return c===0; }
  function luhnCheck(raw) { const d=raw.replace(/\D/g, ""); if(d.length<13||d.length>19)return false; let s=0,alt=false; for(let i=d.length-1;i>=0;i--){let n=+d[i];if(alt){n*=2;if(n>9)n-=9;}s+=n;alt=!alt;}return s%10===0; }
  function redactText(text, counters = {}) {
    if(typeof text!=="string"||!text)return {redacted:text,hits:[]};
    const candidates=[];
    PATTERNS.forEach((p, priority)=>{
      p.regex.lastIndex=0;
      for(const m of text.matchAll(p.regex)) if(!p.validate||p.validate(m[0])) candidates.push({start:m.index,end:m.index+m[0].length,original:m[0],type:p.type,priority});
    });
    candidates.sort((a,b)=>a.start-b.start||(b.end-b.start)-(a.end-a.start)||a.priority-b.priority);
    const chosen=[]; let end=-1;
    for(const c of candidates) if(c.start>=end){chosen.push(c);end=c.end;}
    const hits=chosen.map(c=>{counters[c.type]=(counters[c.type]||0)+1;return {...c,token:`[${c.type}_${counters[c.type]}]`};});
    let redacted=text;
    for(let i=hits.length-1;i>=0;i--){const h=hits[i];redacted=redacted.slice(0,h.start)+h.token+redacted.slice(h.end);}
    return {redacted,hits};
  }
  function redactSnapshot(snapshot) {
    const counters={}, allHits=[];
    const elements=snapshot.elements.map(el=>{const copy={...el};for(const field of ["text","label","value","placeholder"]){if(copy[field]){const r=redactText(copy[field],counters);copy[field]=r.redacted;allHits.push(...r.hits);}}return copy;});
    const title=snapshot.title?redactText(snapshot.title,counters):{redacted:snapshot.title,hits:[]};allHits.push(...title.hits);
    return {snapshot:{...snapshot,title:title.redacted,elements},hits:allHits};
  }
  window.Redactron=window.Redactron||{};window.Redactron.redactText=redactText;window.Redactron.redactSnapshot=redactSnapshot;
})();
