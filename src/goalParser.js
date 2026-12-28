// Phase 26: one reader of a goal's words. The task planner (src/taskEngine.js), the step planner (decomposeGoal in
// src/agentLoop.js) and the fill detector (inferModality in src/semanticFallback.js) used to read goals with three
// different word lists and disagreed: "upload my resume" was a play request (the noun "resume" was the only verb
// any of them knew), "search for delete account" was a deletion to one and a search to another, and "download",
// "cancel", "print" or "export" were no verbs at all. All three now take the clause's verb from here.
//
// Pure: works on already-redacted text ([GOAL_<TYPE>_<n>] placeholders), holds nothing, authorizes nothing. What a
// verb means here only decides how a step is described, verified and planned; every action still needs grounding,
// policy and its own approval in the side panel.

// Words that start a new step when they follow "and" ("open settings and find collaborators").
export const VERB = String.raw`open|go|navigate|visit|view|show|see|access|browse|find|locate|look|read|click|select|choose|tap|press|switch|type|enter|fill|write|input|search|put|create|add|invite|make|generate|build|launch|new|upload|follow|subscribe|book|reserve|prepare|start|begin|draft|compose|edit|update|change|modify|rename|set|save|enable|disable|turn\s+(?:on|off)|delete|remove|cancel|unsubscribe|unfollow|leave|withdraw|join|donate|transfer|archive|unarchive|mute|unmute|pin|unpin|block|unblock|lock|unlock|restore|recover|renew|reschedule|close|dismiss|hide|skip|play|resume|download|export|print|complete|submit|send|finish|confirm|finali[sz]e|pay|purchase|checkout|help|revoke|deactivate|terminate|uninstall|disconnect|erase|destroy|restart|reboot|reset|suspend|publish|unpublish|approve|reject|decline|assign|unassign|merge|deploy|log\s+out|sign\s+out`;
// Canonical verb for each kind of clause. "prepare an invitation" opens the invitation form; it does not send it.
/** @type {Array<[string, RegExp]>} */
const INTENTS = [
  // Phase 27: "donate" and "transfer" move money like "pay": Redactron may reach the place, the user does it.
  [
    "handoff",
    /\b(complete|submit|send|finish|confirm|finali[sz]e|pay|purchase|checkout|donate|transfer|place\s+(?:the\s+)?order)\b/i
  ],
  ["fill", /\b(type|enter|fill|write|input|put|search(?:\s+for)?)\b/i],
  // Phase 26: "upload", "follow", "subscribe", "book" and "reserve" add something, like "create" (consequential).
  // Phase 27: "join" adds a membership, like "follow".
  ["create", /\b(create|add|invite|make|generate|build|launch|new|upload|follow|subscribe|book|reserve|join)\b/i],
  // Phase 26: "enable", "disable", "turn on" and "turn off" change a setting.
  // Phase 27: state changes that keep the thing: archive, mute, pin, block, lock and their undoing, restore, renew,
  // reschedule.
  [
    "edit",
    /\b(edit|update|change|modify|rename|set|save|enable|disable|turn\s+(?:on|off)|archive|unarchive|mute|unmute|pin|unpin|block|unblock|lock|unlock|restore|recover|renew|reschedule)\b/i
  ],
  // Phase 21: "close" closes a banner or dialog; "close my account" is a removal (see intentOf).
  ["dismiss", /\b(dismiss|close|hide|skip)\b/i],
  // Phase 26: "cancel my subscription", "unsubscribe", "unfollow" remove something.
  // Phase 27: "leave the group" and "withdraw my application" end something ("leave a review" adds one: intentOf).
  ["delete", /\b(delete|remove|cancel|unsubscribe|unfollow|leave|withdraw)\b/i],
  ["play", /\b(play|resume)\b/i],
  // Phase 26: "download", "export" and "print" get something that is already there; nothing is added or changed.
  [
    "open",
    /\b(open|go|navigate|visit|view|show|see|access|browse|find|locate|look|read|click|select|choose|tap|press|switch|prepare|start|begin|draft|compose|download|export|print)\b/i
  ]
];
// Phase 26: the create verbs that mean a new thing made through a form (reach the area, open the form, commit). Other
// adding verbs ("follow", "book", "upload") are one step in the user's own words.
export const FORM_CREATE = /^(?:create|add|invite|make|generate|build|launch|new)$/i;
// Phase 26: verbs that get something already there; a step keeps them in its objective ("download my data", not
// "open data").
// "start the server" is the same: a page about the server is not the server started.
export const GET_VERB = /^(?:download|export|print|start|begin)$/i;
// Verbs that act, read only as the clause's first word: many are nouns elsewhere ("password reset", "publish settings"
// after "my"). They used to be no verbs at all, so "restart the server" was read as going to a place and finished as
// soon as a page or dialog said "server", and "revoke the invite" was read by its next known word, as creating one.
/** @type {Array<[string, RegExp]>} */
const FIRST_WORD_ACTS = [
  ["create", /^(attach)\b/i],
  ["delete", /^(discard|revoke|deactivate|terminate|uninstall|disconnect|erase|destroy)\b/i],
  [
    "edit",
    /^(restart|reboot|reset|suspend|publish|unpublish|approve|reject|decline|accept|assign|unassign|duplicate|clone|merge|sync|stop|pause|deploy|install|move|connect|rate|translate|activate|reactivate|replace|refresh|clear|empty|undo|log\s+out|sign\s+out|log\s+off)\b/i
  ]
];
// "Install guide", "merge requests", "rate limits" and "print settings" name a place. Only without "the" or "my", and
// only for words that commonly name one: "clear history" and "reset settings" are actions.
const PLACE_NAME =
  /^\s*(?:print\s+(?:settings|preferences|options|preview)\s*$|(?:install|rate|sync|clone|move|connect|replace|publish|duplicate|merge|deploy|approve|assign|translate)\s+(?!(?:the|this|that|these|those|my|our|your|his|her|their|an?|all|every)\s)(?:[\p{L}\p{N}-]+\s+)?(?:settings|preferences|options|guides?|docs|documentation|logs?|history|lists?|policy|policies|limits?|requests|status|overview|dashboard|reference|instructions|tutorials?|examples)(?:\s+(?:page|section|tab))?\s*[.!?]*\s*$)/iu;
