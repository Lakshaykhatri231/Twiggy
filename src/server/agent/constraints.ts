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
import { spokenNumbers, toLatin } from "../domain/hinglish";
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

const NUM = String.raw`(?:₹|rs\.?|inr|rupees?)?\s*(\d{2,6})\s*(?:₹|rs\.?|\/-|rupees?|rupa(?:y|iy)[ea]|bucks)?`;

function lower(t: string) {
  return toLatin(t).toLowerCase().replace(/[।]/g, ".").replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
}

const AVOIDS = new RegExp(
  [
    String.raw`\b(?:all?erg\w*|alerg\w*|intoleran\w*|c(?:o)?eliacs?)\b`,
    String.raw`\b(?:makes?|made|get|gets|got)\b.{0,20}\b(?:sick|ill|rash|rashes|hives|unwell)\b`,
    String.raw`\b(?:kills?|die|react|reacts|reaction|hospital|anaphyla\w*|sensitive to)\b`,
    String.raw`\b(?:can't|cant|cannot|can not|don't|dont|do not|must not|mustn't|shouldn't|should not|never)\s+(?:have|eat|take|consume|tolerate|digest|touch)\b`,
    String.raw`\b(?:nothing|not anything|avoid|avoiding|without|free (?:of|from))\b`,
    String.raw`\bse\s+(?:problem|dikkat|takleef|taklif|pareshani|reaction)\b`,
    String.raw`\b(?:suit|hazam|pachta|pachti)\s+(?:\w+\s+)?(?:nahi|nahin|nai)\b|\b(?:nahi|nahin|nai)\s+(?:suit|hazam|pachta|pachti|khata|khati|kha sakta|kha sakti)\b`,
    String.raw`\b(?:wal[aei]|cheez|cheezein|khana)\b.{0,12}\b(?:mat|nahi|nahin)\b`,
  ].join("|"),
);
/** "I'm not allergic to milk", "don't avoid nuts" state no new rule. (They never remove one either.) */
const NOT_ALLERGIC = /\b(?:not|no longer|isn't|aren't|don't|dont|never)\s+(?:\w+\s+)?(?:all?ergic|avoid)|\bno\s+(?:\w+\s+)?allerg(?:y|ies)\b/;

/** Allergen phrases: "no peanuts", "allergic to soy", "without dairy", "nut-free", "peanut nahi", "anda mat daalna". */
function extractAllergens(t: string): Allergen[] {
  const found: string[] = [];
  const stopAt = String.raw`(?=[,.;!?]|\s(?:and|or|but|under|below|within|in|please|pls|i|that|for|with|from|ke|se|mein|ka|ki|order|delivered|arrives?)\b|$)`;
  const cue = new RegExp(String.raw`\b(?:no|without|allergic to|allergy to|allergies to|avoid|avoiding|free of|cannot eat|can't eat|cant eat|don't eat|dont eat|bina|except)\s+((?:[a-z_-]+)(?:\s*(?:,|and|or|&)\s*[a-z_-]+)*)` + stopAt, "g");
  for (const m of t.matchAll(cue)) found.push(...m[1].split(/\s*(?:,|\band\b|\bor\b|&)\s*/));
  for (const m of t.matchAll(/\b([a-z_]+)[- ]free\b/g)) found.push(m[1]);
  for (const m of t.matchAll(/\b([a-z_]+)\s+(?:bilkul\s+)?(?:nahi|nahin|nai|mat|na)\b/g)) found.push(m[1]);
  for (const m of t.matchAll(/\b([a-z_]+)\s+(?:se\s+|ki\s+|ka\s+)?(?:allergy|allergic)\b/g)) found.push(m[1]);
  for (const m of t.matchAll(/\b([a-z_]+)\s+ke\s+(?:bina|bagair|bagar)\b/g)) found.push(m[1]);
  const words = found.map((w) => w.trim()).filter(Boolean);
  // Any other way of saying it ("peanuts make me sick", "I can't have milk"): when a clause talks about a bad
  // reaction or avoiding food, every allergen named in it counts. Avoiding too much is safer than too little.
  const inClauses = t.split(/[.;!?]|\bbut\b|\bpar\b|\blekin\b/).flatMap((c) => (AVOIDS.test(c) && !NOT_ALLERGIC.test(c) ? allergensIn(c) : []));
  return [...new Set([...normalizeAllergens(words).allergens, ...inClauses])].sort();
}

function extractDiet(t: string): { diet?: Diet; implied: Allergen[] } {
  const implied: Allergen[] = [];
  let diet: Diet | undefined;
  const set = (d: Diet) => (diet = diet ? stricterDiet(diet, d) : d);
  if (/\b(i am|i'm|im|we are|we're|i eat|main|hum)\s+(?:a\s+|pure\s+|strict\s+|strictly\s+)?(vegan)\b/.test(t) || /\bvegan\b/.test(t)) {
    set("veg");
    implied.push("dairy", "egg");
  }
  if (/\bjain\b/.test(t)) set("jain");
  if (/\b(i am|i'm|im|we are|we're|i eat|main|hum)\s+(?:a\s+|pure\s+|strict\s+|strictly\s+)?(vegetarian|veg|shakahari)\b/.test(t)) set("veg");
  if (/\b(vegetarian|veg|shakahari)\s+(only|hi|food|meal|dinner|lunch|breakfast|options?|something|khana)\b/.test(t)) set("veg");
  if (/\b(only|pure|strictly|sirf|shuddh)\s+(vegetarian|veg|shakahari)\b/.test(t)) set("veg");
  if (/\b(a|some)\s+vegetarian\b/.test(t)) set("veg");
  if (/\b(eggetarian|eggitarian)\b/.test(t)) set("eggetarian");
  return { diet, implied };
}

/** "1,500" and "1.5k" to 1500. */
function plainNumbers(t: string): string {
  return t.replace(/(\d),(?=\d{2,3}\b)/g, "$1").replace(/\b(\d{1,2}(?:\.\d)?)\s?k\b/g, (_m, n: string) => String(Math.round(Number(n) * 1000)));
}

function extractBudget(t: string): { maxTotal?: number; liftBudget?: boolean } {
  if (/\b(no budget|budget (?:is )?(?:fine|ok|okay|doesn't matter|not an issue)|ignore (?:the )?budget|price (?:doesn't|does not) matter|any price|paisa matter nahi)\b/.test(t)) {
    return { liftBudget: true };
  }
  const notTime = String.raw`(?!\d)(?!\s*(?:min|mins|minutes|km|people|log|persons?))`;
  const pats = [
    // "don't spend more than 300", "should not exceed 300", "300 se zyada nahi"
    new RegExp(String.raw`\b(?:not|don't|dont|never|can't|cannot|no|shouldn't)\b[^.;,]{0,40}\b(?:more than|exceed|over|above|cross|beyond)\s*${NUM}${notTime}`),
    new RegExp(String.raw`${NUM}\s*se\s+(?:zyada|jyada|zada|upar|oopar)\s+(?:\w+\s+)?(?:nahi|nahin|nai|mat|na)\b`),
    new RegExp(String.raw`\blimit(?:\s+(?:is|of|hai))?\s*${NUM}${notTime}`),
    new RegExp(String.raw`\b(?:cap|keep)\s+(?:\w+\s+){0,2}(?:at|to)\s*${NUM}${notTime}`),
    // "I only have 200 rupees", "sirf 200 rupaye hain"
    new RegExp(String.raw`\b(?:only|just|sirf|bas)\s+(?:have|got|spend)\s*${NUM}${notTime}`),
    new RegExp(String.raw`\b(?:have|got|spend)\s+(?:only|just)\s*${NUM}${notTime}`),
    new RegExp(String.raw`\b(?:sirf|bas|only)\s+(\d{2,6})\s*(?:₹|rs\b\.?|rupees?|rupa(?:y|iy)[ea])`),
    new RegExp(String.raw`\b(?:under|below|within|less than|max(?:imum)?|upto|up to|not more than|budget(?: of| is)?|at most|tak)\s*${NUM}(?!\s*(?:min|mins|minutes|km|people|log|persons?))`),
    new RegExp(String.raw`${NUM}\s*(?:ke andar|se kam|tak|ke niche|ke neeche|or less|max|budget)\b`),
    // raising it to a named amount: "raise my budget to 300", "₹230 is fine", "250 chalega"
    new RegExp(String.raw`\b(?:raise|increase|extend|make|set|change)\s+(?:my\s+|the\s+)?budget\s+(?:to\s*)?${NUM}`),
    new RegExp(String.raw`${NUM}\s*(?:is\s+|toh\s+)?(?:fine|ok|okay|alright|chalega|chalegi|theek hai|thik hai)\b`),
  ];
  for (const re of pats) {
    const m = t.match(re);
    if (m) {
      const n = Number(m[1]);
      if (n >= 50 && n <= 100000) return { maxTotal: n };
    }
  }
  return {};
}

function extractEta(t: string): number | undefined {
  const m =
    t.match(/\b(?:in|within|under|less than|before|max)\s*(\d{1,3})\s*(?:min|mins|minutes?)\b/) ??
    t.match(/\b(\d{1,3})\s*(?:min|mins|minutes?)\s*(?:mein|me|tak|or less|max)?\b/);
  if (!m) return undefined;
  const n = Number(m[1]);
  return n >= 10 && n <= 180 ? n : undefined;
}

function extractSpice(t: string): { minSpice?: number; maxSpice?: number } {
  if (/\b(spicy|(?:teekh|tikh)[aie])\s+(?:bilkul\s+)?(nahi|nahin|mat|na)\b/.test(t)) return { maxSpice: 2 };
  if (/\b(less|not|no|kam|without|non)[- ]?(spicy|teekha|tikha|hot|spice)\b|\bmild\b|\bbland\b/.test(t)) return { maxSpice: 2 };
  if (/\b(extra|very|really|super|bahut|zyada)\s+(spicy|(?:teekh|tikh)[aie]|hot)\b/.test(t)) return { minSpice: 4 };
  if (/\b(spicy|(?:teekh|tikh)[aie]|chatpata|fiery)\b/.test(t)) return { minSpice: 3 };
  return {};
}

function extractPartySize(t: string): number | undefined {
  const words: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, das: 10 };
  const W = "\\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|twelve";
  const m =
    t.match(new RegExp(`\\bfor\\s+(${W})\\b(?!\\s*(?:min|minutes|rupees|rs))`)) ??
    t.match(/\b(\d{1,2}|do|teen|char|chaar|paanch|das)\s+(?:log|logon|people|persons)\b/) ??
    // "order 10 paneer biryanis", "get two dosas": a count right after an ordering verb, before a dish word
    t.match(new RegExp(`\\b(?:order|get|send|want|need|book|mangao|mangwao|bhejo)\\s+(${W})\\s+(?!(?:min|mins|minutes|rupees|rs|km)\\b)[a-z]`));
  if (!m) return undefined;
  const n = words[m[1]] ?? Number(m[1]);
  return n >= 2 && n <= 20 ? n : undefined;
}

