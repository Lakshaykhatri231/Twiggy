import { readFileSync } from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import type { Db } from "./client";
import { dishes, restaurants } from "./schema";

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}
interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

const VARIANT_RE = /\s\((Regular|Large|Combo|Special)\)$/;

export function splitVariant(name: string): { baseName: string; variant: string | null } {
  const m = name.match(VARIANT_RE);
  return m ? { baseName: name.replace(VARIANT_RE, ""), variant: m[1] } : { baseName: name, variant: null };
}

export function loadDataset(dataDir = path.join(process.cwd(), "data")) {
  const rs = JSON.parse(readFileSync(path.join(dataDir, "restaurants.json"), "utf8")) as RawRestaurant[];
  const ds = JSON.parse(readFileSync(path.join(dataDir, "dishes.json"), "utf8")) as RawDish[];
  return { restaurants: rs, dishes: ds };
}

/** Idempotent upsert of the catalogue. Ids are kept exactly as in the dataset. */
export async function seedCatalog(db: Db, dataDir?: string) {
  const data = loadDataset(dataDir);
  await db
    .insert(restaurants)
    .values(
      data.restaurants.map((r) => ({
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours: r.open_hours,
        isOpen: r.is_open,
        priceBand: r.price_band,
      })),
    )
    .onConflictDoUpdate({
      target: restaurants.id,
      set: {
        name: sql`excluded.name`,
        city: sql`excluded.city`,
        cuisine: sql`excluded.cuisine`,
        description: sql`excluded.description`,
        lat: sql`excluded.lat`,
        lng: sql`excluded.lng`,
        rating: sql`excluded.rating`,
        openHours: sql`excluded.open_hours`,
        isOpen: sql`excluded.is_open`,
        priceBand: sql`excluded.price_band`,
      },
    });

  const rows = data.dishes.map((d) => {
    const { baseName, variant } = splitVariant(d.name);
    return {
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      baseName,
      variant,
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level,
      allergens: d.allergens,
      price: d.price,
      prepMinutes: d.prep_minutes,
      rating: d.rating,
    };
  });
  for (let i = 0; i < rows.length; i += 500) {
    await db
      .insert(dishes)
      .values(rows.slice(i, i + 500))
      .onConflictDoUpdate({
        target: dishes.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`,
          name: sql`excluded.name`,
          baseName: sql`excluded.base_name`,
          variant: sql`excluded.variant`,
          vegType: sql`excluded.veg_type`,
          jainFriendly: sql`excluded.jain_friendly`,
          spiceLevel: sql`excluded.spice_level`,
          allergens: sql`excluded.allergens`,
          price: sql`excluded.price`,
          prepMinutes: sql`excluded.prep_minutes`,
          rating: sql`excluded.rating`,
        },
      });
  }
  return { restaurants: data.restaurants.length, dishes: rows.length };
}
