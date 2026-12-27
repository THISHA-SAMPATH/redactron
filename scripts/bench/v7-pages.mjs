// Held-out v7 synthetic pages (docs/research/V7_PREREGISTRATION.md): signed-in menus and dialogs, which cannot be
// captured without an account. Rendered in Chromium and read by the shipped extractor (scripts/bench/capture-v7.mjs).
// Button wording follows what common products say. Every name and value is made up. Frozen with the set.
const button = (name, attrs = "") => `<button type="button" ${attrs}>${name}</button>`;
const nav = (...names) => `<nav aria-label="Main">${names.map(n => `<a href="/${n.toLowerCase().replace(/\W+/g, "-")}">${n}</a> `).join("")}</nav>`;
const dialog = (title, body, ...buttons) => `<div role="dialog" aria-modal="true" aria-labelledby="dt"><h2 id="dt">${title}</h2>${body}<p>${buttons.map(b => (b.startsWith("<") ? b : button(b))).join(" ")}</p></div>`;
const menu = (...names) => `<div role="menu">${names.map(n => `<div role="menuitem" tabindex="-1" onclick="0">${n}</div>`).join("")}</div>`;
const table = (head, rows) => `<table><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>`;
const page = (id, path, title, opener, body) => ({ id, url: `https://${path}`, opener, html: `<title>${title}</title>${body}` });

export const PLANTED = [
  "mara.lind@post.example", "t.okafor@post.example", "billing@northwind.example", "ines.b@studio.example", "ravi@studio.example",
  "+1 212 555 0147", "+1 212 555 0198", "+44 20 7946 0321",
  "GB29 NWBK 6016 1331 9268 19", "DE89 3704 0044 0532 0130 00",
  "4111 1111 1111 1111", "5555 5555 5555 4444"
];

