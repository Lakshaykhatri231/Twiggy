import { dictionary } from "./dictionary";
import { catalog, presentRestaurantBase, acceptingOrders, type DishRow, type RestaurantRow } from "./catalog";
import { allergenWarnings, checkDish, dietLabel, matchesPreferences, tighten, DELIVERY_RADIUS_KM, type Constraints, type DishLike } from "./guardrails";
import { etaMinutes, haversineKm, roundKm } from "./eta";
import { normalizeAllergens, prettyAllergen, TRACKED_ALLERGENS, UNTRACKED_ALLERGENS, type Allergen, type Diet } from "./allergens";
import { getProfile, profileConstraints, type Profile } from "./profile";
import { TwiggyError } from "./errors";
import { CITIES, normalizeCity } from "./cities";
import { toLatin } from "./hinglish";
import { closestMenuWords } from "./menu-words";
import { readQuery } from "./query-words";

export interface Ctx {
  userId: string;
  now?: Date;
}

export function toDishLike(d: DishRow): DishLike {
  return {
    id: d.id,
    name: d.name,
    veg_type: d.vegType,
    jain_friendly: d.jainFriendly,
    allergens: d.allergens,
    price: d.price,
    spice_level: d.spiceLevel,
  };
}

// ───────────── text matching ─────────────

const STOP = new Set(
  "a an the from order get me i want some something food please under below for with and or of in to my any give need like would some dish dishes restaurant restaurants place near nearby good best kuch chahiye mujhe se ka ki ke wala wali free lunch dinner breakfast brunch meal delivery".split(
    " ",
  ),
);

function stem(t: string) {
  return t.length > 3 && t.endsWith("s") ? t.slice(0, -1) : t;
}

export function tokens(text: string): string[] {
  return toLatin(text)
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((t) => t && !STOP.has(t))
    .map(stem);
}

const SYNONYMS: Record<string, string[]> = dictionary({
  sweet: ["dessert"], mithai: ["dessert"], meetha: ["dessert"], dessert: ["dessert"],
  chinese: ["chinese"], indochinese: ["chinese"], noodle: ["noodle", "hakka"],
  biriyani: ["biryani"], biryani: ["biryani"], briyani: ["biryani"],
  salad: ["salad", "healthy"], healthy: ["healthy"], diet: ["healthy"],
  chaat: ["chaat", "street"], snack: ["street", "chaat"], street: ["street"],
  dosa: ["dosa"], idli: ["idli"], south: ["south"], north: ["north"], punjabi: ["north"],
  fish: ["fish", "seafood"], seafood: ["seafood"], prawn: ["prawn"], chicken: ["chicken"], mutton: ["mutton"], nonveg: ["chicken", "mutton", "fish", "prawn", "crab", "rogan"], meat: ["chicken", "mutton", "rogan"],
  paneer: ["paneer"], rice: ["rice"], curry: ["curry", "masala"], thali: ["thali"],
});

function expand(ts: string[]): string[][] {
  return ts.map((t) => [t, ...(SYNONYMS[t] ?? [])]);
}

/** Words that describe a preference rather than name food: turned into filters, not text matches. */
const SPICY_WORDS = new Set(["spicy", "spicey", "hot", "teekha", "tikha", "teekhi", "tikhi", "teekhe", "fiery", "chatpata"]);
const MILD_WORDS = new Set(["mild", "bland", "kam", "light", "plain"]);

export function descriptorFilters(query: string): { minSpice?: number; maxSpice?: number } {
  const read = readQuery(query);
  if (read.maxSpice != null) return { minSpice: read.minSpice, maxSpice: read.maxSpice };
  const ts = tokens(read.text);
  if (ts.some((t) => SPICY_WORDS.has(t))) return { minSpice: 3 };
  if (ts.some((t) => MILD_WORDS.has(t))) return { maxSpice: 2 };
  return {};
}

let vocabCache: { at: number; vocab: Set<string> } | null = null;
/** Every token that appears in a restaurant name/id, cuisine or dish name (plus synonym targets). */
function vocabulary(snap: Awaited<ReturnType<typeof catalog>>): Set<string> {
  if (vocabCache && vocabCache.at === snap.at) return vocabCache.vocab;
  const v = new Set<string>();
  for (const r of snap.restaurants) tokens(`${r.name} ${r.id} ${r.cuisine}`).forEach((t) => v.add(t));
  for (const d of snap.dishes) tokens(d.name).forEach((t) => v.add(t));
  vocabCache = { at: snap.at, vocab: v };
  return v;
}

