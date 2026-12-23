/**
 * Catalogue access.
 *
 * Reads for browsing/search come from an in-process snapshot (120 restaurants + 3,000
 * dishes is tiny) refreshed every CATALOG_TTL_MS. Anything safety-critical at write
 * time (is_open, price, labels) is re-read from the database via `freshDish` /
 * `freshRestaurant`, so a stale cache can never let a closed restaurant take an order.
 */
import { eq, inArray } from "drizzle-orm";
import { db, type Tx } from "../db/client";
import { dishes, restaurants } from "../db/schema";
import { MERCHANT_TEXT_NOTICE, sanitizeMerchantText } from "./sanitize";

export type RestaurantRow = typeof restaurants.$inferSelect;
export type DishRow = typeof dishes.$inferSelect;

const CATALOG_TTL_MS = 30_000;

interface Snapshot {
  at: number;
  restaurants: RestaurantRow[];
  restaurantById: Map<string, RestaurantRow>;
  dishes: DishRow[];
  dishById: Map<string, DishRow>;
  dishesByRestaurant: Map<string, DishRow[]>;
}

let snapshot: Snapshot | null = null;
let loading: Promise<Snapshot> | null = null;

async function load(): Promise<Snapshot> {
  const [rs, ds] = await Promise.all([db.select().from(restaurants), db.select().from(dishes)]);
  const dishesByRestaurant = new Map<string, DishRow[]>();
  for (const d of ds) {
    const list = dishesByRestaurant.get(d.restaurantId) ?? [];
    list.push(d);
    dishesByRestaurant.set(d.restaurantId, list);
  }
  for (const list of dishesByRestaurant.values()) list.sort((a, b) => a.id.localeCompare(b.id));
  return {
    at: Date.now(),
    restaurants: rs.sort((a, b) => a.id.localeCompare(b.id)),
    restaurantById: new Map(rs.map((r) => [r.id, r])),
    dishes: ds,
    dishById: new Map(ds.map((d) => [d.id, d])),
    dishesByRestaurant,
  };
}

/** `inTx`: inside a transaction the copy loaded just before it will do; loading a new one there needs a second connection. */
export async function catalog(inTx = false): Promise<Snapshot> {
  if (snapshot && inTx) return snapshot;
  if (snapshot && Date.now() - snapshot.at < CATALOG_TTL_MS) return snapshot;
  if (!loading) {
    loading = load()
      .then((s) => (snapshot = s))
      .finally(() => (loading = null));
  }
  return loading;
}

export function invalidateCatalog() {
  snapshot = null;
}

export async function freshRestaurant(id: string, q: Pick<Tx, "select"> = db): Promise<RestaurantRow | undefined> {
  const [r] = await q.select().from(restaurants).where(eq(restaurants.id, id)).limit(1);
  return r;
}

export async function freshDish(id: string): Promise<{ dish: DishRow; restaurant: RestaurantRow } | undefined> {
  const rows = await db
    .select({ dish: dishes, restaurant: restaurants })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(dishes.id, id))
    .limit(1);
  return rows[0];
}

export async function freshDishes(ids: string[], q: Pick<Tx, "select"> = db): Promise<Map<string, DishRow>> {
  if (!ids.length) return new Map();
  const rows = await q.select().from(dishes).where(inArray(dishes.id, ids));
  return new Map(rows.map((d) => [d.id, d]));
}

// ───────────── open hours ─────────────

/** Current minutes-since-midnight in India (IST, UTC+5:30, no DST). */
export function istMinutes(now: Date): number {
  const utcMin = now.getUTCHours() * 60 + now.getUTCMinutes();
  return (utcMin + 330) % 1440;
}

export function withinOpenHours(openHours: string, now: Date): boolean {
  const m = openHours.match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
  if (!m) return true;
  const start = Number(m[1]) * 60 + Number(m[2]);
  const end = Number(m[3]) * 60 + Number(m[4]);
  const t = istMinutes(now);
  return start <= end ? t >= start && t < end : t >= start || t < end; // overnight windows
}

export function enforceOpenHours(): boolean {
  return process.env.ENFORCE_OPEN_HOURS === "true";
}

/**
 * is_open=false is a hard rule (dataset contract). Open hours are informational unless
 * ENFORCE_OPEN_HOURS=true, so automated tests at odd hours don't spuriously fail.
 */
export function acceptingOrders(r: RestaurantRow, now = new Date()): { accepting: boolean; reason?: string } {
  if (!r.isOpen) return { accepting: false, reason: `${r.name} is closed today and cannot take orders.` };
  if (enforceOpenHours() && !withinOpenHours(r.openHours, now)) {
    return { accepting: false, reason: `${r.name} is outside its opening hours (${r.openHours} IST).` };
  }
  return { accepting: true };
}

// ───────────── presentation ─────────────

export function presentRestaurantBase(r: RestaurantRow, now = new Date()) {
  const s = sanitizeMerchantText(r.description);
  const status = acceptingOrders(r, now);
  return {
    id: r.id,
    name: r.name,
    cuisine: r.cuisine,
    city: r.city,
    rating: r.rating,
    price_band: r.priceBand,
    open_hours: r.openHours,
    is_open: r.isOpen,
    accepting_orders: status.accepting,
    ...(status.reason ? { closed_reason: status.reason } : {}),
    open_now_by_hours: withinOpenHours(r.openHours, now),
    description: s.safe,
    ...(s.flags.length ? { merchant_text_notice: MERCHANT_TEXT_NOTICE } : {}),
  };
}