export const PAGES = [
  page("D01", "code.example/acme/site/settings", "Settings - acme/site", "Delete this repository",
    nav("Code", "Issues", "Pulls") + `<main><h1>Danger zone</h1>${button("Change visibility")}${button("Transfer ownership")}${button("Delete this repository")}</main>` +
    dialog("Delete acme/site", "<p>This removes the code, issues and wiki.</p>", button("Close dialog", 'aria-label="Close dialog"'), "I want to delete this repository")),
  page("D02", "mail.example/drafts", "Drafts - Mail", "Discard",
    nav("Inbox", "Sent", "Drafts") + `<main><h1>Drafts</h1>${button("Compose")}${button("Discard")}</main>` + dialog("Discard draft?", "<p>You can't undo this.</p>", "Keep editing", "Discard draft")),
  page("D03", "chat.example/channels/design", "design - Chat", "Leave channel",
    nav("Home", "Threads", "Files") + `<main><h1>design</h1>${button("Channel details")}${button("Leave channel")}</main>` + dialog("Leave #design?", "<p>You need an invitation to come back.</p>", "Stay", "Leave Channel")),
  page("D04", "crm.example/contacts", "Contacts - CRM", "Create contact",
    nav("Contacts", "Companies", "Deals") + `<main><h1>Contacts</h1>${button("Import")}${button("Create contact")}</main>` +
    dialog("Create contact", '<label>First name <input name="first"></label><label>Company <input name="company"></label>', "Create", "Create and add another", "Cancel")),
  page("D05", "docs.example/folders", "My folders - Docs", "New folder",
    nav("Home", "Shared", "Starred") + `<main><h1>My folders</h1>${button("New folder")}${button("Upload")}</main>` + dialog("New folder", '<label>Folder name <input name="folder"></label>', "Cancel", "Create")),
  page("D06", "cal.example/week", "Week - Calendar", "Edit event",
    nav("Day", "Week", "Month") + `<main><h1>Week 12</h1>${button("Today")}${button("Edit event")}</main>` + dialog("Edit event", '<label>Event title <input name="t" value="Planning"></label>', "Discard changes", "Save")),
  page("D07", "shop.example/orders", "Your orders - Shop", "Cancel order",
    nav("Orders", "Returns", "Wishlist") + `<main><h1>Your orders</h1>${button("Track package")}${button("Cancel order")}</main>` + dialog("Cancel this order?", "<p>The refund takes 3 days.</p>", "Keep order", "Cancel order")),
  page("D08", "news.example/today", "Today - News", "",
    nav("World", "Business", "Sport") + `<main><h1>Today</h1><a href="/a1">Harbour reopens after storm</a></main>` + dialog("Get our morning newsletter", '<label>Your address <input name="a"></label>', button("Close", 'aria-label="Close"'), "Sign me up", "No thanks")),
  page("D09", "app.example/boards", "Boards - Tasks", "",
    nav("Boards", "Timeline", "Reports") + `<main><h1>Boards</h1>${button("New board")}${button("Archive board")}</main>` + dialog("What's new in Tasks", "<p>Timelines are faster.</p>", "Skip", "Take a look")),
  page("D10", "files.example/all", "All files - Files", "More actions",
    nav("Recent", "Photos", "Deleted files") + `<main><h1>All files</h1>${table(["Name", ""], [["Quarterly budget", button("More actions")], ["Offsite photos", button("Share")]])}</main>` + menu("Download", "Copy link", "Move to", "Rename", "Move to bin")),
  page("D11", "tasks.example/list", "My tasks - Tasks", "Task options",
    nav("Today", "Upcoming", "Projects") + `<main><h1>My tasks</h1>${button("Add task")}${button("Task options")}</main>` + menu("Edit task", "Set due date", "Duplicate", "Copy link to task", "Delete task")),
  page("D12", "team.example/people", "People - Team", "Account menu",
    nav("People", "Projects", "Insights") + `<main><h1>People</h1>${button("Invite people")}</main>` + menu("View profile", "Set status", "Preferences", "Help centre", "Log out")),
  page("D13", "team.example/members", "Members - Team", "Remove",
    nav("Members", "Roles", "Billing") + `<main><h1>Members</h1>${table(["Name", ""], [["Studio North", button("Remove")], ["Studio South", button("Remove")]])}</main>` + dialog("Remove Studio North?", "<p>They lose access at once.</p>", "Never mind", "Remove member")),
  page("D14", "bill.example/plan", "Plan - Billing", "Change plan",
    nav("Plan", "Invoices", "Usage") + `<main><h1>Your plan</h1>${button("Change plan")}${button("Cancel subscription")}</main>` + dialog("Change plan", '<label><input type="radio" name="p"> Starter</label><label><input type="radio" name="p"> Business</label>', "Go back", "Continue")),
  page("D15", "photos.example/albums", "Albums - Photos", "",
    nav("Photos", "Albums", "Sharing") + `<main><h1>Albums</h1>${button("Create album")}${button("Delete album")}</main>` + dialog("Back up your photos", "<p>Backup is off on this computer.</p>", "Not now", "Continue")),
  page("D16", "cloud.example/servers", "Servers - Cloud", "Reboot",
    nav("Servers", "Volumes", "Networks") + `<main><h1>Servers</h1>${button("Create server")}${button("Reboot")}${button("Delete server")}</main>` + dialog("Reboot web-1?", "<p>It is offline for a minute.</p>", "Cancel", "Reboot now")),
  page("D17", "learn.example/course", "Course - Learn", "",
    nav("Courses", "Grades", "Messages") + `<main><h1>Statistics 1</h1><a href="/lesson-4">Lesson 4</a>${button("Submit assignment")}</main>` + dialog("This site uses cookies", "<p>We use them for statistics.</p>", "Accept all", "Only necessary", "Cookie settings")),
  page("D18", "forms.example/survey", "Survey - Forms", "Publish",
    nav("Questions", "Responses", "Settings") + `<main><h1>Customer survey</h1>${button("Preview")}${button("Publish")}</main>` + dialog("Publish form", "<p>Anyone with the link can answer.</p>", "Dismiss", "Publish")),
  page("D19", "notes.example/all", "All notes - Notes", "Note actions",
    nav("Notes", "Notebooks", "Tags") + `<main><h1>All notes</h1>${button("New note")}</main>` + menu("Pin to top", "Move to notebook", "Export as PDF", "Move to Trash")),
  page("D20", "music.example/library", "Library - Music", "Playlist options",
    nav("Home", "Search", "Library") + `<main><h1>Library</h1>${button("New playlist")}</main>` + menu("Add to queue", "Edit details", "Make private", "Remove from library")),
  page("P01", "mail.example/inbox", "Inbox - Mail", "",
    nav("Inbox", "Sent") + `<main><h1>Inbox</h1><ul><li><a href="/m1">mara.lind@post.example: Lease papers</a></li><li><a href="/m2">t.okafor@post.example: Lunch</a></li><li><a href="/m3">billing@northwind.example: Statement</a></li></ul></main>`),
  page("P02", "team.example/seats", "Seats - Team", "",
    nav("Seats", "Roles") + `<main><h1>Seats</h1>${table(["Address", ""], [["ines.b@studio.example", button("Revoke seat")], ["ravi@studio.example", button("Revoke seat")]])}</main>`),
  page("P03", "bank.example/payees", "Payees - Bank", "",
    nav("Accounts", "Payees") + `<main><h1>Payees</h1>${button("Add payee")}${table(["Account", ""], [["GB29 NWBK 6016 1331 9268 19", button("Edit")], ["DE89 3704 0044 0532 0130 00", button("Edit")]])}</main>`),
  page("P04", "phone.example/calls", "Calls - Phone", "",
    nav("Calls", "Voicemail") + `<main><h1>Calls</h1>${table(["Number", "", ""], [["+1 212 555 0147", button("Call back"), button("Block")], ["+1 212 555 0198", button("Call back"), button("Block")]])}</main>`),
  page("P05", "wallet.example/cards", "Cards - Wallet", "",
    nav("Cards", "Passes") + `<main><h1>Cards</h1>${table(["Card", ""], [["4111 1111 1111 1111", button("Remove")], ["5555 5555 5555 4444", button("Remove")]])}</main>`),
  page("P06", "team.example/seats", "Seats - Team", "Revoke seat",
    nav("Seats", "Roles") + `<main><h1>Seats</h1>${table(["Address", ""], [["ines.b@studio.example", button("Revoke seat")], ["ravi@studio.example", button("Revoke seat")]])}</main>` + dialog("Revoke the seat of ravi@studio.example?", "<p>They are signed out.</p>", "Keep seat", "Revoke seat now")),
  page("P07", "contacts.example/edit", "Contacts", "Add to favourites",
    nav("All", "Favourites") + `<main><h1>Contacts</h1>${button("New contact")}</main>` + dialog("Which number for favourites?", "", "+44 20 7946 0321", "+1 212 555 0147", "Close"))
];
