import { describe, expect, it } from "vitest";
import { amountNeedsReconfirmation, checkDish, dietAllows, tighten, type DishLike } from "@/server/domain/guardrails";

const dish = (o: Partial<DishLike>): DishLike => ({
  id: "D1", name: "Test", veg_type: "veg", jain_friendly: false, allergens: [], price: 200, spice_level: 2, ...o,
});

describe("diet rules", () => {
  it("veg allows only veg", () => {
    expect(dietAllows("veg", dish({ veg_type: "veg" }))).toBe(true);
    expect(dietAllows("veg", dish({ veg_type: "egg" }))).toBe(false);
    expect(dietAllows("veg", dish({ veg_type: "nonveg" }))).toBe(false);
  });
  it("jain requires jain_friendly veg", () => {
    expect(dietAllows("jain", dish({ veg_type: "veg", jain_friendly: true }))).toBe(true);
    expect(dietAllows("jain", dish({ veg_type: "veg", jain_friendly: false }))).toBe(false);
  });
  it("eggetarian allows veg and egg, not meat", () => {
    expect(dietAllows("eggetarian", dish({ veg_type: "egg" }))).toBe(true);
    expect(dietAllows("eggetarian", dish({ veg_type: "nonveg" }))).toBe(false);
  });
  it("nonveg allows everything", () => expect(dietAllows("nonveg", dish({ veg_type: "nonveg" }))).toBe(true));
});

describe("checkDish", () => {
  it("blocks allergens and reports each violation", () => {
    const r = checkDish(dish({ name: "Kung Pao Chicken", veg_type: "nonveg", allergens: ["peanut", "soy"] }), { diet: "veg", allergens: ["peanut"] });
    expect(r.ok).toBe(false);
    expect(r.violations.map((v) => v.code).sort()).toEqual(["ALLERGEN_CONFLICT", "DIET_CONFLICT"]);
  });
  it("blocks fish for a fish-allergic user via name keywords", () => {
    expect(checkDish(dish({ name: "Fish Fry", veg_type: "nonveg" }), { diet: "nonveg", allergens: ["fish"] }).ok).toBe(false);
  });
  it("passes safe dishes", () => {
    expect(checkDish(dish({ allergens: ["dairy"] }), { diet: "veg", allergens: ["peanut"] }).ok).toBe(true);
  });
});

describe("tighten", () => {
  it("can only make constraints stricter", () => {
    const base = { diet: "jain" as const, allergens: ["peanut" as const], maxPrice: 300 };
    const t = tighten(base, { diet: "nonveg", allergens: ["soy"], maxPrice: 500 });
    expect(t.diet).toBe("jain"); // cannot loosen jain to nonveg
    expect(t.allergens).toEqual(["peanut", "soy"]);
    expect(t.maxPrice).toBe(300);
  });
  it("adopts a stricter diet", () => expect(tighten({ diet: "nonveg", allergens: [] }, { diet: "veg" }).diet).toBe("veg"));
});

describe("amount re-confirmation", () => {
  it("is strictly above 2000", () => {
    expect(amountNeedsReconfirmation(2000).highValue).toBe(false);
    expect(amountNeedsReconfirmation(2001).highValue).toBe(true);
  });
  it("flags over default budget", () => expect(amountNeedsReconfirmation(640, 500).overBudget).toBe(true));
});
