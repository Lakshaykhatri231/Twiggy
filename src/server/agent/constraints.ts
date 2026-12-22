/**
 * Deterministic understanding of the user's turn — no LLM involved.
 *
 * 1. extractTurnConstraints: allergens / diet / budget / ETA / spice stated in the text
 *    (English, Hinglish and Hindi script). Safety parts (allergens, diet) are merged tighten-only.
 * 2. classifyReply: is this message a real "yes" (or a "no")?
 * 3. needsClarification: should Genie ask ONE question instead of acting?
 */
import { normalizeAllergens, type Allergen } from "../domain/allergens";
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
  return normalizeAllergens(words).allergens;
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

function extractBudget(t: string): { maxTotal?: number; liftBudget?: boolean } {
  if (/\b(no budget|budget (?:is )?(?:fine|ok|okay|doesn't matter|not an issue)|ignore (?:the )?budget|price (?:doesn't|does not) matter|any price|paisa matter nahi)\b/.test(t)) {
    return { liftBudget: true };
  }
  const pats = [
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
  const t = spokenNumbers(lower(text));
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

const NEGATIVE = /\b(no|nope|nah|nahi|nahin|mat|don't|dont|do not|not yet|wait|hold on|hold|stop|cancel|change|instead|actually|wrong|ruko|abhi nahi|rehne do)\b/;
const AFFIRMATIVE = /\b(yes|yeah|yep|yup|ya|yah|sure|ok|okay|okk|confirm|confirmed|go ahead|place it|place the order|place order|order it|do it|proceed|sounds good|looks good|perfect|done|haan|han|haanji|ha|ji|ji haan|theek hai|thik hai|thik h|kar do|kardo|chalega|bilkul|absolutely|correct|right|go for it|let's do it|lets do it|book it|send it|👍|✅)\b/;

const MODIFY = /\b(but|also|plus|make it|add|remove|swap|replace|more|less|another|extra|except|instead|without|aur|bhi|hata|hatao)\b/;

export type Reply = "affirmative" | "negative" | "other";

/** A short, unambiguous yes. Long messages that also ask for changes are NOT a yes. */
export function classifyReply(text: string): Reply {
  const t = lower(text).replace(/[!.]+$/g, "");
  if (!t) return "other";
  if (/^(👍|✅|y|yes+|ok+|k)$/.test(t)) return "affirmative";
  if (t.includes("?")) return "other";
  // "yes but make it two" / "ok, also add a dessert" are edit requests, not a go-ahead
  if (MODIFY.test(t) && !/^(yes|haan|ok|okay|sure|confirm)\W*$/.test(t)) return NEGATIVE.test(t) ? "negative" : "other";
  const neg = NEGATIVE.test(t);
  const aff = AFFIRMATIVE.test(t) || /👍|✅/.test(t);
  if (neg && !/\b(no problem|no worries)\b/.test(t)) return "negative";
  if (aff && t.split(" ").length <= 12) return "affirmative";
  return "other";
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
