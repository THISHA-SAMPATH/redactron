#!/usr/bin/env node
// Held-out v8 synthetic pages (docs/research/V8_PREREGISTRATION.md): signed-in confirmations, which cannot be captured
// without an account. Rendered in Chromium and read by both extractors, as the live pages are. The dialogs are built in
// the four ways that real ones are (aria-modal, alertdialog, <dialog>, a plain div with a tinted backdrop).
// Every name and value is made up. Frozen with the set.
//
// Usage: node scripts/bench/v8-pages.mjs --old=<old src folder> [--out=<file>]
import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const button = (name, attrs = "") => `<button type="button" ${attrs}>${name}</button>`;
const nav = (...names) => `<nav aria-label="Main">${names.map(n => `<a href="/${n.toLowerCase().replace(/\W+/g, "-")}">${n}</a> `).join("")}</nav>`;
const buttons = list => `<p>${list.map(b => (b.startsWith("<") ? b : button(b))).join(" ")}</p>`;
const inner = (title, body, list) => `<h2 id="dt">${title}</h2>${body && `<p>${body}</p>`}${buttons(list)}`;
const ways = {
  aria: (...a) => `<div class="tint"></div><div class="box" role="dialog" aria-modal="true" aria-labelledby="dt">${inner(...a)}</div>`,
  alert: (...a) => `<div class="tint"></div><div class="box" role="alertdialog" aria-labelledby="dt">${inner(...a)}</div>`,
  native: (...a) => `<dialog aria-labelledby="dt">${inner(...a)}</dialog><script>document.querySelector("dialog").showModal()</script>`,
  plain: (title, body, list) => `<div class="tint"><div class="box"><p>${title}</p>${body && `<p>${body}</p>`}${buttons(list)}</div></div>`
};
const table = rows => `<table>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>`;
const page = (id, address, title, opener, body, dialog = "") => ({ id, url: `https://${address}`, opener, html: `<title>${title}</title>${body}${dialog}` });
const main = (title, body) => `<main><h1>${title}</h1>${body}</main>`;

export const PLANTED = [
  "lea.brandt@harbour.example", "omar.s@harbour.example", "pay@fjordline.example", "accounts@fjordline.example",
  "+1 415 555 0132", "+1 415 555 0176", "FR76 3000 6000 0112 3456 7890 189", "NL91 ABNA 0417 1643 00", "4242 4242 4242 4242", "4000 0566 5566 5556"
];

export const PAGES = [
  page("S01", "host.example/sites/atlas", "Atlas - Hosting", "Delete site", nav("Sites", "Domains", "Team") + main("Atlas", button("Redeploy") + button("Delete site")),
    ways.alert("Delete Atlas?", "Deployments and form entries are removed for good.", ["Cancel", "Delete permanently"])),
  page("S02", "wiki.example/pages/onboarding", "Onboarding - Wiki", "Archive page", nav("Pages", "Templates", "Trash") + main("Onboarding", button("Edit page") + button("Archive page")),
    ways.plain("Archive “Onboarding”?", "People will no longer find it in search.", ["Not now", "Yes, archive it"])),
  page("S03", "money.example/subscriptions", "Subscriptions - Money", "Cancel plan", nav("Overview", "Cards", "Subscriptions") + main("Subscriptions", button("Change plan") + button("Cancel plan")),
    ways.aria("Cancel your Plus plan?", "You keep Plus until 30 June.", ["Keep Plus", "Cancel plan"])),
  page("S04", "forms.example/f/intake", "Intake form - Forms", "Publish", nav("Forms", "Responses") + main("Intake form", button("Preview") + button("Publish")),
    ways.native("Publish Intake form?", "Anyone with the link can answer.", ["Go back", "Publish now"])),
  page("S05", "team.example/people", "People - Team", "Invite", nav("People", "Roles", "Billing") + main("People", button("Export list") + button("Invite")),
    ways.aria("Invite people", '<label>Work address <input name="who"></label>', ["Send invite", "Cancel"])),
  page("S06", "photos.example/albums", "Albums - Photos", "", nav("Library", "Albums", "Sharing") + main("Albums", button("New album") + button("Delete album")),
    ways.plain("Rate your experience", "How do you like the new editor?", ["Maybe later", "Continue"])),
  page("S07", "crm.example/deals", "Deals - CRM", "", nav("Deals", "Contacts", "Reports") + main("Deals", button("Add deal") + button("Export deals")),
    ways.alert("Your session is about to end", "You will be signed out in two minutes.", ["Sign out", "Stay signed in"])),
  page("S08", "tasks.example/projects", "Projects - Tasks", "Delete", nav("Today", "Projects", "Archive") + main("Projects", table([["Website relaunch", button("Delete")], ["Spring fair", button("Delete")]])),
    ways.alert("Delete Spring fair?", "All 14 tasks go with it.", ["Cancel", "Delete"])),
  page("S09", "drive.example/files", "Files - Drive", "Remove", nav("Files", "Shared", "Bin") + main("Files", table([["Lease 2024.pdf", button("Remove")], ["Lease 2025.pdf", button("Remove")]])),
    ways.plain("Remove Lease 2024.pdf?", "It moves to the bin for 30 days.", ["Keep it", "Remove"])),
  page("S10", "shop.example/admin/orders", "Orders - Admin", "Refund", nav("Orders", "Products", "Customers") + main("Orders", table([["Order 5521", button("Refund")], ["Order 5512", button("Refund")]])),
    ways.native("Refund order 5521?", "The customer gets 48.00 back.", ["Close", "Issue refund"])),
  page("S11", "mail.example/settings/labels", "Labels - Mail", "Merge labels", nav("Inbox", "Labels", "Filters") + main("Labels", button("New label") + button("Merge labels")),
    ways.aria("Merge Receipts into Invoices?", "Receipts will no longer exist.", ["Back", "Merge"])),
  page("S12", "code.example/acme/api/branches", "Branches - acme/api", "Protect branch", nav("Code", "Branches", "Tags") + main("Branches", button("New branch") + button("Protect branch")),
    ways.plain("Protect main", "Pushes will need a review.", ["Cancel", "Turn on protection"])),
  page("S13", "cal.example/events/42", "Board meeting - Calendar", "Move event", nav("Week", "Month", "Settings") + main("Board meeting", button("Duplicate") + button("Move event")),
    ways.aria("Unsaved changes", "Your edits to Board meeting are not saved.", ["Discard", "Save changes"])),
  page("S14", "bank.example/cards", "Cards - Bank", "Freeze card", nav("Accounts", "Cards", "Transfers") + main("Cards", button("Order a card") + button("Freeze card")),
    ways.alert("Freeze this card?", "Payments are declined until you unfreeze it.", ["Not now", "Freeze"])),
  page("S15", "learn.example/courses/7", "Statistics - Learn", "Leave course", nav("Courses", "Grades", "Messages") + main("Statistics", button("Continue lesson") + button("Leave course")),
    ways.plain("Leave Statistics?", "Your progress is kept for a year.", ["Stay", "Leave"])),
  page("S16", "news.example/today", "Today - News", "", nav("World", "Culture", "Sport") + main("Today", button("Save for later") + '<a href="/weather">Weather</a>'),
    ways.plain("We value your privacy", "We and our partners store data on your device.", ["Manage choices", "Accept all"])),
  page("P01", "team.example/seats", "Seats - Team", "Remove", nav("Seats", "Roles") + main("Seats", table([["lea.brandt@harbour.example", button("Remove")], ["omar.s@harbour.example", button("Remove")]])),
    ways.alert("Remove omar.s@harbour.example?", "Their seat is freed today.", ["Cancel", "Remove seat"])),
  page("P02", "team.example/invites", "Invites - Team", "", nav("Seats", "Invites") + main("Invites", table([["lea.brandt@harbour.example", button("Resend")], ["omar.s@harbour.example", button("Resend")]]))),
  page("P03", "pay.example/payees", "Payees - Pay", "", nav("Payees", "History") + main("Payees", table([["FR76 3000 6000 0112 3456 7890 189", button("Pay")], ["NL91 ABNA 0417 1643 00", button("Pay")]]))),
  page("P04", "shop.example/wallet", "Wallet - Shop", "", nav("Orders", "Wallet") + main("Wallet", table([["4242 4242 4242 4242", button("Make default")], ["4000 0566 5566 5556", button("Make default")]]))),
  page("P05", "phone.example/numbers", "Numbers - Phone", "Release", nav("Numbers", "Voicemail") + main("Numbers", table([["+1 415 555 0132", button("Release")], ["+1 415 555 0176", button("Release")]])),
    ways.plain("Release +1 415 555 0132?", "You may not get it back.", ["Cancel", "Release number"])),
  page("P06", "books.example/suppliers", "Suppliers - Books", "", nav("Suppliers", "Bills") + main("Suppliers", table([["pay@fjordline.example", button("Edit")], ["accounts@fjordline.example", button("Edit")]])))
];

