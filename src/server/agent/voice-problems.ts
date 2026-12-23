/**
 * What went wrong has to be heard. The spoken reply is shorter than the written one, and the model that shortens
 * it liked to drop "sorry, your cart had a Delhi restaurant" and keep only the good news. Someone who is only
 * listening then never learns why nothing was ordered.
 *
 * So the problem is written on its own and code puts it first. It is also checked: an apology and the reason must
 * still be in it. If they are not, the sentences from the written reply are read as they are.
 */
import { allergensIn } from "../domain/allergens";
import { CITIES } from "../domain/cities";
import { toLatin } from "../domain/hinglish";

const APOLOGY = /\b(sorry|sori|apolog\w*|ma+(?:f|ph)i?|unfortunately|afraid|regret\w*)\b/;
/** Words for something that failed, isn't possible or was left out, in English and Hinglish. Hindi script is turned into Latin letters first. */
const FAILED =
  /\b(can ?not|can['’]?t|could ?n['’]?t|could not|won['’]?t|did ?n['’]?t|do(?:es)? ?n['’]?t (?:deliver|sell|have|serve|fit|suit|match)|is ?n['’]?t|are ?n['’]?t|not (?:available|safe|possible|able|allowed|sold|added|placed|taking|accepting|deliver\w*)|unable|unavailable|unsafe|closed|no longer|blocked|refused|cancell?ed|exceed\w*|over your|above your|no (?:safe|exact)|confusion|mistake|problem|dikkat|gal(?:a)?ti|gadbad|gadabad|mushkil|nahi(?:n)? (?:hai|hain|ho|hua|hui|hue|kar|kiya|mil|mila|mile|mili|milta|milti|sak\w*|paa?ya|paa?ye|bech\w*|deliver|de|chal\w*|aa|bana\w*)|band (?:hai|hain|ho))\b/;
const REASON = /\b(because|since|as you|due to|that['’]?s why|isliye|isiliye|islie|isilie|kyu?n?o?nki|kyonki|kyunki|wajah|vajah)\b/;

const sentencesOf = (text: string) => text.split(/\n+/).flatMap((line) => line.match(/[^.!?।]+(?:[.!?।]+(?=\s|$)|$)|[^.!?।]+[.!?।]+/g) ?? []).map((s) => s.trim()).filter(Boolean);
const plain = (s: string) => toLatin(s).toLowerCase();
const letters = (s: string) => plain(s).replace(/[^a-z0-9]+/g, " ").trim();

const isListLine = (s: string) => /^\s*(?:\d+[.)]|[-*•])\s+/.test(s) || /^\*\*.*·/.test(s);
const saysProblem = (s: string) => APOLOGY.test(plain(s)) || FAILED.test(plain(s));

/** The sentences of a written reply that say what went wrong, with the reason given right before or after. Questions are not problems. */
export function problemSentences(reply: string): string[] {
  const all = sentencesOf(reply).filter((s) => !isListLine(s));
  const bad = all.map((s) => !s.endsWith("?") && saysProblem(s));
  return all.filter((s, i) => bad[i] || (!s.endsWith("?") && REASON.test(plain(s)) && (bad[i - 1] || bad[i + 1])));
}

/** Kinds of reason a listener needs. If the written problem gives one, the spoken one has to as well. */
const REASONS = [
  APOLOGY,
  /\b(closed|band|not (?:taking|accepting)|isn['’]?t (?:taking|accepting|open))\b/,
  /\b(budget|limit)\b/,
  /\b(jain|veg|vegetarian|eggetarian|non-?veg|diet)\b/,
  /\b(deliver\w*|delivery)\b/,
  /\b(cart)\b/,
  /\b(allerg\w*)\b/,
];

/** The spoken problem still says that something went wrong, and why: same dishes, cities, allergens, amounts and kind of reason. */
export function keepsProblem(spoken: string, problem: string, dishes: readonly string[]): boolean {
  const [said, wrote] = [plain(spoken), plain(problem)];
  if (!saysProblem(spoken) && !/\bna?hi?n?\b|\bnahi\b|\bnot?\b|\w+n['’]t\b/.test(said)) return false;
  if (REASONS.some((r) => r.test(wrote) && !r.test(said))) return false;
  if ([...CITIES, ...dishes].some((name) => wrote.includes(name.toLowerCase()) && !said.includes(name.toLowerCase()))) return false;
  const heard = new Set(allergensIn(said));
  if (allergensIn(wrote).some((a) => !heard.has(a))) return false;
  const amounts = [...wrote.replace(/(\d),(?=\d)/g, "$1").matchAll(/₹\s*(\d+)/g)].map((m) => m[1]);
  return amounts.every((n) => said.replace(/(\d),(?=\d)/g, "$1").includes(n));
}

/**
 * What to say first, or "" when nothing went wrong. `quoted` is what the model marked as the problem in the reply, `spoken`
 * its spoken version of it. Sentences the model missed are added from the code's own reading, so a "NONE" can't hide one.
 */
export function problemFirst(reply: string, quoted: string, spoken: string, dishes: readonly string[], asWritten: (s: string) => string): string {
  const inReply = letters(reply);
  const found = problemSentences(reply);
  const marked = sentencesOf(quoted).filter((s) => letters(s) && !s.endsWith("?") && !isListLine(s) && inReply.includes(letters(s)));
  const problem = sentencesOf(reply).filter((s) => found.includes(s) || marked.some((m) => letters(m) === letters(s)));
  if (!problem.length) return "";
  if (spoken && keepsProblem(spoken, problem.join(" "), dishes)) return spoken;
  return asWritten(problem.join(" "));
}
