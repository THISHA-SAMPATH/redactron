// Phase 7 challenge corpus v1: a SEPARATE synthetic dataset for the failure modes the v2 corpus does
// not exercise (international names, address structures, multiline content, dense multi-entity text,
// obfuscation, mixed separators, unstructured chat, false-positive collisions, context dependence).
//
// - It never replaces or modifies corpus v2 (benchmarks/js/corpus.mjs, locked in BASELINE_LOCK.json).
// - Splits: dev / test. Templates and value pools are partitioned by index parity, so no test template,
//   name, street or e-mail domain appears in dev. Rule changes may only ever be tuned on dev
//   (docs/research/PHASE7_PREREGISTRATION.md); Phase 7 itself changes no rules.
// - Synthetic only: RFC 2606 example.* domains, fictional phone ranges where they exist, documentation
//   IP ranges, random checksum-valid identifiers, names composed from common given/family names.
//   The generated file is not committed (like corpus_v2.jsonl); its manifest and hash are.
export const CHALLENGE_VERSION = "challenge-1.0.0";
export const CHALLENGE_SEED = 7031;
export const SPLITS = ["dev", "test"];

function mulberry32(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const int = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
const pick = (rng, list) => list[Math.floor(rng() * list.length)];
const digits = (rng, n) => Array.from({ length: n }, () => int(rng, 0, 9)).join("");
const chars = (rng, alphabet, n) => Array.from({ length: n }, () => alphabet[int(rng, 0, alphabet.length - 1)]).join("");
const UP = "ABCDEFGHIJKLMNOPQRSTUVWXYZ", ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const half = (list, split) => list.filter((_, i) => i % 2 === (split === "dev" ? 0 : 1));

// ---------- checksum-valid synthetic identifiers ----------
function luhnComplete(body) { let sum = 0; const d = (body + "0").split("").reverse().map(Number); for (let i = 0; i < d.length; i++) { let x = d[i]; if (i % 2) { x *= 2; if (x > 9) x -= 9; } sum += x; } return body + ((10 - (sum % 10)) % 10); }
export const luhnValid = raw => { const d = raw.replace(/\D/g, "").split("").reverse().map(Number); let s = 0; d.forEach((x, i) => { if (i % 2) { x *= 2; if (x > 9) x -= 9; } s += x; }); return d.length >= 12 && s % 10 === 0; };
const VD = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VP = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
const VINV = [0,4,3,2,1,5,6,7,8,9];
export const verhoeffValid = raw => { let c = 0; raw.replace(/\D/g, "").split("").reverse().map(Number).forEach((x, i) => { c = VD[c][VP[i % 8][x]]; }); return c === 0; };
function verhoeffComplete(body) { let c = 0; body.split("").reverse().map(Number).forEach((x, i) => { c = VD[c][VP[(i + 1) % 8][x]]; }); return body + VINV[c]; }
const IBAN_SPECS = { DE: [18, false], GB: [18, true], FR: [23, false], NL: [14, true], ES: [20, false] }; // bban length, 4 leading letters
export function ibanValid(raw) { const s = raw.replace(/\s+/g, "").toUpperCase(); const r = s.slice(4) + s.slice(0, 4); let m = 0; for (const ch of r) { const v = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch; for (const d of v) m = (m * 10 + Number(d)) % 97; } return m === 1; }
function makeIban(rng, country) {
  const [len, letters] = IBAN_SPECS[country];
  const bban = letters ? chars(rng, UP, 4) + digits(rng, len - 4) : digits(rng, len);
  const r = bban + country + "00"; let m = 0; for (const ch of r) { const v = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch; for (const d of v) m = (m * 10 + Number(d)) % 97; }
  return country + String(98 - m).padStart(2, "0") + bban;
}
const group4 = (s, sep = " ") => s.match(/.{1,4}/g).join(sep);

// ---------- value pools (partitioned dev/test by parity) ----------
const NAMES = {
  east_asian: { family: ["Zhang", "Wang", "Liu", "Chen", "Kim", "Park", "Tanaka", "Sato", "Nguyen", "Tran"], given: ["Wei", "Jing", "Min-jun", "Seo-yeon", "Hiroshi", "Yuki", "Thi Lan", "Van Minh", "Xiaoling", "Haruto"], order: "family_first" },
  arabic: { family: ["al-Rashid", "Haddad", "al-Masri", "Khoury", "bin Saleh", "Nasser", "al-Farsi", "Aziz"], given: ["Omar", "Fatima", "Youssef", "Layla", "Khalid", "Mariam", "Tariq", "Noor"] },
  hispanic: { family: ["García López", "Fernández Ruiz", "Martínez Soto", "Rodríguez Vega", "Pérez Molina", "Sánchez Ortega"], given: ["María José", "Juan Pablo", "Lucía", "Andrés", "Ximena", "Joaquín"] },
  particles: { family: ["van der Berg", "de Vries", "von Hartmann", "van Dijk", "de la Cruz", "Di Stefano"], given: ["Jan", "Annelies", "Ludwig", "Sanne", "Matteo", "Greta"] },
  gaelic: { family: ["O'Brien", "MacLeod", "Ní Bhriain", "O'Sullivan", "McAllister", "Ó Súilleabháin"], given: ["Siobhán", "Aoife", "Ciarán", "Niamh", "Eoin", "Saoirse"] },
  west_african: { family: ["Okonkwo", "Adeyemi", "Mensah", "Eze", "Balogun", "Owusu"], given: ["Chiamaka", "Adebayo", "Kwame", "Ngozi", "Oluwaseun", "Ama"] },
  south_indian: { family: ["Venkataraman", "Lakshmi", "Subramanian", "Iyer", "Raghavan", "Krishnamurthy"], given: ["R.", "K. S.", "P.", "M. N.", "S.", "T. V."], order: "initials_first" },
  hyphenated: { family: ["Dupont-Moreau", "Smith-Okafor", "Lefèvre-Roux", "Novak-Horvat"], given: ["Anne-Marie", "Jean-Luc", "Marie-Claire", "Hans-Peter"] },
  slavic: { family: ["Kowalczyk", "Dvořák", "Petrović", "Wiśniewska", "Novotná", "Ivanova"], given: ["Agnieszka", "Tomáš", "Milica", "Zofia", "Jiří", "Darya"] },
};
const STREETS = ["Maple Grove Ave", "Harrow Lane", "Cedar Ridge Rd", "Lindenstraße", "rue des Lilas", "Kestrel Way", "Old Mill Road", "Bergstraße", "Willow Crescent", "avenue Jean Jaurès", "Banyan Street", "Quarry Hill"];
const CITIES = {
  us: [["Springfield", "IL", "62704"], ["Riverton", "WY", "82501"], ["Fairview", "OR", "97024"], ["Lakewood", "CO", "80226"]],
  uk: [["Leeds", "LS6 2AB"], ["Bristol", "BS8 1TH"], ["York", "YO1 7HH"], ["Norwich", "NR2 4PA"]],
  in: [["Navi Mumbai", "400706"], ["Pune", "411038"], ["Kochi", "682020"], ["Jaipur", "302017"]],
  de: [["Berlin", "10115"], ["Leipzig", "04109"], ["Köln", "50667"], ["Bremen", "28195"]],
  fr: [["Lyon", "69003"], ["Nantes", "44000"], ["Lille", "59000"], ["Rennes", "35000"]],
};
const DOMAINS = ["example.com", "example.org", "example.net", "mail.example.com", "corp.example.org", "inbox.example.net"];
const LOCALS = ["priya.k", "j.ochoa", "aoife.nb", "kwame_m", "lucia.f", "t.dvorak", "omar.h", "yuki.s", "ngozi.e", "sanne.vd"];

function pools(split) {
  const names = Object.fromEntries(Object.entries(NAMES).map(([k, v]) => [k, { ...v, family: half(v.family, split), given: half(v.given, split) }]));
  return { names, streets: half(STREETS, split), cities: Object.fromEntries(Object.entries(CITIES).map(([k, v]) => [k, half(v, split)])), domains: half(DOMAINS, split), locals: half(LOCALS, split) };
}

function values(rng, p) {
  const person = (culture = pick(rng, Object.keys(p.names))) => { const n = p.names[culture], f = pick(rng, n.family), g = pick(rng, n.given); return n.order === "family_first" ? `${f} ${g}` : `${g} ${f}`; };
  const v = {
    person,
    email: () => `${pick(rng, p.locals)}${rng() < 0.3 ? int(rng, 1, 99) : ""}@${pick(rng, p.domains)}`,
    phoneIn: () => `+91 ${int(rng, 6, 9)}${digits(rng, 4)} ${digits(rng, 5)}`,
    phoneUs: () => `(${pick(rng, ["212", "415", "312", "617"])}) 555-01${digits(rng, 2)}`,
    phoneUk: () => `07700 900${digits(rng, 3)}`,
    card: () => { const prefix = pick(rng, ["4", "51", "52", "53"]); return luhnComplete(prefix + digits(rng, 15 - prefix.length)); },
    aadhaar: () => verhoeffComplete(`${int(rng, 2, 9)}${digits(rng, 10)}`),
    pan: () => `${chars(rng, UP, 3)}${pick(rng, ["P", "C", "H", "F"])}${chars(rng, UP, 1)}${digits(rng, 4)}${chars(rng, UP, 1)}`,
    iban: () => makeIban(rng, pick(rng, Object.keys(IBAN_SPECS))),
    ssn: () => `${String(int(rng, 100, 665)).padStart(3, "0")}-${String(int(rng, 10, 99))}-${String(int(rng, 1000, 9999))}`,
    ip: () => `${pick(rng, ["192.0.2", "198.51.100", "203.0.113"])}.${int(rng, 1, 254)}`,
    githubToken: () => `ghp_${chars(rng, ALNUM, 36)}`,
    awsKey: () => `AKIA${chars(rng, UP + "234567", 16)}`,
    dob: () => { const d = String(int(rng, 1, 28)).padStart(2, "0"), m = String(int(rng, 1, 12)).padStart(2, "0"), y = int(rng, 1950, 2004); return pick(rng, [`${d}/${m}/${y}`, `${y}-${m}-${d}`, `${d}.${m}.${y}`]); },
    password: () => pick(rng, [() => `${pick(rng, ["Tiger", "Mango", "Falcon", "Copper", "Lotus"])}${pick(rng, ["#", "!", "@", "$"])}${digits(rng, 4)}`, () => `${chars(rng, "abcdefghjkmnpqrstuvwxyz", 6)}${digits(rng, 3)}`])(),
    address: () => {
      const kind = pick(rng, ["us", "uk", "in", "de", "fr", "pobox", "landmark"]);
      if (kind === "us") { const [c, s, z] = pick(rng, p.cities.us); return `${int(rng, 10, 9899)} ${pick(rng, p.streets)}, Apt ${int(rng, 1, 40)}${pick(rng, ["A", "B", ""])}, ${c}, ${s} ${z}`; }
      if (kind === "uk") { const [c, pc] = pick(rng, p.cities.uk); return `Flat ${int(rng, 1, 30)}, ${int(rng, 1, 199)} ${pick(rng, p.streets)}, ${c} ${pc}`; }
      if (kind === "in") { const [c, pin] = pick(rng, p.cities.in); return `Flat ${int(rng, 101, 1204)}, ${pick(rng, ["Sai Residency", "Green Park Towers", "Shanti Apartments", "Lotus Enclave"])}, Sector ${int(rng, 1, 40)}, ${c} ${pin}`; }
      if (kind === "de") { const [c, plz] = pick(rng, p.cities.de); return `${pick(rng, p.streets)} ${int(rng, 1, 140)}, ${plz} ${c}`; }
      if (kind === "fr") { const [c, cp] = pick(rng, p.cities.fr); return `${int(rng, 1, 90)} ${pick(rng, p.streets)}, ${cp} ${c}`; }
      if (kind === "pobox") return `PO Box ${int(rng, 100, 9999)}, ${pick(rng, p.cities.uk)[0]}`;
      const [c, pin] = pick(rng, p.cities.in); return `near ${pick(rng, ["Hanuman temple", "the old water tank", "Govt. school"])}, opp. bus depot, Ward ${int(rng, 1, 30)}, ${c} ${pin}`;
    },
  };
  return v;
}

const E = (label, value) => [label, value];
function build(parts) {
  let text = ""; const entities = [];
  for (const part of parts) { if (typeof part === "string") text += part; else { entities.push({ label: part[0], start: text.length, end: text.length + part[1].length }); text += part[1]; } }
  for (const e of entities) if (!text.slice(e.start, e.end).trim()) throw new Error("empty span");
  return { text, entities };
}

// ---------- families: arrays of templates; templates are split by index parity ----------
const OBF_EMAIL = (rng, v) => { const [local, domain] = v.email().split("@"); const [name, ...tld] = domain.split("."); return pick(rng, [`${local} [at] ${name} [dot] ${tld.join(" [dot] ")}`, `${local}(at)${domain}`, `${local} at ${name} dot ${tld.join(" dot ")}`, `${local} AT ${domain.toUpperCase()}`]); };
const ZW = s => s.split("").join("\u200b");
const FULLWIDTH = s => s.replace(/[0-9]/g, d => String.fromCharCode(0xff10 + Number(d)));
const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

export const FAMILIES = {
  international_names: { kind: "positive", templates: [
    (r, v) => ["Please forward the draft to ", E("PERSON", v.person()), " before Friday."],
    (r, v) => ["Signed,\n", E("PERSON", v.person())],
    (r, v) => [E("PERSON", v.person()), " will join the call from the Lagos office."],
    (r, v) => ["Patient name: ", E("PERSON", v.person()), "; ward 4."],
    (r, v) => ["cc: ", E("PERSON", v.person()), "; ", E("PERSON", v.person())],
    (r, v) => ["thanks ", E("PERSON", v.person().toLowerCase()), " for covering my shift"],
    (r, v) => ["Account holder ", E("PERSON", v.person()), " requested a statement."],
    (r, v) => ["Interview panel: ", E("PERSON", v.person()), " and ", E("PERSON", v.person()), "."],
  ] },
  address_structures: { kind: "positive", templates: [
    (r, v) => ["Deliver to ", E("ADDRESS", v.address()), " after 6 pm."],
    (r, v) => ["Registered office: ", E("ADDRESS", v.address())],
    (r, v) => ["I moved to ", E("ADDRESS", v.address()), " last month."],
    (r, v) => ["Billing address - ", E("ADDRESS", v.address()), "."],
    (r, v) => ["pickup from ", E("ADDRESS", v.address()), " pls"],
    (r, v) => ["Correspondence: ", E("ADDRESS", v.address()), " (do not use for parcels)"],
  ] },
  multiline: { kind: "positive", templates: [
    (r, v) => ["Regards,\n", E("PERSON", v.person()), "\n", E("PHONE", v.phoneUk()), "\n", E("EMAIL", v.email())],
    (r, v) => { const [a, b] = v.address().split(/, (.*)/s); return ["Ship to:\n", E("ADDRESS", `${a},\n${b}`), "\nThank you"]; },
    (r, v) => { const c = v.card(); return ["card number\n", E("CREDIT_CARD", `${c.slice(0, 4)} ${c.slice(4, 8)}\n${c.slice(8, 12)} ${c.slice(12)}`), "\nexp 09/29"]; },
    (r, v) => ["IBAN:\n", E("IBAN", group4(v.iban())), "\nBIC follows separately"],
    (r, v) => ["-- \n", E("PERSON", v.person()), " | Ops\nm: ", E("PHONE", v.phoneIn()), "\n"],
    (r, v) => ["Name:\t", E("PERSON", v.person()), "\nDOB:\t", E("DATE_OF_BIRTH", v.dob()), "\nPAN:\t", E("IN_PAN", v.pan())],
  ] },
  multi_entity: { kind: "positive", templates: [
    (r, v) => ["KYC for ", E("PERSON", v.person()), ": PAN ", E("IN_PAN", v.pan()), ", Aadhaar ", E("IN_AADHAAR", group4(v.aadhaar())), ", mobile ", E("PHONE", v.phoneIn()), ", email ", E("EMAIL", v.email()), "."],
    (r, v) => ["Refund to IBAN ", E("IBAN", v.iban()), " or card ", E("CREDIT_CARD", group4(v.card())), "; confirm at ", E("EMAIL", v.email()), "."],
    (r, v) => ["Server ", E("IP_ADDRESS", v.ip()), " uses key ", E("SECRET", v.awsKey()), " and token ", E("SECRET", v.githubToken())],
    (r, v) => ["SSN ", E("US_SSN", v.ssn()), ", phone ", E("PHONE", v.phoneUs()), ", DOB ", E("DATE_OF_BIRTH", v.dob())],
    (r, v) => [E("EMAIL", v.email()), " / ", E("EMAIL", v.email()), " / ", E("PHONE", v.phoneUk()), " - all three need access"],
    (r, v) => ["Applicant ", E("PERSON", v.person()), " lives at ", E("ADDRESS", v.address()), ", card ", E("CREDIT_CARD", v.card()), ", password ", E("PASSWORD", v.password())],
  ] },
  obfuscated: { kind: "positive", templates: [
    (r, v) => ["reach me at ", E("EMAIL", OBF_EMAIL(r, v)), " anytime"],
    (r, v) => ["mail: ", E("EMAIL", ZW(v.email()))],
    (r, v) => ["card ", E("CREDIT_CARD", v.card().split("").join(" ")), " please charge it"],
    (r, v) => ["my number is ", E("PHONE", `${int(r, 6, 9)}${digits(r, 9)}`.split("").map(d => WORDS[d]).join(" "))],
    (r, v) => ["phone ", E("PHONE", FULLWIDTH(v.phoneIn()))],
    (r, v) => ["aadhaar ", E("IN_AADHAAR", ZW(v.aadhaar()))],
    (r, v) => ["contact ", E("EMAIL", OBF_EMAIL(r, v)), " re: invoice"],
    (r, v) => ["ssn is ", E("US_SSN", v.ssn().replace(/-/g, " - "))],
  ] },
  mixed_separators: { kind: "positive", templates: [
    (r, v) => { const c = v.card(); return ["Card: ", E("CREDIT_CARD", `${c.slice(0, 4)}.${c.slice(4, 8)} ${c.slice(8, 12)}-${c.slice(12)}`)]; },
    (r, v) => ["call ", E("PHONE", v.phoneIn().replace(" ", "-").replace(" ", "-")), " today"],
    (r, v) => ["tel ", E("PHONE", `+1 (${pick(r, ["212", "415"])}) 555.01${digits(r, 2)}`)],
    (r, v) => ["mobile ", E("PHONE", `+44 7700.900.${digits(r, 3)}`)],
    (r, v) => { const a = v.aadhaar(); return ["Aadhaar ", E("IN_AADHAAR", `${a.slice(0, 4)}-${a.slice(4, 8)} ${a.slice(8)}`)]; },
    (r, v) => { const i = v.iban(); return ["IBAN ", E("IBAN", `${i.slice(0, 10)} ${i.slice(10)}`)]; },
    (r, v) => ["SSN ", E("US_SSN", v.ssn().replace(/-/g, pick(r, [" ", "."])))],
    (r, v) => ["DOB: ", E("DATE_OF_BIRTH", v.dob().replace(/[/.-]/g, pick(r, [".", " ", "-"])))],
  ] },
  unstructured: { kind: "positive", templates: [
    (r, v) => ["hey its me my email is ", E("EMAIL", v.email()), " and number ", E("PHONE", v.phoneIn().replace(/\s/g, "")), " call after 6 thx"],
    (r, v) => ["ok so the card is ", E("CREDIT_CARD", v.card()), " exp 0929 dont share lol"],
    (r, v) => ["URGENT PAYMENT TO ", E("IBAN", v.iban()), " BY EOD"],
    (r, v) => ["pan no ", E("IN_PAN", v.pan()), " aadhar ", E("IN_AADHAAR", v.aadhaar()), " pls verify asap"],
    (r, v) => ["wifi pass is ", E("PASSWORD", v.password()), " btw"],
    (r, v) => ["my dob ", E("DATE_OF_BIRTH", v.dob()), " if u need it for the form"],
    (r, v) => ["login with ", E("EMAIL", v.email()), " pw ", E("PASSWORD", v.password())],
    (r, v) => ["ask ", E("PERSON", v.person()), " he knows the server ", E("IP_ADDRESS", v.ip())],
  ] },
  false_positive_collisions: { kind: "negative", templates: [
    (r, v) => [`Order no. ${luhnComplete("7" + digits(r, 14))} has shipped.`],
    (r, v) => [`consignment ${group4(verhoeffComplete(`${int(r, 2, 9)}${digits(r, 10)}`))} reached the hub`],
    (r, v) => [`replace with model ${chars(r, UP, 5)}${digits(r, 4)}${chars(r, UP, 1)} under warranty`],
    (r, v) => [`firmware ${int(r, 1, 20)}.${int(r, 0, 9)}.${int(r, 0, 9)}.${int(r, 1, 99)} is required`],
    (r, v) => [`PO ${int(r, 6, 9)}${digits(r, 9)} approved by finance`],
    (r, v) => ["Your password must be at least 12 characters long."],
    (r, v) => ["The SSN field is optional for non-US applicants."],
    (r, v) => [`colour #${chars(r, "0123456789abcdef", 6)} on the header, build ${chars(r, "0123456789abcdef", 12)}`],
    (r, v) => ["She was the bearer of good news at the token ring meetup."],
    (r, v) => [`released ${String(int(r, 1, 28)).padStart(2, "0")}/${String(int(r, 1, 12)).padStart(2, "0")}/${int(r, 1990, 2004)} on vinyl`],
    (r, v) => ["We drove the Ford Mustang past Washington Square to Jordan's bakery."],
    (r, v) => [`ISBN 978-${int(r, 0, 9)}-${digits(r, 3)}-${digits(r, 5)}-${int(r, 0, 9)} (2nd edition)`],
  ] },
  // Templates come in (sensitive, same-shape harmless) pairs; group: 2 keeps each pair in one split.
  context_dependent: { kind: "mixed", group: 2, templates: [
    (r, v) => ["Date of birth: ", E("DATE_OF_BIRTH", v.dob())],
    (r, v) => [`Invoice date: ${v.dob()}`],
    (r, v) => ["I was born on ", E("DATE_OF_BIRTH", v.dob()), " in Pune."],
    (r, v) => [`The contract ran from ${v.dob()} onwards.`],
    (r, v) => ["ATM pin ", E("PASSWORD", digits(r, 4)), " - don't tell anyone"],
    (r, v) => [`see page ${digits(r, 4)} of the manual`],
    (r, v) => ["call me on ", E("PHONE", `${int(r, 6, 9)}${digits(r, 9)}`)],
    (r, v) => [`ticket ${int(r, 6, 9)}${digits(r, 9)} was closed`],
    (r, v) => ["passphrase: ", E("PASSWORD", `${pick(r, ["blue", "quiet", "amber"])}-${pick(r, ["otter", "harbor", "lantern"])}-${digits(r, 2)}`)],
    (r, v) => ["Use a passphrase with at least four words."],
    (r, v) => ["secret: ", E("SECRET", chars(r, "0123456789abcdef", 40))],
    (r, v) => [`commit ${chars(r, "0123456789abcdef", 40)} fixed the build`],
  ] },
};

export function generateChallenge({ seed = CHALLENGE_SEED, perFamily = 40 } = {}) {
  const rng = mulberry32(seed), rows = [];
  for (const [family, spec] of Object.entries(FAMILIES)) for (const split of SPLITS) {
    const group = spec.group || 1, templates = spec.templates.map((t, i) => [t, i]).filter(([, i]) => Math.floor(i / group) % 2 === (split === "dev" ? 0 : 1));
    const v = values(rng, pools(split));
    for (let n = 0; n < perFamily; n++) {
      const [template, ti] = templates[n % templates.length];
      const { text, entities } = build(template(rng, v));
      if (spec.kind === "negative" && entities.length) throw new Error(`${family} negative has entities`);
      rows.push({ split, family, kind: entities.length ? (entities.length > 1 ? "multi" : "positive") : "negative", category: entities.length ? [...new Set(entities.map(e => e.label))].join("+") : `${family}:t${ti}`, template_id: `${family}:t${ti}`, text, entities });
    }
  }
  return rows.map((row, i) => ({ case_id: `c1-${String(i).padStart(4, "0")}`, ...row }));
}

export function challengeManifest(rows, seed = CHALLENGE_SEED) {
  const families = {}, entities = {};
  for (const r of rows) {
    families[r.family] ??= { dev: 0, test: 0, negative: 0 }; families[r.family][r.split]++; if (r.kind === "negative") families[r.family].negative++;
    for (const e of r.entities) { entities[e.label] ??= { dev: 0, test: 0 }; entities[e.label][r.split]++; }
  }
  return { version: CHALLENGE_VERSION, seed, records: rows.length, families, entity_counts: entities, synthetic_only: true };
}