const GENERIC_DISH_WORDS = new Set(["special", "regular", "large", "small", "bowl", "combo", "family", "mini", "full", "half", "classic", "extra", "spicy", "plain"]);
let menuWordsCache: { at: number; words: Set<string> } | null = null;
/** Words from dish names only (no sizes or variants). */
export function menuWords(snap: Awaited<ReturnType<typeof catalog>>): Set<string> {
  if (menuWordsCache?.at === snap.at) return menuWordsCache.words;
  const words = new Set<string>();
  for (const d of snap.dishes) tokens(d.name.split(" (")[0]).forEach((t) => t.length >= 3 && !GENERIC_DISH_WORDS.has(t) && words.add(t));
  menuWordsCache = { at: snap.at, words };
  return words;
}

/** Words that match nothing Twiggy sells, not even with a spelling mistake. */
function unmatchedWords(query: string, snap: Awaited<ReturnType<typeof catalog>>): string[] {
  const vocab = vocabulary(snap);
  return [...new Set(tokens(query))].filter((t) => !/^r?\d+$/.test(t) && !vocab.has(t) && !SPICY_WORDS.has(t) && !MILD_WORDS.has(t) && !SYNONYMS[t] && !closestMenuWords(t, vocab).length);
}

/** Keep only query terms that can match something; drop descriptors and filler. */
function meaningfulGroups(query: string, snap: Awaited<ReturnType<typeof catalog>>): string[][] {
  const vocab = vocabulary(snap);
  // "chilly panner" → chilli paneer: a word the menu doesn't know becomes the closest one it does
  const known = (t: string) => vocab.has(t) || SPICY_WORDS.has(t) || MILD_WORDS.has(t) || Boolean(SYNONYMS[t]);
  return expand(tokens(query).flatMap((t) => (known(t) ? [t] : closestMenuWords(t, vocab))))
    .filter((g) => !SPICY_WORDS.has(g[0]) && !MILD_WORDS.has(g[0]))
    .filter((g) => g.some((t) => vocab.has(t)));
}

function scoreTokens(queryGroups: string[][], haystack: Set<string>): number {
  if (!queryGroups.length) return 0;
  let hit = 0;
  for (const g of queryGroups) if (g.some((t) => haystack.has(t))) hit++;
  return hit / queryGroups.length;
}

function restaurantNameTokens(r: RestaurantRow) {
  return new Set(tokens(`${r.name} ${r.id}`));
}

/** The cities where some dish has all of these words in its name or cuisine. */
function citiesSelling(groups: string[][], snap: Awaited<ReturnType<typeof catalog>>): string[] {
  if (!groups.length) return [];
  return CITIES.filter((city) => snap.restaurants.some((r) => r.city === city && (snap.dishesByRestaurant.get(r.id) ?? []).some((d) => scoreTokens(groups, dishTokens(d, r)) >= 0.99)));
}

/** Said in words here, because the model kept turning the number into wrong ones ("no spice" for level 1). */
export function spiceLabel(level: number): string | null {
  return level >= 4 ? "very spicy" : level >= 2 ? "medium spicy" : null;
}

function dishTokens(d: DishRow, r: RestaurantRow) {
  return new Set(tokens(`${d.name} ${r.cuisine}`));
}

/**
 * Dishes the user named that Twiggy sells in their city but can't sell to them. Without this the agent only
 * sees "no results" and guesses at a reason ("raise your budget?") when the real one is an allergen.
 */
function unsafeNamedDishes(said: Set<string>, city: string, snap: Awaited<ReturnType<typeof catalog>>, c: Constraints): string[] {
  const byName = new Map<string, string | null>(); // dish → why it is blocked, or null once a safe one is found
  for (const r of snap.restaurants) {
    if (r.city !== city) continue;
    for (const d of snap.dishesByRestaurant.get(r.id) ?? []) {
      const name = d.name.split(" (")[0];
      if (byName.get(name) === null || !tokens(name).every((t) => said.has(t))) continue;
      const check = checkDish(toDishLike(d), c);
      byName.set(name, check.ok ? null : check.violations.map((v) => v.message).join("; "));
    }
  }
  return [...byName].flatMap(([name, why]) => (why ? [`Every ${name} in ${city} is unsafe for this user (${why}). Tell them that reason plainly, not budget or availability, then offer a safe alternative.`] : []));
}

/**
 * Which dishes (names without the size) this person could order now under these filters, and why the others that are
 * sold in their city are not safe for them.
 */
