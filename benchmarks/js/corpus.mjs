// Redactron benchmark corpus v2 — deterministic, synthetic-only.
//
// Design (see benchmarks/README.md):
// - Every record = frame(context) + phrase(category) + synthetic value. Gold spans cover the value only.
// - Template-level isolation: frames, phrases AND value pools are partitioned into train/dev/test, so a
//   test record never shares a frame, a phrase template or a pool value (names, streets, domains) with
//   train/dev. Rules were tuned on train/dev only; headline metrics are reported on test.
// - Values use reserved/fictional ranges where they exist (RFC 2606 example.* domains, UK Ofcom drama
//   numbers, US 555-01xx). Checksummed identifiers (cards, Aadhaar, IBAN) are random values that pass
//   their checksums; they are not drawn from any real dataset.
export const CORPUS_VERSION = "2.0.0";
export const DEFAULT_SEED = 2027;
export const SPLITS = ["train", "dev", "test"];
export const POSITIVE_CATEGORIES = ["EMAIL", "PHONE", "CREDIT_CARD", "IN_AADHAAR", "IN_PAN", "IBAN", "US_SSN", "IP_ADDRESS", "SECRET", "PERSON", "ADDRESS", "DATE_OF_BIRTH", "PASSWORD"];

function mulberry32(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
export const verhoeffValid = s => { let c = 0; [...s].reverse().forEach((d, i) => { c = D[c][P[i % 8][+d]]; }); return c === 0; };
export const luhnValid = s => { let sum = 0, alt = false; for (let i = s.length - 1; i >= 0; i--) { let n = +s[i]; if (alt) { n *= 2; if (n > 9) n -= 9; } sum += n; alt = !alt; } return sum % 10 === 0; };
export function ibanValid(raw) { const s = raw.replace(/\s+/g, "").toUpperCase(); const r = s.slice(4) + s.slice(0, 4); let m = 0; for (const ch of r) { const v = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch; for (const d of v) m = (m * 10 + +d) % 97; } return m === 1; }

// Split helper: index i of a pool goes to train/dev/test in a 3:1:1 pattern.
const splitOf = i => (i % 5 < 3 ? "train" : i % 5 === 3 ? "dev" : "test");
const partition = list => Object.fromEntries(SPLITS.map(s => [s, list.filter((_, i) => splitOf(i) === s)]));

// Context frames: {x} receives the category phrase. 10 frames → 6 train / 2 dev / 2 test.
const FRAMES = partition([
  "{x}",
  "Hi team, {x} Thanks!",
  "[2026-03-14 09:12:44] INFO user-service: {x}",
  "Subject: Account update\n\n{x}\n\nRegards",
  "Ticket #48213: {x}",
  "> {x}",
  "{\"event\":\"profile_update\",\"note\":\"{x}\"}",
  "<label>Details</label> {x}",
  "Note from the support chat - {x}",
  "Form field: {x} (submitted)",
]);

const FIRST = ["Asha", "Mateo", "Nadia", "Liam", "Isha", "Noah", "Priya", "Tomas", "Leila", "Arjun", "Sofia", "Kenji", "Meera", "Diego", "Zara", "Rohan", "Elena", "Omar", "Anika", "Lucas", "Divya", "Felix", "Chen", "Amara", "Kiran"];
const LAST = ["Rao", "Silva", "Khan", "Chen", "Patel", "Okafor", "Iyer", "Novak", "Haddad", "Menon", "Rossi", "Tanaka", "Nair", "Lopez", "Ahmed", "Verma", "Petrov", "Mensah", "Kapoor", "Moreau", "Reddy", "Weber", "Das", "Costa", "Bose"];
const DOMAINS = ["example.com", "example.org", "example.net", "mail.example.com", "corp.example.org", "inbox.example.net", "eu.example.com", "staff.example.org", "dev.example.net", "support.example.com"];
const STREETS = ["Neem Street", "Banyan Road", "Lotus Lane", "Cedar Avenue", "Harbor Way", "Mango Grove Road", "Willow Crescent", "Station Road", "Lake View Drive", "Temple Street"];
const CITIES = ["Kochi 682001", "Pune 411001", "Jaipur 302001", "Leeds LS1 4AP", "Austin, TX 78701", "Mysuru 570001", "Bristol BS1 5TR", "Denver, CO 80202", "Indore 452001", "Halifax, NS B3H 1A1"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// Category phrases ({v} = value). 5 per category → 3/1/1 across splits.
const PHRASES = {
  EMAIL: ["please reach me at {v} anytime.", "my email is {v}", "cc {v} on the thread.", "send the invoice to {v} today.", "contact: {v}"],
  PHONE: ["call me on {v} after noon.", "my number is {v}", "WhatsApp {v} for updates.", "phone: {v}", "you can text {v} tomorrow."],
  CREDIT_CARD: ["card number {v} expires 09/29.", "please charge {v} for the order.", "my card is {v}", "payment card: {v}", "use the card {v} on file."],
  IN_AADHAAR: ["my Aadhaar is {v}", "Aadhaar number {v} attached.", "UIDAI no. {v}", "aadhaar: {v}", "verify Aadhaar {v} please."],
  IN_PAN: ["my PAN is {v}", "PAN card {v} for KYC.", "PAN: {v}", "tax id (PAN) {v} attached.", "please update PAN {v} on file."],
  IBAN: ["transfer to IBAN {v} by Friday.", "my IBAN is {v}", "IBAN: {v}", "beneficiary account {v}", "refund to {v} please."],
  US_SSN: ["my SSN is {v}", "social security number {v}", "SSN: {v}", "ssn on the form is {v}", "verify SSN {v} please."],
  IP_ADDRESS: ["login from IP {v} was blocked.", "client ip: {v}", "my home IP is {v}", "request came from {v}", "whitelist {v} for the VPN."],
  SECRET: ["use key {v} for the deploy.", "token: {v}", "the credential is {v}", "Authorization header {v} leaked.", "rotate secret {v} now."],
  PERSON: ["please contact {v} about the claim.", "{v} approved the refund.", "assign this to {v}.", "patient name: {v}", "{v} will join the call."],
  ADDRESS: ["ship it to {v}.", "my address is {v}", "address: {v}", "deliver to {v} before 6pm.", "billing address {v}"],
  DATE_OF_BIRTH: ["my date of birth is {v}", "DOB: {v}", "born on {v}.", "date of birth {v} on the form.", "birthdate: {v}"],
  PASSWORD: ["my password is {v}", "password: {v}", "pwd {v} for the router.", "the wifi password is {v}", "temporary password {v} expires today."],
};

const pick = (rng, list) => list[Math.floor(rng() * list.length)];
const int = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
const digits = (rng, n) => Array.from({ length: n }, () => int(rng, 0, 9)).join("");
const chars = (rng, alphabet, n) => Array.from({ length: n }, () => alphabet[int(rng, 0, alphabet.length - 1)]).join("");
const UP = "ABCDEFGHIJKLMNOPQRSTUVWXYZ", ALNUM = UP + "abcdefghijklmnopqrstuvwxyz0123456789";
const withCheck = (prefix, valid) => { for (let d = 0; d < 10; d++) if (valid(prefix + d)) return prefix + d; throw new Error("no check digit"); };
function makeIban(rng, country, bbanLen, bbanAlpha = false) {
  const bban = bbanAlpha ? chars(rng, UP, 4) + digits(rng, bbanLen - 4) : digits(rng, bbanLen);
  for (let k = 2; k <= 98; k++) { const candidate = `${country}${String(k).padStart(2, "0")}${bban}`; if (ibanValid(candidate)) return candidate; }
  throw new Error("iban");
}
const group = (s, n, sep = " ") => s.match(new RegExp(`.{1,${n}}`, "g")).join(sep);

// Value generators get (rng, pools) where pools are the split's name/domain/street/city pools.
const VALUES = {
  EMAIL: (rng, p) => { const f = pick(rng, p.first).toLowerCase(), l = pick(rng, p.last).toLowerCase(), d = pick(rng, p.domains); return pick(rng, [`${f}.${l}@${d}`, `${f}${int(rng, 1, 99)}@${d}`, `${f}+billing@${d}`, `${f[0]}_${l}@${d}`, `${f}.${l}@${d}`.toUpperCase()]); },
  PHONE: rng => pick(rng, [
    () => `+91 9${digits(rng, 4)} ${digits(rng, 5)}`, () => `+91-9${digits(rng, 4)}-${digits(rng, 5)}`, () => `09${digits(rng, 4)} ${digits(rng, 5)}`,
    () => `9${digits(rng, 9)}`, () => `+1 (202) 555-01${digits(rng, 2)}`, () => `202-555-01${digits(rng, 2)}`, () => `+44 7700 900${digits(rng, 3)}`, () => `07700 900${digits(rng, 3)}`,
  ])(),
  CREDIT_CARD: rng => pick(rng, [
    () => group(withCheck("4" + digits(rng, 14), luhnValid), 4), () => group(withCheck("5" + int(rng, 1, 5) + digits(rng, 13), luhnValid), 4, "-"),
    () => withCheck("4" + digits(rng, 14), luhnValid), () => { const s = withCheck("37" + digits(rng, 12), luhnValid); return `${s.slice(0, 4)} ${s.slice(4, 10)} ${s.slice(10)}`; },
  ])(),
  IN_AADHAAR: rng => { const s = withCheck(String(int(rng, 2, 9)) + digits(rng, 10), verhoeffValid); return pick(rng, [group(s, 4), group(s, 4, "-"), s]); },
  IN_PAN: rng => chars(rng, UP, 3) + pick(rng, [..."PCHFATBLJG"]) + chars(rng, UP, 1) + digits(rng, 4) + chars(rng, UP, 1),
  IBAN: rng => { const v = pick(rng, [() => makeIban(rng, "DE", 18), () => makeIban(rng, "GB", 18, true), () => makeIban(rng, "FR", 23), () => makeIban(rng, "NL", 14, true)])(); return rng() < 0.5 ? v : group(v, 4); },
  US_SSN: rng => `${String(int(rng, 101, 665)).padStart(3, "0")}-${String(int(rng, 10, 99))}-${String(int(rng, 1000, 9999))}`,
  IP_ADDRESS: rng => pick(rng, [() => `192.168.${int(rng, 0, 255)}.${int(rng, 1, 254)}`, () => `10.${int(rng, 0, 255)}.${int(rng, 0, 255)}.${int(rng, 1, 254)}`, () => `203.0.113.${int(rng, 1, 254)}`, () => `198.51.100.${int(rng, 1, 254)}`]) (),
  SECRET: rng => pick(rng, [
    () => "AKIA" + chars(rng, UP + "0123456789", 16), () => "ghp_" + chars(rng, ALNUM, 36), () => "github_pat_" + chars(rng, ALNUM + "_", 40),
    () => "eyJ" + chars(rng, ALNUM + "_-", 20) + "." + chars(rng, ALNUM + "_-", 30) + "." + chars(rng, ALNUM + "_-", 24),
    () => "Bearer " + chars(rng, ALNUM + "._-", 40), () => "AIza" + chars(rng, ALNUM + "_-", 35), () => "sk_live_" + chars(rng, ALNUM, 24),
    () => `-----BEGIN PRIVATE KEY-----\n${chars(rng, ALNUM + "+/", 64)}\n${chars(rng, ALNUM + "+/", 40)}==\n-----END PRIVATE KEY-----`,
  ])(),
  PERSON: (rng, p) => `${pick(rng, p.first)} ${pick(rng, p.last)}`,
  ADDRESS: (rng, p) => `${int(rng, 1, 899)} ${pick(rng, p.streets)}, ${pick(rng, p.cities)}`,
  DATE_OF_BIRTH: rng => { const y = int(rng, 1950, 2004), m = int(rng, 1, 12), d = int(rng, 1, 28), dd = String(d).padStart(2, "0"), mm = String(m).padStart(2, "0"); return pick(rng, [`${dd}/${mm}/${y}`, `${y}-${mm}-${dd}`, `${MONTHS[m - 1]} ${d}, ${y}`, `${d} ${MONTHS[m - 1]} ${y}`]); },
  PASSWORD: rng => pick(rng, [() => `${pick(rng, ["Blue", "Tiger", "Monsoon", "Falcon", "Copper"])}${pick(rng, ["#", "!", "@", "$"])}${digits(rng, 4)}`, () => `${chars(rng, "abcdefghijkmnpqrstuvwxyz", 5)}-${chars(rng, "ABCDEFGHJKLMNPQRSTUVWXYZ", 4)}-${digits(rng, 2)}!`, () => `Tr0ub4dor&${digits(rng, 1)}`, () => chars(rng, ALNUM + "!@#%", 12)])(),
};

// Hard negatives: realistic non-PII values that resemble PII. 5 phrases each → 3/1/1.
const NEGATIVES = {
  ORDER_NUMBER: { phrases: ["Order #{v} has shipped.", "order id {v} was refunded.", "Your order {v} is confirmed.", "re: order {v} delay", "Invoice for order {v} attached."], value: rng => digits(rng, int(rng, 10, 12)).replace(/^0/, "4") },
  UNIX_TIMESTAMP: { phrases: ["ts={v} latency=42ms", "created_at: {v}", "event time {v} (ms)", "cache expires at {v}", "lastSeen {v}"], value: rng => "17" + digits(rng, 11) },
  TRACKING_NUMBER: { phrases: ["Tracking number {v} is out for delivery.", "AWB {v} cleared customs.", "shipment {v} delayed", "track {v} on the courier site", "consignment {v} delivered"], value: rng => pick(rng, [() => "1Z" + chars(rng, UP + "0123456789", 16), () => digits(rng, 20).replace(/^0/, "7"), () => digits(rng, 15).replace(/^0/, "3")])() },
  GIT_SHA: { phrases: ["fixed in commit {v}", "revert {v} before release", "build from {v} failed", "cherry-pick {v}", "HEAD is now at {v}"], value: rng => chars(rng, "0123456789abcdef", rng() < 0.5 ? 40 : 7) },
  REQUEST_UUID: { phrases: ["request id {v} timed out", "trace {v}", "correlation-id: {v}", "job {v} finished", "session {v} closed"], value: rng => [8, 4, 4, 4, 12].map(n => chars(rng, "0123456789abcdef", n)).join("-") },
  VERSION_STRING: { phrases: ["upgrade to version {v} tonight", "running build {v}", "driver {v} is required", "release {v} notes", "firmware {v} installed"], value: rng => `${int(rng, 1, 9)}.${int(rng, 0, 30)}.${int(rng, 0, 99)}.${int(rng, 0, 200)}` },
  BOOKING_REF: { phrases: ["Booking reference {v} confirmed.", "PNR {v} for the flight", "voucher code {v}", "your coupon {v} applies", "reservation {v} cancelled"], value: rng => pick(rng, [() => chars(rng, UP, 6), () => chars(rng, UP, 5) + digits(rng, 4) + chars(rng, UP, 1).toLowerCase(), () => chars(rng, UP, 2) + digits(rng, 2) + chars(rng, UP + "0123456789", 12)])() },
  PART_NUMBER: { phrases: ["replace part {v} under warranty", "SKU {v} is out of stock", "model {v} discontinued", "spare {v} shipped", "item code {v}"], value: rng => chars(rng, UP, 2) + digits(rng, 2) + chars(rng, UP, 4) + digits(rng, 8) },
  CALENDAR_DATE: { phrases: ["the meeting is on {v}", "deadline: {v}", "released {v}", "invoice dated {v}", "maintenance window {v}"], value: rng => pick(rng, [() => `2026-${String(int(rng, 1, 12)).padStart(2, "0")}-${String(int(rng, 1, 28)).padStart(2, "0")}`, () => `${int(rng, 1, 28)}/${int(rng, 1, 12)}/2026`, () => `${MONTHS[int(rng, 0, 11)]} ${int(rng, 1, 28)}, 2026`])() },
  MONEY: { phrases: ["total due {v}", "refund of {v} processed", "budget is {v}", "price: {v}", "you saved {v}"], value: rng => pick(rng, [() => `₹${int(rng, 1, 99)},${digits(rng, 2)},${digits(rng, 3)}.${digits(rng, 2)}`, () => `$${int(rng, 1, 999)},${digits(rng, 3)}.${digits(rng, 2)}`, () => `EUR ${int(rng, 1000, 999999)}`])() },
  ISBN: { phrases: ["ISBN {v}", "book isbn: {v}", "cite ISBN {v}", "edition {v}", "catalogue {v}"], value: rng => `978-${int(rng, 0, 9)}-${digits(rng, 3)}-${digits(rng, 5)}-${int(rng, 0, 9)}` },
  COORDINATES_MEASURES: { phrases: ["GPS {v}", "located at {v}", "pin {v} on the map", "station {v}", "drop point {v}"], value: rng => `${int(rng, 8, 30)}.${digits(rng, 4)}, ${int(rng, 70, 90)}.${digits(rng, 4)}` },
  WORD_COLLISIONS: { phrases: ["{v}", "note: {v}", "FYI {v}", "headline - {v}", "{v} (see report)"], value: rng => pick(rng, ["Bearer bonds rallied after the announcement", "the task_scheduler_service restarted", "risk-adjusted returns improved", "Grace period ends next week", "the April release candidate", "Hope Street Market reopened", "use pk_orders_archive_2025 as the key"]) },
  CLEAN_PROSE: { phrases: ["{v}", "Update: {v}", "Reminder - {v}", "{v} More soon.", "Team note: {v}"], value: rng => pick(rng, ["the transit agency revised the northern route timetable", "the compiler release adds a faster parser", "lunch is moved to the second floor", "the quarterly review covers three projects", "please water the plants on Friday", "the library extends hours during exams"]) },
};

function poolsFor(split) {
  const parts = { first: partition(FIRST), last: partition(LAST), domains: partition(DOMAINS), streets: partition(STREETS), cities: partition(CITIES) };
  return Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v[split]]));
}

