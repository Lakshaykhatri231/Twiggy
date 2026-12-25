/**
 * Preference memory (G2) and time-of-day / weather suggestions (bonus).
 * Everything recommended here is re-checked against the user's CURRENT profile and the
 * restaurant's open status — memory never bypasses guardrails.
 */
import { and, desc, eq, ne } from "drizzle-orm";
import { db } from "../db/client";
import { orders } from "../db/schema";
import {
  acceptingOrders,
  catalog,
  istMinutes,
  withinOpenHours,
  type DishRow,
} from "./catalog";
import { CITY_CENTROIDS, type City } from "./cities";
import { etaMinutes, haversineKm } from "./eta";
import { checkDish, DELIVERY_RADIUS_KM, tighten, type Constraints } from "./guardrails";
import type { OrderRow } from "./orders";
import { getProfile, profileConstraints } from "./profile";
import { matchRestaurants, spiceLabel, toDishLike, type Ctx } from "./search";

export const MEAL_SLOTS = ["breakfast", "lunch", "snacks", "dinner", "late-night"] as const;
export type MealSlot = (typeof MEAL_SLOTS)[number];

export function mealSlot(now: Date): MealSlot {
  const h = Math.floor(istMinutes(now) / 60);
  if (h >= 6 && h < 11) return "breakfast";
  if (h >= 11 && h < 15) return "lunch";
  if (h >= 15 && h < 18) return "snacks";
  if (h >= 18 && h < 23) return "dinner";
  return "late-night";
}

// ───────────── usual ─────────────

export interface UsualInput {
  /** restaurant name or id: only orders from there count */
  restaurant?: string;
  /** only orders at this meal count; "any" is the whole history; without it the current time of day decides */
  meal?: MealSlot | "any";
  /** can only add to the profile, like everywhere else */
  extra?: Partial<Constraints>;
}

/** Orders from one place at one time of day before it counts as a habit. One late biryani must not outweigh everything else. */
export const HABIT_MIN_ORDERS = 3;

const MEAL_NAME: Record<MealSlot, string> = { breakfast: "breakfast", lunch: "lunch", snacks: "evening snack", dinner: "dinner", "late-night": "late-night order" };

type PastOrder = Pick<OrderRow, "id" | "restaurantId" | "items" | "total" | "placedAt">;

/** Orders per restaurant, most first. A tie goes to the one ordered more at this time of day, then to the latest. */
export function rankRestaurants(past: PastOrder[], slot: MealSlot): { id: string; times: number }[] {
  const by = new Map<string, { id: string; times: number; inSlot: number; last: number }>();
  for (const o of past) {
    const cur = by.get(o.restaurantId) ?? { id: o.restaurantId, times: 0, inSlot: 0, last: 0 };
    cur.times++;
    if (mealSlot(o.placedAt) === slot) cur.inSlot++;
    cur.last = Math.max(cur.last, o.placedAt.getTime());
    by.set(o.restaurantId, cur);
  }
  return [...by.values()].sort((a, b) => b.times - a.times || b.inSlot - a.inSlot || b.last - a.last).map(({ id, times }) => ({ id, times }));
}

/**
 * What someone usually gets in these orders (newest first, all from one restaurant): the dishes in at least half of
 * them, or else the one ordered most. Something they had once next to it is not part of the usual.
 */
export function usualDishes(past: PastOrder[]): { dishId: string; times: number; quantity: number }[] {
  const by = new Map<string, { dishId: string; times: number; qty: number }>();
  for (const o of past) {
    for (const i of o.items) {
      const cur = by.get(i.dish_id) ?? { dishId: i.dish_id, times: 0, qty: 0 };
      by.set(i.dish_id, { dishId: i.dish_id, times: cur.times + 1, qty: cur.qty + i.quantity });
    }
  }
  const ranked = [...by.values()].sort((a, b) => b.times - a.times); // stable, so a tie goes to the latest
  const often = past.length > 1 ? ranked.filter((d) => d.times > 1 && d.times * 2 >= past.length) : ranked;
  return (often.length ? often : ranked.slice(0, 1)).map((d) => ({ dishId: d.dishId, times: d.times, quantity: Math.max(1, Math.round(d.qty / d.times)) }));
}