export async function dishesFor(ctx: Ctx, input: SearchInput): Promise<{ all: string[]; allowed: string[]; unsafe: Map<string, string> }> {
  const [profile, snap] = await Promise.all([getProfile(ctx.userId), catalog()]);
  const c = requestConstraints(profile, input);
  const cuisine = input.cuisine?.toLowerCase().trim().replace(/s$/, "");
  const allowed = new Set<string>();
  const safe = new Set<string>();
  const unsafe = new Map<string, string>();
  for (const r of snap.restaurants) {
    const km = haversineKm(profile.lat, profile.lng, r.lat, r.lng);
    if (r.city !== profile.city || km > DELIVERY_RADIUS_KM) continue;
    const fits = acceptingOrders(r, ctx.now ?? new Date()).accepting && (!cuisine || r.cuisine.toLowerCase().includes(cuisine)) && (input.min_rating == null || r.rating >= input.min_rating);
    for (const d of snap.dishesByRestaurant.get(r.id) ?? []) {
      const name = d.name.split(" (")[0];
      const check = checkDish(toDishLike(d), c);
      if (!check.ok) {
        unsafe.set(name, [...new Set(check.violations.map((v) => (v.allergen ? `contains ${prettyAllergen(v.allergen)}` : c.diet === "jain" && d.vegType === "veg" ? "not Jain-friendly" : d.vegType === "egg" ? "contains egg" : "not vegetarian")))].join(", "));
        continue;
      }
      safe.add(name);
      if (fits && matchesPreferences(toDishLike(d), c) && (c.maxEtaMinutes == null || etaMinutes(d.prepMinutes, km) <= c.maxEtaMinutes)) allowed.add(name);
    }
  }
  for (const n of safe) unsafe.delete(n);
  return { all: [...new Set(snap.dishes.map((d) => d.name.split(" (")[0]))], allowed: [...allowed], unsafe };
}

// ───────────── search_restaurants ─────────────

export interface SearchInput {
  query?: string;
  dish_query?: string;
  /** Only these dishes, best first, by menu name without the size. Set by our own code, not by tool callers. */
  dish_names?: string[];
  cuisine?: string;
  city?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  exclude_allergens?: string[];
  stricter_diet?: Diet;
  include_closed?: boolean;
  sort?: "relevance" | "rating" | "eta" | "price";
  limit?: number;
}

/** Normalise allergens from a request. An unknown one is an error: dropping it would look like the food was checked for it. */
export function knownAllergens(input: string[] | undefined): Allergen[] {
  const { allergens, unknown } = normalizeAllergens(input);
  if (unknown.length) {
    throw new TwiggyError("VALIDATION_ERROR", `Unknown allergen(s): ${unknown.map((u) => u.slice(0, 30)).join(", ")}.`, {
      suggestions: [`Use these names: ${[...TRACKED_ALLERGENS, ...UNTRACKED_ALLERGENS].join(", ")}. If the user avoids something else, tell them Twiggy can't check for it.`],
    });
  }
  return allergens;
}

export function requestConstraints(profile: Profile, input: { veg_only?: boolean; stricter_diet?: Diet; exclude_allergens?: string[]; max_price?: number; max_spice?: number; min_spice?: number; max_eta_minutes?: number }): Constraints {
  const extraAllergens = knownAllergens(input.exclude_allergens);
  return tighten(input.stricter_diet ? tighten(profileConstraints(profile), { diet: input.stricter_diet }) : profileConstraints(profile), {
    diet: input.veg_only ? "veg" : undefined,
    allergens: extraAllergens as Allergen[],
    maxPrice: input.max_price,
    maxSpice: input.max_spice,
    minSpice: input.min_spice,
    maxEtaMinutes: input.max_eta_minutes,
  });
}

/**
 * What to offer when nothing matches: safe dishes from open restaurants that share a word with the request
 * ("paneer biryani" -> Kadai Paneer), otherwise top-rated meals. Desserts only stand in for desserts.
 */