export const isPlaceName = clause => PLACE_NAME.test(String(clause || "").replace(LEAD_IN, ""));
// Any other first word that is followed by what it acts on ("frobnicate the seat") is a verb too, and one nobody knows
// is treated as an action: it needs its own click to be finished. Not the words that ask, point or only look.
const ACTS_ON = /^(\p{L}{3,})\s+(?:the|this|that|these|those|my|our|your|his|her|their|an?|all|every)\s/iu;
// Nor a plural ("orders this month", "messages my team sent") or a word before a time ("revenue this year").
const unknownVerb = text => {
  const word = ACTS_ON.exec(text)?.[1] || "";
  const noun =
    /[^s]s$/i.test(word) ||
    /^\S+\s+(?:this|that|every|all)\s+(?:day|week|weekend|month|quarter|year|morning|afternoon|evening|time)\b/i.test(text);
  return word && !noun && !NO_ACT.has(word.toLocaleLowerCase()) ? word : "";
};
/**
 * "open the team page and ban the user" is two steps, though "ban" is in no list. Not in a clause that types something:
 * its words are the user's text.
 */
export function splitUnknownVerbs(clause) {
  if (leadingVerb(clause)?.intent === "fill") return [clause];
  const parts = [];
  let from = 0;
  for (const match of clause.matchAll(/\sand\s+/giu)) {
    const rest = clause.slice(match.index + match[0].length);
    if (!unknownVerb(rest) || !clause.slice(from, match.index).trim()) continue;
    parts.push(clause.slice(from, match.index));
    from = match.index + match[0].length;
  }
  return [...parts, clause.slice(from)];
}
const NO_ACT = new Set(
  "about all and any are both but can check compare contact continue did display does explain explore for from get has have how inspect into just learn let like list monitor near not now off onto only over review see show take tell than that the then these this those track try under use want was watch what when where which who whose why will with without".split(
    " "
  )
);
const LEAD_IN =
  /^\s*(?:(?:please|kindly|just|now|then|and|help\s+me(?:\s+to)?|can\s+you|could\s+you|i\s+(?:want|need|have)\s+to|i(?:'d|\s+would)\s+like\s+to|let's)\s+)*/i;
// Buttons that go on with something, and buttons that leave it.
const GOES_ON = /^(?:yes|ok|okay|confirm|continue|proceed)\b/i;
const WAY_OUT = /^(?:cancel|no|not now|keep|go back|never ?mind)\b/i;
/**
 * The page or an open dialog asks about the goal instead of showing its outcome. Only for a goal that does not say it
 * goes somewhere ("ban user 12", "settings"): its first word may be a verb no list knows, and "Ban user 12?" repeats
 * every word of it. "open the delete dialog" says where it goes, so that dialog is its outcome.
 */
export function asksAbout(clause, snapshot) {
  const text = String(clause || ""),
    start = LEAD_IN.exec(text)[0].length,
    verb = leadingVerb(text);
  if (verb?.intent === "open" && verb.index === start) return false;
  const first = (text.slice(start).toLocaleLowerCase().match(WORD) || [""])[0],
    controls = (snapshot?.elements || []).map(el => ({ el, name: String(el.accessibleName || "").trim() }));
  if (controls.some(({ el }) => el.inActiveLayer && /\?\s*$/.test(String(el.dialogName || "")))) return true;
  const does = ({ el, name }) =>
    (el.inActiveLayer && GOES_ON.test(name)) ||
    (/^button$/i.test(String(el.role || el.tag || "")) && (name.toLocaleLowerCase().match(WORD) || [])[0] === first);
  return controls.some(({ name }) => WAY_OUT.test(name)) && controls.some(does);
}
// Phase 26: a position in a list ("the second draft", "the last order") is not part of what is named. Redactron never
// picks by position: same-named controls stay the user's choice in the side panel.
const ORDINAL = /^(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|\d{1,3}(?:st|nd|rd|th))$/;
export const isOrdinal = word => ORDINAL.test(word);
const TOPIC_NOISE = new Set(
  "a an the of in on at for with from into onto to my me our your his her its their this that these those it them there here and or then now please navigate go open view show see access visit browse find locate look click select choose tap press switch prepare start begin compose page section tab menu link button new could would can you i want like".split(
    " "
  )
);
export const WORD = /[\p{L}\p{N}]+/gu;
export const PLACEHOLDER = /\[GOAL_[A-Z][A-Z0-9_]*_\d+\]/g;
// Phase 26: "resume" plays only something that plays; "resume my course" or "resume my application" opens it.
const MEDIA =
  /\b(songs?|tracks?|music|videos?|episodes?|podcasts?|shows?|movies?|films?|audio|albums?|playlists?|radio|stream|playback|watching|listening)\b/i;

// Phase 21: the clause's own verb decides, which is the first one in it: "find the send money page" opens a page
// (it used to be a hand-off, because "send" was checked first), "open the new arrivals" opens, not creates.
const OVERLAY =
  /\b(banner|dialog|pop-?up|modal|notice|message|tour|welcome|cookies?|announcement|overlay|prompt|notifications?|tips?|alert|survey|ads?|sidebar|panel|menu|drawer|toast|consent)\b/i;
/** @returns {{intent:string,index:number,word:string,acts?:boolean}|null} the clause's own verb; acts: FIRST_WORD_ACTS. */
export function leadingVerb(clause) {
  let best = null;
  for (const [intent, pattern] of INTENTS) {
    const match = pattern.exec(String(clause || ""));
    if (match && (!best || match.index < best.index)) best = { intent, index: match.index, word: match[1] };
  }
  const text = String(clause || ""),
    start = LEAD_IN.exec(text)[0].length;
  if (best?.index === start) return best;
  const rest = text.slice(start);
  if (isPlaceName(text)) return best;
  for (const [intent, pattern] of FIRST_WORD_ACTS) {
    const match = pattern.exec(rest);
    if (match) return { intent, index: start, word: match[1], acts: true };
  }
  const unknown = unknownVerb(rest);
  if (unknown) return { intent: "edit", index: start, word: unknown, acts: true };
  return best;
}
export function intentOf(clause) {
  const verb = leadingVerb(clause);
  if (!verb) return "open";
  // "close my account" removes something; only a banner, dialog or the like is dismissed.
  if (verb.intent === "dismiss" && !OVERLAY.test(clause)) return /close/i.test(verb.word) ? "delete" : "open";
  if (verb.intent === "play" && /^resume$/i.test(verb.word) && !MEDIA.test(clause)) return "open";
  // Phase 27: "leave a review" or "leave a comment" adds something; "leave the group" ends a membership.
  if (/^leave$/i.test(verb.word) && /\bleave\s+(?:a|an|some|your|my)\s+(?!group|team|chat|channel|server|community|club|organi[sz]ation|workspace|meeting|call)\w/i.test(clause))
    return "create";
  return verb.intent;
}
// The clause without its own verb: "delete the old board" -> "the old board".
export function withoutVerb(clause) {
  const text = String(clause || ""),
    verb = leadingVerb(text);
  return verb ? text.slice(0, verb.index) + " " + text.slice(verb.index + verb.word.length) : text;
}
// Words that name no target: "do it", "fix this", "click the button", "go there".
const VAGUE = new Set(
  "do fix this that thing things something stuff one ones there here whatever which what".split(" ")
);
// The words the step's objective is written in for the planner (src/agentLoop.js), which already understands
// "open X", "create X", "type V into X" and so on.
export const POLITE = /\b(help\s+me|please|can\s+you|could\s+you|i\s+want\s+to|i'd\s+like\s+to|for\s+me)\b/gi;
export const tidy = text => text.replace(POLITE, " ").replace(/\s+/g, " ").trim();
export function topicOf(clause) {
  // "help me complete it": the phrase is filler, but "open help" names the Help pages.
  const text = clause
    .replace(LEAD_IN, "")
    .replace(PLACEHOLDER, " ")
    .replace(/\bhelp\s+me\b/gi, " ")
    .replace(POLITE, " ");
  // Phase 21: only the clause's own verb is dropped; a later verb is part of what it names ("the send money page",
  // "the submit guidelines"). Phase 26: "draft" is a verb only there; "delete the draft" names the draft.
  const words = withoutVerb(text).toLocaleLowerCase().match(WORD) || [];
  const topic = words.filter(word => !TOPIC_NOISE.has(word) && !VAGUE.has(word) && !isOrdinal(word)).join(" ");
  // "log out" and "translate this page" name nothing but the action itself; "reset it" still points at nothing known.
  const verb = leadingVerb(text);
  if (!topic && verb?.acts && (!words.length || /^(?:page|site|website)$/.test(words.at(-1))))
    return verb.word.toLocaleLowerCase().replace(/\s+/g, " ");
  return topic.slice(0, 80);
}