export function extractTurnConstraints(text: string): TurnConstraints {
  const t = plainNumbers(spokenNumbers(lower(text)));
  const { diet, implied } = extractDiet(t);
  const allergens = [...new Set([...extractAllergens(t), ...implied])].sort() as Allergen[];
  return {
    allergens,
    diet,
    ...extractBudget(t),
    maxEtaMinutes: extractEta(t),
    ...extractSpice(t),
    partySize: extractPartySize(t),
  };
}

// ───────────── yes / no ─────────────

export type Reply = "affirmative" | "negative" | "other";

const YES_PHRASES =
  /\b(?:yes+|yeah|yep|yup|sure|ok+|okay|(?:i )?confirm(?:ed)?|go ahead|(?:place|order|book) (?:it|the order|order)|do it|proceed|please|haan ?ji|haan|han|ji|the+k hai|thik hai|(?:order )?kar ?(?:do|do na)|👍|✅)(?=\W|$)|[👍✅]/gu;

/**
 * True only when the whole message is made of yes words: "yes", "haan kar do", "sure, place the order".
 * Repeating the exact amount on the bill is fine ("yes, I confirm ₹1260"); any other number is not.
 * Anything with other words in it ("theek hai, sochta hoon") is read for meaning in reply.ts.
 */
export function isPlainYes(text: string, billTotal?: number): boolean {
  let t = plainNumbers(lower(text));
  if (billTotal != null) t = t.replace(new RegExp(String.raw`(?:₹|\brs\.?)?\s*\b${billTotal}\b\s*(?:rupees?|rs\b)?`), " ");
  if (!t || t.includes("?")) return false;
  const rest = t.replace(YES_PHRASES, "");
  return rest !== t && !/[\p{L}\p{N}]/u.test(rest);
}