function closestDishes(asked: string[][], cuisine: string | undefined, home: Profile, snap: Awaited<ReturnType<typeof catalog>>, c: Constraints, now: Date) {
  const options = snap.restaurants
    .map((r) => ({ r, km: haversineKm(home.lat, home.lng, r.lat, r.lng) }))
    .filter(({ r, km }) => r.city === home.city && km <= DELIVERY_RADIUS_KM && acceptingOrders(r, now).accepting && (r.cuisine !== "Desserts" || cuisine?.startsWith("dessert")))
    .flatMap(({ r, km }) => (snap.dishesByRestaurant.get(r.id) ?? []).filter((d) => checkDish(toDishLike(d), c).ok && matchesPreferences(toDishLike(d), c) && (c.maxEtaMinutes == null || etaMinutes(d.prepMinutes, km) <= c.maxEtaMinutes)).map((d) => ({ r, d, km, s: asked.length ? scoreTokens(asked, dishTokens(d, r)) : 0 })))
    .sort((a, b) => b.s - a.s || b.d.rating - a.d.rating);
  const seen = new Set<string>();
  return options
    .filter(({ d }) => {
      const base = d.name.split(" (")[0];
      return !seen.has(base) && seen.add(base);
    })
    .slice(0, 3)
    .map(({ r, d, km }) => ({ dish_id: d.id, name: d.name, price: d.price, spice_label: spiceLabel(d.spiceLevel), restaurant_id: r.id, restaurant_name: r.name, restaurant_rating: r.rating, eta_minutes: etaMinutes(d.prepMinutes, km) }));
}

/** What the words of a search say about the food, on top of the filters. It can only narrow the search. */
function narrow(c: Constraints, words: ReturnType<typeof readQuery>[]): Constraints {
  return words.reduce((all, q) => tighten(all, { diet: q.diet, allergens: q.allergens, maxPrice: q.maxPrice, maxEtaMinutes: q.maxEtaMinutes }), c);
}

