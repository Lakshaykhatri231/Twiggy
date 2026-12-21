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
import { checkDish, DELIVERY_RADIUS_KM } from "./guardrails";
import { getProfile, profileConstraints } from "./profile";
import { toDishLike, type Ctx } from "./search";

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

export async function getUsual(ctx: Ctx) {
  const now = ctx.now ?? new Date();
  const profile = await getProfile(ctx.userId);
  const rows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.userId, ctx.userId), ne(orders.status, "CANCELLED")))
    .orderBy(desc(orders.placedAt))
    .limit(50);
  if (!rows.length) {
    return {
      has_history: false,
      suggestion: "No past orders yet — nothing to remember.",
      usual: null,
      last_order: null,
    };
  }
  const snap = await catalog();
  const slot = mealSlot(now);
  const inSlot = rows.filter((o) => mealSlot(o.placedAt) === slot);
  const pool = inSlot.length ? inSlot : rows;

  const byRestaurant = new Map<string, number>();
  for (const o of pool)
    byRestaurant.set(
      o.restaurantId,
      (byRestaurant.get(o.restaurantId) ?? 0) + 1,
    );
  const [topRid, times] = [...byRestaurant.entries()].sort(
    (a, b) => b[1] - a[1],
  )[0];
  const r = snap.restaurantById.get(topRid)!;

  const dishCount = new Map<string, { qty: number; n: number }>();
  for (const o of pool.filter((o) => o.restaurantId === topRid)) {
    for (const i of o.items) {
      const cur = dishCount.get(i.dish_id) ?? { qty: 0, n: 0 };
      dishCount.set(i.dish_id, { qty: cur.qty + i.quantity, n: cur.n + 1 });
    }
  }
  const c = profileConstraints(profile);
  const dishes = [...dishCount.entries()]
    .sort((a, b) => b[1].n - a[1].n)
    .slice(0, 3)
    .map(([id, s]) => {
      const d = snap.dishById.get(id)!;
      return {
        dish_id: id,
        name: d.name,
        price: d.price,
        usual_quantity: Math.max(1, Math.round(s.qty / s.n)),
        times_ordered: s.n,
        safe_for_you: checkDish(toDishLike(d), c).ok,
      };
    });
  const safeDishes = dishes.filter((d) => d.safe_for_you);
  const accepting = acceptingOrders(r, now).accepting;
  const last = rows[0];
  const lastR = snap.restaurantById.get(last.restaurantId);
  const suggestion = !accepting
    ? `Your usual spot ${r.name} isn't taking orders right now.`
    : safeDishes.length
      ? `Your usual from ${r.name}: ${safeDishes.map((d) => `${d.name} ×${d.usual_quantity}`).join(", ")}?`
      : `You often order from ${r.name}, but those dishes no longer fit your current diet/allergens.`;

  return {
    has_history: true,
    meal_slot: slot,
    usual: {
      restaurant: { id: r.id, name: r.name, accepting_orders: accepting },
      times_ordered: times,
      dishes,
    },
    last_order: {
      order_id: last.id,
      restaurant: {
        id: last.restaurantId,
        name: lastR?.name ?? last.restaurantId,
      },
      items: last.items.map((i) => ({
        dish_id: i.dish_id,
        name: i.name,
        quantity: i.quantity,
      })),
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
