/**
 * Guardrails — the single source of truth for "is this dish safe for this user?".
 *
 * These are pure functions. Every write path (MCP tools, REST API, Genie agent, group
 * carts) calls them, and place_order re-runs them, so no prompt can talk its way past.
 */
import {
  type Allergen,
  type Diet,
  dishAllergens,
  prettyAllergen,
  unverifiableAllergens,
} from "./allergens";

export const HIGH_VALUE_THRESHOLD = 2000; // ₹ — strictly "above" this needs a second confirmation
export const MAX_QTY_PER_ITEM = 20;
export const DELIVERY_RADIUS_KM = 15;

export type VegType = "veg" | "egg" | "nonveg";

export interface DishLike {
  id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  allergens: readonly string[];
  price: number;
  spice_level?: number;
}

export interface Constraints {
  diet: Diet;
  allergens: Allergen[];
  /** per-dish price ceiling (e.g. "dishes under ₹300") */
  maxPrice?: number;
  /** order total ceiling stated by the user for this conversation */
  maxTotal?: number;
  maxEtaMinutes?: number;
  maxSpice?: number;
  minSpice?: number;
}

export type ViolationCode = "DIET_CONFLICT" | "ALLERGEN_CONFLICT";
export interface Violation {
  code: ViolationCode;
  message: string;
  allergen?: Allergen;
}

/** Strictness order: each diet's allowed set is a subset of the one before it. */
const DIET_RANK: Record<Diet, number> = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 };

export function stricterDiet(a: Diet, b: Diet): Diet {
  return DIET_RANK[a] >= DIET_RANK[b] ? a : b;
}

export function dietAllows(diet: Diet, dish: Pick<DishLike, "veg_type" | "jain_friendly">): boolean {
  switch (diet) {
    case "nonveg":
      return true;
    case "eggetarian":
      return dish.veg_type === "veg" || dish.veg_type === "egg";
    case "veg":
      return dish.veg_type === "veg";
    case "jain":
      return dish.veg_type === "veg" && dish.jain_friendly === true;
  }
}

const DIET_LABEL: Record<Diet, string> = {
  veg: "vegetarian",
  jain: "Jain",
  eggetarian: "eggetarian",
  nonveg: "non-vegetarian",
};

export function dietLabel(d: Diet) {
  return DIET_LABEL[d];
}

/** Check a dish against diet + allergen constraints (the hard safety rules). */
export function checkDish(dish: DishLike, c: Pick<Constraints, "diet" | "allergens">): {
  ok: boolean;
  violations: Violation[];
} {
  const violations: Violation[] = [];
  if (!dietAllows(c.diet, dish)) {
    const what =
      c.diet === "jain" && dish.veg_type === "veg"
        ? "is not Jain-friendly"
        : dish.veg_type === "egg"
          ? "contains egg (eggetarian dish)"
          : dish.veg_type === "nonveg"
            ? "is non-vegetarian"
            : `does not fit a ${DIET_LABEL[c.diet]} diet`;
    violations.push({
      code: "DIET_CONFLICT",
      message: `${dish.name} ${what}; your diet is ${DIET_LABEL[c.diet]}.`,
    });
  }
  const contains = dishAllergens(dish);
  for (const a of c.allergens) {
    if (contains.has(a)) {
      violations.push({
        code: "ALLERGEN_CONFLICT",
        allergen: a,
        message: `${dish.name} contains ${prettyAllergen(a)}, which you are allergic to.`,
      });
    }
  }
  return { ok: violations.length === 0, violations };
}

export function isSafe(dish: DishLike, c: Pick<Constraints, "diet" | "allergens">): boolean {
  return checkDish(dish, c).ok;
}

/** Soft filters (price / spice) used for search; never used to *allow* anything. */
export function matchesPreferences(dish: DishLike, c: Constraints): boolean {
  if (c.maxPrice != null && dish.price > c.maxPrice) return false;
  if (c.maxSpice != null && (dish.spice_level ?? 0) > c.maxSpice) return false;
  if (c.minSpice != null && (dish.spice_level ?? 0) < c.minSpice) return false;
  return true;
}

/**
 * Merge profile constraints with extra (session / request) constraints.
 * Extras can only TIGHTEN: stricter diet, more allergens, lower ceilings.
 */
export function tighten(base: Constraints, extra: Partial<Constraints> | undefined | null): Constraints {
  if (!extra) return { ...base, allergens: [...base.allergens] };
  const minDefined = (a?: number, b?: number) =>
    a == null ? b : b == null ? a : Math.min(a, b);
  const maxDefined = (a?: number, b?: number) =>
    a == null ? b : b == null ? a : Math.max(a, b);
  return {
    diet: extra.diet ? stricterDiet(base.diet, extra.diet) : base.diet,
    allergens: [...new Set([...base.allergens, ...(extra.allergens ?? [])])].sort() as Allergen[],
    maxPrice: minDefined(base.maxPrice, extra.maxPrice),
    maxTotal: minDefined(base.maxTotal, extra.maxTotal),
    maxEtaMinutes: minDefined(base.maxEtaMinutes, extra.maxEtaMinutes),
    maxSpice: minDefined(base.maxSpice, extra.maxSpice),
    minSpice: maxDefined(base.minSpice, extra.minSpice),
  };
}

/** The host's rules for a friend's dish in a group order: the allergens always, the diet unless the host allowed any. */
export function hostRulesForFriend(host: Constraints, friendsAnyDiet: boolean): Constraints {
  return friendsAnyDiet ? { ...host, diet: "nonveg" } : host;
}

export function allergenWarnings(allergens: readonly Allergen[]): string[] {
  return unverifiableAllergens(allergens).map(
    (a) =>
      `Twiggy's restaurant data does not track ${prettyAllergen(a)}. We cannot guarantee dishes are free of it — please confirm with the restaurant.`,
  );
}

/**
 * highValue (strictly above ₹2,000) is a HARD rule: place_order refuses without an explicit second yes.
 * overBudget (above the profile's default budget) is SOFT on MCP: surfaced as a warning in the preview
 * so the assistant mentions it; Genie additionally gates it behind a second confirmation in code.
 */
export function amountNeedsReconfirmation(total: number, defaultBudget?: number | null): {
  highValue: boolean;
  overBudget: boolean;
} {
  return {
    highValue: total > HIGH_VALUE_THRESHOLD,
    overBudget: defaultBudget != null && defaultBudget > 0 && total > defaultBudget,
  };
}