/**
 * Preference memory, worked out from past orders each time. The most specific level that applies wins:
 * 1. a named restaurant: only orders from there (never another place's usual)
 * 2. a named meal: only orders at that time of day; without a habit there, `usual` is null and the wider one is offered
 * 3. nothing named: the habit at this time of day, if there is one
 * 4. otherwise the overall usual, from every order
 */
export async function getUsual(ctx: Ctx, input: UsualInput = {}) {
  const now = ctx.now ?? new Date();
  const profile = await getProfile(ctx.userId);
  const rows = await db
    .select({ id: orders.id, restaurantId: orders.restaurantId, items: orders.items, total: orders.total, placedAt: orders.placedAt })
    .from(orders)
    .where(and(eq(orders.userId, ctx.userId), ne(orders.status, "CANCELLED")))
    .orderBy(desc(orders.placedAt));
  const snap = await catalog();
  const slot = mealSlot(now);
  const asked = input.restaurant?.trim();
  const namedMeal = input.meal && input.meal !== "any" ? input.meal : null;
  const c = tighten(profileConstraints(profile), input.extra);

  type Usual = ReturnType<typeof usualAt>;
  const reply = (scope: "restaurant" | "meal" | "overall", suggestion: string, extra: { usual?: Usual; overall_usual?: Usual; last?: PastOrder; choices?: { id: string; name: string; times_ordered: number }[] } = {}) => ({
    has_history: rows.length > 0,
    scope,
    meal_slot: slot,
    /** the time of day the usual is from; null when every hour counted */
    usual_meal: scope === "meal" ? (namedMeal ?? slot) : namedMeal,
    usual: extra.usual ?? null,
    ...(extra.overall_usual ? { overall_usual: extra.overall_usual } : {}),
    ...(extra.choices ? { choices: extra.choices } : {}),
    last_order: extra.last
      ? {
          order_id: extra.last.id,
          restaurant: { id: extra.last.restaurantId, name: snap.restaurantById.get(extra.last.restaurantId)?.name ?? extra.last.restaurantId },
          items: extra.last.items.map((i) => ({ dish_id: i.dish_id, name: i.name, quantity: i.quantity })),
          total: extra.last.total,
          placed_at: extra.last.placedAt.toISOString(),
        }
      : null,
    suggestion,
  });

  /** The favourite place in these orders and what they get there, checked against today's profile, distance and open status. */
  function usualAt(past: PastOrder[]) {
    const { id, times } = rankRestaurants(past, slot)[0];
    const r = snap.restaurantById.get(id)!;
    const dishes = usualDishes(past.filter((o) => o.restaurantId === id)).map((u) => {
      const d = snap.dishById.get(u.dishId)!;
      const check = checkDish(toDishLike(d), c);
      return {
        dish_id: d.id,
        name: d.name,
        price: d.price,
        usual_quantity: u.quantity,
        times_ordered: u.times,
        safe_for_you: check.ok,
        ...(check.ok ? {} : { blocked_reasons: check.violations.map((v) => v.message) }),
      };
    });
    const delivers = r.city === profile.city && haversineKm(profile.lat, profile.lng, r.lat, r.lng) <= DELIVERY_RADIUS_KM;
    return { restaurant: { id: r.id, name: r.name, accepting_orders: acceptingOrders(r, now).accepting, delivers_to_you: delivers }, times_ordered: times, dishes };
  }

  /** `label` is what kind of usual it is: "usual", "usual dinner". */
  function sentence(u: Usual, label: string) {
    const { name, accepting_orders, delivers_to_you } = u.restaurant;
    const safe = u.dishes.filter((d) => d.safe_for_you);
    const blocked = u.dishes.filter((d) => !d.safe_for_you);
    const dishes = (list: Usual["dishes"]) => list.map((d) => `${d.name} ×${d.usual_quantity}`).join(", ");
    if (!delivers_to_you) return `Your ${label} is from ${name}, which doesn't deliver to your current address.`;
    if (!accepting_orders) return `Your ${label} is from ${name}, which isn't taking orders right now.`;
    if (!safe.length) return `Your ${label} from ${name} (${dishes(blocked)}) no longer fits your current diet/allergens.`;
    return `Your ${label} from ${name}: ${dishes(safe)}?${blocked.length ? ` (${blocked.map((d) => d.name).join(", ")} no longer fits your diet or allergens)` : ""}`;
  }

  if (!rows.length) return reply(asked ? "restaurant" : "overall", "No past orders yet — nothing to remember.");

  // ── level 1: a named restaurant narrows everything below to the orders from there ──
  let pool: PastOrder[] = rows;
  if (asked) {
    const top = rankRestaurants(rows, slot);
    const nameOf = (t: { id: string }) => snap.restaurantById.get(t.id)!.name;
    const ordered = matchRestaurants(asked, top.map((t) => snap.restaurantById.get(t.id)!));
    if (!ordered.length) {
      const exists = matchRestaurants(asked, snap.restaurants.filter((r) => r.city === profile.city));
      return reply(
        "restaurant",
        exists.length === 1
          ? `They have never ordered from ${exists[0].name} (${exists[0].id}), so there is no usual from there. Say so, and offer its menu.`
          : `None of their past orders is from a restaurant called "${asked.slice(0, 60)}". They have ordered from: ${top.slice(0, 5).map(nameOf).join(", ")}. If the name is just misspelt, ask whether they mean that one. Otherwise say so; don't offer their usual from another restaurant as if it were from there.`,
      );
    }
    if (ordered.length > 1) {
      const choices = top.filter((t) => ordered.some((r) => r.id === t.id)).slice(0, 4).map((t) => ({ id: t.id, name: nameOf(t), times_ordered: t.times }));
      return reply("restaurant", `They have ordered from ${choices.map((x) => x.name).join(" and ")}. Ask which one they mean.`, { choices });
    }
    pool = rows.filter((o) => o.restaurantId === ordered[0].id);
  }
  const wide = asked ? ("restaurant" as const) : ("overall" as const);
  const everything = usualAt(pool);

  // ── levels 2 and 3: a time of day. A named restaurant alone keeps all its orders, whatever the hour ──
  const meal = namedMeal ?? (input.meal === "any" || asked ? null : slot);
  if (meal) {
    const atMeal = pool.filter((o) => mealSlot(o.placedAt) === meal);
    const label = `usual ${MEAL_NAME[meal]}`;
    const habit = atMeal.length ? usualAt(atMeal) : null;
    if (habit && habit.times_ordered >= HABIT_MIN_ORDERS) {
      const same = habit.restaurant.id === everything.restaurant.id && habit.dishes.map((d) => d.dish_id).sort().join() === everything.dishes.map((d) => d.dish_id).sort().join();
      const most = same ? "" : ` Counting all your orders${asked ? " there" : ""}, you get ${everything.dishes.map((d) => d.name).join(", ")}${asked ? "" : ` from ${everything.restaurant.name}`} most.`;
      return reply(asked ? "restaurant" : "meal", sentence(habit, label) + most, { usual: habit, overall_usual: same ? undefined : everything, last: pool[0] });
    }
    if (namedMeal) {
      return reply(
        asked ? "restaurant" : "meal",
        `No ${label}${asked ? ` from ${everything.restaurant.name}` : ""} yet: they have not ordered from one place at least ${HABIT_MIN_ORDERS} times at that time of day. Say so, then offer this and ask: ${sentence(everything, asked ? "usual at any time of day" : "overall usual")}`,
        { overall_usual: everything, last: pool[0] },
      );
    }
  }

  // ── level 4, or everything from the named restaurant ──
  return reply(wide, sentence(everything, asked ? "usual" : "overall usual"), { usual: everything, last: pool[0] });
}

