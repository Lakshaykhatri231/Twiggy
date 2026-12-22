import { describe, expect, it } from "vitest";
import { readFilters } from "@/lib/search-filters";

const read = (qs: string) => readFilters((k) => new URLSearchParams(qs).get(k));

describe("restaurant filters in the web address", () => {
  it("reads every filter", () => {
    expect(read("q=dosa&cuisine=South+Indian&veg_only=true&max_price=300&min_rating=4&max_eta_minutes=30&sort=rating")).toEqual({
      query: "dosa", cuisine: "South Indian", veg_only: true, max_price: 300, min_rating: 4, max_eta_minutes: 30, sort: "rating",
    });
  });
  it("still accepts the older max_eta name", () => expect(read("max_eta=25").max_eta_minutes).toBe(25));
  it("ignores empty and nonsense values", () => {
    expect(Object.values(read("q=&cuisine=&max_price=abc&min_rating=-1&max_eta_minutes=&sort=evil&veg_only=no")).every((v) => v === undefined)).toBe(true);
  });
});
