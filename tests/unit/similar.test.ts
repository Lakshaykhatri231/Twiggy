import { describe, expect, it } from "vitest";
import { combine, readAnswer } from "@/server/agent/similar";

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

describe("what a person is shown", () => {
  const unsafe = new Map([["Vada Pav", "contains peanut"]]);
  it("never suggests an unsafe dish, and says why it is hidden", () => {
    const r = combine({ kind: "food", same: [], close: ["Vada Pav", "Pav Bhaji"] }, { kind: "food", same: [], close: ["Pav Bhaji", "Vada Pav"] }, new Set(["Pav Bhaji"]), unsafe);
    expect(r).toEqual({ kind: "food", same: [], close: ["Pav Bhaji"], sold: false, hidden: [{ name: "Vada Pav", why: "contains peanut" }] });
  });
  it("knows a dish we sell but can't offer them", () => {
    const r = combine({ kind: "food", same: ["Vada Pav"], close: [] }, { kind: "food", same: [], close: [] }, new Set(["Pav Bhaji"]), unsafe);
    expect(r).toMatchObject({ same: [], close: [], sold: true, hidden: [{ name: "Vada Pav" }] });
  });
  it("says failed only when both checks failed", () => {
    const ok = { kind: "food" as const, same: [], close: ["Pav Bhaji"] };
    expect(combine({ kind: "failed" }, { kind: "failed" }, new Set(["Pav Bhaji"]), unsafe).kind).toBe("failed");
    expect(combine({ kind: "failed" }, ok, new Set(["Pav Bhaji"]), unsafe).close).toEqual(["Pav Bhaji"]);
    expect(combine(ok, { kind: "failed" }, new Set(["Pav Bhaji"]), unsafe).close).toEqual(["Pav Bhaji"]);
  });
});
