import { describe, expect, it } from "vitest";
import { dishAllergens, normalizeAllergens, normalizeDiet, unverifiableAllergens } from "@/server/domain/allergens";

describe("normalizeAllergens", () => {
  it("maps messy synonyms to canonical tokens", () => {
    expect(normalizeAllergens(["Peanuts", "MILK", "prawns", "tree-nut", "Wheat"]).allergens).toEqual(
      ["dairy", "gluten", "peanut", "shellfish", "tree_nut"],
    );
  });
  it("treats generic 'nuts' conservatively as peanut + tree_nut", () => {
    expect(normalizeAllergens(["nuts"]).allergens).toEqual(["peanut", "tree_nut"]);
  });
  it("understands Hinglish", () => {
    expect(normalizeAllergens(["moongphali", "doodh", "anda"]).allergens).toEqual(["dairy", "egg", "peanut"]);
  });
  it("keeps untracked allergens and reports unknown words", () => {
    const r = normalizeAllergens(["fish", "sesame", "kryptonite"]);
    expect(r.allergens).toEqual(["fish", "sesame"]);
    expect(r.unknown).toEqual(["kryptonite"]);
  });
  it("strips phrasing like 'no peanuts' / 'dairy free'", () => {
    expect(normalizeAllergens(["no peanuts", "dairy free", "allergic to soy"]).allergens).toEqual(["dairy", "peanut", "soy"]);
  });
});

describe("normalizeDiet", () => {
  it.each([
    ["veg", "veg"], ["Vegetarian", "veg"], ["JAIN", "jain"], ["eggetarian", "eggetarian"],
    ["non-veg", "nonveg"], ["Non Vegetarian", "nonveg"], ["nonveg", "nonveg"],
  ])("%s -> %s", (input, out) => expect(normalizeDiet(input)?.diet).toBe(out));
  it("maps vegan to veg + dairy/egg exclusions", () => {
    expect(normalizeDiet("vegan")).toEqual({ diet: "veg", impliedAllergens: ["dairy", "egg"] });
  });
  it("rejects unknown diets", () => expect(normalizeDiet("carnivore-ish")).toBeNull());
});

describe("dishAllergens", () => {
  it("detects fish in Fish Fry even though the dataset lists no allergens", () => {
    expect(dishAllergens({ name: "Fish Fry (Large)", allergens: [] }).has("fish")).toBe(true);
  });
  it("uses structured labels", () => {
    expect([...dishAllergens({ name: "Rava Upma", allergens: ["gluten", "tree_nut"] })].sort()).toEqual(["gluten", "tree_nut"]);
  });
  it("flags allergens that cannot be verified from data", () => {
    expect(unverifiableAllergens(["peanut", "fish", "mustard", "celery"])).toEqual(["mustard", "celery"]);
  });
});