// ───────────── clarify router ─────────────

const FOOD_SIGNALS = new Set(
  (
    "spicy mild sweet dessert desserts biryani paneer chicken mutton fish prawn veg vegetarian jain vegan egg dosa idli pizza burger " +
    "noodles rice curry thali chaat snack snacks breakfast lunch dinner brunch hungry khana bhook nashta meal food order eat " +
    "chinese indian south north healthy salad seafood street dal roti naan paratha sabzi kebab roll soup light heavy " +
    "usual same again repeat last time favourite favorite recommend suggest menu restaurant cart track cancel status " +
    "teekha tikha chatpata mithai meetha khichdi upma vada pav bhaji chole bhature manchurian schezwan biryani gulab jamun rasmalai " +
    "custard brownie chikki pulao roll wrap bowl"
  ).split(" "),
);

const REFERENTIAL_ONLY = /^(make it|make that|make them|same|same again|one more|another one|another|add another|double it|change it|swap it|remove it|that one|this one|the first one|the second one|more|less|two|2|three|3|do|teen)\b[\s\w]{0,20}$/;

const BROWSE =
  /\b(show|list|options?|choices|suggest|recommend|menu|dikha\w*|dikhla\w*|batao|bataiye|bata do|what (all )?(do you have|have you got|is there|can i (get|eat|have)|are)|what's (there|good|available)|which (restaurants?|places?|dish(es)?|ones?)|(is|are) there any|do you have|available|kya kya|(kya|kuch) (hai|milega|milta|milegi)|(hai|milega|milegi) kya)\b/;
/** Words that ask for something to be done, or for a bill, cart or order rather than for food choices. */
const NOT_BROWSE =
  /\b(add|order(s|ed|ing)?|buy|book|place|get me|i('ll| will) (have|take)|bill|cart|total|checkout|confirm|cancel|track|remove|replace|swap|change|instead|make it|go with|go ahead|pick|choose|usual|same|repeat|mangwa\w*|manga (do|lo|dijiye)|mangao|bhej\w*|daal (do|dijiye)|dal do|jod\w*|hata\w*|kar do|kardo|le lo|le aao|chahiye)\b/;

/**
 * True when the user only wants to look ("dosa dikhao", "show me desserts"). Genie then gets no cart or bill
 * tools for the turn: told only in the prompt, the model sometimes picked a dish and made a bill anyway.
 */
export function isBrowsing(text: string): boolean {
  const t = lower(text);
  return BROWSE.test(t) && !NOT_BROWSE.test(t);
}

export interface ClarifyContext {
  hasHistory: boolean;
  cartEmpty: boolean;
  hasPastOrders: boolean;
  /** words from dish names on the menu, so naming any dish we sell counts as a food signal */
  menuWords?: ReadonlySet<string>;
}

/** Returns a reason when Genie must ask exactly one clarifying question instead of acting. */
export function needsClarification(text: string, ctx: ClarifyContext): string | null {
  const t = lower(text).replace(/[?!.]+$/g, "");
  if (!t) return "empty message";
  // "two medu vada" starts like "two more" but names a dish
  const namesDish = Boolean(ctx.menuWords && t.split(/[^a-z]+/).some((w) => w && closestMenuWords(w.replace(/s$/, ""), ctx.menuWords!).length));
  if (!ctx.hasHistory && ctx.cartEmpty && !namesDish && REFERENTIAL_ONLY.test(t)) {
    return `The user said "${text.trim()}" but there is nothing in the conversation or cart it could refer to.`;
  }
  if (!ctx.hasHistory) {
    const tokens = t.split(/[^a-z]+/).filter(Boolean);
    const hasSignal = namesDish || tokens.some((w) => FOOD_SIGNALS.has(w) || FOOD_SIGNALS.has(w.replace(/s$/, ""))) || /\d/.test(t);
    if (!hasSignal) return `"${text.trim()}" doesn't say what kind of food the user wants.`;
    if (/\b(usual|same as last time|last time|repeat)\b/.test(t) && !ctx.hasPastOrders) {
      return "The user asked for their usual, but they have no past orders.";
    }
  }
  return null;
}