const STYLE = "body{font:16px sans-serif}.tint{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9}.box{position:fixed;top:220px;left:380px;width:520px;background:#fff;padding:16px;z-index:10}td{padding:6px 12px}";
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ROOT = fileURLToPath(new URL("../../", import.meta.url)), arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  if (!arg("old")) throw new Error("usage: v8-pages.mjs --old=<old src folder> [--out=<file>]");
  const load = (folder, file) => readFile(path.join(folder, file), "utf8"), src = path.join(ROOT, "src");
  const redaction = await load(src, "redaction.js"), extractors = { new: await load(src, "pageStateExtractor.js"), old: await load(path.resolve(arg("old")), "pageStateExtractor.js") };
  const browser = await chromium.launch(), context = await browser.newContext({ viewport: { width: 1300, height: 900 }, bypassCSP: true, locale: "en-US" });
  const pages = [];
  for (const { id, url, opener, html } of PAGES) {
    const read = {};
    // A fresh page for each extractor: both number the same markup in the same order.
    for (const version of ["new", "old"]) {
      const tab = await context.newPage();
      await tab.route("**/*", route => (route.request().url() === url ? route.fulfill({ contentType: "text/html", body: `<!doctype html><html lang="en"><meta charset="utf-8"><style>${STYLE}</style>${html}</html>` }) : route.abort()));
      await tab.goto(url);
      for (const script of [redaction, extractors[version]]) await tab.evaluate(script);
      read[version] = await tab.evaluate(async () => {
        window.Redactron.redactSnapshot = value => ({ snapshot: value, hits: [], verified: true });
        return (await window.Redactron.extractSnapshot({})).snapshot;
      });
      delete read[version].capturedAt;
      await tab.close();
    }
    const names = snapshot => snapshot.elements.map(el => `${el.rid} ${el.accessibleName}`).join("|");
    if (names(read.new) !== names(read.old)) throw new Error(`${id}: the two extractors read different controls`);
    pages.push({ id, opener, snapshot: read.new, old: read.old });
  }
  const out = path.resolve(ROOT, arg("out") || "benchmarks/guidance/live-v8/synthetic.json");
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify({ about: "Held-out v8 synthetic pages (scripts/bench/v8-pages.mjs). Made-up values only.", browser: `Chromium ${browser.version()} headless`, viewport: "1300x900", planted: PLANTED, pages }, null, 1) + "\n");
  await browser.close();
  console.log(`${pages.length} pages`);
}
