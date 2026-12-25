/**
 * Reads the parts of a search that say how the food should be, not what it is: "gluten free dessert", "chicken biryani
 * for 2", "no peanuts, not too spicy, under 300". An outside AI often puts the whole sentence into `query`. Matched as
 * food words, "free" sounded like "fry", "2" found a restaurant with that number, and "no peanuts" found Peanut Chikki.
 * What is read here only narrows a search. The profile, and the checks when adding and ordering, never depend on it.
 */
import { allergensIn, type Allergen, type Diet } from "./allergens";
import { dictionary } from "./dictionary";
import { stricterDiet } from "./guardrails";
import { toLatin } from "./hinglish";

export interface QueryWords {
  /** what is left to look for on the menu */
  text: string;
  diet?: Diet;
  allergens: Allergen[];
  /** food they don't want that is no allergen: "no rice" */
  avoid: string[];
  minSpice?: number;
  maxSpice?: number;
  maxPrice?: number;
  maxEtaMinutes?: number;
}

const SPICY = "spicy|spicey|spice|hot|teekha|tikha|teekhi|tikhi|teekhe|tikhe|fiery|chatpata";
const HOW = "too|very|so|that|much|more|really|zyada|jyada|bahut|bohot|itna";
const NOT_SPICY = new RegExp(String.raw`\b(?:not|no|non|less|kam|without|low|nothing|never|don ?t (?:want|like)(?: it)?)\s+(?:(?:${HOW})\s+)*(?:${SPICY})\b|\b(?:${SPICY})\s+(?:nahi|nahin|na ho|mat|kam)\b`, "g");
const MONEY = String.raw`(?:rs|inr|rupees?|rupaye|rupay|bucks)`;
const MINUTES = String.raw`(?:mins?|minutes?|minat|minute)`;
const AT_MOST = "(?:under|below|within|less than|not more than|no more than|up ?to|max(?:imum)?(?: of)?|at most|cheaper than)";
const PIECES = "(?:people|persons?|person|log|logo|plates?|pieces?|pcs?|portions?|servings?|helpings?|orders?|friends|of us)";

const DIET_WORDS: Record<string, Diet> = dictionary({
  vegetarian: "veg", vegetarians: "veg", veggie: "veg", shakahari: "veg", vegan: "veg", vegans: "veg",
  jain: "jain", jains: "jain", eggetarian: "eggetarian", eggitarian: "eggetarian",
});
const NOT = new Set(["no", "not", "without", "avoid", "avoiding", "excluding", "except", "minus"]);
const LINKS = new Set(["and", "or", "nor", "aur", "ya"]);
const FILLER = new Set(["any", "the", "a", "an", "added", "containing", "contain", "with", "in", "it", "to", "of", "all", "my", "strictly", "want", "eat"]);
/** After "no" these are not food: "no idea", "not more". */
const NOT_FOOD = new Set(["idea", "preference", "problem", "limit", "budget", "restriction", "restrictions", "more", "less", "thanks", "sure", "closed", "one", "food", "dish", "restaurant"]);

/** "no paneer" is about paneer. Every other milk word means dairy. */
const allergenOf = (w: string | undefined): Allergen[] => (w && w !== "paneer" ? allergensIn(w) : []);

