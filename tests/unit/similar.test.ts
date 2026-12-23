import { describe, expect, it } from "vitest";
import { readAnswer } from "@/server/agent/similar";

const MENU = ["Veg Hakka Noodles", "Chicken Kathi Roll", "Masala Dosa", "Rasmalai"];
const food = (...lines: string[]) => readAnswer(["WANTS: something", "KIND: FOOD", ...lines].join("\n"), MENU);

describe("similar dishes for a search without an exact match", () => {
  it("keeps close dishes and drops far ones", () => expect(food("Veg Hakka Noodles | CLOSE", "Masala Dosa | FAR")).toEqual({ kind: "food", same: [], close: ["Veg Hakka Noodles"] }));
  it("separates the dish itself from look-alikes", () => expect(food("- masala dosa | same", "2. Rasmalai | CLOSE")).toEqual({ kind: "food", same: ["Masala Dosa"], close: ["Rasmalai"] }));
  it("ignores dishes that are not on the menu", () => expect(food("Margherita Pizza | SAME", "Free Biryani | CLOSE")).toEqual({ kind: "food", same: [], close: [] }));
  it("suggests nothing when everything is far", () => expect(food("Rasmalai | FAR")).toEqual({ kind: "food", same: [], close: [] }));
  it.each(["", "Sure! Try Rasmalai", "KIND: OTHER", "KIND: OTHER\nRasmalai | CLOSE", "Rasmalai | CLOSE"])("suggests nothing for %j", (t) => expect(readAnswer(t, MENU)).toEqual({ kind: "none" }));
  it("knows a vague search and a brand", () => {
    expect(readAnswer("WANTS: -\nKIND: VAGUE", MENU)).toEqual({ kind: "general" });
    expect(readAnswer("WANTS: -\nKIND: BRAND", MENU)).toEqual({ kind: "name" });
  });
});