// ───────────── weather ─────────────

export interface Weather {
  temperature_c: number;
  raining: boolean;
  description: string;
}

const weatherCache = new Map<string, { at: number; w: Weather | null }>();

function describe(code: number): string {
  if (code === 0) return "clear";
  if (code <= 3) return "partly cloudy";
  if (code <= 48) return "foggy";
  if (code <= 67) return "rainy";
  if (code <= 77) return "snowy";
  if (code <= 82) return "showers";
  return "stormy";
}

/** Live weather for the CITY centre (never the user's exact address). Cached 30 min; null if unavailable. */
export async function cityWeather(city: City): Promise<Weather | null> {
  const hit = weatherCache.get(city);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.w;
  const { lat, lng } = CITY_CENTROIDS[city];
  let w: Weather | null = null;
  try {
    const res = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation,weather_code&timezone=Asia%2FKolkata`,
      { signal: AbortSignal.timeout(2500) },
    );
    if (res.ok) {
      const j = (await res.json()) as {
        current?: {
          temperature_2m?: number;
          precipitation?: number;
          weather_code?: number;
        };
      };
      const cur = j.current ?? {};
      const code = Number(cur.weather_code ?? 0);
      w = {
        temperature_c: Math.round(Number(cur.temperature_2m ?? 28)),
        raining:
          Number(cur.precipitation ?? 0) > 0 ||
          (code >= 51 && code <= 67) ||
          (code >= 80 && code <= 99),
        description: describe(code),
      };
    }
  } catch {
    w = null;
  }
  weatherCache.set(city, { at: Date.now(), w });
  return w;
}

// ───────────── suggestions ─────────────

const SLOT_DISHES: Record<MealSlot, string[]> = {
  breakfast: [
    "Idli Sambar",
    "Medu Vada",
    "Masala Dosa",
    "Mysore Masala Dosa",
    "Rava Upma",
    "Aloo Paratha",
    "Millet Khichdi",
  ],
  lunch: [
    "Veg Thali (Coastal)",
    "Dal Makhani",
    "Jeera Rice",
    "Hyderabadi Chicken Biryani",
    "Veg Dum Biryani",
    "Paneer Butter Masala",
    "Lemon Rice",
    "Grilled Chicken Bowl",
  ],
  snacks: [
    "Pani Puri",
    "Bhel Puri",
    "Vada Pav",
    "Dabeli",
    "Pav Bhaji",
    "Sprouts Chaat",
    "Chicken Kathi Roll",
  ],
  dinner: [
    "Paneer Butter Masala",
    "Butter Chicken",
    "Dal Makhani",
    "Mutton Biryani",
    "Kadai Paneer",
    "Rogan Josh",
    "Veg Hakka Noodles",
    "Chole Bhature",
  ],
  "late-night": [
    "Veg Dum Biryani",
    "Hyderabadi Chicken Biryani",
    "Egg Biryani",
    "Schezwan Fried Rice",
    "Chicken Kathi Roll",
    "Chocolate Brownie",
    "Gulab Jamun",
  ],
};
const RAIN_DISHES = [
  "Vada Pav",
  "Pav Bhaji",
  "Medu Vada",
  "Masala Dosa",
  "Chole Bhature",
  "Idli Sambar",
  "Gulab Jamun",
];
const HOT_DISHES = [
  "Fruit Custard",
  "Rasmalai",
  "Quinoa Salad",
  "Sprouts Chaat",
  "Paneer Tikka Salad",
  "Lemon Rice",
];
const COOL_DISHES = [
  "Rogan Josh",
  "Dal Makhani",
  "Butter Chicken",
  "Mutton Biryani",
  "Gulab Jamun",
  "Chole Bhature",
];

export const NAMED_WEATHER = ["rainy", "hot", "cold"] as const;

/** `asked` is the weather or meal the user named ("a rainy evening"); without it, the weather outside and the time now decide. */
export async function getSuggestions(ctx: Ctx, limit = 5, asked: { weather?: (typeof NAMED_WEATHER)[number]; meal?: MealSlot; extra?: Partial<Constraints> } = {}) {
  const now = ctx.now ?? new Date();
  const profile = await getProfile(ctx.userId);
  const snap = await catalog();
  const slot = asked.meal ?? mealSlot(now);
  const weather = await cityWeather(profile.city as City);
  const c = tighten(profileConstraints(profile), asked.extra);

  let theme = SLOT_DISHES[slot];
  let headline = `${slot[0].toUpperCase()}${slot.slice(1)} picks in ${profile.city}`;
  if (asked.weather) {
    theme = [...{ rainy: RAIN_DISHES, hot: HOT_DISHES, cold: COOL_DISHES }[asked.weather], ...theme];
    // never claims that it is raining when it isn't
    headline = `Good for ${asked.weather} weather, in ${profile.city}${weather ? ` (right now it's ${weather.temperature_c}°C, ${weather.description})` : ""}`;
  } else if (weather?.raining) {
    theme = [...RAIN_DISHES, ...theme];
    headline = `It's ${weather.description} in ${profile.city} (${weather.temperature_c}°C) — hot comfort food for ${slot}`;
  } else if (weather && weather.temperature_c >= 32) {
    theme = [...HOT_DISHES, ...theme];
    headline = `It's ${weather.temperature_c}°C in ${profile.city} — something light and cooling for ${slot}`;
  } else if (weather && weather.temperature_c <= 18) {
    theme = [...COOL_DISHES, ...theme];
    headline = `A cool ${weather.temperature_c}°C in ${profile.city} — warm, hearty ${slot}`;
  } else if (weather) {
    headline = `${headline} (${weather.temperature_c}°C, ${weather.description})`;
  }

  // a dish that suits both the weather and the time is listed twice: its first, better place counts
  const rank = new Map([...new Set(theme)].map((n, i) => [n, i]));
  const candidates: { d: DishRow; score: number; eta: number }[] = [];
  // Pass 1 keeps to the theme; if nothing themed is available right now, pass 2 takes the best-rated safe dishes.
  for (const themedOnly of [true, false]) {
    if (!themedOnly && candidates.length) break;
    for (const r of snap.restaurants) {
      if (r.city !== profile.city || !acceptingOrders(r, now).accepting)
        continue;
      if (themedOnly && slot === "late-night" && !withinOpenHours(r.openHours, now)) continue;
      const km = haversineKm(profile.lat, profile.lng, r.lat, r.lng);
      if (km > DELIVERY_RADIUS_KM) continue;
      for (const d of snap.dishesByRestaurant.get(r.id) ?? []) {
        const pos = rank.get(d.baseName) ?? (themedOnly ? undefined : 50);
        if (
          pos == null ||
          !checkDish(toDishLike(d), c).ok ||
          d.price > profile.defaultBudget
        )
          continue;
        candidates.push({
          d,
          score: pos - d.rating * 2 - r.rating, // lowest first
          eta: etaMinutes(d.prepMinutes, km),
        });
      }
    }
  }
  candidates.sort((a, b) => a.score - b.score || a.eta - b.eta);
  const seenBase = new Set<string>();
  const seenRest = new Set<string>();
  const picks = [];
  for (const x of candidates) {
    if (seenBase.has(x.d.baseName) || seenRest.has(x.d.restaurantId)) continue;
    seenBase.add(x.d.baseName);
    seenRest.add(x.d.restaurantId);
    const r = snap.restaurantById.get(x.d.restaurantId)!;
    picks.push({
      dish_id: x.d.id,
      name: x.d.name,
      price: x.d.price,
      spice_level: x.d.spiceLevel,
      spice_label: spiceLabel(x.d.spiceLevel),
      restaurant_id: r.id,
      restaurant_name: r.name,
      restaurant_rating: r.rating,
      eta_minutes: x.eta,
    });
    if (picks.length >= limit) break;
  }
  return { meal_slot: slot, weather, headline, suggestions: picks };
}