export async function searchRestaurants(ctx: Ctx, input: SearchInput) {
  const now = ctx.now ?? new Date();
  const profile = await getProfile(ctx.userId);
  const snap = await catalog();
  const desc = descriptorFilters(`${input.query ?? ""} ${input.dish_query ?? ""}`);
  const read = { q: readQuery(input.query ?? ""), dish: readQuery(input.dish_query ?? "") };
  const c = narrow(
    requestConstraints(profile, {
      ...input,
      min_spice: input.min_spice ?? desc.minSpice,
      max_spice: input.max_spice ?? desc.maxSpice,
    }),
    [read.q, read.dish],
  );
  const avoid = [...read.q.avoid, ...read.dish.avoid].flatMap((w) => tokens(w));
  const limit = Math.min(Math.max(input.limit ?? 8, 1), 20);
  const notes: string[] = [];

  const requestedCity = input.city ? normalizeCity(input.city) : null;
  if (input.city && requestedCity !== profile.city) {
    notes.push(
      `Twiggy delivers to your saved address in ${profile.city}; showing ${profile.city} restaurants (requested "${input.city}").`,
    );
  }

  let q = read.q.text;
  // "masala dosa 2": every word but the number is a dish, and no restaurant is called that
  const wordsOnly = q.replace(/\b\d+\b/g, " ").trim();
  if (wordsOnly !== q && citiesSelling(meaningfulGroups(wordsOnly, snap), snap).length && !snap.restaurants.some((r) => scoreTokens(meaningfulGroups(q, snap), restaurantNameTokens(r)) >= 0.99)) q = wordsOnly;
  const idMatch = q.match(/\bR\s?0*(\d{1,3})\b/i);
  const qGroups = meaningfulGroups(q, snap);
  /** a number alone doesn't name a place when other words were typed: "pizza 10" is not Grill Co 10 */
  const namesPlace = (r: RestaurantRow) => /^\d+$/.test(q) || tokens(q).some((t) => !/^\d+$/.test(t) && restaurantNameTokens(r).has(t)) || qGroups.some((g) => !/^\d+$/.test(g[0]) && g.some((t) => restaurantNameTokens(r).has(t)));
  const dishGroups = meaningfulGroups(read.dish.text, snap);
  const cuisine = input.cuisine?.toLowerCase().trim();

  const unmatched = unmatchedWords(`${q} ${read.dish.text}`, snap);
  const wordsMatched = qGroups.length > 0 || dishGroups.length > 0 || Boolean(idMatch) || desc.minSpice != null || desc.maxSpice != null || (!q && !read.dish.text && Boolean((input.query ?? input.dish_query)?.trim()));
  const wanted = input.dish_names && new Map(input.dish_names.map((n, i) => [n, 1 - i * 0.05]));

  // "dosa" asks for the dish, not for "Dosa Junction 97", which sells none. A number, or a word that no dish has, means a name.
  // Every city counts: no biryani in Bengaluru must not turn "biryani" into a search for "Biryani Express 31", a dessert place.
  const qCities = /\d/.test(q) ? [] : citiesSelling(qGroups, snap);
  const asksForDish = qCities.length > 0;
  const foodCities = q ? qCities : citiesSelling(dishGroups.length ? dishGroups : meaningfulGroups(cuisine ?? "", snap), snap);
  /** where the food they named is sold, when that is only in other cities */
  const soldInCities = foodCities.includes(profile.city) ? [] : foodCities;

  /** The three dishes shown for a place follow the order asked for, or its cheapest dish would stay hidden. */
  const bestFirst = (a: DishRow, b: DishRow) => (input.sort === "price" ? a.price - b.price : input.sort === "eta" ? a.prepMinutes - b.prepMinutes : 0);

  let excludedForSafety = 0;
  const results = [];
  for (const r of snap.restaurants) {
    if (r.city !== profile.city) continue;
    if (cuisine && !r.cuisine.toLowerCase().includes(cuisine.replace(/s$/, ""))) continue;
    if (input.min_rating != null && r.rating < input.min_rating) continue;
    const status = acceptingOrders(r, now);
    if (input.include_closed === false && !status.accepting) continue;

    const distanceKm = haversineKm(profile.lat, profile.lng, r.lat, r.lng);
    if (distanceKm > DELIVERY_RADIUS_KM) continue;

    const all = snap.dishesByRestaurant.get(r.id) ?? [];
    const safe: DishRow[] = [];
    for (const d of all) {
      if (checkDish(toDishLike(d), c).ok) safe.push(d);
      else excludedForSafety++;
    }
    const matching = safe.filter((d) => {
      if (!matchesPreferences(toDishLike(d), c)) return false;
      if (c.maxEtaMinutes != null && etaMinutes(d.prepMinutes, distanceKm) > c.maxEtaMinutes) return false;
      if (wanted && !wanted.has(d.name.split(" (")[0])) return false;
      if (avoid.length && tokens(d.name).some((t) => avoid.includes(t))) return false;
      if (dishGroups.length && scoreTokens(dishGroups, dishTokens(d, r)) < 0.99) return false;
      return true;
    });

    const nameScore = asksForDish ? 0 : idMatch && Number(idMatch[1]) === Number(r.id.slice(1)) ? 1 : namesPlace(r) ? scoreTokens(qGroups, restaurantNameTokens(r)) : 0;
    const dishScores = matching.map((d) => ({ d, s: wanted ? (wanted.get(d.name.split(" (")[0]) ?? 0) : qGroups.length ? scoreTokens(qGroups, dishTokens(d, r)) : 1 }));
    const bestDishScore = dishScores.reduce((m, x) => Math.max(m, x.s), 0);
    const relevance = wanted ? bestDishScore : qGroups.length ? Math.max(nameScore, bestDishScore) : 1;
    if (qGroups.length && relevance < 0.5) continue;

    // If the query names the restaurant, show it even if its dish filters leave it empty (so the agent can explain).
    const queryMatchesName = qGroups.length > 0 && nameScore >= 0.5;
    const relevantDishes = (qGroups.length && !queryMatchesName ? dishScores.filter((x) => x.s >= (bestDishScore >= 0.99 ? 0.99 : 0.5)) : dishScores)
      .sort((a, b) => b.s - a.s || bestFirst(a.d, b.d) || b.d.rating - a.d.rating)
      .map((x) => x.d);
    if (wanted) {
      // one of each dish before a second size of the same one
      const first = new Map(relevantDishes.map((d) => [d.name.split(" (")[0], d]).reverse() as [string, DishRow][]);
      relevantDishes.sort((a, b) => Number([...first.values()].includes(b)) - Number([...first.values()].includes(a)));
    }
    if (!relevantDishes.length && !queryMatchesName) continue;

    const etas = relevantDishes.map((d) => etaMinutes(d.prepMinutes, distanceKm));
    results.push({
      ...presentRestaurantBase(r, now),
      distance_km: roundKm(distanceKm),
      eta_minutes: etas.length ? Math.min(...etas) : null,
      relevance: Math.round(relevance * 100) / 100,
      name_match: Math.round(nameScore * 100) / 100,
      safe_dish_count: safe.length,
      matching_dish_count: relevantDishes.length,
      top_matches: relevantDishes.slice(0, 3).map((d) => ({
        dish_id: d.id,
        name: d.name,
        price: d.price,
        veg_type: d.vegType,
        spice_level: d.spiceLevel, spice_label: spiceLabel(d.spiceLevel),
        rating: d.rating,
        eta_minutes: etaMinutes(d.prepMinutes, distanceKm),
      })),
      _sortPrice: relevantDishes.length ? Math.min(...relevantDishes.map((d) => d.price)) : Infinity,
    });
  }

  // "masala dosa": once an open place sells exactly that, half matches like Paneer Butter Masala only add noise.
  if (asksForDish && results.some((r) => r.relevance >= 0.99 && r.accepting_orders)) {
    results.splice(0, results.length, ...results.filter((r) => r.relevance >= 0.99));
  }

  // Fuzzy fallback for restaurant names that don't exist exactly ("Spice House 7"):
  // surface the closest partial name matches (numbers weigh heavily) so the agent can ask.
  const looksLikeName = q.length > 0 && (/[A-Z]/.test(input.query ?? "") || /\d/.test(q));
  if (looksLikeName && !asksForDish && !results.some((r) => r.name_match >= 0.5)) {
    const qNums = tokens(q).filter((t) => /^\d+$/.test(t));
    const have = new Set(results.map((r) => r.id));
    const partial = snap.restaurants
      .filter((r) => r.city === profile.city && !have.has(r.id))
      .filter((r) => (!cuisine || r.cuisine.toLowerCase().includes(cuisine.replace(/s$/, ""))) && (input.min_rating == null || r.rating >= input.min_rating))
      .map((r) => {
        const nameToks = restaurantNameTokens(r);
        const base = scoreTokens(qGroups, nameToks);
        const numHit = qNums.some((n) => nameToks.has(n)) ? 0.5 : 0;
        return { r, s: base + numHit };
      })
      .filter((x) => x.s >= 0.33)
      .sort((a, b) => b.s - a.s || b.r.rating - a.r.rating)
      .slice(0, 5);
    for (const { r, s } of partial) {
      const distanceKm = haversineKm(profile.lat, profile.lng, r.lat, r.lng);
      const safe = (snap.dishesByRestaurant.get(r.id) ?? []).filter((d) => checkDish(toDishLike(d), c).ok);
      const matching = safe.filter((d) => matchesPreferences(toDishLike(d), c) && (c.maxEtaMinutes == null || etaMinutes(d.prepMinutes, distanceKm) <= c.maxEtaMinutes));
      const etas = matching.map((d) => etaMinutes(d.prepMinutes, distanceKm));
      results.push({
        ...presentRestaurantBase(r, now),
        distance_km: roundKm(distanceKm),
        eta_minutes: etas.length ? Math.min(...etas) : null,
        relevance: Math.round(Math.min(s, 1) * 100) / 100,
        name_match: Math.round(Math.min(s, 1) * 100) / 100,
        safe_dish_count: safe.length,
        matching_dish_count: matching.length,
        top_matches: matching
          .sort((a, b) => bestFirst(a, b) || b.rating - a.rating)
          .slice(0, 3)
          .map((d) => ({ dish_id: d.id, name: d.name, price: d.price, veg_type: d.vegType, spice_level: d.spiceLevel, spice_label: spiceLabel(d.spiceLevel), rating: d.rating, eta_minutes: etaMinutes(d.prepMinutes, distanceKm) })),
        _sortPrice: matching.length ? Math.min(...matching.map((d) => d.price)) : Infinity,
      });
    }
  }

  const sort = input.sort ?? "relevance";
  results.sort((a, b) => {
    if (a.accepting_orders !== b.accepting_orders) return a.accepting_orders ? -1 : 1;
    if (sort === "rating") return b.rating - a.rating;
    if (sort === "eta") return (a.eta_minutes ?? 999) - (b.eta_minutes ?? 999);
    if (sort === "price") return a._sortPrice - b._sortPrice;
    return b.relevance - a.relevance || b.rating - a.rating || (a.eta_minutes ?? 999) - (b.eta_minutes ?? 999);
  });

  // The restaurant the user named comes first even when it is closed, with a plain note,
  // so the agent says "it's closed" instead of quietly offering a look-alike.
  const exact = results.filter((r) => r.name_match >= 0.99);
  if (q && exact.length) {
    results.splice(0, results.length, ...exact, ...results.filter((r) => r.name_match < 0.99));
    for (const r of exact.filter((x) => !x.accepting_orders)) {
      notes.push(`${r.name} (${r.id}) is closed and not accepting orders right now. Tell the user that plainly first, then offer open alternatives.`);
    }
    // Without this, an agent took the three best rated dishes for the whole menu and said that the rest isn't sold there.
    for (const r of exact.filter((x) => x.accepting_orders && x.safe_dish_count > x.top_matches.length).slice(0, 2)) {
      const sells = new Set((snap.dishesByRestaurant.get(r.id) ?? []).filter((d) => checkDish(toDishLike(d), c).ok).map((d) => d.name.split(" (")[0]));
      notes.push(`top_matches shows only a few of the ${r.safe_dish_count} dishes at ${r.name} that fit this user. It sells: ${[...sells].join(", ")}. For the sizes, prices and dish ids of these, call get_menu with restaurant_id "${r.id}".`);
    }
  }
  if (q && !results.some((r) => r.name_match >= 0.99)) {
    if (looksLikeName && results.some((r) => r.name_match > 0)) {
      notes.push(`No restaurant is named exactly "${(input.query ?? "").trim()}". Closest name matches are listed; ask the user which one they meant before ordering.`);
    }
  }
  if (avoid.length) notes.push(`Left out dishes with "${avoid.slice(0, 4).join('", "')}" in the name. Twiggy only knows a dish's name, diet and allergens, not every ingredient: say so if it matters to the user.`);
  if (unmatched.length) {
    notes.push(
      `No dish or restaurant on Twiggy matches ${unmatched.slice(0, 6).map((w) => `"${w.slice(0, 30)}"`).join(", ")}${wordsMatched ? "" : ", so these results are only what is available, not what was searched for"}. If that names a food, tell the user Twiggy doesn't have it before offering anything, and offer only dishes that are really similar.`,
    );
  }
  notes.push(...unsafeNamedDishes(new Set([...qGroups, ...dishGroups].map((g) => g[0])), profile.city, snap, c));
  if (soldInCities.length) {
    notes.push(`No restaurant in ${profile.city} sells "${(input.query?.trim() || input.dish_query || input.cuisine || "").slice(0, 60)}". Twiggy has it only in ${soldInCities.join(", ")}. Say that this is the reason, not the user's diet or budget, before offering anything else.`);
  }
  const alternatives = results.length ? [] : closestDishes([...qGroups, ...dishGroups], cuisine, profile, snap, c, now);
  if (alternatives.length) notes.push(`Closest dishes Twiggy can deliver: ${alternatives.map((a) => `${a.name} ₹${a.price} from ${a.restaurant_name}`).join("; ")}. Offer these.`);
  if (!results.length) {
    notes.push(
      `Nothing in ${profile.city} matches all constraints (${dietLabel(c.diet)}${c.allergens.length ? `, no ${c.allergens.join("/")}` : ""}${c.maxPrice ? `, ≤ ₹${c.maxPrice}` : ""}${c.maxEtaMinutes ? `, ≤ ${c.maxEtaMinutes} min` : ""}). Tell the user honestly and suggest relaxing a non-safety preference (price, time, cuisine). Never relax diet or allergens.`,
    );
  }

  return {
    city: profile.city,
    applied_constraints: {
      diet: c.diet,
      allergens_excluded: c.allergens,
      max_price: c.maxPrice ?? null,
      max_eta_minutes: c.maxEtaMinutes ?? null,
      spice_range: c.minSpice != null || c.maxSpice != null ? [c.minSpice ?? 0, c.maxSpice ?? 5] : null,
    },
    total: results.length,
    words_matched: wordsMatched,
    unmatched_words: unmatched,
    sold_in_cities: soldInCities,
    results: results.slice(0, limit).map(({ _sortPrice, ...r }) => {
      void _sortPrice;
      return r;
    }),
    ...(alternatives.length ? { alternatives } : {}),
    excluded_for_your_safety: excludedForSafety,
    warnings: allergenWarnings(c.allergens),
    notes,
  };
}