export function readQuery(query: string): QueryWords {
  let t = ` ${toLatin(query).toLowerCase().replace(/[’']/g, " ").replace(/₹/g, " rs ").replace(/\bnon[- ]?veg(?:etarian)?\b/g, "nonveg").replace(/[^a-z0-9]+/g, " ")} `;
  const out: QueryWords = { text: "", allergens: [], avoid: [] };
  const found = new Set<Allergen>();
  const diet = (d: Diet) => (out.diet = out.diet ? stricterDiet(out.diet, d) : d);
  const cut = (re: RegExp, use?: (m: string[]) => void) => (t = t.replace(re, (...m) => (use?.(m as string[]), " ")));

  cut(NOT_SPICY, () => (out.maxSpice = 2));
  cut(new RegExp(String.raw`\b(?:mildly|slightly|medium|thoda|thodi|halka|halki)\s+(?:${SPICY})\b`, "g"), () => ([out.minSpice, out.maxSpice] = [1, 3]));
  const eta = (m: string[]) => (out.maxEtaMinutes = Math.min(out.maxEtaMinutes ?? Infinity, Number(m[1])));
  cut(new RegExp(String.raw`\b(?:${AT_MOST}|in)\s+(\d{1,3})\s*${MINUTES}\b`, "g"), eta);
  const price = (m: string[]) => Number(m[1]) > 0 && (out.maxPrice = Math.min(out.maxPrice ?? Infinity, Number(m[1])));
  cut(new RegExp(String.raw`\b${AT_MOST}\s+(?:${MONEY}\s*)?(\d{2,5})\b(?:\s*${MONEY}\b)?`, "g"), price);
  cut(new RegExp(String.raw`\b(?:${MONEY}\s*)?(\d{2,5})\s*(?:${MONEY}\s+)?(?:ke andar|se kam|tak|max|or less)\b`, "g"), price);
  t = t.replace(/\b(for )(one|two|three|four|five|six|do|teen|char)(?= )/g, "$12").replace(/^\s*(?:one|two|three|four|five|six|ek|do|teen|char)\s+(?=[a-z])/, " ");
  // how many, not which: "for 2 people", "2 x", "x2", "3 plates of", and a number in front of the food
  cut(new RegExp(String.raw`\bfor\s+\d{1,2}(?:\s+${PIECES})?\b|\b\d{1,2}\s*(?:x|${PIECES})\b(?:\s+of\b)?|\bx\s*\d{1,2}\b`, "g"));
  t = t.replace(/^\s*\d{1,2}\s+(?=[a-z])/, " ");
  // "no non-veg" is a diet; "non veg" alone means they do want meat
  cut(/\b(?:no|not|without|avoid)\s+(?:nonveg|meat)\b|\b(?:nonveg|meat)\s+(?:nahi|nahin|free)\b|\bmeatless\b/g, () => diet("veg"));

  const w = t.trim().split(/\s+/).filter(Boolean);
  const gone = new Set<number>();
  const take = (i: number) => {
    // "tree nuts", "milk products"
    const two = w[i + 1] ? allergensIn(`${w[i]} ${w[i + 1]}`) : [];
    const one = allergenOf(w[i]);
    const pair = Boolean(w[i + 1]) && !allergenOf(w[i + 1]).length ? /^products?$/.test(w[i + 1]) : ["tree", "shell", "dry", "cray"].includes(w[i]);
    if (!pair && !one.length) return 0;
    (pair && w[i] !== "paneer" ? two : one).forEach((a) => found.add(a));
    gone.add(i);
    if (pair) gone.add(i + 1);
    return pair ? 2 : 1;
  };
  /** the allergens named just before word i: "dairy and gluten [free]", "peanut [allergy]" */
  const before = (i: number) => {
    let j = i - 1;
    let any = false;
    while (j >= 0) {
      const start = j > 0 && ["tree", "shell", "dry", "cray"].includes(w[j - 1]) ? j - 1 : j;
      if (gone.has(j) || !take(start)) break;
      any = true;
      j = start - 1;
      if (LINKS.has(w[j]) && allergenOf(w[j - 1]).length) gone.add(j--);
    }
    return any;
  };
  for (let i = 0; i < w.length; i++) {
    if (gone.has(i)) continue;
    const allergic = w[i] === "allergic" && w[i + 1] === "to";
    if ((w[i] === "bina" || w[i] === "nahi" || w[i] === "nahin") && before(w[i - 1] === "ke" || w[i - 1] === "k" ? i - 1 : i)) {
      gone.add(i);
      if (w[i - 1] === "ke" || w[i - 1] === "k") gone.add(i - 1);
      continue;
    }
    if (["free", "allergy", "allergies", "allergic"].includes(w[i]) && !allergic) {
      // "sugar free": nothing to check it against, so it is said, not passed off as a filter
      if (!before(i) && w[i] === "free" && i > 0 && !gone.has(i - 1) && !NOT_FOOD.has(w[i - 1])) {
        gone.add(i - 1);
        out.avoid.push(w[i - 1]);
      }
      gone.add(i);
      continue;
    }
    if (NOT.has(w[i]) || w[i] === "bina" || allergic) {
      gone.add(i);
      let j = i + 1;
      if (allergic) gone.add(j++);
      while (FILLER.has(w[j])) gone.add(j++);
      let n = j < w.length ? take(j) : 0;
      if (!n && w[j] && !DIET_WORDS[w[j]] && !/\d/.test(w[j]) && !allergic) {
        gone.add(j);
        if (!NOT_FOOD.has(w[j])) out.avoid.push(w[j]);
        n = 1;
      }
      // "no nuts or dairy": the list goes on only while it names allergens
      for (j += n; n && j < w.length; j += n) {
        const link = LINKS.has(w[j]) ? 1 : 0;
        n = take(j + link);
        if (n && link) gone.add(j++);
      }
    }
  }
  const left = w.filter((_, i) => !gone.has(i));
  const rest = left.filter((x) => {
    const d = DIET_WORDS[x];
    if (d) diet(d);
    if (x.startsWith("vegan")) ["dairy", "egg"].forEach((a) => found.add(a as Allergen));
    if (x === "eggless") found.add("egg");
    if (x === "veg") diet("veg");
    return !d && x !== "eggless" && x !== "strict" && x !== "strictly";
  });
  // "veg dinner" means all of it, not only dishes called "Veg …"; "veg biryani" keeps the word, Veg Dum Biryani is closest
  const named = rest.filter((x) => !["veg", "pure", "food", "dinner", "lunch", "breakfast", "meal", "dish", "dishes", "something", "khana", "options"].includes(x));
  out.text = (named.length ? rest : rest.filter((x) => x !== "veg" && x !== "pure")).join(" ");
  out.allergens = [...found].sort();
  return out;
}
