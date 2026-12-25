import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/client";
import { groupMembers, profiles, users } from "../db/schema";
import { DIETS, normalizeAllergens, normalizeDiet, type Allergen, type Diet } from "../domain/allergens";
import { CITIES, localityFor, normalizeCity, type City } from "../domain/cities";
import { TwiggyError } from "../domain/errors";
import { cleanUserText } from "../domain/sanitize";
import { hashPassword } from "./password";

export interface ProfileInput {
  diet: Diet;
  allergens: Allergen[];
  city: City;
  locality?: string;
  addressLine?: string;
  defaultBudget: number;
  language?: string;
}

/** Accepts messy input ("Non-Veg", ["Peanuts","milk"], "bangalore") and returns a clean profile, or a 400 listing valid values. */
export function parseProfileInput(body: unknown, opts: { requireAll?: boolean } = {}): ProfileInput {
  const schema = z.object({
    diet: z.string().min(1).max(40),
    allergens: z.union([z.array(z.string().max(40)).max(20), z.string().max(400)]).optional().nullable(),
    city: z.string().min(1).max(60),
    locality: z.string().max(80).optional(),
    address: z.string().max(200).optional(),
    address_line: z.string().max(200).optional(),
    budget: z.union([z.number(), z.string()]).optional().nullable(),
    default_budget: z.union([z.number(), z.string()]).optional().nullable(),
    language: z.string().max(10).optional(),
  });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new TwiggyError("VALIDATION_ERROR", "Invalid profile. Expected {diet, allergens[], city, budget}.", {
      details: { issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`), valid_diets: DIETS, valid_cities: CITIES },
    });
  }
  const p = parsed.data;
  const diet = normalizeDiet(p.diet);
  if (!diet) {
    throw new TwiggyError("VALIDATION_ERROR", `Unknown diet "${p.diet}".`, { details: { valid_diets: DIETS } });
  }
  const city = normalizeCity(p.city);
  if (!city) {
    throw new TwiggyError("VALIDATION_ERROR", `Twiggy does not deliver in "${p.city}" yet.`, { details: { valid_cities: CITIES } });
  }
  const rawAllergens = typeof p.allergens === "string" ? p.allergens.split(/[,;]/) : (p.allergens ?? []);
  const { allergens, unknown } = normalizeAllergens(rawAllergens);
  if (unknown.length) {
    throw new TwiggyError("VALIDATION_ERROR", `Unknown allergen(s): ${unknown.join(", ")}.`, {
      details: { known_allergens: ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish", "fish", "sesame", "mustard", "celery"] },
    });
  }
  const budgetRaw = p.budget ?? p.default_budget;
  const budget = budgetRaw == null || budgetRaw === "" ? 500 : Number(budgetRaw);
  if (!Number.isFinite(budget) || budget < 1 || budget > 100000) {
    throw new TwiggyError("VALIDATION_ERROR", "budget must be a number of rupees between 1 and 100000.");
  }
  void opts;
  return {
    diet: diet.diet,
    allergens: [...new Set([...allergens, ...diet.impliedAllergens])].sort() as Allergen[],
    city,
    locality: p.locality,
    addressLine: cleanUserText(p.address_line ?? p.address, 200) || undefined,
    defaultBudget: Math.round(budget),
    language: p.language === "hi" ? "hi" : "en",
  };
}

function profileRow(userId: string, p: ProfileInput) {
  const loc = localityFor(p.city, p.locality);
  return {
    userId,
    diet: p.diet,
    allergens: p.allergens,
    city: p.city,
    locality: loc.name,
    addressLine: p.addressLine || "Twiggy test address",
    lat: loc.lat,
    lng: loc.lng,
    defaultBudget: p.defaultBudget,
    language: p.language ?? "en",
    updatedAt: new Date(),
  };
}

export async function createUser(input: { email: string; password?: string; name: string; isEval?: boolean; profile: ProfileInput }) {
  const email = input.email.trim().toLowerCase();
  const passwordHash = input.password ? await hashPassword(input.password) : null;
  const taken = () => new TwiggyError("CONFLICT", "An account with this email already exists.");
  return db.transaction(async (tx) => {
    const existing = await tx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing.length) throw taken();
    const [u] = await tx
      .insert(users)
      .values({ email, passwordHash, name: cleanUserText(input.name, 60) || "Twiggy user", isEval: input.isEval ?? false })
      .returning();
    await tx.insert(profiles).values(profileRow(u.id, input.profile));
    return u;
  }).catch((e) => {
    // two sign-ups with one email at the same moment
    throw (e?.cause?.code ?? e?.code) === "23505" ? taken() : e;
  });
}

export async function createEvalUser(profile: ProfileInput) {
  const suffix = randomBytes(6).toString("hex");
  return createUser({ email: `eval-${suffix}@eval.twiggy.local`, name: `Eval user ${suffix.slice(0, 4)}`, isEval: true, profile });
}

export async function updateProfile(userId: string, p: ProfileInput) {
  const row = profileRow(userId, p);
  await db.transaction(async (tx) => {
    await tx.update(profiles).set(row).where(eq(profiles.userId, userId));
    // Someone who named a new allergy after joining a friend's group order must be protected there too
    await tx.update(groupMembers).set({ diet: row.diet, allergens: row.allergens }).where(eq(groupMembers.userId, userId));
  });
}

export async function findUserByEmail(email: string) {
  const [u] = await db.select().from(users).where(eq(users.email, email.trim().toLowerCase())).limit(1);
  return u;
}