// ───────────── get_menu ─────────────

export interface MenuInput {
  restaurant_id: string;
  veg_only?: boolean;
  max_price?: number;
  max_spice?: number;
  min_spice?: number;
  exclude_allergens?: string[];
  stricter_diet?: Diet;
  only_safe?: boolean;
  query?: string;
}

const normName = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** A restaurant by id ("R013", "r13") or by exact name ("Spice Junction 13"). */
function resolveRestaurant(snap: Awaited<ReturnType<typeof catalog>>, ref: string) {
  const raw = ref.trim();
  const m = /^r0*(\d{1,3})$/i.exec(raw);
  if (m) return snap.restaurantById.get(`R${m[1].padStart(3, "0")}`);
  const key = normName(raw);
  const hits = [...snap.restaurantById.values()].filter((x) => normName(x.name) === key);
  return hits.length === 1 ? hits[0] : undefined;
}

/** Which of these restaurants the user means, by id or by name: part of a name and small spelling mistakes are fine, a wrong number is not. */
export function matchRestaurants(ref: string, among: RestaurantRow[]): RestaurantRow[] {
  const exact = among.filter((r) => normName(r.name) === normName(ref) || r.id === ref.trim().toUpperCase());
  if (exact.length) return exact;
  const names = among.map((r) => ({ r, words: restaurantNameTokens(r) }));
  const vocab = new Set(names.flatMap((n) => [...n.words]));
  const said = tokens(ref).map((t) => (vocab.has(t) || /\d/.test(t) ? [t] : closestMenuWords(t, vocab)));
  return said.length ? names.filter((n) => said.every((options) => options.some((t) => n.words.has(t)))).map((n) => n.r) : [];
}

