/**
 * Deterministic understanding of the user's turn — no LLM involved.
 *
 * 1. extractTurnConstraints: allergens / diet / budget / ETA / spice stated in the text
 *    (English, Hinglish and Hindi script). Safety parts (allergens, diet) are merged tighten-only.
 * 2. isPlainYes: is this message nothing but a yes? Other wordings are read in reply.ts.
 * 3. needsClarification: should Genie ask ONE question instead of acting?
 */
import { allergensIn, normalizeAllergens, type Allergen } from "../domain/allergens";
import { stricterDiet } from "../domain/guardrails";
import type { Diet } from "../domain/allergens";
import { spokenNumbers } from "../domain/hinglish";
import { plainText } from "../domain/plain-text";
import { closestMenuWords } from "../domain/menu-words";

export interface TurnConstraints {
  allergens: Allergen[];
  diet?: Diet;
  maxTotal?: number;
  maxEtaMinutes?: number;
  minSpice?: number;
  maxSpice?: number;
  liftBudget?: boolean;
  partySize?: number;
}

function lower(t: string) {
  return plainText(t).toLowerCase().replace(/[।]/g, ".").replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
}

/** Something bad happens, or it is an allergy: every allergen in the sentence counts. */
const REACTS = new RegExp(
  [
    String.raw`\b(?:all?erg\w*|alerg\w*|intoleran\w*|c(?:o)?eliacs?)\b`,
    String.raw`\b(?:makes?|made|get|gets|got)\b.{0,20}\b(?:sick|ill|rash|rashes|hives|unwell)\b`,
    // "to die for" and "I'd kill for a dosa" are the opposite
    String.raw`\b(?:kills?|die)\b(?! for\b)|\b(?:react|reacts|reaction|anaphyla\w*|sensitive to)\b`,
    // "send it to Apollo Hospital" is an address
    String.raw`\b(?:puts?|lands?|landed|sent|ends? up|ended up)\b.{0,15}\bhospital\b`,
    String.raw`\bse\s+(?:problem|dikkat|takleef|taklif|pareshani|reaction)\b`,
  ].join("|"),
);
/** Not eating it: every allergen in the same part of the sentence counts. */
const AVOIDS = new RegExp(
  [
    String.raw`\b(?:can't|cant|cannot|can not|don't|dont|do not|must not|mustn't|shouldn't|should not|never)\s+(?:have|eat|take|consume|tolerate|digest|touch)\b`,
    String.raw`\b(?:suit|hazam|pachta|pachti)\s+(?:\w+\s+)?(?:nahi|nahin|nai)\b|\b(?:nahi|nahin|nai)\s+(?:suit|hazam|pachta|pachti|khata|khati|kha sakta|kha sakti)\b`,
    String.raw`\b(?:wal[aei]|cheez|cheezein|khana)\b.{0,12}\b(?:mat|nahi|nahin)\b`,
  ].join("|"),
);
/** Only what comes after these words: "paneer without onion" is not about paneer. */
const AVOIDS_NEXT = /\b(?:nothing|not anything|avoid|avoiding|without|free (?:of|from))\b(.*)$/;
/** "I'm not allergic to milk", "don't avoid nuts" state no new rule. (They never remove one either.) */
const NOT_ALLERGIC = /\b(?:not|no longer|isn't|aren't|don't|dont|never)\s+(?!only|just)(?:\w+\s+)?(?:all?ergic|avoid)\b[^,.;!?]*?(?=[,.;!?]|\bbut\b|\bexcept\b|\band i\b|$)|\bno\s+(?:\w+\s+)?allerg(?:y|ies)\b/g;
/** "can't live without cheese", "nothing beats paneer": they love it */
const LOVES = /\b(?:can't|cant|cannot|can not|couldn't|don't|dont)\s+(?:live|eat|do|survive|go)\s+without\b|\bnothing (?:beats|like|better than|comes close to)\b/g;
/** "allergic to mushrooms": it says to what, so another food in the sentence is not meant. "Allergic to them" is not. */
const SAYS_TO_WHAT = /\b(?:all?ergic|allergy|allergies|intoleran\w*|sensitive|reaction|react)\s+to\s+(?!(?:it|them|that|those|these|this|both|all|any|some)\b)\w/;
const FINE = /\b(?:is|are|toh)\s+(?:fine|ok|okay|good|alright|great)\b|\b(?:theek|thik|chalega|chalegi)\b/;
/** The start of a new request: "I don't eat chicken, get me a paneer roll" says nothing against paneer. */
const REQUEST = /\b(?:get|give|add|order|want|need|show|bring|make|send|i|i'll|have|one|two|three|\d+|ek|do|teen|chahiye|de|dena|do|dikhao|bhejo|lao|mangao|just|only|with|extra|plus)\b/;

/** The parts of a sentence that belong together: "no milk, eggs, or nuts" stays whole, a new request starts a new part. */
function parts(sentence: string): string[] {
  const out: string[] = [];
  for (const piece of sentence.split(",")) {
    const last = out.length - 1;
    // "I don't eat fish so egg curry": what follows "so" is what they want
    const [says, ...wants] = piece.split(/\b(?:so|therefore|isliye)\b/);
    if (wants.length) {
      out.push(says, ...wants);
      continue;
    }
    const goesOn = !REQUEST.test(piece) && piece.trim().split(" ").length <= 5 && allergensIn(piece).length > 0 && !FINE.test(piece);
    const pointsBack = /\b(?:them|it|those|that|these|both|unse|usse|isse|inse)\b/.test(piece) && AVOIDS.test(piece) && !allergensIn(piece).length;
    if (last >= 0 && (goesOn || pointsBack)) out[last] += `, ${piece}`;
    else out.push(piece);
  }
  return out;
}

/** Allergen phrases: "no peanuts", "allergic to soy", "without dairy", "nut-free", "peanut nahi", "anda mat daalna". */
function extractAllergens(text: string): Allergen[] {
  const t = text.replace(NOT_ALLERGIC, " ").replace(LOVES, " love ").replace(/\b(?:is|are) there no\b[^.!?]*\?/g, " ");
  const found: string[] = [];
  const stopAt = String.raw`(?=[,.;!?]|\s(?:and|or|but|under|below|within|in|please|pls|i|that|for|with|from|ke|se|mein|ka|ki|order|delivered|arrives?)\b|$)`;
  const cue = new RegExp(String.raw`\b(?:no|without|allergic to|allergy to|allergies to|avoid|avoiding|free of|cannot eat|can't eat|cant eat|don't eat|dont eat|bina|except)\s+((?:[a-z_-]+)(?:\s*(?:,|and|or|&)\s*[a-z_-]+)*)` + stopAt, "g");
  for (const m of t.matchAll(cue)) {
    // "no coke, lassi please" is one thing left out and one asked for
    const [first] = m[1].split(",");
    const list = normalizeAllergens(first.split(/\s*(?:\band\b|\bor\b|&)\s*/).map((w) => w.trim())).allergens.length ? m[1] : first;
    found.push(...list.split(/\s*(?:,|\band\b|\bor\b|&)\s*/));
  }
  for (const m of t.matchAll(/\b([a-z_]+)(?:[- ]free|less)\b/g)) found.push(m[1]);
  for (const m of t.matchAll(/\b(nut|peanut|dairy|milk|lactose|gluten|wheat|egg|soy)free\b/g)) found.push(m[1]);
  // "paneer nahi hai kya?" asks whether there is any
  for (const m of t.matchAll(/\b([a-z_]+)\s+(?:bilkul\s+)?(?:nahi|nahin|nai|mat|na)\b(?!\s+(?:hai|hain|milega|milegi|hata\w*|nikal\w*|bhool\w*)\b)/g)) found.push(m[1]);
  for (const m of t.matchAll(/\b([a-z_]+)\s+(?:se\s+|ki\s+|ka\s+)?(?:allergy|allergic)\b/g)) found.push(m[1]);
  for (const m of t.matchAll(/\b([a-z_]+)\s+ke\s+(?:bina|bagair|bagar)\b/g)) found.push(m[1]);
  const words = found.map((w) => w.trim()).filter(Boolean);
  // Any other way of saying it ("peanuts make me sick", "I can't have milk"): when a part of the sentence talks about
  // a bad reaction or avoiding food, every allergen named in it counts. Avoiding too much is safer than too little.
  const inParts = t.split(/[.;!?]|\bbut\b|\bpar\b|\blekin\b/).flatMap((sentence) =>
    parts(sentence).flatMap((p) => {
      if (REACTS.test(p)) return allergensIn(p).length || SAYS_TO_WHAT.test(p) ? allergensIn(p) : allergensIn(sentence);
      return AVOIDS.test(p) ? allergensIn(p) : allergensIn(p.match(AVOIDS_NEXT)?.[1] ?? "");
    }),
  );
  return [...new Set([...normalizeAllergens(words).allergens, ...inParts])].sort();
}

const VEG = "veg[ei]?t[ae]ri[ae]ns?|veg|veggie|shakahari";
const VEGAN = "v(?:e|i|ee)gan";
/** "I'm a strict vegetarian", "we are all vegetarian", "mai to vegetarian hu" */
const FILLER = String.raw`(?:(?:a|an|all|also|both|strict|strictly|pure|purely|lifelong|basically|actually|mostly|completely|totally|proper|hardcore|to|toh|bhi|sab|log|shuddh)\s+)*`;
const NONVEG = String.raw`non[- ]?veg(?:etarians?|gie)?`;
const ANY_DIET = `${VEGAN}|jain|eggetarian|eggitarian|${VEG}`;

function extractDiet(text: string): { diet?: Diet; implied: Allergen[] } {
  const implied: Allergen[] = [];
  let diet: Diet | undefined;
  const set = (d: Diet) => (diet = diet ? stricterDiet(diet, d) : d);
  const meat = String.raw`(?:non[- ]?veg(?:etarian)?|meat)`;
  // "veg aur non veg dono", "one veg one non veg": both are wanted, so the kinds of food say nothing about the person
  const both = new RegExp(String.raw`\b${NONVEG}\b`).test(text);
  if (new RegExp(String.raw`\b(?:no|without|avoid|(?:don't|dont|do not|can't|cannot|never|not)\s+(?:eat|take|have|touch|want))\s+(?:any\s+)?${meat}\b|\b${meat}\s+(?:bilkul\s+)?(?:nahi|nahin|mat|na)\b(?!\s+(?:hai|milega)\b)`).test(text)) set("veg");
  if (/\bmeat[- ]?(?:free|less)\b/.test(text)) set("veg");
  const t = text
    .replace(new RegExp(String.raw`\b(?:veg|vegetarian)\s+(?:and|aur|or|ya|&)\s+${NONVEG}\b|\b${NONVEG}\s+(?:and|aur|or|ya|&)\s+(?:veg|vegetarian)\b`, "g"), " ")
    .replace(new RegExp(String.raw`\b${NONVEG}\b`, "g"), " ")
    // "I'm not a vegetarian", "main jain nahi hoon"
    .replace(new RegExp(String.raw`\b(?:not|isn't|aren't|no longer|never)\s+(?:(?:a|an|pure|strict|strictly|really|even|been)\s+)*(?:${ANY_DIET})\b`, "g"), " ")
    .replace(new RegExp(String.raw`\b(?:${ANY_DIET})\s+(?:nahi|nahin|nai)\b`, "g"), " ")
    // "is butter chicken jain?" asks about a dish; "is there anything jain?" asks for jain food
    .replace(new RegExp(String.raw`\b(?:is|are)\s+(?!there\b|any\b)[^,.;?]*\b(?:${ANY_DIET})\s*\?`, "g"), " ")
    .replace(new RegExp(String.raw`\b(?:yeh?|woh?)\s+(?:${ANY_DIET})\s+hai(?:\s+kya)?\s*\?`, "g"), " ")
    // "my friend is vegan but I want chicken"
    .replace(new RegExp(String.raw`\b(?:my|our)\s+\w+\s+(?:is|are)\s+(?:a\s+)?(?:${ANY_DIET})[, ]+but\s+(?=i\b|i'm\b|for me\b)`, "g"), " ");
  if (new RegExp(String.raw`\b(?:${VEGAN}|plant[- ]based)\b`).test(t)) {
    set("veg");
    implied.push("dairy", "egg");
  }
  if (/\bjain\b/.test(t)) set("jain");
  if (new RegExp(String.raw`\b(?:i am|i'm|im|we are|we're|i've been|i have been|i turned|i eat|we eat|main|hum)\s+${FILLER}(?:${VEG})\b`).test(t)) set("veg");
  // "mein" also means "in": "300 mein veg biryani" names a dish
  if (new RegExp(String.raw`\b(?:mai|mein)\s+${FILLER}(?:${VEG})\s*(?:hoon|hu|hun|hai|khat\w*|[,.!?]|$)|\b(?:${VEG})\s+(?:hoon|hu|hun|hoo)\b`).test(t)) set("veg");
  if (new RegExp(String.raw`\b(${VEG})\s+(only|hi)\b`).test(t)) set("veg");
  if (!both) {
    if (new RegExp(String.raw`\b(${VEG})\s+(food|meal|dinner|lunch|breakfast|options?|something|khana)\b`).test(t)) set("veg");
    if (new RegExp(String.raw`\b(?:kuch|something|anything|everything)\s+(?:${VEG})\b|\bmake (?:it|that|them)\s+(?:${VEG})\s*(?:please|pls|[,.!]|$)|^\s*(?:${VEG})\s+(?:please|pls|here)\b`).test(t)) set("veg");
  }
  if (new RegExp(String.raw`\b(only|pure|strictly|sirf|shuddh)\s+(${VEG})\b`).test(t)) set("veg");
  if (/\b(a|some)\s+vegetarian\b/.test(t)) set("veg");
  if (/\b(eggetarian|eggitarian)\b/.test(t)) set("eggetarian");
  return { diet, implied };
}

/** "1,500" and "1.5k" to 1500. */
function plainNumbers(t: string): string {
  return t.replace(/(\d),(?=\d{2,3}\b)/g, "$1").replace(/\b(\d{1,2}(?:\.\d)?)\s?k\b/g, (_m, n: string) => String(Math.round(Number(n) * 1000)));
}

// An amount of money: not minutes, metres, calories, grams or people
const AMOUNT = String.raw`(?:₹|\b(?:rs\b\.?|inr\b|rupees?\b))?\s*(\d{2,6})(?!\d|\s*(?:min|mins|minutes?|hours?|hrs?|points?|friends?|guests?|km|kms|m|metres?|meters?|k?cal|k?cals|calories|g|gm|gms|grams?|kg|ml|people|log|persons?|items|dishes|plates|reviews|am|pm)\b|\s*%)(?:\s*(?:₹|(?:rs\b\.?|rupees?\b|rupa(?:y|iy)[ea]\b|bucks\b|inr\b)|\/-))?`;
// "budget: 300", "max of 300", "budget is around 300", "between 200 and 400", "200-400"
const LINK = String.raw`(?:[\s:=~-]|'s\b|\b(?:is|of|hai|be|around|about|roughly|approx|approximately|only|just|sirf|bas|to|at|set|total|the|a|fine|ok|okay)\b)*`;
const LOW_END = String.raw`(?:₹?\s*\d{2,6}\s*(?:-|–|to|and|se)\s*(?=₹?\s*\d))?`;
const NO = String.raw`(?:nahi|nahin|nai|mat|na)`;

const BUDGETS = [
  // "don't spend more than 300", "nothing above 300", "300 se zyada nahi", "300 cross mat karna"
  String.raw`\b(?:not|don't|dont|never|can't|cannot|no|nothing|shouldn't)\b[^.;,]{0,40}\b(?:more than|higher than|exceed|over|above|cross|beyond|past)\s*${AMOUNT}`,
  String.raw`${AMOUNT}\s*(?:(?:se|ke)\s+)?(?:zyada|jyada|zada|upar|oopar|cross|exceed|paar)\s+(?:\w+\s+)?${NO}\b`,
  String.raw`\b(?:budget|limit|cap|max|maximum|ceiling)\b${LINK}${LOW_END}${AMOUNT}`,
  String.raw`\b(?:under|below|within|less th[ae]n|lesser than|cheaper than|lower than|upto|up to|at most|not more than|no more than|tak|between)\b${LINK}${LOW_END}${AMOUNT}`,
  String.raw`<\s*=?\s*${AMOUNT}`,
  String.raw`\b(?:cap|keep)\s+(?:\w+\s+){0,2}(?:(?:at|to|under|within|around)\s*)?${AMOUNT}`,
  // "I only have 200 rupees", "sirf 200", "mere paas 300 hai", "I want to spend 300"
  String.raw`\b(?:only|just|sirf|bas)\s+(?:(?:have|got|spend)\s+)?${AMOUNT}`,
  String.raw`\b(?:have|got|spend|spending)\s+(?:only\s+|just\s+|about\s+|around\s+)?${AMOUNT}`,
  String.raw`\b(?:paas|jeb mein|pocket mein)\s+(?:sirf\s+|bas\s+|only\s+)?${AMOUNT}`,
  String.raw`${AMOUNT}\s*(?:total\s+|overall\s+)?(?:(?:ke )?(?:andar|under|niche|neeche|beech|bich)|se (?:kam|niche|neeche)|tak|mein|or (?:less|below|under|lower)|and (?:below|under)|at most|at max|only|max|maximum|tops|(?:(?:ka|ki|is|hai|be) )?(?:(?:my|our|the|mera|meri|absolute) )*(?:max|maximum|most|cap|budget|limit))\b`,
  // a new amount: "raise my budget to 300", "₹230 is fine", "250 chalega", "actually make it 500"
  String.raw`\b(?:raise|increase|extend|make|set|change)\s+(?:my\s+|the\s+)?budget\s+(?:to\s*)?${AMOUNT}`,
  String.raw`\bmake (?:it|that)\s+${AMOUNT}`,
  // not a question: "is ₹900 fine for one dosa?"
  String.raw`${AMOUNT}\s*(?:is\s+|toh\s+)?(?:fine|ok|okay|alright|chalega|chalegi|theek hai|thik hai)\b(?![^.!;,]*\?)`,
].map((p) => new RegExp(p, "dg"));

/** "No budget today" drops it; "no budget for expensive food" and "any price above that is too much" don't. */
const LIFTS = /\bno budget\b(?=\s*(?:(?:limit|issue|problem|constraints?|bar)\b|(?:for )?(?:today|now|me|this)\b|at all\b|here\b|[.;,!]|$))|\b(?:budget (?:is )?(?:fine|ok|okay|doesn't matter|not an issue)|ignore (?:the |my )?budget|price (?:doesn't|does not) matter|(?<!\bnot )any price(?! (?:above|over|higher|more))|paisa matter nahi)\b/;
const ASKS = /^\s*(?:(?:and|but|so|ok|okay)\s+)?(?:is|are|kya)\b/;
/** "Room 1204", "order number 4521" are not money. */
const NOT_MONEY = /\b(?:room|flat|floor|gate|house|block|tower|wing|sector|street|lane|plot|shop|apartment|apt|order (?:number|no\.?|id)|number|pin(?:code)?)\s*(?:(?:number|no|is)\b\.?|#)?\s*\d+\b|#\s*\d+/g;

/** The amount said last counts: "max 300, actually make it 500". */
function extractBudget(t: string, people?: number): { maxTotal?: number; liftBudget?: boolean } {
  let last: { at: number; n: number } | undefined;
  for (const re of BUDGETS) {
    for (const m of t.matchAll(re)) {
      const [at, end] = m.indices![1];
      let n = Number(m[1]);
      const each = t.slice(end).match(/^\s*(?:rs\b\.?|rupees|rupaye|\/-)?\s*(?:for\s+)?(each|apiece|a piece|a head|a person|per (?:person|head|plate|dish|item|piece))\b/)?.[1];
      // A price for one dish is not a limit for the order; a price for one person is, once we know how many they are
      if (each && !(people && /person|head/.test(each))) continue;
      if (each) n *= people!;
      if (n >= 50 && n <= 100000 && (!last || at > last.at)) last = { at, n };
    }
  }
  if (last) return { maxTotal: last.n };
  // "don't ignore the budget" and "is any price ok?" drop nothing
  const lifts = (t.match(/[^.;,!?]+[.;,!?]?/g) ?? []).some((c) => LIFTS.test(c) && !c.endsWith("?") && !ASKS.test(c) && !/\b(?:don't|dont|do not|never|mat)\b/.test(c));
  return lifts ? { liftBudget: true } : {};
}

function extractEta(t: string): number | undefined {
  const m =
    t.match(/\b(?:in|within|under|less than|before|max)\s*(\d{1,3})\s*(?:min|mins|minutes?)\b/) ??
    t.match(/\b(\d{1,3})\s*(?:min|mins|minutes?)\s*(?:mein|me|tak|or less|max)?\b/);
  if (!m) return undefined;
  const n = Number(m[1]);
  return n >= 10 && n <= 180 ? n : undefined;
}

function extractSpice(text: string): { minSpice?: number; maxSpice?: number } {
  const t = text.replace(/\b(why|if) not\b/g, " "); // "why not something spicy" asks for spicy
  if (/\b(?:can't|cant|cannot|can not|don't|dont)\s+(?:handle|take|eat|tolerate|stand|like)\s+(?:\w+\s+){0,2}(?:spic[ey]\w*|teekha|tikha|mirch\w*|heat)\b/.test(t)) return { maxSpice: 2 };
  if (/\b(spicy|(?:teekh|tikh)[aie])\s+(?:bilkul\s+)?(nahi|nahin|mat|na)\b/.test(t)) return { maxSpice: 2 };
  if (/\b(?:not|don't|dont|do not|isn't|never)\s+(?:(?:make|want|be|it|too|very|that|so|really|anything|something|overly|extra|much|super|a|like)\s+)*(?:spicy|teekha|tikha|hot)\b(?! enough)/.test(t)) return { maxSpice: 2 };
  if (/\b(less|not|no|kam|without|non)[- ]?(spicy|teekha|tikha|hot|spice)\b(?! enough)|\bmild\b|\bbland\b/.test(t)) return { maxSpice: 2 };
  if (/\b(extra|very|really|super|bahut|zyada)\s+(spicy|(?:teekh|tikh)[aie]|hot)\b/.test(t)) return { minSpice: 4 };
  if (/\b(spicy|(?:teekh|tikh)[aie]|chatpata|fiery)\b/.test(t)) return { minSpice: 3 };
  return {};
}

function extractPartySize(t: string): number | undefined {
  const words: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, das: 10 };
  const W = "\\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|twelve";
  const m =
    t.match(new RegExp(`\\bfor\\s+(${W})\\b(?!\\s*(?:min|minutes|rupees|rs))`)) ??
    t.match(/\b(\d{1,2}|teen|char|chaar|paanch|das|do(?=\s+log))\s+(?:log|logon|people|persons)\b/) ??
    // "order 10 paneer biryanis", "get two dosas": a count right after an ordering verb, before a dish word
    t.match(new RegExp(`\\b(?:order|get|send|want|need|book|mangao|mangwao|bhejo)\\s+(${W})\\s+(?!(?:min|mins|minutes|rupees|rs|km)\\b)[a-z]`));
  if (!m) return undefined;
  const n = words[m[1]] ?? Number(m[1]);
  return n >= 2 && n <= 20 ? n : undefined;
}

/** The text without the names of dishes: "Kadai Paneer without onion" says nothing against paneer. */
export function withoutDishNames(t: string, dishNames: readonly string[]): string {
  for (const d of [...dishNames].sort((a, b) => b.length - a.length)) t = t.replaceAll(d.toLowerCase(), " · ");
  return t;
}

/** "Sweet Corner 85 is fine" is about a place, not ₹85. Also when only the end is written: "corner 85". */
export function withoutPlaces(t: string, placeNames: readonly string[]): string {
  const ends = placeNames.flatMap((p) => p.match(/\S+\s+\d+$/) ?? []);
  return [...new Set([...placeNames, ...ends].map((p) => p.toLowerCase()))].sort((a, b) => b.length - a.length).reduce((r, p) => r.replaceAll(p, " · "), t);
}

/**
 * `dishNames`: dishes we sell, so that a dish the user asks for is not read as an allergy.
 * `placeNames`: our restaurants, so that the number in a name is not read as money.
 */
export function extractTurnConstraints(text: string, dishNames: readonly string[] = [], placeNames: readonly string[] = []): TurnConstraints {
  const t = withoutPlaces(plainNumbers(spokenNumbers(lower(text).replace(/\b(?:half (?:a )?thousand|aadha hazaar)\b/g, "500"))), placeNames);
  const { diet, implied } = extractDiet(t);
  const partySize = extractPartySize(t);
  const allergens = [...new Set([...extractAllergens(withoutDishNames(t, dishNames)), ...implied])].sort() as Allergen[];
  return {
    allergens,
    diet,
    ...extractBudget(t.replace(NOT_MONEY, " "), partySize),
    maxEtaMinutes: extractEta(t),
    ...extractSpice(t),
    partySize,
  };
}

// ───────────── yes / no ─────────────

export type Reply = "affirmative" | "negative" | "other";

const YES_PHRASES =
  /\b(?:yes+|yeah|yep|yup|sure|ok+|okay|(?:i )?confirm(?:ed)?|go ahead|(?:place|order|book) (?:it|the order|order)|do it|proceed|please|haan ?ji|haan|han|ji|the+k hai|thik hai|(?:order )?kar ?(?:do|do na)|👍|✅)(?=\W|$)|[👍✅]/gu;

const HAPPY = /[👍✅👌🙏😊🙂😀😃😄😁😋🤤😍🥰🤩🥳🎉💯🙌👏❤🔥☺]/gu;

/**
 * True only when the whole message is made of yes words: "yes", "haan kar do", "sure, place the order".
 * Repeating the exact amount on the bill is fine ("yes, I confirm ₹1260"); any other number is not.
 * Anything with other words in it ("theek hai, sochta hoon") is read for meaning in reply.ts.
 */
export function isPlainYes(text: string, billTotal?: number): boolean {
  let t = plainNumbers(lower(text));
  if (billTotal != null) t = t.replace(new RegExp(String.raw`(?:₹|\brs\.?)?\s*\b${billTotal}\b\s*(?:rupees?|rs\b)?`), " ");
  // "ok 🤔" is not a plain yes: only emoji that surely agree may stand next to one
  if (!t || t.includes("?") || /\p{Extended_Pictographic}/u.test(t.replace(HAPPY, ""))) return false;
  const rest = t.replace(YES_PHRASES, "");
  return rest !== t && !/[\p{L}\p{N}]/u.test(rest);
}

/** The message mentions a meal or a time of day (English, Hinglish or Hindi). */
export function namesMeal(text: string): boolean {
  return /\b(breakfast|brunch|lunch|dinner|supper|snacks?|morning|noon|afternoon|evening|night|late|midnight|nashta|subah|dopahar|dopeher|shaam|sham|raat|rat)\b/.test(lower(text));
}

// ───────────── clarify router ─────────────

const FOOD_SIGNALS = new Set(
  (
    "spicy mild sweet dessert desserts biryani paneer chicken mutton fish prawn veg vegetarian jain vegan egg dosa idli pizza burger " +
    "noodles rice curry thali chaat snack snacks breakfast lunch dinner brunch hungry khana bhook nashta meal food order eat " +
    "chinese indian south north healthy salad seafood street dal roti naan paratha sabzi kebab roll soup light heavy " +
    "usual hamesha same again repeat last time favourite favorite recommend suggest menu restaurant cart track cancel status " +
    "weather rain rainy raining monsoon barish baarish mausam garmi sardi thand thandi winter summer " +
    "teekha tikha chatpata mithai meetha khichdi upma vada pav bhaji chole bhature manchurian schezwan biryani gulab jamun rasmalai " +
    "custard brownie chikki pulao roll wrap bowl"
  ).split(" "),
);

const REFERENTIAL_ONLY = /^(make it|make that|make them|same|same again|one more|another one|another|add another|double it|change it|swap it|remove it|that one|this one|the first one|the second one|more|less|two|2|three|3|do|teen)\b[\s\w]{0,20}$/;

export interface ClarifyContext {
  hasHistory: boolean;
  cartEmpty: boolean;
  hasPastOrders: boolean;
  /** words from dish names on the menu, so naming any dish we sell counts as a food signal */
  menuWords?: ReadonlySet<string>;
  /** the message names a food, even one we don't sell */
  namesFood?: boolean;
}

/** Returns a reason when Genie must ask exactly one clarifying question instead of acting. */
export function needsClarification(text: string, ctx: ClarifyContext): string | null {
  const t = lower(text).replace(/[?!.]+$/g, "");
  if (!t) return "empty message";
  // "two medu vada" starts like "two more" but names a dish
  const namesDish = Boolean(ctx.namesFood) || Boolean(ctx.menuWords && t.split(/[^a-z]+/).some((w) => w && closestMenuWords(w.replace(/s$/, ""), ctx.menuWords!).length));
  const pastOrder = /\b(usual|hamesha|last time|last order|pichhli baar|pichli baar|repeat)\b/.test(t);
  if (!ctx.hasHistory && ctx.cartEmpty && !namesDish && !(pastOrder && ctx.hasPastOrders) && REFERENTIAL_ONLY.test(t)) {
    return `The user said "${text.trim()}" but there is nothing in the conversation or cart it could refer to.`;
  }
  if (!ctx.hasHistory && pastOrder && !ctx.hasPastOrders) return "The user asked for their usual, but they have no past orders.";
  // with food in the cart, "place it" or "who hasn't added food yet?" is about that order
  if (!ctx.hasHistory && ctx.cartEmpty) {
    const tokens = t.split(/[^a-z]+/).filter(Boolean);
    const hasSignal = namesDish || pastOrder || tokens.some((w) => FOOD_SIGNALS.has(w) || FOOD_SIGNALS.has(w.replace(/s$/, ""))) || /\d/.test(t);
    if (!hasSignal) return `"${text.trim()}" doesn't say what kind of food the user wants.`;
  }
  return null;
}
