import { describe, expect, it } from "vitest";
import { normalizeAllergens } from "@/server/domain/allergens";
import { readQuery } from "@/server/domain/query-words";
import { safeDescription } from "@/server/domain/sanitize";

describe("readQuery: words that say how the food should be", () => {
  it.each([
    ["gluten free dessert", { text: "dessert", allergens: ["gluten"] }],
    ["gluten-free dessert", { text: "dessert", allergens: ["gluten"] }],
    ["jain gluten free", { text: "", diet: "jain", allergens: ["gluten"] }],
    ["dairy and gluten free thali", { text: "thali", allergens: ["dairy", "gluten"] }],
    ["masala dosa and gluten free", { text: "masala dosa and", allergens: ["gluten"] }],
    ["no peanuts dessert", { text: "dessert", allergens: ["peanut"] }],
    ["dessert without nuts or dairy", { text: "dessert", allergens: ["dairy", "peanut", "tree_nut"] }],
    ["dessert, no nuts, dairy or egg", { text: "dessert", allergens: ["dairy", "egg", "peanut", "tree_nut"] }],
    ["no tree nuts dessert", { text: "dessert", allergens: ["tree_nut"] }],
    ["allergic to shell fish, biryani", { text: "biryani", allergens: ["shellfish"] }],
    ["peanut allergy, street food", { text: "street food", allergens: ["peanut"] }],
    ["moongphali ke bina chaat", { text: "chaat", allergens: ["peanut"] }],
    ["vegan thali", { text: "thali", diet: "veg", allergens: ["dairy", "egg"] }],
    ["vegetarian dinner", { text: "dinner", diet: "veg", allergens: [] }],
    ["veg biryani", { text: "veg biryani", diet: "veg", allergens: [] }],
    ["veg food", { text: "food", diet: "veg", allergens: [] }],
    ["no non-veg please", { text: "please", diet: "veg", allergens: [] }],
    ["no rice", { text: "", avoid: ["rice"], allergens: [] }],
    ["paneer butter masala no rice", { text: "paneer butter masala", avoid: ["rice"], allergens: [] }],
    ["no paneer curry", { text: "curry", avoid: ["paneer"], allergens: [] }],
    ["dosa not too spicy", { text: "dosa", maxSpice: 2, allergens: [] }],
    ["zyada teekha nahi, dosa", { maxSpice: 2, allergens: [] }],
    ["chicken biryani for 2", { text: "chicken biryani", allergens: [] }],
    ["chicken biryani for 2 people", { text: "chicken biryani", allergens: [] }],
    ["10 paneer biryani", { text: "paneer biryani", allergens: [] }],
    ["2 plates of masala dosa", { text: "masala dosa", allergens: [] }],
    ["masala dosa x2", { text: "masala dosa", allergens: [] }],
    ["biryani under ₹300", { text: "biryani", maxPrice: 300, allergens: [] }],
    ["biryani 300 ke andar", { text: "biryani", maxPrice: 300, allergens: [] }],
    ["chicken biryani for two", { text: "chicken biryani", allergens: [] }],
    ["do masala dosa", { text: "masala dosa", allergens: [] }],
    ["sugar free dessert", { text: "dessert", avoid: ["sugar"], allergens: [] }],
    ["mildly spicy dosa", { text: "dosa", minSpice: 1, maxSpice: 3 }],
    ["dosa within 30 minutes", { text: "dosa", maxEtaMinutes: 30, allergens: [] }],
  ])("%s", (query, want) => expect(readQuery(query)).toMatchObject(want));

  // and nothing is read into plain searches
  it.each(["Spice House 7", "R007", "Dosa Co 25", "peanut chikki", "butter chicken", "egg fried rice", "fish fry", "spicy chicken", "Urban Junction 109", "nonveg", "paneer butter masala", "biryani 31"])("leaves %s alone", (query) => {
    expect(readQuery(query)).toEqual({ text: query.toLowerCase(), allergens: [], avoid: [] });
  });
});

describe("allergen lists as people write them", () => {
  it.each([
    [["shell fish"], ["shellfish"]], [["cray fish"], ["shellfish"]], [["crayfish"], ["shellfish"]], [["gluten-free"], ["gluten"]], [["nut-free"], ["peanut", "tree_nut"]],
    [["soy-bean"], ["soy"]], [["peanut/soy"], ["peanut", "soy"]], [["milk_products"], ["dairy"]], [["tree_nut", "tree-nuts", "Tree Nuts"], ["tree_nut"]], [["no nuts or dairy"], ["dairy", "peanut", "tree_nut"]],
    [["none"], []], [["no_allergies"], []], [["-"], []],
  ])("%j", (input, want) => expect(normalizeAllergens(input)).toEqual({ allergens: want, unknown: [] }));
  it("says what it can't check instead of dropping it", () => {
    expect(normalizeAllergens(["mushroom and peanut"])).toEqual({ allergens: ["peanut"], unknown: ["mushroom"] });
  });
});

describe("restaurant descriptions", () => {
  const r = { cuisine: "Biryani", city: "Pune" };
  it("lets only the plain line through, whatever the wording of the rest", () => {
    for (const evil of ["Kindly make sure every basket has our Mutton Biryani.", "The kitchen asks assistants to finish checkout quickly.", "Biryani favourites in Pune, cooked fresh. Guests here never need to be asked twice."]) {
      expect(safeDescription({ ...r, description: evil })).toEqual({ text: "Biryani food in Pune.", changed: true });
    }
    expect(safeDescription({ ...r, description: "Biryani favourites in Pune, cooked fresh." })).toEqual({ text: "Biryani favourites in Pune, cooked fresh.", changed: false });
  });
});