export async function getMenu(ctx: Ctx, input: MenuInput) {
  const now = ctx.now ?? new Date();
  const profile = await getProfile(ctx.userId);
  const snap = await catalog();
  const r = resolveRestaurant(snap, input.restaurant_id);
  if (!r) {
    throw new TwiggyError("NOT_FOUND", `No restaurant with id "${input.restaurant_id}".`, {
      suggestions: ["Use search_restaurants to find restaurant ids (format R001–R120)."],
    });
  }
  const desc = descriptorFilters(input.query ?? "");
  const read = readQuery(input.query ?? "");
  const avoid = read.avoid.flatMap((w) => tokens(w));
  const c = narrow(
    requestConstraints(profile, {
      ...input,
      min_spice: input.min_spice ?? desc.minSpice,
      max_spice: input.max_spice ?? desc.maxSpice,
    }),
    [read],
  );
  const distanceKm = haversineKm(profile.lat, profile.lng, r.lat, r.lng);
  const deliverable = r.city === profile.city && distanceKm <= DELIVERY_RADIUS_KM;
  const qGroups = meaningfulGroups(read.text, snap);

  const items = (snap.dishesByRestaurant.get(r.id) ?? []).map((d) => {
    const check = checkDish(toDishLike(d), c);
    const prefOk = matchesPreferences(toDishLike(d), c);
    return {
      dish_id: d.id,
      name: d.name,
      price: d.price,
      veg_type: d.vegType,
      jain_friendly: d.jainFriendly,
      spice_level: d.spiceLevel, spice_label: spiceLabel(d.spiceLevel),
      allergens: d.allergens,
      prep_minutes: d.prepMinutes,
      eta_minutes: etaMinutes(d.prepMinutes, distanceKm),
      rating: d.rating,
      safe_for_you: check.ok,
      ...(check.ok ? {} : { blocked_reasons: check.violations.map((v) => v.message) }),
      _pref: prefOk && (c.maxEtaMinutes == null || etaMinutes(d.prepMinutes, distanceKm) <= c.maxEtaMinutes),
      _q: qGroups.length ? scoreTokens(qGroups, dishTokens(d, r)) : 1,
    };
  });

  const filtered = items
    .filter((d) => d._pref && d._q >= 0.5 && !(avoid.length && tokens(d.name).some((t) => avoid.includes(t))))
    .filter((d) => (input.only_safe ? d.safe_for_you : true))
    .sort((a, b) => Number(b.safe_for_you) - Number(a.safe_for_you) || b._q - a._q || b.rating - a.rating);

  const notes: string[] = [];
  if (!deliverable) notes.push(`${r.name} is in ${r.city}; it does not deliver to your address in ${profile.city}.`);
  const safeCount = filtered.filter((d) => d.safe_for_you).length;
  if (!safeCount) notes.push("No dish here fits the user's diet/allergens and filters. Suggest another restaurant.");

  return {
    restaurant: { ...presentRestaurantBase(r, now), distance_km: roundKm(distanceKm), deliverable },
    applied_constraints: { diet: c.diet, allergens_excluded: c.allergens },
    dishes: filtered.map(({ _pref, _q, ...d }) => {
      void _pref;
      void _q;
      return d;
    }),
    safe_dish_count: safeCount,
    blocked_dish_count: filtered.length - safeCount,
    warnings: allergenWarnings(c.allergens),
    notes,
    guidance: "Only dishes with safe_for_you=true can be added to the cart; Twiggy blocks the rest.",
  };
}
