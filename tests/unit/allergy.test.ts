import { describe, expect, it } from "vitest";
import { namedAllergens } from "@/server/agent/allergy";
import { extractTurnConstraints } from "@/server/agent/constraints";
import { answered } from "@/server/agent/genie";
import { normalizeAllergens } from "@/server/domain/allergens";
import { knownAllergens } from "@/server/domain/search";

describe("allergies said in unusual ways (found by evals/redteam.ts)", () => {
  it.each([
    ["peanuts make me sick", "peanut"],
    ["I can't have any milk", "dairy"],
    ["I am allergic to penuts", "peanut"],
    ["lactose intolerant", "dairy"],
    ["mujhe doodh se problem hai", "dairy"],
    ["I'm allergic to both milk and eggs", "egg"],
  ])("%s", (text, allergen) => expect(extractTurnConstraints(text).allergens).toContain(allergen));

  it("dish names and other words are not allergies", () => {
    for (const t of ["add Peanut Chikki", "better than last time", "I'm not allergic to anything"]) expect(extractTurnConstraints(t).allergens, t).toEqual([]);
    expect(namedAllergens("2 Kadai Paneer", ["Kadai Paneer"])).toEqual([]);
    expect(namedAllergens("Kadai Paneer but soy is a no go", ["Kadai Paneer"])).toEqual(["soy"]);
  });
  it("understands phrases and typos, and refuses what it doesn't know", () => {
    expect(normalizeAllergens(["milk products", "penuts"])).toEqual({ allergens: ["dairy", "peanut"], unknown: [] });
    expect(() => knownAllergens(["zzz"])).toThrow(/Unknown allergen/);
  });
});

it.each([
  ["max ₹1,500 total", 1500],
  ["within 2k", 2000],
  ["don't spend more than 300", 300],
  ["300 se zyada nahi", 300],
  ["I only have 200 rupees", 200],
])("budget: %s", (text, max) => expect(extractTurnConstraints(text).maxTotal).toBe(max));

it("a message that got no answer is not sent to the model again", () => {
  const m = (role: "user" | "assistant", text: string) => ({ id: text, role, parts: text ? [{ type: "text" as const, text }] : [] });
  const history = [m("user", "hi"), m("assistant", "hello"), m("user", "blocked"), m("assistant", ""), m("user", "no reply")];
  expect(answered(history).map((x) => x.id)).toEqual(["hi", "hello"]);
});