function render(frame, phrase, value) {
  const x = phrase.replace("{v}", value), text = frame.replace("{x}", x);
  const start = frame.indexOf("{x}") + phrase.indexOf("{v}");
  if (text.slice(start, start + value.length) !== value) throw new Error("span drift");
  return { text, start };
}

// perCategory: records per positive category per corpus (split 3:1:1); multi-entity and negatives scale with it.
export function generateCorpus({ seed = DEFAULT_SEED, perCategory = 120, perNegative = 50, multiEntity = 240 } = {}) {
  const rng = mulberry32(seed), rows = [];
  const quota = n => ({ train: Math.round(n * 0.6), dev: Math.round(n * 0.2), test: n - Math.round(n * 0.6) - Math.round(n * 0.2) });
  const add = (split, kind, category, frameIdx, phraseIdx, text, entities) => rows.push({ split, kind, category, template_id: `${category}:f${frameIdx}:p${phraseIdx}`, text, entities });
  for (const category of POSITIVE_CATEGORIES) {
    const phrases = partition(PHRASES[category]);
    for (const split of SPLITS) for (let i = 0; i < quota(perCategory)[split]; i++) {
      const pools = poolsFor(split), fi = int(rng, 0, FRAMES[split].length - 1), pi = int(rng, 0, phrases[split].length - 1);
      const value = VALUES[category](rng, pools), { text, start } = render(FRAMES[split][fi], phrases[split][pi], value);
      add(split, "positive", category, `${split}${fi}`, `${split}${pi}`, text, [{ label: category, start, end: start + value.length }]);
    }
  }
  for (const split of SPLITS) for (let i = 0; i < quota(multiEntity)[split]; i++) {
    const pools = poolsFor(split), cats = [pick(rng, POSITIVE_CATEGORIES)]; let second; do second = pick(rng, POSITIVE_CATEGORIES); while (second === cats[0]); cats.push(second);
    const parts = cats.map(c => { const ph = partition(PHRASES[c])[split]; const pi = int(rng, 0, ph.length - 1); return { c, pi, phrase: ph[pi], value: VALUES[c](rng, pools) }; });
    const fi = int(rng, 0, FRAMES[split].length - 1), frame = FRAMES[split][fi];
    const first = parts[0].phrase.replace("{v}", parts[0].value), joiner = " Also, ";
    const text = frame.replace("{x}", first + joiner + parts[1].phrase.replace("{v}", parts[1].value));
    const base = frame.indexOf("{x}");
    const s0 = base + parts[0].phrase.indexOf("{v}"), s1 = base + first.length + joiner.length + parts[1].phrase.indexOf("{v}");
    const entities = [{ label: parts[0].c, start: s0, end: s0 + parts[0].value.length }, { label: parts[1].c, start: s1, end: s1 + parts[1].value.length }];
    for (const e of entities) if (!text.slice(e.start, e.end)) throw new Error("span drift");
    add(split, "multi", `${parts[0].c}+${parts[1].c}`, `${split}${fi}`, `${split}${parts[0].pi}.${parts[1].pi}`, text, entities);
  }
  for (const [category, spec] of Object.entries(NEGATIVES)) {
    const phrases = partition(spec.phrases);
    for (const split of SPLITS) for (let i = 0; i < quota(perNegative)[split]; i++) {
      const fi = int(rng, 0, FRAMES[split].length - 1), pi = int(rng, 0, phrases[split].length - 1);
      const { text } = render(FRAMES[split][fi], phrases[split][pi], spec.value(rng));
      add(split, "negative", category, `${split}${fi}`, `${split}${pi}`, text, []);
    }
  }
  // Seed-stable shuffle, then stable ids.
  for (let i = rows.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [rows[i], rows[j]] = [rows[j], rows[i]]; }
  return rows.map((row, i) => ({ case_id: `v2-${String(i).padStart(5, "0")}`, ...row }));
}

export function corpusManifest(rows, seed = DEFAULT_SEED) {
  const count = (pred) => rows.filter(pred).length;
  const bySplit = Object.fromEntries(SPLITS.map(s => [s, { records: count(r => r.split === s), positive: count(r => r.split === s && r.kind !== "negative"), negative: count(r => r.split === s && r.kind === "negative"), entities: rows.filter(r => r.split === s).reduce((n, r) => n + r.entities.length, 0) }]));
  const entityCounts = {}; for (const r of rows) for (const e of r.entities) { entityCounts[e.label] ??= { train: 0, dev: 0, test: 0 }; entityCounts[e.label][r.split]++; }
  const negativeCounts = {}; for (const r of rows) if (r.kind === "negative") { negativeCounts[r.category] ??= { train: 0, dev: 0, test: 0 }; negativeCounts[r.category][r.split]++; }
  return { corpus_version: CORPUS_VERSION, seed, records: rows.length, splits: bySplit, entity_counts: entityCounts, hard_negative_counts: negativeCounts, synthetic_only: true };
}
