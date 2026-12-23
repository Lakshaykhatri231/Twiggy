import { eq } from "drizzle-orm";
import { db, type Tx } from "../db/client";
import { profiles, users } from "../db/schema";
import type { Allergen, Diet } from "./allergens";
import { allergenWarnings, type Constraints } from "./guardrails";
import { TwiggyError } from "./errors";

export interface Profile {
  userId: string;
  name: string;
  email: string;
  diet: Diet;
  allergens: Allergen[];
  city: string;
  locality: string;
  addressLine: string;
  lat: number;
  lng: number;
  defaultBudget: number;
  language: string;
}

/** `q`: inside a transaction, pass it. A second connection there can leave everyone waiting for each other. */
export async function getProfile(userId: string, q: Pick<Tx, "select"> = db): Promise<Profile> {
  const rows = await q
    .select({ p: profiles, u: users })
    .from(profiles)
    .innerJoin(users, eq(users.id, profiles.userId))
    .where(eq(profiles.userId, userId))
    .limit(1);
  const row = rows[0];
  if (!row) throw new TwiggyError("NOT_FOUND", "Profile not found. Please finish onboarding.");
  return {
    userId,
    name: row.u.name,
    email: row.u.email,
    diet: row.p.diet,
    allergens: row.p.allergens as Allergen[],
    city: row.p.city,
    locality: row.p.locality,
    addressLine: row.p.addressLine,
    lat: row.p.lat,
    lng: row.p.lng,
    defaultBudget: row.p.defaultBudget,
    language: row.p.language,
  };
}

export function profileConstraints(p: Profile): Constraints {
  return { diet: p.diet, allergens: [...p.allergens] };
}

export function presentProfile(p: Profile) {
  return {
    name: p.name,
    diet: p.diet,
    allergens: p.allergens,
    city: p.city,
    delivery_address: `${p.addressLine}, ${p.locality}, ${p.city}`,
    default_budget: p.defaultBudget,
    high_value_threshold: 2000,
    language: p.language,
    warnings: allergenWarnings(p.allergens),
    note: "Diet and allergens are enforced by Twiggy on every cart and order. The delivery address can only be changed by the user in Twiggy settings.",
  };
}
