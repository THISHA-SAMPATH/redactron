/* Hybrid redaction: deterministic structured recognizers always run locally;
 * optional NER spans are accepted only from the verified local ONNX worker.
 *
 * Single source of truth for rule-based detection. Loaded as a classic content
 * script (scope = window) and imported for side effects by the service worker
 * (scope = globalThis), so page snapshots and user goals use identical rules. */
(function () {
  const scope = typeof window !== "undefined" ? window : globalThis;
  const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
  const PATTERNS = [
    { type: "PRIVATE_KEY", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
    // Phase 15: the credential must be at least 16 characters, so prose ("the bearer of this letter") is not a token.
    { type: "BEARER_TOKEN", regex: /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi },
    { type: "JWT", regex: /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g },
    { type: "AWS_ARN", regex: /\barn:aws:[a-zA-Z0-9-]+:[a-zA-Z0-9-]*:\d{0,12}:[^\s"'<>]+/g },
    { type: "AWS_ACCESS_KEY", regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
    { type: "GITHUB_TOKEN", regex: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g },
    { type: "VENDOR_SECRET_KEY", regex: /\b(?:sk|pk|rk)[-_](?:live|test|proj|ant)?[-_]?(?:api\d{0,2}[-_])?[A-Za-z0-9]{10,}(?:[-_][A-Za-z0-9]{4,})*\b/gi },
    { type: "GOOGLE_API_KEY", regex: /\bAIza[0-9A-Za-z_-]{35}\b/g },
    // PAN: upper case as issued, or any case right after a "PAN" keyword. The "goal" profile (user
    // goals and every worker-side sink) also accepts any case when the 4th character is a valid PAN
    // holder-type code. Page text stays strict: case-insensitive matching flagged booking codes.
    { type: "PAN", regex: /\b[A-Za-z]{5}[0-9]{4}[A-Za-z]\b/g, validate: panCheck },
    { type: "AADHAAR", regex: /\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b/g, validate: verhoeffCheck },
    // Phase 17: also "123 - 45 - 6789" (the same spacing on both sides of both hyphens; a backreference keeps it consistent).
    { type: "SSN", regex: /\b\d{3}( ?)-\1\d{2}\1-\1\d{4}\b/g },
    // Phase 17: a card number may be wrapped onto a second line ("5369 6146\n9288 0497"); still 13–19 digits and Luhn-checked.
    { type: "CREDIT_CARD", regex: /\b\d(?:(?:[ -]|\r?\n)?\d){12,18}\b/g, validate: luhnCheck },
    // IBAN: any case, compact or in groups of 4, and only if the ISO 13616 country length and
    // ISO 7064 mod-97 checksum both hold (part numbers and booking codes rarely pass).
    { type: "IBAN", regex: /\b[A-Za-z]{2}\d{2}(?: ?[A-Za-z0-9]{4}){2,7}(?: ?[A-Za-z0-9]{1,4})?\b/g, validate: ibanCheck },
    // Phase 15: was labelled AZURE_ID, but it matches every UUID (Azure or not); same position and regex, honest label.
    { type: "UUID", regex: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi },
    { type: "EMAIL", regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
    { type: "IPV4", regex: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g },
    // PHONE: whole tokens only (not inside IBANs, ISBNs, timestamps, tracking or version numbers), then phoneCheck.
    { type: "PHONE", regex: /(?<![\w.\/:+-])(?:\+\d{1,3}[ .-]?)?(?:\(\d{1,5}\)[ .-]?)?\d{1,5}(?:[ .-]?\d{1,5}){1,6}(?![\w\/:]|[.-]\d)/g, validate: phoneCheck },
    // Digit-by-digit spelling ("9 8 4 5 0 1 2 3 4 5", "9-8-4-...", optional +country code): every
    // group one digit, one separator kind throughout, 10–15 digits, same reference-number context check.
    { type: "PHONE", regex: /(?<![\w.\/:+-])(?:\+\d{1,3}[ -])?\d(?:[ -]\d){9,14}(?![\w\/:]|[.-]\d|[ -]\d)/g, validate: spacedPhoneCheck },
    // Keyword-context rules: only the value after an explicit keyword is redacted; bare dates and
    // words are left alone. DOB must be a real calendar date with a year from 1900 to this year.
    { type: "DATE_OF_BIRTH", regex: new RegExp(`(?<=\\b(?:dob|d\\.o\\.b\\.?|date of birth|birth[ -]?date|birthday|born)\\W{0,3}(?:(?:is|was|on|of)\\W{1,3}){0,2})(?:\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{4}|\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}\\.?,?\\s+\\d{4}|${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4})\\b`, "gi"), validate: dobCheck },
    // PASSWORD: value after password/passwd/pwd/passphrase/passcode with ":", "=", "is", "was" or a
    // space; 6–64 characters, at least one non-letter, no trailing sentence punctuation.
    { type: "PASSWORD", regex: /(?<=\b(?:pass(?:word|wd|phrase|code)|pwd)(?:\s*[:=]\s*|\s+(?:(?:is|was)\s+)?))[^\s"'<>()[\]{}]{5,63}[^\s"'<>()[\]{}.,;:]/gi, validate: passwordCheck },
    { type: "NUMERIC_ID", regex: /\b\d{16,19}\b/g },
  ];
  const NER_TYPES = new Set(["PERSON", "ORG", "LOC", "ADDRESS", "ID_NUM", "EMAIL", "PHONE", "SECRET"]);
  const D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
  const P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
  function verhoeffCheck(raw) { const digits=raw.replace(/\D/g, "").split("").reverse().map(Number); if(digits.length!==12)return false; let c=0;for(let i=0;i<digits.length;i++)c=D[c][P[i%8][digits[i]]];return c===0; }
  const IBAN_LENGTHS={AD:24,AE:23,AL:28,AT:20,AZ:28,BA:20,BE:16,BG:22,BH:22,BR:29,CH:21,CR:22,CY:28,CZ:24,DE:22,DK:18,DO:28,EE:20,EG:29,ES:24,FI:18,FO:18,FR:27,GB:22,GE:22,GI:23,GL:18,GR:27,GT:28,HR:21,HU:28,IE:22,IL:23,IQ:23,IS:26,IT:27,JO:30,KW:30,KZ:20,LB:28,LC:32,LI:21,LT:20,LU:20,LV:21,MC:27,MD:24,ME:22,MK:19,MR:27,MT:31,MU:30,NL:18,NO:15,PK:24,PL:28,PS:29,PT:25,QA:29,RO:24,RS:22,SA:24,SC:31,SE:24,SI:19,SK:24,SM:27,TN:24,TR:26,UA:29,VA:22,VG:24,XK:20};
  function ibanCheck(raw) { const s=raw.replace(/ /g,"");if(IBAN_LENGTHS[s.slice(0,2).toUpperCase()]!==s.length)return false;let m=0;for(const ch of (s.slice(4)+s.slice(0,4)).toUpperCase()){const v=ch>="A"?String(ch.charCodeAt(0)-55):ch;for(const d of v)m=(m*10+(+d))%97;}return m===1; }
  // 10–15 digits; unseparated runs must look like a national/international number (10 digits, 0+10, 91+10,
  // or "+" prefixed); separated numbers may not contain ISBN-style single-digit groups;
  // and a reference-number keyword immediately before the value (order/invoice/tracking/ts=...) rejects it.
  const PHONE_NEGATIVE_CONTEXT=/(?:order|invoice|tracking|awb|consignment|shipment|isbn|ref(?:erence)?|pnr|ticket|ts|timestamp|created_at|id)\s*(?:no\.?|number|#|id)?\s*[:#=]?\s*$/i;
  function phoneCheck(raw,text="",index=0) {
    const digits=raw.replace(/\D/g,"");if(digits.length<10||digits.length>15)return false;
    const groups=raw.replace(/^\+/,"").split(/[ .()-]+/).filter(Boolean);
    if(groups.length===1&&!raw.startsWith("+")&&!(digits.length===10||(digits.length===11&&digits[0]==="0")||(digits.length===12&&digits.startsWith("91"))))return false;
    // A one-digit area code is allowed only right after an explicit +country code (+33 1 ..., +61 2 ...).
    if(groups.some((group,i)=>group.length===1&&!(i===0&&groups.length>1)&&!(i===1&&raw.startsWith("+"))))return false;
    return !PHONE_NEGATIVE_CONTEXT.test(text.slice(Math.max(0,index-24),index));
  }
  function spacedPhoneCheck(raw,text="",index=0) {
    const body=raw.replace(/^\+\d{1,3}[ -]/,""),separators=new Set(body.match(/[ -]/g)),digits=raw.replace(/\D/g,"");
    return separators.size===1&&digits.length>=10&&digits.length<=15&&!PHONE_NEGATIVE_CONTEXT.test(text.slice(Math.max(0,index-24),index));
  }
  const PAN_KEYWORD=/\b(?:pan|permanent account (?:number|no\.?))\b[^\n]{0,16}$/i;
  function panCheck(raw,text="",index=0,profile="page") {
    if(/^[A-Z]{5}\d{4}[A-Z]$/.test(raw))return true;
    if(PAN_KEYWORD.test(text.slice(Math.max(0,index-32),index)))return true;
    return profile==="goal"&&/^[a-z]{3}[abcfghjlpt]/i.test(raw);
  }
  const MONTH_INDEX={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
  function dobCheck(raw) {
    const validDay=(y,m,d)=>y>=1900&&y<=new Date().getFullYear()&&m>=1&&m<=12&&d>=1&&d<=new Date(Date.UTC(y,m,0)).getUTCDate();
    let m=raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);if(m)return validDay(+m[1],+m[2],+m[3]);
    m=raw.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);if(m)return validDay(+m[3],+m[2],+m[1])||validDay(+m[3],+m[1],+m[2]);
    const year=+raw.match(/\d{4}$/)[0],month=MONTH_INDEX[raw.match(/[a-z]{3}/i)[0].toLowerCase()],day=+raw.match(/\d{1,2}(?=\D)/)[0];
    return validDay(year,month,day);
  }
  function passwordCheck(raw) { return /[^A-Za-z]/.test(raw); }
  function luhnCheck(raw) { const digits=raw.replace(/\D/g, "");if(digits.length<13||digits.length>19)return false;let sum=0,alt=false;for(let i=digits.length-1;i>=0;i--){let n=+digits[i];if(alt){n*=2;if(n>9)n-=9;}sum+=n;alt=!alt;}return sum%10===0; }

  // options.profile: "page" (default) or "goal". options.literals: [{value,type}] exact values to
  // always redact (goal secrets hydrated into an approved fill, so they stay redacted when they
  // reappear in later page snapshots even if the page profile would not recognise them).
  function literalSpans(text,literals) {
    const spans=[];
    for(const literal of Array.isArray(literals)?literals:[]){
      const value=typeof literal?.value==="string"?literal.value:"",type=typeof literal?.type==="string"&&/^[A-Z][A-Z0-9_]{0,30}$/.test(literal.type)?literal.type:"SECRET";
      if(value.length<4)continue;
      const haystack=text.toLowerCase(),needle=value.toLowerCase();
      for(let at=haystack.indexOf(needle);at!==-1;at=haystack.indexOf(needle,at+needle.length))spans.push({start:at,end:at+value.length,type,source:"rule",priority:1,score:1,original:text.slice(at,at+value.length)});
    }
    return spans;
  }
  function collectRuleSpans(text,options={}) {
    const spans=literalSpans(text,options.literals),profile=options.profile==="goal"?"goal":"page";
    for(const pattern of PATTERNS){pattern.regex.lastIndex=0;for(const match of text.matchAll(pattern.regex)){if(pattern.validate&&!pattern.validate(match[0],text,match.index,profile))continue;spans.push({start:match.index,end:match.index+match[0].length,type:pattern.type,source:"rule",priority:1,score:1,original:match[0]});}}
    return spans;
  }

  function mergeSpans(ruleSpans, nerSpans=[], textLength=Infinity) {
    const candidates=[...(ruleSpans||[]),...(nerSpans||[]).map(span=>{
      const [start,end,type,score]=Array.isArray(span)?span:[span.start,span.end,span.type,span.score];
      return {start,end,type,score,source:"ner",priority:2};
    })].filter(span=>Number.isInteger(span.start)&&Number.isInteger(span.end)&&span.start>=0&&span.end>span.start&&span.end<=textLength&&typeof span.type==="string"&&(span.source==="rule"||NER_TYPES.has(span.type)));
    candidates.sort((a,b)=>a.start-b.start||a.priority-b.priority||(b.end-b.start)-(a.end-a.start)||(b.score||0)-(a.score||0)||a.type.localeCompare(b.type));
    const groups=[];
    for(const span of candidates){
      const group=groups[groups.length-1];
      if(group&&span.start<group.end){group.end=Math.max(group.end,span.end);group.members.push(span);}
      else groups.push({start:span.start,end:span.end,members:[span]});
    }
    return groups.map(group=>{
      group.members.sort((a,b)=>a.priority-b.priority||(b.score||0)-(a.score||0)||(b.end-b.start)-(a.end-a.start)||a.type.localeCompare(b.type));
      const winner=group.members[0];
      return {start:group.start,end:group.end,type:winner.type,source:winner.source,priority:winner.priority,score:winner.score||1,original:undefined};
    });
  }

  function verifyRedaction(text,options={}) {
    const residual=collectRuleSpans(text,options);
    return {ok:residual.length===0,residualCount:residual.length};
  }

  function redactText(text,counters={},nerSpans=[],options={}) {
    const namespace=typeof options?.namespace==="string"&&/^[A-Z]*_?$/.test(options.namespace)?options.namespace:"";
    if(typeof text!=="string"||!text)return {redacted:text,hits:[],verified:true};
    const ruleOptions={profile:options?.profile,literals:options?.literals};
    const rules=collectRuleSpans(text,ruleOptions);
    const spans=mergeSpans(rules,nerSpans,text.length);
    const hits=spans.map(span=>{
      counters[span.type]=(counters[span.type]||0)+1;
      return {...span,token:`[${namespace}${span.type}_${counters[span.type]}]`,original:text.slice(span.start,span.end)};
    });
    let redacted=text;
    for(let i=hits.length-1;i>=0;i--){const hit=hits[i];redacted=redacted.slice(0,hit.start)+hit.token+redacted.slice(hit.end);}
    let verified=verifyRedaction(redacted,ruleOptions).ok;
    if(!verified){redacted="[REDACTED_UNVERIFIED]";verified=verifyRedaction(redacted,ruleOptions).ok;}
    return {redacted,hits,verified};
  }

  function redactSnapshot(snapshot,nerByField={},options={}) {
    const counters={},allHits=[],ruleOptions={profile:options?.profile,literals:options?.literals};
    const elements=snapshot.elements.map((element,index)=>{
      const copy={...element};
      for(const field of ["text","label","accessibleName","semanticDescriptor","value","placeholder","destination","testId","item","dialogName"]){
        if(field==="accessibleName"&&element.accessibleName&&element.accessibleName===element.label){copy.accessibleName=copy.label;continue;}
        if(copy[field]){const result=redactText(copy[field],counters,nerByField[`${index}:${field}`]||[],ruleOptions);copy[field]=result.redacted;for(const hit of result.hits)allHits.push({...hit,element:index,field});}
      }
      return copy;
    });
    let title=snapshot.title,url=snapshot.url,route=snapshot.route;
    if(title){const result=redactText(title,counters,nerByField.title||[],ruleOptions);title=result.redacted;allHits.push(...result.hits);}
    if(url){const result=redactText(url,counters,nerByField.url||[],ruleOptions);url=result.redacted;allHits.push(...result.hits);}
    // Phase 25: a single-page app's hash route (src/pageStateExtractor.js).
    if(route){const result=redactText(route,counters,nerByField.route||[],ruleOptions);route=result.redacted;allHits.push(...result.hits);}
    const headings=(snapshot.headings||[]).map((heading,index)=>{const result=redactText(heading,counters,nerByField[`heading:${index}`]||[],ruleOptions);allHits.push(...result.hits);return result.redacted;});
    const textFields=elements.flatMap(el=>[el.text,el.label,el.accessibleName,el.semanticDescriptor,el.value,el.placeholder,el.destination,el.testId,el.item,el.dialogName]).filter(Boolean);
    if(title)textFields.push(title);if(url)textFields.push(url);if(route)textFields.push(route);
    textFields.push(...headings);
    return {snapshot:{...snapshot,title,url,...(route?{route}:{}),headings,elements},hits:allHits,verified:textFields.every(value=>verifyRedaction(value,ruleOptions).ok)};
  }

  scope.Redactron=scope.Redactron||{};
  scope.Redactron.collectRuleSpans=collectRuleSpans;
  scope.Redactron.mergeSpans=mergeSpans;
  scope.Redactron.verifyRedaction=verifyRedaction;
  scope.Redactron.redactText=redactText;
  scope.Redactron.redactSnapshot=redactSnapshot;
})();
