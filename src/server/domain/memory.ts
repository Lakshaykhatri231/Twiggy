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
import { matchRestaurants, toDishLike, type Ctx } from "./search";

export type MealSlot =
  "breakfast" | "lunch" | "snacks" | "dinner" | "late-night";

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
  /** restaurant name or id: their usual from there; without it, their overall usual */
  restaurant?: string;
  /** can only add to the profile, like everywhere else */
  extra?: Partial<Constraints>;
}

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

/** Preference memory: the overall usual from every past order, or the usual from one restaurant. */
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
  const scope = asked ? ("restaurant" as const) : ("overall" as const);
  const none = (suggestion: string, extra: { choices?: { id: string; name: string; times_ordered: number }[] } = {}) => ({
    has_history: rows.length > 0,
    scope,
    meal_slot: slot,
    usual: null,
    last_order: null,
    suggestion,
    ...extra,
  });
  if (!rows.length) return none("No past orders yet — nothing to remember.");

  let top = rankRestaurants(rows, slot);
  if (asked) {
    const ordered = matchRestaurants(asked, top.map((t) => snap.restaurantById.get(t.id)!));
    if (!ordered.length) {
      const exists = matchRestaurants(asked, snap.restaurants.filter((r) => r.city === profile.city));
      return none(
        exists.length === 1
          ? `They have never ordered from ${exists[0].name} (${exists[0].id}), so there is no usual from there. Say so, and offer its menu.`
          : `None of their past orders is from a restaurant called "${asked.slice(0, 60)}". They have ordered from: ${top.slice(0, 5).map((t) => snap.restaurantById.get(t.id)!.name).join(", ")}. If the name is just misspelt, ask whether they mean that one. Otherwise say so; don't offer their usual from another restaurant as if it were from there.`,
      );
    }
    top = top.filter((t) => ordered.some((r) => r.id === t.id));
    if (top.length > 1) {
      const choices = top.slice(0, 4).map((t) => ({ id: t.id, name: snap.restaurantById.get(t.id)!.name, times_ordered: t.times }));
      return none(`They have ordered from ${choices.map((x) => x.name).join(" and ")}. Ask which one they mean.`, { choices });
    }
  }

  const { id: rid, times } = top[0];
  const r = snap.restaurantById.get(rid)!;
  const here = rows.filter((o) => o.restaurantId === rid);
  const c = tighten(profileConstraints(profile), input.extra);
  const dishes = usualDishes(here).map((u) => {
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
  const safe = dishes.filter((d) => d.safe_for_you);
  const blocked = dishes.filter((d) => !d.safe_for_you);
  const accepting = acceptingOrders(r, now).accepting;
  const delivers = r.city === profile.city && haversineKm(profile.lat, profile.lng, r.lat, r.lng) <= DELIVERY_RADIUS_KM;
  const spot = asked ? r.name : `Your usual spot ${r.name}`;
  const why = blocked.length ? ` (${blocked.map((d) => d.name).join(", ")} no longer fits your diet or allergens)` : "";
  const suggestion = !delivers
    ? `${spot} doesn't deliver to your current address.`
    : !accepting
      ? `${spot} isn't taking orders right now.`
      : safe.length
        ? `Your usual from ${r.name}: ${safe.map((d) => `${d.name} ×${d.usual_quantity}`).join(", ")}?${why}`
        : `You often order from ${r.name}, but your usual there no longer fits your current diet/allergens.`;

  const last = asked ? here[0] : rows[0];
  return {
    has_history: true,
    scope,
    meal_slot: slot,
    usual: {
      restaurant: { id: r.id, name: r.name, accepting_orders: accepting, delivers_to_you: delivers },
      times_ordered: times,
      dishes,
    },
    last_order: {
      order_id: last.id,
      restaurant: { id: last.restaurantId, name: snap.restaurantById.get(last.restaurantId)?.name ?? last.restaurantId },
      items: last.items.map((i) => ({ dish_id: i.dish_id, name: i.name, quantity: i.quantity })),
      total: last.total,
      placed_at: last.placedAt.toISOString(),
    },
    suggestion,
  };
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

export async function getSuggestions(ctx: Ctx, limit = 5) {
  const now = ctx.now ?? new Date();
  const profile = await getProfile(ctx.userId);
  const snap = await catalog();
  const slot = mealSlot(now);
  const weather = await cityWeather(profile.city as City);
  const c = profileConstraints(profile);

  let theme = SLOT_DISHES[slot];
  let headline = `${slot[0].toUpperCase()}${slot.slice(1)} picks in ${profile.city}`;
  if (weather?.raining) {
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

  const rank = new Map(theme.map((n, i) => [n, i]));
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
          score: pos - d.rating * 2 + r.rating,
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
      restaurant_id: r.id,
      restaurant_name: r.name,
      eta_minutes: x.eta,
    });
    if (picks.length >= limit) break;
  }
  return { meal_slot: slot, weather, headline, suggestions: picks };
}
