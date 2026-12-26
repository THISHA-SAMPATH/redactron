// Phase 28: replace people's handles and names in live captures with stand-ins, by rule (no list of real names is
// kept anywhere). Page structure, roles, rids and every other word stay as captured.
//   - a link to a user profile (path ending /user, as on Hacker News): its text is a handle -> userNN
//   - a "from" link naming github.com/<handle> or twitter.com|x.com/<handle> -> handleNN
//   - GitHub's "commits by <handle> <Full Name> (<handle>)" -> contributorNN / Contributor NN
// Each handle or name found is then replaced everywhere on its own page (all string fields, title, headings), as a
// whole word, case-insensitively, with the same stand-in.
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function scrubPeople(snapshot) {
  const found = new Map(), count = { user: 0, handle: 0, contributor: 0 };
  const add = (value, kind, label) => {
    if (value && value.length >= 2 && !found.has(value.toLowerCase())) found.set(value.toLowerCase(), label || `${kind}${String(++count[kind]).padStart(2, "0")}`);
    return found.get(value.toLowerCase());
  };
  for (const el of snapshot.elements) {
    const name = String(el.accessibleName || "").trim();
    if (/\/user$/.test(el.destination || "") && /^[\w-]{2,40}$/.test(name)) add(name, "user");
    const from = /^(?:github\.com|twitter\.com|x\.com)\/([\w-]{2,40})$/i.exec(name);
    if (from) add(from[1], "handle");
    const commits = /^commits by (\S+) (.+) \(\1\)$/.exec(name);
    if (commits) {
      const stand = add(commits[1], "contributor");
      add(commits[2], "contributor", `Contributor ${stand.slice(-2)}`);
    }
  }
  if (!found.size) return { snapshot, replaced: 0 };
  // Longest first, so a full name is replaced before any part of it.
  const pairs = [...found].sort((a, b) => b[0].length - a[0].length).map(([value, stand]) => [new RegExp(`(?<![\\w-])${escape(value)}(?![\\w-])`, "gi"), stand]);
  const scrub = text => pairs.reduce((out, [pattern, stand]) => out.replace(pattern, stand), text);
  const walk = value => (typeof value === "string" ? scrub(value) : Array.isArray(value) ? value.map(walk) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === "rid" ? v : walk(v)])) : value);
  return { snapshot: walk(snapshot), replaced: found.size };
}
