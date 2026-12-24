// Phase 19: generic meaning for words that websites use differently. Redactron stays rules-only (no model, no network),
// so this is a small, readable vocabulary of concepts that recur across ordinary web interfaces: the same action or
// object under different words ("create" / "launch" / "new" / "add", "settings" / "preferences" / "configuration",
// "collaborators" / "members" / "people"). It is not a list of sites or workflows: nothing here names a website, and
// the same table serves every site. It only ranks and verifies; it never authorizes anything.
// Each group holds near-synonyms only. A live run showed what a loose group does: with tutorial, guide, docs and
// documentation in one group, "open tutorial" counted as reached on any "… documentation" page and steps were skipped.

/** @type {Array<[string, string[]]>} concept id → words and phrases (lower case; phrases are matched as whole words). */
const TABLE = [
  // actions
  [
    "create",
    ["create", "new", "add", "launch", "start", "make", "generate", "set up", "setup", "provision", "spin up", "plus"]
  ],
  [
    "delete",
    ["delete", "remove", "terminate", "destroy", "discard", "trash", "erase", "drop", "uninstall", "close account"]
  ],
  ["edit", ["edit", "change", "update", "modify", "rename", "configure", "customize", "customise", "adjust", "manage"]],
  ["save", ["save", "apply", "update", "confirm", "done", "finish", "keep changes", "save changes"]],
  ["search", ["search", "find", "look up", "lookup", "filter", "query"]],
  [
    "invite",
    [
      "invite",
      "invitation",
      "add people",
      "add member",
      "add members",
      "add collaborator",
      "add user",
      "add users",
      "share",
      "grant access",
      "add teammate"
    ]
  ],
  ["buy", ["buy", "purchase", "checkout", "check out", "order", "pay", "add to cart", "add to basket", "add to bag"]],
  ["compare", ["compare", "comparison", "versus", "vs"]],
  ["signin", ["sign in", "log in", "login", "signin"]],
  ["signout", ["sign out", "log out", "logout", "signout"]],
  ["upload", ["upload", "import", "attach"]],
  ["download", ["download", "export"]],
  ["next", ["next", "continue", "proceed", "go on"]],
  // places and objects
  [
    "settings",
    ["settings", "setting", "preferences", "preference", "options", "configuration", "config", "control panel"]
  ],
  ["account", ["account", "profile", "my account", "user profile", "personal info", "personal details"]],
  [
    "members",
    [
      "collaborators",
      "collaborator",
      "members",
      "member",
      "people",
      "team",
      "teams",
      "users",
      "access",
      "contributors",
      "teammates",
      "staff"
    ]
  ],
  ["billing", ["billing", "payments", "payment"]], // Phase 21: invoices and subscriptions are parts of billing, not other words for it
  ["security", ["security", "password", "two-factor", "2fa", "mfa", "authentication", "passkeys"]],
  ["help", ["help", "support", "faq", "help center", "help centre"]],
  ["home", ["home", "homepage", "start page", "console home"]],
  ["notifications", ["notifications", "notification", "alerts", "alert"]],
  ["message", ["message", "messages", "inbox", "mail", "email", "chat"]],
  ["cart", ["cart", "basket", "bag", "shopping cart"]],
  ["product", ["product", "products", "item", "items", "listing", "listings"]],
  [
    "project",
    ["project", "projects", "repository", "repositories", "repo", "repos", "workspace", "workspaces", "board", "boards"]
  ],
  ["file", ["file", "files", "document", "documents"]],
  [
    "server",
    [
      "instance",
      "instances",
      "server",
      "servers",
      "virtual machine",
      "virtual machines",
      "vm",
      "vms",
      "droplet",
      "droplets",
      "compute engine"
    ]
  ],
  ["database", ["database", "databases", "db", "cluster", "clusters"]],
  [
    "menu",
    [
      "menu",
      "navigation",
      "nav",
      "more",
      "all services",
      "services",
      "browse",
      "sidebar",
      "main menu",
      "open menu",
      "expand"
    ]
  ],
  ["name", ["name", "title", "label", "display name"]],
  [
    "success",
    [
      "success",
      "successfully",
      "created",
      "launched",
      "saved",
      "updated",
      "deleted",
      "removed",
      "sent",
      "invited",
      "complete",
      "completed"
    ]
  ]
];
const WORD = /[\p{L}\p{N}]+/gu;
const normalize = text =>
  ` ${(
    String(text || "")
      .toLocaleLowerCase()
      .match(WORD) || []
  ).join(" ")} `;
const BY_PHRASE = TABLE.flatMap(([id, words]) => words.map(word => [` ${word} `, id])).sort(
  (a, b) => b[0].length - a[0].length
);

/** The concepts a piece of text mentions. "Launch instance" → {create, server}; "Add people" → {create, invite, members}. */
export function conceptsOf(text) {
  const value = normalize(text),
    found = new Set();
  for (const [phrase, id] of BY_PHRASE) if (value.includes(phrase)) found.add(id);
  return found;
}
/** Concepts that say where the user is going rather than what to do; they do not make two labels mean the same. */
const VAGUE = new Set(["next", "menu", "name", "success"]);
/**
 * How much of what the goal means is also what the control means: the share of the goal's concepts that the control
 * has (0..1). Lexical overlap is scored elsewhere; this adds the cases where the words differ.
 */
export function conceptOverlap(goal, control) {
  const wanted = [...conceptsOf(goal)].filter(id => !VAGUE.has(id));
  if (!wanted.length) return 0;
  const has = conceptsOf(control);
  return wanted.filter(id => has.has(id)).length / wanted.length;
}
/** True when two words mean the same concept here ("invitation" and "invite", "preferences" and "settings"). */
export function sameConcept(a, b) {
  const x = conceptsOf(a);
  if (!x.size) return false;
  for (const id of conceptsOf(b)) if (x.has(id) && !VAGUE.has(id)) return true;
  return false;
}
/**
 * The control means everything the step means: the step names at least two concepts (an action and what it acts on)
 * and the control has all of them. "Launch instance" fully means "create an instance"; "Create bucket" does not.
 */
export function fullMeaning(goal, control) {
  const wanted = [...conceptsOf(goal)].filter(id => !VAGUE.has(id));
  if (wanted.length < 2) return false;
  const has = conceptsOf(control);
  return wanted.every(id => has.has(id));
}
export function isMenuControl(text) {
  return conceptsOf(text).has("menu");
}
export function saysSuccess(text) {
  return conceptsOf(text).has("success");
}
